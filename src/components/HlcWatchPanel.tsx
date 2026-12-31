import { useCallback, useEffect, useRef, useState } from 'react';
import { RefreshCw } from 'lucide-react';
import { formatInr, formatIstDateTime, formatPrice as price } from '../engine/indicators';
import { deriveSnipperRecord, type SnipperRecord } from '../engine/snipper';
import type { HlcSignal } from '../engine/hlcReplay';
import type { HlcTicket, HlcWatch } from '../types/hlc';
import { SYMBOL_CATALOG, type SymbolId } from '../types/trading';

const action = 'rounded-lg bg-[#1E2233] px-3 py-2 font-semibold text-white hover:bg-[#353B52] disabled:opacity-50';
const secondary = 'rounded-lg border border-[#DDE0E6] bg-white px-3 py-2 font-medium hover:border-[#008C6A] disabled:opacity-50';
const time = (stamp: number) => formatIstDateTime(stamp).slice(-5);
const setup = (signal: HlcSignal) => signal.setup === 'fundflow-break' ? 'Fundflow break' : 'Prior high / low rejection';

async function request<T>(path: string, body?: object, signal?: AbortSignal): Promise<T> {
  const response = await fetch('/api/snipper/' + path, {
    signal, cache: 'no-store',
    ...(body && { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) }),
  });
  if (!response.headers.get('content-type')?.includes('application/json')) {
    throw new Error('Restart the local server to load the Upstox setup scanner.');
  }
  const data = await response.json();
  if (!response.ok) throw new Error(data.error || 'Upstox request failed.');
  return data;
}

function Levels({ signal }: { signal: HlcSignal }) {
  return <div className="space-y-1">
    <div className="font-semibold">{setup(signal)} · {signal.side} · {time(signal.entryTime)} IST</div>
    <p className="text-[#586479]">{signal.trigger}</p>
    <div className="flex flex-wrap gap-x-4 gap-y-1 tabular-nums">
      <span>Spot close <b>{price(signal.entry)}</b></span>
      <span className="text-[#B4412F]">Stop <b>{price(signal.stop)}</b></span>
      <span className="text-[#006B50]">T1 <b>{price(signal.target1)}</b> · T2 <b>{price(signal.target2)}</b></span>
      <span>Risk {price(Math.abs(signal.entry - signal.stop))} index pts</span>
    </div>
  </div>;
}

export function HlcWatchPanel({ symbol, savePlan, saved }: {
  symbol: SymbolId;
  savePlan: (record: SnipperRecord) => void;
  saved: SnipperRecord[];
}) {
  const [watch, setWatch] = useState<HlcWatch | null>(null);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [ticket, setTicket] = useState<HlcTicket | null>(null);
  const [cap, setCap] = useState('');
  const [manual, setManual] = useState(false);
  const [now, setNow] = useState(Date.now);
  const [busy, setBusy] = useState(false);
  const [loading, setLoading] = useState(false);
  const [confirmReplace, setConfirmReplace] = useState(false);
  const flight = useRef<AbortController | null>(null);
  const sending = useRef(false);
  const refresh = useCallback(async () => {
    flight.current?.abort();
    const controller = new AbortController();
    flight.current = controller;
    setLoading(true);
    try {
      const result = await request<HlcWatch>('watch?symbol=' + symbol, undefined, controller.signal);
      if (controller.signal.aborted) return;
      setWatch(result);
      setError('');
      setTicket(t => t && result.signals.some(s => s.id === t.signal.id) && result.account === t.account ? t : null);
    } catch (e) {
      if (controller.signal.aborted) return;
      setWatch(null);
      setTicket(null);
      setError(e instanceof Error ? e.message : 'Cannot read Upstox.');
    } finally {
      if (!controller.signal.aborted) setLoading(false);
    }
  }, [symbol]);
  useEffect(() => {
    void refresh();
    const timer = setInterval(() => { if (!sending.current) void refresh(); }, 20000);
    return () => { clearInterval(timer); flight.current?.abort(); };
  }, [refresh]);
  useEffect(() => {
    if (!ticket && !watch?.signals.length) return;
    setNow(Date.now());
    const timer = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(timer);
  }, [ticket, watch]);

  async function trade(signal: HlcSignal, reviewed?: HlcTicket) {
    if (sending.current) return;
    sending.current = true;
    setBusy(true);
    setNotice('');
    try {
      if (reviewed) {
        const result = await request<{orderId: string}>('confirm', {
          id: reviewed.id, confirmed: true, maxPremium: Number(cap), manualExit: manual,
        });
        setNotice(`Submitted to Upstox · Order ${result.orderId}. Check the fill below and manage exits in Upstox.`);
      } else {
        const next = await request<HlcTicket>('review', { symbol, signalId: signal.id });
        setNow(Date.now());
        setCap('');
        setManual(false);
        setTicket(next);
      }
    } catch (e) {
      const message = e instanceof Error ? e.message : 'Connection lost.';
      setNotice(reviewed ? message + ' Check Upstox Orders before taking any further action.' : message);
    } finally {
      if (reviewed) {
        setTicket(null);
        void refresh();
      }
      sending.current = false;
      setBusy(false);
    }
  }

  const record = watch?.plan.record;
  const levels = record && deriveSnipperRecord(record);
  const seconds = ticket ? Math.max(0, Math.ceil((ticket.expires - now) / 1000)) : 0;
  const signals = watch?.signals.filter(signal => signal.entryTime * 1000 + 120000 > now) ?? [];
  const order = watch?.submitted;
  const previous = saved.find(r => r.date === record?.date);

  return <section className="overflow-hidden rounded-xl border border-[#D9DEE8] bg-white text-xs text-[#1E2233] print:hidden">
    <div className="flex flex-wrap items-center justify-between gap-3 px-4 py-3">
      <div>
        <h2 className="text-sm font-semibold">{SYMBOL_CATALOG[symbol].shortName} · Upstox setup watch</h2>
        <p className="mt-1 text-[#586479]">{watch
          ? `Account ${watch.account} · ${watch.registeredIp ? 'Static IP registered' : 'Static IP missing'} · ${watch.market.replaceAll('_', ' ')} · Checked ${time(watch.checkedAt / 1000)} IST`
          : 'Checks completed 15-minute candles every 20 seconds while this page is open.'}</p>
      </div>
      <div className="flex items-center gap-2">
        <a className={secondary} href="/api/upstox/connect" target="_blank" rel="noopener noreferrer">{watch ? 'Reconnect' : 'Connect Upstox'}</a>
        <button type="button" disabled={busy || loading} className={secondary} onClick={() => void refresh()} aria-label="Refresh setup">
          <RefreshCw className={`h-4 w-4 ${loading ? 'animate-spin' : ''}`} />
        </button>
      </div>
    </div>
    {error && <p role="alert" className="bg-amber-50 px-4 py-3 text-amber-900">{error}</p>}
    {watch && record && levels && <>
      <div className="flex flex-wrap items-center justify-between gap-2 border-y border-[#DDEFE9] bg-[#F3FBF8] px-4 py-3">
        <div>
          <strong>{record.date} · {levels.potential ? `${levels.potential} tilt +${price(levels.premiumEdge)} premium pts` : 'No premium tilt'}</strong>
          <p className="mt-1" role="status">{watch.signals.length && !signals.length ? 'Signal expired. Waiting for a new confirmation.' : watch.message}</p>
        </div>
        {previous && confirmReplace ? (
          <div className="flex items-center gap-1.5">
            <span className="text-[11px] text-[#7A271A]">Replace {record.date} row?</span>
            <button type="button" className={action} disabled={busy} onClick={() => { setConfirmReplace(false); savePlan(record); }}>
              Confirm
            </button>
            <button type="button" className={secondary} onClick={() => setConfirmReplace(false)}>
              Cancel
            </button>
          </div>
        ) : (
          <button type="button" className={secondary} disabled={busy} onClick={() => {
            if (!previous) savePlan(record);
            else setConfirmReplace(true);
          }}>{previous ? 'Update saved day' : 'Save plan'}</button>
        )}
      </div>
      <div className="grid grid-cols-2 gap-4 px-4 py-3 tabular-nums md:grid-cols-4">
        <div><p className="mb-1 text-[#586479]">Prior high / low · {record.inputDate}</p>
          <b>{price(record.high)} / {price(record.low)}</b></div>
        <div><p className="mb-1 text-[#586479]">Fundflow · prior close {price(record.close)}</p>
          <b>{price(record.fundFlow)}</b> · SNIPPER {price(levels.sniper)}</div>
        <div><p className="mb-1 text-[#586479]">Prior premiums · expiry {watch.plan.expiry}</p>
          <b>CE {price(record.ce)} / PE {price(record.pe)}</b></div>
        <div><p className="mb-1 text-[#586479]">Near and outer spot levels</p>
          <p className="text-[#006B50]">H2 {price(levels.high2)} · H1 {price(levels.high1)}</p>
          <p className="text-[#B4412F]">L2 {price(levels.low2)} · L1 {price(levels.low1)}</p></div>
      </div>
      {watch.quotes && <div className="flex flex-wrap gap-x-5 gap-y-1 px-4 pb-3 tabular-nums">
        <span>Spot <b>{price(watch.quotes.spot)}</b></span>
        <span>{record.fundFlow} CE <b>{price(watch.quotes.ce)}</b></span>
        <span>{record.fundFlow} PE <b>{price(watch.quotes.pe)}</b></span>
        {order && Boolean(order.filled) && <strong className="text-amber-800">{
          (watch.quotes.spot - order.signal.stop) * (order.signal.side === 'CE' ? 1 : -1) <= 0 ? 'Spot beyond stop'
          : (watch.quotes.spot - order.signal.target2) * (order.signal.side === 'CE' ? 1 : -1) >= 0 ? 'Spot at or beyond T2'
          : (watch.quotes.spot - order.signal.target1) * (order.signal.side === 'CE' ? 1 : -1) >= 0 ? 'Spot at or beyond T1'
          : 'Check open quantity in Upstox'
        }</strong>}
      </div>}
      <p className="px-4 pb-3 text-[#586479]">
        {watch.lastClose && `Latest 15m close ${price(watch.lastClose)}. `}
        {levels.potential && `Watch for a close ${levels.potential === 'CE' ? 'above' : 'below'} ${price(record.fundFlow)} before T1. `}
        A sweep of the prior high or low needs a close back inside and a confirming close through the opposite candle edge.
      </p>
      {order && <div className="space-y-2 border-t border-[#D9DEE8] px-4 py-3">
        <strong>Upstox {order.id} · {order.status} · Limit {formatInr(order.limit, 2)}</strong>
        <p>{order.filled === undefined ? 'Check the order book for fill status.' :
          `Filled ${order.filled} of ${watch.plan.lotSize} · Average ${formatInr(order.average ?? 0, 2)}`}</p>
        <Levels signal={order.signal} />
      </div>}
      {!ticket && signals.map(signal => <div key={signal.id} className="flex flex-wrap items-center justify-between gap-3 border-t border-[#D9DEE8] px-4 py-3">
        <Levels signal={signal} />
        <button type="button" className={action} disabled={busy} onClick={() => void trade(signal)}>Review {signal.side} buy</button>
      </div>)}
    </>}
    {ticket && <div className="space-y-3 border-t border-amber-200 bg-amber-50 px-4 py-4" role="region" aria-label="Live entry review">
      <h3 className="text-sm font-semibold">Buy {ticket.contract} · Account {ticket.account}</h3>
      <Levels signal={ticket.signal} />
      <p>Spot {price(ticket.spot)} · Expiry {ticket.expiry} · Intraday · Immediate or cancel</p>
      <p className="text-sm">1 lot × {ticket.quantity} units at a limit of {formatInr(ticket.limit, 2)} · <b>Up to {formatInr(ticket.total, 2)} before fees</b></p>
      <label className="flex flex-wrap items-center gap-2">Maximum premium budget (₹)
        <input type="number" min={ticket.total} step="0.01" value={cap} disabled={busy} onChange={e => setCap(e.target.value)}
          className="w-36 rounded-md border border-amber-300 bg-white p-2" />
      </label>
      <label className="flex items-center gap-2"><input type="checkbox" checked={manual} disabled={busy} onChange={e => setManual(e.target.checked)} />
        I’ll manage exits in Upstox. This buy sends no stop or target orders. The full premium is at risk.</label>
      <div className="flex flex-wrap gap-2">
        <button type="button" className={secondary} disabled={busy} onClick={() => setTicket(null)}>Cancel review</button>
        <button type="button" className={action} disabled={busy || !seconds || !manual || Number(cap) < ticket.total}
          onClick={() => void trade(ticket.signal, ticket)}>{busy ? 'Submitting…' : seconds ? `Confirm live BUY · ${seconds}s` : 'Review expired'}</button>
      </div>
    </div>}
    {notice && <p role="status" className="bg-amber-50 px-4 py-3 text-amber-900">{notice}</p>}
    <p className="border-t border-[#E6E8ED] px-4 py-2 text-[11px] text-[#586479]">One confirmed entry attempt per index per day before 15:00 IST. Stops and targets are spot references. Manage exits in Upstox.</p>
  </section>;
}
