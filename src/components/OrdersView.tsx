import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  ArrowUpRight,
  CheckCircle2,
  Flame,
  RefreshCw,
  Search,
  ShieldCheck,
  TrendingDown,
  TrendingUp,
  X,
} from 'lucide-react';
import {
  SYMBOL_CATALOG,
  type SymbolId,
  type TickerQuote,
  type UpstoxOrderRecord,
  type UpstoxPositionRecord,
} from '../types/trading';
import { formatInr, formatPrice } from '../engine/indicators';
import type { AlgoPosition, AlgoStatusResponse } from '../types/algo';

interface OrdersViewProps {
  quotes: TickerQuote[];
  onOpenSymbol: (symbol: SymbolId) => void;
  onNavigateTab: (tab: 'terminal' | 'algo' | 'snipper') => void;
}

type OrderFilter = 'all' | 'open' | 'closed' | 'paper' | 'live';

const COMMODITY_IDS: SymbolId[] = ['CRUDEOIL', 'GOLD', 'USDINR'];

const formatIstTime = (epochSec: number) =>
  new Date(epochSec * 1000).toLocaleString('en-IN', {
    timeZone: 'Asia/Kolkata',
    day: '2-digit',
    month: 'short',
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
  });

export function OrdersView({ quotes, onOpenSymbol, onNavigateTab }: OrdersViewProps) {
  const [algoStatus, setAlgoStatus] = useState<AlgoStatusResponse | null>(null);
  const [brokerOrders, setBrokerOrders] = useState<UpstoxOrderRecord[]>([]);
  const [brokerPositions, setBrokerPositions] = useState<UpstoxPositionRecord[]>([]);
  const [filter, setFilter] = useState<OrderFilter>('all');
  const [search, setSearch] = useState('');
  const [loading, setLoading] = useState(true);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [notice, setNotice] = useState<{ ok: boolean; text: string } | null>(null);

  const loadAll = useCallback(async (silent = false) => {
    if (!silent) setLoading(true);
    try {
      const [algoResp, ordResp, posResp] = await Promise.all([
        fetch('/api/algo/status', { cache: 'no-store' }),
        fetch('/api/upstox/orders', { cache: 'no-store' }),
        fetch('/api/upstox/positions', { cache: 'no-store' }),
      ]);
      if (algoResp.ok) {
        setAlgoStatus((await algoResp.json()) as AlgoStatusResponse);
      }
      if (ordResp.ok) {
        const od = (await ordResp.json()) as { orders?: UpstoxOrderRecord[] };
        setBrokerOrders(Array.isArray(od.orders) ? od.orders : []);
      }
      if (posResp.ok) {
        const pd = (await posResp.json()) as { positions?: UpstoxPositionRecord[] };
        setBrokerPositions(Array.isArray(pd.positions) ? pd.positions : []);
      }
    } catch {
      if (!silent) setNotice({ ok: false, text: 'Could not refresh orders. Please retry.' });
    } finally {
      if (!silent) setLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadAll(false);
    const id = window.setInterval(() => void loadAll(true), 5000);
    return () => window.clearInterval(id);
  }, [loadAll]);

  const handleClosePaper = async (pos: AlgoPosition) => {
    setBusyId(pos.id);
    setNotice(null);
    try {
      const resp = await fetch('/api/algo/close-position', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ id: pos.id }),
      });
      const data = (await resp.json()) as AlgoStatusResponse & { error?: string };
      if (!resp.ok) {
        setNotice({ ok: false, text: data.error ?? 'Could not close paper position.' });
        return;
      }
      setAlgoStatus(data);
      setNotice({ ok: true, text: `Closed ${pos.tradingSymbol} paper position.` });
    } catch {
      setNotice({ ok: false, text: 'Network error while closing position.' });
    } finally {
      setBusyId(null);
    }
  };

  const handleTestPaperTrade = async () => {
    setBusyId('__test__');
    setNotice(null);
    try {
      const scanResp = await fetch('/api/algo/scan-now', { method: 'POST' });
      const scanData = (await scanResp.json()) as AlgoStatusResponse;
      setAlgoStatus(scanData);
      const resp = await fetch('/api/algo/simulate-trade', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({}),
      });
      const data = (await resp.json()) as AlgoStatusResponse & { error?: string };
      if (!resp.ok) {
        setNotice({ ok: false, text: data.error ?? 'No active signal available to test right now.' });
        return;
      }
      setAlgoStatus(data);
      setNotice({ ok: true, text: 'Paper test position opened! Track live MTM, SL, and Target below.' });
    } catch {
      setNotice({ ok: false, text: 'Failed to place paper test order.' });
    } finally {
      setBusyId(null);
    }
  };

  const handleTestCrudeTrade = async () => {
    setBusyId('__crude__');
    setNotice(null);
    try {
      const resp = await fetch('/api/algo/simulate-trade', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ symbol: 'CRUDEOIL' }),
      });
      const data = (await resp.json()) as AlgoStatusResponse & { error?: string };
      if (!resp.ok) {
        setNotice({ ok: false, text: data.error ?? 'Could not open Crude Oil paper test trade.' });
        return;
      }
      setAlgoStatus(data);
      setNotice({ ok: true, text: 'Crude Oil WTI paper test position opened on live market hours (09:00–23:30 IST).' });
    } catch {
      setNotice({ ok: false, text: 'Failed to place Crude Oil paper test order.' });
    } finally {
      setBusyId(null);
    }
  };

  const isCommSym = (sym: string) => sym === 'CRUDEOIL' || sym === 'GOLD' || sym === 'USDINR';
  const fmtUnit = (sym: string, val: number) => (isCommSym(sym) ? `$${val.toFixed(2)}` : `₹${val.toFixed(2)}`);

  const positions = algoStatus?.positions ?? [];
  const filteredPositions = useMemo(() => {
    const q = search.trim().toLowerCase();
    return positions.filter((p) => {
      if (filter === 'open' && p.status !== 'open') return false;
      if (filter === 'closed' && p.status !== 'closed') return false;
      if (filter === 'paper' && p.mode !== 'paper') return false;
      if (filter === 'live' && p.mode !== 'live') return false;
      if (!q) return true;
      return (
        p.tradingSymbol.toLowerCase().includes(q) ||
        p.symbol.toLowerCase().includes(q) ||
        p.strategyName.toLowerCase().includes(q) ||
        p.optionType.toLowerCase().includes(q)
      );
    });
  }, [positions, filter, search]);

  const stats = useMemo(() => {
    const open = positions.filter((p) => p.status === 'open');
    const closed = positions.filter((p) => p.status === 'closed');
    const wins = closed.filter((p) => p.netPnlRs > 0).length;
    const losses = closed.filter((p) => p.netPnlRs < 0).length;
    const realizedInr = closed.filter((p) => !isCommSym(p.symbol)).reduce((s, p) => s + p.netPnlRs, 0);
    const realizedUsd = closed.filter((p) => isCommSym(p.symbol)).reduce((s, p) => s + p.netPnlRs, 0);
    const openMtmInr = open.filter((p) => !isCommSym(p.symbol)).reduce((s, p) => s + p.netPnlRs, 0);
    const openMtmUsd = open.filter((p) => isCommSym(p.symbol)).reduce((s, p) => s + p.netPnlRs, 0);
    const openUsdCount = open.filter((p) => isCommSym(p.symbol)).length;
    return {
      total: positions.length,
      openCount: open.length,
      wins,
      losses,
      realizedInr,
      realizedUsd,
      openMtmInr,
      openMtmUsd,
      openUsdCount,
    };
  }, [positions]);

  const quoteBySymbol = useMemo(() => {
    const map = new Map<string, TickerQuote>();
    for (const q of quotes) {
      map.set(q.id, q);
      map.set(q.label, q);
    }
    return map;
  }, [quotes]);

  return (
    <div className="w-full space-y-5 vfx-fade-in">
      {/* Header */}
      <header className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight text-[#1E2233]">Orders & Positions</h1>
          <p className="mt-1 text-sm text-[#7C7E8C]">
            Full paper auto-trade ledger, live broker orders, MTM tracking, and commodity watchlist.
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            disabled={busyId === '__crude__'}
            onClick={() => void handleTestCrudeTrade()}
            className="inline-flex items-center gap-1.5 rounded-lg border border-[#F59E0B]/60 bg-[#FFFBEB] px-3 py-2 text-xs font-semibold text-[#B45309] hover:bg-[#FEF3C7] disabled:opacity-50 cursor-pointer"
            title="Test a live-hours CRUDEOIL paper position (09:00–23:30 IST)"
          >
            <Flame className="w-3.5 h-3.5" />
            {busyId === '__crude__' ? 'Opening Crude…' : 'Test Crude Oil'}
          </button>
          <button
            type="button"
            disabled={busyId === '__test__'}
            onClick={() => void handleTestPaperTrade()}
            className="inline-flex items-center gap-1.5 rounded-lg bg-[#00B386] px-3.5 py-2 text-xs font-semibold text-white hover:bg-[#009E76] disabled:opacity-50 cursor-pointer"
          >
            <ShieldCheck className="w-3.5 h-3.5" />
            {busyId === '__test__' ? 'Opening Test…' : 'Test Paper Order'}
          </button>
          <button
            type="button"
            onClick={() => void loadAll(false)}
            className="inline-flex items-center gap-1.5 rounded-lg border border-[#D4D8E1] bg-white px-3 py-2 text-xs font-semibold text-[#1E2233] hover:bg-[#F8F9FB] cursor-pointer"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
            Refresh
          </button>
          <button
            type="button"
            onClick={() => onNavigateTab('algo')}
            className="inline-flex items-center gap-1.5 rounded-lg border border-[#D4D8E1] bg-white px-3 py-2 text-xs font-semibold text-[#4338CA] hover:bg-[#EEF2FF] cursor-pointer"
          >
            Algo Desk
            <ArrowUpRight className="w-3.5 h-3.5" />
          </button>
        </div>
      </header>

      {notice && (
        <div
          role="status"
          className={`flex items-center justify-between gap-3 rounded-xl border px-4 py-2.5 text-xs font-medium ${
            notice.ok
              ? 'border-[#A7F3D0] bg-[#ECFDF5] text-[#047857]'
              : 'border-[#FECACA] bg-[#FEF2F2] text-[#B91C1C]'
          }`}
        >
          <span>{notice.text}</span>
          <button type="button" onClick={() => setNotice(null)} className="cursor-pointer opacity-70 hover:opacity-100">
            <X className="w-3.5 h-3.5" />
          </button>
        </div>
      )}

      {/* KPI Strip */}
      <section className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-5 gap-3">
        {[
          { label: 'Total Orders', value: String(stats.total), sub: `${brokerOrders.length} broker orders` },
          { label: 'Open Positions', value: String(stats.openCount), sub: `${brokerPositions.length} live broker` },
          { label: 'Wins / Losses', value: `${stats.wins}W / ${stats.losses}L`, sub: 'Closed algo trades' },
          {
            label: 'Realized P&L',
            value: `${stats.realizedInr >= 0 ? '+' : ''}${formatInr(stats.realizedInr)}`,
            tone: stats.realizedInr >= 0 ? 'text-[#008B68]' : 'text-[#C94126]',
            sub: stats.realizedUsd !== 0 ? `USD ${stats.realizedUsd >= 0 ? '+' : ''}$${stats.realizedUsd.toFixed(2)}` : 'After brokerage',
          },
          {
            label: stats.openUsdCount > 0 && stats.openMtmInr === 0 ? 'Open MTM (USD)' : 'Open MTM',
            value:
              stats.openUsdCount > 0 && stats.openMtmInr === 0
                ? `${stats.openMtmUsd >= 0 ? '+' : ''}$${stats.openMtmUsd.toFixed(2)}`
                : `${stats.openMtmInr >= 0 ? '+' : ''}${formatInr(stats.openMtmInr)}`,
            tone:
              (stats.openUsdCount > 0 && stats.openMtmInr === 0 ? stats.openMtmUsd : stats.openMtmInr) >= 0
                ? 'text-[#008B68]'
                : 'text-[#C94126]',
            sub:
              stats.openUsdCount > 0 && stats.openMtmInr !== 0
                ? `Crude ${stats.openMtmUsd >= 0 ? '+' : ''}$${stats.openMtmUsd.toFixed(2)}`
                : algoStatus?.config.mode === 'live'
                ? 'Live mode'
                : 'Paper mode',
          },
        ].map((kpi) => (
          <div key={kpi.label} className="rounded-xl border border-[#ECEDF0] bg-white px-4 py-3.5">
            <div className="text-[11px] font-medium text-[#7C7E8C]">{kpi.label}</div>
            <div className={`mt-1 text-xl font-bold font-mono tabular-nums ${kpi.tone ?? 'text-[#1E2233]'}`}>
              {kpi.value}
            </div>
            <div className="mt-0.5 text-[11px] text-[#98A2B3]">{kpi.sub}</div>
          </div>
        ))}
      </section>

      {/* Commodity Focus Watchlist */}
      <section className="rounded-xl border border-[#ECEDF0] bg-white p-4">
        <div className="flex flex-wrap items-center justify-between gap-2 mb-3">
          <div className="flex items-center gap-2">
            <Flame className="w-4 h-4 text-[#D97706]" />
            <h2 className="text-sm font-semibold text-[#1E2233]">Commodities & FX Focus</h2>
          </div>
          <span className="text-[11px] text-[#7C7E8C]">Click any instrument to open its chart & volume profile in Terminal</span>
        </div>
        <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
          {COMMODITY_IDS.map((sym) => {
            const meta = SYMBOL_CATALOG[sym];
            const q = quoteBySymbol.get(sym) ?? quoteBySymbol.get(meta.shortName);
            const price = q?.price ?? 0;
            const pct = q?.changePct ?? 0;
            const up = pct >= 0;
            return (
              <button
                key={sym}
                type="button"
                onClick={() => onOpenSymbol(sym)}
                className="flex items-center justify-between rounded-xl border border-[#ECEDF0] bg-[#FAFBFC] hover:border-[#00B386] hover:bg-[#F3FCF9] px-4 py-3 text-left transition-colors cursor-pointer"
              >
                <div>
                  <div className="text-sm font-semibold text-[#1E2233]">{meta.displayName}</div>
                  <div className="text-[11px] text-[#7C7E8C]">
                    Lot {meta.lotSize} · {meta.category.toUpperCase()}
                  </div>
                </div>
                <div className="text-right font-mono tabular-nums">
                  <div className="text-sm font-bold text-[#1E2233]">{price > 0 ? formatPrice(price) : '—'}</div>
                  <div className={`inline-flex items-center gap-0.5 text-[11px] font-semibold ${up ? 'text-[#008B68]' : 'text-[#C94126]'}`}>
                    {up ? <TrendingUp className="w-3 h-3" /> : <TrendingDown className="w-3 h-3" />}
                    {up ? '+' : ''}{pct.toFixed(2)}%
                  </div>
                </div>
              </button>
            );
          })}
        </div>
      </section>

      {/* Algo & Paper Order Ledger */}
      <section className="rounded-xl border border-[#ECEDF0] bg-white overflow-hidden">
        <div className="px-4 py-3 border-b border-[#ECEDF0] bg-[#F8F9FB] flex flex-wrap items-center justify-between gap-3">
          <div className="flex flex-wrap items-center gap-1.5">
            {([
              ['all', 'All'],
              ['open', 'Open'],
              ['closed', 'Closed'],
              ['paper', 'Paper'],
              ['live', 'Live'],
            ] as Array<[OrderFilter, string]>).map(([id, label]) => (
              <button
                key={id}
                type="button"
                onClick={() => setFilter(id)}
                className={`px-3 py-1 rounded-md text-xs font-semibold cursor-pointer ${
                  filter === id
                    ? 'bg-[#1E2233] text-white'
                    : 'bg-white border border-[#E4E7EC] text-[#475467] hover:border-[#00B386]'
                }`}
              >
                {label}
              </button>
            ))}
          </div>
          <div className="relative w-full sm:w-64">
            <Search className="w-3.5 h-3.5 text-[#98A2B3] absolute left-2.5 top-1/2 -translate-y-1/2" />
            <input
              type="text"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Search contract, strategy…"
              className="w-full pl-8 pr-3 py-1.5 text-xs rounded-lg border border-[#D4D8E1] bg-white focus:outline-none focus:border-[#00B386]"
            />
          </div>
        </div>

        <div className="overflow-x-auto">
          <table className="w-full min-w-[920px] text-xs">
            <thead className="border-b border-[#ECEDF0] bg-[#FAFBFC] text-[#7C7E8C]">
              <tr>
                <th className="px-4 py-2.5 text-left font-medium">Time (IST)</th>
                <th className="px-3 py-2.5 text-left font-medium">Contract</th>
                <th className="px-3 py-2.5 text-left font-medium">Mode</th>
                <th className="px-3 py-2.5 text-left font-medium">Strategy</th>
                <th className="px-3 py-2.5 text-right font-medium">Qty</th>
                <th className="px-3 py-2.5 text-right font-medium">Entry Opt</th>
                <th className="px-3 py-2.5 text-right font-medium">LTP / Exit</th>
                <th className="px-3 py-2.5 text-right font-medium">Spot SL / Tgt</th>
                <th className="px-3 py-2.5 text-right font-medium">Net P&L</th>
                <th className="px-3 py-2.5 text-left font-medium">Status</th>
                <th className="px-4 py-2.5 text-right font-medium">Action</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#F0F1F4] font-mono tabular-nums">
              {filteredPositions.length === 0 ? (
                <tr>
                  <td colSpan={11} className="px-4 py-10 text-center font-sans text-[#7C7E8C]">
                    No orders match this filter yet. Click <strong>Test Paper Order</strong> above to verify an end-to-end paper trade.
                  </td>
                </tr>
              ) : (
                filteredPositions.map((pos) => {
                  const profit = pos.netPnlRs >= 0;
                  const ltpOrExit = pos.status === 'open' ? pos.currentOptionPrice : pos.exitOptionPrice ?? pos.currentOptionPrice;
                  return (
                    <tr key={pos.id} className="hover:bg-[#F8F9FB]">
                      <td className="px-4 py-3 font-sans text-[#475467] whitespace-nowrap">{formatIstTime(pos.entryTime)}</td>
                      <td className="px-3 py-3 font-sans font-semibold text-[#1E2233] whitespace-nowrap">
                        <button
                          type="button"
                          onClick={() => onOpenSymbol(pos.symbol)}
                          className="hover:text-[#008B68] hover:underline cursor-pointer"
                        >
                          {pos.tradingSymbol}
                        </button>
                        <div className="text-[10px] font-normal text-[#7C7E8C]">
                          {pos.symbol} · {pos.optionType}
                        </div>
                      </td>
                      <td className="px-3 py-3 font-sans">
                        <span
                          className={`text-[11px] font-semibold ${
                            pos.mode === 'live' ? 'text-[#C94126]' : 'text-[#008B68]'
                          }`}
                        >
                          {pos.mode === 'live' ? 'Live' : 'Paper'}
                        </span>
                      </td>
                      <td className="px-3 py-3 font-sans text-[#344054] whitespace-nowrap">{pos.strategyName}</td>
                      <td className="px-3 py-3 text-right">{pos.quantity}</td>
                      <td className="px-3 py-3 text-right">{fmtUnit(pos.symbol, pos.entryOptionPrice)}</td>
                      <td className="px-3 py-3 text-right">{fmtUnit(pos.symbol, ltpOrExit)}</td>
                      <td className="px-3 py-3 text-right whitespace-nowrap text-[#475467]">
                        <span className="text-[#C94126]">{formatPrice(pos.stopSpot)}</span>
                        <span className="mx-1 text-[#CBD5E1]">/</span>
                        <span className="text-[#008B68]">{formatPrice(pos.targetSpot)}</span>
                      </td>
                      <td className={`px-3 py-3 text-right font-bold whitespace-nowrap ${profit ? 'text-[#008B68]' : 'text-[#C94126]'}`}>
                        {profit ? '+' : ''}{isCommSym(pos.symbol) ? `$${pos.netPnlRs.toFixed(2)}` : formatInr(pos.netPnlRs)}
                      </td>
                      <td className="px-3 py-3 font-sans whitespace-nowrap">
                        {pos.status === 'open' ? (
                          <span className="text-[11px] font-semibold text-[#008B68]">Open</span>
                        ) : (
                          <span className="inline-flex items-center gap-1 text-[11px] font-medium text-[#667085] capitalize">
                            <CheckCircle2 className="w-3 h-3" />
                            {pos.exitReason?.replaceAll('_', ' ') ?? 'Closed'}
                          </span>
                        )}
                      </td>
                      <td className="px-4 py-3 text-right font-sans">
                        {pos.status === 'open' && pos.mode === 'paper' ? (
                          algoStatus?.symbolMarketOpen?.[pos.symbol] === false ? (
                            <span
                              title={`Locked outside ${algoStatus.symbolMarketHours?.[pos.symbol] ?? 'market hours'}`}
                              className="inline-flex items-center px-2 py-1 rounded border border-[#E4E7EC] bg-[#F8F9FB] text-[#98A2B3] text-[10px] font-semibold cursor-not-allowed whitespace-nowrap"
                            >
                              Market Closed
                            </span>
                          ) : (
                            <button
                              type="button"
                              disabled={busyId === pos.id}
                              onClick={() => void handleClosePaper(pos)}
                              className="px-2.5 py-1 rounded border border-[#FECACA] bg-[#FEF2F2] text-[#B91C1C] text-[11px] font-semibold hover:bg-[#FEE2E2] disabled:opacity-50 cursor-pointer"
                            >
                              {busyId === pos.id ? 'Closing…' : 'Close'}
                            </button>
                          )
                        ) : (
                          <span className="text-[#98A2B3]">—</span>
                        )}
                      </td>
                    </tr>
                  );
                })
              )}
            </tbody>
          </table>
        </div>
      </section>

      {/* Upstox Live Broker Positions & Orders */}
      <section className="rounded-xl border border-[#ECEDF0] bg-white overflow-hidden">
        <div className="px-4 py-3 border-b border-[#ECEDF0] bg-[#F8F9FB] flex flex-wrap items-center justify-between gap-2">
          <h2 className="text-sm font-semibold text-[#1E2233]">
            Upstox Broker Book ({brokerOrders.length} orders · {brokerPositions.length} positions)
          </h2>
          <span className="text-[11px] text-[#7C7E8C]">Read-only sync from connected Upstox account</span>
        </div>
        {brokerPositions.length > 0 && (
          <div className="overflow-x-auto border-b border-[#ECEDF0]">
            <table className="w-full min-w-[640px] text-xs">
              <thead className="border-b border-[#ECEDF0] bg-[#FAFBFC] text-[#7C7E8C]">
                <tr>
                  <th className="px-4 py-2 text-left font-medium">Position</th>
                  <th className="px-3 py-2 text-right font-medium">Qty</th>
                  <th className="px-3 py-2 text-right font-medium">Avg Price</th>
                  <th className="px-3 py-2 text-right font-medium">LTP</th>
                  <th className="px-4 py-2 text-right font-medium">P&amp;L</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#F0F1F4] font-mono tabular-nums">
                {brokerPositions.map((bp, i) => (
                  <tr key={`${bp.tradingSymbol}-${i}`} className="hover:bg-[#F8F9FB]">
                    <td className="px-4 py-2.5 font-sans font-semibold text-[#1E2233]">{bp.tradingSymbol}</td>
                    <td className="px-3 py-2.5 text-right">{bp.quantity}</td>
                    <td className="px-3 py-2.5 text-right">₹{bp.averagePrice.toFixed(2)}</td>
                    <td className="px-3 py-2.5 text-right">₹{bp.lastPrice.toFixed(2)}</td>
                    <td className={`px-4 py-2.5 text-right font-bold ${bp.pnl >= 0 ? 'text-[#008B68]' : 'text-[#C94126]'}`}>
                      {bp.pnl >= 0 ? '+' : ''}{formatInr(bp.pnl)}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
        {brokerOrders.length === 0 ? (
          <div className="px-4 py-6 text-center text-xs text-[#7C7E8C]">
            No live Upstox orders placed today. Paper auto-trades appear in the ledger above.
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full min-w-[700px] text-xs">
              <thead className="border-b border-[#ECEDF0] bg-[#FAFBFC] text-[#7C7E8C]">
                <tr>
                  <th className="px-4 py-2 text-left font-medium">Order ID</th>
                  <th className="px-3 py-2 text-left font-medium">Symbol</th>
                  <th className="px-3 py-2 text-left font-medium">Side</th>
                  <th className="px-3 py-2 text-right font-medium">Qty</th>
                  <th className="px-3 py-2 text-right font-medium">Price</th>
                  <th className="px-3 py-2 text-left font-medium">Status</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#F0F1F4] font-mono tabular-nums">
                {brokerOrders.map((o) => (
                  <tr key={o.orderId} className="hover:bg-[#F8F9FB]">
                    <td className="px-4 py-2.5 text-[#475467]">{o.orderId}</td>
                    <td className="px-3 py-2.5 font-sans font-semibold text-[#1E2233]">{o.tradingSymbol}</td>
                    <td className={`px-3 py-2.5 font-bold ${o.transactionType === 'BUY' ? 'text-[#008B68]' : 'text-[#C94126]'}`}>
                      {o.transactionType}
                    </td>
                    <td className="px-3 py-2.5 text-right">{o.quantity}</td>
                    <td className="px-3 py-2.5 text-right">₹{o.price.toFixed(2)}</td>
                    <td className="px-3 py-2.5 font-sans text-[#475467]">{o.status}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>
    </div>
  );
}
