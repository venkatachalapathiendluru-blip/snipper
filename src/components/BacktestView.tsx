import { useMemo, useState } from 'react';
import { Download, Crosshair } from 'lucide-react';
import type {
  BacktestResult,
  StrategyId,
  StrategyParameters,
  TradeRecord,
} from '../types/trading';
import { formatInr, formatIstDateTime, formatPrice } from '../engine/indicators';
import { EquityChart } from './EquityChart';
import { downloadTradesCsv } from '../utils/csv';

interface BacktestViewProps {
  symbol: string;
  lotSize: number;
  backtest: BacktestResult;
  params: StrategyParameters;
  onParamsChange: (next: StrategyParameters) => void;
  onInspectTrade: (trade: TradeRecord) => void;
}

export function BacktestView({
  symbol,
  lotSize,
  backtest,
  params,
  onParamsChange,
  onInspectTrade,
}: BacktestViewProps) {
  const [strategyFilter, setStrategyFilter] = useState<'all' | StrategyId>('all');
  const [outcomeFilter, setOutcomeFilter] = useState<'all' | 'win' | 'loss' | 'breakeven'>('all');

  const { metrics, trades, equityCurve, byStrategy } = backtest;

  const filteredTrades = useMemo(() => {
    return trades.filter((t) => {
      if (strategyFilter !== 'all' && t.strategyId !== strategyFilter) return false;
      if (outcomeFilter !== 'all' && t.outcome !== outcomeFilter) return false;
      return true;
    });
  }, [trades, strategyFilter, outcomeFilter]);

  const update = <K extends keyof StrategyParameters>(key: K, value: StrategyParameters[K]) => {
    onParamsChange({ ...params, [key]: value });
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-end justify-between gap-4 border-b border-[#ECEDF0] pb-4">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight text-[#1E2233]">
            Backtest Report
          </h1>
          <p className="mt-1 text-sm text-[#7C7E8C]">
            Trend-strategy simulation with brokerage and slippage for {symbol} (Lot {lotSize}).
          </p>
        </div>
        <button
          type="button"
          onClick={() => downloadTradesCsv(trades, symbol)}
          disabled={trades.length === 0}
          className="flex items-center gap-2 px-4 py-2 text-xs font-semibold text-[#1E2233] bg-white border border-[#ECEDF0] rounded-lg hover:bg-[#F2F4F7] disabled:opacity-40 transition-colors cursor-pointer whitespace-nowrap shrink-0"
        >
          <Download className="w-3.5 h-3.5" />
          Export Trades CSV
        </button>
      </div>

      {/* KPI Strip */}
      <div className="grid grid-cols-2 md:grid-cols-3 lg:grid-cols-6 gap-px bg-[#ECEDF0] border border-[#ECEDF0] rounded-xl overflow-hidden">
        {[
          {
            label: 'Net P&L',
            value: formatInr(metrics.netPnl),
            sub: `${metrics.returnPct >= 0 ? '+' : ''}${metrics.returnPct.toFixed(2)}% return`,
            tone: metrics.netPnl >= 0 ? 'text-[#00B386]' : 'text-[#EB5B3C]',
          },
          {
            label: 'Win Rate',
            value: `${metrics.winRate.toFixed(1)}%`,
            sub: `${metrics.wins}W · ${metrics.losses}L`,
            tone: 'text-[#1E2233]',
          },
          {
            label: 'Profit Factor',
            value: metrics.profitFactor.toFixed(2),
            sub: `Avg ${metrics.avgRMultiple >= 0 ? '+' : ''}${metrics.avgRMultiple.toFixed(2)}R`,
            tone:
              metrics.profitFactor >= 1.2
                ? 'text-[#00B386]'
                : metrics.profitFactor >= 1
                ? 'text-[#D97706]'
                : 'text-[#EB5B3C]',
          },
          {
            label: 'Max Drawdown',
            value: `${metrics.maxDrawdownPct.toFixed(2)}%`,
            sub: formatInr(metrics.maxDrawdownRs),
            tone: 'text-[#EB5B3C]',
          },
          {
            label: 'Expectancy',
            value: formatInr(metrics.expectancyRs),
            sub: `Fees ${formatInr(metrics.totalBrokerage)}`,
            tone: metrics.expectancyRs >= 0 ? 'text-[#00B386]' : 'text-[#EB5B3C]',
          },
          {
            label: 'Trades',
            value: String(metrics.totalTrades),
            sub: `${metrics.avgBarsHeld} bars avg`,
            tone: 'text-[#1E2233]',
          },
        ].map((kpi) => (
          <div key={kpi.label} className="bg-white px-4 py-3.5">
            <div className="text-[11px] text-[#7C7E8C]">{kpi.label}</div>
            <div className={`mt-1 text-lg font-mono font-semibold tabular-nums ${kpi.tone}`}>
              {kpi.value}
            </div>
            <div className="mt-0.5 text-[11px] font-mono text-[#7C7E8C] tabular-nums">
              {kpi.sub}
            </div>
          </div>
        ))}
      </div>

      {/* Equity Curve + Risk Controls */}
      <div className="grid grid-cols-1 xl:grid-cols-12 gap-5 items-stretch">
        <div className="xl:col-span-8 p-5 bg-white border border-[#ECEDF0] rounded-xl flex flex-col">
          <div className="flex items-center justify-between mb-3">
            <h2 className="text-sm font-semibold text-[#1E2233]">Equity Curve</h2>
            <span className="text-xs font-mono text-[#7C7E8C] tabular-nums">
              Base {formatInr(params.capital)}
            </span>
          </div>
          <EquityChart points={equityCurve} startingCapital={params.capital} />
        </div>

        <div className="xl:col-span-4 p-5 bg-white border border-[#ECEDF0] rounded-xl space-y-4">
          <h2 className="text-sm font-semibold text-[#1E2233] border-b border-[#ECEDF0] pb-2.5">
            Capital &amp; Risk
          </h2>

          <div className="grid grid-cols-2 gap-3">
            <label className="block space-y-1">
              <span className="text-xs text-[#7C7E8C]">Capital (₹)</span>
              <input
                type="number"
                min={50000}
                step={50000}
                value={params.capital}
                onChange={(e) => update('capital', Math.max(50000, Number(e.target.value) || 50000))}
                className="w-full px-2.5 py-1.5 text-xs font-mono tabular-nums bg-[#F8F9FB] border border-[#ECEDF0] rounded-lg text-[#1E2233] focus:outline-none focus:border-[#00B386]"
              />
            </label>
            <label className="block space-y-1">
              <span className="text-xs text-[#7C7E8C]">Sizing Mode</span>
              <select
                value={params.sizingMode}
                onChange={(e) =>
                  update('sizingMode', e.target.value as StrategyParameters['sizingMode'])
                }
                className="w-full px-2 py-1.5 text-xs bg-[#F8F9FB] border border-[#ECEDF0] rounded-lg text-[#1E2233] focus:outline-none focus:border-[#00B386]"
              >
                <option value="fixed_lot">Fixed Lots</option>
                <option value="risk_percent">Risk % Capital</option>
              </select>
            </label>
          </div>

          <div className="grid grid-cols-2 gap-3">
            {params.sizingMode === 'fixed_lot' ? (
              <label className="block space-y-1">
                <span className="text-xs text-[#7C7E8C]">Lots ({params.lots * lotSize} qty)</span>
                <input
                  type="number"
                  min={1}
                  max={50}
                  value={params.lots}
                  onChange={(e) => update('lots', Math.max(1, Number(e.target.value) || 1))}
                  className="w-full px-2.5 py-1.5 text-xs font-mono tabular-nums bg-[#F8F9FB] border border-[#ECEDF0] rounded-lg text-[#1E2233] focus:outline-none focus:border-[#00B386]"
                />
              </label>
            ) : (
              <label className="block space-y-1">
                <span className="text-xs text-[#7C7E8C]">Risk / Trade (%)</span>
                <input
                  type="number"
                  min={0.25}
                  max={5}
                  step={0.25}
                  value={params.riskPerTradePct}
                  onChange={(e) =>
                    update('riskPerTradePct', Math.max(0.25, Math.min(5, Number(e.target.value) || 1)))
                  }
                  className="w-full px-2.5 py-1.5 text-xs font-mono tabular-nums bg-[#F8F9FB] border border-[#ECEDF0] rounded-lg text-[#1E2233] focus:outline-none focus:border-[#00B386]"
                />
              </label>
            )}
            <label className="block space-y-1">
              <span className="text-xs text-[#7C7E8C]">Brokerage (₹)</span>
              <input
                type="number"
                min={0}
                step={10}
                value={params.brokeragePerTrade}
                onChange={(e) => update('brokeragePerTrade', Math.max(0, Number(e.target.value) || 0))}
                className="w-full px-2.5 py-1.5 text-xs font-mono tabular-nums bg-[#F8F9FB] border border-[#ECEDF0] rounded-lg text-[#1E2233] focus:outline-none focus:border-[#00B386]"
              />
            </label>
          </div>

          <label className="block space-y-1">
            <div className="flex justify-between text-xs text-[#7C7E8C]">
              <span>Slippage</span>
              <span className="font-mono tabular-nums text-[#1E2233]">
                {params.slippagePoints.toFixed(1)} pts
              </span>
            </div>
            <input
              type="range"
              min={0}
              max={6}
              step={0.5}
              value={params.slippagePoints}
              onChange={(e) => update('slippagePoints', Number(e.target.value))}
              className="w-full accent-[#00B386] cursor-pointer"
            />
          </label>

          <label className="flex items-center justify-between text-xs text-[#44475B] pt-1 cursor-pointer">
            <span>Move SL to Breakeven at +1R</span>
            <input
              type="checkbox"
              checked={params.breakevenAtOneR}
              onChange={(e) => update('breakevenAtOneR', e.target.checked)}
              className="w-4 h-4 accent-[#00B386] rounded cursor-pointer"
            />
          </label>
        </div>
      </div>

      {/* Strategy Breakdown */}
      <div className="bg-white border border-[#ECEDF0] rounded-xl overflow-hidden">
        <div className="px-5 py-3.5 border-b border-[#ECEDF0]">
          <h2 className="text-sm font-semibold text-[#1E2233]">Trend Strategy Comparison</h2>
        </div>
        <div className="overflow-x-auto">
          <table className="w-full text-xs text-left">
            <thead className="bg-[#F8F9FB] text-[#7C7E8C] border-b border-[#ECEDF0]">
              <tr>
                <th className="px-5 py-2.5 font-medium">Strategy</th>
                <th className="px-4 py-2.5 font-medium text-right">Trades</th>
                <th className="px-4 py-2.5 font-medium text-right">Win Rate</th>
                <th className="px-4 py-2.5 font-medium text-right">Profit Factor</th>
                <th className="px-4 py-2.5 font-medium text-right">Avg R</th>
                <th className="px-5 py-2.5 font-medium text-right">Net P&amp;L</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#F0F1F4] font-mono tabular-nums">
              {byStrategy.map((row) => (
                <tr key={row.strategyId} className="hover:bg-[#F8F9FB]">
                  <td className="px-5 py-3 font-sans font-semibold text-[#1E2233]">{row.name}</td>
                  <td className="px-4 py-3 text-right text-[#44475B]">{row.trades}</td>
                  <td className="px-4 py-3 text-right text-[#1E2233]">
                    {row.trades > 0 ? `${row.winRate.toFixed(1)}%` : '—'}
                  </td>
                  <td
                    className={`px-4 py-3 text-right font-medium ${
                      row.trades === 0
                        ? 'text-[#7C7E8C]'
                        : row.profitFactor >= 1.2
                        ? 'text-[#00B386]'
                        : row.profitFactor >= 1
                        ? 'text-[#D97706]'
                        : 'text-[#EB5B3C]'
                    }`}
                  >
                    {row.trades > 0 ? row.profitFactor.toFixed(2) : '—'}
                  </td>
                  <td className="px-4 py-3 text-right text-[#44475B]">
                    {row.trades > 0 ? `${row.avgR >= 0 ? '+' : ''}${row.avgR.toFixed(2)}R` : '—'}
                  </td>
                  <td
                    className={`px-5 py-3 text-right font-semibold ${
                      row.trades === 0
                        ? 'text-[#7C7E8C]'
                        : row.netPnl >= 0
                        ? 'text-[#00B386]'
                        : 'text-[#EB5B3C]'
                    }`}
                  >
                    {row.trades > 0 ? formatInr(row.netPnl) : '—'}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>

      {/* Trade Ledger */}
      <div className="bg-white border border-[#ECEDF0] rounded-xl overflow-hidden">
        <div className="px-5 py-3.5 border-b border-[#ECEDF0] flex flex-wrap items-center justify-between gap-3">
          <div>
            <h2 className="text-sm font-semibold text-[#1E2233]">Trade Ledger</h2>
            <p className="text-xs text-[#7C7E8C] mt-0.5">
              Click any trade to inspect it on the chart.
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <select
              value={strategyFilter}
              onChange={(e) => setStrategyFilter(e.target.value as 'all' | StrategyId)}
              aria-label="Filter by strategy"
              className="px-2.5 py-1.5 text-xs bg-[#F8F9FB] border border-[#ECEDF0] rounded-lg text-[#1E2233] focus:outline-none focus:border-[#00B386]"
            >
              <option value="all">All Trend Strategies</option>
              <option value="vwap_orb">VWAP + Opening Range</option>
              <option value="order_blocks">Trend Order Blocks</option>
              <option value="sniper">Trend Sniper Pullback</option>
            </select>
            <div className="flex items-center p-0.5 bg-[#F8F9FB] border border-[#ECEDF0] rounded-lg">
              {(['all', 'win', 'loss', 'breakeven'] as const).map((status) => (
                <button
                  key={status}
                  type="button"
                  onClick={() => setOutcomeFilter(status)}
                  className={`px-2.5 py-1 text-xs capitalize rounded-md transition-colors cursor-pointer whitespace-nowrap shrink-0 ${
                    outcomeFilter === status
                      ? 'bg-white text-[#1E2233] shadow-sm font-medium'
                      : 'text-[#7C7E8C] hover:text-[#1E2233]'
                  }`}
                >
                  {status === 'breakeven' ? 'BE' : status}
                </button>
              ))}
            </div>
          </div>
        </div>

        <div className="overflow-x-auto max-h-[420px]">
          <table className="w-full text-xs text-left">
            <thead className="sticky top-0 bg-[#F8F9FB] text-[#7C7E8C] border-b border-[#ECEDF0] z-10">
              <tr>
                <th className="px-4 py-2.5 font-medium">Entry (IST)</th>
                <th className="px-4 py-2.5 font-medium">Strategy</th>
                <th className="px-4 py-2.5 font-medium">Side</th>
                <th className="px-4 py-2.5 font-medium text-right">Entry</th>
                <th className="px-4 py-2.5 font-medium text-right">Exit</th>
                <th className="px-4 py-2.5 font-medium text-right">Pts</th>
                <th className="px-4 py-2.5 font-medium text-right">R-Mult</th>
                <th className="px-4 py-2.5 font-medium text-right">Net P&amp;L</th>
                <th className="px-4 py-2.5 font-medium">Outcome</th>
                <th className="px-4 py-2.5 font-medium text-right">View</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#F0F1F4] font-mono tabular-nums">
              {filteredTrades.length === 0 ? (
                <tr>
                  <td colSpan={10} className="px-4 py-10 text-center font-sans text-[#7C7E8C]">
                    No trades match the active filters.
                  </td>
                </tr>
              ) : (
                filteredTrades.map((t) => (
                  <tr
                    key={t.id}
                    onClick={() => onInspectTrade(t)}
                    className="hover:bg-[#F8F9FB] transition-colors cursor-pointer"
                  >
                    <td className="px-4 py-2.5 text-[#7C7E8C] whitespace-nowrap">
                      {formatIstDateTime(t.entryTime)}
                    </td>
                    <td className="px-4 py-2.5 font-sans text-[#1E2233] font-medium whitespace-nowrap">
                      {t.strategyName}
                    </td>
                    <td
                      className={`px-4 py-2.5 font-sans font-semibold whitespace-nowrap ${
                        t.direction === 'long' ? 'text-[#00B386]' : 'text-[#EB5B3C]'
                      }`}
                    >
                      {t.direction === 'long' ? 'Long' : 'Short'}
                    </td>
                    <td className="px-4 py-2.5 text-right text-[#1E2233]">
                      {formatPrice(t.entryPrice)}
                    </td>
                    <td className="px-4 py-2.5 text-right text-[#44475B]">
                      {formatPrice(t.exitPrice)}
                    </td>
                    <td
                      className={`px-4 py-2.5 text-right ${
                        t.points >= 0 ? 'text-[#00B386]' : 'text-[#EB5B3C]'
                      }`}
                    >
                      {t.points >= 0 ? '+' : ''}
                      {t.points.toFixed(1)}
                    </td>
                    <td className="px-4 py-2.5 text-right text-[#44475B]">
                      {t.rMultiple >= 0 ? '+' : ''}
                      {t.rMultiple.toFixed(2)}R
                    </td>
                    <td
                      className={`px-4 py-2.5 text-right font-semibold ${
                        t.netPnl >= 0 ? 'text-[#00B386]' : 'text-[#EB5B3C]'
                      }`}
                    >
                      {formatInr(t.netPnl)}
                    </td>
                    <td className="px-4 py-2.5 font-sans capitalize text-[#44475B] whitespace-nowrap">
                      {t.outcome}
                    </td>
                    <td className="px-4 py-2.5 text-right">
                      <Crosshair className="w-3.5 h-3.5 inline text-[#00B386]" />
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
}
