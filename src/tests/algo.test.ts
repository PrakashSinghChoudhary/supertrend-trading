import assert from 'node:assert/strict';
import test from 'node:test';
import type { Instrument, Order, Position } from 'kiteconnect';
import type { BrokerClient, PlaceOrderRequest } from '../kite/broker';
import { resolveAtmOptionContract } from '../strategy/atmResolver';
import { SupertrendOptionSeller } from '../strategy/algo';
import type { AlgoConfig, Candle } from '../types';

function makeOptionInstruments(): Instrument[] {
  const strikes = [24000, 24050, 24100, 24150, 24200];
  const expiries = ['2026-12-03', '2026-12-10'];
  const instruments: Instrument[] = [
    {
      instrument_token: '256265',
      exchange_token: '1001',
      tradingsymbol: 'NIFTY 50',
      name: 'NIFTY 50',
      last_price: 24120,
      expiry: new Date(''),
      strike: 0,
      tick_size: 0.05,
      lot_size: 1,
      instrument_type: 'EQ',
      segment: 'INDICES',
      exchange: 'NSE'
    }
  ];

  let token = 50000;
  for (const exp of expiries) {
    for (const strike of strikes) {
      for (const type of ['CE', 'PE'] as const) {
        instruments.push({
          instrument_token: String(token++),
          exchange_token: String(token),
          tradingsymbol: `NIFTY${exp.replace(/-/g, '')}${strike}${type}`,
          name: 'NIFTY',
          last_price: 100,
          expiry: new Date(`${exp}T00:00:00+05:30`),
          strike,
          tick_size: 0.05,
          lot_size: 75,
          instrument_type: type,
          segment: 'NFO-OPT',
          exchange: 'NFO'
        });
      }
    }
  }
  return instruments;
}

function makeCandlesFromCloses(closes: number[]): Candle[] {
  const start = new Date('2026-11-27T03:45:00.000Z').getTime(); // 09:15 IST
  return closes.map((close, idx) => {
    const open = idx === 0 ? close : closes[idx - 1];
    return {
      date: new Date(start + idx * 5 * 60 * 1000),
      open,
      high: Math.max(open, close) + 4,
      low: Math.min(open, close) - 4,
      close,
      volume: 1000
    };
  });
}

class MockBroker implements BrokerClient {
  public placedOrders: PlaceOrderRequest[] = [];
  public candles: Candle[] = [];
  public spotLtp = 24120;
  public optionLtp = 135;
  public netPositions: Position[] = [];
  public nextOrderStatus: 'COMPLETE' | 'REJECTED' = 'COMPLETE';
  public nextOrderRejectionReason = 'Insufficient margin';
  private readonly instruments = makeOptionInstruments();

  async getInstruments(exchange: string): Promise<Instrument[]> {
    return this.instruments.filter((i) => i.exchange === exchange);
  }

  async getLTP(instruments: string[]) {
    const out: Record<string, { instrument_token: number; last_price: number }> = {};
    for (const key of instruments) {
      out[key] = {
        instrument_token: 256265,
        last_price: key.startsWith('NSE:') ? this.spotLtp : this.optionLtp
      };
    }
    return out;
  }

  async getHistoricalCandles(): Promise<Candle[]> {
    return this.candles;
  }

  async getPositions(): Promise<{ net: Position[]; day: Position[] }> {
    return { net: this.netPositions, day: this.netPositions };
  }

  async placeOrder(req: PlaceOrderRequest): Promise<{ order_id: string }> {
    this.placedOrders.push(req);
    return { order_id: `ORD-${this.placedOrders.length}` };
  }

  async getOrderHistory(orderId: string): Promise<Order[]> {
    const status = this.nextOrderStatus;
    return [
      {
        order_id: orderId,
        status,
        average_price: status === 'COMPLETE' ? this.optionLtp : 0,
        status_message: status === 'REJECTED' ? this.nextOrderRejectionReason : null
      } as Order
    ];
  }
}

function makeConfig(overrides: Partial<AlgoConfig> = {}): AlgoConfig {
  return {
    apiKey: 'test-key',
    apiSecret: 'test-secret',
    accessToken: 'test-token',
    underlying: 'NIFTY',
    spotExchange: 'NSE',
    spotTradingsymbol: 'NIFTY 50',
    derivativesExchange: 'NFO',
    supertrendPeriod: 7,
    supertrendMultiplier: 3,
    candleMinutes: 5,
    lots: 2,
    product: 'MIS',
    orderType: 'MARKET',
    marketProtection: -1,
    expiryOffset: 0,
    lookbackDays: 7,
    enterOnStart: true,
    tradingStartTimeIST: '09:15',
    squareOffTimeIST: '14:00',
    dryRun: false,
    orderTag: 'ST73ATM',
    authServerPort: 3000,
    authServerHost: '0.0.0.0',
    authCallbackPath: '/callback',
    ...overrides
  };
}

test('resolveAtmOptionContract selects nearest expiry and closest strike', () => {
  const instruments = makeOptionInstruments();
  const now = new Date('2026-11-27T05:00:00.000Z'); // 10:30 IST

  const pe = resolveAtmOptionContract({
    instruments,
    derivativesExchange: 'NFO',
    underlying: 'NIFTY',
    optionType: 'PE',
    spotPrice: 24118,
    expiryOffset: 0,
    now
  });
  assert.equal(pe.strike, 24100);
  assert.equal(pe.instrumentType, 'PE');
  assert.equal(pe.tradingsymbol, 'NIFTY2026120324100PE');

  const ceNext = resolveAtmOptionContract({
    instruments,
    derivativesExchange: 'NFO',
    underlying: 'NIFTY',
    optionType: 'CE',
    spotPrice: 24140,
    expiryOffset: 1,
    now
  });
  assert.equal(ceNext.strike, 24150);
  assert.equal(ceNext.instrumentType, 'CE');
  assert.equal(ceNext.tradingsymbol, 'NIFTY2026121024150CE');
});

test('SupertrendOptionSeller sells ATM PE on GREEN, holds same trend, flips to ATM CE on RED', async () => {
  const broker = new MockBroker();
  const algo = new SupertrendOptionSeller(broker, makeConfig({ lots: 2 }));

  // 8 ascending candles -> GREEN at 09:50 IST (closes 09:55 IST)
  broker.candles = makeCandlesFromCloses([
    24000, 24020, 24040, 24060, 24080, 24100, 24120, 24140
  ]);
  broker.spotLtp = 24142; // ATM = 24150

  // Evaluate at 09:56 IST (04:26 UTC)
  const r1 = await algo.evaluateOnce(new Date('2026-11-27T04:26:00.000Z'));
  assert.equal(r1.action, 'ENTERED');
  assert.equal(r1.trend, 'GREEN');
  assert.equal(r1.targetOptionType, 'PE');
  assert.equal(broker.placedOrders.length, 1);
  assert.deepEqual(
    {
      tradingsymbol: broker.placedOrders[0].tradingsymbol,
      transactionType: broker.placedOrders[0].transactionType,
      quantity: broker.placedOrders[0].quantity
    },
    {
      tradingsymbol: 'NIFTY2026120324150PE',
      transactionType: 'SELL',
      quantity: 150
    }
  );

  // Next 5m candle still GREEN -> HOLD (no new order)
  broker.candles = makeCandlesFromCloses([
    24000, 24020, 24040, 24060, 24080, 24100, 24120, 24140, 24155
  ]);
  const r2 = await algo.evaluateOnce(new Date('2026-11-27T04:31:00.000Z'));
  assert.equal(r2.action, 'HOLD');
  assert.equal(broker.placedOrders.length, 1);

  // Next 5m candle breaks down sharply -> RED flip: BUY old PE, SELL new ATM CE
  broker.candles = makeCandlesFromCloses([
    24000, 24020, 24040, 24060, 24080, 24100, 24120, 24140, 24155, 23900
  ]);
  broker.spotLtp = 24012; // ATM = 24000
  const r3 = await algo.evaluateOnce(new Date('2026-11-27T04:36:00.000Z'));

  assert.equal(r3.action, 'FLIPPED');
  assert.equal(r3.trend, 'RED');
  assert.equal(r3.targetOptionType, 'CE');
  assert.equal(broker.placedOrders.length, 3);
  assert.equal(broker.placedOrders[1].transactionType, 'BUY');
  assert.equal(broker.placedOrders[1].tradingsymbol, 'NIFTY2026120324150PE');
  assert.equal(broker.placedOrders[1].quantity, 150);
  assert.equal(broker.placedOrders[2].transactionType, 'SELL');
  assert.equal(broker.placedOrders[2].tradingsymbol, 'NIFTY2026120324000CE');
  assert.equal(broker.placedOrders[2].quantity, 150);

  // At 14:00:02 IST (08:30:02 UTC), square off open CE short
  const r4 = await algo.evaluateOnce(new Date('2026-11-27T08:30:02.000Z'));
  assert.equal(r4.action, 'SQUARED_OFF');
  assert.equal(r4.position, null);
  assert.equal(broker.placedOrders.length, 4);
  assert.equal(broker.placedOrders[3].transactionType, 'BUY');
  assert.equal(broker.placedOrders[3].tradingsymbol, 'NIFTY2026120324000CE');
});

test('SupertrendOptionSeller DRY_RUN simulates without calling broker.placeOrder', async () => {
  const broker = new MockBroker();
  const algo = new SupertrendOptionSeller(broker, makeConfig({ dryRun: true }));
  broker.candles = makeCandlesFromCloses([
    24200, 24180, 24160, 24140, 24120, 24100, 24080, 24060
  ]);
  broker.spotLtp = 24060;

  const res = await algo.evaluateOnce(new Date('2026-11-27T04:26:00.000Z'));
  assert.equal(res.action, 'ENTERED');
  assert.equal(res.trend, 'RED');
  assert.equal(res.targetOptionType, 'CE');
  assert.equal(broker.placedOrders.length, 0);
  assert.ok(res.position?.orderId?.startsWith('DRYRUN-'));
});

test('SupertrendOptionSeller ENTER_ON_START=false waits for a fresh flip', async () => {
  const broker = new MockBroker();
  const algo = new SupertrendOptionSeller(broker, makeConfig({ enterOnStart: false }));
  broker.candles = makeCandlesFromCloses([
    24000, 24020, 24040, 24060, 24080, 24100, 24120, 24140
  ]);

  const r1 = await algo.evaluateOnce(new Date('2026-11-27T04:26:00.000Z'));
  assert.equal(r1.action, 'SKIPPED');
  assert.equal(broker.placedOrders.length, 0);

  // Now flip to RED -> enters short CE
  broker.candles = makeCandlesFromCloses([
    24000, 24020, 24040, 24060, 24080, 24100, 24120, 24140, 23900
  ]);
  broker.spotLtp = 24010;
  const r2 = await algo.evaluateOnce(new Date('2026-11-27T04:31:00.000Z'));
  assert.equal(r2.action, 'ENTERED');
  assert.equal(r2.targetOptionType, 'CE');
  assert.equal(broker.placedOrders.length, 1);
});

test('syncOpenPositionFromBroker restores existing short option position in live mode', async () => {
  const broker = new MockBroker();
  broker.netPositions = [
    {
      tradingsymbol: 'NIFTY2026120324100PE',
      exchange: 'NFO',
      instrument_token: 50003,
      product: 'MIS',
      quantity: -75,
      overnight_quantity: 0,
      multiplier: 1,
      average_price: 120,
      close_price: 0,
      last_price: 115,
      value: 9000,
      pnl: 375,
      m2m: 375,
      unrealised: 375,
      realised: 0,
      buy_quantity: 0,
      buy_price: 0,
      buy_value: 0,
      buy_m2m: 0,
      sell_quantity: 75,
      sell_price: 120,
      sell_value: 9000,
      sell_m2m: 9000,
      day_buy_quantity: 0,
      day_buy_price: 0,
      day_buy_value: 0,
      day_sell_quantity: 75,
      day_sell_price: 120,
      day_sell_value: 9000
    }
  ];

  const algo = new SupertrendOptionSeller(broker, makeConfig({ dryRun: false }));
  await algo.syncOpenPositionFromBroker();

  const pos = algo.getPosition();
  assert.ok(pos);
  assert.equal(pos.tradingsymbol, 'NIFTY2026120324100PE');
  assert.equal(pos.instrumentType, 'PE');
  assert.equal(pos.quantity, 75);
});

test('waits before 09:20 IST, sells PE once on 09:20 GREEN, holds across GREEN candles even if ATM shifts, reverses on RED', async () => {
  const broker = new MockBroker();
  const algo = new SupertrendOptionSeller(broker, makeConfig({ lots: 1 }), 0);

  // Build 7 prior-day candles + today's 09:15 candle (closes 09:20 IST)
  const prevDayStart = new Date('2026-11-26T09:25:00.000Z').getTime(); // 14:55 IST prev day
  const prevCloses = [24000, 24010, 24020, 24030, 24040, 24050, 24060];
  const prevCandles: Candle[] = prevCloses.map((close, idx) => ({
    date: new Date(prevDayStart + idx * 5 * 60 * 1000),
    open: close - 5,
    high: close + 4,
    low: close - 6,
    close,
    volume: 1000
  }));

  // 09:16 IST (03:46 UTC): today's first 5m candle hasn't closed -> must SKIP
  broker.candles = prevCandles;
  const before920 = await algo.evaluateOnce(new Date('2026-11-27T03:46:00.000Z'));
  assert.equal(before920.action, 'SKIPPED');
  assert.equal(broker.placedOrders.length, 0);

  // 09:20:02 IST (03:50:02 UTC): today's 09:15 candle closes GREEN -> SELL ATM PE once
  const today915 = new Date('2026-11-27T03:45:00.000Z').getTime();
  broker.candles = [
    ...prevCandles,
    { date: new Date(today915), open: 24060, high: 24095, low: 24058, close: 24090, volume: 1200 }
  ];
  broker.spotLtp = 24092; // ATM = 24100
  const at920 = await algo.evaluateOnce(new Date('2026-11-27T03:50:02.000Z'));
  assert.equal(at920.action, 'ENTERED');
  assert.equal(at920.position?.tradingsymbol, 'NIFTY2026120324100PE');
  assert.equal(broker.placedOrders.length, 1);

  // 09:25:02 IST: still GREEN and spot moved up to 24160 (new ATM 24150) -> HOLD, no new order!
  broker.candles.push({
    date: new Date(today915 + 5 * 60 * 1000),
    open: 24090,
    high: 24165,
    low: 24088,
    close: 24160,
    volume: 1200
  });
  broker.spotLtp = 24160;
  const at925 = await algo.evaluateOnce(new Date('2026-11-27T03:55:02.000Z'));
  assert.equal(at925.action, 'HOLD');
  assert.equal(at925.position?.tradingsymbol, 'NIFTY2026120324100PE');
  assert.equal(broker.placedOrders.length, 1);

  // 09:30:02 IST: still GREEN -> HOLD, no new order!
  broker.candles.push({
    date: new Date(today915 + 10 * 60 * 1000),
    open: 24160,
    high: 24180,
    low: 24150,
    close: 24175,
    volume: 1200
  });
  const at930 = await algo.evaluateOnce(new Date('2026-11-27T04:00:02.000Z'));
  assert.equal(at930.action, 'HOLD');
  assert.equal(broker.placedOrders.length, 1);

  // 09:35:02 IST: breaks down -> RED -> BUY 24100PE to exit, SELL 24000CE to reverse
  broker.candles.push({
    date: new Date(today915 + 15 * 60 * 1000),
    open: 24175,
    high: 24176,
    low: 23950,
    close: 23960,
    volume: 2000
  });
  broker.spotLtp = 23990; // ATM = 24000
  const at935 = await algo.evaluateOnce(new Date('2026-11-27T04:05:02.000Z'));
  assert.equal(at935.action, 'FLIPPED');
  assert.equal(broker.placedOrders.length, 3);
  assert.equal(broker.placedOrders[1].transactionType, 'BUY');
  assert.equal(broker.placedOrders[1].tradingsymbol, 'NIFTY2026120324100PE');
  assert.equal(broker.placedOrders[2].transactionType, 'SELL');
  assert.equal(broker.placedOrders[2].tradingsymbol, 'NIFTY2026120324000CE');
});

test('rejected order throws without recording phantom position and allows retry on same candle', async () => {
  const broker = new MockBroker();
  const algo = new SupertrendOptionSeller(broker, makeConfig({ dryRun: false }), 0);
  broker.candles = makeCandlesFromCloses([
    24000, 24020, 24040, 24060, 24080, 24100, 24120, 24140
  ]);
  broker.spotLtp = 24142;
  broker.nextOrderStatus = 'REJECTED';

  await assert.rejects(
    () => algo.evaluateOnce(new Date('2026-11-27T04:26:00.000Z')),
    /REJECTED: Insufficient margin/
  );
  assert.equal(algo.getPosition(), null);

  // Retrying the same candle after margin is fixed should succeed (not skipped as already processed)
  broker.nextOrderStatus = 'COMPLETE';
  const retryRes = await algo.evaluateOnce(new Date('2026-11-27T04:26:10.000Z'));
  assert.equal(retryRes.action, 'ENTERED');
  assert.ok(algo.getPosition());
});

test('skips trading on a weekday market holiday when no candles exist for today', async () => {
  const broker = new MockBroker();
  const algo = new SupertrendOptionSeller(broker, makeConfig({ dryRun: false }), 0);
  // Candles from 2026-11-27, evaluated on 2026-11-30 (Monday holiday) at 09:25 IST
  broker.candles = makeCandlesFromCloses([
    24000, 24020, 24040, 24060, 24080, 24100, 24120, 24140
  ]);

  const res = await algo.evaluateOnce(new Date('2026-11-30T03:55:02.000Z'));
  assert.equal(res.action, 'SKIPPED');
  assert.match(res.reason, /market holiday/i);
  assert.equal(broker.placedOrders.length, 0);
});
