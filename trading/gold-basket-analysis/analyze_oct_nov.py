# -*- coding: utf-8 -*-
"""Read-only Oct vs Nov 2026 analysis for GoldCycleEA_Basket. No trading, no EA edits."""
import csv, re, math
from datetime import datetime
from pathlib import Path

COW = Path(r"C:\Users\Administrator\OneDrive\Desktop\COWOKER")
AN  = COW / "basket_analysis"
DATA = Path(r"C:\Users\Administrator\AppData\Roaming\MetaQuotes\Terminal\D0E8209F77C8CF37AD8BF550E51FF075")
OUT = AN / "oct_nov_analysis.txt"

def parse_t(s):
    return datetime.strptime(s.strip(), "%Y.%m.%d %H:%M:%S")

def fnum(s):
    if s is None:
        return None
    s = str(s).replace("\xa0", " ").replace(" ", "").strip()
    if s == "":
        return None
    return float(s)

def load_bars(tf):
    rows = []
    with open(AN / f"XAUUSD_m_{tf}_2026.csv", newline="", encoding="ascii") as f:
        for r in csv.DictReader(f):
            rows.append({
                "t": parse_t(r["time"]),
                "o": float(r["open"]), "h": float(r["high"]),
                "l": float(r["low"]), "c": float(r["close"]),
            })
    return rows

def in_month(t, y, m):
    return t.year == y and t.month == m

def mean(xs):
    xs = [x for x in xs if x is not None]
    return sum(xs) / len(xs) if xs else None

def wilder_atr(bars, n=14):
    atr = [None] * len(bars)
    trs = []
    for i, b in enumerate(bars):
        if i == 0:
            tr = b["h"] - b["l"]
        else:
            pc = bars[i - 1]["c"]
            tr = max(b["h"] - b["l"], abs(b["h"] - pc), abs(b["l"] - pc))
        trs.append(tr)
        if i == n - 1:
            atr[i] = sum(trs) / n
        elif i >= n:
            atr[i] = (atr[i - 1] * (n - 1) + tr) / n
    return atr

def ema(vals, n):
    out = [None] * len(vals)
    k = 2.0 / (n + 1)
    seed = None
    acc = 0.0
    for i, v in enumerate(vals):
        if i < n - 1:
            acc += v
        elif i == n - 1:
            seed = (acc + v) / n
            out[i] = seed
        else:
            seed = v * k + seed * (1 - k)
            out[i] = seed
    return out

def wilder_adx(bars, n=14):
    plus_dm = [0.0] * len(bars)
    minus_dm = [0.0] * len(bars)
    tr = [0.0] * len(bars)
    for i in range(1, len(bars)):
        up = bars[i]["h"] - bars[i - 1]["h"]
        dn = bars[i - 1]["l"] - bars[i]["l"]
        plus_dm[i] = up if (up > dn and up > 0) else 0.0
        minus_dm[i] = dn if (dn > up and dn > 0) else 0.0
        pc = bars[i - 1]["c"]
        tr[i] = max(bars[i]["h"] - bars[i]["l"], abs(bars[i]["h"] - pc), abs(bars[i]["l"] - pc))
    atr = [None] * len(bars)
    s_p = [None] * len(bars)
    s_m = [None] * len(bars)
    dx = [None] * len(bars)
    adx = [None] * len(bars)
    plus_di = [None] * len(bars)
    minus_di = [None] * len(bars)
    if len(bars) <= 2 * n:
        return adx, plus_di, minus_di
    atr[n] = sum(tr[1:n + 1]) / n
    s_p[n] = sum(plus_dm[1:n + 1]) / n
    s_m[n] = sum(minus_dm[1:n + 1]) / n
    def di_dx(i):
        pdi = 100.0 * s_p[i] / atr[i] if atr[i] else 0.0
        mdi = 100.0 * s_m[i] / atr[i] if atr[i] else 0.0
        denom = pdi + mdi
        d = 100.0 * abs(pdi - mdi) / denom if denom else 0.0
        plus_di[i] = pdi
        minus_di[i] = mdi
        dx[i] = d
    di_dx(n)
    for i in range(n + 1, len(bars)):
        atr[i] = (atr[i - 1] * (n - 1) + tr[i]) / n
        s_p[i] = (s_p[i - 1] * (n - 1) + plus_dm[i]) / n
        s_m[i] = (s_m[i - 1] * (n - 1) + minus_dm[i]) / n
        di_dx(i)
    start = n
    adx[start + n - 1] = sum(dx[start:start + n]) / n
    for i in range(start + n, len(bars)):
        adx[i] = (adx[i - 1] * (n - 1) + dx[i]) / n
    return adx, plus_di, minus_di

def month_slice(bars, y, m):
    return [(i, b) for i, b in enumerate(bars) if in_month(b["t"], y, m)]

def reversal_rate(h1, atr, y, m, window=12, frac=0.5):
    reached = 0
    reversed_n = 0
    for i, b in enumerate(h1):
        if not in_month(b["t"], y, m):
            continue
        if atr[i] is None or atr[i] <= 0:
            continue
        start = b["c"]
        level = frac * atr[i]
        hit = False
        came_back = False
        end = min(len(h1) - 1, i + window)
        for j in range(i + 1, end + 1):
            if h1[j]["h"] >= start + level or h1[j]["l"] <= start - level:
                hit = True
            if hit and h1[j]["l"] <= start <= h1[j]["h"]:
                came_back = True
                break
        if hit:
            reached += 1
            if came_back:
                reversed_n += 1
    return reached, reversed_n, (reversed_n / reached if reached else None)

bars = {tf: load_bars(tf) for tf in ["M5", "M15", "H1", "H4", "D1"]}
atr_h1 = wilder_atr(bars["H1"], 14)
atr_m15 = wilder_atr(bars["M15"], 14)
adx_h4, pdi_h4, mdi_h4 = wilder_adx(bars["H4"], 14)
adx_d1, pdi_d1, mdi_d1 = wilder_adx(bars["D1"], 14)
ema50 = ema([b["c"] for b in bars["H4"]], 50)
ema200 = ema([b["c"] for b in bars["H4"]], 200)

def er(sl):
    if len(sl) < 2:
        return None
    netm = abs(sl[-1][1]["c"] - sl[0][1]["c"])
    path = sum(abs(sl[k][1]["c"] - sl[k - 1][1]["c"]) for k in range(1, len(sl)))
    return netm / path if path else None

def market_month(y, m, label):
    d1 = month_slice(bars["D1"], y, m)
    h1 = month_slice(bars["H1"], y, m)
    h4 = month_slice(bars["H4"], y, m)
    m15 = month_slice(bars["M15"], y, m)
    m5 = month_slice(bars["M5"], y, m)
    first = m5[0][1]
    last = m5[-1][1]
    hi = max(b["h"] for _, b in m5)
    lo = min(b["l"] for _, b in m5)
    net = last["c"] - first["o"]
    daily_ranges = [b["h"] - b["l"] for _, b in d1]
    trend_days = range_days = 0
    for _, b in d1:
        r = b["h"] - b["l"]
        if r <= 0:
            continue
        pos = (b["c"] - b["l"]) / r
        if pos >= 0.75 or pos <= 0.25:
            trend_days += 1
        else:
            range_days += 1
    reached, rev, rev_rate = reversal_rate(bars["H1"], atr_h1, y, m, window=12, frac=0.5)
    bull = bear = 0
    px_above50 = px_below50 = 0
    aligned_down = aligned_up = 0
    first_state = last_state = None
    for i, b in h4:
        if ema50[i] is None or ema200[i] is None:
            continue
        st = "EMA50>EMA200" if ema50[i] > ema200[i] else "EMA50<EMA200"
        if first_state is None:
            first_state = (st, ema50[i], ema200[i], b["c"], b["t"])
        last_state = (st, ema50[i], ema200[i], b["c"], b["t"])
        if ema50[i] > ema200[i]:
            bull += 1
        else:
            bear += 1
        if b["c"] > ema50[i]:
            px_above50 += 1
        else:
            px_below50 += 1
        if ema50[i] < ema200[i] and b["c"] < ema50[i]:
            aligned_down += 1
        if ema50[i] > ema200[i] and b["c"] > ema50[i]:
            aligned_up += 1
    tot = bull + bear
    return {
        "label": label, "y": y, "m": m,
        "first_open": first["o"], "first_t": first["t"],
        "last_close": last["c"], "last_t": last["t"],
        "net": net, "high": hi, "low": lo, "range": hi - lo,
        "n_d1": len(d1), "adr": mean(daily_ranges),
        "avg_atr_h1": mean([atr_h1[i] for i, _ in h1]),
        "avg_atr_m15": mean([atr_m15[i] for i, _ in m15]),
        "avg_adx_h4": mean([adx_h4[i] for i, _ in h4]),
        "avg_adx_d1": mean([adx_d1[i] for i, _ in d1]),
        "avg_pdi_h4": mean([pdi_h4[i] for i, _ in h4]),
        "avg_mdi_h4": mean([mdi_h4[i] for i, _ in h4]),
        "er_h1": er(h1), "er_h4": er(h4),
        "trend_days": trend_days, "range_days": range_days,
        "ema_bull": bull, "ema_bear": bear, "ema_tot": tot,
        "px_above50": px_above50, "px_below50": px_below50,
        "aligned_down": aligned_down, "aligned_up": aligned_up,
        "first_state": first_state, "last_state": last_state,
        "rev_reached": reached, "rev_count": rev, "rev_rate": rev_rate,
        "n_h1": len(h1), "n_h4": len(h4), "n_m5": len(m5),
    }

octm = market_month(2026, 10, "October")
novm = market_month(2026, 11, "November")

# -------- HTML deals (UTF-16) --------
def parse_deals(path):
    raw = Path(path).read_text("utf-16")
    i = raw.find("<b>Deals</b>")
    chunk = raw[i:] if i >= 0 else raw
    rows = []
    for m in re.finditer(r"(?is)<tr[^>]*>(.*?)</tr>", chunk):
        cells = []
        for c in re.finditer(r"(?is)<t[dh]([^>]*)>(.*?)</t[dh]>", m.group(1)):
            t = re.sub(r"(?is)<[^>]+>", "", c.group(2))
            t = re.sub(r"\s+", " ", t).strip()
            cells.append(t)
        if len(cells) >= 12:
            rows.append(cells)
    deals = []
    for cells in rows:
        if cells[0] == "Time" or cells[3] == "balance" or not re.match(r"\d{4}\.\d{2}\.\d{2}", cells[0]):
            continue
        deals.append({
            "t": parse_t(cells[0]),
            "deal": cells[1],
            "symbol": cells[2],
            "type": cells[3].lower(),
            "direction": cells[4].lower(),
            "volume": fnum(cells[5]),
            "px": fnum(cells[6]),
            "order": cells[7],
            "com": fnum(cells[8]) or 0.0,
            "sw": fnum(cells[9]) or 0.0,
            "pnl": fnum(cells[10]) or 0.0,
            "balance": fnum(cells[11]),
            "comment": cells[12] if len(cells) > 12 else "",
        })
    return deals

oct_deals = parse_deals(DATA / "GC_report_Basket_Oct.htm")
nov_deals = parse_deals(DATA / "GC_report_Basket_Nov.htm")

# -------- tester log close / open events --------
def load_log_events():
    text = (DATA / "Tester" / "logs" / "20261207.log").read_text("utf-16")
    oct_events, nov_events = [], []
    section = None
    for line in text.splitlines():
        if r"testing of Experts\GoldCycleEA_Basket.ex5 from 2026.10.01" in line:
            section = "oct"
            continue
        if r"testing of Experts\GoldCycleEA_Basket.ex5 from 2026.11.01" in line:
            section = "nov"
            continue
        if section and r"testing of Experts\\" in line and "GoldCycleEA_Basket" not in line:
            section = None
        if section is None:
            continue
        m = re.search(r"(\d{4}\.\d{2}\.\d{2} \d{2}:\d{2}:\d{2})\s+(GOLD CYCLE BASKET .+)$", line)
        if not m:
            continue
        ev = {"t": parse_t(m.group(1)), "msg": m.group(2)}
        if "leg 1:" in ev["msg"]:
            ev["kind"] = "open"
        elif re.search(r"add \d+/\d+:", ev["msg"]):
            ev["kind"] = "add"
        elif "closed (basket target" in ev["msg"]:
            ev["kind"] = "target"
        elif "closed (basket stop" in ev["msg"]:
            ev["kind"] = "basket_stop"
        elif "all legs stopped out" in ev["msg"]:
            ev["kind"] = "leg_sl"
        elif "closed (weekend" in ev["msg"]:
            ev["kind"] = "weekend"
        elif "closed (basket time limit" in ev["msg"] or "closed (max trade days" in ev["msg"]:
            ev["kind"] = "time"
        elif "closed (news" in ev["msg"]:
            ev["kind"] = "news"
        else:
            ev["kind"] = "other"
        rm = re.search(r"result ([+-]?\d+\.\d+)", ev["msg"])
        ev["result"] = float(rm.group(1)) if rm else None
        lm = re.search(r": (\d+) legs", ev["msg"])
        ev["legs"] = int(lm.group(1)) if lm else None
        (oct_events if section == "oct" else nov_events).append(ev)
    return oct_events, nov_events

oct_ev, nov_ev = load_log_events()

def atr_at(t):
    """15-minute ATR (Wilder 14) at or just before t — same design ATR family as the EA's 15-min ATR."""
    best = None
    for i, b in enumerate(bars["M15"]):
        if b["t"] <= t and atr_m15[i] is not None:
            best = atr_m15[i]
        elif b["t"] > t:
            break
    return best

def mfe_mae_short(entry_px, t0, t1, m5):
    """Favourable excursion for a short: entry - min(low). Adverse: max(high) - entry.
    Uses M5 bars whose open is in [t0, t1). Also includes the bar covering t1 if needed."""
    lo = None
    hi = None
    n = 0
    for b in m5:
        # bar covers [b.t, b.t+5m)
        bar_end = b["t"].timestamp() + 300
        if bar_end <= t0.timestamp():
            continue
        if b["t"].timestamp() >= t1.timestamp() + 1:
            break
        n += 1
        lo = b["l"] if lo is None else min(lo, b["l"])
        hi = b["h"] if hi is None else max(hi, b["h"])
    if lo is None:
        return None, None, 0
    return entry_px - lo, hi - entry_px, n

def build_baskets(deals, events, m5):
    # Walk deals in time: ins start/add legs, outs close them. A new basket starts at comment without ADD when flat.
    baskets = []
    cur = None
    def close_cur(t, reason_hint=None):
        nonlocal cur
        if cur is None:
            return
        cur["end"] = t
        cur["hold_sec"] = (cur["end"] - cur["start"]).total_seconds()
        cur["pnl"] = sum(x["pnl"] + x["sw"] + x["com"] for x in cur["exits"])
        first_px = cur["legs"][0]["px"]
        mfe, mae, nb = mfe_mae_short(first_px, cur["start"], cur["end"], m5)
        cur["mfe"] = mfe
        cur["mae"] = mae
        cur["mfe_bars"] = nb
        cur["atr"] = atr_at(cur["start"])
        cur["mfe_atr"] = (mfe / cur["atr"]) if (mfe is not None and cur["atr"]) else None
        cur["mae_atr"] = (mae / cur["atr"]) if (mae is not None and cur["atr"]) else None
        # match a log close event at this time (or nearest within 2s)
        ev = None
        for e in events:
            if e["kind"] in ("target", "basket_stop", "leg_sl", "weekend", "time", "news"):
                if abs((e["t"] - t).total_seconds()) <= 2:
                    ev = e
                    break
        if ev is None:
            # fallback: first close event at or after start not yet used
            for e in events:
                if e.get("_used"):
                    continue
                if e["kind"] in ("target", "basket_stop", "leg_sl", "weekend", "time", "news") and e["t"] >= cur["start"]:
                    ev = e
                    break
        if ev:
            ev["_used"] = True
            cur["reason"] = ev["kind"]
            cur["log_result"] = ev["result"]
            cur["log_legs"] = ev["legs"]
        else:
            cur["reason"] = reason_hint or "unknown"
            cur["log_result"] = None
        baskets.append(cur)
        cur = None

    for d in deals:
        if d["direction"] == "in":
            is_add = "ADD" in (d["comment"] or "").upper()
            if cur is None:
                cur = {
                    "start": d["t"], "end": None, "dir": d["type"],
                    "legs": [], "exits": [], "n_adds": 0,
                }
            cur["legs"].append(d)
            if is_add:
                cur["n_adds"] += 1
        elif d["direction"] == "out":
            if cur is None:
                continue
            cur["exits"].append(d)
            if len(cur["exits"]) >= len(cur["legs"]):
                # infer reason from comments if no log match later
                hint = "leg_sl" if any((x["comment"] or "").lower().startswith("sl") for x in cur["exits"]) else "unknown"
                close_cur(d["t"], hint)
    if cur is not None:
        last_t = cur["exits"][-1]["t"] if cur["exits"] else cur["start"]
        close_cur(last_t, "open_at_end")
    return baskets

oct_bk = build_baskets(oct_deals, oct_ev, bars["M5"])
nov_bk = build_baskets(nov_deals, nov_ev, bars["M5"])

def summarize(baskets, label, report_net):
    n = len(baskets)
    reasons = {}
    for b in baskets:
        reasons[b["reason"]] = reasons.get(b["reason"], 0) + 1
    wins = [b for b in baskets if (b["log_result"] if b["log_result"] is not None else b["pnl"]) > 0]
    losses = [b for b in baskets if (b["log_result"] if b["log_result"] is not None else b["pnl"]) <= 0]
    def rpl(b):
        return b["log_result"] if b["log_result"] is not None else b["pnl"]
    avg_win = mean([rpl(b) for b in wins])
    avg_loss = mean([rpl(b) for b in losses])
    net = sum(rpl(b) for b in baskets)
    with_adds = [b for b in baskets if b["n_adds"] > 0]
    no_adds = [b for b in baskets if b["n_adds"] == 0]
    def outcome_split(group):
        c = {}
        for b in group:
            c[b["reason"]] = c.get(b["reason"], 0) + 1
        pnl = sum(rpl(b) for b in group)
        return len(group), c, pnl, mean([rpl(b) for b in group])
    hold = mean([b["hold_sec"] for b in baskets if b["hold_sec"] is not None])
    sl = [b for b in baskets if b["reason"] == "leg_sl"]
    tgt = [b for b in baskets if b["reason"] == "target"]
    # MFE of stop-out baskets
    sl_mfe = [b["mfe"] for b in sl if b["mfe"] is not None]
    sl_mfe_atr = [b["mfe_atr"] for b in sl if b["mfe_atr"] is not None]
    # "small favourable move then stop": MFE < 0.5 * ATR (or < $2 if ATR missing)
    small = 0
    for b in sl:
        if b["mfe"] is None:
            continue
        if b["atr"] and b["mfe"] < 0.5 * b["atr"]:
            small += 1
        elif not b["atr"] and b["mfe"] < 2:
            small += 1
    return {
        "label": label, "n": n, "reasons": reasons,
        "wins": len(wins), "losses": len(losses),
        "avg_win": avg_win, "avg_loss": avg_loss, "net": net, "report_net": report_net,
        "with_adds": outcome_split(with_adds),
        "no_adds": outcome_split(no_adds),
        "n_adds_total": sum(b["n_adds"] for b in baskets),
        "hold_sec": hold,
        "sl_n": len(sl), "sl_mfe_avg": mean(sl_mfe), "sl_mfe_atr_avg": mean(sl_mfe_atr),
        "sl_mfe_med": (sorted(sl_mfe)[len(sl_mfe)//2] if sl_mfe else None),
        "sl_small_fav": small,
        "tgt_n": len(tgt),
        "tgt_mfe_avg": mean([b["mfe"] for b in tgt if b["mfe"] is not None]),
        "sl_mae_avg": mean([b["mae"] for b in sl if b["mae"] is not None]),
        "baskets": baskets,
        "avg_atr_at_entry": mean([b["atr"] for b in baskets]),
        "avg_legs": mean([len(b["legs"]) for b in baskets]),
    }

octs = summarize(oct_bk, "October", -21.84)
novs = summarize(nov_bk, "November", 40.09)

def fmt(x, nd=2, suffix=""):
    if x is None:
        return "not computed"
    return f"{x:.{nd}f}{suffix}"

def hold_str(sec):
    if sec is None:
        return "not computed"
    m, s = divmod(int(round(sec)), 60)
    h, m = divmod(m, 60)
    if h:
        return f"{h}h {m:02d}m {s:02d}s"
    return f"{m}m {s:02d}s"

def pct(n, d):
    if not d:
        return "n/a"
    return f"{100.0*n/d:.1f}%"

lines = []
def w(s=""):
    lines.append(s)

w("GoldCycleEA_Basket — October vs November 2026 (XAUUSD.m, JustMarkets-Live3)")
w("Price data: real CopyRates export from the same terminal history used in the tests.")
w("Bars: M5/M15/H1/H4/D1 from 2026.07.01 through 2026.12.04 (July–September used only as indicator warmup).")
w("Trades: GC_report_Basket_Oct/Nov.htm deal lists + tester log close prints.")
w("No EA code or settings were changed. No live trading.")
w()

w("========== MARKET CONDITIONS ==========")
w(f"{'Metric':<40} {'October':>22} {'November':>22}")
for mk, key, nd, note in [
    ("First M5 open ($)", "first_open", 2, ""),
    ("Last M5 close ($)", "last_close", 2, ""),
    ("Net change ($)", "net", 2, ""),
    ("Month high ($)", "high", 2, ""),
    ("Month low ($)", "low", 2, ""),
    ("High–low range ($)", "range", 2, ""),
    ("Trading days (D1 bars)", "n_d1", 0, ""),
    ("Average daily range ($)", "adr", 2, ""),
    ("Average H1 ATR(14) ($)", "avg_atr_h1", 2, ""),
    ("Average M15 ATR(14) ($)", "avg_atr_m15", 2, ""),
    ("Average H4 ADX(14)", "avg_adx_h4", 2, ""),
    ("Average D1 ADX(14)", "avg_adx_d1", 2, ""),
    ("H1 efficiency ratio", "er_h1", 3, ""),
    ("H4 efficiency ratio", "er_h4", 3, ""),
]:
    a, b = octm[key], novm[key]
    if key == "n_d1":
        w(f"{mk:<40} {int(a):>22} {int(b):>22}")
    else:
        w(f"{mk:<40} {fmt(a,nd):>22} {fmt(b,nd):>22}")

w(f"{'Trend days (close in top/bottom 25%)':<40} {str(octm['trend_days'])+' / '+str(octm['trend_days']+octm['range_days'])+' ('+pct(octm['trend_days'],octm['trend_days']+octm['range_days'])+')':>22} {str(novm['trend_days'])+' / '+str(novm['trend_days']+novm['range_days'])+' ('+pct(novm['trend_days'],novm['trend_days']+novm['range_days'])+')':>22}")
w(f"{'Range days (close mid 50% of day)':<40} {str(octm['range_days'])+' / '+str(octm['trend_days']+octm['range_days'])+' ('+pct(octm['range_days'],octm['trend_days']+octm['range_days'])+')':>22} {str(novm['range_days'])+' / '+str(novm['trend_days']+novm['range_days'])+' ('+pct(novm['range_days'],novm['trend_days']+novm['range_days'])+')':>22}")
w(f"{'0.5-ATR H1 reversal rate*':<40} {fmt(octm['rev_rate']*100 if octm['rev_rate'] is not None else None,1,'%')+' ('+str(octm['rev_count'])+'/'+str(octm['rev_reached'])+')':>22} {fmt(novm['rev_rate']*100 if novm['rev_rate'] is not None else None,1,'%')+' ('+str(novm['rev_count'])+'/'+str(novm['rev_reached'])+')':>22}")
w("  *Share of H1 bars where price later reached 0.5 x H1 ATR(14) within 12 hours, then traded back through the start close in that same window.")
w(f"{'H4 bars EMA50<EMA200 (down)':<40} {str(octm['ema_bear'])+' / '+str(octm['ema_tot'])+' ('+pct(octm['ema_bear'],octm['ema_tot'])+')':>22} {str(novm['ema_bear'])+' / '+str(novm['ema_tot'])+' ('+pct(novm['ema_bear'],novm['ema_tot'])+')':>22}")
w(f"{'H4 bars EMA50>EMA200 (up)':<40} {str(octm['ema_bull'])+' / '+str(octm['ema_tot'])+' ('+pct(octm['ema_bull'],octm['ema_tot'])+')':>22} {str(novm['ema_bull'])+' / '+str(novm['ema_tot'])+' ('+pct(novm['ema_bull'],novm['ema_tot'])+')':>22}")
w(f"{'H4 bars price < EMA50':<40} {str(octm['px_below50'])+' / '+str(octm['ema_tot'])+' ('+pct(octm['px_below50'],octm['ema_tot'])+')':>22} {str(novm['px_below50'])+' / '+str(novm['ema_tot'])+' ('+pct(novm['px_below50'],novm['ema_tot'])+')':>22}")
w(f"{'H4 aligned down (px<50<200)':<40} {str(octm['aligned_down'])+' / '+str(octm['ema_tot'])+' ('+pct(octm['aligned_down'],octm['ema_tot'])+')':>22} {str(novm['aligned_down'])+' / '+str(novm['ema_tot'])+' ('+pct(novm['aligned_down'],novm['ema_tot'])+')':>22}")
w(f"{'H4 +DI / -DI (avg)':<40} {fmt(octm['avg_pdi_h4'])+' / '+fmt(octm['avg_mdi_h4']):>22} {fmt(novm['avg_pdi_h4'])+' / '+fmt(novm['avg_mdi_h4']):>22}")

def state_line(st, tag):
    if not st:
        return f"{tag}: not computed (EMA not ready)"
    name, e50, e200, c, t = st
    return f"{tag}: {t.strftime('%Y.%m.%d %H:%M')} close {c:.2f}, EMA50 {e50:.2f}, EMA200 {e200:.2f}, {name}"

w("  " + state_line(octm["first_state"], "Oct start"))
w("  " + state_line(octm["last_state"], "Oct end"))
w("  " + state_line(novm["first_state"], "Nov start"))
w("  " + state_line(novm["last_state"], "Nov end"))
w()

w("========== BASKET / TRADE RESULTS ==========")
w("Note: MT5 Total Trades counts each leg as one trade. Basket figures below group legs that belonged together.")
w("October report net profit −21.84 (29 trades / 19 first legs + 10 adds). November +40.09 (36 trades / 21 first legs + 15 adds).")
w()
w(f"{'Metric':<46} {'October':>22} {'November':>22}")
w(f"{'Baskets opened':<46} {octs['n']:>22} {novs['n']:>22}")
w(f"{'Closed at 1% basket target':<46} {octs['reasons'].get('target',0):>22} {novs['reasons'].get('target',0):>22}")
w(f"{'Ended by per-leg 0.8 ATR / $4 cap SL':<46} {octs['reasons'].get('leg_sl',0):>22} {novs['reasons'].get('leg_sl',0):>22}")
w(f"{'Closed at 0.75% basket drawdown stop':<46} {octs['reasons'].get('basket_stop',0):>22} {novs['reasons'].get('basket_stop',0):>22}")
w(f"{'Time / weekend / news exits':<46} {octs['reasons'].get('time',0)+octs['reasons'].get('weekend',0)+octs['reasons'].get('news',0):>22} {novs['reasons'].get('time',0)+novs['reasons'].get('weekend',0)+novs['reasons'].get('news',0):>22}")
w(f"{'Winning baskets / losing baskets':<46} {str(octs['wins'])+' / '+str(octs['losses']):>22} {str(novs['wins'])+' / '+str(novs['losses']):>22}")
w(f"{'Average win per winning basket ($)':<46} {fmt(octs['avg_win']):>22} {fmt(novs['avg_win']):>22}")
w(f"{'Average loss per losing basket ($)':<46} {fmt(octs['avg_loss']):>22} {fmt(novs['avg_loss']):>22}")
w(f"{'Sum of basket results ($)':<46} {fmt(octs['net']):>22} {fmt(novs['net']):>22}")
w(f"{'Baskets that got at least one add':<46} {octs['with_adds'][0]:>22} {novs['with_adds'][0]:>22}")
w(f"{'  their net ($)':<46} {fmt(octs['with_adds'][2]):>22} {fmt(novs['with_adds'][2]):>22}")
w(f"{'  outcomes (target / leg SL / basket stop)':<46} {str(octs['with_adds'][1].get('target',0))+' / '+str(octs['with_adds'][1].get('leg_sl',0))+' / '+str(octs['with_adds'][1].get('basket_stop',0)):>22} {str(novs['with_adds'][1].get('target',0))+' / '+str(novs['with_adds'][1].get('leg_sl',0))+' / '+str(novs['with_adds'][1].get('basket_stop',0)):>22}")
w(f"{'Baskets with no add (first leg only)':<46} {octs['no_adds'][0]:>22} {novs['no_adds'][0]:>22}")
w(f"{'  their net ($)':<46} {fmt(octs['no_adds'][2]):>22} {fmt(novs['no_adds'][2]):>22}")
w(f"{'  outcomes (target / leg SL / basket stop)':<46} {str(octs['no_adds'][1].get('target',0))+' / '+str(octs['no_adds'][1].get('leg_sl',0))+' / '+str(octs['no_adds'][1].get('basket_stop',0)):>22} {str(novs['no_adds'][1].get('target',0))+' / '+str(novs['no_adds'][1].get('leg_sl',0))+' / '+str(novs['no_adds'][1].get('basket_stop',0)):>22}")
w(f"{'Average hold time (first entry to last exit)':<46} {hold_str(octs['hold_sec']):>22} {hold_str(novs['hold_sec']):>22}")
w(f"{'Avg MFE of leg-SL baskets ($ / x M15 ATR)':<46} {(fmt(octs['sl_mfe_avg'])+' / '+fmt(octs['sl_mfe_atr_avg'])+'x'):>22} {(fmt(novs['sl_mfe_avg'])+' / '+fmt(novs['sl_mfe_atr_avg'])+'x'):>22}")
w(f"{'Leg-SL baskets with MFE < 0.5 x M15 ATR':<46} {str(octs['sl_small_fav'])+' / '+str(octs['sl_n']):>22} {str(novs['sl_small_fav'])+' / '+str(novs['sl_n']):>22}")
w(f"{'Avg MFE of target baskets ($)':<46} {fmt(octs['tgt_mfe_avg']):>22} {fmt(novs['tgt_mfe_avg']):>22}")
w(f"{'Avg MAE of leg-SL baskets ($)':<46} {fmt(octs['sl_mae_avg']):>22} {fmt(novs['sl_mae_avg']):>22}")
w(f"{'Avg M15 ATR at basket entry ($)':<46} {fmt(octs['avg_atr_at_entry']):>22} {fmt(novs['avg_atr_at_entry']):>22}")
w()
w("MFE/MAE are measured from the first-leg fill price using real M5 highs/lows while the basket was open.")
w("Favourable for these shorts = price falling; adverse = price rising.")
w()

# sanity
w("Sanity: deal counts (in/out)  Oct in=%d out=%d  Nov in=%d out=%d" % (
    sum(1 for d in oct_deals if d['direction']=='in'),
    sum(1 for d in oct_deals if d['direction']=='out'),
    sum(1 for d in nov_deals if d['direction']=='in'),
    sum(1 for d in nov_deals if d['direction']=='out'),
))
w("Sanity: unmatched reasons  Oct %s  Nov %s" % (octs['reasons'], novs['reasons']))
w("Sanity: sum basket results vs report  Oct %s vs -21.84  Nov %s vs 40.09" % (fmt(octs['net']), fmt(novs['net'])))
w()
# list each basket compactly
def dump_baskets(title, bks):
    w(title)
    w(f"  {'#':<3} {'start':<17} {'end':<17} {'legs':<5} {'adds':<4} {'reason':<12} {'pnl':>7} {'MFE$':>7} {'MFE/ATR':>8} {'hold':>10}")
    for i, b in enumerate(bks, 1):
        w(f"  {i:<3} {b['start'].strftime('%m-%d %H:%M:%S'):<17} {b['end'].strftime('%m-%d %H:%M:%S'):<17} {len(b['legs']):<5} {b['n_adds']:<4} {b['reason']:<12} {fmt(b['log_result'] if b['log_result'] is not None else b['pnl']):>7} {fmt(b['mfe']):>7} {fmt(b['mfe_atr']):>8} {hold_str(b['hold_sec']):>10}")

dump_baskets("October baskets:", oct_bk)
w()
dump_baskets("November baskets:", nov_bk)

text = "\n".join(lines)
OUT.write_text(text, encoding="utf-8")
print(text)
print("\nWROTE", OUT)
