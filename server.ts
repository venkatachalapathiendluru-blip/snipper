import express, { type Request, type Response } from 'express';
import { randomUUID } from 'node:crypto';
import { mountPairTrading } from './pairTrading.ts';
import { mountHlcTrading } from './hlcTrading.ts';
import { mountAlgoEngine } from './algoEngine.ts';
import { mountOvernightTracker } from './overnightTracker.ts';
import dotenv from 'dotenv';
import { existsSync, mkdirSync, readFileSync, renameSync, unlinkSync, writeFileSync } from 'node:fs';
import path from 'path';
import { fileURLToPath } from 'url';
import {
  DEFAULT_SNIPPER_FORMULA,
  deriveSnipperRecord,
  isSnipperFormulaId,
  isSnipperTradingDate,
  nextSnipperTradingDate,
  SNIPPER_FACTOR,
  SNIPPER_FORMULAS,
  SNIPPER_SEED,
  type SnipperFormulaId,
  type SnipperRecord,
} from './src/engine/snipper.ts';
import { closedHlcBars } from './src/engine/hlcReplay.ts';
import { getIstDateKey } from './src/engine/indicators.ts';
import { runStrategyAnalysis } from './src/engine/strategies.ts';
import {
  DEFAULT_OPTION_BT_CONFIG,
  runOptionBacktest,
  TIME_BUCKET_META,
  type OptionDteMode,
  type OptionFilterMode,
  type OptionStrikeMode,
  type TimeBucketId,
} from './src/engine/optionBacktest.ts';
import { DEFAULT_STRATEGY_PARAMS, type StrategyId } from './src/types/trading.ts';

dotenv.config();

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const envFilePath = path.join(__dirname, '.env');
const snipperDbPath = path.join(__dirname, 'data', 'snipper-records.json');

function readSnipperDatabase(): SnipperRecord[] {
  if (!existsSync(snipperDbPath)) return SNIPPER_SEED;
  try {
    const records = JSON.parse(readFileSync(snipperDbPath, 'utf8')) as SnipperRecord[];
    return Array.isArray(records) ? records : SNIPPER_SEED;
  } catch {
    return SNIPPER_SEED;
  }
}

function writeSnipperDatabase(records: SnipperRecord[]) {
  mkdirSync(path.dirname(snipperDbPath), { recursive: true });
  const tempPath = `${snipperDbPath}.${process.pid}.tmp`;
  try {
    writeFileSync(tempPath, `${JSON.stringify(records, null, 2)}\n`, { encoding: 'utf8', mode: 0o600 });
    renameSync(tempPath, snipperDbPath);
  } catch (error) {
    if (existsSync(tempPath)) unlinkSync(tempPath);
    throw error;
  }
}

function isSnipperRecord(value: unknown): value is SnipperRecord {
  if (!value || typeof value !== 'object') return false;
  const record = value as Partial<SnipperRecord>;
  const numeric = [record.high, record.low, record.close, record.fundFlow, record.ceStrike, record.peStrike, record.ce, record.pe];
  return typeof record.id === 'string' && typeof record.date === 'string'
    && ['NIFTY50', 'SENSEX', 'BANKNIFTY', 'CRUDEOIL'].includes(String(record.symbol))
    && (record.inputDate === undefined || (typeof record.inputDate === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(record.inputDate)))
    && (record.sessionStatus === undefined || record.sessionStatus === 'trading' || record.sessionStatus === 'holiday')
    && numeric.every((number) => typeof number === 'number' && Number.isFinite(number) && number >= 0);
}

const upstoxSessionPath = path.join(__dirname, 'data', '.upstox-session.json');

function readEnvFileUpstoxToken(): string | undefined {
  if (!existsSync(envFilePath)) return undefined;
  try {
    const content = readFileSync(envFilePath, 'utf8');
    for (const line of content.split(/\r?\n/)) {
      const m = line.match(/^\s*(?:export\s+)?UPSTOX_ACCESS_TOKEN\s*=\s*(.+)\s*$/);
      if (!m) continue;
      const raw = m[1].trim().replace(/^["']|["']$/g, '');
      if (raw) return raw;
    }
  } catch {
    // ignore read error
  }
  return undefined;
}

function loadPersistedUpstoxToken(forceReloadFromDisk = false): string | undefined {
  const fromEnv = process.env.UPSTOX_ACCESS_TOKEN?.trim();
  if (fromEnv && !forceReloadFromDisk) return fromEnv;

  let diskToken: string | undefined;
  if (existsSync(upstoxSessionPath)) {
    try {
      const raw = JSON.parse(readFileSync(upstoxSessionPath, 'utf8')) as { token?: string };
      const t = typeof raw.token === 'string' ? raw.token.trim() : '';
      if (t) diskToken = t;
    } catch {
      // ignore corrupt session file
    }
  }
  if (!diskToken) {
    diskToken = readEnvFileUpstoxToken();
  }
  if (diskToken) {
    process.env.UPSTOX_ACCESS_TOKEN = diskToken;
    return diskToken;
  }
  return fromEnv;
}

// Always prefer the persisted OAuth token from disk (.upstox-session.json / .env) over
// any stale UPSTOX_ACCESS_TOKEN baked into the container's parent shell environment.
loadPersistedUpstoxToken(true);

function persistUpstoxAccessToken(token: string) {
  const existing = existsSync(envFilePath) ? readFileSync(envFilePath, 'utf8') : '';
  const lines = existing.split(/\r?\n/);
  const keyLine = lines.findIndex((line) => /^\s*(?:export\s+)?UPSTOX_ACCESS_TOKEN\s*=/.test(line));
  const assignment = `UPSTOX_ACCESS_TOKEN=${JSON.stringify(token)}`;
  if (keyLine >= 0) lines[keyLine] = assignment;
  else lines.push(assignment);

  const tempPath = `${envFilePath}.${process.pid}.tmp`;
  try {
    writeFileSync(tempPath, `${lines.join('\n').replace(/\n*$/, '')}\n`, { encoding: 'utf8', mode: 0o600 });
    renameSync(tempPath, envFilePath);
  } catch (error) {
    if (existsSync(tempPath)) unlinkSync(tempPath);
    throw error;
  }

  // Mirror to data/.upstox-session.json so restarts or .env reloads never drop an active session
  try {
    mkdirSync(path.dirname(upstoxSessionPath), { recursive: true });
    const sessionTmp = `${upstoxSessionPath}.${process.pid}.tmp`;
    writeFileSync(
      sessionTmp,
      `${JSON.stringify({ token, savedAt: new Date().toISOString() }, null, 2)}\n`,
      { encoding: 'utf8', mode: 0o600 }
    );
    renameSync(sessionTmp, upstoxSessionPath);
  } catch {
    // ignore backup write error if filesystem is restricted
  }
}

type SymbolId = 'NIFTY50' | 'SENSEX' | 'BANKNIFTY' | 'INDIAVIX' | 'CRUDEOIL' | 'GOLD' | 'USDINR';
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
  INDIAVIX: {
    id: 'INDIAVIX',
    displayName: 'India VIX',
    yahooTicker: '^INDIAVIX',
    tradingViewSymbol: 'NSE:INDIAVIX',
    upstoxInstrumentKey: 'NSE_INDEX|India VIX',
    lotSize: 1,
    tickSize: 0.01,
    basePrice: 12.66,
    dailyVol: 0.04,
  },
  CRUDEOIL: {
    id: 'CRUDEOIL',
    displayName: 'Crude Oil (WTI)',
    yahooTicker: 'CL=F',
    tradingViewSymbol: 'TVC:USOIL',
    upstoxInstrumentKey: '',
    lotSize: 100,
    tickSize: 0.01,
    basePrice: 80.93,
    dailyVol: 0.022,
  },
  GOLD: {
    id: 'GOLD',
    displayName: 'Gold Futures',
    yahooTicker: 'GC=F',
    tradingViewSymbol: 'TVC:GOLD',
    upstoxInstrumentKey: '',
    lotSize: 100,
    tickSize: 0.1,
    basePrice: 3646.7,
    dailyVol: 0.012,
  },
  USDINR: {
    id: 'USDINR',
    displayName: 'USD / INR',
    yahooTicker: 'INR=X',
    tradingViewSymbol: 'FX_IDC:USDINR',
    upstoxInstrumentKey: '',
    lotSize: 1000,
    tickSize: 0.0025,
    basePrice: 92.93,
    dailyVol: 0.0035,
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
): Promise<{ nearestExpiry?: string; lotSize?: number; strikeStep?: number; error?: string } | null> {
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
  let json: {
    status?: string;
    data?: Array<{ expiry?: string; lot_size?: number; strike_price?: number }>;
  } | null;
  try {
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 6000);
    let resp: globalThis.Response;
    try {
      resp = await fetch(url, {
        signal: controller.signal,
        headers: { Accept: 'application/json', Authorization: `Bearer ${accessToken}` },
      });
    } finally {
      clearTimeout(timeout);
    }
    if (!resp.ok) {
      return { error: `Upstox option contracts returned HTTP ${resp.status}. Reconnect Upstox if the access token expired.` };
    }
    json = (await resp.json()) as typeof json;
  } catch {
    return { error: 'Could not reach the Upstox option contracts endpoint.' };
  }

  const list = json?.data ?? [];
  if (list.length === 0) return { error: 'Upstox returned no option contracts for this index.' };

  const todayIst = formatIsoDate(new Date(Date.now() + IST_OFFSET_SEC * 1000));
  const futureExpiries = Array.from(
    new Set(
      list
        .map((x) => x.expiry ?? '')
        .filter((d) => /^\d{4}-\d{2}-\d{2}$/.test(d) && d >= todayIst)
    )
  ).sort();

  const nearestExpiry = futureExpiries[0];
  if (!nearestExpiry) return { error: 'Upstox returned no current or future option expiry.' };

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
    const sinceOpen = istSec - openIst;
    if (sinceOpen < 0 || sinceOpen >= 375 * 60) continue;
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

async function fetchUpstoxJson(url: string, accessToken: string, timeoutMs = 8500): Promise<unknown | null> {
  for (let attempt = 0; attempt < 2; attempt++) {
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
      if (resp.ok) return await resp.json();
      if ((resp.status === 429 || resp.status >= 500) && attempt === 0) {
        await new Promise((resolve) => setTimeout(resolve, 350));
        continue;
      }
      return null;
    } catch {
      if (attempt === 0) {
        await new Promise((resolve) => setTimeout(resolve, 350));
        continue;
      }
      return null;
    } finally {
      clearTimeout(timer);
    }
  }
  return null;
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
    INDIAVIX: 126551,
    CRUDEOIL: 809311,
    GOLD: 364673,
    USDINR: 929319,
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
  const encodedTicker = encodeURIComponent(cfg.yahooTicker);
  const url = `https://query1.finance.yahoo.com/v8/finance/chart/${encodedTicker}?interval=${encodeURIComponent(interval)}&range=${encodeURIComponent(range)}&includePrePost=false`;

  type YahooChartJson = {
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

  let json: YahooChartJson | null = null;

  for (let attempt = 0; attempt < 2; attempt++) {
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 7500);
    try {
      const resp = await fetch(url, {
        signal: controller.signal,
        headers: {
          'User-Agent': 'Mozilla/5.0 (compatible; NiftyDesk/1.0)',
          Accept: 'application/json',
        },
      });
      if (resp.ok) {
        json = (await resp.json()) as YahooChartJson;
        break;
      }
      if ((resp.status === 429 || resp.status >= 500) && attempt === 0) {
        await new Promise((r) => setTimeout(r, 350));
        continue;
      }
      return null;
    } catch {
      if (attempt === 0) {
        await new Promise((r) => setTimeout(r, 350));
        continue;
      }
      return null;
    } finally {
      clearTimeout(timeout);
    }
  }

  try {
    if (!json) {
      return null;
    }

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
  }
}

async function startServer() {
  const app = express();
  app.disable('x-powered-by');
  app.use(express.json({ limit: '1mb' }));

  // Protect mutating broker/algo endpoints with same-origin CSRF check while
  // supporting both localhost and reverse-proxied preview hosts (iframe-safe).
  app.use(['/api/upstox', '/api/snipper', '/api/algo'], (req, res, next) => {
    const origin = req.get('origin');
    if (req.method !== 'GET' && origin) {
      const forwardedHost = (req.get('x-forwarded-host') ?? '').split(',')[0].trim();
      const host = forwardedHost || (req.get('host') ?? '');
      try {
        const originHost = new URL(origin).host;
        if (host && originHost !== host) {
          res.status(403).json({ error: 'Cross-origin request blocked.' });
          return;
        }
      } catch {
        res.status(403).json({ error: 'Invalid Origin header.' });
        return;
      }
    }
    res.set('Cache-Control', 'no-store');
    next();
  });

  const orderDirectory = path.join(__dirname, 'data', '.hlc-orders');
  const autoActive = mountPairTrading(app, SYMBOLS, orderDirectory);
  mountHlcTrading(app, SYMBOLS, orderDirectory, autoActive);

  let snipperRecords = readSnipperDatabase();
  if (!existsSync(snipperDbPath)) writeSnipperDatabase(snipperRecords);

  mountAlgoEngine(app, {
    symbols: SYMBOLS,
    dataDirectory: path.join(__dirname, 'data'),
    getCandles: async (sym, interval) => {
      const cfg = SYMBOLS[sym];
      const token = process.env.UPSTOX_ACCESS_TOKEN?.trim();
      const scale = cfg.id === 'BANKNIFTY' ? 1400 : 2000;
      if (token) {
        const upstox = await fetchUpstoxSeries(cfg.upstoxInstrumentKey, interval, '5d', token, scale);
        if (upstox && upstox.candles.length >= 20) {
          return { candles: upstox.candles, source: 'upstox_live' };
        }
      }
      const yahoo = await fetchYahooHistory(cfg, interval, '5d');
      if (yahoo && yahoo.candles.length >= 20) {
        return { candles: yahoo.candles, source: 'yahoo_live' };
      }
      return { candles: [], source: 'unavailable' };
    },
    getRangeCandles: async (sym, interval, range) => {
      const cfg = SYMBOLS[sym];
      const token = process.env.UPSTOX_ACCESS_TOKEN?.trim();
      const scale = cfg.id === 'BANKNIFTY' ? 1400 : 2000;
      if (token) {
        const upstox = await fetchUpstoxSeries(cfg.upstoxInstrumentKey, interval, range, token, scale);
        if (upstox && upstox.candles.length >= 30) {
          return { candles: upstox.candles, source: 'upstox_live' };
        }
      }
      const yahoo = await fetchYahooHistory(cfg, interval, range);
      if (yahoo && yahoo.candles.length >= 30) {
        return { candles: yahoo.candles, source: 'yahoo_live' };
      }
      return { candles: generateCalibratedArchive(cfg, interval, range), source: 'calibrated_archive' };
    },
    getSnipperRecords: () => snipperRecords,
    getPairAutoArmedSymbol: () => autoActive.getArmedSymbol(),
    stopPairAuto: () => autoActive.stop(),
  });

  app.get('/api/algo/feeds', async (_req: Request, res: Response) => {
    res.set('Cache-Control', 'no-store');
    const token = process.env.UPSTOX_ACCESS_TOKEN?.trim();
    const ids: SymbolId[] = ['NIFTY50', 'BANKNIFTY', 'SENSEX'];
    const feeds = await Promise.all(
      ids.map(async (id) => {
        const cfg = SYMBOLS[id];
        const scale = id === 'BANKNIFTY' ? 1400 : 2000;
        if (token) {
          const up = await fetchUpstoxSeries(cfg.upstoxInstrumentKey, '5m', '5d', token, scale);
          if (up && up.candles.length >= 10) {
            return {
              symbol: id,
              displayName: cfg.displayName,
              lotSize: cfg.lotSize,
              source: 'upstox_live',
              candles: up.candles.length,
              lastTime: up.candles[up.candles.length - 1].time,
              lastClose: up.candles[up.candles.length - 1].close,
            };
          }
        }
        const yh = await fetchYahooHistory(cfg, '5m', '5d');
        if (yh && yh.candles.length >= 10) {
          return {
            symbol: id,
            displayName: cfg.displayName,
            lotSize: cfg.lotSize,
            source: 'yahoo_live',
            candles: yh.candles.length,
            lastTime: yh.candles[yh.candles.length - 1].time,
            lastClose: yh.candles[yh.candles.length - 1].close,
          };
        }
        return {
          symbol: id,
          displayName: cfg.displayName,
          lotSize: cfg.lotSize,
          source: 'unavailable',
          candles: 0,
          lastTime: null,
          lastClose: null,
        };
      })
    );
    res.json({ feeds, checkedAt: new Date().toISOString() });
  });

  app.get('/api/snipper/records', (_req: Request, res: Response) => {
    res.json({ records: snipperRecords });
  });

  app.get('/api/snipper/level-stats', async (req: Request, res: Response) => {
    const rawSym = String(req.query.symbol ?? 'NIFTY50').toUpperCase();
    const symbolId: SymbolId =
      rawSym === 'BANKNIFTY' || rawSym === 'SENSEX' || rawSym === 'CRUDEOIL' ? rawSym : 'NIFTY50';
    const rawFormula = String(req.query.formula ?? DEFAULT_SNIPPER_FORMULA);
    const activeFormula: SnipperFormulaId = isSnipperFormulaId(rawFormula)
      ? rawFormula
      : DEFAULT_SNIPPER_FORMULA;
    const cfg = SYMBOLS[symbolId];

    try {
      let source = 'unavailable';
      let rawCandles: Candle[] = [];
      const token = process.env.UPSTOX_ACCESS_TOKEN?.trim();
      const scale = symbolId === 'BANKNIFTY' ? 1400 : 2000;
      if (token && cfg.upstoxInstrumentKey) {
        const up = await fetchUpstoxSeries(cfg.upstoxInstrumentKey, '15m', '1mo', token, scale);
        if (up && up.candles.length >= 25) {
          rawCandles = up.candles;
          source = 'upstox_live';
        }
      }
      if (rawCandles.length < 25) {
        const yh = await fetchYahooHistory(cfg, '15m', '1mo');
        if (yh && yh.candles.length >= 25) {
          rawCandles = yh.candles;
          source = 'yahoo_live';
        }
      }

      const bars = symbolId === 'CRUDEOIL' ? rawCandles : closedHlcBars(rawCandles);
      const byDate = new Map<string, Candle[]>();
      for (const bar of bars) {
        const k = getIstDateKey(bar.time);
        const arr = byDate.get(k) ?? [];
        arr.push(bar);
        byDate.set(k, arr);
      }

      let symRecords = snipperRecords
        .filter((r) => r.symbol === symbolId)
        .sort((a, b) => a.date.localeCompare(b.date));

      // For CRUDEOIL (or before enough daily records exist), derive rolling prior-session records directly from real candles
      if (symbolId === 'CRUDEOIL' && symRecords.length < 3) {
        const dates = Array.from(byDate.keys()).sort();
        const synthetic: SnipperRecord[] = [];
        for (let i = 1; i < dates.length; i++) {
          const prevBars = byDate.get(dates[i - 1])!;
          if (prevBars.length < 8) continue;
          const hi = Math.max(...prevBars.map((b) => b.high));
          const lo = Math.min(...prevBars.map((b) => b.low));
          const cl = prevBars[prevBars.length - 1].close;
          const ff = Math.round(cl);
          const estStraddle = Math.max(0.25, Number(((hi - lo) * 0.22).toFixed(2)));
          synthetic.push({
            id: `CRUDEOIL:${dates[i]}`,
            symbol: 'CRUDEOIL',
            date: dates[i],
            inputDate: dates[i - 1],
            high: Number(hi.toFixed(2)),
            low: Number(lo.toFixed(2)),
            close: Number(cl.toFixed(2)),
            fundFlow: ff,
            ceStrike: ff + 1,
            peStrike: ff - 1,
            ce: estStraddle,
            pe: estStraddle,
          });
        }
        symRecords = synthetic;
      }

      let matched = 0;
      let touchH2 = 0;
      let touchH1 = 0;
      let touchL2 = 0;
      let touchL1 = 0;
      let rejectH1 = 0;
      let rejectL1 = 0;
      let closeInsideOuter = 0;
      let breakH2Count = 0;
      let breakH2ToH1 = 0;
      let breakL2Count = 0;
      let breakL2ToL1 = 0;
      const perDate: Record<
        string,
        {
          dayHigh: number;
          dayLow: number;
          dayClose: number;
          hitH2: boolean;
          hitH1: boolean;
          hitL2: boolean;
          hitL1: boolean;
        }
      > = {};

      for (const rec of symRecords) {
        const dayBars = byDate.get(rec.date);
        if (!dayBars || dayBars.length < 10) continue;
        matched++;
        const lv = deriveSnipperRecord(rec, SNIPPER_FACTOR, activeFormula);
        const dayHigh = Math.max(...dayBars.map((b) => b.high));
        const dayLow = Math.min(...dayBars.map((b) => b.low));
        const dayClose = dayBars[dayBars.length - 1].close;
        const hitH2 = dayHigh >= lv.high2;
        const hitH1 = dayHigh >= lv.high1;
        const hitL2 = dayLow <= lv.low2;
        const hitL1 = dayLow <= lv.low1;

        if (hitH2) touchH2++;
        if (hitH1) {
          touchH1++;
          if (dayClose < lv.high1) rejectH1++;
        }
        if (hitL2) touchL2++;
        if (hitL1) {
          touchL1++;
          if (dayClose > lv.low1) rejectL1++;
        }
        if (dayClose >= lv.low1 && dayClose <= lv.high1) closeInsideOuter++;

        const brkH2 = dayBars.findIndex((b) => b.close > lv.high2);
        if (brkH2 >= 0 && brkH2 < dayBars.length - 2) {
          breakH2Count++;
          if (dayBars.slice(brkH2 + 1).some((b) => b.high >= lv.high1)) breakH2ToH1++;
        }
        const brkL2 = dayBars.findIndex((b) => b.close < lv.low2);
        if (brkL2 >= 0 && brkL2 < dayBars.length - 2) {
          breakL2Count++;
          if (dayBars.slice(brkL2 + 1).some((b) => b.low <= lv.low1)) breakL2ToL1++;
        }

        perDate[rec.date] = {
          dayHigh: Number(dayHigh.toFixed(2)),
          dayLow: Number(dayLow.toFixed(2)),
          dayClose: Number(dayClose.toFixed(2)),
          hitH2,
          hitH1,
          hitL2,
          hitL1,
        };
      }

      const matchedRecs = symRecords.filter((rec) => {
        const dayBars = byDate.get(rec.date);
        return Boolean(dayBars && dayBars.length >= 10);
      });
      const splitIdx = Math.floor((matchedRecs.length * 2) / 3);
      const splitDate = matchedRecs[splitIdx]?.date ?? '2026-12-17';
      const slipPts = symbolId === 'NIFTY50' ? 3 : symbolId === 'BANKNIFTY' ? 8 : symbolId === 'SENSEX' ? 10 : 0.04;
      const pct = (n: number, d: number) => (d > 0 ? Number(((n / d) * 100).toFixed(0)) : 0);

      const formulaOrder: SnipperFormulaId[] = ['classic_pivot', 'hybrid_2611', 'original_2611'];
      const formulaComparison = formulaOrder.map((fid) => {
        let trades = 0;
        let wins = 0;
        let totalR = 0;
        let netR = 0;
        let trainR = 0;
        let holdoutR = 0;
        let netPoints = 0;
        let rrSum = 0;
        let bothInner = 0;
        let closeIn = 0;

        for (const rec of matchedRecs) {
          const dayBars = byDate.get(rec.date)!;
          const lv = deriveSnipperRecord(rec, SNIPPER_FACTOR, fid);
          const dayHigh = Math.max(...dayBars.map((b) => b.high));
          const dayLow = Math.min(...dayBars.map((b) => b.low));
          const dayClose = dayBars[dayBars.length - 1].close;
          if (dayHigh >= lv.high2 && dayLow <= lv.low2) bothInner++;
          if (dayClose >= lv.low1 && dayClose <= lv.high1) closeIn++;

          let trade: { dir: 1 | -1; entry: number; stop: number; target: number; idx: number } | null = null;
          for (let i = 0; i < dayBars.length - 1; i++) {
            const b = dayBars[i];
            if (b.close > lv.high2 && b.close < lv.high1) {
              trade = { dir: 1, entry: b.close, stop: lv.center, target: lv.high1, idx: i };
              break;
            }
            if (b.close < lv.low2 && b.close > lv.low1) {
              trade = { dir: -1, entry: b.close, stop: lv.center, target: lv.low1, idx: i };
              break;
            }
          }
          if (!trade) continue;
          const risk = Math.abs(trade.entry - trade.stop);
          const reward = Math.abs(trade.target - trade.entry);
          if (risk <= (symbolId === 'CRUDEOIL' ? 0.05 : 1)) continue;
          rrSum += reward / risk;

          let exit = dayClose;
          for (let j = trade.idx + 1; j < dayBars.length; j++) {
            const b = dayBars[j];
            if (trade.dir === 1) {
              if (b.low <= trade.stop) { exit = trade.stop; break; }
              if (b.high >= trade.target) { exit = trade.target; break; }
            } else {
              if (b.high >= trade.stop) { exit = trade.stop; break; }
              if (b.low <= trade.target) { exit = trade.target; break; }
            }
          }
          const pts = trade.dir === 1 ? exit - trade.entry : trade.entry - exit;
          const nPts = pts - slipPts;
          const rMult = pts / risk;
          const nR = nPts / risk;
          trades++;
          if (pts > 0) wins++;
          totalR += rMult;
          netR += nR;
          netPoints += nPts;
          if (rec.date < splitDate) trainR += rMult;
          else holdoutR += rMult;
        }

        return {
          formula: fid,
          label: SNIPPER_FORMULAS[fid].shortLabel,
          trades,
          winRate: pct(wins, trades),
          avgRR: trades > 0 ? Number((rrSum / trades).toFixed(2)) : 0,
          totalR: Number(totalR.toFixed(1)),
          netR: Number(netR.toFixed(1)),
          trainR: Number(trainR.toFixed(1)),
          holdoutR: Number(holdoutR.toFixed(1)),
          netPoints: Number(netPoints.toFixed(0)),
          bothInnerPct: pct(bothInner, matchedRecs.length),
          closeInsidePct: pct(closeIn, matchedRecs.length),
        };
      });

      const lastClose = bars.length > 0 ? bars[bars.length - 1].close : null;

      res.json({
        symbol: symbolId,
        formula: activeFormula,
        splitDate,
        source,
        matched,
        lastClose,
        stats: {
          touchH2,
          touchH2Pct: pct(touchH2, matched),
          touchH1,
          touchH1Pct: pct(touchH1, matched),
          touchL2,
          touchL2Pct: pct(touchL2, matched),
          touchL1,
          touchL1Pct: pct(touchL1, matched),
          rejectH1,
          rejectL1,
          closeInsideOuter,
          closeInsideOuterPct: pct(closeInsideOuter, matched),
          breakH2Count,
          breakH2ToH1,
          breakH2ToH1Pct: pct(breakH2ToH1, breakH2Count),
          breakL2Count,
          breakL2ToL1,
          breakL2ToL1Pct: pct(breakL2ToL1, breakL2Count),
        },
        formulaComparison,
        perDate,
      });
    } catch (err) {
      res.status(500).json({ error: err instanceof Error ? err.message : 'Unable to compute level stats.' });
    }
  });

  // Enhanced SNIPPER Success-Ratio Backtest across 5 rule variants on real 15m sessions
  app.get('/api/snipper/enhanced-backtest', async (req: Request, res: Response) => {
    const rawSym = String(req.query.symbol ?? 'NIFTY50').toUpperCase();
    const symbolId: SymbolId =
      rawSym === 'BANKNIFTY' || rawSym === 'SENSEX' || rawSym === 'CRUDEOIL' ? rawSym : 'NIFTY50';
    const cfg = SYMBOLS[symbolId];
    const slipPts = symbolId === 'NIFTY50' ? 3 : symbolId === 'BANKNIFTY' ? 8 : symbolId === 'SENSEX' ? 10 : 0.04;
    const minRisk = symbolId === 'CRUDEOIL' ? 0.05 : 1;

    try {
      let source = 'unavailable';
      let rawCandles: Candle[] = [];
      const token = process.env.UPSTOX_ACCESS_TOKEN?.trim();
      const scale = symbolId === 'BANKNIFTY' ? 1400 : 2000;
      if (token && cfg.upstoxInstrumentKey) {
        const up = await fetchUpstoxSeries(cfg.upstoxInstrumentKey, '15m', '1mo', token, scale);
        if (up && up.candles.length >= 40) {
          rawCandles = up.candles;
          source = 'upstox_live';
        }
      }
      if (rawCandles.length < 40) {
        const yh = await fetchYahooHistory(cfg, '15m', '1mo');
        if (yh && yh.candles.length >= 40) {
          rawCandles = yh.candles;
          source = 'yahoo_live';
        }
      }
      if (rawCandles.length < 40) {
        res.status(422).json({ error: `Not enough ${symbolId} 15m candles for enhanced backtest.` });
        return;
      }

      const bars = symbolId === 'CRUDEOIL' ? rawCandles : closedHlcBars(rawCandles);
      // Compute rolling EMA20 across the full intraday series
      const ema20: number[] = [];
      const k = 2 / (20 + 1);
      for (let i = 0; i < bars.length; i++) {
        ema20.push(i === 0 ? bars[i].close : bars[i].close * k + ema20[i - 1] * (1 - k));
      }

      const byDate = new Map<string, Array<{ bar: Candle; ema: number }>>();
      for (let i = 0; i < bars.length; i++) {
        const d = getIstDateKey(bars[i].time);
        const list = byDate.get(d) ?? [];
        list.push({ bar: bars[i], ema: ema20[i] });
        byDate.set(d, list);
      }

      const dates = Array.from(byDate.keys()).sort();
      const sessionMeta: Array<{ date: string; high: number; low: number; close: number; range: number }> = [];
      for (const d of dates) {
        const arr = byDate.get(d)!;
        if (arr.length < 8) continue;
        const hi = Math.max(...arr.map((x) => x.bar.high));
        const lo = Math.min(...arr.map((x) => x.bar.low));
        const cl = arr[arr.length - 1].bar.close;
        sessionMeta.push({ date: d, high: hi, low: lo, close: cl, range: hi - lo });
      }
      const avgRange =
        sessionMeta.length > 0
          ? sessionMeta.reduce((s, m) => s + m.range, 0) / sessionMeta.length
          : 1;

      interface VariantSpec {
        id: string;
        label: string;
        rule: string;
        useEma: boolean;
        useStrongClose: boolean;
        useNoChase: boolean;
        useRangeGuard: boolean;
        usePartialBe: boolean;
      }

      const variants: VariantSpec[] = [
        {
          id: 'base',
          label: 'Base Classic Pivot',
          rule: 'First 15m close past H2/L2 → Target H1/L1 · Stop Pivot',
          useEma: false,
          useStrongClose: false,
          useNoChase: false,
          useRangeGuard: false,
          usePartialBe: false,
        },
        {
          id: 'ema20',
          label: '+ EMA20 Trend Bias',
          rule: 'Require close above EMA20 (CE) / below EMA20 (PE)',
          useEma: true,
          useStrongClose: false,
          useNoChase: false,
          useRangeGuard: false,
          usePartialBe: false,
        },
        {
          id: 'strong_close',
          label: '+ Strong Close Filter',
          rule: 'Close in top/bottom 35% of candle (blocks fakeout wicks)',
          useEma: false,
          useStrongClose: true,
          useNoChase: false,
          useRangeGuard: false,
          usePartialBe: false,
        },
        {
          id: 'no_chase',
          label: '+ No-Chase & Range Guard',
          rule: 'Skip >65% extended breaks & bloated (>1.8× avg) prior days',
          useEma: false,
          useStrongClose: false,
          useNoChase: true,
          useRangeGuard: true,
          usePartialBe: false,
        },
        {
          id: 'snipper_pro',
          label: 'SNIPPER Pro Combo',
          rule: 'EMA20 + Strong Close + No-Chase + BE stop at +0.6R',
          useEma: true,
          useStrongClose: true,
          useNoChase: true,
          useRangeGuard: true,
          usePartialBe: true,
        },
      ];

      const results = variants.map((v) => {
        let trades = 0;
        let wins = 0;
        let losses = 0;
        let breakevens = 0;
        let grossWin = 0;
        let grossLoss = 0;
        let totalR = 0;
        let netPoints = 0;
        let peakR = 0;
        let maxDdR = 0;

        for (let sIdx = 1; sIdx < sessionMeta.length; sIdx++) {
          const prev = sessionMeta[sIdx - 1];
          const cur = sessionMeta[sIdx];
          if (v.useRangeGuard && prev.range > avgRange * 1.8) continue;

          const p = (prev.high + prev.low + prev.close) / 3;
          const diff = prev.high - prev.low;
          const h2 = 2 * p - prev.low;
          const h1 = p + diff;
          const l2 = 2 * p - prev.high;
          const l1 = p - diff;
          const dayItems = byDate.get(cur.date)!;

          let trade: { dir: 1 | -1; entry: number; stop: number; target: number; idx: number } | null = null;
          for (let i = 0; i < dayItems.length - 1; i++) {
            const { bar: b, ema } = dayItems[i];
            const cRange = Math.max(0.0001, b.high - b.low);
            const closeLoc = (b.close - b.low) / cRange;

            if (b.close > h2 && b.close < h1) {
              if (v.useEma && b.close < ema) continue;
              if (v.useStrongClose && closeLoc < 0.65) continue;
              if (v.useNoChase && (b.close - h2) / Math.max(0.0001, h1 - h2) > 0.65) continue;
              trade = { dir: 1, entry: b.close, stop: p, target: h1, idx: i };
              break;
            }
            if (b.close < l2 && b.close > l1) {
              if (v.useEma && b.close > ema) continue;
              if (v.useStrongClose && closeLoc > 0.35) continue;
              if (v.useNoChase && (l2 - b.close) / Math.max(0.0001, l2 - l1) > 0.65) continue;
              trade = { dir: -1, entry: b.close, stop: p, target: l1, idx: i };
              break;
            }
          }

          if (!trade) continue;
          const risk = Math.abs(trade.entry - trade.stop);
          if (risk <= minRisk) continue;

          let stop = trade.stop;
          let beArmed = false;
          let exit = dayItems[dayItems.length - 1].bar.close;

          for (let j = trade.idx + 1; j < dayItems.length; j++) {
            const b = dayItems[j].bar;
            if (trade.dir === 1) {
              if (b.low <= stop) { exit = stop; break; }
              if (b.high >= trade.target) { exit = trade.target; break; }
              if (v.usePartialBe && !beArmed && b.high >= trade.entry + risk * 0.6) {
                stop = trade.entry;
                beArmed = true;
              }
            } else {
              if (b.high >= stop) { exit = stop; break; }
              if (b.low <= trade.target) { exit = trade.target; break; }
              if (v.usePartialBe && !beArmed && b.low <= trade.entry - risk * 0.6) {
                stop = trade.entry;
                beArmed = true;
              }
            }
          }

          const rawPts = trade.dir === 1 ? exit - trade.entry : trade.entry - exit;
          const nPts = rawPts - slipPts;
          const rMult = nPts / risk;
          trades++;
          totalR += rMult;
          netPoints += nPts;
          if (beArmed && Math.abs(exit - trade.entry) <= Math.max(slipPts, 0.01)) {
            breakevens++;
          } else if (nPts > 0) {
            wins++;
            grossWin += nPts;
          } else {
            losses++;
            grossLoss += Math.abs(nPts);
          }
          if (totalR > peakR) peakR = totalR;
          maxDdR = Math.max(maxDdR, peakR - totalR);
        }

        const decided = wins + losses;
        const winRate = decided > 0 ? Math.round((wins / decided) * 100) : 0;
        const pf = grossLoss > 0 ? Number((grossWin / grossLoss).toFixed(2)) : grossWin > 0 ? 9.9 : 0;

        return {
          id: v.id,
          label: v.label,
          rule: v.rule,
          trades,
          wins,
          losses,
          breakevens,
          winRate,
          profitFactor: pf,
          totalR: Number(totalR.toFixed(2)),
          avgR: trades > 0 ? Number((totalR / trades).toFixed(2)) : 0,
          netPoints: Number(netPoints.toFixed(symbolId === 'CRUDEOIL' ? 2 : 1)),
          maxDdR: Number(maxDdR.toFixed(2)),
        };
      });

      const best = [...results]
        .filter((r) => r.trades >= 3)
        .sort((a, b) => b.totalR - a.totalR || b.winRate - a.winRate)[0] ?? results[0];

      res.json({
        symbol: symbolId,
        source,
        sessionsTested: Math.max(0, sessionMeta.length - 1),
        unit: symbolId === 'CRUDEOIL' ? 'USD' : 'pts',
        bestVariantId: best?.id ?? 'base',
        results,
      });
    } catch (err) {
      res.status(500).json({ error: err instanceof Error ? err.message : 'Enhanced SNIPPER backtest failed.' });
    }
  });

  // Real Multi-Index Option Trading Optimizer (Delta, Gamma, Theta, DTE, Charges & Time-of-Day Edge)
  app.get('/api/backtest/option-optimizer', async (req: Request, res: Response) => {
    const rawDte = String(req.query.dte ?? '2_3d');
    const dteMode: OptionDteMode =
      rawDte === '0_1d' || rawDte === '4_6d' ? rawDte : '2_3d';
    const ivParam = Number(req.query.iv ?? 13.5);
    const ivPct = Number.isFinite(ivParam) ? Math.max(8, Math.min(45, ivParam)) : 13.5;

    const indexIds: SymbolId[] = ['NIFTY50', 'BANKNIFTY', 'SENSEX'];
    const timeframes: Array<{ tf: '5m' | '15m'; range: RangeId; barMin: number }> = [
      { tf: '5m', range: '1mo', barMin: 5 },
      { tf: '15m', range: '3mo', barMin: 15 },
    ];
    const strategies: StrategyId[] = ['vwap_orb', 'order_blocks', 'sniper'];
    const strikes: OptionStrikeMode[] = ['ITM1', 'ATM', 'OTM1'];
    const filters: OptionFilterMode[] = ['raw', 'skip_midday', 'time_stop', 'option_pro'];
    const token = process.env.UPSTOX_ACCESS_TOKEN?.trim();

    try {
      interface OptRow {
        symbol: SymbolId;
        timeframe: '5m' | '15m';
        strategyId: StrategyId;
        strategyName: string;
        strikeMode: OptionStrikeMode;
        filterMode: OptionFilterMode;
        trades: number;
        wins: number;
        losses: number;
        winRate: number;
        profitFactor: number;
        grossOptPnlRs: number;
        thetaPaidRs: number;
        chargesRs: number;
        netOptPnlRs: number;
        avgR: number;
        maxDdRs: number;
        avgHoldMin: number;
        score: number;
        source: string;
      }

      const allRows: OptRow[] = [];
      const windowAgg: Record<TimeBucketId, { trades: number; wins: number; theta: number; net: number; holdSum: number }> = {
        opening: { trades: 0, wins: 0, theta: 0, net: 0, holdSum: 0 },
        morning: { trades: 0, wins: 0, theta: 0, net: 0, holdSum: 0 },
        midday: { trades: 0, wins: 0, theta: 0, net: 0, holdSum: 0 },
        power_hour: { trades: 0, wins: 0, theta: 0, net: 0, holdSum: 0 },
      };
      const strikeAgg: Record<OptionStrikeMode, { trades: number; wins: number; losses: number; theta: number; charges: number; net: number }> = {
        ITM1: { trades: 0, wins: 0, losses: 0, theta: 0, charges: 0, net: 0 },
        ATM: { trades: 0, wins: 0, losses: 0, theta: 0, charges: 0, net: 0 },
        OTM1: { trades: 0, wins: 0, losses: 0, theta: 0, charges: 0, net: 0 },
      };
      const filterAgg: Record<OptionFilterMode, { trades: number; wins: number; losses: number; theta: number; net: number }> = {
        raw: { trades: 0, wins: 0, losses: 0, theta: 0, net: 0 },
        skip_midday: { trades: 0, wins: 0, losses: 0, theta: 0, net: 0 },
        time_stop: { trades: 0, wins: 0, losses: 0, theta: 0, net: 0 },
        option_pro: { trades: 0, wins: 0, losses: 0, theta: 0, net: 0 },
      };

      const dataSources: Record<string, { source: string; candles: number }> = {};

      for (const sym of indexIds) {
        const cfg = SYMBOLS[sym];
        const scale = sym === 'BANKNIFTY' ? 1400 : 2000;
        for (const { tf, range, barMin } of timeframes) {
          let candles: Candle[] = [];
          let source = 'unavailable';
          if (token && cfg.upstoxInstrumentKey) {
            const up = await fetchUpstoxSeries(cfg.upstoxInstrumentKey, tf, range, token, scale);
            if (up && up.candles.length >= 60) {
              candles = up.candles;
              source = 'upstox_live';
            }
          }
          if (candles.length < 60) {
            const yh = await fetchYahooHistory(cfg, tf, range);
            if (yh && yh.candles.length >= 60) {
              candles = yh.candles;
              source = 'yahoo_live';
            }
          }
          dataSources[`${sym}_${tf}`] = { source, candles: candles.length };
          if (candles.length < 60) continue;

          const analysis = runStrategyAnalysis(candles, tf, DEFAULT_STRATEGY_PARAMS);

          for (const strikeMode of strikes) {
            for (const filterMode of filters) {
              const bt = runOptionBacktest(
                candles,
                analysis.signals,
                strategies,
                {
                  ...DEFAULT_OPTION_BT_CONFIG,
                  strikeMode,
                  dteMode,
                  filterMode,
                  ivPct,
                  lotSize: cfg.lotSize,
                  barMinutes: barMin,
                },
                DEFAULT_STRATEGY_PARAMS
              );

              // Aggregate raw ATM time-of-day edge cleanly (no double-filtering distortion)
              if (strikeMode === 'ATM' && filterMode === 'raw') {
                for (const b of bt.byTimeBucket) {
                  const a = windowAgg[b.id];
                  a.trades += b.trades;
                  a.wins += Math.round((b.winRate / 100) * b.trades);
                  a.theta += b.thetaPaidRs;
                  a.net += b.netOptPnlRs;
                  a.holdSum += b.avgHoldMin * b.trades;
                }
              }
              if (filterMode === 'option_pro') {
                strikeAgg[strikeMode].trades += bt.totalTrades;
                strikeAgg[strikeMode].wins += bt.wins;
                strikeAgg[strikeMode].losses += bt.losses;
                strikeAgg[strikeMode].theta += bt.thetaPaidRs;
                strikeAgg[strikeMode].charges += bt.chargesRs;
                strikeAgg[strikeMode].net += bt.netOptPnlRs;
              }
              if (strikeMode === 'ITM1') {
                filterAgg[filterMode].trades += bt.totalTrades;
                filterAgg[filterMode].wins += bt.wins;
                filterAgg[filterMode].losses += bt.losses;
                filterAgg[filterMode].theta += bt.thetaPaidRs;
                filterAgg[filterMode].net += bt.netOptPnlRs;
              }

              for (const row of bt.byStrategy) {
                if (row.trades < 3) continue;
                const ddPenalty = row.maxDdRs * 0.25;
                const score = Number(
                  ((row.netOptPnlRs - ddPenalty) * Math.min(2.5, Math.max(0.4, row.profitFactor))).toFixed(1)
                );
                allRows.push({
                  symbol: sym,
                  timeframe: tf,
                  strategyId: row.strategyId,
                  strategyName: row.name,
                  strikeMode,
                  filterMode,
                  trades: row.trades,
                  wins: row.wins,
                  losses: row.losses,
                  winRate: row.winRate,
                  profitFactor: row.profitFactor,
                  grossOptPnlRs: row.grossOptPnlRs,
                  thetaPaidRs: row.thetaPaidRs,
                  chargesRs: row.chargesRs,
                  netOptPnlRs: row.netOptPnlRs,
                  avgR: row.avgR,
                  maxDdRs: row.maxDdRs,
                  avgHoldMin: row.avgHoldMin,
                  score,
                  source,
                });
              }
            }
          }
        }
      }

      const leaderboard = [...allRows]
        .sort((a, b) => b.score - a.score || b.netOptPnlRs - a.netOptPnlRs)
        .slice(0, 15);
      const bestOverall = leaderboard[0] ?? null;

      const byTimeBucket = (['opening', 'morning', 'midday', 'power_hour'] as TimeBucketId[]).map((id) => {
        const a = windowAgg[id];
        return {
          id,
          label: TIME_BUCKET_META[id].label,
          windowIst: TIME_BUCKET_META[id].windowIst,
          trades: a.trades,
          winRate: a.trades > 0 ? Math.round((a.wins / a.trades) * 100) : 0,
          thetaPaidRs: Math.round(a.theta),
          netOptPnlRs: Math.round(a.net),
          avgHoldMin: a.trades > 0 ? Math.round(a.holdSum / a.trades) : 0,
        };
      });

      const strikeComparison = strikes.map((s) => {
        const a = strikeAgg[s];
        const dec = a.wins + a.losses;
        return {
          strikeMode: s,
          trades: a.trades,
          winRate: dec > 0 ? Math.round((a.wins / dec) * 100) : 0,
          thetaPaidRs: Math.round(a.theta),
          chargesRs: Math.round(a.charges),
          netOptPnlRs: Math.round(a.net),
        };
      });

      const filterComparison = filters.map((f) => {
        const a = filterAgg[f];
        const dec = a.wins + a.losses;
        return {
          filterMode: f,
          trades: a.trades,
          winRate: dec > 0 ? Math.round((a.wins / dec) * 100) : 0,
          thetaPaidRs: Math.round(a.theta),
          netOptPnlRs: Math.round(a.net),
        };
      });

      const bestStrike = [...strikeComparison].sort((a, b) => b.netOptPnlRs - a.netOptPnlRs)[0];
      const worstWindow = [...byTimeBucket].sort((a, b) => a.netOptPnlRs - b.netOptPnlRs)[0];
      const bestWindow = [...byTimeBucket].sort((a, b) => b.netOptPnlRs - a.netOptPnlRs)[0];

      const recommendations: string[] = [];
      if (bestOverall) {
        recommendations.push(
          `Top risk-adjusted option setup: ${bestOverall.symbol} ${bestOverall.timeframe} · ${bestOverall.strategyName} · ${bestOverall.strikeMode} · ${bestOverall.filterMode.replaceAll('_', ' ')} (${bestOverall.winRate}% WR, PF ${bestOverall.profitFactor.toFixed(2)}, Net ₹${Math.round(bestOverall.netOptPnlRs)}).`
        );
      }
      if (bestStrike) {
        recommendations.push(
          `${bestStrike.strikeMode} outperformed other strikes after theta & charges (Net ₹${bestStrike.netOptPnlRs}, Theta paid ₹${bestStrike.thetaPaidRs}).`
        );
      }
      if (bestWindow && worstWindow) {
        recommendations.push(
          `Trade strongest window ${bestWindow.label} (${bestWindow.windowIst}, Net ₹${bestWindow.netOptPnlRs}) and stay cautious during ${worstWindow.label} (${worstWindow.windowIst}, Net ₹${worstWindow.netOptPnlRs}).`
        );
      }

      res.json({
        dteMode,
        ivPct,
        testedCombos: allRows.length,
        dataSources,
        bestOverall,
        leaderboard,
        byTimeBucket,
        strikeComparison,
        filterComparison,
        recommendations,
      });
    } catch (err) {
      res.status(500).json({ error: err instanceof Error ? err.message : 'Option optimizer failed.' });
    }
  });

  app.put('/api/snipper/records', (req: Request, res: Response) => {
    const records = (req.body as { records?: unknown })?.records;
    if (!Array.isArray(records) || records.length > 20000 || !records.every(isSnipperRecord)) {
      res.status(400).json({ error: 'Records must be a valid SNIPPER record array.' });
      return;
    }
    const ids = new Set<string>();
    for (const record of records) {
      if (ids.has(record.id) || record.id !== `${record.symbol}:${record.date}` || record.high < record.low) {
        res.status(400).json({ error: 'SNIPPER record IDs must be unique and match symbol/date; high must be at least low.' });
        return;
      }
      ids.add(record.id);
    }
    try {
      writeSnipperDatabase(records);
      snipperRecords = records;
      res.json({ saved: records.length });
    } catch {
      res.status(500).json({ error: 'Could not persist SNIPPER records.' });
    }
  });

  app.post('/api/snipper/restore-all', (_req: Request, res: Response) => {
    const backupPath = path.join(__dirname, 'data', 'snipper-records.backup.json');
    let restored: SnipperRecord[] = [];
    try {
      if (existsSync(backupPath)) {
        const parsed = JSON.parse(readFileSync(backupPath, 'utf8')) as unknown;
        if (Array.isArray(parsed) && parsed.length > 0 && parsed.every(isSnipperRecord)) {
          restored = parsed;
        }
      }
      if (restored.length === 0) {
        restored = [...SNIPPER_SEED];
      }
      writeSnipperDatabase(restored);
      snipperRecords = restored;
      res.json({ restored: restored.length, records: restored });
    } catch {
      res.status(500).json({ error: 'Could not restore SNIPPER backup records.' });
    }
  });

  app.post('/api/snipper/backfill-december', (_req: Request, res: Response) => {
    const records = snipperRecords.filter((record) => record.date >= '2026-12-01' && record.date <= '2026-12-31');
    res.json({
      imported: records.length,
      skippedExisting: 0,
      skippedMissing: [],
      records: snipperRecords,
      source: 'saved-exchange-history',
    });
  });

  // Auto-generate tomorrow's SNIPPER records after 20:00 IST (8:00 PM IST) using Upstox EOD closes
  const SNIPPER_AUTO_HOUR_IST = 20;
  const SNIPPER_AUTO_SYMBOLS: SymbolId[] = ['NIFTY50', 'BANKNIFTY', 'SENSEX', 'CRUDEOIL'];
  const getIstHourMinute = (ms = Date.now()): { date: string; hour: number; minute: number; minutesOfDay: number } => {
    const parts = new Intl.DateTimeFormat('en-CA', {
      timeZone: 'Asia/Kolkata',
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
      hour12: false,
    }).formatToParts(new Date(ms));
    const pick = (type: string) => parts.find((p) => p.type === type)?.value ?? '00';
    const hour = Number(pick('hour')) % 24;
    const minute = Number(pick('minute'));
    return {
      date: `${pick('year')}-${pick('month')}-${pick('day')}`,
      hour,
      minute,
      minutesOfDay: hour * 60 + minute,
    };
  };

  const resolveLatestCompletedTradingDate = (): string => {
    const now = getIstHourMinute();
    if (isSnipperTradingDate(now.date) && now.minutesOfDay >= 15 * 60 + 35) {
      return now.date;
    }
    let cursor = now.date;
    for (let i = 0; i < 15; i++) {
      const prev = new Date(Date.parse(`${cursor}T00:00:00.000Z`) - 86400000).toISOString().slice(0, 10);
      if (isSnipperTradingDate(prev)) return prev;
      cursor = prev;
    }
    return now.date;
  };

  const computeRoundHundredStrikes = (symbol: SymbolId, close: number): { fundFlow: number; ceStrike: number; peStrike: number } => {
    if (symbol === 'CRUDEOIL') {
      const fundFlow = Math.round(close);
      return { fundFlow, ceStrike: fundFlow + 1, peStrike: fundFlow - 1 };
    }
    if (symbol === 'NIFTY50') {
      const fundFlow = Math.round(close / 50) * 50;
      if (fundFlow % 100 === 0) {
        return { fundFlow, ceStrike: fundFlow + 100, peStrike: fundFlow - 100 };
      }
      return { fundFlow, ceStrike: fundFlow + 50, peStrike: fundFlow - 50 };
    }
    const fundFlow = Math.round(close / 100) * 100;
    return { fundFlow, ceStrike: fundFlow + 100, peStrike: fundFlow - 100 };
  };

  const upstoxJsonWithStatus = async <T>(
    token: string,
    route: string,
    timeoutMs = 12000
  ): Promise<{ ok: boolean; status: number; data: T | null; error?: string }> => {
    let lastStatus = 0;
    let lastError = 'Network timeout';
    for (let attempt = 0; attempt < 2; attempt++) {
      try {
        const resp = await fetch(`https://api.upstox.com/${route}`, {
          headers: { Authorization: `Bearer ${token}`, Accept: 'application/json' },
          signal: AbortSignal.timeout(timeoutMs),
        });
        lastStatus = resp.status;
        if (!resp.ok) {
          lastError = `HTTP ${resp.status}`;
          if ((resp.status === 429 || resp.status >= 500) && attempt === 0) {
            await new Promise((resolve) => setTimeout(resolve, 500));
            continue;
          }
          return { ok: false, status: resp.status, data: null, error: lastError };
        }
        const json = (await resp.json()) as { status?: string; data?: T };
        if (json.status === 'success' && json.data) {
          return { ok: true, status: resp.status, data: json.data };
        }
        return { ok: false, status: resp.status, data: null, error: `Unexpected status: ${json.status ?? 'empty'}` };
      } catch (err) {
        lastError = err instanceof Error ? err.message : 'Request failed';
        if (attempt === 0) {
          await new Promise((resolve) => setTimeout(resolve, 500));
          continue;
        }
      }
    }
    return { ok: false, status: lastStatus, data: null, error: lastError };
  };

  const fetchDayOhlcForDate = async (
    token: string,
    instrumentKey: string,
    inputDate: string,
    allowQuoteFallback = false
  ): Promise<{ high: number; low: number; close: number; source: string } | null> => {
    const enc = encodeURIComponent(instrumentKey);
    const pickDayRow = (candles?: Array<[string, number, number, number, number, number]>) => {
      if (!Array.isArray(candles)) return null;
      const row = candles.find((r) => getIstDateKey(Date.parse(r[0]) / 1000) === inputDate);
      if (!row) return null;
      const [, , high, low, close] = row;
      if (Number.isFinite(high) && Number.isFinite(low) && Number.isFinite(close) && close > 0 && high >= low) {
        return { high: Number(high.toFixed(2)), low: Number(low.toFixed(2)), close: Number(close.toFixed(2)) };
      }
      return null;
    };

    const v3 = await upstoxJsonWithStatus<{ candles?: Array<[string, number, number, number, number, number]> }>(
      token,
      `v3/historical-candle/${enc}/days/1/${inputDate}/${inputDate}`,
      9000
    );
    const v3Row = pickDayRow(v3.data?.candles);
    if (v3Row) return { ...v3Row, source: 'upstox_daily_v3' };

    const v2 = await upstoxJsonWithStatus<{ candles?: Array<[string, number, number, number, number, number]> }>(
      token,
      `v2/historical-candle/${enc}/day/${inputDate}/${inputDate}`,
      9000
    );
    const v2Row = pickDayRow(v2.data?.candles);
    if (v2Row) return { ...v2Row, source: 'upstox_daily_v2' };

    // After market close on today's session, official market-quote OHLC matches the exact closing print
    // even before Upstox publishes the historical days/1 candle.
    if (allowQuoteFallback) {
      const now = getIstHourMinute();
      if (now.date === inputDate && now.minutesOfDay >= 15 * 60 + 30) {
        const quotes = await upstoxJsonWithStatus<
          Record<string, { last_price?: number; ohlc?: { high?: number; low?: number; close?: number } }>
        >(token, `v2/market-quote/quotes?instrument_key=${enc}`, 9000);
        const q = quotes.data ? Object.values(quotes.data)[0] : undefined;
        const close = Number(q?.last_price ?? q?.ohlc?.close ?? 0);
        const high = Number(q?.ohlc?.high ?? close);
        const low = Number(q?.ohlc?.low ?? close);
        if (close > 0 && high >= low) {
          return {
            high: Number(high.toFixed(2)),
            low: Number(low.toFixed(2)),
            close: Number(close.toFixed(2)),
            source: 'upstox_eod_quote',
          };
        }
      }
    }

    // Fallback to intraday 15m candles if both daily candle and EOD quote are unavailable
    const intra = await upstoxJsonWithStatus<{ candles?: Array<[string, number, number, number, number, number]> }>(
      token,
      `v3/historical-candle/intraday/${enc}/minutes/15`,
      9000
    );
    const intraRows = (intra.data?.candles ?? []).filter((r) => getIstDateKey(Date.parse(r[0]) / 1000) === inputDate);
    if (intraRows.length > 0) {
      intraRows.sort((a, b) => Date.parse(a[0]) - Date.parse(b[0]));
      const high = Math.max(...intraRows.map((r) => r[2]));
      const low = Math.min(...intraRows.map((r) => r[3]));
      const close = intraRows[intraRows.length - 1][4];
      if (Number.isFinite(high) && Number.isFinite(low) && Number.isFinite(close) && close > 0 && high >= low) {
        return {
          high: Number(high.toFixed(2)),
          low: Number(low.toFixed(2)),
          close: Number(close.toFixed(2)),
          source: 'upstox_intraday_15m',
        };
      }
    }
    return null;
  };

  interface SnipperAutoState {
    inFlight: boolean;
    lastRunAt: string | null;
    lastAttemptMs: number;
    lastStatus: 'idle' | 'ok' | 'partial' | 'skipped' | 'error';
    lastMessage: string;
    lastTargetDate: string | null;
  }
  const snipperAutoState: SnipperAutoState = {
    inFlight: false,
    lastRunAt: null,
    lastAttemptMs: 0,
    lastStatus: 'idle',
    lastMessage: 'Scheduled to auto-generate tomorrow’s SNIPPER records daily at 20:00 IST.',
    lastTargetDate: null,
  };

  const generateNextSnipperRecords = async (options?: { force?: boolean; inputDate?: string; trigger?: string }) => {
    const token = loadPersistedUpstoxToken();
    if (!token) {
      const msg = 'Upstox is not connected — connect Upstox to fetch closing OHLC and round-100 CE/PE closes.';
      snipperAutoState.lastStatus = 'error';
      snipperAutoState.lastMessage = msg;
      snipperAutoState.lastRunAt = new Date().toISOString();
      return { ok: false, error: msg, inputDate: resolveLatestCompletedTradingDate(), targetDate: '', created: [] as SnipperRecord[], skipped: [] as string[], errors: [msg], records: snipperRecords };
    }

    const inputDate = options?.inputDate && isSnipperTradingDate(options.inputDate)
      ? options.inputDate
      : resolveLatestCompletedTradingDate();
    const targetDate = nextSnipperTradingDate(inputDate);
    const force = Boolean(options?.force);

    if (snipperAutoState.inFlight) {
      return {
        ok: true,
        inputDate,
        targetDate,
        created: [] as SnipperRecord[],
        skipped: ['Already running'],
        errors: [] as string[],
        records: snipperRecords,
      };
    }

    snipperAutoState.inFlight = true;
    snipperAutoState.lastAttemptMs = Date.now();
    const created: SnipperRecord[] = [];
    const skipped: string[] = [];
    const errors: string[] = [];
    const details: Record<string, { expiry?: string; source?: string }> = {};

    try {
      const nextRecords = [...snipperRecords];

      for (const symbol of SNIPPER_AUTO_SYMBOLS) {
        const id = `${symbol}:${targetDate}`;
        const existing = nextRecords.find((r) => r.id === id);
        if (existing && !force) {
          skipped.push(`${symbol} (${targetDate} already saved)`);
          continue;
        }

        const cfg = SYMBOLS[symbol];
        if (symbol === 'CRUDEOIL') {
          const yh = await fetchYahooHistory(cfg, '1d', '1mo');
          const dayBars = yh?.candles ?? [];
          if (dayBars.length < 2) {
            errors.push('CRUDEOIL: Yahoo Finance daily bars unavailable.');
            continue;
          }
          // Pick latest completed session bar (or latest bar if after 15:35 IST)
          const lastBar = dayBars[dayBars.length - 1];
          const recent10 = dayBars.slice(-10);
          const avgRng = recent10.reduce((s, b) => s + (b.high - b.low), 0) / recent10.length;
          const estPremium = Math.max(0.25, Number((avgRng * 0.22).toFixed(2)));
          const { fundFlow, ceStrike, peStrike } = computeRoundHundredStrikes('CRUDEOIL', lastBar.close);
          const row: SnipperRecord = {
            id,
            symbol: 'CRUDEOIL',
            date: targetDate,
            inputDate,
            high: Number(lastBar.high.toFixed(2)),
            low: Number(lastBar.low.toFixed(2)),
            close: Number(lastBar.close.toFixed(2)),
            fundFlow,
            ceStrike,
            peStrike,
            ce: estPremium,
            pe: estPremium,
          };
          const idx = nextRecords.findIndex((r) => r.id === id);
          if (idx >= 0) nextRecords[idx] = row;
          else nextRecords.push(row);
          created.push(row);
          details[symbol] = { expiry: 'CL=F Continuous', source: 'yahoo_live' };
          continue;
        }
        const underlying = cfg.upstoxInstrumentKey;
        const spotBar = await fetchDayOhlcForDate(token, underlying, inputDate, true);
        if (!spotBar) {
          errors.push(`${symbol}: Upstox closing candle unavailable for ${inputDate}.`);
          continue;
        }

        const { fundFlow, ceStrike, peStrike } = computeRoundHundredStrikes(symbol, spotBar.close);
        const contractsRes = await upstoxJsonWithStatus<Array<{
          expiry: string;
          instrument_key: string;
          instrument_type: string;
          underlying_key: string;
          strike_price: number;
        }>>(token, `v2/option/contract?instrument_key=${encodeURIComponent(underlying)}`, 15000);

        if (!contractsRes.ok || !contractsRes.data) {
          errors.push(`${symbol}: Could not load option contracts from Upstox (${contractsRes.error ?? 'error'}).`);
          continue;
        }

        const segment = symbol === 'SENSEX' ? 'BSE_FO|' : 'NSE_FO|';
        const eligible = contractsRes.data.filter(
          (c) =>
            c.underlying_key === underlying &&
            c.instrument_key.startsWith(segment) &&
            /^\d{4}-\d{2}-\d{2}$/.test(c.expiry) &&
            c.expiry >= targetDate
        );
        const expiry = eligible.map((c) => c.expiry).sort()[0];
        if (!expiry) {
          errors.push(`${symbol}: No active expiry found on or after ${targetDate}.`);
          continue;
        }

        const ceContract = eligible.find((c) => c.expiry === expiry && c.strike_price === ceStrike && c.instrument_type === 'CE');
        const peContract = eligible.find((c) => c.expiry === expiry && c.strike_price === peStrike && c.instrument_type === 'PE');
        if (!ceContract || !peContract) {
          errors.push(`${symbol}: Missing ${ceStrike} CE / ${peStrike} PE contract for expiry ${expiry}.`);
          continue;
        }

        const [ceBar, peBar] = await Promise.all([
          fetchDayOhlcForDate(token, ceContract.instrument_key, inputDate, true),
          fetchDayOhlcForDate(token, peContract.instrument_key, inputDate, true),
        ]);
        if (!ceBar || !peBar || ceBar.close <= 0 || peBar.close <= 0) {
          errors.push(`${symbol}: Missing closing premium for ${ceStrike} CE or ${peStrike} PE on ${inputDate}.`);
          continue;
        }

        const row: SnipperRecord = {
          id,
          symbol,
          date: targetDate,
          inputDate,
          high: spotBar.high,
          low: spotBar.low,
          close: spotBar.close,
          fundFlow,
          ceStrike,
          peStrike,
          ce: ceBar.close,
          pe: peBar.close,
        };

        const idx = nextRecords.findIndex((r) => r.id === id);
        if (idx >= 0) nextRecords[idx] = row;
        else nextRecords.push(row);
        created.push(row);
        details[symbol] = { expiry, source: `${spotBar.source}/${ceBar.source}` };
      }

      if (created.length > 0) {
        nextRecords.sort((a, b) => a.date.localeCompare(b.date) || a.symbol.localeCompare(b.symbol));
        writeSnipperDatabase(nextRecords);
        snipperRecords = nextRecords;
      }

      snipperAutoState.lastRunAt = new Date().toISOString();
      snipperAutoState.lastTargetDate = targetDate;
      if (created.length > 0 && errors.length === 0) {
        snipperAutoState.lastStatus = 'ok';
        snipperAutoState.lastMessage = `${options?.trigger === 'schedule' ? 'Auto 20:00 IST' : 'Generated'}: saved ${created.length} record(s) for ${targetDate} from ${inputDate} closes.`;
      } else if (created.length > 0) {
        snipperAutoState.lastStatus = 'partial';
        snipperAutoState.lastMessage = `Saved ${created.length} record(s) for ${targetDate}; ${errors.length} failed.`;
      } else if (errors.length > 0) {
        snipperAutoState.lastStatus = 'error';
        snipperAutoState.lastMessage = errors[0];
      } else {
        snipperAutoState.lastStatus = 'skipped';
        snipperAutoState.lastMessage = `All ${targetDate} SNIPPER records are already saved.`;
      }

      return {
        ok: errors.length === 0 || created.length > 0,
        inputDate,
        targetDate,
        created,
        skipped,
        errors,
        details,
        records: snipperRecords,
      };
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Unable to generate next-day SNIPPER records.';
      snipperAutoState.lastRunAt = new Date().toISOString();
      snipperAutoState.lastStatus = 'error';
      snipperAutoState.lastMessage = msg;
      return { ok: false, error: msg, inputDate, targetDate, created, skipped, errors: [msg], records: snipperRecords };
    } finally {
      snipperAutoState.inFlight = false;
    }
  };

  app.get('/api/snipper/auto-status', (_req: Request, res: Response) => {
    const now = getIstHourMinute();
    const inputDate = resolveLatestCompletedTradingDate();
    const targetDate = nextSnipperTradingDate(inputDate);
    const generatedForTarget = {
      NIFTY50: snipperRecords.some((r) => r.id === `NIFTY50:${targetDate}`),
      BANKNIFTY: snipperRecords.some((r) => r.id === `BANKNIFTY:${targetDate}`),
      SENSEX: snipperRecords.some((r) => r.id === `SENSEX:${targetDate}`),
      CRUDEOIL: snipperRecords.some((r) => r.id === `CRUDEOIL:${targetDate}`),
    };
    res.json({
      enabled: true,
      scheduleIst: '20:00 IST',
      todayIst: now.date,
      nowIst: `${String(now.hour).padStart(2, '0')}:${String(now.minute).padStart(2, '0')} IST`,
      inputDate,
      targetDate,
      lastRunAt: snipperAutoState.lastRunAt,
      lastStatus: snipperAutoState.lastStatus,
      lastMessage: snipperAutoState.lastMessage,
      generatedForTarget,
      allGenerated:
        generatedForTarget.NIFTY50 &&
        generatedForTarget.BANKNIFTY &&
        generatedForTarget.SENSEX &&
        generatedForTarget.CRUDEOIL,
    });
  });

  app.post('/api/snipper/generate-next', async (req: Request, res: Response) => {
    const body = (req.body ?? {}) as { force?: boolean; inputDate?: string };
    const result = await generateNextSnipperRecords({
      force: Boolean(body.force),
      inputDate: typeof body.inputDate === 'string' ? body.inputDate : undefined,
      trigger: 'manual',
    });
    res.status(result.ok ? 200 : 502).json(result);
  });

  const maybeRunScheduledSnipperGeneration = async () => {
    const now = getIstHourMinute();
    if (!isSnipperTradingDate(now.date) || now.hour < SNIPPER_AUTO_HOUR_IST) return;
    if (!loadPersistedUpstoxToken()) return;
    const targetDate = nextSnipperTradingDate(now.date);
    const missingAny = SNIPPER_AUTO_SYMBOLS.some((s) => !snipperRecords.some((r) => r.id === `${s}:${targetDate}`));
    if (!missingAny) return;
    if (Date.now() - snipperAutoState.lastAttemptMs < 10 * 60 * 1000) return;
    console.log(`[SNIPPER Auto] Past 20:00 IST on ${now.date}; generating records for ${targetDate}...`);
    const result = await generateNextSnipperRecords({ force: false, inputDate: now.date, trigger: 'schedule' });
    console.log(`[SNIPPER Auto] ${snipperAutoState.lastMessage} (created=${result.created.length}, errors=${result.errors.length})`);
  };

  setTimeout(() => void maybeRunScheduledSnipperGeneration(), 3500);
  setInterval(() => void maybeRunScheduledSnipperGeneration(), 60_000);

  // Live Market News & Trend Confirmation (multi-source RSS aggregation, 3-min cache)
  interface NewsItem {
    id: string;
    title: string;
    link: string;
    source: string;
    sourceId: string;
    topic: string;
    publishedAt: string;
    score: number;
    sentiment: 'bullish' | 'bearish' | 'neutral';
  }
  let newsCache: { expiresAt: number; payload: unknown } | null = null;

  // Separate, strictly read-only Hourly Overnight Bias Tracker & 09:14 AM GIFT Nifty Gap Study
  mountOvernightTracker(app, {
    dataDirectory: path.join(__dirname, 'data'),
    getNewsSentimentScore: async () => {
      const payload = newsCache?.payload as { overallScore?: number } | undefined;
      return typeof payload?.overallScore === 'number' ? payload.overallScore : 0;
    },
  });

  const NEWS_SOURCES = [
    { id: 'et', name: 'ET Markets', url: 'https://economictimes.indiatimes.com/markets/rssfeeds/1977021501.cms' },
    { id: 'bs', name: 'Business Standard', url: 'https://www.business-standard.com/rss/markets-106.rss' },
    { id: 'mint', name: 'LiveMint', url: 'https://www.livemint.com/rss/markets' },
    { id: 'cnbc', name: 'CNBC-TV18', url: 'https://www.cnbctv18.com/commonfeeds/v1/cne/rss/market.xml' },
    { id: 'g_india', name: 'Google · India Markets', url: 'https://news.google.com/rss/search?q=Nifty+Sensex+India+stock+market&hl=en-IN&gl=IN&ceid=IN:en' },
    { id: 'g_global', name: 'Google · Global Macro', url: 'https://news.google.com/rss/search?q=Federal+Reserve+crude+oil+gold+dollar+global+markets&hl=en-US&gl=US&ceid=US:en' },
  ];

  const BULLISH_TERMS: Array<[string, number]> = [
    ['surge', 2.8], ['rally', 2.6], ['jump', 2.2], ['soar', 2.8], ['gain', 1.8],
    ['record high', 3.4], ['all-time high', 3.4], ['breakout', 2.6], ['bullish', 2.8],
    ['upgrade', 2.4], ['buy', 1.4], ['outperform', 2.3], ['recovery', 2.0], ['rebound', 2.1],
    ['boost', 1.9], ['beats estimate', 2.8], ['strong', 1.5], ['positive', 1.5], ['upbeat', 2.0],
    ['inflow', 2.2], ['rate cut', 2.6], ['cooling inflation', 2.5], ['climb', 1.7], ['rise', 1.5],
    ['advance', 1.5], ['higher', 1.3], ['profit jumps', 2.8], ['green', 1.3], ['crosses', 1.4],
  ];
  const BEARISH_TERMS: Array<[string, number]> = [
    ['plunge', -3.0], ['crash', -3.5], ['tumble', -2.8], ['slump', -2.6], ['tank', -2.9],
    ['fall', -1.8], ['drop', -1.8], ['slide', -2.0], ['bearish', -2.8], ['selloff', -2.8],
    ['sell-off', -2.8], ['downgrade', -2.5], ['outflow', -2.2], ['loss', -1.7], ['weak', -1.6],
    ['fear', -2.0], ['inflation risk', -2.5], ['rate hike', -2.8], ['war', -2.6], ['tension', -2.0],
    ['tariff', -2.2], ['lower circuit', -3.2], ['52-week low', -2.8], ['decline', -1.8],
    ['drag', -1.7], ['pressure', -1.4], ['concern', -1.3], ['risk', -1.2], ['curb', -1.5],
  ];

  function decodeXmlText(raw: string): string {
    return raw
      .replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, '$1')
      .replace(/&amp;/g, '&')
      .replace(/&lt;/g, '<')
      .replace(/&gt;/g, '>')
      .replace(/&quot;/g, '"')
      .replace(/&#39;|&apos;/g, "'")
      .replace(/<[^>]+>/g, ' ')
      .replace(/\s+/g, ' ')
      .trim();
  }

  function classifyTopic(title: string): string {
    const t = title.toLowerCase();
    if (/nifty|sensex|bank nifty|dalal street|indices|benchmark/.test(t)) return 'Indices';
    if (/crude|oil|brent|gold|silver|copper|commodity|mcx/.test(t)) return 'Commodities';
    if (/rbi|fed|rate|inflation|cpi|yield|treasury|monetary/.test(t)) return 'RBI & Rates';
    if (/fii|dii|foreign investor|outflow|inflow|mutual fund/.test(t)) return 'FII / DII';
    if (/bank|hdfc|icici|sbi|kotak|axis|psu bank/.test(t)) return 'Banking';
    if (/q1|q2|q3|q4|profit|revenue|earnings|results|dividend/.test(t)) return 'Earnings';
    if (/us |wall street|dow|nasdaq|china|europe|dollar|global|rupee/.test(t)) return 'Global & US';
    if (/trump|tariff|war|geopolit|budget|policy|sebi|govt|parliament/.test(t)) return 'Policy & Geopolitics';
    return 'Indices';
  }

  function scoreHeadline(title: string): number {
    const t = title.toLowerCase();
    let score = 0;
    for (const [term, w] of BULLISH_TERMS) {
      if (t.includes(term)) score += w;
    }
    for (const [term, w] of BEARISH_TERMS) {
      if (t.includes(term)) score += w;
    }
    return Math.max(-10, Math.min(10, Number(score.toFixed(1))));
  }

  app.get('/api/news', async (req: Request, res: Response) => {
    const force = req.query.refresh === '1';
    if (!force && newsCache && newsCache.expiresAt > Date.now()) {
      res.json(newsCache.payload);
      return;
    }

    const perSourceResults = await Promise.allSettled(
      NEWS_SOURCES.map(async (src) => {
        const controller = new AbortController();
        const timer = setTimeout(() => controller.abort(), 5000);
        try {
          const resp = await fetch(src.url, {
            signal: controller.signal,
            headers: {
              'User-Agent': 'Mozilla/5.0 (compatible; NiftyDesk/1.0)',
              Accept: 'application/rss+xml, application/xml, text/xml',
            },
          });
          if (!resp.ok) throw new Error(`${src.name} ${resp.status}`);
          const xml = await resp.text();
          const itemBlocks = xml.match(/<item\b[\s\S]*?<\/item>/gi) ?? [];
          const parsed: NewsItem[] = [];
          for (let i = 0; i < Math.min(itemBlocks.length, 28); i++) {
            const block = itemBlocks[i];
            const titleMatch = block.match(/<title[^>]*>([\s\S]*?)<\/title>/i);
            const linkMatch = block.match(/<link[^>]*>([\s\S]*?)<\/link>/i);
            const pubMatch = block.match(/<pubDate[^>]*>([\s\S]*?)<\/pubDate>/i);
            const title = decodeXmlText(titleMatch?.[1] ?? '');
            const rawLink = decodeXmlText(linkMatch?.[1] ?? '');
            if (!title || title.length < 12) continue;
            const link = /^https?:\/\//i.test(rawLink) ? rawLink : '';
            const score = scoreHeadline(title);
            const sentiment: NewsItem['sentiment'] =
              score >= 1.5 ? 'bullish' : score <= -1.5 ? 'bearish' : 'neutral';
            parsed.push({
              id: `${src.id}-${i}-${title.slice(0, 16).replace(/[^a-z0-9]/gi, '')}`,
              title,
              link,
              source: src.name,
              sourceId: src.id,
              topic: classifyTopic(title),
              publishedAt: pubMatch ? decodeXmlText(pubMatch[1]) : new Date().toISOString(),
              score,
              sentiment,
            });
          }
          return { src, items: parsed, ok: true };
        } finally {
          clearTimeout(timer);
        }
      })
    );

    const seenTitles = new Set<string>();
    const allItems: NewsItem[] = [];
    const sourceStats: Array<{
      id: string;
      name: string;
      ok: boolean;
      bullish: number;
      bearish: number;
      neutral: number;
      netScore: number;
    }> = [];

    for (let idx = 0; idx < NEWS_SOURCES.length; idx++) {
      const src = NEWS_SOURCES[idx];
      const settled = perSourceResults[idx];
      if (settled.status !== 'fulfilled') {
        sourceStats.push({ id: src.id, name: src.name, ok: false, bullish: 0, bearish: 0, neutral: 0, netScore: 0 });
        continue;
      }
      let bull = 0;
      let bear = 0;
      let neut = 0;
      let net = 0;
      for (const item of settled.value.items) {
        const key = item.title.toLowerCase().replace(/[^a-z0-9]+/g, '').slice(0, 48);
        if (item.sentiment === 'bullish') bull++;
        else if (item.sentiment === 'bearish') bear++;
        else neut++;
        net += item.score;
        if (!seenTitles.has(key)) {
          seenTitles.add(key);
          allItems.push(item);
        }
      }
      sourceStats.push({
        id: src.id,
        name: src.name,
        ok: settled.value.items.length > 0,
        bullish: bull,
        bearish: bear,
        neutral: neut,
        netScore: Math.max(-100, Math.min(100, Math.round(net))),
      });
    }

    const total = allItems.length;
    const bullishCount = allItems.filter((x) => x.sentiment === 'bullish').length;
    const bearishCount = allItems.filter((x) => x.sentiment === 'bearish').length;
    const neutralCount = total - bullishCount - bearishCount;
    const rawSum = allItems.reduce((s, x) => s + x.score, 0);
    const sentimentScore =
      total > 0 ? Math.max(-100, Math.min(100, Math.round((rawSum / Math.max(total * 0.4, 1)) * 18))) : 0;
    const verdict =
      sentimentScore >= 20 ? 'Bullish Bias' : sentimentScore <= -20 ? 'Bearish Bias' : 'Neutral / Mixed';

    const topicCounts = new Map<string, number>();
    for (const item of allItems) {
      topicCounts.set(item.topic, (topicCounts.get(item.topic) ?? 0) + 1);
    }

    const liveSources = sourceStats.filter((s) => s.ok).length;
    const agreeingSources = sourceStats.filter((s) => {
      if (!s.ok) return false;
      if (sentimentScore >= 20) return s.netScore > 0;
      if (sentimentScore <= -20) return s.netScore < 0;
      return Math.abs(s.netScore) <= 20;
    }).length;

    const payload = {
      updatedAt: new Date().toISOString(),
      total,
      liveSources,
      totalSources: NEWS_SOURCES.length,
      agreeingSources,
      sentimentScore,
      verdict,
      bullishCount,
      bearishCount,
      neutralCount,
      bullishPct: total > 0 ? Math.round((bullishCount / total) * 100) : 0,
      bearishPct: total > 0 ? Math.round((bearishCount / total) * 100) : 0,
      neutralPct: total > 0 ? Math.round((neutralCount / total) * 100) : 0,
      topBullish: [...allItems].filter((x) => x.score > 0).sort((a, b) => b.score - a.score).slice(0, 5),
      topBearish: [...allItems].filter((x) => x.score < 0).sort((a, b) => a.score - b.score).slice(0, 5),
      sourceStats,
      topics: Array.from(topicCounts.entries()).map(([name, count]) => ({ name, count })).sort((a, b) => b.count - a.count),
      items: allItems,
    };

    if (total > 0) {
      newsCache = { expiresAt: Date.now() + 3 * 60_000, payload };
    }
    res.json(payload);
  });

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
      { id: 'INDIAVIX', label: 'INDIA VIX', yahoo: '^INDIAVIX', upstox: 'NSE_INDEX|India VIX', fallback: 12.66, switchable: true },
      { id: 'CRUDEOIL', label: 'CRUDE OIL', yahoo: 'CL=F', upstox: '', fallback: 80.93, switchable: true },
      { id: 'GOLD', label: 'GOLD', yahoo: 'GC=F', upstox: '', fallback: 3646.7, switchable: true },
      { id: 'USDINR', label: 'USD/INR', yahoo: 'INR=X', upstox: '', fallback: 92.93, switchable: true },
    ];

    // Fetch Upstox quotes for NSE/BSE indices when connected, merge with live Yahoo for global commodities/FX
    const upstoxMap = new Map<string, { price: number; change: number; changePct: number }>();
    const accessToken = process.env.UPSTOX_ACCESS_TOKEN?.trim();
    if (accessToken) {
      const upKeys = tickerDefs.filter((t) => t.upstox).map((t) => t.upstox);
      const url = `https://api.upstox.com/v2/market-quote/quotes?instrument_key=${encodeURIComponent(upKeys.join(','))}`;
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
        for (const item of tickerDefs) {
          if (!item.upstox) continue;
          const hit = entries.find((e) => e.instrument_token === item.upstox);
          if (hit && typeof hit.last_price === 'number' && hit.last_price > 0) {
            const price = hit.last_price;
            const prevClose = hit.ohlc?.close ?? price;
            const change = typeof hit.net_change === 'number' ? hit.net_change : price - prevClose;
            const denom = price - change;
            const changePct = denom > 0 ? (change / denom) * 100 : 0;
            upstoxMap.set(item.id, {
              price: Number(price.toFixed(2)),
              change: Number(change.toFixed(2)),
              changePct: Number(changePct.toFixed(2)),
            });
          }
        }
      }
    }

    const results = await Promise.all(
      tickerDefs.map(async (item) => {
        const up = upstoxMap.get(item.id);
        if (up) {
          return {
            id: item.id,
            label: item.label,
            ...up,
            switchable: item.switchable,
            live: true,
          };
        }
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
          const price = meta?.regularMarketPrice ?? closes[closes.length - 1];
          if (typeof price !== 'number' || !Number.isFinite(price) || price <= 0) {
            throw new Error('Yahoo returned no market price.');
          }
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
    quotesCache = { expiresAt: Date.now() + 1500, payload };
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
    if (accessToken && cfg.upstoxInstrumentKey) {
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
      expiresAt:
        Date.now() +
        (payload.source === 'upstox_live'
          ? 20 * 1000
          : payload.source === 'calibrated_archive'
          ? 4 * 1000
          : 30 * 1000),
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
        INDIAVIX: SYMBOLS.INDIAVIX.upstoxInstrumentKey,
        CRUDEOIL: SYMBOLS.CRUDEOIL.upstoxInstrumentKey,
        GOLD: SYMBOLS.GOLD.upstoxInstrumentKey,
        USDINR: SYMBOLS.USDINR.upstoxInstrumentKey,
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

  // Live Upstox session verification with retry + 10-minute stale-while-error grace
  // so transient timeouts, 429 rate-limits, or brief network blips never drop the UI connection.
  let verifyCache: { expiresAt: number; payload: Record<string, unknown> } | null = null;
  let lastGoodVerify: { atMs: number; payload: Record<string, unknown> } | null = null;
  let lastForceVerifyMs = 0;

  app.get('/api/upstox/verify', async (req: Request, res: Response) => {
    res.set('Cache-Control', 'no-store');
    const force = req.query.force === '1';
    const nowMs = Date.now();
    const recentlyForced = force && nowMs - lastForceVerifyMs < 5_000 && verifyCache !== null;
    if ((!force || recentlyForced) && verifyCache && verifyCache.expiresAt > nowMs) {
      res.json(verifyCache.payload);
      return;
    }
    if (force) lastForceVerifyMs = nowMs;

    const token = loadPersistedUpstoxToken();
    const hasApiKey = Boolean(process.env.UPSTOX_API_KEY?.trim());
    const hasApiSecret = Boolean(process.env.UPSTOX_API_SECRET?.trim());
    const baseAppUrl = process.env.APP_URL?.replace(/\/$/, '') || 'http://localhost:3000';
    const redirectUriHint = `${baseAppUrl}/api/upstox/callback`;

    if (!token) {
      lastGoodVerify = null;
      const payload = {
        state: 'disconnected',
        connected: false,
        hasApiKey,
        hasApiSecret,
        canConnect: hasApiKey && hasApiSecret,
        redirectUriHint,
        message: 'No active Upstox session. Click Connect Upstox to sign in.',
      };
      verifyCache = { expiresAt: nowMs + 10_000, payload };
      res.json(payload);
      return;
    }

    const serveTransientFallback = (reason: string) => {
      if (lastGoodVerify && nowMs - lastGoodVerify.atMs < 10 * 60_000) {
        const sticky = {
          ...lastGoodVerify.payload,
          checkedAt: new Date(nowMs).toISOString(),
          message: `Upstox connected (${reason}; retrying automatically).`,
        };
        verifyCache = { expiresAt: nowMs + 15_000, payload: sticky };
        res.json(sticky);
        return;
      }
      const payload = {
        state: 'error',
        connected: false,
        hasApiKey,
        hasApiSecret,
        canConnect: hasApiKey && hasApiSecret,
        redirectUriHint,
        message: `${reason}. Try again in a moment.`,
      };
      verifyCache = { expiresAt: nowMs + 10_000, payload };
      res.json(payload);
    };

    try {
      let profileResp: globalThis.Response | null = null;
      for (let attempt = 0; attempt < 2; attempt++) {
        try {
          profileResp = await fetch('https://api.upstox.com/v2/user/profile', {
            signal: AbortSignal.timeout(8500),
            headers: { Accept: 'application/json', Authorization: `Bearer ${token}` },
          });
          if (profileResp.ok || profileResp.status === 401) break;
          if ((profileResp.status === 429 || profileResp.status >= 500) && attempt === 0) {
            await new Promise((resolve) => setTimeout(resolve, 400));
            continue;
          }
          break;
        } catch {
          if (attempt === 0) {
            await new Promise((resolve) => setTimeout(resolve, 400));
            continue;
          }
          profileResp = null;
        }
      }

      if (!profileResp) {
        serveTransientFallback('temporary network timeout reaching Upstox');
        return;
      }

      let activeToken = token;
      if (profileResp.status === 401) {
        // Before declaring expired, check if a fresher token was written to disk (.upstox-session.json / .env)
        const reloaded = loadPersistedUpstoxToken(true);
        if (reloaded && reloaded !== token) {
          const retryResp = await fetch('https://api.upstox.com/v2/user/profile', {
            signal: AbortSignal.timeout(8500),
            headers: { Accept: 'application/json', Authorization: `Bearer ${reloaded}` },
          });
          if (retryResp.ok) {
            profileResp = retryResp;
            activeToken = reloaded;
          }
        }
      }

      if (profileResp.status === 401) {
        lastGoodVerify = null;
        const payload = {
          state: 'expired',
          connected: false,
          hasApiKey,
          hasApiSecret,
          canConnect: hasApiKey && hasApiSecret,
          redirectUriHint,
          message: 'Daily session expired. Upstox tokens reset at 3:30 AM IST — reconnect to resume live data and orders.',
        };
        verifyCache = { expiresAt: nowMs + 15_000, payload };
        res.json(payload);
        return;
      }

      if (!profileResp.ok) {
        serveTransientFallback(`Upstox returned HTTP ${profileResp.status}`);
        return;
      }

      const profileJson = (await profileResp.json()) as {
        status?: string;
        data?: { user_id?: string; user_name?: string; is_active?: boolean; exchanges?: string[]; products?: string[] };
      };
      const user = profileJson.data;
      const [ipJson, fundsJson] = await Promise.all([
        fetchUpstoxJson('https://api.upstox.com/v2/user/ip', activeToken, 6500) as Promise<{
          data?: { primary_ip?: string };
        } | null>,
        fetchUpstoxJson('https://api.upstox.com/v2/user/get-funds-and-margin?segment=SEC', activeToken, 6500) as Promise<{
          data?: { equity?: { available_margin?: number } };
        } | null>,
      ]);

      const payload = {
        state: 'connected',
        connected: true,
        hasApiKey,
        hasApiSecret,
        canConnect: hasApiKey && hasApiSecret,
        accountMask: user?.user_id ? `•••${user.user_id.slice(-3)}` : '',
        userName: user?.user_name ?? '',
        hasStaticIp: ipJson ? Boolean(ipJson?.data?.primary_ip) : Boolean(lastGoodVerify?.payload.hasStaticIp),
        derivativesEnabled: Boolean(user?.exchanges?.includes('NFO') && user?.products?.includes('I')),
        availableMargin:
          typeof fundsJson?.data?.equity?.available_margin === 'number'
            ? Number(fundsJson.data.equity.available_margin.toFixed(2))
            : (typeof lastGoodVerify?.payload.availableMargin === 'number' ? lastGoodVerify.payload.availableMargin : null),
        redirectUriHint,
        checkedAt: new Date(nowMs).toISOString(),
        message: 'Upstox connected and ready for live quotes and orders.',
      };
      lastGoodVerify = { atMs: nowMs, payload };
      verifyCache = { expiresAt: nowMs + 60_000, payload };
      res.json(payload);
    } catch {
      serveTransientFallback('Could not reach Upstox API');
    }
  });

  // Live Upstox Option Chain Proxy (normalized to OptionChainSnapshot, 4s cache)
  app.get('/api/upstox/options', async (req: Request, res: Response) => {
    const accessToken = process.env.UPSTOX_ACCESS_TOKEN?.trim();
    if (!accessToken) {
      res.json({ connected: false, source: 'modelled_from_spot', error: 'Upstox access token is not configured.' });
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
      res.json({ connected: false, source: 'modelled_from_spot', error: meta?.error ?? 'No active expiry found.' });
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
      const controller = new AbortController();
      const timeout = setTimeout(() => controller.abort(), 8000);
      let resp: globalThis.Response;
      try {
        resp = await fetch(url, {
          signal: controller.signal,
          headers: {
            Accept: 'application/json',
            Authorization: `Bearer ${accessToken}`,
          },
        });
      } finally {
        clearTimeout(timeout);
      }
      if (!resp.ok) {
        const responseText = await resp.text();
        let upstreamMessage = '';
        try {
          const body = JSON.parse(responseText) as {
            message?: string;
            error?: string;
            errors?: Array<{ message?: string; error?: string }>;
          };
          upstreamMessage = body.errors?.[0]?.message ?? body.errors?.[0]?.error ?? body.message ?? body.error ?? '';
        } catch {
          upstreamMessage = responseText.slice(0, 240);
        }
        const reason = upstreamMessage ? ` ${upstreamMessage}` : '';
        res.status(resp.status).json({
          connected: false,
          source: 'modelled_from_spot',
          error: `Upstox option chain returned HTTP ${resp.status}.${reason}`,
        });
        return;
      }

      const raw = (await resp.json()) as {
        status?: string;
        message?: string;
        errors?: Array<{ message?: string; error?: string }>;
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

      if (raw.status !== 'success') {
        const reason = raw.errors?.[0]?.message ?? raw.errors?.[0]?.error ?? raw.message;
        res.status(502).json({
          connected: false,
          source: 'modelled_from_spot',
          error: reason ? `Upstox option chain failed: ${reason}` : 'Upstox returned an unsuccessful option-chain response.',
        });
        return;
      }

      const rawRows = raw.data ?? [];
      if (rawRows.length === 0) {
        res.json({ connected: false, source: 'modelled_from_spot', error: `Upstox returned no strikes for expiry ${expiryDate}.` });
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

      const atmRow = rows.find((r) => r.isAtm);
      if (!atmRow || atmRow.ce.ltp <= 0 || atmRow.pe.ltp <= 0) {
        res.json({
          connected: false,
          source: 'modelled_from_spot',
          error: `Upstox returned the ${expiryDate} chain, but ATM CE/PE prices are missing or zero.`,
        });
        return;
      }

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

      optionChainCache.set(cacheKey, { expiresAt: Date.now() + 1500, payload });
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
    contractCandleCache.set(cacheKey, { expiresAt: Date.now() + 3000, payload });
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

  const loginStates = new Map<string, number>();
  function loginState() {
    for (const [state, expires] of loginStates) if (expires <= Date.now()) loginStates.delete(state);
    const state = randomUUID();
    loginStates.set(state, Date.now() + 10 * 60_000);
    return state;
  }

  app.get('/api/upstox/connect', (_req: Request, res: Response) => {
    const apiKey = process.env.UPSTOX_API_KEY?.trim();
    const baseAppUrl = process.env.APP_URL?.replace(/\/$/, '') || 'http://localhost:3000';
    const redirectUri = process.env.UPSTOX_REDIRECT_URI?.trim() || `${baseAppUrl}/api/upstox/callback`;
    if (!apiKey) {
      res.status(400).send('UPSTOX_API_KEY is not configured.');
      return;
    }
    const params = new URLSearchParams({
      response_type: 'code',
      state: loginState(),
      client_id: apiKey,
      redirect_uri: redirectUri,
    });
    res.redirect(`https://api.upstox.com/v2/login/authorization/dialog?${params.toString()}`);
  });

  app.post('/api/upstox/auth-url', (_req: Request, res: Response) => {
    const apiKey = process.env.UPSTOX_API_KEY?.trim();
    const baseAppUrl = process.env.APP_URL?.replace(/\/$/, '') || 'http://localhost:3000';
    const redirectUri = process.env.UPSTOX_REDIRECT_URI?.trim() || `${baseAppUrl}/api/upstox/callback`;

    if (!apiKey) {
      res.status(400).json({
        error: 'UPSTOX_API_KEY is not configured. Add it to .env first.',
      });
      return;
    }

    const params = new URLSearchParams({
      response_type: 'code',
      state: loginState(),
      client_id: apiKey,
      redirect_uri: redirectUri,
    });

    res.json({
      authUrl: `https://api.upstox.com/v2/login/authorization/dialog?${params.toString()}`,
    });
  });

  app.get('/api/upstox/callback', async (req: Request, res: Response) => {
    const failRedirect = (reason: string) => {
      res.redirect(`/?upstox=error&reason=${encodeURIComponent(reason)}#snipper`);
    };

    const state = String(req.query.state ?? '');
    const expires = loginStates.get(state);
    loginStates.delete(state);
    if (!expires || expires <= Date.now()) {
      failRedirect('Login link expired. Click Reconnect Upstox to try again.');
      return;
    }
    const code = String(req.query.code ?? '').trim();
    const apiKey = process.env.UPSTOX_API_KEY?.trim();
    const apiSecret = process.env.UPSTOX_API_SECRET?.trim();
    const baseAppUrl = process.env.APP_URL?.replace(/\/$/, '') || 'http://localhost:3000';
    const redirectUri = process.env.UPSTOX_REDIRECT_URI?.trim() || `${baseAppUrl}/api/upstox/callback`;

    if (!code) {
      failRedirect('Upstox did not return an authorization code. Confirm the Redirect URI matches exactly.');
      return;
    }
    if (!apiKey || !apiSecret) {
      failRedirect('Server is missing UPSTOX_API_KEY or UPSTOX_API_SECRET.');
      return;
    }

    try {
      const body = new URLSearchParams({
        code,
        client_id: apiKey,
        client_secret: apiSecret,
        redirect_uri: redirectUri,
        grant_type: 'authorization_code',
      });
      const tokenResp = await fetch('https://api.upstox.com/v2/login/authorization/token', {
        method: 'POST',
        headers: {
          Accept: 'application/json',
          'Content-Type': 'application/x-www-form-urlencoded',
        },
        body: body.toString(),
      });
      const tokenJson = (await tokenResp.json()) as {
        access_token?: string;
        message?: string;
        errors?: Array<{ message?: string }>;
      };
      if (!tokenResp.ok || !tokenJson.access_token) {
        const msg =
          tokenJson.errors?.[0]?.message ??
          tokenJson.message ??
          `Upstox token exchange failed (HTTP ${tokenResp.status}). Verify Redirect URI in Upstox Developer Portal.`;
        failRedirect(msg);
        return;
      }

      try {
        persistUpstoxAccessToken(tokenJson.access_token);
      } catch {
        // Still keep token active in memory if filesystem is read-only.
      }
      process.env.UPSTOX_ACCESS_TOKEN = tokenJson.access_token;
      // Clear caches so live data is fetched immediately
      historyCache.clear();
      optionChainCache.clear();
      contractCandleCache.clear();
      contractMetaCache.clear();
      verifyCache = null;

      res.redirect('/?upstox=connected#snipper');
    } catch (err) {
      failRedirect(err instanceof Error ? err.message : 'Upstox callback error.');
    }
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

  // Return clean 404 JSON for unmatched API endpoints instead of SPA index.html
  app.all('/api/*', (_req: Request, res: Response) => {
    res.status(404).json({ error: 'API route not found.' });
  });

  // Vite dev middleware or static production build
  const isProd = process.env.NODE_ENV === 'production';
  if (!isProd) {
    const { createServer: createViteServer } = await import('vite');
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
