import type {
  ActionableOptionSignal,
  Candle,
  CandlePatternHit,
  CandleTrapHit,
  OptionChainSnapshot,
  OptionLeg,
  OptionStrikeRow,
  SymbolId,
} from '../types/trading.ts';
import { SYMBOL_CATALOG } from '../types/trading.ts';

const RISK_FREE_RATE = 0.068; // Realistic Indian 91-day T-bill yield proxy

function normPdf(x: number): number {
  return Math.exp(-0.5 * x * x) / Math.sqrt(2 * Math.PI);
}

/** Abramowitz-Stegun cumulative normal approximation */
function normCdf(x: number): number {
  const t = 1 / (1 + 0.2316419 * Math.abs(x));
  const d = 0.3989423 * Math.exp((-x * x) / 2);
  const prob =
    d *
    t *
    (0.3193815 + t * (-0.3565638 + t * (1.781478 + t * (-1.821256 + t * 1.330274))));
  return x > 0 ? 1 - prob : prob;
}

export function blackScholesPrice(
  spot: number,
  strike: number,
  timeYears: number,
  sigma: number,
  type: 'CE' | 'PE'
): { price: number; delta: number; gamma: number; theta: number; intrinsic: number } {
  const t = Math.max(timeYears, 1 / (365 * 24));
  const sqrtT = Math.sqrt(t);
  const d1 =
    (Math.log(Math.max(spot, 1) / Math.max(strike, 1)) +
      (RISK_FREE_RATE + 0.5 * sigma * sigma) * t) /
    (sigma * sqrtT);
  const d2 = d1 - sigma * sqrtT;
  const discount = Math.exp(-RISK_FREE_RATE * t);

  const intrinsic =
    type === 'CE' ? Math.max(0, spot - strike) : Math.max(0, strike - spot);

  if (type === 'CE') {
    const price = spot * normCdf(d1) - strike * discount * normCdf(d2);
    const delta = normCdf(d1);
    const gamma = normPdf(d1) / (spot * sigma * sqrtT);
    const theta =
      (-(spot * normPdf(d1) * sigma) / (2 * sqrtT) -
        RISK_FREE_RATE * strike * discount * normCdf(d2)) /
      365;
    return {
      price: Math.max(0.5, Number(price.toFixed(2))),
      delta: Number(delta.toFixed(3)),
      gamma: Number(gamma.toFixed(5)),
      theta: Number(theta.toFixed(2)),
      intrinsic: Number(intrinsic.toFixed(2)),
    };
  }

  const price = strike * discount * normCdf(-d2) - spot * normCdf(-d1);
  const delta = normCdf(d1) - 1;
  const gamma = normPdf(d1) / (spot * sigma * sqrtT);
  const theta =
    (-(spot * normPdf(d1) * sigma) / (2 * sqrtT) +
      RISK_FREE_RATE * strike * discount * normCdf(-d2)) /
    365;
  return {
    price: Math.max(0.5, Number(price.toFixed(2))),
    delta: Number(delta.toFixed(3)),
    gamma: Number(gamma.toFixed(5)),
    theta: Number(theta.toFixed(2)),
    intrinsic: Number(intrinsic.toFixed(2)),
  };
}

export interface ExpiryChoice {
  date: string; // YYYY-MM-DD
  label: string;
  daysToExpiry: number;
}

export function getUpcomingExpiries(): ExpiryChoice[] {
  const now = new Date();
  const choices: ExpiryChoice[] = [];
  const months = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

  // NSE Tuesday expiry cycle (matches Dec 29, Jan 05, Jan 12, etc.)
  const cursor = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate()));
  while (choices.length < 3) {
    if (cursor.getUTCDay() === 2) {
      const diffMs = cursor.getTime() - Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate());
      const dte = Math.max(1, Math.round(diffMs / (1000 * 60 * 60 * 24)));
      const y = cursor.getUTCFullYear();
      const m = String(cursor.getUTCMonth() + 1).padStart(2, '0');
      const d = String(cursor.getUTCDate()).padStart(2, '0');
      choices.push({
        date: `${y}-${m}-${d}`,
        label: `${d} ${months[cursor.getUTCMonth()]}`,
        daysToExpiry: dte,
      });
    }
    cursor.setUTCDate(cursor.getUTCDate() + 1);
  }
  return choices;
}

function hashSeed(input: number): number {
  const x = Math.sin(input * 12.9898) * 43758.5453;
  return x - Math.floor(x);
}

/**
 * Generates a realistic Black-Scholes Option Chain anchored to the live spot price,
 * with NIFTY-characteristic put-skew IV smile, round-strike OI clustering, PCR, and Max Pain.
 */
export function buildOptionChain(
  symbol: SymbolId,
  spotPrice: number,
  expiry: ExpiryChoice,
  source: 'upstox_live' | 'modelled_from_spot' = 'modelled_from_spot',
  prevSpotPrice?: number
): OptionChainSnapshot {
  const meta = SYMBOL_CATALOG[symbol];
  const step = meta.strikeStep;
  const atmStrike = Math.round(spotPrice / step) * step;
  const timeYears = Math.max(expiry.daysToExpiry, 1) / 365;
  const prevTimeYears = Math.max(expiry.daysToExpiry + 1, 2) / 365;
  const refSpot = prevSpotPrice && prevSpotPrice > 0 ? prevSpotPrice : spotPrice * 1.005;
  const baseIv = symbol === 'BANKNIFTY' ? 0.155 : symbol === 'SENSEX' ? 0.138 : 0.132;

  const rows: OptionStrikeRow[] = [];
  let totalCallOi = 0;
  let totalPutOi = 0;

  for (let offset = -7; offset <= 7; offset++) {
    const strike = atmStrike + offset * step;
    const moneyness = (strike - spotPrice) / spotPrice;

    const callIv = Math.max(0.09, baseIv + Math.abs(moneyness) * 0.75 + (moneyness > 0 ? 0.008 : 0));
    const putIv = Math.max(0.095, baseIv + Math.abs(moneyness) * 0.95 + (moneyness < 0 ? 0.022 : 0));

    const ceBs = blackScholesPrice(spotPrice, strike, timeYears, callIv, 'CE');
    const peBs = blackScholesPrice(spotPrice, strike, timeYears, putIv, 'PE');
    const prevCe = blackScholesPrice(refSpot, strike, prevTimeYears, callIv, 'CE').price;
    const prevPe = blackScholesPrice(refSpot, strike, prevTimeYears, putIv, 'PE').price;

    const roundBoost = strike % (step * 10) === 0 ? 1.85 : strike % (step * 5) === 0 ? 1.35 : 1.0;
    const distFactor = Math.exp(-Math.pow(offset / 4.2, 2));
    const callBias = offset >= 0 ? 1.28 : 0.62;
    const putBias = offset <= 0 ? 1.34 : 0.58;

    const callOi = Math.round(
      (185000 + hashSeed(strike + 17) * 95000) * distFactor * roundBoost * callBias
    );
    const putOi = Math.round(
      (192000 + hashSeed(strike + 43) * 95000) * distFactor * roundBoost * putBias
    );

    const callChgOi = Math.round((hashSeed(strike + 7) - 0.35) * callOi * 0.24);
    const putChgOi = Math.round((hashSeed(strike + 19) - 0.32) * putOi * 0.26);

    const ce: OptionLeg = {
      ltp: ceBs.price,
      changePct: prevCe > 0 ? Number((((ceBs.price - prevCe) / prevCe) * 100).toFixed(2)) : 0,
      iv: Number((callIv * 100).toFixed(1)),
      delta: ceBs.delta,
      gamma: ceBs.gamma,
      theta: ceBs.theta,
      oi: callOi,
      chgOi: callChgOi,
      volume: Math.round(callOi * (0.45 + hashSeed(strike + 3) * 0.6)),
      intrinsic: ceBs.intrinsic,
      timeValue: Number(Math.max(0, ceBs.price - ceBs.intrinsic).toFixed(2)),
    };

    const pe: OptionLeg = {
      ltp: peBs.price,
      changePct: prevPe > 0 ? Number((((peBs.price - prevPe) / prevPe) * 100).toFixed(2)) : 0,
      iv: Number((putIv * 100).toFixed(1)),
      delta: peBs.delta,
      gamma: peBs.gamma,
      theta: peBs.theta,
      oi: putOi,
      chgOi: putChgOi,
      volume: Math.round(putOi * (0.45 + hashSeed(strike + 9) * 0.6)),
      intrinsic: peBs.intrinsic,
      timeValue: Number(Math.max(0, peBs.price - peBs.intrinsic).toFixed(2)),
    };

    totalCallOi += ce.oi;
    totalPutOi += pe.oi;

    rows.push({
      strike,
      isAtm: strike === atmStrike,
      ce,
      pe,
    });
  }

  // Exact Max Pain strike minimizing total option payout across listed strikes
  let maxPain = atmStrike;
  let minPayout = Infinity;
  for (const candidate of rows) {
    let payout = 0;
    for (const r of rows) {
      if (candidate.strike > r.strike) {
        payout += (candidate.strike - r.strike) * r.ce.oi;
      }
      if (candidate.strike < r.strike) {
        payout += (r.strike - candidate.strike) * r.pe.oi;
      }
    }
    if (payout < minPayout) {
      minPayout = payout;
      maxPain = candidate.strike;
    }
  }

  const pcr = totalCallOi > 0 ? Number((totalPutOi / totalCallOi).toFixed(2)) : 1;
  const atmRow = rows.find((r) => r.isAtm);
  const atmIv = atmRow ? Number(((atmRow.ce.iv + atmRow.pe.iv) / 2).toFixed(1)) : Number((baseIv * 100).toFixed(1));

  return {
    symbol,
    spotPrice: Number(spotPrice.toFixed(2)),
    atmStrike,
    strikeStep: step,
    expiryDate: expiry.date,
    expiryLabel: expiry.label,
    daysToExpiry: expiry.daysToExpiry,
    pcr,
    maxPain,
    totalCallOi,
    totalPutOi,
    atmIv,
    source,
    rows,
  };
}

/**
 * Generates historically consistent OHLCV option premium candles for a specific
 * strike (CE or PE) directly from the underlying live spot candle history.
 */
export function buildOptionCandlesFromSpot(
  spotCandles: Candle[],
  strike: number,
  optionType: 'CE' | 'PE',
  baseIvPct: number,
  daysToExpiry: number
): Candle[] {
  if (spotCandles.length === 0) return [];
  const sigma = Math.max(0.08, baseIvPct / 100);
  const totalBars = spotCandles.length;

  return spotCandles.map((bar, idx) => {
    const progress = totalBars > 1 ? idx / (totalBars - 1) : 1;
    // Slight time decay moving across historical window toward current DTE
    const barDte = daysToExpiry + (1 - progress) * Math.min(10, Math.max(3, totalBars / 45));
    const tYears = barDte / 365;

    const pOpen = blackScholesPrice(bar.open, strike, tYears, sigma, optionType).price;
    const pClose = blackScholesPrice(bar.close, strike, tYears, sigma, optionType).price;
    const pHighSpot = blackScholesPrice(bar.high, strike, tYears, sigma, optionType).price;
    const pLowSpot = blackScholesPrice(bar.low, strike, tYears, sigma, optionType).price;

    const high = Math.max(pOpen, pClose, pHighSpot, pLowSpot);
    const low = Math.max(0.5, Math.min(pOpen, pClose, pHighSpot, pLowSpot));

    // Scale volume realistically relative to delta magnitude
    const delta = Math.abs(blackScholesPrice(bar.close, strike, tYears, sigma, optionType).delta);
    const optVol = Math.max(25, Math.round((bar.volume * (0.35 + delta * 1.15)) / 40));

    return {
      time: bar.time,
      open: Number(pOpen.toFixed(2)),
      high: Number(high.toFixed(2)),
      low: Number(low.toFixed(2)),
      close: Number(pClose.toFixed(2)),
      volume: optVol,
      volumeEstimated: true,
    };
  });
}

/**
 * Detects high-conviction candlestick reversal patterns including Morning Star,
 * Evening Star, Engulfing, Hammer / Pin Bar, Shooting Star, Inside Bar, and Doji.
 */
export function detectCandlePatterns(candles: Candle[]): CandlePatternHit[] {
  const hits: CandlePatternHit[] = [];

  for (let i = 1; i < candles.length; i++) {
    const prev = candles[i - 1];
    const curr = candles[i];

    const body = Math.abs(curr.close - curr.open);
    const range = Math.max(curr.high - curr.low, 0.01);
    const upperWick = curr.high - Math.max(curr.open, curr.close);
    const lowerWick = Math.min(curr.open, curr.close) - curr.low;

    const prevBody = Math.abs(prev.close - prev.open);
    const prevRange = Math.max(prev.high - prev.low, 0.01);
    const isBull = curr.close > curr.open;
    const isBear = curr.close < curr.open;
    const prevBull = prev.close > prev.open;
    const prevBear = prev.close < prev.open;

    // 0a. Morning Star (3-candle bullish reversal)
    if (i >= 2) {
      const c1 = candles[i - 2];
      const c1Body = Math.abs(c1.close - c1.open);
      const c1Range = Math.max(c1.high - c1.low, 0.01);
      const c1Bear = c1.close < c1.open && c1Body / c1Range > 0.45;
      const c2Small = prevBody / prevRange < 0.38;
      const c1Mid = (c1.open + c1.close) / 2;
      if (c1Bear && c2Small && isBull && curr.close > c1Mid && body / range > 0.45) {
        hits.push({
          id: `pat-ms-${i}`,
          barIndex: i,
          time: curr.time,
          pattern: 'Morning Star',
          shortTag: 'M-STR',
          bias: 'bullish',
          price: curr.close,
          description: '3-candle bullish reversal after selling pressure — strong CE setup.',
        });
        continue;
      }

      // 0b. Evening Star (3-candle bearish reversal)
      const c1Bull = c1.close > c1.open && c1Body / c1Range > 0.45;
      if (c1Bull && c2Small && isBear && curr.close < c1Mid && body / range > 0.45) {
        hits.push({
          id: `pat-es-${i}`,
          barIndex: i,
          time: curr.time,
          pattern: 'Evening Star',
          shortTag: 'E-STR',
          bias: 'bearish',
          price: curr.close,
          description: '3-candle bearish reversal after rally — strong PE setup.',
        });
        continue;
      }
    }

    // 1. Bullish Engulfing
    if (
      prevBear &&
      isBull &&
      curr.open <= prev.close &&
      curr.close >= prev.open &&
      body > prevBody * 1.1 &&
      body / range > 0.52
    ) {
      hits.push({
        id: `pat-be-${i}`,
        barIndex: i,
        time: curr.time,
        pattern: 'Bullish Engulfing',
        shortTag: 'ENG+',
        bias: 'bullish',
        price: curr.close,
        description: 'Green candle engulfed prior red candle — demand takeover (CE).',
      });
      continue;
    }

    // 2. Bearish Engulfing
    if (
      prevBull &&
      isBear &&
      curr.open >= prev.close &&
      curr.close <= prev.open &&
      body > prevBody * 1.1 &&
      body / range > 0.52
    ) {
      hits.push({
        id: `pat-se-${i}`,
        barIndex: i,
        time: curr.time,
        pattern: 'Bearish Engulfing',
        shortTag: 'ENG-',
        bias: 'bearish',
        price: curr.close,
        description: 'Red candle engulfed prior green candle — supply takeover (PE).',
      });
      continue;
    }

    // 3. Hammer / Pin Bar (bullish rejection wick)
    if (lowerWick >= body * 2.0 && lowerWick / range >= 0.56 && upperWick <= range * 0.22) {
      hits.push({
        id: `pat-hm-${i}`,
        barIndex: i,
        time: curr.time,
        pattern: 'Hammer / Pin Bar',
        shortTag: 'HMR',
        bias: 'bullish',
        price: curr.close,
        description: 'Long lower rejection wick absorbed selling near bar lows (CE).',
      });
      continue;
    }

    // 4. Shooting Star (bearish rejection wick)
    if (upperWick >= body * 2.0 && upperWick / range >= 0.56 && lowerWick <= range * 0.22) {
      hits.push({
        id: `pat-ss-${i}`,
        barIndex: i,
        time: curr.time,
        pattern: 'Shooting Star',
        shortTag: 'S-STR',
        bias: 'bearish',
        price: curr.close,
        description: 'Long upper rejection wick rejected higher prices (PE).',
      });
      continue;
    }

    // 5. Inside Bar (breakout coil)
    if (curr.high < prev.high && curr.low > prev.low && range < prevRange * 0.78) {
      hits.push({
        id: `pat-ib-${i}`,
        barIndex: i,
        time: curr.time,
        pattern: 'Inside Bar',
        shortTag: 'IB',
        bias: 'neutral',
        price: curr.close,
        description: 'Tight coil inside prior bar high–low; wait for breakout direction.',
      });
      continue;
    }

    // 6. Doji (indecision)
    if (body / range <= 0.1 && range > 0) {
      hits.push({
        id: `pat-dj-${i}`,
        barIndex: i,
        time: curr.time,
        pattern: 'Doji',
        shortTag: 'DOJ',
        bias: 'neutral',
        price: curr.close,
        description: 'Open and close nearly equal signaling temporary balance.',
      });
    }
  }

  return hits;
}

/**
 * Detects liquidity fakeouts / traps from candle price action:
 * - Bull Trap (B-TRAP): wick breaks above prior swing high then closes back below with rejection wick.
 * - Bear Trap (S-TRAP): wick breaks below prior swing low then closes back above with rejection wick.
 */
export function detectCandleTraps(candles: Candle[], lookback = 12): CandleTrapHit[] {
  const traps: CandleTrapHit[] = [];
  if (candles.length < lookback + 2) return traps;

  let lastBullTrapIdx = -10;
  let lastBearTrapIdx = -10;

  for (let i = lookback; i < candles.length; i++) {
    const curr = candles[i];
    const range = curr.high - curr.low;
    if (range <= 0) continue;

    let priorHigh = -Infinity;
    let priorLow = Infinity;
    for (let j = i - lookback; j < i; j++) {
      if (candles[j].high > priorHigh) priorHigh = candles[j].high;
      if (candles[j].low < priorLow) priorLow = candles[j].low;
    }

    const upperWick = curr.high - Math.max(curr.open, curr.close);
    const lowerWick = Math.min(curr.open, curr.close) - curr.low;

    // Bull Trap: breaks above prior swing high, closes back below, clear upper rejection wick
    if (
      i - lastBullTrapIdx >= 4 &&
      curr.high > priorHigh &&
      curr.close < priorHigh &&
      upperWick / range >= 0.34
    ) {
      lastBullTrapIdx = i;
      traps.push({
        id: `trap-bull-${i}`,
        barIndex: i,
        time: curr.time,
        type: 'bull_trap',
        shortTag: 'B-TRAP',
        level: Number(priorHigh.toFixed(2)),
        price: Number(curr.high.toFixed(2)),
        description: `Bull trap above ${priorHigh.toFixed(1)} — breakout failed and closed back inside range (PE caution).`,
      });
      continue;
    }

    // Bear Trap: breaks below prior swing low, closes back above, clear lower rejection wick
    if (
      i - lastBearTrapIdx >= 4 &&
      curr.low < priorLow &&
      curr.close > priorLow &&
      lowerWick / range >= 0.34
    ) {
      lastBearTrapIdx = i;
      traps.push({
        id: `trap-bear-${i}`,
        barIndex: i,
        time: curr.time,
        type: 'bear_trap',
        shortTag: 'S-TRAP',
        level: Number(priorLow.toFixed(2)),
        price: Number(curr.low.toFixed(2)),
        description: `Bear trap below ${priorLow.toFixed(1)} — breakdown swept stops and closed back above support (CE watch).`,
      });
    }
  }

  return traps;
}

/**
 * Converts high-conviction spot candlestick reversals (Morning Star, Evening Star,
 * Hammer, Shooting Star, Engulfing) directly into actionable CE/PE option trade plans
 * using the live Upstox chain's Delta, LTP, and exchange lot size.
 */
export function buildActionableOptionSignals(
  spotCandles: Candle[],
  chain: OptionChainSnapshot,
  lotSize: number
): ActionableOptionSignal[] {
  if (spotCandles.length < 5 || chain.rows.length === 0) return [];
  const patterns = detectCandlePatterns(spotCandles).filter((p) => p.bias !== 'neutral');
  if (patterns.length === 0) return [];

  const atmRow = chain.rows.find((r) => r.isAtm) ?? chain.rows[Math.floor(chain.rows.length / 2)];
  const rows = [...patterns].reverse().slice(0, 12);

  return rows.map((pat) => {
    const bar = spotCandles[pat.barIndex] ?? spotCandles[spotCandles.length - 1];
    const barRange = Math.max(bar.high - bar.low, chain.spotPrice * 0.0008);
    const isBull = pat.bias === 'bullish';
    const optionType: 'CE' | 'PE' = isBull ? 'CE' : 'PE';
    const leg = isBull ? atmRow.ce : atmRow.pe;
    const absDelta = Math.max(0.3, Math.min(0.75, Math.abs(leg.delta) || 0.5));

    // Spot stop below hammer/morning-star low (for CE) or above shooting-star/evening-star high (for PE)
    const pad = Math.max(barRange * 0.25, chain.spotPrice * 0.0004);
    const spotSl = isBull ? bar.low - pad : bar.high + pad;
    const spotRisk = Math.max(barRange * 0.65, Math.abs(bar.close - spotSl));

    // Estimate delta-adjusted option premium risk/reward anchored to live LTP
    const entry = Math.max(1, leg.ltp);
    const optRisk = Math.max(4, Math.min(entry * 0.35, spotRisk * absDelta));
    const sl = Number(Math.max(0.5, entry - optRisk).toFixed(2));
    const target1 = Number((entry + optRisk * 1.5).toFixed(2));
    const target2 = Number((entry + optRisk * 2.5).toFixed(2));
    const rrRatio = optRisk > 0 ? Number(((target1 - entry) / optRisk).toFixed(1)) : 1.5;

    const isHighConv =
      pat.pattern === 'Morning Star' ||
      pat.pattern === 'Evening Star' ||
      pat.pattern === 'Bullish Engulfing' ||
      pat.pattern === 'Bearish Engulfing';

    return {
      id: `act-${pat.id}`,
      time: pat.time,
      barIndex: pat.barIndex,
      pattern: pat.pattern,
      shortTag: pat.shortTag,
      optionType,
      strike: atmRow.strike,
      instrumentKey: leg.instrumentKey,
      delta: Number((leg.delta || (isBull ? 0.5 : -0.5)).toFixed(2)),
      spotEntry: Number(bar.close.toFixed(2)),
      spotSl: Number(spotSl.toFixed(2)),
      optionEntry: Number(entry.toFixed(2)),
      optionSl: sl,
      optionTarget1: target1,
      optionTarget2: target2,
      rrRatio,
      lotSize,
      riskRsPerLot: Math.round((entry - sl) * lotSize),
      confidence: isHighConv ? 'High' : 'Medium',
      note: pat.description,
    };
  });
}

// Keep unused imports referenced cleanly
void (null as unknown as OptionLeg | OptionStrikeRow | SymbolId | typeof SYMBOL_CATALOG);
