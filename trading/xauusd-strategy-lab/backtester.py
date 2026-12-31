"""
Bar-by-bar execution simulator with conservative assumptions.

Price model: MT5 bars are BID prices. Longs buy at ASK (= bid + spread) and exit at bid;
shorts sell at bid and exit at ASK, so a short stop triggers when high + spread >= stop.

Conservative rules
  * Same-bar ambiguity: if a bar touches both stop and target, the STOP is assumed first.
  * Limit-order fill bar: the stop can be hit on the fill bar, the target cannot.
  * Gaps: if a bar opens beyond the stop, exit at that open (worse than the stop).
  * Slippage: applied adversely to market entries and stop exits. Targets are limit orders.
  * Spread: max(bar spread, cfg.min_spread_points). Commission per lot round turn.
  * Pending orders are cancelled if price reaches the target or the stop before filling,
    or after cfg.order_expiry_bars.
  * One position (or pending order) at a time per strategy; new signals are ignored meanwhile.
"""
from __future__ import annotations

import numpy as np
import pandas as pd

import crt_strategy
import ict_strategy
import confluence_strategy
from config import BacktestConfig, POINT
from data_loader import MarketData, session_flags, ny_time
from risk_management import spread_price, risk_amount, lots_for_risk, trade_pnl
from structure import Context, build_context

GENERATORS = {"CRT": crt_strategy.generate, "ICT": ict_strategy.generate, "CRT+ICT": confluence_strategy.generate}


def generate_setups(md: MarketData, cfg: BacktestConfig, ctx: Context | None = None):
    ctx = ctx or build_context(md, cfg)
    return GENERATORS[cfg.strategy](md, ctx, cfg), ctx


def nfp_times(index: pd.DatetimeIndex) -> np.ndarray:
    """First Friday of each month, 08:30 New York, returned as NY-local datetime64."""
    months = pd.period_range(index[0], index[-1], freq="M")
    out = []
    for p in months:
        d = pd.Timestamp(p.start_time)
        while d.weekday() != 4:
            d += pd.Timedelta(days=1)
        out.append(d + pd.Timedelta(hours=8, minutes=30))
    return np.array(out, dtype="datetime64[ns]")


def _news_mask(ny_times: np.ndarray, cfg: BacktestConfig, news_ny: np.ndarray | None):
    events = nfp_times(pd.DatetimeIndex(ny_times))
    if news_ny is not None and len(news_ny):
        events = np.sort(np.r_[events, news_ny.astype("datetime64[ns]")])
    w = np.timedelta64(cfg.news_window_min, "m")
    pos = np.searchsorted(events, ny_times)
    near = np.zeros(len(ny_times), bool)
    for off in (0, -1):
        p = np.clip(pos + off, 0, len(events) - 1)
        near |= np.abs(ny_times - events[p]) <= w
    return near


def filter_setups(setups: list[dict], ctx: Context, cfg: BacktestConfig, news_ny=None) -> list[dict]:
    if not setups:
        return []
    N = len(ctx.c)
    s_i = np.array([min(s["signal_i"] + 1, N - 1) for s in setups])
    dirs = np.array([s["dir"] for s in setups])
    idx = ctx.index[s_i]
    keep = np.ones(len(setups), bool)
    if cfg.direction == "Long":
        keep &= dirs == 1
    elif cfg.direction == "Short":
        keep &= dirs == -1
    if cfg.session != "All":
        keep &= session_flags(idx)[cfg.session].values
    nyt = ny_time(idx)
    keep &= np.isin(nyt.weekday, list(cfg.weekdays))
    if cfg.htf_filter:
        keep &= np.array([s.get("bias", 0) for s in setups]) == dirs
    if cfg.news_filter:
        keep &= ~_news_mask(nyt.values, cfg, news_ny)
    return [s for s, k in zip(setups, keep) if k]


def simulate(setups: list[dict], ctx: Context, cfg: BacktestConfig, news_ny=None) -> pd.DataFrame:
    setups = sorted(filter_setups(setups, ctx, cfg, news_ny), key=lambda s: s["signal_i"])
    o, h, l, c, t = ctx.o, ctx.h, ctx.l, ctx.c, ctx.t
    N = len(c)
    spr = spread_price(ctx.spread_pts, cfg.min_spread_points)
    slip = cfg.slippage_points * POINT
    hold = np.timedelta64(int(cfg.max_hold_hours * 60), "m")
    max_bars = int(cfg.max_hold_hours * 60 / ctx.minutes) + 2
    gap_next = np.r_[np.diff(t) > np.timedelta64(12, "h"), False]
    equity = cfg.initial_balance
    busy_until = -1
    per_session = {}
    trades = []
    for s in setups:
        si = s["signal_i"]
        if si < busy_until or si + 1 >= N:
            continue
        key = ctx.block_key[si + 1]
        if per_session.get(key, 0) >= cfg.max_trades_per_session:
            continue
        d = s["dir"]
        sl = s["sl"]
        # ---------------- entry
        if s["order"] == "market":
            f = si + 1
            fill = o[f] + spr[f] + slip if d == 1 else o[f] - slip
            fill_from_market = True
        else:
            entry = s["entry"]
            exp_i = min(s["expiry_i"], N - 1)
            if (d == 1 and entry <= sl) or (d == -1 and entry >= sl):
                continue
            risk0 = abs(entry - sl)
            tp0 = _target(s, cfg, entry, risk0, d)
            if tp0 is None:
                continue
            seg = slice(si + 1, exp_i + 1)
            if d == 1:
                touch = l[seg] + spr[seg] <= entry
                inval = (h[seg] >= tp0) | (l[seg] <= sl)
            else:
                touch = h[seg] >= entry
                inval = (l[seg] + spr[seg] <= tp0) | (h[seg] + spr[seg] >= sl)
            if not touch.any():
                busy_until = exp_i
                continue
            ft = int(np.argmax(touch))
            if inval[:ft].any():           # target or stop reached before the order filled
                busy_until = si + 1 + int(np.argmax(inval))
                continue
            f = si + 1 + ft
            if d == 1:
                fill = min(entry, o[f] + spr[f]) if o[f] + spr[f] <= entry else entry
            else:
                fill = max(entry, o[f]) if o[f] >= entry else entry
            fill_from_market = False
        risk = (fill - sl) * d
        min_risk = 3 * spr[f]
        if risk <= min_risk:
            busy_until = f
            continue
        tp = _target(s, cfg, fill, risk, d)
        if tp is None:
            busy_until = f
            continue
        # ---------------- manage
        end = min(f + max_bars, N - 1)
        seg = slice(f, end + 1)
        hs, ls, os_ = h[seg], l[seg], o[seg]
        ss = spr[seg]
        if d == 1:
            hit_sl = ls <= sl
            hit_tp = hs >= tp
        else:
            hit_sl = hs + ss >= sl
            hit_tp = ls + ss <= tp
        if not fill_from_market:
            hit_tp = hit_tp.copy()
            hit_tp[0] = False
        tstop = t[seg] >= t[f] + hold
        any_sl = hit_sl.any()
        j_sl = int(np.argmax(hit_sl)) if any_sl else 10 ** 9
        j_tp = int(np.argmax(hit_tp)) if hit_tp.any() else 10 ** 9
        j_ts = int(np.argmax(tstop)) if tstop.any() else 10 ** 9
        wk = gap_next[seg] if cfg.weekend_flat else np.zeros(1, bool)
        j_wk = int(np.argmax(wk)) if wk.any() else 10 ** 9
        j = min(j_sl, j_tp, j_ts, j_wk)
        if j == 10 ** 9:
            j = end - f
            reason = "EOD"
            x = c[end] if d == 1 else c[end] + spr[end]
        elif j == j_sl:                     # stop first on ties (conservative)
            reason = "SL"
            if d == 1:
                x = (min(sl, os_[j]) if j > 0 else sl) - slip
            else:
                x = (max(sl, os_[j] + ss[j]) if j > 0 else sl) + slip
        elif j == j_tp:
            reason = "TP"
            x = tp
        elif j == j_ts:
            reason = "TIME"
            x = os_[j] if d == 1 else os_[j] + ss[j]
        else:                               # flat at the close of the last bar before a weekend/holiday gap
            reason = "WEEKEND"
            x = c[f + j] if d == 1 else c[f + j] + ss[j]
        xi = f + j
        r_usd = risk_amount(equity, cfg.initial_balance, cfg.risk_pct, cfg.compounding)
        lots = lots_for_risk(r_usd, risk)
        pnl = trade_pnl(d, fill, x, lots, cfg.commission_per_lot)
        equity += pnl
        per_session[key] = per_session.get(key, 0) + 1
        busy_until = xi + 1 if reason != "EOD" else N
        rec = {k: v for k, v in s.items() if k not in ("dir",)}
        rec.update(direction="Long" if d == 1 else "Short", dir=d,
                   entry_i=f, exit_i=xi, entry_time=pd.Timestamp(t[f]), exit_time=pd.Timestamp(t[xi]),
                   entry_price=fill, stop_loss=sl, take_profit=tp, exit_price=x, exit_reason=reason,
                   risk_price=risk, rr_planned=abs(tp - fill) / risk, lots=lots, risk_usd=r_usd,
                   pnl=pnl, R=pnl / r_usd if r_usd else 0.0, equity=equity,
                   duration_min=(t[xi] - t[f]) / np.timedelta64(1, "m"), session_key=key)
        trades.append(rec)
    df = pd.DataFrame(trades)
    if len(df):
        df = _annotate(df, ctx, cfg)
    return df


def _target(s, cfg: BacktestConfig, fill, risk, d):
    """fixed_rr -> fill +/- rr*risk. Structural targets must exist, be on the right side and pay >= min_rr."""
    if cfg.tp_method == "fixed_rr":
        return fill + d * cfg.rr * risk
    tp = s.get("tp_struct", np.nan)
    if tp is None or np.isnan(tp) or (tp - fill) * d <= 0:
        return None
    if abs(tp - fill) / risk < cfg.min_rr:
        return None
    return tp


def _annotate(df: pd.DataFrame, ctx: Context, cfg: BacktestConfig) -> pd.DataFrame:
    idx = pd.DatetimeIndex(df.entry_time)
    fl = session_flags(idx)
    nyt = ny_time(idx)
    df["session"] = np.select([fl["Overlap"], fl["London"], fl["New York"], fl["Asian"]],
                              ["Overlap", "London", "New York", "Asian"], "Off-hours")
    df["in_london"] = fl["London"].values
    df["in_newyork"] = fl["New York"].values
    df["weekday"] = nyt.day_name()
    df["year"] = nyt.year
    df["month"] = nyt.month
    df["result"] = np.where(df.R > 0, "Win", "Loss")
    df["rr_setting"] = cfg.rr if cfg.tp_method == "fixed_rr" else np.nan
    df["entry_tf"] = cfg.entry_tf
    df["ref_range"] = cfg.ref_range if cfg.strategy != "ICT" else "-"
    df["setup"] = df.apply(lambda r: _setup_name(r), axis=1)
    return df


def _setup_name(r):
    side = "Bull" if r["dir"] == 1 else "Bear"
    if r["strategy"] == "CRT":
        return f"{side} CRT {r.get('ref_kind', '')} sweep+close-inside"
    lt = r.get("ltype", "")
    bos = " +BOS" if r.get("bos") else ""
    return f"{side} {lt} sweep > MSS > FVG{bos}" if r["strategy"] == "ICT" else f"{side} CRT-{r.get('ref_kind','')} sweep > MSS > FVG{bos}"


def run_backtest(md: MarketData, cfg: BacktestConfig, news_ny=None, cache: dict | None = None):
    """Convenience wrapper: generate (cached) setups and simulate."""
    key = cfg.signal_key()
    if cache is not None and key in cache:
        setups, ctx = cache[key]
    else:
        ctx = cache.get(("ctx", cfg.swing_len, cfg.disp_body_atr, cfg.disp_body_ratio)) if cache else None
        setups, ctx = generate_setups(md, cfg, ctx)
        if cache is not None:
            cache[key] = (setups, ctx)
            cache[("ctx", cfg.swing_len, cfg.disp_body_atr, cfg.disp_body_ratio)] = ctx
    return simulate(setups, ctx, cfg, news_ny), ctx
