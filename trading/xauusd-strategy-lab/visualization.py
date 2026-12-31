"""Plotly charts: equity, drawdown, heatmaps, confidence intervals and annotated trade charts."""
from __future__ import annotations

import numpy as np
import pandas as pd
import plotly.graph_objects as go
from plotly.subplots import make_subplots

from performance_metrics import equity_curve, monthly_table

COLORS = {"CRT": "#2a78d6", "ICT": "#e3742b", "CRT+ICT": "#2f9e6e"}
WIN, LOSS = "#1f9d55", "#d64545"


def _layout(fig, title, h=420):
    fig.update_layout(title=title, height=h, margin=dict(l=40, r=20, t=50, b=40),
                      legend=dict(orientation="h", y=1.08), hovermode="x unified")
    return fig


def equity_chart(results: dict, initial: float, in_r=False):
    fig = go.Figure()
    for name, tr in results.items():
        if tr is None or not len(tr):
            continue
        if in_r:
            t = tr.sort_values("exit_time")
            fig.add_trace(go.Scatter(x=t.exit_time, y=t.R.cumsum(), name=name, line=dict(color=COLORS.get(name))))
        else:
            ec = equity_curve(tr, initial)
            fig.add_trace(go.Scatter(x=ec.time, y=ec.equity, name=name, line=dict(color=COLORS.get(name))))
    fig.add_hline(y=0 if in_r else initial, line_dash="dot", line_color="gray")
    return _layout(fig, "Cumulative R" if in_r else "Equity curve ($)")


def drawdown_chart(results: dict, initial: float):
    fig = go.Figure()
    for name, tr in results.items():
        if tr is None or not len(tr):
            continue
        ec = equity_curve(tr, initial)
        fig.add_trace(go.Scatter(x=ec.time, y=ec.dd_pct, name=f"{name} (max {ec.dd_pct.min():.1f}%)",
                                 fill="tozeroy", line=dict(color=COLORS.get(name))))
    return _layout(fig, "Underwater equity (drawdown %)")


def monthly_heatmap(trades: pd.DataFrame, title: str, value="R"):
    tab = monthly_table(trades, value)
    if not len(tab):
        return go.Figure()
    z = tab.values.astype(float)
    m = np.nanmax(np.abs(z[:, :12])) if np.isfinite(z[:, :12]).any() else 1
    fig = go.Figure(go.Heatmap(z=z, x=list(tab.columns), y=[str(y) for y in tab.index], colorscale="RdYlGn",
                               zmid=0, zmin=-m, zmax=m, text=np.where(np.isnan(z), "", np.round(z, 1).astype(str)),
                               texttemplate="%{text}", hovertemplate="%{y} %{x}: %{z:.2f}<extra></extra>"))
    return _layout(fig, f"{title} - monthly {value}", h=120 + 45 * len(tab))


def winrate_ci_chart(sig: dict):
    names = list(sig)
    wr = [100 * sig[n].get("win_rate", np.nan) for n in names]
    lo = [100 * sig[n].get("wr_wilson_lo", np.nan) for n in names]
    hi = [100 * sig[n].get("wr_wilson_hi", np.nan) for n in names]
    be = [100 * sig[n].get("breakeven_wr", np.nan) for n in names]
    n = [sig[n].get("n", 0) for n in names]
    fig = go.Figure()
    fig.add_trace(go.Bar(x=names, y=wr, marker_color=[COLORS.get(x, "#888") for x in names],
                         error_y=dict(type="data", symmetric=False, array=np.subtract(hi, wr), arrayminus=np.subtract(wr, lo)),
                         text=[f"{w:.1f}%<br>n={k}" for w, k in zip(wr, n)], textposition="outside", name="Win rate"))
    fig.add_trace(go.Scatter(x=names, y=be, mode="markers", marker=dict(symbol="line-ew-open", size=40, color="black"),
                             name="Break-even win rate"))
    return _layout(fig, "Win rate with 95% Wilson confidence interval")


def mc_hist(samples: np.ndarray, title: str, xlab: str):
    fig = go.Figure(go.Histogram(x=samples, nbinsx=60, marker_color="#6c7a89"))
    fig.update_xaxes(title=xlab)
    return _layout(fig, title, h=320)


def sensitivity_heatmap(tab: pd.DataFrame, x: str, y: str, value="expectancy_R", title=""):
    if not len(tab) or x not in tab or y not in tab:
        return go.Figure()
    p = tab.pivot_table(index=y, columns=x, values=value, aggfunc="mean")
    fig = go.Figure(go.Heatmap(z=p.values, x=[str(c) for c in p.columns], y=[str(i) for i in p.index],
                               colorscale="RdYlGn", zmid=0, texttemplate="%{z:.3f}"))
    fig.update_xaxes(title=x)
    fig.update_yaxes(title=y)
    return _layout(fig, title or f"Sensitivity: {value}", h=360)


def trade_chart(bars: pd.DataFrame, tr: pd.Series, before=60, after=40):
    """Candles around a trade with every element that justified it."""
    i0 = int(max(min(tr.get("sweep_i", tr.entry_i), tr.entry_i) - before, 0))
    i1 = int(min(tr.exit_i + after, len(bars) - 1))
    b = bars.iloc[i0:i1 + 1]
    ts = bars.index
    fig = go.Figure(go.Candlestick(x=b.index, open=b.open, high=b.high, low=b.low, close=b.close, name="price",
                                   increasing_line_color="#26a69a", decreasing_line_color="#ef5350"))

    def box(x0, x1, y0, y1, color, label, dash=None):
        fig.add_shape(type="rect", x0=x0, x1=x1, y0=y0, y1=y1, line=dict(color=color, dash=dash, width=1),
                      fillcolor=color, opacity=0.15, layer="below")
        fig.add_annotation(x=x0, y=max(y0, y1), text=label, showarrow=False, xanchor="left", yanchor="bottom",
                           font=dict(size=10, color=color))

    def seg(x0, x1, y, color, label, dash="solid"):
        fig.add_shape(type="line", x0=x0, x1=x1, y0=y, y1=y, line=dict(color=color, dash=dash, width=1.5))
        fig.add_annotation(x=x1, y=y, text=label, showarrow=False, xanchor="left", font=dict(size=10, color=color))

    end_t = ts[int(tr.exit_i)]
    if not pd.isna(tr.get("ref_hi", np.nan)):
        r0 = max(pd.Timestamp(tr.ref_t0), b.index[0])
        box(r0, pd.Timestamp(tr.win_t1), tr.ref_lo, tr.ref_hi, "#7e57c2", f"CRT range ({tr.get('ref_kind','')})")
        seg(r0, pd.Timestamp(tr.win_t1), (tr.ref_hi + tr.ref_lo) / 2, "#7e57c2", "mid", "dot")
    if not pd.isna(tr.get("sweep_i", np.nan)):
        si = int(tr.sweep_i)
        y = tr.ext
        fig.add_annotation(x=ts[si], y=y, text="Liquidity sweep", showarrow=True, arrowhead=2,
                           ay=-35 if tr.dir == -1 else 35, font=dict(color="#c2185b"))
        if not pd.isna(tr.get("level", np.nan)):
            seg(ts[max(si - 20, i0)], ts[si], tr.level, "#c2185b", f"{tr.get('ltype','')} liquidity", "dash")
    if not pd.isna(tr.get("mss_i", np.nan)) and tr.get("mss_i", -1) >= 0:
        ri = int(tr.get("mss_ref_i", tr.mss_i))
        lbl = "BOS/MSS" if tr.get("bos") else "MSS"
        seg(ts[max(ri, i0)], ts[int(tr.mss_i)], tr.mss_level, "#ff9800", lbl)
    if not pd.isna(tr.get("fvg_i", np.nan)):
        fi = int(tr.fvg_i)
        box(ts[fi - 1], end_t, tr.fvg_lo, tr.fvg_hi, "#03a9f4", "FVG")
    if not pd.isna(tr.get("ob_i", np.nan)) and tr.get("ob_i", -1) >= 0:
        oi = int(tr.ob_i)
        box(ts[oi], ts[min(oi + 12, len(ts) - 1)], tr.ob_lo, tr.ob_hi, "#8d6e63", "Order block", "dot")
    e0 = ts[int(tr.entry_i)]
    seg(e0, end_t, tr.entry_price, "#1565c0", f"Entry {tr.entry_price:.2f}")
    seg(e0, end_t, tr.stop_loss, LOSS, f"SL {tr.stop_loss:.2f}")
    seg(e0, end_t, tr.take_profit, WIN, f"TP {tr.take_profit:.2f}")
    fig.add_trace(go.Scatter(x=[e0], y=[tr.entry_price], mode="markers", name="entry",
                             marker=dict(symbol="triangle-up" if tr.dir == 1 else "triangle-down", size=14, color="#1565c0")))
    fig.add_trace(go.Scatter(x=[end_t], y=[tr.exit_price], mode="markers", name=f"exit ({tr.exit_reason})",
                             marker=dict(symbol="x", size=12, color=WIN if tr.R > 0 else LOSS)))
    fig.update_layout(xaxis_rangeslider_visible=False, hovermode="closest")
    fig.update_xaxes(rangebreaks=[dict(bounds=["sat", "mon"])])
    return _layout(fig, f"{tr.strategy} | {tr.direction} | {tr.setup} | {tr.exit_reason} {tr.R:+.2f}R", h=560)


def explain_trade(tr: pd.Series) -> list[str]:
    """Plain-English reasons, generated from the recorded rule checks."""
    side = "short" if tr.dir == -1 else "long"
    out = []
    if not pd.isna(tr.get("ref_hi", np.nan)):
        out.append(f"Reference range {tr.get('ref_kind','')}: high {tr.ref_hi:.2f}, low {tr.ref_lo:.2f}, "
                   f"mid {(tr.ref_hi + tr.ref_lo) / 2:.2f} (candle {pd.Timestamp(tr.ref_t0)}).")
    if not pd.isna(tr.get("level", np.nan)):
        out.append(f"Liquidity swept: {tr.get('ltype','')} at {tr.level:.2f}; sweep extreme {tr.ext:.2f}.")
    elif not pd.isna(tr.get("ext", np.nan)):
        out.append(f"Range boundary swept; sweep extreme {tr.ext:.2f}; a candle then closed back inside the range.")
    if tr.get("mss_i", -1) is not None and not pd.isna(tr.get("mss_i", np.nan)) and tr.get("mss_i", -1) >= 0:
        out.append(f"Displacement candle + close beyond swing {tr.mss_level:.2f} = MSS"
                   + (" (in direction of M15 structure = BOS)" if tr.get("bos") else "") + ".")
    if not pd.isna(tr.get("fvg_lo", np.nan)):
        out.append(f"FVG {tr.fvg_lo:.2f}-{tr.fvg_hi:.2f}; limit {side} entry at {tr.entry_price:.2f}.")
    out.append(f"HTF H4 bias at signal: {'bullish' if tr.get('bias', 0) > 0 else 'bearish'}.")
    out.append(f"Stop {tr.stop_loss:.2f}, target {tr.take_profit:.2f} (planned {tr.rr_planned:.2f}R). "
               f"Exit {tr.exit_reason} at {tr.exit_price:.2f} -> {tr.R:+.2f}R after {tr.duration_min:.0f} min.")
    return out
