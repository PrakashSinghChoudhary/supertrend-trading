import { loadConfig } from './config';
import { KiteBrokerClient } from './kite/broker';
import { SupertrendOptionSeller } from './strategy/algo';
import { logger } from './utils/logger';
import { getMsUntilNextCandleClose, isMarketOpenIST } from './utils/time';

function sleep(ms: number, signal: AbortSignal): Promise<void> {
  return new Promise((resolve) => {
    if (signal.aborted) {
      resolve();
      return;
    }
    const timer = setTimeout(() => {
      signal.removeEventListener('abort', onAbort);
      resolve();
    }, ms);
    const onAbort = () => {
      clearTimeout(timer);
      resolve();
    };
    signal.addEventListener('abort', onAbort, { once: true });
  });
}

async function main(): Promise<void> {
  const runOnce = process.argv.includes('--once');
  const ignoreMarketHours = process.argv.includes('--ignore-market-hours');
  const config = loadConfig();

  logger.info('Starting Supertrend (7, 3) ATM Option Seller', {
    underlying: config.underlying,
    spot: `${config.spotExchange}:${config.spotTradingsymbol}`,
    derivativesExchange: config.derivativesExchange,
    candleMinutes: config.candleMinutes,
    supertrend: `${config.supertrendPeriod},${config.supertrendMultiplier}`,
    lots: config.lots,
    product: config.product,
    orderType: config.orderType,
    tradingStartTimeIST: config.tradingStartTimeIST,
    squareOffTimeIST: config.squareOffTimeIST || 'DISABLED',
    dryRun: config.dryRun,
    runOnce
  });

  const broker = new KiteBrokerClient(config.apiKey, config.accessToken);
  const algo = new SupertrendOptionSeller(broker, config);
  await algo.syncOpenPositionFromBroker();

  const abortController = new AbortController();
  const handleShutdown = (sig: string) => {
    logger.info(`Received ${sig}, shutting down gracefully...`);
    abortController.abort();
  };
  process.on('SIGINT', () => handleShutdown('SIGINT'));
  process.on('SIGTERM', () => handleShutdown('SIGTERM'));

  if (runOnce) {
    const result = await algo.evaluateOnce(new Date());
    logger.info('Single evaluation completed', {
      action: result.action,
      trend: result.trend,
      targetOptionType: result.targetOptionType,
      spotPrice: result.spotPrice,
      position: result.position,
      reason: result.reason
    });
    return;
  }

  while (!abortController.signal.aborted) {
    const now = new Date();
    if (ignoreMarketHours || isMarketOpenIST(now, config.tradingStartTimeIST)) {
      try {
        const result = await algo.evaluateOnce(now);
        logger.info('Cycle result', {
          action: result.action,
          trend: result.trend,
          targetOptionType: result.targetOptionType,
          reason: result.reason
        });
      } catch (err) {
        logger.error('Error during evaluation cycle', {
          error: err instanceof Error ? err.message : String(err)
        });
      }
    } else {
      logger.info('Outside NSE/BSE regular market hours (09:15-15:30 IST); waiting...');
    }

    const delayMs = getMsUntilNextCandleClose(config.candleMinutes, 2, new Date());
    logger.info(`Sleeping ${(delayMs / 1000).toFixed(1)}s until next ${config.candleMinutes}m candle close`);
    await sleep(delayMs, abortController.signal);
  }
}

main().catch((err) => {
  logger.error('Fatal error', { error: err instanceof Error ? err.message : String(err) });
  process.exit(1);
});
