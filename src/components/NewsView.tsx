import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  ExternalLink,
  Newspaper,
  RefreshCw,
  Search,
  ShieldCheck,
  TrendingDown,
  TrendingUp,
} from 'lucide-react';

interface NewsItem {
  id: string;
  title: string;
  link: string;
  source: string;
  sourceId: string;
  topic: string;
  publishedAt: string;
  score: number;
  sentiment: 'bullish' | 'bearish' | 'neutral';
}

interface SourceStat {
  id: string;
  name: string;
  ok: boolean;
  bullish: number;
  bearish: number;
  neutral: number;
  netScore: number;
}

interface NewsResponse {
  updatedAt: string;
  total: number;
  liveSources: number;
  totalSources: number;
  agreeingSources: number;
  sentimentScore: number;
  verdict: string;
  bullishCount: number;
  bearishCount: number;
  neutralCount: number;
  bullishPct: number;
  bearishPct: number;
  neutralPct: number;
  topBullish: NewsItem[];
  topBearish: NewsItem[];
  sourceStats: SourceStat[];
  topics: Array<{ name: string; count: number }>;
  items: NewsItem[];
}

interface NewsViewProps {
  onConfirmTerminal: () => void;
}

function formatTimeAgo(dateStr: string): string {
  const ts = Date.parse(dateStr);
  if (!Number.isFinite(ts)) return '';
  const diffMin = Math.max(0, Math.round((Date.now() - ts) / 60_000));
  if (diffMin < 60) return `${diffMin}m ago`;
  const hrs = Math.round(diffMin / 60);
  if (hrs < 24) return `${hrs}h ago`;
  return `${Math.round(hrs / 24)}d ago`;
}

export function NewsView({ onConfirmTerminal }: NewsViewProps) {
  const [data, setData] = useState<NewsResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [topic, setTopic] = useState<string>('All');
  const [sentimentFilter, setSentimentFilter] = useState<'all' | 'bullish' | 'bearish' | 'neutral'>('all');
  const [query, setQuery] = useState('');

  const loadNews = useCallback(async (force = false) => {
    setLoading(true);
    setError(null);
    try {
      const resp = await fetch(`/api/news${force ? '?refresh=1' : ''}`);
      if (!resp.ok) throw new Error(`News feed returned ${resp.status}`);
      const json = (await resp.json()) as NewsResponse;
      setData(json);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to fetch live market headlines.');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadNews(false);
  }, [loadNews]);

  const filteredItems = useMemo(() => {
    if (!data) return [];
    const q = query.trim().toLowerCase();
    return data.items.filter((item) => {
      if (topic !== 'All' && item.topic !== topic) return false;
      if (sentimentFilter !== 'all' && item.sentiment !== sentimentFilter) return false;
      if (q && !`${item.title} ${item.source} ${item.topic}`.toLowerCase().includes(q)) return false;
      return true;
    });
  }, [data, topic, sentimentFilter, query]);

  const scorePct = data ? Math.max(0, Math.min(100, (data.sentimentScore + 100) / 2)) : 50;
  const updatedIst = data
    ? new Date(data.updatedAt).toLocaleTimeString('en-IN', {
        hour: '2-digit',
        minute: '2-digit',
        timeZone: 'Asia/Kolkata',
      }) + ' IST'
    : '';

  return (
    <div className="space-y-4 w-full">
      {/* Header */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-xl font-bold text-[#1E2233] tracking-tight">
            Market News & Trend Confirmation
          </h1>
          <p className="text-xs text-[#667085] mt-0.5">
            Live headlines aggregated across Indian & global financial sources to gauge bullish vs bearish bias.
          </p>
        </div>
        <div className="flex items-center gap-2">
          {updatedIst && (
            <span className="text-[11px] font-mono text-[#7C7E8C]">Updated {updatedIst}</span>
          )}
          <button
            type="button"
            onClick={() => void loadNews(true)}
            disabled={loading}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-[#1E2233] bg-white border border-[#D0D5DD] hover:border-[#00B386] rounded-lg cursor-pointer disabled:opacity-50"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
            Refresh Live
          </button>
          <button
            type="button"
            onClick={onConfirmTerminal}
            className="px-3.5 py-1.5 text-xs font-semibold text-white bg-[#00B386] hover:bg-[#009E76] rounded-lg cursor-pointer"
          >
            Confirm on Terminal
          </button>
        </div>
      </div>

      {/* Confirmation Notice Banner */}
      <div className="px-3.5 py-2.5 rounded-xl border border-[#DCE2FF] bg-[#F5F7FF] flex items-center gap-2 text-xs text-[#3730A3]">
        <ShieldCheck className="w-4 h-4 shrink-0" />
        <span>
          <strong>Confirmation View Only:</strong> Use news sentiment strictly as a secondary check alongside Terminal levels, OI, Volume Profiles, and Traps. It does not change or trigger your automated paper/live algo trades.
        </span>
      </div>

      {error && (
        <div className="p-3 rounded-lg border border-[#FECACA] bg-[#FEF2F0] text-xs text-[#B91C1C]">
          {error}
        </div>
      )}

      {loading && !data && (
        <div className="p-10 bg-white border border-[#ECEDF0] rounded-xl text-center text-xs text-[#667085]">
          Fetching live headlines from 6 financial feeds…
        </div>
      )}

      {data && (
        <>
          {/* Summary KPI Grid */}
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-3">
            <div className="lg:col-span-7 bg-white border border-[#ECEDF0] rounded-xl p-4 flex flex-col justify-between gap-3">
              <div className="flex items-start justify-between gap-3">
                <div>
                  <div className="text-[11px] font-medium text-[#667085]">
                    Overall News Sentiment · {data.total} unique headlines · {data.liveSources}/{data.totalSources} live sources
                  </div>
                  <div className="mt-1 flex items-center gap-2 text-xl font-bold text-[#1E2233]">
                    <Newspaper className="w-5 h-5 text-[#475467]" />
                    <span>{data.verdict}</span>
                  </div>
                </div>
                <div className="text-right font-mono tabular-nums">
                  <div className="text-[11px] text-[#667085]">Sentiment Score</div>
                  <div
                    className={`text-xl font-bold ${
                      data.sentimentScore >= 20
                        ? 'text-[#008B68]'
                        : data.sentimentScore <= -20
                        ? 'text-[#C94126]'
                        : 'text-[#1E2233]'
                    }`}
                  >
                    {data.sentimentScore > 0 ? '+' : ''}
                    {data.sentimentScore}
                    <span className="text-xs font-normal text-[#7C7E8C]"> / 100</span>
                  </div>
                </div>
              </div>

              <div className="space-y-1.5">
                <div className="flex justify-between text-[10px] font-semibold">
                  <span className="text-[#C94126]">Bearish -100</span>
                  <span className="text-[#667085]">Neutral 0</span>
                  <span className="text-[#008B68]">+100 Bullish</span>
                </div>
                <div className="relative h-2 rounded-full bg-gradient-to-r from-[#FCA5A5] via-[#E5E7EB] to-[#6EE7B7]">
                  <span
                    className="absolute top-1/2 -translate-y-1/2 -translate-x-1/2 w-2 h-4 rounded-sm bg-[#334155] border border-white shadow"
                    style={{ left: `${scorePct}%` }}
                  />
                </div>
              </div>

              <p className="text-xs text-[#475467]">
                {data.sentimentScore >= 20
                  ? `Bullish headlines dominate (${data.bullishPct}% bullish vs ${data.bearishPct}% bearish). Look for pullbacks toward VWAP / Session POC to confirm CE continuation.`
                  : data.sentimentScore <= -20
                  ? `Bearish headlines dominate (${data.bearishPct}% bearish vs ${data.bullishPct}% bullish). Watch breakdown levels and avoid catching falling knives.`
                  : `News flow is mixed and balanced (${data.bullishPct}% bullish vs ${data.bearishPct}% bearish). Expect range-bound, two-sided price action where technical levels matter more than headlines.`}
              </p>
            </div>

            <div className="lg:col-span-5 grid grid-cols-2 gap-3">
              <div className="bg-white border border-[#ECEDF0] rounded-xl p-4 space-y-2">
                <div className="flex items-center justify-between text-xs text-[#667085]">
                  <span>Bullish News</span>
                  <TrendingUp className="w-3.5 h-3.5 text-[#00B386]" />
                </div>
                <div className="flex items-baseline gap-1.5 font-mono tabular-nums">
                  <span className="text-2xl font-bold text-[#008B68]">{data.bullishPct}%</span>
                  <span className="text-xs text-[#7C7E8C]">{data.bullishCount} stories</span>
                </div>
                <div className="h-1.5 rounded-full bg-[#F2F4F7] overflow-hidden">
                  <div className="h-full bg-[#00B386]" style={{ width: `${data.bullishPct}%` }} />
                </div>
              </div>

              <div className="bg-white border border-[#ECEDF0] rounded-xl p-4 space-y-2">
                <div className="flex items-center justify-between text-xs text-[#667085]">
                  <span>Bearish News</span>
                  <TrendingDown className="w-3.5 h-3.5 text-[#EB5B3C]" />
                </div>
                <div className="flex items-baseline gap-1.5 font-mono tabular-nums">
                  <span className="text-2xl font-bold text-[#C94126]">{data.bearishPct}%</span>
                  <span className="text-xs text-[#7C7E8C]">{data.bearishCount} stories</span>
                </div>
                <div className="h-1.5 rounded-full bg-[#F2F4F7] overflow-hidden">
                  <div className="h-full bg-[#EB5B3C]" style={{ width: `${data.bearishPct}%` }} />
                </div>
              </div>

              <div className="col-span-2 bg-white border border-[#ECEDF0] rounded-xl p-4 space-y-2">
                <div className="flex items-center justify-between text-xs">
                  <span className="text-[#667085] font-medium">Source Consensus</span>
                  <span className="font-semibold text-[#1E2233]">
                    {data.agreeingSources} of {data.liveSources} agree
                  </span>
                </div>
                <div className="h-2.5 rounded-full overflow-hidden flex bg-[#E5E7EB]">
                  <div className="bg-[#00B386]" style={{ width: `${data.bullishPct}%` }} />
                  <div className="bg-[#D0D5DD]" style={{ width: `${data.neutralPct}%` }} />
                  <div className="bg-[#EB5B3C]" style={{ width: `${data.bearishPct}%` }} />
                </div>
                <div className="flex justify-between text-[10px] text-[#667085] font-mono tabular-nums">
                  <span>Bullish {data.bullishCount}</span>
                  <span>Neutral {data.neutralCount} ({data.neutralPct}%)</span>
                  <span>Bearish {data.bearishCount}</span>
                </div>
              </div>
            </div>
          </div>

          {/* Top Bullish Drivers & Top Bearish Risks */}
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-3">
            <div className="bg-white border border-[#ECEDF0] rounded-xl p-4 space-y-2.5">
              <div className="flex items-center justify-between">
                <span className="text-xs font-bold text-[#1E2233] inline-flex items-center gap-1.5">
                  <TrendingUp className="w-3.5 h-3.5 text-[#008B68]" />
                  Top Bullish Drivers
                </span>
                <span className="text-[10px] font-semibold text-[#008B68]">
                  {data.topBullish.length} highlighted
                </span>
              </div>
              <div className="divide-y divide-[#F2F4F7]">
                {data.topBullish.length === 0 ? (
                  <p className="py-4 text-xs text-[#7C7E8C]">No strongly bullish headlines right now.</p>
                ) : (
                  data.topBullish.map((item) => (
                    <a
                      key={item.id}
                      href={item.link || undefined}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="py-2 flex items-start justify-between gap-3 group"
                    >
                      <div className="min-w-0">
                        <div className="text-xs font-medium text-[#1E2233] group-hover:text-[#008B68] leading-snug">
                          {item.title}
                        </div>
                        <div className="text-[10px] text-[#7C7E8C] mt-0.5">
                          {item.source} · {item.topic} · {formatTimeAgo(item.publishedAt)}
                        </div>
                      </div>
                      <span className="shrink-0 font-mono text-[11px] font-bold text-[#008B68]">
                        +{item.score.toFixed(1)}
                      </span>
                    </a>
                  ))
                )}
              </div>
            </div>

            <div className="bg-white border border-[#ECEDF0] rounded-xl p-4 space-y-2.5">
              <div className="flex items-center justify-between">
                <span className="text-xs font-bold text-[#1E2233] inline-flex items-center gap-1.5">
                  <TrendingDown className="w-3.5 h-3.5 text-[#C94126]" />
                  Top Bearish Risks
                </span>
                <span className="text-[10px] font-semibold text-[#C94126]">
                  {data.topBearish.length} highlighted
                </span>
              </div>
              <div className="divide-y divide-[#F2F4F7]">
                {data.topBearish.length === 0 ? (
                  <p className="py-4 text-xs text-[#7C7E8C]">No strongly bearish headlines right now.</p>
                ) : (
                  data.topBearish.map((item) => (
                    <a
                      key={item.id}
                      href={item.link || undefined}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="py-2 flex items-start justify-between gap-3 group"
                    >
                      <div className="min-w-0">
                        <div className="text-xs font-medium text-[#1E2233] group-hover:text-[#C94126] leading-snug">
                          {item.title}
                        </div>
                        <div className="text-[10px] text-[#7C7E8C] mt-0.5">
                          {item.source} · {item.topic} · {formatTimeAgo(item.publishedAt)}
                        </div>
                      </div>
                      <span className="shrink-0 font-mono text-[11px] font-bold text-[#C94126]">
                        {item.score.toFixed(1)}
                      </span>
                    </a>
                  ))
                )}
              </div>
            </div>
          </div>

          {/* Breakdown by Source */}
          <div className="bg-white border border-[#ECEDF0] rounded-xl p-4 space-y-3">
            <div className="text-xs font-bold text-[#1E2233]">Breakdown by Source</div>
            <div className="grid grid-cols-2 md:grid-cols-3 lg:grid-cols-6 gap-2.5">
              {data.sourceStats.map((src) => {
                const total = Math.max(1, src.bullish + src.neutral + src.bearish);
                return (
                  <div key={src.id} className="p-2.5 rounded-lg border border-[#ECEDF0] bg-[#FAFBFC] space-y-1.5">
                    <div className="flex items-center justify-between gap-1">
                      <span className="text-[11px] font-semibold text-[#1E2233] truncate">{src.name}</span>
                      <span
                        className={`text-[10px] font-mono font-bold ${
                          !src.ok
                            ? 'text-[#98A2B3]'
                            : src.netScore > 0
                            ? 'text-[#008B68]'
                            : src.netScore < 0
                            ? 'text-[#C94126]'
                            : 'text-[#667085]'
                        }`}
                      >
                        {!src.ok ? 'off' : src.netScore > 0 ? `+${src.netScore}` : src.netScore}
                      </span>
                    </div>
                    <div className="h-1.5 rounded-full overflow-hidden flex bg-[#E5E7EB]">
                      <div className="bg-[#00B386]" style={{ width: `${(src.bullish / total) * 100}%` }} />
                      <div className="bg-[#CBD5E1]" style={{ width: `${(src.neutral / total) * 100}%` }} />
                      <div className="bg-[#EB5B3C]" style={{ width: `${(src.bearish / total) * 100}%` }} />
                    </div>
                    <div className="flex justify-between text-[9px] font-mono text-[#667085]">
                      <span>B {src.bullish}</span>
                      <span>N {src.neutral}</span>
                      <span>S {src.bearish}</span>
                    </div>
                  </div>
                );
              })}
            </div>

            {/* Topic Pills + Search + Sentiment Filter */}
            <div className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-[#F2F4F7]">
              <div className="flex flex-wrap items-center gap-1.5">
                <button
                  type="button"
                  onClick={() => setTopic('All')}
                  className={`px-2.5 py-1 rounded-md text-[11px] font-semibold cursor-pointer ${
                    topic === 'All' ? 'bg-[#1E2233] text-white' : 'bg-[#F2F4F7] text-[#475467] hover:bg-[#E4E7EC]'
                  }`}
                >
                  All Topics ({data.total})
                </button>
                {data.topics.map((t) => (
                  <button
                    key={t.name}
                    type="button"
                    onClick={() => setTopic(t.name)}
                    className={`px-2.5 py-1 rounded-md text-[11px] font-medium cursor-pointer ${
                      topic === t.name ? 'bg-[#008B68] text-white' : 'bg-[#F2F4F7] text-[#475467] hover:bg-[#E4E7EC]'
                    }`}
                  >
                    {t.name} <span className="font-mono text-[10px] opacity-80">{t.count}</span>
                  </button>
                ))}
              </div>
              <div className="flex items-center gap-2">
                <div className="relative">
                  <Search className="w-3.5 h-3.5 text-[#98A2B3] absolute left-2.5 top-1/2 -translate-y-1/2" />
                  <input
                    value={query}
                    onChange={(e) => setQuery(e.target.value)}
                    placeholder="Search NIFTY, RBI, crude..."
                    className="pl-8 pr-3 py-1 text-xs border border-[#D0D5DD] rounded-lg bg-white focus:outline-none focus:border-[#00B386] w-48"
                  />
                </div>
                <select
                  value={sentimentFilter}
                  onChange={(e) => setSentimentFilter(e.target.value as 'all' | 'bullish' | 'bearish' | 'neutral')}
                  aria-label="Filter by sentiment"
                  className="px-2 py-1 text-xs border border-[#D0D5DD] rounded-lg bg-white focus:outline-none"
                >
                  <option value="all">All Sentiment</option>
                  <option value="bullish">Bullish Only</option>
                  <option value="bearish">Bearish Only</option>
                  <option value="neutral">Neutral Only</option>
                </select>
              </div>
            </div>
          </div>

          {/* Live Headline Feed */}
          <div className="bg-white border border-[#ECEDF0] rounded-xl overflow-hidden">
            <div className="px-4 py-2.5 border-b border-[#ECEDF0] bg-[#FAFBFC] flex items-center justify-between text-xs font-semibold text-[#1E2233]">
              <span>Live Headlines ({filteredItems.length})</span>
              <span className="text-[11px] font-normal text-[#667085]">Opens source article in new tab</span>
            </div>
            <div className="divide-y divide-[#F2F4F7] max-h-[520px] overflow-y-auto">
              {filteredItems.map((item) => (
                <div key={item.id} className="px-4 py-2.5 flex items-center justify-between gap-3 hover:bg-[#FAFBFC]">
                  <div className="min-w-0">
                    {item.link ? (
                      <a
                        href={item.link}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="text-xs font-medium text-[#1E2233] hover:text-[#008B68] inline-flex items-center gap-1"
                      >
                        <span className="truncate">{item.title}</span>
                        <ExternalLink className="w-3 h-3 shrink-0 opacity-50" />
                      </a>
                    ) : (
                      <div className="text-xs font-medium text-[#1E2233] truncate">{item.title}</div>
                    )}
                    <div className="text-[10px] text-[#7C7E8C] mt-0.5">
                      {item.source} · {item.topic} · {formatTimeAgo(item.publishedAt)}
                    </div>
                  </div>
                  <span
                    className={`shrink-0 px-2 py-0.5 rounded text-[10px] font-semibold capitalize font-mono ${
                      item.sentiment === 'bullish'
                        ? 'bg-[#EBFCF7] text-[#008B68]'
                        : item.sentiment === 'bearish'
                        ? 'bg-[#FEF2F0] text-[#C94126]'
                        : 'bg-[#F2F4F7] text-[#475467]'
                    }`}
                  >
                    {item.sentiment} {item.score > 0 ? `+${item.score}` : item.score < 0 ? item.score : ''}
                  </span>
                </div>
              ))}
            </div>
          </div>
        </>
      )}
    </div>
  );
}
