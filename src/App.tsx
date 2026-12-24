import { useCallback, useEffect, useMemo, useState } from 'react';
import { AlertCircle } from 'lucide-react';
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
} from './types/trading';
import { runStrategyAnalysis } from './engine/strategies';
import { runBacktest } from './engine/backtester';
import { LandingView } from './components/LandingView';
import { GrowwTerminal } from './components/GrowwTerminal';
import { StrategyLabView } from './components/StrategyLabView';
import { BacktestView } from './components/BacktestView';
import { DataUpstoxView } from './components/DataUpstoxView';

type ActiveTab = 'landing' | 'terminal' | 'backtest' | 'data' | 'strategies';

export default function App() {
  const [activeTab, setActiveTab] = useState<ActiveTab>('landing');
  const [symbol, setSymbol] = useState<SymbolId>('NIFTY50');
  const [timeframe, setTimeframe] = useState<TimeframeId>('5m');
  const [range, setRange] = useState<RangeId>('5d');

  const [history, setHistory] = useState<HistoryResponse | null>(null);
  const [quotes, setQuotes] = useState<TickerQuote[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const [params, setParams] = useState<StrategyParameters>(DEFAULT_STRATEGY_PARAMS);
  const [enabledStrategies, setEnabledStrategies] = useState<StrategyId[]>([
    ...TREND_STRATEGY_IDS,
  ]);
  const [overlays, setOverlays] = useState<OverlayVisibility>({
    dailyLevels: true,
    volumeProfile: false,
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

  useEffect(() => {
    fetchHistory(symbol, timeframe, range);
  }, [symbol, timeframe, range, fetchHistory]);

  useEffect(() => {
    fetchQuotes();
    const quoteTimer = window.setInterval(fetchQuotes, 20000);
    return () => window.clearInterval(quoteTimer);
  }, [fetchQuotes]);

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
    setActiveTab('terminal');
  };

  const handleInspectTrade = (trade: TradeRecord) => {
    setFocusedSignal(null);
    setFocusedTrade(trade);
    setActiveTab('terminal');
  };

  const navItems: Array<{ id: ActiveTab; label: string }> = [
    { id: 'terminal', label: 'Terminal' },
    { id: 'backtest', label: 'Backtest' },
    { id: 'data', label: 'Data & Upstox' },
  ];

  return (
    <div className="min-h-screen flex flex-col bg-[#F8F9FB] text-[#1E2233]">
      {/* Clean White Groww-style Top Bar: 3 exact zones */}
      <header className="sticky top-0 z-40 h-[60px] px-5 lg:px-8 bg-white border-b border-[#ECEDF0] flex items-center justify-between gap-8">
        <button
          type="button"
          onClick={() => setActiveTab('landing')}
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
                onClick={() => setActiveTab(item.id)}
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

        <div className="shrink-0">
          <button
            type="button"
            onClick={() => setActiveTab(activeTab === 'landing' ? 'terminal' : 'backtest')}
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
          onNavigate={(tab) => setActiveTab(tab === 'options' ? 'terminal' : tab)}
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
            quotes={quotes}
            symbol={symbol}
            onSymbolChange={setSymbol}
            timeframe={timeframe}
            onTimeframeChange={handleTimeframeChange}
            range={range}
            onRangeChange={setRange}
            spotCandles={candles}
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
            onNavigateTab={(tab) => setActiveTab(tab)}
          />
        </div>
      )}

      {activeTab !== 'landing' && activeTab !== 'terminal' && (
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
