import { ArrowRight } from 'lucide-react';
import type { BacktestResult, DailyLevel, HistoryResponse } from '../types/trading';
import { formatInr, formatPrice } from '../engine/indicators';

interface LandingViewProps {
  history: HistoryResponse | null;
  dailyLevels: DailyLevel[];
  backtest: BacktestResult;
  onNavigate: (tab: 'terminal' | 'options' | 'backtest' | 'data') => void;
}

export function LandingView({
  history,
  dailyLevels,
  backtest,
  onNavigate,
}: LandingViewProps) {
  const candles = history?.candles ?? [];
  const lastCandle = candles[candles.length - 1] ?? null;
  const firstCandle = candles[0] ?? null;
  const spotChangePct =
    lastCandle && firstCandle && firstCandle.open > 0
      ? ((lastCandle.close - firstCandle.open) / firstCandle.open) * 100
      : 0;

  const fiveDayHigh = dailyLevels.length > 0 ? Math.max(...dailyLevels.map((d) => d.high)) : null;
  const fiveDayLow = dailyLevels.length > 0 ? Math.min(...dailyLevels.map((d) => d.low)) : null;
  const todayLevel = dailyLevels[0] ?? null;
  const bestStrategy = [...backtest.byStrategy].sort((a, b) => b.netPnl - a.netPnl)[0] ?? null;

  return (
    <div className="min-h-[calc(100vh-3.75rem)] flex flex-col bg-white">
      {/* Clean Minimal White Hero */}
      <section className="max-w-[1200px] w-full mx-auto px-6 lg:px-10 pt-16 pb-14 lg:pt-24 lg:pb-20">
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-12 items-center">
          <div className="lg:col-span-7 space-y-6">
            <p className="text-xs font-semibold tracking-wide text-[#00B386]">
              NIFTY 50 · Bank Nifty · FinNifty
            </p>
            <h1
              className="text-4xl sm:text-5xl lg:text-[54px] font-semibold tracking-tight leading-[1.1] text-[#1E2233]"
              style={{ textWrap: 'balance' }}
            >
              Simple, clear charts for NIFTY &amp; index options.
            </h1>
            <p className="text-base sm:text-lg text-[#7C7E8C] leading-relaxed max-w-xl">
              Track the last five days' highs and lows clearly on every chart, run three trend-focused strategies with honest backtests, and inspect option chains with strike-level price-action candles.
            </p>

            <div className="flex flex-wrap items-center gap-5 pt-2">
              <button
                type="button"
                onClick={() => onNavigate('terminal')}
                className="inline-flex items-center gap-2 px-7 py-3.5 text-sm font-semibold text-white bg-[#00B386] hover:bg-[#009E76] rounded-lg transition-colors whitespace-nowrap shrink-0 cursor-pointer"
              >
                Open Terminal
                <ArrowRight className="w-4 h-4" />
              </button>
              <button
                type="button"
                onClick={() => onNavigate('options')}
                className="text-sm font-semibold text-[#44475B] hover:text-[#00B386] transition-colors whitespace-nowrap shrink-0 cursor-pointer"
              >
                View Options Chain
              </button>
            </div>
          </div>

          {/* Right: Crisp Minimal Live NIFTY Preview Card */}
          <div className="lg:col-span-5">
            <div className="p-6 bg-[#F8F9FB] border border-[#ECEDF0] rounded-2xl space-y-5">
              <div className="flex items-start justify-between gap-4">
                <div>
                  <div className="text-xs font-medium text-[#7C7E8C]">NIFTY 50 Index</div>
                  <div className="mt-1 text-3xl font-mono font-semibold tabular-nums text-[#1E2233]">
                    {lastCandle ? formatPrice(lastCandle.close) : '—'}
                  </div>
                </div>
                {lastCandle && (
                  <span
                    className={`text-sm font-mono font-semibold tabular-nums ${
                      spotChangePct >= 0 ? 'text-[#00B386]' : 'text-[#EB5B3C]'
                    }`}
                  >
                    {spotChangePct >= 0 ? '+' : ''}
                    {spotChangePct.toFixed(2)}%
                  </span>
                )}
              </div>

              {/* Clean 5-Day Mini Range Bars */}
              <div className="border-t border-[#E5E7EB] pt-4 space-y-3">
                <div className="flex items-center justify-between text-xs text-[#7C7E8C]">
                  <span>Last 5 Days High / Low</span>
                  <span className="font-mono tabular-nums text-[#44475B]">
                    {fiveDayHigh && fiveDayLow ? `${fiveDayLow.toFixed(0)} – ${fiveDayHigh.toFixed(0)}` : '—'}
                  </span>
                </div>
                <div className="space-y-2">
                  {dailyLevels.slice(0, 5).map((day) => {
                    const span = fiveDayHigh && fiveDayLow && fiveDayHigh > fiveDayLow ? fiveDayHigh - fiveDayLow : 1;
                    const leftPct = fiveDayLow ? ((day.low - fiveDayLow) / span) * 100 : 0;
                    const widthPct = Math.max(8, (day.rangePts / span) * 100);
                    return (
                      <div key={day.dateKey} className="grid grid-cols-12 items-center gap-2 text-xs">
                        <span className="col-span-3 text-[#44475B] truncate font-medium">
                          {day.shortLabel}
                        </span>
                        <div className="col-span-5 h-2 bg-[#E8EAEE] rounded-full relative overflow-hidden">
                          <span
                            className={`absolute top-0 bottom-0 rounded-full ${
                              day.bias === 'bullish' ? 'bg-[#00D09C]' : 'bg-[#EB5B3C]'
                            }`}
                            style={{ left: `${leftPct}%`, width: `${widthPct}%` }}
                          />
                        </div>
                        <span className="col-span-4 text-right font-mono tabular-nums text-[11px] text-[#7C7E8C]">
                          {day.low.toFixed(0)} · {day.high.toFixed(0)}
                        </span>
                      </div>
                    );
                  })}
                </div>
              </div>

              <div className="border-t border-[#E5E7EB] pt-4 flex items-center justify-between text-xs">
                <span className="text-[#7C7E8C]">
                  {todayLevel ? `${todayLevel.label} Range` : 'Session Range'}
                </span>
                <span className="font-mono font-semibold tabular-nums text-[#1E2233]">
                  {todayLevel ? `${todayLevel.rangePts.toFixed(0)} pts` : '—'}
                </span>
              </div>
            </div>
          </div>
        </div>
      </section>

      {/* Simple 3-Column Feature Navigation */}
      <section className="w-full bg-[#F8F9FB] border-t border-[#ECEDF0] py-14 flex-1">
        <div className="max-w-[1200px] mx-auto px-6 lg:px-10">
          <div className="grid grid-cols-1 md:grid-cols-3 gap-5">
            <button
              type="button"
              onClick={() => onNavigate('terminal')}
              className="text-left p-6 bg-white border border-[#ECEDF0] hover:border-[#00D09C] rounded-xl transition-colors flex flex-col justify-between gap-6 cursor-pointer group"
            >
              <div className="space-y-2">
                <div className="text-xs font-semibold text-[#00B386]">01. Charts</div>
                <h2 className="text-lg font-semibold text-[#1E2233]">
                  Trading Terminal
                </h2>
                <p className="text-sm text-[#7C7E8C] leading-relaxed">
                  Clean TradingView candlesticks with last 5 trading days' highs and lows labeled by default, plus Order Blocks and Volume Profile overlays.
                </p>
              </div>
              <span className="inline-flex items-center gap-1.5 text-sm font-semibold text-[#00B386]">
                Open Terminal
                <ArrowRight className="w-4 h-4 transition-transform group-hover:translate-x-0.5" />
              </span>
            </button>

            <button
              type="button"
              onClick={() => onNavigate('options')}
              className="text-left p-6 bg-white border border-[#ECEDF0] hover:border-[#00D09C] rounded-xl transition-colors flex flex-col justify-between gap-6 cursor-pointer group"
            >
              <div className="space-y-2">
                <div className="text-xs font-semibold text-[#00B386]">02. Options</div>
                <h2 className="text-lg font-semibold text-[#1E2233]">
                  Option Chain &amp; Candles
                </h2>
                <p className="text-sm text-[#7C7E8C] leading-relaxed">
                  Live ATM strikes with PCR, Max Pain, and Greeks. Click any CE or PE strike to inspect its candles, 5-day high/low, and candle patterns.
                </p>
              </div>
              <span className="inline-flex items-center gap-1.5 text-sm font-semibold text-[#00B386]">
                Open Options
                <ArrowRight className="w-4 h-4 transition-transform group-hover:translate-x-0.5" />
              </span>
            </button>

            <button
              type="button"
              onClick={() => onNavigate('backtest')}
              className="text-left p-6 bg-white border border-[#ECEDF0] hover:border-[#00D09C] rounded-xl transition-colors flex flex-col justify-between gap-6 cursor-pointer group"
            >
              <div className="space-y-2">
                <div className="text-xs font-semibold text-[#00B386]">03. Backtest</div>
                <h2 className="text-lg font-semibold text-[#1E2233]">
                  Trend Strategies
                </h2>
                <p className="text-sm text-[#7C7E8C] leading-relaxed">
                  Three trend-only models led by{' '}
                  {bestStrategy ? bestStrategy.name : 'VWAP + ORB'} (
                  <span
                    className={`font-mono font-medium ${
                      bestStrategy && bestStrategy.netPnl >= 0 ? 'text-[#00B386]' : 'text-[#EB5B3C]'
                    }`}
                  >
                    {bestStrategy ? formatInr(bestStrategy.netPnl) : '—'}
                  </span>
                  ), with equity curve and trade ledger.
                </p>
              </div>
              <span className="inline-flex items-center gap-1.5 text-sm font-semibold text-[#00B386]">
                View Backtest
                <ArrowRight className="w-4 h-4 transition-transform group-hover:translate-x-0.5" />
              </span>
            </button>
          </div>
        </div>
      </section>

      {/* Quiet Footer */}
      <footer className="bg-white border-t border-[#ECEDF0] py-5 px-6 lg:px-10">
        <div className="max-w-[1200px] mx-auto flex flex-wrap items-center justify-between gap-4 text-xs text-[#7C7E8C]">
          <span className="font-semibold text-[#1E2233]" style={{ fontFamily: 'var(--font-display)' }}>
            NiftyDesk
          </span>
          <span>NIFTY historical analysis &amp; backtesting · Not investment advice</span>
        </div>
      </footer>
    </div>
  );
}
