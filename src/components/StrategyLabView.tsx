import { RotateCcw, ArrowUpRight } from 'lucide-react';
import {
  DEFAULT_STRATEGY_PARAMS,
  STRATEGY_META,
  type BacktestResult,
  type StrategyId,
  type StrategyParameters,
  type StrategySignal,
} from '../types/trading';
import { formatInr, formatIstDateTime, formatPrice } from '../engine/indicators';

interface StrategyLabViewProps {
  params: StrategyParameters;
  onParamsChange: (next: StrategyParameters) => void;
  enabledStrategies: StrategyId[];
  onToggleStrategy: (id: StrategyId) => void;
  backtest: BacktestResult;
  signals: StrategySignal[];
  onInspectSignal: (signal: StrategySignal) => void;
}

const ORDERED_STRATEGIES: StrategyId[] = ['vwap_orb', 'order_blocks', 'sniper'];

export function StrategyLabView({
  params,
  onParamsChange,
  enabledStrategies,
  onToggleStrategy,
  backtest,
  signals,
  onInspectSignal,
}: StrategyLabViewProps) {
  const update = <K extends keyof StrategyParameters>(key: K, value: StrategyParameters[K]) => {
    onParamsChange({ ...params, [key]: value });
  };

  const recentSignals = [...signals].reverse().slice(0, 10);

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-end justify-between gap-4 border-b border-[#ECEDF0] pb-4">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight text-[#1E2233]">
            Strategy Rules &amp; Parameters
          </h1>
          <p className="mt-1 text-sm text-[#7C7E8C]">
            Tune the three trend-market strategies and compare results live on your loaded candles.
          </p>
        </div>
        <button
          type="button"
          onClick={() => onParamsChange({ ...DEFAULT_STRATEGY_PARAMS })}
          className="flex items-center gap-2 px-3.5 py-2 text-xs font-semibold text-[#44475B] bg-white border border-[#ECEDF0] rounded-lg hover:bg-[#F2F4F7] transition-colors cursor-pointer whitespace-nowrap shrink-0"
        >
          <RotateCcw className="w-3.5 h-3.5" />
          Reset Defaults
        </button>
      </div>

      <div className="grid grid-cols-1 xl:grid-cols-12 gap-5 items-start">
        <div className="xl:col-span-8 space-y-4">
          {ORDERED_STRATEGIES.map((id) => {
            const meta = STRATEGY_META[id];
            const stats = backtest.byStrategy.find((s) => s.strategyId === id);
            const active = enabledStrategies.includes(id);
            const count = signals.filter((s) => s.strategyId === id).length;

            return (
              <div
                key={id}
                className={`p-5 rounded-xl border bg-white transition-colors ${
                  active ? 'border-[#00D09C]/60' : 'border-[#ECEDF0]'
                }`}
              >
                <div className="flex flex-wrap items-start justify-between gap-4">
                  <div className="space-y-1.5 max-w-2xl">
                    <div className="flex flex-wrap items-center gap-x-2.5 gap-y-1">
                      <h2 className="text-base font-semibold text-[#1E2233]">{meta.name}</h2>
                      <span className="text-xs text-[#7C7E8C]">
                        {meta.category}
                        <span className="mx-1.5" aria-hidden="true">·</span>
                        Target {meta.expectedRR}
                      </span>
                    </div>
                    <p className="text-sm text-[#7C7E8C] leading-relaxed">{meta.summary}</p>
                  </div>

                  <button
                    type="button"
                    onClick={() => onToggleStrategy(id)}
                    className={`px-3.5 py-1.5 text-xs font-semibold rounded-lg border transition-colors cursor-pointer whitespace-nowrap shrink-0 ${
                      active
                        ? 'bg-[#EBFCF7] text-[#008B68] border-[#00D09C]'
                        : 'bg-white text-[#7C7E8C] border-[#ECEDF0] hover:text-[#1E2233]'
                    }`}
                  >
                    {active ? 'Active' : 'Enable'}
                  </button>
                </div>

                <div className="mt-4 pt-4 border-t border-[#F0F1F4] grid grid-cols-2 sm:grid-cols-5 gap-4 font-mono tabular-nums">
                  <div>
                    <div className="text-[11px] font-sans text-[#7C7E8C]">Signals</div>
                    <div className="text-sm font-semibold text-[#1E2233] mt-0.5">{count}</div>
                  </div>
                  <div>
                    <div className="text-[11px] font-sans text-[#7C7E8C]">Win Rate</div>
                    <div className="text-sm font-semibold text-[#1E2233] mt-0.5">
                      {stats && stats.trades > 0 ? `${stats.winRate.toFixed(1)}%` : '—'}
                    </div>
                  </div>
                  <div>
                    <div className="text-[11px] font-sans text-[#7C7E8C]">Profit Factor</div>
                    <div
                      className={`text-sm font-semibold mt-0.5 ${
                        !stats || stats.trades === 0
                          ? 'text-[#7C7E8C]'
                          : stats.profitFactor >= 1.2
                          ? 'text-[#00B386]'
                          : 'text-[#EB5B3C]'
                      }`}
                    >
                      {stats && stats.trades > 0 ? stats.profitFactor.toFixed(2) : '—'}
                    </div>
                  </div>
                  <div>
                    <div className="text-[11px] font-sans text-[#7C7E8C]">Avg R</div>
                    <div className="text-sm font-semibold text-[#44475B] mt-0.5">
                      {stats && stats.trades > 0
                        ? `${stats.avgR >= 0 ? '+' : ''}${stats.avgR.toFixed(2)}R`
                        : '—'}
                    </div>
                  </div>
                  <div>
                    <div className="text-[11px] font-sans text-[#7C7E8C]">Net P&amp;L</div>
                    <div
                      className={`text-sm font-semibold mt-0.5 ${
                        !stats || stats.trades === 0
                          ? 'text-[#7C7E8C]'
                          : stats.netPnl >= 0
                          ? 'text-[#00B386]'
                          : 'text-[#EB5B3C]'
                      }`}
                    >
                      {stats && stats.trades > 0 ? formatInr(stats.netPnl) : '—'}
                    </div>
                  </div>
                </div>
              </div>
            );
          })}
        </div>

        <div className="xl:col-span-4 space-y-5">
          <div className="p-5 bg-white border border-[#ECEDF0] rounded-xl space-y-5">
            <h2 className="text-sm font-semibold text-[#1E2233] border-b border-[#ECEDF0] pb-2.5">
              Parameters
            </h2>

            <div className="space-y-3">
              <div className="text-xs font-semibold text-[#44475B]">VWAP + Opening Range</div>
              <label className="block space-y-1">
                <div className="flex justify-between text-xs text-[#7C7E8C]">
                  <span>Opening Range Window</span>
                  <span className="font-mono tabular-nums text-[#1E2233]">
                    {params.orbMinutes} min
                  </span>
                </div>
                <input
                  type="range"
                  min={15}
                  max={60}
                  step={15}
                  value={params.orbMinutes}
                  onChange={(e) => update('orbMinutes', Number(e.target.value))}
                  className="w-full accent-[#00B386] cursor-pointer"
                />
              </label>
              <label className="block space-y-1">
                <div className="flex justify-between text-xs text-[#7C7E8C]">
                  <span>Volume Spike Threshold</span>
                  <span className="font-mono tabular-nums text-[#1E2233]">
                    {params.orbVolumeMultiplier.toFixed(2)}×
                  </span>
                </div>
                <input
                  type="range"
                  min={0.8}
                  max={2.0}
                  step={0.05}
                  value={params.orbVolumeMultiplier}
                  onChange={(e) => update('orbVolumeMultiplier', Number(e.target.value))}
                  className="w-full accent-[#00B386] cursor-pointer"
                />
              </label>
            </div>

            <div className="border-t border-[#ECEDF0] pt-4 space-y-3">
              <div className="text-xs font-semibold text-[#44475B]">Trend Order Blocks</div>
              <label className="block space-y-1">
                <div className="flex justify-between text-xs text-[#7C7E8C]">
                  <span>Displacement (ATR)</span>
                  <span className="font-mono tabular-nums text-[#1E2233]">
                    {params.obDisplacementAtr.toFixed(1)}×
                  </span>
                </div>
                <input
                  type="range"
                  min={1.0}
                  max={2.4}
                  step={0.1}
                  value={params.obDisplacementAtr}
                  onChange={(e) => update('obDisplacementAtr', Number(e.target.value))}
                  className="w-full accent-[#00B386] cursor-pointer"
                />
              </label>
            </div>

            <div className="border-t border-[#ECEDF0] pt-4 space-y-3">
              <div className="text-xs font-semibold text-[#44475B]">Trend Sniper Pullback</div>
              <label className="block space-y-1">
                <div className="flex justify-between text-xs text-[#7C7E8C]">
                  <span>Swing Lookback</span>
                  <span className="font-mono tabular-nums text-[#1E2233]">
                    {params.sniperSwingLength} bars
                  </span>
                </div>
                <input
                  type="range"
                  min={4}
                  max={16}
                  step={1}
                  value={params.sniperSwingLength}
                  onChange={(e) => update('sniperSwingLength', Number(e.target.value))}
                  className="w-full accent-[#00B386] cursor-pointer"
                />
              </label>
              <label className="block space-y-1">
                <div className="flex justify-between text-xs text-[#7C7E8C]">
                  <span>Target R:R</span>
                  <span className="font-mono tabular-nums text-[#1E2233]">
                    1 : {params.sniperTargetRR.toFixed(1)}
                  </span>
                </div>
                <input
                  type="range"
                  min={1.5}
                  max={3.5}
                  step={0.1}
                  value={params.sniperTargetRR}
                  onChange={(e) => update('sniperTargetRR', Number(e.target.value))}
                  className="w-full accent-[#00B386] cursor-pointer"
                />
              </label>
              <label className="flex items-center justify-between text-xs text-[#44475B] pt-1 cursor-pointer">
                <span>Require EMA 20 / 50 trend filter</span>
                <input
                  type="checkbox"
                  checked={params.sniperRequireEmaFilter}
                  onChange={(e) => update('sniperRequireEmaFilter', e.target.checked)}
                  className="w-4 h-4 accent-[#00B386] rounded cursor-pointer"
                />
              </label>
            </div>
          </div>

          <div className="p-5 bg-white border border-[#ECEDF0] rounded-xl">
            <h2 className="text-sm font-semibold text-[#1E2233] border-b border-[#ECEDF0] pb-2.5">
              Latest Signals
            </h2>
            <div className="divide-y divide-[#F0F1F4]">
              {recentSignals.slice(0, 6).map((sig) => (
                <button
                  key={sig.id}
                  type="button"
                  onClick={() => onInspectSignal(sig)}
                  className="w-full flex items-center justify-between py-2.5 text-left hover:bg-[#F8F9FB] px-1.5 -mx-1.5 rounded-lg transition-colors cursor-pointer"
                >
                  <div>
                    <div className="flex items-center gap-2 text-xs">
                      <span
                        className={
                          sig.direction === 'long'
                            ? 'font-semibold text-[#00B386]'
                            : 'font-semibold text-[#EB5B3C]'
                        }
                      >
                        {sig.direction === 'long' ? 'Long' : 'Short'}
                      </span>
                      <span className="text-[#1E2233] font-medium">{sig.strategyName}</span>
                    </div>
                    <div className="text-[11px] font-mono text-[#7C7E8C] tabular-nums mt-0.5">
                      {formatIstDateTime(sig.time)} · {formatPrice(sig.entryPrice)}
                    </div>
                  </div>
                  <ArrowUpRight className="w-3.5 h-3.5 text-[#7C7E8C]" />
                </button>
              ))}
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
