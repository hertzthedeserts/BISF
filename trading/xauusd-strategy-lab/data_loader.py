"""
Load and validate XAUUSD OHLC CSV files, then build the multi-timeframe view.

Accepted formats
  1) timestamp,open,high,low,close,volume,spread         (this project / mt5_export.py)
  2) time,open,high,low,close,tick_volume,spread,...      (MT5 Python API dump)
  3) <DATE>\t<TIME>\t<OPEN>\t<HIGH>\t<LOW>\t<CLOSE>\t<TICKVOL>\t<VOL>\t<SPREAD>
     (MT5 "Symbols > Bars > Export" tab-separated file)
Timestamps are assumed to be broker server time (see config.SERVER_MINUS_NY_HOURS).
"""
from __future__ import annotations

import io
from dataclasses import dataclass

import numpy as np
import pandas as pd

from config import SERVER_MINUS_NY_HOURS, SESSIONS_NY, SESSION_BLOCKS_NY

TF_MINUTES = {"M1": 1, "M5": 5, "M15": 15, "M30": 30, "H1": 60, "H4": 240, "D1": 1440}


class DataError(Exception):
    pass


def _read_any(src) -> pd.DataFrame:
    if isinstance(src, (bytes, bytearray)):
        src = io.BytesIO(src)
    if hasattr(src, "read"):
        raw = src.read()
        if isinstance(raw, str):
            raw = raw.encode()
        head = raw[:2000].decode("utf-8", "ignore")
        buf = io.BytesIO(raw)
    else:
        with open(src, "rb") as f:
            head = f.read(2000).decode("utf-8", "ignore")
        buf = src
    sep = "\t" if head.count("\t") > head.count(",") else ("," if "," in head else ";")
    df = pd.read_csv(buf, sep=sep)
    df.columns = [c.strip().strip("<>").lower() for c in df.columns]
    return df


def load_csv(src) -> pd.DataFrame:
    """Return a clean DataFrame indexed by server timestamp with open/high/low/close/volume/spread."""
    df = _read_any(src)
    cols = set(df.columns)
    if "date" in cols and "time" in cols:
        ts = pd.to_datetime(df["date"].astype(str) + " " + df["time"].astype(str), errors="coerce")
    else:
        tcol = next((c for c in ("timestamp", "time", "datetime", "date", "gmt time", "local time") if c in cols), None)
        if tcol is None:
            raise DataError(f"No timestamp column found. Columns: {list(df.columns)}")
        if pd.api.types.is_numeric_dtype(df[tcol]):
            ts = pd.to_datetime(df[tcol], unit="s", errors="coerce")
        else:
            ts = pd.to_datetime(df[tcol], errors="coerce", dayfirst=False)
    ren = {"tickvol": "volume", "tick_volume": "volume", "vol": "real_volume"}
    df = df.rename(columns=ren)
    missing = [c for c in ("open", "high", "low", "close") if c not in df.columns]
    if missing:
        raise DataError(f"Missing columns {missing}. Need timestamp, open, high, low, close (volume, spread optional).")
    out = pd.DataFrame({
        "open": pd.to_numeric(df["open"], errors="coerce"),
        "high": pd.to_numeric(df["high"], errors="coerce"),
        "low": pd.to_numeric(df["low"], errors="coerce"),
        "close": pd.to_numeric(df["close"], errors="coerce"),
        "volume": pd.to_numeric(df["volume"], errors="coerce") if "volume" in df.columns else 0.0,
        "spread": pd.to_numeric(df["spread"], errors="coerce") if "spread" in df.columns else 0.0,
    })
    out.index = pd.DatetimeIndex(ts, name="timestamp")
    if getattr(out.index, "tz", None) is not None:
        out.index = out.index.tz_localize(None)
    out = out[~out.index.isna()].dropna(subset=["open", "high", "low", "close"])
    out = out[~out.index.duplicated(keep="last")].sort_index()
    out[["volume", "spread"]] = out[["volume", "spread"]].fillna(0)
    bad = (out.high < out[["open", "close"]].max(axis=1)) | (out.low > out[["open", "close"]].min(axis=1))
    out = out[~bad]
    if len(out) < 500:
        raise DataError(f"Only {len(out)} valid rows - need at least 500 bars.")
    return out


def infer_tf(df: pd.DataFrame) -> str:
    step = df.index.to_series().diff().dt.total_seconds().div(60).mode().iloc[0]
    for name, m in TF_MINUTES.items():
        if abs(step - m) < 0.5:
            return name
    raise DataError(f"Could not infer timeframe (typical bar spacing {step} minutes).")


def resample(df: pd.DataFrame, tf: str) -> pd.DataFrame:
    rule = {"M5": "5min", "M15": "15min", "M30": "30min", "H1": "1h", "H4": "4h", "D1": "1D"}[tf]
    agg = {"open": "first", "high": "max", "low": "min", "close": "last", "volume": "sum", "spread": "max"}
    return df.resample(rule, label="left", closed="left").agg(agg).dropna(subset=["open"])


def ny_time(index: pd.DatetimeIndex) -> pd.DatetimeIndex:
    return index - pd.Timedelta(hours=SERVER_MINUS_NY_HOURS)


def _in_window(hours: np.ndarray, start: int, end: int) -> np.ndarray:
    return (hours >= start) & (hours < end) if start < end else (hours >= start) | (hours < end)


def session_flags(index: pd.DatetimeIndex) -> pd.DataFrame:
    h = ny_time(index).hour.values
    return pd.DataFrame({name: _in_window(h, s, e) for name, (s, e) in SESSIONS_NY.items()}, index=index)


def session_block_id(index: pd.DatetimeIndex) -> tuple[np.ndarray, np.ndarray]:
    """Return (block_name, block_key) for each bar; the key is unique per session occurrence."""
    ny = ny_time(index)
    h = ny.hour.values
    name = np.full(len(index), "Off", dtype=object)
    for nm, (s, e) in SESSION_BLOCKS_NY.items():
        name[_in_window(h, s, e)] = nm
    # Asian session starting 19:00 belongs to the next NY date
    d = (ny + pd.to_timedelta(np.where(h >= 19, 1, 0), unit="D")).normalize()
    key = pd.Series(d.strftime("%Y-%m-%d")).values + "_" + name
    return name, key


@dataclass
class MarketData:
    base_tf: str
    bars: pd.DataFrame            # entry timeframe
    m15: pd.DataFrame
    h1: pd.DataFrame
    h4: pd.DataFrame
    d1: pd.DataFrame

    @property
    def start(self):
        return self.bars.index[0]

    @property
    def end(self):
        return self.bars.index[-1]


def build_market(df: pd.DataFrame, entry_tf: str | None = None) -> MarketData:
    base = infer_tf(df)
    entry_tf = entry_tf or base
    if TF_MINUTES[entry_tf] < TF_MINUTES[base]:
        raise DataError(f"Data is {base}; cannot test {entry_tf} entries. Upload {entry_tf} (or lower) data.")
    bars = df if entry_tf == base else resample(df, entry_tf)
    m15 = df if base == "M15" else resample(df, "M15") if TF_MINUTES[base] < 15 else df
    return MarketData(entry_tf, bars, m15, resample(df, "H1") if base != "H1" else df,
                      resample(df, "H4"), resample(df, "D1"))


def slice_dates(df: pd.DataFrame, start=None, end=None) -> pd.DataFrame:
    if start is not None:
        df = df[df.index >= pd.Timestamp(start)]
    if end is not None:
        df = df[df.index < pd.Timestamp(end) + pd.Timedelta(days=1)]
    return df


def data_summary(df: pd.DataFrame) -> dict:
    gaps = df.index.to_series().diff()
    tf = infer_tf(df)
    return {
        "timeframe": tf,
        "bars": len(df),
        "first": str(df.index[0]),
        "last": str(df.index[-1]),
        "years": sorted(df.index.year.unique().tolist()),
        "median_spread_points": float(df["spread"].median()),
        "gaps_over_3_days": int((gaps > pd.Timedelta(days=3)).sum()),
    }
