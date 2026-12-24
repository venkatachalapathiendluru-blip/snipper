import { useEffect, useRef, useState } from 'react';
import {
  CandlestickSeries,
  ColorType,
  createChart,
  createSeriesMarkers,
  CrosshairMode,
  HistogramSeries,
  LineSeries,
  LineStyle,
  type IChartApi,
  type ISeriesApi,
  type ISeriesMarkersPluginApi,
  type SeriesMarker,
  type Time,
  type UTCTimestamp,
} from 'lightweight-charts';
import { Maximize2, ExternalLink } from 'lucide-react';
import type {
  Candle,
  DailyLevel,
  FairValueGap,
  OrderBlock,
  OverlayVisibility,
  StrategyId,
  StrategySignal,
  TradeRecord,
  VolumeProfileData,
} from '../types/trading';
import { formatIstDateTime, formatPrice } from '../engine/indicators';

interface TradingChartProps {
  candles: Candle[];
  dailyLevels: DailyLevel[];
  highlightedDayKey: string | null;
  tradingViewSymbol: string;
  symbolName: string;
  timeframe: string;
  volumeProfile: VolumeProfileData;
  orderBlocks: OrderBlock[];
  fairValueGaps: FairValueGap[];
  ema20: Array<number | null>;
  ema50: Array<number | null>;
  vwap: number[];
  signals: StrategySignal[];
  enabledStrategies: StrategyId[];
  overlays: OverlayVisibility;
  focusedSignal: StrategySignal | null;
  focusedTrade: TradeRecord | null;
  onClearFocus: () => void;
  chartMode: 'engine' | 'tradingview';
  onChartModeChange: (mode: 'engine' | 'tradingview') => void;
}

const IST_OFFSET_SEC = 5.5 * 3600;

export function TradingChart({
  candles,
  dailyLevels,
  highlightedDayKey,
  tradingViewSymbol,
  symbolName,
  timeframe,
  volumeProfile,
  orderBlocks,
  fairValueGaps,
  ema20,
  ema50,
  vwap,
  signals,
  enabledStrategies,
  overlays,
  focusedSignal,
  focusedTrade,
  onClearFocus,
  chartMode,
  onChartModeChange,
}: TradingChartProps) {
  const wrapperRef = useRef<HTMLDivElement>(null);
  const chartContainerRef = useRef<HTMLDivElement>(null);
  const overlayCanvasRef = useRef<HTMLCanvasElement>(null);

  const chartRef = useRef<IChartApi | null>(null);
  const candleSeriesRef = useRef<ISeriesApi<'Candlestick'> | null>(null);
  const volumeSeriesRef = useRef<ISeriesApi<'Histogram'> | null>(null);
  const ema20SeriesRef = useRef<ISeriesApi<'Line'> | null>(null);
  const ema50SeriesRef = useRef<ISeriesApi<'Line'> | null>(null);
  const vwapSeriesRef = useRef<ISeriesApi<'Line'> | null>(null);
  const markersPluginRef = useRef<ISeriesMarkersPluginApi<Time> | null>(null);

  const [hoveredCandle, setHoveredCandle] = useState<Candle | null>(null);
  const tvContainerRef = useRef<HTMLDivElement>(null);

  const overlayStateRef = useRef({
    candles,
    dailyLevels,
    highlightedDayKey,
    volumeProfile,
    orderBlocks,
    fairValueGaps,
    overlays,
    focusedSignal,
    focusedTrade,
  });

  useEffect(() => {
    overlayStateRef.current = {
      candles,
      dailyLevels,
      highlightedDayKey,
      volumeProfile,
      orderBlocks,
      fairValueGaps,
      overlays,
      focusedSignal,
      focusedTrade,
    };
  }, [
    candles,
    dailyLevels,
    highlightedDayKey,
    volumeProfile,
    orderBlocks,
    fairValueGaps,
    overlays,
    focusedSignal,
    focusedTrade,
  ]);

  const drawOverlays = () => {
    const canvas = overlayCanvasRef.current;
    const chart = chartRef.current;
    const series = candleSeriesRef.current;
    const container = chartContainerRef.current;
    if (!canvas || !chart || !series || !container) return;

    const width = container.clientWidth;
    const height = container.clientHeight;
    if (width <= 0 || height <= 0) return;

    const dpr = window.devicePixelRatio || 1;
    if (canvas.width !== Math.floor(width * dpr) || canvas.height !== Math.floor(height * dpr)) {
      canvas.width = Math.floor(width * dpr);
      canvas.height = Math.floor(height * dpr);
    }

    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, width, height);

    const {
      candles: bars,
      dailyLevels: dLevels,
      highlightedDayKey: hlDay,
      volumeProfile: vp,
      orderBlocks: obs,
      fairValueGaps: fvgs,
      overlays: vis,
      focusedSignal: fSig,
      focusedTrade: fTrade,
    } = overlayStateRef.current;

    if (bars.length === 0) return;

    const priceScaleWidth = chart.priceScale('right').width() || 68;
    const plotWidth = Math.max(0, width - priceScaleWidth);
    const plotHeight = Math.max(0, height - 28);
    const timeScale = chart.timeScale();

    ctx.save();
    ctx.beginPath();
    ctx.rect(0, 0, plotWidth, plotHeight);
    ctx.clip();

    // 1. Fair Value Gaps
    if (vis.fvg) {
      const visibleFvgs = fvgs.filter((g) => !g.filled).slice(-14);
      for (const fvg of visibleFvgs) {
        const yTop = series.priceToCoordinate(fvg.top);
        const yBot = series.priceToCoordinate(fvg.bottom);
        const xStart = timeScale.logicalToCoordinate(fvg.startIndex as never);
        if (yTop === null || yBot === null) continue;
        const left = xStart === null ? 0 : Math.max(0, xStart);
        const boxHeight = Math.max(2, yBot - yTop);
        ctx.fillStyle =
          fvg.type === 'bullish' ? 'rgba(0, 179, 134, 0.08)' : 'rgba(235, 91, 60, 0.08)';
        ctx.fillRect(left, yTop, plotWidth - left, boxHeight);
        ctx.strokeStyle =
          fvg.type === 'bullish' ? 'rgba(0, 179, 134, 0.35)' : 'rgba(235, 91, 60, 0.35)';
        ctx.lineWidth = 0.75;
        ctx.setLineDash([3, 3]);
        ctx.strokeRect(left, yTop, plotWidth - left, boxHeight);
        ctx.setLineDash([]);
      }
    }

    // 2. Order Blocks
    if (vis.orderBlocks) {
      const recentBlocks = obs.slice(-16);
      for (const ob of recentBlocks) {
        const yTop = series.priceToCoordinate(ob.high);
        const yBot = series.priceToCoordinate(ob.low);
        const xStart = timeScale.logicalToCoordinate(ob.startIndex as never);
        const xEnd =
          ob.mitigated && ob.mitigatedIndex !== undefined
            ? timeScale.logicalToCoordinate(ob.mitigatedIndex as never)
            : plotWidth;

        if (yTop === null || yBot === null) continue;
        const left = xStart === null ? 0 : xStart;
        const right = xEnd === null ? plotWidth : Math.min(plotWidth, xEnd);
        if (right < 0 || left > plotWidth) continue;

        const drawLeft = Math.max(0, left);
        const drawWidth = Math.max(8, right - drawLeft);
        const boxH = Math.max(3, Math.abs(yBot - yTop));
        const boxY = Math.min(yTop, yBot);

        const isBull = ob.type === 'bullish';
        const alpha = ob.mitigated ? 0.05 : ob.strength === 'strong' ? 0.14 : 0.09;
        ctx.fillStyle = isBull
          ? `rgba(0, 208, 156, ${alpha})`
          : `rgba(235, 91, 60, ${alpha})`;
        ctx.fillRect(drawLeft, boxY, drawWidth, boxH);

        ctx.strokeStyle = isBull
          ? ob.mitigated
            ? 'rgba(0, 179, 134, 0.25)'
            : 'rgba(0, 179, 134, 0.65)'
          : ob.mitigated
          ? 'rgba(235, 91, 60, 0.25)'
          : 'rgba(235, 91, 60, 0.65)';
        ctx.lineWidth = ob.mitigated ? 0.8 : 1;
        if (ob.mitigated) ctx.setLineDash([4, 3]);
        ctx.strokeRect(drawLeft, boxY, drawWidth, boxH);
        ctx.setLineDash([]);

        if (!ob.mitigated && boxH >= 12 && drawWidth >= 46) {
          ctx.font = '600 9px "JetBrains Mono", monospace';
          ctx.fillStyle = isBull ? '#008B68' : '#C94126';
          ctx.fillText(isBull ? 'DEMAND OB' : 'SUPPLY OB', drawLeft + 5, boxY + Math.min(boxH - 3, 11));
        }
      }
    }

    // 3. Volume Profile Histogram (Light Mode)
    if (vis.volumeProfile && vp.bins.length > 0 && vp.maxBinVolume > 0) {
      const profileMaxPx = Math.min(165, plotWidth * 0.18);

      const yVah = series.priceToCoordinate(vp.vah);
      const yVal = series.priceToCoordinate(vp.val);
      if (yVah !== null && yVal !== null) {
        const vaTop = Math.min(yVah, yVal);
        const vaHeight = Math.abs(yVal - yVah);
        ctx.fillStyle = 'rgba(83, 103, 245, 0.04)';
        ctx.fillRect(0, vaTop, plotWidth, vaHeight);
      }

      for (const bin of vp.bins) {
        const yHigh = series.priceToCoordinate(bin.priceHigh);
        const yLow = series.priceToCoordinate(bin.priceLow);
        if (yHigh === null || yLow === null) continue;
        const barH = Math.max(1.5, Math.abs(yLow - yHigh) - 1);
        const barY = Math.min(yHigh, yLow) + 0.5;
        const totalW = (bin.volume / vp.maxBinVolume) * profileMaxPx;
        const buyW = bin.volume > 0 ? (bin.buyVolume / bin.volume) * totalW : totalW * 0.5;
        const sellW = Math.max(0, totalW - buyW);
        const startX = plotWidth - totalW;

        if (bin.isPoc) {
          ctx.fillStyle = 'rgba(83, 103, 245, 0.65)';
          ctx.fillRect(startX, barY, totalW, barH);
        } else if (bin.isValueArea) {
          ctx.fillStyle = 'rgba(0, 208, 156, 0.28)';
          ctx.fillRect(startX, barY, buyW, barH);
          ctx.fillStyle = 'rgba(235, 91, 60, 0.25)';
          ctx.fillRect(startX + buyW, barY, sellW, barH);
        } else {
          ctx.fillStyle = 'rgba(124, 126, 140, 0.16)';
          ctx.fillRect(startX, barY, totalW, barH);
        }
      }

      const drawVpLevel = (price: number, label: string, color: string, dashed: boolean) => {
        const y = series.priceToCoordinate(price);
        if (y === null || y < 8 || y > plotHeight - 8) return;
        ctx.beginPath();
        ctx.strokeStyle = color;
        ctx.lineWidth = dashed ? 1 : 1.3;
        if (dashed) ctx.setLineDash([5, 4]);
        ctx.moveTo(0, y);
        ctx.lineTo(plotWidth, y);
        ctx.stroke();
        ctx.setLineDash([]);

        const text = `${label} ${price.toFixed(0)}`;
        ctx.font = '600 10px "JetBrains Mono", monospace';
        const tw = ctx.measureText(text).width;
        ctx.fillStyle = '#FFFFFF';
        ctx.fillRect(8, y - 14, tw + 8, 13);
        ctx.strokeStyle = '#ECEDF0';
        ctx.lineWidth = 0.75;
        ctx.strokeRect(8, y - 14, tw + 8, 13);
        ctx.fillStyle = color;
        ctx.fillText(text, 12, y - 4);
      };

      drawVpLevel(vp.poc, 'POC', '#5367F5', false);
      drawVpLevel(vp.vah, 'VAH', '#7C7E8C', true);
      drawVpLevel(vp.val, 'VAL', '#7C7E8C', true);
    }

    // 3b. Last 5 Trading Days High & Low Price Lines (Crisp White Pills, ON by default)
    if (vis.dailyLevels && dLevels.length > 0) {
      const usedLabelYs: number[] = [];
      const resolveLabelY = (desiredY: number) => {
        let y = Math.max(28, Math.min(plotHeight - 10, desiredY));
        for (let attempt = 0; attempt < 8; attempt++) {
          const hit = usedLabelYs.find((prev) => Math.abs(prev - y) < 17);
          if (hit === undefined) break;
          y = y < plotHeight / 2 ? hit + 17 : hit - 17;
          y = Math.max(28, Math.min(plotHeight - 10, y));
        }
        usedLabelYs.push(y);
        return y;
      };

      const orderedDays = [...dLevels].sort((a, b) => a.rank - b.rank);
      for (const day of orderedDays) {
        const isHighlighted = hlDay !== null && hlDay === day.dateKey;
        const isDimmed = hlDay !== null && hlDay !== day.dateKey;
        const baseAlpha = isHighlighted
          ? 1
          : isDimmed
          ? 0.2
          : day.rank === 1
          ? 0.95
          : day.rank === 2
          ? 0.76
          : 0.52;

        const drawDailyLine = (price: number, kind: 'High' | 'Low', rgb: string, textHex: string) => {
          const y = series.priceToCoordinate(price);
          if (y === null || y < 10 || y > plotHeight - 6) return;

          const xStartRaw = timeScale.logicalToCoordinate(day.startIndex as never);
          const xStart = xStartRaw === null ? 0 : Math.max(0, xStartRaw);

          ctx.beginPath();
          ctx.strokeStyle = `rgba(${rgb}, ${baseAlpha})`;
          ctx.lineWidth = isHighlighted ? 2 : day.rank === 1 ? 1.5 : 1;
          ctx.setLineDash(isHighlighted || day.rank === 1 ? [] : [5, 4]);
          ctx.moveTo(xStart, y);
          ctx.lineTo(plotWidth, y);
          ctx.stroke();
          ctx.setLineDash([]);

          if (isDimmed && !isHighlighted) return;

          const labelText = `${day.shortLabel} ${kind} · ${price.toLocaleString('en-IN', {
            maximumFractionDigits: 0,
          })}`;
          ctx.font = `${isHighlighted || day.rank === 1 ? '600' : '500'} 10px "JetBrains Mono", monospace`;
          const tw = ctx.measureText(labelText).width;
          const labelY = resolveLabelY(y - 2);
          const labelX = Math.max(8, Math.min(plotWidth - tw - 18, xStart + 6));

          ctx.fillStyle = 'rgba(255, 255, 255, 0.95)';
          ctx.fillRect(labelX - 3, labelY - 11, tw + 8, 14);
          ctx.strokeStyle = `rgba(${rgb}, ${Math.min(0.9, baseAlpha * 0.65)})`;
          ctx.lineWidth = 0.8;
          ctx.strokeRect(labelX - 3, labelY - 11, tw + 8, 14);
          ctx.fillStyle = textHex;
          ctx.fillText(labelText, labelX + 1, labelY - 1);
        };

        drawDailyLine(day.high, 'High', '0, 179, 134', '#008B68');
        drawDailyLine(day.low, 'Low', '235, 91, 60', '#C94126');
      }
    }

    // 4. Focused Trade or Signal Risk/Reward Bracket
    const activeBox = fTrade
      ? {
          startIdx: fTrade.entryIndex,
          endIdx: fTrade.exitIndex,
          entry: fTrade.entryPrice,
          sl: fTrade.stopLoss,
          tp: fTrade.takeProfit,
          label: `${fTrade.strategyName} · ${fTrade.outcome.toUpperCase()} (${fTrade.rMultiple >= 0 ? '+' : ''}${fTrade.rMultiple.toFixed(2)}R)`,
        }
      : fSig
      ? {
          startIdx: fSig.barIndex,
          endIdx: Math.min(bars.length - 1, fSig.barIndex + 18),
          entry: fSig.entryPrice,
          sl: fSig.stopLoss,
          tp: fSig.takeProfit,
          label: `${fSig.strategyName} · ${fSig.direction.toUpperCase()} 1:${fSig.rrRatio}`,
        }
      : null;

    if (activeBox && vis.tradeBrackets) {
      const yEntry = series.priceToCoordinate(activeBox.entry);
      const ySl = series.priceToCoordinate(activeBox.sl);
      const yTp = series.priceToCoordinate(activeBox.tp);
      const x1 = timeScale.logicalToCoordinate(activeBox.startIdx as never);
      const x2 = timeScale.logicalToCoordinate(activeBox.endIdx as never);

      if (yEntry !== null && ySl !== null && yTp !== null) {
        const left = x1 === null ? 0 : Math.max(0, x1);
        const right = x2 === null ? plotWidth : Math.min(plotWidth, Math.max(left + 64, x2));
        const boxW = Math.max(32, right - left);

        ctx.fillStyle = 'rgba(0, 208, 156, 0.14)';
        ctx.fillRect(left, Math.min(yEntry, yTp), boxW, Math.abs(yTp - yEntry));
        ctx.strokeStyle = '#00B386';
        ctx.lineWidth = 1.2;
        ctx.beginPath();
        ctx.moveTo(left, yTp);
        ctx.lineTo(left + boxW, yTp);
        ctx.stroke();

        ctx.fillStyle = 'rgba(235, 91, 60, 0.13)';
        ctx.fillRect(left, Math.min(yEntry, ySl), boxW, Math.abs(ySl - yEntry));
        ctx.strokeStyle = '#EB5B3C';
        ctx.beginPath();
        ctx.moveTo(left, ySl);
        ctx.lineTo(left + boxW, ySl);
        ctx.stroke();

        ctx.strokeStyle = '#1E2233';
        ctx.setLineDash([4, 3]);
        ctx.beginPath();
        ctx.moveTo(left, yEntry);
        ctx.lineTo(left + boxW, yEntry);
        ctx.stroke();
        ctx.setLineDash([]);

        ctx.font = '600 10px "JetBrains Mono", monospace';
        const tagW = ctx.measureText(activeBox.label).width + 10;
        const tagY = Math.max(14, Math.min(yEntry, yTp) - 18);
        ctx.fillStyle = '#FFFFFF';
        ctx.fillRect(left, tagY, tagW, 16);
        ctx.strokeStyle = '#00B386';
        ctx.strokeRect(left, tagY, tagW, 16);
        ctx.fillStyle = '#1E2233';
        ctx.fillText(activeBox.label, left + 5, tagY + 11);
      }
    }

    ctx.restore();
  };

  // Initialize crisp white TradingView Lightweight Chart
  useEffect(() => {
    if (chartMode !== 'engine' || !chartContainerRef.current) return;

    const container = chartContainerRef.current;
    const chart = createChart(container, {
      width: container.clientWidth,
      height: container.clientHeight,
      layout: {
        background: { type: ColorType.Solid, color: '#FFFFFF' },
        textColor: '#44475B',
        fontFamily: '"JetBrains Mono", monospace',
        fontSize: 11,
      },
      grid: {
        vertLines: { color: '#F2F4F7' },
        horzLines: { color: '#F2F4F7' },
      },
      crosshair: {
        mode: CrosshairMode.Normal,
        vertLine: {
          color: '#B4B9C5',
          labelBackgroundColor: '#1E2233',
        },
        horzLine: {
          color: '#B4B9C5',
          labelBackgroundColor: '#1E2233',
        },
      },
      rightPriceScale: {
        borderColor: '#ECEDF0',
        scaleMargins: { top: 0.08, bottom: 0.2 },
      },
      timeScale: {
        borderColor: '#ECEDF0',
        timeVisible: true,
        secondsVisible: false,
        rightOffset: 8,
        barSpacing: 8,
      },
      localization: {
        locale: 'en-IN',
      },
    });

    const candleSeries = chart.addSeries(CandlestickSeries, {
      upColor: '#00B386',
      downColor: '#EB5B3C',
      borderVisible: false,
      wickUpColor: '#00B386',
      wickDownColor: '#EB5B3C',
      priceFormat: { type: 'price', precision: 2, minMove: 0.05 },
    });

    const volumeSeries = chart.addSeries(HistogramSeries, {
      priceFormat: { type: 'volume' },
      priceScaleId: 'volume',
      lastValueVisible: false,
      priceLineVisible: false,
    });
    chart.priceScale('volume').applyOptions({
      scaleMargins: { top: 0.82, bottom: 0 },
    });

    const ema20Series = chart.addSeries(LineSeries, {
      color: '#F59E0B',
      lineWidth: 1,
      priceLineVisible: false,
      lastValueVisible: false,
      crosshairMarkerVisible: false,
    });

    const ema50Series = chart.addSeries(LineSeries, {
      color: '#5367F5',
      lineWidth: 1,
      priceLineVisible: false,
      lastValueVisible: false,
      crosshairMarkerVisible: false,
    });

    const vwapSeries = chart.addSeries(LineSeries, {
      color: '#7C3AED',
      lineWidth: 1,
      lineStyle: LineStyle.Dashed,
      priceLineVisible: false,
      lastValueVisible: false,
      crosshairMarkerVisible: false,
    });

    const markersPlugin = createSeriesMarkers(candleSeries, []);

    chartRef.current = chart;
    candleSeriesRef.current = candleSeries;
    volumeSeriesRef.current = volumeSeries;
    ema20SeriesRef.current = ema20Series;
    ema50SeriesRef.current = ema50Series;
    vwapSeriesRef.current = vwapSeries;
    markersPluginRef.current = markersPlugin;

    const handleRangeChange = () => requestAnimationFrame(drawOverlays);
    chart.timeScale().subscribeVisibleLogicalRangeChange(handleRangeChange);

    chart.subscribeCrosshairMove((param) => {
      if (!param.time) {
        setHoveredCandle(null);
        return;
      }
      const targetTs = Number(param.time) - IST_OFFSET_SEC;
      const match = overlayStateRef.current.candles.find(
        (c) => Math.abs(c.time - targetTs) < 5
      );
      setHoveredCandle(match ?? null);
    });

    const resizeObserver = new ResizeObserver((entries) => {
      const entry = entries[0];
      if (!entry) return;
      const { width, height } = entry.contentRect;
      if (width > 0 && height > 0) {
        chart.applyOptions({ width, height });
        requestAnimationFrame(drawOverlays);
      }
    });
    resizeObserver.observe(container);

    return () => {
      resizeObserver.disconnect();
      chart.timeScale().unsubscribeVisibleLogicalRangeChange(handleRangeChange);
      chart.remove();
      chartRef.current = null;
      candleSeriesRef.current = null;
      volumeSeriesRef.current = null;
      ema20SeriesRef.current = null;
      ema50SeriesRef.current = null;
      vwapSeriesRef.current = null;
      markersPluginRef.current = null;
    };
  }, [chartMode]);

  useEffect(() => {
    if (chartMode !== 'engine') return;
    const candleSeries = candleSeriesRef.current;
    const volumeSeries = volumeSeriesRef.current;
    const ema20Series = ema20SeriesRef.current;
    const ema50Series = ema50SeriesRef.current;
    const vwapSeries = vwapSeriesRef.current;
    const chart = chartRef.current;
    if (!candleSeries || !volumeSeries || !ema20Series || !ema50Series || !vwapSeries || !chart) {
      return;
    }

    const shiftTime = (t: number) => (t + IST_OFFSET_SEC) as UTCTimestamp;

    candleSeries.setData(
      candles.map((c) => ({
        time: shiftTime(c.time),
        open: c.open,
        high: c.high,
        low: c.low,
        close: c.close,
      }))
    );

    if (overlays.volume) {
      volumeSeries.setData(
        candles.map((c) => ({
          time: shiftTime(c.time),
          value: c.volume,
          color:
            c.close >= c.open ? 'rgba(0, 208, 156, 0.30)' : 'rgba(235, 91, 60, 0.28)',
        }))
      );
    } else {
      volumeSeries.setData([]);
    }

    ema20Series.setData(
      overlays.ema20
        ? candles
            .map((c, idx) =>
              ema20[idx] !== null ? { time: shiftTime(c.time), value: ema20[idx]! } : null
            )
            .filter((item): item is { time: UTCTimestamp; value: number } => item !== null)
        : []
    );

    ema50Series.setData(
      overlays.ema50
        ? candles
            .map((c, idx) =>
              ema50[idx] !== null ? { time: shiftTime(c.time), value: ema50[idx]! } : null
            )
            .filter((item): item is { time: UTCTimestamp; value: number } => item !== null)
        : []
    );

    vwapSeries.setData(
      overlays.vwap ? candles.map((c, idx) => ({ time: shiftTime(c.time), value: vwap[idx] })) : []
    );

    const activeSet = new Set(enabledStrategies);
    const markers: SeriesMarker<Time>[] = overlays.signals
      ? signals
          .filter((s) => activeSet.has(s.strategyId))
          .slice(-80)
          .map((s) => {
            const isLong = s.direction === 'long';
            const shortTag =
              s.strategyId === 'vwap_orb'
                ? 'OR'
                : s.strategyId === 'order_blocks'
                ? 'OB'
                : 'SN';
            return {
              time: shiftTime(s.time),
              position: isLong ? 'belowBar' : 'aboveBar',
              color:
                s.strategyId === 'vwap_orb'
                  ? '#5367F5'
                  : isLong
                  ? '#00B386'
                  : '#EB5B3C',
              shape: isLong ? 'arrowUp' : 'arrowDown',
              text: shortTag,
              size: s.strategyId === 'vwap_orb' ? 1.25 : 1,
            };
          })
      : [];

    markers.sort((a, b) => Number(a.time) - Number(b.time));
    markersPluginRef.current?.setMarkers(markers);

    if (candles.length > 0 && !focusedSignal && !focusedTrade) {
      const from = Math.max(0, candles.length - 125);
      chart.timeScale().setVisibleLogicalRange({ from, to: candles.length + 6 });
    }

    requestAnimationFrame(drawOverlays);
  }, [candles, ema20, ema50, vwap, signals, enabledStrategies, overlays, chartMode]);

  useEffect(() => {
    if (chartMode !== 'engine' || !chartRef.current || candles.length === 0) return;
    if (focusedTrade) {
      const from = Math.max(0, focusedTrade.entryIndex - 28);
      const to = Math.min(candles.length + 8, focusedTrade.exitIndex + 22);
      chartRef.current.timeScale().setVisibleLogicalRange({ from, to });
    } else if (focusedSignal) {
      const from = Math.max(0, focusedSignal.barIndex - 42);
      const to = Math.min(candles.length + 8, focusedSignal.barIndex + 30);
      chartRef.current.timeScale().setVisibleLogicalRange({ from, to });
    }
    requestAnimationFrame(drawOverlays);
  }, [focusedSignal, focusedTrade, chartMode, candles.length]);

  useEffect(() => {
    if (chartMode === 'engine') {
      requestAnimationFrame(drawOverlays);
    }
  }, [
    overlays,
    dailyLevels,
    highlightedDayKey,
    volumeProfile,
    orderBlocks,
    fairValueGaps,
    focusedSignal,
    focusedTrade,
    chartMode,
  ]);

  // Mount live embedded TradingView Advanced Chart widget in LIGHT theme
  useEffect(() => {
    if (chartMode !== 'tradingview' || !tvContainerRef.current) return;
    const container = tvContainerRef.current;
    container.innerHTML = '';

    const widgetHost = document.createElement('div');
    widgetHost.className = 'tradingview-widget-container__widget h-full w-full';
    container.appendChild(widgetHost);

    const script = document.createElement('script');
    script.src =
      'https://s3.tradingview.com/external-embedding/embed-widget-advanced-chart.js';
    script.async = true;
    script.type = 'text/javascript';
    const tvInterval =
      timeframe === '5m' ? '5' : timeframe === '15m' ? '15' : timeframe === '1h' ? '60' : 'D';
    script.textContent = JSON.stringify({
      autosize: true,
      symbol: tradingViewSymbol,
      interval: tvInterval,
      timezone: 'Asia/Kolkata',
      theme: 'light',
      style: '1',
      locale: 'en',
      backgroundColor: '#FFFFFF',
      gridColor: '#F2F4F7',
      allow_symbol_change: true,
      hide_top_toolbar: false,
      save_image: false,
      studies: ['STD;VWAP'],
      support_host: 'https://www.tradingview.com',
    });
    container.appendChild(script);

    return () => {
      container.innerHTML = '';
    };
  }, [chartMode, tradingViewSymbol, timeframe]);

  const activeBar = hoveredCandle ?? candles[candles.length - 1] ?? null;
  const barChange = activeBar ? activeBar.close - activeBar.open : 0;
  const barChangePct =
    activeBar && activeBar.open > 0 ? (barChange / activeBar.open) * 100 : 0;

  return (
    <div
      ref={wrapperRef}
      className="flex flex-col h-full w-full bg-white border border-[#ECEDF0] rounded-xl overflow-hidden"
    >
      {/* Chart Top Bar */}
      <div className="flex flex-wrap items-center justify-between gap-3 px-4 py-2.5 border-b border-[#ECEDF0] bg-white">
        <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs font-mono tabular-nums">
          <span className="font-sans font-semibold text-[#1E2233] text-sm whitespace-nowrap">
            {symbolName}
          </span>
          <span className="text-[#D5D8DF]" aria-hidden="true">·</span>
          <span className="text-[#7C7E8C] uppercase">{timeframe}</span>
          {activeBar && (
            <>
              <span className="text-[#D5D8DF]" aria-hidden="true">·</span>
              <span className="text-[#7C7E8C]">
                O <span className="text-[#1E2233]">{formatPrice(activeBar.open)}</span>
              </span>
              <span className="text-[#7C7E8C]">
                H <span className="text-[#00B386]">{formatPrice(activeBar.high)}</span>
              </span>
              <span className="text-[#7C7E8C]">
                L <span className="text-[#EB5B3C]">{formatPrice(activeBar.low)}</span>
              </span>
              <span className="text-[#7C7E8C]">
                C{' '}
                <span className={barChange >= 0 ? 'text-[#00B386]' : 'text-[#EB5B3C]'}>
                  {formatPrice(activeBar.close)} ({barChange >= 0 ? '+' : ''}
                  {barChangePct.toFixed(2)}%)
                </span>
              </span>
              <span className="hidden xl:inline text-[#7C7E8C]">
                {formatIstDateTime(activeBar.time)} IST
              </span>
            </>
          )}
        </div>

        <div className="flex items-center gap-2 shrink-0">
          {(focusedSignal || focusedTrade) && (
            <button
              type="button"
              onClick={onClearFocus}
              className="px-2.5 py-1 text-xs font-medium text-[#1E2233] bg-[#F8F9FB] border border-[#D5D8DF] rounded-md hover:bg-[#ECEDF0] transition-colors whitespace-nowrap shrink-0 cursor-pointer"
            >
              Clear Focus
            </button>
          )}
          <div className="flex items-center p-0.5 bg-[#F8F9FB] border border-[#ECEDF0] rounded-lg">
            <button
              type="button"
              onClick={() => onChartModeChange('engine')}
              className={`px-2.5 py-1 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                chartMode === 'engine'
                  ? 'bg-white text-[#1E2233] shadow-sm'
                  : 'text-[#7C7E8C] hover:text-[#1E2233]'
              }`}
            >
              Strategy Chart
            </button>
            <button
              type="button"
              onClick={() => onChartModeChange('tradingview')}
              className={`flex items-center gap-1 px-2.5 py-1 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                chartMode === 'tradingview'
                  ? 'bg-white text-[#1E2233] shadow-sm'
                  : 'text-[#7C7E8C] hover:text-[#1E2233]'
              }`}
            >
              TradingView
              <ExternalLink className="w-3 h-3" />
            </button>
          </div>
          {chartMode === 'engine' && (
            <button
              type="button"
              onClick={() => {
                if (chartRef.current && candles.length > 0) {
                  chartRef.current.timeScale().fitContent();
                  requestAnimationFrame(drawOverlays);
                }
              }}
              title="Fit chart to full history"
              aria-label="Fit chart to full history"
              className="p-1.5 text-[#7C7E8C] hover:text-[#1E2233] border border-[#ECEDF0] rounded-md hover:bg-[#F8F9FB] transition-colors cursor-pointer"
            >
              <Maximize2 className="w-3.5 h-3.5" />
            </button>
          )}
        </div>
      </div>

      {/* Main Chart Viewport */}
      <div className="relative flex-1 min-h-[450px] w-full bg-white">
        {chartMode === 'engine' ? (
          <>
            <div ref={chartContainerRef} className="absolute inset-0 w-full h-full" />
            <canvas
              ref={overlayCanvasRef}
              className="absolute inset-0 w-full h-full pointer-events-none z-10"
            />
            <div className="pointer-events-none absolute top-2.5 left-3 z-20 flex flex-wrap items-center gap-x-3 gap-y-1 text-[11px] font-mono bg-white/90 border border-[#ECEDF0] px-2.5 py-0.5 rounded-md">
              {overlays.dailyLevels && dailyLevels.length > 0 && (
                <span className="text-[#008B68] font-medium">5-Day H/L</span>
              )}
              {overlays.ema20 && <span className="text-[#D97706]">EMA 20</span>}
              {overlays.ema50 && <span className="text-[#5367F5]">EMA 50</span>}
              {overlays.vwap && <span className="text-[#7C3AED]">VWAP</span>}
              {overlays.volumeProfile && (
                <span className="text-[#44475B]">
                  POC {volumeProfile.poc.toFixed(0)}
                </span>
              )}
            </div>
          </>
        ) : (
          <div className="absolute inset-0 w-full h-full bg-white flex flex-col">
            <div
              ref={tvContainerRef}
              className="tradingview-widget-container flex-1 w-full h-full"
            />
          </div>
        )}
      </div>
    </div>
  );
}
