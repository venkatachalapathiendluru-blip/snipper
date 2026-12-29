import { ArrowRight, BookOpen, FlaskConical, LineChart, ShieldCheck, Target } from 'lucide-react';
import type { BacktestResult, DailyLevel, HistoryResponse } from '../types/trading';
import { formatInr, formatPrice } from '../engine/indicators';
import brandLogoImg from '../assets/images/brand_logo_prism_1798456861753.jpg';
import homeHeroImg from '../assets/images/home_hero_trading_1798456859926.jpg';

interface LandingViewProps {
  history: HistoryResponse | null;
  dailyLevels: DailyLevel[];
  backtest: BacktestResult;
  onNavigate: (tab: 'terminal' | 'algo' | 'backtest' | 'snipper' | 'guide') => void;
}

const SUGGESTED_NAMES = [
  { name: 'PulseAlgo', note: 'Live momentum & fast execution' },
  { name: 'TradeArc', note: 'Clean, disciplined Indian options desk' },
  { name: 'SignalForge', note: 'Backtest-first strategy engine' },
];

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
    <div className="min-h-[calc(100vh-60px)] flex flex-col bg-white vfx-fade-in">
      {/* Full-Width Editorial Hero with Ambient Subtle Gradient */}
      <section className="w-full vfx-glow-hero border-b border-[#ECEDF0]">
        <div className="w-full px-5 lg:px-10 py-10 lg:py-14">
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-8 lg:gap-10 items-center">
            <div className="lg:col-span-6 space-y-5">
              <div className="flex items-center gap-3">
                <img
                  src={brandLogoImg}
                  alt="NiftyDesk prism emblem"
                  className="w-9 h-9 rounded-lg object-contain mix-blend-multiply"
                />
                <span className="text-xs font-semibold tracking-wide text-[#008B68]">
                  NIFTY 50 · Bank Nifty · Sensex · India VIX
                </span>
              </div>

              <h1
                className="text-4xl sm:text-5xl font-bold tracking-tight leading-[1.08] text-[#1E2233]"
                style={{ textWrap: 'balance' }}
              >
                Automated index options trading, built to protect capital.
              </h1>

              <p className="text-base text-[#5E6476] leading-relaxed max-w-2xl">
                Spot liquidity traps, monitor Call/Put OI bias, backtest winning strategies before deploying, and run your 10-day automatic paper trading test with Daily Profit Lock and Anti-Stop-Loss Hunting controls.
              </p>

              <div className="flex flex-wrap items-center gap-3 pt-1">
                <button
                  type="button"
                  onClick={() => onNavigate('terminal')}
                  className="inline-flex items-center gap-2 px-6 py-3 text-sm font-semibold text-white bg-[#00B386] hover:bg-[#009E76] rounded-lg transition-colors whitespace-nowrap cursor-pointer shadow-sm"
                >
                  Open Terminal
                  <ArrowRight className="w-4 h-4" />
                </button>
                <button
                  type="button"
                  onClick={() => onNavigate('algo')}
                  className="inline-flex items-center gap-2 px-6 py-3 text-sm font-semibold text-[#1E2233] bg-white border border-[#D4D8E1] hover:border-[#00B386] hover:text-[#008B68] rounded-lg transition-colors whitespace-nowrap cursor-pointer"
                >
                  10-Day Paper Test
                </button>
                <button
                  type="button"
                  onClick={() => onNavigate('guide')}
                  className="inline-flex items-center gap-1.5 px-3 py-2 text-sm font-semibold text-[#4338CA] hover:underline whitespace-nowrap cursor-pointer"
                >
                  <BookOpen className="w-4 h-4" />
                  Beginner Guide (తెలుగు)
                </button>
              </div>

              {/* Suggested Project Names */}
              <div className="pt-4 border-t border-[#E6E9EF] flex flex-wrap items-center gap-x-6 gap-y-2 text-xs">
                <span className="font-semibold text-[#7C7E8C]">Suggested names:</span>
                {SUGGESTED_NAMES.map((s) => (
                  <span key={s.name} className="text-[#1E2233]">
                    <strong className="font-semibold">{s.name}</strong>
                    <span className="ml-1.5 text-[#7C7E8C]">— {s.note}</span>
                  </span>
                ))}
              </div>
            </div>

            {/* Right: Hero Visual + Live NIFTY Range Overlay */}
            <div className="lg:col-span-6 space-y-4">
              <div className="relative rounded-2xl overflow-hidden border border-[#E5E8EE] bg-[#F8F9FB] shadow-md vfx-card">
                <img
                  src={homeHeroImg}
                  alt="Modern algorithmic trading workspace visual"
                  referrerPolicy="no-referrer"
                  className="w-full h-[250px] sm:h-[290px] object-cover object-center"
                />
                <div className="absolute inset-x-0 bottom-0 bg-gradient-to-t from-[#1E2233]/90 via-[#1E2233]/45 to-transparent p-4 flex flex-wrap items-end justify-between gap-3 text-white">
                  <div>
                    <div className="text-[11px] font-medium text-white/80">Live NIFTY 50 Spot</div>
                    <div className="text-2xl font-mono font-bold tabular-nums">
                      {lastCandle ? formatPrice(lastCandle.close) : '—'}
                    </div>
                  </div>
                  {lastCandle && (
                    <div className="text-right">
                      <div
                        className={`text-sm font-mono font-bold tabular-nums ${
                          spotChangePct >= 0 ? 'text-[#5EF2C8]' : 'text-[#FF9E8A]'
                        }`}
                      >
                        {spotChangePct >= 0 ? '+' : ''}
                        {spotChangePct.toFixed(2)}%
                      </div>
                      <div className="text-[11px] font-mono text-white/80 tabular-nums">
                        5D Range: {fiveDayLow && fiveDayHigh ? `${fiveDayLow.toFixed(0)} – ${fiveDayHigh.toFixed(0)}` : '—'}
                      </div>
                    </div>
                  )}
                </div>
              </div>

              {/* Compact 5-Day Range Snapshot */}
              <div className="px-4 py-3 bg-[#F8F9FB] border border-[#ECEDF0] rounded-xl space-y-2">
                <div className="flex items-center justify-between text-xs">
                  <span className="font-semibold text-[#1E2233]">Recent 5-Day High / Low Structure</span>
                  <span className="font-mono tabular-nums text-[#667085]">
                    {todayLevel ? `${todayLevel.label}: ${todayLevel.rangePts.toFixed(0)} pts` : 'Loading…'}
                  </span>
                </div>
                <div className="grid grid-cols-2 sm:grid-cols-5 gap-2">
                  {dailyLevels.slice(0, 5).map((day) => (
                    <div key={day.dateKey} className="bg-white border border-[#ECEDF0] rounded-lg px-2.5 py-2 text-[11px]">
                      <div className="font-semibold text-[#44475B] truncate">{day.shortLabel}</div>
                      <div className={`font-mono font-semibold tabular-nums mt-0.5 ${day.bias === 'bullish' ? 'text-[#008B68]' : 'text-[#C94126]'}`}>
                        {day.low.toFixed(0)}–{day.high.toFixed(0)}
                      </div>
                    </div>
                  ))}
                </div>
              </div>
            </div>
          </div>
        </div>
      </section>

      {/* Full-Width 5-Workspace Launcher */}
      <section className="w-full bg-[#F8F9FB] py-8 px-5 lg:px-10 flex-1">
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-4">
          <button
            type="button"
            onClick={() => onNavigate('terminal')}
            className="text-left p-5 bg-white border border-[#ECEDF0] hover:border-[#00B386] rounded-xl flex flex-col justify-between gap-5 cursor-pointer group vfx-card"
          >
            <div className="space-y-2">
              <LineChart className="w-5 h-5 text-[#00B386]" />
              <h2 className="text-base font-semibold text-[#1E2233]">Terminal</h2>
              <p className="text-xs text-[#667085] leading-relaxed">
                1–4 chart layouts, Eye plain mode, Bull/Bear trap markers, and Call/Put OI % bias.
              </p>
            </div>
            <span className="inline-flex items-center gap-1 text-xs font-semibold text-[#008B68]">
              Open <ArrowRight className="w-3.5 h-3.5 transition-transform group-hover:translate-x-0.5" />
            </span>
          </button>

          <button
            type="button"
            onClick={() => onNavigate('algo')}
            className="text-left p-5 bg-white border border-[#ECEDF0] hover:border-[#00B386] rounded-xl flex flex-col justify-between gap-5 cursor-pointer group vfx-card"
          >
            <div className="space-y-2">
              <ShieldCheck className="w-5 h-5 text-[#008B68]" />
              <h2 className="text-base font-semibold text-[#1E2233]">Algo Desk</h2>
              <p className="text-xs text-[#667085] leading-relaxed">
                10-day auto paper test, ₹2,000 Profit Lock, Anti-SL-Hunt rules, and win-rate bars.
              </p>
            </div>
            <span className="inline-flex items-center gap-1 text-xs font-semibold text-[#008B68]">
              Configure <ArrowRight className="w-3.5 h-3.5 transition-transform group-hover:translate-x-0.5" />
            </span>
          </button>

          <button
            type="button"
            onClick={() => onNavigate('backtest')}
            className="text-left p-5 bg-white border border-[#ECEDF0] hover:border-[#4F46E5] rounded-xl flex flex-col justify-between gap-5 cursor-pointer group vfx-card"
          >
            <div className="space-y-2">
              <FlaskConical className="w-5 h-5 text-[#4F46E5]" />
              <h2 className="text-base font-semibold text-[#1E2233]">Backtest</h2>
              <p className="text-xs text-[#667085] leading-relaxed">
                Leader: {bestStrategy ? bestStrategy.name : 'VWAP ORB'} (
                <span className={`font-mono font-semibold ${bestStrategy && bestStrategy.netPnl >= 0 ? 'text-[#008B68]' : 'text-[#C94126]'}`}>
                  {bestStrategy ? formatInr(bestStrategy.netPnl) : '—'}
                </span>
                ). Deploy only winners.
              </p>
            </div>
            <span className="inline-flex items-center gap-1 text-xs font-semibold text-[#4338CA]">
              Inspect <ArrowRight className="w-3.5 h-3.5 transition-transform group-hover:translate-x-0.5" />
            </span>
          </button>

          <button
            type="button"
            onClick={() => onNavigate('snipper')}
            className="text-left p-5 bg-white border border-[#ECEDF0] hover:border-[#00B386] rounded-xl flex flex-col justify-between gap-5 cursor-pointer group vfx-card"
          >
            <div className="space-y-2">
              <Target className="w-5 h-5 text-[#C94126]" />
              <h2 className="text-base font-semibold text-[#1E2233]">SNIPPER</h2>
              <p className="text-xs text-[#667085] leading-relaxed">
                Upstox connection, H2/H1 · L2/L1 key levels, safe delete confirmation, and Restore All.
              </p>
            </div>
            <span className="inline-flex items-center gap-1 text-xs font-semibold text-[#008B68]">
              Open <ArrowRight className="w-3.5 h-3.5 transition-transform group-hover:translate-x-0.5" />
            </span>
          </button>

          <button
            type="button"
            onClick={() => onNavigate('guide')}
            className="text-left p-5 bg-white border border-[#ECEDF0] hover:border-[#4F46E5] rounded-xl flex flex-col justify-between gap-5 cursor-pointer group vfx-card"
          >
            <div className="space-y-2">
              <BookOpen className="w-5 h-5 text-[#4338CA]" />
              <h2 className="text-base font-semibold text-[#1E2233]">Guide (తెలుగు)</h2>
              <p className="text-xs text-[#667085] leading-relaxed">
                Visual diagrams for candle patterns, liquidity traps, profit lock, and every chart label.
              </p>
            </div>
            <span className="inline-flex items-center gap-1 text-xs font-semibold text-[#4338CA]">
              Learn <ArrowRight className="w-3.5 h-3.5 transition-transform group-hover:translate-x-0.5" />
            </span>
          </button>
        </div>
      </section>

      <footer className="bg-white border-t border-[#ECEDF0] py-4 px-5 lg:px-10">
        <div className="flex flex-wrap items-center justify-between gap-4 text-xs text-[#7C7E8C]">
          <span className="inline-flex items-center gap-2 font-semibold text-[#1E2233]" style={{ fontFamily: 'var(--font-display)' }}>
            <img src={brandLogoImg} alt="" className="w-4 h-4 rounded object-contain mix-blend-multiply" />
            NiftyDesk
          </span>
          <span>Options analysis, backtesting &amp; paper execution · Not investment advice</span>
        </div>
      </footer>
    </div>
  );
}
