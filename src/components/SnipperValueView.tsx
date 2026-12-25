import { useEffect, useMemo, useState, type ChangeEvent, type FormEvent } from 'react';
import { HlcWatchPanel } from './HlcWatchPanel';
import { CalendarDays, Plus, Printer, RefreshCw, Trash2 } from 'lucide-react';
import { backtestSnipperLevels, compareSnipperSettings, deriveSnipperRecord, isSnipperTradingDate, readSnipperRecords, snipperForecastDate, SNIPPER_RECORD_EVENT, SNIPPER_SEED, SNIPPER_STORAGE_KEY, type SnipperLevelBacktest, type SnipperRecord } from '../engine/snipper';
import { PremiumPairPanel } from './PremiumPairPanel';
import { SYMBOL_CATALOG, type SymbolId } from '../types/trading';

const INDEXES: SymbolId[] = ['NIFTY50', 'SENSEX', 'BANKNIFTY'];
const fmt = (n: number, digits = 2) => n.toLocaleString('en-IN', { minimumFractionDigits: digits, maximumFractionDigits: digits });
const whole = (n: number) => n.toLocaleString('en-IN', { maximumFractionDigits: 0 });
const todayIst = () => new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Kolkata' }).format(new Date());
const dateLabel = (value: string) => new Date(`${value}T00:00:00`).toLocaleDateString('en-IN', { day: '2-digit', month: 'short', year: 'numeric' });

function LevelPair({ first, second, tone }: { first: number; second: number; tone: 'high' | 'low' }) {
  const color = tone === 'high' ? 'text-[#008C6A]' : 'text-[#D84F37]';
  return <div className={`flex items-center justify-end gap-3 whitespace-nowrap font-mono tabular-nums ${color}`}>
    <span><b className="mr-1 text-[10px] text-[#7C7E8C]">{tone === 'high' ? 'H1' : 'L1'}</b>{fmt(first)}</span>
    <span><b className="mr-1 text-[10px] text-[#7C7E8C]">{tone === 'high' ? 'H2' : 'L2'}</b>{fmt(second)}</span>
  </div>;
}

export function SnipperValueView() {
  const [records, setRecords] = useState<SnipperRecord[]>(readSnipperRecords);
  const [activeSymbol, setActiveSymbol] = useState<SymbolId>('NIFTY50');
  const [selectedId, setSelectedId] = useState(() => records.filter((record) => record.symbol === 'NIFTY50').at(-1)?.id ?? SNIPPER_SEED[0]?.id ?? '');
  const [formOpen, setFormOpen] = useState(false);
  const [draftPreview, setDraftPreview] = useState<SnipperRecord | null>(null);
  const [levelBacktest, setLevelBacktest] = useState<SnipperLevelBacktest | null>(null);
  const [backtestLoading, setBacktestLoading] = useState(false);
  const [backtestError, setBacktestError] = useState('');
  const [databaseStatus, setDatabaseStatus] = useState<'loading' | 'saved' | 'error'>('loading');
  const [monthImportLoading, setMonthImportLoading] = useState(false);
  const [monthImportMessage, setMonthImportMessage] = useState('');
  const activeRecords = useMemo(
    () => records.filter((record) => record.symbol === activeSymbol && isSnipperTradingDate(record.date)).sort((a, b) => b.date.localeCompare(a.date)),
    [records, activeSymbol]
  );
  const settingsComparison = useMemo(() => compareSnipperSettings(activeRecords), [activeRecords]);
  const trainLeader = [...settingsComparison].sort((a, b) => b.trainPoints - a.trainPoints)[0];

  const saveRecords = (next: SnipperRecord[]) => {
    setRecords(next);
    setLevelBacktest(null);
    setBacktestError('');
    localStorage.setItem(SNIPPER_STORAGE_KEY, JSON.stringify(next));
    window.dispatchEvent(new CustomEvent(SNIPPER_RECORD_EVENT, { detail: next }));
    setDatabaseStatus('loading');
    void fetch('/api/snipper/records', {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ records: next }),
    }).then((response) => {
      if (!response.ok) throw new Error('Database save failed.');
      setDatabaseStatus('saved');
    }).catch(() => setDatabaseStatus('error'));
  };

  useEffect(() => {
    let active = true;
    const cachedRecords = records;
    void fetch('/api/snipper/records').then(async (response) => {
      if (!response.ok) throw new Error('Could not load saved SNIPPER records.');
      const data = await response.json() as { records?: SnipperRecord[] };
      if (!Array.isArray(data.records)) throw new Error('The SNIPPER database returned invalid records.');
      const merged = data.records.filter((record) => isSnipperTradingDate(record.date));
      const ids = new Set(merged.map((record) => record.id));
      let migratedBrowserRecords = merged.length !== data.records.length;
      for (const record of cachedRecords) {
        if (!ids.has(record.id) && isSnipperTradingDate(record.date)) {
          merged.push(record);
          ids.add(record.id);
          migratedBrowserRecords = true;
        }
      }
      if (!active) return;
      setRecords(merged);
      localStorage.setItem(SNIPPER_STORAGE_KEY, JSON.stringify(merged));
      if (migratedBrowserRecords) {
        const saveResponse = await fetch('/api/snipper/records', {
          method: 'PUT',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ records: merged }),
        });
        if (!saveResponse.ok) throw new Error('Could not migrate browser records to the SNIPPER database.');
      }
      if (active) setDatabaseStatus('saved');
    }).catch(() => {
      if (active) setDatabaseStatus('error');
    });
    return () => { active = false; };
  }, []);

  const savePlan = (row: SnipperRecord) => {
    const next = [...records.filter(record => record.id !== row.id), row].sort((a, b) => a.date.localeCompare(b.date));
    saveRecords(next);
    setSelectedId(row.id);
  };

  const updateDraftPreview = (event: ChangeEvent<HTMLFormElement>) => {
    const form = new FormData(event.currentTarget);
    const numericFields = ['high', 'low', 'close', 'fundFlow', 'ceStrike', 'peStrike', 'ce', 'pe'];
    if (numericFields.some((name) => String(form.get(name) ?? '').trim() === '')) {
      setDraftPreview(null);
      return;
    }
    const row: SnipperRecord = {
      id: 'draft',
      symbol: String(form.get('symbol')) as SymbolId,
      date: snipperForecastDate(String(form.get('date'))),
      inputDate: String(form.get('inputDate') ?? '') || undefined,
      high: Number(form.get('high')),
      low: Number(form.get('low')),
      close: Number(form.get('close')),
      fundFlow: Number(form.get('fundFlow')),
      ceStrike: Number(form.get('ceStrike')),
      peStrike: Number(form.get('peStrike')),
      ce: Number(form.get('ce')),
      pe: Number(form.get('pe')),
    };
    if (numericFields.some((name) => !Number.isFinite(Number(form.get(name))) || Number(form.get(name)) < 0)) {
      setDraftPreview(null);
      return;
    }
    setDraftPreview(row);
  };

  const addRecord = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const formElement = event.currentTarget;
    const form = new FormData(formElement);
    const date = snipperForecastDate(String(form.get('date')));
    const symbol = String(form.get('symbol')) as SymbolId;
    const row: SnipperRecord = {
      id: `${symbol}:${date}`,
      symbol,
      date,
      inputDate: String(form.get('inputDate') ?? '') || undefined,
      high: Number(form.get('high')),
      low: Number(form.get('low')),
      close: Number(form.get('close')),
      fundFlow: Number(form.get('fundFlow')),
      ceStrike: Number(form.get('ceStrike')),
      peStrike: Number(form.get('peStrike')),
      ce: Number(form.get('ce')),
      pe: Number(form.get('pe')),
    };
    if (Object.values(row).some((value) => typeof value === 'number' && (!Number.isFinite(value) || value < 0))) return;
    const next = [...records.filter((record) => record.id !== row.id), row].sort((a, b) => a.date.localeCompare(b.date));
    saveRecords(next);
    setActiveSymbol(symbol);
    setSelectedId(row.id);
    setFormOpen(false);
    setDraftPreview(null);
    formElement.reset();
  };

  const removeRecord = (id: string) => {
    if (records.length <= 1) return;
    const next = records.filter((record) => record.id !== id);
    saveRecords(next);
    if (selectedId === id) setSelectedId(next.find((record) => record.symbol === activeSymbol)?.id ?? '');
  };

  const runLevelBacktest = () => {
    setBacktestLoading(true);
    setBacktestError('');
    try {
      setLevelBacktest(backtestSnipperLevels(activeRecords));
    } catch (error) {
      setLevelBacktest(null);
      setBacktestError(error instanceof Error ? error.message : 'Could not backtest the saved levels.');
    }
    setBacktestLoading(false);
  };

  const importDecemberHistory = async () => {
    setMonthImportLoading(true);
    setMonthImportMessage('');
    try {
      const response = await fetch('/api/snipper/backfill-december', { method: 'POST' });
      const data = await response.json() as { error?: string; imported?: number; skippedExisting?: number; skippedMissing?: string[]; records?: SnipperRecord[] };
      if (!response.ok) throw new Error(data.error ?? `Historical import returned HTTP ${response.status}.`);
      if (!Array.isArray(data.records)) throw new Error('Historical import returned no saved records.');
      const merged = data.records.filter((record) => isSnipperTradingDate(record.date));
      const ids = new Set(merged.map((record) => record.id));
      for (const record of records) {
        if (isSnipperTradingDate(record.date) && !ids.has(record.id)) {
          merged.push(record);
          ids.add(record.id);
        }
      }
      if (merged.length !== data.records.length) {
        const saveResponse = await fetch('/api/snipper/records', {
          method: 'PUT',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ records: merged }),
        });
        if (!saveResponse.ok) throw new Error('Could not save the cleaned trading-session records.');
      }
      setRecords(merged);
      setLevelBacktest(null);
      setBacktestError('');
      localStorage.setItem(SNIPPER_STORAGE_KEY, JSON.stringify(merged));
      window.dispatchEvent(new CustomEvent(SNIPPER_RECORD_EVENT, { detail: merged }));
      setDatabaseStatus('saved');
      setMonthImportMessage(`Loaded ${merged.length} saved trading-session rows from the local database.`);
    } catch (error) {
      setMonthImportMessage(error instanceof Error ? error.message : 'Could not import December history.');
    } finally {
      setMonthImportLoading(false);
    }
  };

  return <main className="mx-auto flex min-h-[calc(100vh-60px)] w-full max-w-[1500px] flex-1 flex-col gap-4 px-4 py-5 sm:px-6 lg:px-8 print:min-h-0 print:py-2">
    <header className="flex flex-wrap items-center justify-between gap-3 print:mb-2">
      <div className="flex items-center gap-3">
        <div className="grid h-10 w-10 place-items-center rounded-xl bg-[#E9F8F2] text-[#008C6A]"><CalendarDays className="h-5 w-5" /></div>
        <div>
          <p className="text-xs font-semibold text-[#008C6A]">Options · 5 minutes</p>
          <h1 className="text-2xl font-semibold tracking-tight text-[#1E2233]">SNIPPER entry watch</h1>
        </div>
      </div>
      <div className="flex gap-2 print:hidden">
        <button type="button" onClick={() => setFormOpen((open) => !open)} className="inline-flex items-center gap-2 rounded-lg bg-[#00B386] px-3.5 py-2 text-sm font-semibold text-white hover:bg-[#009E76]"><Plus className="h-4 w-4" /> Add day</button>
        <button type="button" onClick={() => window.print()} className="inline-flex items-center gap-2 rounded-lg border border-[#DDE0E6] bg-white px-3.5 py-2 text-sm font-semibold text-[#44475B] hover:border-[#00B386]"><Printer className="h-4 w-4" /> Print</button>
      </div>
    </header>

    <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-[#E6E8ED] bg-white px-3 py-2.5 print:hidden">
      <div className="flex flex-wrap gap-1.5" role="tablist" aria-label="Select index">
        {INDEXES.map((symbol) => {
          const count = records.filter((record) => record.symbol === symbol).length;
          const selected = symbol === activeSymbol;
          return <button key={symbol} type="button" role="tab" aria-selected={selected} onClick={() => {
            setActiveSymbol(symbol);
            setLevelBacktest(null);
            setBacktestError('');
            setSelectedId(records.filter((record) => record.symbol === symbol).sort((a, b) => b.date.localeCompare(a.date))[0]?.id ?? '');
          }} className={`rounded-lg px-3 py-2 text-sm font-semibold ${selected ? 'bg-[#1E2233] text-white' : 'text-[#667085] hover:bg-[#F4F5F7]'}`}>
            {SYMBOL_CATALOG[symbol].shortName}<span className={`ml-2 text-xs ${selected ? 'text-white/70' : 'text-[#98A0AE]'}`}>{count}</span>
          </button>;
        })}
      </div>
      <span className="text-xs text-[#7C7E8C]">{SYMBOL_CATALOG[activeSymbol].displayName} · {activeRecords.length} daily records · <span className={databaseStatus === 'saved' ? 'text-[#008C6A]' : databaseStatus === 'error' ? 'text-[#D84F37]' : 'text-[#7C7E8C]'}>{databaseStatus === 'saved' ? 'database saved' : databaseStatus === 'error' ? 'database unavailable' : 'saving…'}</span></span>
    </div>

    <PremiumPairPanel key={activeSymbol} symbol={activeSymbol} />
    <details className="rounded-xl border border-[#D9DEE8] bg-white">
      <summary className="cursor-pointer p-3 text-xs font-semibold">Manual 15-minute setups and daily levels</summary>
      <HlcWatchPanel key={activeSymbol} symbol={activeSymbol} savePlan={savePlan} saved={activeRecords} />
    </details>

    {formOpen && <form onSubmit={addRecord} onChange={updateDraftPreview} className="rounded-xl border border-[#DDEFE9] bg-white p-4 print:hidden">
      <div className="mb-3 flex items-center justify-between"><div><h2 className="text-sm font-semibold">Add or update a daily record</h2><p className="mt-0.5 text-[11px] text-[#7C7E8C]">Set the input session date so this forecast can be matched to its actual candle in backtests.</p></div><button type="button" onClick={() => setFormOpen(false)} className="text-xs text-[#667085]">Close</button></div>
      <div className="grid grid-cols-2 gap-2 sm:grid-cols-3 lg:grid-cols-5">
        <label className="text-[11px] font-medium text-[#667085]">Index<select name="symbol" defaultValue={activeSymbol} className="mt-1 block w-full rounded-lg border border-[#DDE0E6] bg-white px-2.5 py-2 text-sm">{INDEXES.map((symbol) => <option key={symbol} value={symbol}>{SYMBOL_CATALOG[symbol].shortName}</option>)}</select></label>
        {([['date', 'Target session', 'date', snipperForecastDate(todayIst())], ['inputDate', 'Input session', 'date', ''], ['high', 'Prior high', 'number', ''], ['low', 'Prior low', 'number', ''], ['close', 'Prior close', 'number', ''], ['fundFlow', 'Fundflow spot', 'number', ''], ['ceStrike', 'CE strike', 'number', ''], ['peStrike', 'PE strike', 'number', ''], ['ce', 'CE premium', 'number', ''], ['pe', 'PE premium', 'number', '']] as const).map(([name, label, type, value]) => <label key={name} className="text-[11px] font-medium text-[#667085]">{label}<input required={name !== 'inputDate'} name={name} type={type} defaultValue={value} min={type === 'number' ? '0' : undefined} step={type === 'number' ? 'any' : undefined} className="mt-1 block w-full rounded-lg border border-[#DDE0E6] bg-white px-2.5 py-2 text-sm font-mono text-[#1E2233]" /></label>)}
      </div>
      {draftPreview && (() => {
        const levels = deriveSnipperRecord(draftPreview);
        return <div className="mt-3 grid grid-cols-2 gap-2 rounded-lg border border-[#E6E8ED] bg-[#F8F9FB] p-3 sm:grid-cols-3 lg:grid-cols-8">
          <div><div className="text-[10px] text-[#7C7E8C]">SNIPPER · auto</div><div className="font-mono text-sm font-semibold text-[#008C6A]">{fmt(levels.sniper, 3)}</div><div className="text-[10px] text-[#98A0AE]">adj. {fmt(levels.sniperFactor, 4)}</div></div>
          <div><div className="text-[10px] text-[#7C7E8C]">Range · adjustment</div><div className="font-mono text-sm">{whole(levels.diff)} · {fmt(levels.rangeFactor, 4)}</div></div>
          <div><div className="text-[10px] text-[#7C7E8C]">H1</div><div className="font-mono text-sm font-semibold text-[#008C6A]">{fmt(levels.high1)}</div></div>
          <div><div className="text-[10px] text-[#7C7E8C]">H2</div><div className="font-mono text-sm font-semibold text-[#008C6A]">{fmt(levels.high2)}</div></div>
          <div><div className="text-[10px] text-[#7C7E8C]">L1</div><div className="font-mono text-sm font-semibold text-[#D84F37]">{fmt(levels.low1)}</div></div>
          <div><div className="text-[10px] text-[#7C7E8C]">L2</div><div className="font-mono text-sm font-semibold text-[#D84F37]">{fmt(levels.low2)}</div></div>
          <div><div className="text-[10px] text-[#7C7E8C]">Candidate</div><div className="text-sm font-semibold">{levels.potential ?? '—'}</div></div>
        </div>;
      })()}
      <button type="submit" className="mt-3 rounded-lg bg-[#1E2233] px-3.5 py-2 text-xs font-semibold text-white">Save daily record</button>
    </form>}

    <details open={formOpen || undefined}>
    <summary className="cursor-pointer rounded-lg border border-[#E6E8ED] bg-white px-4 py-3 text-xs font-semibold">Saved daily worksheet · {activeRecords.length} rows</summary>
    <section className="flex min-h-0 flex-1 flex-col overflow-hidden rounded-xl border border-[#E6E8ED] bg-white">
      <div className="flex items-center justify-between gap-3 border-b border-[#E6E8ED] px-4 py-3">
        <div><h2 className="text-sm font-semibold text-[#1E2233]">{SYMBOL_CATALOG[activeSymbol].shortName} daywise levels</h2><p className="mt-0.5 text-[11px] text-[#7C7E8C]">Latest day first · select a row to highlight it</p></div>
        <div className="flex items-center gap-2">
          <span className="hidden text-[10px] text-[#98A0AE] sm:block">H1/L1 outer · H2/L2 near · signal waits for fundflow break</span>
          <button type="button" onClick={() => void importDecemberHistory()} disabled={monthImportLoading} className="inline-flex items-center gap-1.5 rounded-lg border border-[#DDE0E6] bg-white px-2.5 py-1.5 text-[11px] font-semibold text-[#44475B] hover:border-[#00B386] disabled:opacity-50 print:hidden">
            <RefreshCw className={`h-3 w-3 ${monthImportLoading ? 'animate-spin' : ''}`} /> {monthImportLoading ? 'Loading December…' : 'Load saved December'}
          </button>
          <button type="button" onClick={() => void runLevelBacktest()} disabled={backtestLoading || activeRecords.length === 0} className="inline-flex items-center gap-1.5 rounded-lg border border-[#DDE0E6] bg-white px-2.5 py-1.5 text-[11px] font-semibold text-[#44475B] hover:border-[#00B386] disabled:opacity-50 print:hidden">
            <RefreshCw className={`h-3 w-3 ${backtestLoading ? 'animate-spin' : ''}`} /> Backtest levels
          </button>
        </div>
      </div>
      {(levelBacktest || backtestError) && <div className="flex flex-wrap items-center gap-x-5 gap-y-1 border-b border-[#E6E8ED] bg-[#FBFCFD] px-4 py-2 text-[10px]">
        {levelBacktest ? <>
          <span className="font-semibold text-[#344054]">Historical level check · {levelBacktest.matchedSessions} sessions</span>
          <span className={`font-semibold ${levelBacktest.netPoints >= 0 ? 'text-[#008C6A]' : 'text-[#D84F37]'}`}>Confirmed underlying {levelBacktest.netPoints >= 0 ? '+' : ''}{fmt(levelBacktest.netPoints)} pts</span>
          <span className={`${levelBacktest.openPoints >= 0 ? 'text-[#667085]' : 'text-[#D84F37]'}`}>Open mark {levelBacktest.openPoints >= 0 ? '+' : ''}{fmt(levelBacktest.openPoints)} pts</span>
          <span className="text-[#008C6A]">T1 {levelBacktest.target1}</span>
          <span className="font-semibold text-[#008C6A]">T2 {levelBacktest.target2}</span>
          <span className="text-[#D84F37]">Stop only {levelBacktest.stopped}</span>
          <span className="text-[#9A5B00]">Ambiguous {levelBacktest.ambiguous}</span>
          <span className="text-[#667085]">No entry {levelBacktest.noEntry} · no exit {levelBacktest.noExit}</span>
          {levelBacktest.pendingSessions > 0 && <span className="text-[#667085]">Pending next session {levelBacktest.pendingSessions}</span>}
          {levelBacktest.missingSessions > 0 && <span className="text-[#9A5B00]">No candle {levelBacktest.missingSessions}</span>}
          <span className="text-[#98A0AE]">Entry on fundflow break · open points use session close · same-day stop/target is excluded as ambiguous.</span>
        </> : <span role="status" className="text-[#9A5B00]">{backtestError}</span>}
      </div>}
      {levelBacktest && levelBacktest.trades.length > 0 && <div className="max-h-56 overflow-auto border-b border-[#E6E8ED]">
        <table className="w-full min-w-[900px] text-[10px] tabular-nums">
          <thead className="sticky top-0 bg-[#F8F9FB] text-[#7C7E8C]"><tr>
            <th className="px-3 py-2 text-left">Session</th><th className="px-2 py-2 text-left">Bias</th><th className="px-2 py-2 text-right">Trigger / entry</th><th className="px-2 py-2 text-right">T1</th><th className="px-2 py-2 text-right">T2</th><th className="px-2 py-2 text-right">Stop</th><th className="px-2 py-2 text-left">Result</th><th className="px-3 py-2 text-right">Underlying points</th>
          </tr></thead>
          <tbody className="divide-y divide-[#F0F1F3]">{levelBacktest.trades.map((trade) => <tr key={trade.date}>
            <td className="px-3 py-2 text-[#344054]">{dateLabel(trade.date)}</td>
            <td className={`px-2 py-2 font-semibold ${trade.bias === 'CE' ? 'text-[#008C6A]' : 'text-[#D84F37]'}`}>{trade.bias}</td>
            <td className="px-2 py-2 text-right">{fmt(trade.trigger)}{trade.entry === null ? ' · no break' : ''}</td>
            <td className="px-2 py-2 text-right">{fmt(trade.target1)}</td><td className="px-2 py-2 text-right">{fmt(trade.target2)}</td><td className="px-2 py-2 text-right">{fmt(trade.stop)}</td>
            <td className="px-2 py-2 capitalize text-[#667085]">{trade.outcome.replace('-', ' ')}</td>
            <td className={`px-3 py-2 text-right font-semibold ${trade.points === null ? 'text-[#98A0AE]' : trade.points >= 0 ? 'text-[#008C6A]' : 'text-[#D84F37]'}`}>{trade.points === null ? '—' : `${trade.points >= 0 ? '+' : ''}${fmt(trade.points)}`}</td>
          </tr>)}</tbody>
        </table>
      </div>}
      {levelBacktest && settingsComparison.length > 0 && <div className="border-b border-[#E6E8ED] bg-[#FBFCFD] px-4 py-3">
        <div className="mb-2 flex flex-wrap items-baseline justify-between gap-2">
          <div className="text-[10px] font-semibold text-[#344054]">Rule comparison · chronological 2/3 train, 1/3 holdout</div>
          <div className="text-[9px] text-[#98A0AE]">Grid checks band factor and minimum premium tilt. No setting is auto-applied.</div>
        </div>
        <div className="max-h-40 overflow-auto">
          <table className="w-full min-w-[520px] text-[10px] tabular-nums">
            <thead className="sticky top-0 bg-[#F8F9FB] text-[#7C7E8C]"><tr><th className="px-2 py-1.5 text-left">Band factor</th><th className="px-2 py-1.5 text-right">Min premium tilt</th><th className="px-2 py-1.5 text-right">Train points</th><th className="px-2 py-1.5 text-right">Holdout points</th><th className="px-2 py-1.5 text-right">Holdout resolved / ambiguous</th></tr></thead>
            <tbody className="divide-y divide-[#F0F1F3]">{[...settingsComparison].sort((a, b) => b.trainPoints - a.trainPoints).map((row) => <tr key={`${row.factor}-${row.minPremiumImbalance}`} className={row.factor === trainLeader?.factor && row.minPremiumImbalance === trainLeader?.minPremiumImbalance ? 'bg-[#F1FBF7]' : ''}>
              <td className="px-2 py-1.5">{row.factor.toFixed(2)}%</td><td className="px-2 py-1.5 text-right">{fmt(row.minPremiumImbalance * 100, 0)}%</td>
              <td className={`px-2 py-1.5 text-right font-semibold ${row.trainPoints >= 0 ? 'text-[#008C6A]' : 'text-[#D84F37]'}`}>{row.trainPoints >= 0 ? '+' : ''}{fmt(row.trainPoints)}</td>
              <td className={`px-2 py-1.5 text-right font-semibold ${row.holdoutPoints >= 0 ? 'text-[#008C6A]' : 'text-[#D84F37]'}`}>{row.holdoutPoints >= 0 ? '+' : ''}{fmt(row.holdoutPoints)}</td>
              <td className="px-2 py-1.5 text-right">{row.holdoutTrades} / {row.holdoutAmbiguous}</td>
            </tr>)}</tbody>
          </table>
        </div>
        <p className="mt-2 text-[9px] leading-relaxed text-[#7C7E8C]">Points include confirmed target and stop exits only. Open mark-to-close is shown separately above. Daily OHLC cannot order trigger, stop, and target touches inside a session; ambiguous sessions are excluded. A small holdout is not evidence of future profitability.</p>
      </div>}
      {monthImportMessage && <div role="status" className="border-b border-[#E6E8ED] bg-[#FBFCFD] px-4 py-2 text-[10px] text-[#667085]">{monthImportMessage}</div>}
      {activeRecords.length === 0 ? <div className="grid flex-1 place-items-center px-4 py-12 text-center">
        <div><div className="text-sm font-semibold text-[#344054]">No {SYMBOL_CATALOG[activeSymbol].shortName} records yet</div><p className="mt-1 text-xs text-[#7C7E8C]">Save the Upstox plan above or add the first day manually.</p><button type="button" onClick={() => setFormOpen(true)} className="mt-3 rounded-lg bg-[#00B386] px-3 py-2 text-xs font-semibold text-white print:hidden">Add first day</button></div>
      </div> : <div className="min-h-0 flex-1 overflow-auto">
        <table className="w-full min-w-[1260px] text-xs">
          <thead className="sticky top-0 z-10 border-b border-[#E6E8ED] bg-[#F8F9FB] text-[10px] uppercase tracking-wide text-[#7C7E8C]"><tr>
            <th className="px-3 py-2.5 text-left">Target day</th><th className="px-3 py-2.5 text-right">Input H / L / close</th><th className="px-3 py-2.5 text-right">Range / adj.</th><th className="px-3 py-2.5 text-right">Fundflow</th><th className="px-3 py-2.5 text-right">CE premium</th><th className="px-3 py-2.5 text-right">PE premium</th><th className="px-3 py-2.5 text-right">SNIPPER</th><th className="px-3 py-2.5 text-right text-[#008C6A]">H1 outer / H2 near</th><th className="px-3 py-2.5 text-right text-[#D84F37]">L1 outer / L2 near</th><th className="px-3 py-2.5 text-left">Bias / trigger</th><th className="px-2 py-2.5 print:hidden" />
          </tr></thead>
          <tbody className="divide-y divide-[#F0F1F3]">{activeRecords.map((record) => {
            const levels = deriveSnipperRecord(record);
            const selected = selectedId === record.id;
            return <tr key={record.id} onClick={() => setSelectedId(record.id)} className={`cursor-pointer ${selected ? 'bg-[#F1FBF7]' : 'hover:bg-[#F8FBFA]'}`}>
              <td className="whitespace-nowrap px-3 py-2.5 font-medium text-[#1E2233]">{dateLabel(record.date)}<span className="ml-1.5 text-[10px] text-[#98A0AE]">{selected && 'Selected'}</span>{record.inputDate && <div className="text-[9px] font-normal text-[#98A0AE]">inputs from {dateLabel(record.inputDate)}</div>}</td>
              <td className="whitespace-nowrap px-3 py-2.5 text-right font-mono tabular-nums"><span className="text-[#008C6A]">{whole(record.high)}</span><span className="mx-1 text-[#98A0AE]">/</span><span className="text-[#D84F37]">{whole(record.low)}</span><span className="ml-1 text-[10px] text-[#98A0AE]">C {whole(record.close)}</span></td>
              <td className="whitespace-nowrap px-3 py-2.5 text-right font-mono tabular-nums"><span>{whole(levels.diff)}</span><span className="ml-1 text-[10px] text-[#98A0AE]">· {fmt(levels.rangeFactor, 4)}</span></td>
              <td className="px-3 py-2.5 text-right font-mono tabular-nums">{whole(record.fundFlow)}</td>
              <td className={`px-3 py-2.5 text-right font-mono tabular-nums ${levels.belowCE ? 'text-[#D84F37]' : 'text-[#344054]'}`}>{fmt(record.ce)}<span className="ml-1 text-[10px] text-[#98A0AE]">{whole(record.ceStrike)}</span></td>
              <td className={`px-3 py-2.5 text-right font-mono tabular-nums ${levels.belowPE ? 'text-[#D84F37]' : 'text-[#344054]'}`}>{fmt(record.pe)}<span className="ml-1 text-[10px] text-[#98A0AE]">{whole(record.peStrike)}</span></td>
              <td title={`SNIPPER adjustment: ${fmt(levels.sniperFactor, 4)} = ${fmt(levels.sniper, 3)} × 26.11%`} className="px-3 py-2.5 text-right font-mono font-semibold tabular-nums text-[#008C6A]">{fmt(levels.sniper, 3)}<div className="text-[9px] font-normal text-[#98A0AE]">adj {fmt(levels.sniperFactor, 2)}</div></td>
              <td className="px-3 py-2.5"><LevelPair first={levels.high1} second={levels.high2} tone="high" /></td>
              <td className="px-3 py-2.5"><LevelPair first={levels.low1} second={levels.low2} tone="low" /></td>
              <td className="px-3 py-2.5">{levels.potential ? <span title={`${levels.potential} premium is higher by ${fmt(levels.premiumEdge)} points (CE ${fmt(record.ce)} vs PE ${fmt(record.pe)}). Wait for spot ${levels.potential === 'CE' ? 'above' : 'below'} ${whole(record.fundFlow)}. ${levels.potential === 'CE' ? 'Stop L2, T1 H2, T2 H1.' : 'Stop H2, T1 L2, T2 L1.'} Conditional map only.`} className="rounded-full bg-[#E9F8F2] px-2 py-1 font-semibold text-[#008C6A]">{levels.potential} tilt +{fmt(levels.premiumEdge)} premium pts · spot {levels.potential === 'CE' ? '> ' : '< '}{whole(record.fundFlow)}</span> : <span className="text-[#98A0AE]">No premium tilt</span>}</td>
              <td className="px-2 py-2.5 text-right print:hidden"><button type="button" aria-label={`Delete ${dateLabel(record.date)} record`} onClick={(event) => { event.stopPropagation(); removeRecord(record.id); }} className="rounded p-1.5 text-[#98A0AE] hover:bg-[#FEF2F0] hover:text-[#D84F37]"><Trash2 className="h-3.5 w-3.5" /></button></td>
            </tr>;
          })}</tbody>
        </table>
      </div>}
      <div className="border-t border-[#E6E8ED] px-4 py-2 text-[10px] leading-relaxed text-[#7C7E8C]">SNIPPER = (CE + PE) ÷ 2 · H1 / L1 = fundflow ± (SNIPPER + prior range × 26.11% ÷ 2) · H2 / L2 = fundflow ± (SNIPPER × 26.11%)</div>
    </section>
    </details>
  </main>;
}
