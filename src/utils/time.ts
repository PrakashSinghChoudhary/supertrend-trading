const IST_OFFSET_MS = 5.5 * 60 * 60 * 1000;

export interface ISTDateTimeParts {
  year: number;
  month: number;
  day: number;
  hour: number;
  minute: number;
  second: number;
  dayOfWeek: number; // 0 = Sun ... 6 = Sat
}

export function getISTParts(date: Date = new Date()): ISTDateTimeParts {
  const shifted = new Date(date.getTime() + IST_OFFSET_MS);
  return {
    year: shifted.getUTCFullYear(),
    month: shifted.getUTCMonth() + 1,
    day: shifted.getUTCDate(),
    hour: shifted.getUTCHours(),
    minute: shifted.getUTCMinutes(),
    second: shifted.getUTCSeconds(),
    dayOfWeek: shifted.getUTCDay()
  };
}

function pad2(n: number): string {
  return String(n).padStart(2, '0');
}

/** Formats a Date as 'YYYY-MM-DD HH:MM:SS' in IST for Kite Connect historical API. */
export function formatKiteDateTimeIST(date: Date): string {
  const p = getISTParts(date);
  return `${p.year}-${pad2(p.month)}-${pad2(p.day)} ${pad2(p.hour)}:${pad2(p.minute)}:${pad2(p.second)}`;
}

/** Formats a Date as 'YYYY-MM-DD' in IST. */
export function formatDateKeyIST(date: Date): string {
  const p = getISTParts(date);
  return `${p.year}-${pad2(p.month)}-${pad2(p.day)}`;
}

/** Parses 'HH:MM' into minutes since midnight. Returns null if empty/invalid. */
export function parseHHMM(hhmm: string): number | null {
  if (!hhmm) return null;
  const match = /^(\d{1,2}):(\d{2})$/.exec(hhmm.trim());
  if (!match) return null;
  const hours = Number(match[1]);
  const minutes = Number(match[2]);
  if (hours < 0 || hours > 23 || minutes < 0 || minutes > 59) return null;
  return hours * 60 + minutes;
}

/**
 * Checks if NSE/BSE cash & F&O regular market session is currently open (Mon-Fri, startTimeIST - 15:30 IST).
 */
export function isMarketOpenIST(
  now: Date = new Date(),
  startTimeIST = '09:15'
): boolean {
  const p = getISTParts(now);
  if (p.dayOfWeek === 0 || p.dayOfWeek === 6) return false;
  const minutesSinceMidnight = p.hour * 60 + p.minute;
  const startMinutes = parseHHMM(startTimeIST) ?? 9 * 60 + 15;
  return minutesSinceMidnight >= startMinutes && minutesSinceMidnight <= 15 * 60 + 30;
}

/**
 * Checks if current IST time is in the opening candle window (09:15 to 09:15 + candleMinutes),
 * before today's first candle has closed (e.g., 09:15-09:19:59 IST for 5m candles).
 */
export function isOpeningCandleWindowIST(
  candleMinutes: number,
  now: Date = new Date()
): boolean {
  const p = getISTParts(now);
  if (p.dayOfWeek === 0 || p.dayOfWeek === 6) return false;
  const minutesSinceMidnight = p.hour * 60 + p.minute;
  const marketOpen = 9 * 60 + 15;
  return minutesSinceMidnight >= marketOpen && minutesSinceMidnight < marketOpen + candleMinutes;
}

/**
 * Checks if current IST time is at or past the configured square-off time (e.g. '15:20').
 */
export function isPastSquareOffTimeIST(squareOffHHMM: string, now: Date = new Date()): boolean {
  const targetMinutes = parseHHMM(squareOffHHMM);
  if (targetMinutes === null) return false;
  const p = getISTParts(now);
  const currentMinutes = p.hour * 60 + p.minute;
  return currentMinutes >= targetMinutes;
}

/**
 * Returns milliseconds until `bufferSeconds` after the next candle boundary (e.g., every 5 minutes in IST).
 */
export function getMsUntilNextCandleClose(
  candleMinutes: number,
  bufferSeconds = 2,
  now: Date = new Date()
): number {
  const intervalMs = candleMinutes * 60 * 1000;
  const bufferMs = bufferSeconds * 1000;
  // Align relative to IST midnight (IST offset is an exact multiple of 30 minutes, so 5m boundaries match UTC+30m)
  const istMs = now.getTime() + IST_OFFSET_MS;
  const remainder = istMs % intervalMs;
  const msToNextBoundary = intervalMs - remainder;
  return msToNextBoundary + bufferMs;
}
