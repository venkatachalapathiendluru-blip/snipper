import { useEffect, useState } from 'react';
import { BarChart2, Play, SlidersHorizontal, Square } from 'lucide-react';
import { formatInr, formatIstDateTime, formatPrice as price } from '../engine/indicators';
import type { Leg, PairSnapshot, PairState } from '../engine/premiumPair';
import { SYMBOL_CATALOG, type SymbolId } from '../types/trading';

export type UpstoxVerifyState = 'loading' | 'connected' | 'expired' | 'disconnected' | 'error';

type View = PairSnapshot & PairState;
const clock = (time: number) => formatIstDateTime(time).slice(-5);
const inputCls =
  'mt-1 block w-full rounded-lg border border-[#DDE0E6] bg-[#F8F9FB] px-3 py-2 text-sm text-[#1E2233] font-mono tabular-nums focus:outline-none focus:border-[#00B386] focus:bg-white';

async function api<T>(route: string, body?: object, signal?: AbortSignal): Promise<T> {
  const response = await fetch('/api/snipper/pair/' + route, {
    cache: 'no-store',
    signal,
    ...(body && {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    }),
  });
  const data = await response.json();
  if (!response.ok) throw new Error(data.error ?? 'Upstox unavailable.');
  return data;
}

function PairLegChart({
  view,
  leg,
  cursor,
  onMove,
  example,
}: {
  view: View;
  leg: Leg;
  cursor: number | null;
  onMove: (index: number | null) => void;
  example: boolean;
}) {
  const { bars, signal, plan } = view;
  const candles = bars.map((b) => b[leg]);
  const lines = [plan[leg]];
  if (example) lines.push(leg === 'CE' ? 104.5 : 103.43);
  const high = Math.max(...candles.map((c) => c.high), ...lines);
  const low = Math.min(...candles.map((c) => c.low), ...lines);
  const span = Math.max(1, high - low);
  const y = (value: number) => 22 + ((high - value) / span) * 150;
  const step = 492 / Math.max(12, candles.length);
  const x = (i: number) => 8 + (i + 0.5) * step;
  const entryIndex = bars.findIndex((bar) => bar.time + 300 === signal?.time);
  const selected = cursor ?? (entryIndex >= 0 ? entryIndex : candles.length - 1);
  const bar = candles[selected];

  return (
    <div className="min-w-0 bg-white px-4 py-3.5">
      <div className="flex items-baseline justify-between gap-2 text-xs">
        <span className="font-semibold text-[#1E2233]">
          {plan.strike} {leg === 'CE' ? 'Call' : 'Put'}
        </span>
        <span className="font-mono tabular-nums text-[#7C7E8C]">
          Trigger line <b className="text-[#B45309]">₹{price(plan[leg])}</b>
        </span>
      </div>
      {bar ? (
        <>
          <div className="mt-1.5 flex flex-wrap gap-x-3 text-[11px] text-[#7C7E8C] font-mono tabular-nums">
            <span className="text-[#344054] font-medium">{clock(bars[selected].time + 300)}</span>
            <span>O {price(bar.open)}</span>
            <span>H {price(bar.high)}</span>
            <span>L {price(bar.low)}</span>
            <span className="text-[#1E2233] font-medium">C {price(bar.close)}</span>
          </div>
          <svg
            viewBox="0 0 568 206"
            className="mt-2 w-full"
            role="img"
            aria-label={`${leg} 5-minute candles and trigger line`}
            onPointerLeave={() => onMove(null)}
            onPointerMove={(e) => {
              const rect = e.currentTarget.getBoundingClientRect();
              const idx = Math.floor((((e.clientX - rect.left) * 568) / rect.width - 8) / step);
              onMove(Math.min(candles.length - 1, Math.max(0, idx)));
            }}
          >
            {[0, 1, 2, 3, 4].map((i) => {
              const n = low + (span * i) / 4;
              return (
                <g key={i}>
                  <path d={`M8 ${y(n)} H501`} stroke="#F0F1F4" />
                  {lines.every((line) => Math.abs(y(n) - y(line)) > 13) && (
                    <text x="507" y={y(n) + 4} fontSize="11" fill="#7C7E8C">
                      {price(n)}
                    </text>
                  )}
                </g>
              );
            })}
            {candles.map((c, i) => {
              const color = c.close >= c.open ? '#00B386' : '#EB5B3C';
              return (
                <g key={bars[i].time}>
                  <path d={`M${x(i)} ${y(c.high)} V${y(c.low)}`} stroke={color} strokeWidth="1.2" />
                  <rect
                    x={x(i) - Math.min(5, step * 0.32)}
                    y={y(Math.max(c.open, c.close))}
                    width={Math.min(10, step * 0.64)}
                    height={Math.max(1.2, Math.abs(y(c.open) - y(c.close)))}
                    fill={color}
                  />
                  {i % (candles.length <= 18 ? 4 : candles.length <= 42 ? 9 : 15) === 0 && (
                    <text x={Math.max(19, x(i))} y="198" textAnchor="middle" fontSize="11" fill="#7C7E8C">
                      {clock(bars[i].time)}
                    </text>
                  )}
                </g>
              );
            })}
            {lines.map((line, i) => (
              <g key={line}>
                <path
                  d={`M8 ${y(line)} H501`}
                  stroke={i === 0 ? '#D97706' : '#94A3B8'}
                  strokeDasharray={i ? '4 4' : undefined}
                />
                <text x="507" y={y(line) + 4} fontSize="11" fill={i === 0 ? '#B45309' : '#64748B'}>
                  {price(line)}
                </text>
              </g>
            ))}
            {entryIndex >= 0 && (
              <g>
                <path d={`M${x(entryIndex)} 18 V176`} stroke="#2563EB" strokeDasharray="3 3" />
                <circle cx={x(entryIndex)} cy={y(candles[entryIndex].close)} r="4" fill="#2563EB" stroke="white" />
                <text
                  x={Math.max(38, Math.min(464, x(entryIndex)))}
                  y="12"
                  textAnchor="middle"
                  fontSize="11"
                  fill="#1D4ED8"
                  fontWeight="600"
                >
                  {signal?.side === leg ? 'Entry' : 'Break'}
                </text>
              </g>
            )}
            {cursor !== null && <path d={`M${x(cursor)} 18 V176`} stroke="#94A3B8" strokeDasharray="2 3" />}
          </svg>
        </>
      ) : (
        <div className="h-[140px] grid place-items-center text-xs text-[#7C7E8C]">
          No live 5-minute candles yet
        </div>
      )}
    </div>
  );
}

export function PremiumPairPanel({
  symbol,
  upstoxState,
  defaultStrike,
}: {
  symbol: SymbolId;
  upstoxState: UpstoxVerifyState;
  defaultStrike?: number;
}) {
  const [example, setExample] = useState(false);
  const [editLevels, setEditLevels] = useState(false);
  const [settings, setSettings] = useState<{ strike?: number; CE?: number; PE?: number }>({});
  const [view, setView] = useState<View>();
  const [status, setStatus] = useState<PairState>();
  const [error, setError] = useState('');
  const [message, setMessage] = useState('');
  const [cursor, setCursor] = useState<number | null>(null);
  const [busy, setBusy] = useState(false);
  const [revision, setRevision] = useState(0);

  // When Upstox isn't connected, don't hammer the live watch endpoint with 409 errors.
  const canQueryLive = upstoxState === 'connected';

  useEffect(() => {
    if (busy) return;
    if (!example && !canQueryLive) {
      setView(undefined);
      setError('');
      return;
    }
    const controller = new AbortController();
    let pending = false;

    async function refresh() {
      if (pending) return;
      pending = true;
      try {
        if (example) {
          const data = await api<View>('example', undefined, controller.signal);
          if (!controller.signal.aborted) {
            setView(data);
            setError('');
          }
          return;
        }
        const state = await api<PairState>('status', undefined, controller.signal);
        if (controller.signal.aborted) return;
        setStatus(state);
        const active = state.armed?.plan;
        const config = active?.symbol === symbol ? active : settings;
        const data = await api<View>('watch', { ...config, symbol }, controller.signal);
        if (controller.signal.aborted) return;
        setView(data);
        setStatus(data);
        setError('');
      } catch (e) {
        if (controller.signal.aborted) return;
        setView(undefined);
        setError(e instanceof Error ? e.message : 'Unable to load 5-minute watch.');
      } finally {
        pending = false;
      }
    }

    void refresh();
    const timer = example ? undefined : setInterval(refresh, 10000);
    return () => {
      if (timer) clearInterval(timer);
      controller.abort();
    };
  }, [symbol, settings, example, revision, busy, canQueryLive]);

  async function changeMode(arm: boolean, form?: FormData) {
    if (busy) return;
    setBusy(true);
    setMessage('');
    try {
      if (arm && (!view?.open || example || !form?.has('consent'))) return;
      const state = await api<PairState>(
        arm ? 'arm' : 'stop',
        arm && view
          ? {
              ...settings,
              symbol,
              confirmed: true,
              plan: view.plan,
              account: view.account,
              budget: Number(form?.get('budget')),
              risk: Number(form?.get('risk')),
            }
          : {}
      );
      setStatus(state);
      setMessage(
        arm
          ? 'Live automation armed. Server monitors every 10 seconds.'
          : 'New entries stopped. Existing orders stay with Upstox.'
      );
    } catch (e) {
      setMessage(
        (e instanceof Error ? e.message : 'Connection lost.') + ' Check Upstox orders before retrying.'
      );
    } finally {
      setRevision((r) => r + 1);
      setBusy(false);
    }
  }

  const armed = status?.armed;
  const signal = view?.signal;
  const attempt = view?.attempt;
  const hasCustom = Boolean(settings.strike || settings.CE || settings.PE);
  const exit =
    example &&
    signal &&
    view?.bars.find(
      (bar) =>
        bar.time >= signal.time &&
        (bar[signal.side].low <= signal.stop || bar[signal.side].high >= signal.target)
    );

  return (
    <section className="overflow-hidden rounded-xl border border-[#ECEDF0] bg-white text-xs text-[#1E2233]">
      {/* Clean Single Header */}
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[#ECEDF0] px-5 py-3.5">
        <div>
          <h2 className="text-sm font-semibold text-[#1E2233]">
            5-Minute Auto Entry Rule · {SYMBOL_CATALOG[symbol].shortName}
          </h2>
          <p className="mt-0.5 text-xs text-[#7C7E8C]">
            {example
              ? 'Historical sample · NIFTY 25,500 (24 Dec 2026) · Orders disabled'
              : view
              ? `Strike ${view.plan.strike.toLocaleString('en-IN')} · Expiry ${view.plan.expiry} · Lot ${view.plan.lot}`
              : 'Buys the stronger option automatically when the opposite leg breaks below its line.'}
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {!example && !armed && !attempt && canQueryLive && (
            <button
              type="button"
              onClick={() => setEditLevels((v) => !v)}
              className="inline-flex items-center gap-1.5 rounded-lg border border-[#ECEDF0] bg-white px-3 py-1.5 text-xs font-medium text-[#44475B] hover:bg-[#F8F9FB] cursor-pointer"
            >
              <SlidersHorizontal className="w-3.5 h-3.5" />
              {hasCustom ? 'Custom Levels' : 'Edit Levels'}
            </button>
          )}
          {symbol === 'NIFTY50' && (
            <button
              type="button"
              disabled={busy}
              onClick={() => {
                setView(undefined);
                setCursor(null);
                setExample(!example);
                setError('');
                setMessage('');
              }}
              className="inline-flex items-center gap-1.5 rounded-lg border border-[#ECEDF0] bg-white px-3 py-1.5 text-xs font-medium text-[#44475B] hover:bg-[#F8F9FB] cursor-pointer disabled:opacity-50"
            >
              <BarChart2 className="w-3.5 h-3.5" />
              {example ? 'Back to Live' : '24 Dec Example'}
            </button>
          )}
        </div>
      </div>

      {/* Live Armed Banner */}
      {armed && (
        <div
          role="status"
          className="flex flex-wrap items-center justify-between gap-3 border-b border-[#F6D98A] bg-[#FFF8E8] px-5 py-3 text-xs text-[#7C4D00]"
        >
          <div>
            <strong>
              Live Auto-Trade Armed · {armed.plan.symbol} {armed.plan.strike}
            </strong>
            <span className="ml-2 text-[#9A5B00]">
              Budget {formatInr(armed.budget, 0)} · Risk {formatInr(armed.risk, 0)} · {armed.message}
            </span>
          </div>
          <button
            type="button"
            disabled={busy}
            onClick={() => void changeMode(false)}
            className="inline-flex items-center gap-1.5 rounded-lg bg-[#EB5B3C] px-3 py-1.5 text-xs font-semibold text-white hover:bg-[#D1482A] cursor-pointer disabled:opacity-50"
          >
            <Square className="w-3 h-3 fill-current" />
            Stop Entries
          </button>
        </div>
      )}

      {/* Custom Levels Inline Editor */}
      {editLevels && !example && !armed && !attempt && (
        <form
          className="flex flex-wrap items-end gap-3 border-b border-[#ECEDF0] bg-[#F8F9FB] px-5 py-3.5"
          onSubmit={(e) => {
            e.preventDefault();
            const values = new FormData(e.currentTarget);
            const next = Object.fromEntries(
              ['strike', 'CE', 'PE']
                .filter((k) => String(values.get(k) ?? '').trim() !== '')
                .map((k) => [k, Number(values.get(k))])
            );
            setSettings(next);
            setEditLevels(false);
            setView(undefined);
            setCursor(null);
          }}
        >
          <label className="w-36 text-[11px] font-medium text-[#667085]">
            Common Strike
            <input
              className={inputCls}
              type="number"
              min="1"
              step="any"
              name="strike"
              placeholder={defaultStrike ? String(defaultStrike) : 'Auto'}
              defaultValue={settings.strike}
            />
          </label>
          <label className="w-36 text-[11px] font-medium text-[#667085]">
            CE Line (₹)
            <input
              className={inputCls}
              type="number"
              min="0.01"
              step="any"
              name="CE"
              placeholder="Auto midpoint"
              defaultValue={settings.CE}
            />
          </label>
          <label className="w-36 text-[11px] font-medium text-[#667085]">
            PE Line (₹)
            <input
              className={inputCls}
              type="number"
              min="0.01"
              step="any"
              name="PE"
              placeholder="Auto midpoint"
              defaultValue={settings.PE}
            />
          </label>
          <button
            type="submit"
            disabled={busy}
            className="rounded-lg bg-[#1E2233] px-4 py-2 text-xs font-semibold text-white hover:bg-[#313850] cursor-pointer"
          >
            Apply
          </button>
          {hasCustom && (
            <button
              type="button"
              onClick={() => {
                setSettings({});
                setEditLevels(false);
              }}
              className="py-2 text-xs font-medium text-[#7C7E8C] hover:text-[#1E2233] cursor-pointer"
            >
              Reset
            </button>
          )}
        </form>
      )}

      {/* Quiet Placeholder When Upstox Not Connected */}
      {!example && !canQueryLive && (
        <div className="px-5 py-10 text-center space-y-3">
          <div className="text-sm font-semibold text-[#1E2233]">
            {upstoxState === 'loading'
              ? 'Checking Upstox session…'
              : 'Live 5-minute option pair requires an active Upstox session'}
          </div>
          <p className="text-xs text-[#7C7E8C] max-w-md mx-auto">
            Your saved fundflow levels are shown above. Reconnect Upstox above to load live CE/PE candles and arm automatic bracket orders.
          </p>
          {symbol === 'NIFTY50' && (
            <button
              type="button"
              onClick={() => setExample(true)}
              className="inline-flex items-center gap-1.5 rounded-lg border border-[#ECEDF0] bg-[#F8F9FB] px-4 py-2 text-xs font-semibold text-[#1E2233] hover:bg-[#ECEDF0] cursor-pointer"
            >
              <BarChart2 className="w-3.5 h-3.5" />
              View 24 Dec Working Example
            </button>
          )}
        </div>
      )}

      {error && canQueryLive && !example && (
        <div role="alert" className="px-5 py-4 text-xs text-[#C94126] bg-[#FEF2F0]">
          {error}
        </div>
      )}

      {message && (
        <p role="status" className="border-b border-[#ECEDF0] bg-[#F8F9FB] px-5 py-2.5 text-xs text-[#44475B]">
          {message}
        </p>
      )}

      {/* Active Charts & Execution Block */}
      {view && (
        <>
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[#ECEDF0] bg-[#F8F9FB] px-5 py-2.5 text-xs">
            <span className="font-semibold text-[#1E2233]">
              {example ? 'Example Chart' : armed ? 'Live Monitoring' : view.open ? 'Ready to Arm' : 'Market Closed'}
            </span>
            <span className="text-[#667085]">{view.message}</span>
          </div>

          <div className="grid gap-px bg-[#ECEDF0] md:grid-cols-2">
            {LEGS.map((leg) => (
              <PairLegChart key={leg} leg={leg} view={view} cursor={cursor} onMove={setCursor} example={example} />
            ))}
          </div>

          {signal && (
            <div className="border-t border-[#CBEFE5] bg-[#EBFCF7] px-5 py-3.5 text-xs tabular-nums flex flex-wrap items-center justify-between gap-3">
              <div>
                <div className="font-semibold text-[#006D56]">
                  {clock(signal.time)} IST · Buy {signal.side} at ₹{price(signal.entry)}
                  <span className="mx-2 text-[#80CBB7]">·</span>
                  SL ₹{price(signal.stop)}
                  <span className="mx-2 text-[#80CBB7]">·</span>
                  Target ₹{price(signal.target)}
                </div>
                <div className="mt-0.5 text-[#344054]">
                  {signal.side === 'PE' ? 'CE' : 'PE'} crossed below line (₹{price(signal.weak)}) · Spot {price(signal.spot)}
                  {exit &&
                    ` · First hit at ${clock(exit.time)}–${clock(exit.time + 300)} (${
                      exit[signal.side].low <= signal.stop ? 'Stop' : 'Target'
                    })`}
                </div>
              </div>
              <span className="font-mono text-[#008B68] font-semibold">
                Risk {price(signal.entry - signal.stop)} / Reward {price(signal.target - signal.entry)} pts
              </span>
            </div>
          )}

          {attempt && (
            <div className="border-t border-[#F6D98A] bg-[#FFF8E8] px-5 py-3.5 text-xs">
              <div className="font-semibold text-[#7C4D00]">
                {attempt.contract} · {attempt.id ?? 'Check Upstox Orders'}
              </div>
              <div className="mt-0.5 text-[#9A5B00] font-mono tabular-nums">
                Limit ₹{price(attempt.limit)} · Stop ₹{price(attempt.signal.stop)} · Target ₹{price(attempt.target)} · {attempt.status}
              </div>
            </div>
          )}

          {/* Clean Live Arm Form */}
          {!example && !armed && !attempt && (
            <form
              key={JSON.stringify(view.plan)}
              className="border-t border-[#ECEDF0] px-5 py-4 space-y-3"
              onSubmit={(e) => {
                e.preventDefault();
                void changeMode(true, new FormData(e.currentTarget));
              }}
            >
              <div className="flex flex-wrap items-end gap-4">
                <label className="w-44 text-[11px] font-medium text-[#667085]">
                  Max Budget / Lot (₹)
                  <input
                    name="budget"
                    required
                    disabled={!view.open}
                    className={inputCls}
                    type="number"
                    step="1"
                    min="1"
                    placeholder="15000"
                  />
                </label>
                <label className="w-44 text-[11px] font-medium text-[#667085]">
                  Max Loss at Stop (₹)
                  <input
                    name="risk"
                    required
                    disabled={!view.open}
                    className={inputCls}
                    type="number"
                    step="1"
                    min="1"
                    placeholder="2500"
                  />
                </label>
                <button
                  type="submit"
                  disabled={busy || !view.open}
                  className="inline-flex items-center gap-1.5 rounded-lg bg-[#00B386] px-5 py-2.5 text-xs font-semibold text-white hover:bg-[#009E76] disabled:opacity-40 cursor-pointer"
                >
                  <Play className="w-3.5 h-3.5" />
                  {view.open ? 'Arm Live Auto-Trade' : 'Session Closed'}
                </button>
              </div>
              <label className="flex items-center gap-2 text-[11px] text-[#667085] cursor-pointer">
                <input type="checkbox" name="consent" required disabled={!view.open} className="accent-[#00B386]" />
                Authorize one intraday Upstox GTT buy + linked stop and target for {SYMBOL_CATALOG[symbol].shortName} {view.plan.strike} on {view.plan.date} before 15:00 IST.
              </label>
            </form>
          )}
        </>
      )}
    </section>
  );
}

const LEGS: Leg[] = ['CE', 'PE'];
