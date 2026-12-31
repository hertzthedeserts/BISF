"""
Strategy A - Candle Range Theory (CRT), fully mechanical.

Reference range (cfg.ref_range):
  H1  : the last completed 1-hour candle, traded during the next hour
  H4  : the last completed 4-hour candle, traded during the next 4 hours
  PDR : previous trading day high/low, traded during the next day
  PSR : previous session (Asian/London/New York block) high/low, traded during the next block
Valid range: (high - low) >= crt_min_range_atr * ATR(14) of the reference timeframe.

Bearish CRT (bullish mirrored):
  1. Sweep      an entry-TF bar trades above the range high.
  2. Extreme    highest high from the sweep bar to the confirmation bar.
  3. Rejection  a later-or-same entry-TF bar CLOSES back below the range high...
  4. Confirm    ...and is a bearish candle (close < open). With crt_confirm=close_inside_engulf
                it must also close below the previous bar's low.
  5. Validity   sweep extension (extreme - high) <= crt_max_sweep_frac * range size,
                and the opposite boundary (range low) was not traded before confirmation.
  6. Entry      market order at the open of the next entry-TF bar.
  7. Stop       beyond the sweep extreme + sl_buffer_atr * ATR(14) (or ATR stop).
  8. Target     fixed RR, the opposite range boundary (range_opposite), the range
                midpoint (midpoint), or previous-day low/high (liquidity).
At most one CRT trade per reference range (the first side to confirm).
"""
from __future__ import annotations

import numpy as np

from config import BacktestConfig
from data_loader import MarketData
from structure import Context, reference_ranges, stop_price


def generate(md: MarketData, ctx: Context, cfg: BacktestConfig) -> list[dict]:
    rr = reference_ranges(md, cfg.ref_range)
    rr = rr[(rr.hi - rr.lo) >= cfg.crt_min_range_atr * rr.htf_atr]
    t = ctx.t
    a0 = np.searchsorted(t, rr.win_t0.values.astype("datetime64[ns]"), side="left")
    a1 = np.searchsorted(t, rr.win_t1.values.astype("datetime64[ns]"), side="left")
    # previous-day levels for the 'liquidity' target
    d = md.d1
    pdh = np.r_[np.nan, d.high.values[:-1]]
    pdl = np.r_[np.nan, d.low.values[:-1]]
    d_pos = np.searchsorted(d.index.values, t, side="right") - 1
    o, h, l, c = ctx.o, ctx.h, ctx.l, ctx.c
    N = len(c)
    out = []
    for r, s, e in zip(rr.itertuples(index=False), a0, a1):
        if e - s < 2 or e >= N:
            continue
        H, L = r.hi, r.lo
        size = H - L
        best = None
        for d_ in (-1, 1):
            hh, ll, cc, oo = h[s:e], l[s:e], c[s:e], o[s:e]
            brk = hh > H if d_ == -1 else ll < L
            if not brk.any():
                continue
            j0 = int(np.argmax(brk))
            ext_run = np.maximum.accumulate(hh[j0:]) if d_ == -1 else np.minimum.accumulate(ll[j0:])
            inside = (cc[j0:] < H) & (cc[j0:] < oo[j0:]) if d_ == -1 else (cc[j0:] > L) & (cc[j0:] > oo[j0:])
            if cfg.crt_confirm == "close_inside_engulf":
                prev_l = np.r_[ll[j0 - 1] if j0 > 0 else np.inf, ll[j0:-1]]
                prev_h = np.r_[hh[j0 - 1] if j0 > 0 else -np.inf, hh[j0:-1]]
                inside &= (cc[j0:] < prev_l) if d_ == -1 else (cc[j0:] > prev_h)
            ext_ok = (ext_run - H <= cfg.crt_max_sweep_frac * size) if d_ == -1 else (L - ext_run <= cfg.crt_max_sweep_frac * size)
            opp_hit = np.minimum.accumulate(ll) <= L if d_ == -1 else np.maximum.accumulate(hh) >= H
            ok = inside & ext_ok & ~opp_hit[j0:]
            if not ok.any():
                continue
            j = j0 + int(np.argmax(ok))
            if best is None or j < best[1]:
                best = (d_, j, j0, float(ext_run[j - j0]))
        if best is None:
            continue
        d_, j, j0, ext = best
        gi = s + j
        if gi + 1 >= N:
            continue
        entry_ref = o[gi + 1]
        sl = stop_price(d_, ext, entry_ref, ctx.atr[gi], cfg)
        if cfg.tp_method == "range_opposite":
            tp = L if d_ == -1 else H
        elif cfg.tp_method == "midpoint":
            tp = (H + L) / 2
        elif cfg.tp_method == "liquidity":
            dp = d_pos[gi]
            tp = pdl[dp] if d_ == -1 else pdh[dp]
            if np.isnan(tp) or (d_ == -1 and tp >= entry_ref) or (d_ == 1 and tp <= entry_ref):
                tp = L if d_ == -1 else H
        else:
            tp = np.nan
        out.append(dict(
            strategy="CRT", dir=d_, signal_i=gi, order="market", entry=entry_ref, sl=sl, tp_struct=tp,
            expiry_i=gi + 1, ref_hi=H, ref_lo=L, ref_t0=r.ref_t0, ref_t1=r.ref_t1,
            win_t0=r.win_t0, win_t1=r.win_t1, sweep_i=s + j0, ext=ext, confirm_i=gi,
            ref_kind=cfg.ref_range, bias=ctx.bias[gi]))
    return out
