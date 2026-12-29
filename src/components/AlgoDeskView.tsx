import { useCallback, useEffect, useState } from 'react';
import {
  Activity,
  AlertCircle,
  CalendarCheck,
  CheckCircle2,
  FlaskConical,
  Link2,
  Play,
  RefreshCw,
  RotateCcw,
  ShieldAlert,
  ShieldCheck,
  Square,
  Trash2,
  X,
} from 'lucide-react';
import {
  ALGO_STRATEGY_CATALOG,
  ALL_ALGO_STRATEGY_IDS,
  type AlgoConfig,
  type AlgoMode,
  type AlgoStatusResponse,
  type AlgoStrategyId,
  type StrategyEvalResponse,
} from '../types/algo';
import { SYMBOL_CATALOG, type SymbolId } from '../types/trading';
import { formatInr, formatIstDateTime, formatPrice } from '../engine/indicators';

const ALL_SYMBOLS: SymbolId[] = ['NIFTY50', 'BANKNIFTY', 'SENSEX'];

interface AlgoDeskViewProps {
  onStatusChange?: (armed: boolean, mode: AlgoMode) => void;
  onNavigateTab: (tab: 'backtest' | 'snipper') => void;
  onRequestModeChange?: (mode: AlgoMode) => void;
  globalMode?: AlgoMode;
}

export function AlgoDeskView({ onStatusChange, onNavigateTab, onRequestModeChange, globalMode }: AlgoDeskViewProps) {
  const [status, setStatus] = useState<AlgoStatusResponse | null>(null);
  const [draft, setDraft] = useState<AlgoConfig | null>(null);
  const [dirty, setDirty] = useState(false);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [scanning, setScanning] = useState(false);
  const [liveConsent, setLiveConsent] = useState(false);
  const [showAdvanced, setShowAdvanced] = useState(false);
  const [notice, setNotice] = useState<{ tone: 'ok' | 'warn' | 'err'; text: string } | null>(null);
  const [evalSymbol, setEvalSymbol] = useState<SymbolId>('NIFTY50');
  const [evalTimeframe, setEvalTimeframe] = useState<'5m' | '15m'>('5m');
  const [evalBusy, setEvalBusy] = useState(false);
  const [evalResult, setEvalResult] = useState<StrategyEvalResponse | null>(null);

  const applyServerStatus = useCallback(
    (data: AlgoStatusResponse, forceDraft = false) => {
      setStatus(data);
      onStatusChange?.(data.config.armed, data.config.mode);
      if (forceDraft || !dirty) {
        setDraft(data.config);
        setDirty(false);
      }
    },
    [dirty, onStatusChange]
  );

  useEffect(() => {
    if (!globalMode || !draft || draft.mode === globalMode) return;
    setDraft((prev) => (prev ? { ...prev, mode: globalMode } : prev));
  }, [globalMode, draft?.mode]);

  const fetchStatus = useCallback(
    async (forceDraft = false) => {
      try {
        const resp = await fetch('/api/algo/status', { cache: 'no-store' });
        if (!resp.ok) throw new Error(`Server returned HTTP ${resp.status}`);
        const data = (await resp.json()) as AlgoStatusResponse;
        applyServerStatus(data, forceDraft);
      } catch (err) {
        setNotice({
          tone: 'err',
          text: err instanceof Error ? err.message : 'Unable to reach Algo engine.',
        });
      } finally {
        setLoading(false);
      }
    },
    [applyServerStatus]
  );

  useEffect(() => {
    void fetchStatus(true);
    const id = window.setInterval(() => {
      void fetchStatus(false);
    }, 8000);
    return () => window.clearInterval(id);
  }, [fetchStatus]);

  const callAction = async (
    endpoint: string,
    body?: object,
    successMsg?: string,
    forceDraft = true
  ) => {
    setBusy(true);
    setNotice(null);
    try {
      const resp = await fetch(`/api/algo/${endpoint}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body ?? {}),
      });
      const data = (await resp.json()) as AlgoStatusResponse & { error?: string };
      if (!resp.ok) {
        setNotice({ tone: 'err', text: data.error ?? 'Request failed.' });
        return null;
      }
      applyServerStatus(data, forceDraft);
      if (successMsg) setNotice({ tone: 'ok', text: successMsg });
      return data;
    } catch {
      setNotice({ tone: 'err', text: 'Connection error while talking to the Algo server.' });
      return null;
    } finally {
      setBusy(false);
    }
  };

  const handleSaveConfig = async () => {
    if (!draft) return;
    await callAction('config', draft, 'Algo strategy & risk settings saved.', true);
  };

  const handleScanNow = async () => {
    setScanning(true);
    setNotice(null);
    try {
      const resp = await fetch('/api/algo/scan-now', { method: 'POST' });
      const data = (await resp.json()) as AlgoStatusResponse & { error?: string };
      if (!resp.ok) throw new Error(data.error ?? 'Scan failed.');
      applyServerStatus(data, false);
      setNotice({ tone: 'ok', text: data.lastScanNote });
    } catch (err) {
      setNotice({ tone: 'err', text: err instanceof Error ? err.message : 'Scan failed.' });
    } finally {
      setScanning(false);
    }
  };

  const handleArm = async () => {
    if (!draft) return;
    if (dirty) {
      const saved = await callAction('config', draft, undefined, true);
      if (!saved) return;
    }
    const mode = draft.mode;
    if (mode === 'live' && !liveConsent) {
      setNotice({ tone: 'warn', text: 'Check the live trading authorization box before arming.' });
      return;
    }
    await callAction(
      'arm',
      { mode, confirmed: mode === 'live' ? liveConsent : true },
      mode === 'live'
        ? 'Live auto-execution armed. Server is now monitoring every 15 seconds.'
        : 'Paper auto-trading armed. Server is dry-running your strategy with live data.',
      true
    );
    setLiveConsent(false);
  };

  const handleKillSwitch = async () => {
    await callAction(
      'stop',
      {},
      'Kill switch activated. All automated entries stopped. Existing Upstox positions stay with your broker.',
      true
    );
    setLiveConsent(false);
  };

  const handleRunEval = async () => {
    setEvalBusy(true);
    setNotice(null);
    try {
      const resp = await fetch('/api/algo/evaluate-strategies', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ symbol: evalSymbol, timeframe: evalTimeframe }),
      });
      const data = (await resp.json()) as StrategyEvalResponse & { error?: string };
      if (!resp.ok) throw new Error(data.error ?? 'Past data test failed.');
      setEvalResult(data);
      const keepCount = data.rows.filter((r) => r.verdict === 'keep').length;
      const dropCount = data.rows.filter((r) => r.verdict === 'drop').length;
      setNotice({
        tone: 'ok',
        text: `Tested ${data.rows.length} strategies on ${data.candleCount} ${evalSymbol} ${evalTimeframe} bars (${data.source.replaceAll('_', ' ')}) · ${keepCount} keep, ${dropCount} weak.`,
      });
    } catch (err) {
      setNotice({ tone: 'err', text: err instanceof Error ? err.message : 'Past data test failed.' });
    } finally {
      setEvalBusy(false);
    }
  };

  const handleKeepWinning = async () => {
    if (!evalResult) return;
    const winners = evalResult.rows.filter((r) => r.verdict === 'keep').map((r) => r.strategyId);
    const nonDroppers = evalResult.rows.filter((r) => r.verdict !== 'drop').map((r) => r.strategyId);
    const target = winners.length > 0 ? winners : nonDroppers;
    if (target.length === 0) {
      setNotice({ tone: 'warn', text: 'No strategies showed positive or neutral performance in this window. Try another index or timeframe.' });
      return;
    }
    await callAction(
      'keep-winning',
      { strategyIds: target },
      winners.length > 0
        ? `Kept ${target.length} winning strategies and removed weak ones from active rules.`
        : `Removed losing strategies; kept ${target.length} watch-list strategies.`,
      true
    );
  };

  const updateDraft = <K extends keyof AlgoConfig>(key: K, value: AlgoConfig[K]) => {
    setDraft((prev) => (prev ? { ...prev, [key]: value } : prev));
    setDirty(true);
    if (key === 'mode') setLiveConsent(false);
  };

  const toggleSymbol = (sym: SymbolId) => {
    if (!draft) return;
    const exists = draft.symbols.includes(sym);
    if (exists && draft.symbols.length === 1) return;
    updateDraft('symbols', exists ? draft.symbols.filter((s) => s !== sym) : [...draft.symbols, sym]);
  };

  const toggleStrategy = (id: AlgoStrategyId) => {
    if (!draft) return;
    const exists = draft.strategies.includes(id);
    if (exists && draft.strategies.length === 1) return;
    updateDraft('strategies', exists ? draft.strategies.filter((s) => s !== id) : [...draft.strategies, id]);
  };

  if (loading || !status || !draft) {
    return (
      <div className="p-10 bg-white border border-[#ECEDF0] rounded-xl text-center text-sm text-[#7C7E8C]">
        Loading Algo Trading Desk…
      </div>
    );
  }

  const { summary, positions, logs, candidates } = status;
  const openPositions = positions.filter((p) => p.status === 'open');
  const closedPositions = positions.filter((p) => p.status === 'closed');
  const isArmed = status.config.armed;
  const isLive = status.config.mode === 'live';

  const minutesToClock = (min: number) => {
    const total = 9 * 60 + 15 + min;
    const hh = String(Math.floor(total / 60)).padStart(2, '0');
    const mm = String(total % 60).padStart(2, '0');
    return `${hh}:${mm}`;
  };

  return (
    <div className="space-y-5">
      {/* Header & Global Controls */}
      <div className="flex flex-wrap items-start justify-between gap-4 border-b border-[#ECEDF0] pb-4">
        <div>
          <div className="flex flex-wrap items-center gap-2.5">
            <h1 className="text-2xl font-semibold tracking-tight text-[#1E2233]">
              Algo Trading Desk
            </h1>
            <span
              className={`px-2 py-0.5 text-[11px] font-semibold rounded border ${
                isArmed
                  ? isLive
                    ? 'bg-[#FEF2F0] border-[#F6C8BF] text-[#C94126]'
                    : 'bg-[#EBFCF7] border-[#BFECE0] text-[#008B68]'
                  : 'bg-[#F8F9FB] border-[#ECEDF0] text-[#667085]'
              }`}
            >
              {isArmed ? (isLive ? 'LIVE ARMED' : 'PAPER ARMED') : 'DISARMED'}
            </span>
            {status.pairAutoArmedSymbol && (
              <span className="px-2 py-0.5 text-[11px] font-semibold rounded border bg-[#FFF8E8] border-[#F6D98A] text-[#8A6500]">
                5m Pair Armed: {status.pairAutoArmedSymbol}
              </span>
            )}
          </div>
          <p className="mt-1 text-sm text-[#7C7E8C]">
            Runs backtested strategies on the server so qualifying setups are captured automatically without manual delays.
            <span className="ml-2 font-mono text-xs text-[#667085]">{status.istLabel}</span>
            <span className="mx-1.5 text-[#CBD0D8]">·</span>
            <span className={status.marketOpen ? 'text-[#008B68] font-medium' : 'text-[#8A6500] font-medium'}>
              {status.marketOpen ? 'Market Open' : 'Market Closed'}
            </span>
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => void handleScanNow()}
            disabled={scanning || busy}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold text-[#1E2233] bg-white border border-[#ECEDF0] rounded-lg hover:bg-[#F8F9FB] disabled:opacity-50 cursor-pointer"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${scanning ? 'animate-spin' : ''}`} />
            {scanning ? 'Scanning…' : 'Scan Now'}
          </button>

          {!isArmed ? (
            <button
              type="button"
              onClick={() => void handleArm()}
              disabled={busy || summary.riskHalted}
              className={`inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold text-white rounded-lg disabled:opacity-50 cursor-pointer ${
                draft.mode === 'live'
                  ? 'bg-[#C94126] hover:bg-[#B3351C]'
                  : 'bg-[#00B386] hover:bg-[#009E76]'
              }`}
            >
              <Play className="w-3.5 h-3.5" />
              {draft.mode === 'live' ? 'Arm Live Algo' : 'Start Paper Algo'}
            </button>
          ) : (
            <button
              type="button"
              onClick={() => void handleKillSwitch()}
              disabled={busy}
              className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold text-white bg-[#EB5B3C] hover:bg-[#D1482A] rounded-lg disabled:opacity-50 cursor-pointer"
            >
              <Square className="w-3.5 h-3.5 fill-current" />
              Kill Switch
            </button>
          )}
        </div>
      </div>

      {notice && (
        <div
          role="status"
          className={`flex items-center justify-between gap-3 px-4 py-2.5 rounded-lg border text-xs ${
            notice.tone === 'ok'
              ? 'bg-[#EBFCF7] border-[#BFECE0] text-[#008B68]'
              : notice.tone === 'warn'
              ? 'bg-[#FFF8E8] border-[#F6D98A] text-[#8A6500]'
              : 'bg-[#FEF2F0] border-[#F6C8BF] text-[#C94126]'
          }`}
        >
          <span className="flex items-center gap-2">
            {notice.tone === 'ok' ? (
              <CheckCircle2 className="w-4 h-4 shrink-0" />
            ) : (
              <AlertCircle className="w-4 h-4 shrink-0" />
            )}
            {notice.text}
          </span>
          <button type="button" onClick={() => setNotice(null)} className="cursor-pointer opacity-70 hover:opacity-100">
            <X className="w-3.5 h-3.5" />
          </button>
        </div>
      )}

      {summary.riskHalted && (
        <div className="flex flex-wrap items-center justify-between gap-3 px-4 py-3 rounded-xl border border-[#F6C8BF] bg-[#FEF2F0] text-xs text-[#C94126]">
          <div className="flex items-center gap-2 font-medium">
            <ShieldAlert className="w-4 h-4 shrink-0" />
            Daily loss limit hit for {summary.sessionDate}. Auto-execution is halted to protect capital.
          </div>
          <button
            type="button"
            onClick={() => void callAction('reset-paper', {}, 'Paper trades and daily halt cleared.', true)}
            className="px-3 py-1.5 font-semibold bg-white border border-[#F6C8BF] rounded-lg hover:bg-[#FFF5F3] cursor-pointer"
          >
            Reset Paper Run
          </button>
        </div>
      )}

      {summary.profitLocked && !summary.riskHalted && (
        <div className="flex flex-wrap items-center justify-between gap-3 px-4 py-3 rounded-xl border border-[#A7F3D0] bg-[#ECFDF5] text-xs text-[#047857]">
          <div className="flex items-center gap-2 font-semibold">
            <CheckCircle2 className="w-4 h-4 shrink-0" />
            Daily Profit Target ({formatInr(status.config.dailyProfitLockRs)}) locked for {summary.sessionDate}! Trading is paused to protect your gains.
          </div>
          <button
            type="button"
            onClick={() => void callAction('reset-paper', {}, 'Profit lock cleared for a fresh paper run.', true)}
            className="px-3 py-1.5 font-semibold bg-white border border-[#6EE7B7] rounded-lg hover:bg-[#F0FDF4] cursor-pointer"
          >
            Reset Paper Run
          </button>
        </div>
      )}

      {/* 10-Day Automatic Paper Trading Forward Test Banner */}
      {(() => {
        const startDate = status.config.paperTestStartDate;
        const totalDays = status.config.paperTestDays || 10;
        let currentDay = 0;
        if (startDate) {
          const startMs = new Date(`${startDate}T00:00:00Z`).getTime();
          const nowMs = new Date(`${summary.sessionDate}T00:00:00Z`).getTime();
          currentDay = Math.max(1, Math.min(totalDays, Math.floor((nowMs - startMs) / 86400000) + 1));
        }
        const pct = totalDays > 0 ? Math.min(100, Math.round((currentDay / totalDays) * 100)) : 0;
        return (
          <section className="rounded-xl border border-[#BFECE0] bg-gradient-to-r from-[#EBFCF7] via-white to-[#F3F5FF] px-5 py-3.5 flex flex-wrap items-center justify-between gap-4">
            <div className="flex items-center gap-3 min-w-0">
              <div className="w-9 h-9 rounded-lg bg-[#008B68] text-white flex items-center justify-center shrink-0">
                <CalendarCheck className="w-5 h-5" />
              </div>
              <div className="min-w-0">
                <div className="flex flex-wrap items-center gap-2 text-sm font-semibold text-[#1E2233]">
                  <span>{totalDays}-Day Auto Paper Trading Test</span>
                  {startDate ? (
                    <span className="px-2 py-0.5 rounded bg-[#008B68] text-white text-[11px] font-mono tabular-nums">
                      Day {currentDay} / {totalDays}
                    </span>
                  ) : (
                    <span className="px-2 py-0.5 rounded bg-[#EEF2FF] text-[#4338CA] text-[11px] font-semibold">
                      Ready to start
                    </span>
                  )}
                </div>
                <p className="text-xs text-[#5E6476] mt-0.5">
                  {startDate
                    ? `Started ${startDate} · Paper auto-execution runs without risking real money. Keep rules locked for ${totalDays} days before live review.`
                    : `Auto-executes enabled signals in PAPER mode only with Profit Lock ${formatInr(status.config.dailyProfitLockRs)} and Max Loss ${formatInr(status.config.maxDailyLossRs)}.`}
                </p>
                {startDate && (
                  <div className="mt-2 w-60 max-w-full h-1.5 bg-[#DCECE6] rounded-full overflow-hidden">
                    <div className="h-full bg-[#00B386] rounded-full transition-all" style={{ width: `${pct}%` }} />
                  </div>
                )}
              </div>
            </div>
            <button
              type="button"
              disabled={busy}
              onClick={() =>
                void callAction(
                  'start-paper-test',
                  { days: 10 },
                  '10-Day Automatic Paper Trading Test started! Server is armed in safe PAPER mode.',
                  true
                )
              }
              className="px-4 py-2 text-xs font-semibold text-white bg-[#008B68] hover:bg-[#007457] rounded-lg cursor-pointer whitespace-nowrap disabled:opacity-50"
            >
              {startDate && isArmed && !isLive ? 'Restart 10-Day Test' : 'Start 10-Day Paper Test'}
            </button>
          </section>
        );
      })()}

      {/* KPI Strip: Account Balance & Performance */}
      <div className="grid grid-cols-2 md:grid-cols-3 lg:grid-cols-6 gap-px bg-[#ECEDF0] border border-[#ECEDF0] rounded-xl overflow-hidden">
        <div className="bg-white px-4 py-3.5">
          <div className="text-[11px] text-[#7C7E8C]">Paper Balance</div>
          <div className="mt-1 text-lg font-mono font-semibold tabular-nums text-[#1E2233]">
            {formatInr(summary.paperBalanceRs)}
          </div>
          <div className="mt-0.5 text-[11px] font-mono text-[#7C7E8C] tabular-nums">
            Base {formatInr(status.config.paperCapital)}
          </div>
        </div>

        <div className="bg-white px-4 py-3.5">
          <div className="text-[11px] text-[#7C7E8C]">Upstox Balance</div>
          <div
            className={`mt-1 text-lg font-mono font-semibold tabular-nums ${
              status.availableMargin !== null ? 'text-[#008B68]' : 'text-[#8A6500]'
            }`}
          >
            {status.availableMargin !== null ? formatInr(status.availableMargin) : '—'}
          </div>
          <div className="mt-0.5 text-[11px] text-[#7C7E8C]">
            {status.availableMargin !== null ? (
              <span>
                {status.hasStaticIp ? `Ready · ${status.accountMask || 'Upstox'}` : 'Static IP needed'}
              </span>
            ) : (
              <button
                type="button"
                onClick={() => onNavigateTab('snipper')}
                className="inline-flex items-center gap-1 font-semibold text-[#5367F5] hover:underline cursor-pointer"
              >
                <Link2 className="w-3 h-3" />
                {status.hasUpstoxToken ? 'Session expired' : 'Connect Upstox'}
              </button>
            )}
          </div>
        </div>

        <div className="bg-white px-4 py-3.5">
          <div className="text-[11px] text-[#7C7E8C]">Daily P&amp;L</div>
          <div
            className={`mt-1 text-lg font-mono font-semibold tabular-nums ${
              summary.dailyPnlRs > 0
                ? 'text-[#00B386]'
                : summary.dailyPnlRs < 0
                ? 'text-[#EB5B3C]'
                : 'text-[#1E2233]'
            }`}
          >
            {formatInr(summary.dailyPnlRs)}
          </div>
          <div className="mt-0.5 text-[11px] font-mono text-[#7C7E8C] tabular-nums">
            Cap {formatInr(status.config.maxDailyLossRs)}
          </div>
        </div>

        <div className="bg-white px-4 py-3.5">
          <div className="text-[11px] text-[#7C7E8C]">Trades Today</div>
          <div className="mt-1 text-lg font-mono font-semibold tabular-nums text-[#1E2233]">
            {summary.tradesToday} / {status.config.maxTradesPerDay}
          </div>
          <div className="mt-0.5 text-[11px] font-mono text-[#7C7E8C] tabular-nums">
            {summary.winsToday}W · {summary.lossesToday}L closed
          </div>
        </div>

        <div className="bg-white px-4 py-3.5">
          <div className="text-[11px] text-[#7C7E8C]">Open Positions</div>
          <div className="mt-1 text-lg font-mono font-semibold tabular-nums text-[#1E2233]">
            {summary.openCount}
          </div>
          <div className="mt-0.5 text-[11px] font-mono text-[#7C7E8C] tabular-nums">
            MTM {formatInr(summary.unrealizedPnlRs)}
          </div>
        </div>

        <div className="bg-white px-4 py-3.5">
          <div className="text-[11px] text-[#7C7E8C]">Cumulative Win Rate</div>
          <div className="mt-1 text-lg font-mono font-semibold tabular-nums text-[#1E2233]">
            {summary.totalClosed > 0 ? `${summary.winRatePct.toFixed(1)}%` : '—'}
          </div>
          <div className="mt-0.5 text-[11px] font-mono text-[#7C7E8C] tabular-nums">
            {summary.totalClosed} closed · {formatInr(summary.cumulativePnlRs)}
          </div>
        </div>
      </div>

      {/* Simple Algo Discipline Controls: Max Loss, Profit Lock, Lots, Auto-Accept & Anti-SL-Hunt */}
      <section className="bg-white border border-[#ECEDF0] rounded-xl p-5 space-y-4">
        <div className="flex flex-wrap items-end justify-between gap-4">
          <div className="flex flex-wrap items-end gap-3.5">
            <label className="block space-y-1">
              <span className="text-[11px] font-medium text-[#667085]">Max Daily Loss (₹)</span>
              <input
                type="number"
                min={500}
                step={500}
                value={draft.maxDailyLossRs}
                onChange={(e) =>
                  updateDraft('maxDailyLossRs', Math.max(500, Number(e.target.value) || 500))
                }
                className="w-32 px-3 py-2 text-sm font-mono font-semibold tabular-nums bg-[#F8F9FB] border border-[#DDE0E6] rounded-lg text-[#1E2233] focus:outline-none focus:border-[#00B386]"
              />
            </label>

            <label className="block space-y-1">
              <span className="text-[11px] font-medium text-[#047857]">Daily Profit Lock (₹)</span>
              <input
                type="number"
                min={0}
                step={500}
                value={draft.dailyProfitLockRs}
                onChange={(e) =>
                  updateDraft('dailyProfitLockRs', Math.max(0, Number(e.target.value) || 0))
                }
                className="w-32 px-3 py-2 text-sm font-mono font-semibold tabular-nums bg-[#ECFDF5] border border-[#A7F3D0] rounded-lg text-[#047857] focus:outline-none focus:border-[#00B386]"
              />
            </label>

            <label className="block space-y-1">
              <span className="text-[11px] font-medium text-[#667085]">Lots / Trade</span>
              <input
                type="number"
                min={1}
                max={25}
                value={draft.lots}
                onChange={(e) => updateDraft('lots', Math.max(1, Math.min(25, Number(e.target.value) || 1)))}
                className="w-20 px-3 py-2 text-sm font-mono font-semibold tabular-nums bg-[#F8F9FB] border border-[#DDE0E6] rounded-lg text-[#1E2233] focus:outline-none focus:border-[#00B386]"
              />
            </label>

            <label className="flex items-center gap-2 px-3 py-2 rounded-lg border border-[#ECEDF0] bg-[#F8F9FB] cursor-pointer text-xs font-medium text-[#1E2233]">
              <input
                type="checkbox"
                checked={draft.acceptAllSignals}
                onChange={(e) => updateDraft('acceptAllSignals', e.target.checked)}
                className="w-4 h-4 accent-[#00B386] cursor-pointer"
              />
              <span>Auto-Execute All Enabled Signals</span>
            </label>

            <div className="space-y-1">
              <span className="text-[11px] font-medium text-[#667085] block">Mode</span>
              <div className="inline-flex p-0.5 bg-[#F8F9FB] border border-[#ECEDF0] rounded-lg">
                {(['paper', 'live'] as const).map((m) => (
                  <button
                    key={m}
                    type="button"
                    onClick={() => {
                      if (onRequestModeChange) onRequestModeChange(m);
                      else updateDraft('mode', m);
                    }}
                    className={`px-3 py-1.5 text-xs font-bold rounded-md cursor-pointer transition-all ${
                      draft.mode === m
                        ? m === 'live'
                          ? 'bg-[#C94126] text-white shadow-xs'
                          : 'bg-[#008B68] text-white shadow-xs'
                        : 'text-[#667085] hover:text-[#1E2233]'
                    }`}
                  >
                    {m === 'paper' ? 'Paper Mode' : 'Live Upstox'}
                  </button>
                ))}
              </div>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={() => setShowAdvanced((v) => !v)}
              className="px-3.5 py-2 text-xs font-medium text-[#44475B] bg-[#F8F9FB] border border-[#ECEDF0] hover:bg-[#EEF0F4] rounded-lg cursor-pointer"
            >
              {showAdvanced ? 'Hide Advanced' : 'Advanced Rules'}
            </button>
            <button
              type="button"
              onClick={() => void handleSaveConfig()}
              disabled={busy || !dirty}
              className={`px-4 py-2 text-xs font-semibold text-white rounded-lg cursor-pointer disabled:opacity-40 ${
                dirty ? 'bg-[#00B386] hover:bg-[#009E76]' : 'bg-[#1E2233]'
              }`}
            >
              {dirty ? 'Save Settings' : 'Saved'}
            </button>
          </div>
        </div>

        {/* Anti-Stop-Loss Hunting Protection Strip */}
        <div className="pt-3 border-t border-[#F0F1F4] flex flex-wrap items-center justify-between gap-3 text-xs">
          <div className="flex flex-wrap items-center gap-4">
            <span className="font-semibold text-[#1E2233] flex items-center gap-1.5">
              <ShieldCheck className="w-4 h-4 text-[#008B68]" />
              Anti-SL-Hunting:
            </span>
            <label className="flex items-center gap-1.5 cursor-pointer text-[#44475B]">
              <input
                type="checkbox"
                checked={draft.candleCloseConfirm}
                onChange={(e) => updateDraft('candleCloseConfirm', e.target.checked)}
                className="accent-[#00B386] cursor-pointer"
              />
              <span>Candle-Close Confirm</span>
            </label>
            <label className="flex items-center gap-1.5 text-[#44475B]">
              <span>SL Buffer</span>
              <input
                type="number"
                min={0}
                max={40}
                step={1}
                value={draft.slBufferPts}
                onChange={(e) => updateDraft('slBufferPts', Math.max(0, Math.min(40, Number(e.target.value) || 0)))}
                className="w-14 px-2 py-0.5 font-mono text-xs bg-[#F8F9FB] border border-[#DDE0E6] rounded text-[#1E2233]"
              />
              <span className="text-[#7C7E8C]">pts</span>
            </label>
            <label className="flex items-center gap-1.5 text-[#44475B]">
              <span>Cooldown after SL</span>
              <input
                type="number"
                min={0}
                max={12}
                value={draft.cooldownBarsAfterSl}
                onChange={(e) => updateDraft('cooldownBarsAfterSl', Math.max(0, Math.min(12, Number(e.target.value) || 0)))}
                className="w-12 px-2 py-0.5 font-mono text-xs bg-[#F8F9FB] border border-[#DDE0E6] rounded text-[#1E2233]"
              />
              <span className="text-[#7C7E8C]">bars</span>
            </label>
          </div>
          <span className="text-[11px] text-[#7C7E8C]">
            Active: {draft.strategies.length} strategies · {draft.enabledPatterns.length} patterns · {draft.timeframe} · Sq-Off {minutesToClock(draft.autoSquareOffMinutes)} IST
          </span>
        </div>
      </section>

      {/* Main 2-column Desk */}
      <div className="grid grid-cols-1 xl:grid-cols-12 gap-5 items-start">
        {/* Left: Advanced Strategy & Risk Settings (collapsible for clean focus) */}
        {showAdvanced && (
        <section className="xl:col-span-4 bg-white border border-[#ECEDF0] rounded-xl p-5 space-y-5">
          <div className="flex items-center justify-between border-b border-[#ECEDF0] pb-3">
            <h2 className="text-sm font-semibold text-[#1E2233]">Strategy &amp; Risk Rules</h2>
            {dirty && (
              <span className="text-[11px] font-medium text-[#8A6500]">Unsaved</span>
            )}
          </div>

          {/* Execution Mode */}
          <div className="space-y-2">
            <div className="text-xs font-medium text-[#44475B]">Execution Mode</div>
            <div className="grid grid-cols-2 gap-1 p-1 bg-[#F8F9FB] border border-[#ECEDF0] rounded-lg">
              {(['paper', 'live'] as const).map((m) => (
                <button
                  key={m}
                  type="button"
                  onClick={() => updateDraft('mode', m)}
                  className={`py-2 text-xs font-semibold rounded-md transition-colors cursor-pointer ${
                    draft.mode === m
                      ? m === 'live'
                        ? 'bg-[#C94126] text-white'
                        : 'bg-white text-[#008B68] shadow-sm border border-[#ECEDF0]'
                      : 'text-[#667085] hover:text-[#1E2233]'
                  }`}
                >
                  {m === 'paper' ? 'Paper (Dry-Run)' : 'Live (Upstox GTT)'}
                </button>
              ))}
            </div>
            <p className="text-[11px] text-[#7C7E8C]">
              {draft.mode === 'paper'
                ? 'Simulates fills, SL, target, and brokerage using real market data with zero capital risk.'
                : 'Sends real multi-leg intraday GTT bracket orders via Upstox v3 when guards pass.'}
            </p>
          </div>

          {/* Indices */}
          <div className="space-y-2">
            <div className="flex items-center justify-between">
              <span className="text-xs font-medium text-[#44475B]">Indices</span>
              <span className="text-[11px] text-[#7C7E8C]">Multi-index scan</span>
            </div>
            <div className="grid grid-cols-2 gap-2">
              {ALL_SYMBOLS.map((sym) => {
                const active = draft.symbols.includes(sym);
                return (
                  <button
                    key={sym}
                    type="button"
                    onClick={() => toggleSymbol(sym)}
                    className={`px-3 py-2 text-xs font-semibold rounded-lg border text-left transition-colors cursor-pointer ${
                      active
                        ? 'bg-[#EBFCF7] border-[#00B386] text-[#008B68]'
                        : 'bg-white border-[#ECEDF0] text-[#667085] hover:border-[#CBD0D8]'
                    }`}
                  >
                    {SYMBOL_CATALOG[sym].shortName}
                    <span className="ml-1.5 font-mono text-[10px] opacity-75">
                      L{SYMBOL_CATALOG[sym].lotSize}
                    </span>
                  </button>
                );
              })}
            </div>
          </div>

          {/* Strategies */}
          <div className="space-y-2">
            <div className="flex items-center justify-between">
              <span className="text-xs font-medium text-[#44475B]">Active Strategies</span>
              <button
                type="button"
                onClick={() => onNavigateTab('backtest')}
                className="text-[11px] font-semibold text-[#5367F5] hover:underline cursor-pointer"
              >
                Tune in Backtest
              </button>
            </div>
            <div className="space-y-1.5">
              {ALL_ALGO_STRATEGY_IDS.map((id) => {
                const meta = ALGO_STRATEGY_CATALOG[id];
                const checked = draft.strategies.includes(id);
                return (
                  <label
                    key={id}
                    className={`flex items-start gap-2.5 p-2.5 rounded-lg border cursor-pointer transition-colors ${
                      checked
                        ? 'bg-[#F8FCFA] border-[#BFECE0]'
                        : 'bg-white border-[#ECEDF0] hover:bg-[#F8F9FB]'
                    }`}
                  >
                    <input
                      type="checkbox"
                      checked={checked}
                      onChange={() => toggleStrategy(id)}
                      className="mt-0.5 accent-[#00B386] cursor-pointer"
                    />
                    <div className="min-w-0">
                      <div className="flex items-center gap-2 text-xs font-semibold text-[#1E2233]">
                        <span>{meta.shortName}</span>
                        <span className="text-[10px] font-normal text-[#7C7E8C]">
                          {meta.timeframes}
                        </span>
                      </div>
                      <p className="text-[11px] text-[#7C7E8C] leading-snug mt-0.5">
                        {meta.summary}
                      </p>
                    </div>
                  </label>
                );
              })}
            </div>
          </div>

          {/* Numeric Risk Limits */}
          <div className="grid grid-cols-2 gap-3 pt-1 border-t border-[#ECEDF0]">
            <label className="space-y-1 block">
              <span className="text-[11px] text-[#7C7E8C]">Timeframe</span>
              <select
                value={draft.timeframe}
                onChange={(e) => updateDraft('timeframe', e.target.value as '5m' | '15m')}
                className="w-full px-2.5 py-1.5 text-xs bg-[#F8F9FB] border border-[#ECEDF0] rounded-lg text-[#1E2233]"
              >
                <option value="5m">5 min</option>
                <option value="15m">15 min</option>
              </select>
            </label>
            <label className="space-y-1 block">
              <span className="text-[11px] text-[#7C7E8C]">Lots / Trade</span>
              <input
                type="number"
                min={1}
                max={25}
                value={draft.lots}
                onChange={(e) => updateDraft('lots', Math.max(1, Number(e.target.value) || 1))}
                className="w-full px-2.5 py-1.5 text-xs font-mono tabular-nums bg-[#F8F9FB] border border-[#ECEDF0] rounded-lg text-[#1E2233]"
              />
            </label>
            <label className="space-y-1 block">
              <span className="text-[11px] text-[#7C7E8C]">Max Trades / Day</span>
              <input
                type="number"
                min={1}
                max={25}
                value={draft.maxTradesPerDay}
                onChange={(e) =>
                  updateDraft('maxTradesPerDay', Math.max(1, Number(e.target.value) || 1))
                }
                className="w-full px-2.5 py-1.5 text-xs font-mono tabular-nums bg-[#F8F9FB] border border-[#ECEDF0] rounded-lg text-[#1E2233]"
              />
            </label>
            <label className="space-y-1 block">
              <span className="text-[11px] text-[#7C7E8C]">Max Daily Loss (₹)</span>
              <input
                type="number"
                min={500}
                step={500}
                value={draft.maxDailyLossRs}
                onChange={(e) =>
                  updateDraft('maxDailyLossRs', Math.max(500, Number(e.target.value) || 500))
                }
                className="w-full px-2.5 py-1.5 text-xs font-mono tabular-nums bg-[#F8F9FB] border border-[#ECEDF0] rounded-lg text-[#1E2233]"
              />
            </label>
            <label className="space-y-1 block">
              <span className="text-[11px] text-[#7C7E8C]">Max Premium (₹)</span>
              <input
                type="number"
                min={1000}
                step={1000}
                value={draft.maxPremiumPerTradeRs}
                onChange={(e) =>
                  updateDraft('maxPremiumPerTradeRs', Math.max(1000, Number(e.target.value) || 1000))
                }
                className="w-full px-2.5 py-1.5 text-xs font-mono tabular-nums bg-[#F8F9FB] border border-[#ECEDF0] rounded-lg text-[#1E2233]"
              />
            </label>
            <label className="space-y-1 block">
              <span className="text-[11px] text-[#7C7E8C]">Slippage (pts)</span>
              <input
                type="number"
                min={0}
                max={10}
                step={0.5}
                value={draft.slippagePoints}
                onChange={(e) =>
                  updateDraft('slippagePoints', Math.max(0, Number(e.target.value) || 0))
                }
                className="w-full px-2.5 py-1.5 text-xs font-mono tabular-nums bg-[#F8F9FB] border border-[#ECEDF0] rounded-lg text-[#1E2233]"
              />
            </label>
            <label className="space-y-1 block col-span-2">
              <span className="text-[11px] text-[#7C7E8C]">Paper Virtual Capital (₹)</span>
              <input
                type="number"
                min={10000}
                max={10000000}
                step={10000}
                value={draft.paperCapital}
                onChange={(e) =>
                  updateDraft('paperCapital', Math.max(10000, Number(e.target.value) || 100000))
                }
                className="w-full px-2.5 py-1.5 text-xs font-mono tabular-nums bg-[#F8F9FB] border border-[#ECEDF0] rounded-lg text-[#1E2233]"
              />
            </label>
          </div>

          <div className="flex items-center justify-between text-[11px] text-[#7C7E8C] bg-[#F8F9FB] px-3 py-2 rounded-lg border border-[#ECEDF0]">
            <span>Entry window (IST)</span>
            <span className="font-mono text-[#1E2233]">
              {minutesToClock(draft.entryStartMinutes)} – {minutesToClock(draft.entryCutoffMinutes)} · SqOff {minutesToClock(draft.autoSquareOffMinutes)}
            </span>
          </div>

          <label className="flex items-center justify-between text-xs text-[#44475B] cursor-pointer">
            <span>Move SL to Breakeven at +1R</span>
            <input
              type="checkbox"
              checked={draft.breakevenAtOneR}
              onChange={(e) => updateDraft('breakevenAtOneR', e.target.checked)}
              className="w-4 h-4 accent-[#00B386] cursor-pointer"
            />
          </label>

          {draft.mode === 'live' && !isArmed && (
            <div className="p-3 rounded-lg border border-[#F6C8BF] bg-[#FEF2F0] space-y-2 text-[11px] text-[#7A271A]">
              <div className="font-semibold flex items-center gap-1.5">
                <ShieldCheck className="w-3.5 h-3.5" />
                Live Broker Authorization Required
              </div>
              <p>
                Orders place real Upstox multi-leg GTT brackets (`ENTRY`, `STOPLOSS`, `TARGET`). Stops can slip in fast markets and the full option premium is at risk.
              </p>
              <label className="flex items-start gap-2 cursor-pointer pt-1">
                <input
                  type="checkbox"
                  checked={liveConsent}
                  onChange={(e) => setLiveConsent(e.target.checked)}
                  className="mt-0.5 accent-[#C94126] cursor-pointer"
                />
                <span>I authorize automatic live Upstox orders within these exact daily risk caps.</span>
              </label>
            </div>
          )}

          <div className="flex items-center gap-2 pt-1">
            <button
              type="button"
              onClick={() => void handleSaveConfig()}
              disabled={busy || !dirty}
              className="flex-1 py-2 text-xs font-semibold text-white bg-[#1E2233] hover:bg-[#2F354D] rounded-lg disabled:opacity-40 cursor-pointer"
            >
              Save Rules
            </button>
            <button
              type="button"
              onClick={() => void callAction('reset-paper', {}, 'Paper ledger cleared for a fresh run.', true)}
              disabled={busy}
              className="inline-flex items-center gap-1 px-3 py-2 text-xs font-medium text-[#667085] bg-white border border-[#ECEDF0] hover:bg-[#F8F9FB] rounded-lg cursor-pointer"
              title="Clear paper positions and daily loss halt"
            >
              <RotateCcw className="w-3.5 h-3.5" />
              Reset Paper
            </button>
          </div>
        </section>
        )}

        {/* Right: Positions + Signals + Past Win-Rate Tester */}
        <div className={`${showAdvanced ? 'xl:col-span-8' : 'xl:col-span-12'} space-y-5`}>
          {/* Past Data Strategy Win-Rate Tester */}
          <section className="bg-white border border-[#ECEDF0] rounded-xl overflow-hidden">
            <div className="px-5 py-3.5 border-b border-[#ECEDF0] flex flex-wrap items-center justify-between gap-3">
              <div className="flex items-center gap-2">
                <FlaskConical className="w-4 h-4 text-[#5367F5]" />
                <div>
                  <h2 className="text-sm font-semibold text-[#1E2233]">Test Strategies on Past Data</h2>
                  <p className="text-[11px] text-[#7C7E8C]">
                    Ranks strategies by 1-month win rate and net P&amp;L so you can drop losing rules. Past results do not guarantee future profits.
                  </p>
                </div>
              </div>
              <div className="flex flex-wrap items-center gap-2">
                <select
                  value={evalSymbol}
                  onChange={(e) => setEvalSymbol(e.target.value as SymbolId)}
                  aria-label="Test index"
                  className="px-2.5 py-1.5 text-xs bg-[#F8F9FB] border border-[#ECEDF0] rounded-lg text-[#1E2233]"
                >
                  {ALL_SYMBOLS.map((sym) => (
                    <option key={sym} value={sym}>
                      {SYMBOL_CATALOG[sym].shortName}
                    </option>
                  ))}
                </select>
                <select
                  value={evalTimeframe}
                  onChange={(e) => setEvalTimeframe(e.target.value as '5m' | '15m')}
                  aria-label="Test timeframe"
                  className="px-2.5 py-1.5 text-xs bg-[#F8F9FB] border border-[#ECEDF0] rounded-lg text-[#1E2233]"
                >
                  <option value="5m">5m</option>
                  <option value="15m">15m</option>
                </select>
                <button
                  type="button"
                  onClick={() => void handleRunEval()}
                  disabled={evalBusy}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-white bg-[#5367F5] hover:bg-[#4458E0] rounded-lg disabled:opacity-50 cursor-pointer whitespace-nowrap"
                >
                  <RefreshCw className={`w-3.5 h-3.5 ${evalBusy ? 'animate-spin' : ''}`} />
                  {evalBusy ? 'Testing…' : 'Run Past Test'}
                </button>
                {evalResult && (
                  <button
                    type="button"
                    onClick={() => void handleKeepWinning()}
                    disabled={busy}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-[#C94126] bg-[#FEF2F0] border border-[#F6C8BF] hover:bg-[#FCE5E0] rounded-lg disabled:opacity-50 cursor-pointer whitespace-nowrap"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                    Keep Winning Only
                  </button>
                )}
              </div>
            </div>

            {!evalResult ? (
              <div className="px-5 py-6 text-center text-xs text-[#7C7E8C]">
                Click <b className="text-[#1E2233]">Run Past Test</b> to see the <b>Success Ratio % Bar</b> for every strategy and candlestick pattern on 1 month of {SYMBOL_CATALOG[evalSymbol].shortName} {evalTimeframe} candles — then check only the accurate ones and click Save.
              </div>
            ) : (
              <div className="divide-y divide-[#ECEDF0]">
                {/* Strategy Accuracy % Bars with inline checkboxes */}
                <div className="overflow-x-auto">
                  <table className="w-full text-xs text-left">
                    <thead className="bg-[#F8F9FB] text-[#7C7E8C] border-b border-[#ECEDF0]">
                      <tr>
                        <th className="px-4 py-2.5 font-medium">Run</th>
                        <th className="px-3 py-2.5 font-medium">Strategy</th>
                        <th className="px-3 py-2.5 font-medium w-44">Accuracy % Bar</th>
                        <th className="px-3 py-2.5 font-medium text-right">Trades</th>
                        <th className="px-3 py-2.5 font-medium text-right">PF</th>
                        <th className="px-3 py-2.5 font-medium text-right">Net P&amp;L</th>
                        <th className="px-4 py-2.5 font-medium text-right">Verdict</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-[#F0F1F4] font-mono tabular-nums">
                      {evalResult.rows.map((row) => {
                        const checked = draft.strategies.includes(row.strategyId);
                        const barColor =
                          row.trades === 0
                            ? 'bg-[#D0D5DD]'
                            : row.winRate >= 55
                            ? 'bg-[#00B386]'
                            : row.winRate >= 45
                            ? 'bg-[#D97706]'
                            : 'bg-[#EB5B3C]';
                        return (
                          <tr key={row.strategyId} className="hover:bg-[#F8F9FB]">
                            <td className="px-4 py-2.5">
                              <input
                                type="checkbox"
                                checked={checked}
                                onChange={() => toggleStrategy(row.strategyId)}
                                className="w-4 h-4 accent-[#00B386] cursor-pointer"
                              />
                            </td>
                            <td className="px-3 py-2.5 font-sans">
                              <div className="font-semibold text-[#1E2233]">{row.strategyName}</div>
                              <div className="text-[10px] text-[#7C7E8C]">{row.note}</div>
                            </td>
                            <td className="px-3 py-2.5">
                              <div className="flex items-center gap-2">
                                <div className="flex-1 h-2 bg-[#ECEFF3] rounded-full overflow-hidden">
                                  <div
                                    className={`h-full rounded-full ${barColor}`}
                                    style={{ width: `${row.trades > 0 ? Math.max(4, Math.min(100, row.winRate)) : 0}%` }}
                                  />
                                </div>
                                <span className="w-11 text-right font-semibold text-[#1E2233]">
                                  {row.trades > 0 ? `${row.winRate.toFixed(0)}%` : '—'}
                                </span>
                              </div>
                            </td>
                            <td className="px-3 py-2.5 text-right text-[#44475B]">
                              {row.trades} <span className="text-[#9CA3AF]">({row.wins}W/{row.losses}L)</span>
                            </td>
                            <td className="px-3 py-2.5 text-right text-[#1E2233]">
                              {row.trades > 0 ? row.profitFactor.toFixed(2) : '—'}
                            </td>
                            <td
                              className={`px-3 py-2.5 text-right font-semibold ${
                                row.trades === 0
                                  ? 'text-[#7C7E8C]'
                                  : row.netPnlRs >= 0
                                  ? 'text-[#00B386]'
                                  : 'text-[#EB5B3C]'
                              }`}
                            >
                              {row.trades > 0 ? formatInr(row.netPnlRs) : '—'}
                            </td>
                            <td className="px-4 py-2.5 text-right font-sans">
                              <span
                                className={`px-2 py-0.5 rounded text-[10px] font-semibold ${
                                  row.verdict === 'keep'
                                    ? 'bg-[#D1FAE5] text-[#047857]'
                                    : row.verdict === 'drop'
                                    ? 'bg-[#FEE2E2] text-[#B91C1C]'
                                    : 'bg-[#FEF3C7] text-[#B45309]'
                                }`}
                              >
                                {row.verdict === 'keep' ? 'Keep' : row.verdict === 'drop' ? 'Drop' : 'Watch'}
                              </span>
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>

                {/* Candlestick Pattern Accuracy % Bars */}
                {evalResult.patternStats && evalResult.patternStats.length > 0 && (
                  <div className="p-4 bg-[#FAFBFD] space-y-3">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div>
                        <h3 className="text-xs font-semibold text-[#1E2233]">
                          Candlestick Signal Accuracy % (with {draft.slBufferPts}pt SL Buffer{draft.candleCloseConfirm ? ' + Candle-Close SL' : ''})
                        </h3>
                        <p className="text-[11px] text-[#7C7E8C]">
                          Check only the signals you trust, then click Save Settings above.
                        </p>
                      </div>
                    </div>
                    <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-2.5">
                      {evalResult.patternStats.map((ps) => {
                        const enabled = draft.enabledPatterns.includes(ps.tag);
                        const barColor =
                          ps.trades === 0
                            ? 'bg-[#D0D5DD]'
                            : ps.winRate >= 52
                            ? 'bg-[#00B386]'
                            : ps.winRate >= 42
                            ? 'bg-[#D97706]'
                            : 'bg-[#EB5B3C]';
                        return (
                          <label
                            key={ps.tag}
                            className={`flex flex-col gap-1.5 p-3 rounded-lg border cursor-pointer bg-white ${
                              enabled ? 'border-[#A7F3D0]' : 'border-[#ECEDF0] opacity-75'
                            }`}
                          >
                            <div className="flex items-center justify-between gap-2">
                              <div className="flex items-center gap-2 min-w-0">
                                <input
                                  type="checkbox"
                                  checked={enabled}
                                  onChange={() => {
                                    const next = enabled
                                      ? draft.enabledPatterns.filter((x) => x !== ps.tag)
                                      : [...draft.enabledPatterns, ps.tag];
                                    updateDraft('enabledPatterns', next);
                                  }}
                                  className="w-3.5 h-3.5 accent-[#00B386] cursor-pointer"
                                />
                                <span
                                  className={`px-1.5 py-0.5 rounded font-mono text-[10px] font-bold ${
                                    ps.optionType === 'CE'
                                      ? 'bg-[#D1FAE5] text-[#047857]'
                                      : 'bg-[#FEE2E2] text-[#B91C1C]'
                                  }`}
                                >
                                  {ps.tag}
                                </span>
                                <span className="text-[11px] font-semibold text-[#1E2233] truncate">
                                  {ps.name}
                                </span>
                              </div>
                              <span className="font-mono text-xs font-bold text-[#1E2233]">
                                {ps.trades > 0 ? `${ps.winRate.toFixed(0)}%` : '—'}
                              </span>
                            </div>
                            <div className="h-1.5 bg-[#ECEFF3] rounded-full overflow-hidden">
                              <div
                                className={`h-full rounded-full ${barColor}`}
                                style={{ width: `${ps.trades > 0 ? Math.max(4, Math.min(100, ps.winRate)) : 0}%` }}
                              />
                            </div>
                            <div className="flex items-center justify-between text-[10px] font-mono text-[#667085]">
                              <span>{ps.wins}W / {ps.losses}L ({ps.trades} trades)</span>
                              <span className={ps.netPoints >= 0 ? 'text-[#047857] font-semibold' : 'text-[#B91C1C] font-semibold'}>
                                {ps.netPoints >= 0 ? '+' : ''}{ps.netPoints.toFixed(0)} pts
                              </span>
                            </div>
                          </label>
                        );
                      })}
                    </div>
                  </div>
                )}
              </div>
            )}
          </section>

          {/* Detected Signals */}
          <section className="bg-white border border-[#ECEDF0] rounded-xl overflow-hidden">
            <div className="px-5 py-3.5 border-b border-[#ECEDF0] flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <Activity className="w-4 h-4 text-[#00B386]" />
                <h2 className="text-sm font-semibold text-[#1E2233]">Detected Strategy Signals</h2>
              </div>
              <span className="text-[11px] text-[#7C7E8C]">
                {status.lastScanAt
                  ? `Last scan ${formatIstDateTime(status.lastScanAt)}`
                  : status.lastScanNote}
              </span>
            </div>

            {candidates.length === 0 ? (
              <div className="px-5 py-8 text-center text-xs text-[#7C7E8C]">
                No signals cached yet. Click <b className="text-[#1E2233]">Scan Now</b> to evaluate your selected strategies on the latest market candles.
              </div>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-xs text-left">
                  <thead className="bg-[#F8F9FB] text-[#7C7E8C] border-b border-[#ECEDF0]">
                    <tr>
                      <th className="px-4 py-2.5 font-medium">Signal (IST)</th>
                      <th className="px-3 py-2.5 font-medium">Index / Side</th>
                      <th className="px-3 py-2.5 font-medium">Strategy</th>
                      <th className="px-3 py-2.5 font-medium text-right">Entry</th>
                      <th className="px-3 py-2.5 font-medium text-right">SL / Target</th>
                      <th className="px-4 py-2.5 font-medium text-right">Action</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[#F0F1F4] font-mono tabular-nums">
                    {candidates.map((cand) => (
                      <tr key={cand.id} className="hover:bg-[#F8F9FB]">
                        <td className="px-4 py-2.5 text-[#7C7E8C] whitespace-nowrap">
                          {formatIstDateTime(cand.time)}
                          {cand.isFresh && (
                            <span className="ml-1.5 text-[10px] font-sans font-semibold text-[#008B68]">
                              Fresh
                            </span>
                          )}
                        </td>
                        <td className="px-3 py-2.5 font-sans font-semibold whitespace-nowrap">
                          <span className="text-[#1E2233]">{SYMBOL_CATALOG[cand.symbol].shortName}</span>
                          <span
                            className={`ml-1.5 ${
                              cand.optionType === 'CE' ? 'text-[#00B386]' : 'text-[#EB5B3C]'
                            }`}
                          >
                            {cand.optionType}
                          </span>
                        </td>
                        <td className="px-3 py-2.5 font-sans text-[#44475B]">
                          <div>{cand.strategyName}</div>
                          <div className="text-[10px] text-[#7C7E8C] truncate max-w-[220px]">
                            {cand.reason}
                          </div>
                        </td>
                        <td className="px-3 py-2.5 text-right text-[#1E2233]">
                          {formatPrice(cand.entrySpot)}
                        </td>
                        <td className="px-3 py-2.5 text-right whitespace-nowrap">
                          <span className="text-[#EB5B3C]">{formatPrice(cand.stopSpot)}</span>
                          <span className="mx-1 text-[#CBD0D8]">/</span>
                          <span className="text-[#00B386]">{formatPrice(cand.targetSpot)}</span>
                        </td>
                        <td className="px-4 py-2.5 text-right">
                          <button
                            type="button"
                            disabled={busy}
                            onClick={() =>
                              void callAction(
                                'simulate-trade',
                                { candidateId: cand.id },
                                `Opened paper test trade for ${cand.symbol} ${cand.optionType}.`,
                                false
                              )
                            }
                            className="px-2.5 py-1 text-[11px] font-sans font-semibold text-[#008B68] bg-[#EBFCF7] border border-[#BFECE0] rounded hover:bg-[#DCF7EF] disabled:opacity-50 cursor-pointer whitespace-nowrap"
                          >
                            Test Paper
                          </button>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </section>

          {/* Active & Closed Positions */}
          <section className="bg-white border border-[#ECEDF0] rounded-xl overflow-hidden">
            <div className="px-5 py-3.5 border-b border-[#ECEDF0] flex items-center justify-between">
              <h2 className="text-sm font-semibold text-[#1E2233]">
                Automated Positions ({openPositions.length} open · {closedPositions.length} closed)
              </h2>
              <button
                type="button"
                onClick={() => onNavigateTab('snipper')}
                className="text-[11px] font-semibold text-[#008B68] hover:underline cursor-pointer"
              >
                Open 5m Pair Watch →
              </button>
            </div>

            {positions.length === 0 ? (
              <div className="px-5 py-8 text-center text-xs text-[#7C7E8C]">
                No automated positions yet. Arm Paper Mode or click <b className="text-[#1E2233]">Test Paper</b> on any detected signal to verify execution and trailing rules.
              </div>
            ) : (
              <div className="overflow-x-auto max-h-[340px]">
                <table className="w-full text-xs text-left">
                  <thead className="sticky top-0 bg-[#F8F9FB] text-[#7C7E8C] border-b border-[#ECEDF0] z-10">
                    <tr>
                      <th className="px-4 py-2.5 font-medium">Mode / Contract</th>
                      <th className="px-3 py-2.5 font-medium">Strategy</th>
                      <th className="px-3 py-2.5 font-medium text-right">Qty</th>
                      <th className="px-3 py-2.5 font-medium text-right">Opt Entry / LTP</th>
                      <th className="px-3 py-2.5 font-medium text-right">Spot SL / Tgt</th>
                      <th className="px-3 py-2.5 font-medium text-right">Net P&amp;L</th>
                      <th className="px-4 py-2.5 font-medium text-right">Status</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[#F0F1F4] font-mono tabular-nums">
                    {positions.map((pos) => (
                      <tr key={pos.id} className="hover:bg-[#F8F9FB]">
                        <td className="px-4 py-2.5 font-sans">
                          <div className="flex items-center gap-1.5 font-semibold text-[#1E2233]">
                            <span
                              className={`text-[10px] px-1.5 py-0.5 rounded ${
                                pos.mode === 'live'
                                  ? 'bg-[#FEF2F0] text-[#C94126]'
                                  : 'bg-[#EBFCF7] text-[#008B68]'
                              }`}
                            >
                              {pos.mode.toUpperCase()}
                            </span>
                            <span>{pos.tradingSymbol}</span>
                          </div>
                          <div className="text-[10px] text-[#7C7E8C] mt-0.5">
                            {formatIstDateTime(pos.entryTime)}
                            {pos.brokerOrderId ? ` · GTT ${pos.brokerOrderId}` : ''}
                            {pos.priceSource === 'spot_delta_sim' ? ' · Delta est.' : ''}
                          </div>
                        </td>
                        <td className="px-3 py-2.5 font-sans text-[#44475B]">
                          {pos.strategyName}
                          {pos.breakevenArmed && (
                            <div className="text-[10px] text-[#008B68] font-medium">BE armed</div>
                          )}
                        </td>
                        <td className="px-3 py-2.5 text-right text-[#44475B]">{pos.quantity}</td>
                        <td className="px-3 py-2.5 text-right text-[#1E2233]">
                          ₹{pos.entryOptionPrice.toFixed(1)} → ₹{pos.currentOptionPrice.toFixed(1)}
                        </td>
                        <td className="px-3 py-2.5 text-right whitespace-nowrap">
                          <span className="text-[#EB5B3C]">{formatPrice(pos.stopSpot)}</span>
                          <span className="mx-1 text-[#CBD0D8]">/</span>
                          <span className="text-[#00B386]">{formatPrice(pos.targetSpot)}</span>
                        </td>
                        <td
                          className={`px-3 py-2.5 text-right font-semibold ${
                            pos.netPnlRs >= 0 ? 'text-[#00B386]' : 'text-[#EB5B3C]'
                          }`}
                        >
                          {formatInr(pos.netPnlRs)}
                          <div className="text-[10px] font-normal text-[#7C7E8C]">
                            {pos.rMultiple >= 0 ? '+' : ''}
                            {pos.rMultiple.toFixed(2)}R
                          </div>
                        </td>
                        <td className="px-4 py-2.5 text-right font-sans">
                          {pos.status === 'open' && pos.mode === 'paper' ? (
                            <button
                              type="button"
                              disabled={busy}
                              onClick={() =>
                                void callAction('close-position', { id: pos.id }, 'Paper position closed.', false)
                              }
                              className="px-2.5 py-1 text-[11px] font-semibold text-[#C94126] bg-[#FEF2F0] border border-[#F6C8BF] rounded hover:bg-[#FCE5E0] cursor-pointer"
                            >
                              Close
                            </button>
                          ) : (
                            <span className="capitalize text-[#667085]">
                              {pos.status === 'open'
                                ? 'Open (Broker)'
                                : pos.exitReason?.replaceAll('_', ' ') ?? 'Closed'}
                            </span>
                          )}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </section>

          {/* Decision & Audit Log */}
          <section className="bg-white border border-[#ECEDF0] rounded-xl overflow-hidden">
            <div className="px-5 py-3.5 border-b border-[#ECEDF0] flex items-center justify-between">
              <h2 className="text-sm font-semibold text-[#1E2233]">Execution &amp; Decision Log</h2>
              <span className="text-[11px] text-[#7C7E8C]">
                Every entry, skip reason, and risk halt recorded here
              </span>
            </div>
            <div className="max-h-[260px] overflow-y-auto divide-y divide-[#F0F1F4]">
              {logs.map((entry) => (
                <div key={entry.id} className="px-5 py-2.5 flex items-start gap-3 text-xs">
                  <span className="font-mono text-[11px] text-[#7C7E8C] whitespace-nowrap shrink-0 tabular-nums pt-0.5">
                    {formatIstDateTime(entry.time)}
                  </span>
                  <span
                    className={`uppercase text-[10px] font-semibold w-12 shrink-0 pt-0.5 ${
                      entry.level === 'trade'
                        ? 'text-[#008B68]'
                        : entry.level === 'risk' || entry.level === 'error'
                        ? 'text-[#C94126]'
                        : entry.level === 'skip'
                        ? 'text-[#8A6500]'
                        : 'text-[#667085]'
                    }`}
                  >
                    {entry.level}
                  </span>
                  <span className="text-[#344054] leading-relaxed">{entry.message}</span>
                </div>
              ))}
            </div>
          </section>
        </div>
      </div>
    </div>
  );
}
