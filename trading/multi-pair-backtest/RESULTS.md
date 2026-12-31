# XAUUSD Multi-Strategy Confluence — backtest results (2026-11-24)

Python port of `XAUUSD_MultiStrategy.pine` (`backtest.py`), run on FundedNext MT5 history.
$10,000 start, 1% risk/trade, 1.5×ATR stop, 2R target, min score 4/5 (Pine defaults).
Costs: $0.035/oz commission per side, $0.10 slippage; "+spread" adds the real MT5 bar spread.
DXY is built from the 6 ICE-weighted FX pairs (the broker has no DXY symbol).

## Headline (Pine defaults)

| Run | Period | Trades | Win % | PF | Avg R | Return | Max DD |
|---|---|---|---|---|---|---|---|
| M15, no spread | Oct 2024 – Nov 2026 | 1,350 | 35.6 | 1.04 | +0.04 | +37.6% | −31.2% |
| M15, + spread | Oct 2024 – Nov 2026 | 1,353 | 35.7 | 0.99 | +0.01 | −8.4% | −41.2% |
| H1, no spread | Dec 2019 – Nov 2026 | 1,418 | 34.1 | 0.97 | −0.01 | −22.4% | −56.8% |
| H1, + spread | Dec 2019 – Nov 2026 | 1,418 | 34.1 | 0.94 | −0.02 | −38.3% | −61.5% |

## Variants (all with spread)

| Run | Trades | PF | Avg R | Return | Max DD |
|---|---|---|---|---|---|
| M15, min score 5 | 886 | 0.95 | −0.02 | −21.6% | −42.6% |
| M15, scale-out 1.5/2/3R | 1,113 | 1.00 | +0.02 | +0.4% | −38.0% |
| H1, min score 5 | 1,040 | 0.87 | −0.06 | −54.8% | −59.3% |
| H1, scale-out | 1,178 | 0.90 | −0.04 | −49.6% | −57.1% |
| H1, pullback setup OFF | 539 | 0.99 | +0.01 | −2.0% | −24.7% |
| M15, pullback setup OFF | 532 | 1.01 | +0.01 | +1.9% | −28.4% |

## Findings

1. **No edge after costs.** Every realistic run sits at PF 0.87–1.01.
2. **The trend pullback setup is the main problem.** It makes up ~85% of trades and has negative expectancy on H1 (−0.06R with spread).
3. **The confluence score adds nothing.** 5/5 trades did no better than 4/5. Raising the minimum to 5 made results worse.
4. **Asian / level setups looked good only in small samples.** Alone they are break-even.
5. **Pine bug (FIXED):** the "Max Asian range 3× ATR" default blocked almost every Asian breakout on M15. Typical Asian range is 4–9× M15 ATR (median 6.1×). The filter now uses the previous day's daily ATR(14), default 0.8×. The Asian range is 0.3–1.0× daily ATR on both M15 and H1 (median 0.5–0.6), so this skips about the widest quarter of days on any timeframe.
   After the fix (with spread): M15 −12.8%, PF 0.98, 1,352 trades. H1 −39.0%, PF 0.94, 1,423 trades. The Asian breakout still rarely gets a trade: 13 on M15 and 69 on H1. Most London breakouts happen while a pullback trade is already open, or score below 4.

## Caveats

- This is a Python re-implementation, not TradingView's tester. Bar alignment of 4H data, synthetic DXY and fills will differ slightly.
- M15 history is only ~2 years (MT5 "max bars" = 50,000).
