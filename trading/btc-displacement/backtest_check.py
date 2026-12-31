"""
BTC displacement model - Python check
=====================================
Paper-trading research only. No broker connection, no API keys, no orders.

How to run (needs only Python 3.9+, nothing to install):
    python backtest_check.py                 update the price cache, then backtest
    python backtest_check.py --no-download   backtest using the saved cache only
    python backtest_check.py --test          run the unit tests

What it does:
    1. Downloads hourly BTCUSD candles from Bitstamp's public API into a CSV cache
    2. Builds 4-hour candles aligned to UTC
    3. Finds signals on the 4-hour candles
    4. Checks the stop on the hourly candles
    5. Prints the results and writes every trade to trades.csv
"""

import argparse
import csv
import json
import time
import unittest
import urllib.request
from collections import namedtuple
from dataclasses import dataclass
from datetime import datetime, timedelta, timezone
from pathlib import Path

# ---------------------------------------------------------------------------
# 1. SETTINGS (the rules in numbers)
# ---------------------------------------------------------------------------
ATR_LENGTH = 14          # Wilder ATR length
EMA_LENGTH = 50          # trend filter length
BODY_ATR_MULT = 1.5      # body must be bigger than this many ATRs
BODY_RANGE_MULT = 0.65   # body must be bigger than this share of the high-low range
WAIT_CANDLES = 12        # the 12th candle after a counted signal is allowed again
STOP_ATR_MULT = 1.5      # stop distance in ATRs
HOLD_CANDLES = 12        # exit at the close of this candle (entry candle = 1st)
COST_PER_SIDE = 0.0005   # 0.05% each way
WARMUP_CANDLES = 220     # 4-hour candles skipped before the first signal

HOUR = 3600
FOUR_HOURS = 4 * HOUR
START_TIME = int(datetime(2015, 7, 1, tzinfo=timezone.utc).timestamp())
NAIROBI = timezone(timedelta(hours=3))   # Kenya has no daylight saving

FOLDER = Path(__file__).resolve().parent
CACHE_FILE = FOLDER / "bitstamp_btcusd_1h.csv"
TRADES_FILE = FOLDER / "trades.csv"
API_URL = "https://www.bitstamp.net/api/v2/ohlc/btcusd/?step=3600&limit=1000&start={start}"
PAUSE_SECONDS = 0.3      # be polite to the public API

# One candle. "ts" is the OPEN time in Unix seconds (UTC).
Candle = namedtuple("Candle", "ts open high low close")


@dataclass
class Trade:
    side: int            # +1 = BUY, -1 = SELL
    signal_index: int    # position of the signal candle in the 4-hour list
    entry_time: int
    entry: float
    stop: float
    exit_index: int      # 4-hour candle in which the trade ended
    exit_time: int
    exit: float
    reason: str          # "stop", "gap" or "time"
    gross_r: float
    net_r: float


# ---------------------------------------------------------------------------
# 2. DOWNLOAD AND CACHE
# ---------------------------------------------------------------------------
def load_cache():
    if not CACHE_FILE.exists():
        return []
    with open(CACHE_FILE, newline="") as f:
        return [Candle(int(r["ts"]), float(r["open"]), float(r["high"]),
                       float(r["low"]), float(r["close"])) for r in csv.DictReader(f)]


def append_cache(candles):
    is_new = not CACHE_FILE.exists()
    with open(CACHE_FILE, "a", newline="") as f:
        writer = csv.writer(f)
        if is_new:
            writer.writerow(Candle._fields)
        writer.writerows(candles)


def fetch_page(start):
    """Get up to 1000 hourly candles from `start`, retrying a few times."""
    request = urllib.request.Request(API_URL.format(start=start),
                                     headers={"User-Agent": "candle-backtest/1.0"})
    for attempt in range(5):
        try:
            with urllib.request.urlopen(request, timeout=30) as response:
                rows = json.load(response)["data"]["ohlc"]
            return [Candle(int(r["timestamp"]), float(r["open"]), float(r["high"]),
                           float(r["low"]), float(r["close"])) for r in rows]
        except (OSError, ValueError, KeyError) as error:
            if attempt == 4:
                raise
            print(f"  request failed ({error}), trying again...")
            time.sleep(2 ** attempt)


def update_cache():
    """Download everything missing. Each page is saved at once, so it can resume."""
    cached = load_cache()
    start = cached[-1].ts + HOUR if cached else START_TIME
    now = int(time.time())
    while start + HOUR <= now:
        page = sorted(set(fetch_page(start)))
        # Keep only new candles whose hour has fully finished.
        page = [c for c in page if c.ts >= start and c.ts + HOUR <= now]
        if page:
            append_cache(page)
            start = page[-1].ts + HOUR
            print(f"  downloaded up to {utc_text(start)}", flush=True)
        else:
            start += 1000 * HOUR          # nothing in this window: step over it
        time.sleep(PAUSE_SECONDS)
    return load_cache()


def find_gaps(candles):
    """Return (missing_from, number_of_missing_hours) for every hole in the data."""
    return [(a.ts + HOUR, (b.ts - a.ts) // HOUR - 1)
            for a, b in zip(candles, candles[1:]) if b.ts - a.ts != HOUR]


# ---------------------------------------------------------------------------
# 3. BUILD 4-HOUR CANDLES
# ---------------------------------------------------------------------------
def build_4h(hourly):
    """Group hourly candles into UTC blocks 00-04, 04-08, ... and drop an unfinished last one."""
    groups = []
    for c in hourly:
        block = c.ts - c.ts % FOUR_HOURS
        if groups and groups[-1][0] == block:
            groups[-1][1].append(c)
        else:
            groups.append((block, [c]))
    if groups and groups[-1][1][-1].ts + HOUR < groups[-1][0] + FOUR_HOURS:
        groups.pop()
    return [Candle(block, g[0].open, max(c.high for c in g), min(c.low for c in g), g[-1].close)
            for block, g in groups]


# ---------------------------------------------------------------------------
# 4. INDICATORS (same start-up method as TradingView)
# ---------------------------------------------------------------------------
def atr_wilder(candles, length=ATR_LENGTH):
    """Average True Range. First value is a plain average, then Wilder smoothing."""
    result, ranges, value = [], [], None
    for i, c in enumerate(candles):
        if i == 0:
            true_range = c.high - c.low
        else:
            previous = candles[i - 1].close
            true_range = max(c.high - c.low, abs(c.high - previous), abs(c.low - previous))
        if value is None:
            ranges.append(true_range)
            if len(ranges) == length:
                value = sum(ranges) / length
        else:
            value = (value * (length - 1) + true_range) / length
        result.append(value)
    return result


def ema(values, length=EMA_LENGTH):
    """Exponential moving average. First value is a plain average."""
    result, value, k = [], None, 2 / (length + 1)
    for i, v in enumerate(values):
        if value is None:
            if i == length - 1:
                value = sum(values[:length]) / length
        else:
            value = v * k + value * (1 - k)
        result.append(value)
    return result


# ---------------------------------------------------------------------------
# 5. SIGNAL RULES
# ---------------------------------------------------------------------------
def candle_direction(c, atr):
    """+1 = BUY candle, -1 = SELL candle, 0 = not big enough. (Before the 12-candle wait.)"""
    body = abs(c.close - c.open)
    if atr is None or not (body > BODY_ATR_MULT * atr and body > BODY_RANGE_MULT * (c.high - c.low)):
        return 0
    return 1 if c.close > c.open else -1


def wait_is_over(index, last_counted_index):
    """True if none of the previous 11 candles held a counted signal in this direction."""
    return last_counted_index is None or index - last_counted_index >= WAIT_CANDLES


def trend_agrees(side, close, ema_value):
    return close > ema_value if side == 1 else close < ema_value


# ---------------------------------------------------------------------------
# 6. ONE TRADE
# ---------------------------------------------------------------------------
def run_trade(side, signal_index, atr, bars4h, checks, first_check):
    """
    Follow one trade from entry to exit.
    `checks` are the candles used to test the stop (hourly normally),
    `first_check` is the position in `checks` where the entry candle starts.
    Returns None if the data ends while the trade is still open.
    """
    entry_index = signal_index + 1
    last_index = entry_index + HOLD_CANDLES - 1       # entry candle is the 1st
    entry = bars4h[entry_index].open
    distance = STOP_ATR_MULT * atr
    stop = entry - side * distance

    def finish(exit_index, exit_time, price, reason):
        gross = side * (price - entry) / distance
        cost = COST_PER_SIDE * (entry + price) / distance   # both sides, in R
        return Trade(side, signal_index, bars4h[entry_index].ts, entry, stop,
                     exit_index, exit_time, price, reason, gross, gross - cost)

    bar = entry_index
    for c in checks[first_check:]:
        # Move to the 4-hour candle that contains this check candle.
        while bar + 1 < len(bars4h) and c.ts >= bars4h[bar + 1].ts:
            bar += 1
        if bar > last_index or c.ts >= bars4h[-1].ts + FOUR_HOURS:
            break
        if side * (c.open - stop) <= 0:               # opened at or beyond the stop
            return finish(bar, c.ts, c.open, "gap")
        worst = c.low if side == 1 else c.high
        if side * (worst - stop) <= 0:                # touched the stop
            return finish(bar, c.ts, stop, "stop")

    if last_index < len(bars4h):
        last = bars4h[last_index]
        return finish(last_index, last.ts + FOUR_HOURS, last.close, "time")
    return None


# ---------------------------------------------------------------------------
# 7. FULL BACKTEST
# ---------------------------------------------------------------------------
def backtest(bars4h, checks, warmup=WARMUP_CANDLES, atrs=None, emas=None):
    """Returns (closed trades, details of a still-open trade or None)."""
    atrs = atrs or atr_wilder(bars4h)
    emas = emas or ema([c.close for c in bars4h])
    check_position = {}                               # first check candle in each 4h block
    for k, c in enumerate(checks):
        check_position.setdefault(c.ts - c.ts % FOUR_HOURS, k)

    trades = []
    last_counted = {1: None, -1: None}
    busy_until = -1        # 4h candle in which the current trade ends

    for i in range(warmup, len(bars4h)):
        side = candle_direction(bars4h[i], atrs[i])
        if side == 0 or not wait_is_over(i, last_counted[side]):
            continue
        last_counted[side] = i                        # counted, even if rejected below

        if not trend_agrees(side, bars4h[i].close, emas[i]):
            continue
        if i < busy_until:                            # a trade is still open at this close
            continue
        if i + 1 >= len(bars4h):
            break                                     # the entry candle has not finished yet

        trade = run_trade(side, i, atrs[i], bars4h, checks, check_position[bars4h[i + 1].ts])
        if trade is None:
            entry = bars4h[i + 1].open
            return trades, (side, bars4h[i + 1].ts, entry, entry - side * STOP_ATR_MULT * atrs[i])
        trades.append(trade)
        busy_until = trade.exit_index
    return trades, None


# ---------------------------------------------------------------------------
# 8. STATISTICS AND PRINTING
# ---------------------------------------------------------------------------
def summarise(trades):
    results = [t.net_r for t in trades]
    if not results:
        return None
    wins = [r for r in results if r > 0]
    losses = [r for r in results if r <= 0]
    total = peak = drawdown = 0.0
    streak = longest = 0
    for r in results:
        total += r
        peak = max(peak, total)
        drawdown = max(drawdown, peak - total)
        streak = 0 if r > 0 else streak + 1
        longest = max(longest, streak)
    return dict(trades=len(results), win=100 * len(wins) / len(results),
                avg=total / len(results), total=total,
                pf=sum(wins) / -sum(losses) if sum(losses) else float("inf"),
                dd=drawdown, streak=longest)


def print_row(name, trades):
    s = summarise(trades)
    if s:
        print(f"{name:<10}{s['trades']:>7}{s['win']:>8.1f}%{s['avg']:>+9.3f}{s['total']:>+9.1f}"
              f"{s['pf']:>8.2f}{s['dd']:>8.1f}{s['streak']:>8}")


def utc_text(ts):
    return datetime.fromtimestamp(ts, timezone.utc).strftime("%Y-%m-%d %H:%M UTC")


def nairobi_text(ts):
    return datetime.fromtimestamp(ts, NAIROBI).strftime("%d %b %Y %H:%M")


def save_trades(trades):
    with open(TRADES_FILE, "w", newline="") as f:
        writer = csv.writer(f)
        writer.writerow(["side", "entry_time_nairobi", "entry", "stop", "exit_time_nairobi",
                         "exit", "exit_reason", "gross_r", "net_r"])
        for t in trades:
            writer.writerow(["BUY" if t.side == 1 else "SELL", nairobi_text(t.entry_time),
                             f"{t.entry:.2f}", f"{t.stop:.2f}", nairobi_text(t.exit_time),
                             f"{t.exit:.2f}", t.reason, f"{t.gross_r:.4f}", f"{t.net_r:.4f}"])


# Reference trades supplied by the user. ONLY used to print a comparison.
KNOWN_TRADES = [
    ("29 Oct 2026 07:00", -1, 79730, 80929, -1.07),
    ("29 Oct 2026 19:00", 1, 81689, 80395, -1.06),
    ("05 Nov 2026 19:00", -1, 75909, 77694, 0.10),
    ("13 Nov 2026 07:00", -1, 68881, 70442, 2.58),
    ("20 Nov 2026 19:00", -1, 59393, 61178, -1.03),
    ("03 Dec 2026 11:00", -1, 56065, 57813, 6.42),
]


def print_known_trades(trades):
    by_time = {nairobi_text(t.entry_time): t for t in trades}
    print("\nKNOWN TRADES (time = entry, Nairobi)")
    for when, side, entry, stop, result in KNOWN_TRADES:
        name = "BUY" if side == 1 else "SELL"
        t = by_time.get(when)
        if t is None or t.side != side:
            print(f"  {when} {name:<4} NOT FOUND")
            continue
        ok = abs(t.entry - entry) <= 1 and abs(t.stop - stop) <= 1 and abs(t.net_r - result) < 0.0051
        print(f"  {when} {name:<4} entry {t.entry:,.0f} (yours {entry:,})  stop {t.stop:,.0f} "
              f"(yours {stop:,})  {t.net_r:+.2f}R (yours {result:+.2f}R)  {'MATCH' if ok else 'DIFFERENT'}")


def print_report(hourly, bars4h, trades, open_trade):
    gaps = find_gaps(hourly)
    print(f"\nHourly candles: {len(hourly):,}  ({utc_text(hourly[0].ts)} to {utc_text(hourly[-1].ts)})")
    print(f"4-hour candles: {len(bars4h):,}")
    print(f"Gaps in hourly data: {len(gaps)}, {sum(n for _, n in gaps)} hours missing")
    for ts, missing in gaps[:20]:
        print(f"  {utc_text(ts)}: {missing} hour(s)")

    print(f"\n{'':<10}{'trades':>7}{'wins':>9}{'avg R':>9}{'total R':>9}{'PF':>8}{'max DD':>8}{'streak':>8}")
    print_row("ALL", trades)
    print_row("BUY", [t for t in trades if t.side == 1])
    print_row("SELL", [t for t in trades if t.side == -1])
    print()
    year_of = lambda t: datetime.fromtimestamp(t.entry_time, timezone.utc).year
    for year in sorted({year_of(t) for t in trades}):
        print_row(str(year), [t for t in trades if year_of(t) == year])

    print("\nExpected:  about 558 trades, 44.4% wins, +0.36R average, PF 1.71, drawdown 12R")
    print_known_trades(trades)

    # TradingView only sees 4-hour candles, so test the stop that way too.
    chart_trades, _ = backtest(bars4h, bars4h)
    print("\nSAME RULES, stop checked on 4-hour candles (what the Pine files do)")
    print_row("ALL", chart_trades)
    if open_trade:
        side, ts, entry, stop = open_trade
        print(f"\nStill open, not counted: {'BUY' if side == 1 else 'SELL'} from {nairobi_text(ts)} "
              f"Nairobi, entry {entry:,.0f}, stop {stop:,.0f}")


# ---------------------------------------------------------------------------
# 9. UNIT TESTS (python backtest_check.py --test)
# ---------------------------------------------------------------------------
def flat_bars(count, price=100.0):
    """Quiet 4-hour candles: small body, no signal."""
    return [Candle(i * FOUR_HOURS, price, price + 1, price - 1, price) for i in range(count)]


def to_hourly(bars4h):
    """Split each 4-hour candle into 4 hourly ones that rebuild it exactly."""
    hourly = []
    for b in bars4h:
        hourly += [Candle(b.ts, b.open, b.high, b.low, b.close)]
        hourly += [Candle(b.ts + h * HOUR, b.close, b.close, b.close, b.close) for h in (1, 2, 3)]
    return hourly


def run_with(bars, ema_value=100.0, atr_value=2.0):
    """Backtest with a fixed ATR and EMA so the expected numbers are easy to work out."""
    n = len(bars)
    return backtest(bars, to_hourly(bars), warmup=0, atrs=[atr_value] * n, emas=[ema_value] * n)[0]


class SignalTests(unittest.TestCase):
    def test_buy_and_sell(self):
        self.assertEqual(candle_direction(Candle(0, 100, 104, 100, 104), 2), 1)
        self.assertEqual(candle_direction(Candle(0, 104, 104, 100, 100), 2), -1)

    def test_body_must_be_strictly_bigger_than_atr_part(self):
        self.assertEqual(candle_direction(Candle(0, 100, 103, 100, 103), 2), 0)     # exactly 1.5 ATR
        self.assertEqual(candle_direction(Candle(0, 100, 103.1, 100, 103.1), 2), 1)

    def test_body_must_be_strictly_bigger_than_range_part(self):
        self.assertEqual(candle_direction(Candle(0, 100, 120, 100, 113), 2), 0)     # exactly 65%
        self.assertEqual(candle_direction(Candle(0, 100, 120, 100, 113.1), 2), 1)

    def test_atr_includes_the_signal_candle(self):
        bars = flat_bars(20) + [Candle(20 * FOUR_HOURS, 100, 128, 100, 128)]
        self.assertAlmostEqual(atr_wilder(bars)[-1], (2 * 13 + 28) / 14)

    def test_trend_filter(self):
        up = Candle(FOUR_HOURS, 100, 104, 100, 104)
        bars = flat_bars(1) + [up] + flat_bars(20, 104)[2:]
        self.assertEqual(len(run_with(bars, ema_value=100)), 1)
        self.assertEqual(len(run_with(bars, ema_value=110)), 0)


class WaitTests(unittest.TestCase):
    def bars_with_buys(self, *positions):
        bars = flat_bars(60)
        for p in positions:
            bars[p] = Candle(p * FOUR_HOURS, 100, 104, 100, 104)
        return bars

    def test_12th_candle_is_allowed_11th_is_not(self):
        self.assertFalse(wait_is_over(11, 0))
        self.assertTrue(wait_is_over(12, 0))

    def test_blocked_signal_does_not_restart_the_wait(self):
        # 5 counts, 10 is blocked, 17 is the 12th candle after 5 so it is allowed.
        trades = run_with(self.bars_with_buys(5, 10, 17))
        self.assertEqual([t.signal_index for t in trades], [5, 17])

    def test_signal_rejected_by_trend_still_restarts_the_wait(self):
        bars = self.bars_with_buys(5, 10)
        n = len(bars)
        emas = [200.0 if i < 8 else 50.0 for i in range(n)]    # rejects 5, would accept 10
        trades = backtest(bars, to_hourly(bars), 0, [2.0] * n, emas)[0]
        self.assertEqual(trades, [])

    def test_directions_wait_separately(self):
        bars = self.bars_with_buys(5)
        bars[6] = Candle(6 * FOUR_HOURS, 104, 104, 96, 96)     # SELL, stops the buy too
        bars[7:] = [Candle(b.ts, 96, 97, 95, 96) for b in bars[7:]]
        self.assertEqual([(t.signal_index, t.side) for t in run_with(bars)], [(5, 1), (6, -1)])


class TradeTests(unittest.TestCase):
    def long_trade_bars(self):
        """BUY signal on candle 1, entry on candle 2 at 100. ATR 2 makes the stop 97."""
        bars = flat_bars(40)
        bars[1] = Candle(FOUR_HOURS, 96, 101, 96, 101)
        return bars

    def test_one_trade_at_a_time(self):
        bars = self.long_trade_bars()
        bars[5] = Candle(5 * FOUR_HOURS, 104, 104, 99, 99)     # SELL signal, trade still open
        self.assertEqual([t.signal_index for t in run_with(bars)], [1])

    def test_signal_on_the_exit_candle_can_be_traded(self):
        bars = self.long_trade_bars()
        bars[13] = Candle(13 * FOUR_HOURS, 100, 104, 100, 104)
        self.assertEqual([t.signal_index for t in run_with(bars)], [1, 13])

    def test_stop_hit(self):
        bars = self.long_trade_bars()
        bars[4] = Candle(4 * FOUR_HOURS, 100, 100, 96, 98)
        t = run_with(bars)[0]
        self.assertEqual((t.exit, t.reason, t.exit_index), (97, "stop", 4))
        self.assertAlmostEqual(t.gross_r, -1)
        self.assertAlmostEqual(t.net_r, -1 - 0.0005 * (100 + 97) / 3)

    def test_stop_hit_on_the_entry_candle(self):
        bars = self.long_trade_bars()
        bars[2] = Candle(2 * FOUR_HOURS, 100, 100, 96, 98)
        self.assertEqual(run_with(bars)[0].exit_index, 2)

    def test_short_stop_is_above_entry(self):
        bars = flat_bars(40)
        bars[1] = Candle(FOUR_HOURS, 104, 104, 99, 99)
        bars[3] = Candle(3 * FOUR_HOURS, 100, 103, 100, 101)
        t = run_with(bars)[0]
        self.assertEqual((t.side, t.stop, t.exit), (-1, 103, 103))

    def test_gap_through_the_stop(self):
        bars = self.long_trade_bars()
        bars[4] = Candle(4 * FOUR_HOURS, 94, 95, 93, 94)
        t = run_with(bars)[0]
        self.assertEqual((t.exit, t.reason), (94, "gap"))
        self.assertAlmostEqual(t.gross_r, -2)

    def test_48_hour_exit_is_on_the_12th_candle(self):
        bars = self.long_trade_bars()
        bars[13] = Candle(13 * FOUR_HOURS, 100, 102, 100, 101.5)   # 2 is the 1st, so 13 is the 12th
        t = run_with(bars)[0]
        self.assertEqual((t.exit_index, t.exit, t.reason), (13, 101.5, "time"))
        self.assertEqual(t.exit_time - t.entry_time, 48 * HOUR)
        self.assertAlmostEqual(t.gross_r, 0.5)


class DataTests(unittest.TestCase):
    def test_unfinished_4h_candle_is_dropped(self):
        self.assertEqual(len(build_4h(to_hourly(flat_bars(3))[:-1])), 2)
        self.assertEqual(build_4h(to_hourly(flat_bars(3))), flat_bars(3))

    def test_gap_check(self):
        hourly = to_hourly(flat_bars(2))
        del hourly[3:5]
        self.assertEqual(find_gaps(hourly), [(3 * HOUR, 2)])


# ---------------------------------------------------------------------------
# 10. START HERE
# ---------------------------------------------------------------------------
def main():
    parser = argparse.ArgumentParser(description="Backtest of the BTC displacement rules")
    parser.add_argument("--test", action="store_true", help="run the unit tests")
    parser.add_argument("--no-download", action="store_true", help="use the saved cache only")
    args = parser.parse_args()
    if args.test:
        unittest.main(argv=["backtest_check.py"], verbosity=2)
        return

    if args.no_download:
        hourly = load_cache()
    else:
        print("Updating price cache from Bitstamp...")
        hourly = update_cache()
    if not hourly:
        raise SystemExit("No cached prices. Run once without --no-download.")
    bars4h = build_4h(hourly)
    trades, open_trade = backtest(bars4h, hourly)
    save_trades(trades)
    print_report(hourly, bars4h, trades, open_trade)
    print(f"\nEvery trade saved to {TRADES_FILE.name}")


if __name__ == "__main__":
    main()
