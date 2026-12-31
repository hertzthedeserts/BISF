import sys; sys.argv=["x", sys.argv[1]]
exec(open("backtest.py").read().split("# swing pivots")[0])
d = g.resample("1D").agg({"high":"max","low":"min","close":"last"}).dropna()
trd = np.maximum(d.high-d.low, np.maximum(abs(d.high-d.close.shift()), abs(d.low-d.close.shift())))
datr = trd.ewm(alpha=1/14, adjust=False).mean().shift(1)   # previous completed day
ends = np.where((~inAsia) & np.roll(inAsia,1))[0]; r=[]
for e in ends:
    s=e-1
    while s>0 and inAsia[s-1]: s-=1
    v = datr.reindex([t[e].floor("1D")]).iloc[0]
    if v==v: r.append((h[s:e].max()-l[s:e].min())/v)
print(sys.argv[1], "asia range / daily ATR pct10..90:", np.percentile(r,[10,25,50,75,90]).round(2))
