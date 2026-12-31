"""
Central configuration. Every strategy rule that has a number in it lives here,
so nothing in the strategies is discretionary.

Time convention
---------------
MT5 brokers (FundedNext, ICMarkets, Pepperstone, ...) almost all run server time
= New York time + 7 hours (GMT+2 winter / GMT+3 summer). Under that convention
the daily candle closes at 17:00 New York, and New York local time is simply
server time minus 7 hours. Sessions below are defined in NEW YORK LOCAL TIME.
If your broker uses a different server clock, change SERVER_MINUS_NY_HOURS.
"""
from dataclasses import dataclass, field, asdict, replace

SERVER_MINUS_NY_HOURS = 7

# Session blocks in New York local time, [start_hour, end_hour)
SESSIONS_NY = {
    "Asian": (19, 3),      # 19:00 - 03:00 NY  (00:00-08:00 GMT in winter)
    "London": (3, 11),     # 03:00 - 11:00 NY  (08:00-16:00 London)
    "New York": (8, 17),   # 08:00 - 17:00 NY
    "Overlap": (8, 11),    # London-New York overlap
}
# Non-overlapping blocks used to build "previous session range"
SESSION_BLOCKS_NY = {"Asian": (19, 3), "London": (3, 8), "New York": (8, 17)}

CONTRACT_SIZE = 100.0     # 1 lot XAUUSD = 100 oz
POINT = 0.01              # MT5 point for XAUUSD

STRATEGIES = ["CRT", "ICT", "CRT+ICT"]
RR_GRID = [1.0, 1.5, 2.0, 2.5, 3.0, 4.0]
SESSION_CHOICES = ["All", "Asian", "London", "New York", "Overlap"]
REF_RANGES = ["H1", "H4", "PDR", "PSR"]       # PDR = previous day range, PSR = previous session range
DIRECTIONS = ["Both", "Long", "Short"]


@dataclass
class BacktestConfig:
    strategy: str = "CRT"            # CRT | ICT | CRT+ICT
    entry_tf: str = "M5"             # M1 | M5 | M15 (data base timeframe)
    ref_range: str = "H4"            # H1 | H4 | PDR | PSR  (CRT and CRT+ICT)

    # ---- trade management ----
    rr: float = 2.0                  # take-profit as multiple of risk when tp_method == fixed_rr
    tp_method: str = "fixed_rr"      # fixed_rr | range_opposite | liquidity
    sl_method: str = "sweep"         # sweep | sweep_atr | atr
    sl_buffer_atr: float = 0.10      # extra buffer beyond the wick, in entry-TF ATR(14)
    sl_atr_mult: float = 1.5         # stop distance when sl_method == atr
    min_rr: float = 0.0              # skip trades whose structural TP gives less than this RR
    max_hold_hours: float = 24.0     # time stop
    weekend_flat: bool = True        # close open trades at the last bar before the weekend gap
    order_expiry_bars: int = 24      # pending FVG limit order life, entry-TF bars

    # ---- filters ----
    direction: str = "Both"          # Both | Long | Short
    session: str = "All"             # All | Asian | London | New York | Overlap
    htf_filter: bool = False         # require H4 close vs EMA(50) bias agreement
    htf_ema: int = 50
    news_filter: bool = False        # avoid NFP window (+ user news file if supplied)
    news_window_min: int = 30
    weekdays: tuple = (0, 1, 2, 3, 4)   # Mon=0 ... Fri=4 (entry day, NY time)
    max_trades_per_session: int = 2

    # ---- CRT definition ----
    crt_confirm: str = "close_inside"   # close_inside | close_inside_engulf
    crt_max_sweep_frac: float = 1.0     # sweep beyond range must be <= this x range size
    crt_min_range_atr: float = 0.3      # reference range must be >= this x HTF ATR(14)

    # ---- ICT / SMC definitions ----
    swing_len: int = 2               # fractal: pivot needs `swing_len` lower highs each side
    disp_body_atr: float = 1.0       # displacement: body >= this x ATR(14)
    disp_body_ratio: float = 0.6     # ...and body/range >= this
    mss_window_bars: int = 12        # sweep -> MSS must happen within this many bars
    fvg_entry_level: float = 0.5     # 0 = proximal edge, 0.5 = consequent encroachment, 1 = distal
    fvg_min_atr: float = 0.10        # ignore FVGs smaller than this x ATR
    require_premium_discount: bool = True   # short only from premium, long only from discount
    use_ote: bool = False            # require entry within 0.62-0.79 fib retracement of the leg
    entry_model: str = "fvg"         # fvg | ob
    eq_tol_atr: float = 0.10         # equal highs/lows tolerance
    liq_lookback_days: int = 3

    # ---- costs & money management ----
    initial_balance: float = 10_000.0
    risk_pct: float = 1.0            # % of equity risked per trade
    min_spread_points: float = 25.0  # used when the bar's recorded spread is lower
    slippage_points: float = 5.0     # adverse slippage on market entries and stop exits
    commission_per_lot: float = 7.0  # USD round turn per 1.00 lot
    compounding: bool = False        # False: risk is % of INITIAL balance (cleaner stats)

    def to_dict(self):
        return asdict(self)

    def copy(self, **kw):
        return replace(self, **kw)

    def signal_key(self):
        """Parameters that change signal generation (not just trade management)."""
        return (self.strategy, self.entry_tf, self.ref_range, self.tp_method, self.crt_confirm, self.crt_max_sweep_frac,
                self.crt_min_range_atr, self.swing_len, self.disp_body_atr, self.disp_body_ratio,
                self.mss_window_bars, self.fvg_entry_level, self.fvg_min_atr, self.require_premium_discount,
                self.use_ote, self.entry_model, self.eq_tol_atr, self.liq_lookback_days, self.sl_method,
                self.sl_buffer_atr, self.sl_atr_mult)
