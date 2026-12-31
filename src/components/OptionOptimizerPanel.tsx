import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  CheckCircle2,
  Clock,
  RefreshCw,
  ShieldCheck,
  Sparkles,
  Zap,
} from 'lucide-react';
import {
  DEFAULT_OPTION_BT_CONFIG,
  OPTION_DTE_LABELS,
  OPTION_FILTER_LABELS,
  OPTION_STRIKE_LABELS,
  runOptionBacktest,
  type OptionDteMode,
  type OptionFilterMode,
  type OptionStrikeMode,
} from '../engine/optionBacktest';
import { formatInr, formatIstDateTime } from '../engine/indicators';
import type {
  Candle,
  StrategyId,
  StrategyParameters,
  StrategySignal,
  SymbolId,
  TimeframeId,
} from '../types/trading';

interface OptimizerRow {
  symbol: SymbolId;
  timeframe: '5m' | '15m';
  strategyId: StrategyId;
  strategyName: string;
  strikeMode: OptionStrikeMode;
  filterMode: OptionFilterMode;
  trades: number;
  wins: number;
  losses: number;
  winRate: number;
  profitFactor: number;
  grossOptPnlRs: number;
  thetaPaidRs: number;
  chargesRs: number;
  netOptPnlRs: number;
  avgR: number;
  maxDdRs: number;
  avgHoldMin: number;
  score: number;
  source: string;
}

interface OptimizerPayload {
  dteMode: OptionDteMode;
  ivPct: number;
  testedCombos: number;
  bestOverall: OptimizerRow | null;
  leaderboard: OptimizerRow[];
  byTimeBucket: Array<{
    id: string;
    label: string;
    windowIst: string;
    trades: number;
    winRate: number;
    thetaPaidRs: number;
    netOptPnlRs: number;
    avgHoldMin: number;
  }>;
  strikeComparison: Array<{
    strikeMode: OptionStrikeMode;
    trades: number;
    winRate: number;
    thetaPaidRs: number;
    chargesRs: number;
    netOptPnlRs: number;
  }>;
  filterComparison: Array<{
    filterMode: OptionFilterMode;
    trades: number;
    winRate: number;
    thetaPaidRs: number;
    netOptPnlRs: number;
  }>;
  recommendations: string[];
}

export interface OptionOptimizerPanelProps {
  candles: Candle[];
  signals: StrategySignal[];
  timeframe: TimeframeId;
  lotSize: number;
  params: StrategyParameters;
  enabledStrategies: StrategyId[];
  onApplyBestPreset?: (preset: {
    symbol: SymbolId;
    timeframe: '5m' | '15m';
    strategyId: StrategyId;
    skipMidday: boolean;
  }) => void;
}

const STRIKES: OptionStrikeMode[] = ['ITM1', 'ATM', 'OTM1'];
const DTES: OptionDteMode[] = ['0_1d', '2_3d', '4_6d'];
const FILTERS: OptionFilterMode[] = ['raw', 'skip_midday', 'time_stop', 'option_pro'];

export function OptionOptimizerPanel({
  candles,
  signals,
  timeframe,
  lotSize,
  params,
  enabledStrategies,
  onApplyBestPreset,
}: OptionOptimizerPanelProps) {
  const [strikeMode, setStrikeMode] = useState<OptionStrikeMode>('ITM1');
  const [dteMode, setDteMode] = useState<OptionDteMode>('2_3d');
  const [filterMode, setFilterMode] = useState<OptionFilterMode>('option_pro');
  const [ivPct, setIvPct] = useState<number>(13.5);
  const [optimizer, setOptimizer] = useState<OptimizerPayload | null>(null);
  const [loadingOpt, setLoadingOpt] = useState(false);
  const [optError, setOptError] = useState<string | null>(null);
  const [appliedMsg, setAppliedMsg] = useState<string | null>(null);

  const barMinutes = timeframe === '15m' ? 15 : timeframe === '1h' ? 60 : timeframe === '1d' ? 375 : 5;

  // Live option-buyer simulation on the currently loaded chart candles
  const currentOptionBt = useMemo(
    () =>
      runOptionBacktest(
        candles,
        signals,
        enabledStrategies,
        {
          ...DEFAULT_OPTION_BT_CONFIG,
          strikeMode,
          dteMode,
          filterMode,
          ivPct,
          lotSize,
          lots: Math.max(1, params.lots),
          capital: params.capital,
          brokerageRs: params.brokeragePerTrade,
          optionSlippagePts: Math.max(0.25, params.slippagePoints * 0.5),
          barMinutes,
          breakevenAtOneR: params.breakevenAtOneR,
        },
        params
      ),
    [candles, signals, enabledStrategies, strikeMode, dteMode, filterMode, ivPct, lotSize, params, barMinutes]
  );

  const runOptimizer = useCallback(async (targetDte: OptionDteMode = dteMode, targetIv: number = ivPct) => {
    setLoadingOpt(true);
    setOptError(null);
    try {
      const resp = await fetch(
        `/api/backtest/option-optimizer?dte=${encodeURIComponent(targetDte)}&iv=${encodeURIComponent(targetIv)}`,
        { cache: 'no-store' }
      );
      if (!resp.ok) throw new Error(`HTTP ${resp.status}`);
      const data = (await resp.json()) as OptimizerPayload;
      setOptimizer(data);
    } catch (err) {
      setOptError(err instanceof Error ? err.message : 'Option optimizer failed.');
    } finally {
      setLoadingOpt(false);
    }
  }, [dteMode, ivPct]);

  useEffect(() => {
    void runOptimizer(dteMode, ivPct);
    // Run once on mount; user can re-run whenever changing DTE/IV
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const handleApplyBest = () => {
    const best = optimizer?.bestOverall;
    if (!best || !onApplyBestPreset) return;
    onApplyBestPreset({
      symbol: best.symbol,
      timeframe: best.timeframe,
      strategyId: best.strategyId,
      skipMidday: best.filterMode === 'skip_midday' || best.filterMode === 'option_pro',
    });
    setAppliedMsg(
      `Applied ${best.symbol} ${best.timeframe} · ${best.strategyName} (${best.strikeMode}) to Algo Desk in PAPER mode.`
    );
  };

  return (
    <section className="rounded-xl border border-[#BFECE0] bg-white overflow-hidden">
      {/* Header */}
      <div className="px-5 py-4 border-b border-[#ECEDF0] bg-[#F4FCF9] flex flex-wrap items-center justify-between gap-3">
        <div>
          <div className="flex flex-wrap items-center gap-2">
            <Sparkles className="w-4 h-4 text-[#008B68]" />
            <h2 className="text-sm font-semibold text-[#1E2233]">
              Option Buyer Backtest Lab (Delta · Gamma · Theta · DTE · STT)
            </h2>
            <span className="text-[10px] font-semibold text-[#047857] bg-[#ECFDF5] border border-[#A7F3D0] rounded px-2 py-0.5">
              Realistic Option P&L
            </span>
          </div>
          <p className="mt-0.5 text-[11px] text-[#475467]">
            Tests ITM vs ATM vs OTM strikes, expiry theta bleed, midday chop filtering, and time-stops across NIFTY, BANKNIFTY & SENSEX.
          </p>
        </div>
        <button
          type="button"
          disabled={loadingOpt}
          onClick={() => void runOptimizer(dteMode, ivPct)}
          className="inline-flex items-center gap-1.5 rounded-lg bg-[#00B386] px-3.5 py-2 text-xs font-semibold text-white hover:bg-[#009E76] disabled:opacity-50 cursor-pointer"
        >
          <RefreshCw className={`w-3.5 h-3.5 ${loadingOpt ? 'animate-spin' : ''}`} />
          {loadingOpt ? 'Optimizing All Indices…' : 'Run All-Index Optimizer'}
        </button>
      </div>

      {/* Controls Bar */}
      <div className="px-5 py-3.5 border-b border-[#ECEDF0] bg-white flex flex-wrap items-center gap-4 text-xs">
        <div className="flex items-center gap-1.5">
          <span className="text-[#7C7E8C] font-medium">Strike:</span>
          <div className="inline-flex rounded-lg border border-[#E4E7EC] bg-[#F8F9FB] p-0.5">
            {STRIKES.map((s) => (
              <button
                key={s}
                type="button"
                onClick={() => setStrikeMode(s)}
                className={`px-2.5 py-1 rounded-md font-semibold cursor-pointer ${
                  strikeMode === s ? 'bg-[#1E2233] text-white' : 'text-[#475467] hover:text-[#1E2233]'
                }`}
                title={OPTION_STRIKE_LABELS[s].note}
              >
                {s} ({OPTION_STRIKE_LABELS[s].delta})
              </button>
            ))}
          </div>
        </div>

        <div className="flex items-center gap-1.5">
          <span className="text-[#7C7E8C] font-medium">DTE:</span>
          <select
            value={dteMode}
            onChange={(e) => setDteMode(e.target.value as OptionDteMode)}
            className="rounded-lg border border-[#D4D8E1] bg-white px-2.5 py-1.5 text-xs font-medium text-[#1E2233]"
          >
            {DTES.map((d) => (
              <option key={d} value={d}>{OPTION_DTE_LABELS[d]}</option>
            ))}
          </select>
        </div>

        <div className="flex items-center gap-1.5">
          <span className="text-[#7C7E8C] font-medium">Rule:</span>
          <select
            value={filterMode}
            onChange={(e) => setFilterMode(e.target.value as OptionFilterMode)}
            className="rounded-lg border border-[#D4D8E1] bg-white px-2.5 py-1.5 text-xs font-medium text-[#1E2233]"
          >
            {FILTERS.map((f) => (
              <option key={f} value={f}>{OPTION_FILTER_LABELS[f].label}</option>
            ))}
          </select>
        </div>

        <div className="flex items-center gap-1.5">
          <span className="text-[#7C7E8C] font-medium">IV %:</span>
          <input
            type="number"
            min={8}
            max={40}
            step={0.5}
            value={ivPct}
            onChange={(e) => setIvPct(Math.max(8, Math.min(40, Number(e.target.value) || 13.5)))}
            className="w-16 rounded-lg border border-[#D4D8E1] bg-white px-2 py-1 text-xs font-mono text-[#1E2233]"
          />
        </div>
      </div>

      {/* Live Option KPI Strip for Current Chart */}
      <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-px bg-[#ECEDF0] border-b border-[#ECEDF0]">
        {[
          {
            label: `Net Option P&L (${strikeMode})`,
            value: formatInr(currentOptionBt.netOptPnlRs),
            sub: `${currentOptionBt.returnPct >= 0 ? '+' : ''}${currentOptionBt.returnPct.toFixed(2)}% on cap`,
            tone: currentOptionBt.netOptPnlRs >= 0 ? 'text-[#008B68]' : 'text-[#C94126]',
          },
          {
            label: 'Theta Decay Paid',
            value: `-${formatInr(currentOptionBt.thetaPaidRs)}`,
            sub: `Avg hold ${currentOptionBt.avgHoldMin}m`,
            tone: 'text-[#B45309]',
          },
          {
            label: 'STT + Fees + Brok',
            value: `-${formatInr(currentOptionBt.chargesRs)}`,
            sub: `${currentOptionBt.totalTrades} trades`,
            tone: 'text-[#667085]',
          },
          {
            label: 'Option Win Rate',
            value: `${currentOptionBt.winRate.toFixed(1)}%`,
            sub: `${currentOptionBt.wins}W / ${currentOptionBt.losses}L / ${currentOptionBt.breakevens}BE`,
            tone: 'text-[#1E2233]',
          },
          {
            label: 'Profit Factor',
            value: currentOptionBt.profitFactor.toFixed(2),
            sub: `Exp ${formatInr(currentOptionBt.expectancyRs)}/tr`,
            tone: currentOptionBt.profitFactor >= 1.2 ? 'text-[#008B68]' : 'text-[#C94126]',
          },
          {
            label: 'Max Option DD',
            value: formatInr(currentOptionBt.maxDdRs),
            sub: `${currentOptionBt.maxDdPct.toFixed(2)}%`,
            tone: 'text-[#C94126]',
          },
        ].map((k) => (
          <div key={k.label} className="bg-white px-4 py-3">
            <div className="text-[10px] font-medium text-[#7C7E8C]">{k.label}</div>
            <div className={`mt-0.5 text-base font-bold font-mono tabular-nums ${k.tone}`}>{k.value}</div>
            <div className="text-[10px] text-[#98A2B3] font-mono tabular-nums">{k.sub}</div>
          </div>
        ))}
      </div>

      {/* Optimizer Results */}
      <div className="p-5 space-y-5">
        {optError && (
          <div className="rounded-lg border border-[#FECACA] bg-[#FEF2F2] px-3 py-2 text-xs text-[#B91C1C]">
            {optError}
          </div>
        )}

        {appliedMsg && (
          <div className="flex items-center gap-2 rounded-lg border border-[#A7F3D0] bg-[#ECFDF5] px-3.5 py-2.5 text-xs font-medium text-[#047857]">
            <CheckCircle2 className="w-4 h-4 shrink-0" />
            {appliedMsg}
          </div>
        )}

        {optimizer?.bestOverall && (
          <div className="rounded-xl border border-[#A7F3D0] bg-[#ECFDF5] p-4 flex flex-wrap items-center justify-between gap-4">
            <div className="space-y-1">
              <div className="inline-flex items-center gap-1.5 text-[11px] font-bold uppercase tracking-wide text-[#047857]">
                <Zap className="w-3.5 h-3.5" />
                Best Verified Option Setup ({optimizer.testedCombos} combos tested on live candles)
              </div>
              <div className="text-base font-bold text-[#1E2233]">
                {optimizer.bestOverall.symbol} {optimizer.bestOverall.timeframe} · {optimizer.bestOverall.strategyName} ·{' '}
                {optimizer.bestOverall.strikeMode} · {optimizer.bestOverall.filterMode.replaceAll('_', ' ')}
              </div>
              <div className="text-xs font-mono tabular-nums text-[#065F46]">
                {optimizer.bestOverall.trades} trades · {optimizer.bestOverall.winRate}% WR · PF{' '}
                {optimizer.bestOverall.profitFactor.toFixed(2)} · Theta -{formatInr(optimizer.bestOverall.thetaPaidRs)} ·{' '}
                <strong>Net {formatInr(optimizer.bestOverall.netOptPnlRs)}</strong>
              </div>
            </div>
            {onApplyBestPreset && (
              <button
                type="button"
                onClick={handleApplyBest}
                className="inline-flex items-center gap-1.5 rounded-lg bg-[#1E2233] px-4 py-2 text-xs font-semibold text-white hover:bg-[#313850] cursor-pointer whitespace-nowrap"
              >
                <ShieldCheck className="w-3.5 h-3.5" />
                Apply Best to Paper Algo →
              </button>
            )}
          </div>
        )}

        {/* Actionable Takeaways */}
        {optimizer && optimizer.recommendations.length > 0 && (
          <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
            {optimizer.recommendations.map((rec, i) => (
              <div key={i} className="rounded-lg border border-[#ECEDF0] bg-[#FAFBFC] px-3.5 py-2.5 text-xs text-[#344054]">
                <span className="font-bold text-[#008B68] mr-1.5">#{i + 1}</span>
                {rec}
              </div>
            ))}
          </div>
        )}

        {/* Time-of-Day + Strike Comparison + Filter Comparison */}
        {optimizer && (
          <div className="grid grid-cols-1 lg:grid-cols-3 gap-4">
            {/* Time-of-Day Window Edge */}
            <div className="rounded-xl border border-[#ECEDF0] overflow-hidden">
              <div className="px-3.5 py-2.5 bg-[#F8F9FB] border-b border-[#ECEDF0] flex items-center gap-1.5 text-xs font-semibold text-[#1E2233]">
                <Clock className="w-3.5 h-3.5 text-[#008B68]" />
                Best Trading Hours (Raw ATM)
              </div>
              <table className="w-full text-[11px]">
                <thead className="text-[#7C7E8C] border-b border-[#ECEDF0]">
                  <tr>
                    <th className="px-3 py-2 text-left font-medium">Window (IST)</th>
                    <th className="px-2 py-2 text-right font-medium">WR</th>
                    <th className="px-3 py-2 text-right font-medium">Net P&L</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#F0F1F4] font-mono tabular-nums">
                  {optimizer.byTimeBucket.map((b) => (
                    <tr key={b.id} className={b.netOptPnlRs < 0 ? 'bg-[#FEF2F2]/40' : ''}>
                      <td className="px-3 py-2 font-sans">
                        <div className="font-semibold text-[#1E2233]">{b.label}</div>
                        <div className="text-[10px] text-[#7C7E8C]">{b.windowIst} · {b.trades}tr</div>
                      </td>
                      <td className="px-2 py-2 text-right">{b.winRate}%</td>
                      <td className={`px-3 py-2 text-right font-bold ${b.netOptPnlRs >= 0 ? 'text-[#008B68]' : 'text-[#C94126]'}`}>
                        {formatInr(b.netOptPnlRs)}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>

            {/* Strike Comparison */}
            <div className="rounded-xl border border-[#ECEDF0] overflow-hidden">
              <div className="px-3.5 py-2.5 bg-[#F8F9FB] border-b border-[#ECEDF0] text-xs font-semibold text-[#1E2233]">
                ITM vs ATM vs OTM (Option Pro)
              </div>
              <table className="w-full text-[11px]">
                <thead className="text-[#7C7E8C] border-b border-[#ECEDF0]">
                  <tr>
                    <th className="px-3 py-2 text-left font-medium">Strike</th>
                    <th className="px-2 py-2 text-right font-medium">Theta</th>
                    <th className="px-3 py-2 text-right font-medium">Net P&L</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#F0F1F4] font-mono tabular-nums">
                  {optimizer.strikeComparison.map((s) => (
                    <tr key={s.strikeMode}>
                      <td className="px-3 py-2 font-sans">
                        <div className="font-semibold text-[#1E2233]">
                          {s.strikeMode} ({OPTION_STRIKE_LABELS[s.strikeMode].delta})
                        </div>
                        <div className="text-[10px] text-[#7C7E8C]">{s.winRate}% WR · {s.trades}tr</div>
                      </td>
                      <td className="px-2 py-2 text-right text-[#B45309]">-{formatInr(s.thetaPaidRs)}</td>
                      <td className={`px-3 py-2 text-right font-bold ${s.netOptPnlRs >= 0 ? 'text-[#008B68]' : 'text-[#C94126]'}`}>
                        {formatInr(s.netOptPnlRs)}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>

            {/* Filter Comparison */}
            <div className="rounded-xl border border-[#ECEDF0] overflow-hidden">
              <div className="px-3.5 py-2.5 bg-[#F8F9FB] border-b border-[#ECEDF0] text-xs font-semibold text-[#1E2233]">
                Filter Impact (ITM1 Across Indices)
              </div>
              <table className="w-full text-[11px]">
                <thead className="text-[#7C7E8C] border-b border-[#ECEDF0]">
                  <tr>
                    <th className="px-3 py-2 text-left font-medium">Filter</th>
                    <th className="px-2 py-2 text-right font-medium">WR</th>
                    <th className="px-3 py-2 text-right font-medium">Net P&L</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#F0F1F4] font-mono tabular-nums">
                  {optimizer.filterComparison.map((f) => (
                    <tr key={f.filterMode}>
                      <td className="px-3 py-2 font-sans">
                        <div className="font-semibold text-[#1E2233]">{OPTION_FILTER_LABELS[f.filterMode].label}</div>
                        <div className="text-[10px] text-[#7C7E8C]">{f.trades}tr · Theta -{formatInr(f.thetaPaidRs)}</div>
                      </td>
                      <td className="px-2 py-2 text-right">{f.winRate}%</td>
                      <td className={`px-3 py-2 text-right font-bold ${f.netOptPnlRs >= 0 ? 'text-[#008B68]' : 'text-[#C94126]'}`}>
                        {formatInr(f.netOptPnlRs)}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        )}

        {/* Top 10 Ranked Leaderboard */}
        {optimizer && optimizer.leaderboard.length > 0 && (
          <div className="rounded-xl border border-[#ECEDF0] overflow-hidden">
            <div className="px-4 py-2.5 bg-[#F8F9FB] border-b border-[#ECEDF0] flex items-center justify-between">
              <span className="text-xs font-semibold text-[#1E2233]">
                Top 10 Option Setups Leaderboard (After Theta & Charges)
              </span>
              <span className="text-[10px] text-[#7C7E8C]">Min 3 trades · {OPTION_DTE_LABELS[optimizer.dteMode]} · IV {optimizer.ivPct}%</span>
            </div>
            <div className="overflow-x-auto">
              <table className="w-full min-w-[760px] text-xs">
                <thead className="bg-[#FAFBFC] border-b border-[#ECEDF0] text-[#7C7E8C]">
                  <tr>
                    <th className="px-4 py-2 text-left font-medium">#</th>
                    <th className="px-3 py-2 text-left font-medium">Index / TF</th>
                    <th className="px-3 py-2 text-left font-medium">Strategy</th>
                    <th className="px-3 py-2 text-left font-medium">Strike · Rule</th>
                    <th className="px-3 py-2 text-right font-medium">Trades</th>
                    <th className="px-3 py-2 text-right font-medium">WR</th>
                    <th className="px-3 py-2 text-right font-medium">PF</th>
                    <th className="px-3 py-2 text-right font-medium">Theta</th>
                    <th className="px-4 py-2 text-right font-medium">Net Opt P&L</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#F0F1F4] font-mono tabular-nums">
                  {optimizer.leaderboard.slice(0, 10).map((row, idx) => (
                    <tr
                      key={`${row.symbol}-${row.timeframe}-${row.strategyId}-${row.strikeMode}-${row.filterMode}`}
                      className={idx === 0 ? 'bg-[#F4FCF9]' : 'hover:bg-[#F8F9FB]'}
                    >
                      <td className="px-4 py-2 font-bold text-[#008B68]">{idx + 1}</td>
                      <td className="px-3 py-2 font-sans font-semibold text-[#1E2233]">
                        {row.symbol} <span className="text-[#7C7E8C] font-normal">{row.timeframe}</span>
                      </td>
                      <td className="px-3 py-2 font-sans text-[#344054]">{row.strategyName}</td>
                      <td className="px-3 py-2 font-sans text-[11px] text-[#475467]">
                        {row.strikeMode} · {row.filterMode.replaceAll('_', ' ')}
                      </td>
                      <td className="px-3 py-2 text-right">{row.trades}</td>
                      <td className="px-3 py-2 text-right font-semibold">{row.winRate}%</td>
                      <td className="px-3 py-2 text-right">{row.profitFactor.toFixed(2)}</td>
                      <td className="px-3 py-2 text-right text-[#B45309]">-{formatInr(row.thetaPaidRs)}</td>
                      <td className={`px-4 py-2 text-right font-bold ${row.netOptPnlRs >= 0 ? 'text-[#008B68]' : 'text-[#C94126]'}`}>
                        {formatInr(row.netOptPnlRs)}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        )}

        {/* Current Chart Option Trades Preview */}
        {currentOptionBt.trades.length > 0 && (
          <div className="rounded-xl border border-[#ECEDF0] overflow-hidden">
            <div className="px-4 py-2.5 bg-[#F8F9FB] border-b border-[#ECEDF0] flex items-center justify-between">
              <span className="text-xs font-semibold text-[#1E2233]">
                Simulated Option Ledger on Current Chart ({currentOptionBt.trades.length} trades)
              </span>
              <span className="text-[10px] text-[#7C7E8C]">Includes option slippage, theta decay & STT/exchange charges</span>
            </div>
            <div className="overflow-x-auto max-h-64">
              <table className="w-full min-w-[760px] text-[11px]">
                <thead className="bg-[#FAFBFC] border-b border-[#ECEDF0] text-[#7C7E8C] sticky top-0">
                  <tr>
                    <th className="px-3 py-2 text-left font-medium">Entry (IST)</th>
                    <th className="px-3 py-2 text-left font-medium">Strategy</th>
                    <th className="px-2 py-2 text-center font-medium">Side</th>
                    <th className="px-2 py-2 text-right font-medium">Hold</th>
                    <th className="px-2 py-2 text-right font-medium">Opt In→Out</th>
                    <th className="px-2 py-2 text-right font-medium">Theta</th>
                    <th className="px-2 py-2 text-right font-medium">Fees</th>
                    <th className="px-3 py-2 text-right font-medium">Net P&L</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#F0F1F4] font-mono tabular-nums">
                  {currentOptionBt.trades.slice().reverse().slice(0, 15).map((t) => (
                    <tr key={t.id} className="hover:bg-[#F8F9FB]">
                      <td className="px-3 py-2 font-sans text-[#475467] whitespace-nowrap">{formatIstDateTime(t.entryTime)}</td>
                      <td className="px-3 py-2 font-sans text-[#1E2233]">{t.strategyName}</td>
                      <td className={`px-2 py-2 text-center font-bold ${t.optionType === 'CE' ? 'text-[#008B68]' : 'text-[#C94126]'}`}>
                        {t.optionType}
                      </td>
                      <td className="px-2 py-2 text-right text-[#667085]">{t.holdMinutes}m</td>
                      <td className="px-2 py-2 text-right">₹{t.entryOptPrice.toFixed(1)}→₹{t.exitOptPrice.toFixed(1)}</td>
                      <td className="px-2 py-2 text-right text-[#B45309]">-{formatInr(t.thetaPaidRs)}</td>
                      <td className="px-2 py-2 text-right text-[#7C7E8C]">-{formatInr(t.chargesRs)}</td>
                      <td className={`px-3 py-2 text-right font-bold ${t.netOptPnlRs >= 0 ? 'text-[#008B68]' : 'text-[#C94126]'}`}>
                        {t.netOptPnlRs >= 0 ? '+' : ''}{formatInr(t.netOptPnlRs)}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        )}
      </div>
    </section>
  );
}
