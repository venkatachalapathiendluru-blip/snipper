import { useMemo, useState } from 'react';
import {
  BookOpen,
  CheckCircle2,
  FlaskConical,
  Lock,
  Search,
  ShieldAlert,
  TrendingUp,
  ArrowRight,
  CalendarCheck,
  AlertTriangle,
} from 'lucide-react';
import { SIGNAL_GUIDE_ITEMS, type GuideCategory } from '../data/signalGuide';
import candlePatternsImg from '../assets/images/guide_candle_patterns_1798456863373.jpg';
import trapProtectionImg from '../assets/images/guide_trap_protection_1798456863064.jpg';
import profitLockImg from '../assets/images/guide_profit_lock_1798456864170.jpg';

interface GuideViewProps {
  onNavigateTab: (tab: 'terminal' | 'algo' | 'backtest' | 'snipper') => void;
}

export function GuideView({ onNavigateTab }: GuideViewProps) {
  const [cat, setCat] = useState<'all' | GuideCategory>('all');
  const [query, setQuery] = useState('');

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    return SIGNAL_GUIDE_ITEMS.filter((item) => {
      if (cat !== 'all' && item.category !== cat) return false;
      if (!q) return true;
      return (
        item.tag.toLowerCase().includes(q) ||
        item.title.toLowerCase().includes(q) ||
        item.meaningEn.toLowerCase().includes(q) ||
        item.meaningTe.toLowerCase().includes(q)
      );
    });
  }, [cat, query]);

  const visualGuides = [
    {
      title: 'Candle Reversal Patterns',
      te: 'క్యాండిల్ రివర్సల్ సిగ్నల్స్ (ENG+, M-STR, HMR)',
      img: candlePatternsImg,
      caption: 'Green Engulfing / Hammer / Morning Star signal potential Call (CE) demand reversals. Evening Star / Shooting Star warn of Put (PE) supply.',
      captionTe: 'బుల్లిష్ ఎంగల్ఫింగ్, హామర్, మార్నింగ్ స్టార్ → CE కొనుగోలు అవకాశం. షూటింగ్ స్టార్, ఈవెనింగ్ స్టార్ → PE సంకేతం.',
      action: { label: 'Practice on Terminal', tab: 'terminal' as const },
    },
    {
      title: 'Bull Trap & Bear Trap Protection',
      te: 'ట్రాప్ & స్టాప్-లాస్ హంటింగ్ రక్షణ',
      img: trapProtectionImg,
      caption: 'B-TRAP spots fake breakouts above swing highs; S-TRAP spots stop-hunts below support that reclaim quickly. Pair with SL Buffer (5 pts) and Candle-Close Confirm.',
      captionTe: 'సపోర్ట్ కింద చిన్న విక్‌తో SL కొట్టి తిరిగి పైకి వెళ్లే ట్రాప్స్‌ను B-TRAP / S-TRAP గుర్తిస్తుంది. క్యాండిల్ క్లోజ్ కన్ఫర్మ్ వాడండి.',
      action: { label: 'Set Anti-SL Rules', tab: 'algo' as const },
    },
    {
      title: 'Daily Profit Lock & 10-Day Paper Test',
      te: '₹2,000 లాభం లాక్ & 10 రోజుల పేపర్ టెస్ట్',
      img: profitLockImg,
      caption: 'Once today’s P&L hits ₹2,000 (or your custom target), trading automatically locks to prevent afternoon overtrading. Complete 10 days in Paper mode first.',
      captionTe: 'రోజుకు ₹2,000 లాభం రాగానే ఆటోమేటిక్‌గా ట్రేడింగ్ లాక్ అవుతుంది. ముందు 10 రోజులు Paper మోడ్‌లో పరీక్షించండి.',
      action: { label: 'Start 10-Day Paper Test', tab: 'algo' as const },
    },
  ];

  const steps: Array<{
    step: string;
    title: string;
    te: string;
    desc: string;
    action?: { label: string; tab: 'terminal' | 'algo' | 'backtest' | 'snipper' };
  }> = [
    {
      step: '1',
      title: 'Connect Upstox (Morning)',
      te: 'ఉదయం Upstox కనెక్ట్ చేయండి',
      desc: 'Open SNIPPER tab and reconnect your daily Upstox session for live option prices, OI data, and instant order execution.',
      action: { label: 'Open SNIPPER', tab: 'snipper' },
    },
    {
      step: '2',
      title: 'Watch OI Bias & Traps',
      te: 'OI % & ట్రాప్స్ చూడండి',
      desc: 'In Terminal, check Call OI % vs Put OI % at the top of Option Chain. Higher Put OI tilts bullish (CE); higher Call OI tilts bearish (PE). Press F for Fullscreen or Eye for Plain Mode.',
      action: { label: 'Open Terminal', tab: 'terminal' },
    },
    {
      step: '3',
      title: 'Backtest Before Trading',
      te: 'ట్రేడింగ్ ముందు Backtest చేయండి',
      desc: 'Run Backtest or Past Test in Algo Desk to inspect strategy win-rate % bars and deploy only consistent winners.',
      action: { label: 'Open Backtest', tab: 'backtest' },
    },
    {
      step: '4',
      title: 'Set Profit Lock & Max Loss',
      te: 'లాభం లాక్ & గరిష్ట నష్టం సెట్ చేయండి',
      desc: 'Example: Daily Profit Lock = ₹2,000, Max Daily Loss = ₹2,000. Once either hits, algo automatically locks trading for the rest of the session.',
      action: { label: 'Open Algo Desk', tab: 'algo' },
    },
    {
      step: '5',
      title: 'Run 10-Day Automatic Paper Test',
      te: '10 రోజులు Paper మోడ్‌లో నడపండి',
      desc: 'Keep the top global switch on PAPER and click "Start 10-Day Paper Test" in Algo Desk. Do not modify rules during the 10-day evaluation window.',
    },
    {
      step: '6',
      title: 'Review & Switch to Live Carefully',
      te: 'ఫలితాలు చూసి Live మోడ్‌కు మారండి',
      desc: 'Only after 10 stable paper sessions, switch the global header toggle to LIVE. A confirmation modal always protects against accidental real orders.',
    },
  ];

  return (
    <div className="space-y-6 w-full vfx-fade-in">
      {/* Header */}
      <div className="border-b border-[#ECEDF0] pb-4 flex flex-wrap items-end justify-between gap-4">
        <div>
          <div className="inline-flex items-center gap-1.5 text-xs font-semibold text-[#008B68] mb-1">
            <BookOpen className="w-4 h-4" />
            Illustrated Beginner Guide · English + తెలుగు
          </div>
          <h1 className="text-2xl lg:text-3xl font-bold tracking-tight text-[#1E2233]">
            How to Use NiftyDesk
          </h1>
          <p className="mt-1 text-sm text-[#5E6476]">
            Visual walkthrough of candle signals, Bull/Bear traps, OI bias, profit locking, and safe 10-day paper testing.
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => onNavigateTab('algo')}
            className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold text-[#008B68] bg-[#EBFCF7] border border-[#A7F3D0] hover:bg-[#D4F6EC] rounded-lg cursor-pointer"
          >
            <CalendarCheck className="w-3.5 h-3.5" />
            10-Day Paper Test
          </button>
          <button
            type="button"
            onClick={() => onNavigateTab('terminal')}
            className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold text-white bg-[#00B386] hover:bg-[#009E76] rounded-lg cursor-pointer"
          >
            Go to Terminal
            <ArrowRight className="w-3.5 h-3.5" />
          </button>
        </div>
      </div>

      {/* Illustrated Visual Playbook Cards */}
      <section className="grid grid-cols-1 lg:grid-cols-3 gap-5">
        {visualGuides.map((card) => (
          <div
            key={card.title}
            className="bg-white border border-[#ECEDF0] rounded-2xl overflow-hidden flex flex-col justify-between vfx-card"
          >
            <div>
              <div className="aspect-[4/3] bg-[#F8F9FB] border-b border-[#ECEDF0] overflow-hidden">
                <img
                  src={card.img}
                  alt={card.title}
                  referrerPolicy="no-referrer"
                  className="w-full h-full object-cover"
                />
              </div>
              <div className="p-5 space-y-2">
                <h2 className="text-base font-bold text-[#1E2233]">{card.title}</h2>
                <p className="text-xs font-semibold text-[#008B68]">{card.te}</p>
                <p className="text-xs text-[#475467] leading-relaxed">{card.caption}</p>
                <p className="text-xs text-[#047857] bg-[#F4FBF8] border border-[#DCEFE6] rounded-lg px-3 py-2 leading-relaxed">
                  {card.captionTe}
                </p>
              </div>
            </div>
            <div className="px-5 pb-4">
              <button
                type="button"
                onClick={() => onNavigateTab(card.action.tab)}
                className="inline-flex items-center gap-1 text-xs font-semibold text-[#4338CA] hover:underline cursor-pointer"
              >
                {card.action.label} <ArrowRight className="w-3.5 h-3.5" />
              </button>
            </div>
          </div>
        ))}
      </section>

      {/* 6-Step Workflow */}
      <section className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
        {steps.map((s) => (
          <div
            key={s.step}
            className="bg-white border border-[#ECEDF0] rounded-xl p-4 flex flex-col justify-between gap-3 vfx-card"
          >
            <div>
              <div className="flex items-center gap-2.5">
                <span className="w-7 h-7 rounded-full bg-[#00B386] text-white text-xs font-bold flex items-center justify-center shrink-0">
                  {s.step}
                </span>
                <div>
                  <h2 className="text-sm font-semibold text-[#1E2233]">{s.title}</h2>
                  <p className="text-[11px] text-[#008B68] font-medium">{s.te}</p>
                </div>
              </div>
              <p className="mt-2.5 text-xs text-[#475467] leading-relaxed">{s.desc}</p>
            </div>
            {s.action && (
              <button
                type="button"
                onClick={() => onNavigateTab(s.action!.tab)}
                className="w-fit inline-flex items-center gap-1 text-xs font-semibold text-[#4F46E5] hover:underline cursor-pointer"
              >
                {s.action.label} <ArrowRight className="w-3 h-3" />
              </button>
            )}
          </div>
        ))}
      </section>

      {/* Quick Concept Row: Backtest, Trap Detection, Profit Lock */}
      <section className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-4 gap-4">
        <div className="bg-white border border-[#ECEDF0] rounded-xl p-4 space-y-2">
          <div className="flex items-center gap-2 text-[#4F46E5]">
            <FlaskConical className="w-4 h-4" />
            <h3 className="text-sm font-semibold text-[#1E2233]">What is Backtest?</h3>
          </div>
          <p className="text-xs text-[#475467] leading-relaxed">
            Replays a strategy on past real candles to measure win rate %, net P&amp;L, and drawdown before you trade live.
          </p>
        </div>

        <div className="bg-white border border-[#ECEDF0] rounded-xl p-4 space-y-2">
          <div className="flex items-center gap-2 text-[#B45309]">
            <AlertTriangle className="w-4 h-4" />
            <h3 className="text-sm font-semibold text-[#1E2233]">B-TRAP &amp; S-TRAP</h3>
          </div>
          <p className="text-xs text-[#475467] leading-relaxed">
            Bull Trap (B-TRAP): wick pops above resistance and closes back down. Bear Trap (S-TRAP): wick sweeps below support and closes back up.
          </p>
        </div>

        <div className="bg-white border border-[#ECEDF0] rounded-xl p-4 space-y-2">
          <div className="flex items-center gap-2 text-[#C94126]">
            <ShieldAlert className="w-4 h-4" />
            <h3 className="text-sm font-semibold text-[#1E2233]">Anti-SL-Hunting</h3>
          </div>
          <p className="text-xs text-[#475467] leading-relaxed">
            Enable Candle-Close Confirm + SL Buffer (5 pts) + Cooldown so single noisy wicks do not knock you out before the target.
          </p>
        </div>

        <div className="bg-white border border-[#ECEDF0] rounded-xl p-4 space-y-2">
          <div className="flex items-center gap-2 text-[#008B68]">
            <Lock className="w-4 h-4" />
            <h3 className="text-sm font-semibold text-[#1E2233]">Daily Profit Lock</h3>
          </div>
          <p className="text-xs text-[#475467] leading-relaxed">
            Automatically pauses trading once your daily goal (e.g. ₹2,000) is hit so you keep the profit instead of overtrading.
          </p>
        </div>
      </section>

      {/* Full Searchable Signal Dictionary (English + Telugu) */}
      <section className="bg-white border border-[#ECEDF0] rounded-xl overflow-hidden">
        <div className="px-5 py-4 border-b border-[#ECEDF0] flex flex-wrap items-center justify-between gap-3">
          <div>
            <h2 className="text-base font-semibold text-[#1E2233]">
              Signal &amp; Chart Label Dictionary (సిగ్నల్ అర్థాలు)
            </h2>
            <p className="text-xs text-[#667085]">
              Clear meanings for ENG+, ENG-, M-STR, B-TRAP, S-TRAP, OR, OB, SN, POC, and VIX.
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <div className="relative">
              <Search className="w-3.5 h-3.5 text-[#7C7E8C] absolute left-2.5 top-1/2 -translate-y-1/2" />
              <input
                type="text"
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                placeholder="Search ENG+, Hammer, తెలుగు…"
                className="pl-8 pr-3 py-1.5 text-xs bg-[#F8F9FB] border border-[#DDE0E6] rounded-lg focus:outline-none focus:border-[#00B386] w-56"
              />
            </div>
            <div className="flex items-center p-0.5 bg-[#F8F9FB] border border-[#ECEDF0] rounded-lg text-xs">
              {([
                { id: 'all', label: 'All' },
                { id: 'candle', label: 'Candles' },
                { id: 'strategy', label: 'Strategies' },
                { id: 'level', label: 'Levels' },
                { id: 'indicator', label: 'Indicators' },
              ] as const).map((tab) => (
                <button
                  key={tab.id}
                  type="button"
                  onClick={() => setCat(tab.id)}
                  className={`px-2.5 py-1 rounded-md font-medium cursor-pointer ${
                    cat === tab.id ? 'bg-white text-[#008B68] shadow-xs' : 'text-[#667085] hover:text-[#1E2233]'
                  }`}
                >
                  {tab.label}
                </button>
              ))}
            </div>
          </div>
        </div>

        <div className="divide-y divide-[#F0F1F4]">
          {filtered.map((item) => (
            <div key={item.tag} className="px-5 py-4 grid grid-cols-1 lg:grid-cols-12 gap-3 hover:bg-[#FAFBFD]">
              <div className="lg:col-span-3 flex items-start gap-2.5">
                <span
                  className={`px-2 py-1 rounded font-mono text-xs font-bold shrink-0 ${
                    item.bias === 'CE'
                      ? 'bg-[#D1FAE5] text-[#047857]'
                      : item.bias === 'PE'
                      ? 'bg-[#FEE2E2] text-[#B91C1C]'
                      : item.bias === 'Level'
                      ? 'bg-[#E0E7FF] text-[#4338CA]'
                      : 'bg-[#F3F4F6] text-[#475467]'
                  }`}
                >
                  {item.tag}
                </span>
                <div>
                  <div className="text-sm font-semibold text-[#1E2233]">{item.title}</div>
                  <div className="text-[11px] font-medium text-[#7C7E8C] flex items-center gap-1 mt-0.5">
                    {item.bias === 'CE' ? (
                      <>
                        <TrendingUp className="w-3 h-3 text-[#047857]" /> Bullish → Call (CE)
                      </>
                    ) : item.bias === 'PE' ? (
                      <>
                        <TrendingUp className="w-3 h-3 text-[#B91C1C] rotate-180" /> Bearish → Put (PE)
                      </>
                    ) : (
                      <>
                        <CheckCircle2 className="w-3 h-3 text-[#667085]" /> {item.bias}
                      </>
                    )}
                  </div>
                </div>
              </div>
              <div className="lg:col-span-4 space-y-1">
                <div className="text-[10px] font-semibold uppercase tracking-wider text-[#7C7E8C]">English</div>
                <p className="text-xs text-[#344054] leading-relaxed">{item.meaningEn}</p>
                <p className="text-[11px] text-[#4F46E5] font-medium">{item.actionEn}</p>
              </div>
              <div className="lg:col-span-5 space-y-1 bg-[#F8FCF9] rounded-lg px-3.5 py-2 border border-[#E2F3EA]">
                <div className="text-[10px] font-semibold uppercase tracking-wider text-[#047857]">తెలుగు</div>
                <p className="text-xs text-[#1E2233] leading-relaxed">{item.meaningTe}</p>
                <p className="text-[11px] text-[#047857] font-medium">{item.actionTe}</p>
              </div>
            </div>
          ))}
        </div>
      </section>
    </div>
  );
}
