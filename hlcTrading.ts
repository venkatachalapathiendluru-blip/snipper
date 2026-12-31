import type { Express, Request, Response } from 'express';
import { randomUUID } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { closedHlcBars, detectHlcSignals, type HlcSignal } from './src/engine/hlcReplay.ts';
import { getIstDateKey, getIstMinutesFromOpen } from './src/engine/indicators.ts';
import { isSnipperTradingDate, nextSnipperTradingDate } from './src/engine/snipper.ts';
import type { HlcPlan, HlcTicket, HlcWatch } from './src/types/hlc.ts';
import type { SymbolId } from './src/types/trading.ts';

type Contract = {
  expiry: string; instrument_key: string; instrument_type: string; underlying_key: string;
  strike_price: number; lot_size: number; tick_size: number; trading_symbol: string;
};
export type Plan = HlcPlan & { CE: Contract; PE: Contract };
type Rows = { candles: [string, number, number, number, number, number][] };
export type Profile = { user_id: string; is_active: boolean; exchanges: string[]; products: string[] };
type Order = {
  tag: string; order_id: string; instrument_token: string; status: string;
  filled_quantity: number; average_price: number;
};
export type Quote = {
  instrument_token: string; last_price: number; timestamp: string;
  depth?: { sell: { price: number }[] };
};
type Review = { ticket: HlcTicket; token: string; symbol: SymbolId; key: string; tag: string };
export type Index = { id: SymbolId; upstoxInstrumentKey: string };
export class Blocked extends Error {}

export async function read<T>(token: string, route: string): Promise<T> {
  const response = await fetch('https://api.upstox.com/' + route, {
    headers: { Authorization: 'Bearer ' + token, Accept: 'application/json' },
    signal: AbortSignal.timeout(6500),
  });
  if (response.status === 401) throw new Blocked('Session expired. Reconnect Upstox.');
  const result = await response.json() as { status: string; data?: T };
  if (!response.ok || result.status !== 'success' || !result.data) {
    throw new Blocked('Upstox could not verify ' + route.split('?')[0] + '. Refresh or reconnect.');
  }
  return result.data;
}

const key = encodeURIComponent;
const nowSeconds = () => Date.now() / 1000;
const validPrice = (price: number) => Number.isFinite(price) && price > 0;

export function session() {
  const now = nowSeconds();
  const today = getIstDateKey(now);
  const minutes = getIstMinutesFromOpen(now);
  const date = isSnipperTradingDate(today) && minutes < 375 ? today : nextSnipperTradingDate(today);
  let prior = date;
  do {
    prior = new Date(Date.parse(prior) - 86400000).toISOString().slice(0, 10);
  } while (!isSnipperTradingDate(prior));
  return { date, prior, minutes, open: date === today && minutes >= 0 && minutes < 375 };
}

async function priorCandle(token: string, instrument: string, date: string) {
  const data = await read<Rows>(token, `v3/historical-candle/${key(instrument)}/days/1/${date}/${date}`);
  const row = data.candles.find(r => getIstDateKey(Date.parse(r[0]) / 1000) === date);
  if (!row || !validPrice(row[4]) || !validPrice(row[3]) || !(row[2] >= row[4] && row[4] >= row[3])) {
    throw new Blocked(`Waiting for verified Upstox closes from ${date}.`);
  }
  return { high: row[2], low: row[3], close: row[4] };
}

// Build levels from a single, completed session. Today's changing spot and LTP
// must never move the trigger or be used as yesterday's closing observation.
export async function loadHlcPlan(token: string, index: Index, date: string, prior: string, selectedStrike?: number): Promise<Plan> {
  const { id: symbol, upstoxInstrumentKey: underlying } = index;
  const [hlc, contracts] = await Promise.all([
    priorCandle(token, underlying, prior),
    read<Contract[]>(token, 'v2/option/contract?instrument_key=' + key(underlying)),
  ]);
  const step = symbol === 'NIFTY50' ? 50 : 100;
  const strike = selectedStrike ?? Math.round(hlc.close / step) * step;
  const segment = symbol === 'SENSEX' ? 'BSE_FO|' : 'NSE_FO|';
  const eligible = contracts.filter(c => c.underlying_key === underlying && c.instrument_key.startsWith(segment)
    && /^\d{4}-\d\d-\d\d$/.test(c.expiry) && c.expiry >= date);
  const expiry = eligible.map(c => c.expiry).sort()[0];
  const pair = eligible.filter(c => c.expiry === expiry && c.strike_price === strike);
  const CE = pair.find(c => c.instrument_type === 'CE');
  const PE = pair.find(c => c.instrument_type === 'PE');
  if (!CE || !PE || CE.instrument_key === PE.instrument_key || !Number.isInteger(CE.lot_size)
    || CE.lot_size < 1 || CE.lot_size > 10000 || CE.lot_size !== PE.lot_size) {
    throw new Blocked('No matching Upstox call and put at the fundflow strike for the nearest expiry.');
  }
  const [call, put] = await Promise.all([CE, PE].map(c => priorCandle(token, c.instrument_key, prior)));
  return {
    CE, PE, expiry, lotSize: CE.lot_size,
    record: { ...hlc, symbol, id: symbol + ':' + date, date, inputDate: prior, fundFlow: strike,
      ceStrike: strike, peStrike: strike, ce: call.close, pe: put.close },
  };
}

async function todayBars(token: string, index: Index, date: string) {
  const data = await read<Rows>(token, `v3/historical-candle/intraday/${key(index.upstoxInstrumentKey)}/minutes/15`);
  const candles = data.candles.map(([stamp, open, high, low, close, volume]) => ({
    time: Date.parse(stamp) / 1000, open, high, low, close, volume,
  })).filter(bar => getIstDateKey(bar.time) === date);
  const bars = closedHlcBars(candles);
  if (bars.length !== Math.floor(getIstMinutesFromOpen(nowSeconds()) / 15)
    || bars.some((bar, i) => getIstMinutesFromOpen(bar.time) !== i * 15)) {
    throw new Blocked('Waiting for all completed 15-minute candles from Upstox.');
  }
  const start = bars.at(-1)!.time + 900;
  let forming: { high: number; low: number } | undefined = candles.find(bar => bar.time === start);
  // Some feeds publish only finished candles. In that case wait for the
  // first complete minute of the new interval before offering a review.
  if (!forming && nowSeconds() - start >= 60 && nowSeconds() - start < 120) {
    const minute = await read<Rows>(token, `v3/historical-candle/intraday/${key(index.upstoxInstrumentKey)}/minutes/1`);
    const rows = minute.candles.filter(row => Date.parse(row[0]) / 1000 >= start);
    if (rows.some(row => Date.parse(row[0]) / 1000 === start)) {
      forming = { high: Math.max(...rows.map(row => row[2])), low: Math.min(...rows.map(row => row[3])) };
    }
  }
  return { bars, forming };
}

export const orderBook = (token: string) => read<Order[]>(token, 'v2/order/retrieve-all');

export function freshQuote(quotes: Record<string, Quote>, id: string) {
  const quote = Object.values(quotes).find(q => q.instrument_token === id);
  const age = Date.now() - Date.parse(quote?.timestamp ?? '');
  if (!quote || !validPrice(quote.last_price) || !(age >= -2000 && age <= 15000)) {
    throw new Blocked('Waiting for fresh spot and option quotes.');
  }
  return quote;
}

async function entryQuote(token: string, index: Index, contract: Contract, signal: HlcSignal, tag: string) {
  const underlying = index.upstoxInstrumentKey;
  const instrument = contract.instrument_key;
  const [orders, positions, funds, quotes] = await Promise.all([
    orderBook(token),
    read<{instrument_token: string; quantity: number}[]>(token, 'v2/portfolio/short-term-positions'),
    read<{equity: {available_margin: number}}>(token, 'v2/user/get-funds-and-margin?segment=SEC'),
    read<Record<string, Quote>>(token, 'v2/market-quote/quotes?instrument_key=' + key(underlying + ',' + instrument)),
  ]);
  if (orders.some(o => o.tag === tag || (o.instrument_token === instrument &&
    !['complete','cancelled','rejected'].includes(o.status.toLowerCase())))
    || positions.some(p => p.instrument_token === instrument && p.quantity !== 0)) {
    throw new Blocked('An order or position already exists. Check Upstox Orders and Positions.');
  }
  const spot = freshQuote(quotes, underlying).last_price;
  const limit = freshQuote(quotes, instrument).depth?.sell?.[0]?.price ?? 0;
  const tick = contract.tick_size; // contract metadata is in paise
  if (!validPrice(limit) || !validPrice(tick) || Math.abs(limit * 100 / tick - Math.round(limit * 100 / tick)) > 1e-6) {
    throw new Blocked('No valid ask price for this contract.');
  }
  const direction = signal.side === 'CE' ? 1 : -1;
  if ((spot - signal.stop) * direction <= 0 || (signal.target1 - spot) * direction <= 0
    || (spot - signal.entry) * direction < 0) {
    throw new Blocked('Spot moved back through confirmation or reached T1. Skip this entry.');
  }
  const total = Number((limit * contract.lot_size).toFixed(2));
  if (!Number.isFinite(funds.equity?.available_margin) || funds.equity.available_margin < total) {
    throw new Blocked('Available margin does not cover one lot.');
  }
  return { limit, total, spot };
}

export function mountHlcTrading(app: Express, indices: Record<SymbolId, Index>, directory: string, autoActive: (symbol: SymbolId) => boolean) {
  const reviews = new Map<string, Review>();
  const plans = new Map<SymbolId, { token: string; plan: Plan }>();
  const accessToken = () => process.env.UPSTOX_ACCESS_TOKEN?.trim();
  const lockPath = (tag: string) => path.join(directory, tag + '.json');

  async function scan(token: string, index: Index) {
    const { date, prior, open, minutes } = session();
    const exchange = index.id === 'SENSEX' ? 'BSE' : 'NSE';
    const cached = plans.get(index.id);
    const [profile, ips, market, plan] = await Promise.all([
      read<Profile>(token, 'v2/user/profile'),
      read<{primary_ip?: string}>(token, 'v2/user/ip'),
      read<{status: string}>(token, 'v2/market/status/' + exchange),
      cached?.token === token && cached.plan.record.date === date
        ? cached.plan : loadHlcPlan(token, index, date, prior),
    ]);
    if (!profile.is_active || !profile.user_id || !profile.products.includes('I')
      || !profile.exchanges.includes(exchange === 'NSE' ? 'NFO' : 'BFO')) {
      throw new Blocked('Check intraday derivatives access on this Upstox account.');
    }
    plans.set(index.id, { token, plan });
    const tag = 'hlc' + index.id + date.replaceAll('-', '');
    const watch: HlcWatch = {
      account: '•••' + profile.user_id.slice(-3), registeredIp: Boolean(ips.primary_ip),
      market: market.status, plan: { record: plan.record, expiry: plan.expiry, lotSize: plan.lotSize },
      signals: [], checkedAt: Date.now(), message: '',
    };
    if (open && market.status === 'NORMAL_OPEN') {
      const keys = [index.upstoxInstrumentKey, plan.CE.instrument_key, plan.PE.instrument_key];
      try {
        const quotes = await read<Record<string, Quote>>(token, 'v2/market-quote/quotes?instrument_key=' + key(keys.join(',')));
        const [spot, ce, pe] = keys.map(id => freshQuote(quotes, id).last_price);
        watch.quotes = { spot, ce, pe };
      } catch {
        // Keep displaying the fixed plan and order status even if quotes fail.
      }
    }
    if (autoActive(index.id)) {
      watch.message = 'Automatic premium entries are armed. Manual setup orders are paused.';
    } else if (existsSync(lockPath(tag)) && JSON.parse(readFileSync(lockPath(tag), 'utf8')).mode === 'pair') {
      watch.message = 'See the automatic entry panel for today’s order status.';
    } else if (existsSync(lockPath(tag))) {
      const attempt = JSON.parse(readFileSync(lockPath(tag), 'utf8')) as { signal: HlcSignal; limit: number };
      const order = (await orderBook(token)).find(o => o.tag === tag);
      watch.submitted = { ...attempt, id: order?.order_id, status: order?.status ?? 'Unverified',
        filled: order?.filled_quantity, average: order?.average_price };
      watch.message = 'Entry attempted today. Check fills and manage exits in Upstox.';
    } else if (!open || market.status !== 'NORMAL_OPEN') {
      watch.message = 'Market closed. Watching resumes during the regular session.';
    } else if (!watch.quotes) {
      watch.message = 'Waiting for current Upstox quotes at the fundflow strike.';
    } else if (!watch.registeredIp) {
      watch.message = 'Register a static IP in Upstox My Apps for API orders.';
    } else if (minutes >= 345) {
      watch.message = 'New intraday entries stop at 15:00 IST.';
    } else if (minutes < 30) {
      watch.message = 'Waiting for two complete candles. First check at 09:45 IST.';
    } else {
      const { bars, forming } = await todayBars(token, index, date);
      watch.lastClose = bars.at(-1)!.close;
      const spot = watch.quotes.spot;
      watch.signals = detectHlcSignals(plan.record, bars).filter(signal => {
        if (signal.entryTime !== bars.at(-1)!.time + 900 || nowSeconds() - signal.entryTime >= 120) return false;
        // A retracement after T1 or invalidation cannot reopen the same entry.
        return forming && validPrice(forming.low) && forming.high >= forming.low && (signal.side === 'CE'
          ? spot >= signal.entry && spot < signal.target1 && forming.high < signal.target1 && forming.low > signal.stop
          : spot <= signal.entry && spot > signal.target1 && forming.low > signal.target1 && forming.high < signal.stop);
      });
      watch.message = watch.signals.length ? 'Confirmation valid for two minutes from candle close.'
        : 'Waiting for a fresh fundflow break or a confirmed rejection.';
    }
    return { watch, plan, tag };
  }

  async function handle(req: Request, res: Response, action: 'watch' | 'review' | 'confirm') {
    res.set('Cache-Control', 'no-store');
    const token = accessToken();
    if (!token) return res.status(401).json({ error: 'Connect Upstox to watch live setups.' });
    for (const [id, review] of reviews) if (review.ticket.expires <= Date.now()) reviews.delete(id);
    const prior = action === 'confirm' ? reviews.get(req.body?.id) : undefined;
    if (action === 'confirm') {
      if (!prior || req.body?.confirmed !== true || prior.token !== token) {
        throw new Blocked('Review expired or already used. Check Upstox Orders before continuing.');
      }
      reviews.delete(prior.ticket.id);
    }
    const symbol = prior?.symbol ?? (action === 'watch' ? req.query.symbol : req.body?.symbol);
    if (typeof symbol !== 'string' || !['NIFTY50','BANKNIFTY','SENSEX'].includes(symbol)) {
      throw new Blocked('Choose a supported index.');
    }
    const index = indices[symbol as SymbolId];
    const { watch, plan, tag } = await scan(token, index);
    if (action === 'watch') return res.json(watch);
    const signal = watch.signals.find(s => s.id === (prior?.ticket.signal.id ?? req.body?.signalId));
    if (!signal) throw new Blocked('No matching active setup. ' + watch.message);
    const contract = plan[signal.side];
    const quote = await entryQuote(token, index, contract, signal, tag);
    const current = session();
    if (autoActive(index.id) || accessToken() !== token || !current.open || current.date !== signal.date || current.minutes >= 345
      || nowSeconds() >= signal.entryTime + 120) throw new Blocked('Signal or session expired.');
    if (!prior) {
      const ticket: HlcTicket = {
        ...quote, account: watch.account, id: randomUUID(), signal, contract: contract.trading_symbol,
        expiry: contract.expiry, quantity: contract.lot_size,
        expires: Math.min(Date.now() + 30000, (signal.entryTime + 120) * 1000),
      };
      reviews.set(ticket.id, { ticket, symbol: index.id, key: contract.instrument_key, token, tag });
      return res.json(ticket);
    }
    const { ticket } = prior;
    if (prior.tag !== tag || contract.instrument_key !== prior.key || contract.lot_size !== ticket.quantity
      || ticket.account !== watch.account || JSON.stringify(ticket.signal) !== JSON.stringify(signal)
      || quote.limit > ticket.limit || Date.now() >= ticket.expires) {
      throw new Blocked('The setup, quote or review changed. Review the latest price again.');
    }
    const cap = req.body?.maxPremium;
    if (!Number.isFinite(cap) || cap < ticket.total || req.body?.manualExit !== true) {
      throw new Blocked('Confirm manual exits and enter a premium budget covering one lot.');
    }

    // Atomic, persistent reservation before sending. A timeout may mean an
    // accepted order, so never release the reservation or retry automatically.
    mkdirSync(directory, { recursive: true, mode: 0o700 });
    try {
      writeFileSync(lockPath(tag), JSON.stringify({ signal, limit: ticket.limit }), { flag: 'wx', mode: 0o600 });
    } catch {
      throw new Blocked('Cannot reserve this entry. Check Upstox Orders for an earlier submission.');
    }
    try {
      const algo = process.env.UPSTOX_ALGO_NAME?.trim();
      const response = await fetch('https://api-hft.upstox.com/v3/order/place', {
        method: 'POST', redirect: 'error', signal: AbortSignal.timeout(8000),
        headers: { Authorization: 'Bearer ' + token, 'Content-Type': 'application/json', Accept: 'application/json',
          ...(algo ? { 'X-Algo-Name': algo } : {}) },
        body: JSON.stringify({
          instrument_token: prior.key, quantity: ticket.quantity, price: ticket.limit, tag,
          order_type: 'LIMIT', product: 'I', validity: 'IOC', transaction_type: 'BUY',
          trigger_price: 0, disclosed_quantity: 0, is_amo: false, slice: false,
        }),
      });
      const result = await response.json() as { status: string; data?: {order_ids?: string[]}; errors?: {message: string}[] };
      const orderId = result.data?.order_ids?.[0];
      if (response.ok && result.status === 'success' && orderId) return res.json({ orderId });
      if (response.status >= 400 && response.status < 500 && result.errors?.[0]?.message) {
        return res.status(409).json({ error: result.errors[0].message + ' Entry locked for today.' });
      }
    } catch { /* Order may have reached the exchange. */ }
    return res.status(502).json({ error: 'Order status unknown. Check Upstox Orders and Positions. Do not resubmit.' });
  }

  for (const action of ['watch', 'review', 'confirm'] as const) {
    const route = '/api/snipper/' + action;
    const handler = (req: Request, res: Response) => {
      void handle(req, res, action).catch(error => {
        res.status(error instanceof Blocked ? 409 : 502).json({
          error: error instanceof Blocked ? error.message : 'Cannot verify Upstox data. Check your connection and Orders.',
        });
      });
    };
    if (action === 'watch') app.get(route, handler);
    else app.post(route, handler);
  }
}

