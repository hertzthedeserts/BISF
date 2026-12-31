import MetaTrader5 as mt5, pandas as pd
from datetime import datetime
mt5.initialize(path=r"C:\Program Files\MetaTrader 5\terminal64.exe")
syms = ["XAUUSD","EURUSD","USDJPY","GBPUSD","USDCAD","USDSEK","USDCHF"]
for s in syms:
    mt5.symbol_select(s, True)
    r = None
    for n in (300000,200000,150000,100000,50000):
        r = mt5.copy_rates_from_pos(s, mt5.TIMEFRAME_M15, 0, n)
        if r is not None and len(r): break
    if r is None or len(r)==0:
        print(s, "none", mt5.last_error()); continue
    df = pd.DataFrame(r); df["time"] = pd.to_datetime(df["time"], unit="s")
    df[["time","open","high","low","close","tick_volume","spread"]].to_csv(f"{s}_M15.csv", index=False)
    print(s, len(df), df.time.iloc[0], df.time.iloc[-1])
si = mt5.symbol_info("XAUUSD"); print("contract", si.trade_contract_size, "point", si.point, "digits", si.digits, "spread", si.spread)
mt5.shutdown()
