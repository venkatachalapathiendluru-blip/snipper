import { ArrowDownRight, ArrowUpRight, Minus, Target, ShieldAlert, FlaskConical } from 'lucide-react';
import {
  deriveSnipperRecord,
  SNIPPER_FACTOR,
  SNIPPER_FORMULAS,
  type SnipperFormulaId,
  type SnipperRecord,
} from '../engine/snipper';

export interface FormulaComparisonRow {
  formula: SnipperFormulaId;
  label: string;
  trades: number;
  winRate: number;
  avgRR: number;
  totalR: number;
  netR: number;
  trainR: number;
  holdoutR: number;
  netPoints: number;
  bothInnerPct: number;
  closeInsidePct: number;
}

export interface SnipperLevelStatsPayload {
  symbol: string;
  formula?: SnipperFormulaId;
  splitDate?: string;
  source: string;
  matched: number;
  lastClose: number | null;
  stats: {
    touchH2: number;
    touchH2Pct: number;
    touchH1: number;
    touchH1Pct: number;
    touchL2: number;
    touchL2Pct: number;
    touchL1: number;
    touchL1Pct: number;
    rejectH1: number;
    rejectL1: number;
    closeInsideOuter: number;
    closeInsideOuterPct: number;
    breakH2Count: number;
    breakH2ToH1: number;
    breakH2ToH1Pct: number;
    breakL2Count: number;
    breakL2ToL1: number;
    breakL2ToL1Pct: number;
  };
  formulaComparison?: FormulaComparisonRow[];
  perDate: Record<
    string,
    {
      dayHigh: number;
      dayLow: number;
      dayClose: number;
      hitH2: boolean;
      hitH1: boolean;
      hitL2: boolean;
      hitL1: boolean;
    }
  >;
}

export interface EnhancedSnipperVariant {
  id: string;
  label: string;
  rule: string;
  trades: number;
  wins: number;
  losses: number;
  breakevens: number;
  winRate: number;
  profitFactor: number;
  totalR: number;
  avgR: number;
  netPoints: number;
  maxDdR: number;
}

export interface EnhancedSnipperPayload {
  symbol: string;
  source: string;
  sessionsTested: number;
  unit: string;
  bestVariantId: string;
  results: EnhancedSnipperVariant[];
}

interface SnipperLevelsLadderProps {
  record: SnipperRecord;
  formula: SnipperFormulaId;
  onFormulaChange: (formula: SnipperFormulaId) => void;
  statsPayload: SnipperLevelStatsPayload | null;
  enhancedBacktest?: EnhancedSnipperPayload | null;
  statsLoading: boolean;
}

const fmt = (n: number, digits = 2) =>
  n.toLocaleString('en-IN', { minimumFractionDigits: digits, maximumFractionDigits: digits });

const fmtR = (n: number) => `${n >= 0 ? '+' : ''}${n.toFixed(1)}R`;

const FORMULA_ORDER: SnipperFormulaId[] = ['classic_pivot', 'hybrid_2611', 'original_2611'];

export function SnipperLevelsLadder({
  record,
  formula,
  onFormulaChange,
  statsPayload,
  enhancedBacktest,
  statsLoading,
}: SnipperLevelsLadderProps) {
  const lv = deriveSnipperRecord(record, SNIPPER_FACTOR, formula);
  const formulaMeta = SNIPPER_FORMULAS[formula];
  const centerLabel = lv.centerLabel;
  const centerFullName = centerLabel === 'Pivot' ? 'Classic Pivot (H+L+C)/3' : 'Fundflow Pivot Strike';
  const spot = statsPayload?.lastClose ?? record.close;
  const stats = statsPayload?.stats;
  const matched = statsPayload?.matched ?? 0;
  const comparison = statsPayload?.formulaComparison ?? [];

  const span = Math.max(1, lv.high1 - lv.low1);
  const spotPct = Math.max(0, Math.min(100, ((spot - lv.low1) / span) * 100));

  const zoneInfo =
    spot > lv.high1
      ? {
          title: 'Above H1 (Extended Bullish)',
          tone: 'text-[#008B68]',
          bg: 'bg-[#EBFCF7] border-[#BFECE0]',
          action: `Watch for H1 (${fmt(lv.high1)}) exhaustion/rejection back inside, or trail existing CE stops tightly.`,
          Icon: ArrowUpRight,
        }
      : spot > lv.high2
      ? {
          title: 'H2 → H1 Bullish Expansion Zone',
          tone: 'text-[#008B68]',
          bg: 'bg-[#EBFCF7] border-[#BFECE0]',
          action: `Spot is ${fmt(spot - lv.high2)} pts above H2. Upside target H1 (${fmt(lv.high1)}, ${fmt(lv.high1 - spot)} pts away). Invalidation below ${centerLabel} (${fmt(lv.center)}).`,
          Icon: ArrowUpRight,
        }
      : spot >= lv.low2
      ? {
          title: 'Inside L2 – H2 (Neutral Chop Zone)',
          tone: 'text-[#8A6500]',
          bg: 'bg-[#FFF8E8] border-[#F6D98A]',
          action: `Wait for a completed 15m close above H2 (${fmt(lv.high2)}, +${fmt(lv.high2 - spot)} pts) for CE or below L2 (${fmt(lv.low2)}, -${fmt(spot - lv.low2)} pts) for PE.`,
          Icon: Minus,
        }
      : spot >= lv.low1
      ? {
          title: 'L2 → L1 Bearish Expansion Zone',
          tone: 'text-[#C94126]',
          bg: 'bg-[#FEF2F0] border-[#F6C8BF]',
          action: `Spot is ${fmt(lv.low2 - spot)} pts below L2. Downside target L1 (${fmt(lv.low1)}, ${fmt(spot - lv.low1)} pts away). Invalidation above ${centerLabel} (${fmt(lv.center)}).`,
          Icon: ArrowDownRight,
        }
      : {
          title: 'Below L1 (Extended Bearish)',
          tone: 'text-[#C94126]',
          bg: 'bg-[#FEF2F0] border-[#F6C8BF]',
          action: `Watch for L1 (${fmt(lv.low1)}) rejection back inside, or trail existing PE stops tightly.`,
          Icon: ArrowDownRight,
        };

  const rows = [
    {
      code: 'H1',
      label: formula === 'classic_pivot' ? 'Outer High (R2) / Target 2' : 'Outer High / Target 2',
      price: lv.high1,
      diff: lv.high1 - lv.center,
      role: 'Exhaustion / Book CE',
      hitText: matched > 0 && stats ? `${stats.touchH1}/${matched} (${stats.touchH1Pct}%)` : '—',
      subHit: stats && stats.touchH1 > 0 ? `Rej ${stats.rejectH1}/${stats.touchH1}` : '',
      color: 'text-[#006B50]',
      barColor: 'bg-[#008B68]',
      emphasis: false,
    },
    {
      code: 'H2',
      label: formula === 'classic_pivot' ? 'Breakout Trigger (R1) / T1' : 'Breakout Trigger / Target 1',
      price: lv.high2,
      diff: lv.high2 - lv.center,
      role: '15m Close > H2 → CE',
      hitText: matched > 0 && stats ? `${stats.touchH2}/${matched} (${stats.touchH2Pct}%)` : '—',
      subHit:
        stats && stats.breakH2Count > 0
          ? `→ H1 ${stats.breakH2ToH1}/${stats.breakH2Count} (${stats.breakH2ToH1Pct}%)`
          : '',
      color: 'text-[#008B68]',
      barColor: 'bg-[#00B386]',
      emphasis: true,
    },
    {
      code: centerLabel === 'Pivot' ? 'P' : 'FF',
      label: centerFullName,
      price: lv.center,
      diff: 0,
      role: `SNIPPER ${fmt(lv.sniper, 2)}`,
      hitText: 'Center',
      subHit: `±${fmt(lv.high2 - lv.center, 1)} inner`,
      color: 'text-[#1E2233]',
      barColor: 'bg-[#667085]',
      emphasis: false,
    },
    {
      code: 'L2',
      label: formula === 'classic_pivot' ? 'Breakdown Trigger (S1) / T1' : 'Breakdown Trigger / Target 1',
      price: lv.low2,
      diff: lv.low2 - lv.center,
      role: '15m Close < L2 → PE',
      hitText: matched > 0 && stats ? `${stats.touchL2}/${matched} (${stats.touchL2Pct}%)` : '—',
      subHit:
        stats && stats.breakL2Count > 0
          ? `→ L1 ${stats.breakL2ToL1}/${stats.breakL2Count} (${stats.breakL2ToL1Pct}%)`
          : '',
      color: 'text-[#C94126]',
      barColor: 'bg-[#EB5B3C]',
      emphasis: true,
    },
    {
      code: 'L1',
      label: formula === 'classic_pivot' ? 'Outer Low (S2) / Target 2' : 'Outer Low / Target 2',
      price: lv.low1,
      diff: lv.low1 - lv.center,
      role: 'Exhaustion / Book PE',
      hitText: matched > 0 && stats ? `${stats.touchL1}/${matched} (${stats.touchL1Pct}%)` : '—',
      subHit: stats && stats.touchL1 > 0 ? `Rej ${stats.rejectL1}/${stats.touchL1}` : '',
      color: 'text-[#A6321B]',
      barColor: 'bg-[#C94126]',
      emphasis: false,
    },
  ];

  const ZoneIcon = zoneInfo.Icon;

  return (
    <div className="space-y-4">
      {/* Formula Selector Bar */}
      <div className="flex flex-wrap items-center justify-between gap-3 bg-white border border-[#ECEDF0] rounded-xl px-4 py-2.5">
        <div className="flex items-center gap-2 text-xs text-[#667085]">
          <FlaskConical className="w-3.5 h-3.5 text-[#008B68]" />
          <span className="font-medium text-[#1E2233]">Level Formula</span>
          <span className="hidden sm:inline text-[#7C7E8C]">· Backtested on real 15m sessions</span>
        </div>
        <div className="inline-flex items-center gap-1 rounded-lg border border-[#ECEDF0] bg-[#F8F9FB] p-0.5">
          {FORMULA_ORDER.map((fid) => {
            const active = fid === formula;
            return (
              <button
                key={fid}
                type="button"
                onClick={() => onFormulaChange(fid)}
                className={`px-3 py-1 rounded-md text-xs font-medium transition-colors cursor-pointer whitespace-nowrap ${
                  active
                    ? 'bg-[#1E2233] text-white'
                    : 'text-[#667085] hover:text-[#1E2233]'
                }`}
              >
                {SNIPPER_FORMULAS[fid].shortLabel}
                {fid === 'classic_pivot' ? ' (Best)' : ''}
              </button>
            );
          })}
        </div>
      </div>

      {/* Live Zone Banner */}
      <div className={`rounded-xl border px-5 py-3.5 flex flex-wrap items-center justify-between gap-3 ${zoneInfo.bg}`}>
        <div className="flex items-start gap-2.5 min-w-0">
          <ZoneIcon className={`w-4 h-4 shrink-0 mt-0.5 ${zoneInfo.tone}`} />
          <div className="min-w-0">
            <div className={`text-sm font-semibold ${zoneInfo.tone}`}>{zoneInfo.title}</div>
            <p className="text-xs text-[#344054] mt-0.5">{zoneInfo.action}</p>
          </div>
        </div>
        <div className="text-right font-mono tabular-nums shrink-0">
          <div className="text-[10px] font-sans text-[#667085]">
            {statsPayload?.lastClose ? 'Latest Spot' : 'Prior Close'}
          </div>
          <div className="text-base font-semibold text-[#1E2233]">{fmt(spot)}</div>
        </div>
      </div>

      {/* Main Price Ladder + Visual Range Gauge */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-4 items-stretch">
        {/* Ladder Table */}
        <section className="lg:col-span-8 bg-white border border-[#ECEDF0] rounded-xl overflow-hidden">
          <div className="px-5 py-3.5 border-b border-[#ECEDF0] flex items-center justify-between gap-2">
            <div>
              <h2 className="text-sm font-semibold text-[#1E2233]">
                H1 · H2 · {centerLabel} · L2 · L1 Map
              </h2>
              <p className="text-[11px] text-[#7C7E8C]">{formulaMeta.formulaText}</p>
            </div>
            {statsLoading && (
              <span className="text-[11px] text-[#7C7E8C] shrink-0">Updating…</span>
            )}
          </div>
          <div className="overflow-x-auto">
            <table className="w-full text-xs text-left">
              <thead className="bg-[#F8F9FB] text-[#7C7E8C] border-b border-[#ECEDF0]">
                <tr>
                  <th className="px-4 py-2.5 font-medium">Level</th>
                  <th className="px-3 py-2.5 font-medium text-right">Price</th>
                  <th className="px-3 py-2.5 font-medium text-right">vs {centerLabel}</th>
                  <th className="px-3 py-2.5 font-medium">Rule / Role</th>
                  <th className="px-4 py-2.5 font-medium text-right">
                    {matched > 0 ? `${matched}d Hit Rate` : 'History'}
                  </th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#F0F1F4]">
                {rows.map((row) => (
                  <tr
                    key={row.code}
                    className={row.emphasis ? 'bg-[#FAFBFC] hover:bg-[#F3F5F8]' : 'hover:bg-[#F8F9FB]'}
                  >
                    <td className="px-4 py-3 whitespace-nowrap">
                      <div className="flex items-center gap-2.5">
                        <span className={`w-1 h-6 rounded-full ${row.barColor}`} />
                        <div>
                          <div className={`font-mono font-bold text-xs ${row.color}`}>{row.code}</div>
                          <div className="text-[10px] text-[#7C7E8C]">{row.label}</div>
                        </div>
                      </div>
                    </td>
                    <td className={`px-3 py-3 text-right font-mono tabular-nums font-semibold ${row.color}`}>
                      {fmt(row.price)}
                    </td>
                    <td className="px-3 py-3 text-right font-mono tabular-nums text-[#667085]">
                      {row.diff === 0 ? '0.00' : `${row.diff > 0 ? '+' : ''}${fmt(row.diff)}`}
                    </td>
                    <td className="px-3 py-3 text-[#344054] font-medium whitespace-nowrap">
                      {row.role}
                    </td>
                    <td className="px-4 py-3 text-right font-mono tabular-nums whitespace-nowrap">
                      <div className="font-semibold text-[#1E2233]">{row.hitText}</div>
                      {row.subHit && (
                        <div className="text-[10px] text-[#7C7E8C]">{row.subHit}</div>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>

        {/* Right: CE / PE Trade Plan + Visual Band Position */}
        <section className="lg:col-span-4 bg-white border border-[#ECEDF0] rounded-xl p-5 flex flex-col justify-between gap-5">
          <div className="space-y-3">
            <h3 className="text-sm font-semibold text-[#1E2233]">Execution Playbook</h3>

            <div className="p-3 rounded-lg border border-[#BFECE0] bg-[#F4FCF9] space-y-1">
              <div className="flex items-center gap-1.5 text-xs font-semibold text-[#008B68]">
                <Target className="w-3.5 h-3.5" />
                Bullish (CE) Setup
              </div>
              <p className="text-[11px] text-[#344054] leading-relaxed font-mono tabular-nums">
                Entry: 15m close &gt; <b>{fmt(lv.high2)}</b> (H2)<br />
                Target: <b>{fmt(lv.high1)}</b> (H1) · +{fmt(lv.high1 - lv.high2)} pts<br />
                Stop: <b>{fmt(lv.center)}</b> ({centerLabel})
              </p>
            </div>

            <div className="p-3 rounded-lg border border-[#F6C8BF] bg-[#FFF7F5] space-y-1">
              <div className="flex items-center gap-1.5 text-xs font-semibold text-[#C94126]">
                <ShieldAlert className="w-3.5 h-3.5" />
                Bearish (PE) Setup
              </div>
              <p className="text-[11px] text-[#344054] leading-relaxed font-mono tabular-nums">
                Entry: 15m close &lt; <b>{fmt(lv.low2)}</b> (L2)<br />
                Target: <b>{fmt(lv.low1)}</b> (L1) · +{fmt(lv.low2 - lv.low1)} pts<br />
                Stop: <b>{fmt(lv.center)}</b> ({centerLabel})
              </p>
            </div>
          </div>

          {/* Horizontal Band Gauge */}
          <div className="space-y-2 pt-3 border-t border-[#ECEDF0]">
            <div className="flex items-center justify-between text-[11px] text-[#7C7E8C]">
              <span>Spot position inside L1 – H1</span>
              <span className="font-mono text-[#1E2233] font-semibold">
                {matched > 0 && stats ? `${stats.closeInsideOuterPct}% stay inside` : `${fmt(span, 0)} pt band`}
              </span>
            </div>
            <div className="relative h-3 rounded-full bg-gradient-to-r from-[#FCDAD3] via-[#F2F4F7] to-[#CCF2E6] border border-[#ECEDF0]">
              <div
                className="absolute top-1/2 -translate-y-1/2 -translate-x-1/2 w-3.5 h-3.5 rounded-full bg-[#1E2233] border-2 border-white shadow-sm"
                style={{ left: `${spotPct}%` }}
                title={`Spot ${fmt(spot)}`}
              />
            </div>
            <div className="flex justify-between font-mono text-[10px] tabular-nums text-[#7C7E8C]">
              <span>L1 {fmt(lv.low1, 0)}</span>
              <span>
                {centerLabel} {fmt(lv.center, 0)}
              </span>
              <span>H1 {fmt(lv.high1, 0)}</span>
            </div>
          </div>
        </section>
      </div>

      {/* Past Data Formula Comparison Table */}
      {comparison.length > 0 && (
        <section className="bg-white border border-[#ECEDF0] rounded-xl overflow-hidden">
          <div className="px-5 py-3.5 border-b border-[#ECEDF0] flex flex-wrap items-center justify-between gap-2">
            <div>
              <h3 className="text-sm font-semibold text-[#1E2233]">
                Past Data Formula Test ({matched} {statsPayload?.symbol} Sessions)
              </h3>
              <p className="text-[11px] text-[#7C7E8C]">
                Rule: first 15m close between H2–H1 (CE) or L2–L1 (PE) → Target H1/L1 · Stop Center · EOD exit. Holdout starts {statsPayload?.splitDate ?? 'mid-month'}.
              </p>
            </div>
            <span className="text-[11px] text-[#8A6500] bg-[#FFF8E8] border border-[#F6D98A] rounded-md px-2.5 py-1">
              Small Dec sample · re-test as more days save
            </span>
          </div>
          <div className="overflow-x-auto">
            <table className="w-full min-w-[760px] text-xs text-left">
              <thead className="bg-[#F8F9FB] text-[#7C7E8C] border-b border-[#ECEDF0]">
                <tr>
                  <th className="px-4 py-2.5 font-medium">Formula</th>
                  <th className="px-3 py-2.5 font-medium text-right">Trades</th>
                  <th className="px-3 py-2.5 font-medium text-right">Win Rate</th>
                  <th className="px-3 py-2.5 font-medium text-right">Avg R:R</th>
                  <th className="px-3 py-2.5 font-medium text-right">Train</th>
                  <th className="px-3 py-2.5 font-medium text-right">Holdout</th>
                  <th className="px-3 py-2.5 font-medium text-right">Net R (after slip)</th>
                  <th className="px-3 py-2.5 font-medium text-right">Whipsaw</th>
                  <th className="px-4 py-2.5 font-medium text-right">Close in L1–H1</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#F0F1F4] font-mono tabular-nums">
                {comparison.map((row) => {
                  const selected = row.formula === formula;
                  return (
                    <tr
                      key={row.formula}
                      onClick={() => onFormulaChange(row.formula)}
                      className={`cursor-pointer transition-colors ${
                        selected ? 'bg-[#F4FCF9]' : 'hover:bg-[#F8F9FB]'
                      }`}
                    >
                      <td className="px-4 py-2.5 font-sans font-medium text-[#1E2233] whitespace-nowrap">
                        {row.label}
                        {selected && (
                          <span className="ml-2 text-[10px] font-semibold text-[#008B68]">Active</span>
                        )}
                      </td>
                      <td className="px-3 py-2.5 text-right text-[#44475B]">{row.trades}</td>
                      <td className="px-3 py-2.5 text-right font-semibold text-[#1E2233]">
                        {row.winRate}%
                      </td>
                      <td className="px-3 py-2.5 text-right text-[#667085]">{row.avgRR.toFixed(2)}</td>
                      <td
                        className={`px-3 py-2.5 text-right ${
                          row.trainR >= 0 ? 'text-[#008B68]' : 'text-[#C94126]'
                        }`}
                      >
                        {fmtR(row.trainR)}
                      </td>
                      <td
                        className={`px-3 py-2.5 text-right font-semibold ${
                          row.holdoutR >= 0 ? 'text-[#008B68]' : 'text-[#C94126]'
                        }`}
                      >
                        {fmtR(row.holdoutR)}
                      </td>
                      <td
                        className={`px-3 py-2.5 text-right font-semibold ${
                          row.netR >= 0 ? 'text-[#008B68]' : 'text-[#C94126]'
                        }`}
                      >
                        {fmtR(row.netR)}{' '}
                        <span className="text-[10px] font-normal text-[#7C7E8C]">
                          ({row.netPoints >= 0 ? '+' : ''}
                          {row.netPoints}pt)
                        </span>
                      </td>
                      <td className="px-3 py-2.5 text-right text-[#667085]">{row.bothInnerPct}%</td>
                      <td className="px-4 py-2.5 text-right text-[#1E2233]">
                        {row.closeInsidePct}%
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </section>
      )}

      {/* Enhanced Success-Ratio Filters Backtest */}
      {enhancedBacktest && enhancedBacktest.results.length > 0 && (
        <section className="bg-white border border-[#ECEDF0] rounded-xl overflow-hidden">
          <div className="px-5 py-3.5 border-b border-[#ECEDF0] flex flex-wrap items-center justify-between gap-2">
            <div>
              <h3 className="text-sm font-semibold text-[#1E2233]">
                SNIPPER Success-Ratio Upgrade Test ({enhancedBacktest.sessionsTested} {enhancedBacktest.symbol} Sessions)
              </h3>
              <p className="text-[11px] text-[#7C7E8C]">
                Compares Base Classic Pivot against disciplined filters on real 15m candles ({enhancedBacktest.source === 'upstox_live' ? 'Upstox Live' : 'Yahoo Live'}).
              </p>
            </div>
            <span className="text-[11px] font-semibold text-[#008B68] bg-[#ECFDF5] border border-[#A7F3D0] rounded-md px-2.5 py-1">
              Recommended: {enhancedBacktest.results.find((r) => r.id === enhancedBacktest.bestVariantId)?.label ?? 'Base'}
            </span>
          </div>
          <div className="overflow-x-auto">
            <table className="w-full min-w-[780px] text-xs text-left">
              <thead className="bg-[#F8F9FB] text-[#7C7E8C] border-b border-[#ECEDF0]">
                <tr>
                  <th className="px-4 py-2.5 font-medium">Rule Variant</th>
                  <th className="px-3 py-2.5 font-medium text-right">Trades</th>
                  <th className="px-3 py-2.5 font-medium text-right">W / L / BE</th>
                  <th className="px-3 py-2.5 font-medium text-right">Win Rate</th>
                  <th className="px-3 py-2.5 font-medium text-right">PF</th>
                  <th className="px-3 py-2.5 font-medium text-right">Total R</th>
                  <th className="px-3 py-2.5 font-medium text-right">Avg R</th>
                  <th className="px-3 py-2.5 font-medium text-right">Max DD</th>
                  <th className="px-4 py-2.5 font-medium text-right">Net ({enhancedBacktest.unit})</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#F0F1F4] font-mono tabular-nums">
                {enhancedBacktest.results.map((r) => {
                  const isBest = r.id === enhancedBacktest.bestVariantId;
                  return (
                    <tr key={r.id} className={isBest ? 'bg-[#F4FCF9]' : 'hover:bg-[#F8F9FB]'}>
                      <td className="px-4 py-2.5 font-sans">
                        <div className="font-semibold text-[#1E2233] flex items-center gap-1.5">
                          {r.label}
                          {isBest && (
                            <span className="text-[10px] font-bold text-[#008B68]">Best</span>
                          )}
                        </div>
                        <div className="text-[10px] text-[#7C7E8C]">{r.rule}</div>
                      </td>
                      <td className="px-3 py-2.5 text-right text-[#44475B]">{r.trades}</td>
                      <td className="px-3 py-2.5 text-right text-[#667085]">{r.wins}/{r.losses}/{r.breakevens}</td>
                      <td className="px-3 py-2.5 text-right font-bold text-[#1E2233]">{r.winRate}%</td>
                      <td className="px-3 py-2.5 text-right text-[#44475B]">{r.profitFactor.toFixed(2)}</td>
                      <td className={`px-3 py-2.5 text-right font-semibold ${r.totalR >= 0 ? 'text-[#008B68]' : 'text-[#C94126]'}`}>
                        {r.totalR >= 0 ? '+' : ''}{r.totalR.toFixed(2)}R
                      </td>
                      <td className={`px-3 py-2.5 text-right ${r.avgR >= 0 ? 'text-[#008B68]' : 'text-[#C94126]'}`}>
                        {r.avgR >= 0 ? '+' : ''}{r.avgR.toFixed(2)}R
                      </td>
                      <td className="px-3 py-2.5 text-right text-[#667085]">{r.maxDdR.toFixed(2)}R</td>
                      <td className={`px-4 py-2.5 text-right font-semibold ${r.netPoints >= 0 ? 'text-[#008B68]' : 'text-[#C94126]'}`}>
                        {r.netPoints >= 0 ? '+' : ''}{r.netPoints}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </section>
      )}
    </div>
  );
}
