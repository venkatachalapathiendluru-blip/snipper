import type { StrategyParameters, SymbolId, TimeframeId } from './trading.ts';

export type AlgoMode = 'paper' | 'live';

export type AlgoStrategyId =
  | 'vwap_orb'
  | 'order_blocks'
  | 'sniper'
  | 'hlc_fundflow'
  | 'hlc_rejection';

export interface AlgoStrategyMeta {
  id: AlgoStrategyId;
  name: string;
  shortName: string;
  category: string;
  timeframes: string;
  summary: string;
  source: 'backtest' | 'snipper';
}

export const ALGO_STRATEGY_CATALOG: Record<AlgoStrategyId, AlgoStrategyMeta> = {
  vwap_orb: {
    id: 'vwap_orb',
    name: 'VWAP + Opening Range Breakout',
    shortName: 'VWAP ORB',
    category: 'Trend Momentum',
    timeframes: '5m, 15m',
    summary: 'Breaks out of the opening balance box strictly with session VWAP and volume expansion.',
    source: 'backtest',
  },
  order_blocks: {
    id: 'order_blocks',
    name: 'Trend-Aligned Order Blocks',
    shortName: 'Order Block',
    category: 'Trend Continuation',
    timeframes: '5m, 15m',
    summary: 'Mitigation retest of ATR-verified supply/demand blocks aligned with EMA 20/50 trend.',
    source: 'backtest',
  },
  sniper: {
    id: 'sniper',
    name: 'Trend Sniper Pullback',
    shortName: 'Sniper',
    category: 'Liquidity Sweep',
    timeframes: '5m, 15m',
    summary: 'Enters when a pullback sweeps short-term liquidity and snaps back in the trend direction.',
    source: 'backtest',
  },
  hlc_fundflow: {
    id: 'hlc_fundflow',
    name: 'SNIPPER HLC Fundflow Break',
    shortName: 'HLC Flow',
    category: 'SNIPPER 15m',
    timeframes: '15m',
    summary: '15m candle close across prior-day fundflow strike aligned with CE/PE premium tilt.',
    source: 'snipper',
  },
  hlc_rejection: {
    id: 'hlc_rejection',
    name: 'SNIPPER Prior H/L Rejection',
    shortName: 'HLC Sweep',
    category: 'SNIPPER 15m',
    timeframes: '15m',
    summary: 'Sweep of prior day high/low that closes back inside and breaks the rejection candle.',
    source: 'snipper',
  },
};

export const ALL_ALGO_STRATEGY_IDS: AlgoStrategyId[] = [
  'vwap_orb',
  'order_blocks',
  'sniper',
  'hlc_fundflow',
  'hlc_rejection',
];

export interface AlgoConfig {
  mode: AlgoMode;
  armed: boolean;
  symbols: SymbolId[];
  strategies: AlgoStrategyId[];
  timeframe: Extract<TimeframeId, '5m' | '15m'>;
  lots: number;
  maxTradesPerDay: number;
  maxDailyLossRs: number;
  dailyProfitLockRs: number;
  acceptAllSignals: boolean;
  candleCloseConfirm: boolean;
  slBufferPts: number;
  cooldownBarsAfterSl: number;
  enabledPatterns: string[];
  maxPremiumPerTradeRs: number;
  breakevenAtOneR: boolean;
  entryStartMinutes: number; // minutes from 09:15 IST (e.g. 5 = 09:20)
  entryCutoffMinutes: number; // minutes from 09:15 IST (e.g. 345 = 15:00)
  autoSquareOffMinutes: number; // minutes from 09:15 IST (e.g. 360 = 15:15)
  brokeragePerTrade: number;
  slippagePoints: number;
  paperCapital: number;
  paperTestStartDate: string | null;
  paperTestDays: number;
  strategyParams: Pick<
    StrategyParameters,
    | 'orbMinutes'
    | 'orbVolumeMultiplier'
    | 'obDisplacementAtr'
    | 'sniperSwingLength'
    | 'sniperTargetRR'
    | 'sniperRequireEmaFilter'
  >;
}

export interface AlgoPosition {
  id: string;
  sessionDate: string;
  mode: AlgoMode;
  symbol: SymbolId;
  strategyId: AlgoStrategyId;
  strategyName: string;
  direction: 'long' | 'short';
  optionType: 'CE' | 'PE';
  strike: number;
  tradingSymbol: string;
  instrumentKey?: string;
  lotSize: number;
  lots: number;
  quantity: number;
  entryTime: number;
  entrySpot: number;
  currentSpot: number;
  entryOptionPrice: number;
  currentOptionPrice: number;
  stopSpot: number;
  initialStopSpot: number;
  targetSpot: number;
  breakevenArmed: boolean;
  status: 'open' | 'closed';
  exitTime?: number;
  exitSpot?: number;
  exitOptionPrice?: number;
  exitReason?: 'target' | 'stop_loss' | 'breakeven' | 'auto_squareoff' | 'manual_close' | 'profit_lock' | 'broker_submitted';
  grossPnlRs: number;
  brokerageRs: number;
  netPnlRs: number;
  points: number;
  rMultiple: number;
  brokerOrderId?: string;
  signalReason: string;
  priceSource: 'upstox_live' | 'spot_delta_sim';
}

export interface AlgoLogEvent {
  id: string;
  time: number;
  level: 'info' | 'signal' | 'trade' | 'skip' | 'risk' | 'error';
  symbol?: SymbolId;
  strategyId?: AlgoStrategyId;
  message: string;
}

export interface AlgoCandidateSignal {
  id: string;
  symbol: SymbolId;
  strategyId: AlgoStrategyId;
  strategyName: string;
  direction: 'long' | 'short';
  optionType: 'CE' | 'PE';
  time: number;
  entrySpot: number;
  stopSpot: number;
  targetSpot: number;
  riskPoints: number;
  rrRatio: number;
  reason: string;
  source: string;
  isFresh: boolean;
}

export interface AlgoSummary {
  sessionDate: string;
  tradesToday: number;
  openCount: number;
  winsToday: number;
  lossesToday: number;
  realizedPnlRs: number;
  unrealizedPnlRs: number;
  dailyPnlRs: number;
  riskHalted: boolean;
  profitLocked: boolean;
  winRatePct: number;
  totalClosed: number;
  cumulativePnlRs: number;
  paperBalanceRs: number;
}

export interface StrategyEvalRow {
  strategyId: AlgoStrategyId;
  strategyName: string;
  trades: number;
  wins: number;
  losses: number;
  winRate: number;
  profitFactor: number;
  netPnlRs: number;
  avgR: number;
  maxDrawdownPct: number;
  verdict: 'keep' | 'watch' | 'drop';
  source: string;
  candleCount: number;
  note: string;
}

export interface PatternEvalRow {
  tag: string;
  name: string;
  optionType: 'CE' | 'PE';
  trades: number;
  wins: number;
  losses: number;
  winRate: number;
  netPoints: number;
  verdict: 'keep' | 'watch' | 'drop';
}

export interface StrategyEvalResponse {
  symbol: SymbolId;
  timeframe: '5m' | '15m';
  source: string;
  candleCount: number;
  rows: StrategyEvalRow[];
  patternStats?: PatternEvalRow[];
}

export interface AlgoStatusResponse {
  config: AlgoConfig;
  summary: AlgoSummary;
  positions: AlgoPosition[];
  logs: AlgoLogEvent[];
  candidates: AlgoCandidateSignal[];
  lastScanAt: number | null;
  lastScanNote: string;
  marketOpen: boolean;
  symbolMarketOpen?: Record<string, boolean>;
  symbolMarketHours?: Record<string, string>;
  istLabel: string;
  hasUpstoxToken: boolean;
  hasStaticIp: boolean | null;
  availableMargin: number | null;
  accountMask: string;
  pairAutoArmedSymbol: SymbolId | null;
}

export const ALL_CANDLE_PATTERN_TAGS = ['ENG+', 'ENG-', 'M-STR', 'E-STR', 'HMR', 'S-STR'] as const;

export const DEFAULT_ALGO_CONFIG: AlgoConfig = {
  mode: 'paper',
  armed: false,
  symbols: ['NIFTY50', 'BANKNIFTY'],
  strategies: ['vwap_orb', 'sniper'],
  timeframe: '5m',
  lots: 1,
  maxTradesPerDay: 4,
  maxDailyLossRs: 5000,
  dailyProfitLockRs: 2000,
  acceptAllSignals: true,
  candleCloseConfirm: true,
  slBufferPts: 5,
  cooldownBarsAfterSl: 3,
  enabledPatterns: ['ENG+', 'ENG-', 'M-STR', 'E-STR', 'HMR', 'S-STR'],
  maxPremiumPerTradeRs: 25000,
  breakevenAtOneR: true,
  entryStartMinutes: 5, // 09:20 IST
  entryCutoffMinutes: 345, // 15:00 IST
  autoSquareOffMinutes: 360, // 15:15 IST
  brokeragePerTrade: 60,
  slippagePoints: 1.0,
  paperCapital: 100000,
  paperTestStartDate: null,
  paperTestDays: 10,
  strategyParams: {
    orbMinutes: 30,
    orbVolumeMultiplier: 1.1,
    obDisplacementAtr: 1.25,
    sniperSwingLength: 8,
    sniperTargetRR: 2.0,
    sniperRequireEmaFilter: true,
  },
};
