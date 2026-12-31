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
  Redo2,
  Trash2,
  Zap,
  Slash,
  Activity,
  Eye,
  EyeOff,
  PanelRightOpen,
  Columns2,
  Columns3,
  Rows2,
  LayoutGrid,
  Camera,
  Newspaper,
  Crosshair,
  Spline,
  Type,
  Check,
  BarChart3,
  Layers,
  Keyboard,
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
  detectCandleTraps,
  getUpcomingExpiries,
} from '../engine/options';
import {
  computeEMA,
  computeLastNDaysLevels,
  computeOpeningRange,
  computeRangeVolumeProfile,
  computeSessionVolumeProfiles,
  computeSessionVWAP,
  detectFairValueGaps,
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
  onNavigateTab: (tab: 'backtest' | 'strategies' | 'algo' | 'snipper' | 'news') => void;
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
  const [chainTickAt, setChainTickAt] = useState<number>(0);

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
          `/api/upstox/options?symbol=${encodeURIComponent(symbol)}&expiry=auto`,
          { cache: 'no-store' }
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
            setChainTickAt(Date.now());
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
    const id = window.setInterval(() => loadChain(false), 1500);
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

  // Right dock panel + multi-chart layout (6 presets) + Settings + FRVP + SVP + RSI + Instant Trade
  const [rightPanel, setRightPanel] = useState<RightPanelMode>('chain');
  const [layoutMode, setLayoutMode] = useState<'standard' | 'wide' | 'split'>('standard');
  const [gridLayout, setGridLayout] = useState<'1' | '2h' | '2v' | '3' | '3c' | '3ff' | '4'>(() => {
    try {
      const saved = window.localStorage.getItem('niftydesk.gridLayout');
      if (saved && ['1', '2h', '2v', '3', '3c', '3ff', '4'].includes(saved)) {
        return saved as '1' | '2h' | '2v' | '3' | '3c' | '3ff' | '4';
      }
    } catch {
      // ignore storage errors
    }
    return '1';
  });
  const [activePane, setActivePane] = useState<1 | 2 | 3 | 4>(1);
  const chartCount =
    gridLayout === '1'
      ? 1
      : gridLayout === '2h' || gridLayout === '2v'
      ? 2
      : gridLayout === '3' || gridLayout === '3c' || gridLayout === '3ff'
      ? 3
      : 4;
  const lastViewportKeyRef = useRef<string>('');
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [showMsr, setShowMsr] = useState(true);
  const [showGreeks, setShowGreeks] = useState(false);
  const [showRsi, setShowRsi] = useState(false);
  const [plainMode, setPlainMode] = useState(false);
  const [layoutMenuOpen, setLayoutMenuOpen] = useState(false);
  const layoutMenuRef = useRef<HTMLDivElement>(null);
  const [fundflowMenuOpen, setFundflowMenuOpen] = useState(false);
  const fundflowMenuRef = useRef<HTMLDivElement>(null);
  const [fundflowContracts, setFundflowContracts] = useState<{
    symbol: SymbolId;
    strike: number;
    expiry: string;
    ceKey: string;
    ceLabel: string;
    peKey: string;
    peLabel: string;
  } | null>(null);
  const [fundflowLoading, setFundflowLoading] = useState(false);

  useEffect(() => {
    try {
      window.localStorage.setItem('niftydesk.gridLayout', gridLayout);
    } catch {
      // ignore storage errors
    }
  }, [gridLayout]);
  const [showFrvp, setShowFrvp] = useState(true);
  const [showSvp, setShowSvp] = useState(true);
  const [showOrb, setShowOrb] = useState(true);
  const [showSnipperLines, setShowSnipperLines] = useState(true);
  const [showTraps, setShowTraps] = useState(true);
  const [newsBadge, setNewsBadge] = useState<{ verdict: string; score: number } | null>(null);
  const [frvpPicking, setFrvpPicking] = useState(false);
  const [frvpAnchorStart, setFrvpAnchorStart] = useState<number | null>(null);
  const [frvpRange, setFrvpRange] = useState<{ from: number; to: number } | null>(null);
  const [visibleRange, setVisibleRange] = useState<{ from: number; to: number }>({ from: 0, to: 115 });
  const [chartAxisWidth, setChartAxisWidth] = useState<number>(62);
  const [chainStrikeScope, setChainStrikeScope] = useState<'atm6' | 'all'>('all');
  const [shortcutsOpen, setShortcutsOpen] = useState(false);
  const [indicatorsOpen, setIndicatorsOpen] = useState(false);
  const indicatorsMenuRef = useRef<HTMLDivElement>(null);
  const [symbolMenuOpen, setSymbolMenuOpen] = useState(false);
  const symbolMenuRef = useRef<HTMLDivElement>(null);
  const [chartMode, setChartMode] = useState<'engine' | 'tradingview'>('engine');
  const [showPatternsOnChart, setShowPatternsOnChart] = useState(true);
  const [highlightedDayKey, setHighlightedDayKey] = useState<string | null>(null);
  const [hoveredCandle, setHoveredCandle] = useState<Candle | null>(null);
  const [istClock, setIstClock] = useState('');

  // Pro-trader keyboard shortcuts (ignores form inputs & modifier keys)
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      const isFormField =
        target &&
        (target.tagName === 'INPUT' ||
          target.tagName === 'TEXTAREA' ||
          target.tagName === 'SELECT' ||
          target.isContentEditable);
      if (e.key === 'Escape') {
        if (shortcutsOpen) {
          setShortcutsOpen(false);
          return;
        }
        if (fullscreen) {
          onFullscreenChange?.(false);
          return;
        }
      }
      if (isFormField || e.metaKey || e.ctrlKey || e.altKey) return;
      const k = e.key.toLowerCase();
      if (e.key === '?') {
        e.preventDefault();
        setShortcutsOpen((v) => !v);
      } else if (k === 'f') {
        e.preventDefault();
        onFullscreenChange?.(!fullscreen);
        window.setTimeout(() => {
          const c = chartContainerRef.current;
          if (chartRef.current && c && c.clientWidth > 0 && c.clientHeight > 0) {
            chartRef.current.applyOptions({ width: c.clientWidth, height: c.clientHeight });
          }
          requestAnimationFrame(drawOverlays);
        }, 120);
      } else if (k === 'p') {
        e.preventDefault();
        setPlainMode((v) => !v);
      } else if (k === 's') {
        e.preventDefault();
        setShowSvp((v) => !v);
      } else if (k === 'r') {
        e.preventDefault();
        setShowRsi((v) => !v);
      } else if (k === 't') {
        e.preventDefault();
        setShowTraps((v) => !v);
      } else if (k === 'o') {
        e.preventDefault();
        setShowOrb((v) => !v);
      } else if (k === 'v') {
        e.preventDefault();
        onToggleOverlay('fvg');
      } else if (e.key === '1') {
        onTimeframeChange('5m');
      } else if (e.key === '2') {
        onTimeframeChange('15m');
      } else if (e.key === '3') {
        onTimeframeChange('1h');
      } else if (e.key === '4') {
        onTimeframeChange('1d');
      } else if (e.key === '0' || e.key === 'Home') {
        e.preventDefault();
        chartRef.current?.priceScale('right').setAutoScale(true);
        candleSeriesRef.current?.priceScale().setAutoScale(true);
        chartRef.current?.priceScale('right').applyOptions({
          autoScale: true,
          scaleMargins: { top: 0.1, bottom: 0.18 },
        });
        chartRef.current?.priceScale('volume').applyOptions({
          autoScale: true,
          visible: false,
          scaleMargins: { top: 0.78, bottom: 0 },
        });
        chartRef.current?.timeScale().fitContent();
        requestAnimationFrame(drawOverlays);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [fullscreen, shortcutsOpen, onFullscreenChange, onTimeframeChange, onToggleOverlay]);

  // Close layout & fundflow dropdowns on outside click or Escape
  useEffect(() => {
    if (!layoutMenuOpen && !fundflowMenuOpen) return;
    const onDocClick = (e: MouseEvent) => {
      if (layoutMenuRef.current && !layoutMenuRef.current.contains(e.target as Node)) {
        setLayoutMenuOpen(false);
      }
      if (fundflowMenuRef.current && !fundflowMenuRef.current.contains(e.target as Node)) {
        setFundflowMenuOpen(false);
      }
    };
    const onEsc = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setLayoutMenuOpen(false);
        setFundflowMenuOpen(false);
      }
    };
    document.addEventListener('mousedown', onDocClick);
    document.addEventListener('keydown', onEsc);
    return () => {
      document.removeEventListener('mousedown', onDocClick);
      document.removeEventListener('keydown', onEsc);
    };
  }, [layoutMenuOpen, fundflowMenuOpen]);

  // Resolve Fundflow CE/PE contract keys for the selected index whenever 3ff layout is active
  const resolveFundflowPair = useCallback(
    async (targetSymbol: SymbolId) => {
      if (!(OPTION_SYMBOL_IDS as readonly SymbolId[]).includes(targetSymbol)) {
        setFundflowContracts(null);
        return;
      }
      setFundflowLoading(true);
      try {
        const resp = await fetch(`/api/upstox/options?symbol=${encodeURIComponent(targetSymbol)}&expiry=auto`, {
          cache: 'no-store',
        });
        if (!resp.ok) return;
        const data = (await resp.json()) as {
          expiry?: string;
          atmStrike?: number;
          rows?: Array<{
            strike: number;
            ce?: { instrumentKey?: string };
            pe?: { instrumentKey?: string };
          }>;
        };
        const rows = Array.isArray(data.rows) ? data.rows : [];
        if (rows.length === 0) return;
        const latestRec = [...snipperRecords]
          .filter((r) => r.symbol === targetSymbol)
          .sort((a, b) => a.date.localeCompare(b.date))
          .at(-1);
        const anchorStrike = latestRec?.fundFlow ?? data.atmStrike ?? rows[Math.floor(rows.length / 2)].strike;
        const nearest = rows.reduce((best, row) =>
          Math.abs(row.strike - anchorStrike) < Math.abs(best.strike - anchorStrike) ? row : best
        , rows[0]);
        const ceKey = nearest?.ce?.instrumentKey;
        const peKey = nearest?.pe?.instrumentKey;
        if (ceKey && peKey) {
          const short = SYMBOL_CATALOG[targetSymbol].shortName;
          setFundflowContracts({
            symbol: targetSymbol,
            strike: nearest.strike,
            expiry: data.expiry ?? '',
            ceKey,
            ceLabel: `${short} ${nearest.strike} CE`,
            peKey,
            peLabel: `${short} ${nearest.strike} PE`,
          });
        }
      } catch {
        // keep last resolved pair
      } finally {
        setFundflowLoading(false);
      }
    },
    [snipperRecords]
  );

  useEffect(() => {
    if (gridLayout === '3ff' && (OPTION_SYMBOL_IDS as readonly SymbolId[]).includes(symbol)) {
      if (!fundflowContracts || fundflowContracts.symbol !== symbol) {
        void resolveFundflowPair(symbol);
      }
    }
  }, [gridLayout, symbol, fundflowContracts, resolveFundflowPair]);

  const openFundflowThreeChart = useCallback(
    (targetSymbol: SymbolId) => {
      setFundflowMenuOpen(false);
      setSelectedInstrument({ mode: 'spot', strike: chain.atmStrike, type: 'CE' });
      if (targetSymbol !== symbol) onSymbolChange(targetSymbol);
      setGridLayout('3ff');
      setActivePane(1);
      void resolveFundflowPair(targetSymbol);
      window.setTimeout(() => {
        const c = chartContainerRef.current;
        if (chartRef.current && c && c.clientWidth > 0 && c.clientHeight > 0) {
          chartRef.current.applyOptions({ width: c.clientWidth, height: c.clientHeight });
        }
        requestAnimationFrame(drawOverlays);
      }, 120);
    },
    [symbol, onSymbolChange, chain.atmStrike, resolveFundflowPair]
  );

  // Fetch compact live News sentiment pill for Terminal toolbar
  useEffect(() => {
    let active = true;
    const loadNews = async () => {
      try {
        const resp = await fetch('/api/news');
        if (!resp.ok) return;
        const json = (await resp.json()) as { verdict?: string; sentimentScore?: number };
        if (active && typeof json.sentimentScore === 'number') {
          setNewsBadge({ verdict: json.verdict ?? 'Neutral', score: json.sentimentScore });
        }
      } catch {
        // non-critical pill
      }
    };
    void loadNews();
    const id = window.setInterval(() => void loadNews(), 5 * 60_000);
    return () => {
      active = false;
      window.clearInterval(id);
    };
  }, []);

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

  // Manual Drawing Tools (persisted per symbol) — Trendline, HLine, Rect, Measure, Multipoint Curve, Text & Manual FRVP
  // Includes full Undo/Redo stacks and click-and-move dragging in cursor mode.
  const DRAW_COLORS = ['#5367F5', '#008B68', '#EB5B3C', '#D97706', '#7C3AED', '#0F766E', '#0F172A'];
  const [activeTool, setActiveTool] = useState<DrawingTool>('cursor');
  const [drawColor, setDrawColor] = useState<string>('#5367F5');
  const [drawings, setDrawings] = useState<ManualDrawing[]>([]);
  const [selectedDrawingId, setSelectedDrawingId] = useState<string | null>(null);
  const [draftStart, setDraftStart] = useState<ManualDrawingPoint | null>(null);
  const [draftCursor, setDraftCursor] = useState<ManualDrawingPoint | null>(null);
  const [draftCurvePoints, setDraftCurvePoints] = useState<ManualDrawingPoint[]>([]);
  const undoStackRef = useRef<ManualDrawing[][]>([]);
  const redoStackRef = useRef<ManualDrawing[][]>([]);
  const drawingsRef = useRef<ManualDrawing[]>([]);
  const textEditUndoArmedRef = useRef<string | null>(null);
  const [, setHistoryTick] = useState(0);
  const dragStateRef = useRef<{
    id: string;
    mode: 'move' | 'p1' | 'p2';
    startTime: number;
    startPrice: number;
    startX: number;
    startY: number;
    original: ManualDrawing;
    snapshot: ManualDrawing[];
    moved: boolean;
  } | null>(null);
  const [isDraggingDrawing, setIsDraggingDrawing] = useState(false);

  useEffect(() => {
    drawingsRef.current = drawings;
  }, [drawings]);

  const storageKey = `niftydesk_drawings_${symbol}`;
  useEffect(() => {
    try {
      const raw = window.localStorage.getItem(storageKey);
      const parsed = raw ? (JSON.parse(raw) as ManualDrawing[]) : [];
      drawingsRef.current = parsed;
      setDrawings(parsed);
    } catch {
      drawingsRef.current = [];
      setDrawings([]);
    }
    undoStackRef.current = [];
    redoStackRef.current = [];
    textEditUndoArmedRef.current = null;
    setHistoryTick((t) => t + 1);
    setDraftStart(null);
    setDraftCursor(null);
    setDraftCurvePoints([]);
    setSelectedDrawingId(null);
  }, [storageKey]);

  const saveDrawingsToStorage = (next: ManualDrawing[]) => {
    drawingsRef.current = next;
    setDrawings(next);
    try {
      window.localStorage.setItem(storageKey, JSON.stringify(next));
    } catch {
      // ignore quota errors
    }
  };

  const persistDrawings = (next: ManualDrawing[], recordUndo = true) => {
    if (recordUndo) {
      undoStackRef.current = [...undoStackRef.current.slice(-49), drawingsRef.current];
      redoStackRef.current = [];
      setHistoryTick((t) => t + 1);
    }
    saveDrawingsToStorage(next);
  };

  const handleUndoDrawing = () => {
    if (undoStackRef.current.length === 0) return;
    const prev = undoStackRef.current.pop()!;
    redoStackRef.current = [...redoStackRef.current.slice(-49), drawingsRef.current];
    textEditUndoArmedRef.current = null;
    setHistoryTick((t) => t + 1);
    saveDrawingsToStorage(prev);
    setSelectedDrawingId(null);
  };

  const handleRedoDrawing = () => {
    if (redoStackRef.current.length === 0) return;
    const next = redoStackRef.current.pop()!;
    undoStackRef.current = [...undoStackRef.current.slice(-49), drawingsRef.current];
    textEditUndoArmedRef.current = null;
    setHistoryTick((t) => t + 1);
    saveDrawingsToStorage(next);
    setSelectedDrawingId(null);
  };

  const canUndoDrawing = undoStackRef.current.length > 0;
  const canRedoDrawing = redoStackRef.current.length > 0;

  const selectedDrawing = drawings.find((d) => d.id === selectedDrawingId) ?? null;

  const updateSelectedDrawing = (patch: Partial<Pick<ManualDrawing, 'color' | 'text'>>, recordUndo = true) => {
    if (!selectedDrawingId) return;
    persistDrawings(
      drawingsRef.current.map((d) => (d.id === selectedDrawingId ? { ...d, ...patch } : d)),
      recordUndo
    );
  };

  const deleteSelectedDrawing = () => {
    if (!selectedDrawingId) return;
    persistDrawings(drawingsRef.current.filter((d) => d.id !== selectedDrawingId));
    setSelectedDrawingId(null);
    textEditUndoArmedRef.current = null;
  };

  const commitDraftCurve = () => {
    if (draftCurvePoints.length >= 2) {
      const created: ManualDrawing = {
        id: `dr-${Date.now()}`,
        tool: 'curve',
        p1: draftCurvePoints[0],
        p2: draftCurvePoints[draftCurvePoints.length - 1],
        points: draftCurvePoints,
        color: drawColor,
      };
      persistDrawings([...drawings, created]);
      setSelectedDrawingId(created.id);
    }
    setDraftCurvePoints([]);
    setDraftCursor(null);
    setActiveTool('cursor');
  };

  // Keyboard shortcuts: Ctrl/Cmd+Z undo, Ctrl/Cmd+Y or Ctrl/Cmd+Shift+Z redo, Enter commits curve, Esc cancels/deselects, Delete removes selected
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      const isField =
        target &&
        (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA' || target.tagName === 'SELECT' || target.isContentEditable);
      if (isField) return;
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'z') {
        e.preventDefault();
        if (e.shiftKey) handleRedoDrawing();
        else handleUndoDrawing();
        return;
      }
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'y') {
        e.preventDefault();
        handleRedoDrawing();
        return;
      }
      if (e.key === 'Enter' && activeTool === 'curve' && draftCurvePoints.length >= 2) {
        e.preventDefault();
        commitDraftCurve();
      } else if (e.key === 'Escape') {
        if (draftCurvePoints.length > 0 || draftStart) {
          setDraftCurvePoints([]);
          setDraftStart(null);
          setDraftCursor(null);
          setActiveTool('cursor');
        } else if (selectedDrawingId) {
          setSelectedDrawingId(null);
        }
      } else if ((e.key === 'Delete' || e.key === 'Backspace') && selectedDrawingId) {
        e.preventDefault();
        deleteSelectedDrawing();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  });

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

  // Actionable CE / PE Option Signals + Liquidity Trap Detection (Bull/Bear Traps)
  const spotPatterns = useMemo(() => detectCandlePatterns(spotCandles), [spotCandles]);
  const spotTraps = useMemo(() => detectCandleTraps(spotCandles), [spotCandles]);
  const optionPatterns = useMemo(
    () => (selectedInstrument.mode === 'option' ? detectCandlePatterns(optionCandles) : []),
    [selectedInstrument.mode, optionCandles]
  );
  const optionTraps = useMemo(
    () => (selectedInstrument.mode === 'option' ? detectCandleTraps(optionCandles) : []),
    [selectedInstrument.mode, optionCandles]
  );
  const latestTrap =
    selectedInstrument.mode === 'option'
      ? optionTraps[optionTraps.length - 1] ?? null
      : spotTraps[spotTraps.length - 1] ?? null;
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
  const activeTraps = selectedInstrument.mode === 'option' ? optionTraps : spotTraps;
  const sessionProfiles = useMemo(
    () => computeSessionVolumeProfiles(activeCandles, 22, 70, 6),
    [activeCandles]
  );
  const fvgZones = useMemo(
    () => detectFairValueGaps(activeCandles, 14),
    [activeCandles]
  );
  const openingRange = useMemo(
    () => (timeframe === '1d' ? null : computeOpeningRange(activeCandles, 30)),
    [activeCandles, timeframe]
  );
  const activeFrvpSummary = useMemo(() => {
    if (activeCandles.length < 6) return null;
    const startIdx = frvpRange ? frvpRange.from : Math.max(0, Math.floor(visibleRange.from));
    const endIdx = frvpRange ? frvpRange.to : Math.min(activeCandles.length - 1, Math.ceil(visibleRange.to));
    const vp = computeRangeVolumeProfile(activeCandles, startIdx, endIdx, 30, 70);
    if (!vp) return null;
    const totalBuy = vp.bins.reduce((s, b) => s + b.buyVolume, 0);
    const buyPct = vp.totalVolume > 0 ? Math.round((totalBuy / vp.totalVolume) * 100) : 50;
    return { poc: vp.poc, vah: vp.vah, val: vp.val, buyPct, anchored: Boolean(frvpRange) };
  }, [activeCandles, frvpRange, visibleRange.from, visibleRange.to]);
  const latestSessionProfile = sessionProfiles[sessionProfiles.length - 1] ?? null;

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

  // Compute ATM Straddle expected move & filtered Option Chain rows (±6 ATM or All)
  const chainInsights = useMemo(() => {
    const atmIdx = chain.rows.findIndex((r) => r.isAtm || r.strike === chain.atmStrike);
    const atmRow = atmIdx >= 0 ? chain.rows[atmIdx] : chain.rows[Math.floor(chain.rows.length / 2)];
    const straddle = atmRow ? Math.max(0, atmRow.ce.ltp + atmRow.pe.ltp) : 0;
    const expectedLow = spotPrice > 0 && straddle > 0 ? spotPrice - straddle : 0;
    const expectedHigh = spotPrice > 0 && straddle > 0 ? spotPrice + straddle : 0;
    const expectedPct = spotPrice > 0 && straddle > 0 ? (straddle / spotPrice) * 100 : 0;
    let visibleRows = chain.rows;
    if (chainStrikeScope === 'atm6' && atmIdx >= 0) {
      visibleRows = chain.rows.slice(Math.max(0, atmIdx - 6), Math.min(chain.rows.length, atmIdx + 7));
    }
    return { atmRow, straddle, expectedLow, expectedHigh, expectedPct, visibleRows };
  }, [chain.rows, chain.atmStrike, spotPrice, chainStrikeScope]);

  // Open Order Ticket helper (used by Signals tab for safe review before any paper/live order)
  const openOrderTicket = (
    strike: number,
    optionType: 'CE' | 'PE',
    side: 'BUY' | 'SELL',
    extra?: { suggestedSl?: number; suggestedTarget?: number; signalReason?: string }
  ) => {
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
    selectedDrawingId,
    draftStart,
    draftCursor,
    draftCurvePoints,
    drawColor,
    activeTool,
    fundflowLines,
    showFrvp,
    showSvp,
    showOrb,
    openingRange,
    showSnipperLines,
    sessionProfiles,
    fvgZones,
    frvpRange,
    plainMode,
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
      selectedDrawingId,
      draftStart,
      draftCursor,
      draftCurvePoints,
      drawColor,
      activeTool,
      fundflowLines,
      showFrvp,
      showSvp,
      showOrb,
      openingRange,
      showSnipperLines,
      sessionProfiles,
      fvgZones,
      frvpRange,
      plainMode,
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
    selectedDrawingId,
    draftStart,
    draftCursor,
    draftCurvePoints,
    drawColor,
    activeTool,
    fundflowLines,
    showFrvp,
    showSvp,
    showOrb,
    openingRange,
    showSnipperLines,
    sessionProfiles,
    fvgZones,
    frvpRange,
    plainMode,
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
    if (st.candles.length === 0 || st.plainMode) return;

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

    // Fair Value Gaps (FVG) — bullish emerald / bearish coral zones
    if (st.overlays.fvg && st.fvgZones.length > 0) {
      for (const gap of st.fvgZones) {
        const yTop = series.priceToCoordinate(gap.high);
        const yBot = series.priceToCoordinate(gap.low);
        const xStart = timeScale.logicalToCoordinate(gap.startIndex as never);
        const xEnd = timeScale.logicalToCoordinate(gap.endIndex as never);
        if (yTop === null || yBot === null) continue;
        const left = Math.max(0, xStart ?? 0);
        const right = Math.min(plotWidth, xEnd ?? plotWidth);
        if (right <= left || left > plotWidth) continue;
        const isBull = gap.type === 'bullish';
        ctx.fillStyle = isBull
          ? gap.mitigated ? 'rgba(0, 179, 134, 0.05)' : 'rgba(0, 179, 134, 0.14)'
          : gap.mitigated ? 'rgba(235, 91, 60, 0.05)' : 'rgba(235, 91, 60, 0.14)';
        ctx.fillRect(left, Math.min(yTop, yBot), right - left, Math.max(3, Math.abs(yBot - yTop)));
        ctx.strokeStyle = isBull ? 'rgba(4, 120, 87, 0.45)' : 'rgba(185, 28, 28, 0.45)';
        ctx.lineWidth = gap.mitigated ? 0.6 : 0.9;
        ctx.setLineDash([3, 2]);
        ctx.strokeRect(left, Math.min(yTop, yBot), right - left, Math.max(3, Math.abs(yBot - yTop)));
        ctx.setLineDash([]);
      }
    }

    // Session Range Volume Profile (SVP) — per trading day profile with POC, VAH, VAL
    if (st.showSvp && st.sessionProfiles.length > 0) {
      for (let si = 0; si < st.sessionProfiles.length; si++) {
        const ses = st.sessionProfiles[si];
        const x1Raw = timeScale.logicalToCoordinate(ses.startIndex as never);
        const x2Raw = timeScale.logicalToCoordinate(ses.endIndex as never);
        if (x1Raw === null && x2Raw === null) continue;
        const xStart = Math.max(0, x1Raw ?? 0);
        const xEnd = Math.min(plotWidth, x2Raw ?? plotWidth);
        if (xEnd < 0 || xStart > plotWidth || xEnd - xStart < 18) continue;

        // Vertical session start divider + date badge
        if (x1Raw !== null && x1Raw >= 0 && x1Raw <= plotWidth) {
          ctx.strokeStyle = 'rgba(100, 116, 139, 0.28)';
          ctx.lineWidth = 1;
          ctx.setLineDash([4, 3]);
          ctx.beginPath();
          ctx.moveTo(x1Raw, 0);
          ctx.lineTo(x1Raw, plotHeight);
          ctx.stroke();
          ctx.setLineDash([]);
          ctx.font = '600 9px "JetBrains Mono", monospace';
          drawPill(ses.shortLabel, x1Raw + 4, 24, '#F1F5F9', '#475569', '#CBD5E1');
        }

        const maxBarW = Math.min(108, Math.max(24, (xEnd - xStart) * 0.4));
        for (const bin of ses.bins) {
          const yH = series.priceToCoordinate(bin.priceHigh);
          const yL = series.priceToCoordinate(bin.priceLow);
          if (yH === null || yL === null) continue;
          const totalW = (bin.volume / ses.maxBinVolume) * maxBarW;
          const buyFrac = bin.volume > 0 ? bin.buyVolume / bin.volume : 0.5;
          const buyW = totalW * buyFrac;
          const top = Math.min(yH, yL) + 0.5;
          const h = Math.max(1.8, Math.abs(yL - yH) - 0.8);
          if (bin.isPoc) {
            ctx.fillStyle = 'rgba(79, 70, 229, 0.52)';
            ctx.fillRect(xStart, top, totalW, h);
          } else {
            const alpha = bin.isValueArea ? 0.28 : 0.11;
            ctx.fillStyle = `rgba(0, 179, 134, ${alpha})`;
            ctx.fillRect(xStart, top, buyW, h);
            ctx.fillStyle = `rgba(235, 91, 60, ${alpha})`;
            ctx.fillRect(xStart + buyW, top, totalW - buyW, h);
          }
        }

        // Session POC / VAH / VAL lines inside the session span
        const yPoc = series.priceToCoordinate(ses.poc);
        if (yPoc !== null && yPoc > 8 && yPoc < plotHeight - 6) {
          ctx.strokeStyle = 'rgba(67, 56, 202, 0.88)';
          ctx.lineWidth = 1.5;
          ctx.setLineDash([]);
          ctx.beginPath();
          ctx.moveTo(xStart, yPoc);
          ctx.lineTo(xEnd, yPoc);
          ctx.stroke();

          // Extend previous session's POC into the next session as developing magnet
          const nextSes = st.sessionProfiles[si + 1];
          if (nextSes) {
            const nextEnd = Math.min(plotWidth, timeScale.logicalToCoordinate(nextSes.endIndex as never) ?? plotWidth);
            if (nextEnd > xEnd) {
              ctx.strokeStyle = 'rgba(67, 56, 202, 0.35)';
              ctx.lineWidth = 1;
              ctx.setLineDash([4, 4]);
              ctx.beginPath();
              ctx.moveTo(xEnd, yPoc);
              ctx.lineTo(nextEnd, yPoc);
              ctx.stroke();
              ctx.setLineDash([]);
            }
          }
        }
        const yVah = series.priceToCoordinate(ses.vah);
        if (yVah !== null && yVah > 8 && yVah < plotHeight - 6) {
          ctx.strokeStyle = 'rgba(4, 120, 87, 0.45)';
          ctx.lineWidth = 0.9;
          ctx.setLineDash([2, 2]);
          ctx.beginPath();
          ctx.moveTo(xStart, yVah);
          ctx.lineTo(xEnd, yVah);
          ctx.stroke();
          ctx.setLineDash([]);
        }
        const yVal = series.priceToCoordinate(ses.val);
        if (yVal !== null && yVal > 8 && yVal < plotHeight - 6) {
          ctx.strokeStyle = 'rgba(185, 28, 28, 0.45)';
          ctx.lineWidth = 0.9;
          ctx.setLineDash([2, 2]);
          ctx.beginPath();
          ctx.moveTo(xStart, yVal);
          ctx.lineTo(xEnd, yVal);
          ctx.stroke();
          ctx.setLineDash([]);
        }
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
          ctx.fillStyle = 'rgba(79, 70, 229, 0.05)';
          ctx.fillRect(xLeft, 0, xRight - xLeft, plotHeight);
          ctx.strokeStyle = 'rgba(79, 70, 229, 0.6)';
          ctx.lineWidth = 1.25;
          ctx.setLineDash([]);
          ctx.beginPath();
          ctx.moveTo(xLeft, 0);
          ctx.lineTo(xLeft, plotHeight);
          ctx.moveTo(xRight, 0);
          ctx.lineTo(xRight, plotHeight);
          ctx.stroke();

          const totalBuy = frvp.bins.reduce((s, b) => s + b.buyVolume, 0);
          const buyPct = frvp.totalVolume > 0 ? Math.round((totalBuy / frvp.totalVolume) * 100) : 50;
          ctx.font = '600 10px "JetBrains Mono", monospace';
          drawPill(
            `FRVP POC ${frvp.poc.toFixed(1)} · B ${buyPct}% / S ${100 - buyPct}%`,
            xLeft + 6,
            42,
            '#EEF2FF',
            '#4338CA',
            '#A5B4FC'
          );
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
            ctx.fillStyle = 'rgba(79, 70, 229, 0.62)';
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
    if (st.showSnipperLines && st.mode === 'spot' && st.fundflowLines.length > 0) {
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

    // Opening Range Breakout box (09:15–09:45 IST ORH / ORL) — trader's key intraday bias band
    if (st.showOrb && st.openingRange) {
      const orb = st.openingRange;
      const yH = series.priceToCoordinate(orb.orh);
      const yL = series.priceToCoordinate(orb.orl);
      const xStart = Math.max(0, timeScale.logicalToCoordinate(orb.startIndex as never) ?? 0);
      const xBoxEnd = Math.min(plotWidth, Math.max(xStart + 24, timeScale.logicalToCoordinate(orb.endIndex as never) ?? xStart + 40));
      if (yH !== null && yL !== null) {
        ctx.fillStyle = 'rgba(2, 132, 199, 0.06)';
        ctx.fillRect(xStart, Math.min(yH, yL), xBoxEnd - xStart, Math.max(2, Math.abs(yL - yH)));
        const lines = [
          { y: yH, label: `ORH ${orb.orh.toFixed(1)}`, color: '#0369A1', bg: '#E0F2FE', border: '#7DD3FC' },
          { y: yL, label: `ORL ${orb.orl.toFixed(1)}`, color: '#0E7490', bg: '#CFFAFE', border: '#67E8F9' },
        ];
        for (const ln of lines) {
          if (ln.y < 8 || ln.y > plotHeight - 6) continue;
          ctx.beginPath();
          ctx.strokeStyle = ln.color;
          ctx.globalAlpha = 0.72;
          ctx.lineWidth = 1.15;
          ctx.setLineDash([5, 3]);
          ctx.moveTo(xStart, ln.y);
          ctx.lineTo(plotWidth, ln.y);
          ctx.stroke();
          ctx.setLineDash([]);
          ctx.globalAlpha = 1;
          ctx.font = '600 9px "JetBrains Mono", monospace';
          const tw = ctx.measureText(ln.label).width;
          drawPill(ln.label, plotWidth - tw - 22, reserveRightY(ln.y + 4), ln.bg, ln.color, ln.border);
        }
      }
    }

    // Helper: hex to soft rgba tint
    const hexToRgba = (hex: string, alpha: number) => {
      const clean = hex.replace('#', '');
      if (clean.length !== 6) return `rgba(83, 103, 245, ${alpha})`;
      const r = parseInt(clean.slice(0, 2), 16);
      const g = parseInt(clean.slice(2, 4), 16);
      const b = parseInt(clean.slice(4, 6), 16);
      return `rgba(${r}, ${g}, ${b}, ${alpha})`;
    };

    // Helper: draw smooth quadratic spline through ordered screen points
    const traceSmoothCurve = (pts: Array<{ x: number; y: number }>) => {
      if (pts.length < 2) return;
      ctx.beginPath();
      ctx.moveTo(pts[0].x, pts[0].y);
      if (pts.length === 2) {
        ctx.lineTo(pts[1].x, pts[1].y);
      } else {
        for (let i = 1; i < pts.length - 1; i++) {
          const midX = (pts[i].x + pts[i + 1].x) / 2;
          const midY = (pts[i].y + pts[i + 1].y) / 2;
          ctx.quadraticCurveTo(pts[i].x, pts[i].y, midX, midY);
        }
        const last = pts[pts.length - 1];
        ctx.lineTo(last.x, last.y);
      }
      ctx.stroke();
    };

    // Render User Manual Drawings (Trendline, HLine, Rect, Measure, Multipoint Curve, Text)
    const renderDrawing = (d: ManualDrawing, isDraft = false, isSelected = false) => {
      const drawNote = (label: string, x: number, y: number, color: string) => {
        if (!label.trim()) return;
        ctx.font = '600 11px "Inter", system-ui, sans-serif';
        drawPill(label, x, y, '#FFFFFF', color, color);
      };

      if (d.tool === 'text') {
        const tx = timeToX(chart, d.p1.time);
        const ty = series.priceToCoordinate(d.p1.price);
        if (tx === null || ty === null) return;
        const label = d.text?.trim() || 'Note';
        ctx.font = '600 11px "Inter", system-ui, sans-serif';
        drawPill(label, tx, ty, isSelected ? hexToRgba(d.color, 0.14) : '#FFFFFF', d.color, d.color);
        if (isSelected) {
          ctx.fillStyle = d.color;
          ctx.beginPath();
          ctx.arc(tx, ty, 3.5, 0, Math.PI * 2);
          ctx.fill();
        }
        return;
      }

      if (d.tool === 'curve') {
        const rawPts = d.points && d.points.length > 0 ? d.points : d.p2 ? [d.p1, d.p2] : [d.p1];
        const screenPts: Array<{ x: number; y: number }> = [];
        for (const p of rawPts) {
          const px = timeToX(chart, p.time);
          const py = series.priceToCoordinate(p.price);
          if (px !== null && py !== null) screenPts.push({ x: px, y: py });
        }
        if (screenPts.length === 0) return;
        if (screenPts.length >= 2) {
          if (isSelected) {
            ctx.strokeStyle = hexToRgba(d.color, 0.25);
            ctx.lineWidth = 7;
            traceSmoothCurve(screenPts);
          }
          ctx.strokeStyle = d.color;
          ctx.lineWidth = isDraft ? 1.8 : isSelected ? 2.6 : 2.1;
          ctx.setLineDash(isDraft ? [5, 3] : []);
          traceSmoothCurve(screenPts);
          ctx.setLineDash([]);
        }
        if (isDraft || isSelected) {
          for (const sp of screenPts) {
            ctx.fillStyle = '#FFFFFF';
            ctx.strokeStyle = d.color;
            ctx.lineWidth = 2;
            ctx.beginPath();
            ctx.arc(sp.x, sp.y, isSelected ? 4 : 3.2, 0, Math.PI * 2);
            ctx.fill();
            ctx.stroke();
          }
        }
        if (d.text) {
          const mid = screenPts[Math.floor(screenPts.length / 2)];
          drawNote(d.text, mid.x - 10, mid.y - 8, d.color);
        }
        return;
      }

      const y1 = series.priceToCoordinate(d.p1.price);
      if (y1 === null) return;

      if (d.tool === 'hline') {
        if (isSelected) {
          ctx.strokeStyle = hexToRgba(d.color, 0.22);
          ctx.lineWidth = 7;
          ctx.beginPath();
          ctx.moveTo(0, y1);
          ctx.lineTo(plotWidth, y1);
          ctx.stroke();
        }
        ctx.beginPath();
        ctx.strokeStyle = d.color;
        ctx.lineWidth = isSelected ? 2.2 : isDraft ? 1.2 : 1.6;
        ctx.moveTo(0, y1);
        ctx.lineTo(plotWidth, y1);
        ctx.stroke();

        const tag = d.text ? `${d.text} · ${d.p1.price.toFixed(2)}` : d.p1.price.toFixed(2);
        ctx.font = '600 10px "JetBrains Mono", monospace';
        const tw = ctx.measureText(tag).width;
        ctx.fillStyle = d.color;
        ctx.fillRect(plotWidth - tw - 12, y1 - 9, tw + 12, 18);
        ctx.fillStyle = '#FFFFFF';
        ctx.fillText(tag, plotWidth - tw - 6, y1 + 3.5);
        return;
      }

      if (!d.p2) return;
      const x1 = timeToX(chart, d.p1.time);
      const x2 = timeToX(chart, d.p2.time);
      const y2 = series.priceToCoordinate(d.p2.price);
      if (x1 === null || x2 === null || y2 === null) return;

      if (d.tool === 'trendline') {
        if (isSelected) {
          ctx.strokeStyle = hexToRgba(d.color, 0.24);
          ctx.lineWidth = 7;
          ctx.beginPath();
          ctx.moveTo(x1, y1);
          ctx.lineTo(x2, y2);
          ctx.stroke();
        }
        ctx.beginPath();
        ctx.strokeStyle = d.color;
        ctx.lineWidth = isSelected ? 2.4 : isDraft ? 1.4 : 1.9;
        ctx.moveTo(x1, y1);
        ctx.lineTo(x2, y2);
        ctx.stroke();
        ctx.fillStyle = d.color;
        ctx.beginPath();
        ctx.arc(x1, y1, isSelected ? 4.2 : 3, 0, Math.PI * 2);
        ctx.arc(x2, y2, isSelected ? 4.2 : 3, 0, Math.PI * 2);
        ctx.fill();
        if (d.text) drawNote(d.text, (x1 + x2) / 2, (y1 + y2) / 2 - 8, d.color);
      } else if (d.tool === 'rect') {
        const rx = Math.min(x1, x2);
        const ry = Math.min(y1, y2);
        const rw = Math.max(4, Math.abs(x2 - x1));
        const rh = Math.max(4, Math.abs(y2 - y1));
        ctx.fillStyle = hexToRgba(d.color, isSelected ? 0.2 : 0.12);
        ctx.fillRect(rx, ry, rw, rh);
        ctx.strokeStyle = d.color;
        ctx.lineWidth = isSelected ? 2.1 : 1.3;
        ctx.strokeRect(rx, ry, rw, rh);
        if (d.text) drawNote(d.text, rx + 6, ry + 18, d.color);
      } else if (d.tool === 'frvp') {
        const minT = Math.min(d.p1.time, d.p2.time);
        const maxT = Math.max(d.p1.time, d.p2.time);
        const xLeft = Math.min(x1, x2);
        const xRight = Math.max(x1, x2);
        const boxW = Math.max(12, xRight - xLeft);

        ctx.fillStyle = hexToRgba(d.color, isSelected ? 0.1 : 0.05);
        ctx.fillRect(xLeft, 0, boxW, plotHeight);
        ctx.strokeStyle = d.color;
        ctx.lineWidth = isSelected ? 2 : 1.25;
        ctx.setLineDash(isDraft ? [4, 3] : []);
        ctx.beginPath();
        ctx.moveTo(xLeft, 0);
        ctx.lineTo(xLeft, plotHeight);
        ctx.moveTo(xRight, 0);
        ctx.lineTo(xRight, plotHeight);
        ctx.stroke();
        ctx.setLineDash([]);

        if (isSelected) {
          ctx.fillStyle = '#FFFFFF';
          ctx.strokeStyle = d.color;
          ctx.lineWidth = 2;
          ctx.beginPath();
          ctx.arc(x1, y1, 4.5, 0, Math.PI * 2);
          ctx.arc(x2, y2, 4.5, 0, Math.PI * 2);
          ctx.fill();
          ctx.stroke();
        }

        const slice = st.candles.filter((c) => c.time >= minT && c.time <= maxT);
        if (slice.length >= 2) {
          const vp = computeRangeVolumeProfile(slice, 26, 70);
          if (vp && vp.maxBinVolume > 0) {
            const maxBarW = Math.min(boxW * 0.72, plotWidth * 0.28);
            for (const bin of vp.bins) {
              const yH = series.priceToCoordinate(bin.priceHigh);
              const yL = series.priceToCoordinate(bin.priceLow);
              if (yH === null || yL === null) continue;
              const totalW = (bin.volume / vp.maxBinVolume) * maxBarW;
              const buyFrac = bin.volume > 0 ? bin.buyVolume / bin.volume : 0.5;
              const buyW = totalW * buyFrac;
              const top = Math.min(yH, yL) + 0.5;
              const h = Math.max(2, Math.abs(yL - yH) - 1);
              if (bin.isPoc) {
                ctx.fillStyle = hexToRgba(d.color, 0.7);
                ctx.fillRect(xLeft, top, totalW, h);
              } else {
                const alpha = bin.isValueArea ? 0.36 : 0.15;
                ctx.fillStyle = `rgba(0, 179, 134, ${alpha})`;
                ctx.fillRect(xLeft, top, buyW, h);
                ctx.fillStyle = `rgba(235, 91, 60, ${alpha})`;
                ctx.fillRect(xLeft + buyW, top, Math.max(0, totalW - buyW), h);
              }
            }
            const yPoc = series.priceToCoordinate(vp.poc);
            if (yPoc !== null && yPoc > 6 && yPoc < plotHeight - 6) {
              ctx.strokeStyle = d.color;
              ctx.lineWidth = 1.8;
              ctx.beginPath();
              ctx.moveTo(xLeft, yPoc);
              ctx.lineTo(xRight, yPoc);
              ctx.stroke();
            }
            const yVah = series.priceToCoordinate(vp.vah);
            if (yVah !== null && yVah > 6 && yVah < plotHeight - 6) {
              ctx.strokeStyle = 'rgba(4, 120, 87, 0.75)';
              ctx.lineWidth = 1.1;
              ctx.beginPath();
              ctx.moveTo(xLeft, yVah);
              ctx.lineTo(xRight, yVah);
              ctx.stroke();
            }
            const yVal = series.priceToCoordinate(vp.val);
            if (yVal !== null && yVal > 6 && yVal < plotHeight - 6) {
              ctx.strokeStyle = 'rgba(185, 28, 28, 0.75)';
              ctx.lineWidth = 1.1;
              ctx.beginPath();
              ctx.moveTo(xLeft, yVal);
              ctx.lineTo(xRight, yVal);
              ctx.stroke();
            }
            const totalBuy = vp.bins.reduce((s, b) => s + b.buyVolume, 0);
            const buyPct = vp.totalVolume > 0 ? Math.round((totalBuy / vp.totalVolume) * 100) : 50;
            const label = `${d.text ? `${d.text} · ` : ''}FRVP POC ${vp.poc.toFixed(1)} · B ${buyPct}% / S ${100 - buyPct}%`;
            ctx.font = '600 10px "JetBrains Mono", monospace';
            drawPill(label, xLeft + 6, 46, '#FFFFFF', d.color, hexToRgba(d.color, 0.6));
          }
        }
      } else if (d.tool === 'measure') {
        const rx = Math.min(x1, x2);
        const ry = Math.min(y1, y2);
        const rw = Math.max(4, Math.abs(x2 - x1));
        const rh = Math.max(4, Math.abs(y2 - y1));
        const diff = d.p2.price - d.p1.price;
        const pct = d.p1.price > 0 ? (diff / d.p1.price) * 100 : 0;
        const up = diff >= 0;
        const baseColor = isSelected ? d.color : up ? '#008B68' : '#C94126';
        ctx.fillStyle = hexToRgba(baseColor, isSelected ? 0.18 : 0.12);
        ctx.fillRect(rx, ry, rw, rh);
        ctx.strokeStyle = baseColor;
        ctx.lineWidth = isSelected ? 2 : 1.25;
        ctx.setLineDash([]);
        ctx.strokeRect(rx, ry, rw, rh);

        const label = `${d.text ? `${d.text} · ` : ''}${up ? '+' : ''}${diff.toFixed(2)} (${up ? '+' : ''}${pct.toFixed(2)}%)`;
        ctx.font = '600 10px "JetBrains Mono", monospace';
        const tw = ctx.measureText(label).width;
        const lx = rx + rw / 2 - tw / 2;
        const ly = ry + rh / 2 + 4;
        ctx.fillStyle = baseColor;
        ctx.fillRect(lx - 5, ly - 11, tw + 10, 15);
        ctx.fillStyle = '#FFFFFF';
        ctx.fillText(label, lx, ly);
      }
    };

    for (const d of st.drawings) {
      renderDrawing(d, false, d.id === st.selectedDrawingId);
    }
    if (st.activeTool === 'curve' && st.draftCurvePoints.length > 0) {
      const previewPts = st.draftCursor ? [...st.draftCurvePoints, st.draftCursor] : st.draftCurvePoints;
      renderDrawing(
        {
          id: 'draft-curve',
          tool: 'curve',
          p1: previewPts[0],
          points: previewPts,
          color: st.drawColor,
        },
        true,
        false
      );
    } else if (st.draftStart && st.draftCursor && st.activeTool !== 'cursor' && st.activeTool !== 'hline' && st.activeTool !== 'text' && st.activeTool !== 'curve') {
      renderDrawing(
        {
          id: 'draft',
          tool: st.activeTool,
          p1: st.draftStart,
          p2: st.draftCursor,
          color: st.drawColor,
        },
        true,
        false
      );
    }

    ctx.restore();
  };

  // Mount crisp Groww white TradingView chart
  useEffect(() => {
    if (chartMode !== 'engine' || !chartContainerRef.current) return;
    const container = chartContainerRef.current;

    const chart = createChart(container, {
      width: Math.max(120, container.clientWidth),
      height: Math.max(120, container.clientHeight),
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
        autoScale: true,
        borderColor: '#ECEDF0',
        scaleMargins: { top: 0.1, bottom: 0.18 },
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
      priceScaleId: 'right',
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
    chart.priceScale('volume').applyOptions({
      autoScale: true,
      visible: false,
      scaleMargins: { top: 0.78, bottom: 0 },
    });

    const ema20Series = chart.addSeries(LineSeries, {
      priceScaleId: 'right',
      color: '#F59E0B',
      lineWidth: 1,
      priceLineVisible: false,
      lastValueVisible: false,
      crosshairMarkerVisible: false,
    });

    const ema50Series = chart.addSeries(LineSeries, {
      priceScaleId: 'right',
      color: '#5367F5',
      lineWidth: 1,
      priceLineVisible: false,
      lastValueVisible: false,
      crosshairMarkerVisible: false,
    });

    const vwapSeries = chart.addSeries(LineSeries, {
      priceScaleId: 'right',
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
        const rw = Math.round(chart.priceScale('right').width() || 62);
        setChartAxisWidth((prev) => (Math.abs(prev - rw) >= 1 ? rw : prev));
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
      chartRef.current = null;
      candleSeriesRef.current = null;
      volSeriesRef.current = null;
      ema20SeriesRef.current = null;
      ema50SeriesRef.current = null;
      vwapSeriesRef.current = null;
      markersPluginRef.current = null;
      snipperPriceLineRef.current = null;
      squarePriceLinesRef.current = [];
      lastViewportKeyRef.current = '';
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

    // Sanitize, deduplicate & sort ascending so lightweight-charts never throws on bad bars
    const cleanBars: Array<{ candle: Candle; idx: number; time: UTCTimestamp }> = [];
    const seenTime = new Set<number>();
    const sortedSrc = activeCandles
      .map((c, idx) => ({ candle: c, idx }))
      .filter(({ candle: c }) =>
        Number.isFinite(c.time) &&
        Number.isFinite(c.open) &&
        Number.isFinite(c.high) &&
        Number.isFinite(c.low) &&
        Number.isFinite(c.close) &&
        c.high > 0 &&
        c.low > 0
      )
      .sort((a, b) => a.candle.time - b.candle.time);
    for (const item of sortedSrc) {
      const ts = Number(shift(item.candle.time));
      if (seenTime.has(ts)) continue;
      seenTime.add(ts);
      cleanBars.push({ candle: item.candle, idx: item.idx, time: ts as UTCTimestamp });
    }

    try {
      cs.setData(
        cleanBars.map(({ candle: c, time }) => {
          const hi = Math.max(c.open, c.close, c.high, c.low);
          const lo = Math.min(c.open, c.close, c.high, c.low);
          return { time, open: c.open, high: hi, low: lo, close: c.close };
        })
      );
    } catch (err) {
      console.error('Candle series setData failed:', err);
    }

    try {
      vs.setData(
        !plainMode && overlays.volume
          ? cleanBars.map(({ candle: c, idx, time }) => {
              const start = Math.max(0, idx - 19);
              let sum = 0;
              let count = 0;
              for (let k = start; k <= idx; k++) {
                const v = activeCandles[k]?.volume ?? 0;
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
                time,
                value: Number.isFinite(c.volume) && c.volume >= 0 ? c.volume : 0,
                color,
              };
            })
          : []
      );
    } catch {
      vs.setData([]);
    }

    try {
      e20.setData(
        !plainMode && overlays.ema20
          ? cleanBars
              .map(({ idx, time }) => {
                const v = activeEma20[idx];
                return v !== null && v !== undefined && Number.isFinite(v) ? { time, value: v } : null;
              })
              .filter((x): x is { time: UTCTimestamp; value: number } => x !== null)
          : []
      );
    } catch {
      e20.setData([]);
    }

    try {
      e50.setData(
        !plainMode && overlays.ema50
          ? cleanBars
              .map(({ idx, time }) => {
                const v = activeEma50[idx];
                return v !== null && v !== undefined && Number.isFinite(v) ? { time, value: v } : null;
              })
              .filter((x): x is { time: UTCTimestamp; value: number } => x !== null)
          : []
      );
    } catch {
      e50.setData([]);
    }

    try {
      vw.setData(
        !plainMode && overlays.vwap
          ? cleanBars
              .map(({ idx, time }) => {
                const v = activeVwap[idx];
                return v !== undefined && v !== null && Number.isFinite(v) ? { time, value: v } : null;
              })
              .filter((x): x is { time: UTCTimestamp; value: number } => x !== null)
          : []
      );
    } catch {
      vw.setData([]);
    }

    // Deduplicate strictly to AT MOST 1 crisp marker per candle bar so labels never stack into blobs!
    // Priority: Strategy Signal (3) > Liquidity Trap (2) > Candle Pattern (1)
    const markerByTime = new Map<number, { priority: number; marker: SeriesMarker<Time> }>();
    const putMarker = (t: number, priority: number, marker: SeriesMarker<Time>) => {
      const existing = markerByTime.get(t);
      if (!existing || priority > existing.priority) {
        markerByTime.set(t, { priority, marker });
      }
    };

    if (!plainMode) {
      if (selectedInstrument.mode === 'option' && showPatternsOnChart) {
        for (const p of optionPatterns.slice(-14)) {
          putMarker(Number(shift(p.time)), 1, {
            time: shift(p.time),
            position: p.bias === 'bullish' ? 'belowBar' : 'aboveBar',
            color: p.bias === 'bullish' ? '#00B386' : p.bias === 'bearish' ? '#EB5B3C' : '#D97706',
            shape: p.bias === 'bullish' ? 'arrowUp' : p.bias === 'bearish' ? 'arrowDown' : 'circle',
            text: p.shortTag,
            size: 1,
          });
        }
        if (showTraps) {
          for (const tr of optionTraps.slice(-8)) {
            putMarker(Number(shift(tr.time)), 2, {
              time: shift(tr.time),
              position: tr.type === 'bear_trap' ? 'belowBar' : 'aboveBar',
              color: tr.type === 'bear_trap' ? '#0D9488' : '#D97706',
              shape: 'circle',
              text: tr.type === 'bear_trap' ? 'B-T' : 'S-T',
              size: 1,
            });
          }
        }
      } else if (selectedInstrument.mode === 'spot') {
        if (showPatternsOnChart) {
          for (const p of spotPatterns.filter((x) => x.bias !== 'neutral').slice(-10)) {
            putMarker(Number(shift(p.time)), 1, {
              time: shift(p.time),
              position: p.bias === 'bullish' ? 'belowBar' : 'aboveBar',
              color: p.bias === 'bullish' ? '#00B386' : '#EB5B3C',
              shape: p.bias === 'bullish' ? 'arrowUp' : 'arrowDown',
              text: p.shortTag,
              size: 1,
            });
          }
        }
        if (showTraps) {
          for (const tr of spotTraps.slice(-8)) {
            putMarker(Number(shift(tr.time)), 2, {
              time: shift(tr.time),
              position: tr.type === 'bear_trap' ? 'belowBar' : 'aboveBar',
              color: tr.type === 'bear_trap' ? '#0D9488' : '#D97706',
              shape: 'circle',
              text: tr.type === 'bear_trap' ? 'BT' : 'ST',
              size: 1,
            });
          }
        }
        if (overlays.signals) {
          const enabled = new Set(enabledStrategies);
          for (const s of signals.filter((x) => enabled.has(x.strategyId)).slice(-12)) {
            putMarker(Number(shift(s.time)), 3, {
              time: shift(s.time),
              position: s.direction === 'long' ? 'belowBar' : 'aboveBar',
              color: s.strategyId === 'vwap_orb' ? '#4F46E5' : s.direction === 'long' ? '#008B68' : '#C94126',
              shape: s.direction === 'long' ? 'arrowUp' : 'arrowDown',
              text: s.strategyId === 'vwap_orb' ? 'ORB' : s.strategyId === 'order_blocks' ? 'OB' : 'SN',
              size: 1,
            });
          }
        }
      }
    }

    try {
      const markers: SeriesMarker<Time>[] = Array.from(markerByTime.values())
        .map((entry) => entry.marker)
        .filter((m) => seenTime.has(Number(m.time)))
        .sort((a, b) => Number(a.time) - Number(b.time));
      markersPluginRef.current?.setMarkers(markers);
    } catch {
      markersPluginRef.current?.setMarkers([]);
    }

    // Only fit the visible window when the instrument, timeframe, or range actually changes.
    // Force setAutoScale(true) both immediately AND on next frame so switching Option (₹200) -> Spot (₹25,000)
    // can NEVER leave candles stranded off-screen!
    const viewportKey = `${symbol}:${timeframe}:${range}:${selectedInstrument.mode}:${selectedInstrument.strike}:${selectedInstrument.type}`;
    if (
      cleanBars.length > 0 &&
      !focusedSignal &&
      !focusedTrade &&
      lastViewportKeyRef.current !== viewportKey
    ) {
      lastViewportKeyRef.current = viewportKey;
      const unlockAndFit = () => {
        if (chartRef.current !== chart) return;
        chart.priceScale('right').setAutoScale(true);
        cs.priceScale().setAutoScale(true);
        chart.priceScale('right').applyOptions({
          autoScale: true,
          scaleMargins: { top: 0.1, bottom: 0.18 },
        });
        chart.priceScale('volume').applyOptions({
          autoScale: true,
          visible: false,
          scaleMargins: { top: 0.78, bottom: 0 },
        });
        chart.timeScale().setVisibleLogicalRange({
          from: Math.max(0, cleanBars.length - 105),
          to: cleanBars.length + 8,
        });
        drawOverlays();
      };
      unlockAndFit();
      requestAnimationFrame(unlockAndFit);
    } else {
      requestAnimationFrame(drawOverlays);
    }
  }, [
    activeCandles,
    activeEma20,
    activeEma50,
    activeVwap,
    signals,
    enabledStrategies,
    optionPatterns,
    optionTraps,
    spotPatterns,
    spotTraps,
    showPatternsOnChart,
    showTraps,
    overlays,
    plainMode,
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
    if (!plainMode && showSnipperOptionMark && trackedSnipper && Number.isFinite(trackedSnipper.sniper) && trackedSnipper.sniper > 0) {
      snipperPriceLineRef.current = series.createPriceLine({
        price: trackedSnipper.sniper,
        color: '#4F46E5',
        lineWidth: 2,
        lineStyle: LineStyle.Solid,
        axisLabelVisible: true,
        title: `${snipperDateTag} SNIPPER`,
      });
      if (squareLevels && selectedInstrument.type === trackedSnipper.potential) {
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
  }, [chartMode, plainMode, showSnipperOptionMark, trackedSnipper?.sniper, trackedSnipper?.potential, squareLevels?.target1, squareLevels?.target2, squareLevels?.stop1, squareLevels?.stop2, snipperDateTag, selectedInstrument.type]);

  useEffect(() => {
    if (chartMode === 'engine') requestAnimationFrame(drawOverlays);
  }, [highlightedDayKey, overlays, plainMode, activeDailyLevels, focusedSignal, focusedTrade, chartMode, showMsr, drawings, selectedDrawingId, draftStart, draftCursor, draftCurvePoints, drawColor, fundflowLines, showFrvp, showSvp, showOrb, openingRange, showSnipperLines, sessionProfiles, fvgZones, frvpRange]);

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
    chartRef.current.priceScale('right').setAutoScale(true);
    candleSeriesRef.current?.priceScale().setAutoScale(true);
    chartRef.current.priceScale('right').applyOptions({
      autoScale: true,
      scaleMargins: { top: 0.1, bottom: 0.18 },
    });
    chartRef.current.priceScale('volume').applyOptions({
      autoScale: true,
      visible: false,
      scaleMargins: { top: 0.78, bottom: 0 },
    });
    if (selectedInstrument.mode === 'spot') {
      lastViewportKeyRef.current = `${symbol}:${timeframe}:${range}:spot:${chain.atmStrike}:CE`;
    } else {
      lastViewportKeyRef.current = '';
    }
    chartRef.current.timeScale().setVisibleLogicalRange({
      from: Math.max(0, startIdx - 18),
      to: Math.min(spotCandles.length + 6, endIdx + 18),
    });
    requestAnimationFrame(drawOverlays);
  }, [focusedSignal, focusedTrade, chartMode, spotCandles.length, chain.atmStrike, symbol, timeframe, range, selectedInstrument.mode]);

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
      const created: ManualDrawing = { id: `dr-${Date.now()}`, tool: 'hline', p1: pt, color: drawColor };
      persistDrawings([...drawings, created]);
      setSelectedDrawingId(created.id);
      setActiveTool('cursor');
      return;
    }

    if (activeTool === 'text') {
      const created: ManualDrawing = { id: `dr-${Date.now()}`, tool: 'text', p1: pt, color: drawColor, text: 'Note' };
      persistDrawings([...drawings, created]);
      setSelectedDrawingId(created.id);
      setActiveTool('cursor');
      return;
    }

    if (activeTool === 'curve') {
      setDraftCurvePoints((prev) => [...prev, pt]);
      setDraftCursor(pt);
      return;
    }

    if (!draftStart) {
      setDraftStart(pt);
      setDraftCursor(pt);
    } else {
      const created: ManualDrawing = { id: `dr-${Date.now()}`, tool: activeTool, p1: draftStart, p2: pt, color: drawColor };
      persistDrawings([...drawings, created]);
      setSelectedDrawingId(created.id);
      setDraftStart(null);
      setDraftCursor(null);
      setActiveTool('cursor');
    }
  };

  const handleDrawMove = (e: React.MouseEvent<HTMLDivElement>) => {
    if (activeTool === 'curve' && draftCurvePoints.length > 0) {
      const pt = getPointFromEvent(e);
      if (pt) setDraftCursor(pt);
      return;
    }
    if (!draftStart || activeTool === 'cursor' || activeTool === 'hline' || activeTool === 'text') return;
    const pt = getPointFromEvent(e);
    if (pt) setDraftCursor(pt);
  };

  // Hit-test existing drawings + support click-and-move dragging (body move or p1/p2 endpoint resize)
  const hitTestDrawing = (
    x: number,
    y: number
  ): { drawing: ManualDrawing; mode: 'move' | 'p1' | 'p2' } | null => {
    const chart = chartRef.current;
    const series = candleSeriesRef.current;
    if (!chart || !series || drawings.length === 0) return null;

    const distToSeg = (px: number, py: number, x1: number, y1: number, x2: number, y2: number) => {
      const dx = x2 - x1;
      const dy = y2 - y1;
      const lenSq = dx * dx + dy * dy;
      if (lenSq === 0) return Math.hypot(px - x1, py - y1);
      const t = Math.max(0, Math.min(1, ((px - x1) * dx + (py - y1) * dy) / lenSq));
      return Math.hypot(px - (x1 + t * dx), py - (y1 + t * dy));
    };

    for (let i = drawings.length - 1; i >= 0; i--) {
      const d = drawings[i];
      if (d.tool === 'hline') {
        const y1 = series.priceToCoordinate(d.p1.price);
        if (y1 !== null && Math.abs(y - y1) <= 9) {
          return { drawing: d, mode: 'move' };
        }
      } else if (d.tool === 'text') {
        const tx = timeToX(chart, d.p1.time);
        const ty = series.priceToCoordinate(d.p1.price);
        if (tx !== null && ty !== null && x >= tx - 10 && x <= tx + 140 && y >= ty - 24 && y <= ty + 12) {
          return { drawing: d, mode: 'move' };
        }
      } else if (d.tool === 'curve') {
        const pts = d.points && d.points.length > 0 ? d.points : d.p2 ? [d.p1, d.p2] : [d.p1];
        for (let k = 0; k < pts.length - 1; k++) {
          const x1 = timeToX(chart, pts[k].time);
          const y1 = series.priceToCoordinate(pts[k].price);
          const x2 = timeToX(chart, pts[k + 1].time);
          const y2 = series.priceToCoordinate(pts[k + 1].price);
          if (x1 !== null && y1 !== null && x2 !== null && y2 !== null && distToSeg(x, y, x1, y1, x2, y2) <= 10) {
            return { drawing: d, mode: 'move' };
          }
        }
      } else if (d.p2) {
        const x1 = timeToX(chart, d.p1.time);
        const y1 = series.priceToCoordinate(d.p1.price);
        const x2 = timeToX(chart, d.p2.time);
        const y2 = series.priceToCoordinate(d.p2.price);
        if (x1 === null || y1 === null || x2 === null || y2 === null) continue;
        if (Math.hypot(x - x1, y - y1) <= 11) return { drawing: d, mode: 'p1' };
        if (Math.hypot(x - x2, y - y2) <= 11) return { drawing: d, mode: 'p2' };
        if (d.tool === 'trendline') {
          if (distToSeg(x, y, x1, y1, x2, y2) <= 9) return { drawing: d, mode: 'move' };
        } else if (d.tool === 'frvp') {
          const minX = Math.min(x1, x2) - 6;
          const maxX = Math.max(x1, x2) + 6;
          if (Math.abs(x - x1) <= 8) return { drawing: d, mode: 'p1' };
          if (Math.abs(x - x2) <= 8) return { drawing: d, mode: 'p2' };
          if (x >= minX && x <= maxX) return { drawing: d, mode: 'move' };
        } else {
          const minX = Math.min(x1, x2) - 4;
          const maxX = Math.max(x1, x2) + 4;
          const minY = Math.min(y1, y2) - 4;
          const maxY = Math.max(y1, y2) + 4;
          if (x >= minX && x <= maxX && y >= minY && y <= maxY) {
            return { drawing: d, mode: 'move' };
          }
        }
      }
    }
    return null;
  };

  const handleSelectDrawingAtPoint = (e: React.MouseEvent<HTMLDivElement>) => {
    if (activeTool !== 'cursor' || frvpPicking || isDraggingDrawing) return;
    const rect = e.currentTarget.getBoundingClientRect();
    const hit = hitTestDrawing(e.clientX - rect.left, e.clientY - rect.top);
    setSelectedDrawingId(hit ? hit.drawing.id : null);
  };

  const handleChartPointerDownCapture = (e: React.MouseEvent<HTMLDivElement>) => {
    if (activeTool !== 'cursor' || frvpPicking || drawings.length === 0 || e.button !== 0) return;
    const chart = chartRef.current;
    const series = candleSeriesRef.current;
    if (!chart || !series) return;
    const rect = e.currentTarget.getBoundingClientRect();
    const x = e.clientX - rect.left;
    const y = e.clientY - rect.top;
    const hit = hitTestDrawing(x, y);
    if (!hit) return;
    const pt = getPointFromEvent(e);
    if (!pt) return;

    e.stopPropagation();
    setSelectedDrawingId(hit.drawing.id);
    dragStateRef.current = {
      id: hit.drawing.id,
      mode: hit.mode,
      startTime: pt.time,
      startPrice: pt.price,
      startX: e.clientX,
      startY: e.clientY,
      original: JSON.parse(JSON.stringify(hit.drawing)) as ManualDrawing,
      snapshot: JSON.parse(JSON.stringify(drawingsRef.current)) as ManualDrawing[],
      moved: false,
    };
    setIsDraggingDrawing(true);
    chart.applyOptions({ handleScroll: { pressedMouseMove: false } });
  };

  useEffect(() => {
    if (!isDraggingDrawing) return;
    const onMove = (e: MouseEvent) => {
      const ds = dragStateRef.current;
      const chart = chartRef.current;
      const series = candleSeriesRef.current;
      const host = chartContainerRef.current;
      if (!ds || !chart || !series || !host || activeCandles.length === 0) return;
      if (Math.hypot(e.clientX - ds.startX, e.clientY - ds.startY) < 2 && !ds.moved) return;
      ds.moved = true;

      const rect = host.getBoundingClientRect();
      const price = series.coordinateToPrice(e.clientY - rect.top);
      const logical = chart.timeScale().coordinateToLogical(e.clientX - rect.left);
      if (price === null || !Number.isFinite(price)) return;
      let curTime = ds.startTime;
      if (logical !== null && Number.isFinite(logical)) {
        const idx = Math.max(0, Math.min(activeCandles.length - 1, Math.round(logical)));
        curTime = activeCandles[idx].time;
      }

      const dPrice = Number((price - ds.startPrice).toFixed(2));
      const dTime = curTime - ds.startTime;
      const orig = ds.original;

      const updated: ManualDrawing =
        ds.mode === 'p1'
          ? { ...orig, p1: { time: curTime, price: Number(price.toFixed(2)) } }
          : ds.mode === 'p2' && orig.p2
          ? { ...orig, p2: { time: curTime, price: Number(price.toFixed(2)) } }
          : {
              ...orig,
              p1: { time: orig.p1.time + dTime, price: Number((orig.p1.price + dPrice).toFixed(2)) },
              p2: orig.p2
                ? { time: orig.p2.time + dTime, price: Number((orig.p2.price + dPrice).toFixed(2)) }
                : undefined,
              points: orig.points
                ? orig.points.map((p) => ({
                    time: p.time + dTime,
                    price: Number((p.price + dPrice).toFixed(2)),
                  }))
                : undefined,
            };

      saveDrawingsToStorage(drawingsRef.current.map((d) => (d.id === ds.id ? updated : d)));
    };

    const onUp = () => {
      const ds = dragStateRef.current;
      dragStateRef.current = null;
      setIsDraggingDrawing(false);
      chartRef.current?.applyOptions({ handleScroll: { pressedMouseMove: true } });
      if (ds && ds.moved) {
        undoStackRef.current = [...undoStackRef.current.slice(-49), ds.snapshot];
        redoStackRef.current = [];
        setHistoryTick((t) => t + 1);
      }
    };

    window.addEventListener('mousemove', onMove);
    window.addEventListener('mouseup', onUp);
    return () => {
      window.removeEventListener('mousemove', onMove);
      window.removeEventListener('mouseup', onUp);
    };
  }, [isDraggingDrawing, activeCandles]);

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
    chartRef.current.priceScale('right').setAutoScale(true);
    candleSeriesRef.current?.priceScale().setAutoScale(true);
    chartRef.current.priceScale('right').applyOptions({
      autoScale: true,
      scaleMargins: { top: 0.1, bottom: 0.18 },
    });
    chartRef.current.priceScale('volume').applyOptions({
      autoScale: true,
      visible: false,
      scaleMargins: { top: 0.78, bottom: 0 },
    });
    if (selectedInstrument.mode === 'spot') {
      lastViewportKeyRef.current = `${symbol}:${timeframe}:${range}:spot:${chain.atmStrike}:CE`;
    } else {
      lastViewportKeyRef.current = '';
    }
    chartRef.current.timeScale().setVisibleLogicalRange({
      from: Math.max(0, barIndex - 26),
      to: Math.min(spotCandles.length + 6, barIndex + 18),
    });
    requestAnimationFrame(drawOverlays);
  };

  const atmInsertIndex = chainInsights.visibleRows.findIndex((r) => r.strike > spotPrice);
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

  const handleSelectOptionStrike = useCallback(
    (strike: number, type: 'CE' | 'PE') => {
      setSelectedInstrument({ mode: 'option', strike, type });
      setActivePane(1);
      setChartMode('engine');
      lastViewportKeyRef.current = '';
      window.setTimeout(() => {
        const c = chartContainerRef.current;
        if (chartRef.current && c && c.clientWidth > 0 && c.clientHeight > 0) {
          chartRef.current.applyOptions({ width: c.clientWidth, height: c.clientHeight });
        }
        requestAnimationFrame(drawOverlays);
      }, 90);
    },
    []
  );

  const handleScreenshot = () => {
    const chartCanvas = chartContainerRef.current?.querySelector('canvas');
    const overlayCanvas = overlayCanvasRef.current;
    if (!chartCanvas) return;
    try {
      const merged = document.createElement('canvas');
      merged.width = chartCanvas.width;
      merged.height = chartCanvas.height;
      const ctx = merged.getContext('2d');
      if (!ctx) return;
      ctx.fillStyle = '#FFFFFF';
      ctx.fillRect(0, 0, merged.width, merged.height);
      ctx.drawImage(chartCanvas, 0, 0);
      if (overlayCanvas) ctx.drawImage(overlayCanvas, 0, 0, merged.width, merged.height);
      const a = document.createElement('a');
      a.href = merged.toDataURL('image/png');
      a.download = `${symbol}-${timeframe}-${new Date().toISOString().slice(0, 10)}.png`;
      a.click();
    } catch {
      // ignore export failure
    }
  };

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
                      { label: 'Opening Range (ORH / ORL)', checked: showOrb, toggle: () => setShowOrb((v) => !v) },
                      { label: 'SNIPPER H2/H1/L2/L1', checked: showSnipperLines, toggle: () => setShowSnipperLines((v) => !v) },
                      { label: 'Max Pain / S / R', checked: showMsr, toggle: () => setShowMsr((v) => !v) },
                      { label: 'CE/PE Pattern Signals', checked: showPatternsOnChart, toggle: () => setShowPatternsOnChart((v) => !v) },
                      { label: 'Liquidity Traps (B/S)', checked: showTraps, toggle: () => setShowTraps((v) => !v) },
                      { label: 'Fair Value Gaps (FVG)', checked: overlays.fvg, toggle: () => onToggleOverlay('fvg') },
                      { label: 'Trend Order Blocks', checked: overlays.orderBlocks, toggle: () => onToggleOverlay('orderBlocks') },
                      { label: 'Fixed Range Vol Profile (FRVP)', checked: showFrvp, toggle: () => setShowFrvp((v) => !v) },
                      { label: 'Session Range Vol Profile (SVP)', checked: showSvp, toggle: () => setShowSvp((v) => !v) },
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

              {/* Quick Indicator Pills (reference layout): SNIPPER, FVG, Traps, FRVP, Anchor, SVP, Fund Flow, News */}
              <div className="hidden lg:flex items-center gap-1 overflow-x-auto no-scrollbar">
                <button
                  type="button"
                  onClick={() => setShowSnipperLines((v) => !v)}
                  title="Toggle SNIPPER H2 / H1 / Pivot / L2 / L1 lines"
                  className={`px-2 py-1 text-[11px] font-semibold rounded border cursor-pointer whitespace-nowrap ${
                    showSnipperLines
                      ? 'bg-[#EEF2FF] text-[#4338CA] border-[#C7D2FE]'
                      : 'text-[#667085] border-transparent hover:bg-[#F3F4F6]'
                  }`}
                >
                  SNIPPER
                </button>
                <button
                  type="button"
                  onClick={() => onToggleOverlay('fvg')}
                  title="Toggle Fair Value Gap (FVG) zones"
                  className={`px-2 py-1 text-[11px] font-semibold rounded cursor-pointer whitespace-nowrap ${
                    overlays.fvg ? 'bg-[#ECFDF5] text-[#047857]' : 'text-[#667085] hover:bg-[#F3F4F6]'
                  }`}
                >
                  FVG
                </button>
                <button
                  type="button"
                  onClick={() => setShowTraps((v) => !v)}
                  title="Toggle Bull/Bear Liquidity Trap markers"
                  className={`inline-flex items-center gap-1 px-2 py-1 text-[11px] font-semibold rounded border cursor-pointer whitespace-nowrap ${
                    showTraps
                      ? 'bg-[#FEF2F0] text-[#B91C1C] border-[#FECACA]'
                      : 'text-[#667085] border-transparent hover:bg-[#F3F4F6]'
                  }`}
                >
                  <span>Traps</span>
                  {activeTraps.length > 0 && (
                    <span className="font-mono text-[10px]">{activeTraps.length}</span>
                  )}
                </button>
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
                    className={`px-1.5 py-1 text-[10px] font-semibold rounded border cursor-pointer whitespace-nowrap inline-flex items-center gap-0.5 ${
                      frvpPicking
                        ? 'bg-[#4F46E5] text-white border-[#4F46E5]'
                        : frvpRange
                        ? 'bg-[#EEF2FF] text-[#4338CA] border-[#A5B4FC]'
                        : 'text-[#667085] border-[#ECEDF0] hover:bg-[#F3F4F6]'
                    }`}
                  >
                    <Crosshair className="w-2.5 h-2.5" />
                    {frvpPicking
                      ? frvpAnchorStart === null
                        ? 'Start'
                        : 'End'
                      : frvpRange
                      ? 'Clear'
                      : 'Anchor'}
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => setShowSvp((v) => !v)}
                  title="Toggle Session Range Volume Profile (SVP — per trading day POC, VAH, VAL)"
                  className={`px-2 py-1 text-[11px] font-semibold rounded cursor-pointer whitespace-nowrap ${
                    showSvp ? 'bg-[#CCFBF1] text-[#0F766E]' : 'text-[#667085] hover:bg-[#F3F4F6]'
                  }`}
                >
                  SVP
                </button>
                <button
                  type="button"
                  onClick={() => setShowOrb((v) => !v)}
                  title="Toggle Opening Range High/Low (09:15–09:45 ORB)"
                  className={`px-2 py-1 text-[11px] font-semibold rounded cursor-pointer whitespace-nowrap ${
                    showOrb ? 'bg-[#E0F2FE] text-[#0369A1]' : 'text-[#667085] hover:bg-[#F3F4F6]'
                  }`}
                >
                  ORB
                </button>
                {/* One-Click Fundflow Dropdown -> opens 3-chart layout (Index TOP + CE & PE BOTTOM) */}
                <div className="relative" ref={fundflowMenuRef}>
                  <button
                    type="button"
                    onClick={() => setFundflowMenuOpen((v) => !v)}
                    title="Select an index to open its 3-chart Fundflow layout (Index top, CE & PE bottom)"
                    className={`inline-flex items-center gap-1 px-2 py-1 text-[11px] font-semibold rounded border cursor-pointer whitespace-nowrap ${
                      gridLayout === '3ff'
                        ? 'bg-[#4338CA] text-white border-[#4338CA]'
                        : 'bg-[#EEF2FF] text-[#4338CA] border-[#C7D2FE] hover:border-[#6366F1]'
                    }`}
                  >
                    <Layers className="w-3 h-3" />
                    <span>Fundflow</span>
                    {recentFundflowStrike ? <span className="font-mono text-[10px]">{recentFundflowStrike}</span> : null}
                    <ChevronDown className="w-3 h-3 opacity-80" />
                  </button>
                  {fundflowMenuOpen && (
                    <div className="absolute left-0 top-8 w-56 bg-white border border-[#ECEDF0] rounded-xl shadow-xl z-[90] p-1.5 space-y-0.5 text-xs">
                      <div className="px-2 py-1 text-[10px] font-semibold uppercase tracking-wide text-[#7C7E8C]">
                        Fundflow 3-Chart View
                      </div>
                      <div className="px-2 pb-1 text-[10px] text-[#98A2B3]">
                        Index on top · CE & PE below
                      </div>
                      {OPTION_SYMBOL_IDS.map((idxSym) => {
                        const rec = [...snipperRecords]
                          .filter((r) => r.symbol === idxSym)
                          .sort((a, b) => a.date.localeCompare(b.date))
                          .at(-1);
                        const isCurrent = gridLayout === '3ff' && symbol === idxSym;
                        return (
                          <button
                            key={idxSym}
                            type="button"
                            onClick={() => openFundflowThreeChart(idxSym)}
                            className={`w-full text-left px-2.5 py-2 rounded-lg flex items-center justify-between cursor-pointer ${
                              isCurrent
                                ? 'bg-[#EEF2FF] text-[#4338CA] font-semibold'
                                : 'text-[#1E2233] hover:bg-[#F8F9FB]'
                            }`}
                          >
                            <span>{SYMBOL_CATALOG[idxSym].shortName}</span>
                            <span className="font-mono text-[10px] text-[#667085]">
                              {rec ? `FF ${rec.fundFlow}` : 'ATM'}
                            </span>
                          </button>
                        );
                      })}
                      <div className="border-t border-[#F0F1F4] my-1 pt-1">
                        <button
                          type="button"
                          onClick={() => {
                            setFundflowMenuOpen(false);
                            onNavigateTab('snipper');
                          }}
                          className="w-full text-left px-2.5 py-1.5 rounded-lg text-[11px] font-medium text-[#4338CA] hover:bg-[#F8F9FB] cursor-pointer"
                        >
                          Open SNIPPER Levels Page →
                        </button>
                      </div>
                    </div>
                  )}
                </div>
                <button
                  type="button"
                  onClick={() => onNavigateTab('news')}
                  title="Open Market News & Sentiment Confirmation"
                  className={`hidden 2xl:inline-flex items-center gap-1 px-2 py-1 text-[11px] font-semibold rounded border cursor-pointer whitespace-nowrap shrink-0 ${
                    !newsBadge
                      ? 'bg-[#F8F9FB] text-[#475467] border-[#E4E7EC]'
                      : newsBadge.score >= 20
                      ? 'bg-[#EBFCF7] text-[#008B68] border-[#A7F3D0]'
                      : newsBadge.score <= -20
                      ? 'bg-[#FEF2F0] text-[#B91C1C] border-[#FECACA]'
                      : 'bg-[#F8F9FB] text-[#475467] border-[#E4E7EC]'
                  }`}
                >
                  <Newspaper className="w-3 h-3" />
                  <span>
                    {!newsBadge
                      ? 'News'
                      : newsBadge.score >= 20
                      ? 'Bull'
                      : newsBadge.score <= -20
                      ? 'Bear'
                      : 'News'}
                  </span>
                </button>
                <button
                  type="button"
                  onClick={() => setShowRsi((v) => !v)}
                  title="Toggle RSI (14) Momentum Pane"
                  className={`flex items-center gap-1 px-1.5 py-1 text-[11px] font-semibold rounded cursor-pointer whitespace-nowrap shrink-0 ${
                    showRsi ? 'bg-[#EEF2FF] text-[#4338CA]' : 'text-[#667085] hover:bg-[#F3F4F6]'
                  }`}
                >
                  <Activity className="w-3 h-3" />
                  <span className="hidden xl:inline">RSI</span>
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

              {/* Plain Chart Mode (Eye button) — hides all indicators, lines & markers in one click */}
              <button
                type="button"
                onClick={() => {
                  setPlainMode((v) => !v);
                  window.setTimeout(() => requestAnimationFrame(drawOverlays), 60);
                }}
                title={plainMode ? 'Restore all indicators & markings' : 'Plain candlestick mode (hide all indicators)'}
                aria-label={plainMode ? 'Show indicators' : 'Plain candlestick mode'}
                className={`flex items-center gap-1 px-2 py-1 text-[11px] font-semibold rounded border cursor-pointer whitespace-nowrap shrink-0 transition-colors ${
                  plainMode
                    ? 'bg-[#1E2233] text-white border-[#1E2233]'
                    : 'bg-white text-[#44475B] border-[#D0D5DD] hover:border-[#00B386] hover:text-[#008B68]'
                }`}
              >
                {plainMode ? <EyeOff className="w-3.5 h-3.5" /> : <Eye className="w-3.5 h-3.5" />}
                <span className="hidden sm:inline">Plain</span>
              </button>

              {/* Multi-Chart Layout Dropdown (6 Presets + Right Panel Width) */}
              <div className="relative" ref={layoutMenuRef}>
                <button
                  type="button"
                  onClick={() => setLayoutMenuOpen((v) => !v)}
                  className="flex items-center gap-1.5 px-2.5 py-1 text-[11px] font-semibold text-[#1E2233] bg-[#F8F9FB] border border-[#D0D5DD] hover:border-[#00B386] rounded-md cursor-pointer whitespace-nowrap shrink-0"
                  title="Choose multi-chart layout & panel width"
                >
                  {gridLayout === '2h' ? (
                    <Columns2 className="w-3.5 h-3.5 text-[#008B68]" />
                  ) : gridLayout === '2v' ? (
                    <Rows2 className="w-3.5 h-3.5 text-[#008B68]" />
                  ) : gridLayout === '3c' ? (
                    <Columns3 className="w-3.5 h-3.5 text-[#008B68]" />
                  ) : (
                    <LayoutGrid className="w-3.5 h-3.5 text-[#008B68]" />
                  )}
                  <span>
                    {gridLayout === '1'
                      ? '1 Chart'
                      : gridLayout === '2h'
                      ? '2 Side'
                      : gridLayout === '2v'
                      ? '2 Stack'
                      : gridLayout === '3'
                      ? '3 (1+2)'
                      : gridLayout === '3c'
                      ? '3 Cols'
                      : gridLayout === '3ff'
                      ? 'Fundflow 3'
                      : '4 Grid'}
                  </span>
                  <ChevronDown className="w-3 h-3 text-[#667085]" />
                </button>

                {layoutMenuOpen && (
                  <div className="absolute right-0 top-8 w-56 bg-white border border-[#ECEDF0] rounded-xl shadow-xl z-[80] p-1.5 space-y-1 text-xs">
                    <div className="px-2 py-1 text-[10px] font-semibold uppercase tracking-wide text-[#7C7E8C]">
                      Charts on screen (independent)
                    </div>
                    {([
                      { id: '1' as const, label: '1 Chart (Single)', desc: 'Full canvas' },
                      { id: '2h' as const, label: '2 Side-by-Side', desc: 'Left | Right' },
                      { id: '2v' as const, label: '2 Stacked', desc: 'Top / Bottom' },
                      { id: '3' as const, label: '3 Charts (1+2)', desc: 'Main + 2 right' },
                      { id: '3c' as const, label: '3 Columns', desc: 'Equal split' },
                      { id: '3ff' as const, label: 'Fundflow 3 (Top + CE/PE)', desc: 'Index top, options below' },
                      { id: '4' as const, label: '4 Charts Grid', desc: '2 × 2 matrix' },
                    ]).map((opt) => (
                      <button
                        key={opt.id}
                        type="button"
                        onClick={() => {
                          setGridLayout(opt.id);
                          setActivePane(1);
                          setLayoutMenuOpen(false);
                          window.setTimeout(() => {
                            const c = chartContainerRef.current;
                            if (chartRef.current && c && c.clientWidth > 0 && c.clientHeight > 0) {
                              chartRef.current.applyOptions({ width: c.clientWidth, height: c.clientHeight });
                            }
                            requestAnimationFrame(drawOverlays);
                          }, 80);
                        }}
                        className={`w-full text-left px-2.5 py-1.5 rounded-lg flex items-center justify-between cursor-pointer ${
                          gridLayout === opt.id
                            ? 'bg-[#EBFCF7] text-[#008B68] font-semibold'
                            : 'text-[#344054] hover:bg-[#F8F9FB]'
                        }`}
                      >
                        <div>
                          <div>{opt.label}</div>
                          <div className="text-[10px] font-normal text-[#7C7E8C]">{opt.desc}</div>
                        </div>
                        {gridLayout === opt.id && <span className="w-1.5 h-1.5 rounded-full bg-[#008B68]" />}
                      </button>
                    ))}
                    {!fullscreen && (
                      <>
                        <div className="border-t border-[#ECEDF0] my-1" />
                        <div className="px-2 py-1 text-[10px] font-semibold uppercase tracking-wide text-[#7C7E8C]">
                          Right panel width
                        </div>
                        {([
                          { id: 'standard' as const, label: 'Standard' },
                          { id: 'split' as const, label: 'Wide Split' },
                          { id: 'wide' as const, label: 'Hide Panel' },
                        ]).map((opt) => (
                          <button
                            key={opt.id}
                            type="button"
                            onClick={() => {
                              applyLayout(opt.id);
                              setLayoutMenuOpen(false);
                            }}
                            className={`w-full text-left px-2.5 py-1.5 rounded-lg flex items-center justify-between cursor-pointer ${
                              layoutMode === opt.id
                                ? 'bg-[#EEF2FF] text-[#4338CA] font-semibold'
                                : 'text-[#344054] hover:bg-[#F8F9FB]'
                            }`}
                          >
                            <span>{opt.label}</span>
                            {layoutMode === opt.id && <span className="w-1.5 h-1.5 rounded-full bg-[#4338CA]" />}
                          </button>
                        ))}
                      </>
                    )}
                  </div>
                )}
              </div>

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
              {chartMode === 'engine' && (
                <button
                  type="button"
                  onClick={handleScreenshot}
                  title="Save chart PNG snapshot"
                  aria-label="Save chart snapshot"
                  className="p-1.5 text-[#7C7E8C] hover:text-[#1E2233] rounded hover:bg-[#F3F4F6] cursor-pointer"
                >
                  <Camera className="w-3.5 h-3.5" />
                </button>
              )}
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
                  chartRef.current?.priceScale('right').setAutoScale(true);
                  candleSeriesRef.current?.priceScale().setAutoScale(true);
                  chartRef.current?.priceScale('right').applyOptions({
                    autoScale: true,
                    scaleMargins: { top: 0.1, bottom: 0.18 },
                  });
                  chartRef.current?.priceScale('volume').applyOptions({
                    autoScale: true,
                    visible: false,
                    scaleMargins: { top: 0.78, bottom: 0 },
                  });
                  chartRef.current?.timeScale().fitContent();
                  requestAnimationFrame(drawOverlays);
                }}
                title="Auto-scale price & reset zoom (0 / Home)"
                aria-label="Fit chart"
                className="px-1.5 py-1 text-[10px] font-semibold text-[#44475B] hover:text-[#008B68] rounded hover:bg-[#F3F4F6] cursor-pointer"
              >
                Fit
              </button>
              <div className="relative">
                <button
                  type="button"
                  onClick={() => setShortcutsOpen((v) => !v)}
                  title="Keyboard shortcuts (?)"
                  aria-label="Keyboard shortcuts"
                  className={`p-1.5 rounded cursor-pointer ${
                    shortcutsOpen
                      ? 'bg-[#EEF2FF] text-[#4338CA]'
                      : 'text-[#7C7E8C] hover:text-[#1E2233] hover:bg-[#F3F4F6]'
                  }`}
                >
                  <Keyboard className="w-3.5 h-3.5" />
                </button>
                {shortcutsOpen && (
                  <div className="absolute right-0 top-8 w-64 bg-white border border-[#ECEDF0] rounded-xl shadow-xl z-[95] p-3 text-[11px] space-y-2">
                    <div className="flex items-center justify-between">
                      <span className="font-semibold text-[#1E2233]">Terminal Shortcuts</span>
                      <button
                        type="button"
                        onClick={() => setShortcutsOpen(false)}
                        className="text-[#7C7E8C] hover:text-[#1E2233] cursor-pointer"
                      >
                        <X className="w-3.5 h-3.5" />
                      </button>
                    </div>
                    <div className="grid grid-cols-2 gap-x-3 gap-y-1.5 text-[#475467]">
                      {[
                        ['1 / 2 / 3 / 4', '5m / 15m / 1h / 1d'],
                        ['F', 'Full Screen'],
                        ['P', 'Plain Chart'],
                        ['S', 'Session VP (SVP)'],
                        ['R', 'RSI (14) Pane'],
                        ['T', 'Liquidity Traps'],
                        ['O', 'ORB Range'],
                        ['V', 'FVG Zones'],
                        ['0 / Home', 'Auto-Scale & Fit'],
                        ['Ctrl+Z / Y', 'Undo / Redo'],
                        ['Delete', 'Remove Drawing'],
                        ['Esc', 'Cancel / Exit'],
                      ].map(([key, label]) => (
                        <div key={key} className="contents">
                          <span className="font-mono font-semibold text-[#1E2233]">{key}</span>
                          <span className="text-right text-[#667085]">{label}</span>
                        </div>
                      ))}
                    </div>
                  </div>
                )}
              </div>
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
                title={fullscreen ? 'Exit Full Screen (F or Esc)' : 'Full Screen Hide All (Press F)'}
                aria-label={fullscreen ? 'Exit Full Screen' : 'Full Screen Hide All'}
                className={`flex items-center gap-1 px-2 py-1 text-[11px] font-semibold rounded border cursor-pointer whitespace-nowrap shrink-0 ${
                  fullscreen
                    ? 'bg-[#1E2233] text-white border-[#1E2233]'
                    : 'text-[#1E2233] border-[#ECEDF0] hover:bg-[#F3F4F6]'
                }`}
              >
                {fullscreen ? <Minimize2 className="w-3.5 h-3.5" /> : <Maximize2 className="w-3.5 h-3.5" />}
                <span>{fullscreen ? 'Exit' : 'Full (F)'}</span>
              </button>
            </div>
          </div>

          {/* Chart Body with Left Manual Drawing Toolbar + Optional 1-4 Multi-Chart Grid */}
          <div className="flex-1 flex min-h-0 bg-white">
            {/* Sleek Groww/TradingView Vertical Manual Drawing Tools — hidden in Fullscreen Hide-All mode */}
            {chartMode === 'engine' && !fullscreen && (
              <div className="w-[38px] shrink-0 border-r border-[#ECEDF0] bg-white flex flex-col items-center py-2 gap-1 z-20">
                {[
                  { id: 'cursor' as const, title: 'Select / Move / Pan (drag any drawing to move)', Icon: MousePointer2 },
                  { id: 'trendline' as const, title: 'Trendline (click 2 points)', Icon: Slash },
                  { id: 'curve' as const, title: 'Multipoint Curve (click points, double-click/Enter to finish)', Icon: Spline },
                  { id: 'hline' as const, title: 'Horizontal Line (click price)', Icon: Minus },
                  { id: 'rect' as const, title: 'Zone Rectangle (click 2 corners)', Icon: Square },
                  { id: 'frvp' as const, title: 'Manual Fixed Range Volume Profile (click start & end candle)', Icon: BarChart3 },
                  { id: 'measure' as const, title: 'Measure Move (click 2 points)', Icon: Ruler },
                  { id: 'text' as const, title: 'Text Annotation (click chart to add note)', Icon: Type },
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
                        setDraftCurvePoints([]);
                      }}
                      className={`w-7 h-7 rounded-md flex items-center justify-center transition-colors cursor-pointer ${
                        active
                          ? 'bg-[#EBFCF7] text-[#008B68] ring-1 ring-[#00B386]/40'
                          : 'text-[#44475B] hover:bg-[#F3F4F6]'
                      }`}
                    >
                      <Icon className="w-3.5 h-3.5" />
                    </button>
                  );
                })}

                <div className="w-5 border-t border-[#ECEDF0] my-1" />

                {/* Active Drawing Color Swatch */}
                <button
                  type="button"
                  title="Cycle drawing color (or pick color after selecting a drawing)"
                  onClick={() => {
                    const idx = DRAW_COLORS.indexOf(drawColor);
                    const next = DRAW_COLORS[(idx + 1) % DRAW_COLORS.length];
                    setDrawColor(next);
                    if (selectedDrawingId) updateSelectedDrawing({ color: next });
                  }}
                  className="w-6 h-6 rounded-full border-2 border-white shadow ring-1 ring-[#CBD5E1] cursor-pointer"
                  style={{ backgroundColor: selectedDrawing?.color ?? drawColor }}
                />

                <div className="w-5 border-t border-[#ECEDF0] my-1" />

                <button
                  type="button"
                  title="Undo (Ctrl+Z)"
                  aria-label="Undo last drawing action"
                  disabled={!canUndoDrawing}
                  onClick={handleUndoDrawing}
                  className="w-7 h-7 rounded-md flex items-center justify-center text-[#44475B] hover:bg-[#F3F4F6] cursor-pointer disabled:opacity-30 disabled:cursor-not-allowed"
                >
                  <Undo2 className="w-3.5 h-3.5" />
                </button>
                <button
                  type="button"
                  title="Redo (Ctrl+Y)"
                  aria-label="Redo drawing action"
                  disabled={!canRedoDrawing}
                  onClick={handleRedoDrawing}
                  className="w-7 h-7 rounded-md flex items-center justify-center text-[#44475B] hover:bg-[#F3F4F6] cursor-pointer disabled:opacity-30 disabled:cursor-not-allowed"
                >
                  <Redo2 className="w-3.5 h-3.5" />
                </button>
                <button
                  type="button"
                  title={selectedDrawingId ? 'Delete selected drawing' : 'Clear all drawings'}
                  aria-label={selectedDrawingId ? 'Delete selected drawing' : 'Clear all drawings'}
                  disabled={drawings.length === 0}
                  onClick={() => {
                    if (selectedDrawingId) {
                      deleteSelectedDrawing();
                    } else {
                      persistDrawings([]);
                      setDraftStart(null);
                      setDraftCurvePoints([]);
                    }
                  }}
                  className={`w-7 h-7 rounded-md flex items-center justify-center cursor-pointer disabled:opacity-30 disabled:cursor-not-allowed ${
                    selectedDrawingId
                      ? 'bg-[#FEF2F0] text-[#EB5B3C]'
                      : 'text-[#44475B] hover:bg-[#FEF2F0] hover:text-[#EB5B3C]'
                  }`}
                >
                  <Trash2 className="w-3.5 h-3.5" />
                </button>
              </div>
            )}

            {/* Main Chart Grid (6 independent multi-chart layouts) + Synced RSI Sub-Pane */}
            <div
              className={`flex-1 min-w-0 min-h-0 bg-[#D0D5DD] grid gap-px ${
                gridLayout === '1'
                  ? 'grid-cols-1 grid-rows-1'
                  : gridLayout === '2h'
                  ? 'grid-cols-2 grid-rows-1'
                  : gridLayout === '2v'
                  ? 'grid-cols-1 grid-rows-2'
                  : gridLayout === '3'
                  ? 'grid-cols-2 grid-rows-2'
                  : gridLayout === '3c'
                  ? 'grid-cols-3 grid-rows-1'
                  : gridLayout === '3ff'
                  ? 'grid-cols-2 grid-rows-2'
                  : 'grid-cols-2 grid-rows-2'
              }`}
            >
              <div
                onMouseDown={() => setActivePane(1)}
                className={`flex flex-col min-w-0 min-h-0 bg-white ${
                  gridLayout === '3' ? 'row-span-2' : gridLayout === '3ff' ? 'col-span-2' : ''
                } ${chartCount > 1 && activePane === 1 ? 'ring-2 ring-inset ring-[#00B386]' : ''}`}
              >
                <div
                  className={`relative flex-1 min-w-0 min-h-0 bg-white ${isDraggingDrawing ? 'cursor-grabbing' : ''}`}
                  onMouseDownCapture={handleChartPointerDownCapture}
                  onClick={handleSelectDrawingAtPoint}
                >
                  {chartMode === 'engine' ? (
                    <>
                      <div ref={chartContainerRef} className="absolute inset-0 w-full h-full" />
                      <canvas
                        ref={overlayCanvasRef}
                        className="absolute inset-0 w-full h-full pointer-events-none z-10"
                      />

                      {activeCandles.length === 0 && (
                        <div className="absolute inset-0 z-20 flex flex-col items-center justify-center gap-2 bg-white/92 text-xs text-[#667085]">
                          <span>
                            {loading
                              ? `Loading ${activeTitle} candles…`
                              : `No ${timeframe} candles available for ${activeTitle}.`}
                          </span>
                          {!loading && (
                            <button
                              type="button"
                              onClick={onRefresh}
                              className="px-3 py-1 rounded-md border border-[#D0D5DD] bg-white text-[#1E2233] font-semibold hover:border-[#00B386] hover:text-[#008B68] cursor-pointer"
                            >
                              Retry Refresh
                            </button>
                          )}
                        </div>
                      )}

                      {/* Transparent click/move layer while drawing tool or FRVP Anchor is active */}
                      {(activeTool !== 'cursor' || frvpPicking) && (
                        <div
                          onClick={(e) => {
                            e.stopPropagation();
                            handleDrawClick(e);
                          }}
                          onDoubleClick={(e) => {
                            if (activeTool === 'curve') {
                              e.stopPropagation();
                              commitDraftCurve();
                            }
                          }}
                          onMouseMove={handleDrawMove}
                          className="absolute inset-0 z-25 cursor-crosshair"
                          title={
                            frvpPicking
                              ? frvpAnchorStart === null
                                ? 'Click first bar for FRVP range'
                                : 'Click second bar to finish FRVP range'
                              : activeTool === 'curve'
                              ? 'Click points along the curve — double-click or click Finish'
                              : activeTool === 'text'
                              ? 'Click chart to place text note'
                              : draftStart
                              ? 'Click second point to finish drawing'
                              : 'Click chart to place drawing'
                          }
                        />
                      )}

                      {/* Floating Multipoint Curve Commit Bar */}
                      {activeTool === 'curve' && draftCurvePoints.length > 0 && (
                        <div
                          onClick={(e) => e.stopPropagation()}
                          className="absolute top-3 left-1/2 -translate-x-1/2 z-30 flex items-center gap-2 px-3 py-1.5 rounded-xl bg-[#1E2233] text-white text-xs shadow-lg"
                        >
                          <Spline className="w-3.5 h-3.5 text-[#00D09C]" />
                          <span>Curve: {draftCurvePoints.length} pts</span>
                          <button
                            type="button"
                            disabled={draftCurvePoints.length < 2}
                            onClick={commitDraftCurve}
                            className="inline-flex items-center gap-1 px-2 py-0.5 rounded bg-[#00B386] hover:bg-[#009E76] text-white font-semibold cursor-pointer disabled:opacity-40"
                          >
                            <Check className="w-3 h-3" />
                            Finish
                          </button>
                          <button
                            type="button"
                            onClick={() => {
                              setDraftCurvePoints([]);
                              setDraftCursor(null);
                              setActiveTool('cursor');
                            }}
                            className="px-1.5 py-0.5 rounded hover:bg-white/15 text-[#CBD5E1] cursor-pointer"
                          >
                            Cancel
                          </button>
                        </div>
                      )}

                      {/* Floating Selected Drawing Inspector (bottom-left so it never covers OHLC or pattern chips) */}
                      {selectedDrawing && (
                        <div
                          onClick={(e) => e.stopPropagation()}
                          className="absolute bottom-3 left-3 z-30 flex flex-wrap items-center gap-2 px-2.5 py-1.5 rounded-xl bg-white/95 backdrop-blur border border-[#D0D5DD] shadow-lg"
                        >
                          <span className="text-[10px] font-bold uppercase tracking-wide text-[#475467]">
                            {selectedDrawing.tool}
                          </span>
                          <div className="flex items-center gap-1">
                            {DRAW_COLORS.map((c) => (
                              <button
                                key={c}
                                type="button"
                                onClick={() => updateSelectedDrawing({ color: c })}
                                title={`Change color to ${c}`}
                                className={`w-4 h-4 rounded-full cursor-pointer transition-transform ${
                                  selectedDrawing.color === c ? 'ring-2 ring-offset-1 ring-[#1E2233] scale-110' : ''
                                }`}
                                style={{ backgroundColor: c }}
                              />
                            ))}
                          </div>
                          <input
                            type="text"
                            value={selectedDrawing.text ?? ''}
                            onFocus={() => {
                              textEditUndoArmedRef.current = selectedDrawing.id;
                            }}
                            onBlur={() => {
                              textEditUndoArmedRef.current = null;
                            }}
                            onChange={(e) => {
                              const recordOnce = textEditUndoArmedRef.current === selectedDrawing.id;
                              if (recordOnce) textEditUndoArmedRef.current = null;
                              updateSelectedDrawing({ text: e.target.value }, recordOnce);
                            }}
                            placeholder="Add text label..."
                            className="px-2 py-0.5 text-[11px] border border-[#D0D5DD] rounded-md bg-white focus:outline-none focus:border-[#00B386] w-36"
                          />
                          <button
                            type="button"
                            onClick={deleteSelectedDrawing}
                            title="Delete selected drawing (Delete)"
                            className="inline-flex items-center gap-1 px-2 py-0.5 text-[11px] font-semibold text-[#C94126] bg-[#FEF2F0] hover:bg-[#FEE2E2] rounded-md cursor-pointer"
                          >
                            <Trash2 className="w-3 h-3" />
                            Delete
                          </button>
                          <button
                            type="button"
                            onClick={() => setSelectedDrawingId(null)}
                            aria-label="Close drawing editor"
                            className="p-0.5 text-[#667085] hover:text-[#1E2233] cursor-pointer"
                          >
                            <X className="w-3.5 h-3.5" />
                          </button>
                        </div>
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
                        className={`px-2 py-1 rounded text-[10px] font-sans font-bold tracking-wide shadow-xs cursor-pointer ${
                          tradingMode === 'live'
                            ? 'bg-[#C94126] text-white'
                            : 'bg-[#008B68] text-white'
                        }`}
                      >
                        {tradingMode === 'live' ? 'LIVE' : 'PAPER'}
                      </button>

                      {/* Latest Actionable Candle Pattern → CE / PE Strike Quick Action */}
                      {!plainMode && latestActionable && (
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

                      {!plainMode && latestTrap && (
                        <span
                          title={latestTrap.description}
                          className={`px-2 py-1 rounded border text-[10px] font-sans font-bold ${
                            latestTrap.type === 'bear_trap'
                              ? 'bg-[#CCFBF1] border-[#5EEAD4] text-[#0F766E]'
                              : 'bg-[#FEF3C7] border-[#FCD34D] text-[#92400E]'
                          }`}
                        >
                          {latestTrap.shortTag}: {latestTrap.level.toFixed(0)}
                        </span>
                      )}
                    </div>
                    )}
                  </div>
                </>
                  ) : (
                    <div ref={tvContainerRef} className="tradingview-widget-container w-full h-full" />
                  )}
                </div>

                {/* Synced RSI (14) + EMA (9) Signal Momentum Sub-Pane (Off by default; hidden in Plain mode) */}
                {chartMode === 'engine' && showRsi && !plainMode && activeCandles.length > 0 && (
                  <RsiSubPane
                    candles={activeCandles}
                    visibleFrom={visibleRange.from}
                    visibleTo={visibleRange.to}
                    height={chartCount > 1 ? 82 : 108}
                    rightAxisWidth={chartAxisWidth}
                    onClose={() => setShowRsi(false)}
                  />
                )}
              </div>

              {/* Extra Independent Multi-Chart Panes (2, 3, or 4 charts at a time with SVP + FRVP) */}
              {chartCount >= 2 && (
                <MiniChartPane
                  key={gridLayout === '3ff' ? `ff-ce-${fundflowContracts?.ceKey ?? symbol}` : 'pane-2'}
                  paneIndex={2}
                  defaultSymbol={gridLayout === '3ff' ? symbol : extraSymbols[0]}
                  defaultTimeframe={timeframe === '1d' ? '5m' : timeframe}
                  contractKey={gridLayout === '3ff' && fundflowContracts?.symbol === symbol ? fundflowContracts.ceKey : undefined}
                  contractLabel={
                    gridLayout === '3ff' && fundflowContracts?.symbol === symbol
                      ? fundflowContracts.ceLabel
                      : gridLayout === '3ff' && fundflowLoading
                      ? 'Loading Fundflow CE…'
                      : undefined
                  }
                  badgeText={gridLayout === '3ff' ? 'FF CE' : undefined}
                  badgeTone="ce"
                  showMarkings={!plainMode}
                  showFrvpDefault={false}
                  showSvpDefault={showSvp}
                  isActive={activePane === 2}
                  onFocusPane={() => setActivePane(2)}
                  onPromoteToMain={
                    gridLayout === '3ff'
                      ? undefined
                      : (sym, tf) => {
                          onSymbolChange(sym);
                          onTimeframeChange(tf);
                          setActivePane(1);
                        }
                  }
                />
              )}
              {chartCount >= 3 && (
                <MiniChartPane
                  key={gridLayout === '3ff' ? `ff-pe-${fundflowContracts?.peKey ?? symbol}` : 'pane-3'}
                  paneIndex={3}
                  defaultSymbol={gridLayout === '3ff' ? symbol : extraSymbols[1]}
                  defaultTimeframe={timeframe === '1d' ? '5m' : timeframe}
                  contractKey={gridLayout === '3ff' && fundflowContracts?.symbol === symbol ? fundflowContracts.peKey : undefined}
                  contractLabel={
                    gridLayout === '3ff' && fundflowContracts?.symbol === symbol
                      ? fundflowContracts.peLabel
                      : gridLayout === '3ff' && fundflowLoading
                      ? 'Loading Fundflow PE…'
                      : undefined
                  }
                  badgeText={gridLayout === '3ff' ? 'FF PE' : undefined}
                  badgeTone="pe"
                  showMarkings={!plainMode}
                  showFrvpDefault={false}
                  showSvpDefault={showSvp}
                  isActive={activePane === 3}
                  onFocusPane={() => setActivePane(3)}
                  onPromoteToMain={
                    gridLayout === '3ff'
                      ? undefined
                      : (sym, tf) => {
                          onSymbolChange(sym);
                          onTimeframeChange(tf);
                          setActivePane(1);
                        }
                  }
                />
              )}
              {chartCount >= 4 && (
                <MiniChartPane
                  paneIndex={4}
                  defaultSymbol={extraSymbols[2]}
                  defaultTimeframe={timeframe === '1d' ? '15m' : timeframe}
                  showMarkings={!plainMode}
                  showFrvpDefault={false}
                  showSvpDefault={showSvp}
                  isActive={activePane === 4}
                  onFocusPane={() => setActivePane(4)}
                  onPromoteToMain={(sym, tf) => {
                    onSymbolChange(sym);
                    onTimeframeChange(tf);
                    setActivePane(1);
                  }}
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
              <span className="hidden sm:inline text-[#7C7E8C]">1.5s quotes · 1.5s opt</span>
            </div>
          </div>
          )}
        </div>

        {/* RIGHT: Unified Dockable Panel with Top Horizontal Tabs — hidden in Fullscreen Hide-All mode */}
        {!fullscreen && rightPanel !== null && (
          <aside className={`${panelWidthClass} shrink-0 bg-white border-l border-[#ECEDF0] flex flex-col transition-all duration-150`}>
            {/* Unified Horizontal Tab Bar — clean 6-column equal grid so zero tabs ever clip */}
            <div className="border-b border-[#ECEDF0] bg-[#F2F4F7] px-1.5 py-1.5 flex items-center gap-1">
              <div className="grid grid-cols-6 gap-1 flex-1 min-w-0">
                {([
                  { id: 'chain' as const, label: symbolMeta.hasOptions ? 'Chain' : 'Info', count: 0, tip: 'Option Chain' },
                  { id: 'signals' as const, label: 'Sig', count: actionableSignals.length, tip: 'Signals' },
                  { id: 'positions' as const, label: 'Pos', count: positions.length, tip: 'Positions' },
                  { id: 'orders' as const, label: 'Ord', count: orders.length, tip: 'Orders' },
                  { id: 'levels' as const, label: '5D', count: 0, tip: '5-Day H/L' },
                  { id: 'strategies' as const, label: 'Trend', count: 0, tip: 'Trend Strategies' },
                ]).map((tab) => {
                  const active = rightPanel === tab.id;
                  return (
                    <button
                      key={tab.id}
                      type="button"
                      title={tab.tip}
                      onClick={() => setRightPanel(tab.id)}
                      className={`relative py-1.5 px-1 text-[10.5px] font-bold rounded-md whitespace-nowrap cursor-pointer transition-all flex items-center justify-center gap-0.5 ${
                        active
                          ? 'bg-[#008B68] text-white shadow-xs'
                          : 'bg-white text-[#344054] border border-[#E4E7EC] hover:border-[#00B386] hover:text-[#008B68]'
                      }`}
                    >
                      <span>{tab.label}</span>
                      {tab.count > 0 && (
                        <span
                          className={`px-1 rounded text-[8.5px] font-mono tabular-nums font-bold ${
                            active ? 'bg-white/25 text-white' : 'bg-[#EEF2FF] text-[#4338CA]'
                          }`}
                        >
                          {tab.count}
                        </span>
                      )}
                    </button>
                  );
                })}
              </div>
              <div className="flex items-center gap-0.5 shrink-0">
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
                  <div className="flex items-center gap-1.5 text-[11px] font-mono tabular-nums text-[#667085]">
                    {isLiveOptionChain && (
                      <span className="text-[10px] font-semibold text-[#008B68]">Live</span>
                    )}
                    <span className="font-sans font-semibold text-[#344054]">{chain.expiryLabel}</span>
                    <span aria-hidden="true">·</span>
                    <span className="text-[10px]">{chain.daysToExpiry}d</span>
                  </div>
                </div>

                {/* Clean View Controls: OI vs Greeks + Strike Scope (±6 ATM / All) */}
                <div className="px-3 py-1.5 border-b border-[#ECEDF0] bg-[#F8F9FB] flex items-center justify-between gap-2">
                  <div className="inline-flex items-center p-0.5 bg-[#E5E7EB]/70 rounded-md text-[10px] font-semibold">
                    <button
                      type="button"
                      onClick={() => setShowGreeks(false)}
                      className={`px-2 py-0.5 rounded cursor-pointer transition-colors ${
                        !showGreeks ? 'bg-white text-[#1E2233] shadow-2xs' : 'text-[#667085] hover:text-[#1E2233]'
                      }`}
                    >
                      OI View
                    </button>
                    <button
                      type="button"
                      onClick={() => setShowGreeks(true)}
                      className={`px-2 py-0.5 rounded cursor-pointer transition-colors ${
                        showGreeks ? 'bg-white text-[#1E2233] shadow-2xs' : 'text-[#667085] hover:text-[#1E2233]'
                      }`}
                    >
                      Greeks
                    </button>
                  </div>
                  <div className="inline-flex items-center p-0.5 bg-[#E5E7EB]/70 rounded-md text-[10px] font-semibold">
                    <button
                      type="button"
                      onClick={() => setChainStrikeScope('atm6')}
                      className={`px-2 py-0.5 rounded cursor-pointer transition-colors ${
                        chainStrikeScope === 'atm6' ? 'bg-white text-[#008B68] shadow-2xs' : 'text-[#667085] hover:text-[#1E2233]'
                      }`}
                    >
                      ±6 ATM
                    </button>
                    <button
                      type="button"
                      onClick={() => setChainStrikeScope('all')}
                      className={`px-2 py-0.5 rounded cursor-pointer transition-colors ${
                        chainStrikeScope === 'all' ? 'bg-white text-[#008B68] shadow-2xs' : 'text-[#667085] hover:text-[#1E2233]'
                      }`}
                    >
                      All
                    </button>
                  </div>
                </div>

                {/* Call OI % vs Put OI % Bias + Straddle Expected Move + Key OI Walls */}
                {(() => {
                  const totalOiSum = Math.max(1, chain.totalCallOi + chain.totalPutOi);
                  const callOiPct = Math.round((chain.totalCallOi / totalOiSum) * 100);
                  const putOiPct = 100 - callOiPct;
                  const diff = putOiPct - callOiPct;
                  const biasLabel =
                    diff >= 4
                      ? 'Put OI dominant · Bullish bias'
                      : diff <= -4
                      ? 'Call OI dominant · Bearish bias'
                      : 'Balanced OI · Watch breakout';
                  return (
                    <div className="px-3 py-2 border-b border-[#ECEDF0] bg-white space-y-1.5">
                      <div className="flex items-center justify-between text-[10px] font-mono tabular-nums">
                        <span className="font-bold text-[#C94126]">
                          CE {callOiPct}% · {formatOiCompact(chain.totalCallOi)}
                        </span>
                        <span className="font-sans font-semibold text-[#344054]">PCR {chain.pcr.toFixed(2)}</span>
                        <span className="font-bold text-[#008B68]">
                          PE {putOiPct}% · {formatOiCompact(chain.totalPutOi)}
                        </span>
                      </div>
                      <div className="h-1.5 w-full rounded-full overflow-hidden flex bg-[#F3F4F6]">
                        <div className="bg-[#EB5B3C] h-full transition-all" style={{ width: `${callOiPct}%` }} />
                        <div className="bg-[#00B386] h-full transition-all" style={{ width: `${putOiPct}%` }} />
                      </div>
                      <div className="flex items-center justify-between gap-2 text-[10px]">
                        <span className={`font-semibold ${diff >= 4 ? 'text-[#047857]' : diff <= -4 ? 'text-[#B91C1C]' : 'text-[#667085]'}`}>
                          {biasLabel}
                        </span>
                        {chainInsights.straddle > 0 && (
                          <span className="font-mono tabular-nums text-[#475467]" title={`ATM Straddle range: ${Math.round(chainInsights.expectedLow)} – ${Math.round(chainInsights.expectedHigh)}`}>
                            EM ±{chainInsights.straddle.toFixed(0)} ({chainInsights.expectedPct.toFixed(1)}%)
                          </span>
                        )}
                      </div>
                      <div className="flex items-center justify-between text-[10px] font-mono tabular-nums text-[#667085] pt-0.5 border-t border-[#F2F4F7]">
                        <span>Put Wall <strong className="text-[#047857]">{supportStrike}</strong></span>
                        <span>MP <strong className="text-[#B45309]">{chain.maxPain}</strong></span>
                        <span>Call Wall <strong className="text-[#B91C1C]">{resistanceStrike}</strong></span>
                      </div>
                    </div>
                  );
                })()}

                {/* Active Option Contract Summary Bar (when viewing an Option chart) */}
                {selectedInstrument.mode === 'option' && (
                  <div className="px-3 py-1.5 border-b border-[#A7F3D0] bg-[#EBFCF7] flex items-center justify-between gap-2 text-[10px]">
                    <div className="min-w-0 font-mono tabular-nums text-[#065F46]">
                      <span className="font-sans font-bold">{selectedRow.strike} {selectedInstrument.type}</span>
                      <span className="mx-1">·</span>
                      <span>₹{selectedLeg.ltp.toFixed(1)}</span>
                      <span className="mx-1">·</span>
                      <span>Δ {selectedLeg.delta.toFixed(2)}</span>
                      <span className="mx-1">·</span>
                      <span>IV {selectedLeg.iv.toFixed(1)}%</span>
                    </div>
                    <button
                      type="button"
                      onClick={() => setSelectedInstrument({ mode: 'spot', strike: chain.atmStrike, type: 'CE' })}
                      className="shrink-0 font-sans font-semibold text-[#008B68] hover:underline cursor-pointer"
                    >
                      Spot
                    </button>
                  </div>
                )}

                {snipperRecord && recentFundflowStrike !== null && (
                  <div className="flex items-center justify-between gap-2 border-b border-[#DCE2FF] bg-[#F3F5FF] px-3.5 py-1.5 text-[10px]">
                    <span className="font-semibold text-[#4353C8]">Recent fundflow · {snipperDateTag}</span>
                    <span className="font-mono tabular-nums text-[#344054]">{formatPrice(snipperRecord.fundFlow)}</span>
                    <span className="font-semibold text-[#4353C8]">Nearest {formatPrice(recentFundflowStrike)}</span>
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
                  <div className="grid grid-cols-3 px-2.5 py-2 border-b border-[#ECEDF0] text-[10px] font-semibold text-[#667085] bg-[#F8F9FB]">
                    <span className="text-left">Call LTP · OI</span>
                    <span className="text-center text-[#1E2233]">Strike · OI Bar</span>
                    <span className="text-right">OI · Put LTP</span>
                  </div>
                )}

                {/* Strikes (clean analytical rows — click any LTP to open its chart) */}
                <div className="flex-1 overflow-y-auto divide-y divide-[#F2F4F7]">
                  {chainInsights.visibleRows.map((row, idx) => {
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
                    const ceOiShare = Math.round((row.ce.oi / Math.max(1, row.ce.oi + row.pe.oi)) * 100);
                    const peOiShare = 100 - ceOiShare;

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
                            className={`grid grid-cols-7 items-center px-2 py-2 font-mono tabular-nums text-[10px] transition-colors ${
                              ceActive || peActive
                                ? 'bg-[#EBFCF7]'
                                : isRecentFundflow
                                ? 'bg-[#EEF1FF] ring-1 ring-inset ring-[#AAB7FF]'
                                : row.isAtm
                                ? 'bg-[#F8F9FB]'
                                : 'hover:bg-[#F8F9FB]'
                            }`}
                          >
                            <span className="text-center text-[#7C7E8C]">{row.ce.iv.toFixed(1)}</span>
                            <span className="text-center text-[#44475B]">{row.ce.delta.toFixed(2)}</span>
                            <button
                              type="button"
                              onClick={() => handleSelectOptionStrike(row.strike, 'CE')}
                              title={`Open ${row.strike} CE chart`}
                              className={`text-left pl-1 py-0.5 rounded cursor-pointer transition-colors ${
                                ceActive ? 'bg-[#D1FAE5]' : 'hover:bg-[#EBFCF7]'
                              }`}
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

                            <button
                              type="button"
                              onClick={() => handleSelectOptionStrike(row.strike, 'PE')}
                              title={`Open ${row.strike} PE chart`}
                              className={`text-right pr-1 py-0.5 rounded cursor-pointer transition-colors ${
                                peActive ? 'bg-[#FEE2E2]' : 'hover:bg-[#FEF2F0]'
                              }`}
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
                            <span className="text-center text-[#44475B]">{row.pe.delta.toFixed(2)}</span>
                            <span className="text-center text-[#7C7E8C]">{row.pe.theta.toFixed(1)}</span>
                          </div>
                        ) : (
                          <div
                            className={`grid grid-cols-3 items-center px-2.5 py-2 transition-colors font-mono tabular-nums ${
                              ceActive || peActive
                                ? 'bg-[#EBFCF7]'
                                : isRecentFundflow
                                ? 'bg-[#EEF1FF] ring-1 ring-inset ring-[#AAB7FF]'
                                : row.isAtm
                                ? 'bg-[#F8F9FB]'
                                : 'hover:bg-[#F8F9FB]'
                            }`}
                          >
                            {/* Call LTP + OI % */}
                            <button
                              type="button"
                              onClick={() => handleSelectOptionStrike(row.strike, 'CE')}
                              title={`Open ${row.strike} CE chart`}
                              className={`text-left rounded px-1.5 py-1 cursor-pointer transition-colors ${
                                ceActive ? 'bg-[#D1FAE5]' : 'hover:bg-[#EBFCF7]'
                              }`}
                            >
                              <div className="flex items-baseline justify-between gap-1">
                                <span className="text-xs font-semibold text-[#1E2233]">
                                  ₹{row.ce.ltp.toFixed(1)}
                                </span>
                                <span className={`text-[9.5px] font-semibold ${cePct >= 0 ? 'text-[#047857]' : 'text-[#B91C1C]'}`}>
                                  {cePct >= 0 ? '+' : ''}{cePct.toFixed(1)}%
                                </span>
                              </div>
                              <div className="text-[9.5px] text-[#667085]" title="Call OI & % of total strike OI">
                                {formatOiCompact(row.ce.oi)} · {ceOiShare}%
                              </div>
                            </button>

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
                              <div className="mt-1 flex items-center gap-0.5 w-16 h-[4px]">
                                <div className="flex-1 flex justify-end bg-[#F3F4F6] h-full rounded-l overflow-hidden">
                                  <span className="bg-[#EB5B3C] h-full" style={{ width: `${ceOiBar}%` }} />
                                </div>
                                <div className="flex-1 flex justify-start bg-[#F3F4F6] h-full rounded-r overflow-hidden">
                                  <span className="bg-[#00B386] h-full" style={{ width: `${peOiBar}%` }} />
                                </div>
                              </div>
                            </div>

                            {/* Put LTP + OI % */}
                            <button
                              type="button"
                              onClick={() => handleSelectOptionStrike(row.strike, 'PE')}
                              title={`Open ${row.strike} PE chart`}
                              className={`text-right rounded px-1.5 py-1 cursor-pointer transition-colors ${
                                peActive ? 'bg-[#FEE2E2]' : 'hover:bg-[#FEF2F0]'
                              }`}
                            >
                              <div className="flex items-baseline justify-between gap-1">
                                <span className={`text-[9.5px] font-semibold ${pePct >= 0 ? 'text-[#047857]' : 'text-[#B91C1C]'}`}>
                                  {pePct >= 0 ? '+' : ''}{pePct.toFixed(1)}%
                                </span>
                                <span className="text-xs font-semibold text-[#1E2233]">
                                  ₹{row.pe.ltp.toFixed(1)}
                                </span>
                              </div>
                              <div className="text-[9.5px] text-[#667085]" title="Put OI & % of total strike OI">
                                {peOiShare}% · {formatOiCompact(row.pe.oi)}
                              </div>
                            </button>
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
                      : 'Click any LTP to view option chart'}
                  </span>
                  <span className="font-mono text-[#7C7E8C] tabular-nums shrink-0">
                    {chainInsights.visibleRows.length} strikes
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

            {/* 6. TREND SUMMARY (Volume Profiles FRVP/SVP + 3 Trend Strategies) */}
            {rightPanel === 'strategies' && (
              <div className="flex-1 overflow-y-auto p-3.5 space-y-3">
                {/* Volume Profile Readout: FRVP & Latest Session Range Profile (SVP) */}
                {(activeFrvpSummary || latestSessionProfile) && (
                  <div className="p-3 rounded-lg border border-[#E0E7FF] bg-[#F8F9FF] space-y-2.5">
                    <div className="text-[10px] font-bold uppercase tracking-wide text-[#4338CA]">
                      Volume Profiles (POC · VAH · VAL)
                    </div>
                    {activeFrvpSummary && (
                      <div className="space-y-1">
                        <div className="flex items-center justify-between text-[11px] font-semibold text-[#1E2233]">
                          <span>FRVP {activeFrvpSummary.anchored ? '(Anchored)' : '(Visible)'}</span>
                          <span className="font-mono text-[10px] text-[#047857]">
                            Buy {activeFrvpSummary.buyPct}% / Sell {100 - activeFrvpSummary.buyPct}%
                          </span>
                        </div>
                        <div className="grid grid-cols-3 gap-1 text-[10px] font-mono tabular-nums">
                          <div className="px-1.5 py-1 rounded bg-white border border-[#C7D2FE]">
                            <div className="text-[#667085] font-sans">POC</div>
                            <div className="font-bold text-[#4338CA]">{activeFrvpSummary.poc.toFixed(1)}</div>
                          </div>
                          <div className="px-1.5 py-1 rounded bg-white border border-[#A7F3D0]">
                            <div className="text-[#667085] font-sans">VAH</div>
                            <div className="font-bold text-[#047857]">{activeFrvpSummary.vah.toFixed(1)}</div>
                          </div>
                          <div className="px-1.5 py-1 rounded bg-white border border-[#FECACA]">
                            <div className="text-[#667085] font-sans">VAL</div>
                            <div className="font-bold text-[#B91C1C]">{activeFrvpSummary.val.toFixed(1)}</div>
                          </div>
                        </div>
                      </div>
                    )}
                    {latestSessionProfile && (
                      <div className="space-y-1 pt-2 border-t border-[#E0E7FF]">
                        <div className="flex items-center justify-between text-[11px] font-semibold text-[#1E2233]">
                          <span>SVP · {latestSessionProfile.shortLabel}</span>
                          <span className="font-mono text-[10px] text-[#0F766E]">
                            Buy {latestSessionProfile.buySharePct}% / Sell {100 - latestSessionProfile.buySharePct}%
                          </span>
                        </div>
                        <div className="grid grid-cols-3 gap-1 text-[10px] font-mono tabular-nums">
                          <div className="px-1.5 py-1 rounded bg-white border border-[#C7D2FE]">
                            <div className="text-[#667085] font-sans">POC</div>
                            <div className="font-bold text-[#4338CA]">{latestSessionProfile.poc.toFixed(1)}</div>
                          </div>
                          <div className="px-1.5 py-1 rounded bg-white border border-[#A7F3D0]">
                            <div className="text-[#667085] font-sans">VAH</div>
                            <div className="font-bold text-[#047857]">{latestSessionProfile.vah.toFixed(1)}</div>
                          </div>
                          <div className="px-1.5 py-1 rounded bg-white border border-[#FECACA]">
                            <div className="text-[#667085] font-sans">VAL</div>
                            <div className="font-bold text-[#B91C1C]">{latestSessionProfile.val.toFixed(1)}</div>
                          </div>
                        </div>
                      </div>
                    )}
                  </div>
                )}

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
    </div>
  );
}
