import type { Candle, SymbolId } from '../types/trading.ts';
import { getIstDateKey, getIstMinutesFromOpen } from './indicators.ts';
import { deriveSnipperRecord, type SnipperRecord } from './snipper.ts';

export type HlcSetupId = 'fundflow-break' | 'prior-level-rejection';
export interface HlcReplayTrade {
  id: string;
  date: string;
  setup: HlcSetupId;
  side: 'CE' | 'PE';
  entry: number;
  stop: number;
  target1: number;
  target2: number;
  exit: number;
  points: number;
  outcome: 'stop' | 'T1 + BE' | 'T2' | 'session close' | 'ambiguous';
  trigger: string;
  entryTime: number;
}

export interface HlcSetupSummary {
  setup: HlcSetupId;
  trades: HlcReplayTrade[];
  sessions: number;
  wins: number;
  losses: number;
  ambiguous: number;
  netPoints: number;
}

export interface HlcReplayResult {
  symbol: SymbolId;
  source: string;
  sourceNote: string;
  candleCount: number;
  matchedSessions: number;
  firstDate: string;
  lastDate: string;
  setups: HlcSetupSummary[];
}

function summarize(setup: HlcSetupId, trades: HlcReplayTrade[], sessions: number): HlcSetupSummary {
  const resolved = trades.filter((trade) => trade.outcome !== 'ambiguous');
  const netPoints = resolved.reduce((sum, trade) => sum + trade.points, 0);
  return {
    setup,
    trades,
    sessions,
    wins: resolved.filter((trade) => trade.points > 0).length,
    losses: resolved.filter((trade) => trade.points < 0).length,
    ambiguous: trades.length - resolved.length,
    netPoints: Number(netPoints.toFixed(2)),
  };
}

function simulateTrade(
  trade: HlcSignal,
  bars: Candle[],
  entryIndex: number,
  direction: 1 | -1
): HlcReplayTrade {
  let t1Reached = false;
  let activeStop = trade.stop;
  let outcome: HlcReplayTrade['outcome'] = 'session close';
  let exit = bars[bars.length - 1]?.close ?? trade.entry;
  let points = (exit - trade.entry) * direction;

  for (let index = entryIndex + 1; index < bars.length; index++) {
    const bar = bars[index];
    const stopHit = direction === 1 ? bar.low <= activeStop : bar.high >= activeStop;
    const target1Hit = direction === 1 ? bar.high >= trade.target1 : bar.low <= trade.target1;
    const target2Hit = direction === 1 ? bar.high >= trade.target2 : bar.low <= trade.target2;

    if (stopHit && ((!t1Reached && target1Hit) || target2Hit)) {
      return { ...trade, exit: activeStop, points: 0, outcome: 'ambiguous' };
    }
    if (stopHit) {
      exit = activeStop;
      if (t1Reached) {
        points = ((trade.target1 - trade.entry) * direction) / 2;
        outcome = 'T1 + BE';
      } else {
        points = (exit - trade.entry) * direction;
        outcome = 'stop';
      }
      return { ...trade, exit, points: Number(points.toFixed(2)), outcome };
    }
    if (target2Hit) {
      points = ((trade.target1 - trade.entry) * direction + (trade.target2 - trade.entry) * direction) / 2;
      return { ...trade, exit: trade.target2, points: Number(points.toFixed(2)), outcome: 'T2' };
    }
    if (target1Hit && !t1Reached) {
      t1Reached = true;
      activeStop = trade.entry;
    }
  }

  if (t1Reached) points = ((trade.target1 - trade.entry) * direction + points) / 2;
  return { ...trade, exit, points: Number(points.toFixed(2)), outcome };
}

function findTargets(entry: number, direction: 1 | -1, levels: number[]) {
  const beyond = [...new Set(levels.filter((level) => direction === 1 ? level > entry : level < entry))]
    .sort((a, b) => direction === 1 ? a - b : b - a);
  return beyond.length >= 2 ? [beyond[0], beyond[1]] as const : null;
}

export type HlcSignal = Omit<HlcReplayTrade, 'exit' | 'points' | 'outcome'>;

export function closedHlcBars(candles: Candle[], now = Date.now() / 1000) {
  const unique = new Map<number, Candle>();
  for (const bar of candles) {
    const start = getIstMinutesFromOpen(bar.time);
    if (bar.time + 900 > now || bar.time % 60 || start < 0 || start >= 375 || start % 15) continue;
    if (![bar.open, bar.high, bar.low, bar.close].every(v => Number.isFinite(v) && v > 0)
      || bar.low > Math.min(bar.open, bar.close) || bar.high < Math.max(bar.open, bar.close)) continue;
    unique.set(bar.time, bar);
  }
  return [...unique.values()].sort((a, b) => a.time - b.time);
}

// Both callers supply a single session of consecutive, completed candles.
export function detectHlcSignals(record: SnipperRecord, bars: Candle[]): HlcSignal[] {
  const signals: HlcSignal[] = [];
  const levels = deriveSnipperRecord(record);

  // Premium tilt gives direction; a completed 15-minute close across F gives entry.
  if (levels.potential) {
    const direction: 1 | -1 = levels.potential === 'CE' ? 1 : -1;
    const target1 = direction === 1 ? levels.high2 : levels.low2;
    const target2 = direction === 1 ? levels.high1 : levels.low1;
    const stop = direction === 1 ? levels.low2 : levels.high2;
    for (let i = 1; i < bars.length && getIstMinutesFromOpen(bars[i].time) < 360; i++) {
      const previous = bars[i - 1];
      const current = bars[i];
      const crossed = direction === 1
        ? previous.close <= record.fundFlow && current.close > record.fundFlow
        : previous.close >= record.fundFlow && current.close < record.fundFlow;
      if (!crossed) continue;
      const entry = current.close;
      const hasRoom = direction === 1 ? entry < target1 : entry > target1;
      if (hasRoom) {
        signals.push({
          id: `flow-${record.date}`, date: record.date, setup: 'fundflow-break', side: levels.potential,
          entry, stop, target1, target2, trigger: `15m close ${direction === 1 ? 'above' : 'below'} fundflow ${record.fundFlow}`, entryTime: current.time + 900,
        });
      }
      break;
    }
  }

  // Prior-day level rejection: sweep the level, close back inside, then
  // require the next candle to break the rejection candle's opposite edge.
  for (let i = 0; i + 1 < bars.length && getIstMinutesFromOpen(bars[i + 1].time) < 360; i++) {
    const rejection = bars[i];
    const confirmation = bars[i + 1];
    let direction: 1 | -1 | null = null;
    let trigger = '';
    let stop = 0;
    if (rejection.high > record.high && rejection.close < record.high && confirmation.close < rejection.low) {
      direction = -1;
      trigger = `PDH ${record.high} rejected; next close broke rejection low`;
      stop = rejection.high;
    } else if (rejection.low < record.low && rejection.close > record.low && confirmation.close > rejection.high) {
      direction = 1;
      trigger = `PDL ${record.low} rejected; next close broke rejection high`;
      stop = rejection.low;
    }
    if (direction === null) continue;
    const entry = confirmation.close;
    const targets = findTargets(entry, direction, [record.fundFlow, levels.high2, levels.high1, levels.low2, levels.low1, direction === 1 ? record.high : record.low]);
    if (targets && (direction === 1 ? stop < entry : stop > entry)) {
      signals.push({
        id: `reject-${record.date}`, date: record.date, setup: 'prior-level-rejection', side: direction === 1 ? 'CE' : 'PE',
        entry, stop, target1: targets[0], target2: targets[1], trigger, entryTime: confirmation.time + 900,
      });
    }
    break;
  }
  return signals;
}

/**
 * Replays two explicit spot-index setups on 15-minute candles. Every setup
 * enters at a confirmed candle close and manages the position only on later
 * candles. Same-bar stop/target touches are excluded as ambiguous.
 */
export function replayHlcSetups(
  symbol: SymbolId,
  records: SnipperRecord[],
  candles: Candle[],
  source: string,
  sourceNote: string
): HlcReplayResult {
  const byDate = new Map<string, Candle[]>();
  for (const candle of closedHlcBars(candles)) {
    const key = getIstDateKey(candle.time);
    const day = byDate.get(key) ?? [];
    day.push(candle);
    byDate.set(key, day);
  }

  const flowTrades: HlcReplayTrade[] = [];
  const rejectionTrades: HlcReplayTrade[] = [];
  let matchedSessions = 0;
  const orderedRecords = records.filter((record) => record.symbol === symbol).sort((a, b) => a.date.localeCompare(b.date));

  for (const record of orderedRecords) {
    const bars = byDate.get(record.date);
    if (!bars || bars.length !== 25) continue;
    matchedSessions++;
    for (const signal of detectHlcSignals(record, bars)) {
      const index = bars.findIndex(bar => bar.time + 900 === signal.entryTime);
      const trade = simulateTrade(signal, bars, index, signal.side === 'CE' ? 1 : -1);
      (signal.setup === 'fundflow-break' ? flowTrades : rejectionTrades).push(trade);
    }
  }

  const dates = [...byDate.keys()].sort();
  return {
    symbol,
    source,
    sourceNote,
    candleCount: [...byDate.values()].reduce((total, bars) => total + bars.length, 0),
    matchedSessions,
    firstDate: dates[0] ?? '',
    lastDate: dates.at(-1) ?? '',
    setups: [
      summarize('fundflow-break', flowTrades, matchedSessions),
      summarize('prior-level-rejection', rejectionTrades, matchedSessions),
    ],
  };
}
