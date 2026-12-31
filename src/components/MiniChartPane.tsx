import { useCallback, useEffect, useRef, useState } from 'react';
import {
  CandlestickSeries,
  ColorType,
  createChart,
  createSeriesMarkers,
  CrosshairMode,
  HistogramSeries,
  LineStyle,
  type IChartApi,
  type ISeriesApi,
  type ISeriesMarkersPluginApi,
  type SeriesMarker,
  type Time,
  type UTCTimestamp,
} from 'lightweight-charts';
import { ArrowUpRight, Maximize2 } from 'lucide-react';
import { SYMBOL_CATALOG, type Candle, type SymbolId, type TimeframeId } from '../types/trading';
import {
  computeLastNDaysLevels,
  computeRangeVolumeProfile,
  computeSessionVolumeProfiles,
  formatPrice,
} from '../engine/indicators';
import { detectCandlePatterns, detectCandleTraps } from '../engine/options';

interface MiniChartPaneProps {
  paneIndex: number;
  defaultSymbol: SymbolId;
  defaultTimeframe?: TimeframeId;
  /** Optional Upstox option contract key (e.g. NSE_FO|64019) to render CE/PE candles instead of spot. */
  contractKey?: string;
  contractLabel?: string;
  badgeText?: string;
  badgeTone?: 'ce' | 'pe' | 'index';
  showMarkings?: boolean;
  showFrvpDefault?: boolean;
  showSvpDefault?: boolean;
  isActive?: boolean;
  onFocusPane?: () => void;
  onPromoteToMain?: (sym: SymbolId, tf: TimeframeId) => void;
}

const IST_OFFSET_SEC = 5.5 * 3600;
const SYMS: SymbolId[] = ['NIFTY50', 'BANKNIFTY', 'SENSEX', 'INDIAVIX', 'CRUDEOIL', 'GOLD', 'USDINR'];
const TFS: TimeframeId[] = ['5m', '15m', '1h', '1d'];

export function MiniChartPane({
  paneIndex,
  defaultSymbol,
  defaultTimeframe = '5m',
  contractKey,
  contractLabel,
  badgeText,
  badgeTone = 'index',
  showMarkings = true,
  showFrvpDefault = false,
  showSvpDefault = true,
  isActive = false,
  onFocusPane,
  onPromoteToMain,
}: MiniChartPaneProps) {
  const [sym, setSym] = useState<SymbolId>(defaultSymbol);
  const [tf, setTf] = useState<TimeframeId>(defaultTimeframe);
  const [paneFrvp, setPaneFrvp] = useState<boolean>(showFrvpDefault);
  const [paneSvp, setPaneSvp] = useState<boolean>(showSvpDefault);
  const [candles, setCandles] = useState<Candle[]>([]);
  const [source, setSource] = useState<string>('');
  const [contractError, setContractError] = useState<string | null>(null);
  const hostRef = useRef<HTMLDivElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const chartRef = useRef<IChartApi | null>(null);
  const seriesRef = useRef<ISeriesApi<'Candlestick'> | null>(null);
  const volRef = useRef<ISeriesApi<'Histogram'> | null>(null);
  const markersRef = useRef<ISeriesMarkersPluginApi<Time> | null>(null);
  const hlLinesRef = useRef<Array<ReturnType<ISeriesApi<'Candlestick'>['createPriceLine']>>>([]);
  const lastKeyRef = useRef('');
  const stateRef = useRef({ candles, showMarkings, paneFrvp, paneSvp });

  useEffect(() => {
    stateRef.current = { candles, showMarkings, paneFrvp, paneSvp };
  }, [candles, showMarkings, paneFrvp, paneSvp]);

  // Sync default toggles only when parent switches global plain/profile defaults on mount
  useEffect(() => {
    setPaneFrvp(showFrvpDefault);
  }, [showFrvpDefault]);
  useEffect(() => {
    setPaneSvp(showSvpDefault);
  }, [showSvpDefault]);

  const drawProfiles = useCallback(() => {
    const canvas = canvasRef.current;
    const chart = chartRef.current;
    const series = seriesRef.current;
    const host = hostRef.current;
    if (!canvas || !chart || !series || !host) return;

    const width = host.clientWidth;
    const height = host.clientHeight;
    if (width <= 0 || height <= 0) return;

    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    if (canvas.width !== Math.floor(width * dpr) || canvas.height !== Math.floor(height * dpr)) {
      canvas.width = Math.floor(width * dpr);
      canvas.height = Math.floor(height * dpr);
    }
    const ctx = canvas.getContext('2d');
    if (!ctx) return;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, width, height);

    const st = stateRef.current;
    if (!st.showMarkings || st.candles.length < 6) return;

    const plotW = Math.max(0, width - (chart.priceScale('right').width() || 58));
    const plotH = Math.max(0, height - 24);
    const ts = chart.timeScale();

    ctx.save();
    ctx.beginPath();
    ctx.rect(0, 0, plotW, plotH);
    ctx.clip();

    // Session Range Volume Profile (SVP) — per trading day
    if (st.paneSvp) {
      const sessions = computeSessionVolumeProfiles(st.candles, 18, 70, 5);
      for (const ses of sessions) {
        const x1Raw = ts.logicalToCoordinate(ses.startIndex as never);
        const x2Raw = ts.logicalToCoordinate(ses.endIndex as never);
        if (x1Raw === null && x2Raw === null) continue;
        const xStart = Math.max(0, x1Raw ?? 0);
        const xEnd = Math.min(plotW, x2Raw ?? plotW);
        if (xEnd < 0 || xStart > plotW || xEnd - xStart < 14) continue;
        const maxBarW = Math.min(72, Math.max(18, (xEnd - xStart) * 0.42));

        // Subtle session divider
        ctx.strokeStyle = 'rgba(100, 116, 139, 0.22)';
        ctx.lineWidth = 1;
        ctx.setLineDash([3, 3]);
        ctx.beginPath();
        ctx.moveTo(xStart, 0);
        ctx.lineTo(xStart, plotH);
        ctx.stroke();
        ctx.setLineDash([]);

        for (const bin of ses.bins) {
          const yH = series.priceToCoordinate(bin.priceHigh);
          const yL = series.priceToCoordinate(bin.priceLow);
          if (yH === null || yL === null) continue;
          const totalW = (bin.volume / ses.maxBinVolume) * maxBarW;
          const buyFrac = bin.volume > 0 ? bin.buyVolume / bin.volume : 0.5;
          const buyW = totalW * buyFrac;
          const top = Math.min(yH, yL) + 0.4;
          const h = Math.max(1.5, Math.abs(yL - yH) - 0.8);
          if (bin.isPoc) {
            ctx.fillStyle = 'rgba(79, 70, 229, 0.55)';
            ctx.fillRect(xStart, top, totalW, h);
          } else {
            const alpha = bin.isValueArea ? 0.30 : 0.12;
            ctx.fillStyle = `rgba(0, 179, 134, ${alpha})`;
            ctx.fillRect(xStart, top, buyW, h);
            ctx.fillStyle = `rgba(235, 91, 60, ${alpha})`;
            ctx.fillRect(xStart + buyW, top, totalW - buyW, h);
          }
        }

        // Session POC line
        const yPoc = series.priceToCoordinate(ses.poc);
        if (yPoc !== null && yPoc > 4 && yPoc < plotH - 4) {
          ctx.strokeStyle = 'rgba(67, 56, 202, 0.85)';
          ctx.lineWidth = 1.25;
          ctx.beginPath();
          ctx.moveTo(xStart, yPoc);
          ctx.lineTo(xEnd, yPoc);
          ctx.stroke();
        }
      }
    }

    // Fixed / Visible Range Volume Profile (FRVP) — anchored to right edge
    if (st.paneFrvp) {
      const vis = ts.getVisibleLogicalRange();
      const from = Math.max(0, Math.floor(vis?.from ?? Math.max(0, st.candles.length - 85)));
      const to = Math.min(st.candles.length - 1, Math.ceil(vis?.to ?? st.candles.length - 1));
      const frvp = computeRangeVolumeProfile(st.candles, from, to, 22, 70);
      if (frvp && frvp.maxBinVolume > 0) {
        const maxBarW = Math.min(92, plotW * 0.18);
        for (const bin of frvp.bins) {
          const yH = series.priceToCoordinate(bin.priceHigh);
          const yL = series.priceToCoordinate(bin.priceLow);
          if (yH === null || yL === null) continue;
          const totalW = (bin.volume / frvp.maxBinVolume) * maxBarW;
          const buyFrac = bin.volume > 0 ? bin.buyVolume / bin.volume : 0.5;
          const buyW = totalW * buyFrac;
          const sellW = totalW - buyW;
          const top = Math.min(yH, yL) + 0.5;
          const h = Math.max(1.5, Math.abs(yL - yH) - 1);
          if (bin.isPoc) {
            ctx.fillStyle = 'rgba(79, 70, 229, 0.6)';
            ctx.fillRect(plotW - totalW, top, totalW, h);
          } else {
            const alpha = bin.isValueArea ? 0.34 : 0.14;
            ctx.fillStyle = `rgba(0, 179, 134, ${alpha})`;
            ctx.fillRect(plotW - totalW, top, buyW, h);
            ctx.fillStyle = `rgba(235, 91, 60, ${alpha})`;
            ctx.fillRect(plotW - sellW, top, sellW, h);
          }
        }
        const yPoc = series.priceToCoordinate(frvp.poc);
        if (yPoc !== null && yPoc > 4 && yPoc < plotH - 4) {
          ctx.strokeStyle = 'rgba(67, 56, 202, 0.9)';
          ctx.lineWidth = 1.4;
          ctx.beginPath();
          ctx.moveTo(0, yPoc);
          ctx.lineTo(plotW, yPoc);
          ctx.stroke();
        }
      }
    }

    ctx.restore();
  }, []);

  useEffect(() => {
    let active = true;
    const rangeParam = tf === '1d' ? '3mo' : tf === '1h' ? '1mo' : '5d';
    const load = async () => {
      try {
        if (contractKey) {
          const resp = await fetch(
            `/api/upstox/contract-candles?instrumentKey=${encodeURIComponent(contractKey)}&interval=${encodeURIComponent(tf)}&range=${encodeURIComponent(rangeParam)}`,
            { cache: 'no-store' }
          );
          if (!resp.ok) {
            if (active) setContractError('Option candles unavailable');
            return;
          }
          const data = (await resp.json()) as { candles?: Candle[]; source?: string; error?: string };
          if (active && Array.isArray(data.candles) && data.candles.length > 0) {
            setCandles(data.candles);
            setSource(data.source ?? 'upstox_live');
            setContractError(null);
          } else if (active) {
            setContractError(data.error ?? 'Waiting for option candles');
          }
          return;
        }
        const resp = await fetch(
          `/api/nifty/history?symbol=${encodeURIComponent(sym)}&interval=${encodeURIComponent(tf)}&range=${encodeURIComponent(rangeParam)}`
        );
        if (!resp.ok) return;
        const data = (await resp.json()) as { candles?: Candle[]; source?: string };
        if (active && Array.isArray(data.candles)) {
          setCandles(data.candles);
          setSource(data.source ?? '');
          setContractError(null);
        }
      } catch {
        // keep last candles
      }
    };
    void load();
    const id = window.setInterval(() => void load(), contractKey ? 3000 : 6000);
    return () => {
      active = false;
      window.clearInterval(id);
    };
  }, [sym, tf, contractKey]);

  const handleFitPane = useCallback(() => {
    const chart = chartRef.current;
    if (!chart || candles.length === 0) return;
    chart.priceScale('right').setAutoScale(true);
    seriesRef.current?.priceScale().setAutoScale(true);
    chart.priceScale('right').applyOptions({
      autoScale: true,
      scaleMargins: { top: 0.14, bottom: 0.22 },
    });
    chart.priceScale('vol').applyOptions({
      autoScale: true,
      visible: false,
      scaleMargins: { top: 0.8, bottom: 0 },
    });
    chart.timeScale().setVisibleLogicalRange({
      from: Math.max(0, candles.length - 85),
      to: candles.length + 5,
    });
    requestAnimationFrame(drawProfiles);
  }, [candles.length, drawProfiles]);

  useEffect(() => {
    const host = hostRef.current;
    if (!host) return;
    const chart = createChart(host, {
      width: Math.max(120, host.clientWidth),
      height: Math.max(120, host.clientHeight),
      layout: {
        background: { type: ColorType.Solid, color: '#FFFFFF' },
        textColor: '#44475B',
        fontFamily: '"JetBrains Mono", monospace',
        fontSize: 10,
      },
      grid: {
        vertLines: { color: '#F3F4F6' },
        horzLines: { color: '#F3F4F6' },
      },
      crosshair: { mode: CrosshairMode.Normal },
      rightPriceScale: { autoScale: true, borderColor: '#ECEDF0', scaleMargins: { top: 0.14, bottom: 0.22 } },
      timeScale: { borderColor: '#ECEDF0', timeVisible: true, secondsVisible: false, rightOffset: 6 },
      handleScroll: { mouseWheel: true, pressedMouseMove: true },
      handleScale: { mouseWheel: true, pinch: true, axisPressedMouseMove: true },
    });
    const series = chart.addSeries(CandlestickSeries, {
      priceScaleId: 'right',
      upColor: '#00B386',
      downColor: '#EB5B3C',
      borderVisible: false,
      wickUpColor: '#00B386',
      wickDownColor: '#EB5B3C',
    });
    const vol = chart.addSeries(HistogramSeries, {
      priceFormat: { type: 'volume' },
      priceScaleId: 'vol',
    });
    chart.priceScale('vol').applyOptions({
      scaleMargins: { top: 0.8, bottom: 0 },
      visible: false,
    });
    const markers = createSeriesMarkers(series, []);
    chartRef.current = chart;
    seriesRef.current = series;
    volRef.current = vol;
    markersRef.current = markers;

    const onVisibleChange = () => requestAnimationFrame(drawProfiles);
    chart.timeScale().subscribeVisibleLogicalRangeChange(onVisibleChange);
    chart.subscribeCrosshairMove(onVisibleChange);

    const ro = new ResizeObserver((entries) => {
      const r = entries[0]?.contentRect;
      if (r && r.width > 0 && r.height > 0) {
        chart.applyOptions({ width: r.width, height: r.height });
        requestAnimationFrame(drawProfiles);
      }
    });
    ro.observe(host);
    return () => {
      chart.timeScale().unsubscribeVisibleLogicalRangeChange(onVisibleChange);
      chart.unsubscribeCrosshairMove(onVisibleChange);
      ro.disconnect();
      chart.remove();
      chartRef.current = null;
      seriesRef.current = null;
      volRef.current = null;
      markersRef.current = null;
      hlLinesRef.current = [];
    };
  }, [drawProfiles]);

  useEffect(() => {
    const series = seriesRef.current;
    const vol = volRef.current;
    const chart = chartRef.current;
    if (!series || !vol || !chart || candles.length === 0) return;

    const shift = (t: number) => (t + IST_OFFSET_SEC) as UTCTimestamp;
    const seen = new Set<number>();
    const clean = candles
      .filter((c) => Number.isFinite(c.time) && Number.isFinite(c.open) && Number.isFinite(c.high) && Number.isFinite(c.low) && Number.isFinite(c.close) && c.high > 0)
      .sort((a, b) => a.time - b.time)
      .filter((c) => {
        const ts = Number(shift(c.time));
        if (seen.has(ts)) return false;
        seen.add(ts);
        return true;
      });
    if (clean.length === 0) return;

    try {
      series.setData(
        clean.map((c) => ({
          time: shift(c.time),
          open: c.open,
          high: Math.max(c.open, c.close, c.high, c.low),
          low: Math.min(c.open, c.close, c.high, c.low),
          close: c.close,
        }))
      );
    } catch {
      return;
    }

    try {
      if (showMarkings) {
        vol.setData(
          clean.map((c, idx) => {
            const start = Math.max(0, idx - 19);
            let sum = 0;
            let count = 0;
            for (let k = start; k <= idx; k++) {
              const v = clean[k].volume;
              if (v > 0) {
                sum += v;
                count += 1;
              }
            }
            const avg = count > 0 ? sum / count : 0;
            const isSpike = avg > 0 && c.volume >= avg * 1.6;
            const isUp = c.close >= c.open;
            return {
              time: shift(c.time),
              value: Number.isFinite(c.volume) && c.volume >= 0 ? c.volume : 0,
              color: isSpike
                ? isUp
                  ? '#047857'
                  : '#DC2626'
                : isUp
                ? 'rgba(0, 179, 134, 0.45)'
                : 'rgba(235, 91, 60, 0.42)',
            };
          })
        );
      } else {
        vol.setData([]);
      }
    } catch {
      vol.setData([]);
    }

    for (const ln of hlLinesRef.current) series.removePriceLine(ln);
    hlLinesRef.current = [];

    if (showMarkings) {
      const levels = computeLastNDaysLevels(clean, 2);
      const today = levels[0];
      if (today) {
        hlLinesRef.current.push(
          series.createPriceLine({
            price: today.high,
            color: '#047857',
            lineWidth: 1,
            lineStyle: LineStyle.Solid,
            axisLabelVisible: true,
            title: 'H',
          }),
          series.createPriceLine({
            price: today.low,
            color: '#B91C1C',
            lineWidth: 1,
            lineStyle: LineStyle.Solid,
            axisLabelVisible: true,
            title: 'L',
          })
        );
      }

      // Deduplicate strictly: max 1 marker per candle timestamp (Trap priority 2 > Pattern 1)
      const markerByTime = new Map<number, { priority: number; marker: SeriesMarker<Time> }>();
      const putMarker = (tsSec: number, priority: number, marker: SeriesMarker<Time>) => {
        const existing = markerByTime.get(tsSec);
        if (!existing || priority > existing.priority) {
          markerByTime.set(tsSec, { priority, marker });
        }
      };

      detectCandlePatterns(clean)
        .filter((p) => p.bias !== 'neutral')
        .slice(-8)
        .forEach((p) => {
          putMarker(p.time, 1, {
            time: shift(p.time),
            position: p.bias === 'bullish' ? 'belowBar' : 'aboveBar',
            color: p.bias === 'bullish' ? '#00B386' : '#EB5B3C',
            shape: p.bias === 'bullish' ? 'arrowUp' : 'arrowDown',
            text: p.shortTag,
            size: 1,
          });
        });

      detectCandleTraps(clean)
        .slice(-5)
        .forEach((tr) => {
          putMarker(tr.time, 2, {
            time: shift(tr.time),
            position: tr.type === 'bear_trap' ? 'belowBar' : 'aboveBar',
            color: tr.type === 'bear_trap' ? '#0D9488' : '#D97706',
            shape: 'circle',
            text: tr.type === 'bear_trap' ? 'BT' : 'ST',
            size: 1,
          });
        });

      try {
        const combined = Array.from(markerByTime.values())
          .map((e) => e.marker)
          .filter((m) => seen.has(Number(m.time)))
          .sort((a, b) => Number(a.time) - Number(b.time));
        markersRef.current?.setMarkers(combined);
      } catch {
        markersRef.current?.setMarkers([]);
      }
    } else {
      markersRef.current?.setMarkers([]);
    }

    const key = `${contractKey ?? sym}:${tf}`;
    if (lastKeyRef.current !== key) {
      lastKeyRef.current = key;
      const unlockAndFit = () => {
        if (chartRef.current !== chart) return;
        chart.priceScale('right').setAutoScale(true);
        series.priceScale().setAutoScale(true);
        chart.priceScale('right').applyOptions({
          autoScale: true,
          scaleMargins: { top: 0.14, bottom: 0.22 },
        });
        chart.priceScale('vol').applyOptions({
          autoScale: true,
          visible: false,
          scaleMargins: { top: 0.8, bottom: 0 },
        });
        chart.timeScale().setVisibleLogicalRange({
          from: Math.max(0, clean.length - 85),
          to: clean.length + 5,
        });
        drawProfiles();
      };
      unlockAndFit();
      requestAnimationFrame(unlockAndFit);
    } else {
      requestAnimationFrame(drawProfiles);
    }
  }, [candles, sym, tf, contractKey, showMarkings, paneFrvp, paneSvp, drawProfiles]);

  const last = candles[candles.length - 1];
  const prev = candles[candles.length - 2];
  const up = last && prev ? last.close >= prev.close : true;

  return (
    <div
      onMouseDown={() => onFocusPane?.()}
      className={`flex flex-col h-full min-h-[160px] bg-white overflow-hidden transition-shadow ${
        isActive ? 'ring-2 ring-inset ring-[#00B386]' : ''
      }`}
    >
      <div className="h-8 px-2 border-b border-[#ECEDF0] bg-[#FAFBFC] flex items-center justify-between gap-1.5 shrink-0">
        <div className="flex items-center gap-1 min-w-0">
          <span
            className={`px-1 py-px rounded text-[9px] font-mono font-bold ${
              isActive ? 'bg-[#008B68] text-white' : 'bg-[#E5E7EB] text-[#475467]'
            }`}
          >
            {paneIndex}
          </span>
          {contractKey ? (
            <div className="flex items-center gap-1.5 min-w-0">
              {badgeText && (
                <span
                  className={`px-1.5 py-0.5 rounded text-[9px] font-bold whitespace-nowrap ${
                    badgeTone === 'ce'
                      ? 'bg-[#EBFCF7] text-[#008B68]'
                      : badgeTone === 'pe'
                      ? 'bg-[#FEF2F0] text-[#C94126]'
                      : 'bg-[#EEF2FF] text-[#4338CA]'
                  }`}
                >
                  {badgeText}
                </span>
              )}
              <span className="text-[11px] font-semibold text-[#1E2233] truncate">
                {contractLabel || 'Option Contract'}
              </span>
            </div>
          ) : (
            <select
              value={sym}
              onChange={(e) => {
                // Independent per-pane symbol change (never overwrites Chart #1!)
                setCandles([]);
                setContractError(null);
                setSym(e.target.value as SymbolId);
              }}
              aria-label={`Chart ${paneIndex} symbol`}
              className="text-[11px] font-semibold text-[#1E2233] bg-white border border-[#E4E7EC] rounded px-1 py-0.5 focus:outline-none focus:border-[#00B386] cursor-pointer"
            >
              {SYMS.map((s) => (
                <option key={s} value={s}>
                  {SYMBOL_CATALOG[s].shortName}
                </option>
              ))}
            </select>
          )}
          <div className="flex items-center gap-0.5">
            {TFS.map((t) => (
              <button
                key={t}
                type="button"
                onClick={() => setTf(t)}
                className={`px-1.5 py-0.5 text-[10px] font-mono rounded cursor-pointer ${
                  tf === t ? 'bg-[#EBFCF7] text-[#008B68] font-semibold' : 'text-[#667085] hover:bg-[#ECEFF3]'
                }`}
              >
                {t}
              </button>
            ))}
          </div>
          {showMarkings && (
            <div className="hidden sm:flex items-center gap-0.5 ml-0.5">
              <button
                type="button"
                onClick={() => setPaneSvp((v) => !v)}
                title="Toggle Session Range Volume Profile (SVP) on this pane"
                className={`px-1 py-0.5 text-[9px] font-bold rounded cursor-pointer ${
                  paneSvp ? 'bg-[#E0E7FF] text-[#4338CA]' : 'text-[#98A2B3] hover:bg-[#ECEFF3]'
                }`}
              >
                SVP
              </button>
              <button
                type="button"
                onClick={() => setPaneFrvp((v) => !v)}
                title="Toggle Fixed Range Volume Profile (FRVP) on this pane"
                className={`px-1 py-0.5 text-[9px] font-bold rounded cursor-pointer ${
                  paneFrvp ? 'bg-[#CCFBF1] text-[#0F766E]' : 'text-[#98A2B3] hover:bg-[#ECEFF3]'
                }`}
              >
                FRVP
              </button>
            </div>
          )}
        </div>
        <div className="flex items-center gap-1.5 font-mono text-[11px] tabular-nums shrink-0">
          {source === 'upstox_live' && (
            <span className="h-1.5 w-1.5 rounded-full bg-[#00B386]" title="Upstox live candles" />
          )}
          {last && (
            <span className={`font-semibold ${up ? 'text-[#008B68]' : 'text-[#C94126]'}`}>
              {formatPrice(last.close)}
            </span>
          )}
          <button
            type="button"
            onClick={(e) => {
              e.stopPropagation();
              handleFitPane();
            }}
            title="Auto-scale price & reset zoom on this pane"
            className="px-1 py-0.5 rounded text-[9px] font-sans font-semibold text-[#667085] hover:text-[#008B68] hover:bg-[#EBFCF7] cursor-pointer"
          >
            <Maximize2 className="w-3 h-3" />
          </button>
          {onPromoteToMain && (
            <button
              type="button"
              onClick={(e) => {
                e.stopPropagation();
                onPromoteToMain(sym, tf);
              }}
              title={`Open ${SYMBOL_CATALOG[sym].shortName} on Main Chart #1 (with Option Chain)`}
              className="p-0.5 rounded text-[#667085] hover:text-[#008B68] hover:bg-[#EBFCF7] cursor-pointer"
            >
              <ArrowUpRight className="w-3.5 h-3.5" />
            </button>
          )}
        </div>
      </div>
      <div className="relative flex-1 min-h-0 w-full">
        <div ref={hostRef} className="absolute inset-0 w-full h-full" />
        <canvas ref={canvasRef} className="absolute inset-0 w-full h-full pointer-events-none z-10" />
        {candles.length === 0 && (
          <div className="absolute inset-0 z-20 flex items-center justify-center bg-white/90 text-[11px] text-[#667085]">
            {contractError ?? (contractKey ? 'Loading option candles…' : `Loading ${SYMBOL_CATALOG[sym].shortName}…`)}
          </div>
        )}
      </div>
    </div>
  );
}
