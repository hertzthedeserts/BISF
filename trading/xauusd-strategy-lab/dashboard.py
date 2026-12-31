"""
Streamlit dashboard.   Launch:   py -3.13 -m streamlit run dashboard.py
"""
from __future__ import annotations

import glob
import hashlib
import os

import numpy as np
import pandas as pd
import streamlit as st

import statistical_validation as sv
import visualization as viz
from backtester import run_backtest
from config import RR_GRID, SESSION_CHOICES, STRATEGIES, REF_RANGES, DIRECTIONS, SERVER_MINUS_NY_HOURS
from data_loader import load_csv, build_market, data_summary, infer_tf, slice_dates, TF_MINUTES, DataError
from main import default_config, default_grid
from performance_metrics import compute_metrics, breakdown, SUMMARY_KEYS

ROOT = os.path.dirname(os.path.abspath(__file__))
st.set_page_config(page_title="XAUUSD Strategy Lab", page_icon="📈", layout="wide")


# ------------------------------------------------------------------ data

@st.cache_data(show_spinner="Reading CSV...")
def _load(raw: bytes):
    return load_csv(raw)


@st.cache_resource(show_spinner="Building multi-timeframe data...")
def _market(file_hash: str, start, end, entry_tf: str, _df):
    return build_market(slice_dates(_df, start, end), entry_tf)


def _news(raw: bytes | None):
    if not raw:
        return None
    n = load_news(raw)
    return n


def load_news(raw: bytes) -> np.ndarray:
    import io
    df = pd.read_csv(io.BytesIO(raw))
    col = next(c for c in df.columns if c.lower() in ("timestamp", "time", "datetime", "date"))
    ts = pd.to_datetime(df[col], utc=True).dt.tz_convert("America/New_York").dt.tz_localize(None)
    return ts.values.astype("datetime64[ns]")


st.title("📈 XAUUSD Strategy Lab — CRT vs ICT vs CRT+ICT")

with st.sidebar:
    st.header("1 · Data")
    files = sorted(glob.glob(os.path.join(ROOT, "data", "*.csv")))
    up = st.file_uploader("Upload XAUUSD CSV (MT5 export)", type=["csv", "txt"])
    pick = st.selectbox("...or use a file in data/", ["-"] + [os.path.basename(f) for f in files],
                        index=1 + [os.path.basename(f) for f in files].index("XAUUSD_M5.csv") if "XAUUSD_M5.csv" in [os.path.basename(f) for f in files] else 0)
    raw = up.getvalue() if up else (open(os.path.join(ROOT, "data", pick), "rb").read() if pick != "-" else None)

if raw is None:
    st.info("Upload a CSV or put one in the **data/** folder. See the *Help* tab below for how to export it from MetaTrader 5.")
    df = None
else:
    try:
        df = _load(raw)
    except DataError as e:
        st.error(f"Could not read the file: {e}")
        st.stop()
fhash = hashlib.md5(raw).hexdigest() if raw else ""

with st.sidebar:
    if df is not None:
        summ = data_summary(df)
        st.caption(f"{summ['timeframe']} · {summ['bars']:,} bars · {summ['first'][:10]} → {summ['last'][:10]}")
        dmin, dmax = df.index[0].date(), df.index[-1].date()
        dr = st.date_input("2 · Backtest period", (dmin, dmax), min_value=dmin, max_value=dmax)
        start, end = (dr if isinstance(dr, tuple) and len(dr) == 2 else (dmin, dmax))
        base_tf = summ["timeframe"]
        tfs = [t for t in ("M1", "M5", "M15") if TF_MINUTES[t] >= TF_MINUTES.get(base_tf, 99)]
        entry_tf = st.selectbox("Entry timeframe", tfs, index=tfs.index("M5") if "M5" in tfs else 0)
    st.header("3 · Strategies")
    strategies = st.multiselect("Strategies", STRATEGIES, default=STRATEGIES)
    st.header("4 · Risk & reward")
    rr = st.select_slider("Risk : reward (fixed-RR target)", RR_GRID, value=2.0)
    risk_pct = st.number_input("Risk per trade (% of balance)", 0.1, 5.0, 1.0, 0.1)
    balance = st.number_input("Starting balance ($)", 1000.0, 1e7, 10000.0, 1000.0)
    st.header("5 · Rules")
    ref = st.selectbox("CRT reference range", ["Default (H4)"] + REF_RANGES)
    tp = st.selectbox("Take-profit method", ["Default", "fixed_rr", "range_opposite", "midpoint", "liquidity"],
                      help="Default: CRT & ICT = fixed RR, CRT+ICT = opposite CRT boundary with min 2R")
    slm = st.selectbox("Stop-loss method", ["sweep", "sweep_atr", "atr"])
    session = st.selectbox("Session", SESSION_CHOICES)
    direction = st.selectbox("Direction", DIRECTIONS)
    htf = st.selectbox("H4 trend filter", ["Default", "On", "Off"], help="Default: on for CRT+ICT only")
    with st.expander("More filters"):
        news = st.checkbox("Avoid news (NFP ± window, + your file)")
        news_file = st.file_uploader("Optional news CSV (timestamp in UTC)", type=["csv"])
        news_win = st.number_input("News window (minutes)", 5, 240, 30)
        wd = st.multiselect("Weekdays", ["Mon", "Tue", "Wed", "Thu", "Fri"], default=["Mon", "Tue", "Wed", "Thu", "Fri"])
        mtps = st.number_input("Max trades per session", 1, 10, 2)
        hold = st.number_input("Time stop (hours)", 1.0, 120.0, 24.0)
    with st.expander("Costs"):
        spr = st.number_input("Minimum spread (points, 1 pt = $0.01)", 0.0, 200.0, 25.0)
        slip = st.number_input("Slippage (points)", 0.0, 100.0, 5.0)
        comm = st.number_input("Commission ($ per lot round turn)", 0.0, 50.0, 7.0)
    with st.expander("ICT / FVG settings"):
        fvg_lvl = st.select_slider("FVG entry level (0 = edge, 0.5 = 50%, 1 = far edge)", [0.0, 0.25, 0.5, 0.75, 1.0], 0.5)
        disp = st.select_slider("Displacement body ≥ × ATR", [0.6, 0.8, 1.0, 1.2, 1.5], 1.0)
        mssw = st.number_input("Sweep → MSS window (bars)", 3, 60, 12)
        pd_req = st.checkbox("Premium/discount filter", True)
        ote = st.checkbox("Require OTE (62–79% fib)", False)
        em = st.selectbox("Entry model", ["fvg", "ob"])
    validate = st.checkbox("Also run validation (grid, walk-forward, Monte Carlo) — slower", False)
    run = st.button("▶ RUN BACKTEST", type="primary", use_container_width=True, disabled=df is None)


def make_cfg(s):
    c = default_config(s, entry_tf)
    kw = dict(rr=rr, risk_pct=risk_pct, initial_balance=balance, sl_method=slm, session=session, direction=direction,
              news_filter=news, news_window_min=int(news_win), max_trades_per_session=int(mtps),
              weekdays=tuple(["Mon", "Tue", "Wed", "Thu", "Fri"].index(w) for w in wd), max_hold_hours=hold,
              min_spread_points=spr, slippage_points=slip, commission_per_lot=comm, fvg_entry_level=fvg_lvl,
              disp_body_atr=disp, mss_window_bars=int(mssw), require_premium_discount=pd_req, use_ote=ote, entry_model=em)
    if not ref.startswith("Default"):
        kw["ref_range"] = ref
    if tp != "Default":
        kw["tp_method"] = tp
        if tp != "fixed_rr" and s != "CRT+ICT":
            kw["min_rr"] = 1.0
    if htf != "Default":
        kw["htf_filter"] = htf == "On"
    return c.copy(**kw)


if run and df is not None:
    md = _market(fhash, start, end, entry_tf, df)
    news_ny = _news(news_file.getvalue() if news_file else None)
    cache = st.session_state.setdefault(f"cache_{fhash}_{start}_{end}_{entry_tf}", {})
    res = {}
    prog = st.progress(0.0, "Running backtests...")
    for n, s in enumerate(strategies):
        cfg = make_cfg(s)
        prog.progress(n / max(len(strategies), 1), f"{s}: generating setups and simulating...")
        tr, _ = run_backtest(md, cfg, news_ny, cache)
        res[s] = {"cfg": cfg, "trades": tr}
    val = {}
    if validate:
        for s in strategies:
            over, grid = default_grid(s)
            gb = res[s]["cfg"].copy(session="All", **over)
            rs = sv.run_grid(md, gb, grid, cache, news_ny, lambda p, m: prog.progress(min(p, 1.0), m))
            tt = sv.train_test(rs, md.start, md.end)
            wf = sv.walk_forward(rs, md.start, md.end)
            stb = sv.stability(rs, grid)
            over_flag, msgs = sv.overfit_verdict(tt, wf, stb)
            val[s] = dict(grid=grid, table=sv.grid_table(rs), tt=tt, wf=wf, stab=stb, overfit=over_flag, msgs=msgs)
    prog.empty()
    st.session_state["res"] = res
    st.session_state["val"] = val
    st.session_state["md"] = md
    st.session_state["period"] = (md.start, md.end)

res = st.session_state.get("res")
md = st.session_state.get("md")

tabs = st.tabs(["Overview", "Win rate", "Equity", "Drawdown", "Monthly", "Breakdown", "Validation",
                "Trade explorer", "Research report", "Help"])

if res:
    with st.expander("🔎 Filter results (applies to every tab)", expanded=False):
        all_tr = pd.concat([r["trades"] for r in res.values() if len(r["trades"])], ignore_index=True) if any(len(r["trades"]) for r in res.values()) else pd.DataFrame()
        years = sorted(all_tr.year.unique().tolist()) if len(all_tr) else []
        c1, c2, c3, c4 = st.columns(4)
        f_years = c1.multiselect("Year", years, default=years)
        f_sess = c2.multiselect("Session", ["Asian", "London", "Overlap", "New York", "Off-hours"],
                                default=["Asian", "London", "Overlap", "New York", "Off-hours"])
        f_dir = c3.multiselect("Direction", ["Long", "Short"], default=["Long", "Short"])
        f_strat = c4.multiselect("Strategy", list(res), default=list(res))

    def filt(tr):
        if tr is None or not len(tr):
            return tr
        return tr[tr.year.isin(f_years) & tr.session.isin(f_sess) & tr.direction.isin(f_dir)]

    T = {s: filt(r["trades"]) for s, r in res.items() if s in f_strat}
    p0, p1 = st.session_state["period"]
    M = {s: compute_metrics(t, res[s]["cfg"].initial_balance, res[s]["cfg"].risk_pct, p0, p1) for s, t in T.items()}
    SIG = {s: sv.significance(t) for s, t in T.items()}
    bal = next(iter(res.values()))["cfg"].initial_balance

    with tabs[0]:
        st.subheader("Side-by-side comparison")
        cols = st.columns(max(len(T), 1))
        for col, (s, m) in zip(cols, M.items()):
            with col:
                st.markdown(f"### {s}")
                if not m.get("Total trades"):
                    st.warning("No trades")
                    continue
                st.metric("Expectancy", f"{m['Expectancy R']:+.3f} R")
                st.metric("Win rate", f"{m['Win rate %']:.1f}%", help=f"n = {m['Total trades']}")
                st.metric("Profit factor", f"{m['Profit factor']:.2f}")
                st.metric("Max drawdown", f"{m['Max drawdown %']:.1f}%")
                sg = SIG[s]
                if sg.get("n", 0) >= 5:
                    ok = sg["significant_5pct"]
                    (st.success if ok else st.error)(
                        f"{'Statistically significant edge' if ok else 'No significant edge'} "
                        f"(p = {sg['t_pvalue']:.3f}, 95% CI {sg['exp_ci_lo']:+.3f} … {sg['exp_ci_hi']:+.3f} R)")
        tab = pd.DataFrame({s: {k: m.get(k, np.nan) for k in SUMMARY_KEYS} for s, m in M.items()})
        st.dataframe(tab.style.format(precision=3), use_container_width=True)
        with st.expander("All 25+ metrics"):
            st.dataframe(pd.DataFrame(M).astype(str), use_container_width=True)
        if st.session_state.get("val"):
            summ_rank = {s: {"metrics": M[s], "sig": SIG[s], "wf": st.session_state["val"][s]["wf"],
                             "stab": st.session_state["val"][s]["stab"]} for s in T if s in st.session_state["val"]}
            if len(summ_rank) >= 2:
                st.subheader("Evidence-based ranking")
                rk = sv.rank_strategies(summ_rank)
                st.dataframe(rk, use_container_width=True, hide_index=True)
                if not rk.edge.any():
                    st.error("None of the strategies shows a statistically significant edge that also holds up out-of-sample.")
        else:
            st.caption("Tick *Also run validation* in the sidebar to get the out-of-sample ranking.")

    with tabs[1]:
        st.plotly_chart(viz.winrate_ci_chart({s: SIG[s] for s in T if SIG[s].get("n", 0) >= 5}), use_container_width=True)
        rows = []
        for s, g in SIG.items():
            if g.get("n", 0) >= 5:
                rows.append({"strategy": s, "n": g["n"], "win rate %": 100 * g["win_rate"],
                             "Wilson 95% CI": f"{100*g['wr_wilson_lo']:.1f} – {100*g['wr_wilson_hi']:.1f}",
                             "bootstrap 95% CI": f"{100*g['wr_boot_lo']:.1f} – {100*g['wr_boot_hi']:.1f}",
                             "break-even WR %": 100 * g["breakeven_wr"], "binomial p": g["binom_pvalue"]})
        st.dataframe(pd.DataFrame(rows), use_container_width=True, hide_index=True)
        st.caption("A strategy only has an edge if the whole confidence interval sits above the break-even win rate.")

    with tabs[2]:
        unit = st.radio("Units", ["$", "R"], horizontal=True)
        st.plotly_chart(viz.equity_chart(T, bal, in_r=unit == "R"), use_container_width=True)

    with tabs[3]:
        st.plotly_chart(viz.drawdown_chart(T, bal), use_container_width=True)
        for s, t in T.items():
            if t is not None and len(t) >= 10:
                mc = sv.monte_carlo(t.R.values, res[s]["cfg"].risk_pct, sims=2000)
                st.markdown(f"**{s}** — Monte Carlo (random trade order, 2,000 runs): median max DD {mc['dd_median_%']:.1f}%, "
                            f"95% worst {mc['dd_95_%']:.1f}%, 99% worst {mc['dd_99_%']:.1f}%")
                st.plotly_chart(viz.mc_hist(np.clip(mc["dd_samples"], -100, 0), f"{s}: simulated max drawdown", "max drawdown %"),
                                use_container_width=True)

    with tabs[4]:
        v = st.radio("Value", ["R", "pnl"], horizontal=True)
        for s, t in T.items():
            st.plotly_chart(viz.monthly_heatmap(t, s, v), use_container_width=True)

    with tabs[5]:
        by = st.selectbox("Break down by", ["direction", "session", "weekday", "year", "exit_reason", "setup", "ltype"])
        for s, t in T.items():
            if t is not None and len(t) and by in t:
                st.markdown(f"**{s}**")
                st.dataframe(breakdown(t, by), use_container_width=True)

    with tabs[6]:
        val = st.session_state.get("val") or {}
        if not val:
            st.info("Tick *Also run validation* in the sidebar and run again.")
        for s, v in val.items():
            st.markdown(f"## {s}")
            (st.error if v["overfit"] else st.success)(
                ("LIKELY OVERFIT / FRAGILE — " if v["overfit"] else "No strong overfitting evidence — ") + " ".join(v["msgs"]))
            ch = v["tt"]["chosen"]
            if ch:
                st.markdown(f"**Train/test** (split {v['tt']['split'].date()}): best on train `{ch['params']}` → "
                            f"IS {ch['IS']['expectancy_R']:+.3f}R ({ch['IS']['trades']} tr) · OOS {ch['OOS']['expectancy_R']:+.3f}R "
                            f"({ch['OOS']['trades']} tr). IS→OOS rank correlation {v['tt']['is_oos_rank_corr']:.2f}")
            wf = v["wf"]
            st.markdown(f"**Walk-forward** OOS: {wf['oos']['trades']} trades, {wf['oos']['expectancy_R']:+.3f}R/trade, "
                        f"{wf['oos']['total_R']:+.1f}R total, efficiency {wf['wfe']:.2f}")
            st.dataframe(wf["folds"], use_container_width=True, hide_index=True)
            if len(wf["oos_trades"]):
                st.plotly_chart(viz.equity_chart({f"{s} walk-forward OOS": wf["oos_trades"]}, bal, in_r=True), use_container_width=True)
            stb = v["stab"]
            st.markdown(f"**Stability**: {stb['pct_positive']:.0f}% of configs profitable; neighbours of best "
                        f"{stb['neighbour_pct_positive']:.0f}% profitable.")
            tabg = v["table"]
            keys = list(v["grid"])
            if len(keys) >= 2:
                st.plotly_chart(viz.sensitivity_heatmap(tabg[tabg.session == "All"] if "session" in tabg else tabg,
                                                        keys[1], keys[0], title=f"{s}: expectancy (R), all sessions"),
                                use_container_width=True)
            with st.expander("Full grid"):
                st.dataframe(tabg.sort_values("expectancy_R", ascending=False), use_container_width=True, hide_index=True)

    with tabs[7]:
        s = st.selectbox("Strategy", list(T))
        t = T.get(s)
        if t is None or not len(t):
            st.warning("No trades.")
        else:
            c1, c2 = st.columns(2)
            only = c1.radio("Show", ["All", "Winners", "Losers"], horizontal=True)
            tt = t if only == "All" else t[t.R > 0] if only == "Winners" else t[t.R <= 0]
            cols = ["entry_time", "direction", "setup", "entry_price", "stop_loss", "take_profit", "exit_time",
                    "exit_price", "exit_reason", "result", "R", "session", "duration_min"]
            st.dataframe(tt[cols].reset_index(drop=True).style.format(precision=2), use_container_width=True, height=300)
            if len(tt):
                k = st.number_input(f"Trade # to chart (0 – {len(tt)-1})", 0, len(tt) - 1, 0)
                row = tt.iloc[int(k)]
                st.plotly_chart(viz.trade_chart(md.bars, row), use_container_width=True)
                st.markdown("**Why this trade was taken**")
                for line in viz.explain_trade(row):
                    st.markdown(f"- {line}")
            st.download_button("Download trades CSV", t.to_csv(index=False).encode(), f"trades_{s}.csv")
else:
    with tabs[0]:
        st.info("Choose settings in the sidebar and press **RUN BACKTEST**.")

with tabs[8]:
    reps = sorted(glob.glob(os.path.join(ROOT, "results", "*", "REPORT.md")))
    if not reps:
        st.info("No research report yet. Run `py -3.13 main.py` from the project folder.")
    else:
        r = st.selectbox("Report", reps, format_func=lambda p: os.path.basename(os.path.dirname(p)))
        st.markdown(open(r, encoding="utf-8").read())

with tabs[9]:
    st.markdown(open(os.path.join(ROOT, "README.md"), encoding="utf-8").read() if os.path.exists(os.path.join(ROOT, "README.md")) else "")
