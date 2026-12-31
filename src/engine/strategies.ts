import type {
  Candle,
  DailyLevel,
  FairValueGap,
  OrderBlock,
  StrategyId,
  StrategyParameters,
  StrategySignal,
  TimeframeId,
  VolumeProfileBin,
  VolumeProfileData,
} from '../types/trading.ts';
import {
  computeATR,
  computeEMA,
  computeLastNDaysLevels,
  computeSessionVWAP,
  computeSMA,
  getIstDateKey,
  getIstMinutesFromOpen,
} from './indicators.ts';

export interface StrategyAnalysisOutput {
  dailyLevels: DailyLevel[];
  volumeProfile: VolumeProfileData;
  orderBlocks: OrderBlock[];
  fairValueGaps: FairValueGap[];
  signals: StrategySignal[];
  ema20: Array<number | null>;
  ema50: Array<number | null>;
  vwap: number[];
  atr14: Array<number | null>;
}

/**
 * Computes price-binned Volume Profile (VPVR) for reference structure on the chart.
 */
export function computeVolumeProfile(
  candles: Candle[],
  numBins = 36,
  valueAreaPct = 70
): VolumeProfileData {
  if (candles.length === 0) {
    return {
      bins: [],
      poc: 0,
      vah: 0,
      val: 0,
      totalVolume: 0,
      maxBinVolume: 0,
      highVolumeNodes: [],
      lowVolumeNodes: [],
      priceMin: 0,
      priceMax: 0,
    };
  }

  let priceMin = Infinity;
  let priceMax = -Infinity;
  for (const c of candles) {
    if (c.low < priceMin) priceMin = c.low;
    if (c.high > priceMax) priceMax = c.high;
  }

  if (priceMax <= priceMin) priceMax = priceMin + 10;

  const binCount = Math.max(12, Math.min(80, Math.round(numBins)));
  const step = (priceMax - priceMin) / binCount;

  const bins: VolumeProfileBin[] = Array.from({ length: binCount }, (_, idx) => {
    const pLow = priceMin + idx * step;
    const pHigh = pLow + step;
    return {
      priceLow: Number(pLow.toFixed(2)),
      priceHigh: Number(pHigh.toFixed(2)),
      priceMid: Number(((pLow + pHigh) / 2).toFixed(2)),
      volume: 0,
      buyVolume: 0,
      sellVolume: 0,
      isValueArea: false,
      isPoc: false,
    };
  });

  for (const c of candles) {
    const vol = Math.max(c.volume, 1);
    const range = Math.max(c.high - c.low, step * 0.1);
    const isBullish = c.close >= c.open;
    const startIdx = Math.max(0, Math.min(binCount - 1, Math.floor((c.low - priceMin) / step)));
    const endIdx = Math.max(0, Math.min(binCount - 1, Math.floor((c.high - priceMin) / step)));
    const touchedCount = endIdx - startIdx + 1;

    for (let b = startIdx; b <= endIdx; b++) {
      const overlapLow = Math.max(c.low, bins[b].priceLow);
      const overlapHigh = Math.min(c.high, bins[b].priceHigh);
      const fraction =
        touchedCount === 1 ? 1 : Math.max(0, (overlapHigh - overlapLow) / range);
      const slice = vol * fraction;
      bins[b].volume += slice;
      const buyRatio = isBullish ? 0.62 : 0.38;
      bins[b].buyVolume += slice * buyRatio;
      bins[b].sellVolume += slice * (1 - buyRatio);
    }
  }

  let totalVolume = 0;
  let pocIdx = 0;
  let maxBinVolume = 0;
  for (let i = 0; i < bins.length; i++) {
    bins[i].volume = Math.round(bins[i].volume);
    bins[i].buyVolume = Math.round(bins[i].buyVolume);
    bins[i].sellVolume = Math.round(bins[i].sellVolume);
    totalVolume += bins[i].volume;
    if (bins[i].volume > maxBinVolume) {
      maxBinVolume = bins[i].volume;
      pocIdx = i;
    }
  }

  bins[pocIdx].isPoc = true;
  bins[pocIdx].isValueArea = true;

  const targetVol = totalVolume * (Math.max(50, Math.min(90, valueAreaPct)) / 100);
  let captured = bins[pocIdx].volume;
  let lowIdx = pocIdx;
  let highIdx = pocIdx;

  while (captured < targetVol && (lowIdx > 0 || highIdx < binCount - 1)) {
    const downVol = lowIdx > 0 ? bins[lowIdx - 1].volume : -1;
    const upVol = highIdx < binCount - 1 ? bins[highIdx + 1].volume : -1;
    if (upVol >= downVol && highIdx < binCount - 1) {
      highIdx++;
      bins[highIdx].isValueArea = true;
      captured += bins[highIdx].volume;
    } else if (lowIdx > 0) {
      lowIdx--;
      bins[lowIdx].isValueArea = true;
      captured += bins[lowIdx].volume;
    } else {
      break;
    }
  }

  const highVolumeNodes: number[] = [];
  const lowVolumeNodes: number[] = [];
  for (let i = 1; i < binCount - 1; i++) {
    const v = bins[i].volume;
    if (v > bins[i - 1].volume && v > bins[i + 1].volume && v >= maxBinVolume * 0.65) {
      highVolumeNodes.push(bins[i].priceMid);
    } else if (v < bins[i - 1].volume && v < bins[i + 1].volume && v <= maxBinVolume * 0.32) {
      lowVolumeNodes.push(bins[i].priceMid);
    }
  }

  return {
    bins,
    poc: bins[pocIdx].priceMid,
    vah: bins[highIdx].priceHigh,
    val: bins[lowIdx].priceLow,
    totalVolume,
    maxBinVolume,
    highVolumeNodes: highVolumeNodes.slice(0, 4),
    lowVolumeNodes: lowVolumeNodes.slice(0, 4),
    priceMin: Number(priceMin.toFixed(2)),
    priceMax: Number(priceMax.toFixed(2)),
  };
}

export function detectFairValueGaps(
  candles: Candle[],
  atr14: Array<number | null>,
  minAtrRatio = 0.25
): FairValueGap[] {
  const gaps: FairValueGap[] = [];
  for (let i = 2; i < candles.length; i++) {
    const c1 = candles[i - 2];
    const c3 = candles[i];
    const atr = atr14[i] ?? Math.max(c3.high - c3.low, 15);
    const minGap = atr * minAtrRatio;

    if (c3.low - c1.high > minGap) {
      let filled = false;
      let filledTime: number | undefined;
      for (let j = i + 1; j < candles.length; j++) {
        if (candles[j].low <= c1.high) {
          filled = true;
          filledTime = candles[j].time;
          break;
        }
      }
      gaps.push({
        id: `fvg-b-${i}`,
        type: 'bullish',
        startTime: candles[i - 1].time,
        startIndex: i - 1,
        top: Number(c3.low.toFixed(2)),
        bottom: Number(c1.high.toFixed(2)),
        filled,
        filledTime,
      });
    }

    if (c1.low - c3.high > minGap) {
      let filled = false;
      let filledTime: number | undefined;
      for (let j = i + 1; j < candles.length; j++) {
        if (candles[j].high >= c1.low) {
          filled = true;
          filledTime = candles[j].time;
          break;
        }
      }
      gaps.push({
        id: `fvg-s-${i}`,
        type: 'bearish',
        startTime: candles[i - 1].time,
        startIndex: i - 1,
        top: Number(c1.low.toFixed(2)),
        bottom: Number(c3.high.toFixed(2)),
        filled,
        filledTime,
      });
    }
  }
  return gaps;
}

export function detectOrderBlocks(
  candles: Candle[],
  atr14: Array<number | null>,
  volSma: Array<number | null>,
  params: StrategyParameters
): OrderBlock[] {
  const blocks: OrderBlock[] = [];
  const lastEnd = candles.length - 1;

  for (let i = 15; i < candles.length - 2; i++) {
    const impulse = candles[i];
    const atr = atr14[i];
    if (!atr || atr <= 0) continue;

    const body = Math.abs(impulse.close - impulse.open);
    const range = Math.max(impulse.high - impulse.low, 0.01);
    const bodyRatio = body / range;
    const avgVol = volSma[i] ?? impulse.volume;
    const volumeRatio = avgVol > 0 ? impulse.volume / avgVol : 1;

    const displacementAtr = body / atr;
    if (displacementAtr < params.obDisplacementAtr || bodyRatio < 0.48) continue;

    const isBullImpulse = impulse.close > impulse.open;

    let baseIdx = -1;
    for (let k = i - 1; k >= Math.max(0, i - 3); k--) {
      const candidate = candles[k];
      if (isBullImpulse && candidate.close < candidate.open) {
        baseIdx = k;
        break;
      }
      if (!isBullImpulse && candidate.close > candidate.open) {
        baseIdx = k;
        break;
      }
    }
    if (baseIdx === -1) continue;

    const prevBlock = blocks[blocks.length - 1];
    if (
      prevBlock &&
      prevBlock.type === (isBullImpulse ? 'bullish' : 'bearish') &&
      baseIdx - prevBlock.startIndex < 4
    ) {
      continue;
    }

    const base = candles[baseIdx];
    const hasFvg = isBullImpulse
      ? i + 1 < candles.length && candles[i + 1].low > base.high
      : i + 1 < candles.length && candles[i + 1].high < base.low;

    let mitigated = false;
    let mitigatedTime: number | undefined;
    let mitigatedIndex: number | undefined;
    const searchLimit = Math.min(candles.length - 1, i + params.obMaxBarsToMitigate);

    for (let j = i + 2; j <= searchLimit; j++) {
      const bar = candles[j];
      if (isBullImpulse && bar.low <= base.high && bar.low >= base.low - atr * 0.8) {
        mitigated = true;
        mitigatedTime = bar.time;
        mitigatedIndex = j;
        break;
      }
      if (!isBullImpulse && bar.high >= base.low && bar.high <= base.high + atr * 0.8) {
        mitigated = true;
        mitigatedTime = bar.time;
        mitigatedIndex = j;
        break;
      }
    }

    const strength: 'strong' | 'moderate' =
      hasFvg || displacementAtr >= params.obDisplacementAtr + 0.5 || volumeRatio >= 1.35
        ? 'strong'
        : 'moderate';

    blocks.push({
      id: `ob-${isBullImpulse ? 'bull' : 'bear'}-${baseIdx}`,
      type: isBullImpulse ? 'bullish' : 'bearish',
      startTime: base.time,
      endTime: mitigatedTime ?? candles[lastEnd].time,
      startIndex: baseIdx,
      high: Number(base.high.toFixed(2)),
      low: Number(base.low.toFixed(2)),
      mid: Number(((base.high + base.low) / 2).toFixed(2)),
      displacementAtr: Number(displacementAtr.toFixed(2)),
      volumeRatio: Number(volumeRatio.toFixed(2)),
      strength,
      mitigated,
      mitigatedTime,
      mitigatedIndex,
      hasFvg,
    });
  }

  return blocks;
}

function makeSignal(
  id: string,
  strategyId: StrategyId,
  strategyName: string,
  direction: 'long' | 'short',
  barIndex: number,
  time: number,
  entryPrice: number,
  stopLoss: number,
  targetRR: number,
  quality: number,
  reason: string
): StrategySignal | null {
  const rawRisk = direction === 'long' ? entryPrice - stopLoss : stopLoss - entryPrice;
  if (!Number.isFinite(rawRisk) || rawRisk <= 2) return null;
  const rewardPoints = rawRisk * targetRR;
  const takeProfit =
    direction === 'long' ? entryPrice + rewardPoints : entryPrice - rewardPoints;

  return {
    id,
    strategyId,
    strategyName,
    direction,
    barIndex,
    time,
    entryPrice: Number(entryPrice.toFixed(2)),
    stopLoss: Number(stopLoss.toFixed(2)),
    takeProfit: Number(takeProfit.toFixed(2)),
    riskPoints: Number(rawRisk.toFixed(2)),
    rewardPoints: Number(rewardPoints.toFixed(2)),
    rrRatio: Number(targetRR.toFixed(2)),
    quality: Math.max(40, Math.min(99, Math.round(quality))),
    reason,
  };
}

/**
 * Trend-Aligned Order Block Retests:
 * Filters out counter-trend fades using EMA 20 vs EMA 50 direction.
 */
function detectOrderBlockSignals(
  candles: Candle[],
  orderBlocks: OrderBlock[],
  atr14: Array<number | null>,
  ema20: Array<number | null>,
  ema50: Array<number | null>,
  timeframe: TimeframeId
): StrategySignal[] {
  const signals: StrategySignal[] = [];

  for (const ob of orderBlocks) {
    if (!ob.mitigated || ob.mitigatedIndex === undefined) continue;
    const idx = ob.mitigatedIndex;
    const bar = candles[idx];
    if (timeframe !== '1d' && getIstMinutesFromOpen(bar.time) > 330) continue;

    const atr = atr14[idx] ?? 25;
    const pad = atr * 0.45;
    const e20 = ema20[idx];
    const e50 = ema50[idx];
    const barRange = Math.max(bar.high - bar.low, 0.01);
    const lowerWick = Math.min(bar.open, bar.close) - bar.low;
    const upperWick = bar.high - Math.max(bar.open, bar.close);

    if (ob.type === 'bullish') {
      // Trend filter: only accept bullish demand OB retests when trend is not strongly bearish
      if (e20 !== null && e50 !== null && e20 < e50 * 0.998) continue;
      if (bar.close < ob.low - pad * 0.5) continue;
      // Require rejection confirmation — do not buy directly into a falling-knife red candle
      if (bar.close <= bar.open && lowerWick / barRange < 0.45) continue;
      const entry = bar.close;
      const sl = Math.min(ob.low, bar.low) - pad;
      const quality =
        65 +
        (ob.hasFvg ? 14 : 0) +
        (ob.strength === 'strong' ? 10 : 0) +
        Math.min(9, Math.round(ob.volumeRatio * 4));
      const sig = makeSignal(
        `sig-ob-${idx}`,
        'order_blocks',
        'Order Block',
        'long',
        idx,
        bar.time,
        entry,
        sl,
        2.2,
        quality,
        `Trend-aligned demand block (${ob.low.toFixed(0)}–${ob.high.toFixed(0)}) rejection retest`
      );
      if (sig) signals.push(sig);
    } else {
      if (e20 !== null && e50 !== null && e20 > e50 * 1.002) continue;
      if (bar.close > ob.high + pad * 0.5) continue;
      // Require rejection confirmation — do not short directly into a surging green candle
      if (bar.close >= bar.open && upperWick / barRange < 0.45) continue;
      const entry = bar.close;
      const sl = Math.max(ob.high, bar.high) + pad;
      const quality =
        65 +
        (ob.hasFvg ? 14 : 0) +
        (ob.strength === 'strong' ? 10 : 0) +
        Math.min(9, Math.round(ob.volumeRatio * 4));
      const sig = makeSignal(
        `sig-ob-${idx}`,
        'order_blocks',
        'Order Block',
        'short',
        idx,
        bar.time,
        entry,
        sl,
        2.2,
        quality,
        `Trend-aligned supply block (${ob.low.toFixed(0)}–${ob.high.toFixed(0)}) rejection retest`
      );
      if (sig) signals.push(sig);
    }
  }
  return signals;
}

/**
 * Trend Sniper Pullback:
 * Captures liquidity-sweep reversals strictly aligned WITH EMA 20/50 trend bias.
 */
function detectSniperSignals(
  candles: Candle[],
  atr14: Array<number | null>,
  ema20: Array<number | null>,
  ema50: Array<number | null>,
  params: StrategyParameters
): StrategySignal[] {
  const signals: StrategySignal[] = [];
  const lookback = Math.max(4, Math.min(20, params.sniperSwingLength));
  let lastSignalBar = -10;

  for (let i = Math.max(lookback * 2 + 2, 22); i < candles.length; i++) {
    if (i - lastSignalBar < 5) continue;

    const bar = candles[i];
    const atr = atr14[i];
    if (!atr || atr <= 0) continue;

    let priorHigh = -Infinity;
    let priorLow = Infinity;
    for (let k = i - lookback * 2; k < i - 1; k++) {
      if (candles[k].high > priorHigh) priorHigh = candles[k].high;
      if (candles[k].low < priorLow) priorLow = candles[k].low;
    }

    const barRange = Math.max(bar.high - bar.low, 0.01);
    const upperWick = bar.high - Math.max(bar.open, bar.close);
    const lowerWick = Math.min(bar.open, bar.close) - bar.low;
    const e20 = ema20[i];
    const e50 = ema50[i];

    // Bullish continuation sweep in uptrend
    const sweptLow = bar.low < priorLow - atr * 0.08 && bar.close > priorLow;
    const bullReject = lowerWick / barRange >= 0.36 || bar.close > bar.open;
    const bullTrendOk =
      !params.sniperRequireEmaFilter ||
      (e20 !== null && e50 !== null && e20 > e50 && bar.close >= e50 * 0.996);

    if (sweptLow && bullReject && bullTrendOk) {
      const sl = bar.low - atr * 0.48;
      const quality =
        70 + (lowerWick / barRange >= 0.5 ? 12 : 5) + (e20 && e50 && e20 > e50 ? 10 : 0);
      const sig = makeSignal(
        `sig-snp-${i}`,
        'sniper',
        'Sniper',
        'long',
        i,
        bar.time,
        bar.close,
        sl,
        params.sniperTargetRR,
        quality,
        `Uptrend pullback swept ${priorLow.toFixed(0)} and reclaimed with rejection wick`
      );
      if (sig) {
        signals.push(sig);
        lastSignalBar = i;
        continue;
      }
    }

    // Bearish continuation sweep in downtrend
    const sweptHigh = bar.high > priorHigh + atr * 0.08 && bar.close < priorHigh;
    const bearReject = upperWick / barRange >= 0.36 || bar.close < bar.open;
    const bearTrendOk =
      !params.sniperRequireEmaFilter ||
      (e20 !== null && e50 !== null && e20 < e50 && bar.close <= e50 * 1.004);

    if (sweptHigh && bearReject && bearTrendOk) {
      const sl = bar.high + atr * 0.48;
      const quality =
        70 + (upperWick / barRange >= 0.5 ? 12 : 5) + (e20 && e50 && e20 < e50 ? 10 : 0);
      const sig = makeSignal(
        `sig-snp-${i}`,
        'sniper',
        'Sniper',
        'short',
        i,
        bar.time,
        bar.close,
        sl,
        params.sniperTargetRR,
        quality,
        `Downtrend pullback swept ${priorHigh.toFixed(0)} and rejected with upper wick`
      );
      if (sig) {
        signals.push(sig);
        lastSignalBar = i;
      }
    }
  }
  return signals;
}

/**
 * Primary Trend Leader: VWAP + Opening Range Breakout (09:15–09:45 IST).
 */
function detectVwapOrbSignals(
  candles: Candle[],
  vwap: number[],
  atr14: Array<number | null>,
  volSma: Array<number | null>,
  params: StrategyParameters,
  timeframe: TimeframeId
): StrategySignal[] {
  const signals: StrategySignal[] = [];

  if (timeframe === '1d') {
    let lastBar = -10;
    for (let i = 21; i < candles.length; i++) {
      if (i - lastBar < 6) continue;
      const bar = candles[i];
      const prev = candles[i - 1];
      const atr = atr14[i] ?? 100;
      const volOk =
        (volSma[i] ?? 1) > 0 &&
        bar.volume >= (volSma[i] ?? bar.volume) * params.orbVolumeMultiplier;

      if (prev.close <= vwap[i - 1] && bar.close > vwap[i] && volOk) {
        const sig = makeSignal(
          `sig-orb-${i}`,
          'vwap_orb',
          'VWAP ORB',
          'long',
          i,
          bar.time,
          bar.close,
          bar.low - atr * 0.4,
          2.0,
          74,
          `Daily close reclaimed rolling VWAP (${vwap[i].toFixed(0)}) with volume`
        );
        if (sig) {
          signals.push(sig);
          lastBar = i;
        }
      } else if (prev.close >= vwap[i - 1] && bar.close < vwap[i] && volOk) {
        const sig = makeSignal(
          `sig-orb-${i}`,
          'vwap_orb',
          'VWAP ORB',
          'short',
          i,
          bar.time,
          bar.close,
          bar.high + atr * 0.4,
          2.0,
          74,
          `Daily close broke below rolling VWAP (${vwap[i].toFixed(0)}) with volume`
        );
        if (sig) {
          signals.push(sig);
          lastBar = i;
        }
      }
    }
    return signals;
  }

  let currentDay = '';
  let orHigh = -Infinity;
  let orLow = Infinity;
  let longTakenToday = false;
  let shortTakenToday = false;

  for (let i = 1; i < candles.length; i++) {
    const bar = candles[i];
    const dayKey = getIstDateKey(bar.time);
    const minFromOpen = getIstMinutesFromOpen(bar.time);

    if (dayKey !== currentDay) {
      currentDay = dayKey;
      orHigh = bar.high;
      orLow = bar.low;
      longTakenToday = false;
      shortTakenToday = false;
      continue;
    }

    if (minFromOpen < params.orbMinutes) {
      orHigh = Math.max(orHigh, bar.high);
      orLow = Math.min(orLow, bar.low);
      continue;
    }

    if (minFromOpen > 335) continue;

    const atr = atr14[i] ?? 20;
    const avgVol = volSma[i] ?? bar.volume;
    const volRatio = avgVol > 0 ? bar.volume / avgVol : 1;
    if (volRatio < params.orbVolumeMultiplier) continue;

    if (
      !longTakenToday &&
      bar.close > orHigh &&
      bar.close > vwap[i] &&
      candles[i - 1].close <= orHigh
    ) {
      const sl = Math.max(orLow, bar.close - atr * 1.4, vwap[i] - atr * 0.35);
      const sig = makeSignal(
        `sig-orb-${i}`,
        'vwap_orb',
        'VWAP ORB',
        'long',
        i,
        bar.time,
        bar.close,
        sl,
        2.0,
        78 + Math.min(12, Math.round(volRatio * 5)),
        `Opening Range High (${orHigh.toFixed(0)}) breakout above VWAP (${vwap[i].toFixed(0)})`
      );
      if (sig) {
        signals.push(sig);
        longTakenToday = true;
      }
    } else if (
      !shortTakenToday &&
      bar.close < orLow &&
      bar.close < vwap[i] &&
      candles[i - 1].close >= orLow
    ) {
      const sl = Math.min(orHigh, bar.close + atr * 1.4, vwap[i] + atr * 0.35);
      const sig = makeSignal(
        `sig-orb-${i}`,
        'vwap_orb',
        'VWAP ORB',
        'short',
        i,
        bar.time,
        bar.close,
        sl,
        2.0,
        78 + Math.min(12, Math.round(volRatio * 5)),
        `Opening Range Low (${orLow.toFixed(0)}) breakdown below VWAP (${vwap[i].toFixed(0)})`
      );
      if (sig) {
        signals.push(sig);
        shortTakenToday = true;
      }
    }
  }

  return signals;
}

export function runStrategyAnalysis(
  candles: Candle[],
  timeframe: TimeframeId,
  params: StrategyParameters
): StrategyAnalysisOutput {
  const closes = candles.map((c) => c.close);
  const volumes = candles.map((c) => c.volume);

  const ema20 = computeEMA(closes, 20);
  const ema50 = computeEMA(closes, 50);
  const atr14 = computeATR(candles, 14);
  const volSma = computeSMA(volumes, 20);
  const vwap = computeSessionVWAP(candles, timeframe === '1d');

  const dailyLevels = computeLastNDaysLevels(candles, 5);
  const volumeProfile = computeVolumeProfile(candles, params.vpBins, params.vpValueAreaPct);
  const fairValueGaps = detectFairValueGaps(candles, atr14, 0.25);
  const orderBlocks = detectOrderBlocks(candles, atr14, volSma, params);

  const orbSignals = detectVwapOrbSignals(candles, vwap, atr14, volSma, params, timeframe);
  const obSignals = detectOrderBlockSignals(candles, orderBlocks, atr14, ema20, ema50, timeframe);
  const sniperSignals = detectSniperSignals(candles, atr14, ema20, ema50, params);

  const signals = [...orbSignals, ...obSignals, ...sniperSignals].sort(
    (a, b) => a.barIndex - b.barIndex
  );

  return {
    dailyLevels,
    volumeProfile,
    orderBlocks,
    fairValueGaps,
    signals,
    ema20,
    ema50,
    vwap,
    atr14,
  };
}
