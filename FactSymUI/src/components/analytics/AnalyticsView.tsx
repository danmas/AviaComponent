import React from 'react';
import {
  Activity,
  BarChart3,
  Clock,
  Cpu,
  Flame,
  Info,
  Minus,
  Plus,
  TrendingUp,
} from 'lucide-react';
import type { EfficiencyAnalytics, WhatIfExtraCapacity } from '../../engine/analyticsEngine';
import type { ShopSnapshot, TimelineIndex } from '../../engine/replayEngine';
import { formatDurationCompact, formatMinuteLabel } from '../../engine/replayEngine';
import { formatRubles } from '../../utils/visualTokens';

interface AnalyticsViewProps {
  index: TimelineIndex;
  snapshot: ShopSnapshot;
  analytics: EfficiencyAnalytics;
  whatIf: WhatIfExtraCapacity;
  onUpdateWhatIf: (next: WhatIfExtraCapacity) => void;
  onJumpToOrderInShop: (orderId: string) => void;
}

export const AnalyticsView: React.FC<AnalyticsViewProps> = ({
  index,
  snapshot,
  analytics,
  whatIf,
  onUpdateWhatIf,
  onJumpToOrderInShop,
}) => {
  const shiftMinutes = index.dataset.shiftMinutes || 720;
  const maxAvgWait = Math.max(60, ...analytics.areaRows.map((r) => r.avgWaitMin));

  return (
    <div className="space-y-5">
      {/* Calibration Transparency Strip */}
      <div className="flex items-start gap-2.5 px-4 py-2.5 border border-slate-800 bg-[#0D1321] text-xs text-slate-300">
        <Info className="w-4 h-4 text-cyan-400 shrink-0 mt-0.5" />
        <span className="font-mono text-[11px]">{analytics.calibrationNote}</span>
      </div>

      {/* Top Efficiency KPI Ribbon */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 border border-slate-800 bg-[#0B101B]">
        <div className="p-4 border-b sm:border-r border-slate-800">
          <div className="text-[11px] font-mono uppercase tracking-wider text-slate-400 flex items-center justify-between">
            <span>Эффективность потока</span>
            <Activity className="w-4 h-4 text-cyan-400" />
          </div>
          <div className="text-3xl font-mono font-bold tabular-nums text-cyan-300 mt-1.5">
            {analytics.overallFlowEfficiencyPct}
            <span className="text-sm font-normal text-slate-400 ml-1">%</span>
          </div>
          <div className="text-[11px] font-mono text-slate-400 mt-1">
            доля обработки к (обработка + очередь)
          </div>
        </div>

        <div className="p-4 border-b lg:border-b-0 lg:border-r border-slate-800">
          <div className="text-[11px] font-mono uppercase tracking-wider text-slate-400 flex items-center justify-between">
            <span>Обработка / Пролеживание</span>
            <Clock className="w-4 h-4 text-amber-400" />
          </div>
          <div className="text-2xl font-mono font-bold tabular-nums text-slate-100 mt-2">
            {analytics.totalProcessingHours} ч{' '}
            <span className="text-slate-500 text-base">/</span>{' '}
            <span className="text-amber-300">{analytics.totalWaitingHours} ч</span>
          </div>
          <div className="text-[11px] font-mono text-slate-400 mt-1">
            накоплено к мин. {Math.round(snapshot.minute)}
          </div>
        </div>

        <div className="p-4 border-b sm:border-b-0 sm:border-r border-slate-800">
          <div className="text-[11px] font-mono uppercase tracking-wider text-slate-400 flex items-center justify-between">
            <span>Прогноз сдачи в срок</span>
            <TrendingUp className="w-4 h-4 text-sky-400" />
          </div>
          <div className="text-3xl font-mono font-bold tabular-nums text-slate-100 mt-1.5">
            {analytics.projectedOnTimeRatePct}
            <span className="text-sm font-normal text-slate-400 ml-1">%</span>
          </div>
          <div className="text-[11px] font-mono text-slate-400 mt-1">
            заказов с ненарушенным contractDue
          </div>
        </div>

        <div className="p-4">
          <div className="text-[11px] font-mono uppercase tracking-wider text-slate-400 flex items-center justify-between">
            <span>Главное узкое место</span>
            <Flame className="w-4 h-4 text-orange-400" />
          </div>
          <div className="text-lg font-bold text-orange-300 mt-2 truncate">
            {analytics.areaRows[0]?.areaName ?? '—'}
          </div>
          <div className="text-[11px] font-mono text-slate-400 tabular-nums mt-1">
            индекс {analytics.areaRows[0]?.bottleneckIndex ?? 0}/100 · ср. ожид.{' '}
            {analytics.areaRows[0]?.avgWaitMin ?? 0}м
          </div>
        </div>
      </div>

      {/* Main Split: Bottleneck Area Breakdown & What-If Capacity Simulator */}
      <div className="grid grid-cols-1 xl:grid-cols-12 gap-5">
        {/* Left: Area Utilization & Queue Wait Dual Chart + Table */}
        <div className="xl:col-span-7 border border-slate-800 bg-[#0B101B]">
          <div className="px-4 py-3 border-b border-slate-800 bg-[#101726] flex items-center justify-between">
            <div className="flex items-center gap-2">
              <BarChart3 className="w-4 h-4 text-cyan-400" />
              <h2 className="text-sm font-semibold text-slate-100">
                Профиль загрузки и пролеживания по участкам
              </h2>
            </div>
            <div className="flex items-center gap-3 text-[11px] font-mono text-slate-400">
              <span className="flex items-center gap-1">
                <span className="w-2.5 h-2 bg-cyan-400 inline-block" /> Загрузка %
              </span>
              <span className="flex items-center gap-1">
                <span className="w-2.5 h-2 bg-amber-400 inline-block" /> Ср. очередь (мин)
              </span>
            </div>
          </div>

          <div className="p-4 space-y-4">
            {analytics.areaRows.map((row) => {
              const waitPct = Math.round((row.avgWaitMin / maxAvgWait) * 100);
              return (
                <div key={row.areaId} className="space-y-1.5">
                  <div className="flex items-center justify-between text-xs">
                    <div className="flex items-center gap-2">
                      <span className="font-semibold text-slate-100">{row.areaName}</span>
                      <span className="text-[11px] font-mono text-slate-500">
                        ({row.machinesCount} {row.machineClass})
                      </span>
                    </div>
                    <div className="flex items-center gap-4 font-mono text-[11px] tabular-nums">
                      <span className="text-cyan-300">загр. {row.utilizationPct}%</span>
                      <span className="text-amber-300">ср. ожид. {row.avgWaitMin}м</span>
                      <span className="text-slate-400">макс. {row.maxWaitMin}м</span>
                      <span
                        className={`font-bold ${
                          row.bottleneckIndex >= 55 ? 'text-orange-300' : 'text-slate-300'
                        }`}
                      >
                        индекс {row.bottleneckIndex}
                      </span>
                    </div>
                  </div>
                  <div className="space-y-1">
                    <div className="h-2 bg-slate-900 overflow-hidden">
                      <div
                        className="h-full bg-cyan-400/90"
                        style={{ width: `${Math.max(2, row.utilizationPct)}%` }}
                      />
                    </div>
                    <div className="h-1.5 bg-slate-900 overflow-hidden">
                      <div
                        className="h-full bg-amber-400/90"
                        style={{ width: `${Math.max(row.avgWaitMin > 0 ? 3 : 0, waitPct)}%` }}
                      />
                    </div>
                  </div>
                </div>
              );
            })}
          </div>
        </div>

        {/* Right: Interactive What-If Capacity Planner */}
        <div className="xl:col-span-5 border border-slate-800 bg-[#0B101B] flex flex-col justify-between">
          <div>
            <div className="px-4 py-3 border-b border-slate-800 bg-[#101726] flex items-center gap-2">
              <Cpu className="w-4 h-4 text-orange-400" />
              <div>
                <h2 className="text-sm font-semibold text-slate-100">
                  What-If прогноз расширения мощностей
                </h2>
                <p className="text-xs text-slate-400">
                  Оценка влияния покупки доп. станков на сокращение очередей и сроков
                </p>
              </div>
            </div>

            <div className="p-4 space-y-3">
              {(
                [
                  {
                    key: 'extraCnc' as const,
                    label: 'Токарный ЧПУ (area-cnc-turn)',
                    price: 20000,
                    value: whatIf.extraCnc,
                  },
                  {
                    key: 'extraMill' as const,
                    label: 'Фрезерный станок (area-mill)',
                    price: 20000,
                    value: whatIf.extraMill,
                  },
                  {
                    key: 'extraHeat' as const,
                    label: 'Печь термообработки (area-heat)',
                    price: 45000,
                    value: whatIf.extraHeat,
                  },
                ] as const
              ).map((item) => (
                <div
                  key={item.key}
                  className="flex items-center justify-between gap-3 border border-slate-800 bg-[#070A12] px-3.5 py-2.5"
                >
                  <div>
                    <div className="text-xs font-semibold text-slate-100">{item.label}</div>
                    <div className="text-[11px] font-mono text-slate-500 tabular-nums">
                      Цена: {formatRubles(item.price)} / ед.
                    </div>
                  </div>
                  <div className="flex items-center gap-2 font-mono">
                    <button
                      type="button"
                      onClick={() =>
                        onUpdateWhatIf({ ...whatIf, [item.key]: Math.max(0, item.value - 1) })
                      }
                      className="p-1 border border-slate-700 text-slate-300 hover:border-cyan-400"
                    >
                      <Minus className="w-3.5 h-3.5" />
                    </button>
                    <span className="w-8 text-center text-sm font-bold tabular-nums text-cyan-300">
                      +{item.value}
                    </span>
                    <button
                      type="button"
                      onClick={() =>
                        onUpdateWhatIf({ ...whatIf, [item.key]: Math.min(4, item.value + 1) })
                      }
                      className="p-1 border border-slate-700 text-slate-300 hover:border-cyan-400"
                    >
                      <Plus className="w-3.5 h-3.5" />
                    </button>
                  </div>
                </div>
              ))}
            </div>
          </div>

          <div className="p-4 border-t border-slate-800 bg-[#0D1322] grid grid-cols-3 gap-2 font-mono text-center">
            <div className="border border-slate-800 bg-[#070A12] p-2.5">
              <div className="text-[10px] uppercase text-slate-500">Инвестиции</div>
              <div className="text-sm font-bold tabular-nums text-slate-100 mt-1">
                {formatRubles(analytics.whatIfInvestmentCost)}
              </div>
            </div>
            <div className="border border-slate-800 bg-[#070A12] p-2.5">
              <div className="text-[10px] uppercase text-slate-500">Экономия цикла</div>
              <div className="text-sm font-bold tabular-nums text-cyan-300 mt-1">
                −{formatDurationCompact(analytics.whatIfAvgSavedMinutes)}
              </div>
            </div>
            <div className="border border-slate-800 bg-[#070A12] p-2.5">
              <div className="text-[10px] uppercase text-slate-500">Снято срывов</div>
              <div className="text-sm font-bold tabular-nums text-sky-300 mt-1">
                {analytics.whatIfOverrunReduction} зак.
              </div>
            </div>
          </div>
        </div>
      </div>

      {/* Order ETA & Deadline Forecast Table */}
      <div className="border border-slate-800 bg-[#0B101B] overflow-hidden">
        <div className="px-4 py-3 border-b border-slate-800 bg-[#101726]">
          <h2 className="text-sm font-semibold text-slate-100">
            Прогноз выполнения заказов относительно договорных сроков (contractDue)
          </h2>
        </div>

        <div className="overflow-x-auto">
          <table className="w-full text-left border-collapse text-xs">
            <thead>
              <tr className="bg-[#0D121E] border-b border-slate-800 text-[10px] font-mono uppercase tracking-wider text-slate-400">
                <th className="py-2.5 px-4">Заказ</th>
                <th className="py-2.5 px-4 text-right">Готовность</th>
                <th className="py-2.5 px-4 text-right">Срок договора</th>
                <th className="py-2.5 px-4 text-right">Прогноз выпуска</th>
                <th className="py-2.5 px-4 text-right">Отгрузка (+360м)</th>
                <th className="py-2.5 px-4 text-right">Запас / Срыв</th>
                <th className="py-2.5 px-4 text-right">What-If выигрыш</th>
                <th className="py-2.5 px-4 text-right">В цех</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-800/70 font-mono">
              {analytics.orderForecasts.map((ord) => {
                const riskText =
                  ord.riskLevel === 'overrun'
                    ? 'text-purple-300'
                    : ord.riskLevel === 'tight'
                      ? 'text-amber-300'
                      : 'text-cyan-300';
                return (
                  <tr key={ord.orderId} className="hover:bg-[#101726]/70">
                    <td className="py-2.5 px-4 font-bold text-slate-100">{ord.orderId}</td>
                    <td className="py-2.5 px-4 text-right tabular-nums text-slate-300">
                      {ord.completedCount} / {ord.partCount} дет.
                    </td>
                    <td className="py-2.5 px-4 text-right tabular-nums text-slate-300">
                      {ord.contractDue !== null
                        ? `${formatMinuteLabel(ord.contractDue, shiftMinutes)} (м.${ord.contractDue})`
                        : 'не задан'}
                    </td>
                    <td className="py-2.5 px-4 text-right tabular-nums text-slate-200">
                      м.{ord.projectedFinishMinute}
                    </td>
                    <td className="py-2.5 px-4 text-right tabular-nums text-sky-300">
                      м.{ord.projectedPickupMinute}
                    </td>
                    <td className={`py-2.5 px-4 text-right tabular-nums font-bold ${riskText}`}>
                      {ord.slackMinutes === null
                        ? '—'
                        : ord.slackMinutes < 0
                          ? `▲ +${formatDurationCompact(Math.abs(ord.slackMinutes))}`
                          : `+${formatDurationCompact(ord.slackMinutes)}`}
                    </td>
                    <td className="py-2.5 px-4 text-right tabular-nums text-cyan-300">
                      {ord.whatIfSavedMinutes > 0
                        ? `−${formatDurationCompact(ord.whatIfSavedMinutes)}`
                        : '—'}
                    </td>
                    <td className="py-2.5 px-4 text-right">
                      <button
                        type="button"
                        onClick={() => onJumpToOrderInShop(ord.orderId)}
                        className="text-cyan-400 hover:text-cyan-200 underline-offset-2 hover:underline"
                      >
                        Фильтр →
                      </button>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
};
