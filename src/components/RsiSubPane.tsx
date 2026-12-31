import { useEffect, useMemo, useRef } from 'react';
import { computeRSI, computeRSISignal } from '../engine/indicators';
import type { Candle } from '../types/trading';

interface RsiSubPaneProps {
  candles: Candle[];
  visibleFrom: number;
  visibleTo: number;
  period?: number;
  height?: number;
  rightAxisWidth?: number;
  onClose?: () => void;
}

export function RsiSubPane({
  candles,
  visibleFrom,
  visibleTo,
  period = 14,
  height = 112,
  rightAxisWidth = 62,
  onClose,
}: RsiSubPaneProps) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const hostRef = useRef<HTMLDivElement>(null);

  const { rsi, signal, latestRsi, latestSig } = useMemo(() => {
    const closes = candles.map((c) => c.close);
    const rsiArr = computeRSI(closes, period);
    const sigArr = computeRSISignal(rsiArr, 9);
    const lastR = [...rsiArr].reverse().find((v) => v !== null) ?? null;
    const lastS = [...sigArr].reverse().find((v) => v !== null) ?? null;
    return { rsi: rsiArr, signal: sigArr, latestRsi: lastR, latestSig: lastS };
  }, [candles, period]);

  const cue = useMemo(() => {
    if (latestRsi === null) return { text: 'Warming up', tone: 'text-[#667085]', bg: 'bg-[#F3F4F6]' };
    if (latestRsi >= 70) return { text: 'Overbought · Watch PE', tone: 'text-[#B91C1C]', bg: 'bg-[#FEE2E2]' };
    if (latestRsi <= 30) return { text: 'Oversold · Watch CE', tone: 'text-[#047857]', bg: 'bg-[#D1FAE5]' };
    if (latestRsi >= 60) return { text: 'Bullish Momentum · CE', tone: 'text-[#047857]', bg: 'bg-[#EBFCF7]' };
    if (latestRsi <= 40) return { text: 'Bearish Momentum · PE', tone: 'text-[#B91C1C]', bg: 'bg-[#FEF2F0]' };
    return { text: 'Neutral Zone (40–60)', tone: 'text-[#475467]', bg: 'bg-[#F3F4F6]' };
  }, [latestRsi]);

  useEffect(() => {
    const draw = () => {
      const canvas = canvasRef.current;
      const host = hostRef.current;
      if (!canvas || !host) return;
      const w = host.clientWidth;
      const h = host.clientHeight;
      if (w <= 0 || h <= 0) return;

      const dpr = Math.min(window.devicePixelRatio || 1, 2);
      if (canvas.width !== Math.floor(w * dpr) || canvas.height !== Math.floor(h * dpr)) {
        canvas.width = Math.floor(w * dpr);
        canvas.height = Math.floor(h * dpr);
      }
      const ctx = canvas.getContext('2d');
      if (!ctx) return;
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      ctx.clearRect(0, 0, w, h);

      const rightAxisW = Math.max(48, Math.min(96, Math.round(rightAxisWidth)));
      const plotW = Math.max(1, w - rightAxisW);
      const topPad = 10;
      const botPad = 8;
      const plotH = Math.max(1, h - topPad - botPad);
      const yFor = (val: number) => topPad + ((100 - Math.max(0, Math.min(100, val))) / 100) * plotH;

      // Soft shaded overbought (70-100) and oversold (0-30) zones
      ctx.fillStyle = 'rgba(235, 91, 60, 0.06)';
      ctx.fillRect(0, yFor(100), plotW, yFor(70) - yFor(100));
      ctx.fillStyle = 'rgba(0, 179, 134, 0.06)';
      ctx.fillRect(0, yFor(30), plotW, yFor(0) - yFor(30));

      // Solid horizontal reference lines (70 / 50 / 30) — NO dots or dashes
      const levels = [
        { val: 70, color: '#DC2626', alpha: 0.45 },
        { val: 50, color: '#64748B', alpha: 0.35 },
        { val: 30, color: '#059669', alpha: 0.45 },
      ];
      ctx.font = '600 10px "JetBrains Mono", monospace';
      for (const lv of levels) {
        const y = Math.round(yFor(lv.val)) + 0.5;
        ctx.beginPath();
        ctx.strokeStyle = lv.color;
        ctx.globalAlpha = lv.alpha;
        ctx.lineWidth = lv.val === 50 ? 1 : 1.1;
        ctx.moveTo(0, y);
        ctx.lineTo(plotW, y);
        ctx.stroke();
        ctx.globalAlpha = 1;
        ctx.fillStyle = lv.color;
        ctx.fillText(String(lv.val), plotW + 10, y + 3.5);
      }

      const total = candles.length;
      if (total === 0) return;
      const from = Math.max(0, Math.floor(visibleFrom));
      const to = Math.min(total - 1, Math.ceil(visibleTo));
      const span = Math.max(1, visibleTo - visibleFrom);
      const xFor = (idx: number) => ((idx - visibleFrom) / span) * plotW;

      // Signal line (EMA 9 of RSI)
      ctx.beginPath();
      ctx.strokeStyle = '#F59E0B';
      ctx.lineWidth = 1.25;
      let started = false;
      for (let i = from; i <= to; i++) {
        const v = signal[i];
        if (v === null) continue;
        const x = xFor(i);
        const y = yFor(v);
        if (!started) {
          ctx.moveTo(x, y);
          started = true;
        } else {
          ctx.lineTo(x, y);
        }
      }
      ctx.stroke();

      // Main RSI(14) line
      ctx.beginPath();
      ctx.strokeStyle = '#4F46E5';
      ctx.lineWidth = 1.7;
      started = false;
      for (let i = from; i <= to; i++) {
        const v = rsi[i];
        if (v === null) continue;
        const x = xFor(i);
        const y = yFor(v);
        if (!started) {
          ctx.moveTo(x, y);
          started = true;
        } else {
          ctx.lineTo(x, y);
        }
      }
      ctx.stroke();

      // Live value marker pill on right axis
      if (latestRsi !== null) {
        const ly = yFor(latestRsi);
        const pillColor = latestRsi >= 70 ? '#B91C1C' : latestRsi <= 30 ? '#047857' : '#4F46E5';
        ctx.fillStyle = pillColor;
        ctx.fillRect(plotW + 2, ly - 8, 46, 16);
        ctx.fillStyle = '#FFFFFF';
        ctx.font = '700 10px "JetBrains Mono", monospace';
        ctx.fillText(latestRsi.toFixed(1), plotW + 9, ly + 3.5);
      }

      // Subtle right divider
      ctx.beginPath();
      ctx.strokeStyle = '#ECEDF0';
      ctx.lineWidth = 1;
      ctx.moveTo(plotW + 0.5, 0);
      ctx.lineTo(plotW + 0.5, h);
      ctx.stroke();
    };

    draw();
    const ro = new ResizeObserver(draw);
    if (hostRef.current) ro.observe(hostRef.current);
    return () => ro.disconnect();
  }, [candles.length, rsi, signal, latestRsi, visibleFrom, visibleTo, rightAxisWidth]);

  return (
    <div
      className="border-t border-[#ECEDF0] bg-white flex flex-col shrink-0 select-none"
      style={{ height }}
    >
      <div className="h-6 px-3 flex items-center justify-between gap-2 text-[10px] border-b border-[#F3F4F6]">
        <div className="flex items-center gap-2 font-mono tabular-nums">
          <span className="font-sans font-semibold text-[#1E2233]">RSI ({period})</span>
          <span className="text-[#4F46E5] font-semibold">
            {latestRsi !== null ? latestRsi.toFixed(2) : '—'}
          </span>
          <span className="text-[#D97706]">
            Sig {latestSig !== null ? latestSig.toFixed(2) : '—'}
          </span>
          <span className={`font-sans font-semibold px-1.5 py-0.5 rounded ${cue.bg} ${cue.tone}`}>
            {cue.text}
          </span>
        </div>
        {onClose && (
          <button
            type="button"
            onClick={onClose}
            className="text-[#7C7E8C] hover:text-[#1E2233] cursor-pointer px-1"
            aria-label="Hide RSI"
          >
            ×
          </button>
        )}
      </div>
      <div ref={hostRef} className="relative flex-1 min-h-0">
        <canvas ref={canvasRef} className="absolute inset-0 w-full h-full" />
      </div>
    </div>
  );
}
