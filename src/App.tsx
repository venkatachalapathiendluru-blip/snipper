import { useCallback, useEffect, useMemo, useState } from 'react';
import { AlertCircle, Link2, CheckCircle2, ShieldAlert, X } from 'lucide-react';
import {
  ALL_SYMBOL_IDS,
  DEFAULT_STRATEGY_PARAMS,
  OPTION_SYMBOL_IDS,
  SYMBOL_CATALOG,
  TREND_STRATEGY_IDS,
  type Candle,
  type HistoryResponse,
  type OverlayVisibility,
  type RangeId,
  type StrategyId,
  type StrategyParameters,
  type StrategySignal,
  type SymbolId,
  type TickerQuote,
  type TimeframeId,
  type TradeRecord,
  type UpstoxStatus,
} from './types/trading';
import { runStrategyAnalysis } from './engine/strategies';
import { runBacktest } from './engine/backtester';
import { LandingView } from './components/LandingView';
import { GrowwTerminal } from './components/GrowwTerminal';
import { StrategyLabView } from './components/StrategyLabView';
import { BacktestView } from './components/BacktestView';
import { SnipperValueView } from './components/SnipperValueView';
import { AlgoDeskView } from './components/AlgoDeskView';
import { GuideView } from './components/GuideView';
import { readSnipperRecords, SNIPPER_RECORD_EVENT, type SnipperRecord } from './engine/snipper';
import type { AlgoMode } from './types/algo';

type ActiveTab = 'landing' | 'terminal' | 'algo' | 'backtest' | 'strategies' | 'snipper' | 'guide';
const ACTIVE_TABS: ActiveTab[] = ['landing', 'terminal', 'algo', 'backtest', 'strategies', 'snipper', 'guide'];
const SYMBOL_IDS: SymbolId[] = ALL_SYMBOL_IDS;
const TIMEFRAME_IDS: TimeframeId[] = ['5m', '15m', '1h', '1d'];
const RANGE_IDS: RangeId[] = ['5d', '1mo', '3mo', '6mo', '1y'];

function readActiveTabFromUrl(): ActiveTab {
  const requested = window.location.hash.slice(1);
  if (requested === 'data') return 'algo';
  return ACTIVE_TABS.includes(requested as ActiveTab) ? (requested as ActiveTab) : 'landing';
}

function readSessionSetting<T extends string>(key: string, allowed: readonly T[], fallback: T): T {
  try {
    const saved = window.sessionStorage.getItem(key) as T | null;
    return saved && allowed.includes(saved) ? saved : fallback;
  } catch {
    return fallback;
  }
}

export default function App() {
  const [activeTab, setActiveTab] = useState<ActiveTab>(readActiveTabFromUrl);
  const [snipperRecords, setSnipperRecords] = useState<SnipperRecord[]>(() => readSnipperRecords());
  const [symbol, setSymbol] = useState<SymbolId>(() => readSessionSetting('niftydesk.symbol', SYMBOL_IDS, 'NIFTY50'));
  const [timeframe, setTimeframe] = useState<TimeframeId>(() => readSessionSetting('niftydesk.timeframe', TIMEFRAME_IDS, '5m'));
  const [range, setRange] = useState<RangeId>(() => readSessionSetting('niftydesk.range', RANGE_IDS, '5d'));

  const [history, setHistory] = useState<HistoryResponse | null>(null);
  const [quotes, setQuotes] = useState<TickerQuote[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [upstoxStatus, setUpstoxStatus] = useState<UpstoxStatus | null>(null);
  const [upstoxVerified, setUpstoxVerified] = useState<'connected' | 'expired' | 'disconnected' | 'error' | null>(null);
  const [upstoxConnecting, setUpstoxConnecting] = useState(false);
  const [terminalFullscreen, setTerminalFullscreen] = useState(false);
  const [algoState, setAlgoState] = useState<{ armed: boolean; mode: AlgoMode }>({
    armed: false,
    mode: 'paper',
  });
  const [liveSwitchOpen, setLiveSwitchOpen] = useState(false);
  const [liveSwitchChecked, setLiveSwitchChecked] = useState(false);
  const [modeBusy, setModeBusy] = useState(false);

  const [params, setParams] = useState<StrategyParameters>(DEFAULT_STRATEGY_PARAMS);
  const [enabledStrategies, setEnabledStrategies] = useState<StrategyId[]>([
    'vwap_orb',
    'sniper',
  ]);
  const [overlays, setOverlays] = useState<OverlayVisibility>({
    dailyLevels: true,
    volumeProfile: true,
    orderBlocks: true,
    fvg: false,
    ema20: true,
    ema50: true,
    vwap: true,
    signals: true,
    volume: true,
    tradeBrackets: true,
  });

  const [focusedSignal, setFocusedSignal] = useState<StrategySignal | null>(null);
  const [focusedTrade, setFocusedTrade] = useState<TradeRecord | null>(null);

  const navigateToTab = useCallback((tab: ActiveTab, replace = false) => {
    setActiveTab(tab);
    const url = new URL(window.location.href);
    url.hash = tab === 'landing' ? '' : tab;
    const nextUrl = `${url.pathname}${url.search}${url.hash}`;
    if (!replace && nextUrl === `${window.location.pathname}${window.location.search}${window.location.hash}`) return;
    if (replace) window.history.replaceState({ tab }, '', nextUrl);
    else window.history.pushState({ tab }, '', nextUrl);
  }, []);

  useEffect(() => {
    const syncTabFromUrl = () => setActiveTab(readActiveTabFromUrl());
    window.addEventListener('popstate', syncTabFromUrl);
    window.addEventListener('hashchange', syncTabFromUrl);
    return () => {
      window.removeEventListener('popstate', syncTabFromUrl);
      window.removeEventListener('hashchange', syncTabFromUrl);
    };
  }, []);

  useEffect(() => {
    try {
      window.sessionStorage.setItem('niftydesk.symbol', symbol);
      window.sessionStorage.setItem('niftydesk.timeframe', timeframe);
      window.sessionStorage.setItem('niftydesk.range', range);
    } catch {
      // Keep app navigation usable when storage is unavailable.
    }
  }, [symbol, timeframe, range]);

  const fetchHistory = useCallback(
    async (sym: SymbolId, tf: TimeframeId, rng: RangeId, silent = false) => {
      if (!silent) {
        setLoading(true);
        setError(null);
        setFocusedSignal(null);
        setFocusedTrade(null);
      }
      try {
        const resp = await fetch(
          `/api/nifty/history?symbol=${encodeURIComponent(sym)}&interval=${encodeURIComponent(
            tf
          )}&range=${encodeURIComponent(rng)}`
        );
        if (!resp.ok) {
          throw new Error(`Server responded with ${resp.status}`);
        }
        const data = (await resp.json()) as HistoryResponse;
        setHistory(data);
        if (silent) setError(null);
      } catch (err) {
        if (!silent) {
          setError(err instanceof Error ? err.message : 'Failed to load NIFTY historical data.');
        }
      } finally {
        if (!silent) setLoading(false);
      }
    },
    []
  );

  const fetchQuotes = useCallback(async () => {
    try {
      const resp = await fetch('/api/nifty/quotes');
      if (!resp.ok) return;
      const data = (await resp.json()) as { quotes?: TickerQuote[] };
      if (Array.isArray(data.quotes)) {
        setQuotes(data.quotes);
      }
    } catch {
      // Keep last known live quotes on transient network issues
    }
  }, []);

  const fetchUpstoxStatus = useCallback(async () => {
    try {
      const [statusResp, verifyResp] = await Promise.all([
        fetch('/api/upstox/status'),
        fetch('/api/upstox/verify', { cache: 'no-store' }),
      ]);
      if (statusResp.ok) {
        const data = (await statusResp.json()) as UpstoxStatus;
        setUpstoxStatus(data);
      }
      if (verifyResp.ok) {
        const v = (await verifyResp.json()) as { state?: 'connected' | 'expired' | 'disconnected' | 'error' };
        if (v.state) setUpstoxVerified(v.state);
      }
    } catch {
      // ignore
    }
  }, []);

  const handleConnectUpstox = useCallback(async () => {
    setUpstoxConnecting(true);
    try {
      const resp = await fetch('/api/upstox/auth-url', { method: 'POST' });
      const json = (await resp.json()) as { authUrl?: string; error?: string };
      if (resp.ok && json.authUrl) {
        window.location.href = json.authUrl;
        return;
      }
      navigateToTab('snipper');
    } catch {
      navigateToTab('snipper');
    } finally {
      setUpstoxConnecting(false);
    }
  }, [navigateToTab]);

  useEffect(() => {
    fetchHistory(symbol, timeframe, range);
  }, [symbol, timeframe, range, fetchHistory]);

  useEffect(() => {
    fetchQuotes();
    const ms = activeTab === 'terminal' ? 3000 : 12000;
    const quoteTimer = window.setInterval(fetchQuotes, ms);
    return () => window.clearInterval(quoteTimer);
  }, [fetchQuotes, activeTab]);

  useEffect(() => {
    fetchUpstoxStatus();
    const id = window.setInterval(fetchUpstoxStatus, 30000);
    return () => window.clearInterval(id);
  }, [fetchUpstoxStatus]);

  useEffect(() => {
    const syncAlgoMode = async () => {
      try {
        const resp = await fetch('/api/algo/status', { cache: 'no-store' });
        if (!resp.ok) return;
        const data = (await resp.json()) as { config?: { armed?: boolean; mode?: AlgoMode } };
        if (data.config?.mode) {
          setAlgoState({ armed: Boolean(data.config.armed), mode: data.config.mode });
        }
      } catch {
        // ignore
      }
    };
    void syncAlgoMode();
  }, []);

  const applyGlobalMode = useCallback(async (nextMode: AlgoMode) => {
    setModeBusy(true);
    try {
      const resp = await fetch('/api/algo/config', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ mode: nextMode }),
      });
      if (resp.ok) {
        const data = (await resp.json()) as { config?: { armed?: boolean; mode?: AlgoMode } };
        setAlgoState({ armed: Boolean(data.config?.armed), mode: data.config?.mode ?? nextMode });
      }
    } catch {
      // ignore transient network error
    } finally {
      setModeBusy(false);
      setLiveSwitchOpen(false);
      setLiveSwitchChecked(false);
    }
  }, []);

  const requestModeChange = useCallback(
    (nextMode: AlgoMode) => {
      if (nextMode === algoState.mode) return;
      if (nextMode === 'live') {
        setLiveSwitchChecked(false);
        setLiveSwitchOpen(true);
      } else {
        void applyGlobalMode('paper');
      }
    },
    [algoState.mode, applyGlobalMode]
  );

  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    if (params.get('upstox') === 'connected') {
      fetchUpstoxStatus();
      fetchHistory(symbol, timeframe, range, true);
      navigateToTab('snipper', true);
      const url = new URL(window.location.href);
      url.searchParams.delete('upstox');
      window.history.replaceState({ tab: 'snipper' }, '', `${url.pathname}${url.search}${url.hash}`);
    }
  }, [fetchUpstoxStatus, fetchHistory, navigateToTab, symbol, timeframe, range]);

  useEffect(() => {
    const updateRecord = (event: Event) => {
      const records = (event as CustomEvent<SnipperRecord[]>).detail;
      if (Array.isArray(records)) setSnipperRecords(records);
    };
    window.addEventListener(SNIPPER_RECORD_EVENT, updateRecord);
    return () => window.removeEventListener(SNIPPER_RECORD_EVENT, updateRecord);
  }, []);

  // Fast silent candle refresh while viewing the live Groww terminal
  useEffect(() => {
    if (activeTab !== 'terminal') return;
    const histTimer = window.setInterval(() => {
      fetchHistory(symbol, timeframe, range, true);
    }, 8000);
    return () => window.clearInterval(histTimer);
  }, [activeTab, symbol, timeframe, range, fetchHistory]);

  const handleTimeframeChange = (tf: TimeframeId) => {
    setTimeframe(tf);
    if (tf === '5m' && (range === '3mo' || range === '6mo' || range === '1y')) {
      setRange('1mo');
    } else if (tf === '15m' && (range === '6mo' || range === '1y')) {
      setRange('1mo');
    } else if (tf === '1h' && range === '1y') {
      setRange('6mo');
    }
  };

  const candles = history?.candles ?? [];
  const symbolMeta = SYMBOL_CATALOG[symbol];

  const analysis = useMemo(() => {
    return runStrategyAnalysis(candles, timeframe, params);
  }, [candles, timeframe, params]);

  const backtest = useMemo(() => {
    return runBacktest(
      candles,
      analysis.signals,
      params,
      history?.lotSize ?? symbolMeta.lotSize,
      enabledStrategies
    );
  }, [candles, analysis.signals, params, history?.lotSize, symbolMeta.lotSize, enabledStrategies]);

  const toggleStrategy = (id: StrategyId) => {
    setEnabledStrategies((prev) =>
      prev.includes(id) ? prev.filter((item) => item !== id) : [...prev, id]
    );
  };

  const toggleOverlay = (key: keyof OverlayVisibility) => {
    setOverlays((prev) => ({ ...prev, [key]: !prev[key] }));
  };

  const handleInspectSignal = (sig: StrategySignal) => {
    setFocusedTrade(null);
    setFocusedSignal(sig);
    navigateToTab('terminal');
  };

  const handleInspectTrade = (trade: TradeRecord) => {
    setFocusedSignal(null);
    setFocusedTrade(trade);
    navigateToTab('terminal');
  };

  const handleDeployToAlgo = useCallback(async (overrideStrategies?: StrategyId[]) => {
    const algoTf: '5m' | '15m' = timeframe === '15m' ? '15m' : '5m';
    const nextStrategies =
      overrideStrategies && overrideStrategies.length > 0
        ? overrideStrategies
        : enabledStrategies.length > 0
        ? enabledStrategies
        : [...TREND_STRATEGY_IDS];
    const algoSymbol = (OPTION_SYMBOL_IDS as readonly string[]).includes(symbol) ? symbol : 'NIFTY50';
    try {
      await fetch('/api/algo/config', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          mode: algoState.mode,
          symbols: [algoSymbol],
          strategies: nextStrategies,
          timeframe: algoTf,
          lots: Math.max(1, Math.min(25, params.lots)),
          breakevenAtOneR: params.breakevenAtOneR,
          brokeragePerTrade: params.brokeragePerTrade,
          slippagePoints: params.slippagePoints,
          strategyParams: {
            orbMinutes: params.orbMinutes,
            orbVolumeMultiplier: params.orbVolumeMultiplier,
            obDisplacementAtr: params.obDisplacementAtr,
            sniperSwingLength: params.sniperSwingLength,
            sniperTargetRR: params.sniperTargetRR,
            sniperRequireEmaFilter: params.sniperRequireEmaFilter,
          },
        }),
      });
    } catch {
      // Navigate to Algo Desk even if config sync fails so the user sees live state.
    }
    navigateToTab('algo');
  }, [enabledStrategies, navigateToTab, params, symbol, timeframe]);

  const navItems: Array<{ id: ActiveTab; label: string }> = [
    { id: 'terminal', label: 'Terminal' },
    { id: 'algo', label: 'Algo Desk' },
    { id: 'backtest', label: 'Backtest' },
    { id: 'snipper', label: 'SNIPPER' },
    { id: 'guide', label: 'Guide' },
  ];

  const hideChrome = activeTab === 'terminal' && terminalFullscreen;

  return (
    <div className="min-h-screen flex flex-col bg-[#F8F9FB] text-[#1E2233]">
      {/* Clean White Groww-style Top Bar */}
      {!hideChrome && (
      <header className="sticky top-0 z-40 h-[60px] px-5 lg:px-8 bg-white border-b border-[#ECEDF0] flex items-center justify-between gap-8">
        <button
          type="button"
          onClick={() => navigateToTab('landing')}
          className="text-lg font-bold tracking-tight text-[#1E2233] whitespace-nowrap shrink-0 cursor-pointer"
          style={{ fontFamily: 'var(--font-display)' }}
        >
          NiftyDesk
        </button>

        <nav className="flex items-center gap-7 overflow-x-auto no-scrollbar">
          {navItems.map((item) => {
            const isActive =
              activeTab === item.id || (item.id === 'backtest' && activeTab === 'strategies');
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => navigateToTab(item.id)}
                className={`relative py-[19px] text-sm font-medium transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                  isActive ? 'text-[#00B386]' : 'text-[#44475B] hover:text-[#1E2233]'
                }`}
              >
                <span className="inline-flex items-center gap-1.5">
                  {item.label}
                  {item.id === 'algo' && algoState.armed && (
                    <span
                      className={`w-1.5 h-1.5 rounded-full ${
                        algoState.mode === 'live' ? 'bg-[#EB5B3C]' : 'bg-[#00B386]'
                      }`}
                      aria-label={algoState.mode === 'live' ? 'Live algo armed' : 'Paper algo running'}
                    />
                  )}
                </span>
                {isActive && (
                  <span
                    className="absolute bottom-0 left-0 right-0 h-[2.5px] bg-[#00B386] rounded-t"
                    aria-hidden="true"
                  />
                )}
              </button>
            );
          })}
        </nav>

        <div className="shrink-0 flex items-center gap-2.5">
          {/* Global Paper / Live Trading Switch (Always Visible) */}
          <div
            className="inline-flex items-center p-0.5 rounded-lg border border-[#ECEDF0] bg-[#F8F9FB]"
            role="group"
            aria-label="Global Trading Mode"
          >
            <button
              type="button"
              disabled={modeBusy}
              onClick={() => requestModeChange('paper')}
              className={`px-2.5 py-1 text-[11px] font-semibold rounded-md transition-colors cursor-pointer whitespace-nowrap ${
                algoState.mode === 'paper'
                  ? 'bg-white text-[#008B68] shadow-xs border border-[#CFEFE5]'
                  : 'text-[#667085] hover:text-[#1E2233]'
              }`}
            >
              PAPER
            </button>
            <button
              type="button"
              disabled={modeBusy}
              onClick={() => requestModeChange('live')}
              className={`px-2.5 py-1 text-[11px] font-semibold rounded-md transition-colors cursor-pointer whitespace-nowrap ${
                algoState.mode === 'live'
                  ? 'bg-[#C94126] text-white'
                  : 'text-[#667085] hover:text-[#C94126]'
              }`}
            >
              LIVE
            </button>
          </div>

          <button
            type="button"
            onClick={() => navigateToTab('snipper')}
            className={`hidden md:flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg border text-[11px] font-semibold cursor-pointer ${
              upstoxVerified === 'connected'
                ? 'bg-[#EBFCF7] border-[#CFEFE5] text-[#008B68]'
                : 'bg-[#FFF8E8] border-[#F6D98A] text-[#8A6500]'
            }`}
            title={
              upstoxVerified === 'connected'
                ? 'Upstox session verified and active'
                : upstoxVerified === 'expired'
                ? 'Daily Upstox session expired — click to reconnect'
                : 'Upstox not connected'
            }
          >
            {upstoxVerified === 'connected' ? (
              <CheckCircle2 className="w-3.5 h-3.5" />
            ) : (
              <span className="w-1.5 h-1.5 rounded-full bg-[#D97706]" />
            )}
            <span>
              {upstoxVerified === 'connected'
                ? 'Upstox Live'
                : upstoxVerified === 'expired'
                ? 'Session Expired'
                : 'Upstox Off'}
            </span>
          </button>
          {upstoxVerified !== 'connected' && upstoxStatus?.hasApiKey && (
            <button
              type="button"
              onClick={handleConnectUpstox}
              disabled={upstoxConnecting}
              className="hidden sm:flex items-center gap-1.5 px-3 py-2 text-xs font-semibold text-[#5367F5] bg-[#F3F5FF] border border-[#DCE2FF] hover:bg-[#EAEFFF] rounded-lg transition-colors whitespace-nowrap shrink-0 cursor-pointer disabled:opacity-60"
            >
              <Link2 className="w-3.5 h-3.5" />
              {upstoxConnecting ? 'Connecting…' : upstoxVerified === 'expired' ? 'Reconnect' : 'Connect Upstox'}
            </button>
          )}
          <button
            type="button"
            onClick={() => navigateToTab(activeTab === 'landing' ? 'terminal' : 'backtest')}
            className="px-4 py-2 text-xs font-semibold text-white bg-[#00B386] hover:bg-[#009E76] rounded-lg transition-colors whitespace-nowrap shrink-0 cursor-pointer"
          >
            {activeTab === 'landing' ? 'Open Terminal' : 'View Backtest'}
          </button>
        </div>
      </header>
      )}

      {activeTab === 'landing' && (
        <LandingView
          history={history}
          dailyLevels={analysis.dailyLevels}
          backtest={backtest}
          onNavigate={(tab) => navigateToTab(tab === 'options' ? 'terminal' : tab === 'data' ? 'snipper' : tab)}
        />
      )}

      {activeTab === 'terminal' && (
        <div className="flex-1 flex flex-col">
          {error && (
            <div className="px-4 py-2 border-b border-[#EB5B3C]/40 bg-[#FEF2F0] flex items-center justify-between gap-3 text-xs text-[#C94126]">
              <div className="flex items-center gap-2">
                <AlertCircle className="w-3.5 h-3.5 shrink-0" />
                <span>Could not load market data: {error}</span>
              </div>
              <button
                type="button"
                onClick={() => fetchHistory(symbol, timeframe, range)}
                className="px-2.5 py-0.5 font-semibold border border-[#EB5B3C]/50 rounded hover:bg-[#EB5B3C]/10 cursor-pointer"
              >
                Retry
              </button>
            </div>
          )}
          <GrowwTerminal
            snipperRecords={snipperRecords}
            quotes={quotes}
            symbol={symbol}
            onSymbolChange={setSymbol}
            timeframe={timeframe}
            onTimeframeChange={handleTimeframeChange}
            range={range}
            onRangeChange={setRange}
            spotCandles={candles}
            historySource={history?.source ?? null}
            loading={loading}
            onRefresh={() => {
              fetchHistory(symbol, timeframe, range);
              fetchQuotes();
            }}
            dailyLevels={analysis.dailyLevels}
            volumeProfile={analysis.volumeProfile}
            orderBlocks={analysis.orderBlocks}
            ema20={analysis.ema20}
            ema50={analysis.ema50}
            vwap={analysis.vwap}
            signals={analysis.signals}
            enabledStrategies={enabledStrategies}
            onToggleStrategy={toggleStrategy}
            overlays={overlays}
            onToggleOverlay={toggleOverlay}
            backtest={backtest}
            focusedSignal={focusedSignal}
            focusedTrade={focusedTrade}
            onClearFocus={() => {
              setFocusedSignal(null);
              setFocusedTrade(null);
            }}
            onNavigateTab={(tab) => navigateToTab(tab)}
            fullscreen={terminalFullscreen}
            onFullscreenChange={setTerminalFullscreen}
            tradingMode={algoState.mode}
            onRequestModeChange={requestModeChange}
          />
        </div>
      )}

      {activeTab === 'snipper' && <SnipperValueView />}

      {activeTab !== 'landing' && activeTab !== 'terminal' && activeTab !== 'snipper' && (
        <main className="flex-1 w-full max-w-[1600px] mx-auto px-4 lg:px-8 py-5">
          {error && (
            <div className="mb-4 px-4 py-3 rounded-lg border border-[#EB5B3C]/40 bg-[#FEF2F0] flex flex-wrap items-center justify-between gap-3 text-sm text-[#C94126]">
              <div className="flex items-center gap-2">
                <AlertCircle className="w-4 h-4 shrink-0" />
                <span>Could not load market data: {error}</span>
              </div>
              <button
                type="button"
                onClick={() => fetchHistory(symbol, timeframe, range)}
                className="px-3 py-1 text-xs font-semibold border border-[#EB5B3C]/50 rounded-md hover:bg-[#EB5B3C]/10 cursor-pointer"
              >
                Retry
              </button>
            </div>
          )}

          {activeTab === 'strategies' && (
            <StrategyLabView
              params={params}
              onParamsChange={setParams}
              enabledStrategies={enabledStrategies}
              onToggleStrategy={toggleStrategy}
              backtest={backtest}
              signals={analysis.signals}
              onInspectSignal={handleInspectSignal}
            />
          )}

          {activeTab === 'algo' && (
            <AlgoDeskView
              onStatusChange={(armed, mode) => setAlgoState({ armed, mode })}
              onNavigateTab={(tab) => navigateToTab(tab)}
              onRequestModeChange={requestModeChange}
              globalMode={algoState.mode}
            />
          )}

          {activeTab === 'guide' && (
            <GuideView onNavigateTab={(tab) => navigateToTab(tab)} />
          )}

          {activeTab === 'backtest' && (
            <BacktestView
              symbol={history?.displayName ?? symbolMeta.displayName}
              lotSize={history?.lotSize ?? symbolMeta.lotSize}
              backtest={backtest}
              params={params}
              enabledStrategies={enabledStrategies}
              onToggleStrategy={toggleStrategy}
              onParamsChange={setParams}
              onInspectTrade={handleInspectTrade}
              onDeployToAlgo={() => void handleDeployToAlgo()}
              onDeployWinning={(ids) => {
                setEnabledStrategies(ids);
                void handleDeployToAlgo(ids);
              }}
            />
          )}
        </main>
      )}

      {/* Mandatory Confirmation Modal when switching Global Mode from PAPER -> LIVE */}
      {liveSwitchOpen && (
        <div
          className="fixed inset-0 z-[80] flex items-center justify-center bg-[#1E2233]/45 p-4 backdrop-blur-[2px]"
          role="dialog"
          aria-modal="true"
          aria-labelledby="live-mode-title"
        >
          <div className="w-full max-w-md rounded-2xl bg-white border border-[#F6C8BF] shadow-xl overflow-hidden">
            <div className="px-5 py-4 border-b border-[#F6C8BF] bg-[#FEF2F0] flex items-center justify-between gap-2">
              <div className="flex items-center gap-2 text-[#C94126]">
                <ShieldAlert className="w-5 h-5 shrink-0" />
                <h2 id="live-mode-title" className="text-base font-semibold">
                  Confirm Switch to LIVE Trading
                </h2>
              </div>
              <button
                type="button"
                onClick={() => setLiveSwitchOpen(false)}
                className="p-1 text-[#7A271A] hover:bg-white/60 rounded cursor-pointer"
                aria-label="Cancel"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <div className="p-5 space-y-4 text-xs text-[#344054]">
              <p className="leading-relaxed">
                You are switching NiftyDesk from <b>Paper Mode (dry-run)</b> to <b>LIVE Real-Money Mode</b>. Any orders placed from Terminal or an armed Algo will send real trades to your connected Upstox account.
              </p>
              <div className="rounded-lg bg-[#F8F9FB] border border-[#ECEDF0] p-3 space-y-1 text-[11px] text-[#475467]">
                <div>• Auto-execution stays <b>DISARMED</b> until you click Arm Live Algo.</div>
                <div>• Daily Loss Limit &amp; Daily Profit Lock remain active.</div>
                <div>• Upstox session must be connected before live orders fire.</div>
              </div>
              <label className="flex items-start gap-2.5 cursor-pointer pt-1 text-[#1E2233] font-medium">
                <input
                  type="checkbox"
                  checked={liveSwitchChecked}
                  onChange={(e) => setLiveSwitchChecked(e.target.checked)}
                  className="mt-0.5 w-4 h-4 accent-[#C94126] cursor-pointer"
                />
                <span>I understand real money is at risk and want to switch to LIVE trading mode.</span>
              </label>
              <div className="flex items-center justify-end gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => setLiveSwitchOpen(false)}
                  className="px-4 py-2 text-xs font-medium text-[#475467] bg-[#F3F4F6] hover:bg-[#E5E7EB] rounded-lg cursor-pointer"
                >
                  Stay on Paper
                </button>
                <button
                  type="button"
                  disabled={!liveSwitchChecked || modeBusy}
                  onClick={() => void applyGlobalMode('live')}
                  className="px-4 py-2 text-xs font-semibold text-white bg-[#C94126] hover:bg-[#B3351C] rounded-lg disabled:opacity-40 cursor-pointer"
                >
                  {modeBusy ? 'Switching…' : 'Confirm LIVE Mode'}
                </button>
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
