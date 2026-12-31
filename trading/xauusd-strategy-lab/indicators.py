"""
Objective, mathematically defined market-structure tools. All arrays are numpy.
Nothing here looks into the future: every value at index i uses bars <= i,
and swing points are only "known" `n` bars after the pivot bar.

Definitions
-----------
ATR(14)          Wilder average true range.
Swing high (n)   bar j with high[j] > max(high[j-n:j]) and high[j] >= max(high[j+1:j+n+1]);
                 confirmed (usable) at bar j+n.  Swing low mirrored.
Equal highs      two confirmed swing highs whose prices differ by <= eq_tol * ATR.
Bullish FVG @i   low[i] > high[i-2]   zone = [high[i-2], low[i]]   (3-candle imbalance)
Bearish FVG @i   high[i] < low[i-2]   zone = [high[i], low[i-2]]
Displacement     |close-open| >= k * ATR(14)[i-1] and |close-open| / (high-low) >= r
MSS (bearish)    after a buy-side sweep, a candle CLOSES below the most recent confirmed
                 swing low that existed at the time of the sweep. Bullish mirrored.
BOS              a close beyond the last confirmed swing in the direction of the prevailing
                 structure (used for the M15 structure state).
Premium/discount midpoint of the dealing range (sweep extreme -> leg extreme); shorts only
                 above it (premium), longs only below it (discount).
OTE              entry between 62% and 79% retracement of the displacement leg.
Order block      last opposite-coloured candle before the displacement leg.
HTF bias         +1 if the last COMPLETED H4 close > EMA(50) of H4 closes, else -1.
"""
from __future__ import annotations

import numpy as np
import pandas as pd


def atr(h, l, c, n=14):
    pc = np.r_[c[0], c[:-1]]
    tr = np.maximum(h - l, np.maximum(np.abs(h - pc), np.abs(l - pc)))
    return pd.Series(tr).ewm(alpha=1 / n, adjust=False).mean().values


def ema(x, n):
    return pd.Series(x).ewm(span=n, adjust=False).mean().values


def swing_pivots(h, l, n=2):
    """Boolean arrays marking pivot bars (NOT the confirmation bar)."""
    s_h, s_l = pd.Series(h), pd.Series(l)
    left_max = s_h.shift(1).rolling(n).max()
    right_max = s_h[::-1].shift(1).rolling(n).max()[::-1]
    left_min = s_l.shift(1).rolling(n).min()
    right_min = s_l[::-1].shift(1).rolling(n).min()[::-1]
    ph = ((s_h > left_max) & (s_h >= right_max)).fillna(False).values
    pl = ((s_l < left_min) & (s_l <= right_min)).fillna(False).values
    return ph, pl


def last_confirmed(price, pivots, n):
    """For each bar i: price & pivot-index of the most recent pivot confirmed by bar i (pivot j, j+n <= i)."""
    N = len(price)
    idx = np.where(pivots, np.arange(N), -1)
    conf = np.full(N, -1)
    conf[n:] = idx[:-n] if n > 0 else idx
    conf = np.maximum.accumulate(conf)
    val = np.where(conf >= 0, price[np.clip(conf, 0, None)], np.nan)
    return val, conf


def fvgs(h, l):
    bull = np.zeros(len(h), bool)
    bear = np.zeros(len(h), bool)
    bull[2:] = l[2:] > h[:-2]
    bear[2:] = h[2:] < l[:-2]
    bull_lo = np.r_[np.nan, np.nan, h[:-2]]
    bull_hi = l.copy()
    bear_lo = h.copy()
    bear_hi = np.r_[np.nan, np.nan, l[:-2]]
    return bull, bear, bull_lo, bull_hi, bear_lo, bear_hi


def displacement(o, h, l, c, a, k=1.0, r=0.6):
    body = np.abs(c - o)
    rng = np.maximum(h - l, 1e-9)
    a_prev = np.r_[a[0], a[:-1]]
    strong = (body >= k * a_prev) & (body / rng >= r)
    return strong & (c > o), strong & (c < o)


def structure_state(h, l, c, n=3):
    """+1 / -1 market structure (last BOS direction) on a single timeframe, causal."""
    ph, pl = swing_pivots(h, l, n)
    sh, _ = last_confirmed(h, ph, n)
    sl, _ = last_confirmed(l, pl, n)
    state = np.zeros(len(c))
    cur = 0
    for i in range(len(c)):
        if not np.isnan(sh[i]) and c[i] > sh[i]:
            cur = 1
        elif not np.isnan(sl[i]) and c[i] < sl[i]:
            cur = -1
        state[i] = cur
    return state


def asof(decision_times: np.ndarray, avail_times: np.ndarray, values: np.ndarray, fill=np.nan):
    """Value of the latest item with avail_time <= decision_time (no look-ahead)."""
    pos = np.searchsorted(avail_times, decision_times, side="right") - 1
    out = np.where(pos >= 0, values[np.clip(pos, 0, None)], fill)
    return out


def htf_bias(bars_index: pd.DatetimeIndex, bar_minutes: int, h4: pd.DataFrame, ema_len=50):
    """H4 close vs EMA bias, known at the CLOSE of each entry bar."""
    e = ema(h4.close.values, ema_len)
    b = np.where(h4.close.values > e, 1.0, -1.0)
    avail = (h4.index + pd.Timedelta(hours=4)).values
    decide = (bars_index + pd.Timedelta(minutes=bar_minutes)).values
    return asof(decide, avail, b, 0.0)
