import type { Candle, StrategyId, StrategyParameters, StrategySignal } from '../types/trading.ts';
import { getIstDateKey, getIstMinutesFromOpen } from './indicators.ts';

export type OptionStrikeMode = 'ITM1' | 'ATM' | 'OTM1';
export type OptionDteMode = '0_1d' | '2_3d' | '4_6d';
export type OptionFilterMode = 'raw' | 'skip_midday' | 'time_stop' | 'option_pro';

export type TimeBucketId = 'opening' | 'morning' | 'midday' | 'power_hour';

export interface OptionBacktestConfig {
  strikeMode: OptionStrikeMode;
  dteMode: OptionDteMode;
  filterMode: OptionFilterMode;
  /** Assumed annual implied volatility % (e.g. India VIX ~13%) */
  ivPct: number;
  /** Time-stop in minutes when filterMode uses time-stop (default 75m) */
  timeStopMinutes: number;
  /** Flat brokerage per round-trip trade in INR */
  brokerageRs: number;
  /** Option slippage per side in option points */
  optionSlippagePts: number;
  /** Capital in INR for return % & DD % */
  capital: number;
  /** Fixed lots per trade */
  lots: number;
  /** Lot size (NIFTY=65, BANKNIFTY=30, SENSEX=20) */
  lotSize: number;
  /** Candle duration in minutes (5 or 15) */
  barMinutes: number;
  /** Move SL to breakeven at +1R */
  breakevenAtOneR: boolean;
}

export const DEFAULT_OPTION_BT_CONFIG: Omit<OptionBacktestConfig, 'lotSize' | 'barMinutes'> = {
  strikeMode: 'ITM1',
  dteMode: '2_3d',
  filterMode: 'option_pro',
  ivPct: 13.5,
  timeStopMinutes: 75,
  brokerageRs: 40,
  optionSlippagePts: 0.6,
  capital: 100000,
  lots: 1,
  breakevenAtOneR: true,
};

export interface OptionTradeRecord {
  id: string;
  strategyId: StrategyId;
  strategyName: string;
  direction: 'long' | 'short';
  optionType: 'CE' | 'PE';
  strikeMode: OptionStrikeMode;
  entryTime: number;
  exitTime: number;
  holdMinutes: number;
  timeBucket: TimeBucketId;
  spotEntry: number;
  spotExit: number;
  spotMovePts: number;
  entryOptPrice: number;
  exitOptPrice: number;
  deltaUsed: number;
  thetaPaidRs: number;
  chargesRs: number;
  grossOptPnlRs: number;
  netOptPnlRs: number;
  rMultiple: number;
  outcome: 'win' | 'loss' | 'breakeven';
  exitReason: 'target' | 'stop_loss' | 'breakeven' | 'time_stop' | 'eod_close';
  reason: string;
}

export interface TimeBucketStat {
  id: TimeBucketId;
  label: string;
  windowIst: string;
  trades: number;
  winRate: number;
  thetaPaidRs: number;
  netOptPnlRs: number;
  avgHoldMin: number;
}

export interface OptionStrategyStat {
  strategyId: StrategyId;
  name: string;
  trades: number;
  wins: number;
  losses: number;
  breakevens: number;
  winRate: number;
  profitFactor: number;
  grossOptPnlRs: number;
  thetaPaidRs: number;
  chargesRs: number;
  netOptPnlRs: number;
  avgR: number;
  maxDdRs: number;
  avgHoldMin: number;
  verdict: 'keep' | 'watch' | 'drop';
}

export interface OptionBacktestSummary {
  trades: OptionTradeRecord[];
  byStrategy: OptionStrategyStat[];
  byTimeBucket: TimeBucketStat[];
  totalTrades: number;
  wins: number;
  losses: number;
  breakevens: number;
  winRate: number;
  profitFactor: number;
  grossOptPnlRs: number;
  thetaPaidRs: number;
  chargesRs: number;
  netOptPnlRs: number;
  returnPct: number;
  expectancyRs: number;
  avgHoldMin: number;
  maxDdRs: number;
  maxDdPct: number;
  equityCurve: Array<{ time: number; equity: number; drawdownPct: number }>;
}

const STRIKE_GREEKS: Record<
  OptionStrikeMode,
  { delta: number; gammaScale: number; moneynessPct: number; intrinsicFactor: number; thetaScale: number }
> = {
  ITM1: { delta: 0.64, gammaScale: 0.88, moneynessPct: 0.0042, intrinsicFactor: 0.0042, thetaScale: 0.78 },
  ATM: { delta: 0.51, gammaScale: 1.0, moneynessPct: 0, intrinsicFactor: 0, thetaScale: 1.0 },
  OTM1: { delta: 0.36, gammaScale: 0.92, moneynessPct: -0.0042, intrinsicFactor: 0, thetaScale: 1.15 },
};

const DTE_PARAMS: Record<OptionDteMode, { dteDays: number; thetaPerDayPct: number; label: string }> = {
  '0_1d': { dteDays: 0.8, thetaPerDayPct: 0.42, label: '0–1 DTE (Expiry)' },
  '2_3d': { dteDays: 2.5, thetaPerDayPct: 0.19, label: '2–3 DTE (Mid-Week)' },
  '4_6d': { dteDays: 5.0, thetaPerDayPct: 0.11, label: '4–6 DTE (Fresh)' },
};

export const TIME_BUCKET_META: Record<TimeBucketId, { label: string; windowIst: string }> = {
  opening: { label: 'Opening Burst', windowIst: '09:15–10:30' },
  morning: { label: 'Morning Trend', windowIst: '10:30–12:00' },
  midday: { label: 'Midday Chop', windowIst: '12:00–13:45' },
  power_hour: { label: 'Power Hour', windowIst: '13:45–15:15' },
};

export function classifyTimeBucket(minutesFromOpen: number): TimeBucketId {
  if (minutesFromOpen < 75) return 'opening';       // 09:15–10:30
  if (minutesFromOpen < 165) return 'morning';      // 10:30–12:00
  if (minutesFromOpen < 270) return 'midday';       // 12:00–13:45
  return 'power_hour';                              // 13:45–15:15
}

const round2 = (n: number) => Math.round(n * 100) / 100;
const clamp = (n: number, min: number, max: number) => Math.max(min, Math.min(max, n));

/**
 * Estimates a realistic NSE weekly index option entry premium from spot, IV, DTE & strike moneyness.
 * Matches typical observed premiums (e.g. NIFTY 25,000 ATM ~₹110–145 on 2–3 DTE, ~₹195–240 ITM1).
 */
export function estimateEntryOptionPremium(
  spot: number,
  ivPct: number,
  dteMode: OptionDteMode,
  strikeMode: OptionStrikeMode
): number {
  const { dteDays } = DTE_PARAMS[dteMode];
  const g = STRIKE_GREEKS[strikeMode];
  const sigma = Math.max(0.08, ivPct / 100);
  const tYears = Math.max(0.001, dteDays / 365);
  // ATM Black-Scholes approximation: 0.3989 * S * sigma * sqrt(T)
  const atmTimeValue = 0.3989 * spot * sigma * Math.sqrt(tYears);
  const timeMult = strikeMode === 'ATM' ? 1.0 : strikeMode === 'ITM1' ? 0.78 : 0.62;
  const intrinsic = g.intrinsicFactor > 0 ? spot * g.intrinsicFactor : 0;
  return Math.max(12, round2(intrinsic + atmTimeValue * timeMult));
}

/**
 * Computes realistic option exit price given spot move + elapsed minutes (Delta + Gamma + Theta decay).
 */
function simulateOptionExitPrice(
  entryOptPrice: number,
  entrySpot: number,
  spotMovePts: number,
  holdMinutes: number,
  cfg: OptionBacktestConfig
): { exitOptPrice: number; thetaPts: number } {
  const g = STRIKE_GREEKS[cfg.strikeMode];
  const dte = DTE_PARAMS[cfg.dteMode];
  const sigma = Math.max(0.08, cfg.ivPct / 100);
  const tYears = Math.max(0.001, dte.dteDays / 365);

  // Dynamic delta with gentle gamma convexity (capped safely for intraday moves)
  const gamma = (0.3989 * g.gammaScale) / Math.max(1, entrySpot * sigma * Math.sqrt(tYears));
  const deltaContribution = g.delta * spotMovePts + 0.5 * gamma * spotMovePts * Math.abs(spotMovePts);
  const clampedDeltaMove = clamp(deltaContribution, -entryOptPrice * 0.92, entrySpot * 0.08);

  // Intraday theta decay proportional to holdMinutes / 375 trading minutes in session
  const timeValueEst =
    cfg.strikeMode === 'ITM1' ? Math.max(0, entryOptPrice - entrySpot * 0.0042) : entryOptPrice;
  const thetaPts =
    timeValueEst * dte.thetaPerDayPct * g.thetaScale * (Math.max(0, holdMinutes) / 375);

  const rawExit = entryOptPrice + clampedDeltaMove - thetaPts - cfg.optionSlippagePts;
  return {
    exitOptPrice: round2(Math.max(0.5, rawExit)),
    thetaPts: round2(thetaPts),
  };
}

/**
 * Runs an options-aware intraday backtest on real spot candles + generated signals.
 * Models Delta, Gamma, Theta decay, DTE, IV, STT/exchange/GST charges, time-of-day chop filter & time-stop.
 */
export function runOptionBacktest(
  candles: Candle[],
  signals: StrategySignal[],
  enabledStrategies: StrategyId[],
  cfg: OptionBacktestConfig,
  strategyParams?: Partial<StrategyParameters>
): OptionBacktestSummary {
  const activeSet = new Set(enabledStrategies);
  const skipMidday = cfg.filterMode === 'skip_midday' || cfg.filterMode === 'option_pro';
  const useTimeStop = cfg.filterMode === 'time_stop' || cfg.filterMode === 'option_pro';
  const useBe = cfg.breakevenAtOneR && (cfg.filterMode === 'option_pro' || Boolean(strategyParams?.breakevenAtOneR ?? true));
  const qty = Math.max(cfg.lotSize, cfg.lots * cfg.lotSize);
  const strikeInfo = STRIKE_GREEKS[cfg.strikeMode];

  const sortedSignals = signals
    .filter((s) => activeSet.has(s.strategyId))
    .sort((a, b) => a.barIndex - b.barIndex || b.quality - a.quality);

  const trades: OptionTradeRecord[] = [];
  const equityCurve: Array<{ time: number; equity: number; drawdownPct: number }> = [];
  let equity = cfg.capital;
  let peak = equity;
  let maxDdRs = 0;
  let maxDdPct = 0;
  let lastExitBar = -1;

  if (candles.length > 0) {
    equityCurve.push({ time: candles[0].time, equity, drawdownPct: 0 });
  }

  for (const sig of sortedSignals) {
    if (sig.barIndex <= lastExitBar) continue;
    if (sig.barIndex >= candles.length - 1) continue;

    const minFromOpen = getIstMinutesFromOpen(sig.time);
    const bucket = classifyTimeBucket(minFromOpen);
    if (skipMidday && bucket === 'midday') continue;

    const entrySpot = sig.entryPrice;
    const riskPts = Math.abs(entrySpot - sig.stopLoss);
    if (!Number.isFinite(riskPts) || riskPts <= 1) continue;

    const entryOptPrice = estimateEntryOptionPremium(entrySpot, cfg.ivPct, cfg.dteMode, cfg.strikeMode);
    const entryDay = getIstDateKey(sig.time);
    const maxHoldBars = useTimeStop ? Math.max(2, Math.floor(cfg.timeStopMinutes / Math.max(1, cfg.barMinutes))) : 999;

    let activeSl = sig.stopLoss;
    let beArmed = false;
    let exitIdx = candles.length - 1;
    let exitSpot = candles[exitIdx].close;
    let exitReason: OptionTradeRecord['exitReason'] = 'eod_close';
    const oneRSpot = sig.direction === 'long' ? entrySpot + riskPts : entrySpot - riskPts;

    for (let j = sig.barIndex + 1; j < candles.length; j++) {
      const bar = candles[j];
      if (getIstDateKey(bar.time) !== entryDay) {
        exitIdx = j - 1;
        exitSpot = candles[exitIdx].close;
        exitReason = 'eod_close';
        break;
      }

      if (sig.direction === 'long') {
        if (bar.low <= activeSl) {
          exitIdx = j;
          exitSpot = activeSl;
          exitReason = beArmed ? 'breakeven' : 'stop_loss';
          break;
        }
        if (bar.high >= sig.takeProfit) {
          exitIdx = j;
          exitSpot = sig.takeProfit;
          exitReason = 'target';
          break;
        }
        if (useBe && !beArmed && bar.high >= oneRSpot) {
          activeSl = entrySpot;
          beArmed = true;
        }
      } else {
        if (bar.high >= activeSl) {
          exitIdx = j;
          exitSpot = activeSl;
          exitReason = beArmed ? 'breakeven' : 'stop_loss';
          break;
        }
        if (bar.low <= sig.takeProfit) {
          exitIdx = j;
          exitSpot = sig.takeProfit;
          exitReason = 'target';
          break;
        }
        if (useBe && !beArmed && bar.low <= oneRSpot) {
          activeSl = entrySpot;
          beArmed = true;
        }
      }

      const barsHeld = j - sig.barIndex;
      if (useTimeStop && barsHeld >= maxHoldBars) {
        exitIdx = j;
        exitSpot = bar.close;
        exitReason = 'time_stop';
        break;
      }
      if (getIstMinutesFromOpen(bar.time) >= 360) {
        exitIdx = j;
        exitSpot = bar.close;
        exitReason = 'eod_close';
        break;
      }
    }

    const barsHeld = Math.max(1, exitIdx - sig.barIndex);
    const holdMinutes = barsHeld * cfg.barMinutes;
    const spotMovePts = sig.direction === 'long' ? exitSpot - entrySpot : entrySpot - exitSpot;

    // Account for entry option slippage too
    const fillEntryOpt = round2(entryOptPrice + cfg.optionSlippagePts);
    const { exitOptPrice, thetaPts } = simulateOptionExitPrice(
      fillEntryOpt,
      entrySpot,
      spotMovePts,
      holdMinutes,
      cfg
    );

    const optPts = exitOptPrice - fillEntryOpt;
    const grossOptPnlRs = round2(optPts * qty);
    const thetaPaidRs = round2(thetaPts * qty);
    // Indian option buyer statutory friction: STT (0.1% on sell) + exchange + GST + stamp ≈ 0.14% of turnover + brokerage
    const sellTurnover = exitOptPrice * qty;
    const buyTurnover = fillEntryOpt * qty;
    const statutoryFees = sellTurnover * 0.001 + (buyTurnover + sellTurnover) * 0.00055;
    const chargesRs = round2(cfg.brokerageRs + statutoryFees);
    const netOptPnlRs = round2(grossOptPnlRs - chargesRs);
    const rRiskRs = Math.max(100, riskPts * strikeInfo.delta * qty);
    const rMultiple = round2(netOptPnlRs / rRiskRs);

    const outcome: OptionTradeRecord['outcome'] =
      Math.abs(netOptPnlRs) <= chargesRs * 1.15 ? 'breakeven' : netOptPnlRs > 0 ? 'win' : 'loss';

    equity += netOptPnlRs;
    if (equity > peak) peak = equity;
    const ddRs = peak - equity;
    const ddPct = peak > 0 ? (ddRs / peak) * 100 : 0;
    if (ddRs > maxDdRs) maxDdRs = ddRs;
    if (ddPct > maxDdPct) maxDdPct = ddPct;

    equityCurve.push({
      time: candles[exitIdx].time,
      equity: round2(equity),
      drawdownPct: round2(ddPct),
    });

    trades.push({
      id: `opt-${trades.length + 1}`,
      strategyId: sig.strategyId,
      strategyName: sig.strategyName,
      direction: sig.direction,
      optionType: sig.direction === 'long' ? 'CE' : 'PE',
      strikeMode: cfg.strikeMode,
      entryTime: sig.time,
      exitTime: candles[exitIdx].time,
      holdMinutes,
      timeBucket: bucket,
      spotEntry: round2(entrySpot),
      spotExit: round2(exitSpot),
      spotMovePts: round2(spotMovePts),
      entryOptPrice: fillEntryOpt,
      exitOptPrice,
      deltaUsed: strikeInfo.delta,
      thetaPaidRs,
      chargesRs,
      grossOptPnlRs,
      netOptPnlRs,
      rMultiple,
      outcome,
      exitReason,
      reason: sig.reason,
    });

    lastExitBar = exitIdx;
  }

  const wins = trades.filter((t) => t.outcome === 'win');
  const losses = trades.filter((t) => t.outcome === 'loss');
  const breakevens = trades.filter((t) => t.outcome === 'breakeven');
  const grossWin = wins.reduce((s, t) => s + t.netOptPnlRs, 0);
  const grossLossAbs = Math.abs(losses.reduce((s, t) => s + t.netOptPnlRs, 0));
  const netOptPnlRs = round2(trades.reduce((s, t) => s + t.netOptPnlRs, 0));
  const grossOptPnlRs = round2(trades.reduce((s, t) => s + t.grossOptPnlRs, 0));
  const thetaPaidRs = round2(trades.reduce((s, t) => s + t.thetaPaidRs, 0));
  const chargesRs = round2(trades.reduce((s, t) => s + t.chargesRs, 0));
  const decisive = wins.length + losses.length;
  const winRate = decisive > 0 ? round2((wins.length / decisive) * 100) : 0;
  const profitFactor = grossLossAbs > 0 ? round2(grossWin / grossLossAbs) : grossWin > 0 ? 9.99 : 0;
  const avgHoldMin =
    trades.length > 0 ? Math.round(trades.reduce((s, t) => s + t.holdMinutes, 0) / trades.length) : 0;

  // Per-strategy stats
  const stratIds = Array.from(new Set(enabledStrategies));
  const byStrategy: OptionStrategyStat[] = stratIds.map((sid) => {
    const sub = trades.filter((t) => t.strategyId === sid);
    const sw = sub.filter((t) => t.outcome === 'win');
    const sl = sub.filter((t) => t.outcome === 'loss');
    const sb = sub.filter((t) => t.outcome === 'breakeven');
    const gWin = sw.reduce((s, t) => s + t.netOptPnlRs, 0);
    const gLoss = Math.abs(sl.reduce((s, t) => s + t.netOptPnlRs, 0));
    const sNet = round2(sub.reduce((s, t) => s + t.netOptPnlRs, 0));
    const sGross = round2(sub.reduce((s, t) => s + t.grossOptPnlRs, 0));
    const sTheta = round2(sub.reduce((s, t) => s + t.thetaPaidRs, 0));
    const sCharges = round2(sub.reduce((s, t) => s + t.chargesRs, 0));
    const sDec = sw.length + sl.length;
    const sWr = sDec > 0 ? round2((sw.length / sDec) * 100) : 0;
    const sPf = gLoss > 0 ? round2(gWin / gLoss) : gWin > 0 ? 9.99 : 0;
    const sAvgR = sub.length > 0 ? round2(sub.reduce((s, t) => s + t.rMultiple, 0) / sub.length) : 0;
    const sHold = sub.length > 0 ? Math.round(sub.reduce((s, t) => s + t.holdMinutes, 0) / sub.length) : 0;
    let sEq = 0;
    let sPeak = 0;
    let sDd = 0;
    for (const t of sub) {
      sEq += t.netOptPnlRs;
      if (sEq > sPeak) sPeak = sEq;
      sDd = Math.max(sDd, sPeak - sEq);
    }
    const verdict: OptionStrategyStat['verdict'] =
      sub.length >= 3 && sNet > 0 && sPf >= 1.15
        ? 'keep'
        : sub.length >= 3 && sNet < 0
        ? 'drop'
        : 'watch';
    return {
      strategyId: sid,
      name: sub[0]?.strategyName ?? sid,
      trades: sub.length,
      wins: sw.length,
      losses: sl.length,
      breakevens: sb.length,
      winRate: sWr,
      profitFactor: sPf,
      grossOptPnlRs: sGross,
      thetaPaidRs: sTheta,
      chargesRs: sCharges,
      netOptPnlRs: sNet,
      avgR: sAvgR,
      maxDdRs: round2(sDd),
      avgHoldMin: sHold,
      verdict,
    };
  });

  // Per-time-bucket stats
  const bucketOrder: TimeBucketId[] = ['opening', 'morning', 'midday', 'power_hour'];
  const byTimeBucket: TimeBucketStat[] = bucketOrder.map((bid) => {
    const sub = trades.filter((t) => t.timeBucket === bid);
    const sw = sub.filter((t) => t.outcome === 'win');
    const sl = sub.filter((t) => t.outcome === 'loss');
    const dec = sw.length + sl.length;
    return {
      id: bid,
      label: TIME_BUCKET_META[bid].label,
      windowIst: TIME_BUCKET_META[bid].windowIst,
      trades: sub.length,
      winRate: dec > 0 ? Math.round((sw.length / dec) * 100) : 0,
      thetaPaidRs: round2(sub.reduce((s, t) => s + t.thetaPaidRs, 0)),
      netOptPnlRs: round2(sub.reduce((s, t) => s + t.netOptPnlRs, 0)),
      avgHoldMin: sub.length > 0 ? Math.round(sub.reduce((s, t) => s + t.holdMinutes, 0) / sub.length) : 0,
    };
  });

  return {
    trades,
    byStrategy,
    byTimeBucket,
    totalTrades: trades.length,
    wins: wins.length,
    losses: losses.length,
    breakevens: breakevens.length,
    winRate,
    profitFactor,
    grossOptPnlRs,
    thetaPaidRs,
    chargesRs,
    netOptPnlRs,
    returnPct: cfg.capital > 0 ? round2((netOptPnlRs / cfg.capital) * 100) : 0,
    expectancyRs: trades.length > 0 ? round2(netOptPnlRs / trades.length) : 0,
    avgHoldMin,
    maxDdRs: round2(maxDdRs),
    maxDdPct: round2(maxDdPct),
    equityCurve,
  };
}

export const OPTION_DTE_LABELS: Record<OptionDteMode, string> = {
  '0_1d': DTE_PARAMS['0_1d'].label,
  '2_3d': DTE_PARAMS['2_3d'].label,
  '4_6d': DTE_PARAMS['4_6d'].label,
};

export const OPTION_STRIKE_LABELS: Record<OptionStrikeMode, { label: string; delta: string; note: string }> = {
  ITM1: { label: '1-Strike ITM', delta: '0.64Δ', note: 'Best theta shield · cleaner R:R' },
  ATM: { label: 'ATM Strike', delta: '0.51Δ', note: 'Top liquidity · balanced gamma' },
  OTM1: { label: '1-Strike OTM', delta: '0.36Δ', note: 'Cheaper lot · heavy theta bleed' },
};

export const OPTION_FILTER_LABELS: Record<OptionFilterMode, { label: string; note: string }> = {
  raw: { label: 'All Hours (Raw)', note: 'Baseline, includes midday theta chop' },
  skip_midday: { label: 'Skip Midday Chop', note: 'Blocks new entries 12:00–13:45 IST' },
  time_stop: { label: 'Time-Stop (75m)', note: 'Exits stagnant options before theta eats edge' },
  option_pro: { label: 'Option Pro Combo', note: 'Skip midday + 75m time-stop + BE at +1R' },
};
