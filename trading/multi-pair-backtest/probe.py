import MetaTrader5 as mt5
ok = mt5.initialize(path=r"C:\Program Files\MetaTrader 5\terminal64.exe")
print("init", ok, mt5.last_error())
ai = mt5.account_info(); print("server", ai.server if ai else None)
names = [s.name for s in mt5.symbols_get()]
want = ["XAU","EURUSD","USDJPY","GBPUSD","USDCAD","USDSEK","USDCHF","DXY","USDX","DX"]
print([n for n in names if any(w in n.upper() for w in want)])
mt5.shutdown()
