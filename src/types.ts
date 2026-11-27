import type { Exchanges, OrderType, Product } from 'kiteconnect';

export type TrendDirection = 'GREEN' | 'RED';
export type OptionType = 'CE' | 'PE';

export interface Candle {
  date: Date;
  open: number;
  high: number;
  low: number;
  close: number;
  volume: number;
}

export interface SupertrendPoint {
  date: Date;
  close: number;
  atr: number;
  basicUpperBand: number;
  basicLowerBand: number;
  finalUpperBand: number;
  finalLowerBand: number;
  supertrend: number;
  trend: TrendDirection;
}

export interface OptionContract {
  instrumentToken: string;
  tradingsymbol: string;
  exchange: Exchanges;
  name: string;
  expiry: Date;
  strike: number;
  lotSize: number;
  instrumentType: OptionType;
}

export interface OpenShortPosition {
  tradingsymbol: string;
  exchange: Exchanges;
  instrumentType: OptionType;
  strike: number;
  quantity: number;
  product: Product;
  entryPrice?: number;
  orderId?: string;
  openedAt: Date;
}

export interface AlgoConfig {
  apiKey: string;
  apiSecret: string;
  accessToken: string;
  /** Underlying name in derivatives exchange, e.g. NIFTY, BANKNIFTY, FINNIFTY, SENSEX */
  underlying: string;
  /** Spot exchange & tradingsymbol for quotes and historical candles, e.g. NSE:NIFTY 50 */
  spotExchange: Exchanges;
  spotTradingsymbol: string;
  /** Optional explicit instrument token for spot underlying (auto-resolved if omitted) */
  spotInstrumentToken?: string;
  /** Derivatives exchange: NFO or BFO */
  derivativesExchange: Exchanges;
  /** Supertrend ATR period (default: 7) */
  supertrendPeriod: number;
  /** Supertrend multiplier (default: 3) */
  supertrendMultiplier: number;
  /** Candle timeframe in minutes (default: 5 -> '5minute') */
  candleMinutes: number;
  /** Number of lots to sell */
  lots: number;
  /** Kite product type: MIS (intraday) or NRML (positional) */
  product: Product;
  /** Kite order type: MARKET or LIMIT */
  orderType: OrderType;
  /** Market protection % for MARKET orders (-1 = auto/exchange default, >0..100 = %) */
  marketProtection: number;
  /** Expiry index sorted ascending from today: 0 = nearest expiry */
  expiryOffset: number;
  /** Historical lookback in calendar days for ATR/Supertrend convergence */
  lookbackDays: number;
  /** Whether to enter immediately on startup if no position is open */
  enterOnStart: boolean;
  /** Market start time in HH:MM IST (default: 09:15) */
  tradingStartTimeIST: string;
  /** Square off open position at/after HH:MM IST (empty string disables, default: 14:00) */
  squareOffTimeIST: string;
  /** Dry run mode logs orders instead of placing live orders on Kite */
  dryRun: boolean;
  /** Order tag (max 20 alphanumeric chars in Kite) */
  orderTag: string;
  /** Port for built-in 1-click OAuth login/callback server (0 disables) */
  authServerPort: number;
  /** Bind host for built-in OAuth server */
  authServerHost: string;
  /** Callback route path matching Kite Redirect URL (e.g. /callback) */
  authCallbackPath: string;
}
