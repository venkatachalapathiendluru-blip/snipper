import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  CandlestickSeries,
  ColorType,
  createChart,
  createSeriesMarkers,
  CrosshairMode,
  HistogramSeries,
  LineSeries,
  LineStyle,
  type IChartApi,
  type ISeriesApi,
  type ISeriesMarkersPluginApi,
  type SeriesMarker,
  type Time,
  type UTCTimestamp,
} from 'lightweight-charts';
import {
  SlidersHorizontal,
  Maximize2,
  Minimize2,
  ExternalLink,
  X,
  RefreshCw,
  ChevronDown,
  Settings,
  MousePointer2,
  Minus,
  Square,
  Ruler,
  Undo2,
  Trash2,
  Zap,
  Slash,
  Activity,
  HelpCircle,
  PanelRightOpen,
  Columns2,
  LayoutGrid,
} from 'lucide-react';
import {
  ALL_SYMBOL_IDS,
  OPTION_SYMBOL_IDS,
  SYMBOL_CATALOG,
  STRATEGY_META,
  TREND_STRATEGY_IDS,
  type BacktestResult,
  type Candle,
  type DailyLevel,
  type HistoryResponse,
  type DrawingTool,
  type ManualDrawing,
  type ManualDrawingPoint,
  type OptionChainSnapshot,
  type OrderBlock,
  type OrderTicketDraft,
  type OverlayVisibility,
  type RangeId,
  type StrategyId,
  type StrategySignal,
  type SymbolId,
  type TickerQuote,
  type TimeframeId,
  type TradeRecord,
  type UpstoxOrderRecord,
  type UpstoxPositionRecord,
  type VolumeProfileData,
} from '../types/trading';
import {
  buildActionableOptionSignals,
  buildOptionCandlesFromSpot,
  buildOptionChain,
  detectCandlePatterns,
  getUpcomingExpiries,
} from '../engine/options';
import {
  computeEMA,
  computeLastNDaysLevels,
  computeRangeVolumeProfile,
  computeSessionVWAP,
  formatInr,
  formatIstDateTime,
  formatPrice,
} from '../engine/indicators';
import { OrderTicketModal } from './OrderTicketModal';
import { ChainSettingsModal } from './ChainSettingsModal';
import { RsiSubPane } from './RsiSubPane';
import { MiniChartPane } from './MiniChartPane';
import {
  deriveSnipperRecord,
  readSnipperFormula,
  SNIPPER_FACTOR,
  SNIPPER_FORMULA_EVENT,
  squareTradeLevels,
  type SnipperFormulaId,
  type SnipperRecord,
} from '../engine/snipper';
import { SIGNAL_GUIDE_ITEMS } from '../data/signalGuide';

interface GrowwTerminalProps {
  snipperRecords: SnipperRecord[];
  quotes: TickerQuote[];
  symbol: SymbolId;
  onSymbolChange: (s: SymbolId) => void;
  timeframe: TimeframeId;
  onTimeframeChange: (tf: TimeframeId) => void;
  range: RangeId;
  onRangeChange: (r: RangeId) => void;
  spotCandles: Candle[];
  historySource: HistoryResponse['source'] | null;
  loading: boolean;
  onRefresh: () => void;
  dailyLevels: DailyLevel[];
  volumeProfile: VolumeProfileData;
  orderBlocks: OrderBlock[];
  ema20: Array<number | null>;
  ema50: Array<number | null>;
  vwap: number[];
  signals: StrategySignal[];
  enabledStrategies: StrategyId[];
  onToggleStrategy: (id: StrategyId) => void;
  overlays: OverlayVisibility;
  onToggleOverlay: (key: keyof OverlayVisibility) => void;
  backtest: BacktestResult;
  focusedSignal: StrategySignal | null;
  focusedTrade: TradeRecord | null;
  onClearFocus: () => void;
  onNavigateTab: (tab: 'backtest' | 'strategies' | 'algo' | 'snipper') => void;
  fullscreen?: boolean;
  onFullscreenChange?: (next: boolean) => void;
  tradingMode?: 'paper' | 'live';
  onRequestModeChange?: (mode: 'paper' | 'live') => void;
}

type RightPanelMode = 'chain' | 'signals' | 'positions' | 'orders' | 'levels' | 'strategies' | null;

const IST_OFFSET_SEC = 5.5 * 3600;
const TIMEFRAMES: TimeframeId[] = ['5m', '15m', '1h', '1d'];
const RANGES: RangeId[] = ['5d', '1mo', '3mo', '6mo', '1y'];

function formatOiCompact(val: number): string {
  if (val >= 10000000) return `${(val / 10000000).toFixed(2)}Cr`;
  if (val >= 100000) return `${(val / 100000).toFixed(1)}L`;
  if (val >= 1000) return `${(val / 1000).toFixed(0)}K`;
  return String(val);
}

export function GrowwTerminal({
  snipperRecords,
  quotes,
  symbol,
  onSymbolChange,
  timeframe,
  onTimeframeChange,
  range,
  onRangeChange,
  spotCandles,
  historySource,
  loading,
  onRefresh,
  dailyLevels,
  volumeProfile,
  orderBlocks,
  ema20,
  ema50,
  vwap,
  signals,
  enabledStrategies,
  onToggleStrategy,
  overlays,
  onToggleOverlay,
  backtest,
  focusedSignal,
  focusedTrade,
  onClearFocus,
  onNavigateTab,
  fullscreen = false,
  onFullscreenChange,
  tradingMode = 'paper',
  onRequestModeChange,
}: GrowwTerminalProps) {
  const symbolMeta = SYMBOL_CATALOG[symbol];
  const activeQuote = quotes.find((q) => q.id === symbol) ?? null;
  const [snipperFormula, setSnipperFormula] = useState<SnipperFormulaId>(readSnipperFormula);
  useEffect(() => {
    const sync = (e: Event) => {
      const next = (e as CustomEvent<SnipperFormulaId>).detail;
      if (next) setSnipperFormula(next);
      else setSnipperFormula(readSnipperFormula());
    };
    window.addEventListener(SNIPPER_FORMULA_EVENT, sync);
    return () => window.removeEventListener(SNIPPER_FORMULA_EVENT, sync);
  }, []);
  const snipperRecord = [...snipperRecords].filter((record) => record.symbol === symbol).sort((a, b) => a.date.localeCompare(b.date)).at(-1);

  const fallbackExpiry = useMemo(() => getUpcomingExpiries()[0], []);

  // Live Upstox Option Chain (auto resolves real nearest expiry + real lot size for F&O indices only)
  const [liveChain, setLiveChain] = useState<OptionChainSnapshot | null>(null);
  const [liveChainLoading, setLiveChainLoading] = useState(false);
  const [liveChainError, setLiveChainError] = useState('');

  useEffect(() => {
    setLiveChain(null);
    if (!symbolMeta.hasOptions) {
      setLiveChainLoading(false);
      setLiveChainError('');
      return;
    }
    let active = true;
    const loadChain = async (initial = false) => {
      if (initial) setLiveChainLoading(true);
      try {
        const resp = await fetch(
          `/api/upstox/options?symbol=${encodeURIComponent(symbol)}&expiry=auto`
        );
        const json = (await resp.json()) as {
          connected?: boolean;
          error?: string;
          chain?: OptionChainSnapshot;
        };
        if (active) {
          if (resp.ok && json.connected && json.chain) {
            setLiveChain(json.chain);
            setLiveChainError('');
          } else {
            setLiveChain(null);
            setLiveChainError(json.error ?? `Upstox returned HTTP ${resp.status}.`);
          }
        }
      } catch {
        if (active) {
          setLiveChain(null);
          setLiveChainError('Could not reach the Upstox option feed.');
        }
      } finally {
        if (active && initial) setLiveChainLoading(false);
      }
    };
    loadChain(true);
    const id = window.setInterval(() => loadChain(false), 3000);
    return () => {
      active = false;
      window.clearInterval(id);
    };
  }, [symbol, symbolMeta.hasOptions]);

  const spotPrice =
    activeQuote?.live && activeQuote.price > 0
      ? activeQuote.price
      : liveChain?.spotPrice ?? spotCandles[spotCandles.length - 1]?.close ?? symbolMeta.basePrice;
  const spotChange = activeQuote?.live ? activeQuote.change : 0;
  const spotChangePct = activeQuote?.live ? activeQuote.changePct : 0;
  const prevSpotClose = spotPrice - spotChange;

  const fallbackChain = useMemo(
    () => buildOptionChain(symbol, spotPrice, fallbackExpiry, 'modelled_from_spot', prevSpotClose),
    [symbol, spotPrice, fallbackExpiry, prevSpotClose]
  );

  const chain = liveChain ?? fallbackChain;
  const isLiveOptionChain = chain.source === 'upstox_live';
  const activeLotSize = chain.lotSize ?? symbolMeta.lotSize;

  // Derived Max Pain / Support / Resistance (works for both live & fallback)
  const { supportStrike, resistanceStrike } = useMemo(() => {
    if (chain.supportStrike && chain.resistanceStrike) {
      return { supportStrike: chain.supportStrike, resistanceStrike: chain.resistanceStrike };
    }
    let sup = chain.atmStrike;
    let res = chain.atmStrike;
    let maxP = -1;
    let maxC = -1;
    for (const r of chain.rows) {
      if (r.pe.oi > maxP) {
        maxP = r.pe.oi;
        sup = r.strike;
      }
      if (r.ce.oi > maxC) {
        maxC = r.ce.oi;
        res = r.strike;
      }
    }
    return { supportStrike: sup, resistanceStrike: res };
  }, [chain]);

  // Selected chart instrument: spot index OR exact option strike
  const [selectedInstrument, setSelectedInstrument] = useState<{
    mode: 'spot' | 'option';
    strike: number;
    type: 'CE' | 'PE';
  }>({ mode: 'spot', strike: chain.atmStrike, type: 'CE' });

  const prevSymbolRef = useRef<SymbolId>(symbol);
  useEffect(() => {
    if (prevSymbolRef.current !== symbol) {
      prevSymbolRef.current = symbol;
      setSelectedInstrument({ mode: 'spot', strike: chain.atmStrike, type: 'CE' });
    }
  }, [symbol, chain.atmStrike]);

  // Right dock panel + multi-chart layout (1-4) + Settings + FRVP + RSI + Instant Trade
  const [rightPanel, setRightPanel] = useState<RightPanelMode>('chain');
  const [layoutMode, setLayoutMode] = useState<'standard' | 'wide' | 'split'>('standard');
  const [chartCount, setChartCount] = useState<1 | 2 | 3 | 4>(1);
  const lastViewportKeyRef = useRef<string>('');
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [showMsr, setShowMsr] = useState(true);
  const [showGreeks, setShowGreeks] = useState(false);
  const [showRsi, setShowRsi] = useState(true);
  const [showFrvp, setShowFrvp] = useState(true);
  const [frvpPicking, setFrvpPicking] = useState(false);
  const [frvpAnchorStart, setFrvpAnchorStart] = useState<number | null>(null);
  const [frvpRange, setFrvpRange] = useState<{ from: number; to: number } | null>(null);
  const [visibleRange, setVisibleRange] = useState<{ from: number; to: number }>({ from: 0, to: 115 });
  const [instantTrade, setInstantTrade] = useState(false);
  const [instantLots, setInstantLots] = useState(1);
  const [instantNotice, setInstantNotice] = useState<{ ok: boolean; text: string } | null>(null);
  const [indicatorsOpen, setIndicatorsOpen] = useState(false);
  const indicatorsMenuRef = useRef<HTMLDivElement>(null);
  const [symbolMenuOpen, setSymbolMenuOpen] = useState(false);
  const symbolMenuRef = useRef<HTMLDivElement>(null);
  const [guideModalOpen, setGuideModalOpen] = useState(false);
  const [guideQuery, setGuideQuery] = useState('');
  const [chartMode, setChartMode] = useState<'engine' | 'tradingview'>('engine');
  const [showPatternsOnChart, setShowPatternsOnChart] = useState(true);
  const [highlightedDayKey, setHighlightedDayKey] = useState<string | null>(null);
  const [hoveredCandle, setHoveredCandle] = useState<Candle | null>(null);
  const [istClock, setIstClock] = useState('');

  // ESC exits fullscreen hide-all mode cleanly
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && fullscreen) {
        onFullscreenChange?.(false);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [fullscreen, onFullscreenChange]);

  // Clear anchored FRVP when symbol/timeframe/range changes
  useEffect(() => {
    setFrvpRange(null);
    setFrvpAnchorStart(null);
    setFrvpPicking(false);
  }, [symbol, timeframe, range, selectedInstrument.mode]);

  // Floating Order Ticket Draft
  const [orderDraft, setOrderDraft] = useState<OrderTicketDraft | null>(null);

  // Live Upstox Positions & Orders
  const [positions, setPositions] = useState<UpstoxPositionRecord[]>([]);
  const [orders, setOrders] = useState<UpstoxOrderRecord[]>([]);
  const [accountLoading, setAccountLoading] = useState(false);

  const loadAccountData = useCallback(async () => {
    setAccountLoading(true);
    try {
      const [pRes, oRes] = await Promise.all([
        fetch('/api/upstox/positions'),
        fetch('/api/upstox/orders'),
      ]);
      if (pRes.ok) {
        const pj = (await pRes.json()) as { positions?: UpstoxPositionRecord[] };
        setPositions(pj.positions ?? []);
      }
      if (oRes.ok) {
        const oj = (await oRes.json()) as { orders?: UpstoxOrderRecord[] };
        setOrders(oj.orders ?? []);
      }
    } catch {
      // ignore transient network errors
    } finally {
      setAccountLoading(false);
    }
  }, []);

  useEffect(() => {
    if (rightPanel === 'positions' || rightPanel === 'orders') {
      loadAccountData();
    }
  }, [rightPanel, loadAccountData]);

  // Manual Drawing Tools (persisted per symbol)
  const [activeTool, setActiveTool] = useState<DrawingTool>('cursor');
  const [drawings, setDrawings] = useState<ManualDrawing[]>([]);
  const [draftStart, setDraftStart] = useState<ManualDrawingPoint | null>(null);
  const [draftCursor, setDraftCursor] = useState<ManualDrawingPoint | null>(null);

  const storageKey = `niftydesk_drawings_${symbol}`;
  useEffect(() => {
    try {
      const raw = window.localStorage.getItem(storageKey);
      setDrawings(raw ? (JSON.parse(raw) as ManualDrawing[]) : []);
    } catch {
      setDrawings([]);
    }
    setDraftStart(null);
    setDraftCursor(null);
  }, [storageKey]);

  const persistDrawings = (next: ManualDrawing[]) => {
    setDrawings(next);
    try {
      window.localStorage.setItem(storageKey, JSON.stringify(next));
    } catch {
      // ignore quota errors
    }
  };

  useEffect(() => {
    if (!indicatorsOpen && !symbolMenuOpen) return;
    const handleOutside = (e: MouseEvent) => {
      if (indicatorsMenuRef.current && !indicatorsMenuRef.current.contains(e.target as Node)) {
        setIndicatorsOpen(false);
      }
      if (symbolMenuRef.current && !symbolMenuRef.current.contains(e.target as Node)) {
        setSymbolMenuOpen(false);
      }
    };
    window.addEventListener('mousedown', handleOutside);
    return () => window.removeEventListener('mousedown', handleOutside);
  }, [indicatorsOpen, symbolMenuOpen]);

  // Live IST clock
  useEffect(() => {
    const tick = () => {
      const now = new Date(Date.now() + 5.5 * 3600 * 1000);
      const hh = String(now.getUTCHours()).padStart(2, '0');
      const mm = String(now.getUTCMinutes()).padStart(2, '0');
      const ss = String(now.getUTCSeconds()).padStart(2, '0');
      setIstClock(`${hh}:${mm}:${ss} UTC+5:30`);
    };
    tick();
    const id = window.setInterval(tick, 1000);
    return () => window.clearInterval(id);
  }, []);

  // Selected strike row & leg
  const selectedRow = useMemo(() => {
    return (
      chain.rows.find((r) => r.strike === selectedInstrument.strike) ??
      chain.rows.find((r) => r.isAtm) ??
      chain.rows[0]
    );
  }, [chain.rows, selectedInstrument.strike]);

  const selectedLeg = selectedInstrument.type === 'CE' ? selectedRow.ce : selectedRow.pe;
  const selectedInstrumentKey = selectedLeg.instrumentKey;

  // Live NSE/BSE option contract candles from Upstox v2
  const [liveOptionCandles, setLiveOptionCandles] = useState<Candle[] | null>(null);
  const [liveOptCandlesKey, setLiveOptCandlesKey] = useState<string | null>(null);

  useEffect(() => {
    if (selectedInstrument.mode !== 'option' || !selectedInstrumentKey) {
      setLiveOptionCandles(null);
      setLiveOptCandlesKey(null);
      return;
    }

    let active = true;
    const reqKey = `${selectedInstrumentKey}:${timeframe}:${range}`;
    const loadContractCandles = async () => {
      try {
        const resp = await fetch(
          `/api/upstox/contract-candles?instrumentKey=${encodeURIComponent(
            selectedInstrumentKey
          )}&interval=${encodeURIComponent(timeframe)}&range=${encodeURIComponent(range)}`
        );
        if (!resp.ok) {
          if (active) {
            setLiveOptionCandles(null);
            setLiveOptCandlesKey(null);
          }
          return;
        }
        const json = (await resp.json()) as { candles?: Candle[] };
        if (active && Array.isArray(json.candles) && json.candles.length > 0) {
          setLiveOptionCandles(json.candles);
          setLiveOptCandlesKey(reqKey);
        }
      } catch {
        // retain last candles
      }
    };

    loadContractCandles();
    const id = window.setInterval(loadContractCandles, 5000);
    return () => {
      active = false;
      window.clearInterval(id);
    };
  }, [selectedInstrument.mode, selectedInstrumentKey, timeframe, range]);

  const activeOptReqKey =
    selectedInstrument.mode === 'option' && selectedInstrumentKey
      ? `${selectedInstrumentKey}:${timeframe}:${range}`
      : null;

  const optionCandles = useMemo(() => {
    if (selectedInstrument.mode !== 'option') return [];
    if (liveOptionCandles && liveOptionCandles.length > 0 && liveOptCandlesKey === activeOptReqKey) {
      return liveOptionCandles;
    }
    return buildOptionCandlesFromSpot(
      spotCandles,
      selectedRow.strike,
      selectedInstrument.type,
      selectedLeg.iv || 12,
      chain.daysToExpiry
    );
  }, [
    selectedInstrument.mode,
    selectedInstrument.type,
    selectedRow.strike,
    selectedLeg.iv,
    spotCandles,
    chain.daysToExpiry,
    liveOptionCandles,
    liveOptCandlesKey,
    activeOptReqKey,
  ]);

  // Actionable CE / PE Option Signals derived from Morning Star, Evening Star, Hammer, Shooting Star, Engulfing!
  const spotPatterns = useMemo(() => detectCandlePatterns(spotCandles), [spotCandles]);
  const optionPatterns = useMemo(
    () => (selectedInstrument.mode === 'option' ? detectCandlePatterns(optionCandles) : []),
    [selectedInstrument.mode, optionCandles]
  );
  const actionableSignals = useMemo(
    () => buildActionableOptionSignals(spotCandles, chain, activeLotSize),
    [spotCandles, chain, activeLotSize]
  );
  const latestActionable = actionableSignals[0] ?? null;

  const optionDailyLevels = useMemo(
    () => (selectedInstrument.mode === 'option' ? computeLastNDaysLevels(optionCandles, 5) : []),
    [selectedInstrument.mode, optionCandles]
  );

  const optEma20 = useMemo(
    () =>
      selectedInstrument.mode === 'option'
        ? computeEMA(optionCandles.map((c) => c.close), 9)
        : [],
    [selectedInstrument.mode, optionCandles]
  );
  const optEma50 = useMemo(
    () =>
      selectedInstrument.mode === 'option'
        ? computeEMA(optionCandles.map((c) => c.close), 21)
        : [],
    [selectedInstrument.mode, optionCandles]
  );
  const optVwap = useMemo(
    () =>
      selectedInstrument.mode === 'option'
        ? computeSessionVWAP(optionCandles, timeframe === '1d')
        : [],
    [selectedInstrument.mode, optionCandles, timeframe]
  );

  const activeCandles = selectedInstrument.mode === 'option' ? optionCandles : spotCandles;
  const activeDailyLevels =
    selectedInstrument.mode === 'option'
      ? optionDailyLevels
      : dailyLevels.filter((level) => level.rank <= 2);
  const activeEma20 = selectedInstrument.mode === 'option' ? optEma20 : ema20;
  const activeEma50 = selectedInstrument.mode === 'option' ? optEma50 : ema50;
  const activeVwap = selectedInstrument.mode === 'option' ? optVwap : vwap;

  const activeTitle =
    selectedInstrument.mode === 'option'
      ? `${symbolMeta.shortName} ${chain.expiryLabel} ${selectedRow.strike} ${
          selectedInstrument.type === 'CE' ? 'Call' : 'Put'
        }`
      : `${symbolMeta.displayName} · Spot`;

  const recentFundflowStrike = useMemo(() => {
    if (!snipperRecord || chain.rows.length === 0) return null;
    return chain.rows.reduce((nearest, row) =>
      Math.abs(row.strike - snipperRecord.fundFlow) < Math.abs(nearest.strike - snipperRecord.fundFlow)
        ? row
        : nearest
    , chain.rows[0]).strike;
  }, [chain.rows, snipperRecord]);

  const showSnipperOptionMark =
    Boolean(snipperRecord) &&
    selectedInstrument.mode === 'option' &&
    selectedRow.strike === recentFundflowStrike;
  const trackedSnipper = snipperRecord ? deriveSnipperRecord(snipperRecord, SNIPPER_FACTOR, snipperFormula) : null;
  const snipperDateTag = snipperRecord ? new Date(`${snipperRecord.date}T00:00:00`).toLocaleDateString('en-IN', {
    day: '2-digit',
    month: 'short',
  }) : '';
  const centerTag = trackedSnipper ? `${trackedSnipper.centerLabel}` : 'Pivot';
  const fundflowLines = trackedSnipper && snipperRecord
    ? trackedSnipper.potential === 'CE'
      ? [
          { price: trackedSnipper.high1, label: 'H1 T2', color: '#047857', rgb: '4, 120, 87', dash: [], width: 1.6 },
          { price: trackedSnipper.high2, label: 'H2 T1', color: '#00B386', rgb: '0, 179, 134', dash: [], width: 1.9 },
          { price: trackedSnipper.center, label: centerTag, color: '#4F46E5', rgb: '79, 70, 229', dash: [], width: 1.4 },
          { price: trackedSnipper.low2, label: 'L2 SL', color: '#EB5B3C', rgb: '235, 91, 60', dash: [], width: 1.8 },
          { price: trackedSnipper.low1, label: 'L1', color: '#B91C1C', rgb: '185, 28, 28', dash: [], width: 1.6 },
        ]
      : trackedSnipper.potential === 'PE'
      ? [
          { price: trackedSnipper.high1, label: 'H1', color: '#B91C1C', rgb: '185, 28, 28', dash: [], width: 1.6 },
          { price: trackedSnipper.high2, label: 'H2 SL', color: '#EB5B3C', rgb: '235, 91, 60', dash: [], width: 1.8 },
          { price: trackedSnipper.center, label: centerTag, color: '#4F46E5', rgb: '79, 70, 229', dash: [], width: 1.4 },
          { price: trackedSnipper.low2, label: 'L2 T1', color: '#00B386', rgb: '0, 179, 134', dash: [], width: 1.9 },
          { price: trackedSnipper.low1, label: 'L1 T2', color: '#047857', rgb: '4, 120, 87', dash: [], width: 1.6 },
        ]
      : [
          { price: trackedSnipper.high1, label: 'H1', color: '#047857', rgb: '4, 120, 87', dash: [], width: 1.6 },
          { price: trackedSnipper.high2, label: 'H2', color: '#00B386', rgb: '0, 179, 134', dash: [], width: 1.8 },
          { price: trackedSnipper.center, label: centerTag, color: '#4F46E5', rgb: '79, 70, 229', dash: [], width: 1.4 },
          { price: trackedSnipper.low2, label: 'L2', color: '#EB5B3C', rgb: '235, 91, 60', dash: [], width: 1.8 },
          { price: trackedSnipper.low1, label: 'L1', color: '#B91C1C', rgb: '185, 28, 28', dash: [], width: 1.6 },
        ]
    : [];
  const squareEntryBasis = trackedSnipper?.potential === 'CE'
    ? snipperRecord?.ce
    : trackedSnipper?.potential === 'PE'
    ? snipperRecord?.pe
    : undefined;
  const squareLevels = squareTradeLevels(squareEntryBasis ?? 0);

  const maxOi = useMemo(
    () => Math.max(1, ...chain.rows.flatMap((r) => [r.ce.oi, r.pe.oi])),
    [chain.rows]
  );

  // Instant 1-click option trade executor (fires live Upstox market order when Instant Trade is ON)
  const executeInstantTrade = async (
    strike: number,
    optionType: 'CE' | 'PE',
    side: 'BUY' | 'SELL'
  ) => {
    const row = chain.rows.find((r) => r.strike === strike) ?? selectedRow;
    const leg = optionType === 'CE' ? row.ce : row.pe;
    if (!leg.instrumentKey) {
      setInstantNotice({ ok: false, text: `No live Upstox key for ${strike} ${optionType}. Connect Upstox on SNIPPER tab.` });
      window.setTimeout(() => setInstantNotice(null), 4000);
      return;
    }
    const qty = Math.max(1, instantLots) * activeLotSize;
    try {
      const resp = await fetch('/api/upstox/order', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          confirmed: true,
          instrumentToken: leg.instrumentKey,
          quantity: qty,
          transactionType: side,
          orderType: 'MARKET',
          product: 'I',
          price: 0,
        }),
      });
      const json = (await resp.json()) as { ok?: boolean; orderId?: string; error?: string };
      if (!resp.ok || !json.ok) {
        setInstantNotice({ ok: false, text: json.error ?? 'Order rejected by Upstox.' });
      } else {
        setInstantNotice({
          ok: true,
          text: `${side} ${qty} ${strike} ${optionType} sent (#${json.orderId ?? 'OK'})`,
        });
        loadAccountData();
      }
    } catch {
      setInstantNotice({ ok: false, text: 'Network error sending instant order.' });
    }
    window.setTimeout(() => setInstantNotice(null), 4500);
  };

  // Open Order Ticket helper (routes to instant execution when Instant Mode is ON)
  const openOrderTicket = (
    strike: number,
    optionType: 'CE' | 'PE',
    side: 'BUY' | 'SELL',
    extra?: { suggestedSl?: number; suggestedTarget?: number; signalReason?: string },
    bypassInstant = false
  ) => {
    if (instantTrade && !bypassInstant && !extra?.suggestedSl) {
      void executeInstantTrade(strike, optionType, side);
      return;
    }
    const row = chain.rows.find((r) => r.strike === strike) ?? selectedRow;
    const leg = optionType === 'CE' ? row.ce : row.pe;
    setOrderDraft({
      symbol,
      contractLabel: `${symbolMeta.shortName} ${chain.expiryLabel} ${row.strike} ${
        optionType === 'CE' ? 'Call' : 'Put'
      }`,
      instrumentKey: leg.instrumentKey,
      strike: row.strike,
      optionType,
      side,
      ltp: leg.ltp,
      bid: leg.bid,
      ask: leg.ask,
      changePct: leg.changePct,
      lotSize: activeLotSize,
      suggestedSl: extra?.suggestedSl,
      suggestedTarget: extra?.suggestedTarget,
      signalReason: extra?.signalReason,
    });
  };

  // Chart refs
  const chartContainerRef = useRef<HTMLDivElement>(null);
  const overlayCanvasRef = useRef<HTMLCanvasElement>(null);
  const tvContainerRef = useRef<HTMLDivElement>(null);
  const chartRef = useRef<IChartApi | null>(null);
  const candleSeriesRef = useRef<ISeriesApi<'Candlestick'> | null>(null);
  const volSeriesRef = useRef<ISeriesApi<'Histogram'> | null>(null);
  const ema20SeriesRef = useRef<ISeriesApi<'Line'> | null>(null);
  const ema50SeriesRef = useRef<ISeriesApi<'Line'> | null>(null);
  const vwapSeriesRef = useRef<ISeriesApi<'Line'> | null>(null);
  const markersPluginRef = useRef<ISeriesMarkersPluginApi<Time> | null>(null);
  const snipperPriceLineRef = useRef<ReturnType<ISeriesApi<'Candlestick'>['createPriceLine']> | null>(null);
  const squarePriceLinesRef = useRef<Array<ReturnType<ISeriesApi<'Candlestick'>['createPriceLine']>>>([]);

  const overlayStateRef = useRef({
    candles: activeCandles,
    dailyLevels: activeDailyLevels,
    highlightedDayKey,
    volumeProfile,
    orderBlocks,
    overlays,
    mode: selectedInstrument.mode,
    focusedSignal,
    focusedTrade,
    showMsr,
    supportStrike,
    resistanceStrike,
    maxPain: chain.maxPain,
    drawings,
    draftStart,
    draftCursor,
    activeTool,
    fundflowLines,
    showFrvp,
    frvpRange,
  });

  useEffect(() => {
    overlayStateRef.current = {
      candles: activeCandles,
      dailyLevels: activeDailyLevels,
      highlightedDayKey,
      volumeProfile,
      orderBlocks,
      overlays,
      mode: selectedInstrument.mode,
      focusedSignal,
      focusedTrade,
      showMsr,
      supportStrike,
      resistanceStrike,
      maxPain: chain.maxPain,
      drawings,
      draftStart,
      draftCursor,
      activeTool,
      fundflowLines,
      showFrvp,
      frvpRange,
    };
  }, [
    activeCandles,
    activeDailyLevels,
    highlightedDayKey,
    volumeProfile,
    orderBlocks,
    overlays,
    selectedInstrument.mode,
    focusedSignal,
    focusedTrade,
    showMsr,
    supportStrike,
    resistanceStrike,
    chain.maxPain,
    drawings,
    draftStart,
    draftCursor,
    activeTool,
    fundflowLines,
    showFrvp,
    frvpRange,
  ]);

  const timeToX = (chart: IChartApi, t: number): number | null => {
    const shifted = (t + IST_OFFSET_SEC) as UTCTimestamp;
    const direct = chart.timeScale().timeToCoordinate(shifted);
    if (direct !== null) return direct;
    // Fallback to nearest bar logical index
    const bars = overlayStateRef.current.candles;
    if (bars.length === 0) return null;
    let nearest = 0;
    let best = Infinity;
    for (let i = 0; i < bars.length; i++) {
      const d = Math.abs(bars[i].time - t);
      if (d < best) {
        best = d;
        nearest = i;
      }
    }
    return chart.timeScale().logicalToCoordinate(nearest as never);
  };

  const drawOverlays = () => {
    const canvas = overlayCanvasRef.current;
    const chart = chartRef.current;
    const series = candleSeriesRef.current;
    const container = chartContainerRef.current;
    if (!canvas || !chart || !series || !container) return;

    const width = container.clientWidth;
    const height = container.clientHeight;
    if (width <= 0 || height <= 0) return;

    const dpr = window.devicePixelRatio || 1;
    if (canvas.width !== Math.floor(width * dpr) || canvas.height !== Math.floor(height * dpr)) {
      canvas.width = Math.floor(width * dpr);
      canvas.height = Math.floor(height * dpr);
    }

    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, width, height);

    const st = overlayStateRef.current;
    if (st.candles.length === 0) return;

    const plotWidth = Math.max(0, width - (chart.priceScale('right').width() || 62));
    const plotHeight = Math.max(0, height - 26);
    const timeScale = chart.timeScale();

    ctx.save();
    ctx.beginPath();
    ctx.rect(0, 0, plotWidth, plotHeight);
    ctx.clip();

    // Helper: draw crisp rounded padded label pill (clean solid look, zero harsh edges)
    const drawPill = (
      text: string,
      x: number,
      baselineY: number,
      bg: string,
      textColor: string,
      borderColor?: string
    ) => {
      const tw = ctx.measureText(text).width;
      const padX = 7;
      const boxH = 17;
      const boxW = tw + padX * 2;
      const rx = Math.max(4, Math.min(plotWidth - boxW - 4, x));
      const ry = Math.max(4, Math.min(plotHeight - boxH - 4, baselineY - boxH + 4));
      const r = 4;
      ctx.beginPath();
      ctx.moveTo(rx + r, ry);
      ctx.lineTo(rx + boxW - r, ry);
      ctx.quadraticCurveTo(rx + boxW, ry, rx + boxW, ry + r);
      ctx.lineTo(rx + boxW, ry + boxH - r);
      ctx.quadraticCurveTo(rx + boxW, ry + boxH, rx + boxW - r, ry + boxH);
      ctx.lineTo(rx + r, ry + boxH);
      ctx.quadraticCurveTo(rx, ry + boxH, rx, ry + boxH - r);
      ctx.lineTo(rx, ry + r);
      ctx.quadraticCurveTo(rx, ry, rx + r, ry);
      ctx.closePath();
      ctx.fillStyle = bg;
      ctx.fill();
      if (borderColor) {
        ctx.strokeStyle = borderColor;
        ctx.lineWidth = 0.9;
        ctx.stroke();
      }
      ctx.fillStyle = textColor;
      ctx.fillText(text, rx + padX, ry + 12);
    };

    // Track used pill Y coordinates to keep every right-side label cleanly separated
    const usedRightYs: number[] = [];
    const reserveRightY = (rawY: number) => {
      let y = Math.max(22, Math.min(plotHeight - 8, rawY));
      for (let i = 0; i < 10; i++) {
        const hit = usedRightYs.find((prev) => Math.abs(prev - y) < 20);
        if (hit === undefined) break;
        y = y < plotHeight / 2 ? hit + 20 : hit - 20;
        y = Math.max(22, Math.min(plotHeight - 8, y));
      }
      usedRightYs.push(y);
      return y;
    };

    // Order Blocks on Spot Chart (solid borders)
    if (st.mode === 'spot' && st.overlays.orderBlocks) {
      for (const ob of st.orderBlocks.slice(-14)) {
        const yTop = series.priceToCoordinate(ob.high);
        const yBot = series.priceToCoordinate(ob.low);
        const xStart = timeScale.logicalToCoordinate(ob.startIndex as never);
        const xEnd =
          ob.mitigated && ob.mitigatedIndex !== undefined
            ? timeScale.logicalToCoordinate(ob.mitigatedIndex as never)
            : plotWidth;
        if (yTop === null || yBot === null) continue;
        const left = Math.max(0, xStart ?? 0);
        const right = Math.min(plotWidth, xEnd ?? plotWidth);
        if (right <= left) continue;

        const isBull = ob.type === 'bullish';
        ctx.fillStyle = isBull ? 'rgba(0, 179, 134, 0.09)' : 'rgba(235, 91, 60, 0.09)';
        ctx.fillRect(left, Math.min(yTop, yBot), right - left, Math.max(3, Math.abs(yBot - yTop)));
        ctx.strokeStyle = isBull ? 'rgba(0, 179, 134, 0.5)' : 'rgba(235, 91, 60, 0.5)';
        ctx.lineWidth = ob.mitigated ? 0.75 : 1.05;
        ctx.setLineDash([]);
        ctx.strokeRect(left, Math.min(yTop, yBot), right - left, Math.max(3, Math.abs(yBot - yTop)));
      }
    }

    // M, S, R horizontal levels on Spot Chart (solid lines, proper colors & padding)
    if (st.mode === 'spot' && st.showMsr) {
      const msrLevels = [
        { price: st.resistanceStrike, tag: `R ${st.resistanceStrike}`, color: '#B91C1C', bg: '#FEE2E2', border: '#FCA5A5' },
        { price: st.supportStrike, tag: `S ${st.supportStrike}`, color: '#047857', bg: '#D1FAE5', border: '#6EE7B7' },
        { price: st.maxPain, tag: `Max Pain ${st.maxPain}`, color: '#B45309', bg: '#FEF3C7', border: '#FCD34D' },
      ];
      for (const lv of msrLevels) {
        const y = series.priceToCoordinate(lv.price);
        if (y === null || y < 8 || y > plotHeight - 6) continue;
        ctx.beginPath();
        ctx.strokeStyle = lv.color;
        ctx.globalAlpha = 0.65;
        ctx.lineWidth = 1.25;
        ctx.setLineDash([]);
        ctx.moveTo(0, y);
        ctx.lineTo(plotWidth, y);
        ctx.stroke();
        ctx.globalAlpha = 1;

        ctx.font = '600 10px "JetBrains Mono", monospace';
        const tw = ctx.measureText(lv.tag).width;
        drawPill(lv.tag, plotWidth - tw - 22, reserveRightY(y + 4), lv.bg, lv.color, lv.border);
      }
    }

    // Fixed Range Volume Profile (FRVP) with Buy/Sell split + solid POC/VAH/VAL lines
    if ((st.showFrvp || st.overlays.volumeProfile) && st.candles.length > 5) {
      const visRng = timeScale.getVisibleLogicalRange();
      const startIdx = st.frvpRange
        ? st.frvpRange.from
        : Math.max(0, Math.floor(visRng?.from ?? Math.max(0, st.candles.length - 100)));
      const endIdx = st.frvpRange
        ? st.frvpRange.to
        : Math.min(st.candles.length - 1, Math.ceil(visRng?.to ?? st.candles.length - 1));
      const frvp = computeRangeVolumeProfile(st.candles, startIdx, endIdx, 30, 70);
      if (frvp && frvp.maxBinVolume > 0) {
        const xFromRaw = timeScale.logicalToCoordinate(frvp.startIndex as never);
        const xToRaw = timeScale.logicalToCoordinate(frvp.endIndex as never);
        const xLeft = st.frvpRange ? Math.max(0, Math.min(plotWidth, Math.min(xFromRaw ?? 0, xToRaw ?? plotWidth))) : plotWidth - Math.min(160, plotWidth * 0.16);
        const xRight = st.frvpRange ? Math.max(xLeft + 10, Math.min(plotWidth, Math.max(xFromRaw ?? 0, xToRaw ?? plotWidth))) : plotWidth;
        const maxBarW = st.frvpRange
          ? Math.max(40, Math.min(160, (xRight - xLeft) * 0.72))
          : Math.min(148, plotWidth * 0.16);

        if (st.frvpRange) {
          ctx.fillStyle = 'rgba(79, 70, 229, 0.045)';
          ctx.fillRect(xLeft, 0, xRight - xLeft, plotHeight);
          ctx.strokeStyle = 'rgba(79, 70, 229, 0.55)';
          ctx.lineWidth = 1.25;
          ctx.setLineDash([]);
          ctx.beginPath();
          ctx.moveTo(xLeft, 0);
          ctx.lineTo(xLeft, plotHeight);
          ctx.moveTo(xRight, 0);
          ctx.lineTo(xRight, plotHeight);
          ctx.stroke();
        }

        for (const bin of frvp.bins) {
          const yH = series.priceToCoordinate(bin.priceHigh);
          const yL = series.priceToCoordinate(bin.priceLow);
          if (yH === null || yL === null) continue;
          const totalW = (bin.volume / frvp.maxBinVolume) * maxBarW;
          const buyFrac = bin.volume > 0 ? bin.buyVolume / bin.volume : 0.5;
          const buyW = totalW * buyFrac;
          const sellW = totalW - buyW;
          const top = Math.min(yH, yL) + 0.5;
          const h = Math.max(2, Math.abs(yL - yH) - 1);
          const baseRight = st.frvpRange ? xLeft + totalW : plotWidth;

          if (bin.isPoc) {
            ctx.fillStyle = 'rgba(79, 70, 229, 0.58)';
            ctx.fillRect(baseRight - totalW, top, totalW, h);
          } else {
            const alpha = bin.isValueArea ? 0.34 : 0.14;
            ctx.fillStyle = `rgba(0, 179, 134, ${alpha})`;
            ctx.fillRect(baseRight - totalW, top, buyW, h);
            ctx.fillStyle = `rgba(235, 91, 60, ${alpha})`;
            ctx.fillRect(baseRight - sellW, top, sellW, h);
          }
        }

        const vpLines = [
          { price: frvp.poc, label: `POC ${frvp.poc.toFixed(1)}`, color: '#4338CA', bg: '#E0E7FF', border: '#A5B4FC', width: 1.7 },
          { price: frvp.vah, label: `VAH ${frvp.vah.toFixed(1)}`, color: '#047857', bg: '#D1FAE5', border: '#6EE7B7', width: 1.15 },
          { price: frvp.val, label: `VAL ${frvp.val.toFixed(1)}`, color: '#B91C1C', bg: '#FEE2E2', border: '#FCA5A5', width: 1.15 },
        ];
        for (const vl of vpLines) {
          const vy = series.priceToCoordinate(vl.price);
          if (vy === null || vy < 8 || vy > plotHeight - 6) continue;
          ctx.beginPath();
          ctx.strokeStyle = vl.color;
          ctx.globalAlpha = vl.width > 1.4 ? 0.92 : 0.65;
          ctx.lineWidth = vl.width;
          ctx.setLineDash([]);
          ctx.moveTo(st.frvpRange ? xLeft : 0, vy);
          ctx.lineTo(plotWidth, vy);
          ctx.stroke();
          ctx.globalAlpha = 1;
          ctx.font = '600 10px "JetBrains Mono", monospace';
          const tw = ctx.measureText(vl.label).width;
          drawPill(vl.label, plotWidth - tw - 22, reserveRightY(vy + 4), vl.bg, vl.color, vl.border);
        }
      }
    }

    // SNIPPER / Fundflow Levels (H2, H1, Pivot/FF, L2, L1) — solid lines + crisp padded pills
    if (st.mode === 'spot' && st.fundflowLines.length > 0) {
      for (const level of st.fundflowLines) {
        const y = series.priceToCoordinate(level.price);
        if (y === null || y < 8 || y > plotHeight - 6) continue;
        ctx.beginPath();
        ctx.strokeStyle = level.color;
        ctx.globalAlpha = 0.88;
        ctx.lineWidth = level.width ?? 1.5;
        ctx.setLineDash([]);
        ctx.moveTo(0, y);
        ctx.lineTo(plotWidth, y);
        ctx.stroke();
        ctx.globalAlpha = 1;

        const tag = `${level.label} · ${level.price.toLocaleString('en-IN', { maximumFractionDigits: 2 })}`;
        ctx.font = '600 10px "JetBrains Mono", monospace';
        const tw = ctx.measureText(tag).width;
        drawPill(
          tag,
          plotWidth - tw - 22,
          reserveRightY(y + 4),
          '#FFFFFF',
          level.color,
          `rgba(${level.rgb}, 0.55)`
        );
      }
    }

    // Last 5 Trading Days High & Low Lines — SOLID semantic colors + padded pills (no dashes/dots)
    if (st.overlays.dailyLevels && st.dailyLevels.length > 0) {
      const usedLeftYs: number[] = [];
      const resolveLeftY = (rawY: number) => {
        let y = Math.max(52, Math.min(plotHeight - 10, rawY));
        for (let i = 0; i < 8; i++) {
          const hit = usedLeftYs.find((prev) => Math.abs(prev - y) < 20);
          if (hit === undefined) break;
          y = y < plotHeight / 2 ? hit + 20 : hit - 20;
          y = Math.max(52, Math.min(plotHeight - 10, y));
        }
        usedLeftYs.push(y);
        return y;
      };

      const ordered = [...st.dailyLevels].sort((a, b) => a.rank - b.rank);
      for (const day of ordered) {
        const isHl = st.highlightedDayKey !== null && st.highlightedDayKey === day.dateKey;
        const isDim = st.highlightedDayKey !== null && st.highlightedDayKey !== day.dateKey;
        const alpha = isHl ? 1 : isDim ? 0.16 : day.rank === 1 ? 0.96 : day.rank === 2 ? 0.72 : 0.42;

        const drawLevel = (price: number, kind: 'High' | 'Low', rgb: string, hex: string, pillBg: string) => {
          const y = series.priceToCoordinate(price);
          if (y === null || y < 8 || y > plotHeight - 6) return;
          const xStart = Math.max(0, timeScale.logicalToCoordinate(day.startIndex as never) ?? 0);

          ctx.beginPath();
          ctx.strokeStyle = `rgba(${rgb}, ${alpha})`;
          ctx.lineWidth = isHl ? 2.1 : day.rank === 1 ? 1.65 : 1.05;
          ctx.setLineDash([]);
          ctx.moveTo(xStart, y);
          ctx.lineTo(plotWidth, y);
          ctx.stroke();

          if (isDim) return;

          const fmtPrice =
            st.mode === 'option'
              ? `₹${price.toFixed(1)}`
              : price.toLocaleString('en-IN', { maximumFractionDigits: 0 });
          const text = `${day.shortLabel} ${kind} · ${fmtPrice}`;
          ctx.font = `${isHl || day.rank === 1 ? '600' : '500'} 10px "JetBrains Mono", monospace`;
          const ly = resolveLeftY(y + 4);
          const lx = Math.max(8, Math.min(plotWidth - ctx.measureText(text).width - 28, xStart + 8));
          drawPill(text, lx, ly, pillBg, hex, `rgba(${rgb}, ${Math.min(0.85, alpha * 0.65)})`);
        };

        drawLevel(day.high, 'High', '4, 120, 87', '#047857', '#ECFDF5');
        drawLevel(day.low, 'Low', '185, 28, 28', '#B91C1C', '#FEF2F2');
      }
    }

    // Inspected Signal / Trade Bracket on Spot
    if (st.mode === 'spot' && st.overlays.tradeBrackets && (st.focusedTrade || st.focusedSignal)) {
      const box = st.focusedTrade
        ? {
            s: st.focusedTrade.entryIndex,
            e: st.focusedTrade.exitIndex,
            entry: st.focusedTrade.entryPrice,
            sl: st.focusedTrade.stopLoss,
            tp: st.focusedTrade.takeProfit,
          }
        : {
            s: st.focusedSignal!.barIndex,
            e: Math.min(st.candles.length - 1, st.focusedSignal!.barIndex + 18),
            entry: st.focusedSignal!.entryPrice,
            sl: st.focusedSignal!.stopLoss,
            tp: st.focusedSignal!.takeProfit,
          };

      const yE = series.priceToCoordinate(box.entry);
      const yS = series.priceToCoordinate(box.sl);
      const yT = series.priceToCoordinate(box.tp);
      const x1 = Math.max(0, timeScale.logicalToCoordinate(box.s as never) ?? 0);
      const x2 = Math.min(plotWidth, Math.max(x1 + 56, timeScale.logicalToCoordinate(box.e as never) ?? plotWidth));
      if (yE !== null && yS !== null && yT !== null) {
        ctx.fillStyle = 'rgba(0, 208, 156, 0.14)';
        ctx.fillRect(x1, Math.min(yE, yT), x2 - x1, Math.abs(yT - yE));
        ctx.fillStyle = 'rgba(235, 91, 60, 0.13)';
        ctx.fillRect(x1, Math.min(yE, yS), x2 - x1, Math.abs(yS - yE));
      }
    }

    // Render User Manual Drawings (Trendlines, Horizontal Lines, Rectangles, Price Range Measure)
    const renderDrawing = (d: ManualDrawing, isDraft = false) => {
      const y1 = series.priceToCoordinate(d.p1.price);
      if (y1 === null) return;

      if (d.tool === 'hline') {
        ctx.beginPath();
        ctx.strokeStyle = d.color;
        ctx.lineWidth = isDraft ? 1.2 : 1.5;
        ctx.moveTo(0, y1);
        ctx.lineTo(plotWidth, y1);
        ctx.stroke();

        const tag = d.p1.price.toFixed(2);
        ctx.font = '600 10px "JetBrains Mono", monospace';
        const tw = ctx.measureText(tag).width;
        ctx.fillStyle = d.color;
        ctx.fillRect(plotWidth - tw - 10, y1 - 8, tw + 10, 16);
        ctx.fillStyle = '#FFFFFF';
        ctx.fillText(tag, plotWidth - tw - 5, y1 + 3);
        return;
      }

      if (!d.p2) return;
      const x1 = timeToX(chart, d.p1.time);
      const x2 = timeToX(chart, d.p2.time);
      const y2 = series.priceToCoordinate(d.p2.price);
      if (x1 === null || x2 === null || y2 === null) return;

      if (d.tool === 'trendline') {
        ctx.beginPath();
        ctx.strokeStyle = d.color;
        ctx.lineWidth = isDraft ? 1.4 : 1.8;
        ctx.moveTo(x1, y1);
        ctx.lineTo(x2, y2);
        ctx.stroke();
        ctx.fillStyle = d.color;
        ctx.beginPath();
        ctx.arc(x1, y1, 3, 0, Math.PI * 2);
        ctx.arc(x2, y2, 3, 0, Math.PI * 2);
        ctx.fill();
      } else if (d.tool === 'rect') {
        const rx = Math.min(x1, x2);
        const ry = Math.min(y1, y2);
        const rw = Math.max(4, Math.abs(x2 - x1));
        const rh = Math.max(4, Math.abs(y2 - y1));
        ctx.fillStyle = 'rgba(83, 103, 245, 0.14)';
        ctx.fillRect(rx, ry, rw, rh);
        ctx.strokeStyle = '#5367F5';
        ctx.lineWidth = 1.2;
        ctx.strokeRect(rx, ry, rw, rh);
      } else if (d.tool === 'measure') {
        const rx = Math.min(x1, x2);
        const ry = Math.min(y1, y2);
        const rw = Math.max(4, Math.abs(x2 - x1));
        const rh = Math.max(4, Math.abs(y2 - y1));
        const diff = d.p2.price - d.p1.price;
        const pct = d.p1.price > 0 ? (diff / d.p1.price) * 100 : 0;
        const up = diff >= 0;
        ctx.fillStyle = up ? 'rgba(0, 179, 134, 0.13)' : 'rgba(235, 91, 60, 0.13)';
        ctx.fillRect(rx, ry, rw, rh);
        ctx.strokeStyle = up ? '#00B386' : '#EB5B3C';
        ctx.lineWidth = 1.25;
        ctx.setLineDash([]);
        ctx.strokeRect(rx, ry, rw, rh);

        const label = `${up ? '+' : ''}${diff.toFixed(2)} (${up ? '+' : ''}${pct.toFixed(2)}%)`;
        ctx.font = '600 10px "JetBrains Mono", monospace';
        const tw = ctx.measureText(label).width;
        const lx = rx + rw / 2 - tw / 2;
        const ly = ry + rh / 2 + 4;
        ctx.fillStyle = up ? '#008B68' : '#C94126';
        ctx.fillRect(lx - 5, ly - 11, tw + 10, 15);
        ctx.fillStyle = '#FFFFFF';
        ctx.fillText(label, lx, ly);
      }
    };

    for (const d of st.drawings) {
      renderDrawing(d, false);
    }
    if (st.draftStart && st.draftCursor && st.activeTool !== 'cursor' && st.activeTool !== 'hline') {
      renderDrawing(
        {
          id: 'draft',
          tool: st.activeTool,
          p1: st.draftStart,
          p2: st.draftCursor,
          color: '#5367F5',
        },
        true
      );
    }

    ctx.restore();
  };

  // Mount crisp Groww white TradingView chart
  useEffect(() => {
    if (chartMode !== 'engine' || !chartContainerRef.current) return;
    const container = chartContainerRef.current;

    const chart = createChart(container, {
      width: container.clientWidth,
      height: container.clientHeight,
      layout: {
        background: { type: ColorType.Solid, color: '#FFFFFF' },
        textColor: '#44475B',
        fontFamily: '"JetBrains Mono", monospace',
        fontSize: 11,
      },
      grid: {
        vertLines: { color: '#F3F4F6' },
        horzLines: { color: '#F3F4F6' },
      },
      crosshair: {
        mode: CrosshairMode.Normal,
        vertLine: { color: '#B4B9C5', labelBackgroundColor: '#1E2233' },
        horzLine: { color: '#B4B9C5', labelBackgroundColor: '#1E2233' },
      },
      rightPriceScale: {
        borderColor: '#ECEDF0',
        scaleMargins: { top: 0.1, bottom: 0.16 },
      },
      timeScale: {
        borderColor: '#ECEDF0',
        timeVisible: true,
        secondsVisible: false,
        rightOffset: 10,
        barSpacing: 7.5,
        minBarSpacing: 1.5,
        fixLeftEdge: false,
        fixRightEdge: false,
      },
      handleScroll: {
        mouseWheel: true,
        pressedMouseMove: true,
        horzTouchDrag: true,
        vertTouchDrag: false,
      },
      handleScale: {
        mouseWheel: true,
        pinch: true,
        axisPressedMouseMove: { time: true, price: true },
        axisDoubleClickReset: { time: true, price: true },
      },
      kineticScroll: {
        mouse: true,
        touch: true,
      },
    });

    const candleSeries = chart.addSeries(CandlestickSeries, {
      upColor: '#00B386',
      downColor: '#EB5B3C',
      borderVisible: false,
      wickUpColor: '#00B386',
      wickDownColor: '#EB5B3C',
      priceFormat: { type: 'price', precision: 2, minMove: 0.05 },
    });

    const volSeries = chart.addSeries(HistogramSeries, {
      priceFormat: { type: 'volume' },
      priceScaleId: 'volume',
      lastValueVisible: false,
      priceLineVisible: false,
    });
    chart.priceScale('volume').applyOptions({ scaleMargins: { top: 0.72, bottom: 0 } });

    const ema20Series = chart.addSeries(LineSeries, {
      color: '#F59E0B',
      lineWidth: 1,
      priceLineVisible: false,
      lastValueVisible: false,
      crosshairMarkerVisible: false,
    });

    const ema50Series = chart.addSeries(LineSeries, {
      color: '#5367F5',
      lineWidth: 1,
      priceLineVisible: false,
      lastValueVisible: false,
      crosshairMarkerVisible: false,
    });

    const vwapSeries = chart.addSeries(LineSeries, {
      color: '#7C3AED',
      lineWidth: 2,
      lineStyle: LineStyle.Solid,
      priceLineVisible: false,
      lastValueVisible: false,
      crosshairMarkerVisible: false,
    });

    const markersPlugin = createSeriesMarkers(candleSeries, []);

    chartRef.current = chart;
    candleSeriesRef.current = candleSeries;
    volSeriesRef.current = volSeries;
    ema20SeriesRef.current = ema20Series;
    ema50SeriesRef.current = ema50Series;
    vwapSeriesRef.current = vwapSeries;
    markersPluginRef.current = markersPlugin;

    let lastFrom = -1;
    let lastTo = -1;
    let rangeRaf = 0;
    const handleRange = () => {
      if (rangeRaf) cancelAnimationFrame(rangeRaf);
      rangeRaf = requestAnimationFrame(() => {
        drawOverlays();
        const rng = chart.timeScale().getVisibleLogicalRange();
        if (rng) {
          const f = Math.floor(rng.from);
          const t = Math.ceil(rng.to);
          if (f !== lastFrom || t !== lastTo) {
            lastFrom = f;
            lastTo = t;
            setVisibleRange({ from: f, to: t });
          }
        }
      });
    };
    chart.timeScale().subscribeVisibleLogicalRangeChange(handleRange);
    chart.subscribeCrosshairMove((param) => {
      if (!param.time) {
        setHoveredCandle(null);
        return;
      }
      const ts = Number(param.time) - IST_OFFSET_SEC;
      const found = overlayStateRef.current.candles.find((c) => Math.abs(c.time - ts) < 5);
      setHoveredCandle(found ?? null);
    });

    const ro = new ResizeObserver((entries) => {
      const rect = entries[0]?.contentRect;
      if (rect && rect.width > 0 && rect.height > 0) {
        chart.applyOptions({ width: rect.width, height: rect.height });
        requestAnimationFrame(drawOverlays);
      }
    });
    ro.observe(container);

    return () => {
      if (rangeRaf) cancelAnimationFrame(rangeRaf);
      ro.disconnect();
      chart.timeScale().unsubscribeVisibleLogicalRangeChange(handleRange);
      chart.remove();
    };
  }, [chartMode]);

  // Populate active candles & markers
  useEffect(() => {
    if (chartMode !== 'engine') return;
    const cs = candleSeriesRef.current;
    const vs = volSeriesRef.current;
    const e20 = ema20SeriesRef.current;
    const e50 = ema50SeriesRef.current;
    const vw = vwapSeriesRef.current;
    const chart = chartRef.current;
    if (!cs || !vs || !e20 || !e50 || !vw || !chart) return;

    const shift = (t: number) => (t + IST_OFFSET_SEC) as UTCTimestamp;

    cs.setData(
      activeCandles.map((c) => ({
        time: shift(c.time),
        open: c.open,
        high: c.high,
        low: c.low,
        close: c.close,
      }))
    );

    vs.setData(
      overlays.volume
        ? activeCandles.map((c, idx) => {
            const start = Math.max(0, idx - 19);
            let sum = 0;
            let count = 0;
            for (let k = start; k <= idx; k++) {
              const v = activeCandles[k].volume;
              if (v > 0) {
                sum += v;
                count += 1;
              }
            }
            const avg = count > 0 ? sum / count : 0;
            const isSpike = avg > 0 && c.volume >= avg * 1.6;
            const isUp = c.close >= c.open;
            const color = isSpike
              ? isUp
                ? '#047857'
                : '#DC2626'
              : isUp
              ? 'rgba(0, 179, 134, 0.56)'
              : 'rgba(235, 91, 60, 0.52)';
            return {
              time: shift(c.time),
              value: c.volume,
              color,
            };
          })
        : []
    );

    e20.setData(
      overlays.ema20
        ? activeCandles
            .map((c, idx) => (activeEma20[idx] !== null ? { time: shift(c.time), value: activeEma20[idx]! } : null))
            .filter((x): x is { time: UTCTimestamp; value: number } => x !== null)
        : []
    );

    e50.setData(
      overlays.ema50
        ? activeCandles
            .map((c, idx) => (activeEma50[idx] !== null ? { time: shift(c.time), value: activeEma50[idx]! } : null))
            .filter((x): x is { time: UTCTimestamp; value: number } => x !== null)
        : []
    );

    vw.setData(
      overlays.vwap ? activeCandles.map((c, idx) => ({ time: shift(c.time), value: activeVwap[idx] })) : []
    );

    let markers: SeriesMarker<Time>[] = [];
    if (selectedInstrument.mode === 'option' && showPatternsOnChart) {
      markers = optionPatterns.slice(-30).map((p) => ({
        time: shift(p.time),
        position: p.bias === 'bullish' ? 'belowBar' : 'aboveBar',
        color: p.bias === 'bullish' ? '#00B386' : p.bias === 'bearish' ? '#EB5B3C' : '#D97706',
        shape: p.bias === 'bullish' ? 'arrowUp' : p.bias === 'bearish' ? 'arrowDown' : 'circle',
        text: p.shortTag,
        size: 1,
      }));
    } else if (selectedInstrument.mode === 'spot') {
      if (showPatternsOnChart) {
        markers = spotPatterns
          .filter((p) => p.bias !== 'neutral')
          .slice(-24)
          .map((p) => ({
            time: shift(p.time),
            position: p.bias === 'bullish' ? 'belowBar' : 'aboveBar',
            color: p.bias === 'bullish' ? '#00B386' : '#EB5B3C',
            shape: p.bias === 'bullish' ? 'arrowUp' : 'arrowDown',
            text: `${p.shortTag} ${p.bias === 'bullish' ? 'CE' : 'PE'}`,
            size: 1,
          }));
      }
      if (overlays.signals) {
        const enabled = new Set(enabledStrategies);
        const stratMarkers: SeriesMarker<Time>[] = signals
          .filter((s) => enabled.has(s.strategyId))
          .slice(-25)
          .map((s) => ({
            time: shift(s.time),
            position: s.direction === 'long' ? 'belowBar' : 'aboveBar',
            color: s.strategyId === 'vwap_orb' ? '#5367F5' : s.direction === 'long' ? '#008B68' : '#C94126',
            shape: 'circle',
            text: s.strategyId === 'vwap_orb' ? 'OR' : s.strategyId === 'order_blocks' ? 'OB' : 'SN',
            size: 1,
          }));
        markers = [...markers, ...stratMarkers];
      }
    }
    markers.sort((a, b) => Number(a.time) - Number(b.time));
    markersPluginRef.current?.setMarkers(markers);

    // Only fit the visible window when the instrument, timeframe, or range actually changes.
    // Background polls, overlay toggles, and strategy toggles MUST preserve the user's zoom & pan!
    const viewportKey = `${symbol}:${timeframe}:${range}:${selectedInstrument.mode}:${selectedInstrument.strike}:${selectedInstrument.type}`;
    if (
      activeCandles.length > 0 &&
      !focusedSignal &&
      !focusedTrade &&
      lastViewportKeyRef.current !== viewportKey
    ) {
      lastViewportKeyRef.current = viewportKey;
      chart.timeScale().setVisibleLogicalRange({
        from: Math.max(0, activeCandles.length - 115),
        to: activeCandles.length + 8,
      });
    }

    requestAnimationFrame(drawOverlays);
  }, [
    activeCandles,
    activeEma20,
    activeEma50,
    activeVwap,
    signals,
    enabledStrategies,
    optionPatterns,
    spotPatterns,
    showPatternsOnChart,
    overlays,
    selectedInstrument.mode,
    selectedInstrument.strike,
    selectedInstrument.type,
    symbol,
    timeframe,
    range,
    focusedSignal,
    focusedTrade,
    chartMode,
  ]);

  useEffect(() => {
    const series = candleSeriesRef.current;
    if (!series || chartMode !== 'engine') return;

    if (snipperPriceLineRef.current) {
      series.removePriceLine(snipperPriceLineRef.current);
      snipperPriceLineRef.current = null;
    }
    for (const line of squarePriceLinesRef.current) series.removePriceLine(line);
    squarePriceLinesRef.current = [];
    if (showSnipperOptionMark) {
      snipperPriceLineRef.current = series.createPriceLine({
        price: trackedSnipper?.sniper ?? 0,
        color: '#4F46E5',
        lineWidth: 2,
        lineStyle: LineStyle.Solid,
        axisLabelVisible: true,
        title: `${snipperDateTag} SNIPPER`,
      });
      if (squareLevels && selectedInstrument.type === trackedSnipper?.potential) {
        squarePriceLinesRef.current = [
          series.createPriceLine({ price: squareLevels.target1, color: '#059669', lineWidth: 1, lineStyle: LineStyle.Solid, axisLabelVisible: true, title: 'Target 1' }),
          series.createPriceLine({ price: squareLevels.target2, color: '#047857', lineWidth: 2, lineStyle: LineStyle.Solid, axisLabelVisible: true, title: 'Target 2' }),
          series.createPriceLine({ price: squareLevels.stop1, color: '#DC2626', lineWidth: 1, lineStyle: LineStyle.Solid, axisLabelVisible: true, title: 'Stop 1' }),
          series.createPriceLine({ price: squareLevels.stop2, color: '#B91C1C', lineWidth: 2, lineStyle: LineStyle.Solid, axisLabelVisible: true, title: 'Stop 2' }),
        ];
      }
    }

    return () => {
      if (snipperPriceLineRef.current) {
        series.removePriceLine(snipperPriceLineRef.current);
      }
      for (const line of squarePriceLinesRef.current) series.removePriceLine(line);
      squarePriceLinesRef.current = [];
      snipperPriceLineRef.current = null;
    };
  }, [chartMode, showSnipperOptionMark, trackedSnipper?.sniper, trackedSnipper?.potential, squareLevels?.target1, squareLevels?.target2, squareLevels?.stop1, squareLevels?.stop2, snipperDateTag, selectedInstrument.type]);

  useEffect(() => {
    if (chartMode === 'engine') requestAnimationFrame(drawOverlays);
  }, [highlightedDayKey, overlays, activeDailyLevels, focusedSignal, focusedTrade, chartMode, showMsr, drawings, draftStart, draftCursor, fundflowLines, showFrvp, frvpRange]);

  useEffect(() => {
    if (chartMode !== 'engine' || !chartRef.current || spotCandles.length === 0) return;
    if (!focusedSignal && !focusedTrade) return;
    setSelectedInstrument((prev) =>
      prev.mode === 'spot' ? prev : { mode: 'spot', strike: chain.atmStrike, type: 'CE' }
    );
    const startIdx = focusedTrade ? focusedTrade.entryIndex : focusedSignal!.barIndex;
    const endIdx = focusedTrade
      ? focusedTrade.exitIndex
      : Math.min(spotCandles.length - 1, focusedSignal!.barIndex + 18);
    chartRef.current.timeScale().setVisibleLogicalRange({
      from: Math.max(0, startIdx - 18),
      to: Math.min(spotCandles.length + 6, endIdx + 18),
    });
    requestAnimationFrame(drawOverlays);
  }, [focusedSignal, focusedTrade, chartMode, spotCandles.length, chain.atmStrike]);

  // TradingView Live Embed
  useEffect(() => {
    if (chartMode !== 'tradingview' || !tvContainerRef.current) return;
    const container = tvContainerRef.current;
    container.innerHTML = '';
    const widgetHost = document.createElement('div');
    widgetHost.className = 'tradingview-widget-container__widget h-full w-full';
    container.appendChild(widgetHost);
    const script = document.createElement('script');
    script.src = 'https://s3.tradingview.com/external-embedding/embed-widget-advanced-chart.js';
    script.async = true;
    script.type = 'text/javascript';
    script.textContent = JSON.stringify({
      autosize: true,
      symbol: symbolMeta.tradingViewSymbol,
      interval: timeframe === '5m' ? '5' : timeframe === '15m' ? '15' : timeframe === '1h' ? '60' : 'D',
      timezone: 'Asia/Kolkata',
      theme: 'light',
      style: '1',
      locale: 'en',
      backgroundColor: '#FFFFFF',
      gridColor: '#F3F4F6',
      allow_symbol_change: true,
      save_image: false,
      studies: ['STD;VWAP'],
      support_host: 'https://www.tradingview.com',
    });
    container.appendChild(script);
    return () => {
      container.innerHTML = '';
    };
  }, [chartMode, symbolMeta.tradingViewSymbol, timeframe]);

  // Mouse interaction layer when manual drawing tool is active
  const getPointFromEvent = (e: React.MouseEvent<HTMLDivElement>): ManualDrawingPoint | null => {
    const chart = chartRef.current;
    const series = candleSeriesRef.current;
    const rect = e.currentTarget.getBoundingClientRect();
    if (!chart || !series || activeCandles.length === 0) return null;

    const x = e.clientX - rect.left;
    const y = e.clientY - rect.top;
    const price = series.coordinateToPrice(y);
    if (price === null || !Number.isFinite(price)) return null;

    const logical = chart.timeScale().coordinateToLogical(x);
    let time = activeCandles[activeCandles.length - 1].time;
    if (logical !== null && Number.isFinite(logical)) {
      const idx = Math.max(0, Math.min(activeCandles.length - 1, Math.round(logical)));
      time = activeCandles[idx].time;
    }
    return { time, price: Number(price.toFixed(2)) };
  };

  const handleDrawClick = (e: React.MouseEvent<HTMLDivElement>) => {
    if (frvpPicking) {
      const chart = chartRef.current;
      const rect = e.currentTarget.getBoundingClientRect();
      if (!chart || activeCandles.length === 0) return;
      const logical = chart.timeScale().coordinateToLogical(e.clientX - rect.left);
      const idx =
        logical !== null && Number.isFinite(logical)
          ? Math.max(0, Math.min(activeCandles.length - 1, Math.round(logical)))
          : activeCandles.length - 1;
      if (frvpAnchorStart === null) {
        setFrvpAnchorStart(idx);
      } else {
        setFrvpRange({ from: Math.min(frvpAnchorStart, idx), to: Math.max(frvpAnchorStart, idx) });
        setFrvpAnchorStart(null);
        setFrvpPicking(false);
        setShowFrvp(true);
      }
      return;
    }
    if (activeTool === 'cursor') return;
    const pt = getPointFromEvent(e);
    if (!pt) return;

    if (activeTool === 'hline') {
      persistDrawings([
        ...drawings,
        { id: `dr-${Date.now()}`, tool: 'hline', p1: pt, color: '#5367F5' },
      ]);
      setActiveTool('cursor');
      return;
    }

    if (!draftStart) {
      setDraftStart(pt);
      setDraftCursor(pt);
    } else {
      persistDrawings([
        ...drawings,
        { id: `dr-${Date.now()}`, tool: activeTool, p1: draftStart, p2: pt, color: '#5367F5' },
      ]);
      setDraftStart(null);
      setDraftCursor(null);
      setActiveTool('cursor');
    }
  };

  const handleDrawMove = (e: React.MouseEvent<HTMLDivElement>) => {
    if (!draftStart || activeTool === 'cursor' || activeTool === 'hline') return;
    const pt = getPointFromEvent(e);
    if (pt) setDraftCursor(pt);
  };

  const activeBar = hoveredCandle ?? activeCandles[activeCandles.length - 1] ?? null;
  const barDiff = activeBar ? activeBar.close - activeBar.open : 0;
  const barDiffPct = activeBar && activeBar.open > 0 ? (barDiff / activeBar.open) * 100 : 0;
  const activeBarVolRatio = useMemo(() => {
    if (!activeBar || activeBar.volume <= 0 || activeCandles.length === 0) return null;
    const idx = activeCandles.findIndex((c) => c.time === activeBar.time);
    const end = idx >= 0 ? idx : activeCandles.length - 1;
    const start = Math.max(0, end - 19);
    let sum = 0;
    let count = 0;
    for (let k = start; k <= end; k++) {
      const v = activeCandles[k].volume;
      if (v > 0) {
        sum += v;
        count += 1;
      }
    }
    const avg = count > 0 ? sum / count : 0;
    return avg > 0 ? activeBar.volume / avg : null;
  }, [activeBar, activeCandles]);
  const liveBid =
    selectedInstrument.mode === 'option'
      ? selectedLeg.bid ?? Math.max(0.05, selectedLeg.ltp - 0.45)
      : selectedRow.ce.bid ?? selectedRow.ce.ltp;
  const liveAsk =
    selectedInstrument.mode === 'option'
      ? selectedLeg.ask ?? selectedLeg.ltp + 0.45
      : selectedRow.ce.ask ?? selectedRow.ce.ltp;

  const isRangeDisabled = (r: RangeId) => {
    if (timeframe === '5m' && (r === '3mo' || r === '6mo' || r === '1y')) return true;
    if (timeframe === '15m' && (r === '6mo' || r === '1y')) return true;
    if (timeframe === '1h' && r === '1y') return true;
    return false;
  };

  const focusBarIndex = (barIndex: number) => {
    if (!chartRef.current || spotCandles.length === 0) return;
    setSelectedInstrument({ mode: 'spot', strike: chain.atmStrike, type: 'CE' });
    chartRef.current.timeScale().setVisibleLogicalRange({
      from: Math.max(0, barIndex - 26),
      to: Math.min(spotCandles.length + 6, barIndex + 18),
    });
    requestAnimationFrame(drawOverlays);
  };

  const atmInsertIndex = chain.rows.findIndex((r) => r.strike > spotPrice);
  const panelWidthClass =
    layoutMode === 'split'
      ? rightPanel === 'chain' && showGreeks
        ? 'w-[560px] max-w-[48vw]'
        : 'w-[440px] max-w-[44vw]'
      : rightPanel === 'chain' && showGreeks
      ? 'w-[540px] max-w-[48vw]'
      : 'w-[336px] max-w-[40vw]';

  const applyLayout = (mode: 'standard' | 'wide' | 'split') => {
    setLayoutMode(mode);
    if (mode === 'wide') {
      setRightPanel(null);
    } else if (rightPanel === null) {
      setRightPanel(mode === 'split' ? 'signals' : 'chain');
    }
    window.setTimeout(() => {
      const container = chartContainerRef.current;
      if (chartRef.current && container && container.clientWidth > 0 && container.clientHeight > 0) {
        chartRef.current.applyOptions({ width: container.clientWidth, height: container.clientHeight });
      }
      requestAnimationFrame(drawOverlays);
    }, 180);
  };

  const extraSymbols = (['NIFTY50', 'BANKNIFTY', 'SENSEX', 'INDIAVIX', 'CRUDEOIL', 'GOLD', 'USDINR'] as SymbolId[]).filter((s) => s !== symbol);

  const filteredGuideItems = useMemo(() => {
    const q = guideQuery.trim().toLowerCase();
    if (!q) return SIGNAL_GUIDE_ITEMS;
    return SIGNAL_GUIDE_ITEMS.filter(
      (item) =>
        item.tag.toLowerCase().includes(q) ||
        item.title.toLowerCase().includes(q) ||
        item.bias.toLowerCase().includes(q) ||
        item.meaningEn.toLowerCase().includes(q) ||
        item.meaningTe.toLowerCase().includes(q)
    );
  }, [guideQuery]);

  const vixRegime = useMemo(() => {
    if (symbol !== 'INDIAVIX') return null;
    if (spotPrice < 13) return { label: 'Calm Market', te: 'శాంత మార్కెట్', tone: 'bg-[#EBFCF7] text-[#008B68] border-[#A7F3D0]', hint: 'Option premiums stay low; breakout moves often start suddenly.' };
    if (spotPrice < 18) return { label: 'Normal Volatility', te: 'సాధారణ మార్కెట్', tone: 'bg-[#EEF2FF] text-[#4338CA] border-[#C7D2FE]', hint: 'Ideal balanced regime for directional option buying and algo signals.' };
    if (spotPrice < 24) return { label: 'Elevated Fear', te: 'ఎక్కువ ఊగిసలాట', tone: 'bg-[#FFF5E8] text-[#9A5B00] border-[#FCD34D]', hint: 'Wider swings — consider smaller lot size and wider SL buffer.' };
    return { label: 'High Panic', te: 'అధిక భయం', tone: 'bg-[#FEF2F0] text-[#B91C1C] border-[#FECACA]', hint: 'Extreme volatility and SL hunting risk. Trade reduced lots carefully.' };
  }, [symbol, spotPrice]);

  return (
    <div
      className={
        fullscreen
          ? 'fixed inset-0 z-50 flex flex-col h-screen w-screen bg-white overflow-hidden'
          : 'flex flex-col h-[calc(100vh-60px)] min-h-[580px] bg-white overflow-hidden relative'
      }
    >
      {/* Groww Top Live Market Ticker Strip — hidden in Fullscreen Hide-All mode */}
      {!fullscreen && (
      <div className="h-9 px-3 border-b border-[#ECEDF0] bg-white flex items-center gap-3 overflow-x-auto no-scrollbar text-xs font-mono tabular-nums">
        {(quotes.length > 0
          ? quotes
          : ALL_SYMBOL_IDS.map((id) => ({
              id,
              label: SYMBOL_CATALOG[id].shortName,
              price: SYMBOL_CATALOG[id].basePrice,
              change: 0,
              changePct: 0,
              switchable: true,
              live: false,
            }))
        ).map((q) => {
          const isCurrent = q.id === symbol;
          const up = q.change >= 0;
          return (
            <button
              key={q.id}
              type="button"
              onClick={() => onSymbolChange(q.id as SymbolId)}
              className={`flex items-center gap-2 whitespace-nowrap shrink-0 cursor-pointer px-2 py-0.5 rounded transition-colors ${
                isCurrent ? 'bg-[#EBFCF7] text-[#1E2233] font-semibold' : 'text-[#44475B] hover:bg-[#F3F4F6]'
              }`}
            >
              <span
                aria-label={q.live ? 'Live quote' : 'Fallback price'}
                title={q.live ? 'Live market quote' : 'Live quote unavailable; fallback price shown'}
                className={`h-1.5 w-1.5 rounded-full ${q.live ? 'bg-[#00B386]' : 'bg-[#D97706]'}`}
              />
              <span className="font-sans font-semibold">{q.label}</span>
              <span>{formatPrice(q.price)}</span>
              <span className={up ? 'text-[#00B386]' : 'text-[#EB5B3C]'}>
                {up ? '+' : ''}
                {q.change.toFixed(2)} ({up ? '+' : ''}
                {q.changePct.toFixed(2)}%)
              </span>
            </button>
          );
        })}
      </div>
      )}

      {/* Main Groww Split Terminal Body */}
      <div className="flex-1 flex min-h-0 overflow-hidden">
        {/* LEFT: Primary White TradingView Chart + Vertical Drawing Toolbar */}
        <div className="flex-1 min-w-0 flex flex-col border-r border-[#ECEDF0]">
          {/* Chart Toolbar */}
          <div className="h-11 px-3 border-b border-[#ECEDF0] bg-white flex items-center justify-between gap-2 relative z-30">
            <div className="flex items-center gap-2 min-w-0">
              {/* Clickable Symbol Switcher Dropdown */}
              <div className="relative" ref={symbolMenuRef}>
                <button
                  type="button"
                  onClick={() => setSymbolMenuOpen((v) => !v)}
                  className="flex items-center gap-1 px-2 py-1 rounded-md border border-[#ECEDF0] bg-[#F8F9FB] hover:bg-[#EBFCF7] hover:border-[#00D09C]/60 text-xs font-semibold text-[#1E2233] cursor-pointer transition-colors max-w-[230px]"
                  title="Switch market symbol (Indices, VIX, Crude Oil, Gold, USD/INR)"
                >
                  <span className="truncate">{activeTitle}</span>
                  <ChevronDown className="w-3.5 h-3.5 shrink-0 text-[#667085]" />
                </button>

                {symbolMenuOpen && (
                  <div className="absolute top-9 left-0 w-72 p-2 bg-white border border-[#ECEDF0] rounded-xl shadow-xl z-50 space-y-2">
                    {selectedInstrument.mode === 'option' && (
                      <button
                        type="button"
                        onClick={() => {
                          setSelectedInstrument({ mode: 'spot', strike: chain.atmStrike, type: 'CE' });
                          setSymbolMenuOpen(false);
                        }}
                        className="w-full px-2.5 py-1.5 rounded-lg bg-[#EBFCF7] text-[#008B68] text-xs font-semibold text-left hover:bg-[#D4F6EC] cursor-pointer"
                      >
                        ← Back to {symbolMeta.displayName} Spot
                      </button>
                    )}

                    <div>
                      <div className="px-2 pb-1 text-[10px] font-semibold uppercase tracking-wide text-[#7C7E8C]">
                        F&O Indices (Option Chain)
                      </div>
                      <div className="space-y-0.5">
                        {OPTION_SYMBOL_IDS.map((id) => {
                          const q = quotes.find((item) => item.id === id);
                          const price = q?.live ? q.price : SYMBOL_CATALOG[id].basePrice;
                          const pct = q?.live ? q.changePct : 0;
                          const active = symbol === id && selectedInstrument.mode === 'spot';
                          return (
                            <button
                              key={id}
                              type="button"
                              onClick={() => {
                                onSymbolChange(id);
                                setSelectedInstrument({ mode: 'spot', strike: chain.atmStrike, type: 'CE' });
                                setSymbolMenuOpen(false);
                              }}
                              className={`w-full px-2.5 py-1.5 rounded-lg flex items-center justify-between text-xs cursor-pointer ${
                                active ? 'bg-[#EBFCF7] text-[#008B68] font-semibold' : 'hover:bg-[#F8F9FB] text-[#1E2233]'
                              }`}
                            >
                              <div className="text-left">
                                <div>{SYMBOL_CATALOG[id].shortName}</div>
                                <div className="text-[10px] text-[#7C7E8C] font-normal">Lot {SYMBOL_CATALOG[id].lotSize}</div>
                              </div>
                              <div className="text-right font-mono tabular-nums">
                                <div>{formatPrice(price)}</div>
                                <div className={`text-[10px] ${pct >= 0 ? 'text-[#00B386]' : 'text-[#EB5B3C]'}`}>
                                  {pct >= 0 ? '+' : ''}{pct.toFixed(2)}%
                                </div>
                              </div>
                            </button>
                          );
                        })}
                      </div>
                    </div>

                    <div className="border-t border-[#ECEDF0] pt-1.5">
                      <div className="px-2 pb-1 text-[10px] font-semibold uppercase tracking-wide text-[#7C7E8C]">
                        Volatility & Macro Watch
                      </div>
                      <div className="space-y-0.5">
                        {ALL_SYMBOL_IDS.filter((id) => !SYMBOL_CATALOG[id].hasOptions).map((id) => {
                          const q = quotes.find((item) => item.id === id);
                          const price = q?.live ? q.price : SYMBOL_CATALOG[id].basePrice;
                          const pct = q?.live ? q.changePct : 0;
                          const active = symbol === id;
                          return (
                            <button
                              key={id}
                              type="button"
                              onClick={() => {
                                onSymbolChange(id);
                                setSymbolMenuOpen(false);
                              }}
                              className={`w-full px-2.5 py-1.5 rounded-lg flex items-center justify-between text-xs cursor-pointer ${
                                active ? 'bg-[#EEF2FF] text-[#4338CA] font-semibold' : 'hover:bg-[#F8F9FB] text-[#1E2233]'
                              }`}
                            >
                              <div className="text-left">
                                <div>{SYMBOL_CATALOG[id].displayName}</div>
                                <div className="text-[10px] text-[#7C7E8C] font-normal capitalize">{SYMBOL_CATALOG[id].category}</div>
                              </div>
                              <div className="text-right font-mono tabular-nums">
                                <div>{formatPrice(price)}</div>
                                <div className={`text-[10px] ${pct >= 0 ? 'text-[#00B386]' : 'text-[#EB5B3C]'}`}>
                                  {pct >= 0 ? '+' : ''}{pct.toFixed(2)}%
                                </div>
                              </div>
                            </button>
                          );
                        })}
                      </div>
                    </div>
                  </div>
                )}
              </div>
              {historySource && (
                <span
                  title={`Chart candle source: ${historySource.replaceAll('_', ' ')}`}
                  className={`rounded px-1.5 py-0.5 text-[9px] font-semibold whitespace-nowrap ${
                    historySource === 'upstox_live' || historySource === 'yahoo_live'
                      ? 'bg-[#E9F8F2] text-[#008C6A]'
                      : 'bg-[#FFF5E8] text-[#9A5B00]'
                  }`}
                >
                  {historySource === 'upstox_live'
                    ? 'Upstox candles'
                    : historySource === 'yahoo_live'
                    ? 'Yahoo candles'
                    : historySource === 'calibrated_archive'
                    ? 'Archive candles'
                    : 'CSV candles'}
                </span>
              )}
              {showSnipperOptionMark && (
                <span className="px-2 py-0.5 text-[10px] font-semibold text-[#008C6A] bg-[#E9F8F2] rounded whitespace-nowrap shrink-0">
                  {snipperDateTag} SNIPPER {trackedSnipper?.sniper.toFixed(3)}
                </span>
              )}
              {selectedInstrument.mode === 'option' && (
                <button
                  type="button"
                  onClick={() =>
                    setSelectedInstrument({ mode: 'spot', strike: chain.atmStrike, type: 'CE' })
                  }
                  className="px-2 py-0.5 text-[11px] font-medium text-[#008B68] bg-[#EBFCF7] rounded hover:bg-[#D4F6EC] whitespace-nowrap shrink-0 cursor-pointer"
                >
                  Spot Chart
                </button>
              )}

              <span className="text-[#E5E7EB]" aria-hidden="true">|</span>

              <div className="flex items-center gap-0.5">
                {TIMEFRAMES.map((tf) => (
                  <button
                    key={tf}
                    type="button"
                    onClick={() => onTimeframeChange(tf)}
                    className={`px-2 py-1 text-xs font-mono rounded cursor-pointer whitespace-nowrap shrink-0 ${
                      timeframe === tf
                        ? 'bg-[#EBFCF7] text-[#008B68] font-semibold'
                        : 'text-[#44475B] hover:bg-[#F3F4F6]'
                    }`}
                  >
                    {tf}
                  </button>
                ))}
              </div>

              <span className="text-[#E5E7EB]" aria-hidden="true">|</span>

              {/* Indicators Popover */}
              <div className="relative" ref={indicatorsMenuRef}>
                <button
                  type="button"
                  onClick={() => setIndicatorsOpen((v) => !v)}
                  className="flex items-center gap-1 px-2 py-1 text-xs font-medium text-[#44475B] hover:bg-[#F3F4F6] rounded cursor-pointer whitespace-nowrap shrink-0"
                >
                  <SlidersHorizontal className="w-3.5 h-3.5" />
                  <span>Indicators</span>
                  <ChevronDown className="w-3 h-3" />
                </button>

                {indicatorsOpen && (
                  <div className="absolute top-9 left-0 w-56 p-2 bg-white border border-[#ECEDF0] rounded-xl shadow-lg z-50 space-y-1 text-xs">
                    {[
                      { label: '5-Day High / Low', checked: overlays.dailyLevels, toggle: () => onToggleOverlay('dailyLevels') },
                      { label: 'Max Pain / S / R', checked: showMsr, toggle: () => setShowMsr((v) => !v) },
                      { label: 'CE/PE Pattern Signals', checked: showPatternsOnChart, toggle: () => setShowPatternsOnChart((v) => !v) },
                      { label: 'Trend Order Blocks', checked: overlays.orderBlocks, toggle: () => onToggleOverlay('orderBlocks') },
                      { label: 'Fixed Range Vol Profile', checked: showFrvp, toggle: () => setShowFrvp((v) => !v) },
                      { label: 'RSI (14) + Signal', checked: showRsi, toggle: () => setShowRsi((v) => !v) },
                      { label: 'EMA 20 / 9', checked: overlays.ema20, toggle: () => onToggleOverlay('ema20') },
                      { label: 'EMA 50 / 21', checked: overlays.ema50, toggle: () => onToggleOverlay('ema50') },
                      { label: 'Session VWAP', checked: overlays.vwap, toggle: () => onToggleOverlay('vwap') },
                    ].map((opt) => (
                      <label
                        key={opt.label}
                        className="flex items-center justify-between px-2.5 py-1.5 rounded-lg hover:bg-[#F8F9FB] cursor-pointer text-[#1E2233]"
                      >
                        <span>{opt.label}</span>
                        <input
                          type="checkbox"
                          checked={opt.checked}
                          onChange={opt.toggle}
                          className="w-3.5 h-3.5 accent-[#00B386] cursor-pointer"
                        />
                      </label>
                    ))}
                  </div>
                )}
              </div>

              <span className="text-[#E5E7EB] hidden lg:inline" aria-hidden="true">|</span>

              {/* Quick Indicator Pills: FRVP, Anchor, RSI */}
              <div className="hidden lg:flex items-center gap-1">
                <button
                  type="button"
                  onClick={() => setShowFrvp((v) => !v)}
                  title="Toggle Fixed Range Volume Profile (FRVP)"
                  className={`px-2 py-1 text-[11px] font-semibold rounded cursor-pointer whitespace-nowrap ${
                    showFrvp ? 'bg-[#E0E7FF] text-[#4338CA]' : 'text-[#667085] hover:bg-[#F3F4F6]'
                  }`}
                >
                  FRVP
                </button>
                {showFrvp && (
                  <button
                    type="button"
                    onClick={() => {
                      if (frvpRange) {
                        setFrvpRange(null);
                        setFrvpAnchorStart(null);
                        setFrvpPicking(false);
                      } else {
                        setFrvpPicking((v) => !v);
                        setFrvpAnchorStart(null);
                      }
                    }}
                    title="Click 2 candles to anchor Fixed Range Volume Profile"
                    className={`px-1.5 py-1 text-[10px] font-medium rounded border cursor-pointer whitespace-nowrap ${
                      frvpPicking
                        ? 'bg-[#4F46E5] text-white border-[#4F46E5]'
                        : frvpRange
                        ? 'bg-[#EEF2FF] text-[#4338CA] border-[#A5B4FC]'
                        : 'text-[#667085] border-[#ECEDF0] hover:bg-[#F3F4F6]'
                    }`}
                  >
                    {frvpPicking
                      ? frvpAnchorStart === null
                        ? 'Click Start'
                        : 'Click End'
                      : frvpRange
                      ? 'Clear FRVP'
                      : 'Anchor'}
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => setShowRsi((v) => !v)}
                  title="Toggle RSI (14) Momentum Pane"
                  className={`flex items-center gap-1 px-2 py-1 text-[11px] font-semibold rounded cursor-pointer whitespace-nowrap ${
                    showRsi ? 'bg-[#EEF2FF] text-[#4338CA]' : 'text-[#667085] hover:bg-[#F3F4F6]'
                  }`}
                >
                  <Activity className="w-3 h-3" />
                  RSI
                </button>
              </div>
            </div>

            <div className="flex items-center gap-1.5 shrink-0">
              {(focusedSignal || focusedTrade || highlightedDayKey) && (
                <button
                  type="button"
                  onClick={() => {
                    onClearFocus();
                    setHighlightedDayKey(null);
                  }}
                  className="px-2 py-1 text-[11px] font-medium text-[#44475B] bg-[#F3F4F6] rounded hover:bg-[#E5E7EB] cursor-pointer"
                >
                  Reset Focus
                </button>
              )}

              {/* 1 to 4 Multi-Chart Layout Selector (Always Visible) */}
              <div className="flex items-center p-0.5 bg-[#F8F9FB] border border-[#D0D5DD] rounded-md gap-0.5" title="Show 1, 2 side-by-side, 3, or 4 charts at once">
                {([
                  { cnt: 1 as const, label: '1', title: '1 Chart' },
                  { cnt: 2 as const, label: '2 Side', title: '2 Charts Side-by-Side' },
                  { cnt: 3 as const, label: '3', title: '3 Charts' },
                  { cnt: 4 as const, label: '4', title: '4 Charts Grid' },
                ]).map((opt) => (
                  <button
                    key={opt.cnt}
                    type="button"
                    title={opt.title}
                    onClick={() => {
                      setChartCount(opt.cnt);
                      if (opt.cnt >= 2 && window.innerWidth < 1440 && rightPanel !== null) {
                        setRightPanel(null);
                        setLayoutMode('wide');
                      }
                      window.setTimeout(() => {
                        const c = chartContainerRef.current;
                        if (chartRef.current && c && c.clientWidth > 0 && c.clientHeight > 0) {
                          chartRef.current.applyOptions({ width: c.clientWidth, height: c.clientHeight });
                        }
                        requestAnimationFrame(drawOverlays);
                      }, 140);
                    }}
                    className={`flex items-center gap-1 px-1.5 py-0.5 text-[10px] font-semibold rounded transition-colors cursor-pointer whitespace-nowrap ${
                      chartCount === opt.cnt
                        ? 'bg-[#00B386] text-white shadow-xs'
                        : 'text-[#44475B] hover:bg-white hover:text-[#1E2233]'
                    }`}
                  >
                    {opt.cnt === 2 ? <Columns2 className="w-3 h-3" /> : opt.cnt === 4 ? <LayoutGrid className="w-3 h-3" /> : null}
                    <span>{opt.label}</span>
                  </button>
                ))}
              </div>

              {/* Signal Definitions (English + తెలుగు) */}
              <button
                type="button"
                onClick={() => setGuideModalOpen(true)}
                title="Chart Signal Meanings (English + తెలుగు)"
                className="flex items-center gap-1 px-2 py-1 text-[11px] font-medium text-[#4338CA] bg-[#EEF2FF] hover:bg-[#E0E7FF] rounded border border-[#C7D2FE] cursor-pointer whitespace-nowrap shrink-0"
              >
                <HelpCircle className="w-3.5 h-3.5" />
                <span className="hidden sm:inline">Guide</span>
              </button>

              {!fullscreen && rightPanel === null && (
                <button
                  type="button"
                  onClick={() => setRightPanel('chain')}
                  title="Open Option Chain / Signals / Positions panel"
                  className="flex items-center gap-1 px-2 py-1 text-[11px] font-semibold text-[#008B68] bg-[#EBFCF7] hover:bg-[#D4F6EC] rounded border border-[#A7F3D0] cursor-pointer whitespace-nowrap shrink-0"
                >
                  <PanelRightOpen className="w-3.5 h-3.5" />
                  <span>Panel</span>
                </button>
              )}

              {!fullscreen && (
                <div className="hidden xl:flex items-center p-0.5 bg-[#F8F9FB] border border-[#ECEDF0] rounded-md">
                  {([
                    { id: 'standard' as const, label: 'Standard' },
                    { id: 'wide' as const, label: 'Wide' },
                    { id: 'split' as const, label: 'Split' },
                  ]).map((opt) => (
                    <button
                      key={opt.id}
                      type="button"
                      onClick={() => applyLayout(opt.id)}
                      className={`px-2 py-0.5 text-[11px] font-medium rounded transition-colors cursor-pointer ${
                        layoutMode === opt.id
                          ? 'bg-white text-[#008B68] shadow-xs'
                          : 'text-[#667085] hover:text-[#1E2233]'
                      }`}
                    >
                      {opt.label}
                    </button>
                  ))}
                </div>
              )}

              <button
                type="button"
                onClick={() => setChartMode(chartMode === 'engine' ? 'tradingview' : 'engine')}
                className={`hidden xl:flex items-center gap-1 px-2 py-1 text-xs font-medium rounded border cursor-pointer whitespace-nowrap shrink-0 ${
                  chartMode === 'tradingview'
                    ? 'bg-[#EBFCF7] text-[#008B68] border-[#00D09C]/60'
                    : 'text-[#44475B] border-[#ECEDF0] hover:bg-[#F8F9FB]'
                }`}
              >
                <ExternalLink className="w-3 h-3" />
                {chartMode === 'tradingview' ? 'Engine' : 'TV'}
              </button>
              <button
                type="button"
                onClick={onRefresh}
                title="Refresh live data"
                aria-label="Refresh live data"
                className="p-1.5 text-[#7C7E8C] hover:text-[#1E2233] rounded hover:bg-[#F3F4F6] cursor-pointer"
              >
                <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
              </button>
              <button
                type="button"
                onClick={() => {
                  lastViewportKeyRef.current = `${symbol}:${timeframe}:${range}:${selectedInstrument.mode}:${selectedInstrument.strike}:${selectedInstrument.type}`;
                  chartRef.current?.timeScale().fitContent();
                  requestAnimationFrame(drawOverlays);
                }}
                title="Fit / reset chart zoom"
                aria-label="Fit chart"
                className="px-1.5 py-1 text-[10px] font-medium text-[#44475B] hover:text-[#1E2233] rounded hover:bg-[#F3F4F6] cursor-pointer"
              >
                Fit
              </button>
              <button
                type="button"
                onClick={() => {
                  onFullscreenChange?.(!fullscreen);
                  window.setTimeout(() => {
                    const c = chartContainerRef.current;
                    if (chartRef.current && c && c.clientWidth > 0 && c.clientHeight > 0) {
                      chartRef.current.applyOptions({ width: c.clientWidth, height: c.clientHeight });
                    }
                    requestAnimationFrame(drawOverlays);
                  }, 120);
                }}
                title={fullscreen ? 'Exit Full Screen (Esc)' : 'Full Screen Hide All'}
                aria-label={fullscreen ? 'Exit Full Screen' : 'Full Screen Hide All'}
                className={`flex items-center gap-1 px-2 py-1 text-[11px] font-semibold rounded border cursor-pointer whitespace-nowrap shrink-0 ${
                  fullscreen
                    ? 'bg-[#1E2233] text-white border-[#1E2233]'
                    : 'text-[#1E2233] border-[#ECEDF0] hover:bg-[#F3F4F6]'
                }`}
              >
                {fullscreen ? <Minimize2 className="w-3.5 h-3.5" /> : <Maximize2 className="w-3.5 h-3.5" />}
                <span>{fullscreen ? 'Exit' : 'Full'}</span>
              </button>
            </div>
          </div>

          {/* Chart Body with Left Manual Drawing Toolbar + Optional 1-4 Multi-Chart Grid */}
          <div className="flex-1 flex min-h-0 bg-white">
            {/* Sleek Groww/TradingView Vertical Manual Drawing Tools — hidden in Fullscreen Hide-All mode */}
            {chartMode === 'engine' && !fullscreen && (
              <div className="w-[38px] shrink-0 border-r border-[#ECEDF0] bg-white flex flex-col items-center py-2 gap-1 z-20">
                {[
                  { id: 'cursor' as const, title: 'Crosshair / Pan', Icon: MousePointer2 },
                  { id: 'trendline' as const, title: 'Trendline (click 2 points)', Icon: Slash },
                  { id: 'hline' as const, title: 'Horizontal Line (click price)', Icon: Minus },
                  { id: 'rect' as const, title: 'Zone Rectangle (click 2 corners)', Icon: Square },
                  { id: 'measure' as const, title: 'Measure Move (click 2 points)', Icon: Ruler },
                ].map(({ id, title, Icon }) => {
                  const active = activeTool === id;
                  return (
                    <button
                      key={id}
                      type="button"
                      title={title}
                      aria-label={title}
                      onClick={() => {
                        setActiveTool(id);
                        setDraftStart(null);
                        setDraftCursor(null);
                      }}
                      className={`w-7 h-7 rounded-md flex items-center justify-center transition-colors cursor-pointer ${
                        active
                          ? 'bg-[#EBFCF7] text-[#008B68]'
                          : 'text-[#44475B] hover:bg-[#F3F4F6]'
                      }`}
                    >
                      <Icon className="w-3.5 h-3.5" />
                    </button>
                  );
                })}

                <div className="w-5 border-t border-[#ECEDF0] my-1" />

                <button
                  type="button"
                  title="Undo last drawing"
                  aria-label="Undo last drawing"
                  disabled={drawings.length === 0}
                  onClick={() => persistDrawings(drawings.slice(0, -1))}
                  className="w-7 h-7 rounded-md flex items-center justify-center text-[#44475B] hover:bg-[#F3F4F6] cursor-pointer disabled:opacity-30 disabled:cursor-not-allowed"
                >
                  <Undo2 className="w-3.5 h-3.5" />
                </button>
                <button
                  type="button"
                  title="Clear all drawings"
                  aria-label="Clear all drawings"
                  disabled={drawings.length === 0}
                  onClick={() => {
                    persistDrawings([]);
                    setDraftStart(null);
                  }}
                  className="w-7 h-7 rounded-md flex items-center justify-center text-[#44475B] hover:bg-[#FEF2F0] hover:text-[#EB5B3C] cursor-pointer disabled:opacity-30 disabled:cursor-not-allowed"
                >
                  <Trash2 className="w-3.5 h-3.5" />
                </button>
              </div>
            )}

            {/* Main Chart Grid (1 to 4 charts at a time) + Synced RSI Sub-Pane */}
            <div
              className={`flex-1 min-w-0 min-h-0 bg-[#D0D5DD] grid gap-px ${
                chartCount === 1
                  ? 'grid-cols-1 grid-rows-1'
                  : chartCount === 2
                  ? 'grid-cols-2 grid-rows-1'
                  : chartCount === 3
                  ? 'grid-cols-2 lg:grid-cols-3 grid-rows-2'
                  : 'grid-cols-2 grid-rows-2'
              }`}
            >
              <div
                className={`flex flex-col min-w-0 min-h-0 bg-white ${
                  chartCount === 3 ? 'lg:col-span-2 lg:row-span-2' : ''
                }`}
              >
                <div className="relative flex-1 min-w-0 min-h-0 bg-white">
                  {chartMode === 'engine' ? (
                    <>
                      <div ref={chartContainerRef} className="absolute inset-0 w-full h-full" />
                      <canvas
                        ref={overlayCanvasRef}
                        className="absolute inset-0 w-full h-full pointer-events-none z-10"
                      />

                      {/* Transparent click/move layer while drawing tool or FRVP Anchor is active */}
                      {(activeTool !== 'cursor' || frvpPicking) && (
                        <div
                          onClick={handleDrawClick}
                          onMouseMove={handleDrawMove}
                          className="absolute inset-0 z-25 cursor-crosshair"
                          title={
                            frvpPicking
                              ? frvpAnchorStart === null
                                ? 'Click first bar for FRVP range'
                                : 'Click second bar to finish FRVP range'
                              : draftStart
                              ? 'Click second point to finish drawing'
                              : 'Click chart to place drawing'
                          }
                        />
                      )}

                  {/* Top-Left OHLC + Volume Spike Readout + Clickable Groww SELL / BUY Order Ticket Triggers */}
                  <div className="absolute top-2 left-3 z-20 flex flex-col gap-1.5 pointer-events-none">
                    <div className="flex flex-wrap items-center gap-x-2 text-[11px] font-mono tabular-nums bg-white/95 border border-[#ECEDF0]/80 px-2 py-0.5 rounded shadow-2xs">
                      <span className="font-sans font-semibold text-[#1E2233]">
                        {activeTitle} · {timeframe}
                      </span>
                      {activeBar && (
                        <>
                          <span className="text-[#7C7E8C]">
                            O<span className={barDiff >= 0 ? 'text-[#00B386]' : 'text-[#EB5B3C]'}>{activeBar.open.toFixed(2)}</span>
                          </span>
                          <span className="text-[#7C7E8C]">
                            H<span className="text-[#00B386]">{activeBar.high.toFixed(2)}</span>
                          </span>
                          <span className="text-[#7C7E8C]">
                            L<span className="text-[#EB5B3C]">{activeBar.low.toFixed(2)}</span>
                          </span>
                          <span className="text-[#7C7E8C]">
                            C<span className={barDiff >= 0 ? 'text-[#00B386]' : 'text-[#EB5B3C]'}>{activeBar.close.toFixed(2)} ({barDiff >= 0 ? '+' : ''}{barDiffPct.toFixed(2)}%)</span>
                          </span>
                          {activeBar.volume > 0 && (
                            <span className="text-[#44475B]">
                              Vol <span className="font-semibold">{formatOiCompact(activeBar.volume)}</span>
                              {activeBarVolRatio !== null && (
                                <span
                                  className={`ml-1 px-1 rounded text-[9px] font-semibold ${
                                    activeBarVolRatio >= 1.6
                                      ? barDiff >= 0
                                        ? 'bg-[#D1FAE5] text-[#047857]'
                                        : 'bg-[#FEE2E2] text-[#B91C1C]'
                                      : 'bg-[#F3F4F6] text-[#667085]'
                                  }`}
                                >
                                  {activeBarVolRatio.toFixed(1)}× avg
                                </span>
                              )}
                            </span>
                          )}
                        </>
                      )}
                    </div>

                    {symbolMeta.hasOptions && (
                    <div className="inline-flex items-center gap-1.5 w-fit font-mono tabular-nums pointer-events-auto">
                      <button
                        type="button"
                        onClick={() => onRequestModeChange?.(tradingMode === 'live' ? 'paper' : 'live')}
                        title="Click to switch global Paper / Live trading mode"
                        className={`px-1.5 py-1 rounded text-[9px] font-sans font-bold tracking-wide border cursor-pointer ${
                          tradingMode === 'live'
                            ? 'bg-[#FEF2F0] text-[#C94126] border-[#F8B4AA]'
                            : 'bg-[#EBFCF7] text-[#008B68] border-[#A7F3D0]'
                        }`}
                      >
                        {tradingMode === 'live' ? 'LIVE' : 'PAPER'}
                      </button>
                      <button
                        type="button"
                        onClick={() =>
                          openOrderTicket(
                            selectedRow.strike,
                            selectedInstrument.mode === 'option' ? selectedInstrument.type : 'CE',
                            'SELL'
                          )
                        }
                        className="px-2.5 py-1 rounded bg-[#EB5B3C] hover:bg-[#D54B2E] text-white text-center leading-tight cursor-pointer transition-colors"
                      >
                        <div className="text-[11px] font-semibold">{liveBid.toFixed(2)}</div>
                        <div className="text-[9px] font-sans opacity-90">SELL</div>
                      </button>
                      <span className="text-[10px] text-[#7C7E8C] bg-white/90 px-1 rounded">
                        {Math.abs(liveAsk - liveBid).toFixed(2)}
                      </span>
                      <button
                        type="button"
                        onClick={() =>
                          openOrderTicket(
                            selectedRow.strike,
                            selectedInstrument.mode === 'option' ? selectedInstrument.type : 'CE',
                            'BUY'
                          )
                        }
                        className="px-2.5 py-1 rounded bg-[#00B386] hover:bg-[#009E76] text-white text-center leading-tight cursor-pointer transition-colors"
                      >
                        <div className="text-[11px] font-semibold">{liveAsk.toFixed(2)}</div>
                        <div className="text-[9px] font-sans opacity-90">BUY</div>
                      </button>

                      {/* Latest Actionable Candle Pattern → CE / PE Strike Quick Action */}
                      {latestActionable && (
                        <button
                          type="button"
                          onClick={() => setRightPanel('signals')}
                          className={`ml-1 px-2.5 py-1 rounded border text-[11px] font-sans font-medium flex items-center gap-1.5 cursor-pointer transition-colors ${
                            latestActionable.optionType === 'CE'
                              ? 'bg-[#EBFCF7] border-[#00D09C]/60 text-[#008B68]'
                              : 'bg-[#FEF2F0] border-[#EB5B3C]/50 text-[#C94126]'
                          }`}
                        >
                          <Zap className="w-3 h-3" />
                          <span>
                            {latestActionable.pattern} → {latestActionable.strike}{' '}
                            {latestActionable.optionType}
                          </span>
                        </button>
                      )}
                    </div>
                    )}
                  </div>
                </>
                  ) : (
                    <div ref={tvContainerRef} className="tradingview-widget-container w-full h-full" />
                  )}
                </div>

                {/* Synced RSI (14) + EMA (9) Signal Momentum Sub-Pane */}
                {chartMode === 'engine' && showRsi && activeCandles.length > 0 && (
                  <RsiSubPane
                    candles={activeCandles}
                    visibleFrom={visibleRange.from}
                    visibleTo={visibleRange.to}
                    height={chartCount > 1 ? 82 : 108}
                    onClose={() => setShowRsi(false)}
                  />
                )}
              </div>

              {/* Extra Multi-Chart Panes (2, 3, or 4 charts at a time) */}
              {chartCount >= 2 && (
                <MiniChartPane
                  defaultSymbol={extraSymbols[0]}
                  defaultTimeframe={timeframe === '1d' ? '15m' : timeframe}
                  onSelectSymbol={(s) => onSymbolChange(s)}
                />
              )}
              {chartCount >= 3 && (
                <MiniChartPane
                  defaultSymbol={extraSymbols[1]}
                  defaultTimeframe={timeframe === '1d' ? '15m' : timeframe}
                  onSelectSymbol={(s) => onSymbolChange(s)}
                />
              )}
              {chartCount >= 4 && (
                <MiniChartPane
                  defaultSymbol={extraSymbols[2]}
                  defaultTimeframe={timeframe === '1d' ? '15m' : timeframe}
                  onSelectSymbol={(s) => onSymbolChange(s)}
                />
              )}
            </div>
          </div>

          {/* Bottom Groww Time-Range & Live IST Clock Footer — hidden in Fullscreen Hide-All mode */}
          {!fullscreen && (
          <div className="h-8 px-3 border-t border-[#ECEDF0] bg-white flex items-center justify-between text-[11px] font-mono tabular-nums text-[#44475B]">
            <div className="flex items-center gap-2">
              {RANGES.map((r) => {
                const disabled = isRangeDisabled(r);
                return (
                  <button
                    key={r}
                    type="button"
                    disabled={disabled}
                    onClick={() => onRangeChange(r)}
                    className={`px-1.5 py-0.5 rounded transition-colors ${
                      range === r
                        ? 'text-[#00B386] font-semibold bg-[#EBFCF7]'
                        : disabled
                        ? 'text-[#D5D8DF] cursor-not-allowed'
                        : 'hover:text-[#1E2233] cursor-pointer'
                    }`}
                  >
                    {r}
                  </button>
                );
              })}
              {frvpPicking && (
                <span className="ml-2 font-sans text-[#4338CA] font-medium">
                  FRVP: click {frvpAnchorStart === null ? 'start' : 'end'} candle
                </span>
              )}
              {!frvpPicking && activeTool !== 'cursor' && (
                <span className="ml-2 font-sans text-[#5367F5] font-medium">
                  Drawing: {activeTool} (click chart to place)
                </span>
              )}
            </div>
            <div className="flex items-center gap-3 text-[#44475B]">
              <span>{istClock}</span>
              <span className="hidden sm:inline text-[#7C7E8C]">3s quotes · 5s opt</span>
            </div>
          </div>
          )}
        </div>

        {/* RIGHT: Unified Dockable Panel with Top Horizontal Tabs — hidden in Fullscreen Hide-All mode */}
        {!fullscreen && rightPanel !== null && (
          <aside className={`${panelWidthClass} shrink-0 bg-white border-l border-[#ECEDF0] flex flex-col transition-all duration-150`}>
            {/* Unified Horizontal Tab Bar */}
            <div className="border-b border-[#ECEDF0] bg-[#F8F9FB] px-1.5 pt-1.5 flex items-center justify-between gap-1">
              <div className="flex items-center gap-0.5 overflow-x-auto no-scrollbar min-w-0">
                {([
                  { id: 'chain' as const, label: symbolMeta.hasOptions ? 'Chain' : 'Info', count: 0 },
                  { id: 'signals' as const, label: 'Signals', count: actionableSignals.length },
                  { id: 'positions' as const, label: 'Pos', count: positions.length },
                  { id: 'orders' as const, label: 'Orders', count: orders.length },
                  { id: 'levels' as const, label: '5D H/L', count: 0 },
                  { id: 'strategies' as const, label: 'Trend', count: 0 },
                ]).map((tab) => {
                  const active = rightPanel === tab.id;
                  return (
                    <button
                      key={tab.id}
                      type="button"
                      onClick={() => setRightPanel(tab.id)}
                      className={`px-2 py-1.5 text-[11px] font-semibold rounded-t-md border-b-2 whitespace-nowrap cursor-pointer transition-colors flex items-center gap-1 ${
                        active
                          ? 'bg-white text-[#008B68] border-[#00B386]'
                          : 'text-[#667085] border-transparent hover:text-[#1E2233] hover:bg-white/60'
                      }`}
                    >
                      <span>{tab.label}</span>
                      {tab.count > 0 && (
                        <span
                          className={`px-1 rounded text-[9px] font-mono tabular-nums ${
                            active ? 'bg-[#EBFCF7] text-[#008B68]' : 'bg-[#ECEDF0] text-[#44475B]'
                          }`}
                        >
                          {tab.count}
                        </span>
                      )}
                    </button>
                  );
                })}
              </div>
              <div className="flex items-center gap-0.5 pb-1 shrink-0">
                {rightPanel === 'chain' && symbolMeta.hasOptions && (
                  <button
                    type="button"
                    onClick={() => setSettingsOpen(true)}
                    title="Chain settings (M,S,R & Greeks)"
                    aria-label="Chain settings"
                    className={`p-1 rounded hover:bg-[#E5E7EB] cursor-pointer ${
                      showGreeks || showMsr ? 'text-[#008B68]' : 'text-[#7C7E8C]'
                    }`}
                  >
                    <Settings className="w-3.5 h-3.5" />
                  </button>
                )}
                {(rightPanel === 'positions' || rightPanel === 'orders') && (
                  <button
                    type="button"
                    onClick={loadAccountData}
                    title="Refresh account"
                    aria-label="Refresh account"
                    className="p-1 text-[#7C7E8C] hover:text-[#1E2233] rounded hover:bg-[#E5E7EB] cursor-pointer"
                  >
                    <RefreshCw className={`w-3.5 h-3.5 ${accountLoading ? 'animate-spin' : ''}`} />
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => {
                    setRightPanel(null);
                    setLayoutMode('wide');
                  }}
                  title="Collapse panel for wider chart"
                  aria-label="Close panel"
                  className="p-1 text-[#7C7E8C] hover:text-[#1E2233] rounded hover:bg-[#E5E7EB] cursor-pointer"
                >
                  <X className="w-3.5 h-3.5" />
                </button>
              </div>
            </div>

            {/* 1. GROWW OPTION CHAIN (or Market Info card for VIX / Crude / Gold / USDINR) */}
            {rightPanel === 'chain' && !symbolMeta.hasOptions && (
              <div className="flex-1 overflow-y-auto p-4 space-y-4">
                <div className="p-3.5 rounded-xl border border-[#ECEDF0] bg-[#F8F9FB] space-y-2">
                  <div className="flex items-center justify-between">
                    <span className="text-xs font-semibold text-[#1E2233]">{symbolMeta.displayName}</span>
                    <span className="px-1.5 py-0.5 rounded bg-white border border-[#ECEDF0] text-[10px] uppercase text-[#667085]">
                      {symbolMeta.category}
                    </span>
                  </div>
                  <div className="flex items-baseline gap-2 font-mono tabular-nums">
                    <span className="text-xl font-bold text-[#1E2233]">{formatPrice(spotPrice)}</span>
                    <span className={`text-xs font-semibold ${spotChange >= 0 ? 'text-[#00B386]' : 'text-[#EB5B3C]'}`}>
                      {spotChange >= 0 ? '+' : ''}{spotChange.toFixed(2)} ({spotChange >= 0 ? '+' : ''}{spotChangePct.toFixed(2)}%)
                    </span>
                  </div>
                  <p className="text-[11px] text-[#44475B] leading-relaxed">
                    {symbol === 'INDIAVIX'
                      ? 'Measures expected 30-day NIFTY volatility. Watch before buying options or running algo trades.'
                      : symbol === 'CRUDEOIL'
                      ? 'WTI Crude benchmark (USD/bbl). Spikes affect inflation, energy stocks, and BankNifty sentiment.'
                      : symbol === 'GOLD'
                      ? 'COMEX Gold futures (USD/oz). Safe-haven rallies often signal cautious equity risk sentiment.'
                      : 'USD/INR exchange rate. A rising rupee drag often supports IT/pharma and pressures banks.'}
                  </p>
                </div>

                {vixRegime && (
                  <div className={`p-3.5 rounded-xl border ${vixRegime.tone} space-y-1`}>
                    <div className="flex items-center justify-between text-xs font-semibold">
                      <span>{vixRegime.label}</span>
                      <span>{vixRegime.te}</span>
                    </div>
                    <p className="text-[11px] opacity-90 leading-relaxed">{vixRegime.hint}</p>
                  </div>
                )}

                <div className="space-y-2">
                  <div className="text-[11px] font-semibold text-[#667085] uppercase tracking-wide">
                    Jump to F&O Option Chain
                  </div>
                  <div className="grid grid-cols-1 gap-1.5">
                    {OPTION_SYMBOL_IDS.map((id) => (
                      <button
                        key={id}
                        type="button"
                        onClick={() => onSymbolChange(id)}
                        className="w-full px-3 py-2 rounded-lg border border-[#ECEDF0] hover:border-[#00B386] hover:bg-[#EBFCF7] flex items-center justify-between text-xs font-semibold text-[#1E2233] cursor-pointer transition-colors"
                      >
                        <span>{SYMBOL_CATALOG[id].displayName}</span>
                        <span className="text-[10px] text-[#008B68]">Open Chain →</span>
                      </button>
                    ))}
                  </div>
                </div>
              </div>
            )}

            {rightPanel === 'chain' && symbolMeta.hasOptions && (
              <div className="flex-1 flex flex-col min-h-0">
                <div className="px-3.5 py-2 border-b border-[#ECEDF0] flex items-center justify-between gap-2">
                  <select
                    value={symbol}
                    onChange={(e) => onSymbolChange(e.target.value as SymbolId)}
                    aria-label="Select Index"
                    className="text-xs font-semibold text-[#1E2233] bg-transparent focus:outline-none cursor-pointer"
                  >
                    {OPTION_SYMBOL_IDS.map((id) => (
                      <option key={id} value={id}>{SYMBOL_CATALOG[id].shortName}</option>
                    ))}
                  </select>
                  <div className="flex items-center gap-2 text-xs">
                    <span className="font-semibold text-[#44475B]">{chain.expiryLabel}</span>
                    <span className="text-[10px] text-[#7C7E8C]">{chain.daysToExpiry} DTE</span>
                  </div>
                </div>

                {/* Instant 1-Click Trade Mode + Lots */}
                <div className="px-3 py-1.5 border-b border-[#ECEDF0] bg-[#F8F9FB] flex items-center justify-between gap-2">
                  <button
                    type="button"
                    onClick={() => setInstantTrade((v) => !v)}
                    className={`flex items-center gap-1 px-2 py-0.5 rounded text-[10px] font-semibold cursor-pointer transition-colors ${
                      instantTrade
                        ? 'bg-[#EB5B3C] text-white'
                        : 'bg-white text-[#44475B] border border-[#D0D5DD] hover:bg-[#F3F4F6]'
                    }`}
                  >
                    <Zap className="w-3 h-3" />
                    {instantTrade ? 'Instant LIVE ON' : 'Instant Trade OFF'}
                  </button>
                  <div className="flex items-center gap-1 text-[10px] text-[#44475B]">
                    <span>Lots</span>
                    <input
                      type="number"
                      min={1}
                      max={50}
                      value={instantLots}
                      onChange={(e) => setInstantLots(Math.max(1, Math.min(50, Number(e.target.value) || 1)))}
                      className="w-11 px-1.5 py-0.5 rounded border border-[#D0D5DD] bg-white text-center font-mono text-[10px] font-semibold text-[#1E2233]"
                    />
                    <span className="text-[#7C7E8C] font-mono">({instantLots * activeLotSize})</span>
                  </div>
                </div>

                {instantNotice && (
                  <div
                    role="status"
                    className={`px-3 py-1.5 text-[10px] font-medium border-b ${
                      instantNotice.ok
                        ? 'bg-[#ECFDF5] text-[#047857] border-[#A7F3D0]'
                        : 'bg-[#FEF2F2] text-[#B91C1C] border-[#FECACA]'
                    }`}
                  >
                    {instantNotice.text}
                  </div>
                )}

                {snipperRecord && recentFundflowStrike !== null && (
                  <div className="flex items-center justify-between gap-2 border-b border-[#DCE2FF] bg-[#F3F5FF] px-3.5 py-1.5 text-[10px]">
                    <span className="font-semibold text-[#4353C8]">Recent fundflow · {snipperDateTag}</span>
                    <span className="font-mono tabular-nums text-[#344054]">{formatPrice(snipperRecord.fundFlow)}</span>
                    <span className="rounded bg-white px-1.5 py-0.5 font-semibold text-[#4353C8]">Nearest {formatPrice(recentFundflowStrike)}</span>
                  </div>
                )}

                {/* Column Header */}
                {showGreeks ? (
                  <div className="grid grid-cols-7 px-2 py-2 border-b border-[#ECEDF0] text-[10px] text-[#7C7E8C] bg-[#F8F9FB] text-center font-medium">
                    <span>IV</span>
                    <span>Δ</span>
                    <span className="text-left pl-1">Call</span>
                    <span className="text-[#44475B]">Strike</span>
                    <span className="text-right pr-1">Put</span>
                    <span>Δ</span>
                    <span>Θ</span>
                  </div>
                ) : (
                  <div className="grid grid-cols-3 px-3 py-2 border-b border-[#ECEDF0] text-[11px] text-[#7C7E8C] bg-[#F8F9FB]">
                    <span className="text-left">Call LTP</span>
                    <span className="text-center font-medium text-[#44475B]">Strike</span>
                    <span className="text-right">Put LTP</span>
                  </div>
                )}

                {/* Strikes */}
                <div className="flex-1 overflow-y-auto divide-y divide-[#F2F4F7]">
                  {chain.rows.map((row, idx) => {
                    const ceActive =
                      selectedInstrument.mode === 'option' &&
                      selectedInstrument.strike === row.strike &&
                      selectedInstrument.type === 'CE';
                    const peActive =
                      selectedInstrument.mode === 'option' &&
                      selectedInstrument.strike === row.strike &&
                      selectedInstrument.type === 'PE';
                    const cePct = row.ce.changePct ?? 0;
                    const pePct = row.pe.changePct ?? 0;
                    const ceOiBar = Math.max(4, Math.round((row.ce.oi / maxOi) * 100));
                    const peOiBar = Math.max(4, Math.round((row.pe.oi / maxOi) * 100));
                    const isSupport = showMsr && row.strike === supportStrike;
                    const isResist = showMsr && row.strike === resistanceStrike;
                    const isMaxPain = showMsr && row.strike === chain.maxPain;
                    const isRecentFundflow = row.strike === recentFundflowStrike;

                    return (
                      <div key={row.strike}>
                        {idx === atmInsertIndex && (
                          <div className="relative flex justify-center py-0 bg-white">
                            <div className="my-1 px-2.5 py-0.5 rounded bg-[#1E2233] text-white text-[10px] font-mono tabular-nums font-medium">
                              {formatPrice(spotPrice)}{' '}
                              <span className="opacity-70">|</span>{' '}
                              <span className={spotChange >= 0 ? 'text-[#00D09C]' : 'text-[#FF8A75]'}>
                                {spotChange >= 0 ? '+' : ''}
                                {spotChange.toFixed(2)} ({spotChangePct.toFixed(2)}%)
                              </span>
                            </div>
                          </div>
                        )}

                        {showGreeks ? (
                          <div
                            className={`group grid grid-cols-7 items-center px-2 py-2 font-mono tabular-nums text-[10px] ${
                              ceActive || peActive ? 'bg-[#EBFCF7]' : isRecentFundflow ? 'bg-[#EEF1FF] ring-1 ring-inset ring-[#AAB7FF]' : row.isAtm ? 'bg-[#F8F9FB]' : 'hover:bg-[#F8F9FB]'
                            }`}
                          >
                            <span className="text-center text-[#7C7E8C]">{row.ce.iv.toFixed(1)}</span>
                            <span className="text-center text-[#44475B]">{row.ce.delta.toFixed(2)}</span>
                            <div className="flex items-center justify-between gap-0.5 pl-1">
                              <button
                                type="button"
                                onClick={() =>
                                  setSelectedInstrument({ mode: 'option', strike: row.strike, type: 'CE' })
                                }
                                className="text-left cursor-pointer"
                              >
                                <div className="text-[11px] font-semibold text-[#1E2233]">
                                  {row.ce.ltp.toFixed(1)}
                                </div>
                                <div className="flex items-center gap-1 text-[9px]">
                                  <span className={cePct >= 0 ? 'text-[#047857]' : 'text-[#B91C1C]'}>
                                    {cePct >= 0 ? '+' : ''}{cePct.toFixed(0)}%
                                  </span>
                                  <span className="text-[#667085]">{formatOiCompact(row.ce.oi)}</span>
                                </div>
                              </button>
                              <div className="hidden group-hover:flex flex-col gap-0.5 font-sans shrink-0">
                                <button
                                  type="button"
                                  title={`${instantTrade ? 'Instant ' : ''}Buy ${row.strike} CE`}
                                  onClick={() => openOrderTicket(row.strike, 'CE', 'BUY')}
                                  className="w-4 h-3.5 rounded bg-[#00B386] text-white text-[8px] font-bold leading-none cursor-pointer"
                                >
                                  B
                                </button>
                                <button
                                  type="button"
                                  title={`${instantTrade ? 'Instant ' : ''}Sell ${row.strike} CE`}
                                  onClick={() => openOrderTicket(row.strike, 'CE', 'SELL')}
                                  className="w-4 h-3.5 rounded bg-[#EB5B3C] text-white text-[8px] font-bold leading-none cursor-pointer"
                                >
                                  S
                                </button>
                              </div>
                            </div>

                            <div className="flex flex-col items-center">
                              <span className="text-[11px] font-semibold text-[#1E2233]">
                                {row.strike}
                              </span>
                              {isRecentFundflow && <span title={`Nearest strike to recent fundflow ${formatPrice(snipperRecord?.fundFlow ?? 0)}`} className="rounded bg-[#4353C8] px-1 text-[8px] font-bold text-white">FF</span>}
                              <div className="flex items-center gap-0.5 mt-0.5">
                                {isMaxPain && <span className="px-1 rounded text-[8px] font-bold bg-[#FEF3C7] text-[#B45309]">M</span>}
                                {isSupport && <span className="px-1 rounded text-[8px] font-bold bg-[#EBFCF7] text-[#008B68]">S</span>}
                                {isResist && <span className="px-1 rounded text-[8px] font-bold bg-[#FEF2F0] text-[#C94126]">R</span>}
                              </div>
                            </div>

                            <div className="flex items-center justify-end gap-0.5 pr-1">
                              <div className="hidden group-hover:flex flex-col gap-0.5 font-sans shrink-0">
                                <button
                                  type="button"
                                  title={`${instantTrade ? 'Instant ' : ''}Buy ${row.strike} PE`}
                                  onClick={() => openOrderTicket(row.strike, 'PE', 'BUY')}
                                  className="w-4 h-3.5 rounded bg-[#00B386] text-white text-[8px] font-bold leading-none cursor-pointer"
                                >
                                  B
                                </button>
                                <button
                                  type="button"
                                  title={`${instantTrade ? 'Instant ' : ''}Sell ${row.strike} PE`}
                                  onClick={() => openOrderTicket(row.strike, 'PE', 'SELL')}
                                  className="w-4 h-3.5 rounded bg-[#EB5B3C] text-white text-[8px] font-bold leading-none cursor-pointer"
                                >
                                  S
                                </button>
                              </div>
                              <button
                                type="button"
                                onClick={() =>
                                  setSelectedInstrument({ mode: 'option', strike: row.strike, type: 'PE' })
                                }
                                className="text-right cursor-pointer"
                              >
                                <div className="text-[11px] font-semibold text-[#1E2233]">
                                  {row.pe.ltp.toFixed(1)}
                                </div>
                                <div className="flex items-center justify-end gap-1 text-[9px]">
                                  <span className="text-[#667085]">{formatOiCompact(row.pe.oi)}</span>
                                  <span className={pePct >= 0 ? 'text-[#047857]' : 'text-[#B91C1C]'}>
                                    {pePct >= 0 ? '+' : ''}{pePct.toFixed(0)}%
                                  </span>
                                </div>
                              </button>
                            </div>
                            <span className="text-center text-[#44475B]">{row.pe.delta.toFixed(2)}</span>
                            <span className="text-center text-[#7C7E8C]">{row.pe.theta.toFixed(1)}</span>
                          </div>
                        ) : (
                          <div
                            className={`group relative grid grid-cols-3 items-center px-2 py-2 transition-colors font-mono tabular-nums ${
                              ceActive || peActive
                                ? 'bg-[#EBFCF7]'
                                : isRecentFundflow
                                ? 'bg-[#EEF1FF] ring-1 ring-inset ring-[#AAB7FF]'
                                : row.isAtm
                                ? 'bg-[#F8F9FB]'
                                : 'hover:bg-[#F8F9FB]'
                            }`}
                          >
                            {/* Call LTP + Always-Visible OI & B/S */}
                            <div className="flex items-center justify-between gap-1">
                              <button
                                type="button"
                                onClick={() =>
                                  setSelectedInstrument({ mode: 'option', strike: row.strike, type: 'CE' })
                                }
                                className="text-left rounded px-1 py-0.5 cursor-pointer"
                              >
                                <div className="text-xs font-semibold text-[#1E2233]">
                                  ₹{row.ce.ltp.toFixed(1)}
                                </div>
                                <div className="flex items-center gap-1 text-[9px]">
                                  <span className={cePct >= 0 ? 'text-[#047857]' : 'text-[#B91C1C]'}>
                                    {cePct >= 0 ? '+' : ''}{cePct.toFixed(1)}%
                                  </span>
                                  <span className="text-[#667085]" title="Call OI">
                                    OI {formatOiCompact(row.ce.oi)}
                                  </span>
                                </div>
                              </button>
                              <div className="hidden group-hover:flex items-center gap-0.5 font-sans shrink-0">
                                <button
                                  type="button"
                                  title={`${instantTrade ? 'Instant ' : ''}Buy ${row.strike} CE`}
                                  onClick={() => openOrderTicket(row.strike, 'CE', 'BUY')}
                                  className="w-5 h-5 rounded bg-[#00B386] hover:bg-[#009A72] text-white text-[10px] font-bold cursor-pointer"
                                >
                                  B
                                </button>
                                <button
                                  type="button"
                                  title={`${instantTrade ? 'Instant ' : ''}Sell ${row.strike} CE`}
                                  onClick={() => openOrderTicket(row.strike, 'CE', 'SELL')}
                                  className="w-5 h-5 rounded bg-[#EB5B3C] hover:bg-[#D44A2D] text-white text-[10px] font-bold cursor-pointer"
                                >
                                  S
                                </button>
                              </div>
                            </div>

                            {/* Center Strike + M/S/R + Twin OI Bars */}
                            <div className="flex flex-col items-center justify-center px-1">
                              <div className="flex items-center gap-1">
                                <span className="text-xs font-semibold text-[#1E2233]">
                                  {row.strike.toLocaleString('en-IN')}
                                </span>
                                {isRecentFundflow && <span title={`Nearest strike to recent fundflow ${formatPrice(snipperRecord?.fundFlow ?? 0)}`} className="rounded bg-[#4353C8] px-1 text-[8px] font-bold text-white">FF</span>}
                                {isMaxPain && <span className="px-1 rounded text-[8px] font-bold bg-[#FEF3C7] text-[#B45309]">M</span>}
                                {isSupport && <span className="px-1 rounded text-[8px] font-bold bg-[#EBFCF7] text-[#008B68]">S</span>}
                                {isResist && <span className="px-1 rounded text-[8px] font-bold bg-[#FEF2F0] text-[#C94126]">R</span>}
                              </div>
                              <div className="mt-1 flex items-center gap-0.5 w-14 h-[4px]">
                                <div className="flex-1 flex justify-end bg-[#F3F4F6] h-full rounded-l overflow-hidden">
                                  <span className="bg-[#EB5B3C] h-full" style={{ width: `${ceOiBar}%` }} />
                                </div>
                                <div className="flex-1 flex justify-start bg-[#F3F4F6] h-full rounded-r overflow-hidden">
                                  <span className="bg-[#00B386] h-full" style={{ width: `${peOiBar}%` }} />
                                </div>
                              </div>
                            </div>

                            {/* Put LTP + Always-Visible B/S & OI */}
                            <div className="flex items-center justify-end gap-1">
                              <div className="hidden group-hover:flex items-center gap-0.5 font-sans shrink-0">
                                <button
                                  type="button"
                                  title={`${instantTrade ? 'Instant ' : ''}Buy ${row.strike} PE`}
                                  onClick={() => openOrderTicket(row.strike, 'PE', 'BUY')}
                                  className="w-5 h-5 rounded bg-[#00B386] hover:bg-[#009A72] text-white text-[10px] font-bold cursor-pointer"
                                >
                                  B
                                </button>
                                <button
                                  type="button"
                                  title={`${instantTrade ? 'Instant ' : ''}Sell ${row.strike} PE`}
                                  onClick={() => openOrderTicket(row.strike, 'PE', 'SELL')}
                                  className="w-5 h-5 rounded bg-[#EB5B3C] hover:bg-[#D44A2D] text-white text-[10px] font-bold cursor-pointer"
                                >
                                  S
                                </button>
                              </div>
                              <button
                                type="button"
                                onClick={() =>
                                  setSelectedInstrument({ mode: 'option', strike: row.strike, type: 'PE' })
                                }
                                className="text-right rounded px-1 py-0.5 cursor-pointer"
                              >
                                <div className="text-xs font-semibold text-[#1E2233]">
                                  ₹{row.pe.ltp.toFixed(1)}
                                </div>
                                <div className="flex items-center justify-end gap-1 text-[9px]">
                                  <span className="text-[#667085]" title="Put OI">
                                    OI {formatOiCompact(row.pe.oi)}
                                  </span>
                                  <span className={pePct >= 0 ? 'text-[#047857]' : 'text-[#B91C1C]'}>
                                    {pePct >= 0 ? '+' : ''}{pePct.toFixed(1)}%
                                  </span>
                                </div>
                              </button>
                            </div>
                          </div>
                        )}
                      </div>
                    );
                  })}
                </div>

                {liveChainError && !liveChainLoading && (
                  <div role="status" className="flex items-start justify-between gap-2 border-t border-[#F2D7A5] bg-[#FFFAF0] px-3 py-2 text-[10px] leading-relaxed text-[#76551B]">
                    <span className="min-w-0">{liveChainError}</span>
                    <button type="button" onClick={() => onNavigateTab('snipper')} className="shrink-0 font-semibold underline underline-offset-2 cursor-pointer">
                      Connect Upstox
                    </button>
                  </div>
                )}

                {/* Live Feed Footer */}
                <div className="px-3 py-1.5 border-t border-[#ECEDF0] bg-[#F8F9FB] text-[10px] flex items-center justify-between gap-2">
                  <span title={liveChainError || undefined} className={isLiveOptionChain ? 'text-[#008B68] font-medium truncate' : 'text-[#7C7E8C] truncate'}>
                    {isLiveOptionChain
                      ? `Upstox Live · Lot ${activeLotSize}`
                      : liveChainLoading
                      ? 'Connecting Upstox...'
                      : liveChainError
                      ? 'Modelled · Hover strike for B/S'
                      : activeQuote?.live
                      ? 'Live spot · Hover for B/S'
                      : 'Fallback · Hover for B/S'}
                  </span>
                  <span className="font-mono text-[#7C7E8C] tabular-nums shrink-0">
                    PCR {chain.pcr.toFixed(2)} · MP {chain.maxPain}
                  </span>
                </div>
              </div>
            )}

            {/* 2. ACTIONABLE CANDLE PATTERN → CE / PE ENTRY, SL, TARGET SIGNALS */}
            {rightPanel === 'signals' && (
              <div className="flex-1 overflow-y-auto p-3 space-y-2.5">
                {actionableSignals.length === 0 ? (
                  <p className="text-xs text-[#7C7E8C] py-8 text-center">
                    No reversal candle patterns detected on this window yet.
                  </p>
                ) : (
                  actionableSignals.map((sig) => {
                    const isCe = sig.optionType === 'CE';
                    return (
                      <div
                        key={sig.id}
                        className="p-3 rounded-xl border border-[#ECEDF0] bg-white hover:border-[#D0D5DD] transition-colors space-y-2"
                      >
                        <div className="flex items-start justify-between gap-2">
                          <div>
                            <div className="text-xs font-semibold text-[#1E2233]">{sig.pattern}</div>
                            <div className="text-[10px] text-[#7C7E8C] font-mono">
                              {formatIstDateTime(sig.time)}
                            </div>
                          </div>
                          <span
                            className={`px-2 py-0.5 rounded text-[11px] font-mono font-semibold ${
                              isCe ? 'bg-[#EBFCF7] text-[#008B68]' : 'bg-[#FEF2F0] text-[#C94126]'
                            }`}
                          >
                            {sig.strike} {sig.optionType}
                          </span>
                        </div>

                        <div className="grid grid-cols-3 gap-1.5 text-[10px] font-mono tabular-nums bg-[#F8F9FB] rounded-lg p-2">
                          <div>
                            <div className="text-[#7C7E8C] font-sans">Entry</div>
                            <div className="font-semibold text-[#1E2233]">₹{sig.optionEntry.toFixed(1)}</div>
                          </div>
                          <div>
                            <div className="text-[#7C7E8C] font-sans">SL</div>
                            <div className="font-semibold text-[#EB5B3C]">₹{sig.optionSl.toFixed(1)}</div>
                          </div>
                          <div>
                            <div className="text-[#7C7E8C] font-sans">Target</div>
                            <div className="font-semibold text-[#00B386]">₹{sig.optionTarget1.toFixed(1)}</div>
                          </div>
                        </div>

                        <div className="flex items-center justify-between text-[10px] text-[#7C7E8C] font-mono tabular-nums">
                          <span>Risk ₹{sig.riskRsPerLot}/lot ({sig.lotSize})</span>
                          <span>Δ {sig.delta} · 1:{sig.rrRatio}</span>
                        </div>

                        <div className="grid grid-cols-2 gap-1.5">
                          <button
                            type="button"
                            onClick={() => focusBarIndex(sig.barIndex)}
                            className="py-1.5 text-[11px] font-medium text-[#44475B] bg-[#F3F4F6] hover:bg-[#E5E7EB] rounded-lg cursor-pointer"
                          >
                            View Chart
                          </button>
                          <button
                            type="button"
                            onClick={() =>
                              openOrderTicket(sig.strike, sig.optionType, 'BUY', {
                                suggestedSl: sig.optionSl,
                                suggestedTarget: sig.optionTarget1,
                                signalReason: `${sig.pattern} (${sig.optionType})`,
                              })
                            }
                            className={`py-1.5 text-[11px] font-semibold text-white rounded-lg cursor-pointer ${
                              isCe
                                ? 'bg-[#00B386] hover:bg-[#009E76]'
                                : 'bg-[#EB5B3C] hover:bg-[#D54B2E]'
                            }`}
                          >
                            Trade {sig.optionType}
                          </button>
                        </div>
                      </div>
                    );
                  })
                )}
              </div>
            )}

            {/* 3. LIVE UPSTOX POSITIONS */}
            {rightPanel === 'positions' && (
              <div className="flex-1 overflow-y-auto p-3.5 space-y-2">
                {positions.length === 0 ? (
                  <div className="py-10 text-center space-y-1">
                    <p className="text-xs font-medium text-[#1E2233]">No open Upstox positions</p>
                    <p className="text-[11px] text-[#7C7E8C]">
                      Trades placed from the Chain or Signals panel will appear live here.
                    </p>
                  </div>
                ) : (
                  positions.map((p) => (
                    <div key={`${p.instrumentToken}-${p.product}`} className="p-3 rounded-lg border border-[#ECEDF0] space-y-1">
                      <div className="flex justify-between text-xs font-semibold text-[#1E2233]">
                        <span className="truncate">{p.tradingSymbol}</span>
                        <span className={p.pnl >= 0 ? 'text-[#00B386]' : 'text-[#EB5B3C]'}>
                          {formatInr(p.pnl)}
                        </span>
                      </div>
                      <div className="flex justify-between text-[11px] font-mono text-[#7C7E8C] tabular-nums">
                        <span>Qty {p.quantity} ({p.product})</span>
                        <span>Avg ₹{p.averagePrice.toFixed(2)} · LTP ₹{p.lastPrice.toFixed(2)}</span>
                      </div>
                    </div>
                  ))
                )}
              </div>
            )}

            {/* 4. LIVE UPSTOX ORDER BOOK */}
            {rightPanel === 'orders' && (
              <div className="flex-1 overflow-y-auto p-3.5 space-y-2">
                {orders.length === 0 ? (
                  <div className="py-10 text-center space-y-1">
                    <p className="text-xs font-medium text-[#1E2233]">No Upstox orders today</p>
                    <p className="text-[11px] text-[#7C7E8C]">
                      Executed, open, and rejected broker orders appear here.
                    </p>
                  </div>
                ) : (
                  orders.map((o) => (
                    <div key={o.orderId} className="p-3 rounded-lg border border-[#ECEDF0] space-y-1">
                      <div className="flex justify-between text-xs">
                        <span className="font-semibold text-[#1E2233] truncate">{o.tradingSymbol}</span>
                        <span
                          className={`font-semibold ${
                            o.transactionType === 'BUY' ? 'text-[#00B386]' : 'text-[#EB5B3C]'
                          }`}
                        >
                          {o.transactionType}
                        </span>
                      </div>
                      <div className="flex justify-between text-[11px] font-mono text-[#7C7E8C] tabular-nums">
                        <span>Qty {o.quantity} · ₹{o.price.toFixed(2)}</span>
                        <span className="capitalize">{o.status}</span>
                      </div>
                    </div>
                  ))
                )}
              </div>
            )}

            {/* 5. 5-DAY HIGH / LOW */}
            {rightPanel === 'levels' && (
              <div className="flex-1 overflow-y-auto p-3.5 space-y-2">
                <div className="flex items-center justify-between text-[11px] text-[#7C7E8C] pb-1">
                  <span>Click any day to highlight</span>
                  {highlightedDayKey && (
                    <button
                      type="button"
                      onClick={() => setHighlightedDayKey(null)}
                      className="text-[#00B386] font-medium cursor-pointer"
                    >
                      All
                    </button>
                  )}
                </div>
                {activeDailyLevels.map((d) => {
                  const selected = highlightedDayKey === d.dateKey;
                  return (
                    <button
                      key={d.dateKey}
                      type="button"
                      onClick={() => setHighlightedDayKey(selected ? null : d.dateKey)}
                      className={`w-full p-3 rounded-lg border text-left transition-colors cursor-pointer ${
                        selected ? 'bg-[#EBFCF7] border-[#00D09C]' : 'bg-white border-[#ECEDF0] hover:bg-[#F8F9FB]'
                      }`}
                    >
                      <div className="flex justify-between text-xs">
                        <span className="font-semibold text-[#1E2233]">{d.label}</span>
                        <span className="font-mono text-[#7C7E8C] tabular-nums">{d.rangePts.toFixed(1)} pts</span>
                      </div>
                      <div className="mt-1.5 flex justify-between text-xs font-mono tabular-nums">
                        <span className="text-[#008B68]">High {d.high.toFixed(2)}</span>
                        <span className="text-[#C94126]">Low {d.low.toFixed(2)}</span>
                      </div>
                    </button>
                  );
                })}
                <div className="pt-2 border-t border-[#ECEDF0] text-[11px] text-[#7C7E8C]">
                  OI Levels: S {supportStrike} · R {resistanceStrike} · MP {chain.maxPain} ({formatOiCompact(chain.totalPutOi)} PE / {formatOiCompact(chain.totalCallOi)} CE)
                </div>
              </div>
            )}

            {/* 6. 3 TREND STRATEGIES */}
            {rightPanel === 'strategies' && (
              <div className="flex-1 overflow-y-auto p-3.5 space-y-3">
                <div className="space-y-2">
                  {TREND_STRATEGY_IDS.map((id) => {
                    const meta = STRATEGY_META[id];
                    const active = enabledStrategies.includes(id);
                    const stat = backtest.byStrategy.find((s) => s.strategyId === id);
                    return (
                      <button
                        key={id}
                        type="button"
                        onClick={() => onToggleStrategy(id)}
                        className={`w-full p-3 rounded-lg border text-left transition-colors cursor-pointer ${
                          active ? 'bg-[#EBFCF7] border-[#00D09C]' : 'bg-white border-[#ECEDF0] hover:bg-[#F8F9FB]'
                        }`}
                      >
                        <div className="flex items-center justify-between">
                          <span className="text-xs font-semibold text-[#1E2233]">{meta.shortName}</span>
                          <span className="text-[11px] font-mono text-[#44475B] tabular-nums">
                            {stat && stat.trades > 0 ? `${stat.winRate.toFixed(0)}% WR` : '—'}
                          </span>
                        </div>
                        <div className="mt-1 text-[11px] text-[#7C7E8C]">
                          {meta.category} · Target {meta.expectedRR}
                        </div>
                      </button>
                    );
                  })}
                </div>
                <button
                  type="button"
                  onClick={() => onNavigateTab('backtest')}
                  className="w-full py-2 text-xs font-semibold text-white bg-[#00B386] hover:bg-[#009E76] rounded-lg cursor-pointer"
                >
                  Open Historical Backtest
                </button>
              </div>
            )}
          </aside>
        )}

      </div>

      {/* Floating Groww Order Ticket connected to live Upstox order placement */}
      {orderDraft && (
        <OrderTicketModal
          draft={orderDraft}
          onClose={() => setOrderDraft(null)}
          onOrderPlaced={() => {
            setRightPanel('orders');
            loadAccountData();
          }}
        />
      )}

      {/* Groww Settings Modal (M,S,R and Greeks toggles) */}
      {settingsOpen && (
        <ChainSettingsModal
          showMsr={showMsr}
          onToggleMsr={() => setShowMsr((v) => !v)}
          showGreeks={showGreeks}
          onToggleGreeks={() => setShowGreeks((v) => !v)}
          onClose={() => setSettingsOpen(false)}
        />
      )}

      {/* Bilingual Chart Signal Definitions Modal (English + తెలుగు) */}
      {guideModalOpen && (
        <div
          className="fixed inset-0 z-50 bg-[#1E2233]/40 flex items-center justify-center p-4"
          onClick={() => setGuideModalOpen(false)}
        >
          <div
            className="w-full max-w-2xl max-h-[82vh] bg-white rounded-2xl border border-[#ECEDF0] shadow-2xl flex flex-col overflow-hidden"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="px-5 py-3.5 border-b border-[#ECEDF0] flex items-center justify-between bg-[#F8F9FB]">
              <div>
                <h2 className="text-sm font-bold text-[#1E2233]">
                  Chart Signal Dictionary · సిగ్నల్ అర్థాలు (English + తెలుగు)
                </h2>
                <p className="text-[11px] text-[#667085]">
                  Hover any Option Chain strike row to reveal instant Buy (B) and Sell (S) buttons.
                </p>
              </div>
              <button
                type="button"
                onClick={() => setGuideModalOpen(false)}
                aria-label="Close signal guide"
                className="p-1.5 rounded-lg text-[#667085] hover:bg-[#E5E7EB] hover:text-[#1E2233] cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="px-5 py-2.5 border-b border-[#ECEDF0]">
              <input
                type="text"
                value={guideQuery}
                onChange={(e) => setGuideQuery(e.target.value)}
                placeholder="Search tag or meaning (e.g. ENG+, Hammer, POC, తెలుగు)..."
                className="w-full px-3 py-1.5 text-xs rounded-lg border border-[#D0D5DD] focus:outline-none focus:border-[#00B386]"
              />
            </div>

            <div className="flex-1 overflow-y-auto p-4 grid grid-cols-1 sm:grid-cols-2 gap-2.5">
              {filteredGuideItems.map((item) => {
                const badgeClass =
                  item.bias === 'CE'
                    ? 'bg-[#EBFCF7] text-[#008B68] border-[#A7F3D0]'
                    : item.bias === 'PE'
                    ? 'bg-[#FEF2F0] text-[#C94126] border-[#F8B4AA]'
                    : item.bias === 'Level'
                    ? 'bg-[#EEF2FF] text-[#4338CA] border-[#C7D2FE]'
                    : 'bg-[#FFF5E8] text-[#9A5B00] border-[#FCD34D]';
                return (
                  <div
                    key={item.tag}
                    className="p-3 rounded-xl border border-[#ECEDF0] bg-white space-y-1.5"
                  >
                    <div className="flex items-center justify-between gap-2">
                      <div className="flex items-center gap-2 min-w-0">
                        <span className={`px-2 py-0.5 rounded border text-[10px] font-mono font-bold shrink-0 ${badgeClass}`}>
                          {item.tag}
                        </span>
                        <span className="text-xs font-semibold text-[#1E2233] truncate">{item.title}</span>
                      </div>
                      <span className="text-[9px] font-bold uppercase text-[#7C7E8C] shrink-0">{item.bias}</span>
                    </div>
                    <p className="text-[11px] text-[#44475B] leading-snug">{item.meaningEn}</p>
                    <p className="text-[11px] text-[#4338CA] leading-snug">{item.meaningTe}</p>
                    <div className="pt-1 border-t border-[#F2F4F7] space-y-0.5 text-[10px]">
                      <div className="text-[#008B68] font-medium">Action: {item.actionEn}</div>
                      <div className="text-[#667085]">{item.actionTe}</div>
                    </div>
                  </div>
                );
              })}
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
