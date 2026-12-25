import { useCallback, useEffect, useMemo, useState } from 'react';
import { AlertCircle, Link2, CheckCircle2 } from 'lucide-react';
import {
  DEFAULT_STRATEGY_PARAMS,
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
import { DataUpstoxView } from './components/DataUpstoxView';
import { SnipperValueView } from './components/SnipperValueView';
import { readSnipperRecords, SNIPPER_RECORD_EVENT, type SnipperRecord } from './engine/snipper';

type ActiveTab = 'landing' | 'terminal' | 'backtest' | 'data' | 'strategies' | 'snipper';
const ACTIVE_TABS: ActiveTab[] = ['landing', 'terminal', 'backtest', 'data', 'strategies', 'snipper'];
const SYMBOL_IDS: SymbolId[] = ['NIFTY50', 'SENSEX', 'BANKNIFTY', 'FINNIFTY'];
const TIMEFRAME_IDS: TimeframeId[] = ['5m', '15m', '1h', '1d'];
const RANGE_IDS: RangeId[] = ['5d', '1mo', '3mo', '6mo', '1y'];

function readActiveTabFromUrl(): ActiveTab {
  const requested = window.location.hash.slice(1) as ActiveTab;
  return ACTIVE_TABS.includes(requested) ? requested : 'landing';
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
  const [upstoxConnecting, setUpstoxConnecting] = useState(false);

  const [params, setParams] = useState<StrategyParameters>(DEFAULT_STRATEGY_PARAMS);
  const [enabledStrategies, setEnabledStrategies] = useState<StrategyId[]>([
    ...TREND_STRATEGY_IDS,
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
      const resp = await fetch('/api/upstox/status');
      if (!resp.ok) return;
      const data = (await resp.json()) as UpstoxStatus;
      setUpstoxStatus(data);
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
      navigateToTab('data');
    } catch {
      navigateToTab('data');
    } finally {
      setUpstoxConnecting(false);
    }
  }, [navigateToTab]);

  useEffect(() => {
    fetchHistory(symbol, timeframe, range);
  }, [symbol, timeframe, range, fetchHistory]);

  useEffect(() => {
    fetchQuotes();
    const quoteTimer = window.setInterval(fetchQuotes, 20000);
    return () => window.clearInterval(quoteTimer);
  }, [fetchQuotes]);

  useEffect(() => {
    fetchUpstoxStatus();
    const id = window.setInterval(fetchUpstoxStatus, 30000);
    return () => window.clearInterval(id);
  }, [fetchUpstoxStatus]);

  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    if (params.get('upstox') === 'connected') {
      fetchUpstoxStatus();
      fetchHistory(symbol, timeframe, range, true);
      navigateToTab('data', true);
      const url = new URL(window.location.href);
      url.searchParams.delete('upstox');
      window.history.replaceState({ tab: 'data' }, '', `${url.pathname}${url.search}${url.hash}`);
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

  // Silent background candle refresh while viewing the live Groww terminal
  useEffect(() => {
    if (activeTab !== 'terminal') return;
    const histTimer = window.setInterval(() => {
      fetchHistory(symbol, timeframe, range, true);
    }, 30000);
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

  const handleImportCsvCandles = (imported: Candle[], filename: string) => {
    setFocusedSignal(null);
    setFocusedTrade(null);
    setHistory({
      symbol,
      displayName: `${symbolMeta.displayName} (CSV)`,
      exchange: 'NSE',
      tradingViewSymbol: symbolMeta.tradingViewSymbol,
      upstoxInstrumentKey: symbolMeta.upstoxInstrumentKey,
      interval: timeframe,
      range,
      source: 'csv_upload',
      sourceNote: `Custom OHLCV dataset imported from ${filename}.`,
      lotSize: symbolMeta.lotSize,
      tickSize: symbolMeta.tickSize,
      lastUpdated: new Date().toISOString(),
      candles: imported,
      volumeEstimated: imported.some((c) => c.volumeEstimated),
    });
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

  const navItems: Array<{ id: ActiveTab; label: string }> = [
    { id: 'terminal', label: 'Terminal' },
    { id: 'backtest', label: 'Backtest' },
    { id: 'data', label: 'Data & Upstox' },
    { id: 'snipper', label: 'Snipper Value' },
  ];

  return (
    <div className="min-h-screen flex flex-col bg-[#F8F9FB] text-[#1E2233]">
      {/* Clean White Groww-style Top Bar: 3 exact zones */}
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
                {item.label}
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

        <div className="shrink-0 flex items-center gap-3">
          <div
            className={`hidden md:flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg border text-[11px] font-semibold ${
              upstoxStatus?.hasAccessToken
                ? 'bg-[#EBFCF7] border-[#CFEFE5] text-[#008B68]'
                : 'bg-[#FFF8E8] border-[#F6D98A] text-[#8A6500]'
            }`}
            title={upstoxStatus?.hasAccessToken ? 'Upstox access token is configured; each feed reports whether it is returning live data.' : 'Upstox not connected (fallback data in use)'}
          >
            {upstoxStatus?.hasAccessToken ? (
              <CheckCircle2 className="w-3.5 h-3.5" />
            ) : (
              <span className="w-1.5 h-1.5 rounded-full bg-[#D97706]" />
            )}
            <span>{upstoxStatus?.hasAccessToken ? 'Upstox Configured' : 'Upstox Off'}</span>
          </div>
          {!upstoxStatus?.hasAccessToken && (
            <button
              type="button"
              onClick={handleConnectUpstox}
              disabled={upstoxConnecting}
              className="hidden sm:flex items-center gap-1.5 px-3 py-2 text-xs font-semibold text-[#5367F5] bg-[#F3F5FF] border border-[#DCE2FF] hover:bg-[#EAEFFF] rounded-lg transition-colors whitespace-nowrap shrink-0 cursor-pointer disabled:opacity-60"
            >
              <Link2 className="w-3.5 h-3.5" />
              {upstoxConnecting ? 'Connecting…' : 'Connect Upstox'}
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

      {activeTab === 'landing' && (
        <LandingView
          history={history}
          dailyLevels={analysis.dailyLevels}
          backtest={backtest}
          onNavigate={(tab) => navigateToTab(tab === 'options' ? 'terminal' : tab)}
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

          {activeTab === 'backtest' && (
            <BacktestView
              symbol={history?.displayName ?? symbolMeta.displayName}
              lotSize={history?.lotSize ?? symbolMeta.lotSize}
              backtest={backtest}
              params={params}
              onParamsChange={setParams}
              onInspectTrade={handleInspectTrade}
            />
          )}

          {activeTab === 'data' && (
            <DataUpstoxView
              history={history}
              onRefreshHistory={() => fetchHistory(symbol, timeframe, range)}
              onImportCsvCandles={handleImportCsvCandles}
              loading={loading}
            />
          )}
        </main>
      )}
    </div>
  );
}
