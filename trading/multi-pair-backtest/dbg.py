exec(open("backtest.py").read().split("# ---------------------------------------------------------------- main loop")[0])
import collections
print("inAsia bars", inAsia.sum(), "inLondon", inLondon.sum())
print(pd.Series(t[inAsia]).dt.hour.value_counts().sort_index().to_dict())
# Asian range / ATR at end of session
ends = np.where((~inAsia) & np.roll(inAsia,1))[0]
r = []
for e in ends:
    s = e-1
    while s>0 and inAsia[s-1]: s-=1
    r.append((h[s:e].max()-l[s:e].min())/atr[e])
print("asia range / atr quantiles", np.percentile(r,[10,25,50,75,90]).round(1))
