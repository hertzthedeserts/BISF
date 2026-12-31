"""Position sizing and transaction-cost model."""
import numpy as np

from config import CONTRACT_SIZE, POINT


def spread_price(spread_points: np.ndarray, min_spread_points: float) -> np.ndarray:
    """MT5 bars store the MINIMUM spread of the bar (and often 0 for old data),
    so we never use less than the configured realistic spread."""
    return np.maximum(np.nan_to_num(spread_points), min_spread_points) * POINT


def risk_amount(equity: float, initial: float, risk_pct: float, compounding: bool) -> float:
    base = equity if compounding else initial
    return max(base, 0.0) * risk_pct / 100.0


def lots_for_risk(risk_usd: float, stop_distance_price: float) -> float:
    if stop_distance_price <= 0:
        return 0.0
    return risk_usd / (stop_distance_price * CONTRACT_SIZE)


def trade_pnl(direction: int, fill: float, exit_price: float, lots: float, commission_per_lot: float) -> float:
    return direction * (exit_price - fill) * CONTRACT_SIZE * lots - commission_per_lot * lots
