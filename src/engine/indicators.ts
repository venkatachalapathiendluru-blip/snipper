import type { Candle } from '../types/trading';

export function computeEMA(values: number[], period: number): Array<number | null> {
  const result: Array<number | null> = new Array(values.length).fill(null);
  if (values.length < period || period <= 0) return result;

  let sum = 0;
  for (let i = 0; i < period; i++) {
    sum += values[i];
  }
  let ema = sum / period;
  result[period - 1] = Number(ema.toFixed(2));

  const k = 2 / (period + 1);
  for (let i = period; i < values.length; i++) {
    ema = values[i] * k + ema * (1 - k);
    result[i] = Number(ema.toFixed(2));
  }
  return result;
}

export function computeSMA(values: number[], period: number): Array<number | null> {
  const result: Array<number | null> = new Array(values.length).fill(null);
  if (values.length < period || period <= 0) return result;

  let runningSum = 0;
  for (let i = 0; i < values.length; i++) {
    runningSum += values[i];
    if (i >= period) {
      runningSum -= values[i - period];
    }
    if (i >= period - 1) {
      result[i] = runningSum / period;
    }
  }
  return result;
}

export function computeATR(candles: Candle[], period = 14): Array<number | null> {
  const result: Array<number | null> = new Array(candles.length).fill(null);
  if (candles.length < period + 1) return result;

  const tr: number[] = [candles[0].high - candles[0].low];
  for (let i = 1; i < candles.length; i++) {
    const prevClose = candles[i - 1].close;
    const highLow = candles[i].high - candles[i].low;
    const highPrev = Math.abs(candles[i].high - prevClose);
    const lowPrev = Math.abs(candles[i].low - prevClose);
    tr.push(Math.max(highLow, highPrev, lowPrev));
  }

  let atrSum = 0;
  for (let i = 1; i <= period; i++) {
    atrSum += tr[i];
  }
  let atr = atrSum / period;
  result[period] = Number(atr.toFixed(2));

  for (let i = period + 1; i < candles.length; i++) {
    atr = (atr * (period - 1) + tr[i]) / period;
    result[i] = Number(atr.toFixed(2));
  }
  return result;
}

export function computeRSI(closes: number[], period = 14): Array<number | null> {
  const result: Array<number | null> = new Array(closes.length).fill(null);
  if (closes.length <= period) return result;

  let gains = 0;
  let losses = 0;
  for (let i = 1; i <= period; i++) {
    const diff = closes[i] - closes[i - 1];
    if (diff >= 0) gains += diff;
    else losses -= diff;
  }
  let avgGain = gains / period;
  let avgLoss = losses / period;
  result[period] = avgLoss === 0 ? 100 : Number((100 - 100 / (1 + avgGain / avgLoss)).toFixed(2));

  for (let i = period + 1; i < closes.length; i++) {
    const diff = closes[i] - closes[i - 1];
    const gain = diff >= 0 ? diff : 0;
    const loss = diff < 0 ? -diff : 0;
    avgGain = (avgGain * (period - 1) + gain) / period;
    avgLoss = (avgLoss * (period - 1) + loss) / period;
    result[i] = avgLoss === 0 ? 100 : Number((100 - 100 / (1 + avgGain / avgLoss)).toFixed(2));
  }
  return result;
}

/** Converts UTC unix seconds into YYYY-MM-DD in IST (+05:30) */
export function getIstDateKey(unixSeconds: number): string {
  const istMs = (unixSeconds + 5.5 * 3600) * 1000;
  const d = new Date(istMs);
  const y = d.getUTCFullYear();
  const m = String(d.getUTCMonth() + 1).padStart(2, '0');
  const day = String(d.getUTCDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

/** Returns minutes since 09:15 IST (0 at NSE cash open, 375 at close) */
export function getIstMinutesFromOpen(unixSeconds: number): number {
  const istMs = (unixSeconds + 5.5 * 3600) * 1000;
  const d = new Date(istMs);
  const totalMinutes = d.getUTCHours() * 60 + d.getUTCMinutes();
  return totalMinutes - (9 * 60 + 15);
}

export function formatIstDateTime(unixSeconds: number, includeTime = true): string {
  const istMs = (unixSeconds + 5.5 * 3600) * 1000;
  const d = new Date(istMs);
  const months = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
  const day = String(d.getUTCDate()).padStart(2, '0');
  const month = months[d.getUTCMonth()];
  if (!includeTime) {
    return `${day} ${month} ${d.getUTCFullYear()}`;
  }
  const hh = String(d.getUTCHours()).padStart(2, '0');
  const mm = String(d.getUTCMinutes()).padStart(2, '0');
  return `${day} ${month} ${hh}:${mm}`;
}

export function formatInr(amount: number, decimals = 0): string {
  const abs = Math.abs(amount);
  const formatted = abs.toLocaleString('en-IN', {
    minimumFractionDigits: decimals,
    maximumFractionDigits: decimals,
  });
  return `${amount < 0 ? '-' : ''}₹${formatted}`;
}

export function formatPrice(price: number): string {
  return price.toLocaleString('en-IN', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  });
}

/**
 * Session-anchored VWAP resetting each IST trading day for intraday charts.
 * Falls back to cumulative rolling VWAP on daily charts.
 */
export function computeSessionVWAP(candles: Candle[], isDaily: boolean): number[] {
  const vwap: number[] = [];
  let cumPV = 0;
  let cumVol = 0;
  let lastSession = '';

  for (let i = 0; i < candles.length; i++) {
    const c = candles[i];
    const sessionKey = getIstDateKey(c.time);
    if (!isDaily && sessionKey !== lastSession) {
      cumPV = 0;
      cumVol = 0;
      lastSession = sessionKey;
    }
    const typical = (c.high + c.low + c.close) / 3;
    const vol = Math.max(c.volume, 1);
    cumPV += typical * vol;
    cumVol += vol;
    vwap.push(Number((cumPV / cumVol).toFixed(2)));
  }
  return vwap;
}

/**
 * Extracts the last N distinct IST trading sessions with exact High, Low,
 * Open, Close, Range, and human-friendly labels ("Today", "Yesterday", "22 Dec").
 */
export function computeLastNDaysLevels(
  candles: Candle[],
  count = 5
): Array<{
  dateKey: string;
  label: string;
  shortLabel: string;
  rank: number;
  high: number;
  low: number;
  open: number;
  close: number;
  rangePts: number;
  bias: 'bullish' | 'bearish';
  startIndex: number;
  endIndex: number;
  highTime: number;
  lowTime: number;
}> {
  if (candles.length === 0) return [];

  const groups = new Map<
    string,
    {
      high: number;
      low: number;
      open: number;
      close: number;
      startIndex: number;
      endIndex: number;
      highTime: number;
      lowTime: number;
    }
  >();

  for (let i = 0; i < candles.length; i++) {
    const c = candles[i];
    const key = getIstDateKey(c.time);
    const existing = groups.get(key);
    if (!existing) {
      groups.set(key, {
        high: c.high,
        low: c.low,
        open: c.open,
        close: c.close,
        startIndex: i,
        endIndex: i,
        highTime: c.time,
        lowTime: c.time,
      });
    } else {
      if (c.high > existing.high) {
        existing.high = c.high;
        existing.highTime = c.time;
      }
      if (c.low < existing.low) {
        existing.low = c.low;
        existing.lowTime = c.time;
      }
      existing.close = c.close;
      existing.endIndex = i;
    }
  }

  const months = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
  const keys = Array.from(groups.keys()).sort().slice(-count).reverse();

  return keys.map((dateKey, idx) => {
    const g = groups.get(dateKey)!;
    const [, mm, dd] = dateKey.split('-');
    const niceDate = `${Number(dd)} ${months[Number(mm) - 1]}`;
    const label = idx === 0 ? `Today (${niceDate})` : idx === 1 ? `Prev Day (${niceDate})` : niceDate;
    const shortLabel = idx === 0 ? 'Today' : idx === 1 ? 'Prev Day' : niceDate;

    return {
      dateKey,
      label,
      shortLabel,
      rank: idx + 1,
      high: Number(g.high.toFixed(2)),
      low: Number(g.low.toFixed(2)),
      open: Number(g.open.toFixed(2)),
      close: Number(g.close.toFixed(2)),
      rangePts: Number((g.high - g.low).toFixed(2)),
      bias: g.close >= g.open ? 'bullish' : 'bearish',
      startIndex: g.startIndex,
      endIndex: g.endIndex,
      highTime: g.highTime,
      lowTime: g.lowTime,
    };
  });
}
