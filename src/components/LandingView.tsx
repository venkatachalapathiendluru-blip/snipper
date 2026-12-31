import { ArrowRight, BookOpen, Compass, FlaskConical, LineChart, ListOrdered, Newspaper, ShieldCheck, Target } from 'lucide-react';
import type { BacktestResult, DailyLevel, HistoryResponse } from '../types/trading';
import { formatInr, formatPrice } from '../engine/indicators';
import brandLogoImg from '../assets/images/brand_logo_prism_1798456861753.jpg';
import homeHeroImg from '../assets/images/home_hero_trading_1798456859926.jpg';

interface LandingViewProps {
  history: HistoryResponse | null;
  dailyLevels: DailyLevel[];
  backtest: BacktestResult;
  onNavigate: (tab: 'terminal' | 'algo' | 'orders' | 'backtest' | 'snipper' | 'premarket' | 'news' | 'guide') => void;
}

export function LandingView({
  history,
  dailyLevels,
  backtest,
  onNavigate,
}: LandingViewProps) {
  const candles = history?.candles ?? [];
  const lastCandle = candles[candles.length - 1] ?? null;
  const todayLevel = dailyLevels[0] ?? null;
  const prevDayClose = dailyLevels[1]?.close ?? todayLevel?.open ?? candles[0]?.open ?? 0;
  const spotChangePct =
    lastCandle && prevDayClose > 0
      ? ((lastCandle.close - prevDayClose) / prevDayClose) * 100
      : 0;

  const fiveDayHigh = dailyLevels.length > 0 ? Math.max(...dailyLevels.map((d) => d.high)) : null;
  const fiveDayLow = dailyLevels.length > 0 ? Math.min(...dailyLevels.map((d) => d.low)) : null;
  const bestStrategy = [...backtest.byStrategy].sort((a, b) => b.netPnl - a.netPnl)[0] ?? null;
  const activeName = history?.displayName ?? 'NIFTY 50';

  const workspaces = [
    {
      id: 'terminal' as const,
      title: 'Terminal',
      desc: '1–4 chart layouts, live option chain with Greeks, OI walls, volume profile, traps, and drawing tools.',
      cta: 'Open chart',
      icon: LineChart,
      iconColor: 'text-[#008B68]',
      hoverBorder: 'hover:border-[#00B386]',
    },
    {
      id: 'algo' as const,
      title: 'Algo Desk',
      desc: 'Automated paper execution engine with profit lock, daily loss caps, and strategy win-rate scoring.',
      cta: 'Configure',
      icon: ShieldCheck,
      iconColor: 'text-[#008B68]',
      hoverBorder: 'hover:border-[#00B386]',
    },
    {
      id: 'orders' as const,
      title: 'Orders',
      desc: 'Full paper trade ledger, live Upstox broker orders and positions, and commodity watchlist.',
      cta: 'View ledger',
      icon: ListOrdered,
      iconColor: 'text-[#1E2233]',
      hoverBorder: 'hover:border-[#00B386]',
    },
    {
      id: 'backtest' as const,
      title: 'Backtest',
      desc: bestStrategy
        ? `Top strategy: ${bestStrategy.name} (${bestStrategy.netPnl >= 0 ? '+' : ''}${formatInr(bestStrategy.netPnl)}). Test before deploying.`
        : 'Evaluate option strategies across historical sessions and deploy only profitable setups.',
      cta: 'Inspect results',
      icon: FlaskConical,
      iconColor: 'text-[#4338CA]',
      hoverBorder: 'hover:border-[#4F46E5]',
    },
    {
      id: 'snipper' as const,
      title: 'SNIPPER',
      desc: 'Upstox session status, daily Fundflow records, H2/H1 · L2/L1 levels, and overnight generator.',
      cta: 'Manage levels',
      icon: Target,
      iconColor: 'text-[#C94126]',
      hoverBorder: 'hover:border-[#00B386]',
    },
    {
      id: 'premarket' as const,
      title: 'Pre-Market',
      desc: 'Hourly overnight global-cue tracker, 09:14 AM GIFT Nifty gap study, and 1-year historical fill odds.',
      cta: 'Check cues',
      icon: Compass,
      iconColor: 'text-[#4338CA]',
      hoverBorder: 'hover:border-[#4F46E5]',
    },
  ];

  return (
    <div className="min-h-[calc(100vh-60px)] flex flex-col bg-white vfx-fade-in">
      {/* Full-Width Editorial Hero */}
      <section className="w-full vfx-glow-hero border-b border-[#ECEDF0]">
        <div className="w-full max-w-[1440px] mx-auto px-5 lg:px-10 py-10 lg:py-14">
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-8 lg:gap-12 items-center">
            <div className="lg:col-span-6 space-y-5">
              <div className="text-xs font-medium text-[#008B68]">
                NIFTY 50 · Bank Nifty · Sensex · Crude Oil · Gold · USD/INR
              </div>

              <h1
                className="text-4xl sm:text-5xl font-bold tracking-tight leading-[1.08] text-[#1E2233]"
                style={{ textWrap: 'balance' }}
              >
                Disciplined options trading, built to protect capital.
              </h1>

              <p className="text-base text-[#5E6476] leading-relaxed max-w-xl">
                Track live spot and option charts, measure OI bias and liquidity traps, backtest setups on real historical data, and validate rules safely in paper mode.
              </p>

              <div className="flex flex-wrap items-center gap-3 pt-1">
                <button
                  type="button"
                  onClick={() => onNavigate('terminal')}
                  className="inline-flex items-center gap-2 px-6 py-3 text-sm font-semibold text-white bg-[#00B386] hover:bg-[#009E76] rounded-lg transition-colors whitespace-nowrap cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#00B386]/50"
                >
                  Open Terminal
                  <ArrowRight className="w-4 h-4" />
                </button>
                <button
                  type="button"
                  onClick={() => onNavigate('orders')}
                  className="inline-flex items-center gap-2 px-6 py-3 text-sm font-semibold text-[#1E2233] bg-white border border-[#D4D8E1] hover:border-[#00B386] hover:text-[#008B68] rounded-lg transition-colors whitespace-nowrap cursor-pointer"
                >
                  View Orders
                </button>
                <button
                  type="button"
                  onClick={() => onNavigate('guide')}
                  className="inline-flex items-center gap-1.5 px-3 py-2 text-sm font-medium text-[#4338CA] hover:underline whitespace-nowrap cursor-pointer"
                >
                  <BookOpen className="w-4 h-4" />
                  Guide (తెలుగు)
                </button>
              </div>
            </div>

            {/* Right: Hero Visual + Live Active Instrument Snapshot */}
            <div className="lg:col-span-6 space-y-4">
              <div className="relative rounded-2xl overflow-hidden border border-[#E5E8EE] bg-[#F8F9FB]">
                <img
                  src={homeHeroImg}
                  alt="Modern options trading terminal desk"
                  referrerPolicy="no-referrer"
                  className="w-full h-[250px] sm:h-[290px] object-cover object-center"
                />
                <div className="absolute inset-x-0 bottom-0 bg-gradient-to-t from-[#1E2233]/90 via-[#1E2233]/45 to-transparent p-5 flex flex-wrap items-end justify-between gap-3 text-white">
                  <div>
                    <div className="text-[11px] font-medium text-white/80">
                      {activeName} · Latest close
                    </div>
                    <div className="text-2xl font-mono font-bold tabular-nums">
                      {lastCandle ? formatPrice(lastCandle.close) : '—'}
                    </div>
                  </div>
                  {lastCandle && (
                    <div className="text-right font-mono tabular-nums">
                      <div
                        className={`text-sm font-bold ${
                          spotChangePct >= 0 ? 'text-[#5EF2C8]' : 'text-[#FF9E8A]'
                        }`}
                      >
                        {spotChangePct >= 0 ? '+' : ''}
                        {spotChangePct.toFixed(2)}%
                      </div>
                      <div className="text-[11px] text-white/80">
                        5D range: {fiveDayLow && fiveDayHigh ? `${fiveDayLow.toFixed(0)} – ${fiveDayHigh.toFixed(0)}` : '—'}
                      </div>
                    </div>
                  )}
                </div>
              </div>

              {/* Recent 5-Day High / Low Strip */}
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
                      <div className="font-medium text-[#44475B] truncate">{day.shortLabel}</div>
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

      {/* Balanced 6-Workspace Grid */}
      <section className="w-full bg-[#F8F9FB] py-8 px-5 lg:px-10 flex-1">
        <div className="max-w-[1440px] mx-auto grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
          {workspaces.map((ws) => {
            const Icon = ws.icon;
            return (
              <button
                key={ws.id}
                type="button"
                onClick={() => onNavigate(ws.id)}
                className={`text-left p-5 bg-white border border-[#ECEDF0] ${ws.hoverBorder} rounded-xl flex flex-col justify-between gap-4 cursor-pointer group transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#00B386]/50`}
              >
                <div className="space-y-2">
                  <div className="flex items-center gap-2">
                    <Icon className={`w-4 h-4 ${ws.iconColor}`} />
                    <h2 className="text-base font-semibold text-[#1E2233]">{ws.title}</h2>
                  </div>
                  <p className="text-xs text-[#667085] leading-relaxed">{ws.desc}</p>
                </div>
                <span className="inline-flex items-center gap-1 text-xs font-semibold text-[#008B68]">
                  {ws.cta}
                  <ArrowRight className="w-3.5 h-3.5 transition-transform group-hover:translate-x-0.5" />
                </span>
              </button>
            );
          })}
        </div>
      </section>

      <footer className="bg-white border-t border-[#ECEDF0] py-4 px-5 lg:px-10">
        <div className="max-w-[1440px] mx-auto flex flex-wrap items-center justify-between gap-4 text-xs text-[#7C7E8C]">
          <span className="inline-flex items-center gap-2 font-semibold text-[#1E2233]" style={{ fontFamily: 'var(--font-display)' }}>
            <img src={brandLogoImg} alt="" className="w-4 h-4 rounded object-contain mix-blend-multiply" />
            NiftyDesk
          </span>
          <div className="flex items-center gap-5">
            <button
              type="button"
              onClick={() => onNavigate('news')}
              className="inline-flex items-center gap-1 text-[#475467] hover:text-[#1E2233] cursor-pointer"
            >
              <Newspaper className="w-3.5 h-3.5" />
              Market News
            </button>
            <button
              type="button"
              onClick={() => onNavigate('guide')}
              className="inline-flex items-center gap-1 text-[#475467] hover:text-[#1E2233] cursor-pointer"
            >
              <BookOpen className="w-3.5 h-3.5" />
              Guide (తెలుగు)
            </button>
            <span>Options analysis &amp; paper execution · Not investment advice</span>
          </div>
        </div>
      </footer>
    </div>
  );
}
