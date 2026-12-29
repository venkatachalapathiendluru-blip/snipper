export type SymbolId =
  | 'NIFTY50'
  | 'SENSEX'
  | 'BANKNIFTY'
  | 'INDIAVIX'
  | 'CRUDEOIL'
  | 'GOLD'
  | 'USDINR';
export type OptionSymbolId = 'NIFTY50' | 'SENSEX' | 'BANKNIFTY';
export type TimeframeId = '5m' | '15m' | '1h' | '1d';
export type RangeId = '5d' | '1mo' | '3mo' | '6mo' | '1y';

/** Focused set of trend-market institutional strategies */
export type StrategyId = 'vwap_orb' | 'order_blocks' | 'sniper';

export interface Candle {
  time: number; // Unix timestamp in seconds (UTC)
  open: number;
  high: number;
  low: number;
  close: number;
  volume: number;
  volumeEstimated?: boolean;
}

export interface DailyLevel {
  dateKey: string; // YYYY-MM-DD in IST
  label: string; // e.g., "Today", "Yesterday", "22 Dec"
  shortLabel: string; // e.g., "Today", "Yest", "22 Dec"
  rank: number; // 1 = most recent trading day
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
}

export interface HistoryResponse {
  symbol: SymbolId;
  displayName: string;
  exchange: string;
  tradingViewSymbol: string;
  upstoxInstrumentKey: string;
  interval: TimeframeId;
  range: RangeId;
  source: 'yahoo_live' | 'calibrated_archive' | 'upstox_live' | 'csv_upload';
  sourceNote: string;
  lotSize: number;
  tickSize: number;
  lastUpdated: string;
  candles: Candle[];
  volumeEstimated: boolean;
}

export interface VolumeProfileBin {
  priceLow: number;
  priceHigh: number;
  priceMid: number;
  volume: number;
  buyVolume: number;
  sellVolume: number;
  isValueArea: boolean;
  isPoc: boolean;
}

export interface VolumeProfileData {
  bins: VolumeProfileBin[];
  poc: number;
  vah: number;
  val: number;
  totalVolume: number;
  maxBinVolume: number;
  highVolumeNodes: number[];
  lowVolumeNodes: number[];
  priceMin: number;
  priceMax: number;
}

export interface OrderBlock {
  id: string;
  type: 'bullish' | 'bearish';
  startTime: number;
  endTime: number;
  startIndex: number;
  high: number;
  low: number;
  mid: number;
  displacementAtr: number;
  volumeRatio: number;
  strength: 'strong' | 'moderate';
  mitigated: boolean;
  mitigatedTime?: number;
  mitigatedIndex?: number;
  hasFvg: boolean;
}

export interface FairValueGap {
  id: string;
  type: 'bullish' | 'bearish';
  startTime: number;
  startIndex: number;
  top: number;
  bottom: number;
  filled: boolean;
  filledTime?: number;
}

export interface StrategySignal {
  id: string;
  strategyId: StrategyId;
  strategyName: string;
  direction: 'long' | 'short';
  barIndex: number;
  time: number;
  entryPrice: number;
  stopLoss: number;
  takeProfit: number;
  riskPoints: number;
  rewardPoints: number;
  rrRatio: number;
  quality: number;
  reason: string;
}

export interface TradeRecord {
  id: string;
  signalId: string;
  strategyId: StrategyId;
  strategyName: string;
  direction: 'long' | 'short';
  entryIndex: number;
  exitIndex: number;
  entryTime: number;
  exitTime: number;
  entryPrice: number;
  exitPrice: number;
  stopLoss: number;
  takeProfit: number;
  quantity: number;
  points: number;
  grossPnl: number;
  brokerage: number;
  netPnl: number;
  rMultiple: number;
  outcome: 'win' | 'loss' | 'breakeven';
  exitReason: 'target' | 'stop_loss' | 'eod_close' | 'open_exit';
  reason: string;
  barsHeld: number;
}

export interface EquityPoint {
  time: number;
  equity: number;
  drawdownPct: number;
}

export interface BacktestMetrics {
  totalTrades: number;
  wins: number;
  losses: number;
  breakevens: number;
  winRate: number;
  profitFactor: number;
  netPnl: number;
  grossProfit: number;
  grossLoss: number;
  totalBrokerage: number;
  returnPct: number;
  maxDrawdownRs: number;
  maxDrawdownPct: number;
  avgWinRs: number;
  avgLossRs: number;
  avgRMultiple: number;
  expectancyRs: number;
  sharpeRatio: number;
  avgBarsHeld: number;
  longestWinStreak: number;
  longestLossStreak: number;
}

export interface BacktestResult {
  metrics: BacktestMetrics;
  trades: TradeRecord[];
  equityCurve: EquityPoint[];
  byStrategy: Array<{
    strategyId: StrategyId;
    name: string;
    trades: number;
    winRate: number;
    profitFactor: number;
    netPnl: number;
    avgR: number;
  }>;
}

export interface StrategyParameters {
  vpBins: number;
  vpValueAreaPct: number;
  obDisplacementAtr: number;
  obMaxBarsToMitigate: number;
  sniperSwingLength: number;
  sniperTargetRR: number;
  sniperRequireEmaFilter: boolean;
  orbMinutes: number;
  orbVolumeMultiplier: number;
  capital: number;
  riskPerTradePct: number;
  sizingMode: 'fixed_lot' | 'risk_percent';
  lots: number;
  brokeragePerTrade: number;
  slippagePoints: number;
  breakevenAtOneR: boolean;
}

export interface OverlayVisibility {
  dailyLevels: boolean;
  volumeProfile: boolean;
  orderBlocks: boolean;
  fvg: boolean;
  ema20: boolean;
  ema50: boolean;
  vwap: boolean;
  signals: boolean;
  volume: boolean;
  tradeBrackets: boolean;
}

export interface OptionLeg {
  instrumentKey?: string;
  ltp: number;
  closePrice?: number;
  bid?: number;
  ask?: number;
  changePct?: number;
  iv: number;
  delta: number;
  gamma: number;
  theta: number;
  oi: number;
  prevOi?: number;
  chgOi: number;
  volume: number;
  intrinsic: number;
  timeValue: number;
}

export interface TickerQuote {
  id: string;
  label: string;
  price: number;
  change: number;
  changePct: number;
  switchable: boolean;
  live: boolean;
}

export interface OptionStrikeRow {
  strike: number;
  isAtm: boolean;
  ce: OptionLeg;
  pe: OptionLeg;
}

export interface OptionChainSnapshot {
  symbol: SymbolId;
  spotPrice: number;
  atmStrike: number;
  strikeStep: number;
  lotSize?: number;
  expiryDate: string;
  expiryLabel: string;
  daysToExpiry: number;
  pcr: number;
  maxPain: number;
  supportStrike?: number;
  resistanceStrike?: number;
  totalCallOi: number;
  totalPutOi: number;
  atmIv: number;
  source: 'upstox_live' | 'modelled_from_spot';
  rows: OptionStrikeRow[];
}

export interface CandlePatternHit {
  id: string;
  barIndex: number;
  time: number;
  pattern:
    | 'Morning Star'
    | 'Evening Star'
    | 'Bullish Engulfing'
    | 'Bearish Engulfing'
    | 'Hammer / Pin Bar'
    | 'Shooting Star'
    | 'Inside Bar'
    | 'Doji';
  shortTag: string;
  bias: 'bullish' | 'bearish' | 'neutral';
  price: number;
  description: string;
}

export interface CandleTrapHit {
  id: string;
  barIndex: number;
  time: number;
  type: 'bull_trap' | 'bear_trap';
  shortTag: 'B-TRAP' | 'S-TRAP';
  level: number;
  price: number;
  description: string;
}

export interface ActionableOptionSignal {
  id: string;
  time: number;
  barIndex: number;
  pattern: string;
  shortTag: string;
  optionType: 'CE' | 'PE';
  strike: number;
  instrumentKey?: string;
  delta: number;
  spotEntry: number;
  spotSl: number;
  optionEntry: number;
  optionSl: number;
  optionTarget1: number;
  optionTarget2: number;
  rrRatio: number;
  lotSize: number;
  riskRsPerLot: number;
  confidence: 'High' | 'Medium';
  note: string;
}

export interface OrderTicketDraft {
  symbol: SymbolId;
  contractLabel: string;
  instrumentKey?: string;
  strike: number;
  optionType: 'CE' | 'PE';
  side: 'BUY' | 'SELL';
  ltp: number;
  bid?: number;
  ask?: number;
  changePct?: number;
  lotSize: number;
  suggestedSl?: number;
  suggestedTarget?: number;
  signalReason?: string;
}

export type DrawingTool = 'cursor' | 'trendline' | 'hline' | 'rect' | 'measure' | 'curve' | 'text' | 'frvp';

export interface ManualDrawingPoint {
  time: number;
  price: number;
}

export interface ManualDrawing {
  id: string;
  tool: Exclude<DrawingTool, 'cursor'>;
  p1: ManualDrawingPoint;
  p2?: ManualDrawingPoint;
  /** Ordered control points for multipoint smooth curve drawings. */
  points?: ManualDrawingPoint[];
  /** Optional text label rendered on any drawing (or primary content for 'text' tool). */
  text?: string;
  color: string;
}

export interface UpstoxPositionRecord {
  instrumentToken: string;
  tradingSymbol: string;
  quantity: number;
  averagePrice: number;
  lastPrice: number;
  pnl: number;
  product: string;
}

export interface UpstoxOrderRecord {
  orderId: string;
  tradingSymbol: string;
  transactionType: string;
  quantity: number;
  orderType: string;
  price: number;
  status: string;
  product: string;
  orderTimestamp: string;
}

export interface UpstoxStatus {
  configured: boolean;
  hasApiKey: boolean;
  hasApiSecret: boolean;
  hasRedirectUri: boolean;
  hasAccessToken: boolean;
  redirectUriHint: string;
  instrumentKeys: Record<SymbolId, string>;
  endpoints: Array<{
    method: string;
    path: string;
    description: string;
    ready: boolean;
  }>;
}

export interface SymbolMeta {
  id: SymbolId;
  displayName: string;
  shortName: string;
  exchange: string;
  category: 'index' | 'volatility' | 'commodity' | 'forex';
  hasOptions: boolean;
  tradingViewSymbol: string;
  upstoxInstrumentKey: string;
  lotSize: number;
  tickSize: number;
  strikeStep: number;
  basePrice: number;
  volatilityDaily: number;
}

export const OPTION_SYMBOL_IDS: OptionSymbolId[] = ['NIFTY50', 'SENSEX', 'BANKNIFTY'];
export const ALL_SYMBOL_IDS: SymbolId[] = [
  'NIFTY50',
  'SENSEX',
  'BANKNIFTY',
  'INDIAVIX',
  'CRUDEOIL',
  'GOLD',
  'USDINR',
];

export const SYMBOL_CATALOG: Record<SymbolId, SymbolMeta> = {
  NIFTY50: {
    id: 'NIFTY50',
    displayName: 'NIFTY 50',
    shortName: 'NIFTY',
    exchange: 'NSE',
    category: 'index',
    hasOptions: true,
    tradingViewSymbol: 'NSE:NIFTY',
    upstoxInstrumentKey: 'NSE_INDEX|Nifty 50',
    lotSize: 65,
    tickSize: 0.05,
    strikeStep: 50,
    basePrice: 25280,
    volatilityDaily: 0.0085,
  },
  SENSEX: {
    id: 'SENSEX',
    displayName: 'BSE SENSEX',
    shortName: 'SENSEX',
    exchange: 'BSE',
    category: 'index',
    hasOptions: true,
    tradingViewSymbol: 'BSE:SENSEX',
    upstoxInstrumentKey: 'BSE_INDEX|SENSEX',
    lotSize: 20,
    tickSize: 0.05,
    strikeStep: 100,
    basePrice: 82179,
    volatilityDaily: 0.0088,
  },
  BANKNIFTY: {
    id: 'BANKNIFTY',
    displayName: 'NIFTY Bank',
    shortName: 'BANKNIFTY',
    exchange: 'NSE',
    category: 'index',
    hasOptions: true,
    tradingViewSymbol: 'NSE:BANKNIFTY',
    upstoxInstrumentKey: 'NSE_INDEX|Nifty Bank',
    lotSize: 30,
    tickSize: 0.05,
    strikeStep: 100,
    basePrice: 62977,
    volatilityDaily: 0.011,
  },
  INDIAVIX: {
    id: 'INDIAVIX',
    displayName: 'India VIX',
    shortName: 'INDIA VIX',
    exchange: 'NSE',
    category: 'volatility',
    hasOptions: false,
    tradingViewSymbol: 'NSE:INDIAVIX',
    upstoxInstrumentKey: 'NSE_INDEX|India VIX',
    lotSize: 1,
    tickSize: 0.01,
    strikeStep: 1,
    basePrice: 12.66,
    volatilityDaily: 0.04,
  },
  CRUDEOIL: {
    id: 'CRUDEOIL',
    displayName: 'Crude Oil (WTI)',
    shortName: 'CRUDE OIL',
    exchange: 'NYMEX',
    category: 'commodity',
    hasOptions: false,
    tradingViewSymbol: 'TVC:USOIL',
    upstoxInstrumentKey: '',
    lotSize: 100,
    tickSize: 0.01,
    strikeStep: 1,
    basePrice: 80.93,
    volatilityDaily: 0.022,
  },
  GOLD: {
    id: 'GOLD',
    displayName: 'Gold Futures',
    shortName: 'GOLD',
    exchange: 'COMEX',
    category: 'commodity',
    hasOptions: false,
    tradingViewSymbol: 'TVC:GOLD',
    upstoxInstrumentKey: '',
    lotSize: 100,
    tickSize: 0.1,
    strikeStep: 10,
    basePrice: 3646.7,
    volatilityDaily: 0.012,
  },
  USDINR: {
    id: 'USDINR',
    displayName: 'USD / INR',
    shortName: 'USD/INR',
    exchange: 'FX',
    category: 'forex',
    hasOptions: false,
    tradingViewSymbol: 'FX_IDC:USDINR',
    upstoxInstrumentKey: '',
    lotSize: 1000,
    tickSize: 0.0025,
    strikeStep: 0.25,
    basePrice: 92.93,
    volatilityDaily: 0.0035,
  },
};

export const TREND_STRATEGY_IDS: StrategyId[] = ['vwap_orb', 'order_blocks', 'sniper'];

export const STRATEGY_META: Record<
  StrategyId,
  {
    name: string;
    shortName: string;
    category: string;
    summary: string;
    rules: string[];
    idealTimeframes: string;
    expectedRR: string;
    accentColor: string;
  }
> = {
  vwap_orb: {
    name: 'VWAP + Opening Range Breakout',
    shortName: 'VWAP ORB',
    category: 'Trend Momentum',
    summary:
      'Primary NSE cash-open breakout model (09:15–09:45 IST). Captures institutional trend days when price breaks out of the morning balance box strictly in the direction of session VWAP.',
    rules: [
      'Locks the high and low of the first 30 minutes of each IST trading session',
      'Buys above Opening Range High and session VWAP; sells below OR Low and VWAP',
      'Requires volume expansion above the configured average multiplier to filter chop',
    ],
    idealTimeframes: '5m, 15m',
    expectedRR: '1 : 2.0',
    accentColor: '#06B6D4',
  },
  order_blocks: {
    name: 'Trend-Aligned Order Blocks',
    shortName: 'Order Block',
    category: 'Trend Continuation',
    summary:
      'Identifies institutional demand and supply bases created before ATR-verified displacement impulses, taking retest entries ONLY in the direction of the prevailing EMA 20 / 50 trend.',
    rules: [
      'Displacement candle must expand past the configured ATR threshold with decisive body',
      'Counter-trend Order Blocks are filtered out using EMA 20 vs EMA 50 alignment',
      'Enters on controlled first mitigation tap with stop padded outside the block edge',
    ],
    idealTimeframes: '15m, 1h',
    expectedRR: '1 : 2.2',
    accentColor: '#10B981',
  },
  sniper: {
    name: 'Trend Sniper Pullback',
    shortName: 'Sniper',
    category: 'Liquidity Continuation',
    summary:
      'Waits for a brief pullback stop-hunt sweep against short-term swing lows (in uptrends) or swing highs (in downtrends) that snaps back in the dominant trend direction for crisp asymmetric R:R.',
    rules: [
      'Tracks rolling swing pivots and flags stop-hunt wicks reclaiming structure',
      'Strictly follows the EMA 20 / 50 trend bias to avoid fading strong index moves',
      'Pads stop loss by 0.48× ATR beyond the sweep wick to survive normal NIFTY noise',
    ],
    idealTimeframes: '5m, 15m',
    expectedRR: '1 : 2.0 – 2.5',
    accentColor: '#3B82F6',
  },
};

export const DEFAULT_STRATEGY_PARAMS: StrategyParameters = {
  vpBins: 36,
  vpValueAreaPct: 70,
  obDisplacementAtr: 1.25,
  obMaxBarsToMitigate: 80,
  sniperSwingLength: 8,
  sniperTargetRR: 2.0,
  sniperRequireEmaFilter: true,
  orbMinutes: 30,
  orbVolumeMultiplier: 1.1,
  capital: 100000,
  riskPerTradePct: 1.0,
  sizingMode: 'fixed_lot',
  lots: 1,
  brokeragePerTrade: 60,
  slippagePoints: 1.0,
  breakevenAtOneR: true,
};
