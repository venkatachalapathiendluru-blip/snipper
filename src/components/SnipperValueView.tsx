import { useCallback, useEffect, useMemo, useState, type FormEvent } from 'react';
import {
  CheckCircle2,
  Copy,
  Link2,
  Plus,
  RefreshCw,
  Trash2,
  AlertCircle,
  ExternalLink,
} from 'lucide-react';
import {
  deriveSnipperRecord,
  isSnipperTradingDate,
  readSnipperFormula,
  readSnipperRecords,
  saveSnipperFormula,
  SNIPPER_FACTOR,
  snipperForecastDate,
  SNIPPER_RECORD_EVENT,
  SNIPPER_STORAGE_KEY,
  type SnipperFormulaId,
  type SnipperRecord,
} from '../engine/snipper';
import { PremiumPairPanel, type UpstoxVerifyState } from './PremiumPairPanel';
import { SnipperLevelsLadder, type SnipperLevelStatsPayload } from './SnipperLevelsLadder';
import { SYMBOL_CATALOG, type SymbolId } from '../types/trading';
import { formatInr } from '../engine/indicators';

interface UpstoxVerifyResponse {
  state: UpstoxVerifyState;
  connected: boolean;
  hasApiKey: boolean;
  hasApiSecret: boolean;
  canConnect: boolean;
  accountMask?: string;
  userName?: string;
  hasStaticIp?: boolean;
  derivativesEnabled?: boolean;
  availableMargin?: number | null;
  redirectUriHint?: string;
  message: string;
}

const INDEXES: SymbolId[] = ['NIFTY50', 'BANKNIFTY', 'SENSEX'];
const fmt = (n: number, digits = 2) =>
  n.toLocaleString('en-IN', { minimumFractionDigits: digits, maximumFractionDigits: digits });
const whole = (n: number) => n.toLocaleString('en-IN', { maximumFractionDigits: 0 });
const todayIst = () =>
  new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Kolkata' }).format(new Date());
const dateLabel = (value: string) =>
  new Date(`${value}T00:00:00`).toLocaleDateString('en-IN', {
    day: '2-digit',
    month: 'short',
    year: 'numeric',
  });

export function SnipperValueView() {
  const [records, setRecords] = useState<SnipperRecord[]>(readSnipperRecords);
  const [activeSymbol, setActiveSymbol] = useState<SymbolId>('NIFTY50');
  const [formula, setFormula] = useState<SnipperFormulaId>(readSnipperFormula);
  const [section, setSection] = useState<'ladder' | 'auto' | 'levels'>('ladder');
  const [formOpen, setFormOpen] = useState(false);

  const handleFormulaChange = (next: SnipperFormulaId) => {
    setFormula(next);
    saveSnipperFormula(next);
  };

  const [verify, setVerify] = useState<UpstoxVerifyResponse | null>(null);
  const [checking, setChecking] = useState(false);
  const [oauthNotice, setOauthNotice] = useState<string | null>(null);
  const [copiedUri, setCopiedUri] = useState(false);
  const [levelStats, setLevelStats] = useState<SnipperLevelStatsPayload | null>(null);
  const [statsLoading, setStatsLoading] = useState(false);

  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    const up = params.get('upstox');
    if (up === 'error') {
      setOauthNotice(params.get('reason') || 'Upstox login failed. Check your Redirect URI and try again.');
      const clean = new URL(window.location.href);
      clean.searchParams.delete('upstox');
      clean.searchParams.delete('reason');
      window.history.replaceState({}, '', `${clean.pathname}${clean.search}${clean.hash}`);
    } else if (up === 'connected') {
      setOauthNotice(null);
    }
  }, []);

  const copyRedirectUri = () => {
    if (!verify?.redirectUriHint) return;
    void navigator.clipboard?.writeText(verify.redirectUriHint).then(() => {
      setCopiedUri(true);
      window.setTimeout(() => setCopiedUri(false), 2000);
    });
  };

  const checkUpstox = useCallback(async (force = false) => {
    setChecking(true);
    try {
      const resp = await fetch(`/api/upstox/verify${force ? '?force=1' : ''}`, {
        cache: 'no-store',
      });
      const data = (await resp.json()) as UpstoxVerifyResponse;
      setVerify(data);
    } catch {
      setVerify({
        state: 'error',
        connected: false,
        hasApiKey: false,
        hasApiSecret: false,
        canConnect: false,
        message: 'Could not reach server to check Upstox status.',
      });
    } finally {
      setChecking(false);
    }
  }, []);

  useEffect(() => {
    void checkUpstox(false);
  }, [checkUpstox]);

  useEffect(() => {
    let active = true;
    setStatsLoading(true);
    void fetch(
      `/api/snipper/level-stats?symbol=${encodeURIComponent(activeSymbol)}&formula=${encodeURIComponent(formula)}`,
      { cache: 'no-store' }
    )
      .then(async (r) => {
        if (!r.ok) return;
        const data = (await r.json()) as SnipperLevelStatsPayload;
        if (active) setLevelStats(data);
      })
      .catch(() => {
        // Keep previous stats silently on transient error
      })
      .finally(() => {
        if (active) setStatsLoading(false);
      });
    return () => {
      active = false;
    };
  }, [activeSymbol, formula]);

  // Load saved server records (preserving all 57 historical rows).
  useEffect(() => {
    let active = true;
    void fetch('/api/snipper/records', { cache: 'no-store' })
      .then(async (response) => {
        if (!response.ok) return;
        const data = (await response.json()) as { records?: SnipperRecord[] };
        if (!active || !Array.isArray(data.records)) return;
        const cleaned = data.records.filter((r) => isSnipperTradingDate(r.date));
        setRecords(cleaned);
        try {
          localStorage.setItem(SNIPPER_STORAGE_KEY, JSON.stringify(cleaned));
        } catch {
          // ignore storage quota errors
        }
      })
      .catch(() => {
        // Keep local cache silently if server is restarting.
      });
    return () => {
      active = false;
    };
  }, []);

  const saveRecords = (next: SnipperRecord[]) => {
    setRecords(next);
    try {
      localStorage.setItem(SNIPPER_STORAGE_KEY, JSON.stringify(next));
    } catch {
      // ignore
    }
    window.dispatchEvent(new CustomEvent(SNIPPER_RECORD_EVENT, { detail: next }));
    void fetch('/api/snipper/records', {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ records: next }),
    });
  };

  const addRecord = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    const date = snipperForecastDate(String(form.get('date')));
    const symbol = String(form.get('symbol')) as SymbolId;
    const fundFlow = Number(form.get('fundFlow'));
    let ceStrike = Number(form.get('ceStrike'));
    let peStrike = Number(form.get('peStrike'));
    if (symbol === 'NIFTY50' && (ceStrike % 100 !== 0 || peStrike % 100 !== 0)) {
      const base = Math.round(fundFlow / 100) * 100;
      ceStrike = ceStrike % 100 !== 0 ? base + 100 : ceStrike;
      peStrike = peStrike % 100 !== 0 ? base - 100 : peStrike;
    }
    const row: SnipperRecord = {
      id: `${symbol}:${date}`,
      symbol,
      date,
      inputDate: String(form.get('inputDate') ?? '') || undefined,
      high: Number(form.get('high')),
      low: Number(form.get('low')),
      close: Number(form.get('close')),
      fundFlow,
      ceStrike,
      peStrike,
      ce: Number(form.get('ce')),
      pe: Number(form.get('pe')),
    };
    const next = [...records.filter((r) => r.id !== row.id), row].sort((a, b) =>
      a.date.localeCompare(b.date)
    );
    saveRecords(next);
    setActiveSymbol(symbol);
    setFormOpen(false);
    event.currentTarget.reset();
  };

  const removeRecord = (id: string) => {
    if (records.length <= 1) return;
    saveRecords(records.filter((r) => r.id !== id));
  };

  const activeRecords = useMemo(
    () =>
      records
        .filter((r) => r.symbol === activeSymbol && isSnipperTradingDate(r.date))
        .sort((a, b) => b.date.localeCompare(a.date)),
    [records, activeSymbol]
  );

  const latest = activeRecords[0];
  const latestLevels = latest ? deriveSnipperRecord(latest, SNIPPER_FACTOR, formula) : null;
  const upstoxState: UpstoxVerifyState = verify?.state ?? 'loading';

  return (
    <main className="mx-auto flex w-full max-w-[1280px] flex-1 flex-col gap-5 px-4 py-6 sm:px-6 lg:px-8">
      {/* 1. Simple Header */}
      <header className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight text-[#1E2233]">
            SNIPPER Algo Watch
          </h1>
          <p className="mt-1 text-sm text-[#7C7E8C]">
            Use round-100 strikes for NIFTY (e.g. 25400 CE / 25200 PE). Levels sync directly to the Terminal chart.
          </p>
        </div>

        {/* Clean Index Segmented Control */}
        <div
          className="inline-flex items-center gap-1 rounded-lg border border-[#ECEDF0] bg-white p-1"
          role="tablist"
          aria-label="Select index"
        >
          {INDEXES.map((symbol) => {
            const selected = symbol === activeSymbol;
            return (
              <button
                key={symbol}
                type="button"
                role="tab"
                aria-selected={selected}
                onClick={() => setActiveSymbol(symbol)}
                className={`rounded-md px-4 py-1.5 text-xs font-semibold transition-colors cursor-pointer ${
                  selected
                    ? 'bg-[#1E2233] text-white'
                    : 'text-[#667085] hover:text-[#1E2233]'
                }`}
              >
                {SYMBOL_CATALOG[symbol].shortName}
              </button>
            );
          })}
        </div>
      </header>

      {/* 2. Single Clean Upstox Connection Card */}
      <section className="rounded-xl border border-[#ECEDF0] bg-white px-5 py-4 flex flex-wrap items-center justify-between gap-4">
        <div className="flex items-start gap-3 min-w-0">
          {upstoxState === 'connected' ? (
            <CheckCircle2 className="w-5 h-5 text-[#00B386] shrink-0 mt-0.5" />
          ) : upstoxState === 'loading' ? (
            <RefreshCw className="w-5 h-5 text-[#7C7E8C] animate-spin shrink-0 mt-0.5" />
          ) : (
            <AlertCircle className="w-5 h-5 text-[#D97706] shrink-0 mt-0.5" />
          )}
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-x-2.5 gap-y-0.5 text-sm">
              <span className="font-semibold text-[#1E2233]">
                {upstoxState === 'connected'
                  ? `Upstox Connected${verify?.accountMask ? ` · ${verify.accountMask}` : ''}`
                  : upstoxState === 'expired'
                  ? 'Upstox Daily Session Expired'
                  : upstoxState === 'loading'
                  ? 'Checking Upstox Connection…'
                  : 'Upstox Not Connected'}
              </span>
              {upstoxState === 'connected' && (
                <span className="text-xs text-[#7C7E8C] font-mono tabular-nums">
                  {verify?.availableMargin !== null && verify?.availableMargin !== undefined
                    ? `Margin ${formatInr(verify.availableMargin)}`
                    : ''}
                  {verify?.hasStaticIp !== undefined && (
                    <>
                      <span className="mx-1.5 text-[#CBD0D8]">·</span>
                      <span className={verify.hasStaticIp ? 'text-[#008B68]' : 'text-[#B45309]'}>
                        {verify.hasStaticIp ? 'Static IP Ready' : 'Static IP Missing'}
                      </span>
                    </>
                  )}
                </span>
              )}
            </div>
            <p className="mt-0.5 text-xs text-[#7C7E8C]">
              {oauthNotice ?? verify?.message ?? 'Verifying token validity, static IP, and available margin…'}
            </p>
            {upstoxState !== 'connected' && verify?.redirectUriHint && (
              <div className="mt-2 flex flex-wrap items-center gap-2 text-[11px] text-[#667085]">
                <span>Redirect URI:</span>
                <code className="rounded bg-[#F8F9FB] border border-[#ECEDF0] px-2 py-0.5 font-mono text-[#1E2233] break-all">
                  {verify.redirectUriHint}
                </code>
                <button
                  type="button"
                  onClick={copyRedirectUri}
                  className="inline-flex items-center gap-1 font-semibold text-[#5367F5] hover:underline cursor-pointer"
                >
                  <Copy className="w-3 h-3" />
                  {copiedUri ? 'Copied' : 'Copy'}
                </button>
              </div>
            )}
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2 shrink-0">
          <button
            type="button"
            onClick={() => void checkUpstox(true)}
            disabled={checking}
            className="inline-flex items-center gap-1.5 rounded-lg border border-[#ECEDF0] bg-white px-3 py-2 text-xs font-medium text-[#44475B] hover:bg-[#F8F9FB] cursor-pointer disabled:opacity-50"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${checking ? 'animate-spin' : ''}`} />
            Check
          </button>

          {verify?.canConnect !== false && (
            <a
              href="/api/upstox/connect"
              target="_top"
              className={`inline-flex items-center gap-1.5 rounded-lg px-4 py-2 text-xs font-semibold transition-colors ${
                upstoxState === 'connected'
                  ? 'border border-[#ECEDF0] bg-white text-[#1E2233] hover:bg-[#F8F9FB]'
                  : 'bg-[#00B386] text-white hover:bg-[#009E76]'
              }`}
            >
              <Link2 className="w-3.5 h-3.5" />
              {upstoxState === 'connected'
                ? 'Reconnect'
                : upstoxState === 'expired'
                ? 'Reconnect Upstox'
                : 'Connect Upstox'}
              <ExternalLink className="w-3 h-3 opacity-75" />
            </a>
          )}
        </div>
      </section>

      {/* 3. Compact Next-Session Algo Levels Strip */}
      {latest && latestLevels && (
        <section className="grid grid-cols-2 md:grid-cols-6 gap-px overflow-hidden rounded-xl border border-[#ECEDF0] bg-[#ECEDF0]">
          <div className="bg-white px-4 py-3.5">
            <div className="text-[11px] text-[#7C7E8C]">Target Session</div>
            <div className="mt-1 text-base font-semibold text-[#1E2233]">
              {dateLabel(latest.date)}
            </div>
            <div className="mt-0.5 text-[11px] text-[#7C7E8C]">
              {latest.inputDate ? `From ${dateLabel(latest.inputDate)}` : 'Saved inputs'}
            </div>
          </div>

          <div className="bg-white px-4 py-3.5">
            <div className="text-[11px] text-[#7C7E8C]">Fundflow Strike</div>
            <div className="mt-1 font-mono text-base font-semibold tabular-nums text-[#1E2233]">
              {whole(latest.fundFlow)}
            </div>
            <div className="mt-0.5 font-mono text-[11px] tabular-nums text-[#7C7E8C]">
              CE {fmt(latest.ce)} · PE {fmt(latest.pe)}
            </div>
          </div>

          <div className="bg-white px-4 py-3.5">
            <div className="text-[11px] text-[#7C7E8C]">SNIPPER Value</div>
            <div className="mt-1 font-mono text-base font-semibold tabular-nums text-[#008B68]">
              {fmt(latestLevels.sniper, 3)}
            </div>
            <div className="mt-0.5 font-mono text-[11px] tabular-nums text-[#7C7E8C]">
              Adj ±{fmt(latestLevels.sniperFactor, 2)}
            </div>
          </div>

          <div className="bg-white px-4 py-3.5">
            <div className="text-[11px] text-[#7C7E8C]">Upside Levels</div>
            <div className="mt-1 font-mono text-base font-semibold tabular-nums text-[#008B68]">
              {fmt(latestLevels.high2)}
            </div>
            <div className="mt-0.5 font-mono text-[11px] tabular-nums text-[#7C7E8C]">
              Outer H1 {fmt(latestLevels.high1)}
            </div>
          </div>

          <div className="bg-white px-4 py-3.5">
            <div className="text-[11px] text-[#7C7E8C]">Downside Levels</div>
            <div className="mt-1 font-mono text-base font-semibold tabular-nums text-[#C94126]">
              {fmt(latestLevels.low2)}
            </div>
            <div className="mt-0.5 font-mono text-[11px] tabular-nums text-[#7C7E8C]">
              Outer L1 {fmt(latestLevels.low1)}
            </div>
          </div>

          <div className="bg-white px-4 py-3.5">
            <div className="text-[11px] text-[#7C7E8C]">Premium Bias</div>
            <div
              className={`mt-1 text-base font-semibold ${
                latestLevels.potential === 'CE'
                  ? 'text-[#008B68]'
                  : latestLevels.potential === 'PE'
                  ? 'text-[#C94126]'
                  : 'text-[#667085]'
              }`}
            >
              {latestLevels.potential ? `${latestLevels.potential} Tilt` : 'Neutral'}
            </div>
            <div className="mt-0.5 font-mono text-[11px] tabular-nums text-[#7C7E8C]">
              {latestLevels.potential ? `+${fmt(latestLevels.premiumEdge)} pts` : 'Balanced'}
            </div>
          </div>
        </section>
      )}

      {/* 4. Focused View Toggle */}
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[#ECEDF0]">
        <div className="flex items-center gap-6 overflow-x-auto no-scrollbar">
          <button
            type="button"
            onClick={() => setSection('ladder')}
            className={`relative pb-3 text-sm font-medium transition-colors cursor-pointer whitespace-nowrap ${
              section === 'ladder' ? 'text-[#00B386]' : 'text-[#667085] hover:text-[#1E2233]'
            }`}
          >
            H2 / H1 · L2 / L1
            {section === 'ladder' && (
              <span className="absolute bottom-0 left-0 right-0 h-[2px] bg-[#00B386] rounded-t" />
            )}
          </button>
          <button
            type="button"
            onClick={() => setSection('auto')}
            className={`relative pb-3 text-sm font-medium transition-colors cursor-pointer whitespace-nowrap ${
              section === 'auto' ? 'text-[#00B386]' : 'text-[#667085] hover:text-[#1E2233]'
            }`}
          >
            Auto 5m Pair Rule
            {section === 'auto' && (
              <span className="absolute bottom-0 left-0 right-0 h-[2px] bg-[#00B386] rounded-t" />
            )}
          </button>
          <button
            type="button"
            onClick={() => setSection('levels')}
            className={`relative pb-3 text-sm font-medium transition-colors cursor-pointer whitespace-nowrap ${
              section === 'levels' ? 'text-[#00B386]' : 'text-[#667085] hover:text-[#1E2233]'
            }`}
          >
            Saved Levels ({activeRecords.length})
            {section === 'levels' && (
              <span className="absolute bottom-0 left-0 right-0 h-[2px] bg-[#00B386] rounded-t" />
            )}
          </button>
        </div>

        {section === 'levels' && (
          <button
            type="button"
            onClick={() => setFormOpen((o) => !o)}
            className="mb-2 inline-flex items-center gap-1.5 rounded-lg bg-[#00B386] px-3.5 py-1.5 text-xs font-semibold text-white hover:bg-[#009E76] cursor-pointer"
          >
            <Plus className="w-3.5 h-3.5" />
            {formOpen ? 'Close' : 'Add Day'}
          </button>
        )}
      </div>

      {/* Primary View: H2 / H1 · L2 / L1 Focus Ladder & Action Plan */}
      {section === 'ladder' && latest && (
        <SnipperLevelsLadder
          record={latest}
          formula={formula}
          onFormulaChange={handleFormulaChange}
          statsPayload={levelStats?.symbol === activeSymbol ? levelStats : null}
          statsLoading={statsLoading}
        />
      )}

      {/* Secondary View: Auto 5m Pair Execution */}
      {section === 'auto' && (
        <PremiumPairPanel
          key={activeSymbol}
          symbol={activeSymbol}
          upstoxState={upstoxState}
          defaultStrike={latest?.fundFlow}
        />
      )}

      {/* Secondary View: Clean 6-Column Saved Levels Table */}
      {section === 'levels' && (
        <div className="space-y-4">
          {formOpen && (
            <form
              onSubmit={addRecord}
              className="rounded-xl border border-[#BFECE0] bg-white p-5 space-y-4"
            >
              <div className="text-sm font-semibold text-[#1E2233]">Add Daily Levels</div>
              <div className="grid grid-cols-2 sm:grid-cols-4 lg:grid-cols-5 gap-3">
                <label className="text-[11px] font-medium text-[#667085]">
                  Index
                  <select
                    name="symbol"
                    defaultValue={activeSymbol}
                    className="mt-1 block w-full rounded-lg border border-[#DDE0E6] bg-[#F8F9FB] px-2.5 py-2 text-xs text-[#1E2233]"
                  >
                    {INDEXES.map((s) => (
                      <option key={s} value={s}>
                        {SYMBOL_CATALOG[s].shortName}
                      </option>
                    ))}
                  </select>
                </label>
                {(
                  [
                    ['date', 'Target Date', 'date', snipperForecastDate(todayIst())],
                    ['inputDate', 'Input Date', 'date', ''],
                    ['high', 'Prior High', 'number', ''],
                    ['low', 'Prior Low', 'number', ''],
                    ['close', 'Prior Close', 'number', ''],
                    ['fundFlow', 'Fundflow', 'number', ''],
                    ['ceStrike', 'CE Strike', 'number', ''],
                    ['peStrike', 'PE Strike', 'number', ''],
                    ['ce', 'CE Close', 'number', ''],
                    ['pe', 'PE Close', 'number', ''],
                  ] as const
                ).map(([name, label, type, value]) => (
                  <label key={name} className="text-[11px] font-medium text-[#667085]">
                    {label}
                    <input
                      required={name !== 'inputDate'}
                      name={name}
                      type={type}
                      defaultValue={value}
                      min={type === 'number' ? '0' : undefined}
                      step={type === 'number' ? 'any' : undefined}
                      className="mt-1 block w-full rounded-lg border border-[#DDE0E6] bg-[#F8F9FB] px-2.5 py-2 text-xs font-mono text-[#1E2233]"
                    />
                  </label>
                ))}
              </div>
              <button
                type="submit"
                className="rounded-lg bg-[#1E2233] px-4 py-2 text-xs font-semibold text-white hover:bg-[#313850] cursor-pointer"
              >
                Save Day
              </button>
            </form>
          )}

          <section className="overflow-hidden rounded-xl border border-[#ECEDF0] bg-white">
            <div className="overflow-x-auto">
              <table className="w-full min-w-[880px] text-xs">
                <thead className="border-b border-[#ECEDF0] bg-[#F8F9FB] text-[#7C7E8C]">
                  <tr>
                    <th className="px-4 py-3 text-left font-medium">Session</th>
                    <th className="px-3 py-3 text-right font-medium">Fundflow</th>
                    <th className="px-3 py-3 text-right font-medium">CE / PE</th>
                    <th className="px-3 py-3 text-right font-medium text-[#008B68]">SNIPPER</th>
                    <th className="px-3 py-3 text-right font-medium">H2 / H1</th>
                    <th className="px-3 py-3 text-right font-medium">L2 / L1</th>
                    <th className="px-3 py-3 text-left font-medium">Bias</th>
                    <th className="px-3 py-3 text-right font-medium" />
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#F0F1F4] font-mono tabular-nums">
                  {activeRecords.map((record) => {
                    const lv = deriveSnipperRecord(record, SNIPPER_FACTOR, formula);
                    const hit =
                      levelStats?.symbol === activeSymbol ? levelStats.perDate[record.date] : undefined;
                    const hasFiftyStrike =
                      record.symbol === 'NIFTY50' &&
                      (record.ceStrike % 100 !== 0 || record.peStrike % 100 !== 0);
                    return (
                      <tr key={record.id} className="hover:bg-[#F8F9FB]">
                        <td className="px-4 py-3 font-sans font-medium text-[#1E2233] whitespace-nowrap">
                          <div>{dateLabel(record.date)}</div>
                          {hasFiftyStrike && (
                            <span
                              title="Older row uses 50s strike — replace with round-100 CE/PE close if needed"
                              className="inline-block mt-0.5 text-[9px] font-semibold text-[#9A5B00] bg-[#FFF5E8] border border-[#F2D7A5] px-1.5 rounded"
                            >
                              50s strike ({record.ceStrike}/{record.peStrike})
                            </span>
                          )}
                        </td>
                        <td className="px-3 py-3 text-right text-[#1E2233]">
                          {whole(record.fundFlow)}
                        </td>
                        <td className="px-3 py-3 text-right text-[#44475B]">
                          <div>{fmt(record.ce)} / {fmt(record.pe)}</div>
                          <div className="text-[10px] text-[#7C7E8C]">
                            {record.ceStrike} / {record.peStrike}
                          </div>
                        </td>
                        <td className="px-3 py-3 text-right font-semibold text-[#008B68]">
                          {fmt(lv.sniper, 3)}
                        </td>
                        <td className="px-3 py-3 text-right text-[#008B68] whitespace-nowrap">
                          <span className={hit?.hitH2 ? 'font-bold underline decoration-[#00B386]/60' : ''}>
                            {fmt(lv.high2)}{hit?.hitH2 ? ' ✓' : ''}
                          </span>
                          <span className="mx-1 text-[#CBD0D8]">·</span>
                          <span className={hit?.hitH1 ? 'font-bold underline decoration-[#008B68]/60' : 'opacity-80'}>
                            {fmt(lv.high1)}{hit?.hitH1 ? ' ✓' : ''}
                          </span>
                        </td>
                        <td className="px-3 py-3 text-right text-[#C94126] whitespace-nowrap">
                          <span className={hit?.hitL2 ? 'font-bold underline decoration-[#EB5B3C]/60' : ''}>
                            {fmt(lv.low2)}{hit?.hitL2 ? ' ✓' : ''}
                          </span>
                          <span className="mx-1 text-[#CBD0D8]">·</span>
                          <span className={hit?.hitL1 ? 'font-bold underline decoration-[#C94126]/60' : 'opacity-80'}>
                            {fmt(lv.low1)}{hit?.hitL1 ? ' ✓' : ''}
                          </span>
                        </td>
                        <td
                          className={`px-3 py-3 font-sans font-semibold ${
                            lv.potential === 'CE'
                              ? 'text-[#008B68]'
                              : lv.potential === 'PE'
                              ? 'text-[#C94126]'
                              : 'text-[#7C7E8C]'
                          }`}
                        >
                          {lv.potential ? `${lv.potential} (+${fmt(lv.premiumEdge)})` : 'Neutral'}
                        </td>
                        <td className="px-3 py-3 text-right">
                          <button
                            type="button"
                            aria-label={`Delete ${dateLabel(record.date)}`}
                            onClick={() => removeRecord(record.id)}
                            className="rounded p-1 text-[#98A0AE] hover:bg-[#FEF2F0] hover:text-[#C94126] cursor-pointer"
                          >
                            <Trash2 className="h-3.5 w-3.5" />
                          </button>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </section>
        </div>
      )}
    </main>
  );
}
