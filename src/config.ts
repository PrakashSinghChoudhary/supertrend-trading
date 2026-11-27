import 'dotenv/config';
import type { Exchanges, OrderType, Product } from 'kiteconnect';
import type { AlgoConfig } from './types';
import { parseHHMM } from './utils/time';

interface UnderlyingPreset {
  spotExchange: Exchanges;
  spotTradingsymbol: string;
  derivativesExchange: Exchanges;
}

const UNDERLYING_PRESETS: Record<string, UnderlyingPreset> = {
  NIFTY: {
    spotExchange: 'NSE',
    spotTradingsymbol: 'NIFTY 50',
    derivativesExchange: 'NFO'
  },
  BANKNIFTY: {
    spotExchange: 'NSE',
    spotTradingsymbol: 'NIFTY BANK',
    derivativesExchange: 'NFO'
  },
  FINNIFTY: {
    spotExchange: 'NSE',
    spotTradingsymbol: 'NIFTY FIN SERVICE',
    derivativesExchange: 'NFO'
  },
  MIDCPNIFTY: {
    spotExchange: 'NSE',
    spotTradingsymbol: 'NIFTY MID SELECT',
    derivativesExchange: 'NFO'
  },
  SENSEX: {
    spotExchange: 'BSE',
    spotTradingsymbol: 'SENSEX',
    derivativesExchange: 'BFO'
  }
};

function parseBoolean(value: string | undefined, defaultValue: boolean): boolean {
  if (value === undefined || value.trim() === '') return defaultValue;
  return ['1', 'true', 'yes', 'on'].includes(value.trim().toLowerCase());
}

function parsePositiveNumber(value: string | undefined, defaultValue: number, name: string): number {
  if (value === undefined || value.trim() === '') return defaultValue;
  const parsed = Number(value);
  if (!Number.isFinite(parsed) || parsed <= 0) {
    throw new Error(`Invalid ${name}: "${value}". Must be a positive number.`);
  }
  return parsed;
}

function parseNonNegativeInt(value: string | undefined, defaultValue: number, name: string): number {
  if (value === undefined || value.trim() === '') return defaultValue;
  const parsed = Number(value);
  if (!Number.isInteger(parsed) || parsed < 0) {
    throw new Error(`Invalid ${name}: "${value}". Must be a non-negative integer.`);
  }
  return parsed;
}

export function loadConfig(env: NodeJS.ProcessEnv = process.env): AlgoConfig {
  const underlying = (env.UNDERLYING || 'NIFTY').trim().toUpperCase();
  const preset = UNDERLYING_PRESETS[underlying];

  const spotExchange = (env.SPOT_EXCHANGE?.trim().toUpperCase() ||
    preset?.spotExchange ||
    'NSE') as Exchanges;
  const spotTradingsymbol =
    env.SPOT_TRADINGSYMBOL?.trim() || preset?.spotTradingsymbol || underlying;
  const derivativesExchange = (env.DERIVATIVES_EXCHANGE?.trim().toUpperCase() ||
    preset?.derivativesExchange ||
    'NFO') as Exchanges;

  const product = (env.PRODUCT?.trim().toUpperCase() || 'MIS') as Product;
  if (product !== 'MIS' && product !== 'NRML') {
    throw new Error(`Invalid PRODUCT: "${product}". Options selling supports MIS or NRML.`);
  }

  const orderType = (env.ORDER_TYPE?.trim().toUpperCase() || 'MARKET') as OrderType;
  if (orderType !== 'MARKET' && orderType !== 'LIMIT') {
    throw new Error(`Invalid ORDER_TYPE: "${orderType}". Supported: MARKET or LIMIT.`);
  }

  const orderTag = (env.ORDER_TAG?.trim() || 'ST73ATM').replace(/[^a-zA-Z0-9]/g, '').slice(0, 20);

  let marketProtection = -1;
  if (env.MARKET_PROTECTION !== undefined && env.MARKET_PROTECTION.trim() !== '') {
    const parsedMp = Number(env.MARKET_PROTECTION);
    if (!Number.isFinite(parsedMp) || (parsedMp !== -1 && (parsedMp <= 0 || parsedMp > 100))) {
      throw new Error(
        `Invalid MARKET_PROTECTION: "${env.MARKET_PROTECTION}". Must be -1 (auto) or > 0 and <= 100.`
      );
    }
    marketProtection = parsedMp;
  }

  const tradingStartTimeIST = (env.TRADING_START_TIME_IST ?? '09:15').trim();
  if (parseHHMM(tradingStartTimeIST) === null) {
    throw new Error(
      `Invalid TRADING_START_TIME_IST: "${tradingStartTimeIST}". Expected HH:MM (e.g. 09:15).`
    );
  }

  const squareOffTimeIST = (env.SQUARE_OFF_TIME_IST ?? '14:00').trim();
  if (squareOffTimeIST !== '' && parseHHMM(squareOffTimeIST) === null) {
    throw new Error(
      `Invalid SQUARE_OFF_TIME_IST: "${squareOffTimeIST}". Expected HH:MM (e.g. 14:00) or empty string.`
    );
  }

  const authServerPort = parseNonNegativeInt(env.AUTH_SERVER_PORT, 3000, 'AUTH_SERVER_PORT');
  const authServerHost = env.AUTH_SERVER_HOST?.trim() || '0.0.0.0';
  const rawCallbackPath = env.AUTH_CALLBACK_PATH?.trim() || '/callback';
  const authCallbackPath = rawCallbackPath.startsWith('/')
    ? rawCallbackPath
    : `/${rawCallbackPath}`;

  return {
    apiKey: env.KITE_API_KEY?.trim() || '',
    apiSecret: env.KITE_API_SECRET?.trim() || '',
    accessToken: env.KITE_ACCESS_TOKEN?.trim() || '',
    underlying,
    spotExchange,
    spotTradingsymbol,
    spotInstrumentToken: env.SPOT_INSTRUMENT_TOKEN?.trim() || undefined,
    derivativesExchange,
    supertrendPeriod: parsePositiveNumber(env.SUPERTREND_PERIOD, 7, 'SUPERTREND_PERIOD'),
    supertrendMultiplier: parsePositiveNumber(
      env.SUPERTREND_MULTIPLIER,
      3,
      'SUPERTREND_MULTIPLIER'
    ),
    candleMinutes: parsePositiveNumber(env.CANDLE_MINUTES, 5, 'CANDLE_MINUTES'),
    lots: parsePositiveNumber(env.LOTS, 1, 'LOTS'),
    product,
    orderType,
    marketProtection,
    expiryOffset: parseNonNegativeInt(env.EXPIRY_OFFSET, 0, 'EXPIRY_OFFSET'),
    lookbackDays: parsePositiveNumber(env.LOOKBACK_DAYS, 7, 'LOOKBACK_DAYS'),
    enterOnStart: parseBoolean(env.ENTER_ON_START, true),
    tradingStartTimeIST,
    squareOffTimeIST,
    dryRun: parseBoolean(env.DRY_RUN, true),
    orderTag,
    authServerPort,
    authServerHost,
    authCallbackPath
  };
}
