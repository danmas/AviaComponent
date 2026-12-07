import React, { useMemo } from 'react';
import { Flame, Layers, Radar } from 'lucide-react';
import type { ShopSnapshot, TimelineIndex } from '../../engine/replayEngine';
import { formatDurationCompact } from '../../engine/replayEngine';
import { getHeatColorHex, getPartTypeStyle } from '../../utils/visualTokens';

interface ThermalRadarViewProps {
  index: TimelineIndex;
  snapshot: ShopSnapshot;
  selectedPartId: string | null;
  filterOrderId: string;
  filterTypeId: string;
  onJumpToMinute: (minute: number) => void;
  onSelectPart: (partId: string) => void;
  onSelectMachine: (machineId: string) => void;
}

export const ThermalRadarView: React.FC<ThermalRadarViewProps> = ({
  index,
  snapshot,
  selectedPartId,
  filterOrderId,
  filterTypeId,
  onJumpToMinute,
  onSelectPart,
  onSelectMachine,
}) => {
  const processingAreas = useMemo(
    () => index.dataset.areas.filter((a) => a.role === 'processing'),
    [index.dataset.areas]
  );

  const allTypeIds = useMemo(
    () => index.dataset.partTypes.map((pt) => pt.id),
    [index.dataset.partTypes]
  );

  const shifts = useMemo(
    () => Array.from({ length: index.shiftCount }, (_, i) => i),
    [index.shiftCount]
  );

  const heatLookup = useMemo(() => {
    const map = new Map<string, (typeof index.shiftHeatmap)[number]>();
    for (const cell of index.shiftHeatmap) {
      map.set(`${cell.areaId}|${cell.shift}`, cell);
    }
    return map;
  }, [index.shiftHeatmap]);

  const rankedAreas = useMemo(
    () =>
      [...snapshot.areas]
        .filter((a) => a.area.role === 'processing')
        .sort((a, b) => b.heatIntensity - a.heatIntensity || b.queueLength - a.queueLength),
    [snapshot.areas]
  );

  return (
    <div className="space-y-4">
      {/* Upper Section: Shift × Area Bottleneck Thermal Matrix */}
      <div className="border border-slate-800 bg-[#0A0E17]">
        <div className="flex flex-wrap items-center justify-between gap-3 px-4 py-3 border-b border-slate-800 bg-[#0D121F]">
          <div className="flex items-center gap-2">
            <Radar className="w-4 h-4 text-orange-400" />
            <div>
              <h2 className="text-sm font-semibold text-slate-100">
                Тепловая матрица узких мест по сменам
              </h2>
              <p className="text-xs text-slate-400">
                Нажмите на любую ячейку смены, чтобы мгновенно перейти к пику очереди на участке
              </p>
            </div>
          </div>

          {/* Calibrated Thermal Scale */}
          <div className="flex items-center gap-2 text-[11px] font-mono text-slate-400">
            <span>Низкая</span>
            <div className="flex items-center h-2.5 w-32 border border-slate-700 overflow-hidden">
              <div className="flex-1 h-full bg-[#111929]" />
              <div className="flex-1 h-full bg-[#0891b2]" />
              <div className="flex-1 h-full bg-[#d97706]" />
              <div className="flex-1 h-full bg-[#ea580c]" />
            </div>
            <span className="text-orange-300">Крит. затор</span>
          </div>
        </div>

        <div className="overflow-x-auto p-4">
          <table className="w-full border-collapse text-left">
            <thead>
              <tr>
                <th className="py-2 pr-4 text-[11px] font-mono uppercase tracking-wider text-slate-400 border-b border-slate-800 min-w-[190px]">
                  Участок цеха
                </th>
                {shifts.map((s) => {
                  const isCurrent = s === snapshot.shift;
                  return (
                    <th
                      key={s}
                      className={`py-2 px-1.5 text-center text-[11px] font-mono border-b transition-colors min-w-[66px] ${
                        isCurrent
                          ? 'border-cyan-400 text-cyan-300 bg-cyan-500/10'
                          : 'border-slate-800 text-slate-500'
                      }`}
                    >
                      См.{s + 1}
                    </th>
                  );
                })}
              </tr>
            </thead>
            <tbody>
              {processingAreas.map((area) => (
                <tr key={area.areaId} className="border-b border-slate-800/60">
                  <td className="py-2.5 pr-4">
                    <div className="text-xs font-medium text-slate-200">{area.areaName}</div>
                    <div className="text-[10px] font-mono text-slate-500">
                      {area.machineClassLabel} · шаг {area.routeStep}
                    </div>
                  </td>
                  {shifts.map((s) => {
                    const cell = heatLookup.get(`${area.areaId}|${s}`);
                    const heat = cell?.heatScore ?? 0;
                    const bgHex = getHeatColorHex(heat);
                    const isCurrent = s === snapshot.shift;
                    const opacity = heat < 0.08 ? 0.15 : 0.28 + heat * 0.68;

                    const isHot = heat >= 0.42;
                    return (
                      <td key={s} className="p-1">
                        <button
                          type="button"
                          onClick={() =>
                            onJumpToMinute(
                              Math.min(
                                index.maxMinute,
                                s * index.dataset.shiftMinutes + Math.round(index.dataset.shiftMinutes * 0.35)
                              )
                            )
                          }
                          title={`${area.areaName}, Смена ${s + 1}: пик очереди ${cell?.peakQueue ?? 0} дет., ожидание ${cell?.totalWaitMinutes ?? 0} мин, загрузка ${cell?.utilizationPct ?? 0}%`}
                          className={`w-full h-12 flex flex-col items-center justify-center border transition-all hover:scale-[1.03] ${
                            isHot ? 'heatmap-hot' : ''
                          } ${
                            isCurrent
                              ? 'border-cyan-300 ring-1 ring-cyan-400/50'
                              : 'border-slate-800/90 hover:border-slate-500'
                          }`}
                          style={{
                            backgroundColor: `color-mix(in srgb, ${bgHex} ${Math.round(opacity * 100)}%, var(--sim-bg-inset))`,
                          }}
                        >
                          <span className="text-xs font-mono font-bold tabular-nums text-white">
                            {cell && cell.peakQueue > 0 ? `Q:${cell.peakQueue}` : '—'}
                          </span>
                          <span className="text-[10px] font-mono tabular-nums text-slate-200/85">
                            {cell ? `${cell.utilizationPct}%` : '0%'}
                          </span>
                        </button>
                      </td>
                    );
                  })}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>

      {/* Lower Section: Live Ranked Bottleneck Pressure & Instant Queue Drilldown */}
      <div className="grid grid-cols-1 lg:grid-cols-2 xl:grid-cols-3 gap-3">
        {rankedAreas.map((aSnap) => {
          const visibleQueue = aSnap.queuedParts.filter((p) => {
            if (filterOrderId !== 'all' && p.orderId !== filterOrderId) return false;
            if (filterTypeId !== 'all' && p.typeId !== filterTypeId) return false;
            return true;
          });
          const heatPct = Math.round(aSnap.heatIntensity * 100);
          const heatHex = getHeatColorHex(aSnap.heatIntensity);

          return (
            <div
              key={aSnap.area.areaId}
              className={`border bg-[#0C111C] flex flex-col justify-between ${
                aSnap.isBottleneck ? 'border-orange-500/75' : 'border-slate-800'
              }`}
            >
              <div className="p-3.5 border-b border-slate-800/80">
                <div className="flex items-start justify-between gap-2">
                  <div>
                    <div className="flex items-center gap-2">
                      <span className="text-sm font-semibold text-slate-100">
                        {aSnap.area.areaName}
                      </span>
                      {aSnap.isBottleneck && (
                        <span className="text-[10px] font-mono uppercase text-orange-300 flex items-center gap-1">
                          <Flame className="w-3 h-3" /> Затор
                        </span>
                      )}
                    </div>
                    <div className="text-[11px] font-mono text-slate-400 mt-0.5">
                      Очередь: <strong className="text-amber-300 tabular-nums">{visibleQueue.length}</strong> · В работе:{' '}
                      <strong className="text-cyan-300 tabular-nums">{aSnap.activeCount}</strong> · Макс. ждёт:{' '}
                      <strong className="text-slate-200 tabular-nums">
                        {formatDurationCompact(aSnap.maxCurrentWait)}
                      </strong>
                    </div>
                  </div>
                  <div className="text-right">
                    <div
                      className="text-lg font-mono font-bold tabular-nums"
                      style={{ color: heatPct >= 45 ? heatHex : '#94a3b8' }}
                    >
                      {heatPct}%
                    </div>
                    <div className="text-[10px] font-mono text-slate-500">индекс жара</div>
                  </div>
                </div>

                {/* Pressure Bar */}
                <div className="h-1.5 bg-slate-900 mt-3 overflow-hidden">
                  <div
                    className="h-full transition-all duration-200"
                    style={{ width: `${Math.max(4, heatPct)}%`, backgroundColor: heatHex }}
                  />
                </div>
              </div>

              {/* Machines + Active Queue Items */}
              <div className="p-3.5 space-y-3 flex-1 flex flex-col justify-between">
                <div className="space-y-1.5">
                  <div className="text-[10px] font-mono uppercase tracking-wider text-slate-500 flex items-center gap-1">
                    <Layers className="w-3 h-3" /> Оборудование участка
                  </div>
                  {aSnap.machines.map((m) => (
                    <button
                      key={m.resource.id}
                      type="button"
                      onClick={() => onSelectMachine(m.resource.id)}
                      className="w-full flex items-center justify-between px-2.5 py-1.5 text-xs font-mono border border-slate-800 bg-[#070A11] hover:border-cyan-500/60 transition-colors"
                    >
                      <span className="text-slate-200 truncate">{m.resource.typeName}</span>
                      <span className="flex items-center gap-2 shrink-0">
                        {m.busy ? (
                          <span className="text-cyan-300 tabular-nums">
                            {m.chargeCapacity
                              ? `садка ${m.chargeCount}/${m.chargeCapacity}`
                              : m.partIds[0]}
                          </span>
                        ) : (
                          <span className="text-slate-500">свободен</span>
                        )}
                        <span className="text-[10px] text-slate-400 tabular-nums">
                          {m.utilizationSoFarPct}%
                        </span>
                      </span>
                    </button>
                  ))}
                </div>

                <div className="space-y-1.5">
                  <div className="text-[10px] font-mono uppercase tracking-wider text-slate-500">
                    Детали в очереди (клик → маршрутная карта)
                  </div>
                  {visibleQueue.length === 0 ? (
                    <div className="text-[11px] font-mono text-slate-600 py-1">
                      Нет ожидающих деталей
                    </div>
                  ) : (
                    <div className="flex flex-wrap gap-1.5">
                      {visibleQueue.slice(0, 8).map((p) => {
                        const st = getPartTypeStyle(p.typeId, allTypeIds);
                        return (
                          <button
                            key={p.partId}
                            type="button"
                            onClick={() => onSelectPart(p.partId)}
                            className={`px-2 py-1 text-[11px] font-mono tabular-nums border transition-colors ${
                              selectedPartId === p.partId
                                ? 'border-cyan-300 bg-cyan-500/20 text-white'
                                : 'border-amber-500/45 bg-amber-500/10 text-amber-200 hover:border-amber-300'
                            }`}
                          >
                            <span
                              className="inline-block w-1.5 h-1.5 mr-1.5"
                              style={{ backgroundColor: st.accentHex }}
                            />
                            {p.partId} · {p.currentStepWaitMinutes}м
                          </button>
                        );
                      })}
                      {visibleQueue.length > 8 && (
                        <span className="text-[11px] font-mono text-amber-300 self-center">
                          +{visibleQueue.length - 8}
                        </span>
                      )}
                    </div>
                  )}
                </div>
              </div>
            </div>
          );
        })}
      </div>
    </div>
  );
};
