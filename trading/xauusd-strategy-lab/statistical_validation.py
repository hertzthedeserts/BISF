"""
Robustness tests. Data is ALWAYS separated chronologically - nothing is shuffled before a split.

  * Train/test split (default 70/30 by time) with parameter selection on train only
  * Walk-forward: rolling train window -> pick best config -> trade it on the next unseen window
  * Monte Carlo: trade-order permutations (drawdown distribution) and bootstrap resampling
  * Bootstrap + Wilson confidence intervals for win rate, bootstrap CI for expectancy
  * t-test (mean R > 0) and binomial test (win rate > break-even win rate)
  * Sensitivity / parameter stability over the whole grid and the best config's neighbours

Because every setup is generated causally (no look-ahead), a grid configuration is run ONCE
on the full history and its trade list is then sliced by entry time for each fold.
"""
from __future__ import annotations

import itertools

import numpy as np
import pandas as pd
from scipy import stats

from backtester import run_backtest
from config import BacktestConfig


# ------------------------------------------------------------------ intervals & tests

def wilson_ci(k: int, n: int, z: float = 1.96):
    if n == 0:
        return (np.nan, np.nan)
    p = k / n
    den = 1 + z * z / n
    c = (p + z * z / (2 * n)) / den
    hw = z * np.sqrt(p * (1 - p) / n + z * z / (4 * n * n)) / den
    return (c - hw, c + hw)


def bootstrap_ci(x: np.ndarray, func=np.mean, n: int = 5000, alpha: float = 0.05, seed: int = 11):
    x = np.asarray(x)
    if len(x) < 5:
        return (np.nan, np.nan)
    rng = np.random.default_rng(seed)
    idx = rng.integers(0, len(x), size=(n, len(x)))
    vals = func(x[idx], axis=1)
    return tuple(np.percentile(vals, [100 * alpha / 2, 100 * (1 - alpha / 2)]))


def significance(trades: pd.DataFrame) -> dict:
    if trades is None or len(trades) < 5:
        return {"n": 0 if trades is None else len(trades)}
    R = trades.R.values
    wins = R > 0
    avg_w = R[wins].mean() if wins.any() else 0.0
    avg_l = -R[~wins].mean() if (~wins).any() else 0.0
    be = avg_l / (avg_w + avg_l) if (avg_w + avg_l) > 0 else 0.5
    t = stats.ttest_1samp(R, 0.0, alternative="greater")
    b = stats.binomtest(int(wins.sum()), len(R), be, alternative="greater")
    wr_ci = wilson_ci(int(wins.sum()), len(R))
    wr_bs = bootstrap_ci(wins.astype(float))
    ex_ci = bootstrap_ci(R)
    return {
        "n": len(R), "win_rate": wins.mean(), "wr_wilson_lo": wr_ci[0], "wr_wilson_hi": wr_ci[1],
        "wr_boot_lo": wr_bs[0], "wr_boot_hi": wr_bs[1], "breakeven_wr": be,
        "expectancy": R.mean(), "exp_ci_lo": ex_ci[0], "exp_ci_hi": ex_ci[1],
        "t_pvalue": float(t.pvalue), "binom_pvalue": float(b.pvalue),
        "significant_5pct": bool(t.pvalue < 0.05 and ex_ci[0] > 0),
    }


# ------------------------------------------------------------------ Monte Carlo

def monte_carlo(R: np.ndarray, risk_pct: float, sims: int = 3000, seed: int = 3) -> dict:
    """Permutation MC (same trades, random order) -> drawdown risk; bootstrap MC -> outcome risk."""
    R = np.asarray(R)
    if len(R) < 10:
        return {}
    rng = np.random.default_rng(seed)
    perm = np.array([rng.permutation(R) for _ in range(sims)]) * risk_pct
    eq = 100 + np.cumsum(perm, axis=1)
    peak = np.maximum.accumulate(np.c_[np.full(sims, 100.0), eq], axis=1)[:, 1:]
    dd = np.maximum(((eq - peak) / peak * 100).min(axis=1), -100.0)  # -100% = account blown
    boot = rng.choice(R, size=(sims, len(R)), replace=True) * risk_pct
    final = boot.sum(axis=1)
    return {
        "dd_median_%": float(np.median(dd)), "dd_95_%": float(np.percentile(dd, 5)),
        "dd_99_%": float(np.percentile(dd, 1)), "dd_worst_%": float(dd.min()),
        "final_ret_median_%": float(np.median(final)), "final_ret_5_%": float(np.percentile(final, 5)),
        "final_ret_95_%": float(np.percentile(final, 95)), "prob_loss_%": float((final < 0).mean() * 100),
        "dd_samples": dd, "final_samples": final,
    }


# ------------------------------------------------------------------ grid

def run_grid(md, base: BacktestConfig, grid: dict, cache: dict, news_ny=None, progress=None) -> list[dict]:
    keys = list(grid)
    combos = list(itertools.product(*[grid[k] for k in keys]))
    out = []
    for n, vals in enumerate(combos):
        params = dict(zip(keys, vals))
        cfg = base.copy(**params)
        tr, _ = run_backtest(md, cfg, news_ny, cache)
        out.append({"params": params, "cfg": cfg, "trades": tr})
        if progress:
            progress((n + 1) / len(combos), f"{base.strategy}: {params}")
    return out


def short_metrics(tr: pd.DataFrame) -> dict:
    if tr is None or not len(tr):
        return {"trades": 0, "win_rate_%": np.nan, "expectancy_R": np.nan, "total_R": 0.0, "pf": np.nan, "max_dd_R": 0.0}
    R = tr.sort_values("exit_time").R.values
    cum = np.cumsum(R)
    dd = (cum - np.maximum.accumulate(np.r_[0, cum])[1:]).min()
    p = tr.pnl
    return {"trades": len(R), "win_rate_%": 100 * (R > 0).mean(), "expectancy_R": R.mean(),
            "total_R": R.sum(), "pf": p[p > 0].sum() / -p[p < 0].sum() if (p < 0).any() else np.inf,
            "max_dd_R": min(dd, 0.0)}


def grid_table(results: list[dict]) -> pd.DataFrame:
    rows = []
    for r in results:
        rows.append({**r["params"], **short_metrics(r["trades"])})
    return pd.DataFrame(rows)


def _slice(tr, t0, t1):
    if tr is None or not len(tr):
        return tr
    return tr[(tr.entry_time >= t0) & (tr.entry_time < t1)]


def _pick_best(results, t0, t1, min_trades):
    best, best_score = None, -np.inf
    for r in results:
        m = short_metrics(_slice(r["trades"], t0, t1))
        if m["trades"] < min_trades:
            continue
        # selection score: expectancy shrunk toward 0 for small samples (penalises lucky configs)
        score = m["expectancy_R"] * m["trades"] / (m["trades"] + 30)
        if score > best_score:
            best, best_score = r, score
    return best


def train_test(results: list[dict], start, end, train_frac=0.7, min_trades=30) -> dict:
    start, end = pd.Timestamp(start), pd.Timestamp(end)
    split = start + (end - start) * train_frac
    rows = []
    for r in results:
        a = short_metrics(_slice(r["trades"], start, split))
        b = short_metrics(_slice(r["trades"], split, end + pd.Timedelta(days=1)))
        rows.append({**r["params"], "IS_trades": a["trades"], "IS_exp_R": a["expectancy_R"], "IS_WR_%": a["win_rate_%"],
                     "OOS_trades": b["trades"], "OOS_exp_R": b["expectancy_R"], "OOS_WR_%": b["win_rate_%"],
                     "OOS_total_R": b["total_R"]})
    tab = pd.DataFrame(rows)
    best = _pick_best(results, start, split, min_trades)
    chosen = None
    if best is not None:
        chosen = {"params": best["params"],
                  "IS": short_metrics(_slice(best["trades"], start, split)),
                  "OOS": short_metrics(_slice(best["trades"], split, end + pd.Timedelta(days=1))),
                  "OOS_trades_df": _slice(best["trades"], split, end + pd.Timedelta(days=1))}
    valid = tab.dropna(subset=["IS_exp_R", "OOS_exp_R"])
    valid = valid[(valid.IS_trades >= 10) & (valid.OOS_trades >= 5)]
    rho = stats.spearmanr(valid.IS_exp_R, valid.OOS_exp_R).statistic if len(valid) > 5 else np.nan
    return {"split": split, "table": tab, "chosen": chosen, "is_oos_rank_corr": rho}


def walk_forward(results: list[dict], start, end, train_months=6, test_months=2, min_trades=20) -> dict:
    start, end = pd.Timestamp(start), pd.Timestamp(end)
    folds, oos = [], []
    t0 = start
    while True:
        tr_end = t0 + pd.DateOffset(months=train_months)
        te_end = tr_end + pd.DateOffset(months=test_months)
        if tr_end >= end:
            break
        best = _pick_best(results, t0, tr_end, min_trades)
        if best is not None:
            is_m = short_metrics(_slice(best["trades"], t0, tr_end))
            seg = _slice(best["trades"], tr_end, min(te_end, end + pd.Timedelta(days=1)))
            os_m = short_metrics(seg)
            folds.append({"train_start": t0.date(), "test_start": tr_end.date(), "test_end": min(te_end, end).date(),
                          "chosen": str(best["params"]), "IS_trades": is_m["trades"], "IS_exp_R": is_m["expectancy_R"],
                          "OOS_trades": os_m["trades"], "OOS_exp_R": os_m["expectancy_R"], "OOS_total_R": os_m["total_R"]})
            if seg is not None and len(seg):
                oos.append(seg)
        else:
            folds.append({"train_start": t0.date(), "test_start": tr_end.date(), "test_end": min(te_end, end).date(),
                          "chosen": "none (too few trades)", "IS_trades": 0, "IS_exp_R": np.nan,
                          "OOS_trades": 0, "OOS_exp_R": np.nan, "OOS_total_R": 0.0})
        t0 = t0 + pd.DateOffset(months=test_months)
        if te_end >= end:
            break
    ft = pd.DataFrame(folds)
    oos_df = pd.concat(oos).sort_values("entry_time") if oos else pd.DataFrame()
    m = short_metrics(oos_df) if len(oos_df) else short_metrics(None)
    is_mean = ft.IS_exp_R.mean() if len(ft) else np.nan
    wfe = (m["expectancy_R"] / is_mean) if is_mean and is_mean > 0 and not np.isnan(m["expectancy_R"]) else np.nan
    return {"folds": ft, "oos_trades": oos_df, "oos": m, "wfe": wfe,
            "pct_positive_folds": 100 * (ft.OOS_total_R > 0).mean() if len(ft) else np.nan}


def stability(results: list[dict], grid: dict, min_trades=30) -> dict:
    tab = grid_table(results)
    ok = tab[tab.trades >= min_trades]
    if not len(ok):
        return {"pct_positive": np.nan, "neighbour_pct_positive": np.nan, "best": None, "exp_std": np.nan}
    best_row = ok.loc[ok.expectancy_R.idxmax()]
    keys = list(grid)
    nb = []
    for _, r in ok.iterrows():
        diff = [k for k in keys if r[k] != best_row[k]]
        if len(diff) == 1:
            k = diff[0]
            vals = list(grid[k])
            if isinstance(vals[0], (int, float)) and not isinstance(vals[0], bool):
                if abs(vals.index(r[k]) - vals.index(best_row[k])) == 1:
                    nb.append(r.expectancy_R)
            else:
                nb.append(r.expectancy_R)
    return {"pct_positive": 100 * (ok.expectancy_R > 0).mean(),
            "neighbour_pct_positive": 100 * np.mean(np.array(nb) > 0) if nb else np.nan,
            "best": {k: best_row[k] for k in keys} | {"expectancy_R": best_row.expectancy_R, "trades": int(best_row.trades)},
            "exp_std": ok.expectancy_R.std(), "configs_tested": len(tab), "configs_with_enough_trades": len(ok)}


def overfit_verdict(tt: dict, wf: dict, stab: dict) -> tuple[bool, list[str]]:
    msgs, flags = [], 0
    ch = tt.get("chosen")
    if ch:
        if ch["IS"]["expectancy_R"] > 0 and (np.isnan(ch["OOS"]["expectancy_R"]) or ch["OOS"]["expectancy_R"] <= 0):
            flags += 1
            msgs.append("Best in-sample config loses money out-of-sample.")
    rho = tt.get("is_oos_rank_corr")
    if rho is not None and not np.isnan(rho) and rho < 0.2:
        flags += 1
        msgs.append(f"In-sample ranking does not predict out-of-sample ranking (Spearman {rho:.2f}).")
    if not np.isnan(wf.get("wfe", np.nan)) and wf["wfe"] < 0.5:
        flags += 1
        msgs.append(f"Walk-forward efficiency {wf['wfe']:.2f} < 0.5.")
    if wf["oos"]["trades"] and wf["oos"]["expectancy_R"] <= 0:
        flags += 1
        msgs.append("Walk-forward out-of-sample expectancy is not positive.")
    if not np.isnan(stab.get("pct_positive", np.nan)) and stab["pct_positive"] < 50:
        flags += 1
        msgs.append(f"Only {stab['pct_positive']:.0f}% of parameter configurations are profitable.")
    if not np.isnan(stab.get("neighbour_pct_positive", np.nan)) and stab["neighbour_pct_positive"] < 50:
        flags += 1
        msgs.append("The best configuration's neighbours are mostly unprofitable (isolated peak).")
    if not msgs:
        msgs.append("No overfitting red flags triggered.")
    return flags >= 2, msgs


# ------------------------------------------------------------------ ranking

def rank_strategies(summary: dict) -> pd.DataFrame:
    """
    summary[strategy] = {"metrics":..., "sig":..., "wf":..., "stab":...}
    Each criterion is ranked 1 (best) .. 3; the total is the sum (lower = better).
    Criteria: expectancy, profit factor, max drawdown, win-rate CI lower bound (vs break-even),
    statistical significance (t-test p), walk-forward OOS expectancy, consistency (profitable months %).
    """
    rows = []
    for s, d in summary.items():
        m, sig, wf, st = d["metrics"], d["sig"], d["wf"], d["stab"]
        rows.append({
            "strategy": s,
            "trades": m.get("Total trades", 0),
            "expectancy_R": m.get("Expectancy R", np.nan),
            "profit_factor": m.get("Profit factor", np.nan),
            "max_dd_%": m.get("Max drawdown %", np.nan),
            "win_rate_%": m.get("Win rate %", np.nan),
            "wr_edge_lo": (sig.get("wr_wilson_lo", np.nan) - sig.get("breakeven_wr", np.nan)) * 100,
            "p_value": sig.get("t_pvalue", np.nan),
            "exp_ci": f"[{sig.get('exp_ci_lo', np.nan):+.3f}, {sig.get('exp_ci_hi', np.nan):+.3f}]",
            "wf_oos_exp_R": wf["oos"]["expectancy_R"],
            "wf_oos_trades": wf["oos"]["trades"],
            "profitable_months_%": m.get("Profitable months %", np.nan),
            "grid_pct_profitable": st.get("pct_positive", np.nan),
            "edge": bool(sig.get("significant_5pct", False) and (wf["oos"]["expectancy_R"] or -1) > 0),
        })
    df = pd.DataFrame(rows)
    crit = {"expectancy_R": False, "profit_factor": False, "max_dd_%": False, "wr_edge_lo": False,
            "p_value": True, "wf_oos_exp_R": False, "profitable_months_%": False}
    # max_dd_% is negative: larger (closer to 0) is better -> ascending=False also correct
    score = np.zeros(len(df))
    for c, asc in crit.items():
        score += df[c].fillna(-1e9 if not asc else 1e9).rank(ascending=asc, method="min").values
    df["rank_score"] = score
    df = df.sort_values(["rank_score", "wf_oos_exp_R"], ascending=[True, False]).reset_index(drop=True)
    df.insert(0, "place", ["🥇", "🥈", "🥉"][:len(df)] + [""] * max(0, len(df) - 3))
    return df
