"""
Export XAUUSD history from a running / installed MetaTrader 5 terminal to CSV.

Usage (Windows, from the project folder):
    py -3.13 mt5_export.py                 # exports M1, M5, M15, H1 into data/
    py -3.13 mt5_export.py --symbol GOLD   # if your broker calls it GOLD / XAUUSD.r / XAUUSDm

IMPORTANT: MT5 only returns as many bars as "Max bars in chart" allows
(Tools > Options > Charts). Set it to "Unlimited", restart MT5, open an
XAUUSD M1 or M5 chart and press Home a few times (scroll back) so the
terminal downloads older history from the broker. Then run this script.

Output columns: timestamp, open, high, low, close, volume, spread
(timestamp is broker server time, spread is in points as reported by MT5).
"""
import argparse
import os
import sys
from datetime import datetime

import pandas as pd

try:
    import MetaTrader5 as mt5
except ImportError:
    sys.exit("MetaTrader5 package missing. Run:  py -m pip install MetaTrader5")

TFS = {"M1": "TIMEFRAME_M1", "M5": "TIMEFRAME_M5", "M15": "TIMEFRAME_M15", "H1": "TIMEFRAME_H1"}


def export(symbol: str, tfs, out_dir: str, terminal_path: str | None, start_year: int):
    ok = mt5.initialize(path=terminal_path) if terminal_path else mt5.initialize()
    if not ok:
        sys.exit(f"Could not connect to MT5: {mt5.last_error()}. Open MetaTrader 5 and log in first.")
    if not mt5.symbol_select(symbol, True):
        names = [s.name for s in mt5.symbols_get() if "XAU" in s.name.upper() or "GOLD" in s.name.upper()]
        mt5.shutdown()
        sys.exit(f"Symbol {symbol} not found. Gold symbols on this broker: {names}")
    maxbars = mt5.terminal_info().maxbars
    print(f"Connected. Terminal 'Max bars in chart' = {maxbars}")
    os.makedirs(out_dir, exist_ok=True)
    for name in tfs:
        tf = getattr(mt5, TFS[name])
        rates = mt5.copy_rates_range(symbol, tf, datetime(start_year, 1, 1), datetime.now())
        if rates is None or len(rates) < 1000:
            # fall back to "last N bars" (limited by Max bars in chart)
            for n in (maxbars - 1, 500000, 200000, 99999, 50000):
                if n <= 0:
                    continue
                rates = mt5.copy_rates_from_pos(symbol, tf, 0, n)
                if rates is not None and len(rates):
                    break
        if rates is None or len(rates) == 0:
            print(f"{name}: no data ({mt5.last_error()})")
            continue
        df = pd.DataFrame(rates)
        df["timestamp"] = pd.to_datetime(df["time"], unit="s")
        df = df.rename(columns={"tick_volume": "volume"})
        df = df[["timestamp", "open", "high", "low", "close", "volume", "spread"]]
        path = os.path.join(out_dir, f"{symbol}_{name}.csv")
        df.to_csv(path, index=False)
        print(f"{name}: {len(df):,} bars  {df.timestamp.iloc[0]} -> {df.timestamp.iloc[-1]}  saved {path}")
    si = mt5.symbol_info(symbol)
    print(f"Contract size {si.trade_contract_size}, point {si.point}, current spread {si.spread} points")
    mt5.shutdown()


if __name__ == "__main__":
    ap = argparse.ArgumentParser()
    ap.add_argument("--symbol", default="XAUUSD")
    ap.add_argument("--tf", nargs="+", default=list(TFS))
    ap.add_argument("--out", default=os.path.join(os.path.dirname(os.path.abspath(__file__)), "data"))
    ap.add_argument("--terminal", default=r"C:\Program Files\MetaTrader 5\terminal64.exe"
                    if os.path.exists(r"C:\Program Files\MetaTrader 5\terminal64.exe") else None)
    ap.add_argument("--start-year", type=int, default=2020)
    a = ap.parse_args()
    export(a.symbol, a.tf, a.out, a.terminal, a.start_year)
