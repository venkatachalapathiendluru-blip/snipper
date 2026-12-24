import { useEffect, useRef } from 'react';
import {
  AreaSeries,
  ColorType,
  createChart,
  LineStyle,
  type UTCTimestamp,
} from 'lightweight-charts';
import type { EquityPoint } from '../types/trading';

interface EquityChartProps {
  points: EquityPoint[];
  startingCapital: number;
}

const IST_OFFSET_SEC = 5.5 * 3600;

export function EquityChart({ points, startingCapital }: EquityChartProps) {
  const containerRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const container = containerRef.current;
    if (!container || points.length === 0) return;

    const chart = createChart(container, {
      width: container.clientWidth,
      height: container.clientHeight,
      layout: {
        background: { type: ColorType.Solid, color: '#FFFFFF' },
        textColor: '#7C7E8C',
        fontFamily: '"JetBrains Mono", monospace',
        fontSize: 11,
      },
      grid: {
        vertLines: { color: '#F2F4F7' },
        horzLines: { color: '#F2F4F7' },
      },
      rightPriceScale: {
        borderColor: '#ECEDF0',
      },
      timeScale: {
        borderColor: '#ECEDF0',
        timeVisible: true,
        secondsVisible: false,
      },
    });

    const isPositive = points[points.length - 1].equity >= startingCapital;
    const areaSeries = chart.addSeries(AreaSeries, {
      lineColor: isPositive ? '#00B386' : '#EB5B3C',
      topColor: isPositive ? 'rgba(0, 208, 156, 0.22)' : 'rgba(235, 91, 60, 0.20)',
      bottomColor: 'rgba(255, 255, 255, 0.0)',
      lineWidth: 2,
      priceFormat: { type: 'price', precision: 0, minMove: 1 },
    });

    const seen = new Set<number>();
    const seriesData: Array<{ time: UTCTimestamp; value: number }> = [];
    for (const pt of points) {
      let ts = pt.time + IST_OFFSET_SEC;
      while (seen.has(ts)) ts += 60;
      seen.add(ts);
      seriesData.push({ time: ts as UTCTimestamp, value: pt.equity });
    }
    areaSeries.setData(seriesData);

    areaSeries.createPriceLine({
      price: startingCapital,
      color: '#B4B9C5',
      lineWidth: 1,
      lineStyle: LineStyle.Dashed,
      axisLabelVisible: true,
      title: 'Base',
    });

    chart.timeScale().fitContent();

    const ro = new ResizeObserver((entries) => {
      const rect = entries[0]?.contentRect;
      if (rect && rect.width > 0 && rect.height > 0) {
        chart.applyOptions({ width: rect.width, height: rect.height });
      }
    });
    ro.observe(container);

    return () => {
      ro.disconnect();
      chart.remove();
    };
  }, [points, startingCapital]);

  if (points.length === 0) {
    return (
      <div className="h-[240px] flex items-center justify-center text-sm text-[#7C7E8C] bg-white rounded-lg border border-[#ECEDF0]">
        Enable at least one strategy to generate an equity curve.
      </div>
    );
  }

  return <div ref={containerRef} className="w-full h-[240px]" />;
}
