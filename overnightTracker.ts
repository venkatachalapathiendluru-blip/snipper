import type { Express, Request, Response } from 'express';
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { isSnipperTradingDate } from './src/engine/snipper.ts';

export interface GlobalCue {
  id: string;
  label: string;
  ticker: string;
  category: 'us' | 'asia' | 'commodity' | 'fx' | 'vol' | 'india';
  price: number;
  prevClose: number;
  changePct: number;
  weight: number;
  /** +1 if rising cue is bullish for NIFTY, -1 if rising cue is bearish (Crude, USDINR, VIX) */
  niftyPolarity: 1 | -1;
  contribution: number;
  updatedAt: string;
}

export interface OvernightSnapshot {
  id: string; // YYYY-MM-DDTHH
  sessionDate: string; // target NSE trading date
  capturedAt: string; // ISO
  istLabel: string; // e.g. "30 Dec 19:00 IST"
  istHour: number;
  kind: 'hourly' | 'preopen_0914' | 'manual';
  niftyClose: number;
  giftProxyOpen: number;
  expectedGapPts: number;
  expectedGapPct: number;
  gapBucket: GapBucket;
  biasScore: number; // -100 to +100
  biasLabel: 'Bullish' | 'Mild Bullish' | 'Neutral' | 'Mild Bearish' | 'Bearish';
  newsSentimentScore: number;
  cues: GlobalCue[];
  note: string;
}

export type GapBucket =
  | 'big_gap_up'
  | 'mild_gap_up'
  | 'flat'
  | 'mild_gap_down'
  | 'big_gap_down';

export interface GapSampleRow {
  date: string;
  prevClose: number;
  open: number;
  high: number;
  low: number;
  close: number;
  gapPts: number;
  gapPct: number;
  openToClosePts: number;
  filled: boolean;
  continued: boolean;
  dayRangePts: number;
}

export interface GapBacktestResult {
  bucket: GapBucket;
  bucketLabel: string;
  totalSessionsAnalyzed: number;
  matchingSessions: number;
  gapFillPct: number;
  continuationPct: number;
  reversalPct: number;
  avgOpenToClosePts: number;
  avgOpenToClosePct: number;
  avgDayRangePts: number;
  playbook: string;
  allBuckets: Array<{
    bucket: GapBucket;
    label: string;
    count: number;
    gapFillPct: number;
    continuationPct: number;
    avgOpenToClosePts: number;
  }>;
  recentMatches: GapSampleRow[];
}

interface PersistedTrackerState {
  snapshots: OvernightSnapshot[];
  lastPreOpenDate: string | null;
  lastHourlyKey: string | null;
}

interface CueSpec {
  id: string;
  label: string;
  ticker: string;
  category: GlobalCue['category'];
  weight: number;
  niftyPolarity: 1 | -1;
}

const CUE_SPECS: CueSpec[] = [
  { id: 'es_fut', label: 'S&P 500 Fut', ticker: 'ES=F', category: 'us', weight: 28, niftyPolarity: 1 },
  { id: 'nasdaq', label: 'Nasdaq', ticker: '^IXIC', category: 'us', weight: 16, niftyPolarity: 1 },
  { id: 'nikkei', label: 'Nikkei 225', ticker: '^N225', category: 'asia', weight: 14, niftyPolarity: 1 },
  { id: 'hangseng', label: 'Hang Seng', ticker: '^HSI', category: 'asia', weight: 10, niftyPolarity: 1 },
  { id: 'crude', label: 'Crude Oil', ticker: 'CL=F', category: 'commodity', weight: 12, niftyPolarity: -1 },
  { id: 'gold', label: 'Gold Fut', ticker: 'GC=F', category: 'commodity', weight: 4, niftyPolarity: -1 },
  { id: 'usdinr', label: 'USD / INR', ticker: 'INR=X', category: 'fx', weight: 10, niftyPolarity: -1 },
  { id: 'indiavix', label: 'India VIX', ticker: '^INDIAVIX', category: 'vol', weight: 6, niftyPolarity: -1 },
];

const BUCKET_LABELS: Record<GapBucket, string> = {
  big_gap_up: 'Big Gap-Up (≥ +0.60%)',
  mild_gap_up: 'Mild Gap-Up (+0.20% to +0.59%)',
  flat: 'Flat Open (−0.19% to +0.19%)',
  mild_gap_down: 'Mild Gap-Down (−0.59% to −0.20%)',
  big_gap_down: 'Big Gap-Down (≤ −0.60%)',
};

const round2 = (n: number) => Math.round(n * 100) / 100;
const clamp = (n: number, min: number, max: number) => Math.max(min, Math.min(max, n));

function getIstParts(ms = Date.now()): {
  date: string;
  hour: number;
  minute: number;
  minutesOfDay: number;
  label: string;
  dayOfWeek: number;
} {
  const d = new Date(ms);
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Kolkata',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
  }).formatToParts(d);
  const pick = (t: string) => parts.find((p) => p.type === t)?.value ?? '00';
  const date = `${pick('year')}-${pick('month')}-${pick('day')}`;
  const hour = Number(pick('hour')) % 24;
  const minute = Number(pick('minute'));
  const dayOfWeek = new Date(`${date}T00:00:00.000Z`).getUTCDay();
  const label = `${d.toLocaleDateString('en-IN', {
    timeZone: 'Asia/Kolkata',
    day: '2-digit',
    month: 'short',
  })} ${String(hour).padStart(2, '0')}:${String(minute).padStart(2, '0')} IST`;
  return { date, hour, minute, minutesOfDay: hour * 60 + minute, label, dayOfWeek };
}

function nextTradingDate(date: string): string {
  const cursor = new Date(`${date}T00:00:00.000Z`);
  for (let i = 1; i <= 15; i++) {
    cursor.setUTCDate(cursor.getUTCDate() + 1);
    const c = cursor.toISOString().slice(0, 10);
    if (isSnipperTradingDate(c)) return c;
  }
  return date;
}

function resolveTargetNseSession(): string {
  const ist = getIstParts();
  if (isSnipperTradingDate(ist.date) && ist.minutesOfDay < 15 * 60 + 30) {
    return ist.date;
  }
  return nextTradingDate(ist.date);
}

export function classifyGapBucket(gapPct: number): GapBucket {
  if (gapPct >= 0.6) return 'big_gap_up';
  if (gapPct >= 0.2) return 'mild_gap_up';
  if (gapPct <= -0.6) return 'big_gap_down';
  if (gapPct <= -0.2) return 'mild_gap_down';
  return 'flat';
}

function biasLabelFor(score: number): OvernightSnapshot['biasLabel'] {
  if (score >= 40) return 'Bullish';
  if (score >= 15) return 'Mild Bullish';
  if (score <= -40) return 'Bearish';
  if (score <= -15) return 'Mild Bearish';
  return 'Neutral';
}

interface YahooChartBar {
  time: number;
  open: number;
  high: number;
  low: number;
  close: number;
}

async function fetchYahooDailyQuote(ticker: string): Promise<{
  price: number;
  prevClose: number;
  changePct: number;
} | null> {
  try {
    const url = `https://query1.finance.yahoo.com/v8/finance/chart/${encodeURIComponent(ticker)}?interval=1d&range=7d`;
    const resp = await fetch(url, {
      headers: { 'User-Agent': 'Mozilla/5.0 NiftyDesk/1.0' },
      signal: AbortSignal.timeout(7000),
    });
    if (!resp.ok) return null;
    const json = (await resp.json()) as {
      chart?: {
        result?: Array<{
          meta?: { regularMarketPrice?: number; previousClose?: number; chartPreviousClose?: number };
          indicators?: { quote?: Array<{ close?: Array<number | null> }> };
        }>;
      };
    };
    const res = json.chart?.result?.[0];
    const meta = res?.meta;
    const rawCloses = (res?.indicators?.quote?.[0]?.close ?? []).filter(
      (v): v is number => typeof v === 'number' && Number.isFinite(v) && v > 0
    );
    const livePrice =
      typeof meta?.regularMarketPrice === 'number' && meta.regularMarketPrice > 0
        ? meta.regularMarketPrice
        : rawCloses[rawCloses.length - 1];
    if (!livePrice || livePrice <= 0) return null;

    // Pick true previous completed session close (avoid 7d chartPreviousClose distortion)
    let prevClose =
      rawCloses.length >= 2 ? rawCloses[rawCloses.length - 2] : meta?.previousClose ?? meta?.chartPreviousClose ?? livePrice;
    if (Math.abs(livePrice - rawCloses[rawCloses.length - 1]) / livePrice > 0.0005 && rawCloses.length >= 1) {
      prevClose = rawCloses[rawCloses.length - 1];
    }
    const changePct = prevClose > 0 ? ((livePrice - prevClose) / prevClose) * 100 : 0;
    return {
      price: round2(livePrice),
      prevClose: round2(prevClose),
      changePct: round2(changePct),
    };
  } catch {
    return null;
  }
}

async function fetchYahooDailyBars1Y(ticker: string): Promise<YahooChartBar[]> {
  try {
    const url = `https://query1.finance.yahoo.com/v8/finance/chart/${encodeURIComponent(ticker)}?interval=1d&range=1y`;
    const resp = await fetch(url, {
      headers: { 'User-Agent': 'Mozilla/5.0 NiftyDesk/1.0' },
      signal: AbortSignal.timeout(9000),
    });
    if (!resp.ok) return [];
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
            }>;
          };
        }>;
      };
    };
    const r = json.chart?.result?.[0];
    const ts = r?.timestamp ?? [];
    const q = r?.indicators?.quote?.[0];
    const bars: YahooChartBar[] = [];
    for (let i = 0; i < ts.length; i++) {
      const o = q?.open?.[i];
      const h = q?.high?.[i];
      const l = q?.low?.[i];
      const c = q?.close?.[i];
      if (
        typeof o === 'number' &&
        typeof h === 'number' &&
        typeof l === 'number' &&
        typeof c === 'number' &&
        o > 0 &&
        h >= l &&
        c > 0
      ) {
        bars.push({ time: ts[i], open: o, high: h, low: l, close: c });
      }
    }
    return bars;
  } catch {
    return [];
  }
}

export function runHistoricalGapBacktest(bars: YahooChartBar[], activeBucket: GapBucket): GapBacktestResult {
  const rowsByBucket: Record<GapBucket, GapSampleRow[]> = {
    big_gap_up: [],
    mild_gap_up: [],
    flat: [],
    mild_gap_down: [],
    big_gap_down: [],
  };

  for (let i = 1; i < bars.length; i++) {
    const prev = bars[i - 1];
    const cur = bars[i];
    const gapPts = round2(cur.open - prev.close);
    const gapPct = prev.close > 0 ? round2((gapPts / prev.close) * 100) : 0;
    const bucket = classifyGapBucket(gapPct);
    const openToClosePts = round2(cur.close - cur.open);
    const dayRangePts = round2(cur.high - cur.low);
    const filled =
      gapPts > 0
        ? cur.low <= prev.close
        : gapPts < 0
        ? cur.high >= prev.close
        : true;
    const continued =
      gapPts > 0
        ? cur.close > cur.open
        : gapPts < 0
        ? cur.close < cur.open
        : Math.abs(openToClosePts) <= cur.open * 0.002;
    const date = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Kolkata' }).format(
      new Date(cur.time * 1000)
    );
    rowsByBucket[bucket].push({
      date,
      prevClose: round2(prev.close),
      open: round2(cur.open),
      high: round2(cur.high),
      low: round2(cur.low),
      close: round2(cur.close),
      gapPts,
      gapPct,
      openToClosePts,
      filled,
      continued,
      dayRangePts,
    });
  }

  const pct = (n: number, d: number) => (d > 0 ? Math.round((n / d) * 100) : 0);
  const summarize = (list: GapSampleRow[]) => {
    const count = list.length;
    const fills = list.filter((r) => r.filled).length;
    const conts = list.filter((r) => r.continued).length;
    const avgOtc = count > 0 ? round2(list.reduce((s, r) => s + r.openToClosePts, 0) / count) : 0;
    const avgOtcPct =
      count > 0
        ? round2(list.reduce((s, r) => s + (r.openToClosePts / Math.max(1, r.open)) * 100, 0) / count)
        : 0;
    const avgRange = count > 0 ? round2(list.reduce((s, r) => s + r.dayRangePts, 0) / count) : 0;
    return {
      count,
      gapFillPct: pct(fills, count),
      continuationPct: pct(conts, count),
      reversalPct: count > 0 ? 100 - pct(conts, count) : 0,
      avgOpenToClosePts: avgOtc,
      avgOpenToClosePct: avgOtcPct,
      avgDayRangePts: avgRange,
    };
  };

  const bucketOrder: GapBucket[] = [
    'big_gap_up',
    'mild_gap_up',
    'flat',
    'mild_gap_down',
    'big_gap_down',
  ];
  const allBuckets = bucketOrder.map((b) => {
    const s = summarize(rowsByBucket[b]);
    return {
      bucket: b,
      label: BUCKET_LABELS[b],
      count: s.count,
      gapFillPct: s.gapFillPct,
      continuationPct: s.continuationPct,
      avgOpenToClosePts: s.avgOpenToClosePts,
    };
  });

  const activeRows = rowsByBucket[activeBucket];
  const s = summarize(activeRows);
  let playbook = 'Wait for the first 15m candle close (09:15–09:30 IST) and follow VWAP + ORB breakout direction.';
  if (s.count >= 5) {
    if (activeBucket === 'big_gap_up' || activeBucket === 'mild_gap_up') {
      playbook =
        s.gapFillPct >= 55
          ? `Historically ${s.gapFillPct}% of ${BUCKET_LABELS[activeBucket]} days filled the gap. Avoid chasing 09:15 highs — wait for pullback/rejection below ORH before choosing direction.`
          : `Historically ${s.continuationPct}% of ${BUCKET_LABELS[activeBucket]} days continued higher (only ${s.gapFillPct}% filled). Favor CE pullbacks toward VWAP/H2 instead of fading early.`;
    } else if (activeBucket === 'big_gap_down' || activeBucket === 'mild_gap_down') {
      playbook =
        s.gapFillPct >= 55
          ? `Historically ${s.gapFillPct}% of ${BUCKET_LABELS[activeBucket]} days bounced to fill the gap. Watch for opening sweep + reclaim above ORL before shorting.`
          : `Historically ${s.continuationPct}% of ${BUCKET_LABELS[activeBucket]} days extended lower (only ${s.gapFillPct}% filled). Favor PE breakdowns below L2/ORL with tight stops.`;
    } else {
      playbook = `Flat opens average ${s.avgDayRangePts.toFixed(0)} pts range. Let the 09:15–09:45 opening balance form and trade confirmed breakout past H2/L2.`;
    }
  }

  return {
    bucket: activeBucket,
    bucketLabel: BUCKET_LABELS[activeBucket],
    totalSessionsAnalyzed: Math.max(0, bars.length - 1),
    matchingSessions: s.count,
    gapFillPct: s.gapFillPct,
    continuationPct: s.continuationPct,
    reversalPct: s.reversalPct,
    avgOpenToClosePts: s.avgOpenToClosePts,
    avgOpenToClosePct: s.avgOpenToClosePct,
    avgDayRangePts: s.avgDayRangePts,
    playbook,
    allBuckets,
    recentMatches: [...activeRows].reverse().slice(0, 10),
  };
}

export interface OvernightTrackerDeps {
  dataDirectory: string;
  getNewsSentimentScore?: () => Promise<number>;
}

export function mountOvernightTracker(app: Express, deps: OvernightTrackerDeps) {
  const storePath = path.join(deps.dataDirectory, 'overnight-tracker.json');
  const MAX_SNAPSHOTS = 144; // ~6 days of hourly snapshots

  const loadState = (): PersistedTrackerState => {
    if (!existsSync(storePath)) {
      return { snapshots: [], lastPreOpenDate: null, lastHourlyKey: null };
    }
    try {
      const raw = JSON.parse(readFileSync(storePath, 'utf8')) as Partial<PersistedTrackerState>;
      return {
        snapshots: Array.isArray(raw.snapshots) ? raw.snapshots.slice(0, MAX_SNAPSHOTS) : [],
        lastPreOpenDate: typeof raw.lastPreOpenDate === 'string' ? raw.lastPreOpenDate : null,
        lastHourlyKey: typeof raw.lastHourlyKey === 'string' ? raw.lastHourlyKey : null,
      };
    } catch {
      return { snapshots: [], lastPreOpenDate: null, lastHourlyKey: null };
    }
  };

  const state = loadState();
  let cachedGapBars: { expiresAt: number; bars: YahooChartBar[] } | null = null;
  let inFlight = false;

  const saveState = () => {
    mkdirSync(deps.dataDirectory, { recursive: true });
    const tmp = `${storePath}.${process.pid}.tmp`;
    writeFileSync(tmp, `${JSON.stringify(state, null, 2)}\n`, 'utf8');
    renameSync(tmp, storePath);
  };

  const getDailyNiftyBars = async (): Promise<YahooChartBar[]> => {
    if (cachedGapBars && cachedGapBars.expiresAt > Date.now() && cachedGapBars.bars.length > 30) {
      return cachedGapBars.bars;
    }
    const bars = await fetchYahooDailyBars1Y('^NSEI');
    if (bars.length > 30) {
      cachedGapBars = { expiresAt: Date.now() + 6 * 60 * 60 * 1000, bars };
    }
    return bars;
  };

  const captureSnapshot = async (kind: OvernightSnapshot['kind']): Promise<OvernightSnapshot> => {
    const ist = getIstParts();
    const sessionDate = resolveTargetNseSession();

    const [niftyQ, newsScore, ...cueResults] = await Promise.all([
      fetchYahooDailyQuote('^NSEI'),
      deps.getNewsSentimentScore ? deps.getNewsSentimentScore().catch(() => 0) : Promise.resolve(0),
      ...CUE_SPECS.map((spec) => fetchYahooDailyQuote(spec.ticker)),
    ]);

    const niftyClose = niftyQ?.price ?? 25078.65;
    const nowIso = new Date().toISOString();

    const cues: GlobalCue[] = [];
    let weightedReturn = 0;
    let totalWeight = 0;
    let weightedNormScore = 0;

    CUE_SPECS.forEach((spec, idx) => {
      const q = cueResults[idx];
      if (!q) return;
      const effectivePct = clamp(q.changePct * spec.niftyPolarity, -4, 4);
      // Scale factor so 1% favorable move ≈ +60 score on that cue
      const cueNorm = clamp(effectivePct * 55, -100, 100);
      const contribution = round2((cueNorm * spec.weight) / 100);
      cues.push({
        id: spec.id,
        label: spec.label,
        ticker: spec.ticker,
        category: spec.category,
        price: q.price,
        prevClose: q.prevClose,
        changePct: q.changePct,
        weight: spec.weight,
        niftyPolarity: spec.niftyPolarity,
        contribution,
        updatedAt: nowIso,
      });
      weightedNormScore += cueNorm * spec.weight;
      totalWeight += spec.weight;
      // Only equity/oil/FX drive implied opening gap estimate
      if (spec.id === 'es_fut' || spec.id === 'nasdaq' || spec.id === 'nikkei' || spec.id === 'hangseng') {
        weightedReturn += q.changePct * (spec.weight / 100) * 0.65;
      } else if (spec.id === 'crude' || spec.id === 'usdinr') {
        weightedReturn += q.changePct * spec.niftyPolarity * (spec.weight / 100) * 0.35;
      }
    });

    // Blend news lightly (max ±10 pts)
    const clampedNews = clamp(newsScore, -10, 10);
    const rawBias = totalWeight > 0 ? weightedNormScore / totalWeight + clampedNews : clampedNews;
    const biasScore = Math.round(clamp(rawBias, -100, 100));
    const biasLabel = biasLabelFor(biasScore);

    // Implied GIFT Nifty proxy opening gap (% clamped safely to realistic overnight range ±2.2%)
    const expectedGapPct = round2(clamp(weightedReturn, -2.2, 2.2));
    const expectedGapPts = round2((niftyClose * expectedGapPct) / 100);
    const giftProxyOpen = round2(niftyClose + expectedGapPts);
    const gapBucket = classifyGapBucket(expectedGapPct);

    const id =
      kind === 'preopen_0914'
        ? `${ist.date}T09:14`
        : `${ist.date}T${String(ist.hour).padStart(2, '0')}`;

    const sign = expectedGapPts >= 0 ? '+' : '';
    const note =
      kind === 'preopen_0914'
        ? `09:14 AM IST Pre-Open Check · Implied GIFT/Open ${giftProxyOpen.toFixed(0)} (${sign}${expectedGapPts.toFixed(0)} pts / ${sign}${expectedGapPct.toFixed(2)}%) · ${biasLabel} bias (${biasScore}).`
        : `Overnight cue proxy · ${biasLabel} (${biasScore}) · Implied open ${giftProxyOpen.toFixed(0)} (${sign}${expectedGapPts.toFixed(0)} pts).`;

    const snapshot: OvernightSnapshot = {
      id,
      sessionDate,
      capturedAt: nowIso,
      istLabel: ist.label,
      istHour: ist.hour,
      kind,
      niftyClose,
      giftProxyOpen,
      expectedGapPts,
      expectedGapPct,
      gapBucket,
      biasScore,
      biasLabel,
      newsSentimentScore: round2(clampedNews),
      cues,
      note,
    };

    // Upsert by id so hourly refreshes update cleanly without duplicates
    const existingIdx = state.snapshots.findIndex((s) => s.id === id);
    if (existingIdx >= 0) {
      state.snapshots[existingIdx] = snapshot;
    } else {
      state.snapshots.unshift(snapshot);
    }
    state.snapshots = state.snapshots
      .sort((a, b) => b.capturedAt.localeCompare(a.capturedAt))
      .slice(0, MAX_SNAPSHOTS);
    if (kind === 'preopen_0914') state.lastPreOpenDate = ist.date;
    if (kind === 'hourly') state.lastHourlyKey = id;
    saveState();
    return snapshot;
  };

  // Hourly overnight scheduler (16:00 → 09:00 IST) + 09:14 AM pre-open check
  const runSchedulerTick = async () => {
    if (inFlight) return;
    const ist = getIstParts();
    const isOvernightHour = ist.hour >= 16 || ist.hour <= 8;
    const isPreOpenCheck =
      isSnipperTradingDate(ist.date) &&
      ist.minutesOfDay >= 9 * 60 + 5 &&
      ist.minutesOfDay <= 9 * 60 + 14 &&
      state.lastPreOpenDate !== ist.date;

    if (isPreOpenCheck) {
      inFlight = true;
      try {
        await captureSnapshot('preopen_0914');
      } finally {
        inFlight = false;
      }
      return;
    }

    const hourKey = `${ist.date}T${String(ist.hour).padStart(2, '0')}`;
    if (isOvernightHour && state.lastHourlyKey !== hourKey) {
      inFlight = true;
      try {
        await captureSnapshot('hourly');
      } finally {
        inFlight = false;
      }
    }
  };

  // Seed one real snapshot shortly after boot if store is empty
  setTimeout(() => {
    if (state.snapshots.length === 0) {
      void captureSnapshot('hourly');
    } else {
      void runSchedulerTick();
    }
  }, 4000).unref();

  setInterval(() => {
    void runSchedulerTick();
  }, 60_000).unref();

  app.get('/api/premarket/status', async (_req: Request, res: Response) => {
    res.set('Cache-Control', 'no-store');
    try {
      let latest = state.snapshots[0] ?? null;
      if (!latest) {
        latest = await captureSnapshot('manual');
      }
      const bars = await getDailyNiftyBars();
      const gapBacktest = runHistoricalGapBacktest(bars, latest.gapBucket);
      const latestPreOpen = state.snapshots.find((s) => s.kind === 'preopen_0914') ?? null;
      res.json({
        safetyMode: 'analysis_only_no_orders',
        scheduleNote: 'Auto-tracks hourly 16:00–09:00 IST + final GIFT Nifty check at 09:14 AM IST',
        istNow: getIstParts().label,
        targetSessionDate: resolveTargetNseSession(),
        latest,
        latestPreOpen,
        gapBacktest,
        history: state.snapshots.slice(0, 24),
      });
    } catch (err) {
      res.status(500).json({ error: err instanceof Error ? err.message : 'Failed to load pre-market status.' });
    }
  });

  app.post('/api/premarket/snapshot-now', async (_req: Request, res: Response) => {
    try {
      const snapshot = await captureSnapshot('hourly');
      const bars = await getDailyNiftyBars();
      const gapBacktest = runHistoricalGapBacktest(bars, snapshot.gapBucket);
      res.json({
        safetyMode: 'analysis_only_no_orders',
        scheduleNote: 'Auto-tracks hourly 16:00–09:00 IST + final GIFT Nifty check at 09:14 AM IST',
        istNow: getIstParts().label,
        targetSessionDate: resolveTargetNseSession(),
        latest: snapshot,
        latestPreOpen: state.snapshots.find((s) => s.kind === 'preopen_0914') ?? null,
        gapBacktest,
        history: state.snapshots.slice(0, 24),
      });
    } catch (err) {
      res.status(500).json({ error: err instanceof Error ? err.message : 'Snapshot capture failed.' });
    }
  });

  app.post('/api/premarket/check-now', async (_req: Request, res: Response) => {
    try {
      const snapshot = await captureSnapshot('preopen_0914');
      const bars = await getDailyNiftyBars();
      const gapBacktest = runHistoricalGapBacktest(bars, snapshot.gapBucket);
      res.json({
        safetyMode: 'analysis_only_no_orders',
        scheduleNote: 'Auto-tracks hourly 16:00–09:00 IST + final GIFT Nifty check at 09:14 AM IST',
        istNow: getIstParts().label,
        targetSessionDate: resolveTargetNseSession(),
        latest: snapshot,
        latestPreOpen: snapshot,
        gapBacktest,
        history: state.snapshots.slice(0, 24),
      });
    } catch (err) {
      res.status(500).json({ error: err instanceof Error ? err.message : 'Pre-open check failed.' });
    }
  });
}
