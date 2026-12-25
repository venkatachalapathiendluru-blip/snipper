import { useEffect, useRef, useState } from 'react';
import {
  CandlestickSeries,
  ColorType,
  createChart,
  CrosshairMode,
  LineStyle,
  type IChartApi,
  type ISeriesApi,
  type UTCTimestamp,
} from 'lightweight-charts';
import { SYMBOL_CATALOG, type Candle, type SymbolId, type TimeframeId } from '../types/trading';
import { computeLastNDaysLevels, formatPrice } from '../engine/indicators';

interface MiniChartPaneProps {
  defaultSymbol: SymbolId;
  defaultTimeframe?: TimeframeId;
  onSelectSymbol?: (sym: SymbolId) => void;
}

const IST_OFFSET_SEC = 5.5 * 3600;
const SYMS: SymbolId[] = ['NIFTY50', 'BANKNIFTY', 'SENSEX', 'INDIAVIX', 'CRUDEOIL', 'GOLD', 'USDINR'];
const TFS: TimeframeId[] = ['5m', '15m', '1h'];

export function MiniChartPane({
  defaultSymbol,
  defaultTimeframe = '5m',
  onSelectSymbol,
}: MiniChartPaneProps) {
  const [sym, setSym] = useState<SymbolId>(defaultSymbol);
  const [tf, setTf] = useState<TimeframeId>(defaultTimeframe);
  const [candles, setCandles] = useState<Candle[]>([]);
  const [source, setSource] = useState<string>('');
  const hostRef = useRef<HTMLDivElement>(null);
  const chartRef = useRef<IChartApi | null>(null);
  const seriesRef = useRef<ISeriesApi<'Candlestick'> | null>(null);
  const hlLinesRef = useRef<Array<ReturnType<ISeriesApi<'Candlestick'>['createPriceLine']>>>([]);
  const lastKeyRef = useRef('');

  useEffect(() => {
    let active = true;
    const load = async () => {
      try {
        const resp = await fetch(
          `/api/nifty/history?symbol=${encodeURIComponent(sym)}&interval=${encodeURIComponent(tf)}&range=5d`
        );
        if (!resp.ok) return;
        const data = (await resp.json()) as { candles?: Candle[]; source?: string };
        if (active && Array.isArray(data.candles)) {
          setCandles(data.candles);
          setSource(data.source ?? '');
        }
      } catch {
        // keep last candles
      }
    };
    void load();
    const id = window.setInterval(() => void load(), 6000);
    return () => {
      active = false;
      window.clearInterval(id);
    };
  }, [sym, tf]);

  useEffect(() => {
    const host = hostRef.current;
    if (!host) return;
    const chart = createChart(host, {
      width: host.clientWidth,
      height: host.clientHeight,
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
      rightPriceScale: { borderColor: '#ECEDF0', scaleMargins: { top: 0.12, bottom: 0.08 } },
      timeScale: { borderColor: '#ECEDF0', timeVisible: true, secondsVisible: false, rightOffset: 6 },
      handleScroll: { mouseWheel: true, pressedMouseMove: true },
      handleScale: { mouseWheel: true, pinch: true, axisPressedMouseMove: true },
    });
    const series = chart.addSeries(CandlestickSeries, {
      upColor: '#00B386',
      downColor: '#EB5B3C',
      borderVisible: false,
      wickUpColor: '#00B386',
      wickDownColor: '#EB5B3C',
    });
    chartRef.current = chart;
    seriesRef.current = series;

    const ro = new ResizeObserver((entries) => {
      const r = entries[0]?.contentRect;
      if (r && r.width > 0 && r.height > 0) {
        chart.applyOptions({ width: r.width, height: r.height });
      }
    });
    ro.observe(host);
    return () => {
      ro.disconnect();
      chart.remove();
      chartRef.current = null;
      seriesRef.current = null;
      hlLinesRef.current = [];
    };
  }, []);

  useEffect(() => {
    const series = seriesRef.current;
    const chart = chartRef.current;
    if (!series || !chart || candles.length === 0) return;

    series.setData(
      candles.map((c) => ({
        time: (c.time + IST_OFFSET_SEC) as UTCTimestamp,
        open: c.open,
        high: c.high,
        low: c.low,
        close: c.close,
      }))
    );

    // Clear old solid H/L lines and re-add Today's solid High/Low lines
    for (const ln of hlLinesRef.current) series.removePriceLine(ln);
    hlLinesRef.current = [];
    const levels = computeLastNDaysLevels(candles, 2);
    const today = levels[0];
    if (today) {
      hlLinesRef.current.push(
        series.createPriceLine({
          price: today.high,
          color: '#047857',
          lineWidth: 1,
          lineStyle: LineStyle.Solid,
          axisLabelVisible: true,
          title: 'High',
        }),
        series.createPriceLine({
          price: today.low,
          color: '#B91C1C',
          lineWidth: 1,
          lineStyle: LineStyle.Solid,
          axisLabelVisible: true,
          title: 'Low',
        })
      );
    }

    const key = `${sym}:${tf}`;
    if (lastKeyRef.current !== key) {
      lastKeyRef.current = key;
      chart.timeScale().setVisibleLogicalRange({
        from: Math.max(0, candles.length - 85),
        to: candles.length + 5,
      });
    }
  }, [candles, sym, tf]);

  const last = candles[candles.length - 1];
  const prev = candles[candles.length - 2];
  const up = last && prev ? last.close >= prev.close : true;

  return (
    <div className="flex flex-col h-full min-h-[200px] bg-white border border-[#ECEDF0] rounded-lg overflow-hidden">
      <div className="h-8 px-2.5 border-b border-[#ECEDF0] bg-[#FAFBFC] flex items-center justify-between gap-2 shrink-0">
        <div className="flex items-center gap-1.5 min-w-0">
          <select
            value={sym}
            onChange={(e) => {
              const next = e.target.value as SymbolId;
              setSym(next);
              onSelectSymbol?.(next);
            }}
            aria-label="Chart symbol"
            className="text-xs font-semibold text-[#1E2233] bg-transparent focus:outline-none cursor-pointer"
          >
            {SYMS.map((s) => (
              <option key={s} value={s}>
                {SYMBOL_CATALOG[s].shortName}
              </option>
            ))}
          </select>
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
        </div>
      </div>
      <div ref={hostRef} className="flex-1 min-h-0 w-full" />
    </div>
  );
}
