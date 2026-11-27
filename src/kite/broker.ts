import {
  KiteConnect,
  type Connect,
  type Exchanges,
  type Instrument,
  type Order,
  type OrderType,
  type Position,
  type Product,
  type TransactionType
} from 'kiteconnect';
import type { Candle } from '../types';
import { logger } from '../utils/logger';
import { formatKiteDateTimeIST } from '../utils/time';

export type KiteInterval =
  | 'minute'
  | '3minute'
  | '5minute'
  | '10minute'
  | '15minute'
  | '30minute'
  | '60minute'
  | 'day';

export interface PlaceOrderRequest {
  exchange: Exchanges;
  tradingsymbol: string;
  transactionType: TransactionType;
  quantity: number;
  product: Product;
  orderType: OrderType;
  price?: number;
  marketProtection?: number;
  tag?: string;
}

export interface BrokerClient {
  getInstruments(exchange: Exchanges): Promise<Instrument[]>;
  getLTP(instruments: string[]): Promise<Record<string, { instrument_token: number; last_price: number }>>;
  getHistoricalCandles(
    instrumentToken: string | number,
    interval: KiteInterval,
    from: Date,
    to: Date
  ): Promise<Candle[]>;
  getPositions(): Promise<{ net: Position[]; day: Position[] }>;
  placeOrder(req: PlaceOrderRequest): Promise<{ order_id: string }>;
  getOrderHistory(orderId: string): Promise<Order[]>;
}

const INTERVAL_MAP: Record<number, KiteInterval> = {
  1: 'minute',
  3: '3minute',
  5: '5minute',
  10: '10minute',
  15: '15minute',
  30: '30minute',
  60: '60minute'
};

export function toKiteInterval(candleMinutes: number): KiteInterval {
  const mapped = INTERVAL_MAP[candleMinutes];
  if (!mapped) {
    throw new Error(
      `Unsupported CANDLE_MINUTES=${candleMinutes}. Supported values: ${Object.keys(INTERVAL_MAP).join(', ')}`
    );
  }
  return mapped;
}

export class KiteBrokerClient implements BrokerClient {
  private readonly kc: Connect;
  private readonly instrumentCache = new Map<Exchanges, { fetchedAt: number; data: Instrument[] }>();
  private readonly cacheTtlMs: number;
  private activeToken: string;

  constructor(apiKey: string, accessToken = '', cacheTtlMs = 6 * 60 * 60 * 1000) {
    if (!apiKey) {
      throw new Error('KITE_API_KEY is required');
    }
    this.kc = new KiteConnect({ api_key: apiKey });
    this.activeToken = accessToken.trim();
    if (this.activeToken) {
      this.kc.setAccessToken(this.activeToken);
    }
    this.kc.setSessionExpiryHook(() => {
      logger.warn('Kite Connect session expired (TokenException); waiting for re-login');
      this.activeToken = '';
    });
    this.cacheTtlMs = cacheTtlMs;
  }

  hasAccessToken(): boolean {
    return this.activeToken.length > 0;
  }

  setAccessToken(accessToken: string): void {
    this.activeToken = accessToken.trim();
    this.kc.setAccessToken(this.activeToken);
  }

  clearAccessToken(): void {
    this.activeToken = '';
  }

  getLoginURL(): string {
    return this.kc.getLoginURL();
  }

  async generateSession(
    requestToken: string,
    apiSecret: string
  ): Promise<{ accessToken: string; userName: string; userId: string }> {
    const session = await this.kc.generateSession(requestToken, apiSecret);
    this.setAccessToken(session.access_token);
    return {
      accessToken: session.access_token,
      userName: session.user_name,
      userId: session.user_id
    };
  }

  async getInstruments(exchange: Exchanges): Promise<Instrument[]> {
    const cached = this.instrumentCache.get(exchange);
    if (cached && Date.now() - cached.fetchedAt < this.cacheTtlMs) {
      return cached.data;
    }
    const data = await this.kc.getInstruments(exchange);
    this.instrumentCache.set(exchange, { fetchedAt: Date.now(), data });
    return data;
  }

  async getLTP(
    instruments: string[]
  ): Promise<Record<string, { instrument_token: number; last_price: number }>> {
    return this.kc.getLTP(instruments);
  }

  async getHistoricalCandles(
    instrumentToken: string | number,
    interval: KiteInterval,
    from: Date,
    to: Date
  ): Promise<Candle[]> {
    const rows = await this.kc.getHistoricalData(
      instrumentToken,
      interval,
      formatKiteDateTimeIST(from),
      formatKiteDateTimeIST(to),
      false,
      false
    );

    return rows.map((row) => ({
      date: new Date(row.date),
      open: Number(row.open),
      high: Number(row.high),
      low: Number(row.low),
      close: Number(row.close),
      volume: Number(row.volume)
    }));
  }

  async getPositions(): Promise<{ net: Position[]; day: Position[] }> {
    return this.kc.getPositions();
  }

  async placeOrder(req: PlaceOrderRequest): Promise<{ order_id: string }> {
      const orderParams: Parameters<Connect['placeOrder']> [1] & { market_protection?: number } = {
      exchange: req.exchange,
      tradingsymbol: req.tradingsymbol,
      transaction_type: req.transactionType,
      quantity: req.quantity,
      product: req.product,
      order_type: req.orderType,
      validity: 'DAY',
      ...(req.orderType === 'LIMIT' && req.price !== undefined ? { price: req.price } : {}),
      ...(req.orderType === 'MARKET' && req.marketProtection !== undefined
        ? { market_protection: req.marketProtection }
        : {}),
      ...(req.tag ? { tag: req.tag } : {})
  };
  const response = await this.kc.placeOrder('regular', orderParams);

    return { order_id: response.order_id };
  }

  async getOrderHistory(orderId: string): Promise < Order[] > {
  return this.kc.getOrderHistory(orderId);
}
}
