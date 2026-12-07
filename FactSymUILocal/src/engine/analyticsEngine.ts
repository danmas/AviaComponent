import type { AlertItem, AlertThresholds } from '../types/sim';
import type { ShopSnapshot, TimelineIndex } from './replayEngine';

export interface WhatIfExtraCapacity {
  extraCnc: number;
  extraMill: number;
  extraHeat: number;
}

export interface AreaAnalyticsRow {
  areaId: string;
  areaName: string;
  machineClass: string;
  machinesCount: number;
  completedOps: number;
  avgProcessingMin: number;
  avgWaitMin: number;
  maxWaitMin: number;
  totalWaitHours: number;
  utilizationPct: number;
  bottleneckIndex: number; // 0..100
}

export interface OrderForecastRow {
  orderId: string;
  partCount: number;
  completedCount: number;
  contractDue: number | null;
  projectedFinishMinute: number;
  projectedPickupMinute: number;
  slackMinutes: number | null; // positive = margin, negative = projected overrun
  riskLevel: 'on-track' | 'tight' | 'overrun' | 'no-due';
  totalWaitSoFar: number;
  whatIfFinishMinute: number;
  whatIfSavedMinutes: number;
}

export interface EfficiencyAnalytics {
  overallFlowEfficiencyPct: number; // processing / (processing + wait)
  totalProcessingHours: number;
  totalWaitingHours: number;
  projectedOnTimeRatePct: number;
  areaRows: AreaAnalyticsRow[];
  orderForecasts: OrderForecastRow[];
  whatIfInvestmentCost: number;
  whatIfAvgSavedMinutes: number;
  whatIfOverrunReduction: number;
  calibrationNote: string;
}

/**
 * Predictive analytics engine calibrated strictly from observed operation durations
 * (operation-completed.at - operation-started.startedAt) and route baseMinutes.
 * Does NOT divide durations by resource.speed (confirmed informational only in RESPONSE-UI.md).
 * Does NOT assume furnace strictly blocks until 8 pieces accumulate.
 */
export function computeAnalytics(
  index: TimelineIndex,
  snapshot: ShopSnapshot,
  whatIf: WhatIfExtraCapacity
): EfficiencyAnalytics {
  const processingAreas = index.dataset.areas.filter((a) => a.role === 'processing');
  const elapsedMinutes = Math.max(1, snapshot.minute - index.minMinute);

  let totalProcMin = 0;
  let totalWaitMin = 0;

  const areaRows: AreaAnalyticsRow[] = processingAreas.map((area) => {
    const spans = index.operationSpans.filter(
      (sp) => sp.areaId === area.areaId && sp.readyAt <= snapshot.minute
    );
    const completed = spans.filter((sp) => sp.closedAt !== null && sp.closedAt <= snapshot.minute);
    const avgProc =
      completed.length > 0
        ? completed.reduce((s, sp) => s + sp.processingMinutes, 0) / completed.length
        : (index.empiricalDurations.get(`${area.areaId}|*`)?.avg ?? 60);

    const waits = spans.map((sp) => {
      const end = sp.startedAt !== null ? Math.min(sp.startedAt, snapshot.minute) : snapshot.minute;
      return Math.max(0, end - sp.readyAt);
    });
    const sumWait = waits.reduce((s, w) => s + w, 0);
    const avgWait = waits.length > 0 ? sumWait / waits.length : 0;
    const maxWait = waits.length > 0 ? Math.max(...waits) : 0;

    const areaProc = completed.reduce((s, sp) => s + sp.processingMinutes, 0);
    totalProcMin += areaProc;
    totalWaitMin += sumWait;

    const areaSnap = snapshot.areasById.get(area.areaId);
    const utilizationPct = areaSnap?.utilizationPct ?? 0;
    const machinesCount = areaSnap?.machines.length ?? 1;

    // Bottleneck index (0..100) derived from observed waiting pressure + queue + utilization
    const waitPressure = Math.min(1, avgWait / 300);
    const maxWaitPressure = Math.min(1, maxWait / 600);
    const utilPressure = utilizationPct / 100;
    const bottleneckIndex = Math.round(
      Math.min(100, (waitPressure * 0.45 + maxWaitPressure * 0.35 + utilPressure * 0.2) * 100)
    );

    return {
      areaId: area.areaId,
      areaName: area.areaName,
      machineClass: area.machineClassLabel ?? area.machineClass ?? '—',
      machinesCount,
      completedOps: completed.length,
      avgProcessingMin: Math.round(avgProc),
      avgWaitMin: Math.round(avgWait),
      maxWaitMin: Math.round(maxWait),
      totalWaitHours: Number((sumWait / 60).toFixed(1)),
      utilizationPct,
      bottleneckIndex,
    };
  });

  areaRows.sort((a, b) => b.bottleneckIndex - a.bottleneckIndex);

  const areaRowById = new Map(areaRows.map((r) => [r.areaId, r]));

  // Estimate extra capacity multiplier per area
  const getCapacityFactor = (areaId: string, baseMachines: number): number => {
    let extra = 0;
    if (areaId === 'area-cnc-turn') extra = whatIf.extraCnc;
    if (areaId === 'area-mill') extra = whatIf.extraMill;
    if (areaId === 'area-heat') extra = whatIf.extraHeat;
    if (extra <= 0) return 1;
    return baseMachines / (baseMachines + extra);
  };

  // Forecast order completion ETA based on current snapshot & empirically calibrated durations
  const orderForecasts: OrderForecastRow[] = [];

  for (const order of index.orders.values()) {
    if (order.registeredAt > snapshot.minute) continue;

    let maxPartFinish = snapshot.minute;
    let maxWhatIfFinish = snapshot.minute;
    let completedCount = 0;
    let totalWaitSoFar = 0;

    for (const partId of order.partIds) {
      const partLife = index.parts.get(partId);
      if (!partLife) continue;
      const partSnap = snapshot.partsById.get(partId);

      if (partSnap && (partSnap.status === 'stock' || partSnap.status === 'picked-up')) {
        completedCount++;
        const doneAt = partSnap.stockAt ?? snapshot.minute;
        maxPartFinish = Math.max(maxPartFinish, doneAt);
        maxWhatIfFinish = Math.max(maxWhatIfFinish, doneAt);
        totalWaitSoFar += partSnap.cumulativeWaitMinutes;
        continue;
      }

      totalWaitSoFar += partSnap?.cumulativeWaitMinutes ?? 0;

      // Project remaining steps from current sequence onwards
      let eta = snapshot.minute;
      let etaWhatIf = snapshot.minute;
      const startSeq = partSnap ? partSnap.sequence : 0;

      for (let seq = startSeq; seq < partLife.steps.length; seq++) {
        const step = partLife.steps[seq];
        if (step.machineClass === null) continue; // warehouse step has 0 processing

        const emp =
          index.empiricalDurations.get(`${step.areaId}|${partLife.typeId}`)?.avg ??
          index.empiricalDurations.get(`${step.areaId}|*`)?.avg ??
          step.baseMinutes;

        const areaSnap = snapshot.areasById.get(step.areaId);
        const baseMachines = Math.max(1, areaSnap?.machines.length ?? 1);
        const capFactor = getCapacityFactor(step.areaId, baseMachines);

        if (partSnap && seq === partSnap.sequence && partSnap.status === 'processing') {
          const remaining = Math.max(0, emp * (1 - partSnap.stepProgress));
          eta += remaining;
          etaWhatIf += remaining;
        } else {
          // Estimate queue delay at this area from live queue depth & observed average wait
          const queueAhead =
            partSnap && seq === partSnap.sequence
              ? Math.max(0, (areaSnap?.queueLength ?? 1) - 1)
              : areaSnap?.queueLength ?? 0;
          const observedAvgWait = areaRowById.get(step.areaId)?.avgWaitMin ?? 0;

          let estQueueDelay = 0;
          if (step.machineClass === 'charge') {
            // Furnace runs parallel up to chargePieces (8), wait depends on current furnace remaining cycle
            const furnace = areaSnap?.machines[0];
            if (furnace && furnace.busy) {
              estQueueDelay = Math.round(1440 * (1 - furnace.activeProgress));
            } else {
              estQueueDelay = Math.min(180, observedAvgWait * 0.4);
            }
          } else {
            estQueueDelay = (queueAhead * emp) / baseMachines * 0.65 + observedAvgWait * 0.25;
          }

          eta += estQueueDelay + emp;
          etaWhatIf += estQueueDelay * capFactor + emp;
        }
      }

      maxPartFinish = Math.max(maxPartFinish, Math.round(eta));
      maxWhatIfFinish = Math.max(maxWhatIfFinish, Math.round(etaWhatIf));
    }

    const slackMinutes =
      order.contractDue !== null ? Math.round(order.contractDue - maxPartFinish) : null;
    const riskLevel: OrderForecastRow['riskLevel'] =
      slackMinutes === null
        ? 'no-due'
        : slackMinutes < 0
          ? 'overrun'
          : slackMinutes < 360
            ? 'tight'
            : 'on-track';

    orderForecasts.push({
      orderId: order.orderId,
      partCount: order.partIds.length,
      completedCount,
      contractDue: order.contractDue,
      projectedFinishMinute: maxPartFinish,
      projectedPickupMinute: maxPartFinish + 360,
      slackMinutes,
      riskLevel,
      totalWaitSoFar,
      whatIfFinishMinute: maxWhatIfFinish,
      whatIfSavedMinutes: Math.max(0, maxPartFinish - maxWhatIfFinish),
    });
  }

  orderForecasts.sort((a, b) => {
    const aSlack = a.slackMinutes ?? 999999;
    const bSlack = b.slackMinutes ?? 999999;
    return aSlack - bSlack;
  });

  const dueOrders = orderForecasts.filter((o) => o.contractDue !== null);
  const onTimeProjected = dueOrders.filter((o) => (o.slackMinutes ?? 0) >= 0).length;
  const projectedOnTimeRatePct =
    dueOrders.length > 0 ? Math.round((onTimeProjected / dueOrders.length) * 100) : 100;

  const overrunBefore = dueOrders.filter((o) => (o.slackMinutes ?? 0) < 0).length;
  const overrunAfter = dueOrders.filter(
    (o) => o.contractDue !== null && o.whatIfFinishMinute > o.contractDue
  ).length;

  const whatIfInvestmentCost =
    whatIf.extraCnc * 20000 + whatIf.extraMill * 20000 + whatIf.extraHeat * 45000;
  const whatIfAvgSavedMinutes =
    orderForecasts.length > 0
      ? Math.round(
          orderForecasts.reduce((s, o) => s + o.whatIfSavedMinutes, 0) / orderForecasts.length
        )
      : 0;

  const totalFlow = totalProcMin + totalWaitMin;
  const overallFlowEfficiencyPct =
    totalFlow > 0 ? Math.round((totalProcMin / totalFlow) * 100) : 100;

  return {
    overallFlowEfficiencyPct,
    totalProcessingHours: Number((totalProcMin / 60).toFixed(1)),
    totalWaitingHours: Number((totalWaitMin / 60).toFixed(1)),
    projectedOnTimeRatePct,
    areaRows,
    orderForecasts,
    whatIfInvestmentCost,
    whatIfAvgSavedMinutes,
    whatIfOverrunReduction: Math.max(0, overrunBefore - overrunAfter),
    calibrationNote: `Калибровка по факту событий (elapsed ${Math.round(elapsedMinutes)} мин): без деления на speed, цикл печи 1440 мин, отгрузка со склада +360 мин.`,
  };
}

/**
 * Generates client-side operational alerts strictly from factual event telemetry.
 * Never fabricates equipment breakdowns (not present in model events).
 */
export function evaluateAlerts(
  snapshot: ShopSnapshot,
  analytics: EfficiencyAnalytics,
  thresholds: AlertThresholds
): AlertItem[] {
  const alerts: AlertItem[] = [];

  // 1. Queue length saturation alerts
  for (const areaSnap of snapshot.areas) {
    if (areaSnap.area.role !== 'processing') continue;
    if (areaSnap.queueLength >= thresholds.queueLength) {
      alerts.push({
        id: `queue-${areaSnap.area.areaId}-s${snapshot.shift}`,
        at: Math.round(snapshot.minute),
        severity: areaSnap.queueLength >= thresholds.queueLength + 3 ? 'critical' : 'warning',
        category: 'queue',
        title: `Очередь на участке «${areaSnap.area.areaName}»: ${areaSnap.queueLength} дет.`,
        detail: `Макс. ожидание сейчас ${areaSnap.maxCurrentWait} мин, активных в работе: ${areaSnap.activeCount}.`,
        areaId: areaSnap.area.areaId,
      });
    }
  }

  // 2. Part excessive wait alerts
  const longWaitingParts = snapshot.parts
    .filter((p) => p.status === 'queued' && p.currentStepWaitMinutes >= thresholds.waitMinutes)
    .sort((a, b) => b.currentStepWaitMinutes - a.currentStepWaitMinutes)
    .slice(0, 6);

  for (const part of longWaitingParts) {
    alerts.push({
      id: `wait-${part.partId}-${part.sequence}`,
      at: Math.round(snapshot.minute),
      severity:
        part.currentStepWaitMinutes >= thresholds.waitMinutes * 2 ? 'critical' : 'warning',
      category: 'wait',
      title: `Пролеживание детали ${part.partId}: ${part.currentStepWaitMinutes} мин`,
      detail: `Участок «${part.areaName}», заказ ${part.orderId}, партия ${part.batchId}.`,
      areaId: part.areaId,
      partId: part.partId,
      orderId: part.orderId,
    });
  }

  // 3. Deadline risk & overrun alerts
  for (const ord of analytics.orderForecasts) {
    if (ord.contractDue === null || ord.completedCount === ord.partCount) continue;
    if (ord.slackMinutes !== null && ord.slackMinutes < thresholds.deadlineRiskMinutes) {
      const isOverrun = ord.slackMinutes < 0;
      alerts.push({
        id: `deadline-${ord.orderId}-s${snapshot.shift}`,
        at: Math.round(snapshot.minute),
        severity: isOverrun ? 'critical' : 'warning',
        category: 'deadline',
        title: isOverrun
          ? `Прогноз срыва срока по ${ord.orderId} (+${Math.abs(ord.slackMinutes)} мин)`
          : `Минимальный запас срока по ${ord.orderId} (${ord.slackMinutes} мин)`,
        detail: `Готово ${ord.completedCount} из ${ord.partCount} дет. Срок договора: мин. ${ord.contractDue}, прогноз: мин. ${ord.projectedFinishMinute}.`,
        orderId: ord.orderId,
      });
    }
  }

  // 4. Warehouse stock pickup ready alerts (+360 min after part-stock)
  const stockWaitingPickup = snapshot.parts.filter(
    (p) => p.status === 'stock' && p.pickupRemainingMinutes !== null && p.pickupRemainingMinutes <= 60
  );
  if (stockWaitingPickup.length > 0) {
    alerts.push({
      id: `pickup-ready-s${snapshot.shift}-${stockWaitingPickup.length}`,
      at: Math.round(snapshot.minute),
      severity: 'info',
      category: 'pickup',
      title: `Готово к отгрузке со склада ГП: ${stockWaitingPickup.length} дет.`,
      detail: `Истекает 360-минутное окно комплектации после сдачи на склад.`,
      areaId: 'area-fg',
    });
  }

  return alerts;
}
