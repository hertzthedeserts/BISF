"""
Python port of XAUUSD_MultiStrategy.pine for backtesting on MT5 history.

Faithful to the Pine defaults:
  - chart TF from CSV (M15 or H1), DXY + HTF on 4H via non-repainting [1] logic
  - DXY synthesised from the 6 ICE weights (EURUSD, USDJPY, GBPUSD, USDCAD, USDSEK, USDCHF)
  - signal at bar close, market entry next bar open, ATR stop / R targets from signal close
  - TradingView intrabar path rule (open nearer high -> O-H-L-C, else O-L-H-C)
  - commission $0.035/oz per side, slippage $0.10 on market + stop fills
  - optional real spread cost from MT5 spread column (TV does not model spread)

Usage: python backtest.py M15 [--spread] [--scale] [--min N]
"""
import sys, json
import numpy as np, pandas as pd

TF = sys.argv[1] if len(sys.argv) > 1 else "M15"
USE_SPREAD = "--spread" in sys.argv
SCALE = "--scale" in sys.argv
MIN_SCORE = int(sys.argv[sys.argv.index("--min") + 1]) if "--min" in sys.argv else 4
P = dict(dxyLen=50, dxySlope=5, emaF=20, emaS=50, pbTol=0.3, pbLook=3, pinRatio=2.0,
         htfLen=50, asiaBuf=0.10, asiaMax=0.8, swL=10, swR=5, retTol=0.25, retWin=12,
         rsiLen=14, rsiOB=70, rsiOS=30, minScore=MIN_SCORE, cooldown=5, atrLen=14, slMult=1.5,
         riskPct=1.0, tpR=2.0, volLen=100, volMin=0.6, volMax=2.0, qtyStep=1.0,
         capital=10000.0, comm=0.035, slip=0.10, margin=0.05)
if "--asiamax" in sys.argv: P["asiaMax"] = float(sys.argv[sys.argv.index("--asiamax") + 1])

# ---------------------------------------------------------------- data
def load(sym):
    df = pd.read_csv(f"{sym}_{TF}.csv", parse_dates=["time"])
    # MT5 server time = New York time + 7h  ->  convert to UTC
    ny = (df["time"] - pd.Timedelta(hours=7)).dt.tz_localize("America/New_York", ambiguous="NaT", nonexistent="shift_forward")
    df["utc"] = ny.dt.tz_convert("UTC").dt.tz_localize(None)
    return df.dropna(subset=["utc"]).drop_duplicates("utc").set_index("utc")

g = load("XAUUSD")
fx = {s: load(s)["close"] for s in ["EURUSD", "USDJPY", "GBPUSD", "USDCAD", "USDSEK", "USDCHF"]}
fxdf = pd.DataFrame(fx).reindex(g.index.union(pd.DataFrame(fx).index)).ffill().reindex(g.index)
dxy = (50.14348112 * fxdf.EURUSD ** -0.576 * fxdf.USDJPY ** 0.136 * fxdf.GBPUSD ** -0.119
       * fxdf.USDCAD ** 0.091 * fxdf.USDSEK ** 0.042 * fxdf.USDCHF ** 0.036)

o, h, l, c = (g[k].to_numpy(float) for k in ("open", "high", "low", "close"))
spread_px = g["spread"].to_numpy(float) * 0.01
t = g.index
n = len(g)

# ---------------------------------------------------------------- indicators (TradingView definitions)
def ema(x, L): return pd.Series(x).ewm(span=L, adjust=False).mean().to_numpy()
def rma(x, L): return pd.Series(x).ewm(alpha=1 / L, adjust=False).mean().to_numpy()
tr = np.maximum(h - l, np.maximum(abs(h - np.roll(c, 1)), abs(l - np.roll(c, 1)))); tr[0] = h[0] - l[0]
atr = rma(tr, P["atrLen"])
emaF, emaS = ema(c, P["emaF"]), ema(c, P["emaS"])
d = np.diff(c, prepend=c[0])
rs = rma(np.maximum(d, 0), P["rsiLen"]) / np.where(rma(np.maximum(-d, 0), P["rsiLen"]) == 0, 1e-12, rma(np.maximum(-d, 0), P["rsiLen"]))
rsi = 100 - 100 / (1 + rs)
atrAvg = pd.Series(atr).rolling(P["volLen"]).mean().to_numpy()
# daily ATR of the previous completed day (mirrors Pine request.security "D" [1])
_d = g.resample("1D").agg({"high": "max", "low": "min", "close": "last"}).dropna()
_tr = np.maximum(_d.high - _d.low, np.maximum(abs(_d.high - _d.close.shift()), abs(_d.low - _d.close.shift())))
dATR = _tr.ewm(alpha=1 / P["atrLen"], adjust=False).mean().shift(1).reindex(t.floor("1D")).to_numpy()

# 4H non-repainting: value of the previous COMPLETED 4H bar
def htf_prev(series, L, slope=0):
    s4 = pd.Series(series, index=t).resample("4h").last().dropna()
    e4 = s4.ewm(span=L, adjust=False).mean()
    k = s4.index.searchsorted(t.floor("4h"))          # index of current 4H bar
    k = np.clip(k, 0, len(s4) - 1)
    def at(arr, off):
        idx = k - off
        out = np.where(idx >= 0, arr[np.clip(idx, 0, None)], np.nan)
        return out
    return at(s4.to_numpy(), 1), at(e4.to_numpy(), 1), at(e4.to_numpy(), 1 + slope)

dxyC, dxyE, dxyEP = htf_prev(dxy.to_numpy(), P["dxyLen"], P["dxySlope"])
htfC, htfE, _ = htf_prev(c, P["htfLen"])
bias = np.where((dxyC < dxyE) & (dxyE < dxyEP), 1, np.where((dxyC > dxyE) & (dxyE > dxyEP), -1, 0))
bias[np.isnan(dxyEP)] = 0
htfUp, htfDn = htfC > htfE, htfC < htfE

upTrend = (c > emaF) & (emaF > emaS); dnTrend = (c < emaF) & (emaF < emaS)
body = abs(c - o); rng = h - l
uw = h - np.maximum(o, c); lw = np.minimum(o, c) - l
o1, c1, h1, l1 = np.roll(o, 1), np.roll(c, 1), np.roll(h, 1), np.roll(l, 1)
bullRev = ((c > o) & (c1 < o1) & (c >= o1) & (o <= c1)) | ((rng > 0) & (lw >= P["pinRatio"] * body) & (lw >= .5 * rng) & (c >= l + .5 * rng)) | ((c > o) & (c > h1))
bearRev = ((c < o) & (c1 > o1) & (c <= o1) & (o >= c1)) | ((rng > 0) & (uw >= P["pinRatio"] * body) & (uw >= .5 * rng) & (c <= h - .5 * rng)) | ((c < o) & (c < l1))
lowN = pd.Series(l).rolling(P["pbLook"], min_periods=1).min().to_numpy()
highN = pd.Series(h).rolling(P["pbLook"], min_periods=1).max().to_numpy()
pbLong = upTrend & (lowN <= emaF + P["pbTol"] * atr) & bullRev & (c > emaF)
pbShort = dnTrend & (highN >= emaF - P["pbTol"] * atr) & bearRev & (c < emaF)
if "--nopb" in sys.argv: pbLong = pbLong & False; pbShort = pbShort & False

mins = t.hour * 60 + t.minute
isIntra = TF in ("M15", "H1", "M5", "M30")
inAsia = isIntra & (mins < 8 * 60)
inLondon = isIntra & (mins >= 8 * 60) & (mins < 11 * 60)

# swing pivots (TV: confirmed swR bars later)
swingHi = np.full(n, np.nan); swingLo = np.full(n, np.nan)
L_, R_ = P["swL"], P["swR"]; sh = sl = np.nan
for i in range(n):
    cidx = i - R_
    if cidx - L_ >= 0:
        win_h = h[cidx - L_:i + 1]; win_l = l[cidx - L_:i + 1]
        if h[cidx] > h[cidx - L_:cidx].max() and h[cidx] >= h[cidx + 1:i + 1].max(): sh = h[cidx]
        if l[cidx] < l[cidx - L_:cidx].min() and l[cidx] <= l[cidx + 1:i + 1].min(): sl = l[cidx]
    swingHi[i], swingLo[i] = sh, sl

class Level:
    def __init__(s): s.upL = s.upB = s.dnL = s.dnB = None
    def step(s, i, lvl, tol, win):
        bu = lvl == lvl and c[i] > lvl and c[i - 1] <= lvl
        bd = lvl == lvl and c[i] < lvl and c[i - 1] >= lvl
        if bu: s.upL, s.upB = lvl, i
        if bd: s.dnL, s.dnB = lvl, i
        ru = s.upL is not None and i > s.upB and i - s.upB <= win and l[i] <= s.upL + tol and c[i] > s.upL and c[i] > o[i]
        rd = s.dnL is not None and i > s.dnB and i - s.dnB <= win and h[i] >= s.dnL - tol and c[i] < s.dnL and c[i] < o[i]
        if ru or (s.upB is not None and i - s.upB > win): s.upL = s.upB = None
        if rd or (s.dnB is not None and i - s.dnB > win): s.dnL = s.dnB = None
        return ru, rd    # mode = "Retest" (Pine default)

# ---------------------------------------------------------------- main loop
lvH, lvL = Level(), Level()
aHi = aLo = rHi = rLo = np.nan; usedL = usedS = False
lastSig = -10**9
equity = P["capital"]; pos = None; trades = []; eq_curve = []
pending = None  # signal waiting for next-bar open
maxS = 5

def fill_exit(pos, i):
    """check SL/TP on bar i using TV path rule; returns list of (price, fraction, kind)"""
    path = [o[i], h[i], l[i], c[i]] if (h[i] - o[i]) < (o[i] - l[i]) else [o[i], l[i], h[i], c[i]]
    out = []
    for a, b in zip(path[:-1], path[1:]):
        lo_, hi_ = min(a, b), max(a, b)
        # stop first if both inside the same segment in the direction of travel
        for tgt in list(pos["tps"]):
            pass
        events = []
        if lo_ <= pos["sl"] <= hi_: events.append((abs(pos["sl"] - a), "SL", pos["sl"]))
        for j, tp in enumerate(pos["tps"]):
            if lo_ <= tp[0] <= hi_: events.append((abs(tp[0] - a), f"TP{j}", tp[0]))
        for _, kind, px in sorted(events):
            if pos["rem"] <= 1e-9: break
            if kind == "SL":
                out.append((px, pos["rem"], "SL")); pos["rem"] = 0
            else:
                j = int(kind[2:]); frac = pos["tps"][j][1]
                if frac > 0:
                    f = min(frac, pos["rem"]); out.append((px, f, "TP")); pos["rem"] -= f; pos["tps"][j] = (px, 0)
        if pos["rem"] <= 1e-9: break
    return out

for i in range(1, n):
    # --- 1) execute pending entry at this bar's open, then manage exits
    if pending is not None and pos is None:
        side, slp, tps, qty, setup, score = pending
        slip = P["slip"] * side
        entry = o[i] + slip + (spread_px[i] * side if USE_SPREAD and side > 0 else 0)
        pos = dict(side=side, entry=entry, sl=slp, tps=tps, qty=qty, rem=1.0, i=i, setup=setup,
                   score=score, risk=abs(o[i] - slp) * qty, pnl=0.0, t=t[i],
                   spread=spread_px[i] if USE_SPREAD else 0.0)
        equity -= P["comm"] * qty
        pos["pnl"] -= P["comm"] * qty
    pending = None
    if pos is not None:
        for px, frac, kind in fill_exit(pos, i):
            q = pos["qty"] * frac
            ex = px - (P["slip"] * pos["side"] if kind == "SL" else 0)
            if USE_SPREAD and pos["side"] < 0: ex += pos["spread"]           # short covers at ask
            pnl = (ex - pos["entry"]) * pos["side"] * q - P["comm"] * q
            equity += pnl; pos["pnl"] += pnl
        if pos["rem"] <= 1e-9:
            pos["pnl"] -= P["comm"] * 0  # entry comm already counted
            trades.append(dict(entry_time=pos["t"], exit_time=t[i], side="L" if pos["side"] > 0 else "S",
                               setup=pos["setup"], score=pos["score"], qty=pos["qty"], pnl=pos["pnl"],
                               R=pos["pnl"] / (pos["risk"] if pos["risk"] > 0 else np.nan)))
            pos = None

    # --- 2) signal logic on bar i close
    a = atr[i]
    if inAsia[i] and not inAsia[i - 1]:
        aHi, aLo, rHi, rLo, usedL, usedS = h[i], l[i], np.nan, np.nan, False, False
    elif inAsia[i]:
        aHi, aLo = max(aHi, h[i]), min(aLo, l[i])
    if (not inAsia[i]) and inAsia[i - 1]:
        rHi, rLo = aHi, aLo
    rangeOK = rHi == rHi and dATR[i] == dATR[i] and (rHi - rLo) <= P["asiaMax"] * dATR[i]
    bu = inLondon[i] and rangeOK and not usedL and c[i] > rHi + P["asiaBuf"] * a
    bd = inLondon[i] and rangeOK and not usedS and c[i] < rLo - P["asiaBuf"] * a
    if bu: usedL = True
    if bd: usedS = True
    asiaLong = bu and bias[i] >= 0 and htfUp[i]
    asiaShort = bd and bias[i] <= 0 and htfDn[i]

    tol = P["retTol"] * a
    lvlLong, _ = lvH.step(i, swingHi[i], tol, P["retWin"])
    _, lvlShort = lvL.step(i, swingLo[i], tol, P["retWin"])

    ratio = a / atrAvg[i] if atrAvg[i] == atrAvg[i] and atrAvg[i] > 0 else np.nan
    volOK = ratio == ratio and P["volMin"] <= ratio <= P["volMax"]
    trigL = pbLong[i] or asiaLong or lvlLong
    trigS = pbShort[i] or asiaShort or lvlShort
    momL = 50 < rsi[i] < P["rsiOB"]; momS = P["rsiOS"] < rsi[i] < 50
    sL = int(bias[i] == 1) + int(upTrend[i]) + int(htfUp[i]) + int(trigL) + int(momL)
    sS = int(bias[i] == -1) + int(dnTrend[i]) + int(htfDn[i]) + int(trigS) + int(momS)
    cool = i - lastSig >= P["cooldown"]
    longSig = trigL and sL >= P["minScore"] and volOK and cool and bias[i] != -1
    shortSig = trigS and sS >= P["minScore"] and volOK and cool and bias[i] != 1
    if longSig and shortSig:
        longSig, shortSig = sL > sS, sS > sL
    if longSig or shortSig:
        lastSig = i
    if pos is None and (longSig or shortSig) and i + 1 < n:
        side = 1 if longSig else -1
        sd = P["slMult"] * a
        raw = equity * P["riskPct"] / 100 / sd
        qty = max(np.floor(raw / P["qtyStep"]) * P["qtyStep"], P["qtyStep"])
        qty = min(qty, np.floor(equity / (c[i] * P["margin"])))      # margin cap
        slp = c[i] - side * sd
        if SCALE:
            tps = [(c[i] + side * r * sd, f) for r, f in ((1.5, .33), (2.0, .33), (3.0, .34))]
        else:
            tps = [(c[i] + side * P["tpR"] * sd, 1.0)]
        setup = "+".join(k for k, v in (("PB", pbLong[i] if side > 0 else pbShort[i]),
                                         ("ASIA", asiaLong if side > 0 else asiaShort),
                                         ("LVL", lvlLong if side > 0 else lvlShort)) if v)
        pending = (side, slp, tps, qty, setup, sL if side > 0 else sS)
    eq_curve.append((t[i], equity))

# ---------------------------------------------------------------- report
T = pd.DataFrame(trades)
eq = pd.Series([e for _, e in eq_curve], index=[x for x, _ in eq_curve])
dd = (eq / eq.cummax() - 1).min() * 100
def stats(df):
    if len(df) == 0: return dict(trades=0)
    w = df[df.pnl > 0]; lo = df[df.pnl <= 0]
    return dict(trades=len(df), win_rate=round(len(w) / len(df) * 100, 1),
                pf=round(w.pnl.sum() / -lo.pnl.sum(), 2) if lo.pnl.sum() < 0 else None,
                avg_R=round(df.R.mean(), 3), total_R=round(df.R.sum(), 1), net=round(df.pnl.sum(), 0))
res = dict(tf=TF, spread=USE_SPREAD, scale=SCALE, min_score=MIN_SCORE,
           period=f"{t[0]:%Y-%m-%d} -> {t[-1]:%Y-%m-%d}",
           start_equity=P["capital"], end_equity=round(equity, 0),
           return_pct=round((equity / P["capital"] - 1) * 100, 1), max_dd_pct=round(dd, 1),
           overall=stats(T))
if len(T):
    res["by_side"] = {k: stats(v) for k, v in T.groupby("side")}
    res["by_setup"] = {k: stats(v) for k, v in T.groupby("setup")}
    res["by_year"] = {str(k): stats(v) for k, v in T.groupby(T.entry_time.dt.year)}
tag = f"{TF}{'_nopb' if '--nopb' in sys.argv else ''}_am{P['asiaMax']:g}{'_spread' if USE_SPREAD else ''}{'_scale' if SCALE else ''}_min{MIN_SCORE}"
T.to_csv(f"trades_{tag}.csv", index=False)
eq.to_csv(f"equity_{tag}.csv", header=["equity"])
print(json.dumps(res, indent=1, default=str))
