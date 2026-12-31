import { getIstMinutesFromOpen } from './indicators.ts';
import type { SymbolId } from '../types/trading.ts';

export type Leg = 'CE' | 'PE';
export type Bar = { high: number; low: number; close: number; open: number };
export type PairBar = { time: number; CE: Bar; PE: Bar; spot: Bar };
export type PairLevels = { CE: number; PE: number; strike: number };
export type PairSignal = {
  time: number; side: Leg; entry: number; stop: number; target: number;
  weak: number; priorHigh: number; spot: number;
};
export type PairPlan = PairLevels & {
  date: string; expiry: string; lot: number; symbol: SymbolId; tick: number;
};
export type PairSnapshot = {
  plan: PairPlan; bars: PairBar[]; signal?: PairSignal; message: string;
  open: boolean; account: string;
};
export type PairState = {
  armed?: { plan: PairPlan; budget: number; risk: number; message: string };
  attempt?: { signal: PairSignal; limit: number; target: number; contract: string; status: string; id?: string };
};

export function pairSignal(prev: PairBar, bar: PairBar, plan: PairPlan): PairSignal | undefined {
  if (bar.time - prev.time !== 300 || getIstMinutesFromOpen(bar.time) >= 340) return;
  for (const side of ['CE', 'PE'] as const) {
    const weak = side === 'CE' ? 'PE' : 'CE';
    const strong = bar[side];
    const spotBreak = side === 'CE'
      ? bar.spot.close > Math.max(prev.spot.high, plan.strike)
      : bar.spot.close < Math.min(prev.spot.low, plan.strike);
    if (prev[weak].close < plan[weak] || bar[weak].close >= plan[weak]
      || strong.close <= Math.max(prev[side].high, plan[side]) || !spotBreak) continue;
    const stop = Number((strong.low - plan.tick).toFixed(2));
    if (stop <= 0 || stop >= strong.close) continue;
    return {
      side, time: bar.time + 300, entry: strong.close, stop,
      target: Number((strong.close + 2 * (strong.close - stop)).toFixed(2)),
      weak: bar[weak].close, priorHigh: prev[side].high, spot: bar.spot.close,
    };
  }
}

// Use only bars already closed at the decision time. Later bars are chart context.
export function firstPairSignal(bars: PairBar[], plan: PairPlan) {
  for (let i = 1; i < bars.length; i++) {
    const signal = pairSignal(bars[i - 1], bars[i], plan);
    if (signal) return signal;
  }
}

