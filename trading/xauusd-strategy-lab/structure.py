"""
Shared market context, reference ranges, liquidity pools and the
sweep -> displacement -> MSS -> FVG detector used by the ICT and CRT+ICT models.
"""
from __future__ import annotations

from dataclasses import dataclass

import numpy as np
import pandas as pd

import indicators as ind
from config import BacktestConfig
from data_loader import MarketData, TF_MINUTES, session_block_id, ny_time

# ---------------------------------------------------------------- context


@dataclass
class Context:
    index: pd.DatetimeIndex
    t: np.ndarray
    minutes: int
    o: np.ndarray
    h: np.ndarray
    l: np.ndarray
    c: np.ndarray
    spread_pts: np.ndarray
    atr: np.ndarray
    sw_hi: np.ndarray        # last confirmed swing-high price at bar i
    sw_hi_i: np.ndarray
    sw_lo: np.ndarray
    sw_lo_i: np.ndarray
    bull_fvg: np.ndarray
    bear_fvg: np.ndarray
    bull_lo: np.ndarray
    bull_hi: np.ndarray
    bear_lo: np.ndarray
    bear_hi: np.ndarray
    disp_up: np.ndarray
    disp_dn: np.ndarray
    bias: np.ndarray
    m15_state: np.ndarray
    block_name: np.ndarray
    block_key: np.ndarray


def build_context(md: MarketData, cfg: BacktestConfig) -> Context:
    b = md.bars
    o, h, l, c = (b[k].values.astype(float) for k in ("open", "high", "low", "close"))
    a = ind.atr(h, l, c, 14)
    ph, pl = ind.swing_pivots(h, l, cfg.swing_len)
    sh, shi = ind.last_confirmed(h, ph, cfg.swing_len)
    sl, sli = ind.last_confirmed(l, pl, cfg.swing_len)
    bull, bear, bl, bh, rl, rh = ind.fvgs(h, l)
    du, dd = ind.displacement(o, h, l, c, a, cfg.disp_body_atr, cfg.disp_body_ratio)
    minutes = TF_MINUTES[md.base_tf]
    bias = ind.htf_bias(b.index, minutes, md.h4, cfg.htf_ema)
    m = md.m15
    st = ind.structure_state(m.high.values, m.low.values, m.close.values, 3)
    m15_state = ind.asof((b.index + pd.Timedelta(minutes=minutes)).values,
                         (m.index + pd.Timedelta(minutes=15)).values, st, 0.0)
    bn, bk = session_block_id(b.index)
    return Context(b.index, b.index.values, minutes, o, h, l, c, b.spread.values.astype(float), a,
                   sh, shi, sl, sli, bull, bear, bl, bh, rl, rh, du, dd, bias, m15_state, bn, bk)


# ---------------------------------------------------------------- reference ranges


def reference_ranges(md: MarketData, kind: str) -> pd.DataFrame:
    """
    One row per reference candle/range with the window in which it is traded.
      H1 / H4 : reference = completed candle k, traded during candle k+1
      PDR     : reference = previous trading day (server day, closes 17:00 NY), traded the next day
      PSR     : reference = previous session block (Asian/London/New York), traded during the next block
    Columns: ref_t0, ref_t1 (reference span), win_t0, win_t1 (trading window), hi, lo, htf_atr
    """
    if kind in ("H1", "H4", "PDR"):
        df = {"H1": md.h1, "H4": md.h4, "PDR": md.d1}[kind]
        dur = pd.Timedelta(hours={"H1": 1, "H4": 4, "PDR": 24}[kind])
        a = ind.atr(df.high.values, df.low.values, df.close.values, 14)
        t = df.index
        out = pd.DataFrame({
            "ref_t0": t[:-1], "ref_t1": t[:-1] + dur,
            "win_t0": t[1:], "win_t1": t[1:] + dur,
            "hi": df.high.values[:-1], "lo": df.low.values[:-1], "htf_atr": a[:-1],
        })
        if kind == "PDR":  # Sunday stubs (tiny sessions) are not valid reference days
            out = out[(out.win_t0 - out.ref_t1) < pd.Timedelta(days=4)]
        return out.reset_index(drop=True)
    if kind == "PSR":
        b = md.bars
        name, key = session_block_id(b.index)
        g = pd.DataFrame({"high": b.high.values, "low": b.low.values, "t": b.index, "key": key, "name": name})
        g = g[g.name != "Off"]
        agg = g.groupby("key", sort=False).agg(hi=("high", "max"), lo=("low", "min"),
                                               t0=("t", "first"), t1=("t", "last"))
        agg = agg.sort_values("t0")
        step = pd.Timedelta(minutes=TF_MINUTES[md.base_tf])
        h1a = ind.atr(md.h1.high.values, md.h1.low.values, md.h1.close.values, 14)
        h1_atr = ind.asof(agg.t1.values, md.h1.index.values, h1a)
        out = pd.DataFrame({
            "ref_t0": agg.t0.values[:-1], "ref_t1": agg.t1.values[:-1] + step,
            "win_t0": agg.t0.values[1:], "win_t1": agg.t1.values[1:] + step,
            "hi": agg.hi.values[:-1], "lo": agg.lo.values[:-1], "htf_atr": h1_atr[:-1] * 2.0,
        })
        out = out[(out.win_t0 - out.ref_t1) < pd.Timedelta(hours=12)]
        return out.reset_index(drop=True)
    raise ValueError(kind)


# ---------------------------------------------------------------- liquidity pools


def liquidity_levels(md: MarketData, ctx: Context, cfg: BacktestConfig) -> pd.DataFrame:
    """
    Liquidity pools for the ICT model, each with the time it becomes known (act) and expires (exp).
      PDH/PDL  previous day high/low      active during the next trading day
      PSH/PSL  previous session high/low  active for the next 16 hours
      SWH/SWL  confirmed M15 swing high/low (fractal 3)  active for `liq_lookback_days`
      EQH/EQL  a swing high/low within eq_tol*ATR(M15) of an earlier still-active one
    side = +1 for buy-side liquidity (above price, swept by highs), -1 for sell-side.
    """
    rows = []
    d = md.d1
    t = d.index
    for k in range(len(d) - 1):
        nxt_end = t[k + 2] if k + 2 < len(t) else t[k + 1] + pd.Timedelta(days=1)
        rows.append((t[k + 1], nxt_end, d.high.values[k], 1, "PDH"))
        rows.append((t[k + 1], nxt_end, d.low.values[k], -1, "PDL"))
    rr = reference_ranges(md, "PSR")
    for r in rr.itertuples():
        exp = r.ref_t1 + pd.Timedelta(hours=16)
        rows.append((r.ref_t1, exp, r.hi, 1, "PSH"))
        rows.append((r.ref_t1, exp, r.lo, -1, "PSL"))
    m = md.m15
    n = 3
    ph, pl = ind.swing_pivots(m.high.values, m.low.values, n)
    ma = ind.atr(m.high.values, m.low.values, m.close.values, 14)
    life = pd.Timedelta(days=cfg.liq_lookback_days)
    step = pd.Timedelta(minutes=15)
    recent_hi, recent_lo = [], []
    for j in np.where(ph | pl)[0]:
        if j + n >= len(m):
            break
        act = m.index[j + n] + step
        tol = cfg.eq_tol_atr * ma[j]
        if ph[j]:
            p = m.high.values[j]
            recent_hi = [(a_, q) for a_, q in recent_hi if act - a_ < life and q >= p - tol]  # unbroken-ish
            typ = "EQH" if any(abs(q - p) <= tol for _, q in recent_hi) else "SWH"
            rows.append((act, act + life, p, 1, typ))
            recent_hi.append((act, p))
        if pl[j]:
            p = m.low.values[j]
            recent_lo = [(a_, q) for a_, q in recent_lo if act - a_ < life and q <= p + tol]
            typ = "EQL" if any(abs(q - p) <= tol for _, q in recent_lo) else "SWL"
            rows.append((act, act + life, p, -1, typ))
            recent_lo.append((act, p))
    lv = pd.DataFrame(rows, columns=["act", "exp", "price", "side", "type"]).sort_values("act")
    return lv.reset_index(drop=True)


# ---------------------------------------------------------------- SMC detector

PRIORITY = {"CRT": 6, "EQH": 5, "EQL": 5, "PDH": 4, "PDL": 4, "PSH": 3, "PSL": 3, "SWH": 2, "SWL": 2}


def detect_sweep_mss_fvg(ctx: Context, levels: pd.DataFrame, cfg: BacktestConfig, tag: str):
    """
    Walk forward bar by bar. For each direction keep at most one live sweep candidate.

    Bearish example (bullish is mirrored):
      1. Sweep:   high[i] > an active buy-side level. Candidate opens; extreme = max high since sweep.
                  If price makes a new extreme the MSS/displacement flags reset.
      2. MSS:     a close below the last swing low confirmed at the time of the sweep,
                  within cfg.mss_window_bars of the sweep.
      3. Displacement: at least one bearish displacement candle between extreme and MSS bar.
      4. FVG:     a bearish FVG (size >= fvg_min_atr*ATR) formed after the extreme, up to the
                  signal bar. Prefer one whose middle candle is the displacement candle.
      5. Close of the signal bar must be back below the swept level.
      Signal: sell-limit at FVG low + fvg_entry_level * FVG height (or OB mean threshold),
              stop beyond the sweep extreme, valid for cfg.order_expiry_bars.
    """
    lv_act = levels.act.values.astype("datetime64[ns]")
    lv_exp = levels.exp.values.astype("datetime64[ns]")
    lv_px = levels.price.values.astype(float)
    lv_side = levels.side.values.astype(int)
    lv_type = levels.type.values
    lv_meta = levels.drop(columns=["act", "exp", "price", "side", "type"], errors="ignore")
    has_meta = len(lv_meta.columns) > 0
    meta_rows = lv_meta.to_dict("records") if has_meta else None

    t, o, h, l, c, a = ctx.t, ctx.o, ctx.h, ctx.l, ctx.c, ctx.atr
    N = len(c)
    ptr = 0
    active = []   # indices into levels
    cand = {1: None, -1: None}
    out = []
    for i in range(N):
        while ptr < len(lv_act) and lv_act[ptr] <= t[i]:
            active.append(ptr)
            ptr += 1
        if active:
            active = [k for k in active if lv_exp[k] > t[i]]
        # ---- sweeps
        swept_up, swept_dn = [], []
        keep = []
        for k in active:
            if lv_side[k] == 1 and h[i] > lv_px[k]:
                swept_up.append(k)
            elif lv_side[k] == -1 and l[i] < lv_px[k]:
                swept_dn.append(k)
            else:
                keep.append(k)
        active = keep
        for d_, sw in ((-1, swept_up), (1, swept_dn)):
            if not sw:
                continue
            k = max(sw, key=lambda q: (PRIORITY.get(lv_type[q], 1), lv_px[q] * -d_))
            ref = ctx.sw_lo[i] if d_ == -1 else ctx.sw_hi[i]
            ref_i = ctx.sw_lo_i[i] if d_ == -1 else ctx.sw_hi_i[i]
            if np.isnan(ref):
                continue
            cand[d_] = dict(dir=d_, lvl=lv_px[k], ltype=lv_type[k], sweep_i=i,
                            ext=h[i] if d_ == -1 else l[i], ext_i=i, ref=ref, ref_i=int(ref_i),
                            mss_i=-1, disp_i=-1, meta=meta_rows[k] if has_meta else {})
        # ---- progress candidates
        for d_ in (-1, 1):
            cd = cand[d_]
            if cd is None:
                continue
            if i - cd["sweep_i"] > cfg.mss_window_bars:
                cand[d_] = None
                continue
            if cd["sweep_i"] != i:
                if (d_ == -1 and h[i] > cd["ext"]) or (d_ == 1 and l[i] < cd["ext"]):
                    cd["ext"] = h[i] if d_ == -1 else l[i]
                    cd["ext_i"] = i
                    cd["mss_i"] = -1
                    cd["disp_i"] = -1
            if i > cd["ext_i"]:
                if (d_ == -1 and ctx.disp_dn[i]) or (d_ == 1 and ctx.disp_up[i]):
                    if cd["disp_i"] < 0:
                        cd["disp_i"] = i
                if cd["mss_i"] < 0 and ((d_ == -1 and c[i] < cd["ref"]) or (d_ == 1 and c[i] > cd["ref"])):
                    cd["mss_i"] = i
            if cd["mss_i"] < 0 or cd["disp_i"] < 0:
                continue
            if (d_ == -1 and c[i] >= cd["lvl"]) or (d_ == 1 and c[i] <= cd["lvl"]):
                continue
            # ---- FVG inside the leg
            lo_k = cd["ext_i"] + 2
            fv = ctx.bear_fvg if d_ == -1 else ctx.bull_fvg
            ks = [k for k in range(lo_k, i + 1) if fv[k]]
            if d_ == -1:
                ks = [k for k in ks if ctx.bear_hi[k] - ctx.bear_lo[k] >= cfg.fvg_min_atr * a[k]]
            else:
                ks = [k for k in ks if ctx.bull_hi[k] - ctx.bull_lo[k] >= cfg.fvg_min_atr * a[k]]
            if not ks:
                continue
            disp_mid = [k for k in ks if (ctx.disp_dn if d_ == -1 else ctx.disp_up)[k - 1]]
            fk = disp_mid[0] if disp_mid else ks[-1]
            f_lo = ctx.bear_lo[fk] if d_ == -1 else ctx.bull_lo[fk]
            f_hi = ctx.bear_hi[fk] if d_ == -1 else ctx.bull_hi[fk]
            # order block: last opposite candle in [sweep_i-5, ext_i]
            ob_i = -1
            for k in range(cd["ext_i"], max(cd["sweep_i"] - 6, -1), -1):
                if (d_ == -1 and c[k] > o[k]) or (d_ == 1 and c[k] < o[k]):
                    ob_i = k
                    break
            if cfg.entry_model == "ob" and ob_i >= 0:
                if d_ == -1:
                    entry = l[ob_i] + cfg.fvg_entry_level * (h[ob_i] - l[ob_i])
                else:
                    entry = h[ob_i] - cfg.fvg_entry_level * (h[ob_i] - l[ob_i])
            else:
                # proximal edge = side nearest current price
                entry = f_lo + cfg.fvg_entry_level * (f_hi - f_lo) if d_ == -1 else f_hi - cfg.fvg_entry_level * (f_hi - f_lo)
            leg_ext = l[cd["ext_i"]:i + 1].min() if d_ == -1 else h[cd["ext_i"]:i + 1].max()
            span = abs(cd["ext"] - leg_ext)
            if span <= 0:
                cand[d_] = None
                continue
            retr = (entry - leg_ext) / span if d_ == -1 else (leg_ext - entry) / span
            if cfg.require_premium_discount and retr < 0.5 - 1e-9 and not cfg.use_ote:
                # FVG must sit in premium (short) / discount (long) of the dealing range
                cand[d_] = None
                continue
            if cfg.use_ote and not (0.62 <= retr <= 0.79):
                cand[d_] = None
                continue
            sl = stop_price(d_, cd["ext"], entry, a[i], cfg)
            out.append(dict(
                strategy=tag, dir=d_, signal_i=i, order="limit", entry=entry, sl=sl,
                expiry_i=min(i + cfg.order_expiry_bars, N - 1),
                level=cd["lvl"], ltype=cd["ltype"], sweep_i=cd["sweep_i"], ext=cd["ext"], ext_i=cd["ext_i"],
                mss_i=cd["mss_i"], mss_level=cd["ref"], mss_ref_i=cd["ref_i"], disp_i=cd["disp_i"],
                fvg_i=fk, fvg_lo=f_lo, fvg_hi=f_hi, ob_i=ob_i,
                ob_lo=l[ob_i] if ob_i >= 0 else np.nan, ob_hi=h[ob_i] if ob_i >= 0 else np.nan,
                leg_ext=leg_ext, bias=ctx.bias[i], m15_state=ctx.m15_state[i],
                bos=bool(ctx.m15_state[i] == d_), **cd["meta"]))
            cand[d_] = None
    return out


def stop_price(d_, extreme, entry, atr_i, cfg: BacktestConfig):
    if cfg.sl_method == "atr":
        return entry - d_ * cfg.sl_atr_mult * atr_i
    buf = cfg.sl_buffer_atr if cfg.sl_method == "sweep" else 0.5
    return extreme - d_ * buf * atr_i
