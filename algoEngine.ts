import type { Express, Request, Response } from 'express';
import { randomUUID } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, renameSync, unlinkSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { runStrategyAnalysis } from './src/engine/strategies.ts';
import { runBacktest } from './src/engine/backtester.ts';
import { closedHlcBars, detectHlcSignals, replayHlcSetups } from './src/engine/hlcReplay.ts';
import { getIstDateKey, getIstMinutesFromOpen, formatIstDateTime } from './src/engine/indicators.ts';
import { isSnipperTradingDate, type SnipperRecord } from './src/engine/snipper.ts';
import { detectCandlePatterns } from './src/engine/options.ts';
import {
  DEFAULT_ALGO_CONFIG,
  ALL_ALGO_STRATEGY_IDS,
  ALL_CANDLE_PATTERN_TAGS,
  ALGO_STRATEGY_CATALOG,
  type AlgoCandidateSignal,
  type AlgoConfig,
  type AlgoLogEvent,
  type AlgoMode,
  type AlgoPosition,
  type AlgoStatusResponse,
  type AlgoStrategyId,
  type AlgoSummary,
  type PatternEvalRow,
  type StrategyEvalRow,
} from './src/types/algo.ts';
import {
  DEFAULT_STRATEGY_PARAMS,
  type Candle,
  type StrategyId,
  type StrategyParameters,
  type SymbolId,
} from './src/types/trading.ts';

export interface AlgoSymbolMeta {
  id: SymbolId;
  displayName: string;
  upstoxInstrumentKey: string;
  lotSize: number;
  tickSize: number;
  basePrice: number;
}

interface PersistedAlgoState {
  config: AlgoConfig;
  positions: AlgoPosition[];
  logs: AlgoLogEvent[];
  processedSignalIds: string[];
  riskHaltedDate: string | null;
  profitLockedDate: string | null;
  lastScanAt: number | null;
  lastScanNote: string;
}

export interface AlgoEngineDeps {
  symbols: Record<SymbolId, AlgoSymbolMeta>;
  dataDirectory: string;
  getCandles: (symbol: SymbolId, interval: '5m' | '15m') => Promise<{ candles: Candle[]; source: string }>;
  getRangeCandles: (symbol: SymbolId, interval: '5m' | '15m', range: '1mo') => Promise<{ candles: Candle[]; source: string }>;
  getSnipperRecords: () => SnipperRecord[];
  getPairAutoArmedSymbol: () => SymbolId | null;
  stopPairAuto: () => void;
}

const VALID_SYMBOLS: SymbolId[] = ['NIFTY50', 'SENSEX', 'BANKNIFTY', 'CRUDEOIL'];
const ATM_OPTION_DELTA = 0.52;
const MAX_LOGS = 250;
const MAX_POSITIONS = 200;
const MAX_PROCESSED_IDS = 500;

const round2 = (n: number) => Math.round(n * 100) / 100;
const clampNum = (v: unknown, min: number, max: number, fallback: number): number => {
  const n = Number(v);
  if (!Number.isFinite(n)) return fallback;
  return Math.max(min, Math.min(max, n));
};
const accessToken = () => process.env.UPSTOX_ACCESS_TOKEN?.trim() || '';

const isCommoditySymbol = (symbol: SymbolId) =>
  symbol === 'CRUDEOIL' || symbol === 'GOLD' || symbol === 'USDINR';

const deltaForSymbol = (symbol: SymbolId) => (isCommoditySymbol(symbol) ? 1 : ATM_OPTION_DELTA);

function strikeStepFor(symbol: SymbolId): number {
  if (symbol === 'CRUDEOIL') return 1;
  return symbol === 'BANKNIFTY' || symbol === 'SENSEX' ? 100 : 50;
}

function estimateOptionPremium(spot: number, symbol: SymbolId): number {
  if (symbol === 'CRUDEOIL') return round2(spot);
  const pct = symbol === 'BANKNIFTY' ? 0.0046 : symbol === 'SENSEX' ? 0.0048 : 0.0042;
  return Math.max(15, round2(spot * pct));
}

function formatIstNowLabel(): string {
  const nowSec = Math.floor(Date.now() / 1000);
  return `${formatIstDateTime(nowSec)} IST`;
}

function getIstClock(): { date: string; minutesOfDay: number; dayOfWeek: number } {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Kolkata',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
  }).formatToParts(new Date());
  const pick = (t: string) => parts.find((p) => p.type === t)?.value ?? '00';
  const date = `${pick('year')}-${pick('month')}-${pick('day')}`;
  const hour = Number(pick('hour')) % 24;
  const minute = Number(pick('minute'));
  const dayOfWeek = new Date(`${date}T00:00:00.000Z`).getUTCDay();
  return { date, minutesOfDay: hour * 60 + minute, dayOfWeek };
}

function isSymbolMarketOpen(symbol: SymbolId): {
  open: boolean;
  date: string;
  minutes: number;
  hoursLabel: string;
} {
  const nowSec = Date.now() / 1000;
  const { date, minutesOfDay, dayOfWeek } = getIstClock();
  if (isCommoditySymbol(symbol)) {
    const isWeekday = dayOfWeek !== 0 && dayOfWeek !== 6;
    const open = isWeekday && minutesOfDay >= 9 * 60 && minutesOfDay < 23 * 60 + 30;
    return {
      open,
      date,
      minutes: minutesOfDay - 9 * 60,
      hoursLabel: '09:00–23:30 IST (Mon–Fri)',
    };
  }
  const minutes = getIstMinutesFromOpen(nowSec);
  const open = isSnipperTradingDate(date) && minutes >= 0 && minutes < 375;
  return {
    open,
    date,
    minutes,
    hoursLabel: '09:15–15:30 IST (NSE/BSE)',
  };
}

function isRegularMarketWindow(): { open: boolean; date: string; minutes: number } {
  const info = isSymbolMarketOpen('NIFTY50');
  return { open: info.open, date: info.date, minutes: info.minutes };
}

async function fetchUpstoxJson<T>(url: string, token: string, timeoutMs = 5500): Promise<T | null> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const resp = await fetch(url, {
      signal: controller.signal,
      headers: { Accept: 'application/json', Authorization: `Bearer ${token}` },
    });
    if (!resp.ok) return null;
    const json = (await resp.json()) as { status?: string; data?: T };
    return json.status === 'success' && json.data !== undefined ? json.data : null;
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

interface UpstoxContractRow {
  expiry: string;
  instrument_key: string;
  instrument_type: string;
  strike_price: number;
  lot_size: number;
  tick_size: number;
  trading_symbol: string;
}

interface UpstoxQuoteRow {
  instrument_token?: string;
  last_price?: number;
  timestamp?: string;
  depth?: { sell?: Array<{ price?: number }> };
}

async function resolveOptionQuote(
  token: string,
  symbol: SymbolId,
  meta: AlgoSymbolMeta,
  spot: number,
  optionType: 'CE' | 'PE',
  sessionDate: string
): Promise<{
  strike: number;
  tradingSymbol: string;
  instrumentKey?: string;
  lotSize: number;
  tickSize: number;
  askPrice: number;
  ltp: number;
  priceSource: 'upstox_live' | 'spot_delta_sim';
  quoteFresh: boolean;
}> {
  const step = strikeStepFor(symbol);
  const atmStrike = Math.round(spot / step) * step;
  if (isCommoditySymbol(symbol)) {
    const futuresPrice = round2(spot);
    return {
      strike: atmStrike,
      tradingSymbol: `${symbol} ${optionType === 'CE' ? 'LONG' : 'SHORT'} FUT (PAPER)`,
      lotSize: meta.lotSize,
      tickSize: meta.tickSize,
      askPrice: futuresPrice,
      ltp: futuresPrice,
      priceSource: 'spot_delta_sim',
      quoteFresh: true,
    };
  }
  const fallback = {
    strike: atmStrike,
    tradingSymbol: `${symbol} ${atmStrike} ${optionType} (SIM)`,
    lotSize: meta.lotSize,
    tickSize: meta.tickSize,
    askPrice: estimateOptionPremium(spot, symbol),
    ltp: estimateOptionPremium(spot, symbol),
    priceSource: 'spot_delta_sim' as const,
    quoteFresh: false,
  };

  if (!token) return fallback;

  const contracts = await fetchUpstoxJson<UpstoxContractRow[]>(
    `https://api.upstox.com/v2/option/contract?instrument_key=${encodeURIComponent(meta.upstoxInstrumentKey)}`,
    token
  );
  if (!contracts || contracts.length === 0) return fallback;

  const segment = symbol === 'SENSEX' ? 'BSE_FO|' : 'NSE_FO|';
  const eligible = contracts.filter(
    (c) =>
      c.instrument_key?.startsWith(segment) &&
      /^\d{4}-\d{2}-\d{2}$/.test(c.expiry) &&
      c.expiry >= sessionDate &&
      c.instrument_type === optionType
  );
  if (eligible.length === 0) return fallback;

  const nearestExpiry = eligible.map((c) => c.expiry).sort()[0];
  const atExpiry = eligible.filter((c) => c.expiry === nearestExpiry);
  const best = atExpiry.reduce((prev, cur) =>
    Math.abs(cur.strike_price - atmStrike) < Math.abs(prev.strike_price - atmStrike) ? cur : prev
  );

  const quotes = await fetchUpstoxJson<Record<string, UpstoxQuoteRow>>(
    `https://api.upstox.com/v2/market-quote/quotes?instrument_key=${encodeURIComponent(best.instrument_key)}`,
    token
  );
  const quote = quotes ? Object.values(quotes).find((q) => q.instrument_token === best.instrument_key) : undefined;
  const ltp = Number(quote?.last_price ?? 0);
  const ask = Number(quote?.depth?.sell?.[0]?.price ?? ltp);
  const ageMs = quote?.timestamp ? Date.now() - Date.parse(quote.timestamp) : Infinity;
  const quoteFresh = Number.isFinite(ltp) && ltp > 0 && ageMs >= -5000 && ageMs <= 20000;

  if (ltp <= 0) return { ...fallback, strike: best.strike_price, tradingSymbol: best.trading_symbol, instrumentKey: best.instrument_key, lotSize: best.lot_size || meta.lotSize };

  return {
    strike: best.strike_price,
    tradingSymbol: best.trading_symbol,
    instrumentKey: best.instrument_key,
    lotSize: best.lot_size || meta.lotSize,
    tickSize: best.tick_size ? best.tick_size / 100 : meta.tickSize,
    askPrice: round2(ask > 0 ? ask : ltp),
    ltp: round2(ltp),
    priceSource: 'upstox_live',
    quoteFresh,
  };
}

function buildStrategyParams(cfg: AlgoConfig): StrategyParameters {
  return {
    ...DEFAULT_STRATEGY_PARAMS,
    ...cfg.strategyParams,
    breakevenAtOneR: cfg.breakevenAtOneR,
    brokeragePerTrade: cfg.brokeragePerTrade,
    slippagePoints: cfg.slippagePoints,
    lots: cfg.lots,
  };
}

function defaultState(): PersistedAlgoState {
  return {
    config: { ...DEFAULT_ALGO_CONFIG },
    positions: [],
    logs: [
      {
        id: randomUUID(),
        time: Math.floor(Date.now() / 1000),
        level: 'info',
        message: 'Algo engine initialized in Paper Mode (safe dry-run). Run a scan or deploy a strategy from Backtest.',
      },
    ],
    processedSignalIds: [],
    riskHaltedDate: null,
    profitLockedDate: null,
    lastScanAt: null,
    lastScanNote: 'Ready to scan strategies.',
  };
}

export function mountAlgoEngine(app: Express, deps: AlgoEngineDeps) {
  const stateFilePath = path.join(deps.dataDirectory, 'algo-state.json');

  function loadState(): PersistedAlgoState {
    if (!existsSync(stateFilePath)) return defaultState();
    try {
      const parsed = JSON.parse(readFileSync(stateFilePath, 'utf8')) as Partial<PersistedAlgoState>;
      const mergedConfig: AlgoConfig = {
        ...DEFAULT_ALGO_CONFIG,
        ...(parsed.config ?? {}),
        strategyParams: {
          ...DEFAULT_ALGO_CONFIG.strategyParams,
          ...(parsed.config?.strategyParams ?? {}),
        },
      };
      // Always require explicit re-arming of LIVE mode after a server restart.
      if (mergedConfig.mode === 'live' && mergedConfig.armed) {
        mergedConfig.armed = false;
      }
      return {
        config: {
          ...mergedConfig,
          symbols: mergedConfig.symbols.filter((s) => VALID_SYMBOLS.includes(s)).length > 0
            ? mergedConfig.symbols.filter((s) => VALID_SYMBOLS.includes(s))
            : ['NIFTY50', 'BANKNIFTY'],
          enabledPatterns: Array.isArray(parsed.config?.enabledPatterns)
            ? parsed.config!.enabledPatterns
            : [...ALL_CANDLE_PATTERN_TAGS],
        },
        positions: Array.isArray(parsed.positions)
          ? parsed.positions.slice(0, MAX_POSITIONS).map((p) => {
              if (isCommoditySymbol(p.symbol) && p.brokerageRs > 20) {
                const brokerageRs = 2;
                return { ...p, brokerageRs, netPnlRs: round2(p.grossPnlRs - brokerageRs) };
              }
              return p;
            })
          : [],
        logs: Array.isArray(parsed.logs) ? parsed.logs.slice(0, MAX_LOGS) : defaultState().logs,
        processedSignalIds: Array.isArray(parsed.processedSignalIds)
          ? parsed.processedSignalIds.slice(-MAX_PROCESSED_IDS)
          : [],
        riskHaltedDate: typeof parsed.riskHaltedDate === 'string' ? parsed.riskHaltedDate : null,
        profitLockedDate: typeof parsed.profitLockedDate === 'string' ? parsed.profitLockedDate : null,
        lastScanAt: typeof parsed.lastScanAt === 'number' ? parsed.lastScanAt : null,
        lastScanNote: typeof parsed.lastScanNote === 'string' ? parsed.lastScanNote : 'Ready to scan.',
      };
    } catch {
      return defaultState();
    }
  }

  let state = loadState();
  let scanning = false;
  let lastCandidates: AlgoCandidateSignal[] = [];
  let cachedAccount: {
    expiresAt: number;
    hasStaticIp: boolean | null;
    availableMargin: number | null;
    accountMask: string;
    userId: string;
    exchanges: string[];
    products: string[];
  } = { expiresAt: 0, hasStaticIp: null, availableMargin: null, accountMask: '', userId: '', exchanges: [], products: [] };

  function saveState() {
    mkdirSync(deps.dataDirectory, { recursive: true });
    const tempPath = `${stateFilePath}.${process.pid}.tmp`;
    try {
      const payload: PersistedAlgoState = {
        ...state,
        positions: state.positions.slice(0, MAX_POSITIONS),
        logs: state.logs.slice(0, MAX_LOGS),
        processedSignalIds: state.processedSignalIds.slice(-MAX_PROCESSED_IDS),
      };
      writeFileSync(tempPath, `${JSON.stringify(payload, null, 2)}\n`, { encoding: 'utf8', mode: 0o600 });
      renameSync(tempPath, stateFilePath);
    } catch {
      if (existsSync(tempPath)) {
        try { unlinkSync(tempPath); } catch { /* ignore */ }
      }
    }
  }

  function addLog(
    level: AlgoLogEvent['level'],
    message: string,
    symbol?: SymbolId,
    strategyId?: AlgoStrategyId
  ) {
    state.logs.unshift({
      id: randomUUID(),
      time: Math.floor(Date.now() / 1000),
      level,
      symbol,
      strategyId,
      message,
    });
    if (state.logs.length > MAX_LOGS) state.logs.length = MAX_LOGS;
  }

  async function refreshAccountSnapshot(force = false) {
    const token = accessToken();
    if (!token) {
      return { hasStaticIp: null, availableMargin: null, accountMask: '', userId: '', exchanges: [], products: [] };
    }
    if (!force && cachedAccount.expiresAt > Date.now()) {
      return cachedAccount;
    }
    const [profile, ip, funds] = await Promise.all([
      fetchUpstoxJson<{ user_id?: string; exchanges?: string[]; products?: string[] }>(
        'https://api.upstox.com/v2/user/profile',
        token,
        4500
      ),
      fetchUpstoxJson<{ primary_ip?: string }>('https://api.upstox.com/v2/user/ip', token, 4500),
      fetchUpstoxJson<{ equity?: { available_margin?: number } }>(
        'https://api.upstox.com/v2/user/get-funds-and-margin?segment=SEC',
        token,
        4500
      ),
    ]);
    cachedAccount = {
      expiresAt: Date.now() + 25000,
      hasStaticIp: ip ? Boolean(ip.primary_ip) : null,
      availableMargin:
        typeof funds?.equity?.available_margin === 'number'
          ? round2(funds.equity.available_margin)
          : null,
      accountMask: profile?.user_id ? `•••${profile.user_id.slice(-3)}` : '',
      userId: profile?.user_id ?? '',
      exchanges: profile?.exchanges ?? [],
      products: profile?.products ?? [],
    };
    return cachedAccount;
  }

  function computeSummary(): AlgoSummary {
    const sessionDate = isRegularMarketWindow().date;
    const todayPositions = state.positions.filter((p) => p.sessionDate === sessionDate);
    const closedToday = todayPositions.filter((p) => p.status === 'closed');
    const openToday = todayPositions.filter((p) => p.status === 'open');
    const allClosed = state.positions.filter((p) => p.status === 'closed');

    const closedInrToday = closedToday.filter((p) => !isCommoditySymbol(p.symbol));
    const openInrToday = openToday.filter((p) => !isCommoditySymbol(p.symbol));
    const allInrClosed = allClosed.filter((p) => !isCommoditySymbol(p.symbol));

    const realizedPnlRs = round2(closedInrToday.reduce((sum, p) => sum + p.netPnlRs, 0));
    const unrealizedPnlRs = round2(openInrToday.reduce((sum, p) => sum + p.netPnlRs, 0));
    const dailyPnlRs = round2(realizedPnlRs + unrealizedPnlRs);
    const winsToday = closedToday.filter((p) => p.netPnlRs > 0).length;
    const lossesToday = closedToday.filter((p) => p.netPnlRs < 0).length;
    const allWins = allClosed.filter((p) => p.netPnlRs > 0).length;
    const cumulativePnlRs = round2(allInrClosed.reduce((sum, p) => sum + p.netPnlRs, 0));

    const paperBalanceRs = round2(state.config.paperCapital + cumulativePnlRs + unrealizedPnlRs);

    return {
      sessionDate,
      tradesToday: todayPositions.length,
      openCount: openToday.length,
      winsToday,
      lossesToday,
      realizedPnlRs,
      unrealizedPnlRs,
      dailyPnlRs,
      riskHalted: state.riskHaltedDate === sessionDate,
      profitLocked: state.profitLockedDate === sessionDate,
      winRatePct: allClosed.length > 0 ? round2((allWins / allClosed.length) * 100) : 0,
      totalClosed: allClosed.length,
      cumulativePnlRs,
      paperBalanceRs,
    };
  }

  function closePositionRecord(
    pos: AlgoPosition,
    exitSpot: number,
    exitReason: NonNullable<AlgoPosition['exitReason']>,
    optionPriceOverride?: number
  ) {
    const dir = pos.direction === 'long' ? 1 : -1;
    const spotPts = round2((exitSpot - pos.entrySpot) * dir);
    const delta = deltaForSymbol(pos.symbol);
    const estOptionExit =
      optionPriceOverride !== undefined
        ? round2(Math.max(0.05, optionPriceOverride))
        : round2(Math.max(0.05, pos.entryOptionPrice + spotPts * delta));
    const optionPts = round2(estOptionExit - pos.entryOptionPrice);
    const grossPnlRs = round2(optionPts * pos.quantity);
    const netPnlRs = round2(grossPnlRs - pos.brokerageRs);
    const riskPts = Math.max(isCommoditySymbol(pos.symbol) ? 0.05 : 0.5, Math.abs(pos.entrySpot - pos.initialStopSpot));

    pos.status = 'closed';
    pos.exitTime = Math.floor(Date.now() / 1000);
    pos.exitSpot = round2(exitSpot);
    pos.currentSpot = round2(exitSpot);
    pos.exitOptionPrice = estOptionExit;
    pos.currentOptionPrice = estOptionExit;
    pos.exitReason = exitReason;
    pos.points = spotPts;
    pos.grossPnlRs = grossPnlRs;
    pos.netPnlRs = netPnlRs;
    pos.rMultiple = round2(spotPts / riskPts);

    const sign = netPnlRs >= 0 ? '+' : '';
    const currSym = isCommoditySymbol(pos.symbol) ? '$' : '₹';
    addLog(
      'trade',
      `${pos.mode.toUpperCase()} EXIT · ${pos.symbol} ${pos.optionType} (${pos.strategyName}) closed via ${exitReason.replaceAll('_', ' ')} at spot ${round2(exitSpot)} · Net ${sign}${currSym}${netPnlRs.toFixed(2)}`,
      pos.symbol,
      pos.strategyId
    );
  }

  function updateOpenPositionsWithSpot(symbol: SymbolId, latestSpot: number, marketMinutes: number, marketOpen: boolean) {
    // Strictly refuse to evaluate SL / target / square-off exits when this symbol's exchange is closed.
    if (!marketOpen) return;
    const delta = deltaForSymbol(symbol);
    const isComm = isCommoditySymbol(symbol);
    const squareOffMin = isComm ? 14 * 60 + 15 : state.config.autoSquareOffMinutes; // 23:15 IST for MCX/NYMEX
    for (const pos of state.positions) {
      if (pos.status !== 'open' || pos.symbol !== symbol) continue;
      const dir = pos.direction === 'long' ? 1 : -1;
      const spotPts = round2((latestSpot - pos.entrySpot) * dir);
      pos.currentSpot = round2(latestSpot);
      pos.currentOptionPrice = round2(Math.max(0.05, pos.entryOptionPrice + spotPts * delta));
      pos.points = spotPts;
      pos.grossPnlRs = round2((pos.currentOptionPrice - pos.entryOptionPrice) * pos.quantity);
      pos.netPnlRs = round2(pos.grossPnlRs - pos.brokerageRs);
      const riskPts = Math.max(isComm ? 0.05 : 0.5, Math.abs(pos.entrySpot - pos.initialStopSpot));
      pos.rMultiple = round2(spotPts / riskPts);

      // Breakeven trailing stop at +1R
      if (
        state.config.breakevenAtOneR &&
        !pos.breakevenArmed &&
        spotPts >= riskPts
      ) {
        pos.stopSpot = pos.entrySpot;
        pos.breakevenArmed = true;
        addLog('info', `SL moved to breakeven (${round2(pos.entrySpot)}) on ${pos.symbol} ${pos.optionType} at +1R.`, symbol, pos.strategyId);
      }

      const slHit = (latestSpot - pos.stopSpot) * dir <= 0;
      const tpHit = (latestSpot - pos.targetSpot) * dir >= 0;
      if (slHit) {
        closePositionRecord(pos, pos.stopSpot, pos.breakevenArmed ? 'breakeven' : 'stop_loss');
      } else if (tpHit) {
        closePositionRecord(pos, pos.targetSpot, 'target');
      } else if (marketMinutes >= squareOffMin) {
        closePositionRecord(pos, latestSpot, 'auto_squareoff');
      }
    }
  }

  async function detectCandidatesForSymbol(
    symbol: SymbolId,
    candles: Candle[],
    source: string
  ): Promise<AlgoCandidateSignal[]> {
    const out: AlgoCandidateSignal[] = [];
    if (candles.length < 30) return out;
    const latestBarTime = candles[candles.length - 1].time;
    const stratParams = buildStrategyParams(state.config);

    // 1. Backtest trend strategies (exact same engine as BacktestView!)
    const wantsBacktest = state.config.strategies.some(
      (s) => s === 'vwap_orb' || s === 'order_blocks' || s === 'sniper'
    );
    if (wantsBacktest) {
      const analysis = runStrategyAnalysis(candles, state.config.timeframe, stratParams);
      const enabledSet = new Set<string>(state.config.strategies);
      const recent = analysis.signals
        .filter((s) => enabledSet.has(s.strategyId))
        .slice(-4)
        .reverse();

      for (const sig of recent) {
        const isFresh = sig.barIndex >= candles.length - 2 || latestBarTime - sig.time <= 900;
        out.push({
          id: `${symbol}:${sig.strategyId}:${sig.time}:${sig.direction}`,
          symbol,
          strategyId: sig.strategyId,
          strategyName: sig.strategyName,
          direction: sig.direction,
          optionType: sig.direction === 'long' ? 'CE' : 'PE',
          time: sig.time,
          entrySpot: sig.entryPrice,
          stopSpot: sig.stopLoss,
          targetSpot: sig.takeProfit,
          riskPoints: sig.riskPoints,
          rrRatio: sig.rrRatio,
          reason: sig.reason,
          source,
          isFresh,
        });
      }
    }

    // 2. SNIPPER 15m HLC strategies (when 15m candles available or matching daily record exists)
    const wantsHlc = state.config.strategies.some(
      (s) => s === 'hlc_fundflow' || s === 'hlc_rejection'
    );
    if (wantsHlc) {
      const records = deps.getSnipperRecords().filter((r) => r.symbol === symbol);
      const bars15m =
        state.config.timeframe === '15m'
          ? closedHlcBars(candles)
          : closedHlcBars((await deps.getCandles(symbol, '15m')).candles);

      const latestDate = bars15m.length > 0 ? getIstDateKey(bars15m[bars15m.length - 1].time) : '';
      const record = records.find((r) => r.date === latestDate);
      if (record && bars15m.length >= 2) {
        const dayBars = bars15m.filter((b) => getIstDateKey(b.time) === latestDate);
        const hlcSignals = detectHlcSignals(record, dayBars);
        for (const sig of hlcSignals) {
          const stratId: AlgoStrategyId =
            sig.setup === 'fundflow-break' ? 'hlc_fundflow' : 'hlc_rejection';
          if (!state.config.strategies.includes(stratId)) continue;
          const isFresh = latestBarTime - sig.entryTime <= 900;
          out.push({
            id: `${symbol}:${stratId}:${sig.entryTime}:${sig.side}`,
            symbol,
            strategyId: stratId,
            strategyName: ALGO_STRATEGY_CATALOG[stratId].shortName,
            direction: sig.side === 'CE' ? 'long' : 'short',
            optionType: sig.side,
            time: sig.entryTime,
            entrySpot: sig.entry,
            stopSpot: sig.stop,
            targetSpot: sig.target1,
            riskPoints: round2(Math.abs(sig.entry - sig.stop)),
            rrRatio:
              Math.abs(sig.entry - sig.stop) > 0
                ? round2(Math.abs(sig.target1 - sig.entry) / Math.abs(sig.entry - sig.stop))
                : 1.5,
            reason: sig.trigger,
            source,
            isFresh,
          });
        }
      }
    }

    return out.sort((a, b) => b.time - a.time);
  }

  async function submitLiveGttOrder(
    token: string,
    instrumentKey: string,
    quantity: number,
    entryLimit: number,
    stopPrice: number,
    targetPrice: number
  ): Promise<{ ok: boolean; orderId?: string; message: string }> {
    const algoName = process.env.UPSTOX_ALGO_NAME?.trim();
    try {
      const resp = await fetch('https://api.upstox.com/v3/order/gtt/place', {
        method: 'POST',
        redirect: 'error',
        signal: AbortSignal.timeout(8000),
        headers: {
          Authorization: `Bearer ${token}`,
          'Content-Type': 'application/json',
          Accept: 'application/json',
          ...(algoName ? { 'X-Algo-Name': algoName } : {}),
        },
        body: JSON.stringify({
          type: 'MULTIPLE',
          product: 'I',
          transaction_type: 'BUY',
          quantity,
          instrument_token: instrumentKey,
          rules: [
            { strategy: 'ENTRY', trigger_type: 'IMMEDIATE', trigger_price: round2(entryLimit) },
            { strategy: 'TARGET', trigger_type: 'IMMEDIATE', trigger_price: round2(targetPrice) },
            { strategy: 'STOPLOSS', trigger_type: 'IMMEDIATE', trigger_price: round2(stopPrice) },
          ],
        }),
      });
      const json = (await resp.json()) as {
        status?: string;
        data?: { gtt_order_ids?: string[] };
        errors?: Array<{ message?: string }>;
      };
      if (resp.ok && json.status === 'success' && json.data?.gtt_order_ids?.[0]) {
        return {
          ok: true,
          orderId: json.data.gtt_order_ids[0],
          message: 'Multi-leg GTT bracket order submitted to Upstox.',
        };
      }
      return {
        ok: false,
        message: json.errors?.[0]?.message ?? `Upstox rejected order (HTTP ${resp.status}).`,
      };
    } catch {
      return {
        ok: false,
        message: 'Network timeout contacting Upstox GTT endpoint. Check Upstox Orders before retrying.',
      };
    }
  }

  async function executeCandidate(
    candidate: AlgoCandidateSignal,
    allowExecution: boolean,
    marketOpen: boolean,
    sessionDate: string,
    minutes: number
  ) {
    if (!allowExecution || !state.config.armed) return;
    if (!marketOpen) return;
    if (state.processedSignalIds.includes(candidate.id)) return;
    if (!candidate.isFresh) return;

    // Risk & discipline checks
    if (!state.config.acceptAllSignals) {
      addLog('skip', `Queued ${candidate.symbol} ${candidate.optionType}: auto-accept all signals is OFF (review manually).`, candidate.symbol, candidate.strategyId);
      state.processedSignalIds.push(candidate.id);
      return;
    }
    if (state.riskHaltedDate === sessionDate) {
      addLog('skip', `Skipped ${candidate.symbol} ${candidate.optionType}: daily loss limit halt active.`, candidate.symbol, candidate.strategyId);
      state.processedSignalIds.push(candidate.id);
      return;
    }
    if (state.profitLockedDate === sessionDate) {
      addLog('skip', `Skipped ${candidate.symbol} ${candidate.optionType}: daily profit target (₹${state.config.dailyProfitLockRs}) already locked for today.`, candidate.symbol, candidate.strategyId);
      state.processedSignalIds.push(candidate.id);
      return;
    }
    // Cooldown after a stop-loss hit to prevent revenge/whipsaw entries
    if (state.config.cooldownBarsAfterSl > 0) {
      const tfSec = state.config.timeframe === '15m' ? 900 : 300;
      const lastSl = state.positions.find(
        (p) => p.symbol === candidate.symbol && p.sessionDate === sessionDate && p.exitReason === 'stop_loss' && p.exitTime
      );
      if (lastSl && lastSl.exitTime && Math.floor(Date.now() / 1000) - lastSl.exitTime < state.config.cooldownBarsAfterSl * tfSec) {
        addLog('skip', `Cooldown active on ${candidate.symbol} after recent SL hit (waiting ${state.config.cooldownBarsAfterSl} candles).`, candidate.symbol, candidate.strategyId);
        state.processedSignalIds.push(candidate.id);
        return;
      }
    }
    const entryStart = isCommoditySymbol(candidate.symbol) ? 0 : state.config.entryStartMinutes;
    const entryCutoff = isCommoditySymbol(candidate.symbol) ? 14 * 60 + 10 : state.config.entryCutoffMinutes;
    if (minutes < entryStart || minutes >= entryCutoff) {
      addLog('skip', `Skipped ${candidate.symbol} ${candidate.optionType}: outside entry window.`, candidate.symbol, candidate.strategyId);
      state.processedSignalIds.push(candidate.id);
      return;
    }
    const summary = computeSummary();
    if (summary.tradesToday >= state.config.maxTradesPerDay) {
      addLog('skip', `Skipped ${candidate.symbol} ${candidate.optionType}: max ${state.config.maxTradesPerDay} trades/day reached.`, candidate.symbol, candidate.strategyId);
      state.processedSignalIds.push(candidate.id);
      return;
    }
    if (state.positions.some((p) => p.status === 'open' && p.symbol === candidate.symbol)) {
      addLog('skip', `Skipped ${candidate.symbol} ${candidate.optionType}: position already open for ${candidate.symbol}.`, candidate.symbol, candidate.strategyId);
      state.processedSignalIds.push(candidate.id);
      return;
    }

    const token = accessToken();
    const meta = deps.symbols[candidate.symbol];
    const opt = await resolveOptionQuote(
      token,
      candidate.symbol,
      meta,
      candidate.entrySpot,
      candidate.optionType,
      sessionDate
    );
    const qty = opt.lotSize * state.config.lots;
    const estCostRs = round2(opt.askPrice * qty);

    if (estCostRs > state.config.maxPremiumPerTradeRs) {
      addLog('skip', `Skipped ${candidate.symbol} ${candidate.optionType}: premium ₹${estCostRs.toFixed(0)} exceeds max ₹${state.config.maxPremiumPerTradeRs}.`, candidate.symbol, candidate.strategyId);
      state.processedSignalIds.push(candidate.id);
      return;
    }

    if (state.config.mode === 'paper' || isCommoditySymbol(candidate.symbol)) {
      const delta = deltaForSymbol(candidate.symbol);
      const isComm = isCommoditySymbol(candidate.symbol);
      const slipPts = isComm ? 0.02 : state.config.slippagePoints;
      const slipSpot = candidate.direction === 'long' ? slipPts : -slipPts;
      const entrySpot = round2(candidate.entrySpot + slipSpot);
      const entryOpt = round2(opt.askPrice + Math.abs(slipPts) * delta);
      const slBuf = isComm ? 0.05 : Math.max(0, state.config.slBufferPts);
      const bufferedStop = round2(
        candidate.direction === 'long' ? candidate.stopSpot - slBuf : candidate.stopSpot + slBuf
      );
      const pos: AlgoPosition = {
        id: `algo-${randomUUID().slice(0, 8)}`,
        sessionDate,
        mode: 'paper',
        symbol: candidate.symbol,
        strategyId: candidate.strategyId,
        strategyName: candidate.strategyName,
        direction: candidate.direction,
        optionType: candidate.optionType,
        strike: opt.strike,
        tradingSymbol: opt.tradingSymbol,
        instrumentKey: opt.instrumentKey,
        lotSize: opt.lotSize,
        lots: state.config.lots,
        quantity: qty,
        entryTime: Math.floor(Date.now() / 1000),
        entrySpot,
        currentSpot: entrySpot,
        entryOptionPrice: entryOpt,
        currentOptionPrice: entryOpt,
        stopSpot: bufferedStop,
        initialStopSpot: bufferedStop,
        targetSpot: candidate.targetSpot,
        breakevenArmed: false,
        status: 'open',
        grossPnlRs: 0,
        brokerageRs: isComm ? 2 : state.config.brokeragePerTrade,
        netPnlRs: -(isComm ? 2 : state.config.brokeragePerTrade),
        points: 0,
        rMultiple: 0,
        signalReason: candidate.reason,
        priceSource: opt.priceSource,
      };
      state.positions.unshift(pos);
      state.processedSignalIds.push(candidate.id);
      addLog(
        'trade',
        `PAPER BUY · ${opt.tradingSymbol} ×${qty} at ${isComm ? '$' : '₹'}${entryOpt.toFixed(2)} (${candidate.strategyName}) · Spot SL ${candidate.stopSpot} / Target ${candidate.targetSpot}`,
        candidate.symbol,
        candidate.strategyId
      );
      return;
    }

    // LIVE mode strict safety checks before submitting any real order
    if (!marketOpen) {
      addLog('skip', `LIVE skipped ${candidate.symbol} ${candidate.optionType}: exchange session is closed.`, candidate.symbol, candidate.strategyId);
      return;
    }
    if (!token || candidate.source !== 'upstox_live' || !opt.instrumentKey || opt.priceSource !== 'upstox_live' || !opt.quoteFresh) {
      addLog('skip', `LIVE skipped ${candidate.symbol} ${candidate.optionType}: live Upstox feed/quote unavailable or stale.`, candidate.symbol, candidate.strategyId);
      return;
    }
    const acct = await refreshAccountSnapshot(true);
    if (!acct.hasStaticIp) {
      addLog('risk', `LIVE blocked ${candidate.symbol}: register a static IP in Upstox My Apps before API execution.`, candidate.symbol, candidate.strategyId);
      state.config.armed = false;
      return;
    }
    if (acct.availableMargin === null || acct.availableMargin < estCostRs) {
      addLog('skip', `LIVE skipped ${candidate.symbol} ${candidate.optionType}: available margin ₹${acct.availableMargin ?? 0} below ₹${estCostRs}.`, candidate.symbol, candidate.strategyId);
      state.processedSignalIds.push(candidate.id);
      return;
    }

    const optRiskPts = Math.max(opt.tickSize * 5, round2(candidate.riskPoints * ATM_OPTION_DELTA));
    const optSl = round2(Math.max(opt.tickSize, opt.askPrice - optRiskPts));
    const optTarget = round2(opt.askPrice + optRiskPts * Math.max(1.5, candidate.rrRatio));

    // Mark processed before network call to prevent duplicate live order retries on timeout.
    state.processedSignalIds.push(candidate.id);
    const submitRes = await submitLiveGttOrder(
      token,
      opt.instrumentKey,
      qty,
      opt.askPrice,
      optSl,
      optTarget
    );

    if (submitRes.ok) {
      const pos: AlgoPosition = {
        id: `live-${randomUUID().slice(0, 8)}`,
        sessionDate,
        mode: 'live',
        symbol: candidate.symbol,
        strategyId: candidate.strategyId,
        strategyName: candidate.strategyName,
        direction: candidate.direction,
        optionType: candidate.optionType,
        strike: opt.strike,
        tradingSymbol: opt.tradingSymbol,
        instrumentKey: opt.instrumentKey,
        lotSize: opt.lotSize,
        lots: state.config.lots,
        quantity: qty,
        entryTime: Math.floor(Date.now() / 1000),
        entrySpot: candidate.entrySpot,
        currentSpot: candidate.entrySpot,
        entryOptionPrice: opt.askPrice,
        currentOptionPrice: opt.askPrice,
        stopSpot: candidate.stopSpot,
        initialStopSpot: candidate.stopSpot,
        targetSpot: candidate.targetSpot,
        breakevenArmed: false,
        status: 'open',
        grossPnlRs: 0,
        brokerageRs: state.config.brokeragePerTrade,
        netPnlRs: -state.config.brokeragePerTrade,
        points: 0,
        rMultiple: 0,
        brokerOrderId: submitRes.orderId,
        signalReason: candidate.reason,
        priceSource: 'upstox_live',
      };
      state.positions.unshift(pos);
      addLog(
        'trade',
        `LIVE GTT SUBMITTED · ${opt.tradingSymbol} ×${qty} (ID ${submitRes.orderId}) · Entry ₹${opt.askPrice} / SL ₹${optSl} / Tgt ₹${optTarget}`,
        candidate.symbol,
        candidate.strategyId
      );
    } else {
      addLog('error', `LIVE GTT not placed for ${opt.tradingSymbol}: ${submitRes.message}`, candidate.symbol, candidate.strategyId);
    }
  }

  async function runScan(allowExecution: boolean, manualTrigger = false) {
    if (scanning) return;
    scanning = true;
    try {
      const { open, date, minutes } = isRegularMarketWindow();
      const collected: AlgoCandidateSignal[] = [];

      const activeSymbolSet = new Set<SymbolId>(state.config.symbols);
      for (const p of state.positions) {
        if (p.status === 'open') activeSymbolSet.add(p.symbol);
      }

      for (const symbol of activeSymbolSet) {
        if (!deps.symbols[symbol]) continue;
        const symWin = isSymbolMarketOpen(symbol);
        const { candles, source } = await deps.getCandles(symbol, state.config.timeframe);
        if (candles.length < 25) continue;

        const latestSpot = candles[candles.length - 1].close;
        updateOpenPositionsWithSpot(symbol, latestSpot, symWin.minutes, symWin.open);

        if (!state.config.symbols.includes(symbol)) continue;

        const symCandidates = await detectCandidatesForSymbol(symbol, candles, source);
        collected.push(...symCandidates);

        if (allowExecution && state.config.armed && symWin.open) {
          for (const cand of symCandidates.filter((c) => c.isFresh)) {
            await executeCandidate(cand, true, symWin.open, symWin.date, symWin.minutes);
          }
        }
      }

      // Check daily loss cap and daily profit lock after updating MTM on all open positions
      const summary = computeSummary();
      if (state.config.armed && summary.dailyPnlRs <= -Math.abs(state.config.maxDailyLossRs)) {
        state.config.armed = false;
        state.riskHaltedDate = date;
        addLog(
          'risk',
          `RISK HALT · Daily P&L ₹${summary.dailyPnlRs.toFixed(2)} breached max loss limit of ₹${state.config.maxDailyLossRs}. Auto-execution disarmed.`
        );
      } else if (
        state.config.armed &&
        state.config.dailyProfitLockRs > 0 &&
        summary.dailyPnlRs >= state.config.dailyProfitLockRs
      ) {
        // Only auto-lock open paper positions whose markets are currently open!
        for (const p of state.positions) {
          if (p.status === 'open' && p.mode === 'paper' && isSymbolMarketOpen(p.symbol).open) {
            closePositionRecord(p, p.currentSpot, 'profit_lock');
          }
        }
        state.config.armed = false;
        state.profitLockedDate = date;
        addLog(
          'risk',
          `PROFIT LOCKED · Daily target ₹${state.config.dailyProfitLockRs} reached (P&L ₹${summary.dailyPnlRs.toFixed(2)}). Trading locked for today to protect gains.`
        );
      }

      lastCandidates = collected.sort((a, b) => b.time - a.time).slice(0, 12);
      state.lastScanAt = Math.floor(Date.now() / 1000);
      const anyOpen = state.config.symbols.some((s) => isSymbolMarketOpen(s).open);
      state.lastScanNote = anyOpen
        ? `Scanned ${state.config.symbols.length} instruments · ${lastCandidates.length} signals detected.`
        : `All selected markets closed · Scanned latest real candles (${lastCandidates.length} recent signals ready to review).`;

      if (manualTrigger) {
        addLog('info', `Manual scan completed: ${state.lastScanNote}`);
      }
      saveState();
    } catch (err) {
      addLog('error', `Scan error: ${err instanceof Error ? err.message : 'Unexpected failure'}`);
      saveState();
    } finally {
      scanning = false;
    }
  }

  // Server-side background scanner — runs even when browser tab is closed
  setInterval(() => {
    if (!state.config.armed && !state.positions.some((p) => p.status === 'open')) return;
    void runScan(true, false);
  }, 15000).unref();

  async function buildStatusResponse(): Promise<AlgoStatusResponse> {
    const token = accessToken();
    const acct = token
      ? await refreshAccountSnapshot(false)
      : { hasStaticIp: null, availableMargin: null, accountMask: '' };
    const symbolMarketOpen: Record<string, boolean> = {};
    const symbolMarketHours: Record<string, string> = {};
    for (const s of VALID_SYMBOLS) {
      const w = isSymbolMarketOpen(s);
      symbolMarketOpen[s] = w.open;
      symbolMarketHours[s] = w.hoursLabel;
    }
    return {
      config: state.config,
      summary: computeSummary(),
      positions: state.positions.slice(0, 100),
      logs: state.logs.slice(0, 120),
      candidates: lastCandidates,
      lastScanAt: state.lastScanAt,
      lastScanNote: state.lastScanNote,
      marketOpen: isRegularMarketWindow().open,
      symbolMarketOpen,
      symbolMarketHours,
      istLabel: formatIstNowLabel(),
      hasUpstoxToken: Boolean(token),
      hasStaticIp: acct.hasStaticIp,
      availableMargin: acct.availableMargin,
      accountMask: acct.accountMask,
      pairAutoArmedSymbol: deps.getPairAutoArmedSymbol(),
    };
  }

  // Routes
  app.get('/api/algo/status', async (_req: Request, res: Response) => {
    res.set('Cache-Control', 'no-store');
    res.json(await buildStatusResponse());
  });

  app.post('/api/algo/config', async (req: Request, res: Response) => {
    const body = (req.body ?? {}) as Partial<AlgoConfig>;
    const nextSymbols = Array.isArray(body.symbols)
      ? Array.from(new Set(body.symbols.filter((s): s is SymbolId => VALID_SYMBOLS.includes(s as SymbolId))))
      : state.config.symbols;
    const nextStrategies = Array.isArray(body.strategies)
      ? Array.from(new Set(body.strategies.filter((s): s is AlgoStrategyId => ALL_ALGO_STRATEGY_IDS.includes(s as AlgoStrategyId))))
      : state.config.strategies;

    if (nextSymbols.length === 0) {
      res.status(400).json({ error: 'Select at least one index.' });
      return;
    }
    if (nextStrategies.length === 0) {
      res.status(400).json({ error: 'Select at least one strategy.' });
      return;
    }

    const nextMode: AlgoMode =
      body.mode === 'live' ? 'live' : body.mode === 'paper' ? 'paper' : state.config.mode;

    // Switching mode always disarms first so a mode flip can never fire unexpected live orders.
    const modeChanged = nextMode !== state.config.mode;
    state.config = {
      ...state.config,
      mode: nextMode,
      armed: modeChanged ? false : state.config.armed,
      symbols: nextSymbols,
      strategies: nextStrategies,
      timeframe: body.timeframe === '15m' ? '15m' : body.timeframe === '5m' ? '5m' : state.config.timeframe,
      lots: Math.round(clampNum(body.lots, 1, 25, state.config.lots)),
      maxTradesPerDay: Math.round(clampNum(body.maxTradesPerDay, 1, 25, state.config.maxTradesPerDay)),
      maxDailyLossRs: round2(clampNum(body.maxDailyLossRs, 500, 500000, state.config.maxDailyLossRs)),
      dailyProfitLockRs: round2(clampNum(body.dailyProfitLockRs, 0, 500000, state.config.dailyProfitLockRs)),
      acceptAllSignals: typeof body.acceptAllSignals === 'boolean' ? body.acceptAllSignals : state.config.acceptAllSignals,
      candleCloseConfirm: typeof body.candleCloseConfirm === 'boolean' ? body.candleCloseConfirm : state.config.candleCloseConfirm,
      slBufferPts: round2(clampNum(body.slBufferPts, 0, 40, state.config.slBufferPts)),
      cooldownBarsAfterSl: Math.round(clampNum(body.cooldownBarsAfterSl, 0, 12, state.config.cooldownBarsAfterSl)),
      enabledPatterns: Array.isArray(body.enabledPatterns)
        ? Array.from(new Set(body.enabledPatterns.filter((p): p is string => (ALL_CANDLE_PATTERN_TAGS as readonly string[]).includes(String(p)))))
        : state.config.enabledPatterns,
      maxPremiumPerTradeRs: round2(clampNum(body.maxPremiumPerTradeRs, 1000, 1000000, state.config.maxPremiumPerTradeRs)),
      breakevenAtOneR: typeof body.breakevenAtOneR === 'boolean' ? body.breakevenAtOneR : state.config.breakevenAtOneR,
      entryStartMinutes: Math.round(clampNum(body.entryStartMinutes, 0, 300, state.config.entryStartMinutes)),
      entryCutoffMinutes: Math.round(clampNum(body.entryCutoffMinutes, 30, 360, state.config.entryCutoffMinutes)),
      autoSquareOffMinutes: Math.round(clampNum(body.autoSquareOffMinutes, 60, 372, state.config.autoSquareOffMinutes)),
      brokeragePerTrade: round2(clampNum(body.brokeragePerTrade, 0, 500, state.config.brokeragePerTrade)),
      slippagePoints: round2(clampNum(body.slippagePoints, 0, 10, state.config.slippagePoints)),
      paperCapital: round2(clampNum(body.paperCapital, 10000, 10000000, state.config.paperCapital)),
      paperTestStartDate:
        body.paperTestStartDate === null
          ? null
          : typeof body.paperTestStartDate === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(body.paperTestStartDate)
          ? body.paperTestStartDate
          : state.config.paperTestStartDate,
      paperTestDays: Math.round(clampNum(body.paperTestDays, 1, 90, state.config.paperTestDays ?? 10)),
      strategyParams: {
        orbMinutes: Math.round(clampNum(body.strategyParams?.orbMinutes, 15, 60, state.config.strategyParams.orbMinutes)),
        orbVolumeMultiplier: round2(clampNum(body.strategyParams?.orbVolumeMultiplier, 0.8, 2.5, state.config.strategyParams.orbVolumeMultiplier)),
        obDisplacementAtr: round2(clampNum(body.strategyParams?.obDisplacementAtr, 1.0, 2.5, state.config.strategyParams.obDisplacementAtr)),
        sniperSwingLength: Math.round(clampNum(body.strategyParams?.sniperSwingLength, 4, 16, state.config.strategyParams.sniperSwingLength)),
        sniperTargetRR: round2(clampNum(body.strategyParams?.sniperTargetRR, 1.5, 4.0, state.config.strategyParams.sniperTargetRR)),
        sniperRequireEmaFilter:
          typeof body.strategyParams?.sniperRequireEmaFilter === 'boolean'
            ? body.strategyParams.sniperRequireEmaFilter
            : state.config.strategyParams.sniperRequireEmaFilter,
      },
    };
    addLog(
      'info',
      `Updated config: ${state.config.mode.toUpperCase()} mode · ${state.config.symbols.join(', ')} · ${state.config.strategies.map((s) => ALGO_STRATEGY_CATALOG[s].shortName).join(', ')} · ${state.config.timeframe}`
    );
    saveState();
    res.json(await buildStatusResponse());
  });

  app.post('/api/algo/arm', async (req: Request, res: Response) => {
    const body = (req.body ?? {}) as { mode?: AlgoMode; confirmed?: boolean };
    const mode: AlgoMode = body.mode === 'live' ? 'live' : 'paper';
    const { open, date } = isRegularMarketWindow();

    if (state.riskHaltedDate === date) {
      res.status(409).json({
        error: `Daily loss limit (₹${state.config.maxDailyLossRs}) was already hit today. Reset or raise limit before re-arming.`,
      });
      return;
    }

    if (mode === 'live') {
      if (body.confirmed !== true) {
        res.status(400).json({ error: 'Explicit live trading consent is required before arming.' });
        return;
      }
      if (!accessToken()) {
        res.status(400).json({ error: 'Connect Upstox before arming live auto-execution.' });
        return;
      }
      const acct = await refreshAccountSnapshot(true);
      if (!acct.hasStaticIp) {
        res.status(409).json({ error: 'Register a static IP in Upstox My Apps before enabling live API orders.' });
        return;
      }
      if (!open) {
        res.status(409).json({ error: 'Market session is closed. Switch to Paper Mode or arm during regular market hours (09:15–15:30 IST).' });
        return;
      }
    }

    state.config.mode = mode;
    state.config.armed = true;
    if (mode === 'paper' && !state.config.paperTestStartDate) {
      state.config.paperTestStartDate = date;
      state.config.paperTestDays = state.config.paperTestDays || 10;
    }
    addLog(
      mode === 'live' ? 'risk' : 'info',
      mode === 'live'
        ? `LIVE AUTO-EXECUTION ARMED · Watching ${state.config.symbols.join(', ')} with max loss ₹${state.config.maxDailyLossRs}.`
        : `PAPER AUTO-TRADING ARMED · Watching ${state.config.symbols.join(', ')} using live quotes/candles (no real money).`
    );
    saveState();
    if (open) void runScan(true, false);
    res.json(await buildStatusResponse());
  });

  // Global kill switch: disarms both unified algoEngine and legacy 5m pairTrading scanner.
  app.post('/api/algo/stop', async (_req: Request, res: Response) => {
    state.config.armed = false;
    deps.stopPairAuto();
    addLog('risk', 'KILL SWITCH · All automated entries stopped across Algo Desk and 5m Pair Watch. Existing broker positions remain in Upstox.');
    saveState();
    res.json(await buildStatusResponse());
  });

  app.post('/api/algo/scan-now', async (_req: Request, res: Response) => {
    await runScan(false, true);
    res.json(await buildStatusResponse());
  });

  app.post('/api/algo/simulate-trade', async (req: Request, res: Response) => {
    const body = (req.body ?? {}) as { candidateId?: string; symbol?: string; forceAfterHours?: boolean };
    const requestedSym = body.symbol ? String(body.symbol).toUpperCase() : undefined;
    let candidate =
      (body.candidateId ? lastCandidates.find((c) => c.id === body.candidateId) : undefined) ??
      (requestedSym ? lastCandidates.find((c) => c.symbol === requestedSym) : undefined) ??
      lastCandidates[0];

    // Allow direct on-demand paper test for CRUDEOIL using latest live Yahoo candles!
    if ((!candidate || (requestedSym && candidate.symbol !== requestedSym)) && requestedSym === 'CRUDEOIL') {
      const { candles, source } = await deps.getCandles('CRUDEOIL', state.config.timeframe);
      if (candles.length >= 25) {
        const symCands = await detectCandidatesForSymbol('CRUDEOIL', candles, source);
        candidate = symCands[0];
        if (!candidate) {
          const last = candles[candles.length - 1];
          const prev = candles.slice(-16);
          const hi = Math.max(...prev.map((c) => c.high));
          const lo = Math.min(...prev.map((c) => c.low));
          const mid = (hi + lo) / 2;
          const isLong = last.close >= mid;
          const risk = Math.max(0.25, round2((hi - lo) * 0.35));
          candidate = {
            id: `CRUDEOIL:live_paper:${last.time}:${isLong ? 'long' : 'short'}`,
            symbol: 'CRUDEOIL',
            strategyId: 'sniper',
            strategyName: 'Crude Oil Classic Pivot (Paper Test)',
            direction: isLong ? 'long' : 'short',
            optionType: isLong ? 'CE' : 'PE',
            time: last.time,
            entrySpot: round2(last.close),
            stopSpot: round2(isLong ? last.close - risk : last.close + risk),
            targetSpot: round2(isLong ? last.close + risk * 1.8 : last.close - risk * 1.8),
            riskPoints: risk,
            rrRatio: 1.8,
            reason: `Live CL=F ${isLong ? 'above' : 'below'} recent 16-bar midpoint (${round2(mid)})`,
            source,
            isFresh: true,
          };
        }
      }
    }

    if (!candidate) {
      res.status(404).json({ error: 'No detected signal available. Run Scan Now first.' });
      return;
    }

    const symWindow = isSymbolMarketOpen(candidate.symbol);
    if (!symWindow.open && !body.forceAfterHours) {
      res.status(409).json({
        error: `Market is closed for ${candidate.symbol} (${symWindow.hoursLabel}). New entries are locked until market opens.`,
      });
      return;
    }

    if (state.positions.some((p) => p.status === 'open' && p.symbol === candidate.symbol)) {
      res.status(409).json({ error: `Close the open ${candidate.symbol} paper position first.` });
      return;
    }
    const { date } = symWindow;
    const meta = deps.symbols[candidate.symbol];
    const opt = await resolveOptionQuote(
      accessToken(),
      candidate.symbol,
      meta,
      candidate.entrySpot,
      candidate.optionType,
      date
    );
    const qty = opt.lotSize * state.config.lots;
    const delta = deltaForSymbol(candidate.symbol);
    const slipPts = isCommoditySymbol(candidate.symbol) ? 0.02 : state.config.slippagePoints;
    const entryOpt = round2(opt.askPrice + Math.abs(slipPts) * delta);
    const pos: AlgoPosition = {
      id: `sim-${randomUUID().slice(0, 8)}`,
      sessionDate: date,
      mode: 'paper',
      symbol: candidate.symbol,
      strategyId: candidate.strategyId,
      strategyName: candidate.strategyName,
      direction: candidate.direction,
      optionType: candidate.optionType,
      strike: opt.strike,
      tradingSymbol: opt.tradingSymbol,
      instrumentKey: opt.instrumentKey,
      lotSize: opt.lotSize,
      lots: state.config.lots,
      quantity: qty,
      entryTime: Math.floor(Date.now() / 1000),
      entrySpot: candidate.entrySpot,
      currentSpot: candidate.entrySpot,
      entryOptionPrice: entryOpt,
      currentOptionPrice: entryOpt,
      stopSpot: candidate.stopSpot,
      initialStopSpot: candidate.stopSpot,
      targetSpot: candidate.targetSpot,
      breakevenArmed: false,
      status: 'open',
      grossPnlRs: 0,
      brokerageRs: isCommoditySymbol(candidate.symbol) ? 2 : state.config.brokeragePerTrade,
      netPnlRs: -(isCommoditySymbol(candidate.symbol) ? 2 : state.config.brokeragePerTrade),
      points: 0,
      rMultiple: 0,
      signalReason: candidate.reason,
      priceSource: opt.priceSource,
    };
    state.positions.unshift(pos);
    addLog(
      'trade',
      `PAPER TEST ENTRY · ${opt.tradingSymbol} ×${qty} at ${isCommoditySymbol(candidate.symbol) ? '$' : '₹'}${entryOpt.toFixed(2)} (${candidate.strategyName}) · Spot SL ${candidate.stopSpot} / Tgt ${candidate.targetSpot}`,
      candidate.symbol,
      candidate.strategyId
    );
    saveState();
    res.json(await buildStatusResponse());
  });

  app.post('/api/algo/close-position', async (req: Request, res: Response) => {
    const body = (req.body ?? {}) as { id?: string; forceAfterHours?: boolean };
    const id = String(body.id ?? '');
    const pos = state.positions.find((p) => p.id === id && p.status === 'open');
    if (!pos) {
      res.status(404).json({ error: 'Open position not found.' });
      return;
    }
    if (pos.mode === 'live') {
      res.status(400).json({ error: 'Live broker positions must be closed directly in Upstox for safety.' });
      return;
    }
    const symWindow = isSymbolMarketOpen(pos.symbol);
    if (!symWindow.open && !body.forceAfterHours) {
      res.status(409).json({
        error: `Market is closed for ${pos.symbol} (${symWindow.hoursLabel}). Exits are locked until market opens.`,
      });
      return;
    }
    closePositionRecord(pos, pos.currentSpot, 'manual_close');
    saveState();
    res.json(await buildStatusResponse());
  });

  app.post('/api/algo/evaluate-strategies', async (req: Request, res: Response) => {
    const body = (req.body ?? {}) as { symbol?: SymbolId; timeframe?: string };
    const symbol: SymbolId = VALID_SYMBOLS.includes(body.symbol as SymbolId)
      ? (body.symbol as SymbolId)
      : state.config.symbols[0] ?? 'NIFTY50';
    const timeframe: '5m' | '15m' = body.timeframe === '15m' ? '15m' : '5m';
    const meta = deps.symbols[symbol];

    try {
      const { candles, source } = await deps.getRangeCandles(symbol, timeframe, '1mo');
      if (candles.length < 30) {
        res.status(422).json({ error: `Not enough ${symbol} ${timeframe} history to evaluate strategies.` });
        return;
      }

      const stratParams = buildStrategyParams(state.config);
      stratParams.capital = state.config.paperCapital;
      stratParams.sizingMode = 'fixed_lot';
      const analysis = runStrategyAnalysis(candles, timeframe, stratParams);

      const classify = (trades: number, winRate: number, netPnlRs: number): 'keep' | 'watch' | 'drop' => {
        if (trades >= 3 && winRate >= 50 && netPnlRs > 0) return 'keep';
        if (trades >= 3 && netPnlRs < 0) return 'drop';
        return 'watch';
      };

      const rows: StrategyEvalRow[] = [];
      const coreIds: StrategyId[] = ['vwap_orb', 'order_blocks', 'sniper'];
      for (const id of coreIds) {
        const bt = runBacktest(candles, analysis.signals, stratParams, meta.lotSize, [id]);
        const m = bt.metrics;
        const verdict = classify(m.totalTrades, m.winRate, m.netPnl);
        rows.push({
          strategyId: id,
          strategyName: ALGO_STRATEGY_CATALOG[id].shortName,
          trades: m.totalTrades,
          wins: m.wins,
          losses: m.losses,
          winRate: round2(m.winRate),
          profitFactor: Number.isFinite(m.profitFactor) ? round2(m.profitFactor) : 0,
          netPnlRs: round2(m.netPnl),
          avgR: round2(m.avgRMultiple),
          maxDrawdownPct: round2(m.maxDrawdownPct),
          verdict,
          source,
          candleCount: candles.length,
          note:
            m.totalTrades === 0
              ? 'No signals in window'
              : verdict === 'keep'
              ? 'Positive edge in past data'
              : verdict === 'drop'
              ? 'Negative net P&L — consider removing'
              : 'Low sample or flat edge',
        });
      }

      // Evaluate SNIPPER 15m HLC setups when matching records exist
      const hlcCandles = timeframe === '15m'
        ? candles
        : (await deps.getRangeCandles(symbol, '15m', '1mo')).candles;
      const snipperRecs = deps.getSnipperRecords();
      const hlcReplay = replayHlcSetups(symbol, snipperRecs, hlcCandles, source, '1mo replay');
      const qty = meta.lotSize * state.config.lots;

      for (const setup of hlcReplay.setups) {
        const stratId: AlgoStrategyId =
          setup.setup === 'fundflow-break' ? 'hlc_fundflow' : 'hlc_rejection';
        const resolved = setup.trades.filter((t) => t.outcome !== 'ambiguous');
        const total = resolved.length;
        const wins = setup.wins;
        const losses = setup.losses;
        const winRate = total > 0 ? round2((wins / total) * 100) : 0;
        const grossWin = resolved.filter((t) => t.points > 0).reduce((s, t) => s + t.points, 0);
        const grossLoss = Math.abs(resolved.filter((t) => t.points < 0).reduce((s, t) => s + t.points, 0));
        const pf = grossLoss > 0 ? round2(grossWin / grossLoss) : grossWin > 0 ? 3.0 : 0;
        const netPnlRs = round2(setup.netPoints * ATM_OPTION_DELTA * qty - total * state.config.brokeragePerTrade);
        const avgR = total > 0 ? round2(setup.netPoints / Math.max(1, total) / 25) : 0;
        const verdict = classify(total, winRate, netPnlRs);
        rows.push({
          strategyId: stratId,
          strategyName: ALGO_STRATEGY_CATALOG[stratId].shortName,
          trades: total,
          wins,
          losses,
          winRate,
          profitFactor: pf,
          netPnlRs,
          avgR,
          maxDrawdownPct: 0,
          verdict,
          source,
          candleCount: hlcReplay.candleCount,
          note:
            hlcReplay.matchedSessions === 0
              ? 'No matching saved SNIPPER sessions in 1mo window'
              : total === 0
              ? `${hlcReplay.matchedSessions} sessions checked · no triggers`
              : `${hlcReplay.matchedSessions} sessions · Delta-est. opt P&L`,
        });
      }

      rows.sort((a, b) => {
        const order = { keep: 0, watch: 1, drop: 2 };
        if (order[a.verdict] !== order[b.verdict]) return order[a.verdict] - order[b.verdict];
        if (b.winRate !== a.winRate) return b.winRate - a.winRate;
        return b.netPnlRs - a.netPnlRs;
      });

      // Evaluate per-pattern candlestick signal accuracy % on the same real historical window
      const patterns = detectCandlePatterns(candles).filter((p) =>
        (ALL_CANDLE_PATTERN_TAGS as readonly string[]).includes(p.shortTag) && (p.bias === 'bullish' || p.bias === 'bearish')
      );
      const patNames: Record<string, { name: string; optionType: 'CE' | 'PE' }> = {
        'ENG+': { name: 'Bullish Engulfing', optionType: 'CE' },
        'ENG-': { name: 'Bearish Engulfing', optionType: 'PE' },
        'M-STR': { name: 'Morning Star', optionType: 'CE' },
        'E-STR': { name: 'Evening Star', optionType: 'PE' },
        HMR: { name: 'Hammer / Pin Bar', optionType: 'CE' },
        'S-STR': { name: 'Shooting Star', optionType: 'PE' },
      };
      const patBuckets = new Map<string, { wins: number; losses: number; netPoints: number }>();
      for (const tag of ALL_CANDLE_PATTERN_TAGS) {
        patBuckets.set(tag, { wins: 0, losses: 0, netPoints: 0 });
      }
      const slBuf = Math.max(0, state.config.slBufferPts);
      for (const p of patterns) {
        const i = p.barIndex;
        if (i + 2 >= candles.length) continue;
        const bar = candles[i];
        const entry = bar.close;
        const isBull = p.bias === 'bullish';
        const rawRisk = isBull ? entry - bar.low : bar.high - entry;
        const risk = Math.max(8, rawRisk + slBuf);
        const sl = isBull ? entry - risk : entry + risk;
        const tp = isBull ? entry + risk * 1.6 : entry - risk * 1.6;
        let resolved: 'win' | 'loss' | null = null;
        let exitPx = entry;
        for (let k = i + 1; k < Math.min(candles.length, i + 14); k++) {
          const fk = candles[k];
          const slHit = isBull
            ? (state.config.candleCloseConfirm ? fk.close <= sl : fk.low <= sl)
            : (state.config.candleCloseConfirm ? fk.close >= sl : fk.high >= sl);
          const tpHit = isBull ? fk.high >= tp : fk.low <= tp;
          if (slHit) {
            resolved = 'loss';
            exitPx = sl;
            break;
          }
          if (tpHit) {
            resolved = 'win';
            exitPx = tp;
            break;
          }
        }
        if (resolved) {
          const b = patBuckets.get(p.shortTag);
          if (b) {
            if (resolved === 'win') b.wins += 1;
            else b.losses += 1;
            b.netPoints += isBull ? exitPx - entry : entry - exitPx;
          }
        }
      }
      const patternStats: PatternEvalRow[] = ALL_CANDLE_PATTERN_TAGS.map((tag) => {
        const b = patBuckets.get(tag)!;
        const trades = b.wins + b.losses;
        const winRate = trades > 0 ? round2((b.wins / trades) * 100) : 0;
        const verdict: 'keep' | 'watch' | 'drop' =
          trades >= 3 && winRate >= 48 && b.netPoints > 0
            ? 'keep'
            : trades >= 3 && b.netPoints < 0
            ? 'drop'
            : 'watch';
        return {
          tag,
          name: patNames[tag].name,
          optionType: patNames[tag].optionType,
          trades,
          wins: b.wins,
          losses: b.losses,
          winRate,
          netPoints: round2(b.netPoints),
          verdict,
        };
      }).sort((a, b) => b.winRate - a.winRate);

      res.json({
        symbol,
        timeframe,
        source,
        candleCount: candles.length,
        rows,
        patternStats,
      });
    } catch (err) {
      res.status(500).json({ error: err instanceof Error ? err.message : 'Strategy test failed.' });
    }
  });

  app.post('/api/algo/keep-winning', async (req: Request, res: Response) => {
    const raw = (req.body as { strategyIds?: unknown })?.strategyIds;
    const valid = Array.isArray(raw)
      ? Array.from(
          new Set(raw.filter((id): id is AlgoStrategyId => ALL_ALGO_STRATEGY_IDS.includes(id as AlgoStrategyId)))
        )
      : [];
    if (valid.length === 0) {
      res.status(400).json({ error: 'No winning strategies to keep. Select at least one strategy.' });
      return;
    }
    state.config.strategies = valid;
    addLog(
      'info',
      `Pruned weak strategies · Active algo strategies: ${valid.map((s) => ALGO_STRATEGY_CATALOG[s].shortName).join(', ')}.`
    );
    saveState();
    res.json(await buildStatusResponse());
  });

  app.post('/api/algo/start-paper-test', async (req: Request, res: Response) => {
    const body = (req.body ?? {}) as { days?: number };
    const { open, date } = isRegularMarketWindow();
    const days = Math.round(clampNum(body.days, 1, 90, 10));
    state.config.mode = 'paper';
    state.config.armed = true;
    state.config.paperTestStartDate = date;
    state.config.paperTestDays = days;
    state.riskHaltedDate = null;
    state.profitLockedDate = null;
    addLog(
      'info',
      `10-DAY PAPER TEST STARTED · ${days} days from ${date} · Profit Lock ₹${state.config.dailyProfitLockRs} · Max Loss ₹${state.config.maxDailyLossRs}.`
    );
    saveState();
    if (open) void runScan(true, false);
    res.json(await buildStatusResponse());
  });

  app.post('/api/algo/reset-paper', async (_req: Request, res: Response) => {
    state.positions = state.positions.filter((p) => p.mode === 'live');
    state.processedSignalIds = [];
    state.riskHaltedDate = null;
    state.profitLockedDate = null;
    addLog('info', 'Paper positions, daily profit lock, and loss halt cleared for a fresh run.');
    saveState();
    res.json(await buildStatusResponse());
  });
}
