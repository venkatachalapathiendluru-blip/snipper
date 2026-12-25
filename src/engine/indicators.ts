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

export interface RangeVolumeProfileResult {
  bins: Array<{
    priceLow: number;
    priceHigh: number;
    priceMid: number;
    volume: number;
    buyVolume: number;
    sellVolume: number;
    isPoc: boolean;
    isValueArea: boolean;
  }>;
  poc: number;
  vah: number;
  val: number;
  maxBinVolume: number;
  totalVolume: number;
  startIndex: number;
  endIndex: number;
  priceMin: number;
  priceMax: number;
}

/**
 * Fixed Range Volume Profile (FRVP) across any slice of candles [startIdx..endIdx].
 * Splits bar volume into estimated buy/sell pressure using close position inside bar range,
 * then finds POC and expands outward symmetrically to capture Value Area (default 70%).
 */
export function computeRangeVolumeProfile(
  candles: Candle[],
  startIdx: number,
  endIdx: number,
  numBins = 32,
  valueAreaPct = 70
): RangeVolumeProfileResult | null {
  if (candles.length === 0) return null;
  const from = Math.max(0, Math.min(candles.length - 1, Math.min(startIdx, endIdx)));
  const to = Math.max(from, Math.min(candles.length - 1, Math.max(startIdx, endIdx)));
  const slice = candles.slice(from, to + 1);
  if (slice.length === 0) return null;

  let priceMin = Infinity;
  let priceMax = -Infinity;
  for (const c of slice) {
    if (c.low < priceMin) priceMin = c.low;
    if (c.high > priceMax) priceMax = c.high;
  }
  if (!Number.isFinite(priceMin) || !Number.isFinite(priceMax) || priceMax <= priceMin) return null;

  const binCount = Math.max(10, Math.min(64, numBins));
  const step = (priceMax - priceMin) / binCount;
  const bins = Array.from({ length: binCount }, (_, idx) => ({
    priceLow: priceMin + idx * step,
    priceHigh: priceMin + (idx + 1) * step,
    priceMid: priceMin + (idx + 0.5) * step,
    volume: 0,
    buyVolume: 0,
    sellVolume: 0,
    isPoc: false,
    isValueArea: false,
  }));

  let totalVolume = 0;
  for (const c of slice) {
    const vol = Math.max(c.volume || 1, 1);
    const barRange = Math.max(0.01, c.high - c.low);
    const buyRatio = Math.max(0, Math.min(1, (c.close - c.low) / barRange));
    const sellRatio = 1 - buyRatio;
    const lowBin = Math.max(0, Math.min(binCount - 1, Math.floor((c.low - priceMin) / step)));
    const highBin = Math.max(lowBin, Math.min(binCount - 1, Math.floor((c.high - priceMin) / step)));
    const span = highBin - lowBin + 1;
    const share = vol / span;
    for (let b = lowBin; b <= highBin; b++) {
      bins[b].volume += share;
      bins[b].buyVolume += share * buyRatio;
      bins[b].sellVolume += share * sellRatio;
    }
    totalVolume += vol;
  }

  let pocIdx = 0;
  let maxBinVolume = 0;
  for (let i = 0; i < bins.length; i++) {
    if (bins[i].volume > maxBinVolume) {
      maxBinVolume = bins[i].volume;
      pocIdx = i;
    }
  }
  bins[pocIdx].isPoc = true;
  bins[pocIdx].isValueArea = true;

  const targetVol = totalVolume * (valueAreaPct / 100);
  let accVol = bins[pocIdx].volume;
  let lo = pocIdx;
  let hi = pocIdx;
  while (accVol < targetVol && (lo > 0 || hi < bins.length - 1)) {
    const downVol = lo > 0 ? bins[lo - 1].volume : -1;
    const upVol = hi < bins.length - 1 ? bins[hi + 1].volume : -1;
    if (upVol >= downVol && hi < bins.length - 1) {
      hi++;
      bins[hi].isValueArea = true;
      accVol += bins[hi].volume;
    } else if (lo > 0) {
      lo--;
      bins[lo].isValueArea = true;
      accVol += bins[lo].volume;
    } else {
      break;
    }
  }

  return {
    bins,
    poc: Number(bins[pocIdx].priceMid.toFixed(2)),
    vah: Number(bins[hi].priceHigh.toFixed(2)),
    val: Number(bins[lo].priceLow.toFixed(2)),
    maxBinVolume,
    totalVolume,
    startIndex: from,
    endIndex: to,
    priceMin,
    priceMax,
  };
}

/** Smooth EMA signal line over a nullable RSI series. */
export function computeRSISignal(rsiValues: Array<number | null>, period = 9): Array<number | null> {
  const result: Array<number | null> = new Array(rsiValues.length).fill(null);
  const k = 2 / (period + 1);
  let seedSum = 0;
  let seedCount = 0;
  let ema: number | null = null;
  for (let i = 0; i < rsiValues.length; i++) {
    const v = rsiValues[i];
    if (v === null) continue;
    if (ema === null) {
      seedSum += v;
      seedCount++;
      if (seedCount === period) {
        ema = seedSum / period;
        result[i] = Number(ema.toFixed(2));
      }
    } else {
      ema = v * k + ema * (1 - k);
      result[i] = Number(ema.toFixed(2));
    }
  }
  return result;
}

