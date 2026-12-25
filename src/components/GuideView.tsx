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
} from 'lucide-react';
import { SIGNAL_GUIDE_ITEMS, type GuideCategory } from '../data/signalGuide';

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
      desc: 'Open SNIPPER tab and connect your daily Upstox session. This gives live option prices, OI, and order execution.',
      action: { label: 'Open SNIPPER', tab: 'snipper' },
    },
    {
      step: '2',
      title: 'Check India VIX & Levels',
      te: 'India VIX & లెవెల్స్ చూడండి',
      desc: 'In Terminal, click the symbol name (e.g., NIFTY 50) to check India VIX, Crude Oil, Gold, and daily Support / Resistance.',
      action: { label: 'Open Terminal', tab: 'terminal' },
    },
    {
      step: '3',
      title: 'Backtest Before Trading',
      te: 'ట్రేడింగ్ ముందు Backtest చేయండి',
      desc: 'Run Backtest or "Run Past Test" in Algo Desk to see which signals have the highest win rate % before risking money.',
      action: { label: 'Open Backtest', tab: 'backtest' },
    },
    {
      step: '4',
      title: 'Set Profit Lock & Max Loss',
      te: 'లాభం లాక్ & గరిష్ట నష్టం సెట్ చేయండి',
      desc: 'Example: Daily Profit Lock = ₹2,000, Max Daily Loss = ₹2,000. Once either hits, algo automatically locks trading for the day.',
      action: { label: 'Open Algo Desk', tab: 'algo' },
    },
    {
      step: '5',
      title: 'Start in Paper Mode First',
      te: 'ముందు Paper మోడ్‌లో ప్రాక్టీస్ చేయండి',
      desc: 'Keep the top header switch on PAPER until your chosen signals show consistent accuracy over several market sessions.',
    },
    {
      step: '6',
      title: 'Switch to Live (With Confirmation)',
      te: 'కన్ఫర్మ్ చేసి Live మోడ్‌కు మారండి',
      desc: 'Flip the top global switch to LIVE only when ready. You will always be asked to confirm real order execution first.',
    },
  ];

  return (
    <div className="space-y-6">
      {/* Header */}
      <div className="border-b border-[#ECEDF0] pb-4 flex flex-wrap items-end justify-between gap-4">
        <div>
          <div className="inline-flex items-center gap-1.5 text-xs font-semibold text-[#008B68] mb-1">
            <BookOpen className="w-4 h-4" />
            Beginner Guide · English + తెలుగు
          </div>
          <h1 className="text-2xl font-semibold tracking-tight text-[#1E2233]">
            How to Use NiftyDesk
          </h1>
          <p className="mt-1 text-sm text-[#667085]">
            Simple step-by-step guide to chart signals, backtesting, anti-stop-loss hunting, and safe algo trading.
          </p>
        </div>
        <button
          type="button"
          onClick={() => onNavigateTab('terminal')}
          className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold text-white bg-[#00B386] hover:bg-[#009E76] rounded-lg cursor-pointer"
        >
          Go to Terminal
          <ArrowRight className="w-3.5 h-3.5" />
        </button>
      </div>

      {/* 6-Step Workflow */}
      <section className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
        {steps.map((s) => (
          <div
            key={s.step}
            className="bg-white border border-[#ECEDF0] rounded-xl p-4 flex flex-col justify-between gap-3"
          >
            <div>
              <div className="flex items-center gap-2.5">
                <span className="w-6 h-6 rounded-full bg-[#EBFCF7] text-[#008B68] text-xs font-bold flex items-center justify-center shrink-0">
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

      {/* Plain-English Concepts: What is Backtest? / Stop-Loss Hunting / Profit Lock */}
      <section className="grid grid-cols-1 lg:grid-cols-3 gap-4">
        <div className="bg-white border border-[#ECEDF0] rounded-xl p-5 space-y-2">
          <div className="flex items-center gap-2 text-[#4F46E5]">
            <FlaskConical className="w-4 h-4" />
            <h3 className="text-sm font-semibold text-[#1E2233]">What is Backtest? (బ్యాక్‌టెస్ట్ అంటే ఏమిటి?)</h3>
          </div>
          <p className="text-xs text-[#475467] leading-relaxed">
            Backtesting replays a strategy on <b>past real market candles</b> (for example, the last 30 days) to show how many times it won, lost, and how much money it would have made or lost.
          </p>
          <p className="text-xs text-[#047857] leading-relaxed">
            గత మార్కెట్ డేటాపై స్ట్రాటజీని పరీక్షించి, నిజమైన డబ్బు పెట్టే ముందే అది ఎంత % సక్సెస్ ఇస్తుందో తెలుసుకోవడం. నష్టం వచ్చే స్ట్రాటజీలను ముందుగానే తీసేయవచ్చు.
          </p>
        </div>

        <div className="bg-white border border-[#ECEDF0] rounded-xl p-5 space-y-2">
          <div className="flex items-center gap-2 text-[#C94126]">
            <ShieldAlert className="w-4 h-4" />
            <h3 className="text-sm font-semibold text-[#1E2233]">Stop-Loss Hunting Protection</h3>
          </div>
          <p className="text-xs text-[#475467] leading-relaxed">
            Markets often poke just below support for a few seconds to hit tight stop-losses, then immediately rally to the target. Turn on <b>Candle-Close Confirm</b> + <b>SL Buffer (pts)</b> + <b>Cooldown</b> in Algo Desk to reduce fakeout stop-outs.
          </p>
          <p className="text-xs text-[#047857] leading-relaxed">
            చిన్న విక్‌తో స్టాప్-లాస్ హిట్ అయి తర్వాత టార్గెట్‌కు వెళ్లడాన్ని తగ్గించడానికి: క్యాండిల్ క్లోజ్ కన్ఫర్మేషన్ + SL బఫర్ (5 pts) వాడండి.
          </p>
        </div>

        <div className="bg-white border border-[#ECEDF0] rounded-xl p-5 space-y-2">
          <div className="flex items-center gap-2 text-[#008B68]">
            <Lock className="w-4 h-4" />
            <h3 className="text-sm font-semibold text-[#1E2233]">Daily Profit Lock (e.g. ₹2,000)</h3>
          </div>
          <p className="text-xs text-[#475467] leading-relaxed">
            Many traders make ₹2,000 in the morning and lose ₹4,000 by afternoon due to overtrading. Set <b>Daily Profit Lock = ₹2,000</b> — as soon as today’s P&amp;L hits that target, the algo closes open paper trades and locks entries for the rest of the day.
          </p>
          <p className="text-xs text-[#047857] leading-relaxed">
            రోజుకు ₹2,000 లాభం రాగానే ఆటోమేటిక్‌గా ట్రేడింగ్ లాక్ అవుతుంది. దీనివల్ల ఓవర్-ట్రేడింగ్ జరగదు, వచ్చిన లాభం సురక్షితంగా ఉంటుంది.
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
              Clear meanings for every tag you see on the Terminal chart like ENG+, ENG-, M-STR, OR, OB, SN, POC, and VIX.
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
