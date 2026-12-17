import React from 'react';
import {
  ArrowRight,
  CheckCircle2,
  Clock,
  Cpu,
  Package,
  Route,
  X,
} from 'lucide-react';
import type { PartSnapshot, ShopSnapshot, TimelineIndex } from '../../engine/replayEngine';
import { formatDurationCompact, formatMinuteLabel } from '../../engine/replayEngine';
import { getPartTypeStyle, getStatusLabel } from '../../utils/visualTokens';

interface PartRouteInspectorProps {
  index: TimelineIndex;
  snapshot: ShopSnapshot;
  part: PartSnapshot;
  onClose: () => void;
  onSelectMachine: (machineId: string) => void;
  onJumpToMinute: (minute: number) => void;
  onSelectPart: (partId: string) => void;
}

export const PartRouteInspector: React.FC<PartRouteInspectorProps> = ({
  index,
  snapshot,
  part,
  onClose,
  onSelectMachine,
  onJumpToMinute,
  onSelectPart,
}) => {
  const allTypeIds = index.dataset.partTypes.map((pt) => pt.id);
  const typeStyle = getPartTypeStyle(part.typeId, allTypeIds);
  const statusInfo = getStatusLabel(part.status);
  const batch = index.batches.get(part.batchId);
  const shiftMinutes = index.dataset.shiftMinutes || 720;

  // Determine bypassed processing areas for this part type
  const routeAreaIds = new Set(part.lifecycle.steps.map((s) => s.areaId));
  const bypassedAreas = index.dataset.areas.filter(
    (a) => a.role === 'processing' && !routeAreaIds.has(a.areaId)
  );

  return (
    <aside
      className="w-full xl:w-[390px] shrink-0 border border-slate-800 bg-[#0B101B] flex flex-col max-h-[760px]"
      data-testid="part-route-inspector"
      data-part-id={part.partId}
    >
      {/* Header */}
      <div className="flex items-start justify-between gap-2 px-4 py-3 border-b border-slate-800 bg-[#101726]">
        <div className="min-w-0">
          <div className="flex items-center gap-2">
            <Route className="w-4 h-4 text-cyan-400 shrink-0" />
            <h3 className="text-sm font-semibold text-slate-100 truncate">
              Маршрутная карта: <span className="font-mono text-cyan-300">{part.partId}</span>
            </h3>
          </div>
          <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 mt-1 text-[11px] font-mono text-slate-400">
            <span className={typeStyle.textClass}>
              {part.typeId} ({part.typeName})
            </span>
            <span>·</span>
            <span>
              {statusInfo.symbol}{' '}
              <span className={statusInfo.textClass}>{statusInfo.label}</span>
            </span>
          </div>
        </div>
        <button
          type="button"
          onClick={onClose}
          className="p-1 text-slate-400 hover:text-white hover:bg-slate-800 transition-colors"
          title="Закрыть маршрутную карту"
        >
          <X className="w-4 h-4" />
        </button>
      </div>

      {/* Order & Batch Identity Block */}
      <div className="grid grid-cols-2 border-b border-slate-800 bg-[#080C14] text-xs">
        <div className="p-3 border-r border-slate-800">
          <div className="text-[10px] font-mono uppercase tracking-wider text-slate-500">Заказ</div>
          <div className="font-mono font-semibold text-slate-100 mt-0.5">{part.orderId}</div>
          <div className="text-[10px] font-mono text-slate-400 mt-0.5 tabular-nums">
            {part.contractDue !== null
              ? `Срок: мин. ${part.contractDue}`
              : 'Срок не назначен'}
          </div>
        </div>
        <div className="p-3">
          <div className="text-[10px] font-mono uppercase tracking-wider text-slate-500">Партия</div>
          <div className="font-mono font-semibold text-slate-100 mt-0.5">
            {part.batchId}
            {batch && <span className="text-slate-400 font-normal"> ({batch.qty} шт.)</span>}
          </div>
          <div className="text-[10px] font-mono text-slate-400 mt-0.5 tabular-nums">
            {batch?.priorityRank !== null && batch?.priorityRank !== undefined
              ? `Приоритет: ранг ${batch.priorityRank}`
              : 'Приоритет: обычный'}
          </div>
        </div>
      </div>

      {/* Key Operational Telemetry Counters */}
      <div className="grid grid-cols-3 border-b border-slate-800 text-center">
        <div className="py-2.5 px-2 border-r border-slate-800">
          <div className="text-[10px] font-mono uppercase text-slate-500">Прогресс</div>
          <div className="text-sm font-mono font-bold tabular-nums text-cyan-300 mt-0.5">
            {part.completedSteps}/{part.totalSteps}
          </div>
        </div>
        <div className="py-2.5 px-2 border-r border-slate-800">
          <div className="text-[10px] font-mono uppercase text-slate-500">Пролеживание</div>
          <div
            className={`text-sm font-mono font-bold tabular-nums mt-0.5 ${
              part.cumulativeWaitMinutes >= 180 ? 'text-amber-300' : 'text-slate-200'
            }`}
          >
            {formatDurationCompact(part.cumulativeWaitMinutes)}
          </div>
        </div>
        <div className="py-2.5 px-2">
          <div className="text-[10px] font-mono uppercase text-slate-500">
            {part.overdueMinutes > 0 ? 'Просрочка' : 'Запас срока'}
          </div>
          <div
            className={`text-sm font-mono font-bold tabular-nums mt-0.5 ${
              part.overdueMinutes > 0 ? 'text-purple-300' : 'text-slate-200'
            }`}
          >
            {part.contractDue === null
              ? '—'
              : part.overdueMinutes > 0
                ? `+${formatDurationCompact(part.overdueMinutes)}`
                : formatDurationCompact(Math.max(0, part.contractDue - snapshot.minute))}
          </div>
        </div>
      </div>

      {/* Bypassed Areas Note */}
      {bypassedAreas.length > 0 && (
        <div className="px-4 py-2 border-b border-slate-800 bg-[#0D1321] text-[11px] font-mono text-slate-400">
          Обход по маршруту {part.typeId}:{' '}
          <span className="text-sky-300">
            {bypassedAreas.map((a) => a.areaName).join(', ')}
          </span>
        </div>
      )}

      {/* Step-by-Step Route Timeline */}
      <div className="flex-1 overflow-y-auto p-4 space-y-2.5">
        {part.lifecycle.steps.map((step) => {
          const isWarehouse = step.machineClass === null;
          const isCompleted =
            isWarehouse
              ? part.stockAt !== null && snapshot.minute >= part.stockAt
              : step.closedAt !== null && snapshot.minute >= step.closedAt;
          const isActive =
            !isCompleted &&
            step.readyAt !== null &&
            snapshot.minute >= step.readyAt;
          const isProcessingNow =
            isActive &&
            !isWarehouse &&
            step.startedAt !== null &&
            snapshot.minute >= step.startedAt;
          const isQueuedNow = isActive && !isWarehouse && !isProcessingNow;

          const stepWaitSoFar = isCompleted
            ? step.waitedMinutes ?? 0
            : isProcessingNow && step.readyAt !== null && step.startedAt !== null
              ? Math.max(0, step.startedAt - step.readyAt)
              : isQueuedNow && step.readyAt !== null
                ? Math.max(0, Math.round(snapshot.minute - step.readyAt))
                : null;

          return (
            <div
              key={`${part.partId}-step-${step.sequence}`}
              className={`border p-3 transition-colors ${
                isProcessingNow
                  ? 'border-cyan-400/70 bg-cyan-500/10'
                  : isQueuedNow
                    ? 'border-amber-400/70 bg-amber-500/10'
                    : isCompleted
                      ? 'border-slate-800 bg-[#0D121E]'
                      : 'border-slate-800/70 bg-[#080B12] opacity-70'
              }`}
            >
              <div className="flex items-start justify-between gap-2">
                <div className="flex items-center gap-2 min-w-0">
                  <span className="font-mono text-[11px] text-slate-500">
                    #{step.sequence + 1}
                  </span>
                  <span className="text-xs font-semibold text-slate-100 truncate">
                    {step.areaName}
                  </span>
                </div>

                <span className="text-[10px] font-mono shrink-0">
                  {isCompleted ? (
                    <span className="text-sky-300 flex items-center gap-1">
                      <CheckCircle2 className="w-3 h-3" /> Пройден
                    </span>
                  ) : isProcessingNow ? (
                    <span className="text-cyan-300">
                      ● В работе ({Math.round(part.stepProgress * 100)}%)
                    </span>
                  ) : isQueuedNow ? (
                    <span className="text-amber-300">▲ В очереди</span>
                  ) : (
                    <span className="text-slate-500">○ Ожидает</span>
                  )}
                </span>
              </div>

              {/* Step Telemetry Details */}
              <div className="mt-2 grid grid-cols-2 gap-x-3 gap-y-1 text-[11px] font-mono text-slate-400">
                <div>
                  Норма:{' '}
                  <span className="text-slate-200 tabular-nums">
                    {isWarehouse ? 'отгрузка +360м' : `${step.baseMinutes} мин`}
                  </span>
                </div>
                <div>
                  Ожидание:{' '}
                  <span
                    className={`tabular-nums ${
                      (stepWaitSoFar ?? 0) > 60 ? 'text-amber-300' : 'text-slate-200'
                    }`}
                  >
                    {stepWaitSoFar !== null ? `${stepWaitSoFar} мин` : '—'}
                  </span>
                </div>

                {!isWarehouse && (
                  <>
                    <div>
                      Факт обр.:{' '}
                      <span className="text-slate-200 tabular-nums">
                        {isCompleted && step.processingMinutes !== null
                          ? `${step.processingMinutes} мин`
                          : isProcessingNow && step.startedAt !== null
                            ? `${Math.round(snapshot.minute - step.startedAt)} мин…`
                            : '—'}
                      </span>
                    </div>
                    <div className="truncate">
                      Станок:{' '}
                      {step.resourceId ? (
                        <button
                          type="button"
                          onClick={() => onSelectMachine(step.resourceId!)}
                          className="text-cyan-300 hover:underline inline-flex items-center gap-1"
                        >
                          <Cpu className="w-3 h-3 inline" />
                          {step.resourceName ?? step.resourceId}
                        </button>
                      ) : (
                        <span className="text-slate-500">не назначен</span>
                      )}
                    </div>
                  </>
                )}
              </div>

              {/* Warehouse Pickup Countdown */}
              {isWarehouse && isCompleted && part.stockAt !== null && (
                <div className="mt-2 pt-2 border-t border-slate-800/80 flex items-center justify-between text-[11px] font-mono">
                  <span className="text-sky-300 flex items-center gap-1">
                    <Package className="w-3.5 h-3.5" /> Сдано: {formatMinuteLabel(part.stockAt, shiftMinutes)}
                  </span>
                  <span className="tabular-nums text-slate-300">
                    {part.status === 'picked-up'
                      ? 'Отгружено'
                      : `Отгрузка через ${part.pickupRemainingMinutes ?? 0}м`}
                  </span>
                </div>
              )}

              {/* Active Step Progress Bar */}
              {isProcessingNow && (
                <div className="mt-2 h-1.5 bg-slate-900 overflow-hidden">
                  <div
                    className="h-full bg-cyan-400 transition-all duration-150"
                    style={{ width: `${Math.round(part.stepProgress * 100)}%` }}
                  />
                </div>
              )}

              {/* Jump to Step Start Button */}
              {step.readyAt !== null && (
                <div className="mt-2 flex items-center justify-between text-[10px] font-mono text-slate-500">
                  <span className="flex items-center gap-1 tabular-nums">
                    <Clock className="w-3 h-3" />
                    Вход: мин. {step.readyAt}
                    {step.closedAt !== null ? ` → Выход: мин. ${step.closedAt}` : ''}
                  </span>
                  <button
                    type="button"
                    onClick={() => onJumpToMinute(step.startedAt ?? step.readyAt!)}
                    className="text-cyan-400 hover:text-cyan-200 inline-flex items-center gap-0.5"
                  >
                    К моменту <ArrowRight className="w-3 h-3" />
                  </button>
                </div>
              )}
            </div>
          );
        })}
      </div>

      {/* Sibling Parts in Same Batch */}
      {batch && batch.partIds.length > 1 && (
        <div className="px-4 py-2.5 border-t border-slate-800 bg-[#080C14]">
          <div className="text-[10px] font-mono uppercase tracking-wider text-slate-500 mb-1.5">
            Другие детали партии {batch.batchId}
          </div>
          <div className="flex flex-wrap gap-1.5">
            {batch.partIds.map((pid) => (
              <button
                key={pid}
                type="button"
                onClick={() => onSelectPart(pid)}
                className={`px-2 py-0.5 text-[11px] font-mono border transition-colors ${
                  pid === part.partId
                    ? 'border-cyan-400 bg-cyan-500/20 text-cyan-200'
                    : 'border-slate-800 bg-[#0D121F] text-slate-400 hover:text-slate-200'
                }`}
              >
                {pid}
              </button>
            ))}
          </div>
        </div>
      )}
    </aside>
  );
};
