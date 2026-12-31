"""
Strategy B - mechanical ICT model.

1. Liquidity   PDH/PDL, previous session H/L, confirmed M15 swing highs/lows and
               equal highs/lows (see structure.liquidity_levels).
2. Sweep       entry-TF bar trades through an active liquidity level.
3. Displacement + 4. MSS   see structure.detect_sweep_mss_fvg (closing break of the
               last confirmed entry-TF swing within mss_window_bars, with a displacement candle).
   BOS         recorded when the M15 structure state already points in the trade direction.
5. FVG         3-candle imbalance inside the displacement leg.
6. Entry       limit at fvg_entry_level of the FVG (0.5 = consequent encroachment);
               optional order-block entry, premium/discount and OTE (62-79% fib) filters.
7. Stop        beyond the sweep extreme (+buffer) or ATR stop.
8. Target      fixed RR, or the nearest opposing liquidity pool beyond the leg ('liquidity').
"""
from __future__ import annotations

import numpy as np

from config import BacktestConfig
from data_loader import MarketData
from structure import Context, liquidity_levels, detect_sweep_mss_fvg


def generate(md: MarketData, ctx: Context, cfg: BacktestConfig) -> list[dict]:
    lv = liquidity_levels(md, ctx, cfg)
    setups = detect_sweep_mss_fvg(ctx, lv, cfg, "ICT")
    act = lv.act.values.astype("datetime64[ns]")
    exp = lv.exp.values.astype("datetime64[ns]")
    px, side = lv.price.values, lv.side.values
    for s in setups:
        tp = np.nan
        if cfg.tp_method in ("liquidity", "range_opposite", "midpoint"):
            ti = ctx.t[s["signal_i"]]
            live = (act <= ti) & (exp > ti)
            if s["dir"] == -1:
                cands = px[live & (side == -1) & (px < s["leg_ext"])]
                tp = cands.max() if len(cands) else np.nan
            else:
                cands = px[live & (side == 1) & (px > s["leg_ext"])]
                tp = cands.min() if len(cands) else np.nan
        s["tp_struct"] = tp
    return setups
