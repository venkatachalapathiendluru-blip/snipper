import { useEffect, useState } from 'react';
import { formatInr, formatIstDateTime, formatPrice as price } from '../engine/indicators';
import type { Leg, PairSnapshot, PairState } from '../engine/premiumPair';
import { SYMBOL_CATALOG, type SymbolId } from '../types/trading';

type View = PairSnapshot & PairState;
const clock = (time: number) => formatIstDateTime(time).slice(-5);
const field = 'mt-1 block w-full rounded-md border border-[#d1d6df] bg-white px-2 py-1.5 text-sm text-[#1E2233] tabular-nums';
const button = 'rounded-md border border-[#d1d6df] bg-white px-3 py-2 font-semibold hover:border-teal-600 disabled:opacity-50';

async function api<T>(route: string, body?: object, signal?: AbortSignal): Promise<T> {
  const response = await fetch('/api/snipper/pair/' + route, {
    cache: 'no-store', signal,
    ...(body && { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) }),
  });
  const data = await response.json();
  if (!response.ok) throw new Error(data.error ?? 'Upstox unavailable.');
  return data;
}

function Chart({ view, leg, cursor, onMove, example }: {
  view: View; leg: Leg; cursor: number | null; onMove: (index: number | null) => void; example: boolean;
}) {
  const { bars, signal, plan } = view;
  const candles = bars.map(b => b[leg]);
  const lines = [plan[leg]];
  if (example) lines.push(leg === 'CE' ? 104.50 : 103.43);
  const high = Math.max(...candles.map(c => c.high), ...lines);
  const low = Math.min(...candles.map(c => c.low), ...lines);
  const span = Math.max(1, high - low);
  const y = (value: number) => 21 + (high - value) / span * 149;
  const step = 492 / Math.max(12, candles.length);
  const x = (i: number) => 8 + (i + 0.5) * step;
  const entryIndex = bars.findIndex(bar => bar.time + 300 === signal?.time);
  const selected = cursor ?? (entryIndex >= 0 ? entryIndex : candles.length - 1);
  const bar = candles[selected];
  return <div className="min-w-0 bg-white px-3 py-3">
    <div className="flex flex-wrap items-baseline justify-between gap-1">
      <b>{plan.strike} {leg === 'CE' ? 'Call' : 'Put'} · {leg}</b>
      <span className="text-[#A74405]">Break below ₹{price(plan[leg])}</span>
    </div>
    {bar ? <>
      <div className="mt-2 flex flex-wrap gap-x-2 text-[11px] text-[#545F72] tabular-nums">
        <b>{clock(bars[selected].time + 300)} close</b>
        <span>O {price(bar.open)}</span><span>H {price(bar.high)}</span><span>L {price(bar.low)}</span><b>C {price(bar.close)}</b>
      </div>
      <svg viewBox="0 0 568 207" className="mt-1 w-full" role="img" aria-label={leg + ' five-minute premiums and break level'}
        onPointerLeave={() => onMove(null)}
        onPointerMove={e => {
          const rect = e.currentTarget.getBoundingClientRect();
          onMove(Math.min(candles.length - 1, Math.max(0, Math.floor(((e.clientX - rect.left) * 568 / rect.width - 8) / step))));
        }}>
        {[0, 1, 2, 3, 4].map(i => {
          const n = low + span * i / 4;
          return <g key={i}><path d={`M8 ${y(n)} H501`} stroke="#edf0f3"/>
            {lines.every(line => Math.abs(y(n) - y(line)) > 12) && <text x="507" y={y(n) + 4} fontSize="11" fill="#637083">{price(n)}</text>}</g>;
        })}
        {candles.map((c, i) => {
          const color = c.close >= c.open ? '#008768' : '#d94a3c';
          return <g key={bars[i].time}>
            <path d={`M${x(i)} ${y(c.high)} V${y(c.low)}`} stroke={color}/>
            <rect x={x(i) - Math.min(5, step * .32)} y={y(Math.max(c.open,c.close))} width={Math.min(10, step * .64)}
              height={Math.max(1, Math.abs(y(c.open) - y(c.close)))} fill={color}/>
            {i % (candles.length <= 18 ? 4 : candles.length <= 42 ? 9 : 15) === 0 &&
              <text x={Math.max(19,x(i))} y="198" textAnchor="middle" fontSize="11" fill="#637083">{clock(bars[i].time)}</text>}
          </g>;
        })}
        {lines.map((line,i) => <g key={line}><path d={`M8 ${y(line)} H501`} stroke="#e2700b" strokeDasharray={i ? '4 4' : undefined}/>
          <text x="507" y={y(line)+4} fontSize="11" fill="#ab4900">{price(line)}</text></g>)}
        {entryIndex >= 0 && <g>
          <path d={`M${x(entryIndex)} 17 V176`} stroke="#1569bb" strokeDasharray="3 3"/>
          <circle cx={x(entryIndex)} cy={y(candles[entryIndex].close)} r="4" fill="#1569bb" stroke="white"/>
          <text x={Math.max(35, Math.min(468, x(entryIndex)))} y="12" textAnchor="middle" fontSize="11" fill="#1256a1">
            {signal?.side === leg ? 'Buy signal' : 'Break'}</text>
        </g>}
        {cursor !== null && <path d={`M${x(cursor)} 17 V177`} stroke="#667085" strokeDasharray="2 3"/>}
      </svg>
    </> : <p className="mt-2 text-[#586479]">Watching for a close below this level and a breakout on the other side.</p>}
  </div>;
}

export function PremiumPairPanel({ symbol }: { symbol: SymbolId }) {
  const [example, setExample] = useState(false);
  const [settings, setSettings] = useState<{strike?: number; CE?: number; PE?: number}>({});
  const [view, setView] = useState<View>();
  const [status, setStatus] = useState<PairState>();
  const [error, setError] = useState('');
  const [message, setMessage] = useState('');
  const [cursor, setCursor] = useState<number | null>(null);
  const [busy, setBusy] = useState(false);
  const [revision, setRevision] = useState(0);
  useEffect(() => {
    if (busy) return;
    const controller = new AbortController();
    let pending = false;
    async function refresh() {
      if (pending) return;
      pending = true;
      try {
        const state = await api<PairState>('status', undefined, controller.signal);
        if (controller.signal.aborted) return;
        setStatus(state);
        const active = state.armed?.plan;
        const config = active?.symbol === symbol ? active : settings;
        const data = await api<View>(example ? 'example' : 'watch', example ? undefined : { ...config, symbol }, controller.signal);
        if (controller.signal.aborted) return;
        setView(data);
        if (!example) setStatus(data);
        setError('');
      } catch (e) {
        if (controller.signal.aborted) return;
        setView(undefined);
        setError(e instanceof Error ? e.message : 'Cannot reach the scanner.');
      } finally { pending = false; }
    }
    void refresh();
    const timer = setInterval(refresh, 10000);
    return () => { clearInterval(timer); controller.abort(); };
  }, [symbol, settings, example, revision, busy]);

  async function changeMode(arm: boolean, form?: FormData) {
    if (busy) return;
    setBusy(true);
    setMessage('');
    try {
      if (arm && (!view?.open || example || !form?.has('consent'))) return;
      const state = await api<PairState>(arm ? 'arm' : 'stop', arm && view ? {
        ...settings, symbol, confirmed: true, plan: view.plan, account: view.account,
        budget: Number(form?.get('budget')), risk: Number(form?.get('risk')),
      } : {});
      setStatus(state);
      setMessage(arm ? ''
        : 'New entries stopped. Existing orders and positions stay with Upstox.');
    } catch (e) {
      setMessage((e instanceof Error ? e.message : 'Connection lost.') + ' Check server status and Upstox orders.');
    } finally {
      setRevision(r => r + 1);
      setBusy(false);
    }
  }

  const armed = status?.armed;
  const signal = view?.signal;
  const attempt = view?.attempt;
  const exit = example && signal && view?.bars.find(bar => bar.time >= signal.time &&
    (bar[signal.side].low <= signal.stop || bar[signal.side].high >= signal.target));
  return <section className="overflow-hidden rounded-xl border border-[#dce1e8] bg-white text-xs text-[#1e2233]">
    <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[#e6e8ed] px-4 py-3">
      <div>
        <h2 className="text-sm font-semibold">{SYMBOL_CATALOG[symbol].shortName} · Call and put confirmation</h2>
        <p className="mt-1 text-[#586479]">{view ? `${view.plan.date} · Expiry ${view.plan.expiry} · 5 min IST ${view.account}` : 'Reading the option pair…'}</p>
      </div>
      <div className="flex flex-wrap items-center gap-3">
        {symbol === 'NIFTY50' && <button type="button" className={button} disabled={busy} onClick={() => {
          setView(undefined); setCursor(null); setExample(!example); setError(''); setMessage('');
        }}>{example ? 'Return to current plan' : 'View 24 Dec chart'}</button>}
        {!example && <a className="font-semibold text-[#006d56]" href="/api/upstox/connect">{view ? 'Reconnect Upstox' : 'Connect Upstox'}</a>}
      </div>
    </div>
    {armed && <div role="status" className="flex flex-wrap items-center justify-between gap-3 bg-amber-100 px-4 py-3 text-amber-950">
      <div><strong>Live automation armed · {armed.plan.symbol} {armed.plan.strike} · CE {price(armed.plan.CE)} / PE {price(armed.plan.PE)}</strong>
        <p>Runs on the server with this tab closed. {armed.message} Budget {formatInr(armed.budget, 2)} · Planned risk {formatInr(armed.risk, 2)}</p></div>
      <button className={button} disabled={busy} onClick={() => void changeMode(false)}>Stop new entries</button>
    </div>}
    {error && <div role="alert" className="bg-red-50 px-4 py-3 text-red-900">{error} <button className={button} onClick={() => void changeMode(false)}>Stop new entries</button></div>}
    {message && <p role="status" className="px-4 py-2 text-[#586479]">{message}</p>}
    {!example && !armed && !attempt && <details className="border-b border-[#e6e8ed] px-4 py-2">
      <summary className="cursor-pointer font-medium">Change strike or premium levels · {settings.strike || settings.CE || settings.PE ? 'Custom' : 'Prior close midpoint'}</summary>
      <form className="mt-2 flex flex-wrap items-end gap-3 pb-2" onSubmit={e => {
        e.preventDefault();
        const values = new FormData(e.currentTarget);
        setSettings(Object.fromEntries(['strike','CE','PE'].filter(k=>values.get(k)).map(k => [k,Number(values.get(k))])));
        setView(undefined); setMessage(''); setCursor(null);
      }}>
        {(['strike','CE','PE'] as const).map(k => <label key={k} className="w-36">{k === 'strike' ? 'Common strike' : k + ' line (₹)'}
          <input className={field} type="number" min="0.01" step="any" placeholder="Automatic" name={k} defaultValue={settings[k]} /></label>)}
        <button className={button} disabled={busy}>Apply levels</button>
        <span className="pb-2 text-[#586479]">Clear fields to restore automatic levels.</span>
      </form>
    </details>}
    {view && <>
      <div className="flex flex-wrap items-center justify-between gap-2 bg-[#f3f7fb] px-4 py-3">
        <strong>{example ? 'Historical example · Orders disabled' : armed ? 'Live session' : 'Automation off'}</strong>
        <span>{view.message}</span>
      </div>
      <div className="grid gap-px bg-[#e6e8ed] md:grid-cols-2">
        {keysForChart.map(leg => <Chart key={leg} leg={leg} view={view} cursor={cursor} onMove={setCursor} example={example}/>)}
      </div>
      {signal && <div className="space-y-1 border-t border-[#dce1e8] bg-[#f0faf7] px-4 py-3 tabular-nums">
        <b>{clock(signal.time)} IST · {signal.side} confirmation at ₹{price(signal.entry)} · Stop ₹{price(signal.stop)} · Target ₹{price(signal.target)}</b>
        <p>{signal.side === 'PE' ? 'CE' : 'PE'} fell to ₹{price(signal.weak)}. {signal.side} cleared ₹{price(signal.priorHigh)}. Spot closed at {price(signal.spot)}.</p>
        <p>Risk {price(signal.entry - signal.stop)} pts · Target distance {price(signal.target - signal.entry)} pts · Reference prices before costs</p>
        {exit && <p>First exit candle · {clock(exit.time)}–{clock(exit.time + 300)} IST · {
          exit[signal.side].low <= signal.stop
            ? exit[signal.side].high >= signal.target ? 'Both levels touched. Sequence unknown.' : 'Stop touched'
            : 'Target touched'
        }. The chart levels were selected after the session.</p>}
      </div>}
      {attempt && <div className="space-y-1 border-t border-amber-200 bg-amber-50 p-4">
        <b>{attempt.contract} · {attempt.id ?? 'Check Upstox'}</b>
        <p>Limit ₹{price(attempt.limit)} · Stop ₹{price(attempt.signal.stop)} · Target ₹{price(attempt.target)}</p>
        <p>{attempt.status}</p>
      </div>}
      <div className="border-t border-[#e6e8ed] px-4 py-3 leading-relaxed text-[#475469]">
        {example && <p>Solid orange lines trigger the rule. Dashed lines show the older levels you marked.</p>}
        One premium must cross below its line while the other closes above its own line and previous high.
        Spot must break its previous five-minute range on the same side of the strike.
      </div>
      {!example && !armed && !attempt && <details key={JSON.stringify(view.plan)} className="border-t border-[#e6e8ed] px-4 py-3">
        <summary className="cursor-pointer font-semibold">Automatic trading · One lot of {view.plan.lot} · {view.open ? 'Configure' : 'Session unavailable'}</summary>
        <form className="mt-3 space-y-3" onSubmit={e => {e.preventDefault(); void changeMode(true,new FormData(e.currentTarget));}}>
          <div className="flex flex-wrap gap-3">
            <label>Premium budget per lot (₹)<input name="budget" required className={field} type="number" step=".01" min=".01" /></label>
            <label>Planned loss at stop (₹)<input name="risk" required className={field} type="number" step=".01" min=".01" /></label>
          </div>
          <p>On the next qualifying close, the server can buy one lot at the ask with a stop one tick below the signal candle and a target twice that distance above the limit. One attempt before 15:00 IST. A pending entry can remain open for the day. Stops can fail to fill and the full premium is at risk.</p>
          <label className="flex items-center gap-2"><input type="checkbox" name="consent" required disabled={!view.open} />
            I authorize a real Upstox intraday GTT buy and linked exits for {symbol} {view.plan.strike} on {view.plan.date} without another confirmation.</label>
          <button disabled={busy || !view.open} className="rounded-md bg-[#1e2233] px-4 py-2 font-semibold text-white disabled:opacity-50">Arm live automation</button>
        </form>
      </details>}
    </>}
  </section>;
}

const keysForChart: Leg[] = ['CE','PE'];

