import React from 'react';
import {
  AlertTriangle,
  ArrowRight,
  Boxes,
  Clock,
  Cpu,
  Gauge,
  MapPin,
  Package,
  X,
} from 'lucide-react';
import type { AreaSnapshot, PartSnapshot } from '../../engine/replayEngine';
import { formatDurationCompact } from '../../engine/replayEngine';

interface AreaInspectorProps {
  /** Снимок участка на текущей минуте. `null` — снимка нет. */
  areaSnap: AreaSnapshot | null;
  /**
   * Уровень участка из кадров записи.
   *
   * `undefined` — в кадре уровней нет (старая запись, выключенная прогрессия).
   * Тогда уровень не рисуется: единица вместо отсутствия соврала бы.
   */
  areaLevel?: number;
  /**
   * Подпись роста уровня («Ур.3 → Ур.4 с 24-й смены»). `null` — роста не было,
   * подписывать нечего: цифра уровня тогда говорит всё, что известно.
   */
  areaGrowthLabel?: string | null;
  onClose: () => void;
  onSelectPart: (partId: string) => void;
  onSelectMachine: (machineId: string) => void;
  onJumpToMinute: (minute: number) => void;
  /** Текущая минута — для подписей «сколько ждёт сейчас». */
  minute: number;
}

/**
 * Подробности участка на текущей минуте.
 *
 * Открывается в той же колонке, что маршрутная карта детали: схема остаётся
 * видимой, а справа — то, что выбрано. Все числа берутся из готового
 * `AreaSnapshot`, а не считаются повторно: свой расчёт той же величины разошёлся
 * бы с карточкой на этой же схеме.
 */
export const AreaInspector: React.FC<AreaInspectorProps> = ({
  areaSnap,
  areaLevel,
  areaGrowthLabel,
  onClose,
  onSelectPart,
  onSelectMachine,
  onJumpToMinute,
  minute,
}) => {
  // Снимка нет — это не «всё по нулям», а отсутствие данных. Нуль читался бы
  // как факт («на участке пусто»), поэтому говорим словами.
  if (areaSnap === null) {
    return (
      <aside
        className="w-full xl:w-[390px] shrink-0 border border-slate-800 bg-[#0B101B] flex flex-col max-h-[760px]"
        data-testid="area-inspector"
        data-area-state="no-data"
      >
        <div className="flex items-start justify-between gap-2 px-4 py-3 border-b border-slate-800 bg-[#101726]">
          <div className="flex items-center gap-2 min-w-0">
            <MapPin className="w-4 h-4 text-slate-400 shrink-0" />
            <h3 className="text-sm font-semibold text-slate-100">Подробности участка</h3>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="p-1 text-slate-400 hover:text-white hover:bg-slate-800 transition-colors"
            title="Закрыть подробности участка"
          >
            <X className="w-4 h-4" />
          </button>
        </div>
        <div className="p-4 text-xs font-mono text-slate-400">
          Данных по участку на минуте {minute} нет. Участок не найден в снимке —
          это не то же самое, что пустой участок.
        </div>
      </aside>
    );
  }

  const { area } = areaSnap;
  const isWarehouse = area.role === 'warehouse';
  const busyCount = areaSnap.machines.filter((machine) => machine.busy).length;
  const queueLength = areaSnap.queueLength;
  const processingCount = areaSnap.processingParts.length;

  return (
    <aside
      className="w-full xl:w-[390px] shrink-0 border border-slate-800 bg-[#0B101B] flex flex-col max-h-[760px]"
      data-testid="area-inspector"
      data-area-id={area.areaId}
      data-area-state="ready"
      data-area-busy={busyCount}
      data-area-queue={queueLength}
    >
      {/* Шапка */}
      <div className="flex items-start justify-between gap-2 px-4 py-3 border-b border-slate-800 bg-[#101726]">
        <div className="min-w-0">
          <div className="flex items-center gap-2">
            <MapPin className="w-4 h-4 text-cyan-400 shrink-0" />
            <h3 className="text-sm font-semibold text-slate-100 truncate">
              Участок: <span className="font-mono text-cyan-300">{area.areaName}</span>
            </h3>
            {areaLevel !== undefined && (
              <span
                className="text-[10px] font-mono font-semibold text-violet-300 shrink-0"
                title={`Участок улучшен до уровня ${areaLevel}`}
              >
                Ур.{areaLevel}
              </span>
            )}
            {/*
              Момент роста рядом с цифрой. Без него «всегда был Ур.3» и «вырос на
              24-й смене» выглядят одинаково — а это разные положения дел.
              Подписи нет, когда уровень не менялся: место не занимаем впустую.
            */}
            {areaGrowthLabel !== null && areaGrowthLabel !== undefined && (
              <span
                className="text-[10px] font-mono text-emerald-300/90 shrink-0"
                data-testid="area-growth-label"
                title="Уровень участка вырос по ходу партии"
              >
                ↑ {areaGrowthLabel}
              </span>
            )}
          </div>
          <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 mt-1 text-[11px] font-mono text-slate-400">
            <span>Шаг {area.routeStep}</span>
            <span>·</span>
            <span>{isWarehouse ? 'Склад' : (area.machineClassLabel ?? 'Обработка')}</span>
            {area.decidesFitness && (
              <>
                <span>·</span>
                <span className="text-sky-300">Проверяет годность</span>
              </>
            )}
          </div>
        </div>
        <button
          type="button"
          onClick={onClose}
          className="p-1 text-slate-400 hover:text-white hover:bg-slate-800 transition-colors"
          title="Закрыть подробности участка"
        >
          <X className="w-4 h-4" />
        </button>
      </div>

      {/* Счётчики состояния */}
      <div className="grid grid-cols-3 border-b border-slate-800 text-center">
        <div className="py-2.5 px-2 border-r border-slate-800">
          <div className="text-[10px] font-mono uppercase text-slate-500">Станки</div>
          <div
            className={`text-sm font-mono font-bold tabular-nums mt-0.5 ${
              busyCount > 0 ? 'text-cyan-300' : 'text-slate-300'
            }`}
            data-testid="area-machines"
          >
            {busyCount}/{areaSnap.machines.length}
          </div>
        </div>
        <div className="py-2.5 px-2 border-r border-slate-800">
          <div className="text-[10px] font-mono uppercase text-slate-500">Очередь</div>
          <div
            className={`text-sm font-mono font-bold tabular-nums mt-0.5 ${
              queueLength > 0 ? 'text-amber-300' : 'text-slate-300'
            }`}
            data-testid="area-queue"
          >
            {queueLength}
          </div>
        </div>
        <div className="py-2.5 px-2">
          <div className="text-[10px] font-mono uppercase text-slate-500">Загрузка</div>
          <div
            className={`text-sm font-mono font-bold tabular-nums mt-0.5 ${
              areaSnap.utilizationPct >= 85 ? 'text-orange-300' : 'text-slate-200'
            }`}
            data-testid="area-utilization"
          >
            {Math.round(areaSnap.utilizationPct)}%
          </div>
        </div>
      </div>

      {/* Ожидание и признаки */}
      <div className="grid grid-cols-2 border-b border-slate-800 bg-[#080C14] text-xs">
        <div className="p-3 border-r border-slate-800">
          <div className="text-[10px] font-mono uppercase tracking-wider text-slate-500">
            Максимальное ожидание
          </div>
          <div className="font-mono font-semibold text-slate-100 mt-0.5 tabular-nums">
            {areaSnap.maxCurrentWait > 0 ? `${areaSnap.maxCurrentWait} мин` : '—'}
          </div>
          <div className="text-[10px] font-mono text-slate-400 mt-0.5 tabular-nums">
            Всего пролежало: {formatDurationCompact(areaSnap.cumulativeAreaWait)}
          </div>
        </div>
        <div className="p-3">
          <div className="text-[10px] font-mono uppercase tracking-wider text-slate-500">
            Состояние
          </div>
          <div className="font-mono font-semibold mt-0.5 flex items-center gap-1">
            {areaSnap.isBottleneck ? (
              <span className="text-purple-300 flex items-center gap-1">
                <AlertTriangle className="w-3 h-3" /> Узкое место
              </span>
            ) : busyCount > 0 ? (
              <span className="text-cyan-300">Работает</span>
            ) : (
              <span className="text-slate-400">Простой</span>
            )}
          </div>
          <div className="text-[10px] font-mono text-slate-400 mt-0.5">
            В работе: {processingCount}
          </div>
        </div>
      </div>

      <div className="flex-1 overflow-y-auto p-4 space-y-3">
        {/* Станки участка */}
        <div>
          <div className="text-[10px] font-mono uppercase tracking-wider text-slate-500 mb-1.5 flex items-center gap-1">
            <Cpu className="w-3 h-3" /> Станки и люди ({areaSnap.machines.length})
          </div>
          {areaSnap.machines.length === 0 ? (
            <div className="text-[11px] font-mono text-slate-500 px-1">
              На участке нет оборудования
            </div>
          ) : (
            <div className="space-y-1.5">
              {areaSnap.machines.map((machine) => {
                const capacity =
                  machine.chargeCapacity === null
                    ? ''
                    : ` · ${machine.chargeCount}/${machine.chargeCapacity}`;
                const progress = Math.round(machine.activeProgress * 100);
                return (
                  <button
                    key={machine.resource.id}
                    type="button"
                    onClick={() => onSelectMachine(machine.resource.id)}
                    data-testid="area-machine-row"
                    data-machine-busy={machine.busy ? '1' : '0'}
                    className={`w-full text-left border p-2 transition-colors ${
                      machine.busy
                        ? 'border-cyan-400/60 bg-cyan-500/10 hover:bg-cyan-500/15'
                        : 'border-slate-800 bg-[#0D121E] hover:bg-[#121A29]'
                    }`}
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-[11px] font-semibold text-slate-100 truncate">
                        {machine.resource.typeName}
                      </span>
                      <span
                        className={`text-[10px] font-mono shrink-0 ${
                          machine.busy ? 'text-cyan-300' : 'text-slate-500'
                        }`}
                      >
                        {machine.busy ? `● ${machine.partIds.length} дет.` : '○ свободен'}
                      </span>
                    </div>
                    <div className="text-[10px] font-mono text-slate-400 mt-0.5 tabular-nums">
                      Обработано: {machine.completedOpsCount}
                      {capacity}
                      {machine.utilizationSoFarPct > 0
                        ? ` · загрузка ${Math.round(machine.utilizationSoFarPct)}%`
                        : ''}
                    </div>
                    {machine.busy && (
                      <div className="mt-1.5 h-1 bg-slate-900 overflow-hidden">
                        <div
                          className="h-full bg-cyan-400 transition-all duration-150"
                          style={{ width: `${progress}%` }}
                        />
                      </div>
                    )}
                  </button>
                );
              })}
            </div>
          )}
        </div>

        {/* Очередь */}
        <div>
          <div className="text-[10px] font-mono uppercase tracking-wider text-slate-500 mb-1.5 flex items-center gap-1">
            <Clock className="w-3 h-3" /> Очередь ({queueLength})
          </div>
          {areaSnap.queuedParts.length === 0 ? (
            <div className="text-[11px] font-mono text-slate-500 px-1">
              Очереди нет — участок свободен
            </div>
          ) : (
            <div className="space-y-1">
              {areaSnap.queuedParts.map((part: PartSnapshot) => {
                const step = part.lifecycle.steps.find((s) => s.areaId === area.areaId);
                const waiting = step?.readyAt !== null && step?.readyAt !== undefined
                  ? Math.max(0, Math.round(minute - step.readyAt))
                  : null;
                return (
                  <button
                    key={part.partId}
                    type="button"
                    onClick={() => onSelectPart(part.partId)}
                    data-testid="area-queue-row"
                    className="w-full text-left border border-amber-400/50 bg-amber-500/10 hover:bg-amber-500/15 p-2 transition-colors"
                    title="Открыть маршрутную карту детали"
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-[11px] font-mono text-amber-200 truncate">
                        {part.partId}
                      </span>
                      <span className="text-[10px] font-mono text-amber-300 shrink-0 tabular-nums">
                        {waiting !== null ? `${waiting} мин` : '—'}
                      </span>
                    </div>
                    <div className="text-[10px] font-mono text-slate-400 mt-0.5 truncate">
                      {part.typeId} · {part.orderId}
                    </div>
                  </button>
                );
              })}
            </div>
          )}
        </div>

        {/* На складе */}
        {isWarehouse && areaSnap.stockParts.length > 0 && (
          <div>
            <div className="text-[10px] font-mono uppercase tracking-wider text-slate-500 mb-1.5 flex items-center gap-1">
              <Package className="w-3 h-3" /> На складе ({areaSnap.stockParts.length})
            </div>
            <div className="flex flex-wrap gap-1">
              {areaSnap.stockParts.slice(0, 12).map((part) => (
                <button
                  key={part.partId}
                  type="button"
                  onClick={() => onSelectPart(part.partId)}
                  className="px-1.5 py-0.5 text-[10px] font-mono border border-slate-800 bg-[#0D121F] text-slate-400 hover:text-slate-200"
                >
                  {part.partId}
                </button>
              ))}
              {areaSnap.stockParts.length > 12 && (
                <span className="px-1.5 py-0.5 text-[10px] font-mono text-slate-500">
                  +{areaSnap.stockParts.length - 12}
                </span>
              )}
            </div>
          </div>
        )}
      </div>

      {/* Быстрый переход к моменту: вход самой старой детали очереди */}
      {areaSnap.queuedParts.length > 0 && (
        <div className="px-4 py-2 border-t border-slate-800 bg-[#080C14] flex items-center justify-between text-[10px] font-mono text-slate-500">
          <span className="flex items-center gap-1 tabular-nums">
            <Boxes className="w-3 h-3" /> Минута: {minute}
          </span>
          {(() => {
            const oldest = areaSnap.queuedParts[0];
            const step = oldest?.lifecycle.steps.find((s) => s.areaId === area.areaId);
            if (step?.readyAt === null || step?.readyAt === undefined) return null;
            return (
              <button
                type="button"
                onClick={() => onJumpToMinute(step.readyAt!)}
                className="text-cyan-400 hover:text-cyan-200 inline-flex items-center gap-0.5"
              >
                К входу старейшей <ArrowRight className="w-3 h-3" />
              </button>
            );
          })()}
        </div>
      )}

      {/* Полоса загрузки */}
      <div className="px-4 py-2 border-t border-slate-800 bg-[#0A0F1A]">
        <div className="flex items-center justify-between text-[10px] font-mono text-slate-500 mb-1">
          <span className="flex items-center gap-1">
            <Gauge className="w-3 h-3" /> Загрузка участка
          </span>
          <span className="tabular-nums">{Math.round(areaSnap.utilizationPct)}%</span>
        </div>
        <div className="h-1.5 bg-slate-900 overflow-hidden">
          <div
            className={`h-full transition-all duration-150 ${
              areaSnap.utilizationPct >= 85
                ? 'bg-orange-400'
                : areaSnap.utilizationPct >= 50
                  ? 'bg-cyan-400'
                  : 'bg-slate-600'
            }`}
            style={{ width: `${Math.min(100, Math.round(areaSnap.utilizationPct))}%` }}
          />
        </div>
      </div>
    </aside>
  );
};
