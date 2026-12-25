import type { SymbolId } from '../types/trading';

export const SNIPPER_STORAGE_KEY = 'niftydesk.snipper.records.v1';
export const SNIPPER_RECORD_EVENT = 'niftydesk.snipper.record-updated';
export const SNIPPER_FACTOR = 26.11;
export const SNIPPER_HOLIDAYS = new Set([
  '2026-01-26', '2026-03-03', '2026-03-26', '2026-03-31', '2026-04-03', '2026-04-14',
  '2026-05-01', '2026-05-28', '2026-06-26', '2026-09-14', '2026-10-02', '2026-10-20',
  '2026-11-10', '2026-11-24', '2026-12-25',
  '2027-01-26', '2027-03-10', '2027-03-22', '2027-03-26', '2027-04-14', '2027-04-15',
  '2027-04-19', '2027-05-17', '2027-06-16', '2027-10-29',
]);

export function isSnipperTradingDate(date: string) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) return false;
  const day = new Date(`${date}T00:00:00.000Z`).getUTCDay();
  return day !== 0 && day !== 6 && !SNIPPER_HOLIDAYS.has(date);
}

export function nextSnipperTradingDate(date: string) {
  const cursor = new Date(`${date}T00:00:00.000Z`);
  if (Number.isNaN(cursor.getTime())) throw new Error(`Invalid market date: ${date}`);
  for (let offset = 1; offset <= 370; offset++) {
    cursor.setUTCDate(cursor.getUTCDate() + 1);
    const candidate = cursor.toISOString().slice(0, 10);
    if (isSnipperTradingDate(candidate)) return candidate;
  }
  throw new Error(`No trading session found after ${date}`);
}

export function snipperForecastDate(asOfDate: string) {
  return isSnipperTradingDate(asOfDate) ? asOfDate : nextSnipperTradingDate(asOfDate);
}

export type SnipperSide = 'CE' | 'PE' | null;
export interface SnipperRecord {
  id: string;
  symbol: SymbolId;
  date: string;
  /** Session date represented by the saved prior-day OHLC inputs. */
  inputDate?: string;
  /** A forecast can be stored for a holiday even though no outcome candle exists. */
  sessionStatus?: 'trading' | 'holiday';
  high: number;
  low: number;
  close: number;
  fundFlow: number;
  ceStrike: number;
  peStrike: number;
  ce: number;
  pe: number;
}

export const SNIPPER_SEED: SnipperRecord[] = [
  { id: 'NIFTY50:2026-12-22', symbol: 'NIFTY50', date: '2026-12-22', high: 25769, low: 25532, close: 25562, fundFlow: 25500, ceStrike: 25600, peStrike: 25400, ce: 65, pe: 19 },
  { id: 'NIFTY50:2026-12-23', symbol: 'NIFTY50', date: '2026-12-23', high: 25609, low: 25247, close: 25465, fundFlow: 25500, ceStrike: 25600, peStrike: 25400, ce: 103, pe: 108 },
  { id: 'NIFTY50:2026-12-24', symbol: 'NIFTY50', date: '2026-12-24', high: 25526, low: 25312, close: 25526, fundFlow: 25500, ceStrike: 25600, peStrike: 25400, ce: 87, pe: 89 },
  { id: 'NIFTY50:2026-12-28', symbol: 'NIFTY50', date: '2026-12-28', inputDate: '2026-12-24', high: 25496.25, low: 25253, close: 25280.4, fundFlow: 25300, ceStrike: 25350, peStrike: 25250, ce: 90.5, pe: 85.95 },
  // User-provided SENSEX inputs from 24 Dec, assigned to the next trading session.
  { id: 'SENSEX:2026-12-28', symbol: 'SENSEX', date: '2026-12-28', inputDate: '2026-12-24', high: 82998.66, low: 82102.55, close: 82179.20, fundFlow: 82200, ceStrike: 82300, peStrike: 82100, ce: 465, pe: 483.05 },
  { id: 'BANKNIFTY:2026-12-28', symbol: 'BANKNIFTY', date: '2026-12-28', inputDate: '2026-12-24', high: 63235.45, low: 62666.00, close: 62977.10, fundFlow: 63000, ceStrike: 63100, peStrike: 62900, ce: 280.05, pe: 290.25 },
];

export function deriveSnipperRecord(r: SnipperRecord, factor = SNIPPER_FACTOR) {
  const diff = r.high - r.low;
  const sniper = (r.ce + r.pe) / 2;
  const rangeFactor = (diff * factor) / 100;
  const sniperFactor = (sniper * factor) / 100;
  // Keep the outer band symmetric. The worksheet's old L1 included a range
  // adjustment while H1 did not, which made equal moves produce unequal bands.
  const outerFactor = sniper + rangeFactor / 2;
  const high1 = r.fundFlow + outerFactor;
  const low1 = r.fundFlow - outerFactor;
  const high2 = r.fundFlow + sniperFactor;
  const low2 = r.fundFlow - sniperFactor;
  const belowCE = r.ce < sniper;
  const belowPE = r.pe < sniper;
  const potential: SnipperSide = belowCE !== belowPE ? (belowCE ? 'PE' : 'CE') : null;
  const premiumImbalance = (r.ce + r.pe) > 0 ? Math.abs(r.ce - r.pe) / (r.ce + r.pe) : 0;
  const premiumEdge = Math.abs(r.ce - r.pe);
  return { diff, sniper, rangeFactor, sniperFactor, outerFactor, premiumImbalance, premiumEdge, high1, low1, high2, low2, potential, belowCE, belowPE };
}

export interface SnipperLevelBacktest {
  matchedSessions: number;
  signalDays: number;
  noEntry: number;
  target1: number;
  target2: number;
  stopped: number;
  ambiguous: number;
  noExit: number;
  holidaySessions: number;
  pendingSessions: number;
  missingSessions: number;
  trades: SnipperLevelTrade[];
  netPoints: number;
  openPoints: number;
  fromDate?: string;
  toDate?: string;
}

export interface SnipperLevelTrade {
  date: string;
  bias: Exclude<SnipperSide, null>;
  trigger: number;
  entry: number | null;
  target1: number;
  target2: number;
  stop: number;
  exit: number | null;
  points: number | null;
  outcome: 'no-entry' | 'target-1' | 'target-2' | 'stop' | 'ambiguous' | 'open';
}

export interface SnipperBacktestSettings {
  factor?: number;
  minPremiumImbalance?: number;
  fromDate?: string;
  toDate?: string;
}

/** Tests a fundflow-break entry against saved next-session OHLC, matched by inputDate.
 * Both stop and target touched on the same daily candle are counted as ambiguous.
 */
export function backtestSnipperLevels(
  records: SnipperRecord[],
  asOfDate = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Kolkata' }).format(new Date()),
  settings: SnipperBacktestSettings = {}
): SnipperLevelBacktest {
  const outcomeByDate = new Map<string, Pick<SnipperRecord, 'high' | 'low' | 'close'>>();
  for (const record of records) {
    if (record.inputDate) outcomeByDate.set(record.inputDate, record);
  }
  const result: SnipperLevelBacktest = {
    matchedSessions: 0,
    signalDays: 0,
    noEntry: 0,
    target1: 0,
    target2: 0,
    stopped: 0,
    ambiguous: 0,
    noExit: 0,
    holidaySessions: 0,
    pendingSessions: 0,
    missingSessions: 0,
    trades: [],
    netPoints: 0,
    openPoints: 0,
    fromDate: settings.fromDate,
    toDate: settings.toDate,
  };

  for (const record of records) {
    if ((settings.fromDate && record.date < settings.fromDate) || (settings.toDate && record.date > settings.toDate)) continue;
    const levels = deriveSnipperRecord(record, settings.factor ?? SNIPPER_FACTOR);
    const candle = outcomeByDate.get(record.date);
    if (!candle) {
      if (record.sessionStatus === 'holiday' || !isSnipperTradingDate(record.date)) result.holidaySessions++;
      else if (record.date >= asOfDate) result.pendingSessions++;
      else result.missingSessions++;
      continue;
    }
    result.matchedSessions++;
    if (!levels.potential || levels.premiumImbalance < (settings.minPremiumImbalance ?? 0)) continue;
    result.signalDays++;

    const isCall = levels.potential === 'CE';
    const target1 = isCall ? levels.high2 : levels.low2;
    const target2 = isCall ? levels.high1 : levels.low1;
    const stop = isCall ? levels.low2 : levels.high2;
    const entryHit = isCall ? candle.high >= record.fundFlow : candle.low <= record.fundFlow;
    if (!entryHit) {
      result.noEntry++;
      result.trades.push({ date: record.date, bias: levels.potential, trigger: record.fundFlow, entry: null, target1, target2, stop, exit: null, points: null, outcome: 'no-entry' });
      continue;
    }
    const target1Hit = isCall ? candle.high >= target1 : candle.low <= target1;
    const target2Hit = isCall ? candle.high >= target2 : candle.low <= target2;
    const stopHit = isCall ? candle.low <= stop : candle.high >= stop;

    let outcome: SnipperLevelTrade['outcome'];
    let exit: number | null = null;
    let points: number | null = null;
    if (stopHit && (target1Hit || target2Hit)) {
      result.ambiguous++;
      outcome = 'ambiguous';
    } else if (stopHit) {
      result.stopped++;
      outcome = 'stop';
      exit = stop;
      points = isCall ? stop - record.fundFlow : record.fundFlow - stop;
    } else if (target2Hit) {
      result.target2++;
      outcome = 'target-2';
      exit = target2;
      points = isCall ? target2 - record.fundFlow : record.fundFlow - target2;
    } else if (target1Hit) {
      result.target1++;
      outcome = 'target-1';
      exit = target1;
      points = isCall ? target1 - record.fundFlow : record.fundFlow - target1;
    } else {
      result.noExit++;
      outcome = 'open';
      exit = candle.close;
      points = isCall ? candle.close - record.fundFlow : record.fundFlow - candle.close;
    }
    if (points !== null && outcome !== 'ambiguous') {
      if (outcome === 'open') result.openPoints += points;
      else result.netPoints += points;
    }
    result.trades.push({ date: record.date, bias: levels.potential, trigger: record.fundFlow, entry: record.fundFlow, target1, target2, stop, exit, points, outcome });
  }
  result.netPoints = Number(result.netPoints.toFixed(2));
  result.openPoints = Number(result.openPoints.toFixed(2));
  return result;
}

/** Compares a small, fixed grid on early sessions and reports later sessions separately. */
export function compareSnipperSettings(records: SnipperRecord[]) {
  const outcomeDates = new Set(records.filter((record) => record.inputDate).map((record) => record.inputDate!));
  const matchedDates = [...new Set(records.filter((record) => outcomeDates.has(record.date)).map((record) => record.date))].sort();
  if (matchedDates.length < 6) return [];
  const splitIndex = Math.floor(matchedDates.length * 2 / 3);
  const trainThrough = matchedDates[splitIndex - 1];
  const holdoutFrom = matchedDates[splitIndex];
  const factors = [20, 23, SNIPPER_FACTOR, 29, 32];
  const tilts = [0, 0.1, 0.2, 0.3];
  return factors.flatMap((factor) => tilts.map((minPremiumImbalance) => {
    const train = backtestSnipperLevels(records, undefined, { factor, minPremiumImbalance, toDate: trainThrough });
    const holdout = backtestSnipperLevels(records, undefined, { factor, minPremiumImbalance, fromDate: holdoutFrom });
    return { factor, minPremiumImbalance, trainPoints: train.netPoints, holdoutPoints: holdout.netPoints, trainTrades: train.target1 + train.target2 + train.stopped, holdoutTrades: holdout.target1 + holdout.target2 + holdout.stopped, holdoutAmbiguous: holdout.ambiguous, splitDate: holdoutFrom };
  }));
}

export function squareTradeLevels(entry: number) {
  if (!Number.isFinite(entry) || entry <= 0) return null;
  const root = Math.floor(Math.sqrt(entry));
  const exactSquare = root * root === entry;
  const lowerRoot = exactSquare ? root - 1 : root;
  const nextRoot = root + 1;
  return {
    target1: nextRoot * nextRoot,
    target2: (nextRoot + 1) * (nextRoot + 1),
    stop1: lowerRoot * lowerRoot,
    stop2: Math.max(0, lowerRoot - 1) ** 2,
  };
}

export function evaluateSquareTrail(entry: number, current: number, peak: number) {
  const levels = squareTradeLevels(entry);
  if (!levels) return null;
  const target1Reached = peak >= levels.target1;
  const target2Reached = current >= levels.target2;
  const trailingStop = target1Reached ? entry : levels.stop1;
  const stopped = !target2Reached && current <= trailingStop;
  return {
    ...levels,
    trailingStop,
    target1Reached,
    target2Reached,
    stopped,
    status: target2Reached ? 'target2' as const : stopped ? 'stopped' as const : target1Reached ? 'trailing' as const : 'active' as const,
  };
}

export function readSnipperRecords(): SnipperRecord[] {
  const seeds = SNIPPER_SEED.filter((record) => isSnipperTradingDate(record.date));
  if (typeof window === 'undefined') return seeds;
  try {
    const raw = window.localStorage.getItem(SNIPPER_STORAGE_KEY);
    if (raw === null) return seeds;
    const parsed = JSON.parse(raw) as SnipperRecord[];
    if (!Array.isArray(parsed)) return seeds;
    const stored = parsed.filter((record) => isSnipperTradingDate(record.date)).map((r) => ({ ...r, symbol: r.symbol ?? 'NIFTY50' }));
    const storedIds = new Set(stored.map((record) => record.id));
    return [...stored, ...seeds.filter((record) => !storedIds.has(record.id))];
  } catch {
    return seeds;
  }
}
