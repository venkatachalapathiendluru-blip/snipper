import { useCallback, useEffect, useState } from 'react';
import {
  Clock,
  Compass,
  RefreshCw,
  ShieldCheck,
  TrendingDown,
  TrendingUp,
} from 'lucide-react';

interface GlobalCue {
  id: string;
  label: string;
  ticker: string;
  category: string;
  price: number;
  prevClose: number;
  changePct: number;
  weight: number;
  niftyPolarity: 1 | -1;
  contribution: number;
  updatedAt: string;
}

interface OvernightSnapshot {
  id: string;
  sessionDate: string;
  capturedAt: string;
  istLabel: string;
  istHour: number;
  kind: 'hourly' | 'preopen_0914' | 'manual';
  niftyClose: number;
  giftProxyOpen: number;
  expectedGapPts: number;
  expectedGapPct: number;
  gapBucket: string;
  biasScore: number;
  biasLabel: 'Bullish' | 'Mild Bullish' | 'Neutral' | 'Mild Bearish' | 'Bearish';
  newsSentimentScore: number;
  cues: GlobalCue[];
  note: string;
}

interface GapSampleRow {
  date: string;
  prevClose: number;
  open: number;
  high: number;
  low: number;
  close: number;
  gapPts: number;
  gapPct: number;
  openToClosePts: number;
  filled: boolean;
  continued: boolean;
  dayRangePts: number;
}

interface GapBacktestResult {
  bucket: string;
  bucketLabel: string;
  totalSessionsAnalyzed: number;
  matchingSessions: number;
  gapFillPct: number;
  continuationPct: number;
  reversalPct: number;
  avgOpenToClosePts: number;
  avgOpenToClosePct: number;
  avgDayRangePts: number;
  playbook: string;
  allBuckets: Array<{
    bucket: string;
    label: string;
    count: number;
    gapFillPct: number;
    continuationPct: number;
    avgOpenToClosePts: number;
  }>;
  recentMatches: GapSampleRow[];
}

interface PreMarketStatusPayload {
  safetyMode: string;
  scheduleNote: string;
  istNow: string;
  targetSessionDate: string;
  latest: OvernightSnapshot | null;
  latestPreOpen: OvernightSnapshot | null;
  gapBacktest: GapBacktestResult;
  history: OvernightSnapshot[];
}

const biasColor = (label?: OvernightSnapshot['biasLabel']) => {
  if (label === 'Bullish' || label === 'Mild Bullish') return 'text-[#008B68] bg-[#ECFDF5] border-[#A7F3D0]';
  if (label === 'Bearish' || label === 'Mild Bearish') return 'text-[#C94126] bg-[#FEF2F2] border-[#FECACA]';
  return 'text-[#475467] bg-[#F8F9FB] border-[#E4E7EC]';
};

export function PreMarketView() {
  const [data, setData] = useState<PreMarketStatusPayload | null>(null);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState<'hourly' | 'check' | null>(null);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async (silent = false) => {
    if (!silent) setLoading(true);
    try {
      const resp = await fetch('/api/premarket/status', { cache: 'no-store' });
      if (!resp.ok) throw new Error(`HTTP ${resp.status}`);
      setData((await resp.json()) as PreMarketStatusPayload);
      setError(null);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to load pre-market tracker.');
    } finally {
      if (!silent) setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load(false);
    const id = window.setInterval(() => void load(true), 60_000);
    return () => window.clearInterval(id);
  }, [load]);

  const runAction = async (kind: 'hourly' | 'check') => {
    setBusy(kind);
    setError(null);
    try {
      const endpoint = kind === 'check' ? '/api/premarket/check-now' : '/api/premarket/snapshot-now';
      const resp = await fetch(endpoint, { method: 'POST' });
      if (!resp.ok) throw new Error(`HTTP ${resp.status}`);
      setData((await resp.json()) as PreMarketStatusPayload);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Action failed.');
    } finally {
      setBusy(null);
    }
  };

  const latest = data?.latest;
  const gb = data?.gapBacktest;
  const gapPos = (latest?.expectedGapPts ?? 0) >= 0;
  const biasGaugePct = Math.max(0, Math.min(100, (((latest?.biasScore ?? 0) + 100) / 200) * 100));

  return (
    <div className="w-full space-y-5 vfx-fade-in">
      {/* Header */}
      <header className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <div className="flex flex-wrap items-center gap-2.5">
            <h1 className="text-2xl font-semibold tracking-tight text-[#1E2233]">
              Pre-Market & Overnight Bias
            </h1>
            <span className="inline-flex items-center gap-1 rounded-md border border-[#A7F3D0] bg-[#ECFDF5] px-2.5 py-0.5 text-[11px] font-semibold text-[#047857]">
              <ShieldCheck className="w-3.5 h-3.5" />
              Read-Only · No Auto-Orders
            </span>
          </div>
          <p className="mt-1 text-sm text-[#7C7E8C]">
            {data?.scheduleNote ?? 'Hourly overnight global-cue tracker (16:00–09:00 IST) + 09:14 AM GIFT Nifty gap study.'}
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            disabled={busy !== null}
            onClick={() => void runAction('hourly')}
            className="inline-flex items-center gap-1.5 rounded-lg border border-[#D4D8E1] bg-white px-3 py-2 text-xs font-semibold text-[#1E2233] hover:bg-[#F8F9FB] disabled:opacity-50 cursor-pointer"
          >
            <Clock className={`w-3.5 h-3.5 ${busy === 'hourly' ? 'animate-spin' : ''}`} />
            {busy === 'hourly' ? 'Capturing…' : 'Log Hourly Snapshot'}
          </button>
          <button
            type="button"
            disabled={busy !== null}
            onClick={() => void runAction('check')}
            className="inline-flex items-center gap-1.5 rounded-lg bg-[#00B386] px-3.5 py-2 text-xs font-semibold text-white hover:bg-[#009E76] disabled:opacity-50 cursor-pointer"
          >
            <Compass className={`w-3.5 h-3.5 ${busy === 'check' ? 'animate-spin' : ''}`} />
            {busy === 'check' ? 'Checking…' : 'Run 09:14 Check Now'}
          </button>
          <button
            type="button"
            onClick={() => void load(false)}
            className="inline-flex items-center gap-1.5 rounded-lg border border-[#D4D8E1] bg-white px-3 py-2 text-xs font-semibold text-[#1E2233] hover:bg-[#F8F9FB] cursor-pointer"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
          </button>
        </div>
      </header>

      {error && (
        <div className="rounded-xl border border-[#FECACA] bg-[#FEF2F2] px-4 py-2.5 text-xs font-medium text-[#B91C1C]">
          {error}
        </div>
      )}

      {/* Loading Skeleton */}
      {loading && !latest && (
        <section className="grid grid-cols-1 lg:grid-cols-3 gap-4" aria-label="Loading pre-market cues">
          <div className="lg:col-span-2 rounded-xl border border-[#ECEDF0] bg-white p-5 space-y-4">
            <div className="h-3 w-48 rounded bg-[#EEF0F4]" />
            <div className="h-9 w-56 rounded bg-[#EEF0F4]" />
            <div className="h-3 w-72 rounded bg-[#F3F4F6]" />
            <div className="h-2.5 w-full rounded-full bg-[#F3F4F6]" />
            <div className="h-12 w-full rounded-lg bg-[#F8F9FB]" />
          </div>
          <div className="rounded-xl border border-[#ECEDF0] bg-white p-5 space-y-3">
            <div className="h-3 w-36 rounded bg-[#EEF0F4]" />
            <div className="h-6 w-44 rounded bg-[#EEF0F4]" />
            <div className="grid grid-cols-2 gap-3 pt-2">
              <div className="h-16 rounded-lg bg-[#F8F9FB]" />
              <div className="h-16 rounded-lg bg-[#F8F9FB]" />
              <div className="h-16 rounded-lg bg-[#F8F9FB]" />
              <div className="h-16 rounded-lg bg-[#F8F9FB]" />
            </div>
          </div>
        </section>
      )}

      {/* Top 09:14 AM GIFT Nifty & Expected Open Summary */}
      {latest && (
        <section className="grid grid-cols-1 lg:grid-cols-3 gap-4">
          <div className="lg:col-span-2 rounded-xl border border-[#ECEDF0] bg-white p-5 space-y-4">
            <div className="flex flex-wrap items-start justify-between gap-3">
              <div>
                <div className="text-[11px] font-medium uppercase tracking-wide text-[#7C7E8C]">
                  Target Session {latest.sessionDate} · Updated {latest.istLabel}
                </div>
                <div className="mt-1 flex flex-wrap items-baseline gap-3 font-mono tabular-nums">
                  <span className="text-3xl font-bold text-[#1E2233]">
                    {latest.giftProxyOpen.toLocaleString('en-IN', { maximumFractionDigits: 0 })}
                  </span>
                  <span className={`inline-flex items-center gap-1 text-sm font-bold ${gapPos ? 'text-[#008B68]' : 'text-[#C94126]'}`}>
                    {gapPos ? <TrendingUp className="w-4 h-4" /> : <TrendingDown className="w-4 h-4" />}
                    {gapPos ? '+' : ''}{latest.expectedGapPts.toFixed(0)} pts ({gapPos ? '+' : ''}{latest.expectedGapPct.toFixed(2)}%)
                  </span>
                </div>
                <div className="mt-1 text-xs text-[#667085]">
                  Implied NIFTY Open from global overnight futures/oil/FX vs last close{' '}
                  <span className="font-mono font-semibold text-[#1E2233]">
                    {latest.niftyClose.toLocaleString('en-IN', { maximumFractionDigits: 2 })}
                  </span>
                </div>
              </div>
              <div className={`rounded-lg border px-3 py-1.5 text-center ${biasColor(latest.biasLabel)}`}>
                <div className="text-[10px] font-medium uppercase opacity-75">Overnight Bias</div>
                <div className="text-sm font-bold">
                  {latest.biasLabel} ({latest.biasScore >= 0 ? '+' : ''}{latest.biasScore})
                </div>
              </div>
            </div>

            {/* Clean Bias Meter */}
            <div>
              <div className="flex justify-between text-[10px] font-medium text-[#7C7E8C] mb-1">
                <span>Bearish (−100)</span>
                <span>Neutral (0)</span>
                <span>Bullish (+100)</span>
              </div>
              <div className="relative h-2.5 w-full rounded-full bg-gradient-to-r from-[#FEE2E2] via-[#F1F5F9] to-[#D1FAE5] overflow-hidden border border-[#E4E7EC]">
                <div
                  className="absolute top-0 bottom-0 w-1 bg-[#1E2233] rounded-full"
                  style={{ left: `calc(${biasGaugePct}% - 2px)` }}
                />
              </div>
            </div>

            {gb && (
              <div className="rounded-lg border border-[#E0E7FF] bg-[#F5F7FF] px-4 py-3 text-xs text-[#1E2233]">
                <span className="font-semibold text-[#3730A3]">09:15 AM Playbook ({gb.bucketLabel}): </span>
                {gb.playbook}
              </div>
            )}
          </div>

          {/* 1Y Matching Gap KPIs */}
          {gb && (
            <div className="rounded-xl border border-[#ECEDF0] bg-white p-5 flex flex-col justify-between space-y-3">
              <div>
                <div className="text-[11px] font-medium uppercase tracking-wide text-[#7C7E8C]">
                  Past 1Y Similar Gap Days
                </div>
                <div className="mt-1 text-lg font-bold text-[#1E2233]">{gb.bucketLabel}</div>
                <div className="text-[11px] text-[#7C7E8C]">
                  {gb.matchingSessions} matches out of {gb.totalSessionsAnalyzed} real NIFTY sessions
                </div>
              </div>
              <div className="grid grid-cols-2 gap-3 font-mono tabular-nums">
                <div className="rounded-lg border border-[#ECEDF0] bg-[#FAFBFC] p-3">
                  <div className="text-[10px] font-sans text-[#7C7E8C]">Gap Fill Rate</div>
                  <div className="text-xl font-bold text-[#1E2233]">{gb.gapFillPct}%</div>
                </div>
                <div className="rounded-lg border border-[#ECEDF0] bg-[#FAFBFC] p-3">
                  <div className="text-[10px] font-sans text-[#7C7E8C]">Continuation</div>
                  <div className="text-xl font-bold text-[#008B68]">{gb.continuationPct}%</div>
                </div>
                <div className="rounded-lg border border-[#ECEDF0] bg-[#FAFBFC] p-3">
                  <div className="text-[10px] font-sans text-[#7C7E8C]">Avg Open→Close</div>
                  <div className={`text-base font-bold ${gb.avgOpenToClosePts >= 0 ? 'text-[#008B68]' : 'text-[#C94126]'}`}>
                    {gb.avgOpenToClosePts >= 0 ? '+' : ''}{gb.avgOpenToClosePts.toFixed(0)} pt
                  </div>
                </div>
                <div className="rounded-lg border border-[#ECEDF0] bg-[#FAFBFC] p-3">
                  <div className="text-[10px] font-sans text-[#7C7E8C]">Avg Day Range</div>
                  <div className="text-base font-bold text-[#1E2233]">{gb.avgDayRangePts.toFixed(0)} pt</div>
                </div>
              </div>
            </div>
          )}
        </section>
      )}

      {/* Global Cues Breakdown */}
      {latest && latest.cues.length > 0 && (
        <section className="rounded-xl border border-[#ECEDF0] bg-white p-4">
          <div className="flex flex-wrap items-center justify-between gap-2 mb-3">
            <h2 className="text-sm font-semibold text-[#1E2233]">Live Overnight Global Cues</h2>
            <span className="text-[11px] text-[#7C7E8C]">
              Crude, Gold, USD/INR & VIX have inverse impact on NIFTY
            </span>
          </div>
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
            {latest.cues.map((c) => {
              const up = c.changePct >= 0;
              const niftyFav = c.contribution >= 0;
              return (
                <div
                  key={c.id}
                  className="rounded-xl border border-[#ECEDF0] bg-[#FAFBFC] px-3.5 py-3 flex flex-col gap-1"
                >
                  <div className="flex items-center justify-between text-[11px]">
                    <span className="font-semibold text-[#1E2233]">{c.label}</span>
                    <span className="text-[#98A2B3]">{c.weight}% wt</span>
                  </div>
                  <div className="flex items-baseline justify-between font-mono tabular-nums">
                    <span className="text-sm font-bold text-[#1E2233]">
                      {c.price.toLocaleString('en-IN', { maximumFractionDigits: 2 })}
                    </span>
                    <span className={`text-xs font-semibold ${up ? 'text-[#008B68]' : 'text-[#C94126]'}`}>
                      {up ? '+' : ''}{c.changePct.toFixed(2)}%
                    </span>
                  </div>
                  <div className={`text-[10px] font-medium ${niftyFav ? 'text-[#008B68]' : 'text-[#C94126]'}`}>
                    NIFTY impact: {niftyFav ? '+' : ''}{c.contribution.toFixed(1)} pts
                  </div>
                </div>
              );
            })}
          </div>
        </section>
      )}

      {/* Historical Gap Buckets + Matching Dates */}
      {gb && (
        <section className="grid grid-cols-1 xl:grid-cols-2 gap-4">
          <div className="rounded-xl border border-[#ECEDF0] bg-white overflow-hidden">
            <div className="px-4 py-3 border-b border-[#ECEDF0] bg-[#F8F9FB]">
              <h2 className="text-sm font-semibold text-[#1E2233]">All Gap Buckets (1Y Real NIFTY50)</h2>
            </div>
            <div className="overflow-x-auto">
              <table className="w-full text-xs">
                <thead className="bg-[#FAFBFC] border-b border-[#ECEDF0] text-[#7C7E8C]">
                  <tr>
                    <th className="px-4 py-2 text-left font-medium">Open Type</th>
                    <th className="px-3 py-2 text-right font-medium">Days</th>
                    <th className="px-3 py-2 text-right font-medium">Fill %</th>
                    <th className="px-3 py-2 text-right font-medium">Cont %</th>
                    <th className="px-4 py-2 text-right font-medium">Avg O→C</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#F0F1F4] font-mono tabular-nums">
                  {gb.allBuckets.map((b) => {
                    const active = b.bucket === gb.bucket;
                    return (
                      <tr key={b.bucket} className={active ? 'bg-[#F4FCF9]' : 'hover:bg-[#F8F9FB]'}>
                        <td className="px-4 py-2.5 font-sans font-medium text-[#1E2233]">
                          {b.label}
                          {active && <span className="ml-1.5 text-[10px] font-bold text-[#008B68]">Today</span>}
                        </td>
                        <td className="px-3 py-2.5 text-right">{b.count}</td>
                        <td className="px-3 py-2.5 text-right font-semibold">{b.gapFillPct}%</td>
                        <td className="px-3 py-2.5 text-right">{b.continuationPct}%</td>
                        <td className={`px-4 py-2.5 text-right font-semibold ${b.avgOpenToClosePts >= 0 ? 'text-[#008B68]' : 'text-[#C94126]'}`}>
                          {b.avgOpenToClosePts >= 0 ? '+' : ''}{b.avgOpenToClosePts.toFixed(0)} pt
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </div>

          <div className="rounded-xl border border-[#ECEDF0] bg-white overflow-hidden">
            <div className="px-4 py-3 border-b border-[#ECEDF0] bg-[#F8F9FB]">
              <h2 className="text-sm font-semibold text-[#1E2233]">Recent Past Matching Gap Days</h2>
            </div>
            <div className="overflow-x-auto">
              <table className="w-full text-xs">
                <thead className="bg-[#FAFBFC] border-b border-[#ECEDF0] text-[#7C7E8C]">
                  <tr>
                    <th className="px-4 py-2 text-left font-medium">Date</th>
                    <th className="px-3 py-2 text-right font-medium">Gap</th>
                    <th className="px-3 py-2 text-right font-medium">O→C</th>
                    <th className="px-3 py-2 text-center font-medium">Filled?</th>
                    <th className="px-4 py-2 text-right font-medium">Range</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#F0F1F4] font-mono tabular-nums">
                  {gb.recentMatches.length === 0 ? (
                    <tr>
                      <td colSpan={5} className="px-4 py-6 text-center font-sans text-[#7C7E8C]">
                        No recent matching gap sessions found.
                      </td>
                    </tr>
                  ) : (
                    gb.recentMatches.map((m) => (
                      <tr key={m.date} className="hover:bg-[#F8F9FB]">
                        <td className="px-4 py-2.5 font-sans text-[#344054]">{m.date}</td>
                        <td className={`px-3 py-2.5 text-right font-semibold ${m.gapPts >= 0 ? 'text-[#008B68]' : 'text-[#C94126]'}`}>
                          {m.gapPts >= 0 ? '+' : ''}{m.gapPts.toFixed(0)} ({m.gapPct.toFixed(2)}%)
                        </td>
                        <td className={`px-3 py-2.5 text-right ${m.openToClosePts >= 0 ? 'text-[#008B68]' : 'text-[#C94126]'}`}>
                          {m.openToClosePts >= 0 ? '+' : ''}{m.openToClosePts.toFixed(0)}
                        </td>
                        <td className="px-3 py-2.5 text-center font-sans">
                          <span className={`px-2 py-0.5 rounded text-[10px] font-semibold ${m.filled ? 'bg-[#ECFDF5] text-[#047857]' : 'bg-[#F1F5F9] text-[#475467]'}`}>
                            {m.filled ? 'Filled' : 'No'}
                          </span>
                        </td>
                        <td className="px-4 py-2.5 text-right text-[#667085]">{m.dayRangePts.toFixed(0)} pt</td>
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            </div>
          </div>
        </section>
      )}

      {/* Hourly Overnight Bias Timeline */}
      <section className="rounded-xl border border-[#ECEDF0] bg-white overflow-hidden">
        <div className="px-4 py-3 border-b border-[#ECEDF0] bg-[#F8F9FB] flex flex-wrap items-center justify-between gap-2">
          <h2 className="text-sm font-semibold text-[#1E2233]">
            Hourly Overnight Bias Log ({data?.history.length ?? 0} snapshots)
          </h2>
          <span className="text-[11px] text-[#7C7E8C]">Auto-captured every hour after close (16:00–09:00 IST) + 09:14 AM IST</span>
        </div>
        <div className="overflow-x-auto">
          <table className="w-full min-w-[760px] text-xs">
            <thead className="bg-[#FAFBFC] border-b border-[#ECEDF0] text-[#7C7E8C]">
              <tr>
                <th className="px-4 py-2.5 text-left font-medium">Captured (IST)</th>
                <th className="px-3 py-2.5 text-left font-medium">Type</th>
                <th className="px-3 py-2.5 text-right font-medium">Bias Score</th>
                <th className="px-3 py-2.5 text-left font-medium">Bias</th>
                <th className="px-3 py-2.5 text-right font-medium">Est Gap</th>
                <th className="px-3 py-2.5 text-right font-medium">Crude %</th>
                <th className="px-3 py-2.5 text-right font-medium">USD/INR %</th>
                <th className="px-4 py-2.5 text-right font-medium">S&P Fut %</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#F0F1F4] font-mono tabular-nums">
              {!data || data.history.length === 0 ? (
                <tr>
                  <td colSpan={8} className="px-4 py-8 text-center font-sans text-[#7C7E8C]">
                    No overnight snapshots yet. Click <strong>Log Hourly Snapshot</strong> above to capture the first reading.
                  </td>
                </tr>
              ) : (
                data.history.map((s) => {
                  const crude = s.cues.find((c) => c.id === 'crude');
                  const fx = s.cues.find((c) => c.id === 'usdinr');
                  const es = s.cues.find((c) => c.id === 'es_fut');
                  return (
                    <tr key={s.id} className="hover:bg-[#F8F9FB]">
                      <td className="px-4 py-2.5 font-sans text-[#344054] whitespace-nowrap">{s.istLabel}</td>
                      <td className="px-3 py-2.5 font-sans text-[11px] font-medium text-[#667085]">
                        {s.kind === 'preopen_0914' ? '09:14 Check' : s.kind === 'hourly' ? 'Hourly' : 'Manual'}
                      </td>
                      <td className={`px-3 py-2.5 text-right font-bold ${s.biasScore >= 0 ? 'text-[#008B68]' : 'text-[#C94126]'}`}>
                        {s.biasScore >= 0 ? '+' : ''}{s.biasScore}
                      </td>
                      <td className="px-3 py-2.5 font-sans">
                        <span className={`px-2 py-0.5 rounded border text-[10px] font-semibold ${biasColor(s.biasLabel)}`}>
                          {s.biasLabel}
                        </span>
                      </td>
                      <td className={`px-3 py-2.5 text-right font-semibold ${s.expectedGapPts >= 0 ? 'text-[#008B68]' : 'text-[#C94126]'}`}>
                        {s.expectedGapPts >= 0 ? '+' : ''}{s.expectedGapPts.toFixed(0)} pt ({s.expectedGapPct.toFixed(2)}%)
                      </td>
                      <td className="px-3 py-2.5 text-right text-[#475467]">
                        {crude ? `${crude.changePct >= 0 ? '+' : ''}${crude.changePct.toFixed(2)}%` : '—'}
                      </td>
                      <td className="px-3 py-2.5 text-right text-[#475467]">
                        {fx ? `${fx.changePct >= 0 ? '+' : ''}${fx.changePct.toFixed(2)}%` : '—'}
                      </td>
                      <td className="px-4 py-2.5 text-right text-[#475467]">
                        {es ? `${es.changePct >= 0 ? '+' : ''}${es.changePct.toFixed(2)}%` : '—'}
                      </td>
                    </tr>
                  );
                })
              )}
            </tbody>
          </table>
        </div>
      </section>
    </div>
  );
}
