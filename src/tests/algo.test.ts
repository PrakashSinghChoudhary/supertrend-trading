import assert from 'node:assert/strict';
import test from 'node:test';
import type { Instrument, Position } from 'kiteconnect';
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
    expiryOffset: 0,
    lookbackDays: 7,
    enterOnStart: true,
    squareOffTimeIST: '15:20',
    dryRun: false,
    orderTag: 'ST73ATM',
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

  // At 15:21 IST (09:51 UTC), square off open CE short
  const r4 = await algo.evaluateOnce(new Date('2026-11-27T09:51:00.000Z'));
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
