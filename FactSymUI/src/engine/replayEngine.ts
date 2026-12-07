import type {
  Area,
  LoadedDataset,
  MachineClass,
  OperationCompletedEvent,
  OperationReadyEvent,
  OperationStartedEvent,
  PartEvent,
  PartType,
  Resource,
  TraceFrame,
} from '../types/sim';

export const WAREHOUSE_PICKUP_DELAY_MINUTES = 360;
const TRANSIT_VISUAL_WINDOW = 8;

export interface PartStepLifecycle {
  sequence: number;
  areaId: string;
  areaName: string;
  machineClass: MachineClass | null;
  baseMinutes: number;
  readyAt: number | null;
  startedAt: number | null;
  closedAt: number | null;
  resourceId: string | null;
  resourceName: string | null;
  waitedMinutes: number | null;
  processingMinutes: number | null;
}

export interface PartLifecycle {
  partId: string;
  batchId: string;
  orderId: string;
  typeId: string;
  typeName: string;
  appearedAt: number;
  stockAt: number | null;
  pickupAt: number | null;
  contractDue: number | null;
  steps: PartStepLifecycle[];
}

export interface OrderLifecycle {
  orderId: string;
  registeredAt: number;
  contractDue: number | null;
  batchIds: string[];
  partIds: string[];
}

export interface BatchLifecycle {
  batchId: string;
  orderId: string;
  appearedAt: number;
  qty: number;
  partIds: string[];
  typeIds: string[];
  priorityRank: number | null;
}

export interface OperationSpan {
  id: string;
  partId: string;
  batchId: string;
  orderId: string;
  typeId: string;
  typeName: string;
  areaId: string;
  areaName: string;
  resourceId: string | null;
  resourceName: string | null;
  sequence: number;
  readyAt: number;
  startedAt: number | null;
  closedAt: number | null;
  waitedMinutes: number;
  processingMinutes: number;
}

export interface ShiftAreaHeatCell {
  shift: number;
  areaId: string;
  peakQueue: number;
  totalWaitMinutes: number;
  busyMinutes: number;
  utilizationPct: number;
  heatScore: number; // 0..1
}

export interface TimelineIndex {
  dataset: LoadedDataset;
  areasById: Map<string, Area>;
  resourcesById: Map<string, Resource>;
  partTypesById: Map<string, PartType>;
  orders: Map<string, OrderLifecycle>;
  batches: Map<string, BatchLifecycle>;
  parts: Map<string, PartLifecycle>;
  operationSpans: OperationSpan[];
  maxMinute: number;
  minMinute: number;
  shiftCount: number;
  shiftHeatmap: ShiftAreaHeatCell[];
  /** Observed empirical average durations per areaId & typeId (never scaled by speed). */
  empiricalDurations: Map<string, { avg: number; count: number; min: number; max: number }>;
}

export type PartRuntimeStatus =
  | 'not-appeared'
  | 'queued'
  | 'in-transit'
  | 'processing'
  | 'stock'
  | 'picked-up';

export interface PartSnapshot {
  partId: string;
  batchId: string;
  orderId: string;
  typeId: string;
  typeName: string;
  contractDue: number | null;
  status: PartRuntimeStatus;
  areaId: string;
  areaName: string;
  previousAreaId: string | null;
  transitProgress: number; // 0..1 when in-transit
  resourceId: string | null;
  resourceName: string | null;
  sequence: number;
  totalSteps: number;
  completedSteps: number;
  stepProgress: number; // 0..1 during processing
  currentStepWaitMinutes: number;
  cumulativeWaitMinutes: number;
  stockAt: number | null;
  pickupAt: number | null;
  pickupRemainingMinutes: number | null;
  overdueMinutes: number;
  lifecycle: PartLifecycle;
}

export interface MachineSnapshot {
  resource: Resource;
  areaName: string;
  busy: boolean;
  partIds: string[];
  parts: PartSnapshot[];
  chargeCount: number;
  chargeCapacity: number | null;
  activeProgress: number;
  utilizationSoFarPct: number;
  completedOpsCount: number;
}

export interface AreaSnapshot {
  area: Area;
  machines: MachineSnapshot[];
  queuedParts: PartSnapshot[];
  processingParts: PartSnapshot[];
  transitIncomingParts: PartSnapshot[];
  stockParts: PartSnapshot[];
  pickedUpParts: PartSnapshot[];
  queueLength: number;
  activeCount: number;
  maxCurrentWait: number;
  totalCurrentWait: number;
  cumulativeAreaWait: number;
  heatIntensity: number; // 0..1
  utilizationPct: number;
  isBottleneck: boolean;
}

export interface DirectorVsRealitySnapshot {
  shift: number;
  shiftMinute: number;
  traceFrame: TraceFrame | null;
  directorOpenOrders: number;
  directorOverdueReported: number;
  directorOnTimeReported: number;
  directorOverloadedAreas: number;
  actualQueuedParts: number;
  actualProcessingParts: number;
  actualStockParts: number;
  actualPickedUpParts: number;
  actualOverdueOrders: number;
  actualMaxWaitMinutes: number;
  actualTotalWaitMinutes: number;
  furnaceQueuedCount: number;
  furnaceActiveCount: number;
  bottleneckAreaName: string | null;
}

export interface ShopSnapshot {
  minute: number;
  shift: number;
  shiftProgressPct: number;
  areas: AreaSnapshot[];
  areasById: Map<string, AreaSnapshot>;
  machines: MachineSnapshot[];
  machinesById: Map<string, MachineSnapshot>;
  parts: PartSnapshot[];
  partsById: Map<string, PartSnapshot>;
  activePartsCount: number;
  queuedPartsCount: number;
  processingPartsCount: number;
  stockPartsCount: number;
  pickedUpPartsCount: number;
  maxWaitNow: number;
  bottleneckAreaId: string | null;
  directorComparison: DirectorVsRealitySnapshot;
}

function matchPartIdForOperation(
  opId: string,
  batchId: string,
  partIdsInBatch: string[]
): string | null {
  // Match known partId prefix without parsing Cyrillic or Latin delimiters.
  // Sorted longest first to prevent partial prefix matches (e.g., д1 vs д10).
  for (const partId of partIdsInBatch) {
    if (opId.startsWith(`${partId}-`) || opId === partId) {
      return partId;
    }
  }
  return null;
}

export function buildTimelineIndex(dataset: LoadedDataset): TimelineIndex {
  const areasById = new Map<string, Area>();
  for (const area of dataset.areas) {
    areasById.set(area.areaId, area);
  }

  const resourcesById = new Map<string, Resource>();
  for (const res of dataset.resources) {
    resourcesById.set(res.id, res);
  }

  const partTypesById = new Map<string, PartType>();
  for (const pt of dataset.partTypes) {
    partTypesById.set(pt.id, pt);
  }

  const orders = new Map<string, OrderLifecycle>();
  const batches = new Map<string, BatchLifecycle>();
  const parts = new Map<string, PartLifecycle>();

  const events = [...dataset.events].sort((a, b) => a.at - b.at);

  let minMinute = events.length > 0 ? events[0].at : 0;
  let maxEventMinute = events.length > 0 ? events[events.length - 1].at : 0;

  // Pass 1: Register orders, batches, decisions, and part lifecycles from structured events
  for (const ev of events) {
    if (ev.type === 'order-registered') {
      if (!orders.has(ev.orderId)) {
        orders.set(ev.orderId, {
          orderId: ev.orderId,
          registeredAt: ev.at,
          contractDue: ev.contractDue ?? null,
          batchIds: [],
          partIds: [],
        });
      }
    } else if (ev.type === 'batch-appeared') {
      const orderId = ev.orderId;
      if (!orders.has(orderId)) {
        orders.set(orderId, {
          orderId,
          registeredAt: ev.at,
          contractDue: null,
          batchIds: [],
          partIds: [],
        });
      }
      const order = orders.get(orderId)!;
      if (!order.batchIds.includes(ev.batchId)) {
        order.batchIds.push(ev.batchId);
      }
      if (!batches.has(ev.batchId)) {
        batches.set(ev.batchId, {
          batchId: ev.batchId,
          orderId,
          appearedAt: ev.appearedAt ?? ev.at,
          qty: ev.qty,
          partIds: [],
          typeIds: [],
          priorityRank: null,
        });
      }
    } else if (ev.type === 'decision-applied') {
      const batch = batches.get(ev.batchId);
      if (batch && ev.rank !== undefined) {
        batch.priorityRank = ev.rank;
      }
    } else if (ev.type === 'part-appeared') {
      const batch = batches.get(ev.batchId);
      const orderId = batch?.orderId ?? ev.batchId;
      const order = orders.get(orderId);
      const partType = partTypesById.get(ev.typeId);

      const routeSteps: PartStepLifecycle[] = partType
        ? partType.route.map((step, idx) => {
            const area = areasById.get(step.areaId);
            return {
              sequence: idx,
              areaId: step.areaId,
              areaName: area?.areaName ?? step.areaId,
              machineClass: step.machineClass,
              baseMinutes: step.baseMinutes,
              readyAt: null,
              startedAt: null,
              closedAt: null,
              resourceId: null,
              resourceName: null,
              waitedMinutes: null,
              processingMinutes: null,
            };
          })
        : [];

      const lifecycle: PartLifecycle = {
        partId: ev.partId,
        batchId: ev.batchId,
        orderId,
        typeId: ev.typeId,
        typeName: partType?.name ?? ev.typeId,
        appearedAt: ev.at,
        stockAt: null,
        pickupAt: null,
        contractDue: order?.contractDue ?? null,
        steps: routeSteps,
      };
      parts.set(ev.partId, lifecycle);

      if (batch) {
        if (!batch.partIds.includes(ev.partId)) batch.partIds.push(ev.partId);
        if (!batch.typeIds.includes(ev.typeId)) batch.typeIds.push(ev.typeId);
      }
      if (order && !order.partIds.includes(ev.partId)) {
        order.partIds.push(ev.partId);
      }
    }
  }

  // Pre-sort batch partIds longest-first for exact prefix matching
  const sortedBatchPartIds = new Map<string, string[]>();
  for (const [batchId, batch] of batches.entries()) {
    sortedBatchPartIds.set(
      batchId,
      [...batch.partIds].sort((a, b) => b.length - a.length)
    );
  }

  // Helper to ensure a step exists on a part even if route wasn't in catalog
  const ensureStep = (part: PartLifecycle, sequence: number, areaId: string): PartStepLifecycle => {
    let step = part.steps.find((s) => s.sequence === sequence);
    if (!step) {
      const area = areasById.get(areaId);
      step = {
        sequence,
        areaId,
        areaName: area?.areaName ?? areaId,
        machineClass: area?.machineClass ?? null,
        baseMinutes: 0,
        readyAt: null,
        startedAt: null,
        closedAt: null,
        resourceId: null,
        resourceName: null,
        waitedMinutes: null,
        processingMinutes: null,
      };
      part.steps.push(step);
      part.steps.sort((a, b) => a.sequence - b.sequence);
    }
    return step;
  };

  // Pass 2: Apply part lifecycle transitions (part-ready, part-started, part-closed, part-stock)
  const opReadyByKey = new Map<string, OperationReadyEvent>();
  const opStartedByKey = new Map<string, OperationStartedEvent>();
  const opCompletedByKey = new Map<string, OperationCompletedEvent>();
  const opStartedByBatchAreaTime = new Map<string, OperationStartedEvent[]>();

  for (const ev of events) {
    if (ev.type === 'operation-ready') {
      opReadyByKey.set(ev.operationId, ev);
    } else if (ev.type === 'operation-started') {
      opStartedByKey.set(ev.operationId, ev);
      const k = `${ev.batchId}|${ev.areaId}|${ev.at}`;
      const list = opStartedByBatchAreaTime.get(k) ?? [];
      list.push(ev);
      opStartedByBatchAreaTime.set(k, list);
    } else if (ev.type === 'operation-completed') {
      opCompletedByKey.set(ev.operationId, ev);
    } else if (
      ev.type === 'part-ready' ||
      ev.type === 'part-started' ||
      ev.type === 'part-closed' ||
      ev.type === 'part-stock'
    ) {
      const pEv = ev as PartEvent;
      const part = parts.get(pEv.partId);
      if (!part) continue;
      const step = ensureStep(part, pEv.sequence, pEv.areaId);

      if (pEv.type === 'part-ready') {
        if (step.readyAt === null) step.readyAt = pEv.at;
      } else if (pEv.type === 'part-started') {
        if (step.readyAt === null) step.readyAt = pEv.at;
        step.startedAt = pEv.at;
        step.waitedMinutes = Math.max(0, step.startedAt - step.readyAt);
      } else if (pEv.type === 'part-closed') {
        step.closedAt = pEv.at;
        if (step.startedAt !== null) {
          step.processingMinutes = Math.max(0, step.closedAt - step.startedAt);
        }
      } else if (pEv.type === 'part-stock') {
        if (step.readyAt === null) step.readyAt = pEv.at;
        step.startedAt = pEv.at;
        step.closedAt = pEv.at;
        step.waitedMinutes = 0;
        step.processingMinutes = 0;
        part.stockAt = pEv.at;
        part.pickupAt = pEv.at + WAREHOUSE_PICKUP_DELAY_MINUTES;
      }
    }
  }

  // Pass 3: Bind resourceId from operation-started to each part step cleanly
  const usedOpIds = new Set<string>();
  for (const [opId, opStart] of opStartedByKey.entries()) {
    const batchPartIds = sortedBatchPartIds.get(opStart.batchId) ?? [];
    const matchedPartId = matchPartIdForOperation(opId, opStart.batchId, batchPartIds);
    if (!matchedPartId) continue;

    const part = parts.get(matchedPartId);
    if (!part) continue;

    // Find matching step by areaId and startedAt (or closest unassigned step in that area)
    const step =
      part.steps.find(
        (s) => s.areaId === opStart.areaId && s.startedAt === opStart.startedAt && !s.resourceId
      ) ??
      part.steps.find((s) => s.areaId === opStart.areaId && !s.resourceId);

    if (step) {
      step.resourceId = opStart.resourceId;
      step.resourceName = resourcesById.get(opStart.resourceId)?.typeName ?? opStart.resourceId;
      usedOpIds.add(opId);

      const opDone = opCompletedByKey.get(opId);
      if (opDone && step.closedAt === null) {
        step.closedAt = opDone.at;
        if (step.startedAt !== null) {
          step.processingMinutes = Math.max(0, step.closedAt - step.startedAt);
        }
      }
      const opReady = opReadyByKey.get(opId);
      if (opReady && step.readyAt === null) {
        step.readyAt = opReady.readyAt;
      }
    }
  }

  // Fallback binding by (batchId, areaId, at) for any remaining unassigned started steps
  for (const part of parts.values()) {
    for (const step of part.steps) {
      if (step.startedAt !== null && !step.resourceId && step.machineClass !== null) {
        const k = `${part.batchId}|${step.areaId}|${step.startedAt}`;
        const candidates = opStartedByBatchAreaTime.get(k) ?? [];
        const unused = candidates.find((c) => !usedOpIds.has(c.operationId));
        if (unused) {
          step.resourceId = unused.resourceId;
          step.resourceName = resourcesById.get(unused.resourceId)?.typeName ?? unused.resourceId;
          usedOpIds.add(unused.operationId);
        }
      }
    }
  }

  // Build operationSpans & empirical duration stats (strictly observed closedAt - startedAt)
  const operationSpans: OperationSpan[] = [];
  const durationBuckets = new Map<string, number[]>();

  for (const part of parts.values()) {
    for (const step of part.steps) {
      if (step.readyAt !== null && step.machineClass !== null) {
        const waited =
          step.startedAt !== null ? Math.max(0, step.startedAt - step.readyAt) : 0;
        const proc =
          step.startedAt !== null && step.closedAt !== null
            ? Math.max(0, step.closedAt - step.startedAt)
            : 0;
        operationSpans.push({
          id: `${part.partId}::${step.sequence}`,
          partId: part.partId,
          batchId: part.batchId,
          orderId: part.orderId,
          typeId: part.typeId,
          typeName: part.typeName,
          areaId: step.areaId,
          areaName: step.areaName,
          resourceId: step.resourceId,
          resourceName: step.resourceName,
          sequence: step.sequence,
          readyAt: step.readyAt,
          startedAt: step.startedAt,
          closedAt: step.closedAt,
          waitedMinutes: waited,
          processingMinutes: proc,
        });

        if (step.startedAt !== null && step.closedAt !== null && proc > 0) {
          const key = `${step.areaId}|${part.typeId}`;
          const arr = durationBuckets.get(key) ?? [];
          arr.push(proc);
          durationBuckets.set(key, arr);

          const areaKey = `${step.areaId}|*`;
          const areaArr = durationBuckets.get(areaKey) ?? [];
          areaArr.push(proc);
          durationBuckets.set(areaKey, areaArr);
        }
      }
    }
  }

  const empiricalDurations = new Map<
    string,
    { avg: number; count: number; min: number; max: number }
  >();
  for (const [key, vals] of durationBuckets.entries()) {
    const sum = vals.reduce((acc, v) => acc + v, 0);
    empiricalDurations.set(key, {
      avg: sum / vals.length,
      count: vals.length,
      min: Math.min(...vals),
      max: Math.max(...vals),
    });
  }

  const shiftMinutes = dataset.shiftMinutes || 720;
  const horizonMinute = dataset.horizonShifts * shiftMinutes;
  const maxPartPickup = Array.from(parts.values()).reduce(
    (acc, p) => Math.max(acc, p.pickupAt ?? p.stockAt ?? 0),
    0
  );
  const maxMinute = Math.max(maxEventMinute, maxPartPickup, horizonMinute > 0 ? Math.min(horizonMinute, Math.max(maxEventMinute + 360, shiftMinutes * 2)) : maxEventMinute + 360);
  const shiftCount = Math.max(1, Math.ceil(maxMinute / shiftMinutes));

  // Precompute shift × area heatmap matrix for Thermal Radar view
  const shiftHeatmap: ShiftAreaHeatCell[] = [];
  const processingAreas = dataset.areas.filter((a) => a.role === 'processing');

  for (let shift = 0; shift < shiftCount; shift++) {
    const sStart = shift * shiftMinutes;
    const sEnd = sStart + shiftMinutes;

    for (const area of processingAreas) {
      const areaResources = dataset.resources.filter((r) => r.areaId === area.areaId);
      const resourceCount = Math.max(1, areaResources.length);
      const spans = operationSpans.filter((sp) => sp.areaId === area.areaId);

      // Sample queue length at 24-minute intervals inside the shift (30 samples per shift)
      let peakQueue = 0;
      let totalWaitInShift = 0;
      for (let sampleT = sStart; sampleT <= sEnd; sampleT += 24) {
        let q = 0;
        for (const sp of spans) {
          if (sp.readyAt <= sampleT && (sp.startedAt === null || sp.startedAt > sampleT)) {
            q++;
          }
        }
        if (q > peakQueue) peakQueue = q;
      }

      // Compute wait overlap and busy overlap within [sStart, sEnd]
      let busyIntervalsUnion = 0;
      for (const sp of spans) {
        const wEnd = sp.startedAt ?? maxMinute;
        const waitOverlap = Math.max(0, Math.min(wEnd, sEnd) - Math.max(sp.readyAt, sStart));
        totalWaitInShift += waitOverlap;

        if (sp.startedAt !== null) {
          const pEnd = sp.closedAt ?? maxMinute;
          const procOverlap = Math.max(0, Math.min(pEnd, sEnd) - Math.max(sp.startedAt, sStart));
          busyIntervalsUnion += procOverlap;
        }
      }

      // For charge machine (furnace), multiple parts share the same furnace clock; cap utilization at 100%
      const denom =
        area.machineClass === 'charge'
          ? shiftMinutes * resourceCount
          : shiftMinutes * resourceCount;
      const effectiveBusy =
        area.machineClass === 'charge'
          ? Math.min(denom, computeMergedBusyMinutes(spans, sStart, sEnd))
          : Math.min(denom, busyIntervalsUnion);

      const utilizationPct = Math.min(100, Math.round((effectiveBusy / denom) * 100));
      const queueNorm = Math.min(1, peakQueue / 6);
      const waitNorm = Math.min(1, totalWaitInShift / (shiftMinutes * 3));
      const utilNorm = utilizationPct / 100;
      const heatScore = Math.min(1, queueNorm * 0.45 + waitNorm * 0.35 + utilNorm * 0.2);

      shiftHeatmap.push({
        shift,
        areaId: area.areaId,
        peakQueue,
        totalWaitMinutes: Math.round(totalWaitInShift),
        busyMinutes: Math.round(effectiveBusy),
        utilizationPct,
        heatScore,
      });
    }
  }

  return {
    dataset,
    areasById,
    resourcesById,
    partTypesById,
    orders,
    batches,
    parts,
    operationSpans,
    maxMinute,
    minMinute,
    shiftCount,
    shiftHeatmap,
    empiricalDurations,
  };
}

function computeMergedBusyMinutes(
  spans: OperationSpan[],
  windowStart: number,
  windowEnd: number
): number {
  const intervals: Array<[number, number]> = [];
  for (const sp of spans) {
    if (sp.startedAt === null) continue;
    const a = Math.max(windowStart, sp.startedAt);
    const b = Math.min(windowEnd, sp.closedAt ?? windowEnd);
    if (b > a) intervals.push([a, b]);
  }
  if (intervals.length === 0) return 0;
  intervals.sort((x, y) => x[0] - y[0]);
  let total = 0;
  let [curA, curB] = intervals[0];
  for (let i = 1; i < intervals.length; i++) {
    const [nextA, nextB] = intervals[i];
    if (nextA <= curB) {
      curB = Math.max(curB, nextB);
    } else {
      total += curB - curA;
      curA = nextA;
      curB = nextB;
    }
  }
  total += curB - curA;
  return total;
}

export function computeShopSnapshotAt(index: TimelineIndex, rawMinute: number): ShopSnapshot {
  const minute = Math.max(0, Math.min(index.maxMinute, rawMinute));
  const shiftMinutes = index.dataset.shiftMinutes || 720;
  const shift = Math.floor(minute / shiftMinutes);
  const shiftProgressPct = Math.min(100, ((minute % shiftMinutes) / shiftMinutes) * 100);

  const partSnapshots: PartSnapshot[] = [];
  const partsById = new Map<string, PartSnapshot>();

  const areaQueuedMap = new Map<string, PartSnapshot[]>();
  const areaProcessingMap = new Map<string, PartSnapshot[]>();
  const areaTransitMap = new Map<string, PartSnapshot[]>();
  const areaStockMap = new Map<string, PartSnapshot[]>();
  const areaPickedUpMap = new Map<string, PartSnapshot[]>();
  const areaCumWaitMap = new Map<string, number>();

  for (const area of index.dataset.areas) {
    areaQueuedMap.set(area.areaId, []);
    areaProcessingMap.set(area.areaId, []);
    areaTransitMap.set(area.areaId, []);
    areaStockMap.set(area.areaId, []);
    areaPickedUpMap.set(area.areaId, []);
    areaCumWaitMap.set(area.areaId, 0);
  }

  const machineActiveParts = new Map<string, PartSnapshot[]>();
  for (const res of index.dataset.resources) {
    machineActiveParts.set(res.id, []);
  }

  for (const part of index.parts.values()) {
    if (part.appearedAt > minute) {
      continue;
    }

    let cumulativeWait = 0;
    let completedSteps = 0;
    let activeStep: PartStepLifecycle | null = null;
    let prevAreaId: string | null = null;

    for (let i = 0; i < part.steps.length; i++) {
      const step = part.steps[i];
      if (step.readyAt === null || step.readyAt > minute) {
        continue;
      }

      if (step.machineClass === null) {
        // Warehouse step (area-fg)
        if (part.stockAt !== null && minute >= part.stockAt) {
          completedSteps = part.steps.length;
          activeStep = step;
          if (i > 0) prevAreaId = part.steps[i - 1].areaId;
        }
        continue;
      }

      const waitEnd = step.startedAt !== null ? Math.min(step.startedAt, minute) : minute;
      const stepWait = Math.max(0, waitEnd - step.readyAt);
      cumulativeWait += stepWait;
      areaCumWaitMap.set(step.areaId, (areaCumWaitMap.get(step.areaId) ?? 0) + stepWait);

      if (step.closedAt !== null && minute >= step.closedAt) {
        completedSteps++;
        prevAreaId = step.areaId;
      } else {
        activeStep = step;
        if (i > 0) prevAreaId = part.steps[i - 1].areaId;
        break;
      }
    }

    let status: PartRuntimeStatus = 'queued';
    let areaId = activeStep?.areaId ?? part.steps[0]?.areaId ?? 'area-cnc-turn';
    let areaName = index.areasById.get(areaId)?.areaName ?? areaId;
    let resourceId: string | null = null;
    let resourceName: string | null = null;
    let stepProgress = 0;
    let transitProgress = 0;
    let currentStepWait = 0;
    let sequence = activeStep?.sequence ?? 0;

    if (part.stockAt !== null && minute >= part.stockAt) {
      areaId = 'area-fg';
      areaName = index.areasById.get('area-fg')?.areaName ?? 'Склад ГП';
      sequence = part.steps.length - 1;
      const pickupAt = part.pickupAt ?? part.stockAt + WAREHOUSE_PICKUP_DELAY_MINUTES;
      status = minute >= pickupAt ? 'picked-up' : 'stock';
      stepProgress = 1;
    } else if (activeStep) {
      const readyAt = activeStep.readyAt ?? minute;
      if (activeStep.startedAt !== null && minute >= activeStep.startedAt) {
        const dtFromReady = minute - readyAt;
        // Brief visual transit animation if it just arrived from a previous area
        if (prevAreaId && prevAreaId !== activeStep.areaId && dtFromReady < TRANSIT_VISUAL_WINDOW && activeStep.startedAt === readyAt) {
          transitProgress = Math.max(0.05, Math.min(1, dtFromReady / TRANSIT_VISUAL_WINDOW));
        }
        status = 'processing';
        resourceId = activeStep.resourceId;
        resourceName = activeStep.resourceName;
        currentStepWait = Math.max(0, activeStep.startedAt - readyAt);
        const estDuration =
          activeStep.closedAt !== null
            ? Math.max(1, activeStep.closedAt - activeStep.startedAt)
            : Math.max(1, activeStep.baseMinutes || 60);
        stepProgress = Math.max(0, Math.min(1, (minute - activeStep.startedAt) / estDuration));
      } else {
        const dtFromReady = minute - readyAt;
        currentStepWait = Math.max(0, dtFromReady);
        if (prevAreaId && prevAreaId !== activeStep.areaId && dtFromReady < TRANSIT_VISUAL_WINDOW) {
          status = 'in-transit';
          transitProgress = Math.max(0.05, Math.min(1, dtFromReady / TRANSIT_VISUAL_WINDOW));
        } else {
          status = 'queued';
        }
      }
    }

    const pickupRemaining =
      part.stockAt !== null && part.pickupAt !== null && minute >= part.stockAt
        ? Math.max(0, Math.round(part.pickupAt - minute))
        : null;

    const overdueMinutes =
      part.contractDue !== null && status !== 'picked-up' && status !== 'stock'
        ? Math.max(0, Math.round(minute - part.contractDue))
        : part.contractDue !== null && part.stockAt !== null && part.stockAt > part.contractDue
          ? Math.round(part.stockAt - part.contractDue)
          : 0;

    const snap: PartSnapshot = {
      partId: part.partId,
      batchId: part.batchId,
      orderId: part.orderId,
      typeId: part.typeId,
      typeName: part.typeName,
      contractDue: part.contractDue,
      status,
      areaId,
      areaName,
      previousAreaId: prevAreaId,
      transitProgress,
      resourceId,
      resourceName,
      sequence,
      totalSteps: part.steps.length,
      completedSteps,
      stepProgress,
      currentStepWaitMinutes: Math.round(currentStepWait),
      cumulativeWaitMinutes: Math.round(cumulativeWait),
      stockAt: part.stockAt,
      pickupAt: part.pickupAt,
      pickupRemainingMinutes: pickupRemaining,
      overdueMinutes,
      lifecycle: part,
    };

    partSnapshots.push(snap);
    partsById.set(snap.partId, snap);

    if (status === 'queued') {
      areaQueuedMap.get(areaId)?.push(snap);
    } else if (status === 'in-transit') {
      areaTransitMap.get(areaId)?.push(snap);
    } else if (status === 'processing') {
      areaProcessingMap.get(areaId)?.push(snap);
      if (resourceId && machineActiveParts.has(resourceId)) {
        machineActiveParts.get(resourceId)!.push(snap);
      }
    } else if (status === 'stock') {
      areaStockMap.get(areaId)?.push(snap);
    } else if (status === 'picked-up') {
      areaPickedUpMap.get(areaId)?.push(snap);
    }
  }

  // Sort queues by longest wait first (FIFO visibility)
  for (const list of areaQueuedMap.values()) {
    list.sort((a, b) => b.currentStepWaitMinutes - a.currentStepWaitMinutes);
  }

  // Build machine snapshots
  const machines: MachineSnapshot[] = [];
  const machinesById = new Map<string, MachineSnapshot>();
  const elapsedForUtil = Math.max(1, minute - index.minMinute);

  for (const res of index.dataset.resources) {
    const activeParts = machineActiveParts.get(res.id) ?? [];
    const spansForRes = index.operationSpans.filter((sp) => sp.resourceId === res.id);
    const completedOpsCount = spansForRes.filter(
      (sp) => sp.closedAt !== null && sp.closedAt <= minute
    ).length;

    const busySoFar = computeMergedBusyMinutes(
      spansForRes.filter((sp) => sp.startedAt !== null && sp.startedAt <= minute),
      index.minMinute,
      Math.max(index.minMinute, minute)
    );
    const utilizationSoFarPct = Math.min(100, Math.round((busySoFar / elapsedForUtil) * 100));

    const avgProg =
      activeParts.length > 0
        ? activeParts.reduce((acc, p) => acc + p.stepProgress, 0) / activeParts.length
        : 0;

    const mSnap: MachineSnapshot = {
      resource: res,
      areaName: index.areasById.get(res.areaId)?.areaName ?? res.areaId,
      busy: activeParts.length > 0,
      partIds: activeParts.map((p) => p.partId),
      parts: activeParts,
      chargeCount: activeParts.length,
      chargeCapacity: res.chargePieces,
      activeProgress: avgProg,
      utilizationSoFarPct,
      completedOpsCount,
    };
    machines.push(mSnap);
    machinesById.set(res.id, mSnap);
  }

  // Build area snapshots
  const areas: AreaSnapshot[] = [];
  const areasById = new Map<string, AreaSnapshot>();
  let bottleneckAreaId: string | null = null;
  let highestHeat = 0.18;

  for (const area of index.dataset.areas) {
    const areaMachines = machines.filter((m) => m.resource.areaId === area.areaId);
    const queued = areaQueuedMap.get(area.areaId) ?? [];
    const processing = areaProcessingMap.get(area.areaId) ?? [];
    const transit = areaTransitMap.get(area.areaId) ?? [];
    const stock = areaStockMap.get(area.areaId) ?? [];
    const pickedUp = areaPickedUpMap.get(area.areaId) ?? [];
    const maxCurrentWait = queued.reduce((m, p) => Math.max(m, p.currentStepWaitMinutes), 0);
    const totalCurrentWait = queued.reduce((s, p) => s + p.currentStepWaitMinutes, 0);
    const cumulativeAreaWait = Math.round(areaCumWaitMap.get(area.areaId) ?? 0);

    const utilizationPct =
      areaMachines.length > 0
        ? Math.round(
            areaMachines.reduce((acc, m) => acc + m.utilizationSoFarPct, 0) / areaMachines.length
          )
        : 0;

    let heatIntensity = 0;
    if (area.role === 'processing') {
      const qFactor = Math.min(1, queued.length / 5);
      const wFactor = Math.min(1, maxCurrentWait / 420);
      const bFactor =
        areaMachines.length > 0
          ? areaMachines.filter((m) => m.busy).length / areaMachines.length
          : 0;
      heatIntensity = Math.min(1, qFactor * 0.48 + wFactor * 0.37 + bFactor * 0.15);
      if (heatIntensity > highestHeat && (queued.length > 0 || maxCurrentWait > 45)) {
        highestHeat = heatIntensity;
        bottleneckAreaId = area.areaId;
      }
    }

    const aSnap: AreaSnapshot = {
      area,
      machines: areaMachines,
      queuedParts: queued,
      processingParts: processing,
      transitIncomingParts: transit,
      stockParts: stock,
      pickedUpParts: pickedUp,
      queueLength: queued.length,
      activeCount: processing.length,
      maxCurrentWait,
      totalCurrentWait,
      cumulativeAreaWait,
      heatIntensity,
      utilizationPct,
      isBottleneck: false,
    };
    areas.push(aSnap);
    areasById.set(area.areaId, aSnap);
  }

  if (bottleneckAreaId) {
    const b = areasById.get(bottleneckAreaId);
    if (b) b.isBottleneck = true;
  }

  // Director vs Reality comparison at current shift boundary
  let matchedFrame: TraceFrame | null = null;
  if (index.dataset.hasValidTraceFrames && index.dataset.traceFrames.length > 0) {
    for (const f of index.dataset.traceFrames) {
      if (f.at <= minute) {
        matchedFrame = f;
      }
    }
    if (!matchedFrame) matchedFrame = index.dataset.traceFrames[0];
  }

  const queuedPartsCount = partSnapshots.filter(
    (p) => p.status === 'queued' || p.status === 'in-transit'
  ).length;
  const processingPartsCount = partSnapshots.filter((p) => p.status === 'processing').length;
  const stockPartsCount = partSnapshots.filter((p) => p.status === 'stock').length;
  const pickedUpPartsCount = partSnapshots.filter((p) => p.status === 'picked-up').length;
  const maxWaitNow = partSnapshots.reduce(
    (acc, p) => (p.status === 'queued' ? Math.max(acc, p.currentStepWaitMinutes) : acc),
    0
  );
  const totalWaitNow = partSnapshots.reduce(
    (acc, p) => (p.status === 'queued' ? acc + p.currentStepWaitMinutes : acc),
    0
  );

  // Count overdue orders in reality
  let actualOverdueOrders = 0;
  let openOrdersCount = 0;
  for (const order of index.orders.values()) {
    if (order.registeredAt > minute) continue;
    const orderParts = order.partIds.map((id) => partsById.get(id)).filter(Boolean) as PartSnapshot[];
    const allInStock =
      orderParts.length > 0 &&
      orderParts.every((p) => p.status === 'stock' || p.status === 'picked-up');
    if (!allInStock) openOrdersCount++;
    if (order.contractDue !== null) {
      const anyOverdue =
        (!allInStock && minute > order.contractDue) ||
        orderParts.some((p) => p.stockAt !== null && p.stockAt > order.contractDue!);
      if (anyOverdue) actualOverdueOrders++;
    }
  }

  const heatArea = areasById.get('area-heat');

  const directorComparison: DirectorVsRealitySnapshot = {
    shift,
    shiftMinute: shift * shiftMinutes,
    traceFrame: matchedFrame,
    directorOpenOrders: matchedFrame?.metrics?.portfolio?.value?.openCount ?? openOrdersCount,
    directorOverdueReported:
      matchedFrame?.metrics?.scheduleRisk?.value?.overdue ?? actualOverdueOrders,
    directorOnTimeReported:
      matchedFrame?.metrics?.scheduleRisk?.value?.onTime ??
      Math.max(0, openOrdersCount - actualOverdueOrders),
    directorOverloadedAreas: matchedFrame?.metrics?.overload?.value?.overloadedCount ?? 0,
    actualQueuedParts: queuedPartsCount,
    actualProcessingParts: processingPartsCount,
    actualStockParts: stockPartsCount,
    actualPickedUpParts: pickedUpPartsCount,
    actualOverdueOrders,
    actualMaxWaitMinutes: maxWaitNow,
    actualTotalWaitMinutes: totalWaitNow,
    furnaceQueuedCount: heatArea?.queueLength ?? 0,
    furnaceActiveCount: heatArea?.activeCount ?? 0,
    bottleneckAreaName: bottleneckAreaId
      ? (areasById.get(bottleneckAreaId)?.area.areaName ?? null)
      : null,
  };

  return {
    minute,
    shift,
    shiftProgressPct,
    areas,
    areasById,
    machines,
    machinesById,
    parts: partSnapshots,
    partsById,
    activePartsCount: queuedPartsCount + processingPartsCount,
    queuedPartsCount,
    processingPartsCount,
    stockPartsCount,
    pickedUpPartsCount,
    maxWaitNow,
    bottleneckAreaId,
    directorComparison,
  };
}

export function formatMinuteLabel(minute: number, shiftMinutes = 720): string {
  const m = Math.max(0, Math.round(minute));
  const shift = Math.floor(m / shiftMinutes) + 1;
  const rem = m % shiftMinutes;
  const hh = String(Math.floor(rem / 60)).padStart(2, '0');
  const mm = String(rem % 60).padStart(2, '0');
  return `Смена ${shift} · ${hh}:${mm}`;
}

export function formatDurationCompact(minutes: number): string {
  const m = Math.round(minutes);
  if (m < 60) return `${m} мин`;
  const h = Math.floor(m / 60);
  const rem = m % 60;
  return rem === 0 ? `${h} ч` : `${h} ч ${rem} м`;
}
