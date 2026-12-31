import type { Express, Request, Response } from 'express';
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import {
  Blocked, freshQuote, loadHlcPlan, orderBook, read, session,
  type Index, type Plan, type Profile, type Quote,
} from './hlcTrading.ts';
import { getIstDateKey, getIstMinutesFromOpen } from './src/engine/indicators.ts';
import { firstPairSignal, pairSignal, type Bar, type PairBar, type PairPlan,
  type PairSignal, type PairSnapshot, type PairState } from './src/engine/premiumPair.ts';
import type { SymbolId } from './src/types/trading.ts';

type Row = [string, number, number, number, number];
type Series = Record<'CE' | 'PE' | 'spot', Row[]>;
type Gtt = { instrument_token: string; gtt_order_id: string; rules: { strategy: string; status: string }[] };
type Run = NonNullable<PairState['armed']> & {
  token: string; user: string; contracts: Plan; since: number; index: Index;
};
type Attempt = NonNullable<PairState['attempt']> & { mode: 'pair'; plan: PairPlan };
const positive = (n: unknown): n is number => typeof n === 'number' && Number.isFinite(n) && n > 0;
const access = () => process.env.UPSTOX_ACCESS_TOKEN?.trim();
const now = () => Date.now() / 1000;
const keys = ['CE', 'PE', 'spot'] as const;

function barsFor(series: Series, date: string, until: number) {
  const maps = keys.map(leg => {
    const map = new Map<number, Bar>();
    for (const [stamp, open, high, low, close] of series[leg]) {
      const time = Date.parse(stamp) / 1000;
      const minute = getIstMinutesFromOpen(time);
      if (getIstDateKey(time) !== date || time % 60 || minute < 0 || minute >= 375 || minute % 5
        || time + 300 > until) continue;
      if (![open, high, low, close].every(positive) || low > Math.min(open, close)
        || high < Math.max(open, close) || map.has(time)) throw new Blocked('Invalid or duplicate candles.');
      map.set(time, { open, high, low, close });
    }
    return map;
  });
  const bars: PairBar[] = [];
  for (const [time, spot] of maps[2]) {
    const CE = maps[0].get(time), PE = maps[1].get(time);
    if (CE && PE) bars.push({ time, spot, CE, PE });
  }
  return bars.sort((a, b) => a.time - b.time);
}

function makePlan(contracts: Plan, settings: Partial<PairPlan>): PairPlan {
  const { record, expiry, lotSize, CE, PE } = contracts;
  const midpoint = (record.ce + record.pe) / 2;
  if (!positive(CE.tick_size) || CE.tick_size !== PE.tick_size) throw new Blocked('Tick size unavailable.');
  return { symbol: record.symbol, date: record.date, expiry, lot: lotSize,
    strike: record.fundFlow, tick: CE.tick_size / 100, CE: settings.CE ?? midpoint, PE: settings.PE ?? midpoint };
}

async function loadBars(token: string, index: Index, contracts: Plan) {
  const [CE, PE, spot] = await Promise.all([contracts.CE.instrument_key, contracts.PE.instrument_key,
    index.upstoxInstrumentKey].map(async id => (await read<{ candles: Row[] }>(token,
      'v3/historical-candle/intraday/' + encodeURIComponent(id) + '/minutes/5')).candles));
  const cutoff = now();
  const bars = barsFor({ CE, PE, spot }, contracts.record.date, cutoff);
  const expected = Math.floor(getIstMinutesFromOpen(cutoff) / 5);
  if (bars.length !== expected || bars.some((bar, i) => getIstMinutesFromOpen(bar.time) !== i * 5)) {
    throw new Blocked('Waiting for synchronized 5-minute CE, PE and spot candles.');
  }
  return bars;
}

async function market(token: string, index: Index) {
  const exchange = index.id === 'SENSEX' ? 'BSE' : 'NSE';
  const [profile, status] = await Promise.all([
    read<Profile>(token, 'v2/user/profile'),
    read<{status: string}>(token, 'v2/market/status/' + exchange),
  ]);
  if (!profile.is_active || !profile.user_id) throw new Blocked('Reconnect Upstox.');
  return { profile, open: session().open && status.status === 'NORMAL_OPEN' && session().minutes < 345 };
}

async function eligible(run: Run, signal: PairSignal) {
  const { token, contracts, plan, index } = run;
  const side = signal.side;
  const weak = side === 'CE' ? 'PE' : 'CE';
  const contract = contracts[side];
  const instruments = [contract.instrument_key, contracts[weak].instrument_key, index.upstoxInstrumentKey];
  const [orders, gtts, positions, funds, quotes, intraday] = await Promise.all([
    orderBook(token), read<Gtt[]>(token, 'v3/order/gtt'),
    read<{instrument_token: string; quantity: number}[]>(token, 'v2/portfolio/short-term-positions'),
    read<{equity: {available_margin: number}}>(token, 'v2/user/get-funds-and-margin?segment=SEC'),
    read<Record<string, Quote>>(token, 'v2/market-quote/quotes?instrument_key=' + encodeURIComponent(instruments.join(','))),
    read<{ candles: Row[] }>(token, 'v3/historical-candle/intraday/' + encodeURIComponent(contract.instrument_key) + '/minutes/1'),
  ]);
  const recent = intraday.candles.filter(row => Date.parse(row[0]) / 1000 >= signal.time);
  if (recent.some(row => row[2] >= signal.target || row[3] <= signal.stop)) {
    run.since = signal.time;
    throw new Blocked('Skipped because stop or target already traded.');
  }
  const pair = instruments.slice(0, 2);
  if (orders.some(o => pair.includes(o.instrument_token) && !['cancelled','rejected','complete'].includes(o.status.toLowerCase()))
    || positions.some(p => pair.includes(p.instrument_token) && p.quantity !== 0)
    || gtts.some(g => pair.includes(g.instrument_token))) throw new Blocked('An existing order or position conflicts with this pair.');
  const [buy, opposite, spot] = instruments.map(id => freshQuote(quotes, id));
  const limit = buy.depth?.sell?.[0]?.price;
  if (!positive(limit) || Math.abs(limit / plan.tick - Math.round(limit / plan.tick)) > 1e-6
    || buy.last_price >= signal.target || buy.last_price < signal.entry || opposite.last_price >= plan[weak]
    || (spot.last_price - signal.spot) * (side === 'CE' ? 1 : -1) < 0
    || limit < signal.entry || limit > signal.entry + (signal.entry - signal.stop) * 0.25) {
    throw new Blocked('Confirmation faded or the ask moved too far from entry.');
  }
  const cost = Math.round(limit * plan.lot * 100) / 100;
  const risk = Math.round((limit - signal.stop) * plan.lot * 100) / 100;
  if (cost > run.budget || risk > run.risk || !positive(funds.equity?.available_margin)
    || funds.equity.available_margin < cost) throw new Blocked('Skipped because premium, stop risk or available funds exceeded your limits.');
  return { contract, limit, target: Number((limit + 2 * (limit - signal.stop)).toFixed(2)) };
}

async function submit(run: Run, attempt: Attempt) {
  const { signal, limit, target } = attempt;
  const algo = process.env.UPSTOX_ALGO_NAME?.trim();
  const response = await fetch('https://api.upstox.com/v3/order/gtt/place', {
    method: 'POST', redirect: 'error', signal: AbortSignal.timeout(8000),
    headers: { Authorization: 'Bearer ' + run.token, 'Content-Type': 'application/json', Accept: 'application/json',
      ...(algo ? { 'X-Algo-Name': algo } : {}) },
    body: JSON.stringify({
      type: 'MULTIPLE', product: 'I', transaction_type: 'BUY', quantity: run.plan.lot,
      instrument_token: run.contracts[signal.side].instrument_key,
      rules: [
        { strategy: 'ENTRY', trigger_type: 'IMMEDIATE', trigger_price: limit },
        { strategy: 'TARGET', trigger_type: 'IMMEDIATE', trigger_price: target },
        { strategy: 'STOPLOSS', trigger_type: 'IMMEDIATE', trigger_price: signal.stop },
      ],
    }),
  });
  const result = await response.json() as { status: string; data?: {gtt_order_ids?: string[]}; errors?: {message: string}[] };
  if (response.ok && result.status === 'success' && result.data?.gtt_order_ids?.[0]) {
    attempt.id = result.data.gtt_order_ids[0];
    attempt.status = 'Submitted. Check entry and exit legs in Upstox.';
  } else if (response.status >= 400 && response.status < 500 && result.errors?.[0]?.message) {
    attempt.status = 'Rejected · ' + result.errors[0].message;
  }
}

export function mountPairTrading(app: Express, indices: Record<SymbolId, Index>, directory: string) {
  let armed: Run | undefined;
  let busy = false;
  let stopVersion = 0;
  const lock = (plan: PairPlan) => path.join(directory, 'hlc' + plan.symbol + plan.date.replaceAll('-', '') + '.json');
  const cache = new Map<SymbolId, { token: string; plan: Plan; strike?: number }>();
  const state = (): PairState => armed ? {
    armed: { plan: armed.plan, risk: armed.risk, budget: armed.budget, message: armed.message },
  } : {};
  const active = (run: Run) => {
    const s = session();
    return armed === run && run.token === access() && s.open && s.date === run.plan.date && s.minutes < 345;
  };

  async function tick(run: Run) {
    if (!active(run) || existsSync(lock(run.plan))) { armed = undefined; return; }
    const { profile, open } = await market(run.token, run.index);
    if (profile.user_id !== run.user || !open) {
      if (armed === run) armed = undefined;
      return;
    }
    const bars = await loadBars(run.token, run.index, run.contracts);
    if (bars.length < 2) return;
    const signal = pairSignal(bars.at(-2)!, bars.at(-1)!, run.plan);
    if (!signal || signal.time <= run.since || now() - signal.time >= 60) {
      run.message = 'Watching for a new five-minute break.';
      return;
    }
    const { contract, limit, target } = await eligible(run, signal);
    if (!active(run) || now() - signal.time >= 60) return;
    const attempt: Attempt = { mode: 'pair', plan: run.plan, contract: contract.trading_symbol, signal, limit, target,
      status: 'Submission unverified. Check Upstox GTT orders before trading.' };
    const file = lock(run.plan);
    mkdirSync(directory, { recursive: true, mode: 0o700 });
    // Synchronous reservation and disarm prevent races with manual entries or another tick.
    writeFileSync(file, JSON.stringify(attempt), { flag: 'wx', mode: 0o600 });
    armed = undefined;
    await submit(run, attempt);
    writeFileSync(file + '.tmp', JSON.stringify(attempt), { mode: 0o600 });
    renameSync(file + '.tmp', file);
  }

  setInterval(() => {
    if (!armed || busy) return;
    const run = armed;
    busy = true;
    void tick(run).catch(e => {
      run.message = e instanceof Blocked ? e.message : 'Broker verification unavailable. Entry paused.';
    }).finally(() => { busy = false; });
  }, 10000).unref();

  app.get('/api/snipper/pair/status', (_req, res) => res.json(state()));
  app.post('/api/snipper/pair/stop', (_req, res) => {
    stopVersion++;
    armed = undefined;
    res.json(state());
  });
  app.get('/api/snipper/pair/example', (_req, res) => {
    const plan: PairPlan = { date: '2026-12-24', symbol: 'NIFTY50', expiry: '2026-12-29', lot: 65,
      strike: 25500, CE: 88.20, PE: 88.56, tick: 0.05 };
    const series = JSON.parse(readFileSync(path.join(directory, '..', 'nifty-25500-20261224.json'), 'utf8')) as Series;
    const bars = barsFor(series, plan.date, Infinity);
    res.json({ plan, bars, signal: firstPairSignal(bars, plan), open: false, account: '',
      message: 'Historical example · Upstox candles with the lower orange levels from your chart.' });
  });

  async function handle(req: Request, res: Response, arm: boolean) {
    const version = stopVersion;
    const token = access();
    if (!token) throw new Blocked('Connect Upstox to load the current pair.');
    const body = req.body ?? {};
    const symbol = body.symbol as SymbolId;
    if (typeof symbol !== 'string' || !['NIFTY50', 'BANKNIFTY', 'SENSEX'].includes(symbol)) throw new Blocked('Invalid index.');
    const index = indices[symbol];
    const { date, prior } = session();
    const inputs: Partial<PairPlan> = { strike: body.strike, CE: body.CE, PE: body.PE };
    for (const v of Object.values(inputs)) if (v !== undefined && !positive(v)) throw new Blocked('Use positive strike and premium values.');
    const cached = cache.get(symbol);
    const [contracts, { profile, open }] = await Promise.all([
      cached?.token === token && cached.plan.record.date === date && cached.strike === inputs.strike
        ? cached.plan : loadHlcPlan(token, index, date, prior, inputs.strike),
      market(token, index),
    ]);
    cache.set(symbol, { token, plan: contracts, strike: inputs.strike });
    const plan = makePlan(contracts, inputs);
    const account = '•••' + profile.user_id.slice(-3);
    const file = lock(plan);
    if (arm) {
      const ip = await read<{ primary_ip?: string }>(token, 'v2/user/ip');
      if (!open || !session().open || session().minutes >= 345 || session().date !== date || !ip.primary_ip
        || !profile.products.includes('I') || !profile.exchanges.includes(symbol === 'SENSEX' ? 'BFO' : 'NFO')) {
        throw new Blocked('Arming requires an open session before 15:00 IST and registered derivatives access.');
      }
      if (version !== stopVersion) throw new Blocked('Arming cancelled.');
      if (armed || existsSync(file)) throw new Blocked('An index is already armed or an order has been attempted today.');
      if (body.confirmed !== true || body.account !== account || token !== access()
        || JSON.stringify(plan) !== JSON.stringify(body.plan) || !positive(body.budget) || !positive(body.risk)
        || body.risk > body.budget) throw new Blocked('Refresh the plan and confirm the premium and risk limits.');
      armed = { plan, contracts, user: profile.user_id, token, index, since: now(), budget: body.budget,
        risk: body.risk, message: 'Waiting for the next five-minute close.' };
      return res.json(state());
    }
    const result: PairSnapshot & PairState = { plan, account, bars: [], open, ...state(),
      message: open ? 'Waiting for a five-minute confirmation.' : 'Entries closed · Session opens at 09:15 IST. New entries stop at 15:00.' };
    if (existsSync(file)) {
      result.open = false;
      result.message = 'Entry attempt recorded. No further automated entries today.';
      const attempt = JSON.parse(readFileSync(file, 'utf8')) as Attempt;
      if (attempt.mode === 'pair') {
        result.attempt = attempt;
        result.plan = attempt.plan;
        if (plan.strike !== attempt.plan.strike) return res.json(result);
        if (attempt.id) {
          try {
            const orders = await read<Gtt[]>(token, 'v3/order/gtt?gtt_order_id=' + encodeURIComponent(attempt.id));
            const match = orders.find(order => order.gtt_order_id === attempt.id);
            if (match?.rules.length) attempt.status = match.rules.map(r => r.strategy + ' ' + r.status).join(' · ');
            else attempt.status = 'No active legs returned. Check Upstox Orders and Positions.';
          } catch { attempt.status = 'Check Upstox for completed orders and current protection.'; }
        }
      }
    }
    if (session().open && getIstDateKey(now()) === date && session().minutes >= 5) {
      try {
        result.bars = await loadBars(token, index, contracts);
        const n = result.bars.length;
        if (n >= 2) result.signal = pairSignal(result.bars[n - 2], result.bars[n - 1], result.plan);
        if (result.signal && result.open) result.message = now() - result.signal.time < 60
          ? 'Break confirmed. Live entries require prior arming and fresh quotes.' : 'Entry window expired.';
      } catch { result.message = 'Waiting for synchronized five-minute candles.'; }
    }
    res.json(result);
  }
  for (const operation of ['watch','arm']) {
    app.post('/api/snipper/pair/' + operation, (req, res) => {
      void handle(req, res, operation === 'arm').catch(e => res.status(409).json({
        error: e instanceof Blocked ? e.message : 'Unable to verify the pair with Upstox.',
      }));
    });
  }
  return Object.assign(
    (symbol: SymbolId) => armed?.plan.symbol === symbol,
    {
      getArmedSymbol: (): SymbolId | null => armed?.plan.symbol ?? null,
      stop: () => {
        stopVersion++;
        armed = undefined;
      },
    }
  );
}

