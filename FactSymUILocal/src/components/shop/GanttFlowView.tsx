import React, { useMemo, useState } from 'react';
import { GanttChartSquare, ZoomIn, ZoomOut } from 'lucide-react';
import type { OperationSpan, ShopSnapshot, TimelineIndex } from '../../engine/replayEngine';
import { getPartTypeStyle } from '../../utils/visualTokens';

interface GanttFlowViewProps {
  index: TimelineIndex;
  snapshot: ShopSnapshot;
  selectedPartId: string | null;
  filterOrderId: string;
  filterTypeId: string;
  onSelectPart: (partId: string) => void;
  onSelectMachine: (machineId: string) => void;
  onJumpToMinute: (minute: number) => void;
}

type GroupMode = 'machine' | 'order';

export const GanttFlowView: React.FC<GanttFlowViewProps> = ({
  index,
  snapshot,
  selectedPartId,
  filterOrderId,
  filterTypeId,
  onSelectPart,
  onSelectMachine,
  onJumpToMinute,
}) => {
  const [groupMode, setGroupMode] = useState<GroupMode>('machine');
  const [timeScale, setTimeScale] = useState<number>(1); // 1 = full horizon, 2 = 2x zoom, 4 = 4x zoom

  const allTypeIds = useMemo(
    () => index.dataset.partTypes.map((pt) => pt.id),
    [index.dataset.partTypes]
  );

  const filteredSpans = useMemo(() => {
    return index.operationSpans.filter((sp) => {
      if (filterOrderId !== 'all' && sp.orderId !== filterOrderId) return false;
      if (filterTypeId !== 'all' && sp.typeId !== filterTypeId) return false;
      return true;
    });
  }, [index.operationSpans, filterOrderId, filterTypeId]);

  const lanes = useMemo(() => {
    if (groupMode === 'machine') {
      return index.dataset.resources.map((res) => {
        const areaName = index.areasById.get(res.areaId)?.areaName ?? res.areaId;
        const spans = filteredSpans
          .filter((sp) => sp.resourceId === res.id)
          .sort((a, b) => a.readyAt - b.readyAt);
        return {
          id: res.id,
          title: res.typeName,
          subtitle: areaName,
          machineId: res.id,
          isCharge: res.machineClass === 'charge',
          spans,
        };
      });
    }

    // Group by Order -> Part lanes
    const rows: Array<{
      id: string;
      title: string;
      subtitle: string;
      machineId: string | null;
      isCharge: boolean;
      spans: OperationSpan[];
      contractDue?: number | null;
      partId?: string;
    }> = [];

    for (const part of index.parts.values()) {
      if (filterOrderId !== 'all' && part.orderId !== filterOrderId) continue;
      if (filterTypeId !== 'all' && part.typeId !== filterTypeId) continue;
      const spans = filteredSpans
        .filter((sp) => sp.partId === part.partId)
        .sort((a, b) => a.sequence - b.sequence);
      rows.push({
        id: part.partId,
        title: part.partId,
        subtitle: `${part.orderId} · ${part.typeName}`,
        machineId: null,
        isCharge: false,
        spans,
        contractDue: part.contractDue,
        partId: part.partId,
      });
    }
    return rows;
  }, [groupMode, index, filteredSpans, filterOrderId, filterTypeId]);

  const totalSpanMinutes = Math.max(720, index.maxMinute);
  const trackPixelWidth = Math.round(980 * timeScale);
  const minuteToPx = (m: number) => (m / totalSpanMinutes) * trackPixelWidth;
  const playheadPx = minuteToPx(snapshot.minute);

  const shiftTicks = useMemo(() => {
    const arr: number[] = [];
    for (let s = 0; s <= index.shiftCount; s++) {
      arr.push(s * index.dataset.shiftMinutes);
    }
    return arr;
  }, [index.shiftCount, index.dataset.shiftMinutes]);

  const dueMarkers = useMemo(() => {
    const list: Array<{ orderId: string; due: number }> = [];
    for (const ord of index.orders.values()) {
      if (ord.contractDue !== null && ord.contractDue <= totalSpanMinutes) {
        if (filterOrderId === 'all' || filterOrderId === ord.orderId) {
          list.push({ orderId: ord.orderId, due: ord.contractDue });
        }
      }
    }
    return list;
  }, [index.orders, totalSpanMinutes, filterOrderId]);

  return (
    <div className="border border-slate-800 bg-[#0A0E17] overflow-hidden">
      {/* Toolbar */}
      <div className="flex flex-wrap items-center justify-between gap-3 px-4 py-3 border-b border-slate-800 bg-[#0D121F]">
        <div className="flex items-center gap-2.5">
          <GanttChartSquare className="w-4 h-4 text-cyan-400" />
          <div>
            <h2 className="text-sm font-semibold text-slate-100">
              Гант-телеметрия потока операций и пролеживания
            </h2>
            <p className="text-xs text-slate-400">
              Янтарный сегмент — ожидание в очереди, циан/оранжевый — фактическая обработка
            </p>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <div className="flex border border-slate-800 bg-[#07090F]">
            <button
              type="button"
              onClick={() => setGroupMode('machine')}
              className={`px-3 py-1 text-xs font-mono transition-colors ${
                groupMode === 'machine'
                  ? 'bg-cyan-500/20 text-cyan-300'
                  : 'text-slate-400 hover:text-slate-200'
              }`}
            >
              По станкам ({index.dataset.resources.length})
            </button>
            <button
              type="button"
              onClick={() => setGroupMode('order')}
              className={`px-3 py-1 text-xs font-mono border-l border-slate-800 transition-colors ${
                groupMode === 'order'
                  ? 'bg-cyan-500/20 text-cyan-300'
                  : 'text-slate-400 hover:text-slate-200'
              }`}
            >
              По деталям ({index.parts.size})
            </button>
          </div>

          <div className="flex items-center gap-1">
            <button
              type="button"
              onClick={() => setTimeScale((s) => Math.max(1, s / 1.5))}
              className="p-1.5 border border-slate-800 bg-[#07090F] text-slate-300 hover:text-cyan-300"
              title="Сжать шкалу времени"
            >
              <ZoomOut className="w-3.5 h-3.5" />
            </button>
            <span className="text-xs font-mono tabular-nums text-slate-300 w-10 text-center">
              {timeScale.toFixed(1)}×
            </span>
            <button
              type="button"
              onClick={() => setTimeScale((s) => Math.min(4.5, s * 1.5))}
              className="p-1.5 border border-slate-800 bg-[#07090F] text-slate-300 hover:text-cyan-300"
              title="Растянуть шкалу времени"
            >
              <ZoomIn className="w-3.5 h-3.5" />
            </button>
          </div>
        </div>
      </div>

      {/* Scrollable Timeline Canvas */}
      <div className="overflow-x-auto max-h-[600px] overflow-y-auto">
        <div style={{ minWidth: 230 + trackPixelWidth + 24 }}>
          {/* Time Ruler Header */}
          <div className="sticky top-0 z-20 flex border-b border-slate-800 bg-[#0D121F]">
            <div className="w-[230px] shrink-0 px-3 py-2 text-[11px] font-mono uppercase tracking-wider text-slate-400 border-r border-slate-800">
              {groupMode === 'machine' ? 'Станок / Участок' : 'Деталь / Заказ'}
            </div>
            <div
              className="relative h-9 cursor-pointer"
              style={{ width: trackPixelWidth }}
              onClick={(e) => {
                const rect = e.currentTarget.getBoundingClientRect();
                const ratio = Math.max(0, Math.min(1, (e.clientX - rect.left) / rect.width));
                onJumpToMinute(Math.round(ratio * totalSpanMinutes));
              }}
            >
              {shiftTicks.map((m, idx) => (
                <div
                  key={m}
                  style={{ left: minuteToPx(m) }}
                  className="absolute top-0 bottom-0 border-l border-slate-800 pl-1 pt-1.5 text-[10px] font-mono tabular-nums text-slate-500 select-none"
                >
                  См.{idx + 1}
                </div>
              ))}

              {/* Contract due flags */}
              {dueMarkers.map((dm) => (
                <div
                  key={`due-h-${dm.orderId}`}
                  style={{ left: minuteToPx(dm.due) }}
                  className="absolute bottom-0 px-1 text-[9px] font-mono text-purple-300 bg-purple-500/20 border-l border-purple-400 whitespace-nowrap"
                >
                  {dm.orderId}
                </div>
              ))}

              {/* Playhead indicator */}
              <div
                style={{ left: playheadPx }}
                className="absolute top-0 bottom-0 w-0.5 bg-cyan-400 z-30"
              />
            </div>
          </div>

          {/* Lanes */}
          {lanes.map((lane) => (
            <div
              key={lane.id}
              className="flex border-b border-slate-800/70 hover:bg-[#101625]/60 transition-colors"
            >
              {/* Left Sticky Label */}
              <div className="w-[230px] shrink-0 px-3 py-2 border-r border-slate-800 flex flex-col justify-center bg-[#0A0E17]">
                <button
                  type="button"
                  onClick={() => {
                    if (lane.machineId) onSelectMachine(lane.machineId);
                    else if ('partId' in lane && lane.partId) onSelectPart(lane.partId);
                  }}
                  className="text-xs font-mono font-medium text-slate-200 hover:text-cyan-300 text-left truncate"
                >
                  {lane.title}
                </button>
                <span className="text-[10px] font-mono text-slate-500 truncate">
                  {lane.subtitle}
                </span>
              </div>

              {/* Right Timeline Track */}
              <div
                className="relative h-12"
                style={{ width: trackPixelWidth }}
              >
                {/* Shift vertical hairlines */}
                {shiftTicks.map((m) => (
                  <div
                    key={m}
                    style={{ left: minuteToPx(m) }}
                    className="absolute top-0 bottom-0 border-l border-slate-800/50 pointer-events-none"
                  />
                ))}

                {/* Due deadline vertical dashed markers */}
                {dueMarkers.map((dm) => (
                  <div
                    key={`due-${lane.id}-${dm.orderId}`}
                    style={{ left: minuteToPx(dm.due) }}
                    className="absolute top-0 bottom-0 border-l border-dashed border-purple-500/45 pointer-events-none"
                  />
                ))}

                {/* Operation Wait + Execution Spans */}
                {lane.spans.map((sp, spIdx) => {
                  const st = getPartTypeStyle(sp.typeId, allTypeIds);
                  const isSel = selectedPartId === sp.partId;
                  const waitLeft = minuteToPx(sp.readyAt);
                  const waitEnd = sp.startedAt ?? totalSpanMinutes;
                  const waitWidth = Math.max(0, minuteToPx(waitEnd) - waitLeft);

                  const procLeft = sp.startedAt !== null ? minuteToPx(sp.startedAt) : 0;
                  const procEnd = sp.closedAt ?? totalSpanMinutes;
                  const procWidth =
                    sp.startedAt !== null ? Math.max(3, minuteToPx(procEnd) - procLeft) : 0;

                  // Stagger furnace charge parallel parts slightly so all simultaneous parts remain visible
                  const laneTop = lane.isCharge ? 4 + (spIdx % 4) * 9 : 11;
                  const barH = lane.isCharge ? 7 : 22;

                  return (
                    <React.Fragment key={sp.id}>
                      {/* Waiting Segment (Prolezhivanie) */}
                      {waitWidth > 1.5 && (
                        <button
                          type="button"
                          onClick={() => onSelectPart(sp.partId)}
                          title={`Ожидание ${sp.partId} на «${sp.areaName}»: ${sp.waitedMinutes} мин (с ${sp.readyAt} по ${sp.startedAt ?? '—'})`}
                          style={{
                            left: waitLeft,
                            width: waitWidth,
                            top: laneTop + (barH > 10 ? 5 : 1),
                            height: barH > 10 ? 12 : 5,
                          }}
                          className="absolute bg-amber-500/30 border border-amber-400/55 hover:bg-amber-400/50 transition-colors"
                        />
                      )}

                      {/* Processing Execution Segment */}
                      {sp.startedAt !== null && (
                        <button
                          type="button"
                          onClick={() => onSelectPart(sp.partId)}
                          title={`${sp.partId} (${sp.orderId} / ${sp.batchId}) · ${sp.areaName} · обработка ${sp.processingMinutes} мин · ожидание ${sp.waitedMinutes} мин`}
                          style={{
                            left: procLeft,
                            width: procWidth,
                            top: laneTop,
                            height: barH,
                            backgroundColor: lane.isCharge
                              ? 'rgba(249, 115, 22, 0.72)'
                              : `${st.accentHex}cc`,
                          }}
                          className={`absolute overflow-hidden text-left px-1 flex items-center transition-all ${
                            isSel
                              ? 'ring-2 ring-white z-20'
                              : 'border border-slate-950/60 hover:brightness-125 z-10'
                          }`}
                        >
                          {procWidth >= 46 && barH >= 16 && (
                            <span className="text-[9px] font-mono font-semibold text-slate-950 truncate">
                              {sp.partId}
                            </span>
                          )}
                        </button>
                      )}
                    </React.Fragment>
                  );
                })}

                {/* Playhead line */}
                <div
                  style={{ left: playheadPx }}
                  className="absolute top-0 bottom-0 w-0.5 bg-cyan-400/90 pointer-events-none z-20"
                />
              </div>
            </div>
          ))}
        </div>
      </div>

      {/* Legend Footer */}
      <div className="flex flex-wrap items-center justify-between gap-2 px-4 py-2 border-t border-slate-800 bg-[#0D121F] text-[11px] font-mono text-slate-400">
        <div className="flex flex-wrap items-center gap-4">
          <span className="flex items-center gap-1.5">
            <span className="w-3 h-2 bg-amber-500/40 border border-amber-400 inline-block" />
            Пролеживание (очередь)
          </span>
          <span className="flex items-center gap-1.5">
            <span className="w-3 h-2 bg-cyan-400 inline-block" />
            Обработка (дискретная / персонал)
          </span>
          <span className="flex items-center gap-1.5">
            <span className="w-3 h-2 bg-orange-500 inline-block" />
            Садка печи (1440 мин)
          </span>
          <span className="flex items-center gap-1.5">
            <span className="w-3 h-0 border-t border-dashed border-purple-400 inline-block" />
            Срок договора (contractDue)
          </span>
        </div>
        <span className="tabular-nums text-slate-500">
          Клик по шкале времени перемещает ползунок воспроизведения
        </span>
      </div>
    </div>
  );
};
