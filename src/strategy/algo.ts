import { calculateSupertrend, filterClosedCandles } from '../indicators/supertrend';
import { toKiteInterval, type BrokerClient, type PlaceOrderRequest } from '../kite/broker';
import type {
  AlgoConfig,
  OpenShortPosition,
  OptionContract,
  OptionType,
  SupertrendPoint,
  TrendDirection
} from '../types';
import { logger } from '../utils/logger';
import { formatKiteDateTimeIST, isPastSquareOffTimeIST } from '../utils/time';
import { resolveAtmOptionContract, resolveSpotInstrumentToken } from './atmResolver';

export interface EvaluationResult {
  action: 'HOLD' | 'ENTERED' | 'FLIPPED' | 'SQUARED_OFF' | 'SKIPPED';
  trend?: TrendDirection;
  targetOptionType?: OptionType;
  latestCandle?: SupertrendPoint;
  spotPrice?: number;
  position: OpenShortPosition | null;
  reason: string;
}

/** Map Supertrend direction -> Option type to SELL: GREEN -> PE, RED -> CE. */
export function getOptionTypeToSell(trend: TrendDirection): OptionType {
  return trend === 'GREEN' ? 'PE' : 'CE';
}

function roundToTick(price: number, tickSize = 0.05): number {
  return Math.round(price / tickSize) * tickSize;
}

export class SupertrendOptionSeller {
  private readonly broker: BrokerClient;
  private readonly config: AlgoConfig;
  private spotToken: string | null;
  private currentPosition: OpenShortPosition | null = null;
  private lastProcessedCandleMs: number | null = null;
  private lastTrend: TrendDirection | null = null;

  constructor(broker: BrokerClient, config: AlgoConfig) {
    this.broker = broker;
    this.config = config;
    this.spotToken = config.spotInstrumentToken ?? null;
  }

  getPosition(): OpenShortPosition | null {
    return this.currentPosition;
  }

  /**
   * Syncs open short option position from Kite positions book on startup (live mode only).
   */
  async syncOpenPositionFromBroker(): Promise<void> {
    if (this.config.dryRun) return;

    const [{ net }, derivativesInstruments] = await Promise.all([
      this.broker.getPositions(),
      this.broker.getInstruments(this.config.derivativesExchange)
    ]);

    const optionBySymbol = new Map(
      derivativesInstruments
        .filter(
          (i) =>
            i.exchange === this.config.derivativesExchange &&
            i.name.trim().toUpperCase() === this.config.underlying &&
            (i.instrument_type === 'CE' || i.instrument_type === 'PE')
        )
        .map((i) => [i.tradingsymbol, i])
    );

    const matchingShort = net.find((pos) => {
      if (pos.exchange !== this.config.derivativesExchange) return false;
      if (pos.product !== this.config.product) return false;
      if (pos.quantity >= 0) return false; // only short positions
      return optionBySymbol.has(pos.tradingsymbol);
    });

    if (matchingShort) {
      const inst = optionBySymbol.get(matchingShort.tradingsymbol)!;
      this.currentPosition = {
        tradingsymbol: matchingShort.tradingsymbol,
        exchange: this.config.derivativesExchange,
        instrumentType: inst.instrument_type as OptionType,
        strike: Number(inst.strike),
        quantity: Math.abs(matchingShort.quantity),
        product: this.config.product,
        entryPrice: matchingShort.average_price,
        openedAt: new Date()
      };
      this.lastTrend = this.currentPosition.instrumentType === 'PE' ? 'GREEN' : 'RED';
      logger.info('Synced existing short option position from Kite', {
        position: this.currentPosition
      });
    }
  }

  async evaluateOnce(now: Date = new Date()): Promise<EvaluationResult> {
    // 1. Auto square-off check near market close
    if (isPastSquareOffTimeIST(this.config.squareOffTimeIST, now)) {
      if (this.currentPosition) {
        await this.squareOffPosition('End-of-day square-off window reached');
        return {
          action: 'SQUARED_OFF',
          position: null,
          reason: `Squared off at/after ${this.config.squareOffTimeIST} IST`
        };
      }
      return {
        action: 'SKIPPED',
        position: null,
        reason: `Past square-off time (${this.config.squareOffTimeIST} IST) with no open position`
      };
    }

    // 2. Ensure spot instrument token is resolved
    const spotToken = await this.ensureSpotToken();

    // 3. Fetch historical 5m candles with sufficient lookback for ATR(7) convergence
    const from = new Date(now.getTime() - this.config.lookbackDays * 24 * 60 * 60 * 1000);
    const interval = toKiteInterval(this.config.candleMinutes);
    const rawCandles = await this.broker.getHistoricalCandles(spotToken, interval, from, now);
    const closedCandles = filterClosedCandles(rawCandles, this.config.candleMinutes, now);

    if (closedCandles.length < this.config.supertrendPeriod) {
      throw new Error(
        `Not enough closed ${this.config.candleMinutes}m candles (${closedCandles.length}) for Supertrend(${this.config.supertrendPeriod}, ${this.config.supertrendMultiplier})`
      );
    }

    // 4. Calculate Supertrend (7, 3) and read the latest closed 5m candle
    const stSeries = calculateSupertrend(
      closedCandles,
      this.config.supertrendPeriod,
      this.config.supertrendMultiplier
    );
    const latest = stSeries[stSeries.length - 1];
    const candleMs = latest.date.getTime();

    if (this.lastProcessedCandleMs === candleMs) {
      return {
        action: 'HOLD',
        trend: latest.trend,
        targetOptionType: getOptionTypeToSell(latest.trend),
        latestCandle: latest,
        position: this.currentPosition,
        reason: `Candle ${formatKiteDateTimeIST(latest.date)} already processed`
      };
    }
    this.lastProcessedCandleMs = candleMs;

    const targetOptionType = getOptionTypeToSell(latest.trend);
    const prevTrend = this.lastTrend;
    this.lastTrend = latest.trend;

    logger.info('Evaluated closed candle Supertrend', {
      candleIST: formatKiteDateTimeIST(latest.date),
      close: latest.close,
      supertrend: Number(latest.supertrend.toFixed(2)),
      atr: Number(latest.atr.toFixed(2)),
      trend: latest.trend,
      targetOptionType
    });

    // 5. Decide action based on current position & trend
    if (this.currentPosition && this.currentPosition.instrumentType === targetOptionType) {
      return {
        action: 'HOLD',
        trend: latest.trend,
        targetOptionType,
        latestCandle: latest,
        position: this.currentPosition,
        reason: `Already short ${this.currentPosition.tradingsymbol} (${targetOptionType}) matching ${latest.trend} trend`
      };
    }

    if (!this.currentPosition && !this.config.enterOnStart && prevTrend === null) {
      return {
        action: 'SKIPPED',
        trend: latest.trend,
        targetOptionType,
        latestCandle: latest,
        position: null,
        reason: 'ENTER_ON_START=false: waiting for a fresh Supertrend flip'
      };
    }

    // 6. Square off opposite leg if currently open
    const hadPosition = this.currentPosition !== null;
    if (hadPosition) {
      await this.squareOffPosition(
        `Supertrend flipped to ${latest.trend}; exiting ${this.currentPosition!.tradingsymbol}`
      );
    }

    // 7. Fetch live spot price (fallback to closed candle close if LTP unavailable) and resolve ATM option
    const spotPrice = await this.getSpotPrice(latest.close);
    const derivativesInstruments = await this.broker.getInstruments(
      this.config.derivativesExchange
    );
    const contract = resolveAtmOptionContract({
      instruments: derivativesInstruments,
      derivativesExchange: this.config.derivativesExchange,
      underlying: this.config.underlying,
      optionType: targetOptionType,
      spotPrice,
      expiryOffset: this.config.expiryOffset,
      now
    });

    // 8. Sell ATM option
    const newPosition = await this.sellOption(contract);
    this.currentPosition = newPosition;

    return {
      action: hadPosition ? 'FLIPPED' : 'ENTERED',
      trend: latest.trend,
      targetOptionType,
      latestCandle: latest,
      spotPrice,
      position: newPosition,
      reason: `${hadPosition ? 'Flipped' : 'Entered'} short ${newPosition.tradingsymbol} (${targetOptionType}) at ATM strike ${contract.strike} for spot ${spotPrice}`
    };
  }

  private async ensureSpotToken(): Promise<string> {
    if (this.spotToken) return this.spotToken;
    const spotInstruments = await this.broker.getInstruments(this.config.spotExchange);
    this.spotToken = resolveSpotInstrumentToken(spotInstruments, this.config.spotTradingsymbol);
    logger.info('Resolved spot instrument token', {
      symbol: `${this.config.spotExchange}:${this.config.spotTradingsymbol}`,
      instrumentToken: this.spotToken
    });
    return this.spotToken;
  }

  private async getSpotPrice(fallbackClose: number): Promise<number> {
    const key = `${this.config.spotExchange}:${this.config.spotTradingsymbol}`;
    try {
      const ltpMap = await this.broker.getLTP([key]);
      const price = ltpMap[key]?.last_price;
      if (Number.isFinite(price) && price > 0) {
        return price;
      }
    } catch (err) {
      logger.warn('Failed to fetch spot LTP, falling back to latest closed candle close', {
        key,
        error: err instanceof Error ? err.message : String(err)
      });
    }
    return fallbackClose;
  }

  private async getOptionPrice(exchange: OptionContract['exchange'], tradingsymbol: string): Promise<number | undefined> {
    if (this.config.orderType !== 'LIMIT' && !this.config.dryRun) {
      return undefined;
    }
    const key = `${exchange}:${tradingsymbol}`;
    try {
      const ltpMap = await this.broker.getLTP([key]);
      const price = ltpMap[key]?.last_price;
      if (Number.isFinite(price) && price > 0) {
        return roundToTick(price);
      }
    } catch (err) {
      if (this.config.orderType === 'LIMIT') {
        throw new Error(
          `Cannot place LIMIT order for ${key} without LTP: ${err instanceof Error ? err.message : String(err)}`
        );
      }
    }
    return undefined;
  }

  private async sellOption(contract: OptionContract): Promise<OpenShortPosition> {
    const quantity = this.config.lots * contract.lotSize;
    const price = await this.getOptionPrice(contract.exchange, contract.tradingsymbol);

    const orderReq: PlaceOrderRequest = {
      exchange: contract.exchange,
      tradingsymbol: contract.tradingsymbol,
      transactionType: 'SELL',
      quantity,
      product: this.config.product,
      orderType: this.config.orderType,
      price,
      tag: this.config.orderTag
    };

    const orderId = await this.executeOrder(orderReq);

    return {
      tradingsymbol: contract.tradingsymbol,
      exchange: contract.exchange,
      instrumentType: contract.instrumentType,
      strike: contract.strike,
      quantity,
      product: this.config.product,
      entryPrice: price,
      orderId,
      openedAt: new Date()
    };
  }

  async squareOffPosition(reason: string): Promise<void> {
    if (!this.currentPosition) return;
    const pos = this.currentPosition;
    const price = await this.getOptionPrice(pos.exchange, pos.tradingsymbol);

    logger.info('Squaring off short option position', {
      reason,
      tradingsymbol: pos.tradingsymbol,
      quantity: pos.quantity
    });

    await this.executeOrder({
      exchange: pos.exchange,
      tradingsymbol: pos.tradingsymbol,
      transactionType: 'BUY',
      quantity: pos.quantity,
      product: pos.product,
      orderType: this.config.orderType,
      price,
      tag: this.config.orderTag
    });

    this.currentPosition = null;
  }

  private async executeOrder(req: PlaceOrderRequest): Promise<string> {
    if (this.config.dryRun) {
      const simId = `DRYRUN-${Date.now()}`;
      logger.info('[DRY RUN] Simulated order', { ...req, simulatedOrderId: simId });
      return simId;
    }

    const res = await this.broker.placeOrder(req);
    logger.info('Placed live order on Kite Connect', {
      orderId: res.order_id,
      ...req
    });
    return res.order_id;
  }
}
