"""
Full research run from the command line (no dashboard needed).

    py -3.13 main.py                                  # uses data/XAUUSD_M5.csv
    py -3.13 main.py --data data/XAUUSD_M15.csv       # longer history, M15 entries
    py -3.13 main.py --data data/XAUUSD_M5.csv --quick

Writes results/<tag>/REPORT.md, CSV tables, trade lists and charts/<tag>/*.html
"""
from __future__ import annotations

import argparse
import json
import os
import sys
import time

try:
    sys.stdout.reconfigure(encoding="utf-8", errors="replace")
except Exception:
    pass

import numpy as np
import pandas as pd

import statistical_validation as sv
from backtester import run_backtest
from config import BacktestConfig, RR_GRID, STRATEGIES
from data_loader import load_csv, build_market, data_summary, infer_tf
from performance_metrics import compute_metrics, breakdown, SUMMARY_KEYS
import visualization as viz

ROOT = os.path.dirname(os.path.abspath(__file__))


def default_config(strategy: str, entry_tf: str, **kw) -> BacktestConfig:
    """The rule set exactly as specified, before any parameter search."""
    if strategy == "CRT":
        c = BacktestConfig(strategy="CRT", entry_tf=entry_tf, ref_range="H4", rr=2.0, tp_method="fixed_rr")
    elif strategy == "ICT":
        c = BacktestConfig(strategy="ICT", entry_tf=entry_tf, rr=2.0, tp_method="fixed_rr")
    else:
        c = BacktestConfig(strategy="CRT+ICT", entry_tf=entry_tf, ref_range="H4", htf_filter=True,
                           tp_method="range_opposite", min_rr=2.0, rr=2.0)
    return c.copy(**kw)


def default_grid(strategy: str, quick=False) -> tuple[dict, dict]:
    """(base overrides, grid). Kept deliberately coarse - a coarse grid is harder to overfit."""
    sessions = ["All", "London", "New York"]
    rr = [1.5, 2.0, 3.0] if quick else RR_GRID
    if strategy == "CRT":
        return {}, {"ref_range": ["H1", "H4", "PDR", "PSR"], "rr": rr, "session": sessions}
    if strategy == "ICT":
        return {}, {"disp_body_atr": [0.8, 1.0, 1.3], "rr": rr, "session": sessions}
    return {"tp_method": "fixed_rr", "min_rr": 0.0}, {"ref_range": ["H1", "H4", "PDR", "PSR"], "rr": rr, "session": sessions}


EFFECTS = {
    "direction": ["Both", "Long", "Short"],
    "session": ["All", "Asian", "London", "New York", "Overlap"],
    "htf_filter": [False, True],
    "news_filter": [False, True],
    "max_trades_per_session": [1, 2, 3],
    "sl_method": ["sweep", "sweep_atr", "atr"],
    "tp_method": ["fixed_rr", "range_opposite", "midpoint", "liquidity"],
    "fvg_entry_level": [0.0, 0.5, 1.0],
    "weekdays": [(0,), (1,), (2,), (3,), (4,)],
}


def effect_study(md, base: BacktestConfig, cache, news_ny=None) -> pd.DataFrame:
    rows = []
    for k, vals in EFFECTS.items():
        if k == "fvg_entry_level" and base.strategy == "CRT":
            continue
        for v in vals:
            cfg = base.copy(**{k: v})
            if k == "tp_method" and v != "fixed_rr" and base.strategy != "CRT+ICT":
                cfg = cfg.copy(min_rr=1.0)
            tr, _ = run_backtest(md, cfg, news_ny, cache)
            m = sv.short_metrics(tr)
            label = ["Mon", "Tue", "Wed", "Thu", "Fri"][v[0]] if k == "weekdays" else v
            rows.append({"factor": k, "value": str(label), **m})
    return pd.DataFrame(rows)


def research(md, strategies=STRATEGIES, quick=False, news_ny=None, progress=None, train_months=6, test_months=2):
    out = {}
    for s in strategies:
        cache = {}
        base = default_config(s, md.base_tf)
        tr, _ = run_backtest(md, base, news_ny, cache)
        metrics = compute_metrics(tr, base.initial_balance, base.risk_pct, md.start, md.end)
        sig = sv.significance(tr)
        mc = sv.monte_carlo(tr.R.values, base.risk_pct) if len(tr) >= 10 else {}
        over, grid = default_grid(s, quick)
        gbase = base.copy(**over)
        res = sv.run_grid(md, gbase, grid, cache, news_ny, progress)
        tt = sv.train_test(res, md.start, md.end)
        wf = sv.walk_forward(res, md.start, md.end, train_months, test_months)
        st = sv.stability(res, grid)
        overfit, msgs = sv.overfit_verdict(tt, wf, st)
        eff = effect_study(md, base, cache, news_ny)
        out[s] = dict(cfg=base, trades=tr, metrics=metrics, sig=sig, mc=mc, grid=grid,
                      grid_table=sv.grid_table(res), tt=tt, wf=wf, stab=st, overfit=overfit,
                      overfit_msgs=msgs, effects=eff)
    ranking = sv.rank_strategies({k: v for k, v in out.items()})
    return out, ranking


def _fmt(v):
    if isinstance(v, (float, np.floating)):
        return f"{v:,.3f}" if abs(v) < 1000 else f"{v:,.0f}"
    return str(v)


def write_report(out, ranking, md, summary, tag, elapsed):
    rdir = os.path.join(ROOT, "results", tag)
    cdir = os.path.join(ROOT, "charts", tag)
    os.makedirs(rdir, exist_ok=True)
    os.makedirs(cdir, exist_ok=True)
    L = [f"# XAUUSD strategy lab - research report ({tag})", "",
         f"Data: {summary['timeframe']} bars {summary['first']} -> {summary['last']} ({summary['bars']:,} bars), "
         f"median recorded spread {summary['median_spread_points']:.0f} points. Run time {elapsed:.0f}s.", "",
         "Costs: spread = max(bar spread, 25 points), 5 points slippage on market entries/stops, "
         "$7/lot round-turn commission. Risk 1% of initial balance per trade, one position at a time. "
         "Stop assumed first when a bar touches stop and target.", ""]
    L += ["## Ranking", "", ranking.drop(columns=[]).to_markdown(index=False, floatfmt=".3f"), ""]
    rows = {s: {k: d["metrics"].get(k, np.nan) for k in SUMMARY_KEYS} for s, d in out.items()}
    L += ["## Default rule-set results (no optimisation)", "", pd.DataFrame(rows).to_markdown(floatfmt=".3f"), ""]
    for s, d in out.items():
        L += [f"## {s}", "", f"Config: `{ {k: v for k, v in d['cfg'].to_dict().items() if k in ('ref_range','rr','tp_method','min_rr','htf_filter','session','sl_method','fvg_entry_level')} }`", ""]
        L += ["### All metrics", ""] + [f"- **{k}**: {_fmt(v)}" for k, v in d["metrics"].items()] + [""]
        sg = d["sig"]
        if sg.get("n", 0) >= 5:
            L += ["### Statistical significance", "",
                  f"- Win rate {100*sg['win_rate']:.1f}% (95% Wilson CI {100*sg['wr_wilson_lo']:.1f}-{100*sg['wr_wilson_hi']:.1f}%, "
                  f"bootstrap {100*sg['wr_boot_lo']:.1f}-{100*sg['wr_boot_hi']:.1f}%), break-even win rate {100*sg['breakeven_wr']:.1f}%",
                  f"- Expectancy {sg['expectancy']:+.3f}R, 95% bootstrap CI [{sg['exp_ci_lo']:+.3f}, {sg['exp_ci_hi']:+.3f}]",
                  f"- t-test p (mean R > 0) = {sg['t_pvalue']:.4f}; binomial p (WR > break-even) = {sg['binom_pvalue']:.4f}",
                  f"- **Statistically significant edge at 5%: {'YES' if sg['significant_5pct'] else 'NO'}**", ""]
        if d["mc"]:
            mc = d["mc"]
            L += ["### Monte Carlo (3,000 runs)", "",
                  f"- Drawdown: median {mc['dd_median_%']:.1f}%, 95th pct {mc['dd_95_%']:.1f}%, 99th pct {mc['dd_99_%']:.1f}%",
                  f"- Bootstrap total return: median {mc['final_ret_median_%']:+.1f}%, 5-95% [{mc['final_ret_5_%']:+.1f}%, {mc['final_ret_95_%']:+.1f}%], P(loss) {mc['prob_loss_%']:.0f}%", ""]
        tt, wf, st = d["tt"], d["wf"], d["stab"]
        ch = tt["chosen"]
        L += ["### Train / test (chronological 70/30)", "", f"Split at {tt['split'].date()}."]
        if ch:
            L += [f"- Chosen on train: `{ch['params']}` -> IS {ch['IS']['trades']} trades {ch['IS']['expectancy_R']:+.3f}R; "
                  f"OOS {ch['OOS']['trades']} trades {ch['OOS']['expectancy_R']:+.3f}R ({ch['OOS']['total_R']:+.1f}R total)"]
        L += [f"- Spearman rank correlation IS vs OOS expectancy across grid: {tt['is_oos_rank_corr']:.2f}", ""]
        L += ["### Walk-forward (6-month train, 2-month test, rolling)", "",
              wf["folds"].to_markdown(index=False, floatfmt=".3f") if len(wf["folds"]) else "no folds", "",
              f"- OOS combined: {wf['oos']['trades']} trades, expectancy {wf['oos']['expectancy_R']:+.3f}R, "
              f"total {wf['oos']['total_R']:+.1f}R, WR {wf['oos']['win_rate_%']:.1f}%, positive folds {wf['pct_positive_folds']:.0f}%, "
              f"WFE {wf['wfe']:.2f}" if wf["oos"]["trades"] else "- no OOS trades", ""]
        L += ["### Parameter stability", "",
              f"- {st.get('configs_with_enough_trades', 0)} of {st.get('configs_tested', 0)} configs had >= 30 trades; "
              f"{st['pct_positive']:.0f}% of them profitable; best-config neighbours profitable {st['neighbour_pct_positive']:.0f}%",
              f"- Best grid config (in-sample, full period - optimistic): {st['best']}", ""]
        L += [f"### Overfitting verdict: {'LIKELY OVERFIT / FRAGILE' if d['overfit'] else 'no strong evidence of overfitting'}", ""]
        L += [f"- {m}" for m in d["overfit_msgs"]] + [""]
        L += ["### One-factor effects (from the default config)", "", d["effects"].to_markdown(index=False, floatfmt=".3f"), ""]
        L += ["### Full grid", "", d["grid_table"].sort_values("expectancy_R", ascending=False).to_markdown(index=False, floatfmt=".3f"), ""]
        # files
        d["trades"].to_csv(os.path.join(rdir, f"trades_{s.replace('+','_')}.csv"), index=False)
        d["grid_table"].to_csv(os.path.join(rdir, f"grid_{s.replace('+','_')}.csv"), index=False)
        d["wf"]["folds"].to_csv(os.path.join(rdir, f"walkforward_{s.replace('+','_')}.csv"), index=False)
        d["effects"].to_csv(os.path.join(rdir, f"effects_{s.replace('+','_')}.csv"), index=False)
        tr = d["trades"]
        if len(tr):
            for lbl, sub in (("win", tr[tr.R > 0]), ("loss", tr[tr.R <= 0])):
                for _, row in sub.head(3).iterrows():
                    fig = viz.trade_chart(md.bars, row)
                    fig.write_html(os.path.join(cdir, f"{s.replace('+','_')}_{lbl}_{row.entry_time:%Y%m%d_%H%M}.html"), include_plotlyjs="cdn")
    trades = {s: d["trades"] for s, d in out.items()}
    viz.equity_chart(trades, 10_000).write_html(os.path.join(cdir, "equity.html"), include_plotlyjs="cdn")
    viz.drawdown_chart(trades, 10_000).write_html(os.path.join(cdir, "drawdown.html"), include_plotlyjs="cdn")
    ranking.to_csv(os.path.join(rdir, "ranking.csv"), index=False)
    with open(os.path.join(rdir, "REPORT.md"), "w", encoding="utf-8") as f:
        f.write("\n".join(L))
    with open(os.path.join(rdir, "summary.json"), "w") as f:
        json.dump({"data": summary, "ranking": ranking.to_dict("records")}, f, default=str, indent=1)
    return os.path.join(rdir, "REPORT.md")


if __name__ == "__main__":
    ap = argparse.ArgumentParser()
    ap.add_argument("--data", default=os.path.join(ROOT, "data", "XAUUSD_M5.csv"))
    ap.add_argument("--start")
    ap.add_argument("--end")
    ap.add_argument("--quick", action="store_true")
    a = ap.parse_args()
    t0 = time.time()
    df = load_csv(a.data)
    if a.start or a.end:
        from data_loader import slice_dates
        df = slice_dates(df, a.start, a.end)
    summ = data_summary(df)
    print("Data:", summ)
    md = build_market(df, infer_tf(df))

    def prog(p, msg):
        print(f"\r  grid {p*100:5.1f}%  {msg[:90]:<90}", end="", flush=True)

    out, ranking = research(md, quick=a.quick, progress=prog)
    print()
    tag = f"{summ['timeframe']}_{summ['first'][:10]}_{summ['last'][:10]}"
    path = write_report(out, ranking, md, summ, tag, time.time() - t0)
    print(ranking.to_string(index=False))
    print("Report:", path)
