import type { Candle, TradeRecord } from '../types/trading';
import { formatIstDateTime } from '../engine/indicators';

/**
 * Parses uploaded OHLCV CSV files exported from TradingView, NSE, or Upstox.
 * Supports Unix epoch timestamps (s/ms) as well as ISO / YYYY-MM-DD dates.
 */
export function parseOhlcvCsv(csvText: string): { candles: Candle[]; error?: string } {
  const lines = csvText
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter((line) => line.length > 0);

  if (lines.length < 25) {
    return { candles: [], error: 'CSV must contain a header row and at least 24 OHLCV rows.' };
  }

  const headers = lines[0]
    .split(',')
    .map((h) => h.trim().replace(/^"|"$/g, '').toLowerCase());

  const findIdx = (names: string[]) =>
    headers.findIndex((h) => names.some((n) => h === n || h.includes(n)));

  const timeIdx = findIdx(['time', 'date', 'timestamp']);
  const openIdx = findIdx(['open']);
  const highIdx = findIdx(['high']);
  const lowIdx = findIdx(['low']);
  const closeIdx = findIdx(['close', 'ltp']);
  const volIdx = findIdx(['volume', 'vol']);

  if (timeIdx === -1 || openIdx === -1 || highIdx === -1 || lowIdx === -1 || closeIdx === -1) {
    return {
      candles: [],
      error: 'CSV header must include time/date, open, high, low, and close columns.',
    };
  }

  const parsed: Candle[] = [];
  for (let i = 1; i < lines.length; i++) {
    const cols = lines[i].split(',').map((v) => v.trim().replace(/^"|"$/g, ''));
    if (cols.length < 5) continue;

    const rawTime = cols[timeIdx];
    let timeSec = Number.NaN;

    if (/^\d{9,13}$/.test(rawTime)) {
      const n = Number(rawTime);
      timeSec = n > 1e11 ? Math.floor(n / 1000) : Math.floor(n);
    } else {
      const d = Date.parse(rawTime);
      if (Number.isFinite(d)) {
        timeSec = Math.floor(d / 1000);
      }
    }

    const open = Number(cols[openIdx]);
    const high = Number(cols[highIdx]);
    const low = Number(cols[lowIdx]);
    const close = Number(cols[closeIdx]);
    const rawVol = volIdx >= 0 ? Number(cols[volIdx]) : 0;

    if (
      !Number.isFinite(timeSec) ||
      !Number.isFinite(open) ||
      !Number.isFinite(high) ||
      !Number.isFinite(low) ||
      !Number.isFinite(close) ||
      high < low ||
      open <= 0
    ) {
      continue;
    }

    parsed.push({
      time: timeSec,
      open: Number(open.toFixed(2)),
      high: Number(high.toFixed(2)),
      low: Number(low.toFixed(2)),
      close: Number(close.toFixed(2)),
      volume: Number.isFinite(rawVol) && rawVol > 0 ? Math.round(rawVol) : Math.round((high - low) * 1800),
      volumeEstimated: !(Number.isFinite(rawVol) && rawVol > 0),
    });
  }

  if (parsed.length < 20) {
    return { candles: [], error: 'Fewer than 20 valid OHLCV rows could be parsed from this file.' };
  }

  parsed.sort((a, b) => a.time - b.time);
  const seen = new Set<number>();
  const deduped: Candle[] = [];
  for (const c of parsed) {
    if (!seen.has(c.time)) {
      seen.add(c.time);
      deduped.push(c);
    }
  }

  return { candles: deduped.slice(-1000) };
}

function triggerCsvDownload(filename: string, content: string): void {
  const blob = new Blob([content], { type: 'text/csv;charset=utf-8;' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  URL.revokeObjectURL(url);
}

export function downloadCandlesCsv(candles: Candle[], symbol: string, interval: string): void {
  const header = 'time,datetime_ist,open,high,low,close,volume';
  const rows = candles.map(
    (c) =>
      `${c.time},"${formatIstDateTime(c.time)}",${c.open},${c.high},${c.low},${c.close},${c.volume}`
  );
  triggerCsvDownload(`${symbol}_${interval}_historical.csv`, [header, ...rows].join('\n'));
}

export function downloadTradesCsv(trades: TradeRecord[], symbol: string): void {
  const header =
    'id,strategy,direction,entry_time_ist,exit_time_ist,entry_price,exit_price,stop_loss,take_profit,qty,points,gross_pnl,brokerage,net_pnl,r_multiple,outcome,exit_reason';
  const rows = trades.map(
    (t) =>
      `${t.id},"${t.strategyName}",${t.direction},"${formatIstDateTime(t.entryTime)}","${formatIstDateTime(t.exitTime)}",${t.entryPrice},${t.exitPrice},${t.stopLoss},${t.takeProfit},${t.quantity},${t.points},${t.grossPnl},${t.brokerage},${t.netPnl},${t.rMultiple},${t.outcome},${t.exitReason}`
  );
  triggerCsvDownload(`${symbol}_backtest_trades.csv`, [header, ...rows].join('\n'));
}
