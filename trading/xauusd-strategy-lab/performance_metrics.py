"""All performance statistics for a trade list produced by backtester.simulate."""
from __future__ import annotations

import numpy as np
import pandas as pd


def _streaks(wins: np.ndarray):
    best_w = best_l = cur_w = cur_l = 0
    for w in wins:
        if w:
            cur_w += 1
            cur_l = 0
        else:
            cur_l += 1
            cur_w = 0
        best_w, best_l = max(best_w, cur_w), max(best_l, cur_l)
    return best_w, best_l


def equity_curve(trades: pd.DataFrame, initial: float) -> pd.DataFrame:
    if trades is None or not len(trades):
        return pd.DataFrame(columns=["time", "equity", "peak", "dd", "dd_pct"])
    t = trades.sort_values("exit_time")
    eq = initial + t.pnl.cumsum().values
    eq = np.r_[initial, eq]
    times = np.r_[np.datetime64(t.entry_time.iloc[0]), t.exit_time.values]
    peak = np.maximum.accumulate(eq)
    return pd.DataFrame({"time": pd.to_datetime(times), "equity": eq, "peak": peak,
                         "dd": eq - peak, "dd_pct": (eq - peak) / peak * 100})


def risk_of_ruin(R: np.ndarray, risk_pct: float, ruin_dd_pct: float = 50.0, n_trades: int | None = None,
                 sims: int = 2000, seed: int = 7) -> float:
    """Monte Carlo probability that a bootstrap of this R distribution draws the account down by
    `ruin_dd_pct` % (fixed-fractional, non-compounding) within n_trades (default: max(len(R), 500))."""
    if len(R) < 10:
        return np.nan
    rng = np.random.default_rng(seed)
    n = n_trades or max(len(R), 500)
    paths = rng.choice(R, size=(sims, n), replace=True) * risk_pct
    eq = 100 + np.cumsum(paths, axis=1)
    peak = np.maximum.accumulate(np.c_[np.full(sims, 100.0), eq], axis=1)[:, 1:]
    dd = (eq - peak) / peak * 100
    return float((dd.min(axis=1) <= -ruin_dd_pct).mean())


def compute_metrics(trades: pd.DataFrame, initial: float, risk_pct: float, start=None, end=None) -> dict:
    m = {"Total trades": 0}
    if trades is None or not len(trades):
        return m
    t = trades.sort_values("exit_time")
    R = t.R.values
    pnl = t.pnl.values
    wins = R > 0
    gp, gl = pnl[pnl > 0].sum(), -pnl[pnl < 0].sum()
    ec = equity_curve(t, initial)
    max_dd = ec.dd.min()
    max_dd_pct = ec.dd_pct.min()
    bw, bl = _streaks(wins)
    # daily returns for Sharpe/Sortino (calendar business days, zero on no-trade days)
    start = pd.Timestamp(start) if start is not None else t.entry_time.min()
    end = pd.Timestamp(end) if end is not None else t.exit_time.max()
    days = pd.bdate_range(start.normalize(), end.normalize())
    daily = t.groupby(t.exit_time.dt.normalize()).pnl.sum().reindex(days, fill_value=0.0)
    eq_prev = initial + daily.cumsum().shift(1, fill_value=0.0)
    ret = (daily / eq_prev).values
    sd = ret.std(ddof=1)
    dn = ret[ret < 0]
    dsd = np.sqrt((dn ** 2).sum() / max(len(ret) - 1, 1))
    years = max((end - start).days / 365.25, 1e-9)
    net = pnl.sum()
    long_, short_ = t[t.dir == 1], t[t.dir == -1]
    lon, ny = t[t.in_london], t[t.in_newyork]
    monthly = t.groupby([t.exit_time.dt.year, t.exit_time.dt.month]).pnl.sum()

    def sub(df):
        if not len(df):
            return "0 trades"
        return f"{len(df)} tr | WR {100 * (df.R > 0).mean():.1f}% | exp {df.R.mean():+.3f}R | {df.R.sum():+.1f}R"

    m.update({
        "Total trades": len(t),
        "Winning trades": int(wins.sum()),
        "Losing trades": int((~wins).sum()),
        "Win rate %": 100 * wins.mean(),
        "Profit factor": gp / gl if gl > 0 else np.inf,
        "Net profit $": net,
        "Net profit %": net / initial * 100,
        "Total R": R.sum(),
        "Avg win $": pnl[pnl > 0].mean() if wins.any() else 0.0,
        "Avg loss $": pnl[pnl < 0].mean() if (~wins).any() else 0.0,
        "Avg win R": R[wins].mean() if wins.any() else 0.0,
        "Avg loss R": R[~wins].mean() if (~wins).any() else 0.0,
        "Avg planned RR": t.rr_planned.mean(),
        "Expectancy R": R.mean(),
        "Max drawdown $": max_dd,
        "Max drawdown %": max_dd_pct,
        "Max drawdown R": max_dd / (initial * risk_pct / 100),
        "Max consecutive losses": bl,
        "Max consecutive wins": bw,
        "Sharpe (ann.)": ret.mean() / sd * np.sqrt(252) if sd > 0 else np.nan,
        "Sortino (ann.)": ret.mean() / dsd * np.sqrt(252) if dsd > 0 else np.nan,
        "Recovery factor": net / abs(max_dd) if max_dd < 0 else np.inf,
        "CAGR-free return %/yr": net / initial * 100 / years,
        "Profitable months %": 100 * (monthly > 0).mean() if len(monthly) else np.nan,
        "Months traded": len(monthly),
        "Long": sub(long_),
        "Short": sub(short_),
        "London session": sub(lon),
        "New York session": sub(ny),
        "Avg duration (min)": t.duration_min.mean(),
        "Median duration (min)": t.duration_min.median(),
        "Risk of ruin (50% DD)": risk_of_ruin(R, risk_pct),
        "Exit reasons": ", ".join(f"{k}:{v}" for k, v in t.exit_reason.value_counts().items()),
    })
    return m


def monthly_table(trades: pd.DataFrame, value="R") -> pd.DataFrame:
    if trades is None or not len(trades):
        return pd.DataFrame()
    t = trades.copy()
    t["Y"], t["M"] = t.exit_time.dt.year, t.exit_time.dt.month
    tab = t.pivot_table(index="Y", columns="M", values=value, aggfunc="sum").reindex(columns=range(1, 13))
    tab.columns = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"]
    tab["Year"] = tab.sum(axis=1, min_count=1)
    return tab


def breakdown(trades: pd.DataFrame, by: str) -> pd.DataFrame:
    if trades is None or not len(trades):
        return pd.DataFrame()
    g = trades.groupby(by)
    return pd.DataFrame({
        "trades": g.size(),
        "win_rate_%": g.R.apply(lambda r: 100 * (r > 0).mean()),
        "expectancy_R": g.R.mean(),
        "total_R": g.R.sum(),
        "profit_factor": g.pnl.apply(lambda p: p[p > 0].sum() / -p[p < 0].sum() if (p < 0).any() else np.inf),
    }).round(3)


SUMMARY_KEYS = ["Total trades", "Win rate %", "Profit factor", "Expectancy R", "Total R", "Net profit %", "Max drawdown R",
                "Max drawdown %", "Max consecutive losses", "Sharpe (ann.)", "Sortino (ann.)",
                "Recovery factor", "Profitable months %", "Risk of ruin (50% DD)"]
