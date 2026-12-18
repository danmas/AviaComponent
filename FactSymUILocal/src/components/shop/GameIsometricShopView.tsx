import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  Coffee,
  Crosshair,
  Flame,
  Images,
  Layers,
  Maximize2,
  MessageCircle,
  Minimize2,
  PackageCheck,
  Sparkles,
  ZoomIn,
  ZoomOut,
} from 'lucide-react';
import type {
  AreaSnapshot,
  MachineSnapshot,
  PartSnapshot,
  ShopSnapshot,
  TimelineIndex,
} from '../../engine/replayEngine';
import type { OfficeOrder } from '../../types/sim';
import { formatDurationCompact } from '../../engine/replayEngine';
import {
  DEFAULT_MACHINE_TIERS,
  getAreaDioramaVisual,
  getAreaHumorQuip,
  type MachineTierPreviewMap,
  MiniaturePartIcon,
} from '../../utils/gameAssets';
import { getHeatColorHex, getPartTypeStyle, formatRubles } from '../../utils/visualTokens';
import { MoneyBags, useOrderIcons } from '../office/OrderPicture';
import { useCursorZoom } from './useCursorZoom';
import { useFlyingParts, FLIGHT_MS } from './useFlightProgress';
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
import { lanesOf, pointOnPolyline, routePolyline } from './routeLanes';

interface GameIsometricShopViewProps {
  index: TimelineIndex;
  snapshot: ShopSnapshot;
  selectedPartId: string | null;
  selectedMachineId: string | null;
  filterOrderId: string;
  filterTypeId: string;
  showHeatmap: boolean;
  previewTiers?: MachineTierPreviewMap;
  onOpenGallery?: () => void;
  onSelectPart: (partId: string) => void;
  onSelectMachine: (machineId: string) => void;
  waitingOrders?: OfficeOrder[];
  stockOrders?: OfficeOrder[];
  partyMode?: boolean;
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

const FLOOR_WIDTH = 1360;
const STAGE_WIDTH = FLOOR_WIDTH + ORDER_LANE * 2;
const STAGE_HEIGHT = 760;

export const GameIsometricShopView: React.FC<GameIsometricShopViewProps> = ({
  index,
  snapshot,
  selectedPartId,
  selectedMachineId,
  filterOrderId,
  filterTypeId,
  showHeatmap,
  previewTiers = DEFAULT_MACHINE_TIERS,
  onOpenGallery,
  onSelectPart,
  onSelectMachine,
  waitingOrders: waitingCards = [],
  stockOrders: stockCards = [],
  partyMode = false,
}) => {
  const [zoom, setZoom] = useState<number>(1);
  const [pan, setPan] = useState<{ x: number; y: number }>({ x: 0, y: 0 });
  const [isDragging, setIsDragging] = useState(false);
  const [focusedAreaId, setFocusedAreaId] = useState<string | null>(null);
  const [highlightedTypeId, setHighlightedTypeId] = useState<string | null>(null);
  const [compactAreas, setCompactAreas] = useState<Set<string>>(() => new Set());
  const [showHumor, setShowHumor] = useState<boolean>(true);
  const dragStartRef = useRef<{ x: number; y: number; panX: number; panY: number } | null>(null);
  const viewportRef = useRef<HTMLDivElement | null>(null);
  useCursorZoom(viewportRef, zoom, pan, setZoom, setPan, 0.25, 2.4);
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

  const areaCoords = useMemo(() => {
    const map = new Map<string, AreaCoord>();
    const count = sortedAreas.length;
    const topCount = Math.min(4, Math.ceil(count / 2));
    const slotW = 296;
    const slotH = 304;
    const compactW = 252;
    const compactH = 148;
    const gapX = 64;
    const row1BaseY = allCompact ? 82 : 46;
    const row2BaseY = allCompact ? 320 : 418;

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
        const totalBottomW = bottomCount * slotW + (bottomCount - 1) * gapX;
        const startX = (FLOOR_WIDTH - totalBottomW) / 2 + ORDER_LANE;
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

  const stageHeight = allCompact ? 540 : STAGE_HEIGHT;

  const partMatchesFilter = (part: PartSnapshot) => {
    if (filterOrderId !== 'all' && part.orderId !== filterOrderId) return false;
    if (filterTypeId !== 'all' && part.typeId !== filterTypeId) return false;
    return true;
  };

  const selectedPart = selectedPartId ? snapshot.partsById.get(selectedPartId) ?? null : null;

  const routes = useMemo(() => {
    const all = liveRoutes(snapshot.parts);
    if (!partyMode) return all;
    const orderIds = new Set(waitingCards.map((order) => order.id));
    return all.filter((route) => route.orderIds.some((id) => orderIds.has(id)));
  }, [snapshot.parts, partyMode, waitingCards]);
  const waiting = useMemo(() => waitingOrders(snapshot.parts), [snapshot.parts]);

  /**
   * Где детали каждого заказа стоят сейчас — по деталям, а не по догадке.
   * Карточки висели отдельной стопкой поверх схемы и не были к ней привязаны.
   */
  const orderLocations = useMemo(
    () => locateOrders(snapshot.parts, (areaId) => index.areasById.get(areaId)?.routeStep ?? 0),
    [snapshot.parts, index.areasById],
  );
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

  const routeEdges = useMemo(() => {
    const edgeMap = new Map<
      string,
      {
        key: string;
        fromAreaId: string;
        toAreaId: string;
        typeIds: string[];
        isBypass: boolean;
      }
    >();

    for (const pt of index.dataset.partTypes) {
      if (!activeTypeIds.has(pt.id)) continue;
      for (let i = 0; i < pt.route.length - 1; i++) {
        const fromId = pt.route[i].areaId;
        const toId = pt.route[i + 1].areaId;
        const fromStep = index.areasById.get(fromId)?.routeStep ?? i;
        const toStep = index.areasById.get(toId)?.routeStep ?? i + 1;
        const isBypass = toStep - fromStep > 1;
        const key = `${fromId}__${toId}`;
        const existing = edgeMap.get(key);
        if (existing) {
          if (!existing.typeIds.includes(pt.id)) existing.typeIds.push(pt.id);
        } else {
          edgeMap.set(key, {
            key,
            fromAreaId: fromId,
            toAreaId: toId,
            typeIds: [pt.id],
            isBypass,
          });
        }
      }
    }
    return Array.from(edgeMap.values());
  }, [index, activeTypeIds]);

  const { flying, progress: flightOf } = useFlyingParts(snapshot.parts);
  const [crossing, setCrossing] = useState<Array<{ order: OfficeOrder; startedAt: number }>>([]);
  const seenStock = useRef<Set<string>>(new Set());
  const primedStock = useRef(false);

  useEffect(() => {
    const ids = new Set(stockCards.map((order) => order.id));
    if (!primedStock.current) {
      seenStock.current = ids;
      primedStock.current = true;
      return;
    }
    const now = Date.now();
    const fresh = stockCards.filter((order) => !seenStock.current.has(order.id));
    if (fresh.length > 0) {
      setCrossing((prev) => [
        ...prev,
        ...fresh.map((order) => ({ order, startedAt: now })),
      ]);
    }
    seenStock.current = ids;
  }, [stockCards]);

  useEffect(() => {
    if (crossing.length === 0) return;
    const timer = window.setInterval(() => {
      const now = Date.now();
      setCrossing((prev) => prev.filter((row) => now - row.startedAt < FLIGHT_MS));
    }, 200);
    return () => window.clearInterval(timer);
  }, [crossing.length]);

  const handlePointerDown: React.PointerEventHandler<HTMLDivElement> = (e) => {
    if ((e.target as HTMLElement).closest('button')) return;
    setIsDragging(true);
    dragStartRef.current = { x: e.clientX, y: e.clientY, panX: pan.x, panY: pan.y };
  };

  const handlePointerMove: React.PointerEventHandler<HTMLDivElement> = (e) => {
    if (!isDragging || !dragStartRef.current) return;
    const dx = e.clientX - dragStartRef.current.x;
    const dy = e.clientY - dragStartRef.current.y;
    setPan({ x: dragStartRef.current.panX + dx, y: dragStartRef.current.panY + dy });
  };

  const handlePointerUp = () => {
    setIsDragging(false);
    dragStartRef.current = null;
  };

  const focusArea = (areaId: string, targetZoom = 1.5) => {
    const coord = areaCoords.get(areaId);
    const vp = viewportRef.current;
    if (!coord || !vp) return;
    const rect = vp.getBoundingClientRect();
    setZoom(targetZoom);
    setPan({
      x: rect.width / 2 - coord.cx * targetZoom,
      y: rect.height / 2 - coord.cy * targetZoom,
    });
    setFocusedAreaId(areaId);
  };

  const resetViewport = () => {
    setZoom(1);
    setPan({ x: 0, y: 0 });
    setFocusedAreaId(null);
  };

  const computeEdgeGeometry = (fromId: string, toId: string, isBypass: boolean, lane = 0) => {
    const from = areaCoords.get(fromId);
    const to = areaCoords.get(toId);
    if (!from || !to) return null;
    const offset = lane * 10;

    const corridorY = (from.row === 0 && to.row === 0)
      ? Math.min(from.y, to.y) - 18 - offset
      : (from.row === 1 && to.row === 1)
        ? Math.max(from.y + from.h, to.y + to.h) + 16 + offset
        : Math.max(from.y + from.h, to.y + to.h) / 2 + 8 + offset;

    const x1 = from.cx;
    const y1 = from.row === 0 ? from.y : from.y + from.h;
    const x2 = to.cx;
    const y2 = to.row === 0 ? to.y : to.y + to.h;
    return {
      d: `M ${x1} ${y1} L ${x1} ${corridorY} L ${x2} ${corridorY} L ${x2} ${y2}`,
      x1, y1, cx: (x1 + x2) / 2, cy: corridorY, x2, y2,
    };
  };

  return (
    <div className="border border-amber-500/30 bg-[#1A1715] game-diorama-stage flex flex-col overflow-hidden shadow-2xl">
      {/* Warm Isometric Game HUD Toolbar */}
      <div className="flex flex-wrap items-center justify-between gap-2 px-3.5 py-2.5 border-b border-amber-500/25 bg-[#221D19]">
        {/* Left: Zoom & Quick Diorama Focus */}
        <div className="flex flex-wrap items-center gap-1.5">
          <span className="inline-flex items-center gap-1.5 px-2 py-1 text-[11px] font-semibold bg-amber-500/20 border border-amber-400/50 text-amber-200 mr-1">
            <Sparkles className="w-3.5 h-3.5 text-amber-300" />
            Живой макет цеха
          </span>

          <button
            type="button"
            onClick={resetViewport}
            className={`px-2 py-1 text-xs font-mono border transition-colors ${
              zoom === 1 && !focusedAreaId
                ? 'border-amber-400 bg-amber-500/25 text-amber-100'
                : 'border-amber-900/60 bg-[#181411] text-amber-200/70 hover:text-amber-100'
            }`}
          >
            Весь завод
          </button>
          <button
            type="button"
            onClick={() => focusArea(focusedAreaId ?? 'area-heat', 1.55)}
            className={`px-2 py-1 text-xs font-mono border transition-colors ${
              zoom >= 1.4 && zoom < 1.9
                ? 'border-amber-400 bg-amber-500/25 text-amber-100'
                : 'border-amber-900/60 bg-[#181411] text-amber-200/70 hover:text-amber-100'
            }`}
          >
            Крупно участок
          </button>
          <button
            type="button"
            onClick={() => focusArea(focusedAreaId ?? 'area-cnc-turn', 2.05)}
            className={`px-2 py-1 text-xs font-mono border transition-colors ${
              zoom >= 1.9
                ? 'border-amber-400 bg-amber-500/25 text-amber-100'
                : 'border-amber-900/60 bg-[#181411] text-amber-200/70 hover:text-amber-100'
            }`}
          >
            Станок вблизи
          </button>

          <div className="flex items-center border border-amber-900/60 bg-[#181411] ml-0.5">
            <button
              type="button"
              onClick={() => setZoom((z) => Math.max(0.25, Number((z - 0.2).toFixed(2))))}
              className="p-1 text-amber-200/80 hover:text-amber-100"
              title="Отдалить"
            >
              <ZoomOut className="w-3.5 h-3.5" />
            </button>
            <span className="px-1.5 text-[11px] font-mono tabular-nums text-amber-200">
              {Math.round(zoom * 100)}%
            </span>
            <button
              type="button"
              onClick={() => setZoom((z) => Math.min(2.4, Number((z + 0.2).toFixed(2))))}
              className="p-1 text-amber-200/80 hover:text-amber-100"
              title="Приблизить"
            >
              <ZoomIn className="w-3.5 h-3.5" />
            </button>
          </div>

          {/* Whole-shop Compact vs Detailed Diorama Toggle */}
          <div className="flex items-center border border-amber-900/60 bg-[#181411] ml-0.5">
            <button
              type="button"
              onClick={() => setWholeShopCompact(false)}
              className={`px-2 py-1 text-[11px] font-mono flex items-center gap-1 transition-colors ${
                allDetailed
                  ? 'bg-amber-500/25 text-amber-100'
                  : 'text-amber-200/70 hover:text-amber-100'
              }`}
              title="Полные миниатюры участков"
            >
              <Layers className="w-3 h-3" />
              Подробно
            </button>
            <button
              type="button"
              onClick={() => setWholeShopCompact(true)}
              className={`px-2 py-1 text-[11px] font-mono border-l border-amber-900/60 flex items-center gap-1 transition-colors ${
                allCompact
                  ? 'bg-amber-500/25 text-amber-100'
                  : 'text-amber-200/70 hover:text-amber-100'
              }`}
              title="Сжать весь цех: занятость + прогресс-кольцо + входная очередь"
            >
              <Minimize2 className="w-3 h-3" />
              Сжато
            </button>
          </div>

          {/* Humor Speech Bubbles Toggle */}
          <button
            type="button"
            onClick={() => setShowHumor((v) => !v)}
            className={`px-2 py-1 text-[11px] font-mono border flex items-center gap-1 transition-colors cursor-pointer ${
              showHumor
                ? 'border-amber-400/70 bg-amber-500/20 text-amber-100'
                : 'border-amber-900/60 bg-[#181411] text-amber-200/60 hover:text-amber-100'
            }`}
            title="Включить или скрыть живые юмористические реплики участков"
          >
            <MessageCircle className="w-3 h-3" />
            Реплики
          </button>

          {/* Machine Tier Showcase Gallery Button */}
          {onOpenGallery && (
            <button
              type="button"
              onClick={onOpenGallery}
              className="px-2.5 py-1 text-[11px] font-mono font-semibold border border-amber-400 bg-amber-400/20 text-amber-100 hover:bg-amber-400 hover:text-[#1A1510] flex items-center gap-1.5 transition-colors cursor-pointer whitespace-nowrap"
              title="Посмотреть все уровни станков (1–5) и примерить их в цеху"
            >
              <Images className="w-3.5 h-3.5" />
              Галерея станков (Ур. 1–5)
            </button>
          )}
        </div>

        {/* Right: Miniature Part Route Highlighters */}
        <div className="flex flex-wrap items-center gap-1.5">
          <span className="text-[11px] font-mono text-amber-200/70">Детали и обходы:</span>
          {index.dataset.partTypes.map((pt) => {
            const st = getPartTypeStyle(pt.id, allTypeIds);
            const active = highlightedTypeId === pt.id;
            return (
              <button
                key={pt.id}
                type="button"
                onClick={() => setHighlightedTypeId((cur) => (cur === pt.id ? null : pt.id))}
                className={`px-2 py-0.5 text-[11px] font-mono border flex items-center gap-1.5 transition-all ${
                  active
                    ? 'border-amber-300 bg-amber-500/25 text-amber-50 shadow-sm'
                    : 'border-amber-900/60 bg-[#181411] text-amber-200/80 hover:border-amber-500/60'
                }`}
              >
                <MiniaturePartIcon typeId={pt.id} color={st.accentHex} size={15} />
                <span>{pt.name}</span>
              </button>
            );
          })}
        </div>
      </div>
      {(waiting.length > 0 || routes.length > 0) && (
        <div className="flex flex-wrap items-center gap-2 px-3.5 py-1.5 border-b border-amber-500/20 bg-[#1A1715]">
          {waiting.length > 0 && (
            /*
              Не «Ждут старта»: эти заказы уже в цехе, у них просто ни одна
              деталь ещё не в обработке — все стоят в очередях участков.
            */
            <span className="text-[11px] font-mono text-amber-200/80">Все детали в очередях:</span>
          )}
          {waiting.map((order) => {
            const color = getPartTypeStyle(order.typeId, allTypeIds).accentHex;
            return (
              <span
                key={order.orderId}
                className="inline-flex items-center gap-1.5 px-2 py-0.5 rounded border text-[11px] font-mono"
                style={{ borderColor: color, color }}
                title={`${order.typeName}, ${order.pieces} шт, обработка ещё не началась`}
              >
                <span className="w-2 h-2 rounded-full" style={{ background: color }} />
                {order.orderId} · {order.pieces} шт
              </span>
            );
          })}
          {routes.length > 0 && (
            <span className="text-[11px] font-mono text-amber-200/50 ml-1">Маршруты:</span>
          )}
          {routes.map((route) => {
            const color = getPartTypeStyle(route.typeId, allTypeIds).accentHex;
            const partType = index.dataset.partTypes.find((pt) => pt.id === route.typeId);
            const path = (partType?.route ?? [])
              .map((step) => index.areasById.get(step.areaId)?.areaName ?? step.areaId)
              .join(' → ');
            return (
              <span key={route.typeId} className="inline-flex items-center gap-1 text-[11px] font-mono text-amber-100">
                <span className="w-4 h-1 rounded" style={{ background: color }} />
                <span className="font-bold">{route.typeId}</span>
                <span className="text-amber-200/70">{path}</span>
              </span>
            );
          })}
        </div>
      )}

      {/* Interactive Warm Isometric Workshop Board */}
      <div
        ref={viewportRef}
        onPointerDown={handlePointerDown}
        onPointerMove={handlePointerMove}
        onPointerUp={handlePointerUp}
        onPointerLeave={handlePointerUp}
        className={`relative w-full ${
          allCompact ? 'h-[540px]' : 'h-[720px]'
        } overflow-hidden overscroll-contain game-workshop-floor select-none ${
          isDragging ? 'cursor-grabbing' : 'cursor-grab'
        }`}
      >
        {crossing.map((row) => {
          const t = Math.min(1, (Date.now() - row.startedAt) / FLIGHT_MS);
          return (
            <div
              key={`cross-${row.order.id}`}
              className="absolute z-50 pointer-events-none w-[140px] rounded-lg border border-sky-400/70 bg-[#12161C]/95 px-2 py-1 shadow-lg"
              style={{ left: `calc(${t * 100}% - 70px)`, top: 4 }}
            >
              <div className="text-[11px] font-mono text-sky-100">{row.order.id} → склад</div>
            </div>
          );
        })}
        <div
          style={{
            width: STAGE_WIDTH,
            height: stageHeight,
            transform: `translate(${pan.x}px, ${pan.y}px) scale(${zoom})`,
            transformOrigin: '0 0',
          }}
          className="relative"
        >
          {/* Дорожки: от края участка к краю следующего, в проходе, не шиной сверху. */}
          <svg
            width={STAGE_WIDTH}
            height={stageHeight}
            viewBox={`0 0 ${STAGE_WIDTH} ${stageHeight}`}
            className="absolute inset-0 pointer-events-none"
            style={{ zIndex: 4 }}
          >
            {routeEdges.map((edge) => {
              const from = areaCoords.get(edge.fromAreaId);
              const to = areaCoords.get(edge.toAreaId);
              if (!from || !to) return null;
              const lanes = lanesOf(edge.typeIds);
              return lanes.map((lane, index) => {
                const color = lane.overflow ? '#8b7355' : getPartTypeStyle(lane.typeId, allTypeIds).accentHex;
                const shift = (index - (lanes.length - 1) / 2) * 8;
                const points = routePolyline(from, to, shift);
                const d = `M ${points.map((p) => `${p.x} ${p.y}`).join(' L ')}`;
                const mid = points[Math.floor(points.length / 2)]!;
                return (
                  <g key={`${edge.key}-${lane.typeId}`}>
                    <path d={d} fill="none" stroke={color} strokeWidth={5} strokeLinecap="round" strokeLinejoin="round" />
                    <path d={d} fill="none" stroke="#1A1715" strokeWidth={1.5} strokeDasharray="6 7" strokeLinecap="round" />
                    <text x={mid.x} y={mid.y - 8} textAnchor="middle" fill={color} fontSize="10" fontWeight="700" fontFamily="JetBrains Mono, monospace">
                      {lane.overflow ? `и ещё ${lane.rest}` : lane.typeId}
                    </text>
                  </g>
                );
              });
            })}
          </svg>

          {/* Animated Miniature Workshop Carts Carrying Parts in Transit */}
          {flying.map((part) => {
            const from = areaCoords.get(part.fromAreaId);
            const to = areaCoords.get(part.toAreaId);
            if (!from || !to) return null;
            const point = pointOnPolyline(routePolyline(from, to), flightOf(part.partId));
            const st = getPartTypeStyle(part.typeId, allTypeIds);

            return (
              <button
                key={`cart-${part.partId}`}
                type="button"
                onClick={(e) => {
                  e.stopPropagation();
                  onSelectPart(part.partId);
                }}
                style={{ left: point.x - 18, top: point.y - 14 }}
                className="absolute z-30 animate-cart-bob flex items-center gap-1.5 px-2.5 py-1.5 rounded-md border-2 border-amber-300 bg-[#26201B] shadow-[0_6px_18px_rgba(251,191,36,0.55)] hover:scale-110 transition-transform"
                title={`Тележка везёт ${part.partId} (${part.typeName})`}
              >
                <MiniaturePartIcon typeId={part.typeId} color={st.accentHex} size={20} />
                <span className="text-[10px] font-mono font-bold text-amber-100">
                  {part.partId.split('-').slice(-1)[0]}
                </span>
              </button>
            );
          })}

          {/* 7 Warm Isometric Miniature Diorama Stations */}
          {sortedAreas.map((aSnap) => {
            const coord = areaCoords.get(aSnap.area.areaId);
            if (!coord) return null;
            const visual = getAreaDioramaVisual(
              aSnap.area.areaId,
              aSnap.area.areaName,
              previewTiers
            );
            const quip = getAreaHumorQuip(aSnap, snapshot.minute);
            const isCompact = compactAreas.has(aSnap.area.areaId);
            const isWarehouse = aSnap.area.role === 'warehouse';
            const isFurnace = aSnap.area.areaId === 'area-heat';

            const filteredQueue = aSnap.queuedParts.filter(partMatchesFilter);
            const filteredProcessing = aSnap.processingParts.filter(partMatchesFilter);
            const filteredStored = aSnap.stockParts.filter(partMatchesFilter);

            /*
              Заказы, чьи детали стоят на этом участке: карточка заказа перестаёт
              висеть «вообще на схеме» и появляется там, где её видно.
            */
            const ordersHere = waitingCards
              .filter((order) => locationOf(orderLocations, order.id).areaIds.includes(aSnap.area.areaId))
              .map((order) => ({ id: order.id, info: orderStage(order.phase) }));

            const isPartOnRoute =
              selectedPart !== null &&
              selectedPart.lifecycle.steps.some((s) => s.areaId === aSnap.area.areaId);
            const isSelectedCurrentArea = selectedPart?.areaId === aSnap.area.areaId;
            const isActiveBusy = isWarehouse
              ? filteredStored.length > 0
              : aSnap.processingParts.length > 0;

            const heatHex = getHeatColorHex(aSnap.heatIntensity);
            const onLiveRoute = routeEdges.some(
              (edge) => edge.fromAreaId === aSnap.area.areaId || edge.toAreaId === aSnap.area.areaId,
            );
            const routeColor = onLiveRoute
              ? getPartTypeStyle(
                  routeEdges.find(
                    (edge) => edge.fromAreaId === aSnap.area.areaId || edge.toAreaId === aSnap.area.areaId,
                  )!.typeIds[0]!,
                  allTypeIds,
                ).accentHex
              : null;
            const borderColor = isSelectedCurrentArea
              ? '#fbbf24'
              : routeColor
                ? routeColor
                : showHeatmap && aSnap.heatIntensity >= 0.45
                  ? heatHex
                  : isPartOnRoute
                    ? 'rgba(251, 191, 36, 0.7)'
                    : 'rgba(180, 138, 88, 0.34)';

            if (isCompact) {
              return (
                <GameCompactDioramaCard
                  key={aSnap.area.areaId}
                  aSnap={aSnap}
                  coord={coord}
                  visual={visual}
                  borderColor={borderColor}
                  isWarehouse={isWarehouse}
                  isActiveBusy={isActiveBusy}
                  filteredQueue={filteredQueue}
                  filteredProcessing={filteredProcessing}
                  filteredStored={filteredStored}
                  allTypeIds={allTypeIds}
                  selectedPartId={selectedPartId}
                  onExpand={() => toggleAreaCompact(aSnap.area.areaId)}
                  onFocus={() => focusArea(aSnap.area.areaId, 1.55)}
                  onSelectPart={onSelectPart}
                  onSelectMachine={onSelectMachine}
                />
              );
            }

            return (
              <div
                key={aSnap.area.areaId}
                style={{
                  left: coord.x,
                  top: coord.y,
                  width: coord.w,
                  height: coord.h,
                  borderColor,
                  boxShadow:
                    showHeatmap && aSnap.heatIntensity >= 0.55
                      ? `0 0 24px ${heatHex}45, 0 10px 24px rgba(0,0,0,0.55)`
                      : isSelectedCurrentArea
                        ? '0 0 22px rgba(251, 191, 36, 0.35), 0 10px 24px rgba(0,0,0,0.55)'
                        : '0 10px 24px rgba(0,0,0,0.48)',
                }}
                className="absolute z-10 rounded-xl border-2 bg-[#1A1715] flex flex-col overflow-visible transition-all duration-200"
              >
                {/*
                  Заказы, чьи детали стоят здесь. Метка крепится к карточке
                  участка, а не висит отдельной стопкой: видно, к какому участку
                  относится заказ. Пусто — метки нет, место не занимаем.
                */}
                {ordersHere.length > 0 && (
                  <div
                    className="absolute -top-12 left-1 right-1 z-30 flex flex-wrap items-center gap-1 pointer-events-none"
                    data-orders-at-area={aSnap.area.areaId}
                  >
                    {ordersHere.map(({ id, info }) => (
                      <span
                        key={id}
                        className={`px-1 py-px rounded border text-[9px] font-mono ${
                          info.tone === 'emerald'
                            ? 'border-emerald-500/70 bg-[#12211D]/95 text-emerald-300'
                            : info.tone === 'amber'
                              ? 'border-amber-500/70 bg-[#241C12]/95 text-amber-300'
                              : 'border-slate-600 bg-[#15120F]/95 text-slate-300'
                        }`}
                        title={`${id}: ${info.label} на этом участке`}
                      >
                        {id} · {info.label}
                      </span>
                    ))}
                  </div>
                )}
                {/* Floating Humorous Factory Speech Bubble */}
                {showHumor && (
                  <div
                    className={`absolute -top-7 left-3 right-3 z-20 px-2.5 py-1 rounded-lg border text-[10px] leading-tight truncate shadow-md pointer-events-none ${
                      quip.mood === 'jam'
                        ? 'bg-[#361D15] border-orange-400/70 text-orange-100'
                        : quip.mood === 'hot'
                          ? 'bg-[#382112] border-amber-400/70 text-amber-100'
                          : quip.mood === 'busy'
                            ? 'bg-[#1D2B2A] border-cyan-400/50 text-cyan-100'
                            : 'bg-[#26211C] border-amber-700/50 text-amber-200/85'
                    }`}
                    title={quip.text}
                  >
                    💬 {quip.text}
                  </div>
                )}

                {/* Warm Plinth Header Bar */}
                <div className="flex items-center justify-between gap-1.5 px-2.5 py-1.5 border-b border-amber-900/40 bg-[#231D18] rounded-t-[10px]">
                  <div className="min-w-0 flex items-center gap-1.5">
                    <span
                      className={`w-2 h-2 rounded-full shrink-0 ${
                        isActiveBusy
                          ? isFurnace
                            ? 'bg-orange-400 animate-pulse'
                            : 'bg-emerald-400 animate-pulse'
                          : 'bg-amber-800'
                      }`}
                    />
                    <span className="text-xs font-bold text-amber-50 truncate">
                      {aSnap.area.areaName}
                    </span>
                  </div>

                  <div className="flex items-center gap-1 shrink-0">
                    {aSnap.queuedParts.length > 0 && (
                      <span
                        className={`px-1.5 py-0.5 rounded text-[10px] font-mono font-bold tabular-nums ${
                          aSnap.queuedParts.length >= 4
                            ? 'bg-orange-500/30 text-orange-200 border border-orange-400/60'
                            : 'bg-amber-500/20 text-amber-200 border border-amber-500/40'
                        }`}
                      >
                        Оч:{aSnap.queuedParts.length}
                      </span>
                    )}
                    <button
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation();
                        toggleAreaCompact(aSnap.area.areaId);
                      }}
                      className="p-0.5 text-amber-300/70 hover:text-amber-100"
                      title="Сжать участок"
                    >
                      <Minimize2 className="w-3 h-3" />
                    </button>
                    <button
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation();
                        focusArea(aSnap.area.areaId, 1.65);
                      }}
                      className="p-0.5 text-amber-300/70 hover:text-amber-100"
                      title="Приблизить этот участок"
                    >
                      <Crosshair className="w-3 h-3" />
                    </button>
                  </div>
                </div>

                {/* Isometric Miniature Clay Diorama Visual Stage */}
                <div className="relative h-[138px] w-full bg-[#1A1715] overflow-hidden shrink-0">
                  <img
                    src={visual.image}
                    alt={aSnap.area.areaName}
                    style={{ objectPosition: visual.objectPosition }}
                    className={`w-full h-full object-cover transition-transform duration-500 ${
                      isActiveBusy ? 'scale-[1.03]' : 'scale-100 opacity-90'
                    }`}
                    draggable={false}
                  />

                  {/* Soft studio vignette blending into warm card frame */}
                  <div className="absolute inset-0 bg-gradient-to-t from-[#1A1715] via-transparent to-[#1A1715]/30 pointer-events-none" />

                  {/* Furnace Live Fire Flicker Glow */}
                  {isFurnace && isActiveBusy && (
                    <div
                      className="absolute inset-0 pointer-events-none animate-furnace-flicker"
                      style={{
                        background:
                          'radial-gradient(circle at 52% 62%, rgba(251, 146, 60, 0.42), transparent 58%)',
                      }}
                    />
                  )}

                  {/* Cozy Idle Tea-Break Badge */}
                  {!isActiveBusy && aSnap.queuedParts.length === 0 && (
                    <div className="absolute top-2 right-2 animate-iso-float px-2 py-0.5 rounded-full bg-[#1A1715]/85 border border-amber-700/50 text-[10px] font-mono text-amber-200/85 flex items-center gap-1">
                      <Coffee className="w-3 h-3 text-amber-300" />
                      <span>Свободен</span>
                    </div>
                  )}

                  {/* Active Operation Overlay Badges on the Miniature */}
                  {isActiveBusy && !isWarehouse && (
                    <div className="absolute top-2 right-2 px-2 py-0.5 rounded-full bg-[#1A1715]/90 border border-emerald-400/60 text-[10px] font-mono font-bold text-emerald-200 flex items-center gap-1 shadow">
                      {isFurnace ? (
                        <>
                          <Flame className="w-3 h-3 text-orange-400 animate-pulse" />
                          <span>Жарит {aSnap.processingParts.length} шт.</span>
                        </>
                      ) : (
                        <>
                          <span className="w-1.5 h-1.5 rounded-full bg-emerald-400 animate-ping" />
                          <span>В деле: {aSnap.processingParts.length}</span>
                        </>
                      )}
                    </div>
                  )}

                  {/* Nickname Wooden Plaque (bottom-left of diorama image) */}
                  <div className="absolute bottom-1.5 left-2 px-1.5 py-0.5 rounded bg-[#1A1715]/85 border border-amber-700/40 text-[10px] font-mono text-amber-200/90">
                    {visual.nickName}
                  </div>

                  {/* Warehouse Ready Crates Counter */}
                  {isWarehouse && (
                    <div className="absolute bottom-1.5 right-2 px-2 py-0.5 rounded bg-[#152822]/90 border border-emerald-400/50 text-[10px] font-mono text-emerald-200 flex items-center gap-1">
                      <PackageCheck className="w-3 h-3" />
                      <span>{aSnap.stockParts.length} на складе</span>
                    </div>
                  )}
                </div>

                {/* Interactive Live Machine Dials & Entrance Pallet Dock */}
                <div className="flex-1 px-2.5 py-2 flex flex-col justify-between gap-1.5 bg-[#1D1916] rounded-b-[10px]">
                  {isWarehouse ? (
                    <div className="space-y-1">
                      <div className="flex items-center justify-between text-[10px] font-mono text-amber-200/75">
                        <span>Ящики к отгрузке (+360м):</span>
                        <span className="text-emerald-300 font-bold tabular-nums">
                          {filteredStored.length} шт.
                        </span>
                      </div>
                      <div className="flex flex-wrap gap-1 max-h-[68px] overflow-y-auto">
                        {filteredStored.length === 0 ? (
                          <span className="text-[10px] font-mono text-amber-200/45 italic">
                            Полки пока пусты…
                          </span>
                        ) : (
                          filteredStored.slice(0, 10).map((part) => {
                            const st = getPartTypeStyle(part.typeId, allTypeIds);
                            return (
                              <button
                                key={part.partId}
                                type="button"
                                onClick={(e) => {
                                  e.stopPropagation();
                                  onSelectPart(part.partId);
                                }}
                                className={`px-1.5 py-0.5 rounded border text-[10px] font-mono flex items-center gap-1 transition-colors ${
                                  selectedPartId === part.partId
                                    ? 'border-amber-300 bg-amber-500/25 text-white'
                                    : 'border-emerald-500/35 bg-[#15221D] text-emerald-200 hover:border-emerald-300'
                                }`}
                              >
                                <MiniaturePartIcon
                                  typeId={part.typeId}
                                  color={st.accentHex}
                                  size={12}
                                />
                                <span>{part.partId.split('-').slice(-1)[0]}</span>
                                <span className="text-[9px] text-emerald-300/80 tabular-nums">
                                  {part.pickupRemainingMinutes ?? 0}м
                                </span>
                              </button>
                            );
                          })
                        )}
                      </div>
                    </div>
                  ) : (
                    <>
                      {/* Machines Row with Live Progress Rings or 8-Slot Furnace Rack */}
                      <div className="flex items-center gap-1.5 overflow-x-auto pb-0.5">
                        {aSnap.machines.map((mSnap) => (
                          <GameMachineDial
                            key={mSnap.resource.id}
                            machine={mSnap}
                            isSelected={selectedMachineId === mSnap.resource.id}
                            selectedPartId={selectedPartId}
                            allTypeIds={allTypeIds}
                            onSelectMachine={() => onSelectMachine(mSnap.resource.id)}
                            onSelectPart={onSelectPart}
                          />
                        ))}
                      </div>

                      {/* Entrance Wooden Pallet Queue Stack */}
                      <div className="flex items-center justify-between gap-1.5 pt-1 border-t border-amber-900/35">
                        <div className="flex items-center gap-1 text-[10px] font-mono text-amber-200/75 shrink-0">
                          <span className="px-1 py-0.5 rounded bg-[#2B2219] border border-amber-700/40 text-amber-200 font-semibold">
                            Поддон ({filteredQueue.length})
                          </span>
                        </div>
                        <div className="flex items-center gap-1 overflow-x-auto">
                          {filteredQueue.length === 0 ? (
                            <span className="text-[10px] font-mono text-amber-200/40">
                              вход чист
                            </span>
                          ) : (
                            <>
                              {filteredQueue.slice(0, 6).map((part) => {
                                const st = getPartTypeStyle(part.typeId, allTypeIds);
                                return (
                                  <button
                                    key={part.partId}
                                    type="button"
                                    onClick={(e) => {
                                      e.stopPropagation();
                                      onSelectPart(part.partId);
                                    }}
                                    title={`${part.partId} (${part.orderId}) — ждёт ${formatDurationCompact(part.currentStepWaitMinutes)}`}
                                    className={`px-1 py-0.5 rounded border flex items-center gap-0.5 text-[9px] font-mono shrink-0 transition-transform hover:scale-105 ${
                                      selectedPartId === part.partId
                                        ? 'border-amber-300 bg-amber-500/30 text-white'
                                        : part.currentStepWaitMinutes >= 180
                                          ? 'border-orange-400/70 bg-orange-500/20 text-orange-100'
                                          : 'border-amber-700/50 bg-[#272019] text-amber-100'
                                    }`}
                                  >
                                    <MiniaturePartIcon
                                      typeId={part.typeId}
                                      color={st.accentHex}
                                      size={11}
                                    />
                                    <span>{part.partId.split('-').slice(-1)[0]}</span>
                                  </button>
                                );
                              })}
                              {filteredQueue.length > 6 && (
                                <span className="text-[9px] font-mono text-amber-300 font-bold shrink-0">
                                  +{filteredQueue.length - 6}
                                </span>
                              )}
                            </>
                          )}
                        </div>
                      </div>
                    </>
                  )}
                </div>
              </div>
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
                  className={`w-full rounded-lg border-2 ${border} bg-[#15120F]/95 p-2 shadow-lg`}
                  title={
                    frame === 'material' && order.launchBlocked
                      ? `${order.id}: ${order.launchBlocked}`
                      : `${order.id}: ${caption}, на складе ${fill.stocked} из ${fill.total}`
                  }
                >
                  <div className="flex items-center justify-between text-[11px] font-mono">
                    <span className="font-bold text-amber-100 uppercase">{order.termLabel}</span>
                    <span className="text-amber-200/60">{order.id}</span>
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
                    <div className="flex justify-between text-[9px] font-mono text-amber-200/70">
                      <span>на складе</span>
                      <span>
                        {fill.stocked}/{fill.total}
                      </span>
                    </div>
                    <div className="mt-0.5 h-1.5 rounded bg-[#2A241C]">
                      <div className="h-full rounded bg-sky-400" style={{ width: `${fillPct}%` }} />
                    </div>
                  </div>
                </div>
              );
            })}
            </div>
          ))}
        </div>

        {/* Bottom-Left Floating Interactive Guide Hint */}
        <div className="absolute bottom-3 left-3 px-2.5 py-1 rounded-md bg-[#1A1715]/90 border border-amber-700/40 text-[11px] font-mono text-amber-200/80 pointer-events-none">
          Тяните мышью макет · Клик по детали = паспорт маршрута · Клик по станку = детализация
        </div>
      </div>
    </div>
  );
};

/* --------------------------------------------------------------------------
   Sub-component: Circular Miniature Machine Dial / 8-Slot Furnace Rack
   -------------------------------------------------------------------------- */
const GameMachineDial: React.FC<{
  machine: MachineSnapshot;
  isSelected: boolean;
  selectedPartId: string | null;
  allTypeIds: string[];
  onSelectMachine: () => void;
  onSelectPart: (partId: string) => void;
}> = ({ machine, isSelected, selectedPartId, allTypeIds, onSelectMachine, onSelectPart }) => {
  const isCharge = machine.resource.machineClass === 'charge';
  const chargeCap = machine.resource.chargePieces ?? 8;
  const activePart = machine.parts[0] ?? null;

  if (isCharge) {
    const pct = activePart ? Math.round(activePart.stepProgress * 100) : 0;
    return (
      <div
        onClick={(e) => {
          e.stopPropagation();
          onSelectMachine();
        }}
        role="button"
        tabIndex={0}
        onKeyDown={(e) => e.key === 'Enter' && onSelectMachine()}
        className={`flex-1 min-w-0 px-2 py-1.5 rounded-lg border cursor-pointer transition-colors ${
          isSelected
            ? 'border-amber-300 bg-orange-500/20'
            : machine.busy
              ? 'border-orange-500/50 bg-[#2B1C14] hover:border-orange-400'
              : 'border-amber-900/40 bg-[#171310] hover:border-amber-700'
        }`}
      >
        <div className="flex items-center justify-between text-[10px] font-mono mb-1">
          <span className="text-amber-100 font-semibold truncate">{machine.resource.id}</span>
          <span className="text-orange-300 font-bold tabular-nums">
            {machine.busy ? `${machine.parts.length}/${chargeCap} · ${pct}%` : 'остыла'}
          </span>
        </div>
        <div className="grid grid-cols-8 gap-1">
          {Array.from({ length: chargeCap }).map((_, slotIdx) => {
            const p = machine.parts[slotIdx];
            if (!p) {
              return (
                <div
                  key={slotIdx}
                  className="h-3.5 rounded-sm border border-amber-900/50 bg-[#13100D]"
                  title={`Слот садки ${slotIdx + 1}: пуст`}
                />
              );
            }
            const st = getPartTypeStyle(p.typeId, allTypeIds);
            return (
              <button
                key={p.partId}
                type="button"
                onClick={(e) => {
                  e.stopPropagation();
                  onSelectPart(p.partId);
                }}
                style={{ backgroundColor: `${st.accentHex}55`, borderColor: st.accentHex }}
                className={`h-3.5 rounded-sm border transition-transform hover:scale-110 ${
                  selectedPartId === p.partId ? 'ring-1 ring-white' : ''
                }`}
                title={`${p.partId} (${p.orderId}) — в печи ${Math.round(p.stepProgress * 100)}%`}
              />
            );
          })}
        </div>
      </div>
    );
  }

  // Discrete / Personnel machine: tactile circular SVG progress dial
  const size = 38;
  const stroke = 3.5;
  const radius = (size - stroke) / 2;
  const circ = 2 * Math.PI * radius;
  const progress = activePart ? Math.max(0.05, Math.min(1, activePart.stepProgress)) : 0;
  const dashOffset = circ * (1 - progress);
  const partStyle = activePart ? getPartTypeStyle(activePart.typeId, allTypeIds) : null;

  return (
    <div
      className={`flex-1 min-w-[110px] px-2 py-1 rounded-lg border flex items-center gap-2 transition-colors ${
        isSelected
          ? 'border-amber-300 bg-amber-500/20'
          : machine.busy
            ? 'border-cyan-500/45 bg-[#182224]'
            : 'border-amber-900/40 bg-[#171310]'
      }`}
    >
      <button
        type="button"
        onClick={(e) => {
          e.stopPropagation();
          if (activePart) onSelectPart(activePart.partId);
          else onSelectMachine();
        }}
        className="relative shrink-0 group"
        title={
          activePart
            ? `${activePart.partId} (${activePart.typeName}) — ${Math.round(activePart.stepProgress * 100)}%`
            : `${machine.resource.id} — свободен`
        }
      >
        <svg width={size} height={size} viewBox={`0 0 ${size} ${size}`}>
          <circle
            cx={size / 2}
            cy={size / 2}
            r={radius}
            fill="#14110F"
            stroke="#3a2f26"
            strokeWidth={stroke}
          />
          {machine.busy && (
            <circle
              cx={size / 2}
              cy={size / 2}
              r={radius}
              fill="none"
              stroke={partStyle?.accentHex ?? '#fbbf24'}
              strokeWidth={stroke}
              strokeDasharray={circ}
              strokeDashoffset={dashOffset}
              strokeLinecap="round"
              transform={`rotate(-90 ${size / 2} ${size / 2})`}
            />
          )}
        </svg>
        <div className="absolute inset-0 flex items-center justify-center">
          {activePart && partStyle ? (
            <MiniaturePartIcon typeId={activePart.typeId} color={partStyle.accentHex} size={15} />
          ) : (
            <span className="text-[9px] font-mono text-amber-200/40">—</span>
          )}
        </div>
      </button>

      <button
        type="button"
        onClick={(e) => {
          e.stopPropagation();
          onSelectMachine();
        }}
        className="min-w-0 text-left flex-1"
      >
        <div className="text-[10px] font-mono font-semibold text-amber-100 truncate hover:text-amber-300">
          {machine.resource.id.replace('area-', '')}
        </div>
        <div className="text-[9px] font-mono tabular-nums truncate text-amber-200/75">
          {activePart ? (
            <span className="text-cyan-200 font-bold">
              {activePart.partId.split('-').slice(-1)[0]} · {Math.round(activePart.stepProgress * 100)}%
            </span>
          ) : (
            <span className="text-amber-200/45">свободен</span>
          )}
        </div>
      </button>
    </div>
  );
};

/* --------------------------------------------------------------------------
   Sub-component: Compact Miniature Diorama Card (busy + ring + entrance queue)
   -------------------------------------------------------------------------- */
const GameCompactDioramaCard: React.FC<{
  aSnap: AreaSnapshot;
  coord: AreaCoord;
  visual: ReturnType<typeof getAreaDioramaVisual>;
  borderColor: string;
  isWarehouse: boolean;
  isActiveBusy: boolean;
  filteredQueue: PartSnapshot[];
  filteredProcessing: PartSnapshot[];
  filteredStored: PartSnapshot[];
  allTypeIds: string[];
  selectedPartId: string | null;
  onExpand: () => void;
  onFocus: () => void;
  onSelectPart: (partId: string) => void;
  onSelectMachine: (machineId: string) => void;
}> = ({
  aSnap,
  coord,
  visual,
  borderColor,
  isWarehouse,
  isActiveBusy,
  filteredQueue,
  filteredProcessing,
  filteredStored,
  allTypeIds,
  selectedPartId,
  onExpand,
  onFocus,
  onSelectPart,
  onSelectMachine,
}) => {
  return (
    <div
      style={{
        left: coord.x,
        top: coord.y,
        width: coord.w,
        height: coord.h,
        borderColor,
      }}
      className="absolute z-10 rounded-xl border-2 bg-[#1A1715] flex flex-col overflow-hidden shadow-xl"
    >
      {/* Compact Header */}
      <div className="flex items-center justify-between gap-1 px-2.5 py-1 border-b border-amber-900/40 bg-[#231D18]">
        <div className="flex items-center gap-1.5 min-w-0">
          <span
            className={`w-2 h-2 rounded-full shrink-0 ${
              isActiveBusy ? 'bg-emerald-400 animate-pulse' : 'bg-amber-800'
            }`}
          />
          <span className="text-[11px] font-bold text-amber-50 truncate">
            {aSnap.area.areaName}
          </span>
        </div>
        <div className="flex items-center gap-1 shrink-0">
          <button
            type="button"
            onClick={(e) => {
              e.stopPropagation();
              onExpand();
            }}
            className="p-0.5 text-amber-300/80 hover:text-amber-100"
            title="Развернуть миниатюру участка"
          >
            <Maximize2 className="w-3 h-3" />
          </button>
          <button
            type="button"
            onClick={(e) => {
              e.stopPropagation();
              onFocus();
            }}
            className="p-0.5 text-amber-300/80 hover:text-amber-100"
            title="Приблизить участок"
          >
            <Crosshair className="w-3 h-3" />
          </button>
        </div>
      </div>

      {/* Compact Body: Thumbnail + Circular Ring(s) + Entrance Queue Count */}
      <div className="flex-1 flex items-center gap-2.5 px-2.5 py-2 bg-[#1C1815]">
        {/* Mini Isometric Thumbnail */}
        <div className="w-16 h-16 rounded-lg overflow-hidden border border-amber-800/50 bg-[#1A1715] shrink-0 relative">
          <img
            src={visual.image}
            alt={aSnap.area.areaName}
            style={{ objectPosition: visual.objectPosition }}
            className="w-full h-full object-cover"
            draggable={false}
          />
          <div className="absolute bottom-0 inset-x-0 bg-[#1A1715]/85 text-center text-[9px] font-mono text-amber-200 py-0.5">
            {isActiveBusy ? 'ЗАНЯТ' : 'СВОБ.'}
          </div>
        </div>

        {/* Progress Ring + Entrance Count */}
        <div className="flex-1 min-w-0 flex flex-col justify-between h-full">
          {isWarehouse ? (
            <div className="text-xs font-mono text-emerald-200">
              <div className="font-bold tabular-nums">{filteredStored.length} на складе</div>
              <div className="text-[10px] text-amber-200/60">отгрузка +360м</div>
            </div>
          ) : (
            <>
              <div className="flex items-center gap-1.5 flex-wrap">
                {filteredProcessing.length === 0 ? (
                  <span className="text-[10px] font-mono text-amber-200/50">Простой</span>
                ) : (
                  filteredProcessing.slice(0, 3).map((part) => {
                    const st = getPartTypeStyle(part.typeId, allTypeIds);
                    const s = 34;
                    const r = 13;
                    const c = 2 * Math.PI * r;
                    const off = c * (1 - Math.max(0.05, Math.min(1, part.stepProgress)));
                    return (
                      <button
                        key={part.partId}
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation();
                          onSelectPart(part.partId);
                        }}
                        className={`relative rounded-full transition-transform hover:scale-110 ${
                          selectedPartId === part.partId ? 'ring-2 ring-amber-300' : ''
                        }`}
                        title={`${part.partId} — ${Math.round(part.stepProgress * 100)}%`}
                      >
                        <svg width={s} height={s} viewBox={`0 0 ${s} ${s}`}>
                          <circle
                            cx={s / 2}
                            cy={s / 2}
                            r={r}
                            fill="#14110F"
                            stroke="#3a2f26"
                            strokeWidth="3"
                          />
                          <circle
                            cx={s / 2}
                            cy={s / 2}
                            r={r}
                            fill="none"
                            stroke={st.accentHex}
                            strokeWidth="3"
                            strokeDasharray={c}
                            strokeDashoffset={off}
                            strokeLinecap="round"
                            transform={`rotate(-90 ${s / 2} ${s / 2})`}
                          />
                        </svg>
                        <span className="absolute inset-0 flex items-center justify-center text-[8px] font-mono font-bold text-amber-100">
                          {Math.round(part.stepProgress * 100)}%
                        </span>
                      </button>
                    );
                  })
                )}
                {filteredProcessing.length > 3 && (
                  <button
                    type="button"
                    onClick={(e) => {
                      e.stopPropagation();
                      if (aSnap.machines[0]) onSelectMachine(aSnap.machines[0].resource.id);
                    }}
                    className="text-[10px] font-mono font-bold text-orange-300"
                  >
                    +{filteredProcessing.length - 3}
                  </button>
                )}
              </div>

              <div className="flex items-center justify-between text-[10px] font-mono pt-1 border-t border-amber-900/35">
                <span className="text-amber-200/70">На входе:</span>
                <span
                  className={`font-bold tabular-nums ${
                    filteredQueue.length >= 4
                      ? 'text-orange-300'
                      : filteredQueue.length > 0
                        ? 'text-amber-200'
                        : 'text-amber-200/45'
                  }`}
                >
                  {filteredQueue.length} шт.
                </span>
              </div>
            </>
          )}
        </div>
      </div>
    </div>
  );
};
