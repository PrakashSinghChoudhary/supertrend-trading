import type { Exchanges, Instrument } from 'kiteconnect';
import type { OptionContract, OptionType } from '../types';
import { formatDateKeyIST } from '../utils/time';

/**
 * Resolves the underlying spot instrument token from the exchange instruments list.
 */
export function resolveSpotInstrumentToken(
  instruments: Instrument[],
  spotTradingsymbol: string
): string {
  const target = spotTradingsymbol.trim().toUpperCase();
  const match = instruments.find(
    (inst) => (inst.tradingsymbol ?? '').trim().toUpperCase() === target
  );
  if (!match) {
    throw new Error(`Spot instrument "${spotTradingsymbol}" not found in exchange instruments list.`);
  }
  return String(match.instrument_token);
}

/**
 * Resolves the nearest-expiry (or offset-expiry) ATM option contract for the given spot price.
 */
export function resolveAtmOptionContract(params: {
  instruments: Instrument[];
  derivativesExchange: Exchanges;
  underlying: string;
  optionType: OptionType;
  spotPrice: number;
  expiryOffset?: number;
  now?: Date;
}): OptionContract {
  const {
    instruments,
    derivativesExchange,
    underlying,
    optionType,
    spotPrice,
    expiryOffset = 0,
    now = new Date()
  } = params;

  if (!Number.isFinite(spotPrice) || spotPrice <= 0) {
    throw new Error(`Invalid spotPrice for ATM resolution: ${spotPrice}`);
  }

  const targetName = underlying.trim().toUpperCase();
  const todayKey = formatDateKeyIST(now);

  const candidates = instruments
    .filter((inst) => {
      if (inst.exchange !== derivativesExchange) return false;
      if ((inst.name ?? '').trim().toUpperCase() !== targetName) return false;
      if (inst.instrument_type !== optionType) return false;
      if (!inst.expiry) return false;
      const expiryDate = new Date(inst.expiry);
      if (Number.isNaN(expiryDate.getTime())) return false;
      return formatDateKeyIST(expiryDate) >= todayKey;
    })
    .map((inst) => {
      const expiryDate = new Date(inst.expiry);
      return {
        instrumentToken: String(inst.instrument_token),
        tradingsymbol: inst.tradingsymbol,
        exchange: inst.exchange,
        name: inst.name,
        expiry: expiryDate,
        expiryKey: formatDateKeyIST(expiryDate),
        strike: Number(inst.strike),
        lotSize: Number(inst.lot_size),
        instrumentType: inst.instrument_type as OptionType
      };
    })
    .filter((c) => Number.isFinite(c.strike) && c.strike > 0 && Number.isFinite(c.lotSize) && c.lotSize > 0);

  if (candidates.length === 0) {
    throw new Error(
      `No active ${optionType} option contracts found for "${targetName}" on ${derivativesExchange}`
    );
  }

  const uniqueExpiries = Array.from(new Set(candidates.map((c) => c.expiryKey))).sort();
  if (expiryOffset >= uniqueExpiries.length) {
    throw new Error(
      `Requested expiryOffset=${expiryOffset}, but only ${uniqueExpiries.length} active expiries exist for ${targetName}`
    );
  }

  const chosenExpiryKey = uniqueExpiries[expiryOffset];
  const chain = candidates.filter((c) => c.expiryKey === chosenExpiryKey);

  // Pick strike closest to spotPrice; break exact ties deterministically by lower strike
  let best = chain[0];
  let bestDiff = Math.abs(best.strike - spotPrice);

  for (let i = 1; i < chain.length; i++) {
    const candidate = chain[i];
    const diff = Math.abs(candidate.strike - spotPrice);
    if (diff < bestDiff || (diff === bestDiff && candidate.strike < best.strike)) {
      best = candidate;
      bestDiff = diff;
    }
  }

  return {
    instrumentToken: best.instrumentToken,
    tradingsymbol: best.tradingsymbol,
    exchange: best.exchange,
    name: best.name,
    expiry: best.expiry,
    strike: best.strike,
    lotSize: best.lotSize,
    instrumentType: best.instrumentType
  };
}
