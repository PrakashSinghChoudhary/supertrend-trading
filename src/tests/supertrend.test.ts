import assert from 'node:assert/strict';
import test from 'node:test';
import { calculateSupertrend, filterClosedCandles } from '../indicators/supertrend';
import type { Candle } from '../types';

function makeCandles(closes: number[], spread = 10): Candle[] {
  const start = new Date('2026-11-27T03:45:00.000Z').getTime(); // 09:15 IST
  return closes.map((close, idx) => {
    const prevClose = idx === 0 ? close : closes[idx - 1];
    const open = prevClose;
    const high = Math.max(open, close) + spread / 2;
    const low = Math.min(open, close) - spread / 2;
    return {
      date: new Date(start + idx * 5 * 60 * 1000),
      open,
      high,
      low,
      close,
      volume: 1000
    };
  });
}

test('calculateSupertrend(7, 3) detects GREEN uptrend and flips RED on breakdown', () => {
  // Strong steady uptrend followed by a sharp drop
  const closes = [
    24000, 24020, 24040, 24060, 24080, 24100, 24120, // 7 candles (initial GREEN)
    24140, 24160, 24180, 24200, // continues GREEN
    23900, 23850 // sharp breakdown below lower band -> RED
  ];
  const candles = makeCandles(closes, 10);
  const st = calculateSupertrend(candles, 7, 3);

  assert.equal(st.length, closes.length - 7 + 1);
  assert.equal(st[0].trend, 'GREEN');
  assert.equal(st[4].trend, 'GREEN');
  assert.equal(st[st.length - 1].trend, 'RED');
  assert.equal(st[st.length - 1].supertrend, st[st.length - 1].finalUpperBand);
});

test('calculateSupertrend(7, 3) detects RED downtrend and flips GREEN on breakout', () => {
  const closes = [
    24200, 24180, 24160, 24140, 24120, 24100, 24080, // downtrend -> RED
    24060, 24040, 24020,
    24350, 24400 // sharp breakout above upper band -> GREEN
  ];
  const candles = makeCandles(closes, 10);
  const st = calculateSupertrend(candles, 7, 3);

  assert.equal(st[0].trend, 'RED');
  assert.equal(st[3].trend, 'RED');
  assert.equal(st[st.length - 1].trend, 'GREEN');
  assert.equal(st[st.length - 1].supertrend, st[st.length - 1].finalLowerBand);
});

test('calculateSupertrend throws when candles are fewer than period', () => {
  const candles = makeCandles([100, 101, 102]);
  assert.throws(() => calculateSupertrend(candles, 7, 3), /Insufficient candles/);
});

test('filterClosedCandles excludes still-forming 5-minute candle', () => {
  const candles = makeCandles([24000, 24010, 24020]); // 09:15, 09:20, 09:25 IST
  // At 09:27 IST, 09:15 (closes 09:20) and 09:20 (closes 09:25) are closed; 09:25 (closes 09:30) is still forming
  const now = new Date('2026-11-27T03:57:00.000Z'); // 09:27 IST
  const closed = filterClosedCandles(candles, 5, now);

  assert.equal(closed.length, 2);
  assert.equal(closed[closed.length - 1].close, 24010);
});
