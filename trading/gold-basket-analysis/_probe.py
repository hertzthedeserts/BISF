# -*- coding: utf-8 -*-
import csv, re, math, html as htmllib
from datetime import datetime, timedelta
from pathlib import Path
from collections import defaultdict

COW = Path(r"C:\Users\Administrator\OneDrive\Desktop\COWOKER")
AN  = COW / "basket_analysis"
DATA = Path(r"C:\Users\Administrator\AppData\Roaming\MetaQuotes\Terminal\D0E8209F77C8CF37AD8BF550E51FF075")

def parse_t(s):
    return datetime.strptime(s.strip(), "%Y.%m.%d %H:%M:%S")

def load_bars(tf):
    rows=[]
    with open(AN / f"XAUUSD_m_{tf}_2026.csv", newline="", encoding="ascii") as f:
        for r in csv.DictReader(f):
            rows.append({
                "t": parse_t(r["time"]),
                "o": float(r["open"]), "h": float(r["high"]),
                "l": float(r["low"]), "c": float(r["close"]),
            })
    return rows

def in_month(t, y, m):
    return t.year==y and t.month==m

def wilder_atr(bars, n=14):
    atr=[None]*len(bars)
    trs=[]
    for i,b in enumerate(bars):
        if i==0:
            tr=b["h"]-b["l"]
        else:
            pc=bars[i-1]["c"]
            tr=max(b["h"]-b["l"], abs(b["h"]-pc), abs(b["l"]-pc))
        trs.append(tr)
        if i==n-1:
            atr[i]=sum(trs)/n
        elif i>=n:
            atr[i]=(atr[i-1]*(n-1)+tr)/n
    return atr

def ema(vals, n):
    out=[None]*len(vals)
    k=2.0/(n+1)
    seed=None
    acc=0.0
    for i,v in enumerate(vals):
        if i<n-1:
            acc+=v
        elif i==n-1:
            acc+=v
            seed=acc/n
            out[i]=seed
        else:
            seed=v*k+seed*(1-k)
            out[i]=seed
    return out

def wilder_adx(bars, n=14):
    plus_dm=[0.0]*len(bars)
    minus_dm=[0.0]*len(bars)
    tr=[0.0]*len(bars)
    for i in range(1,len(bars)):
        up=bars[i]["h"]-bars[i-1]["h"]
        dn=bars[i-1]["l"]-bars[i]["l"]
        plus_dm[i]=up if (up>dn and up>0) else 0.0
        minus_dm[i]=dn if (dn>up and dn>0) else 0.0
        pc=bars[i-1]["c"]
        tr[i]=max(bars[i]["h"]-bars[i]["l"], abs(bars[i]["h"]-pc), abs(bars[i]["l"]-pc))
    atr=[None]*len(bars)
    s_p=[None]*len(bars)
    s_m=[None]*len(bars)
    dx=[None]*len(bars)
    adx=[None]*len(bars)
    plus_di=[None]*len(bars)
    minus_di=[None]*len(bars)
    # first wilder seed at index n (using bars 1..n inclusive = n values) 
    # standard: start from bar n
    if len(bars)<=n+n:
        return adx, plus_di, minus_di
    atr[n]=sum(tr[1:n+1])/n
    s_p[n]=sum(plus_dm[1:n+1])/n
    s_m[n]=sum(minus_dm[1:n+1])/n
    def di_dx(i):
        pdi=100.0*s_p[i]/atr[i] if atr[i] else 0.0
        mdi=100.0*s_m[i]/atr[i] if atr[i] else 0.0
        denom=pdi+mdi
        d=100.0*abs(pdi-mdi)/denom if denom else 0.0
        plus_di[i]=pdi; minus_di[i]=mdi; dx[i]=d
    di_dx(n)
    for i in range(n+1,len(bars)):
        atr[i]=(atr[i-1]*(n-1)+tr[i])/n
        s_p[i]=(s_p[i-1]*(n-1)+plus_dm[i])/n
        s_m[i]=(s_m[i-1]*(n-1)+minus_dm[i])/n
        di_dx(i)
    # ADX seed: average of first n DX values from index n .. n+n-1
    start=n
    adx[start+n-1]=sum(dx[start:start+n])/n
    for i in range(start+n,len(bars)):
        adx[i]=(adx[i-1]*(n-1)+dx[i])/n
    return adx, plus_di, minus_di

def month_slice(bars, y, m):
    return [(i,b) for i,b in enumerate(bars) if in_month(b["t"],y,m)]

def mean(xs):
    xs=[x for x in xs if x is not None]
    return sum(xs)/len(xs) if xs else None

def fmt(x, nd=2):
    if x is None: return "not computed"
    return f"{x:.{nd}f}"

# ---------------- market stats ----------------
bars = {tf: load_bars(tf) for tf in ["M5","M15","H1","H4","D1"]}
atr_h1 = wilder_atr(bars["H1"], 14)
atr_m15 = wilder_atr(bars["M15"], 14)
adx_h4, pdi_h4, mdi_h4 = wilder_adx(bars["H4"], 14)
adx_d1, pdi_d1, mdi_d1 = wilder_adx(bars["D1"], 14)
ema50 = ema([b["c"] for b in bars["H4"]], 50)
ema200 = ema([b["c"] for b in bars["H4"]], 200)

def reversal_rate(h1, atr, y, m, window=12, frac=0.5):
    """For each H1 bar in month: if price later reaches close +/- 0.5*ATR
    within `window` bars, did it also return to the start close within that window?"""
    reached=0; reversed=0
    for i,b in enumerate(h1):
        if not in_month(b["t"],y,m): continue
        if atr[i] is None or atr[i]<=0: continue
        start=b["c"]; level=frac*atr[i]
        hit_up=hit_dn=False
        came_back=False
        end=min(len(h1)-1, i+window)
        for j in range(i+1, end+1):
            if h1[j]["h"]>=start+level: hit_up=True
            if h1[j]["l"]<=start-level: hit_dn=True
            if hit_up or hit_dn:
                # return to start: trade through start
                if h1[j]["l"]<=start<=h1[j]["h"]:
                    came_back=True
                    break
        if hit_up or hit_dn:
            reached+=1
            if came_back: reversed+=1
    return reached, reversed, (reversed/reached if reached else None)

def market_month(y,m, label):
    d1=month_slice(bars["D1"],y,m)
    h1=month_slice(bars["H1"],y,m)
    h4=month_slice(bars["H4"],y,m)
    m15=month_slice(bars["M15"],y,m)
    m5=month_slice(bars["M5"],y,m)
    first=m5[0][1]; last=m5[-1][1]
    # month high/low from M5 (finest)
    hi=max(b["h"] for _,b in m5)
    lo=min(b["l"] for _,b in m5)
    net=last["c"]-first["o"]
    rng=hi-lo
    daily_ranges=[b["h"]-b["l"] for _,b in d1]
    adr=mean(daily_ranges)
    # trend vs range days
    trend_days=range_days=0
    day_details=[]
    for _,b in d1:
        r=b["h"]-b["l"]
        if r<=0: continue
        pos=(b["c"]-b["l"])/r
        is_trend = (pos>=0.75 or pos<=0.25)
        if is_trend: trend_days+=1
        else: range_days+=1
        day_details.append((b["t"].strftime("%Y.%m.%d"), b["o"], b["h"], b["l"], b["c"], r, pos, "trend" if is_trend else "range"))
    # ER
    def er(sl):
        if len(sl)<2: return None
        netm=abs(sl[-1][1]["c"]-sl[0][1]["c"])
        path=sum(abs(sl[k][1]["c"]-sl[k-1][1]["c"]) for k in range(1,len(sl)))
        return netm/path if path else None
    # ATR averages (bars in month with ATR ready)
    avg_atr_h1=mean([atr_h1[i] for i,_ in h1])
    avg_atr_m15=mean([atr_m15[i] for i,_ in m15])
    avg_adx_h4=mean([adx_h4[i] for i,_ in h4])
    avg_adx_d1=mean([adx_d1[i] for i,_ in d1])
    avg_pdi_h4=mean([pdi_h4[i] for i,_ in h4])
    avg_mdi_h4=mean([mdi_h4[i] for i,_ in h4])
    # H4 EMA state
    bull=bear=na=0
    px_above50=px_below50=0
    aligned_down=aligned_up=0  # price on EMA side of the cross
    first_state=last_state=None
    for i,b in h4:
        if ema50[i] is None or ema200[i] is None:
            na+=1
            continue
        st="EMA50>EMA200" if ema50[i]>ema200[i] else "EMA50<EMA200"
        if first_state is None: first_state=(st, ema50[i], ema200[i], b["c"], b["t"])
        last_state=(st, ema50[i], ema200[i], b["c"], b["t"])
        if ema50[i]>ema200[i]: bull+=1
        else: bear+=1
        if b["c"]>ema50[i]: px_above50+=1
        else: px_below50+=1
        if ema50[i]<ema200[i] and b["c"]<ema50[i]: aligned_down+=1
        if ema50[i]>ema200[i] and b["c"]>ema50[i]: aligned_up+=1
    tot_ema=bull+bear
    reached, rev, rev_rate = reversal_rate(bars["H1"], atr_h1, y, m, window=12, frac=0.5)
    # also 8-bar window as robustness? skip for speed - one definition only
    return {
        "label":label, "y":y, "m":m,
        "first_open": first["o"], "first_t": first["t"],
        "last_close": last["c"], "last_t": last["t"],
        "net": net, "high": hi, "low": lo, "range": rng,
        "n_d1": len(d1), "adr": adr,
        "avg_atr_h1": avg_atr_h1, "avg_atr_m15": avg_atr_m15,
        "avg_adx_h4": avg_adx_h4, "avg_adx_d1": avg_adx_d1,
        "avg_pdi_h4": avg_pdi_h4, "avg_mdi_h4": avg_mdi_h4,
        "er_h1": er(h1), "er_h4": er(h4),
        "trend_days": trend_days, "range_days": range_days,
        "day_details": day_details,
        "ema_bull": bull, "ema_bear": bear, "ema_na": na, "ema_tot": tot_ema,
        "px_above50": px_above50, "px_below50": px_below50,
        "aligned_down": aligned_down, "aligned_up": aligned_up,
        "first_state": first_state, "last_state": last_state,
        "rev_reached": reached, "rev_count": rev, "rev_rate": rev_rate,
        "n_h1": len(h1), "n_h4": len(h4), "n_m5": len(m5),
    }

octm=market_month(2026,10,"October")
novm=market_month(2026,11,"November")

# ---------------- parse deals from HTML ----------------
def parse_deals(path):
    raw=open(path, encoding="utf-8", errors="replace").read()
    # split at Deals section if present
    idx=raw.lower().find(">deals<")
    if idx<0: idx=raw.lower().find("deals")
    chunk=raw[idx:] if idx>=0 else raw
    # stop at next major header if any after a while - keep all remaining rows
    rows=[]
    for m in re.finditer(r"(?is)<tr[^>]*>(.*?)</tr>", chunk):
        cells=[]
        for c in re.finditer(r"(?is)<t[dh][^>]*>(.*?)</t[dh]>", m.group(1)):
            t=re.sub(r"(?is)<[^>]+>","",c.group(1))
            t=htmllib.unescape(t)
            t=re.sub(r"\s+"," ",t).strip()
            cells.append(t)
        if cells:
            rows.append(cells)
    deals=[]
    # identify header
    header=None
    for cells in rows:
        joined=" | ".join(cells).lower()
        if "deal" in joined and "direction" in joined and "profit" in joined:
            header=cells
            continue
        if header is None: continue
        if len(cells)<10: continue
        # Time Deal Symbol Type Direction Volume Price Order Commission Swap Profit Balance Comment
        # sometimes comment missing
        def col(name, default=""):
            try:
                i= [x.lower() for x in header].index(name.lower())
                return cells[i] if i<len(cells) else default
            except ValueError:
                return default
        # fallback by position if header names differ
        rec={
            "time": cells[0],
            "deal": cells[1] if len(cells)>1 else "",
            "symbol": cells[2] if len(cells)>2 else "",
            "type": cells[3] if len(cells)>3 else "",
            "direction": cells[4] if len(cells)>4 else "",
            "volume": cells[5] if len(cells)>5 else "",
            "price": cells[6] if len(cells)>6 else "",
            "order": cells[7] if len(cells)>7 else "",
            "commission": cells[8] if len(cells)>8 else "",
            "swap": cells[9] if len(cells)>9 else "",
            "profit": cells[10] if len(cells)>10 else "",
            "balance": cells[11] if len(cells)>11 else "",
            "comment": cells[12] if len(cells)>12 else (cells[-1] if cells else ""),
            "raw": cells,
        }
        # only keep deal rows with a parseable time
        try:
            rec["t"]=parse_t(rec["time"])
        except Exception:
            continue
        try:
            rec["px"]=float(rec["price"].replace(" ","").replace("\xa0","")) if rec["price"] not in ("","") else None
        except: rec["px"]=None
        try:
            rec["pnl"]=float(rec["profit"].replace(" ","").replace("\xa0","")) if rec["profit"] not in ("","") else 0.0
        except: rec["pnl"]=0.0
        try:
            rec["sw"]=float(rec["swap"].replace(" ","").replace("\xa0","")) if rec["swap"] not in ("","") else 0.0
        except: rec["sw"]=0.0
        try:
            rec["com"]=float(rec["commission"].replace(" ","").replace("\xa0","")) if rec["commission"] not in ("","") else 0.0
        except: rec["com"]=0.0
        deals.append(rec)
    return header, deals, rows[:5]

def parse_orders(path):
    raw=open(path, encoding="utf-8", errors="replace").read()
    # Orders section sits before Deals
    low=raw.lower()
    a=low.find(">orders<")
    if a<0: a=low.find("orders")
    b=low.find(">deals<")
    chunk=raw[a:b] if a>=0 and b>a else raw
    rows=[]
    for m in re.finditer(r"(?is)<tr[^>]*>(.*?)</tr>", chunk):
        cells=[]
        for c in re.finditer(r"(?is)<t[dh][^>]*>(.*?)</t[dh]>", m.group(1)):
            t=re.sub(r"(?is)<[^>]+>","",c.group(1))
            t=htmllib.unescape(t)
            t=re.sub(r"\s+"," ",t).strip()
            cells.append(t)
        if cells: rows.append(cells)
    orders=[]
    header=None
    for cells in rows:
        joined=" | ".join(cells).lower()
        if "open time" in joined and "comment" in joined:
            header=cells
            continue
        if header is None: continue
        if len(cells)<8: continue
        rec={"raw":cells,
             "open":cells[0], "order":cells[1], "symbol":cells[2],
             "type":cells[3], "volume":cells[4], "price":cells[5],
             "sl":cells[6] if len(cells)>6 else "",
             "tp":cells[7] if len(cells)>7 else "",
             "comment":cells[-1]}
        try: rec["t"]=parse_t(rec["open"])
        except: continue
        try: rec["px"]=float(re.sub(r"[^\d.\-]","", rec["price"].split()[0])) if rec["price"] else None
        except: rec["px"]=None
        try:
            sls=rec["sl"].replace("\xa0"," ").strip()
            rec["slv"]=float(sls) if sls else None
        except: rec["slv"]=None
        orders.append(rec)
    return header, orders

# ---------------- tester log close reasons ----------------
def load_log_events():
    logp=DATA/"Tester"/"logs"/"20261207.log"
    text=logp.read_text(encoding="utf-16")
    lines=text.splitlines()
    # split oct / nov by the tester start markers
    oct_events=[]; nov_events=[]
    section=None
    for line in lines:
        if "testing of Experts\\GoldCycleEA_Basket.ex5 from 2026.10.01" in line:
            section="oct"; continue
        if "testing of Experts\\GoldCycleEA_Basket.ex5 from 2026.11.01" in line:
            section="nov"; continue
        if section and "testing of Experts\\" in line and "GoldCycleEA_Basket" not in line:
            section=None
        if section is None: continue
        m=re.search(r"(\d{4}\.\d{2}\.\d{2} \d{2}:\d{2}:\d{2})\s+(GOLD CYCLE BASKET .+)$", line)
        if not m: continue
        ev={"t":parse_t(m.group(1)), "msg":m.group(2)}
        if "leg 1:" in ev["msg"]: ev["kind"]="open"
        elif re.search(r"add \d+/\d+:", ev["msg"]): ev["kind"]="add"
        elif "closed (basket target" in ev["msg"]: ev["kind"]="target"
        elif "closed (basket stop" in ev["msg"]: ev["kind"]="basket_stop"
        elif "all legs stopped out" in ev["msg"]: ev["kind"]="leg_sl"
        elif "closed (weekend" in ev["msg"]: ev["kind"]="weekend"
        elif "closed (basket time limit" in ev["msg"] or "closed (max trade days" in ev["msg"]: ev["kind"]="time"
        elif "closed (news" in ev["msg"]: ev["kind"]="news"
        else: ev["kind"]="other"
        rm=re.search(r"result ([+-]?\d+\.\d+)", ev["msg"])
        ev["result"]=float(rm.group(1)) if rm else None
        lm=re.search(r": (\d+) legs", ev["msg"])
        ev["legs"]=int(lm.group(1)) if lm else None
        (oct_events if section=="oct" else nov_events).append(ev)
    return oct_events, nov_events

oct_deals_h, oct_deals, oct_sample = parse_deals(str(DATA/"GC_report_Basket_Oct.htm"))
nov_deals_h, nov_deals, nov_sample = parse_deals(str(DATA/"GC_report_Basket_Nov.htm"))
oct_ord_h, oct_orders = parse_orders(str(DATA/"GC_report_Basket_Oct.htm"))
nov_ord_h, nov_orders = parse_orders(str(DATA/"GC_report_Basket_Nov.htm"))
oct_ev, nov_ev = load_log_events()

print("DEAL HEADERS OCT:", oct_deals_h)
print("OCT deals", len(oct_deals), "orders", len(oct_orders), "log ev", len(oct_ev))
print("NOV deals", len(nov_deals), "orders", len(nov_orders), "log ev", len(nov_ev))
if oct_deals:
    print("first oct deal", oct_deals[0])
if oct_orders:
    print("first oct order", {k:oct_orders[0][k] for k in oct_orders[0] if k!='raw'})

# reconstruct baskets from entry deals + close events
def entry_legs(deals):
    legs=[]
    for d in deals:
        c=(d["comment"] or "")
        direc=(d["direction"] or "").lower()
        typ=(d["type"] or "").lower()
        if "basket" in c.lower() and direc in ("in","entry in","in "):
            is_add = "ADD" in c.upper()
            legs.append({"t":d["t"], "px":d["px"], "add":is_add, "comment":c, "type":typ, "deal":d})
        elif "basket" in c.lower() and typ in ("sell","buy") and direc!="out":
            # some reports use Type=sell Direction=in
            is_add = "ADD" in c.upper()
            legs.append({"t":d["t"], "px":d["px"], "add":is_add, "comment":c, "type":typ, "deal":d})
    # dedupe if both branches fired
    uniq=[]; seen=set()
    for L in legs:
        k=(L["t"], L["px"], L["add"])
        if k in seen: continue
        seen.add(k); uniq.append(L)
    return uniq

def exit_deals(deals):
    outs=[]
    for d in deals:
        direc=(d["direction"] or "").lower()
        typ=(d["type"] or "").lower()
        c=(d["comment"] or "")
        if direc in ("out","out " ) or "sl " in c.lower() or c.lower().startswith("sl"):
            if direc=="in": continue
            outs.append(d)
        elif typ in ("buy","sell") and "sl " in c.lower():
            outs.append(d)
    return outs

print("OCT entry-like", len(entry_legs(oct_deals)), "exit-like", len(exit_deals(oct_deals)))
print("direction values oct", sorted(set(d["direction"] for d in oct_deals)))
print("type values oct", sorted(set(d["type"] for d in oct_deals)))
print("comment samples oct", sorted(set(d["comment"] for d in oct_deals))[:20])