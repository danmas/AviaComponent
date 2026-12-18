import React, { useMemo, useRef, useState } from 'react';
import {
  ArrowRight,
  Crosshair,
  Flame,
  Layers,
  Maximize2,
  Minimize2,
  PackageCheck,
  ZoomIn,
  ZoomOut,
} from 'lucide-react';
import type { AreaSnapshot, MachineSnapshot, PartSnapshot, ShopSnapshot, TimelineIndex } from '../../engine/replayEngine';
import type { OfficeOrder } from '../../types/sim';
import { formatDurationCompact } from '../../engine/replayEngine';
import { getHeatBorderStyle, getHeatColorHex, getPartTypeStyle, formatRubles } from '../../utils/visualTokens';
import { MoneyBags, useOrderIcons } from '../office/OrderPicture';
import { useCursorZoom } from './useCursorZoom';
import { useFlyingParts } from './useFlightProgress';
import { liveRoutes, waitingOrders } from './liveRoutes';
import {
  orderStage,
  locateOrders,
  locationOf,
  orderColumns,
  orderFrame,
  orderPieceCount,
  orderWarehouseFill,
  stockedByOrder,
  ORDER_LANE,
} from '../../engine/orderPlacement';

interface SpatialBlueprintViewProps {
  index: TimelineIndex;
  snapshot: ShopSnapshot;
  selectedPartId: string | null;
  selectedMachineId: string | null;
  filterOrderId: string;
  filterTypeId: string;
  showHeatmap: boolean;
  onSelectPart: (partId: string) => void;
  onSelectMachine: (machineId: string) => void;
  /**
   * Открыть подробности участка.
   *
   * Вызывается по клику на шапку карточки. Экран гасит маршрутную карту детали:
   * справа помещается только одна панель.
   */
  onSelectArea?: (areaId: string) => void;
  waitingOrders?: OfficeOrder[];
  stockOrders?: OfficeOrder[];
  partyMode?: boolean;
  /**
   * Уровни цеха на текущей минуте — из кадра записи.
   *
   * Необязательное: у стенда и у старых записей уровней нет. Тогда карточки не
   * показывают «Ур.N» вовсе, а не показывают единицу.
   */
  levels?: { areas: Record<string, number>; office: number };
}

interface AreaCoord {
  x: number;
  y: number;
  w: number;
  h: number;
  cx: number;
  cy: number;
  row: 0 | 1;
}

const FLOOR_WIDTH = 1320;
const STAGE_WIDTH = FLOOR_WIDTH + ORDER_LANE * 2;
const STAGE_HEIGHT = 640;

export const SpatialBlueprintView: React.FC<SpatialBlueprintViewProps> = ({
  index,
  snapshot,
  selectedPartId,
  selectedMachineId,
  filterOrderId,
  filterTypeId,
  showHeatmap,
  onSelectPart,
  onSelectMachine,
  onSelectArea,
  waitingOrders: waitingCards = [],
  stockOrders: stockCards = [],
  partyMode = false,
  levels,
}) => {
  const [zoom, setZoom] = useState<number>(1);
  const [pan, setPan] = useState<{ x: number; y: number }>({ x: 0, y: 0 });
  const [isDragging, setIsDragging] = useState(false);
  const [focusedAreaId, setFocusedAreaId] = useState<string | null>(null);
  const [highlightedTypeId, setHighlightedTypeId] = useState<string | null>(null);
  const [compactAreas, setCompactAreas] = useState<Set<string>>(() => new Set());
  const dragStartRef = useRef<{ x: number; y: number; panX: number; panY: number } | null>(null);
  const viewportRef = useRef<HTMLDivElement | null>(null);
  useCursorZoom(viewportRef, zoom, pan, setZoom, setPan, 0.25, 2.6);
  const orderIcons = useOrderIcons(false);

  const sortedAreas = useMemo(
    () => [...snapshot.areas].sort((a, b) => a.area.routeStep - b.area.routeStep),
    [snapshot.areas]
  );

  const allCompact =
    sortedAreas.length > 0 && sortedAreas.every((a) => compactAreas.has(a.area.areaId));
  const allDetailed = compactAreas.size === 0;

  const setWholeShopCompact = (compact: boolean) => {
    if (compact) {
      setCompactAreas(new Set(sortedAreas.map((a) => a.area.areaId)));
    } else {
      setCompactAreas(new Set());
    }
  };

  const toggleAreaCompact = (areaId: string) => {
    setCompactAreas((prev) => {
      const next = new Set(prev);
      if (next.has(areaId)) next.delete(areaId);
      else next.add(areaId);
      return next;
    });
  };

  const allTypeIds = useMemo(
    () => index.dataset.partTypes.map((pt) => pt.id),
    [index.dataset.partTypes]
  );

  // Compute deterministic two-tier architectural floor coordinates from catalog areas
  const areaCoords = useMemo(() => {
    const map = new Map<string, AreaCoord>();
    const count = sortedAreas.length;
    const topCount = Math.min(4, Math.ceil(count / 2));
    const slotW = 286;
    const slotH = 242;
    const compactW = 248;
    const compactH = 132;
    const gapX = 36;
    const row1BaseY = allCompact ? 76 : 52;
    const row2BaseY = allCompact ? 298 : 368;

    sortedAreas.forEach((aSnap, idx) => {
      const isCompact = compactAreas.has(aSnap.area.areaId);
      const w = isCompact ? compactW : slotW;
      const h = isCompact ? compactH : slotH;

      if (idx < topCount) {
        const cellX = 34 + ORDER_LANE + idx * (slotW + gapX);
        const x = cellX + (slotW - w) / 2;
        const y = allCompact ? row1BaseY : row1BaseY + (slotH - h) / 2;
        map.set(aSnap.area.areaId, {
          x,
          y,
          w,
          h,
          cx: x + w / 2,
          cy: y + h / 2,
          row: 0,
        });
      } else {
        const bottomIdx = idx - topCount;
        const bottomCount = count - topCount;
        const totalBottomW = bottomCount * slotW + Math.max(0, bottomCount - 1) * gapX;
        const startX = Math.max(34 + ORDER_LANE, (FLOOR_WIDTH - totalBottomW) / 2 + ORDER_LANE);
        const cellX = startX + bottomIdx * (slotW + gapX);
        const x = cellX + (slotW - w) / 2;
        const y = allCompact ? row2BaseY : row2BaseY + (slotH - h) / 2;
        map.set(aSnap.area.areaId, {
          x,
          y,
          w,
          h,
          cx: x + w / 2,
          cy: y + h / 2,
          row: 1,
        });
      }
    });
    return map;
  }, [sortedAreas, compactAreas, allCompact]);

  const selectedPart = selectedPartId ? snapshot.partsById.get(selectedPartId) ?? null : null;
  const activeRouteTypeId = selectedPart?.typeId ?? (filterTypeId !== 'all' ? filterTypeId : highlightedTypeId);

  const routes = useMemo(() => {
    const all = liveRoutes(snapshot.parts);
    if (!partyMode) return all;
    const orderIds = new Set(waitingCards.map((order) => order.id));
    return all.filter((route) => route.orderIds.some((id) => orderIds.has(id)));
  }, [snapshot.parts, partyMode, waitingCards]);
  const waiting = useMemo(() => waitingOrders(snapshot.parts), [snapshot.parts]);

  /**
   * Где детали каждого заказа стоят сейчас — по деталям, а не по догадке.
   *
   * Карточки висели поверх схемы отдельной стопкой и не были к ней привязаны:
   * человек не мог понять, к какому участку относится заказ. Теперь у карточки
   * есть участок из среза цеха, и она рисуется у него.
   */
  const orderLocations = useMemo(
    () => locateOrders(snapshot.parts, (areaId: string) => index.areasById.get(areaId)?.routeStep ?? 0),
    [snapshot.parts, index.areasById],
  );
  /**
   * Ожидание — колонка левее цеха. Склад — колонка правее.
   * Карточка не садится на участок: иначе она закрывает станки.
   */
  const columns = useMemo(() => orderColumns([...areaCoords.values()]), [areaCoords]);
  const stockedCounts = useMemo(() => stockedByOrder(snapshot.parts), [snapshot.parts]);
  const activeTypeIds = useMemo(() => {
    const ids = new Set(routes.map((r) => r.typeId));
    for (const order of waitingCards) {
      if (order.phase === 'done' || order.phase === 'paid' || order.phase === 'failed') continue;
      for (const line of order.lines ?? []) ids.add(line.typeId);
    }
    return ids;
  }, [routes, waitingCards]);

  // Маршруты только живых партий. Нет партии — линии нет.
  const routeLines = useMemo(() => {
    return index.dataset.partTypes
      .filter((pt) => activeTypeIds.has(pt.id))
      .map((pt, ptIdx) => {
      const style = getPartTypeStyle(pt.id, allTypeIds);
      const offsetY = (ptIdx - 1) * 10;
      const segments: Array<{
        fromId: string;
        toId: string;
        d: string;
        isBypass: boolean;
      }> = [];

      for (let i = 0; i < pt.route.length - 1; i++) {
        const fromId = pt.route[i].areaId;
        const toId = pt.route[i + 1].areaId;
        const from = areaCoords.get(fromId);
        const to = areaCoords.get(toId);
        if (!from || !to) continue;

        const fromStep = index.areasById.get(fromId)?.routeStep ?? i;
        const toStep = index.areasById.get(toId)?.routeStep ?? i + 1;
        const isBypass = toStep - fromStep > 1;

        let d = '';
        const sameRow = from.row === to.row;
        if (sameRow && !isBypass) {
          const x1 = from.x + from.w;
          const y1 = from.cy + offsetY;
          const x2 = to.x;
          const y2 = to.cy + offsetY;
          d = `M ${x1} ${y1} L ${x2} ${y2}`;
        } else if (sameRow && isBypass) {
          // Elevated bypass bus cleanly routing over skipped area (e.g., тип-2 bypassing печь)
          const x1 = from.cx + offsetY * 1.4;
          const y1 = from.y;
          const x2 = to.cx + offsetY * 1.4;
          const y2 = to.y;
          const topBound = Math.min(from.y, to.y);
          const archY = Math.max(22, topBound - 26 - ptIdx * 7);
          d = `M ${x1} ${y1} L ${x1} ${archY} L ${x2} ${archY} L ${x2} ${y2}`;
        } else {
          // Cross-row routing through central bus corridor
          const corridorY = (allCompact ? 252 : 322) + offsetY;
          const x1 = from.cx + offsetY * 1.2;
          const y1 = from.y + from.h;
          const x2 = to.cx + offsetY * 1.2;
          const y2 = to.y;
          d = `M ${x1} ${y1} L ${x1} ${corridorY} L ${x2} ${corridorY} L ${x2} ${y2}`;
        }

        segments.push({ fromId, toId, d, isBypass });
      }

      return { partType: pt, style, segments };
    });
  }, [index.dataset.partTypes, index.areasById, allTypeIds, areaCoords, allCompact, activeTypeIds]);

  const focusOnArea = (areaId: string, targetZoom = 1.65) => {
    const coord = areaCoords.get(areaId);
    const vp = viewportRef.current;
    if (!coord || !vp) return;
    const vpW = vp.clientWidth;
    const vpH = vp.clientHeight;
    const nextPanX = vpW / 2 - coord.cx * targetZoom;
    const nextPanY = vpH / 2 - coord.cy * targetZoom;
    setZoom(targetZoom);
    setPan({ x: nextPanX, y: nextPanY });
    setFocusedAreaId(areaId);
  };

  const resetCamera = () => {
    setZoom(1);
    setPan({ x: 0, y: 0 });
    setFocusedAreaId(null);
  };

  const handleMouseDown: React.MouseEventHandler<HTMLDivElement> = (e) => {
    if ((e.target as HTMLElement).closest('button')) return;
    setIsDragging(true);
    dragStartRef.current = { x: e.clientX, y: e.clientY, panX: pan.x, panY: pan.y };
  };

  const handleMouseMove: React.MouseEventHandler<HTMLDivElement> = (e) => {
    if (!isDragging || !dragStartRef.current) return;
    const dx = e.clientX - dragStartRef.current.x;
    const dy = e.clientY - dragStartRef.current.y;
    setPan({ x: dragStartRef.current.panX + dx, y: dragStartRef.current.panY + dy });
  };

  const handleMouseUp = () => {
    setIsDragging(false);
    dragStartRef.current = null;
  };

  const partMatchesFilter = (p: PartSnapshot): boolean => {
    if (filterOrderId !== 'all' && p.orderId !== filterOrderId) return false;
    if (filterTypeId !== 'all' && p.typeId !== filterTypeId) return false;
    return true;
  };

  const { flying, progress: flightOf } = useFlyingParts(snapshot.parts);

  return (
    <div className="flex flex-col border border-slate-800 bg-[#0A0E17] overflow-hidden">
      {/* Spatial HUD Control Bar */}
      <div className="flex flex-wrap items-center justify-between gap-3 px-4 py-2.5 border-b border-slate-800 bg-[#0D121F]">
        <div className="flex flex-wrap items-center gap-2">
          <span className="text-xs font-mono uppercase tracking-wider text-slate-400">
            Масштаб цеха
          </span>
          <div className="flex items-center border border-slate-800 bg-[#07090F]">
            <button
              type="button"
              onClick={resetCamera}
              className={`px-2.5 py-1 text-xs font-mono transition-colors ${
                zoom <= 1.05 && !focusedAreaId
                  ? 'bg-cyan-500/20 text-cyan-300'
                  : 'text-slate-400 hover:text-slate-200'
              }`}
            >
              100% Цех
            </button>
            <button
              type="button"
              onClick={() =>
                focusOnArea(focusedAreaId ?? snapshot.bottleneckAreaId ?? 'area-cnc-turn', 1.65)
              }
              className={`px-2.5 py-1 text-xs font-mono border-l border-slate-800 transition-colors ${
                zoom > 1.2 && zoom < 2.1
                  ? 'bg-cyan-500/20 text-cyan-300'
                  : 'text-slate-400 hover:text-slate-200'
              }`}
            >
              165% Участок
            </button>
            <button
              type="button"
              onClick={() =>
                focusOnArea(focusedAreaId ?? snapshot.bottleneckAreaId ?? 'area-heat', 2.35)
              }
              className={`px-2.5 py-1 text-xs font-mono border-l border-slate-800 transition-colors ${
                zoom >= 2.1
                  ? 'bg-cyan-500/20 text-cyan-300'
                  : 'text-slate-400 hover:text-slate-200'
              }`}
            >
              235% Станок
            </button>
          </div>

          <div className="flex items-center gap-1 ml-1">
            <button
              type="button"
              onClick={() => setZoom((z) => Number(Math.max(0.25, z - 0.2).toFixed(2)))}
              title="Отдалить"
              className="p-1.5 border border-slate-800 bg-[#07090F] text-slate-300 hover:border-cyan-500/50 hover:text-cyan-300 transition-colors"
            >
              <ZoomOut className="w-3.5 h-3.5" />
            </button>
            <span className="text-xs font-mono tabular-nums text-slate-300 w-12 text-center">
              {Math.round(zoom * 100)}%
            </span>
            <button
              type="button"
              onClick={() => setZoom((z) => Number(Math.min(2.6, z + 0.2).toFixed(2)))}
              title="Приблизить"
              className="p-1.5 border border-slate-800 bg-[#07090F] text-slate-300 hover:border-cyan-500/50 hover:text-cyan-300 transition-colors"
            >
              <ZoomIn className="w-3.5 h-3.5" />
            </button>
            <button
              type="button"
              onClick={resetCamera}
              title="Сбросить вид"
              className="p-1.5 border border-slate-800 bg-[#07090F] text-slate-300 hover:border-cyan-500/50 hover:text-cyan-300 transition-colors"
            >
              <Maximize2 className="w-3.5 h-3.5" />
            </button>
          </div>

          {/* Whole-Shop Detailed vs Compact Density Switcher */}
          <div className="flex items-center gap-1.5 ml-2 pl-2 border-l border-slate-800">
            <span className="text-[11px] font-mono uppercase tracking-wider text-slate-400">
              Вид участков:
            </span>
            <div className="flex items-center border border-slate-800 bg-[#07090F]">
              <button
                type="button"
                onClick={() => setWholeShopCompact(false)}
                className={`px-2.5 py-1 text-xs font-mono transition-colors ${
                  allDetailed
                    ? 'bg-cyan-500/20 text-cyan-300'
                    : 'text-slate-400 hover:text-slate-200'
                }`}
              >
                Подробно
              </button>
              <button
                type="button"
                onClick={() => setWholeShopCompact(true)}
                className={`px-2.5 py-1 text-xs font-mono border-l border-slate-800 transition-colors ${
                  allCompact
                    ? 'bg-cyan-500/20 text-cyan-300'
                    : 'text-slate-400 hover:text-slate-200'
                }`}
              >
                Сжато (весь цех)
              </button>
            </div>
            {!allCompact && !allDetailed && (
              <span className="text-[10px] font-mono text-cyan-300/90 tabular-nums">
                сжато: {compactAreas.size}/{sortedAreas.length}
              </span>
            )}
          </div>
        </div>

        {/* Route Topology Legend (Interactive hover to isolate part type route) */}
        <div className="flex flex-wrap items-center gap-3">
          <span className="text-[11px] font-mono uppercase tracking-wider text-slate-500 flex items-center gap-1">
            <Layers className="w-3.5 h-3.5" /> Маршруты типов:
          </span>
          {index.dataset.partTypes.map((pt) => {
            const st = getPartTypeStyle(pt.id, allTypeIds);
            const active = activeRouteTypeId === pt.id;
            return (
              <button
                key={pt.id}
                type="button"
                onMouseEnter={() => setHighlightedTypeId(pt.id)}
                onMouseLeave={() => setHighlightedTypeId(null)}
                onClick={() =>
                  setHighlightedTypeId((prev) => (prev === pt.id ? null : pt.id))
                }
                className={`flex items-center gap-1.5 px-2 py-1 text-xs border transition-colors ${
                  active
                    ? `${st.bgClass} ${st.borderClass} ${st.textClass}`
                    : 'border-slate-800 bg-[#07090F] text-slate-400 hover:text-slate-200'
                }`}
              >
                <span
                  className="w-2.5 h-0.5 inline-block"
                  style={{ backgroundColor: st.accentHex }}
                />
                <span className="font-mono text-[11px]">{pt.id}</span>
                <span className="hidden xl:inline text-[11px] text-slate-400">
                  {pt.name} ({pt.route.length - 1} оп.)
                </span>
              </button>
            );
          })}
        </div>
      </div>
      {(waiting.length > 0 || routes.length > 0) && (
        <div className="flex flex-wrap items-center gap-2 px-4 py-1.5 border-b border-slate-800 bg-[#0A0E17]">
          {waiting.length > 0 && (
            <span className="text-[11px] font-mono text-slate-400">Ждут старта:</span>
          )}
          {waiting.map((order) => {
            const color = getPartTypeStyle(order.typeId, allTypeIds).accentHex;
            return (
              <span
                key={order.orderId}
                className="inline-flex items-center gap-1.5 px-2 py-0.5 border text-[11px] font-mono"
                style={{ borderColor: color, color }}
              >
                <span className="w-2 h-2" style={{ background: color }} />
                {order.orderId} · {order.pieces} шт
              </span>
            );
          })}
          {routes.map((route) => {
            const color = getPartTypeStyle(route.typeId, allTypeIds).accentHex;
            return (
              <span key={route.typeId} className="inline-flex items-center gap-1 text-[11px] font-mono text-slate-300">
                <span className="w-4 h-0.5" style={{ background: color }} />
                {route.typeName}
              </span>
            );
          })}
        </div>
      )}

      {/* Interactive Zoomable Floor Stage */}
      <div
        ref={viewportRef}
        onMouseDown={handleMouseDown}
        onMouseMove={handleMouseMove}
        onMouseUp={handleMouseUp}
        onMouseLeave={handleMouseUp}
        className={`relative w-full h-[640px] overflow-hidden overscroll-contain blueprint-grid select-none ${
          isDragging ? 'cursor-grabbing' : 'cursor-grab'
        }`}
      >
        <div
          className="origin-top-left"
          style={{
            width: STAGE_WIDTH,
            height: STAGE_HEIGHT,
            transform: `translate(${pan.x}px, ${pan.y}px) scale(${zoom})`,
          }}
        >
          {/* SVG Orthogonal Routing Buses & Transit Particles */}
          <svg
            width={STAGE_WIDTH}
            height={STAGE_HEIGHT}
            className="absolute inset-0 pointer-events-none"
          >
            <defs>
              <filter id="neon-glow" x="-20%" y="-20%" width="140%" height="140%">
                <feGaussianBlur stdDeviation="2.5" result="blur" />
                <feMerge>
                  <feMergeNode in="blur" />
                  <feMergeNode in="SourceGraphic" />
                </feMerge>
              </filter>
            </defs>

            {/* Bypass corridor label */}
            <text
              x={38}
              y={18}
              fill="var(--sim-svg-muted)"
              fontSize="10"
              fontFamily="JetBrains Mono, monospace"
            >
              ВЕРХНЯЯ ШИНА ОБХОДА (тип-2 обходит печь · тип-3 обходит фрезерную и испытания)
            </text>
            <text
              x={38}
              y={allCompact ? 242 : 312}
              fill="var(--sim-svg-muted)"
              fontSize="10"
              fontFamily="JetBrains Mono, monospace"
            >
              МЕЖУЧАСТКОВЫЙ ПОТОК ДЕТАЛЕЙ
            </text>

            {/* Route bus paths */}
            {routeLines.map(({ partType, style, segments }) => {
              return (
                <g key={partType.id}>
                  {segments.map((seg, sIdx) => (
                    <g key={`${partType.id}-${sIdx}`}>
                      <path
                        d={seg.d}
                        fill="none"
                        stroke={style.accentHex}
                        strokeWidth={2.4}
                        strokeOpacity={0.9}
                        strokeDasharray={seg.isBypass ? '6 4' : undefined}
                      />
                    </g>
                  ))}
                </g>
              );
            })}

            {/* Animated in-transit part particles moving between stations */}
            {flying.map((part) => {
              const from = areaCoords.get(part.fromAreaId);
              const to = areaCoords.get(part.toAreaId);
              if (!from || !to) return null;
              const t = flightOf(part.partId);
              const x = from.cx + (to.cx - from.cx) * t;
              const y = from.cy + (to.cy - from.cy) * t;
              const st = getPartTypeStyle(part.typeId, allTypeIds);
              return (
                <g key={`transit-${part.partId}`} transform={`translate(${x}, ${y})`}>
                  <circle r={16} fill={st.accentHex} fillOpacity={0.28} />
                  <circle r={8} fill={st.accentHex} stroke="var(--sim-bg-canvas)" strokeWidth={2} />
                  <text
                    y={-12}
                    textAnchor="middle"
                    fill="var(--sim-svg-text)"
                    fontSize="9"
                    fontFamily="JetBrains Mono, monospace"
                  >
                    {part.partId}
                  </text>
                </g>
              );
            })}
          </svg>

          {/* Area Station Nodes */}
          {sortedAreas.map((areaSnap) => {
            const coord = areaCoords.get(areaSnap.area.areaId);
            if (!coord) return null;
            /*
              Заказы, чьи детали стоят именно на этом участке. Так карточка
              заказа перестаёт висеть «вообще на схеме»: на участке видно, что
              здесь делают и по какому заказу. Ноль заказов — метки нет, чтобы
              не занимать место пустым.
            */
            const ordersHere = waitingCards
              .filter((order) => locationOf(orderLocations, order.id).areaIds.includes(areaSnap.area.areaId))
              .map((order) => ({ id: order.id, info: orderStage(order.phase) }));
            return (
              <div
                key={areaSnap.area.areaId}
                className="absolute"
                style={{ left: coord.x, top: coord.y - 18, width: coord.w }}
                data-area-anchor={areaSnap.area.areaId}
              >
                {ordersHere.length > 0 && (
                  <div className="flex flex-wrap items-center gap-1 pb-0.5" data-orders-at-area={areaSnap.area.areaId}>
                    {ordersHere.map(({ id, info }) => (
                      <span
                        key={id}
                        className={`px-1 py-px text-[9px] font-mono border ${
                          info.tone === 'emerald'
                            ? 'border-emerald-600/70 text-emerald-300'
                            : info.tone === 'amber'
                              ? 'border-amber-600/70 text-amber-300'
                              : 'border-slate-700 text-slate-400'
                        }`}
                        title={`${id}: ${info.label} на этом участке`}
                      >
                        {id} · {info.label}
                      </span>
                    ))}
                  </div>
                )}
              </div>
            );
          })}
          {sortedAreas.map((areaSnap) => {
            const coord = areaCoords.get(areaSnap.area.areaId);
            if (!coord) return null;
            return (
              <AreaStationCard
                key={areaSnap.area.areaId}
                areaSnap={areaSnap}
                coord={coord}
                areaLevel={levels?.areas[areaSnap.area.areaId]}
                isCompact={compactAreas.has(areaSnap.area.areaId)}
                allTypeIds={allTypeIds}
                selectedPartId={selectedPartId}
                selectedMachineId={selectedMachineId}
                isInHighlightedRoute={
                  activeRouteTypeId
                    ? (index.partTypesById
                        .get(activeRouteTypeId)
                        ?.route.some((r) => r.areaId === areaSnap.area.areaId) ?? false)
                    : true
                }
                showHeatmap={showHeatmap}
                partMatchesFilter={partMatchesFilter}
                onSelectPart={onSelectPart}
                onSelectMachine={(mId) => {
                  onSelectMachine(mId);
                  focusOnArea(areaSnap.area.areaId, Math.max(zoom, 1.85));
                }}
                onFocusArea={() => focusOnArea(areaSnap.area.areaId, 1.7)}
                onToggleCompact={() => toggleAreaCompact(areaSnap.area.areaId)}
                onOpenArea={() => onSelectArea?.(areaSnap.area.areaId)}
              />
            );
          })}
          {[
            { side: 'wait' as const, orders: waitingCards, x: columns.leftX },
            { side: 'stock' as const, orders: stockCards, x: columns.rightX },
          ].map(({ side, orders, x }) => (
            <div
              key={side}
              data-order-column={side}
              className="absolute z-30 flex w-[176px] flex-col gap-1.5"
              style={{ left: x, top: columns.topY }}
            >
            {orders.map((order) => {
              const profit = order.payment - order.material;
              const frame = orderFrame(order.phase, order.launchBlocked, side === 'stock');
              const at = locationOf(orderLocations, order.id);
              const place =
                frame !== 'work' || at.primaryAreaId === null
                  ? null
                  : (index.areasById.get(at.primaryAreaId)?.areaName ?? at.primaryAreaId);
              const stateLabel =
                frame === 'work'
                  ? 'в работе'
                  : frame === 'material'
                    ? 'нет материалов'
                    : frame === 'stock'
                      ? 'на складе'
                      : 'ждёт';
              const caption = place === null ? stateLabel : `${stateLabel} · ${place}`;
              const border =
                frame === 'work'
                  ? 'border-emerald-500'
                  : frame === 'material'
                    ? 'border-rose-500'
                    : frame === 'stock'
                      ? 'border-sky-500'
                      : 'border-amber-400';
              const captionColor =
                frame === 'work'
                  ? 'text-emerald-300'
                  : frame === 'material'
                    ? 'text-rose-300'
                    : frame === 'stock'
                      ? 'text-sky-300'
                      : 'text-amber-300';
              const fill = orderWarehouseFill(orderPieceCount(order.lines), stockedCounts.get(order.id) ?? 0);
              const fillPct = Math.round(fill.ratio * 100);
              return (
                <div
                  key={order.id}
                  data-order-frame={frame}
                  className={`w-full border-2 ${border} bg-[#0B101B]/95 p-2 shadow-lg`}
                  title={
                    frame === 'material' && order.launchBlocked
                      ? `${order.id}: ${order.launchBlocked}`
                      : `${order.id}: ${caption}, на складе ${fill.stocked} из ${fill.total}`
                  }
                >
                  <div className="flex items-center justify-between text-[11px] font-mono">
                    <span className="font-bold text-slate-100 uppercase">{order.termLabel}</span>
                    <span className="text-slate-400">{order.id}</span>
                  </div>
                  <div className={`mt-0.5 text-[10px] font-mono ${captionColor}`} data-order-caption={caption}>
                    {caption}
                  </div>
                  <div className="mt-1 flex items-center justify-between">
                    <span className="text-sm font-bold text-emerald-300 font-mono">{formatRubles(order.payment)}</span>
                    <MoneyBags amount={order.payment} compact icons={orderIcons.icons} scale={0.55} />
                  </div>
                  <div className="mt-0.5 text-[10px] font-mono text-emerald-400">+{formatRubles(profit)}</div>
                  <div className="mt-1.5" data-order-fill={`${fill.stocked}/${fill.total}`}>
                    <div className="flex justify-between text-[9px] font-mono text-slate-400">
                      <span>на складе</span>
                      <span>
                        {fill.stocked}/{fill.total}
                      </span>
                    </div>
                    <div className="mt-0.5 h-1.5 bg-slate-800">
                      <div className="h-full bg-sky-400" style={{ width: `${fillPct}%` }} />
                    </div>
                  </div>
                </div>
              );
            })}
            </div>
          ))}
        </div>

        {/* Bottom-left Quick Area Focus Strip */}
        <div className="absolute bottom-3 left-3 flex flex-wrap items-center gap-1.5 bg-[#07090F]/92 border border-slate-800 px-2.5 py-1.5">
          <span className="text-[10px] font-mono uppercase tracking-wider text-slate-500 mr-1">
            Фокус:
          </span>
          {sortedAreas.map((aSnap) => (
            <button
              key={aSnap.area.areaId}
              type="button"
              onClick={() => focusOnArea(aSnap.area.areaId, 1.75)}
              className={`px-2 py-0.5 text-[11px] font-mono border transition-colors ${
                focusedAreaId === aSnap.area.areaId
                  ? 'border-cyan-400 bg-cyan-500/20 text-cyan-200'
                  : aSnap.isBottleneck
                    ? 'border-orange-500/70 bg-orange-500/15 text-orange-300'
                    : 'border-slate-800 bg-[#0D121F] text-slate-400 hover:text-slate-200'
              }`}
            >
              {aSnap.area.routeStep}. {aSnap.area.areaName.split(' ')[0]}
              {aSnap.queueLength > 0 && (
                <span className="ml-1 text-amber-300">[{aSnap.queueLength}]</span>
              )}
            </button>
          ))}
        </div>

        {/* Bottom-right Thermal Scale Legend */}
        <div className="absolute bottom-3 right-3 flex items-center gap-3 bg-[#07090F]/92 border border-slate-800 px-3 py-1.5 text-[11px] font-mono text-slate-400">
          <span className="flex items-center gap-1.5">
            <span className="w-2.5 h-2.5 bg-cyan-400 inline-block" /> В работе
          </span>
          <span className="flex items-center gap-1.5">
            <span className="w-2.5 h-2.5 bg-amber-400 inline-block" /> Очередь
          </span>
          <span className="flex items-center gap-1.5">
            <span className="w-2.5 h-2.5 bg-orange-500 inline-block" /> Узкое место
          </span>
          <span className="flex items-center gap-1.5">
            <span className="w-2.5 h-2.5 bg-sky-400 inline-block" /> Склад ГП
          </span>
        </div>
      </div>
    </div>
  );
};

interface AreaStationCardProps {
  areaSnap: AreaSnapshot;
  coord: AreaCoord;
  /**
   * Уровень участка на текущей минуте записи.
   *
   * `undefined` означает «в кадре уровней нет» — старые записи и стенд. Тогда
   * уровень не рисуется: единица вместо отсутствия соврала бы о росте цеха.
   */
  areaLevel?: number;
  isCompact: boolean;
  allTypeIds: string[];
  selectedPartId: string | null;
  selectedMachineId: string | null;
  isInHighlightedRoute: boolean;
  showHeatmap: boolean;
  partMatchesFilter: (p: PartSnapshot) => boolean;
  onSelectPart: (partId: string) => void;
  onSelectMachine: (machineId: string) => void;
  onFocusArea: () => void;
  onToggleCompact: () => void;
  /** Подробности участка — по клику на шапку карточки. */
  onOpenArea: () => void;
}

interface CircularPartRingProps {
  busy: boolean;
  progress: number;
  ringColor: string;
  coreColor: string;
  centerLabel: string;
  subLabel?: string;
  title: string;
  selected?: boolean;
  size?: number;
  onClick?: () => void;
}

const CircularPartRing: React.FC<CircularPartRingProps> = ({
  busy,
  progress,
  ringColor,
  coreColor,
  centerLabel,
  subLabel,
  title,
  selected = false,
  size = 52,
  onClick,
}) => {
  const strokeWidth = 4;
  const r = (size - strokeWidth * 2) / 2;
  const circumference = 2 * Math.PI * r;
  const clamped = Math.max(0, Math.min(1, progress));
  const dashOffset = circumference * (1 - clamped);

  return (
    <button
      type="button"
      onClick={onClick}
      title={title}
      className={`group relative flex flex-col items-center justify-center transition-transform hover:scale-105 ${
        onClick ? 'cursor-pointer' : 'cursor-default'
      }`}
    >
      <div className="relative" style={{ width: size, height: size }}>
        <svg width={size} height={size} className="-rotate-90">
          {/* Background track ring */}
          <circle
            cx={size / 2}
            cy={size / 2}
            r={r}
            fill={busy ? `${coreColor}22` : 'var(--sim-ring-fill-idle)'}
            stroke={busy ? 'var(--sim-ring-track)' : 'var(--sim-ring-idle)'}
            strokeWidth={busy ? strokeWidth : 1.5}
            strokeDasharray={busy ? undefined : '3 3'}
          />
          {/* Progress arc showing % of operation completed */}
          {busy && (
            <circle
              cx={size / 2}
              cy={size / 2}
              r={r}
              fill="none"
              stroke={ringColor}
              strokeWidth={strokeWidth}
              strokeLinecap="round"
              strokeDasharray={circumference}
              strokeDashoffset={dashOffset}
              style={{ transition: 'stroke-dashoffset 140ms linear' }}
            />
          )}
          {/* Inner active part dot */}
          {busy && (
            <circle
              cx={size / 2}
              cy={size / 2}
              r={r - 6}
              fill={coreColor}
              fillOpacity={0.28}
              stroke={selected ? '#ffffff' : coreColor}
              strokeWidth={selected ? 1.8 : 1}
            />
          )}
        </svg>

        {/* Center crisp readout */}
        <div className="absolute inset-0 flex flex-col items-center justify-center pointer-events-none">
          <span
            className={`font-mono font-bold tabular-nums leading-none ${
              size <= 44 ? 'text-[10px]' : 'text-[11px]'
            } ${busy ? 'text-white' : 'text-slate-600'}`}
          >
            {centerLabel}
          </span>
        </div>
      </div>

      {subLabel && (
        <span className="mt-0.5 text-[9px] font-mono text-slate-400 truncate max-w-[66px]">
          {subLabel}
        </span>
      )}
    </button>
  );
};

const AreaStationCard: React.FC<AreaStationCardProps> = ({
  areaSnap,
  coord,
  areaLevel,
  isCompact,
  allTypeIds,
  selectedPartId,
  selectedMachineId,
  isInHighlightedRoute,
  showHeatmap,
  partMatchesFilter,
  onSelectPart,
  onSelectMachine,
  onFocusArea,
  onToggleCompact,
  onOpenArea,
}) => {
  const { area } = areaSnap;
  const isWarehouse = area.role === 'warehouse';
  const heatHex = getHeatColorHex(areaSnap.heatIntensity);
  const borderClass = showHeatmap
    ? getHeatBorderStyle(areaSnap.heatIntensity)
    : 'border-slate-800';

  const visibleQueue = areaSnap.queuedParts.filter(partMatchesFilter);
  const visibleStock = areaSnap.stockParts.filter(partMatchesFilter);
  const visiblePickedUp = areaSnap.pickedUpParts.filter(partMatchesFilter);
  const isAreaBusy = isWarehouse
    ? visibleStock.length > 0
    : areaSnap.machines.some((m) => m.busy);

  if (isCompact) {
    const isChargeArea = area.machineClass === 'charge';
    const busyCount = areaSnap.machines.filter((m) => m.busy).length;

    return (
      <div
        style={{
          left: coord.x,
          top: coord.y,
          width: coord.w,
          height: coord.h,
        }}
        className={`absolute flex flex-col bg-[#0D121F]/96 border transition-all ${borderClass} ${
          !isInHighlightedRoute ? 'opacity-40' : 'opacity-100'
        }`}
      >
        {/* Subtle Thermal Wash in Compact Mode */}
        {showHeatmap && areaSnap.heatIntensity > 0.25 && (
          <div
            className={`absolute inset-0 pointer-events-none ${
              areaSnap.isBottleneck ? 'animate-heat-aura' : ''
            }`}
            style={{
              background: `radial-gradient(circle at 82% 20%, ${heatHex}28, transparent 72%)`,
            }}
          />
        )}

        {/* Compact Header: Name + Occupied/Free state + Expand button */}
        <div className="relative z-10 flex items-center justify-between gap-1.5 px-2.5 py-1.5 border-b border-slate-800/90 bg-[#101726]">
          {/*
            Имя участка — кнопка подробностей. Именно шапка, а не вся карточка:
            внутри карточки уже есть клики по станкам и деталям, и общий
            обработчик на контейнере перехватывал бы их.
          */}
          <button
            type="button"
            onClick={onOpenArea}
            className="flex items-center gap-1.5 min-w-0 text-left hover:opacity-80 transition-opacity"
            title={`Подробности участка «${area.areaName}»`}
            data-testid="area-header-button"
          >
            <span className="font-mono text-[10px] text-slate-500">0{area.routeStep}</span>
            <h3 className="text-[11px] font-semibold text-slate-100 truncate">{area.areaName}</h3>
            {areaLevel !== undefined && areaLevel > 1 && (
              <span
                className="text-[10px] font-mono font-semibold text-violet-300 shrink-0"
                title={`Участок улучшен до уровня ${areaLevel}: станков и людей больше`}
              >
                Ур.{areaLevel}
              </span>
            )}
          </button>

          <div className="flex items-center gap-1.5 shrink-0">
            <span
              className={`text-[10px] font-mono font-semibold ${
                isWarehouse
                  ? 'text-sky-300'
                  : isAreaBusy
                    ? isChargeArea
                      ? 'text-orange-300'
                      : 'text-cyan-300'
                    : 'text-slate-500'
              }`}
            >
              {isWarehouse
                ? '◆ Склад'
                : isAreaBusy
                  ? areaSnap.machines.length > 1
                    ? `● ${busyCount}/${areaSnap.machines.length}`
                    : '● Занят'
                  : '○ Свободен'}
            </span>
            <button
              type="button"
              onClick={onToggleCompact}
              title="Развернуть участок подробно"
              className="p-0.5 text-slate-400 hover:text-cyan-300 hover:bg-slate-800 transition-colors"
            >
              <Maximize2 className="w-3 h-3" />
            </button>
          </div>
        </div>

        {/* Compact Body: Input Queue Counter + Circular Operation Progress Ring(s) */}
        <div className="relative z-10 flex-1 px-3 py-2 flex items-center justify-between gap-2">
          {isWarehouse ? (
            <>
              <button
                type="button"
                onClick={() =>
                  visibleStock[0] ? onSelectPart(visibleStock[0].partId) : onToggleCompact()
                }
                className="flex flex-col items-start text-left hover:opacity-90"
                title="Детали на складе ГП (ожидают отгрузки +360м)"
              >
                <span className="text-[9px] font-mono uppercase tracking-wider text-slate-500">
                  На складе
                </span>
                <span className="text-2xl font-mono font-bold tabular-nums text-sky-300 leading-tight">
                  {visibleStock.length}
                </span>
                <span className="text-[9px] font-mono text-slate-500 tabular-nums">
                  отгруж. {visiblePickedUp.length}
                </span>
              </button>

              <CircularPartRing
                busy={visibleStock.length > 0 || visiblePickedUp.length > 0}
                progress={
                  visibleStock.length + visiblePickedUp.length > 0
                    ? visiblePickedUp.length / (visibleStock.length + visiblePickedUp.length)
                    : 0
                }
                ringColor="#38bdf8"
                coreColor="#38bdf8"
                centerLabel={`${visibleStock.length + visiblePickedUp.length}`}
                subLabel="всего ГП"
                title={`Склад ГП: на складе ${visibleStock.length}, отгружено ${visiblePickedUp.length}`}
                size={56}
                onClick={onToggleCompact}
              />
            </>
          ) : (
            <>
              {/* Input Waiting Counter */}
              <button
                type="button"
                onClick={() =>
                  visibleQueue[0] ? onSelectPart(visibleQueue[0].partId) : onToggleCompact()
                }
                title={
                  visibleQueue.length > 0
                    ? `На входе ждут ${visibleQueue.length} дет. (клик — открыть маршрутную карту первой детали)`
                    : 'Очередь на входе пуста'
                }
                className={`flex flex-col items-center justify-center px-2.5 py-1.5 border min-w-[74px] transition-colors ${
                  visibleQueue.length > 0
                    ? areaSnap.isBottleneck
                      ? 'border-orange-500/70 bg-orange-500/12 hover:border-orange-400'
                      : 'border-amber-500/55 bg-amber-500/10 hover:border-amber-300'
                    : 'border-slate-800/90 bg-[#080B12] hover:border-slate-700'
                }`}
              >
                <span className="text-[9px] font-mono uppercase tracking-wider text-slate-400">
                  На входе
                </span>
                <span
                  className={`text-xl font-mono font-bold tabular-nums leading-tight mt-0.5 ${
                    visibleQueue.length > 0
                      ? areaSnap.isBottleneck
                        ? 'text-orange-300'
                        : 'text-amber-300'
                      : 'text-slate-600'
                  }`}
                >
                  {visibleQueue.length}
                </span>
              </button>

              <ArrowRight
                className={`w-3.5 h-3.5 shrink-0 ${
                  visibleQueue.length > 0 ? 'text-amber-400/80' : 'text-slate-700'
                }`}
              />

              {/* Active Part Progress Circle(s) */}
              <div className="flex-1 flex items-center justify-center gap-2">
                {areaSnap.machines.map((m) => {
                  const activePart = m.parts.find(partMatchesFilter) ?? m.parts[0] ?? null;
                  const isCharge = m.resource.machineClass === 'charge';
                  const st = activePart ? getPartTypeStyle(activePart.typeId, allTypeIds) : null;
                  const pct = Math.round(m.activeProgress * 100);
                  const ringColor = isCharge ? 'var(--sim-machine-charge)' : 'var(--sim-accent-primary)';
                  const coreColor = isCharge ? 'var(--sim-machine-charge)' : 'var(--sim-machine-core)';
                  const ringSize = areaSnap.machines.length > 1 ? 46 : 56;

                  return (
                    <CircularPartRing
                      key={m.resource.id}
                      busy={m.busy}
                      progress={m.activeProgress}
                      ringColor={ringColor}
                      coreColor={coreColor}
                      centerLabel={
                        m.busy
                          ? isCharge
                            ? `${m.chargeCount}/${m.chargeCapacity ?? 8}`
                            : `${pct}%`
                          : '—'
                      }
                      subLabel={
                        m.busy
                          ? isCharge
                            ? `${pct}% печь`
                            : activePart?.partId.replace(/^offer-|^batch-/, 'п')
                          : m.resource.typeName.split(' ').slice(-1)[0]
                      }
                      selected={Boolean(activePart && selectedPartId === activePart.partId)}
                      size={ringSize}
                      title={
                        m.busy
                          ? isCharge
                            ? `${m.resource.typeName}: садка ${m.chargeCount}/${m.chargeCapacity ?? 8}, выполнено ${pct}% (клик — открыть печь)`
                            : `${m.resource.typeName}: деталь ${activePart?.partId ?? ''} (${activePart?.orderId ?? ''}), выполнено ${pct}%`
                          : `${m.resource.typeName}: свободен`
                      }
                      onClick={() => {
                        if (isCharge) {
                          onSelectMachine(m.resource.id);
                        } else if (activePart) {
                          onSelectPart(activePart.partId);
                        } else {
                          onSelectMachine(m.resource.id);
                        }
                      }}
                    />
                  );
                })}
              </div>
            </>
          )}
        </div>
      </div>
    );
  }

  return (
    <div
      style={{
        left: coord.x,
        top: coord.y,
        width: coord.w,
        height: coord.h,
      }}
      className={`absolute flex flex-col bg-[#0D121F]/95 border transition-all ${borderClass} ${
        !isInHighlightedRoute ? 'opacity-40' : 'opacity-100'
      }`}
    >
      {/* Thermal Heatmap Overlay Wash */}
      {showHeatmap && areaSnap.heatIntensity > 0.25 && (
        <div
          className={`absolute inset-0 pointer-events-none ${
            areaSnap.isBottleneck ? 'animate-heat-aura' : ''
          }`}
          style={{
            background: `radial-gradient(circle at 80% 15%, ${heatHex}28, transparent 70%)`,
          }}
        />
      )}

      {/* Area Header */}
      <div className="relative z-10 flex items-center justify-between px-3 py-2 border-b border-slate-800/90 bg-[#101726]">
        <div className="min-w-0">
          <button
            type="button"
            onClick={onOpenArea}
            className="flex items-center gap-1.5 text-left hover:opacity-80 transition-opacity"
            title={`Подробности участка «${area.areaName}»`}
            data-testid="area-header-button"
          >
            <span className="font-mono text-[10px] text-slate-500">0{area.routeStep}</span>
            <h3 className="text-xs font-semibold text-slate-100 truncate">{area.areaName}</h3>
            {areaLevel !== undefined && areaLevel > 1 && (
              <span
                className="text-[10px] font-mono font-semibold text-violet-300 shrink-0"
                title={`Участок улучшен до уровня ${areaLevel}: станков и людей больше`}
              >
                Ур.{areaLevel}
              </span>
            )}
          </button>
          <div className="flex items-center gap-2 mt-0.5 text-[10px] font-mono text-slate-400">
            <span>{area.machineClassLabel ?? 'склад'}</span>
            {area.decidesFitness && <span className="text-cyan-400">· годность</span>}
            {!isWarehouse && (
              <span className="tabular-nums text-slate-300">· загр. {areaSnap.utilizationPct}%</span>
            )}
          </div>
        </div>

        <div className="flex items-center gap-1 shrink-0">
          {areaSnap.isBottleneck && (
            <span className="px-1.5 py-0.5 text-[10px] font-mono uppercase tracking-wider bg-orange-500/20 text-orange-300 border border-orange-500/60 flex items-center gap-1">
              <Flame className="w-3 h-3" /> Узкое
            </span>
          )}
          <button
            type="button"
            onClick={onToggleCompact}
            title="Сжать этот участок"
            className="p-1 text-slate-400 hover:text-cyan-300 hover:bg-slate-800/80 transition-colors"
          >
            <Minimize2 className="w-3.5 h-3.5" />
          </button>
          <button
            type="button"
            onClick={onFocusArea}
            title="Приблизить участок"
            className="p-1 text-slate-400 hover:text-cyan-300 hover:bg-slate-800/80 transition-colors"
          >
            <Crosshair className="w-3.5 h-3.5" />
          </button>
        </div>
      </div>

      {/* Station Body: Machines or Warehouse */}
      <div className="relative z-10 flex-1 p-2.5 flex flex-col gap-2 overflow-hidden">
        {isWarehouse ? (
          <div className="flex flex-col h-full justify-between">
            <div className="grid grid-cols-2 gap-2">
              <div className="border border-sky-500/30 bg-sky-500/10 px-2.5 py-2">
                <div className="text-[10px] font-mono uppercase text-sky-300">На складе ГП</div>
                <div className="text-lg font-mono font-bold tabular-nums text-slate-100">
                  {visibleStock.length}
                  <span className="text-[10px] font-normal text-slate-400 ml-1">дет.</span>
                </div>
                <div className="text-[10px] font-mono text-slate-400">окно отгрузки 360м</div>
              </div>
              <div className="border border-slate-800 bg-[#080B12] px-2.5 py-2">
                <div className="text-[10px] font-mono uppercase text-slate-400">Отгружено</div>
                <div className="text-lg font-mono font-bold tabular-nums text-slate-200">
                  {visiblePickedUp.length}
                  <span className="text-[10px] font-normal text-slate-400 ml-1">дет.</span>
                </div>
                <div className="text-[10px] font-mono text-slate-500">по расчёту +360м</div>
              </div>
            </div>

            <div className="flex-1 mt-1.5 overflow-y-auto space-y-1 pr-0.5">
              {visibleStock.length === 0 && visiblePickedUp.length === 0 ? (
                <div className="h-full flex items-center justify-center text-[11px] font-mono text-slate-500">
                  <PackageCheck className="w-3.5 h-3.5 mr-1.5 opacity-60" /> Ожидание выпуска
                </div>
              ) : (
                [...visibleStock, ...visiblePickedUp.slice(0, 4)].map((p) => {
                  const st = getPartTypeStyle(p.typeId, allTypeIds);
                  const isSel = selectedPartId === p.partId;
                  return (
                    <button
                      key={p.partId}
                      type="button"
                      onClick={() => onSelectPart(p.partId)}
                      className={`w-full flex items-center justify-between px-2 py-1 text-[11px] font-mono border transition-colors ${
                        isSel
                          ? 'border-cyan-400 bg-cyan-500/20 text-white'
                          : 'border-slate-800 bg-[#080B12] text-slate-300 hover:border-sky-400/50'
                      }`}
                    >
                      <span className="flex items-center gap-1.5 truncate">
                        <span
                          className="w-1.5 h-1.5 shrink-0"
                          style={{ backgroundColor: st.accentHex }}
                        />
                        <span className="truncate">{p.partId}</span>
                      </span>
                      <span className="text-[10px] tabular-nums text-sky-300 shrink-0 ml-1">
                        {p.status === 'picked-up'
                          ? 'отгруж.'
                          : `−${p.pickupRemainingMinutes ?? 0}м`}
                      </span>
                    </button>
                  );
                })
              )}
            </div>
          </div>
        ) : (
          <>
            {/* Machines Strip */}
            <div
              className={`grid gap-1.5 ${
                areaSnap.machines.length > 1 ? 'grid-cols-2' : 'grid-cols-1'
              }`}
            >
              {areaSnap.machines.map((m) => (
                <MachineSlotMini
                  key={m.resource.id}
                  machine={m}
                  allTypeIds={allTypeIds}
                  selectedMachineId={selectedMachineId}
                  selectedPartId={selectedPartId}
                  partMatchesFilter={partMatchesFilter}
                  onSelectMachine={onSelectMachine}
                  onSelectPart={onSelectPart}
                />
              ))}
            </div>

            {/* Area Waiting Queue Tray */}
            <div className="flex-1 flex flex-col border-t border-slate-800/80 pt-1.5 min-h-0">
              <div className="flex items-center justify-between text-[10px] font-mono mb-1">
                <span className="text-slate-400 uppercase tracking-wider">
                  Очередь участка:{' '}
                  <strong
                    className={
                      visibleQueue.length > 0 ? 'text-amber-300 tabular-nums' : 'text-slate-500'
                    }
                  >
                    {visibleQueue.length}
                  </strong>
                </span>
                {areaSnap.maxCurrentWait > 0 && (
                  <span className="text-amber-300 tabular-nums">
                    макс. {formatDurationCompact(areaSnap.maxCurrentWait)}
                  </span>
                )}
              </div>

              {visibleQueue.length === 0 ? (
                <div className="flex-1 flex items-center justify-center text-[10px] font-mono text-slate-600 border border-dashed border-slate-800/80">
                  очередь пуста
                </div>
              ) : (
                <div className="flex-1 overflow-y-auto flex flex-wrap content-start gap-1 pr-0.5">
                  {visibleQueue.slice(0, 12).map((part) => {
                    const st = getPartTypeStyle(part.typeId, allTypeIds);
                    const isSel = selectedPartId === part.partId;
                    const highWait = part.currentStepWaitMinutes >= 180;
                    return (
                      <button
                        key={part.partId}
                        type="button"
                        onClick={() => onSelectPart(part.partId)}
                        title={`${part.partId} · ${part.orderId} · ожидание ${part.currentStepWaitMinutes} мин`}
                        className={`px-1.5 py-0.5 text-[10px] font-mono tabular-nums border flex items-center gap-1 transition-colors ${
                          isSel
                            ? 'border-cyan-300 bg-cyan-500/25 text-white'
                            : highWait
                              ? 'border-orange-500/70 bg-orange-500/15 text-orange-200 hover:border-orange-400'
                              : 'border-amber-500/45 bg-amber-500/10 text-amber-200 hover:border-amber-400'
                        }`}
                      >
                        <span
                          className="w-1.5 h-1.5 shrink-0"
                          style={{ backgroundColor: st.accentHex }}
                        />
                        <span>{part.partId.replace(/^offer-|^batch-/, 'п')}</span>
                        <span className="text-[9px] opacity-80">{part.currentStepWaitMinutes}м</span>
                      </button>
                    );
                  })}
                  {visibleQueue.length > 12 && (
                    <span className="px-1.5 py-0.5 text-[10px] font-mono text-amber-300">
                      +{visibleQueue.length - 12}
                    </span>
                  )}
                </div>
              )}
            </div>
          </>
        )}
      </div>
    </div>
  );
};

interface MachineSlotMiniProps {
  machine: MachineSnapshot;
  allTypeIds: string[];
  selectedMachineId: string | null;
  selectedPartId: string | null;
  partMatchesFilter: (p: PartSnapshot) => boolean;
  onSelectMachine: (machineId: string) => void;
  onSelectPart: (partId: string) => void;
}

const MachineSlotMini: React.FC<MachineSlotMiniProps> = ({
  machine,
  allTypeIds,
  selectedMachineId,
  selectedPartId,
  partMatchesFilter,
  onSelectMachine,
  onSelectPart,
}) => {
  const isSelected = selectedMachineId === machine.resource.id;
  const isCharge = machine.resource.machineClass === 'charge';
  const capacity = machine.chargeCapacity ?? 8;
  const activeFiltered = machine.parts.filter(partMatchesFilter);

  return (
    <div
      className={`border p-2 transition-colors ${
        isSelected
          ? 'border-cyan-400 bg-cyan-500/12'
          : machine.busy
            ? isCharge
              ? 'border-orange-500/55 bg-orange-500/10'
              : 'border-cyan-500/45 bg-[#09121F]'
            : 'border-slate-800 bg-[#080B12]'
      }`}
    >
      <div className="flex items-center justify-between gap-1 mb-1">
        <button
          type="button"
          onClick={() => onSelectMachine(machine.resource.id)}
          className="text-[10px] font-mono font-semibold text-slate-200 hover:text-cyan-300 truncate text-left"
          title={`Открыть станок ${machine.resource.id}`}
        >
          {machine.resource.typeName}
        </button>
        <span
          className={`text-[9px] font-mono uppercase shrink-0 ${
            machine.busy ? (isCharge ? 'text-orange-300' : 'text-cyan-300') : 'text-slate-500'
          }`}
        >
          {machine.busy ? (isCharge ? `${machine.chargeCount}/${capacity}` : 'РАБ') : 'СВОБ'}
        </span>
      </div>

      {isCharge ? (
        /* 8-slot Furnace Charge Chamber Visualizer */
        <div className="space-y-1.5">
          <div className="grid grid-cols-8 gap-0.5">
            {Array.from({ length: capacity }).map((_, slotIdx) => {
              const part = activeFiltered[slotIdx];
              const st = part ? getPartTypeStyle(part.typeId, allTypeIds) : null;
              return (
                <button
                  key={slotIdx}
                  type="button"
                  disabled={!part}
                  onClick={() => part && onSelectPart(part.partId)}
                  title={
                    part
                      ? `${part.partId} (${part.orderId}) · цикл 1440м`
                      : `Свободный слот садки ${slotIdx + 1}/${capacity}`
                  }
                  className={`h-4 border transition-colors ${
                    part
                      ? selectedPartId === part.partId
                        ? 'border-white bg-orange-400'
                        : 'border-orange-400/80 hover:border-white'
                      : 'border-slate-800 bg-[#07090F] cursor-default'
                  }`}
                  style={part && st ? { backgroundColor: `${st.accentHex}99` } : undefined}
                />
              );
            })}
          </div>
          <div className="flex items-center gap-1.5">
            <div className="flex-1 h-1 bg-slate-800 overflow-hidden">
              <div
                className="h-full bg-orange-400 transition-all duration-150"
                style={{ width: `${Math.round(machine.activeProgress * 100)}%` }}
              />
            </div>
            <span className="text-[9px] font-mono tabular-nums text-orange-300">
              {machine.busy ? `${Math.round(machine.activeProgress * 100)}%` : '0%'}
            </span>
          </div>
        </div>
      ) : (
        /* Discrete / Personnel single-part machine slot */
        <div className="space-y-1">
          {activeFiltered[0] ? (
            <button
              type="button"
              onClick={() => onSelectPart(activeFiltered[0].partId)}
              className={`w-full flex items-center justify-between text-[10px] font-mono px-1.5 py-0.5 border transition-colors ${
                selectedPartId === activeFiltered[0].partId
                  ? 'border-cyan-300 bg-cyan-500/25 text-white'
                  : 'border-cyan-500/35 bg-cyan-500/10 text-cyan-200 hover:border-cyan-300'
              }`}
            >
              <span className="truncate">{activeFiltered[0].partId}</span>
              <span className="tabular-nums text-[9px] ml-1 shrink-0">
                {Math.round(activeFiltered[0].stepProgress * 100)}%
              </span>
            </button>
          ) : (
            <div className="text-[10px] font-mono text-slate-600 px-1 py-0.5">простой</div>
          )}
          <div className="h-1 bg-slate-800 overflow-hidden">
            <div
              className="h-full bg-cyan-400 transition-all duration-150"
              style={{ width: `${Math.round(machine.activeProgress * 100)}%` }}
            />
          </div>
        </div>
      )}
    </div>
  );
};
