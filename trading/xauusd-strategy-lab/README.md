# XAUUSD Strategy Lab: CRT vs ICT vs CRT+ICT

A backtesting lab that compares three mechanical gold strategies on **real MT5 history**, with realistic costs, conservative fills and out-of-sample validation. It never invents data or trades. If no CSV is loaded, it shows nothing.

---

## 1. Install (Windows, one time)

1. Install **Python 3.13** (64-bit) from https://www.python.org/downloads/windows/. On the first installer screen, tick **"Add python.exe to PATH"**.
   The MetaTrader5 Python package needs Python 3.13 or older.
2. Double-click **`install.bat`** in this folder, or open PowerShell in this folder and run:

```powershell
py -3.13 -m pip install -r requirements.txt
```

## 2. Get XAUUSD data from MetaTrader 5

**Option A: automatic (recommended)**
1. Open MT5 and log in to any account. A demo account is fine.
2. Go to **Tools > Options > Charts > Max bars in chart** and set it to **Unlimited**. Restart MT5.
   *This is the most important step. With the default limit of 100,000 bars, MT5 only gives about 17 months of M5 data and about 3 months of M1 data.*
3. Open an XAUUSD **M1** chart and hold the **Home** key for a while so MT5 downloads old history. Do the same on M5.
4. Double-click **`export_mt5_data.bat`**, or run:

```powershell
py -3.13 mt5_export.py
```

   This writes `data/XAUUSD_M1.csv`, `XAUUSD_M5.csv`, `XAUUSD_M15.csv` and `XAUUSD_H1.csv`. If your broker names the symbol differently, run `py -3.13 mt5_export.py --symbol GOLD`.

**Option B: manual export**
In MT5, press Ctrl+U (Symbols) > XAUUSD > **Bars** tab > pick M5 and the dates > **Request** > **Export Bars**. Save the file into `data/` or upload it in the dashboard.

**Accepted CSV columns:** `timestamp, open, high, low, close, volume, spread`. The MT5 tab-separated `<DATE> <TIME> <OPEN> ...` export and the MT5 Python dump (`time, ..., tick_volume, spread`) also work.

Timestamps must be in **broker server time**. Most brokers run at New York time + 7 hours (GMT+2 in winter, GMT+3 in summer). If yours does not, change `SERVER_MINUS_NY_HOURS` in `config.py`.

**Other legitimate sources:** Dukascopy historical data feed (free, tick/M1 since 2003, export as CSV), or your broker's MT5 history. Do not mix brokers in one file, because spreads and prices differ.

## 3. Use the dashboard

Double-click **`start_dashboard.bat`**, or run:

```powershell
py -3.13 -m streamlit run dashboard.py
```

Your browser opens at http://localhost:8501. Then:

1. **Upload** a CSV, or pick one from `data/`.
2. Choose the **period**, the **entry timeframe** (M1/M5/M15, which must be at least the data's timeframe), and the **strategies**.
3. Set **RR**, **risk %**, session, direction, filters and costs.
4. Optionally tick **Also run validation** (grid, walk-forward, Monte Carlo).
5. Click **RUN BACKTEST**.
6. Read the tabs: Overview, Win rate (with confidence intervals), Equity, Drawdown, Monthly heatmap, Breakdown, Validation, **Trade explorer** (an annotated chart and a plain-English reason for every trade), and Research report.

## 4. Full research run (command line)

```powershell
py -3.13 main.py --data data/XAUUSD_M5.csv
```

```powershell
py -3.13 main.py --data data/XAUUSD_M15.csv
```

This runs all three strategies with their specified rules, a parameter grid (RR 1 to 4 × reference range or displacement × session), train/test, walk-forward, Monte Carlo, stability checks and one-factor effect studies (direction, session, HTF filter, news, max trades per session, SL method, TP method, FVG level, weekday). Output goes to `results/<tag>/REPORT.md`, CSV files, and `charts/<tag>/*.html` (open these in a browser).

---

## 5. Exact strategy rules

All numbers live in `config.py`. Definitions are in `indicators.py` and `structure.py`.

| Concept | Definition |
|---|---|
| Swing high (n=2) | high[j] > the 2 highs before it and ≥ the 2 highs after it; usable only 2 bars later |
| Equal highs/lows | two M15 swings within 0.1 × ATR(14) |
| Displacement | candle body ≥ 1.0 × ATR(14) and body ≥ 60% of its range |
| MSS | after a sweep, a candle **closes** beyond the last swing that was confirmed at the sweep, within 12 bars |
| BOS | the MSS goes in the same direction as M15 structure (last M15 close beyond an M15 swing) |
| FVG | bullish: low[i] > high[i-2]; bearish: high[i] < low[i-2]; size ≥ 0.1 ATR |
| Order block | last opposite-coloured candle before the displacement leg |
| Premium/discount | shorts only above 50% of the sweep-to-leg range, longs only below |
| OTE (optional) | entry at a 62–79% retracement |
| HTF bias | last completed H4 close compared with EMA(50) of H4 |
| Sessions (NY time) | Asian 19:00–03:00, London 03:00–11:00, New York 08:00–17:00, Overlap 08:00–11:00 |

**A. CRT.** The reference candle (H1, H4, previous day, or previous session) must be at least 0.3 × its ATR. During the next candle's time window:
- price trades beyond one side (the sweep),
- then an entry-TF candle closes back inside the range in the reversal direction,
- the sweep is no larger than 1 × the range size,
- and the opposite side has not been touched yet.

Entry is a market order at the next bar's open. The stop goes beyond the sweep extreme plus 0.1 ATR. The target is fixed RR, the opposite boundary, the midpoint, or the previous-day high/low. There is at most one trade per range.

**B. ICT.** Liquidity pools are PDH/PDL, the previous session high/low, M15 swings and equal highs/lows. The sequence is sweep, then displacement, then MSS, then FVG. The trade is a limit order at the FVG level (50% by default), placed only if it sits in premium or discount. The order is cancelled after 24 bars or if TP or SL is reached first. The stop goes beyond the sweep. The target is fixed RR or the nearest opposing pool.

**C. CRT+ICT.** CRT range boundaries are the only liquidity. The H4 bias must agree. The sequence is a sweep of the boundary, then displacement, then MSS (closing back inside), then FVG. Entry is a limit at 50% of the FVG. The stop goes beyond the sweep wick. The target is the opposite CRT boundary, and only trades with at least 2R are taken.

## 6. Execution and cost assumptions (conservative)

- Bars are bid prices. Longs pay the spread on entry, and shorts pay it on exit. A short's stop triggers at high + spread.
- Spread used is max(the bar's recorded spread, 25 points), and 1 point = $0.01. Slippage is 5 points on market entries and stops. Commission is $7 per lot round turn.
- If one bar touches both the stop and the target, the **stop is assumed first**. On a limit order's fill bar, only the stop can trigger.
- If a bar gaps through the stop, the exit is at that bar's open. Trades are closed before the weekend. There is a 24-hour time stop.
- Only one position is open at a time per strategy. Risk is 1% of the **starting** balance per trade (no compounding, so the statistics stay clean).

## 7. How to read the validation

- **Train/test:** the data is split chronologically 70/30. The best configuration is picked on the first 70%, then measured on the last 30%.
- **Walk-forward:** the model trains on 6 months and trades the next 2 unseen months, then rolls forward. Only out-of-sample trades are combined.
- **Overfitting flags:**
  - the best in-sample config loses out-of-sample,
  - the in-sample ranking does not predict the out-of-sample ranking,
  - walk-forward efficiency is below 0.5,
  - fewer than 50% of configs are profitable,
  - the best config's neighbours lose money.

  Two or more flags mean "likely overfit".
- **Edge:** a strategy only has an edge if the t-test p-value is below 0.05, the bootstrap 95% CI of expectancy is above 0, **and** walk-forward out-of-sample expectancy is above 0.
- **Small samples** (under about 100 trades) have very wide confidence intervals. Treat them as "unknown", not "good" or "bad".

## 8. Troubleshooting

| Problem | Fix |
|---|---|
| `'py' is not recognized` | Reinstall Python with "Add to PATH" ticked, or use `python` instead of `py -3.13` |
| `No module named MetaTrader5` | `py -3.13 -m pip install MetaTrader5` (needs Python 3.13 or older, 64-bit) |
| `Could not connect to MT5` | Open MT5, log in, and enable Tools > Options > Expert Advisors > Allow algorithmic trading |
| Export only goes back ~17 months (M5) | Set Max bars in chart to Unlimited, restart MT5, scroll the chart back with Home, then export again |
| `Missing columns` | The CSV needs timestamp, open, high, low, close columns |
| `Data is M15; cannot test M5 entries` | Upload lower-timeframe data, or choose M15 entries |
| Dashboard does not open | Go to http://localhost:8501 manually. If the port is busy, run `py -3.13 -m streamlit run dashboard.py --server.port 8502` |
| Sessions look shifted | Your broker clock is not NY+7. Edit `SERVER_MINUS_NY_HOURS` in `config.py` |
| Very few ICT / CRT+ICT trades | That is the rules working as defined. Use more history (M15 data covers more years) rather than loosening rules until it "works" |

## 9. Project layout

```
main.py                  command-line research run + report
dashboard.py             Streamlit app
data_loader.py           CSV import, validation, resampling, sessions
indicators.py            ATR, swings, FVG, displacement, structure, HTF bias
structure.py             reference ranges, liquidity pools, sweep>MSS>FVG detector
crt_strategy.py          Strategy A
ict_strategy.py          Strategy B
confluence_strategy.py   Strategy C
backtester.py            execution simulator
risk_management.py       sizing and costs
performance_metrics.py   the 25 metrics, monthly tables, breakdowns
statistical_validation.py train/test, walk-forward, Monte Carlo, bootstrap, stability, ranking
visualization.py         Plotly charts incl. annotated trade charts
mt5_export.py            pull history from MT5
data/ results/ charts/
```

*This is a research tool, not financial advice. Past performance in a backtest does not guarantee future results.*
