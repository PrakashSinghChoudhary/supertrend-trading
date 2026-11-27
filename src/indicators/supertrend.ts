import type { Candle, SupertrendPoint, TrendDirection } from '../types';

/**
 * Computes Supertrend indicator values using Wilder's RMA for ATR (matching TradingView / Kite).
 *
 * @param candles Chronologically ordered OHLC candles (oldest -> newest)
 * @param period ATR lookback period (default: 7)
 * @param multiplier ATR band multiplier (default: 3)
 * @returns Array of Supertrend points starting at index `period - 1`
 */
export function calculateSupertrend(
  candles: Candle[],
  period = 7,
  multiplier = 3
): SupertrendPoint[] {
  if (!Number.isInteger(period) || period < 1) {
    throw new Error(`Supertrend period must be a positive integer, got ${period}`);
  }
  if (!Number.isFinite(multiplier) || multiplier <= 0) {
    throw new Error(`Supertrend multiplier must be > 0, got ${multiplier}`);
  }
  if (candles.length < period) {
    throw new Error(
      `Insufficient candles for Supertrend(${period}, ${multiplier}): got ${candles.length}, need at least ${period}`
    );
  }

  const trueRanges: number[] = new Array(candles.length);
  for (let i = 0; i < candles.length; i++) {
    const c = candles[i];
    if (i === 0) {
      trueRanges[i] = c.high - c.low;
    } else {
      const prevClose = candles[i - 1].close;
      trueRanges[i] = Math.max(
        c.high - c.low,
        Math.abs(c.high - prevClose),
        Math.abs(c.low - prevClose)
      );
    }
  }

  // Initial ATR = SMA of first `period` True Ranges, then Wilder's RMA thereafter
  let initialSum = 0;
  for (let i = 0; i < period; i++) {
    initialSum += trueRanges[i];
  }
  let atr = initialSum / period;

  const results: SupertrendPoint[] = [];

  let prevFinalUpper = 0;
  let prevFinalLower = 0;
  let prevTrend: TrendDirection = 'GREEN';

  for (let i = period - 1; i < candles.length; i++) {
    const c = candles[i];
    if (i > period - 1) {
      atr = (atr * (period - 1) + trueRanges[i]) / period;
    }

    const hl2 = (c.high + c.low) / 2;
    const basicUpperBand = hl2 + multiplier * atr;
    const basicLowerBand = hl2 - multiplier * atr;

    let finalUpperBand: number;
    let finalLowerBand: number;
    let trend: TrendDirection;

    if (i === period - 1) {
      finalUpperBand = basicUpperBand;
      finalLowerBand = basicLowerBand;
      if (c.close > hl2) {
        trend = 'GREEN';
      } else if (c.close < hl2) {
        trend = 'RED';
      } else {
        trend = c.close >= candles[0].close ? 'GREEN' : 'RED';
      }
    } else {
      const prevClose = candles[i - 1].close;

      finalUpperBand =
        basicUpperBand < prevFinalUpper || prevClose > prevFinalUpper
          ? basicUpperBand
          : prevFinalUpper;

      finalLowerBand =
        basicLowerBand > prevFinalLower || prevClose < prevFinalLower
          ? basicLowerBand
          : prevFinalLower;

      if (prevTrend === 'RED') {
        trend = c.close > finalUpperBand ? 'GREEN' : 'RED';
      } else {
        trend = c.close < finalLowerBand ? 'RED' : 'GREEN';
      }
    }

    const supertrend = trend === 'GREEN' ? finalLowerBand : finalUpperBand;

    results.push({
      date: c.date,
      close: c.close,
      atr,
      basicUpperBand,
      basicLowerBand,
      finalUpperBand,
      finalLowerBand,
      supertrend,
      trend
    });

    prevFinalUpper = finalUpperBand;
    prevFinalLower = finalLowerBand;
    prevTrend = trend;
  }

  return results;
}

/**
 * Drops any still-forming (incomplete) latest candle whose close time is after `now`.
 */
export function filterClosedCandles(
  candles: Candle[],
  candleMinutes: number,
  now: Date = new Date()
): Candle[] {
  const durationMs = candleMinutes * 60 * 1000;
  const nowMs = now.getTime();
  return [...candles]
    .sort((a, b) => a.date.getTime() - b.date.getTime())
    .filter((c) => c.date.getTime() + durationMs <= nowMs);
}
