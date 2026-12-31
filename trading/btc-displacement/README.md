# BTC Displacement Model

**This is for paper trading and learning only.** Nothing here places orders, connects to a broker or exchange, or needs an API key. Past results may not repeat, and this is not financial advice.

## The files

| File | What it is for |
|---|---|
| `btc_displacement_indicator.pine` | Shows signals, stops, results and alerts on your TradingView chart |
| `btc_displacement_strategy.pine` | Runs the same rules in TradingView's Strategy Tester |
| `backtest_check.py` | Tests the same rules on Bitstamp data from July 2015 |
| `trades.csv` | Every trade from the last Python run |
| `bitstamp_btcusd_1h.csv` | Saved hourly prices, so later runs only fetch new candles |

## The rules

1. A 4-hour candle closes with a body bigger than 1.5 x ATR(14) and bigger than 65% of its high-low range.
2. There was no counted signal in the same direction in the previous 11 candles. A counted signal restarts this wait even if it is not traded.
3. BUY only above the EMA 50, SELL only below it. One trade at a time.
4. Enter at the next candle's open. The stop is 1.5 x ATR away and never moves.
5. Exit at the stop, or at the close of the 12th candle (48 hours after entry).
6. Costs are 0.05% per side.

**1R** is the distance from entry to stop. If you risk $5, then +2R is a $10 gain and -1R is a $5 loss.

If a trade ends during a candle and that same candle gives a new signal, the new signal can be traded at the next open.

## Using the indicator

1. In TradingView, open `BITSTAMP:BTCUSD`, choose the **4h** timeframe and normal candles.
2. Open the **Pine Editor**, start a new indicator and delete what is in it.
3. Paste in everything from `btc_displacement_indicator.pine`.
4. Click **Save**, then **Add to chart**.

What you will see:

- **BUY / SELL label:** appears on the signal candle once it has closed, and never moves.
- **Blue line:** entry. **Red line:** stop. **Shaded area:** the risk.
- **Grey label:** when the 48-hour exit is due. It is removed if the stop is hit first.
- **Green / red label:** the result in R after costs.
- **Top-right table:** the current situation and position size. ATR and "Body needed now" move until the candle closes.
- **Bottom-right table:** results of all trades in the loaded history, losers included.
- **Red box in the middle:** wrong timeframe or candle type. Signals are off until you fix it.

The labels do not repaint. The EMA line does move on the unfinished candle, like any moving average, but signals only use its final value.

### Alerts

1. With the indicator on the chart, click **Alert**.
2. Under **Condition**, choose **BTC Displacement**, then **Any alert() function call**.
3. Choose how you want to be notified and click **Create**.

That one alert covers new BUY, new SELL, stop hit and time exit. If you change the indicator's settings, delete the alert and create it again.

- The real entry price is only known at the next open. The signal alert gives the stop as a **distance from your entry**, plus an estimate.
- The stop alert arrives when the price touches the stop. The other alerts arrive when a candle closes.

## Using the strategy

1. Add `btc_displacement_strategy.pine` in the same way, on the same chart.
2. Open the **Strategy Tester** to see the results and the list of trades.

Every trade risks the same amount: 0.5% of $1,000 = **$5 = 1R**. Divide a trade's profit by 5 to get R. If you change the account size or risk, divide by the new dollar risk. The cost per side is in the strategy's **Properties** tab.

TradingView rounds the stop to the symbol's smallest price step. This hardly matters today, but it can shift results slightly in early years when Bitcoin was cheap.

## Using the Python check

You need Python 3.9 or newer and nothing else. In a terminal opened in this folder:

```
python backtest_check.py
```

The first run downloads about 11 years of prices, which can take around 10 minutes. Later runs are quick.

```
python backtest_check.py --no-download
python backtest_check.py --test
```

The first uses only saved prices. The second runs the unit tests.

### Results to 26 December 2026

| | Trades | Wins | Average | Profit factor | Worst drawdown | Longest losing streak |
|---|---|---|---|---|---|---|
| All | 558 | 44.4% | +0.36R | 1.71 | 11.6R | 10 |
| Buys | 296 | 45.9% | +0.49R | 1.97 | 12.1R | 10 |
| Sells | 262 | 42.7% | +0.21R | 1.41 | 12.0R | 8 |

More than half of the trades lose. The profit comes from a smaller number of large wins, and some years were close to flat (2022 averaged +0.05R).

## Why TradingView's totals can differ from Python's

Your TradingView plan limits how many candles load. Fewer candles means fewer trades and different totals, without anything being wrong. Python gives these results when it is given only the most recent candles, up to 26 December 2026:

| Candles loaded | Starts about | Trades | Wins | Average | Profit factor |
|---|---|---|---|---|---|
| 5,000 | Sep 2024 | 115 | 39.1% | +0.16R | 1.29 |
| 10,000 | Jun 2022 | 247 | 40.5% | +0.26R | 1.48 |
| 20,000 | Nov 2017 | 461 | 44.3% | +0.34R | 1.68 |
| All | Jul 2015 | 558 | 44.4% | +0.36R | 1.71 |

The first 220 loaded candles never give signals. A trade near the start of your history can also differ, because the script cannot see earlier signals.

To compare fairly, look at individual recent trades, not totals.

## Checklist for TradingView

The Pine files could not be run while they were being written, so please check these. In TradingView, set the chart's time zone to **Nairobi** (bottom right).

- [ ] Both files are added to the chart with no red error in the Pine Editor.
- [ ] Switching to 1h shows the red warning. Switching back to 4h removes it.
- [ ] The six known trades below match in the indicator and in the strategy.
- [ ] **48-hour exit:** the 3 Dec 2026 11:00 trade exits at about 44,793 on the candle that **opens** 5 Dec 07:00 and closes 11:00. An exit one candle later is a bug.
- [ ] **Stop on the entry candle:** the BUY entered 7 Dec 2025 23:00 at 91,435 is stopped at 89,672 on that same candle (-1.05R).
- [ ] **New trade straight after a time exit:** the SELL entered 10 Aug 2026 19:00 ends at 12 Aug 19:00 (+1.28R). A new SELL enters at 12 Aug 19:00 at 63,368, with stop 64,073, and ends +0.55R.
- [ ] Set your alert, then check at the next signal that its label stays in place after you refresh the page.

### Known trades

Times are **entry** times in Nairobi. The BUY/SELL label sits on the candle before, which opens 4 hours earlier. For example, the first label is on the candle that opens 29 Oct 03:00.

| Entry | Side | Entry price | Stop | Result |
|---|---|---|---|---|
| 29 Oct 2026 07:00 | SELL | 79,730 | 80,929 | -1.07R |
| 29 Oct 2026 19:00 | BUY | 81,689 | 80,395 | -1.06R |
| 05 Nov 2026 19:00 | SELL | 75,909 | 77,694 | +0.10R |
| 13 Nov 2026 07:00 | SELL | 68,881 | 70,442 | +2.58R |
| 20 Nov 2026 19:00 | SELL | 59,393 | 61,178 | -1.03R |
| 03 Dec 2026 11:00 | SELL | 56,065 | 57,813 | +6.42R |
