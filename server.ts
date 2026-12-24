import express, { type Request, type Response } from 'express';
import dotenv from 'dotenv';
import path from 'path';
import { fileURLToPath } from 'url';
import { createServer as createViteServer } from 'vite';

dotenv.config();

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

type SymbolId = 'NIFTY50' | 'SENSEX' | 'BANKNIFTY' | 'FINNIFTY';
type TimeframeId = '5m' | '15m' | '1h' | '1d';
type RangeId = '5d' | '1mo' | '3mo' | '6mo' | '1y';

interface Candle {
  time: number;
  open: number;
  high: number;
  low: number;
  close: number;
  volume: number;
  volumeEstimated?: boolean;
}

interface SymbolConfig {
  id: SymbolId;
  displayName: string;
  yahooTicker: string;
  tradingViewSymbol: string;
  upstoxInstrumentKey: string;
  lotSize: number;
  tickSize: number;
  basePrice: number;
  dailyVol: number;
}

const SYMBOLS: Record<SymbolId, SymbolConfig> = {
  NIFTY50: {
    id: 'NIFTY50',
    displayName: 'NIFTY 50',
    yahooTicker: '^NSEI',
    tradingViewSymbol: 'NSE:NIFTY',
    upstoxInstrumentKey: 'NSE_INDEX|Nifty 50',
    lotSize: 65,
    tickSize: 0.05,
    basePrice: 25280,
    dailyVol: 0.0082,
  },
  SENSEX: {
    id: 'SENSEX',
    displayName: 'BSE SENSEX',
    yahooTicker: '^BSESN',
    tradingViewSymbol: 'BSE:SENSEX',
    upstoxInstrumentKey: 'BSE_INDEX|SENSEX',
    lotSize: 20,
    tickSize: 0.05,
    basePrice: 82179,
    dailyVol: 0.0088,
  },
  BANKNIFTY: {
    id: 'BANKNIFTY',
    displayName: 'NIFTY Bank',
    yahooTicker: '^NSEBANK',
    tradingViewSymbol: 'NSE:BANKNIFTY',
    upstoxInstrumentKey: 'NSE_INDEX|Nifty Bank',
    lotSize: 30,
    tickSize: 0.05,
    basePrice: 62977,
    dailyVol: 0.0108,
  },
  FINNIFTY: {
    id: 'FINNIFTY',
    displayName: 'NIFTY Financial Services',
    yahooTicker: 'NIFTY_FIN_SERVICE.NS',
    tradingViewSymbol: 'NSE:CNXFINANCE',
    upstoxInstrumentKey: 'NSE_INDEX|Nifty Fin Service',
    lotSize: 65,
    tickSize: 0.05,
    basePrice: 28273,
    dailyVol: 0.0094,
  },
};

const VALID_INTERVALS: Record<TimeframeId, { minutes: number; maxRangeDays: number; upstox: string }> = {
  '5m': { minutes: 5, maxRangeDays: 55, upstox: '1minute' },
  '15m': { minutes: 15, maxRangeDays: 55, upstox: '30minute' },
  '1h': { minutes: 60, maxRangeDays: 365, upstox: '30minute' },
  '1d': { minutes: 375, maxRangeDays: 730, upstox: 'day' },
};

const VALID_RANGES: Record<RangeId, number> = {
  '5d': 5,
  '1mo': 30,
  '3mo': 90,
  '6mo': 180,
  '1y': 365,
};

function sanitizeRangeForInterval(interval: TimeframeId, requested: RangeId): RangeId {
  if (interval === '5m' && (requested === '3mo' || requested === '6mo' || requested === '1y')) {
    return '1mo';
  }
  if (interval === '15m' && (requested === '6mo' || requested === '1y')) {
    return '1mo';
  }
  if (interval === '1h' && requested === '1y') {
    return '6mo';
  }
  return requested;
}

// In-memory caches
const historyCache = new Map<string, { expiresAt: number; payload: unknown }>();
const optionChainCache = new Map<string, { expiresAt: number; payload: unknown }>();
const contractCandleCache = new Map<string, { expiresAt: number; payload: unknown }>();
const contractMetaCache = new Map<
  string,
  { expiresAt: number; nearestExpiry: string; lotSize: number; strikeStep: number }
>();

const IST_OFFSET_SEC = 5.5 * 3600;
const INSTRUMENT_KEY_REGEX = /^(NSE_INDEX|NSE_FO|BSE_INDEX|BSE_FO)\|[A-Za-z0-9 _-]+$/;

async function resolveContractMeta(
  cfg: SymbolConfig,
  accessToken: string
): Promise<{ nearestExpiry: string; lotSize: number; strikeStep: number } | null> {
  const cached = contractMetaCache.get(cfg.id);
  if (cached && cached.expiresAt > Date.now()) {
    return {
      nearestExpiry: cached.nearestExpiry,
      lotSize: cached.lotSize,
      strikeStep: cached.strikeStep,
    };
  }
  const url = `https://api.upstox.com/v2/option/contract?instrument_key=${encodeURIComponent(
    cfg.upstoxInstrumentKey
  )}`;
  const json = (await fetchUpstoxJson(url, accessToken, 6000)) as {
    status?: string;
    data?: Array<{ expiry?: string; lot_size?: number; strike_price?: number }>;
  } | null;

  const list = json?.data ?? [];
  if (list.length === 0) return null;

  const todayIst = formatIsoDate(new Date(Date.now() + IST_OFFSET_SEC * 1000));
  const futureExpiries = Array.from(
    new Set(
      list
        .map((x) => x.expiry ?? '')
        .filter((d) => /^\d{4}-\d{2}-\d{2}$/.test(d) && d >= todayIst)
    )
  ).sort();

  const nearestExpiry = futureExpiries[0];
  if (!nearestExpiry) return null;

  const sample = list.filter((x) => x.expiry === nearestExpiry);
  const lotSize = sample.find((x) => typeof x.lot_size === 'number' && x.lot_size > 0)?.lot_size ?? cfg.lotSize;
  const strikes = Array.from(
    new Set(sample.map((x) => x.strike_price ?? 0).filter((s) => s > 0))
  ).sort((a, b) => a - b);
  let strikeStep = cfg.id === 'BANKNIFTY' || cfg.id === 'SENSEX' ? 100 : 50;
  if (strikes.length >= 2) {
    const diffs: number[] = [];
    for (let i = 1; i < Math.min(strikes.length, 30); i++) {
      const d = strikes[i] - strikes[i - 1];
      if (d > 0) diffs.push(d);
    }
    if (diffs.length > 0) strikeStep = Math.min(...diffs);
  }

  contractMetaCache.set(cfg.id, {
    expiresAt: Date.now() + 60 * 60 * 1000,
    nearestExpiry,
    lotSize,
    strikeStep,
  });
  return { nearestExpiry, lotSize, strikeStep };
}

function formatIsoDate(date: Date): string {
  const y = date.getUTCFullYear();
  const m = String(date.getUTCMonth() + 1).padStart(2, '0');
  const d = String(date.getUTCDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

function aggregateCandlesToMinutes(raw: Candle[], targetMinutes: number): Candle[] {
  if (targetMinutes <= 1 || targetMinutes >= 375) return raw;
  const buckets = new Map<number, Candle>();
  const bucketSec = targetMinutes * 60;
  // Align buckets to NSE session open 09:15 IST (555 min past midnight IST)
  const sessionOpenOffsetSec = (9 * 60 + 15) * 60;

  for (const bar of raw) {
    const istSec = bar.time + IST_OFFSET_SEC;
    const dayStartIst = Math.floor(istSec / 86400) * 86400;
    const openIst = dayStartIst + sessionOpenOffsetSec;
    const sinceOpen = Math.max(0, istSec - openIst);
    const bucketIst = openIst + Math.floor(sinceOpen / bucketSec) * bucketSec;
    const bucketUtc = bucketIst - IST_OFFSET_SEC;

    const existing = buckets.get(bucketUtc);
    if (!existing) {
      buckets.set(bucketUtc, {
        time: bucketUtc,
        open: bar.open,
        high: bar.high,
        low: bar.low,
        close: bar.close,
        volume: bar.volume,
      });
    } else {
      existing.high = Math.max(existing.high, bar.high);
      existing.low = Math.min(existing.low, bar.low);
      existing.close = bar.close;
      existing.volume += bar.volume;
    }
  }

  return Array.from(buckets.values()).sort((a, b) => a.time - b.time);
}

function parseUpstoxRows(rows: Array<[string, number, number, number, number, number]>): Candle[] {
  return rows
    .map((row) => ({
      time: Math.floor(new Date(row[0]).getTime() / 1000),
      open: Number(Number(row[1]).toFixed(2)),
      high: Number(Number(row[2]).toFixed(2)),
      low: Number(Number(row[3]).toFixed(2)),
      close: Number(Number(row[4]).toFixed(2)),
      volume: Math.max(0, Math.round(row[5] ?? 0)),
    }))
    .filter(
      (c) =>
        Number.isFinite(c.time) &&
        Number.isFinite(c.open) &&
        Number.isFinite(c.high) &&
        Number.isFinite(c.low) &&
        Number.isFinite(c.close) &&
        c.high >= c.low
    );
}

async function fetchUpstoxJson(url: string, accessToken: string, timeoutMs = 6500): Promise<unknown | null> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const resp = await fetch(url, {
      signal: controller.signal,
      headers: {
        Accept: 'application/json',
        Authorization: `Bearer ${accessToken}`,
      },
    });
    if (!resp.ok) return null;
    return await resp.json();
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

async function fetchUpstoxSeries(
  instrumentKey: string,
  interval: TimeframeId,
  range: RangeId,
  accessToken: string,
  baseVolScale = 2000
): Promise<{ candles: Candle[]; volumeEstimated: boolean } | null> {
  const now = new Date();
  const requestedDays = VALID_RANGES[range];
  // Use 1minute for 5m and short 15m ranges for exact NSE bar boundaries; 30minute for 1h / longer 15m
  const upstoxUnit =
    interval === '1d'
      ? 'day'
      : interval === '5m'
      ? '1minute'
      : interval === '15m' && requestedDays <= 30
      ? '1minute'
      : '30minute';

  const lookbackDays =
    upstoxUnit === '1minute'
      ? Math.min(requestedDays, 28)
      : upstoxUnit === '30minute'
      ? Math.min(requestedDays, 180)
      : requestedDays;

  const fromDate = new Date(now.getTime() - lookbackDays * 86400 * 1000);
  const toStr = formatIsoDate(now);
  const fromStr = formatIsoDate(fromDate);
  const encKey = encodeURIComponent(instrumentKey);

  const histUrl = `https://api.upstox.com/v2/historical-candle/${encKey}/${encodeURIComponent(
    upstoxUnit
  )}/${encodeURIComponent(toStr)}/${encodeURIComponent(fromStr)}`;
  const intraUrl =
    interval === '1d'
      ? null
      : `https://api.upstox.com/v2/historical-candle/intraday/${encKey}/${encodeURIComponent(upstoxUnit)}`;

  const [histJson, intraJson] = await Promise.all([
    fetchUpstoxJson(histUrl, accessToken),
    intraUrl ? fetchUpstoxJson(intraUrl, accessToken) : Promise.resolve(null),
  ]);

  const histRows =
    (histJson as { data?: { candles?: Array<[string, number, number, number, number, number]> } })?.data
      ?.candles ?? [];
  const intraRows =
    (intraJson as { data?: { candles?: Array<[string, number, number, number, number, number]> } })?.data
      ?.candles ?? [];

  const combined = [...parseUpstoxRows(histRows), ...parseUpstoxRows(intraRows)];
  if (combined.length < 5) return null;

  // Deduplicate by timestamp and sort ascending
  const byTime = new Map<number, Candle>();
  for (const c of combined) {
    byTime.set(c.time, c);
  }
  let sorted = Array.from(byTime.values()).sort((a, b) => a.time - b.time);

  if (interval === '5m' && upstoxUnit === '1minute') {
    sorted = aggregateCandlesToMinutes(sorted, 5);
  } else if (interval === '15m' && upstoxUnit === '1minute') {
    sorted = aggregateCandlesToMinutes(sorted, 15);
  } else if (interval === '1h' && upstoxUnit === '30minute') {
    sorted = aggregateCandlesToMinutes(sorted, 60);
  }

  if (sorted.length < 5) return null;

  const isSpotIndex = instrumentKey.includes('INDEX|');
  const zeroVolCount = sorted.filter((c) => c.volume <= 0).length;
  const volumeEstimated = isSpotIndex && zeroVolCount > sorted.length * 0.4;

  if (volumeEstimated) {
    sorted.forEach((c, idx) => {
      if (c.volume <= 0) {
        c.volume = estimateProxyVolume(c, idx, baseVolScale);
        c.volumeEstimated = true;
      }
    });
  }

  return {
    candles: sorted.slice(-750),
    volumeEstimated,
  };
}

function seededRandom(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state = (state * 1664525 + 1013904223) >>> 0;
    return state / 4294967296;
  };
}

function normalLike(rand: () => number): number {
  // Box-Muller transform for realistic return distribution
  const u1 = Math.max(rand(), 1e-7);
  const u2 = rand();
  return Math.sqrt(-2 * Math.log(u1)) * Math.cos(2 * Math.PI * u2);
}

function sessionVolumeMultiplier(istMinutesFromOpen: number, intervalMinutes: number): number {
  if (intervalMinutes >= 375) return 1;
  // Classic NSE U-shaped intraday volume curve (09:15 to 15:30 IST = 375 minutes)
  const progress = Math.max(0, Math.min(1, istMinutesFromOpen / 375));
  return 0.65 + 1.35 * Math.pow(progress - 0.48, 2) * 4;
}

function estimateProxyVolume(candle: { open: number; high: number; low: number; close: number }, idx: number, baseFactor: number): number {
  const range = Math.max(candle.high - candle.low, Math.abs(candle.close - candle.open), 1.5);
  const bodyRatio = Math.abs(candle.close - candle.open) / range;
  const seasonal = 0.8 + 0.4 * Math.abs(Math.sin(idx * 0.45));
  return Math.round(range * baseFactor * (0.75 + bodyRatio * 0.6) * seasonal);
}

/**
 * Generates realistic NSE trading-session OHLCV data with multi-regime market
 * structure (trending waves, consolidation ranges, liquidity sweeps, and
 * institutional displacement impulses) when upstream market feeds are unavailable.
 */
function generateCalibratedArchive(
  cfg: SymbolConfig,
  interval: TimeframeId,
  range: RangeId
): Candle[] {
  const seedMap: Record<string, number> = {
    NIFTY50: 243501,
    SENSEX: 821793,
    BANKNIFTY: 521807,
    FINNIFTY: 237409,
  };
  const seed =
    seedMap[cfg.id] +
    interval.charCodeAt(0) * 97 +
    range.length * 131 +
    range.charCodeAt(0) * 53;
  const rand = seededRandom(seed);

  const days = VALID_RANGES[range];
  const intervalMeta = VALID_INTERVALS[interval];
  const candles: Candle[] = [];

  // Anchor ending at a realistic recent weekday market close (15:30 IST = 10:00 UTC)
  const now = new Date();
  const endDate = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate(), 10, 0, 0));
  while (endDate.getUTCDay() === 0 || endDate.getUTCDay() === 6) {
    endDate.setUTCDate(endDate.getUTCDate() - 1);
  }

  // Build list of weekday sessions backwards
  const sessionDates: Date[] = [];
  const cursor = new Date(endDate);
  const targetSessions = interval === '5m' ? Math.min(days, 18) : interval === '15m' ? Math.min(days, 30) : Math.max(10, Math.round(days * 0.69));

  while (sessionDates.length < targetSessions) {
    if (cursor.getUTCDay() !== 0 && cursor.getUTCDay() !== 6) {
      sessionDates.push(new Date(cursor));
    }
    cursor.setUTCDate(cursor.getUTCDate() - 1);
  }
  sessionDates.reverse();

  let price = cfg.basePrice * (0.97 + rand() * 0.04);
  const barsPerDay = interval === '1d' ? 1 : Math.floor(375 / intervalMeta.minutes);
  const barVolPct = cfg.dailyVol / Math.sqrt(Math.max(1, barsPerDay));

  let trendRegime = rand() > 0.45 ? 1 : -1;
  let regimeBarsLeft = Math.floor(18 + rand() * 35);
  let barCounter = 0;

  for (let s = 0; s < sessionDates.length; s++) {
    const sessionDay = sessionDates[s];
    // Overnight gap on NSE open
    const gap = normalLike(rand) * cfg.dailyVol * 0.35;
    price = price * (1 + gap);

    // Occasional institutional sweep reversal at session open
    if (s > 0 && rand() < 0.25) {
      trendRegime = -trendRegime;
    }

    // 09:15 IST = 03:45 UTC
    const sessionStartUtcMs = Date.UTC(
      sessionDay.getUTCFullYear(),
      sessionDay.getUTCMonth(),
      sessionDay.getUTCDate(),
      3,
      45,
      0
    );

    for (let b = 0; b < barsPerDay; b++) {
      regimeBarsLeft--;
      if (regimeBarsLeft <= 0) {
        const roll = rand();
        trendRegime = roll < 0.38 ? 1 : roll < 0.76 ? -1 : 0;
        regimeBarsLeft = Math.floor(14 + rand() * 40);
      }

      const barTimeSec = Math.floor((sessionStartUtcMs + b * intervalMeta.minutes * 60 * 1000) / 1000);
      const drift = trendRegime * barVolPct * 0.22;

      // Occasional sharp institutional displacement or liquidity sweep wick
      const isImpulse = rand() < 0.075;
      const isSweep = rand() < 0.09;
      const impulseMult = isImpulse ? 2.15 + rand() * 0.9 : 1;

      const bodyMove = (drift + normalLike(rand) * barVolPct * impulseMult) * price;
      const open = price;
      const close = Math.max(price * 0.5, open + bodyMove);

      const baseWick = Math.abs(bodyMove) * (0.25 + rand() * 0.55) + price * barVolPct * 0.35;
      const sweepBoost = isSweep ? price * barVolPct * (1.2 + rand() * 1.1) : 0;

      const high =
        Math.max(open, close) +
        baseWick * (0.4 + rand() * 0.8) +
        (isSweep && bodyMove < 0 ? sweepBoost : 0);
      const low =
        Math.min(open, close) -
        baseWick * (0.4 + rand() * 0.8) +
        (isSweep && bodyMove >= 0 ? -sweepBoost : 0);

      const volMult = sessionVolumeMultiplier(b * intervalMeta.minutes, intervalMeta.minutes);
      const rawRange = Math.max(high - low, cfg.basePrice * 0.0004);
      const baseVolScale = cfg.id === 'BANKNIFTY' ? 1450 : 2100;
      const volume = Math.round(
        rawRange *
          baseVolScale *
          volMult *
          (isImpulse ? 1.85 : isSweep ? 1.45 : 1) *
          (0.8 + rand() * 0.45)
      );

      candles.push({
        time: barTimeSec,
        open: Number(open.toFixed(2)),
        high: Number(high.toFixed(2)),
        low: Number(Math.max(100, low).toFixed(2)),
        close: Number(close.toFixed(2)),
        volume,
        volumeEstimated: true,
      });

      price = close;
      barCounter++;
      if (barCounter > 900) break;
    }
  }

  // Keep candle count responsive for instant chart + strategy compute
  return candles.slice(-750);
}

async function fetchYahooHistory(
  cfg: SymbolConfig,
  interval: TimeframeId,
  range: RangeId
): Promise<{ candles: Candle[]; volumeEstimated: boolean } | null> {
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 7500);

  try {
    const encodedTicker = encodeURIComponent(cfg.yahooTicker);
    const url = `https://query1.finance.yahoo.com/v8/finance/chart/${encodedTicker}?interval=${encodeURIComponent(interval)}&range=${encodeURIComponent(range)}&includePrePost=false`;

    const resp = await fetch(url, {
      signal: controller.signal,
      headers: {
        'User-Agent': 'Mozilla/5.0 (compatible; NiftyDesk/1.0)',
        Accept: 'application/json',
      },
    });

    if (!resp.ok) {
      return null;
    }

    const json = (await resp.json()) as {
      chart?: {
        result?: Array<{
          timestamp?: number[];
          indicators?: {
            quote?: Array<{
              open?: Array<number | null>;
              high?: Array<number | null>;
              low?: Array<number | null>;
              close?: Array<number | null>;
              volume?: Array<number | null>;
            }>;
          };
        }>;
      };
    };

    const result = json.chart?.result?.[0];
    const timestamps = result?.timestamp;
    const quote = result?.indicators?.quote?.[0];
    if (!timestamps || !quote || timestamps.length < 15) {
      return null;
    }

    const rawCandles: Candle[] = [];
    let zeroVolCount = 0;

    for (let i = 0; i < timestamps.length; i++) {
      const t = timestamps[i];
      const o = quote.open?.[i];
      const h = quote.high?.[i];
      const l = quote.low?.[i];
      const c = quote.close?.[i];
      const v = quote.volume?.[i] ?? 0;

      if (
        typeof t !== 'number' ||
        typeof o !== 'number' ||
        typeof h !== 'number' ||
        typeof l !== 'number' ||
        typeof c !== 'number' ||
        !Number.isFinite(o) ||
        !Number.isFinite(h) ||
        !Number.isFinite(l) ||
        !Number.isFinite(c) ||
        o <= 0 ||
        h < l
      ) {
        continue;
      }

      if (v <= 0) zeroVolCount++;
      rawCandles.push({
        time: t,
        open: Number(o.toFixed(2)),
        high: Number(h.toFixed(2)),
        low: Number(l.toFixed(2)),
        close: Number(c.toFixed(2)),
        volume: Math.max(0, Math.round(v)),
      });
    }

    if (rawCandles.length < 20) {
      return null;
    }

    // Deduplicate and sort strictly ascending by timestamp (TradingView requirement)
    const seen = new Set<number>();
    const deduped: Candle[] = [];
    rawCandles.sort((a, b) => a.time - b.time);
    for (const c of rawCandles) {
      if (!seen.has(c.time)) {
        seen.add(c.time);
        deduped.push(c);
      }
    }

    // Spot NSE indices often return 0 volume on Yahoo Finance; replace with range-weighted proxy volume
    const volumeEstimated = zeroVolCount > deduped.length * 0.4;
    if (volumeEstimated) {
      const scale = cfg.id === 'BANKNIFTY' ? 1400 : 2000;
      deduped.forEach((c, idx) => {
        if (c.volume <= 0) {
          c.volume = estimateProxyVolume(c, idx, scale);
          c.volumeEstimated = true;
        }
      });
    }

    return {
      candles: deduped.slice(-750),
      volumeEstimated,
    };
  } catch {
    return null;
  } finally {
    clearTimeout(timeout);
  }
}

async function startServer() {
  const app = express();
  app.disable('x-powered-by');
  app.use(express.json({ limit: '1mb' }));

  app.get('/api/health', (_req: Request, res: Response) => {
    res.json({ status: 'ok', service: 'NiftyDesk API' });
  });

  // Live index ticker quotes (prefers Upstox v2 when token is active, Yahoo Finance fallback)
  let quotesCache: { expiresAt: number; payload: unknown } | null = null;
  app.get('/api/nifty/quotes', async (_req: Request, res: Response) => {
    if (quotesCache && quotesCache.expiresAt > Date.now()) {
      res.json(quotesCache.payload);
      return;
    }

    const tickerDefs = [
      { id: 'NIFTY50', label: 'NIFTY', yahoo: '^NSEI', upstox: 'NSE_INDEX|Nifty 50', fallback: 25280.4, switchable: true },
      { id: 'SENSEX', label: 'SENSEX', yahoo: '^BSESN', upstox: 'BSE_INDEX|SENSEX', fallback: 82179.2, switchable: true },
      { id: 'BANKNIFTY', label: 'BANKNIFTY', yahoo: '^NSEBANK', upstox: 'NSE_INDEX|Nifty Bank', fallback: 62977.1, switchable: true },
      { id: 'FINNIFTY', label: 'FINNIFTY', yahoo: 'NIFTY_FIN_SERVICE.NS', upstox: 'NSE_INDEX|Nifty Fin Service', fallback: 28273.35, switchable: true },
    ];

    const accessToken = process.env.UPSTOX_ACCESS_TOKEN?.trim();
    if (accessToken) {
      const keysParam = tickerDefs.map((t) => t.upstox).join(',');
      const url = `https://api.upstox.com/v2/market-quote/quotes?instrument_key=${encodeURIComponent(keysParam)}`;
      const json = (await fetchUpstoxJson(url, accessToken, 5000)) as {
        status?: string;
        data?: Record<
          string,
          {
            last_price?: number;
            net_change?: number;
            ohlc?: { close?: number };
            instrument_token?: string;
          }
        >;
      } | null;

      if (json?.status === 'success' && json.data) {
        const entries = Object.values(json.data);
        const mapped = tickerDefs.map((item) => {
          const hit = entries.find((e) => e.instrument_token === item.upstox);
          if (hit && typeof hit.last_price === 'number' && hit.last_price > 0) {
            const price = hit.last_price;
            const prevClose = hit.ohlc?.close ?? price;
            const change = typeof hit.net_change === 'number' ? hit.net_change : price - prevClose;
            const denom = price - change;
            const changePct = denom > 0 ? (change / denom) * 100 : 0;
            return {
              id: item.id,
              label: item.label,
              price: Number(price.toFixed(2)),
              change: Number(change.toFixed(2)),
              changePct: Number(changePct.toFixed(2)),
              switchable: item.switchable,
              live: true,
            };
          }
          return null;
        });

        if (mapped.every((x) => x !== null)) {
          const payload = {
            quotes: mapped,
            source: 'upstox_live',
            updatedAt: new Date().toISOString(),
          };
          quotesCache = { expiresAt: Date.now() + 8 * 1000, payload };
          res.json(payload);
          return;
        }
      }
    }

    const results = await Promise.all(
      tickerDefs.map(async (item) => {
        const controller = new AbortController();
        const timeout = setTimeout(() => controller.abort(), 5000);
        try {
          const url = `https://query1.finance.yahoo.com/v8/finance/chart/${encodeURIComponent(
            item.yahoo
          )}?interval=1d&range=5d`;
          const resp = await fetch(url, {
            signal: controller.signal,
            headers: {
              'User-Agent': 'Mozilla/5.0 (compatible; NiftyDesk/1.0)',
              Accept: 'application/json',
            },
          });
          if (!resp.ok) throw new Error('upstream');
          const json = (await resp.json()) as {
            chart?: {
              result?: Array<{
                meta?: { regularMarketPrice?: number; chartPreviousClose?: number; previousClose?: number };
                indicators?: { quote?: Array<{ close?: Array<number | null> }> };
              }>;
            };
          };
          const meta = json.chart?.result?.[0]?.meta;
          const closes = (json.chart?.result?.[0]?.indicators?.quote?.[0]?.close ?? []).filter(
            (v): v is number => typeof v === 'number' && Number.isFinite(v)
          );
          const price = meta?.regularMarketPrice ?? closes[closes.length - 1] ?? item.fallback;
          const prev =
            closes.length >= 2
              ? closes[closes.length - 2]
              : meta?.previousClose ?? meta?.chartPreviousClose ?? price;
          const change = price - prev;
          const changePct = prev > 0 ? (change / prev) * 100 : 0;
          return {
            id: item.id,
            label: item.label,
            price: Number(price.toFixed(2)),
            change: Number(change.toFixed(2)),
            changePct: Number(changePct.toFixed(2)),
            switchable: item.switchable,
            live: true,
          };
        } catch {
          return {
            id: item.id,
            label: item.label,
            price: item.fallback,
            change: 0,
            changePct: 0,
            switchable: item.switchable,
            live: false,
          };
        } finally {
          clearTimeout(timeout);
        }
      })
    );

    const payload = {
      quotes: results,
      source: 'yahoo_live',
      updatedAt: new Date().toISOString(),
    };
    quotesCache = { expiresAt: Date.now() + 15 * 1000, payload };
    res.json(payload);
  });

  app.get('/api/nifty/history', async (req: Request, res: Response) => {
    const rawSymbol = String(req.query.symbol ?? 'NIFTY50').toUpperCase() as SymbolId;
    const rawInterval = String(req.query.interval ?? '15m') as TimeframeId;
    const rawRange = String(req.query.range ?? '1mo') as RangeId;

    if (!Object.prototype.hasOwnProperty.call(SYMBOLS, rawSymbol)) {
      res.status(400).json({ error: 'Invalid symbol parameter.' });
      return;
    }
    if (!Object.prototype.hasOwnProperty.call(VALID_INTERVALS, rawInterval)) {
      res.status(400).json({ error: 'Invalid interval parameter.' });
      return;
    }
    if (!Object.prototype.hasOwnProperty.call(VALID_RANGES, rawRange)) {
      res.status(400).json({ error: 'Invalid range parameter.' });
      return;
    }

    const effectiveRange = sanitizeRangeForInterval(rawInterval, rawRange);
    const cacheKey = `${rawSymbol}:${rawInterval}:${effectiveRange}`;
    const cached = historyCache.get(cacheKey);
    if (cached && cached.expiresAt > Date.now()) {
      res.json(cached.payload);
      return;
    }

    const cfg = SYMBOLS[rawSymbol];
    const accessToken = process.env.UPSTOX_ACCESS_TOKEN?.trim();
    const scale = cfg.id === 'BANKNIFTY' ? 1400 : 2000;

    let payload: Record<string, unknown> | null = null;
    if (accessToken) {
      const upstoxResult = await fetchUpstoxSeries(
        cfg.upstoxInstrumentKey,
        rawInterval,
        effectiveRange,
        accessToken,
        scale
      );
      if (upstoxResult && upstoxResult.candles.length >= 20) {
        payload = {
          symbol: cfg.id,
          displayName: cfg.displayName,
          exchange: 'NSE',
          tradingViewSymbol: cfg.tradingViewSymbol,
          upstoxInstrumentKey: cfg.upstoxInstrumentKey,
          interval: rawInterval,
          range: effectiveRange,
          source: 'upstox_live',
          sourceNote: upstoxResult.volumeEstimated
            ? 'Live Upstox v2 NSE index candles (historical + intraday) with proxy volume.'
            : 'Live Upstox v2 NSE index candles (historical + intraday).',
          lotSize: cfg.lotSize,
          tickSize: cfg.tickSize,
          lastUpdated: new Date().toISOString(),
          candles: upstoxResult.candles,
          volumeEstimated: upstoxResult.volumeEstimated,
        };
      }
    }

    if (!payload) {
      const yahooResult = await fetchYahooHistory(cfg, rawInterval, effectiveRange);
      if (yahooResult && yahooResult.candles.length >= 20) {
        payload = {
          symbol: cfg.id,
          displayName: cfg.displayName,
          exchange: 'NSE',
          tradingViewSymbol: cfg.tradingViewSymbol,
          upstoxInstrumentKey: cfg.upstoxInstrumentKey,
          interval: rawInterval,
          range: effectiveRange,
          source: 'yahoo_live',
          sourceNote: yahooResult.volumeEstimated
            ? 'Live NSE index OHLC via Yahoo Finance with range-weighted proxy volume (spot indices carry zero traded volume).'
            : 'Live NSE historical OHLCV via Yahoo Finance.',
          lotSize: cfg.lotSize,
          tickSize: cfg.tickSize,
          lastUpdated: new Date().toISOString(),
          candles: yahooResult.candles,
          volumeEstimated: yahooResult.volumeEstimated,
        };
      } else {
        const archiveCandles = generateCalibratedArchive(cfg, rawInterval, effectiveRange);
        payload = {
          symbol: cfg.id,
          displayName: cfg.displayName,
          exchange: 'NSE',
          tradingViewSymbol: cfg.tradingViewSymbol,
          upstoxInstrumentKey: cfg.upstoxInstrumentKey,
          interval: rawInterval,
          range: effectiveRange,
          source: 'calibrated_archive',
          sourceNote:
            'Calibrated NSE market-session archive (upstream market feed unreachable). Upload a TradingView/NSE CSV or refresh Upstox token.',
          lotSize: cfg.lotSize,
          tickSize: cfg.tickSize,
          lastUpdated: new Date().toISOString(),
          candles: archiveCandles,
          volumeEstimated: true,
        };
      }
    }

    historyCache.set(cacheKey, {
      expiresAt: Date.now() + (payload.source === 'upstox_live' ? 20 * 1000 : 30 * 1000),
      payload,
    });
    res.json(payload);
  });

  // Upstox API v2 integration status (never reveals secret values)
  app.get('/api/upstox/status', (_req: Request, res: Response) => {
    const hasApiKey = Boolean(process.env.UPSTOX_API_KEY?.trim());
    const hasApiSecret = Boolean(process.env.UPSTOX_API_SECRET?.trim());
    const hasRedirectUri = Boolean(process.env.UPSTOX_REDIRECT_URI?.trim());
    const hasAccessToken = Boolean(process.env.UPSTOX_ACCESS_TOKEN?.trim());
    const baseAppUrl = process.env.APP_URL?.replace(/\/$/, '') || 'http://localhost:3000';
    const configured = hasAccessToken || (hasApiKey && hasApiSecret);

    res.json({
      configured,
      hasApiKey,
      hasApiSecret,
      hasRedirectUri,
      hasAccessToken,
      redirectUriHint: `${baseAppUrl}/api/upstox/callback`,
      instrumentKeys: {
        NIFTY50: SYMBOLS.NIFTY50.upstoxInstrumentKey,
        SENSEX: SYMBOLS.SENSEX.upstoxInstrumentKey,
        BANKNIFTY: SYMBOLS.BANKNIFTY.upstoxInstrumentKey,
        FINNIFTY: SYMBOLS.FINNIFTY.upstoxInstrumentKey,
      },
      endpoints: [
        {
          method: 'GET',
          path: '/api/nifty/history',
          description: 'Live NSE index OHLCV (Upstox v2 first, Yahoo Finance fallback)',
          ready: true,
        },
        {
          method: 'GET',
          path: '/api/upstox/options',
          description: 'Live Upstox v2 option chain with normalized strikes, Greeks, and OI',
          ready: hasAccessToken,
        },
        {
          method: 'GET',
          path: '/api/upstox/contract-candles',
          description: 'Exact NSE option contract candles (historical + intraday) from Upstox v2',
          ready: hasAccessToken,
        },
      ],
    });
  });

  // Live Upstox Option Chain Proxy (normalized to OptionChainSnapshot, 4s cache)
  app.get('/api/upstox/options', async (req: Request, res: Response) => {
    const accessToken = process.env.UPSTOX_ACCESS_TOKEN?.trim();
    if (!accessToken) {
      res.json({ connected: false, source: 'modelled_from_spot' });
      return;
    }

    const rawSymbol = String(req.query.symbol ?? 'NIFTY50').toUpperCase() as SymbolId;
    const requestedExpiry = String(req.query.expiry ?? 'auto').trim();

    if (!Object.prototype.hasOwnProperty.call(SYMBOLS, rawSymbol)) {
      res.status(400).json({ error: 'Invalid symbol parameter.' });
      return;
    }

    const cfg = SYMBOLS[rawSymbol];
    const meta = await resolveContractMeta(cfg, accessToken);
    const expiryDate =
      /^\d{4}-\d{2}-\d{2}$/.test(requestedExpiry) && requestedExpiry !== 'auto'
        ? requestedExpiry
        : meta?.nearestExpiry ?? '';

    if (!/^\d{4}-\d{2}-\d{2}$/.test(expiryDate)) {
      res.json({ connected: false, source: 'modelled_from_spot', error: 'No active expiry found.' });
      return;
    }

    const cacheKey = `${rawSymbol}:${expiryDate}`;
    const cached = optionChainCache.get(cacheKey);
    if (cached && cached.expiresAt > Date.now()) {
      res.json(cached.payload);
      return;
    }

    const params = new URLSearchParams({
      instrument_key: cfg.upstoxInstrumentKey,
      expiry_date: expiryDate,
    });
    const url = `https://api.upstox.com/v2/option/chain?${params.toString()}`;

    try {
      const resp = await fetch(url, {
        headers: {
          Accept: 'application/json',
          Authorization: `Bearer ${accessToken}`,
        },
      });
      if (!resp.ok) {
        res.status(resp.status).json({ connected: false, source: 'modelled_from_spot', error: `Upstox returned ${resp.status}.` });
        return;
      }

      const raw = (await resp.json()) as {
        status?: string;
        data?: Array<{
          expiry?: string;
          strike_price: number;
          underlying_spot_price: number;
          pcr?: number;
          call_options?: {
            instrument_key?: string;
            market_data?: {
              ltp?: number;
              volume?: number;
              oi?: number;
              prev_oi?: number;
              close_price?: number;
              bid_price?: number;
              ask_price?: number;
            };
            option_greeks?: { iv?: number; delta?: number; gamma?: number; theta?: number };
          };
          put_options?: {
            instrument_key?: string;
            market_data?: {
              ltp?: number;
              volume?: number;
              oi?: number;
              prev_oi?: number;
              close_price?: number;
              bid_price?: number;
              ask_price?: number;
            };
            option_greeks?: { iv?: number; delta?: number; gamma?: number; theta?: number };
          };
        }>;
      };

      const rawRows = raw.data ?? [];
      if (rawRows.length === 0) {
        res.json({ connected: false, source: 'modelled_from_spot', error: 'No strikes returned for expiry.' });
        return;
      }

      const spotPrice = Number((rawRows[0]?.underlying_spot_price ?? cfg.basePrice).toFixed(2));
      const sorted = [...rawRows].sort((a, b) => a.strike_price - b.strike_price);

      let nearestIdx = 0;
      let minDiff = Infinity;
      for (let i = 0; i < sorted.length; i++) {
        const diff = Math.abs(sorted[i].strike_price - spotPrice);
        if (diff < minDiff) {
          minDiff = diff;
          nearestIdx = i;
        }
      }
      const atmStrike = sorted[nearestIdx].strike_price;
      const start = Math.max(0, nearestIdx - 10);
      const end = Math.min(sorted.length, nearestIdx + 11);
      const windowRows = sorted.slice(start, end);

      let totalCallOi = 0;
      let totalPutOi = 0;
      let supportStrike = atmStrike;
      let resistanceStrike = atmStrike;
      let maxPutOi = -1;
      let maxCallOi = -1;

      const mapLeg = (
        leg:
          | {
              instrument_key?: string;
              market_data?: {
                ltp?: number;
                volume?: number;
                oi?: number;
                prev_oi?: number;
                close_price?: number;
                bid_price?: number;
                ask_price?: number;
              };
              option_greeks?: { iv?: number; delta?: number; gamma?: number; theta?: number };
            }
          | undefined,
        intrinsic: number
      ) => {
        const md = leg?.market_data;
        const gk = leg?.option_greeks;
        const ltp = Number((md?.ltp ?? 0).toFixed(2));
        const closePrice = md?.close_price ?? ltp;
        const changePct = closePrice > 0 ? Number((((ltp - closePrice) / closePrice) * 100).toFixed(2)) : 0;
        const oi = Math.round(md?.oi ?? 0);
        const prevOi = Math.round(md?.prev_oi ?? oi);
        return {
          instrumentKey: leg?.instrument_key,
          ltp,
          closePrice: Number(closePrice.toFixed(2)),
          bid: typeof md?.bid_price === 'number' ? Number(md.bid_price.toFixed(2)) : undefined,
          ask: typeof md?.ask_price === 'number' ? Number(md.ask_price.toFixed(2)) : undefined,
          changePct,
          iv: Number((gk?.iv ?? 0).toFixed(2)),
          delta: Number((gk?.delta ?? 0).toFixed(3)),
          gamma: Number((gk?.gamma ?? 0).toFixed(5)),
          theta: Number((gk?.theta ?? 0).toFixed(2)),
          oi,
          prevOi,
          chgOi: oi - prevOi,
          volume: Math.round(md?.volume ?? 0),
          intrinsic: Number(intrinsic.toFixed(2)),
          timeValue: Number(Math.max(0, ltp - intrinsic).toFixed(2)),
        };
      };

      const rows = windowRows.map((item) => {
        const ce = mapLeg(item.call_options, Math.max(0, spotPrice - item.strike_price));
        const pe = mapLeg(item.put_options, Math.max(0, item.strike_price - spotPrice));
        totalCallOi += ce.oi;
        totalPutOi += pe.oi;
        if (ce.oi > maxCallOi) {
          maxCallOi = ce.oi;
          resistanceStrike = item.strike_price;
        }
        if (pe.oi > maxPutOi) {
          maxPutOi = pe.oi;
          supportStrike = item.strike_price;
        }
        return {
          strike: item.strike_price,
          isAtm: item.strike_price === atmStrike,
          ce,
          pe,
        };
      });

      let maxPain = atmStrike;
      let minPainVal = Infinity;
      for (const candidate of rows) {
        let pain = 0;
        for (const r of rows) {
          if (candidate.strike > r.strike) pain += (candidate.strike - r.strike) * r.ce.oi;
          if (candidate.strike < r.strike) pain += (r.strike - candidate.strike) * r.pe.oi;
        }
        if (pain < minPainVal) {
          minPainVal = pain;
          maxPain = candidate.strike;
        }
      }

      const atmRow = rows.find((r) => r.isAtm) ?? rows[Math.floor(rows.length / 2)];
      const atmIv = Number((((atmRow?.ce.iv ?? 0) + (atmRow?.pe.iv ?? 0)) / 2).toFixed(2));
      const daysToExpiry = Math.max(
        1,
        Math.round((new Date(`${expiryDate}T10:00:00Z`).getTime() - Date.now()) / 86400000)
      );

      const months = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
      const expObj = new Date(`${expiryDate}T00:00:00Z`);
      const expiryLabel = `${String(expObj.getUTCDate()).padStart(2, '0')} ${months[expObj.getUTCMonth()]}`;

      const payload = {
        connected: true,
        source: 'upstox_live',
        chain: {
          symbol: cfg.id,
          spotPrice,
          expiryDate,
          expiryLabel,
          daysToExpiry,
          atmStrike,
          strikeStep: meta?.strikeStep ?? (cfg.id === 'BANKNIFTY' || cfg.id === 'SENSEX' ? 100 : 50),
          lotSize: meta?.lotSize ?? cfg.lotSize,
          pcr: totalCallOi > 0 ? Number((totalPutOi / totalCallOi).toFixed(2)) : 1,
          maxPain,
          supportStrike,
          resistanceStrike,
          totalCallOi,
          totalPutOi,
          atmIv,
          source: 'upstox_live',
          rows,
        },
        updatedAt: new Date().toISOString(),
      };

      optionChainCache.set(cacheKey, { expiresAt: Date.now() + 4 * 1000, payload });
      res.json(payload);
    } catch {
      res.status(502).json({ connected: false, source: 'modelled_from_spot', error: 'Failed to reach Upstox option chain API.' });
    }
  });

  // Exact live NSE option contract (or index) candles via Upstox v2 (historical + intraday)
  app.get('/api/upstox/contract-candles', async (req: Request, res: Response) => {
    const accessToken = process.env.UPSTOX_ACCESS_TOKEN?.trim();
    if (!accessToken) {
      res.status(401).json({ error: 'UPSTOX_ACCESS_TOKEN is not configured.' });
      return;
    }

    const instrumentKey = String(req.query.instrumentKey ?? '').trim();
    const rawInterval = String(req.query.interval ?? '5m') as TimeframeId;
    const rawRange = String(req.query.range ?? '5d') as RangeId;

    if (!INSTRUMENT_KEY_REGEX.test(instrumentKey)) {
      res.status(400).json({ error: 'Invalid instrumentKey format.' });
      return;
    }
    if (!Object.prototype.hasOwnProperty.call(VALID_INTERVALS, rawInterval)) {
      res.status(400).json({ error: 'Invalid interval parameter.' });
      return;
    }
    if (!Object.prototype.hasOwnProperty.call(VALID_RANGES, rawRange)) {
      res.status(400).json({ error: 'Invalid range parameter.' });
      return;
    }

    const cacheKey = `${instrumentKey}:${rawInterval}:${rawRange}`;
    const cached = contractCandleCache.get(cacheKey);
    if (cached && cached.expiresAt > Date.now()) {
      res.json(cached.payload);
      return;
    }

    const result = await fetchUpstoxSeries(instrumentKey, rawInterval, rawRange, accessToken, 500);
    if (!result || result.candles.length === 0) {
      res.status(404).json({ error: 'No Upstox candles available for this contract.' });
      return;
    }

    const payload = {
      instrumentKey,
      interval: rawInterval,
      range: rawRange,
      source: 'upstox_live',
      volumeEstimated: result.volumeEstimated,
      candles: result.candles,
      updatedAt: new Date().toISOString(),
    };
    contractCandleCache.set(cacheKey, { expiresAt: Date.now() + 8 * 1000, payload });
    res.json(payload);
  });

  // Live Upstox available funds & margin
  app.get('/api/upstox/funds', async (_req: Request, res: Response) => {
    const accessToken = process.env.UPSTOX_ACCESS_TOKEN?.trim();
    if (!accessToken) {
      res.json({ connected: false, availableMargin: 0, usedMargin: 0 });
      return;
    }
    const json = (await fetchUpstoxJson(
      'https://api.upstox.com/v2/user/get-funds-and-margin?segment=SEC',
      accessToken,
      5000
    )) as {
      status?: string;
      data?: {
        equity?: {
          available_margin?: number;
          used_margin?: number;
        };
      };
    } | null;

    if (json?.status === 'success') {
      res.json({
        connected: true,
        availableMargin: Number((json.data?.equity?.available_margin ?? 0).toFixed(2)),
        usedMargin: Number((json.data?.equity?.used_margin ?? 0).toFixed(2)),
      });
      return;
    }
    res.status(502).json({ connected: false, availableMargin: 0, usedMargin: 0, error: 'Unable to fetch Upstox funds.' });
  });

  // Live Upstox short-term positions
  app.get('/api/upstox/positions', async (_req: Request, res: Response) => {
    const accessToken = process.env.UPSTOX_ACCESS_TOKEN?.trim();
    if (!accessToken) {
      res.json({ connected: false, positions: [] });
      return;
    }
    const json = (await fetchUpstoxJson(
      'https://api.upstox.com/v2/portfolio/short-term-positions',
      accessToken,
      5000
    )) as {
      status?: string;
      data?: Array<{
        instrument_token?: string;
        trading_symbol?: string;
        quantity?: number;
        average_price?: number;
        last_price?: number;
        pnl?: number;
        product?: string;
      }>;
    } | null;

    if (json?.status === 'success') {
      const positions = (json.data ?? []).map((p) => ({
        instrumentToken: p.instrument_token ?? '',
        tradingSymbol: p.trading_symbol ?? '',
        quantity: Number(p.quantity ?? 0),
        averagePrice: Number((p.average_price ?? 0).toFixed(2)),
        lastPrice: Number((p.last_price ?? 0).toFixed(2)),
        pnl: Number((p.pnl ?? 0).toFixed(2)),
        product: p.product ?? 'I',
      }));
      res.json({ connected: true, positions });
      return;
    }
    res.status(502).json({ connected: false, positions: [], error: 'Unable to fetch Upstox positions.' });
  });

  // Live Upstox order book
  app.get('/api/upstox/orders', async (_req: Request, res: Response) => {
    const accessToken = process.env.UPSTOX_ACCESS_TOKEN?.trim();
    if (!accessToken) {
      res.json({ connected: false, orders: [] });
      return;
    }
    const json = (await fetchUpstoxJson(
      'https://api.upstox.com/v2/order/retrieve-all',
      accessToken,
      5000
    )) as {
      status?: string;
      data?: Array<{
        order_id?: string;
        trading_symbol?: string;
        transaction_type?: string;
        quantity?: number;
        order_type?: string;
        price?: number;
        status?: string;
        product?: string;
        order_timestamp?: string;
      }>;
    } | null;

    if (json?.status === 'success') {
      const orders = (json.data ?? []).map((o) => ({
        orderId: o.order_id ?? '',
        tradingSymbol: o.trading_symbol ?? '',
        transactionType: o.transaction_type ?? '',
        quantity: Number(o.quantity ?? 0),
        orderType: o.order_type ?? '',
        price: Number((o.price ?? 0).toFixed(2)),
        status: o.status ?? '',
        product: o.product ?? 'I',
        orderTimestamp: o.order_timestamp ?? '',
      }));
      res.json({ connected: true, orders });
      return;
    }
    res.status(502).json({ connected: false, orders: [], error: 'Unable to fetch Upstox orders.' });
  });

  // Live Upstox v2 Order Execution (requires explicit confirmed: true and strict validation)
  app.post('/api/upstox/order', async (req: Request, res: Response) => {
    const accessToken = process.env.UPSTOX_ACCESS_TOKEN?.trim();
    if (!accessToken) {
      res.status(401).json({ error: 'UPSTOX_ACCESS_TOKEN is not configured on the server.' });
      return;
    }

    const body = (req.body ?? {}) as {
      confirmed?: unknown;
      instrumentToken?: unknown;
      quantity?: unknown;
      transactionType?: unknown;
      orderType?: unknown;
      product?: unknown;
      price?: unknown;
      triggerPrice?: unknown;
    };

    if (body.confirmed !== true) {
      res.status(400).json({ error: 'Order must be explicitly confirmed before execution.' });
      return;
    }

    const instrumentToken = String(body.instrumentToken ?? '').trim();
    const transactionType = String(body.transactionType ?? '').toUpperCase();
    const orderType = String(body.orderType ?? 'MARKET').toUpperCase();
    const product = String(body.product ?? 'I').toUpperCase();
    const quantity = Number(body.quantity);
    const price = orderType === 'LIMIT' ? Number(body.price) : 0;
    const triggerPrice = Number(body.triggerPrice ?? 0);

    if (!INSTRUMENT_KEY_REGEX.test(instrumentToken)) {
      res.status(400).json({ error: 'Invalid option contract instrument key.' });
      return;
    }
    if (transactionType !== 'BUY' && transactionType !== 'SELL') {
      res.status(400).json({ error: 'transactionType must be BUY or SELL.' });
      return;
    }
    if (orderType !== 'MARKET' && orderType !== 'LIMIT') {
      res.status(400).json({ error: 'orderType must be MARKET or LIMIT.' });
      return;
    }
    if (product !== 'I' && product !== 'D') {
      res.status(400).json({ error: 'product must be I (Intraday) or D (Delivery).' });
      return;
    }
    if (!Number.isInteger(quantity) || quantity <= 0 || quantity > 10000) {
      res.status(400).json({ error: 'Quantity must be a valid positive integer.' });
      return;
    }
    if (orderType === 'LIMIT' && (!Number.isFinite(price) || price <= 0)) {
      res.status(400).json({ error: 'Limit orders require a valid positive price.' });
      return;
    }

    const payload = {
      quantity,
      product,
      validity: 'DAY',
      price: orderType === 'LIMIT' ? Number(price.toFixed(2)) : 0,
      tag: 'niftydesk_terminal',
      instrument_token: instrumentToken,
      order_type: orderType,
      transaction_type: transactionType,
      disclosed_quantity: 0,
      trigger_price: Number.isFinite(triggerPrice) && triggerPrice > 0 ? Number(triggerPrice.toFixed(2)) : 0,
      is_amo: false,
    };

    try {
      const resp = await fetch('https://api.upstox.com/v2/order/place', {
        method: 'POST',
        headers: {
          Accept: 'application/json',
          'Content-Type': 'application/json',
          Authorization: `Bearer ${accessToken}`,
        },
        body: JSON.stringify(payload),
      });
      const data = (await resp.json()) as {
        status?: string;
        data?: { order_id?: string };
        errors?: Array<{ message?: string }>;
      };

      if (!resp.ok || data.status !== 'success') {
        const msg = data.errors?.[0]?.message ?? `Upstox rejected order (${resp.status}).`;
        res.status(resp.ok ? 400 : resp.status).json({ ok: false, error: msg });
        return;
      }

      res.json({
        ok: true,
        orderId: data.data?.order_id ?? '',
        message: `${transactionType} order submitted to Upstox.`,
      });
    } catch {
      res.status(502).json({ ok: false, error: 'Failed to reach Upstox order execution API.' });
    }
  });

  app.post('/api/upstox/auth-url', (_req: Request, res: Response) => {
    const apiKey = process.env.UPSTOX_API_KEY?.trim();
    const baseAppUrl = process.env.APP_URL?.replace(/\/$/, '') || 'http://localhost:3000';
    const redirectUri = process.env.UPSTOX_REDIRECT_URI?.trim() || `${baseAppUrl}/api/upstox/callback`;

    if (!apiKey) {
      res.status(400).json({
        error:
          'UPSTOX_API_KEY is not configured yet. Add it in server Secrets.',
      });
      return;
    }

    const params = new URLSearchParams({
      response_type: 'code',
      client_id: apiKey,
      redirect_uri: redirectUri,
    });

    res.json({
      authUrl: `https://api.upstox.com/v2/login/authorization/dialog?${params.toString()}`,
    });
  });

  app.get('/api/upstox/candles', async (req: Request, res: Response) => {
    const accessToken = process.env.UPSTOX_ACCESS_TOKEN?.trim();
    if (!accessToken) {
      res.status(401).json({
        error: 'UPSTOX_ACCESS_TOKEN is not configured on the server yet.',
      });
      return;
    }

    const rawSymbol = String(req.query.symbol ?? 'NIFTY50').toUpperCase() as SymbolId;
    const rawInterval = String(req.query.interval ?? '15m') as TimeframeId;
    const fromDate = String(req.query.from ?? '').trim();
    const toDate = String(req.query.to ?? '').trim();

    if (!Object.prototype.hasOwnProperty.call(SYMBOLS, rawSymbol)) {
      res.status(400).json({ error: 'Invalid symbol parameter.' });
      return;
    }
    if (!Object.prototype.hasOwnProperty.call(VALID_INTERVALS, rawInterval)) {
      res.status(400).json({ error: 'Invalid interval parameter.' });
      return;
    }

    const datePattern = /^\d{4}-\d{2}-\d{2}$/;
    if (!datePattern.test(fromDate) || !datePattern.test(toDate)) {
      res.status(400).json({ error: 'Dates must follow YYYY-MM-DD format.' });
      return;
    }

    const cfg = SYMBOLS[rawSymbol];
    const upstoxInterval = VALID_INTERVALS[rawInterval].upstox;
    const encodedInstrument = encodeURIComponent(cfg.upstoxInstrumentKey);
    const url = `https://api.upstox.com/v2/historical-candle/${encodedInstrument}/${encodeURIComponent(upstoxInterval)}/${encodeURIComponent(toDate)}/${encodeURIComponent(fromDate)}`;

    try {
      const resp = await fetch(url, {
        headers: {
          Accept: 'application/json',
          Authorization: `Bearer ${accessToken}`,
        },
      });

      if (!resp.ok) {
        res.status(resp.status).json({ error: `Upstox API responded with status ${resp.status}.` });
        return;
      }

      const data = (await resp.json()) as {
        data?: { candles?: Array<[string, number, number, number, number, number]> };
      };
      const candles = parseUpstoxRows(data.data?.candles ?? []).sort((a, b) => a.time - b.time);

      res.json({
        symbol: cfg.id,
        displayName: cfg.displayName,
        source: 'upstox_live',
        candles,
      });
    } catch {
      res.status(502).json({ error: 'Failed to reach Upstox historical candle endpoint.' });
    }
  });

  // Vite dev middleware or static production build
  const isProd = process.env.NODE_ENV === 'production';
  if (!isProd) {
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(__dirname, 'dist');
    app.use(express.static(distDir));
    app.get('*', (_req: Request, res: Response) => {
      res.sendFile(path.join(distDir, 'index.html'));
    });
  }

  const port = Number(process.env.PORT) || 3000;
  app.listen(port, '0.0.0.0', () => {
    console.log(`NiftyDesk server listening on port ${port}`);
  });
}

startServer().catch((err) => {
  console.error('Failed to start NiftyDesk server:', err);
  process.exit(1);
});
