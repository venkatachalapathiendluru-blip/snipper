import { useEffect, useRef, useState, type ChangeEvent } from 'react';
import { Upload, Download, RefreshCw, ShieldCheck, KeyRound, Database } from 'lucide-react';
import type { Candle, HistoryResponse, UpstoxStatus } from '../types/trading';
import { formatIstDateTime, formatPrice } from '../engine/indicators';
import { downloadCandlesCsv, parseOhlcvCsv } from '../utils/csv';

interface DataUpstoxViewProps {
  history: HistoryResponse | null;
  onRefreshHistory: () => void;
  onImportCsvCandles: (candles: Candle[], filename: string) => void;
  loading: boolean;
}

export function DataUpstoxView({
  history,
  onRefreshHistory,
  onImportCsvCandles,
  loading,
}: DataUpstoxViewProps) {
  const fileInputRef = useRef<HTMLInputElement>(null);
  const [uploadError, setUploadError] = useState<string | null>(null);
  const [uploadSuccess, setUploadSuccess] = useState<string | null>(null);

  const [upstoxStatus, setUpstoxStatus] = useState<UpstoxStatus | null>(null);
  const [authMessage, setAuthMessage] = useState<string | null>(null);
  const [checkingUpstox, setCheckingUpstox] = useState(false);

  const fetchUpstoxStatus = async () => {
    setCheckingUpstox(true);
    try {
      const resp = await fetch('/api/upstox/status');
      if (resp.ok) {
        const data = (await resp.json()) as UpstoxStatus;
        setUpstoxStatus(data);
      }
    } finally {
      setCheckingUpstox(false);
    }
  };

  useEffect(() => {
    fetchUpstoxStatus();
  }, []);

  const handleFileUpload = (e: ChangeEvent<HTMLInputElement>) => {
    setUploadError(null);
    setUploadSuccess(null);
    const file = e.target.files?.[0];
    if (!file) return;

    const reader = new FileReader();
    reader.onload = () => {
      const text = String(reader.result ?? '');
      const result = parseOhlcvCsv(text);
      if (result.error) {
        setUploadError(result.error);
        return;
      }
      onImportCsvCandles(result.candles, file.name);
      setUploadSuccess(`Loaded ${result.candles.length} OHLCV candles from ${file.name}.`);
    };
    reader.onerror = () => {
      setUploadError('Unable to read the selected CSV file.');
    };
    reader.readAsText(file);
    e.target.value = '';
  };

  const handleRequestAuthUrl = async () => {
    setAuthMessage(null);
    try {
      const resp = await fetch('/api/upstox/auth-url', { method: 'POST' });
      const json = (await resp.json()) as { authUrl?: string; error?: string };
      if (!resp.ok) {
        setAuthMessage(json.error ?? 'Upstox keys are optional and not configured yet.');
        return;
      }
      setAuthMessage(`OAuth URL ready: ${json.authUrl}`);
    } catch {
      setAuthMessage('Could not reach /api/upstox/auth-url.');
    }
  };

  const candles = history?.candles ?? [];
  const previewRows = [...candles].reverse().slice(0, 15);

  return (
    <div className="space-y-6">
      <div className="border-b border-[#ECEDF0] pb-4">
        <h1 className="text-2xl font-semibold tracking-tight text-[#1E2233]">
          Historical Data &amp; Upstox API
        </h1>
        <p className="mt-1 text-sm text-[#7C7E8C]">
          Manage NIFTY OHLCV data, import or export CSV files, and view optional Upstox API readiness.
        </p>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-2 gap-5 items-start">
        <section className="p-5 bg-white border border-[#ECEDF0] rounded-xl space-y-5">
          <div className="flex items-start justify-between gap-3">
            <div className="flex items-center gap-2.5">
              <Database className="w-4 h-4 text-[#00B386] shrink-0" />
              <h2 className="text-base font-semibold text-[#1E2233]">Historical Dataset</h2>
            </div>
            <button
              type="button"
              onClick={onRefreshHistory}
              disabled={loading}
              className="flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-[#44475B] bg-[#F8F9FB] border border-[#ECEDF0] rounded-lg hover:bg-[#ECEDF0] disabled:opacity-50 transition-colors cursor-pointer"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
              Refresh
            </button>
          </div>

          {history && (
            <div className="grid grid-cols-2 gap-4 text-xs border-y border-[#F0F1F4] py-4">
              <div>
                <div className="text-[#7C7E8C]">Instrument</div>
                <div className="font-semibold text-[#1E2233] mt-0.5">{history.displayName}</div>
              </div>
              <div>
                <div className="text-[#7C7E8C]">Source</div>
                <div className="font-semibold text-[#1E2233] mt-0.5 capitalize">
                  {history.source.replace('_', ' ')}
                </div>
              </div>
              <div>
                <div className="text-[#7C7E8C]">Candles</div>
                <div className="font-mono tabular-nums text-[#1E2233] mt-0.5">
                  {candles.length} bars · {history.interval}
                </div>
              </div>
              <div>
                <div className="text-[#7C7E8C]">Range (IST)</div>
                <div className="font-mono tabular-nums text-[#1E2233] mt-0.5">
                  {candles.length > 0
                    ? `${formatIstDateTime(candles[0].time, false)} → ${formatIstDateTime(
                        candles[candles.length - 1].time,
                        false
                      )}`
                    : '—'}
                </div>
              </div>
            </div>
          )}

          <div className="space-y-3">
            <div className="flex flex-wrap items-center gap-3">
              <input
                ref={fileInputRef}
                type="file"
                accept=".csv,text/csv"
                onChange={handleFileUpload}
                className="hidden"
              />
              <button
                type="button"
                onClick={() => fileInputRef.current?.click()}
                className="flex items-center gap-2 px-4 py-2 text-xs font-semibold text-white bg-[#00B386] hover:bg-[#009E76] rounded-lg transition-colors cursor-pointer"
              >
                <Upload className="w-3.5 h-3.5" />
                Upload OHLCV CSV
              </button>
              <button
                type="button"
                onClick={() =>
                  history && downloadCandlesCsv(candles, history.symbol, history.interval)
                }
                disabled={candles.length === 0}
                className="flex items-center gap-2 px-4 py-2 text-xs font-semibold text-[#44475B] bg-white border border-[#ECEDF0] hover:bg-[#F8F9FB] rounded-lg disabled:opacity-40 transition-colors cursor-pointer"
              >
                <Download className="w-3.5 h-3.5" />
                Export CSV
              </button>
            </div>
            {uploadError && (
              <p className="text-xs text-[#C94126] bg-[#FEF2F0] border border-[#EB5B3C]/30 rounded-lg px-3 py-2">
                {uploadError}
              </p>
            )}
            {uploadSuccess && (
              <p className="text-xs text-[#008B68] bg-[#EBFCF7] border border-[#00D09C]/40 rounded-lg px-3 py-2">
                {uploadSuccess}
              </p>
            )}
          </div>
        </section>

        <section className="p-5 bg-white border border-[#ECEDF0] rounded-xl space-y-5">
          <div className="flex items-start justify-between gap-3">
            <div className="flex items-center gap-2.5">
              <KeyRound className="w-4 h-4 text-[#5367F5] shrink-0" />
              <h2 className="text-base font-semibold text-[#1E2233]">Upstox API (Optional)</h2>
            </div>
            <button
              type="button"
              onClick={fetchUpstoxStatus}
              disabled={checkingUpstox}
              className="text-xs text-[#7C7E8C] hover:text-[#1E2233] transition-colors cursor-pointer"
            >
              {checkingUpstox ? 'Checking...' : 'Check'}
            </button>
          </div>

          <p className="text-xs text-[#7C7E8C] leading-relaxed">
            Currently using only your available environment variables (live NSE historical data + live-spot options pricing). Add Upstox keys later if you want live broker option chain ticks.
          </p>

          <div className="divide-y divide-[#F0F1F4] border-y border-[#F0F1F4] text-xs">
            {[
              { name: 'UPSTOX_API_KEY', ok: upstoxStatus?.hasApiKey ?? false },
              { name: 'UPSTOX_API_SECRET', ok: upstoxStatus?.hasApiSecret ?? false },
              { name: 'UPSTOX_REDIRECT_URI', ok: upstoxStatus?.hasRedirectUri ?? false },
              { name: 'UPSTOX_ACCESS_TOKEN', ok: upstoxStatus?.hasAccessToken ?? false },
            ].map((item) => (
              <div key={item.name} className="flex items-center justify-between py-2.5">
                <span className="font-mono text-[#44475B]">{item.name}</span>
                <span className={item.ok ? 'text-[#00B386] font-semibold' : 'text-[#7C7E8C]'}>
                  {item.ok ? 'Connected' : 'Optional'}
                </span>
              </div>
            ))}
          </div>

          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex items-center gap-1.5 text-[11px] text-[#7C7E8C]">
              <ShieldCheck className="w-3.5 h-3.5 text-[#00B386] shrink-0" />
              <span>Keys stay server-side only</span>
            </div>
            <button
              type="button"
              onClick={handleRequestAuthUrl}
              className="px-3.5 py-2 text-xs font-semibold text-[#44475B] border border-[#ECEDF0] hover:bg-[#F8F9FB] rounded-lg transition-colors cursor-pointer"
            >
              Test OAuth URL
            </button>
          </div>

          {authMessage && (
            <p className="text-xs text-[#44475B] bg-[#F8F9FB] border border-[#ECEDF0] rounded-lg px-3 py-2 break-all">
              {authMessage}
            </p>
          )}
        </section>
      </div>

      {/* Candle Inspector */}
      <div className="bg-white border border-[#ECEDF0] rounded-xl overflow-hidden">
        <div className="px-5 py-3.5 border-b border-[#ECEDF0] flex items-center justify-between">
          <h2 className="text-sm font-semibold text-[#1E2233]">Recent Historical Candles</h2>
          <span className="text-xs font-mono text-[#7C7E8C] tabular-nums">
            Showing {previewRows.length} of {candles.length}
          </span>
        </div>
        <div className="overflow-x-auto">
          <table className="w-full text-xs text-left">
            <thead className="bg-[#F8F9FB] text-[#7C7E8C] border-b border-[#ECEDF0]">
              <tr>
                <th className="px-5 py-2.5 font-medium">Timestamp (IST)</th>
                <th className="px-4 py-2.5 font-medium text-right">Open</th>
                <th className="px-4 py-2.5 font-medium text-right">High</th>
                <th className="px-4 py-2.5 font-medium text-right">Low</th>
                <th className="px-4 py-2.5 font-medium text-right">Close</th>
                <th className="px-5 py-2.5 font-medium text-right">Volume</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#F0F1F4] font-mono tabular-nums">
              {previewRows.map((c) => (
                <tr key={c.time} className="hover:bg-[#F8F9FB]">
                  <td className="px-5 py-2 text-[#7C7E8C]">{formatIstDateTime(c.time)}</td>
                  <td className="px-4 py-2 text-right text-[#44475B]">{formatPrice(c.open)}</td>
                  <td className="px-4 py-2 text-right text-[#008B68]">{formatPrice(c.high)}</td>
                  <td className="px-4 py-2 text-right text-[#C94126]">{formatPrice(c.low)}</td>
                  <td
                    className={`px-4 py-2 text-right font-semibold ${
                      c.close >= c.open ? 'text-[#00B386]' : 'text-[#EB5B3C]'
                    }`}
                  >
                    {formatPrice(c.close)}
                  </td>
                  <td className="px-5 py-2 text-right text-[#7C7E8C]">
                    {c.volume.toLocaleString('en-IN')}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
}
