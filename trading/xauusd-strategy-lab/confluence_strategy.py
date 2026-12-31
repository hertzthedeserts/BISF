"""
Strategy C - CRT + ICT confluence.

1. CRT range      reference candle from cfg.ref_range (H1/H4/PDR/PSR), as in crt_strategy.
2. HTF bias       H4 close vs EMA(50) at the signal bar. Shorts only with bias -1, longs only with +1
                  (cfg.htf_filter=False on this strategy disables it so the effect can be measured;
                  the dashboard keeps it ON by default for CRT+ICT).
3. Liquidity      the CRT range high (buy-side) and low (sell-side) are the only pools used.
4. Sweep          an entry-TF bar trades through the CRT boundary during the trading window.
5-7. Displacement, MSS, FVG  identical objective definitions to the ICT model.
8. Entry          limit at fvg_entry_level of the FVG (default 0.5 = 50%).
9. Stop           beyond the sweep wick (+buffer).
10. Target        opposite CRT boundary (range_opposite, default), the range midpoint,
                  or fixed RR. 'liquidity' = previous day low/high beyond the range.
11. Minimum RR    structural targets must offer >= cfg.min_rr (2.0 by default for this model);
                  with tp_method=fixed_rr the configured RR is used directly.
"""
from __future__ import annotations

import numpy as np
import pandas as pd

from config import BacktestConfig
from data_loader import MarketData
from structure import Context, reference_ranges, detect_sweep_mss_fvg


def generate(md: MarketData, ctx: Context, cfg: BacktestConfig) -> list[dict]:
    rr = reference_ranges(md, cfg.ref_range)
    rr = rr[(rr.hi - rr.lo) >= cfg.crt_min_range_atr * rr.htf_atr].reset_index(drop=True)
    rows = []
    for r in rr.itertuples(index=False):
        meta = dict(ref_hi=r.hi, ref_lo=r.lo, ref_t0=r.ref_t0, ref_t1=r.ref_t1,
                    win_t0=r.win_t0, win_t1=r.win_t1, ref_kind=cfg.ref_range)
        rows.append(dict(act=r.win_t0, exp=r.win_t1, price=r.hi, side=1, type="CRT", **meta))
        rows.append(dict(act=r.win_t0, exp=r.win_t1, price=r.lo, side=-1, type="CRT", **meta))
    lv = pd.DataFrame(rows).sort_values("act").reset_index(drop=True)
    setups = detect_sweep_mss_fvg(ctx, lv, cfg, "CRT+ICT")
    d = md.d1
    d_pos = np.searchsorted(d.index.values, ctx.t, side="right") - 1
    pdh = np.r_[np.nan, d.high.values[:-1]]
    pdl = np.r_[np.nan, d.low.values[:-1]]
    out = []
    for s in setups:
        H, L = s["ref_hi"], s["ref_lo"]
        # MSS close must be back inside the CRT range (already guaranteed by close vs swept level)
        if cfg.tp_method == "midpoint":
            tp = (H + L) / 2
        elif cfg.tp_method == "liquidity":
            dp = d_pos[s["signal_i"]]
            tp = pdl[dp] if s["dir"] == -1 else pdh[dp]
            if np.isnan(tp) or (s["dir"] == -1 and tp >= L) or (s["dir"] == 1 and tp <= H):
                tp = L if s["dir"] == -1 else H
        else:
            tp = L if s["dir"] == -1 else H
        s["tp_struct"] = tp
        out.append(s)
    return out
