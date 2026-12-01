import { markByDiscipline } from '../contract/discipline.ts';
import { parseEventV1 } from '../contract/v1/events.ts';
import { createRng } from '../contract/rng.ts';
import { pieces } from '../contract/quantity.ts';
import { assertStandInSpec, CONTRACT_STAND } from '../contract/stand.ts';
import { inShift, instant, SHIFT_MINUTES, shiftWindow, type SimInstant } from '../contract/time.ts';
import { quantity, type AnyQuantity, type UnitKind } from '../contract/units.ts';
import { launchBatch } from '../plant/batch.ts';
import { MACHINE_MTBF_BUSY_MINUTES, REPAIR_MINUTES, runShop, type PriorityOrder, type ScheduledLaunch, type ShopCompletion, type ShopStart } from '../plant/engine.ts';
import { occupationMinutes } from '../plant/occupation.ts';
import { AREAS, partTypeById, routeStepOf, type Area } from '../plant/stand.ts';
import { addDowntime, createShop, type PlantState } from '../plant/state.ts';
import { orderDecisionRecord, type DecisionRecord } from '../system/journal.ts';
import {
  applyPreparation,
  openPreparation,
  type PreparationInput,
  type PreparationState,
} from '../system/preparation.ts';
import { appendVersion, approveShift, type PlanVersion, type ShiftSnapshot } from '../system/plan.ts';
import {
  acceptedShift,
  fourMetrics,
  type AcceptedShiftValue,
  type MetricId,
  type MetricResult,
  type OverloadValue,
  type PortfolioValue,
  type ScheduleRiskValue,
} from '../system/metrics.ts';
import type { AreaLoadRecord, FactRecord, NormRecord, OrderRecord, PlanDateRecord, RouteCardOperation, SystemRecords } from '../system/types.ts';
import {
  BATCH_PIECES,
  BREAKDOWN_RESOURCE,
  BREAKDOWN_UNTIL,
  ordersFor,
  type StandOrder,
} from './catalog.ts';
import { disciplineDecision, EXPECTED, LEVEL_RULES, type LevelName, type OverlayName } from './levels.ts';

const ORDER_NORM_HOURS = 6;
const OPERATION_NORM_HOURS = 1;

/** Замер до правил цеха: отчёт clean/none, seed 42, 37 записей. */
const COMPLETION_BASELINE_BYTES = 9300;
const COMPLETION_GROWTH_LIMIT = 3;

interface StepRef {
  readonly sequence: number;
  readonly area: Area;
}

interface QueueRow {
  readonly operationId: string;
  readonly areaId: string;
  /** Часы на одну деталь этого типа — из маршрута типа, не от участка. */
  readonly effort: AnyQuantity;
  readonly norm: NormRecord['norm'];
}


/** Тип деталей партии из каталога заказов. */
function typeOfBatchFromCatalog(order: StandOrder, batchId: string): string {
  const row = order.batchTypes[batchId];
  if (row === undefined) {
    throw new Error(`У партии «${batchId}» не задан тип деталей.`);
  }
  return row.typeId;
}

/** Размер партии из каталога. Атрибут, не константа стенда. */
function partsInBatchCatalog(order: StandOrder, batchId: string): number {
  const row = order.batchTypes[batchId];
  if (row === undefined) {
    throw new Error(`У партии «${batchId}» не задан размер.`);
  }
  return row.pieces;
}

export interface RunReport {
  readonly seed: number;
  readonly level: LevelName;
  readonly overlay: OverlayName;
  readonly expected: { readonly orders: number; readonly loadAreas: number; readonly marks: number };
  readonly parameters: {
    readonly horizonShifts: number;
    readonly batchPieces: number;
    readonly mtbfBusyMinutes: number;
    readonly repairMinutes: number;
    readonly outsideShare: number;
  };
  readonly contractEventCount: number;
  readonly failureBusyMinute: readonly { readonly resourceId: string; readonly busyMinute: number }[];
  readonly downtimes: readonly {
    readonly id: string;
    readonly resourceId: string;
    readonly from: number;
    readonly until: number | null;
    readonly reason: string;
  }[];
  readonly shopCompletions: readonly {
    readonly operationId: string;
    readonly at: number;
    readonly done: number;
    readonly scrap: number;
    readonly warehouse: boolean;
  }[];
  readonly firstStarts: readonly { readonly resourceId: string; readonly operationId: string; readonly at: number }[];
  readonly notes: readonly { readonly operationId: string; readonly note: 'paper' | 'skip'; readonly at: number }[];
  readonly facts: readonly { readonly operationId: string; readonly trueTime: number; readonly recordTime: number }[];
  readonly shifts: readonly {
    readonly index: number;
    readonly shopReady: readonly string[];
    readonly shopCompleted: readonly string[];
    readonly recordedFacts: readonly string[];
  }[];
  readonly acceptedByShift: readonly { readonly index: number; readonly normHours: number; readonly operationIds: readonly string[] }[];
  readonly warehouseOrders: readonly string[];
  readonly metrics: {
    readonly portfolio: { readonly openCount: number; readonly remainderNormHours: number; readonly ordersWithoutNorm: number; readonly coverage: number };
    readonly overload: { readonly overloadedCount: number; readonly coverage: number };
    readonly acceptedShift: { readonly shiftIndex: number; readonly normHours: number; readonly coverage: number };
    readonly scheduleRisk: { readonly overdue: number; readonly onTime: number; readonly unevaluated: number; readonly coverage: number };
  };
}

/** Решение руководителя по поступившему заказу. В отчёт прогона не входит. */
export interface OrderChoice {
  readonly type: 'accept-order' | 'defer-order';
  readonly orderId: string;
  readonly at: number;
  readonly basisMetric: MetricId;
}

export interface RunResult {
  readonly report: RunReport;
  readonly reportJson: string;
  readonly shop: PlantState;
  readonly records: SystemRecords;
  readonly snapshots: readonly ShiftSnapshot[];
  readonly versions: readonly PlanVersion[];
  readonly starts: readonly ShopStart[];
  readonly decisionJournal: readonly DecisionRecord[];
  readonly contractEvents: readonly unknown[];
  /** Порции закрытия, как их записал цех. В отчёт не входят: отчёт их группирует. */
  readonly completions: readonly ShopCompletion[];
}

function processingSteps(): readonly StepRef[] {
  return AREAS.map((area, sequence) => ({ area, sequence })).filter((item) => item.area.role.role === 'processing');
}

function amountOf(kind: UnitKind, amount: number): AnyQuantity {
  switch (kind) {
    case 'machine-hour':
      return quantity('machine-hour', amount);
    case 'person-hour':
      return quantity('person-hour', amount);
    case 'charge-day':
      return quantity('charge-day', amount);
    case 'norm-hour':
      return quantity('norm-hour', amount);
    case 'furnace-hour':
      return quantity('furnace-hour', amount);
  }
}

/**
 * Мощность участка за смену.
 *
 * Загрузка участка больше не свойство паспорта: время живёт в типе. Мощность
 * берётся по единице участка — часы станка или человека, сутки садки печи.
 */
function capacityOf(area: Area): AnyQuantity {
  const kind = defaultUnitOf(area.areaId);
  if (kind === 'machine-hour' || kind === 'person-hour') {
    return amountOf(kind, 12);
  }
  if (kind === 'charge-day') {
    return amountOf('charge-day', 0.5);
  }
  throw new Error(`Для единицы «${kind}» нет мощности смены.`);
}

/** Единица участка по его роли. Склад нормы не имеет. */
function defaultUnitOf(areaId: string): UnitKind {
  const area = AREAS.find((item) => item.areaId === areaId);
  if (area === undefined || area.role.role !== 'processing') {
    throw new Error(`У участка «${areaId}» нет единицы загрузки.`);
  }
  return area.role.machineClass === 'charge' ? 'charge-day' : area.role.machineClass === 'discrete' ? 'machine-hour' : 'person-hour';
}

function byText(left: string, right: string): number {
  if (left < right) {
    return -1;
  }
  if (left > right) {
    return 1;
  }
  return 0;
}

export function groupCompletions<T extends {
  readonly operationId: string;
  readonly at: number;
  readonly done: number;
  readonly scrap: number;
  readonly warehouse: boolean;
}>(rows: readonly T[]): T[] {
  const grouped = new Map<string, T>();
  for (const row of rows) {
    const prev = grouped.get(row.operationId);
    if (prev === undefined) {
      grouped.set(row.operationId, { ...row });
      continue;
    }
    grouped.set(row.operationId, {
      ...prev,
      at: Math.max(prev.at, row.at),
      done: prev.done + row.done,
      scrap: prev.scrap + row.scrap,
      warehouse: prev.warehouse || row.warehouse,
    });
  }
  return [...grouped.values()].sort(
    (left, right) => left.at - right.at || byText(left.operationId, right.operationId),
  );
}

/**
 * Участки маршрута типа по порядку шагов. Склад идёт последним.
 *
 * Живёт в `run/`, потому что каталог типов — часть предприятия, а модуль
 * Системы импортировать его не вправе (граница миров в contract/boundary.ts).
 */
function routeAreasOfType(typeId: string): readonly string[] {
  return partTypeById(typeId).route.map((step) => step.areaId);
}

function orderStatus(order: StandOrder): OrderRecord['status'] {
  return order.material && order.designDoc && order.norms ? 'in-production' : 'dse';
}

export function runStand(input: {
  readonly seed: number;
  readonly level: LevelName;
  readonly overlay: OverlayName;
  /** Горизонт прогона. По умолчанию — значение стенда. Диапазон 1..horizonShiftsMax. */
  readonly horizonShifts?: number;
  /** Решения о приоритете, действующие с момента appliedAt. */
  readonly priority?: readonly PriorityOrder[];
  /** Принять или отложить заказ. Пусто — решает только признак каталога. */
  readonly orderChoices?: readonly OrderChoice[];
  /** Каталог вместо стенда. Нужен проверке ворот, эталон его не передаёт. */
  readonly catalog?: readonly StandOrder[];
  /** Закрытие этапов ролями. На заявку `preparation: 'done'` отклоняется. */
  readonly preparationActions?: readonly PreparationInput[];
}): RunResult {
  assertStandInSpec();
  const horizon = input.horizonShifts ?? CONTRACT_STAND.horizonShifts;
  if (!Number.isInteger(horizon) || horizon < 1 || horizon > CONTRACT_STAND.horizonShiftsMax) {
    throw new Error(`Горизонт прогона — целое число от 1 до ${CONTRACT_STAND.horizonShiftsMax} смен.`);
  }
  const rule = LEVEL_RULES[input.level];
  const catalog = input.catalog ?? ordersFor(input.level, input.overlay);
  const choices = input.orderChoices ?? [];
  const openStates = new Map<string, PreparationState>();
  const steps = processingSteps();
  const horizonEnd = horizon * SHIFT_MINUTES;
  let contractEventCount = 0;
  const contractEvents: unknown[] = [];

  function launchMinuteOf(order: StandOrder): number | null {
    if (order.preparation === 'open') {
      return openStates.get(order.id)?.launchedAt ?? null;
    }
    if (order.acceptedByDefault) {
      return order.arrivesAt;
    }
    let accepted: number | null = null;
    for (const choice of choices) {
      if (choice.orderId !== order.id || choice.type !== 'accept-order') {
        continue;
      }
      if (accepted === null || choice.at < accepted) {
        accepted = choice.at;
      }
    }
    return accepted;
  }

  function takenBy(order: StandOrder, at: number): boolean {
    const minute = launchMinuteOf(order);
    return minute !== null && minute <= at;
  }

  for (const choice of choices) {
    const order = catalog.find((item) => item.id === choice.orderId);
    if (order === undefined) {
      throw new Error(`Решение по неизвестному заказу «${choice.orderId}».`);
    }
    if (order.acceptedByDefault) {
      throw new Error(`Заказ «${order.id}» уже принят каталогом.`);
    }
    if (choice.at < order.arrivesAt) {
      throw new Error(`Заказ «${order.id}» ещё не поступил к минуте ${choice.at}.`);
    }
  }

  function accept(raw: unknown): void {
    parseEventV1(raw);
    contractEvents.push(raw);
    contractEventCount += 1;
  }

  const orders: OrderRecord[] = [];
  const norms: NormRecord[] = [];

  for (const action of input.preparationActions ?? []) {
    const target = catalog.find((item) => item.id === action.orderId);
    if (target === undefined) {
      throw new Error(`Решение подготовки по неизвестной заявке «${action.orderId}».`);
    }
    if (target.preparation === 'done') {
      throw new Error(`Заявка «${target.id}» уже подготовлена. Ворота для остальных от этого не отменяются.`);
    }
    if (target.arrivesAt >= horizonEnd) {
      throw new Error(`Заявка «${target.id}» не входит в горизонт прогона.`);
    }
  }

  function recordOpenOrder(order: StandOrder): void {
    const recordedAt = order.arrivesAt;
    accept({
      version: 1,
      type: 'order-registered',
      author: 'commercial',
      flow: 'into-system',
      orderId: order.id,
      recordedAt,
    });
    if (order.designDoc) {
      accept({
        version: 1,
        type: 'design-doc-recorded',
        author: 'archivist',
        flow: 'into-system',
        orderId: order.id,
        recordedAt,
      });
    }
    if (order.material) {
      accept({
        version: 1,
        type: 'material-arrived',
        author: 'storekeeper',
        flow: 'into-system',
        orderId: order.id,
        trueTime: recordedAt,
        recordTime: recordedAt,
      });
    }
    let state = openPreparation(order.id);
    const actions = (input.preparationActions ?? [])
      .filter((action) => action.orderId === order.id)
      .sort((left, right) => left.at - right.at);
    for (const action of actions) {
      if (action.at < order.arrivesAt) {
        throw new Error(`Заявка «${order.id}» ещё не поступила к минуте ${action.at}.`);
      }
      // Маршрут типа из каталога типов подставляется здесь: Система не читает
      // предприятие, поэтому резолвер передаётся снаружи.
      const withRoute = action.routeOfType === undefined && action.source === 'catalog'
        ? { ...action, routeOfType: routeAreasOfType }
        : action;
      const step = applyPreparation(state, withRoute);
      state = step.state;
      for (const raw of step.events) {
        accept(raw);
      }
    }
    openStates.set(order.id, state);
    const launched = state.launchedAt;
    const inHorizon = launched !== null && launched < horizonEnd;
    const status = state.status === 'archive'
      ? 'archive'
      : inHorizon && order.material && order.designDoc && state.norms.length > 0
        ? 'in-production'
        : state.status;
    orders.push({
      id: order.id,
      status,
      stage: state.stage,
      contractDue: order.contractDue === null ? null : instant(order.contractDue),
    });
    if (state.norms.length === 0) {
      return;
    }
    norms.push({ orderId: order.id, operationId: null, norm: quantity('norm-hour', ORDER_NORM_HOURS) });
    for (const row of state.norms) {
      norms.push({ orderId: order.id, operationId: row.operationId, norm: quantity('norm-hour', row.normHours) });
    }
  }

  for (const order of catalog) {
    if (order.arrivesAt >= horizonEnd) {
      continue;
    }
    if (order.preparation === 'open') {
      recordOpenOrder(order);
      continue;
    }
    const recordedAt = order.arrivesAt;
    const launched = launchMinuteOf(order);
    accept({
      version: 1,
      type: 'order-registered',
      author: 'commercial',
      flow: 'into-system',
      orderId: order.id,
      recordedAt,
    });
    accept({
      version: 1,
      type: 'route-approved',
      author: 'technologist',
      flow: 'into-system',
      orderId: order.id,
      recordedAt,
    });
    orders.push({
      id: order.id,
      status: launched !== null && launched < horizonEnd ? orderStatus(order) : 'unparsed',
      stage: launched !== null && launched < horizonEnd ? 'in-production' : 'ready',
      contractDue: order.contractDue === null ? null : instant(order.contractDue),
    });
    if (order.designDoc) {
      accept({
        version: 1,
        type: 'design-doc-recorded',
        author: 'archivist',
        flow: 'into-system',
        orderId: order.id,
        recordedAt,
      });
    }
    if (order.material) {
      accept({
        version: 1,
        type: 'material-arrived',
        author: 'storekeeper',
        flow: 'into-system',
        orderId: order.id,
        trueTime: recordedAt,
        recordTime: recordedAt,
      });
    }
    if (!order.norms) {
      continue;
    }
    norms.push({ orderId: order.id, operationId: null, norm: quantity('norm-hour', ORDER_NORM_HOURS) });
    for (const batchId of order.batchIds) {
      // Норма назначается на деталь, а не на партию: единица работы теперь
      // деталь, и операция принадлежит ей. Маршрут берётся у типа партии.
      const type = partTypeById(typeOfBatchFromCatalog(order, batchId));
      const count = partsInBatchCatalog(order, batchId);
      for (let index = 1; index <= count; index += 1) {
        const partId = `${batchId}-д${index}`;
        type.route.forEach((step, sequence) => {
          if (step.effort === null) {
            return;
          }
          const operationId = `${partId}-оп-${sequence}`;
          accept({
            version: 1,
            type: 'norm-assigned',
            author: 'normer',
            flow: 'into-system',
            orderId: order.id,
            operationId,
            normHours: OPERATION_NORM_HOURS,
            recordedAt,
          });
          norms.push({ orderId: order.id, operationId, norm: quantity('norm-hour', OPERATION_NORM_HOURS) });
        });
      }
    }
  }

  let shop = createShop();
  const dueByBatch = new Map<string, number | null>();
  const launches: ScheduledLaunch[] = [];
  for (const order of catalog) {
    if (order.arrivesAt >= horizonEnd) {
      continue;
    }
    if (order.preparation === 'open') {
      const state = openStates.get(order.id);
      const atLaunch = state?.launchedAt ?? null;
      if (state !== undefined && atLaunch !== null && atLaunch < horizonEnd) {
        for (const line of state.lines) {
          dueByBatch.set(line.batchId, order.contractDue);
          const batch = {
            id: line.batchId,
            orderId: order.id,
            typeId: line.typeId,
            qty: pieces(line.pieces),
            materialReady: order.material,
            designDocReady: order.designDoc,
          };
          if (atLaunch === 0) {
            shop = launchBatch(shop, batch);
          } else {
            launches.push({ at: atLaunch, due: order.contractDue, batch });
          }
        }
      }
      continue;
    }
    for (const batchId of order.batchIds) {
      dueByBatch.set(batchId, order.contractDue);
    }
    const atLaunch = launchMinuteOf(order);
    if (atLaunch === null || atLaunch >= horizonEnd) {
      continue;
    }
    for (const batchId of order.batchIds) {
      const typeId = typeOfBatchFromCatalog(order, batchId);
      const qty = pieces(partsInBatchCatalog(order, batchId));
      const batch = {
        id: batchId,
        orderId: order.id,
        typeId,
        qty,
        materialReady: order.material,
        designDocReady: order.designDoc,
      };
      if (atLaunch === 0) {
        shop = launchBatch(shop, batch);
      } else {
        launches.push({ at: atLaunch, due: order.contractDue, batch });
      }
    }
  }
  if (input.overlay === 'breakdown') {
    shop = addDowntime(shop, {
      id: 'scripted-breakdown',
      resourceId: BREAKDOWN_RESOURCE,
      from: instant(0),
      until: instant(BREAKDOWN_UNTIL),
      reason: 'breakdown',
    });
  }

  const rng = createRng(input.seed);
  const controlRng = createRng(input.seed);
  const shopRun = runShop({
    shop,
    dueByBatch,
    seed: input.seed,
    rng,
    controlRng,
    controlEnabled: input.overlay === 'scrap',
    horizonShifts: horizon,
    ...(input.priority === undefined ? {} : { priority: input.priority }),
    ...(launches.length === 0 ? {} : { launches }),
  });

  const batchOrder = new Map<string, string>();
  for (const order of catalog) {
    for (const batchId of order.batchIds) {
      batchOrder.set(batchId, order.id);
    }
    const prepared = openStates.get(order.id);
    if (prepared !== undefined) {
      for (const line of prepared.lines) {
        batchOrder.set(line.batchId, order.id);
      }
    }
  }
  function orderIdOf(batchId: string): string {
    const orderId = batchOrder.get(batchId);
    if (!orderId) {
      throw new Error(`Партия «${batchId}» без заявки.`);
    }
    return orderId;
  }

  const facts: FactRecord[] = [];
  const cards: RouteCardOperation[] = [];
  const notes: { operationId: string; note: 'paper' | 'skip'; at: number }[] = [];

  for (const completion of shopRun.completions) {
    if (!completion.final) {
      continue;
    }
    if (completion.warehouse) {
      accept({
        version: 1,
        type: 'finished-goods-received',
        author: 'storekeeper',
        flow: 'into-system',
        orderId: orderIdOf(completion.batchId),
        trueTime: completion.at,
        recordTime: completion.at,
      });
      continue;
    }
    const draw = rule.outsideShare > 0 ? rng() : null;
    const decision = disciplineDecision(rule, draw);
    if (decision.miss !== null) {
      notes.push({ operationId: completion.operationId, note: decision.miss, at: completion.at });
      continue;
    }
    const outcome = markByDiscipline({
      operationId: completion.operationId,
      trueTime: instant(completion.at),
      piecesDone: completion.cumulativeDone,
      piecesScrap: completion.cumulativeScrap,
      discipline: decision.discipline,
    });
    if (outcome.systemEvent === null) {
      throw new Error('Записанная отметка не создала событие.');
    }
    accept(outcome.systemEvent);
    facts.push({
      id: `fact-${completion.operationId}`,
      orderId: orderIdOf(completion.batchId),
      operationId: completion.operationId,
      author: 'master',
      trueTime: instant(outcome.systemEvent.trueTime),
      recordTime: instant(outcome.systemEvent.recordTime),
    });
    cards.push({
      operationId: completion.operationId,
      technology: null,
      production: null,
      control: null,
      totals: { done: pieces(completion.cumulativeDone), scrap: pieces(completion.cumulativeScrap) },
    });
  }

  function factVisible(operationId: string, at: number): boolean {
    return facts.some((fact) => fact.operationId === operationId && fact.recordTime <= at);
  }


  /** Тип деталей партии по состоянию цеха. */
  function typeOfBatch(batchId: string): string {
    const batch = shop.batches.find((item) => item.id === batchId);
    if (batch === undefined) {
      throw new Error(`Партия «${batchId}» не найдена в цехе.`);
    }
    return batch.typeId;
  }

  /** Первая деталь партии: план ПДО строится по одной детали партии. */
  function firstPartOf(batchId: string): string | null {
    const part = shop.parts.find((item) => item.batchId === batchId);
    return part === undefined ? null : part.id;
  }

  /** Сколько деталей в партии сейчас. */
  function partsInBatch(batchId: string): number {
    return shop.parts.filter((item) => item.batchId === batchId).length;
  }

  function knownQueue(at: number): QueueRow[] {
    const rows: QueueRow[] = [];
    for (const order of catalog) {
      if (order.arrivesAt > at || !takenBy(order, at)) {
        continue;
      }
      if (!order.material || !order.designDoc || !order.norms) {
        continue;
      }
      for (const batchId of order.batchIds) {
        // Маршрут берётся у типа деталей партии. Тип читается из каталога, а не
        // из цеха: партия поступившего заказа может быть ещё не запущена.
        const type = partTypeById(typeOfBatchFromCatalog(order, batchId));
        type.route.forEach((step, sequence) => {
          if (step.effort === null) {
            return;
          }
          // Операции теперь на деталь: в очереди ПДО показывается первая
          // деталь партии — план строится по партии, а не по штукам.
          const partId = firstPartOf(batchId);
          if (partId === null) {
            return;
          }
          const operationId = `${partId}-оп-${sequence}`;
          const norm = norms.find((row) => row.operationId === operationId);
          if (!norm) {
            return;
          }
          if (factVisible(operationId, at)) {
            return;
          }
          if (sequence > 0 && !factVisible(`${partId}-оп-${sequence - 1}`, at)) {
            return;
          }
          rows.push({ operationId, areaId: step.areaId, effort: step.effort, norm: norm.norm });
        });
      }
    }
    return rows;
  }

  function calculatedDue(order: StandOrder, at: number): SimInstant | null {
    if (order.contractDue === null || !order.norms || !order.material || !order.designDoc) {
      return null;
    }
    let minutes = 0;
    for (const batchId of order.batchIds) {
      const type = partTypeById(typeOfBatchFromCatalog(order, batchId));
      // Время считается по каталогу, а не по цеху: партия поступившего заказа
      // может быть ещё не запущена, и плановый срок обязан быть всё равно.
      // Время партии — норма типа на ОДНУ деталь, умноженная на число деталей.
      // `step.effort` уже задан на деталь: переводить часы в минуты второй раз
      // не нужно, двойной счёт давал срок раньше договорного.
      const count = partsInBatchCatalog(order, batchId);
      for (const step of type.route) {
        if (step.effort === null) {
          continue;
        }
        minutes += Math.round(occupationMinutes(step.effort) * count);
      }
    }
    return instant(at + minutes);
  }

  let history: readonly PlanVersion[] = [];
  const snapshots: ShiftSnapshot[] = [];
  let areaLoads: AreaLoadRecord[] = [];
  for (let index = 0; index < horizon; index += 1) {
    const at = index * SHIFT_MINUTES;
    const version: PlanVersion = {
      id: `plan-shift-${index}`,
      createdAt: instant(at),
      reason: 'утверждение смены',
      orderDue: catalog.filter((order) => order.arrivesAt <= at).map((order) => ({
        orderId: order.id,
        calculatedDue: calculatedDue(order, at),
      })),
    };
    history = appendVersion(history, version);
    const queue = knownQueue(at);
    const snapshot = approveShift(version, {
      id: `shift-${index}`,
      shiftIndex: index,
      approvedAt: instant(at),
      sourceVersionId: version.id,
      lines: queue.map((row) => ({ operationId: row.operationId, norm: row.norm })),
    });
    snapshots.push(snapshot);
    accept({
      version: 1,
      type: 'plan-issued',
      author: 'pdo',
      flow: 'into-plant',
      versionId: version.id,
      issuedAt: at,
    });
    accept({
      version: 1,
      type: 'shift-task-issued',
      author: 'pdo',
      flow: 'into-plant',
      snapshotId: snapshot.id,
      issuedAt: at,
    });
    areaLoads = steps.map((item) => {
      const rows = queue.filter((row) => row.areaId === item.area.areaId);
      const sample = rows[0];
      // Участок без строк в очереди всё равно попадает в реестр: загрузка
      // берётся по единице первой строки, иначе нечего показать.
      const kind = sample === undefined ? defaultUnitOf(item.area.areaId) : sample.effort.kind;
      const amount = rows.reduce((sum, row) => sum + row.effort.amount, 0);
      return {
        areaId: item.area.areaId,
        areaName: item.area.areaName,
        capacity: capacityOf(item.area),
        plan: amountOf(kind, amount),
        queue: amountOf(kind, amount),
      };
    });
  }

  const planDates: PlanDateRecord[] = [];
  for (const version of history) {
    for (const row of version.orderDue) {
      planDates.push({
        orderId: row.orderId,
        versionId: version.id,
        createdAt: version.createdAt,
        calculatedDue: row.calculatedDue,
      });
    }
  }

  const records: SystemRecords = { orders, norms, facts, areaLoads, planDates, cards };
  const levelArgs = {
    orders: orders.length,
    areas: EXPECTED.loadAreas,
    shiftFacts: EXPECTED.marks,
  };
  const lastWindow = shiftWindow(horizon - 1, horizon);
  const metrics = fourMetrics(records, levelArgs, lastWindow);
  const acceptedByShift = [];
  for (let index = 0; index < horizon; index += 1) {
    const window = shiftWindow(index, horizon);
    const metric = acceptedShift(records, window, EXPECTED.marks);
    acceptedByShift.push({
      index,
      normHours: metric.value.normHours,
      operationIds: records.facts
        .filter((fact) => inShift(fact.recordTime, window))
        .map((fact) => fact.operationId)
        .sort(byText),
    });
  }
  const warehouseOrders = [
    ...new Set(shopRun.completions.filter((completion) => completion.warehouse).map((completion) => orderIdOf(completion.batchId))),
  ].sort(byText);

  let report = buildReport({
    horizonShifts: horizon,
    seed: input.seed,
    level: input.level,
    overlay: input.overlay,
    outsideShare: rule.outsideShare,
    contractEventCount,
    shop: shopRun.shop,
    completions: shopRun.completions,
    starts: shopRun.starts,
    readyAtShift: shopRun.readyAtShift,
    failureBusyMinute: shopRun.failureBusyMinute,
    notes,
    facts,
    acceptedByShift,
    warehouseOrders,
    metrics,
  });

  let reportJson = JSON.stringify(report);
  if (reportJson.length > COMPLETION_BASELINE_BYTES * COMPLETION_GROWTH_LIMIT) {
    report = {
      ...report,
      shopCompletions: groupCompletions(report.shopCompletions),
    };
    reportJson = JSON.stringify(report);
  }

  const decisionJournal = choices.map((choice) => orderDecisionRecord({
    type: choice.type,
    orderId: choice.orderId,
    at: choice.at,
    basisMetric: choice.basisMetric,
    basisValue: JSON.stringify(metrics.portfolio.value),
    coverage: metrics.portfolio.coverage,
  }));

  return {
    report,
    reportJson,
    shop: shopRun.shop,
    records,
    snapshots,
    versions: history,
    starts: shopRun.starts,
    decisionJournal,
    contractEvents,
    completions: shopRun.completions,
  };
}

function buildReport(input: {
  readonly horizonShifts: number;
  readonly seed: number;
  readonly level: LevelName;
  readonly overlay: OverlayName;
  readonly outsideShare: number;
  readonly contractEventCount: number;
  readonly shop: PlantState;
  readonly completions: readonly ShopCompletion[];
  readonly starts: readonly ShopStart[];
  readonly readyAtShift: readonly { readonly index: number; readonly operationIds: readonly string[] }[];
  readonly failureBusyMinute: readonly { readonly resourceId: string; readonly busyMinute: number }[];
  readonly notes: readonly { readonly operationId: string; readonly note: 'paper' | 'skip'; readonly at: number }[];
  readonly facts: readonly FactRecord[];
  readonly acceptedByShift: readonly { readonly index: number; readonly normHours: number; readonly operationIds: readonly string[] }[];
  readonly warehouseOrders: readonly string[];
  readonly metrics: {
    readonly portfolio: MetricResult<PortfolioValue>;
    readonly overload: MetricResult<OverloadValue>;
    readonly acceptedShift: MetricResult<AcceptedShiftValue>;
    readonly scheduleRisk: MetricResult<ScheduleRiskValue>;
  };
}): RunReport {
  const shopCompletions = [...input.completions]
    .sort((left, right) => left.at - right.at || byText(left.operationId, right.operationId))
    .map((completion) => ({
      operationId: completion.operationId,
      at: completion.at,
      done: completion.done,
      scrap: completion.scrap,
      warehouse: completion.warehouse,
    }));
  const firstByResource = new Map<string, ShopStart>();
  for (const start of input.starts) {
    const current = firstByResource.get(start.resourceId);
    if (!current || start.at < current.at || (start.at === current.at && start.operationId < current.operationId)) {
      firstByResource.set(start.resourceId, start);
    }
  }
  const notes = [...input.notes].sort((left, right) => left.at - right.at || byText(left.operationId, right.operationId));
  const facts = [...input.facts]
    .map((fact) => ({ operationId: fact.operationId, trueTime: fact.trueTime, recordTime: fact.recordTime }))
    .sort((left, right) => left.trueTime - right.trueTime || byText(left.operationId, right.operationId));
  const shifts = [];
  for (let index = 0; index < input.horizonShifts; index += 1) {
    const window = shiftWindow(index, input.horizonShifts);
    const ready = input.readyAtShift.find((row) => row.index === index);
    shifts.push({
      index,
      shopReady: ready ? [...ready.operationIds] : [],
      shopCompleted: shopCompletions
        .filter((completion) => !completion.warehouse && inShift(instant(completion.at), window))
        .map((completion) => completion.operationId)
        .sort(byText),
      recordedFacts: facts
        .filter((fact) => inShift(instant(fact.recordTime), window))
        .map((fact) => fact.operationId)
        .sort(byText),
    });
  }
  return {
    seed: input.seed,
    level: input.level,
    overlay: input.overlay,
    expected: { orders: EXPECTED.orders, loadAreas: EXPECTED.loadAreas, marks: EXPECTED.marks },
    parameters: {
      horizonShifts: input.horizonShifts,
      batchPieces: BATCH_PIECES,
      mtbfBusyMinutes: MACHINE_MTBF_BUSY_MINUTES,
      repairMinutes: REPAIR_MINUTES,
      outsideShare: input.outsideShare,
    },
    contractEventCount: input.contractEventCount,
    failureBusyMinute: [...input.failureBusyMinute].sort((left, right) => byText(left.resourceId, right.resourceId)),
    downtimes: [...input.shop.downtimes]
      .map((downtime) => ({
        id: downtime.id,
        resourceId: downtime.resourceId,
        from: downtime.from,
        until: downtime.until,
        reason: downtime.reason,
      }))
      .sort((left, right) => left.from - right.from || byText(left.resourceId, right.resourceId) || byText(left.id, right.id)),
    shopCompletions,
    firstStarts: [...firstByResource.values()]
      .map((start) => ({ resourceId: start.resourceId, operationId: start.operationId, at: start.at }))
      .sort((left, right) => byText(left.resourceId, right.resourceId)),
    notes,
    facts,
    shifts,
    acceptedByShift: input.acceptedByShift,
    warehouseOrders: input.warehouseOrders,
    metrics: {
      portfolio: {
        openCount: input.metrics.portfolio.value.openCount,
        remainderNormHours: input.metrics.portfolio.value.remainderNormHours,
        ordersWithoutNorm: input.metrics.portfolio.value.ordersWithoutNorm,
        coverage: input.metrics.portfolio.coverage,
      },
      overload: {
        overloadedCount: input.metrics.overload.value.overloadedCount,
        coverage: input.metrics.overload.coverage,
      },
      acceptedShift: {
        shiftIndex: input.horizonShifts - 1,
        normHours: input.metrics.acceptedShift.value.normHours,
        coverage: input.metrics.acceptedShift.coverage,
      },
      scheduleRisk: {
        overdue: input.metrics.scheduleRisk.value.overdue,
        onTime: input.metrics.scheduleRisk.value.onTime,
        unevaluated: input.metrics.scheduleRisk.value.unevaluated,
        coverage: input.metrics.scheduleRisk.coverage,
      },
    },
  };
}
