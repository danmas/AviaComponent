import React, { useMemo } from 'react';
import { ArrowRight, Clock, Cpu, Flame, Info, Layers, X } from 'lucide-react';
import type { MachineSnapshot, ShopSnapshot, TimelineIndex } from '../../engine/replayEngine';
import { formatDurationCompact, formatMinuteLabel } from '../../engine/replayEngine';
import { getPartTypeStyle } from '../../utils/visualTokens';

interface MachineDetailModalProps {
  index: TimelineIndex;
  snapshot: ShopSnapshot;
  machine: MachineSnapshot;
  onClose: () => void;
  onSelectPart: (partId: string) => void;
  onJumpToMinute: (minute: number) => void;
}

export const MachineDetailModal: React.FC<MachineDetailModalProps> = ({
  index,
  snapshot,
  machine,
  onClose,
  onSelectPart,
  onJumpToMinute,
}) => {
  const areaSnap = snapshot.areasById.get(machine.resource.areaId);
  const allTypeIds = index.dataset.partTypes.map((pt) => pt.id);
  const isCharge = machine.resource.machineClass === 'charge';
  const capacity = machine.chargeCapacity ?? 8;
  const shiftMinutes = index.dataset.shiftMinutes || 720;

  const machineHistory = useMemo(() => {
    return index.operationSpans
      .filter((sp) => sp.resourceId === machine.resource.id)
      .sort((a, b) => (a.startedAt ?? a.readyAt) - (b.startedAt ?? b.readyAt));
  }, [index.operationSpans, machine.resource.id]);

  const observedAvgProc = useMemo(() => {
    const done = machineHistory.filter((h) => h.processingMinutes > 0);
    if (done.length === 0) return null;
    return Math.round(done.reduce((s, h) => s + h.processingMinutes, 0) / done.length);
  }, [machineHistory]);

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 p-4">
      <div className="w-full max-w-3xl max-h-[88vh] flex flex-col border border-slate-700 bg-[#0B101B] shadow-2xl overflow-hidden">
        {/* Header */}
        <div className="flex items-start justify-between gap-3 px-5 py-4 border-b border-slate-800 bg-[#101726]">
          <div className="flex items-start gap-3">
            <div
              className={`p-2 border ${
                isCharge
                  ? 'border-orange-500/60 bg-orange-500/15 text-orange-300'
                  : 'border-cyan-500/50 bg-cyan-500/15 text-cyan-300'
              }`}
            >
              {isCharge ? <Flame className="w-5 h-5" /> : <Cpu className="w-5 h-5" />}
            </div>
            <div>
              <div className="flex items-center gap-2">
                <h2 className="text-base font-bold text-slate-100">
                  {machine.resource.typeName}
                </h2>
                <span className="font-mono text-xs text-slate-400">{machine.resource.id}</span>
              </div>
              <p className="text-xs font-mono text-slate-400 mt-0.5">
                Участок: <span className="text-slate-200">{machine.areaName}</span> · Класс:{' '}
                <span className="text-cyan-300">{machine.resource.machineClass}</span> ·
                Загрузка к мин. {Math.round(snapshot.minute)}:{' '}
                <span className="text-slate-100 tabular-nums">{machine.utilizationSoFarPct}%</span>
              </p>
            </div>
          </div>

          <button
            type="button"
            onClick={onClose}
            className="p-1.5 text-slate-400 hover:text-white hover:bg-slate-800 transition-colors"
            title="Закрыть паспорт станка"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Scrollable Body */}
        <div className="flex-1 overflow-y-auto p-5 space-y-5">
          {/* Technical Telemetry Strip */}
          <div className="grid grid-cols-2 sm:grid-cols-4 border border-slate-800 bg-[#080B13]">
            <div className="p-3 border-r border-b sm:border-b-0 border-slate-800">
              <div className="text-[10px] font-mono uppercase text-slate-500">Статус сейчас</div>
              <div
                className={`text-sm font-mono font-bold mt-0.5 ${
                  machine.busy ? (isCharge ? 'text-orange-300' : 'text-cyan-300') : 'text-slate-400'
                }`}
              >
                {machine.busy ? '● В работе' : '○ Свободен'}
              </div>
            </div>
            <div className="p-3 sm:border-r border-b sm:border-b-0 border-slate-800">
              <div className="text-[10px] font-mono uppercase text-slate-500">
                Выполнено оп.
              </div>
              <div className="text-sm font-mono font-bold tabular-nums text-slate-100 mt-0.5">
                {machine.completedOpsCount} / {machineHistory.length}
              </div>
            </div>
            <div className="p-3 border-r border-slate-800">
              <div className="text-[10px] font-mono uppercase text-slate-500">
                Ср. факт. цикл
              </div>
              <div className="text-sm font-mono font-bold tabular-nums text-slate-100 mt-0.5">
                {observedAvgProc !== null ? `${observedAvgProc} мин` : '—'}
              </div>
            </div>
            <div className="p-3">
              <div className="text-[10px] font-mono uppercase text-slate-500">
                Очередь участка
              </div>
              <div className="text-sm font-mono font-bold tabular-nums text-amber-300 mt-0.5">
                {areaSnap?.queueLength ?? 0} дет.
              </div>
            </div>
          </div>

          {/* Model Physics Fidelity Notes (per RESPONSE-UI.md) */}
          {machine.resource.speed > 1 && (
            <div className="flex items-start gap-2.5 px-3.5 py-2.5 border border-slate-800 bg-[#0D1321] text-xs text-slate-300">
              <Info className="w-4 h-4 text-cyan-400 shrink-0 mt-0.5" />
              <span>
                Справочный параметр <span className="font-mono text-cyan-300">speed: {machine.resource.speed}</span>{' '}
                не ускоряет цикл обработки вдвое в текущей модели — фактическая длительность операции определяется по событиям ленты
                {observedAvgProc !== null ? ` (средний замер на этом станке: ${observedAvgProc} мин)` : ''}.
              </span>
            </div>
          )}

          {isCharge && (
            <div className="border border-orange-500/40 bg-orange-500/8 p-4 space-y-3">
              <div className="flex items-center justify-between">
                <span className="text-xs font-mono uppercase tracking-wider text-orange-300">
                  Камера садки печи ({machine.chargeCount} из {capacity} слотов · потолок садки)
                </span>
                <span className="text-xs font-mono tabular-nums text-orange-200">
                  Цикл 1440 мин · прогресс {Math.round(machine.activeProgress * 100)}%
                </span>
              </div>
              <div className="grid grid-cols-4 sm:grid-cols-8 gap-2">
                {Array.from({ length: capacity }).map((_, idx) => {
                  const p = machine.parts[idx];
                  const st = p ? getPartTypeStyle(p.typeId, allTypeIds) : null;
                  return (
                    <button
                      key={idx}
                      type="button"
                      disabled={!p}
                      onClick={() => {
                        if (p) {
                          onSelectPart(p.partId);
                          onClose();
                        }
                      }}
                      className={`p-2 border text-center font-mono transition-colors ${
                        p
                          ? 'border-orange-400 bg-orange-500/20 text-white hover:border-white'
                          : 'border-slate-800 bg-[#07090F] text-slate-600 cursor-default'
                      }`}
                    >
                      <div className="text-[9px] text-slate-400">#{idx + 1}</div>
                      <div
                        className="text-[10px] font-semibold truncate mt-0.5"
                        style={st ? { color: st.accentHex } : undefined}
                      >
                        {p ? p.partId.replace(/^offer-|^batch-/, 'п') : '—'}
                      </div>
                    </button>
                  );
                })}
              </div>
              <p className="text-[11px] text-slate-400">
                Потолок садки — 8 деталей. Если новых деталей на подходе нет, печь запускается с текущим составом готовых деталей.
              </p>
            </div>
          )}

          {/* Active Parts on Machine (Discrete / Personnel) */}
          {!isCharge && (
            <div className="space-y-2">
              <h3 className="text-xs font-mono uppercase tracking-wider text-slate-400">
                Текущая деталь на рабочем месте
              </h3>
              {machine.parts.length === 0 ? (
                <div className="border border-dashed border-slate-800 p-4 text-xs font-mono text-slate-500">
                  Станок свободен в момент {formatMinuteLabel(snapshot.minute, shiftMinutes)}
                </div>
              ) : (
                machine.parts.map((p) => (
                  <div
                    key={p.partId}
                    className="border border-cyan-500/50 bg-cyan-500/10 p-3.5 flex flex-wrap items-center justify-between gap-3"
                  >
                    <div>
                      <div className="flex items-center gap-2">
                        <span className="font-mono text-sm font-bold text-white">{p.partId}</span>
                        <span className="text-xs font-mono text-cyan-300">
                          {p.typeId} · {p.typeName}
                        </span>
                      </div>
                      <div className="text-xs font-mono text-slate-400 mt-0.5">
                        Заказ {p.orderId} · Партия {p.batchId} · Прогресс{' '}
                        <span className="text-cyan-300 tabular-nums">
                          {Math.round(p.stepProgress * 100)}%
                        </span>
                      </div>
                    </div>
                    <button
                      type="button"
                      onClick={() => {
                        onSelectPart(p.partId);
                        onClose();
                      }}
                      className="px-3 py-1.5 text-xs font-mono bg-cyan-500/20 border border-cyan-400 text-cyan-200 hover:bg-cyan-500/30 transition-colors"
                    >
                      Маршрутная карта →
                    </button>
                  </div>
                ))
              )}
            </div>
          )}

          {/* Live Area Waiting Queue */}
          {areaSnap && areaSnap.queuedParts.length > 0 && (
            <div className="space-y-2">
              <h3 className="text-xs font-mono uppercase tracking-wider text-amber-300 flex items-center gap-1.5">
                <Layers className="w-3.5 h-3.5" />
                Очередь участка «{areaSnap.area.areaName}» ({areaSnap.queuedParts.length} дет.)
              </h3>
              <div className="flex flex-wrap gap-1.5">
                {areaSnap.queuedParts.map((p) => (
                  <button
                    key={p.partId}
                    type="button"
                    onClick={() => {
                      onSelectPart(p.partId);
                      onClose();
                    }}
                    className="px-2.5 py-1 text-xs font-mono tabular-nums border border-amber-500/50 bg-amber-500/10 text-amber-200 hover:border-amber-300 transition-colors"
                  >
                    {p.partId} ({p.orderId}) · ждёт {formatDurationCompact(p.currentStepWaitMinutes)}
                  </button>
                ))}
              </div>
            </div>
          )}

          {/* Chronological Operation Log from events[] */}
          <div className="space-y-2">
            <h3 className="text-xs font-mono uppercase tracking-wider text-slate-400 flex items-center gap-1.5">
              <Clock className="w-3.5 h-3.5" />
              Журнал операций станка по ленте событий ({machineHistory.length})
            </h3>
            <div className="border border-slate-800 overflow-hidden">
              <table className="w-full text-left border-collapse text-xs">
                <thead>
                  <tr className="bg-[#0F1523] border-b border-slate-800 text-[10px] font-mono uppercase text-slate-400">
                    <th className="py-2 px-3">Деталь</th>
                    <th className="py-2 px-3">Заказ / Партия</th>
                    <th className="py-2 px-3 text-right">Ожидание</th>
                    <th className="py-2 px-3 text-right">Обработка</th>
                    <th className="py-2 px-3 text-right">Старт → Конец</th>
                    <th className="py-2 px-3 text-right">Переход</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-800/70 font-mono">
                  {machineHistory.map((op) => {
                    const isActiveNow =
                      op.startedAt !== null &&
                      snapshot.minute >= op.startedAt &&
                      (op.closedAt === null || snapshot.minute < op.closedAt);
                    return (
                      <tr
                        key={op.id}
                        className={
                          isActiveNow ? 'bg-cyan-500/12 text-white' : 'hover:bg-slate-900/60'
                        }
                      >
                        <td className="py-2 px-3">
                          <button
                            type="button"
                            onClick={() => {
                              onSelectPart(op.partId);
                              onClose();
                            }}
                            className="text-cyan-300 hover:underline"
                          >
                            {op.partId}
                          </button>
                        </td>
                        <td className="py-2 px-3 text-slate-400">
                          {op.orderId} / {op.batchId}
                        </td>
                        <td
                          className={`py-2 px-3 text-right tabular-nums ${
                            op.waitedMinutes > 120 ? 'text-amber-300' : 'text-slate-300'
                          }`}
                        >
                          {op.waitedMinutes}м
                        </td>
                        <td className="py-2 px-3 text-right tabular-nums text-slate-200">
                          {op.processingMinutes > 0 ? `${op.processingMinutes}м` : '—'}
                        </td>
                        <td className="py-2 px-3 text-right tabular-nums text-slate-400">
                          {op.startedAt ?? '—'} → {op.closedAt ?? '…'}
                        </td>
                        <td className="py-2 px-3 text-right">
                          <button
                            type="button"
                            onClick={() => {
                              onJumpToMinute(op.startedAt ?? op.readyAt);
                              onClose();
                            }}
                            className="text-cyan-400 hover:text-cyan-200 inline-flex items-center gap-0.5"
                          >
                            К мин. <ArrowRight className="w-3 h-3" />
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
      </div>
    </div>
  );
};
