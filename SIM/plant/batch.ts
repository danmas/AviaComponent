import { pieces, type Pieces, type TearOffGround } from '../contract/quantity.ts';
import type { SimInstant } from '../contract/time.ts';
import { PART_TYPES, routeStepOf, partTypeById, type PartType } from './stand.ts';
import {
  closeOnArea,
  createParts,
  makeReady,
  routeOf,
  takeRunning,
  tearOffPart,
  type Part,
  type PartEvent,
} from './part.ts';
import {
  goodPieces,
  resourceDown,
  type MissingGate,
  type OperationStatus,
  type PlantBatch,
  type PlantOperation,
  type PlantState,
} from './state.ts';

export interface NewBatch {
  readonly id: string;
  readonly orderId: string;
  readonly typeId: string;
  /** Размер партии — атрибут, не константа стенда. */
  readonly qty: Pieces;
  readonly materialReady: boolean;
  readonly designDocReady: boolean;
}

/**
 * Ворота запуска и момент готовности вместе.
 *
 * Готовой операция становится, когда снято последнее из трёх ворот: материал,
 * КД, предыдущая операция детали. Момент ставится здесь, а не в местах
 * вызова, иначе три места разойдутся при первом изменении правил.
 */
function gate(
  batch: Pick<PlantBatch, 'materialReady' | 'designDocReady'>,
  sequence: number,
  previousDone: boolean,
  planned: Pieces,
  now: SimInstant,
): { status: OperationStatus; missing: readonly MissingGate[]; readyAt: SimInstant | null } {
  const missing: MissingGate[] = [];
  if (!batch.materialReady) {
    missing.push('material');
  }
  if (!batch.designDocReady) {
    missing.push('kd');
  }
  if (sequence > 0 && !previousDone) {
    missing.push('previous');
  }
  const status: OperationStatus = missing.length > 0 || planned === 0 ? 'not-ready' : 'ready';
  return { status, missing, readyAt: status === 'ready' ? now : null };
}

/**
 * Операции партии — по одной на каждую деталь и каждый участок её маршрута.
 *
 * Операция несёт одну штуку: `planned` равен 1 или 0. Готова только первая
 * операция каждой детали, остальные открываются при передаче.
 */
function operationsFor(
  batch: NewBatch,
  parts: readonly Part[],
  now: SimInstant,
  types: readonly PartType[] = PART_TYPES,
): PlantOperation[] {
  const type = partTypeById(batch.typeId, types);
  const operations: PlantOperation[] = [];
  for (const part of parts) {
    routeOf(part, types).forEach((step, sequence) => {
      const planned = sequence === 0 ? pieces(1) : pieces(0);
      const opened = gate(batch, sequence, sequence === 0, planned, now);
      operations.push({
        id: `${part.id}-оп-${sequence}`,
        partId: part.id,
        batchId: batch.id,
        areaId: step.areaId,
        sequence,
        status: opened.status,
        missing: opened.missing,
        readyAt: opened.readyAt,
        startedAt: null,
        planned,
        done: pieces(0),
        scrap: pieces(0),
        effort: step.effort,
        resourceId: null,
      });
    });
  }
  void type;
  return operations;
}

/**
 * Запуск партии: создаёт детали и операции по их маршрутам.
 *
 * Деталь — единица движения. Партия группирует детали и несёт срок,
 * приоритет и отрыв; размер приходит атрибутом.
 */
export function launchBatch(
  state: PlantState,
  input: NewBatch,
  types: readonly PartType[] = PART_TYPES,
): PlantState {
  if (state.batches.some((batch) => batch.id === input.id)) {
    throw new Error(`Партия «${input.id}» уже есть.`);
  }
  if (input.qty <= 0) {
    throw new Error('Пустая партия не запускается.');
  }
  const parts = createParts(input.id, input.typeId, input.qty, state.now, types);
  let operations = operationsFor(input, parts, state.now, types);
  // Первая операция каждой детали открывается сразу: ворота предыдущего шага
  // у неё нет. Если материал или КД закрыты, `gate` оставил её не готовой.
  const readyParts = new Map<string, Part>();
  for (const part of parts) {
    const own = operations.find((operation) => operation.partId === part.id && operation.sequence === 0);
    readyParts.set(part.id, own?.status === 'ready' ? makeReady(part, state.now, part.areaId as string) : part);
  }
  const openedParts = parts.map((part) => readyParts.get(part.id) ?? part);
  operations = operations.map((operation) => {
    const part = openedParts.find((item) => item.id === operation.partId);
    if (part === undefined || part.areaId === null) {
      return operation;
    }
    return operation;
  });
  const batch: PlantBatch = {
    id: input.id,
    orderId: input.orderId,
    typeId: input.typeId,
    qty: input.qty,
    partIds: parts.map((part) => part.id),
    parentId: null,
    tearOff: null,
    countsApart: true,
    materialReady: input.materialReady,
    designDocReady: input.designDocReady,
    appearedAt: state.now,
  };
  return {
    ...state,
    batches: [...state.batches, batch],
    parts: [...state.parts, ...openedParts],
    operations: [...state.operations, ...operations],
  };
}


/**
 * Детали, остающиеся за родителем.
 * При ведомости дефекта перенесённые детали остаются в его составе: они
 * уже были его штуками и отдельно не суммируются.
 */
function stayingsIds(
  staying: readonly Part[],
  moved: readonly Part[],
  shrink: boolean,
): readonly string[] {
  const stay = staying.map((part) => part.id);
  return shrink ? stay : [...stay, ...moved.map((part) => part.id)].sort();
}

export function requirePart(state: PlantState, partId: string): Part {
  const part = state.parts.find((item) => item.id === partId);
  if (!part) {
    throw new Error(`Деталь «${partId}» не найдена.`);
  }
  return part;
}

export function requireBatch(state: PlantState, batchId: string): PlantBatch {
  const batch = state.batches.find((item) => item.id === batchId);
  if (!batch) {
    throw new Error(`Партия «${batchId}» не найдена.`);
  }
  return batch;
}

function requireOperation(state: PlantState, operationId: string): PlantOperation {
  const operation = state.operations.find((item) => item.id === operationId);
  if (!operation) {
    throw new Error(`Операция «${operationId}» не найдена.`);
  }
  return operation;
}

/**
 * Отрыв по списку id деталей: указанные детали уходят в отрывную карту,
 * остальные остаются в партии. Партия уменьшается на их число.
 */
export function tearOffParts(
  state: PlantState,
  parentId: string,
  childId: string,
  partIds: readonly string[],
  ground: TearOffGround,
): PlantState {
  const parent = requireBatch(state, parentId);
  if (state.batches.some((batch) => batch.id === childId)) {
    throw new Error(`Партия «${childId}» уже есть.`);
  }
  if (partIds.length === 0) {
    throw new Error('Отрыв без деталей не выполняется.');
  }
  const moved: Part[] = [];
  for (const partId of partIds) {
    const part = requirePart(state, partId);
    if (part.batchId !== parent.id) {
      throw new Error(`Деталь «${partId}» не из партии «${parent.id}».`);
    }
    if (part.status === 'running') {
      throw new Error(`Деталь «${partId}» в работе: отрыв после начала обработки не выполняется.`);
    }
    moved.push(part);
  }
  const staying = state.parts.filter(
    (part) => part.batchId === parent.id && !partIds.includes(part.id),
  );
  const movedParts = moved.map((part) => tearOffPart(part, state.now));
  // Ведомость дефекта не уменьшает родителя: бракованные детали уже входят
  // в его количество, и потомок отдельно не суммируется (`countsApart=false`).
  // Уменьшение родителя сделало бы сумму штук меньше исходной.
  const shrink = ground !== 'defect-sheet';
  const parentNext: PlantBatch = {
    ...parent,
    qty: shrink ? pieces(staying.length) : parent.qty,
    partIds: stayingsIds(staying, moved, shrink),
  };
  const child: PlantBatch = {
    id: childId,
    orderId: parent.orderId,
    typeId: parent.typeId,
    qty: pieces(movedParts.length),
    partIds: movedParts.map((part) => part.id),
    parentId: parent.id,
    tearOff: ground,
    countsApart: ground !== 'defect-sheet',
    materialReady: parent.materialReady,
    designDocReady: parent.designDocReady,
    appearedAt: state.now,
  };
  return {
    ...state,
    batches: state.batches.map((batch) => (batch.id === parent.id ? parentNext : batch)).concat(child),
    parts: state.parts.map((part) => {
      const movedPart = movedParts.find((item) => item.id === part.id);
      if (movedPart === undefined) {
        return part;
      }
      return { ...movedPart, batchId: childId };
    }),
    operations: state.operations.filter(
      (operation) => operation.batchId !== childId && !partIds.includes(operation.partId),
    ),
  };
}

/**
 * Сколько мест в садке занимает операция.
 * Деталь занимает одно место. Пока предыдущая операция детали не закрыта,
 * место резервируется заранее — иначе хвост переполнил бы садку задним числом.
 */
export function chargeSeats(state: PlantState, operationId: string): number {
  const operation = requireOperation(state, operationId);
  if (operation.planned === 0) {
    return 1;
  }
  return operation.planned;
}

export function startOperation(state: PlantState, operationId: string, resourceId: string): PlantState {
  const operation = requireOperation(state, operationId);
  if (operation.status !== 'ready') {
    throw new Error('Стартует только готовая операция.');
  }
  const resource = state.resources.find((item) => item.id === resourceId);
  if (!resource || resource.areaId !== operation.areaId) {
    throw new Error('Ресурс не принадлежит участку операции.');
  }
  if (resourceDown(state, resource.id, state.now)) {
    throw new Error('Ресурс в простое.');
  }
  const sitting = state.operations.filter((item) => item.resourceId === resource.id && item.status === 'running');
  if (resource.chargePieces === null) {
    if (sitting.length > 0) {
      throw new Error('Ресурс уже занят. Станок и человек ведутся одной работой.');
    }
  } else {
    const occupied = sitting.reduce((sum, item) => sum + chargeSeats(state, item.id), 0);
    if (occupied + chargeSeats(state, operation.id) > resource.chargePieces) {
      throw new Error('В садке нет места. Печь ждёт окончания общей садки.');
    }
  }
  // Деталь встаёт в работу: состояние детали и операции меняются вместе.
  const part = requirePart(state, operation.partId);
  const running = takeRunning(part, state.now, operation.areaId);
  return {
    ...state,
    parts: state.parts.map((item) => (item.id === running.id ? running : item)),
    operations: state.operations.map((item) =>
      item.id === operation.id
        ? {
            ...item,
            status: 'running',
            resourceId: resource.id,
            startedAt: item.startedAt ?? state.now,
          }
        : item,
    ),
  };
}

/**
 * Передача годной детали на следующий шаг её маршрута.
 *
 * Деталь закрывается на текущем участке и открывается на следующем. Её
 * операция следующего шага получает план в одну штуку и снимает ворота
 * «предыдущая».
 */
function deliver(
  state: PlantState,
  part: Part,
  batch: PlantBatch,
  now: SimInstant,
  types: readonly PartType[] = PART_TYPES,
): PlantState {
  const closed = closeOnArea(part, now, part.areaId as string, false, types);
  if (closed.status === 'stock' || closed.status === 'not-ready') {
    const nextSequence = closed.status === 'not-ready' ? closed.sequence : part.sequence;
    const nextOperation = state.operations.find(
      (operation) => operation.partId === part.id && operation.sequence === nextSequence,
    );
    if (nextOperation === undefined) {
      return { ...state, parts: state.parts.map((item) => (item.id === part.id ? closed : item)) };
    }
    const opened = gate(batch, nextSequence, true, pieces(1), now);
    const readyPart = opened.status === 'ready' ? makeReady(closed, now, nextOperation.areaId) : closed;
    return {
      ...state,
      parts: state.parts.map((item) => (item.id === part.id ? readyPart : item)),
      operations: state.operations.map((operation) =>
        operation.id === nextOperation.id
          ? {
              ...operation,
              planned: pieces(1),
              status: opened.status,
              missing: opened.missing,
              readyAt: operation.readyAt ?? opened.readyAt,
            }
          : operation,
      ),
    };
  }
  return { ...state, parts: state.parts.map((item) => (item.id === part.id ? closed : item)) };
}

/**
 * Закрытие операции на одной детали.
 *
 * `done` и `scrap` — штуки этой операции: 1 и 0 либо 1 и 1. Годная деталь
 * уходит на следующий шаг маршрута, бракованная остаётся на участке и дальше
 * не идёт.
 */
export function completeOperation(
  state: PlantState,
  operationId: string,
  done: Pieces,
  scrap: Pieces,
  types: readonly PartType[] = PART_TYPES,
): PlantState {
  const operation = requireOperation(state, operationId);
  if (operation.status !== 'running') {
    throw new Error('Закрывается только начатая операция.');
  }
  if (done <= 0) {
    throw new Error('Закрытие пустой порции не выполняется.');
  }
  if (operation.done + done > operation.planned) {
    throw new Error('Закрытие больше плана.');
  }
  const good = goodPieces({ ...operation, done: pieces(operation.done + done), scrap: pieces(operation.scrap + scrap) });
  const nextDone = pieces(operation.done + done);
  const nextScrap = pieces(operation.scrap + scrap);
  const finished = nextDone === operation.planned;
  let next: PlantState = {
    ...state,
    operations: state.operations.map((item) =>
      item.id === operation.id
        ? { ...item, status: finished ? ('done' as const) : ('running' as const), done: nextDone, scrap: nextScrap }
        : item,
    ),
  };
  if (!finished) {
    return next;
  }
  const part = requirePart(next, operation.partId);
  const batch = requireBatch(next, part.batchId);
  if (scrap > 0) {
    const closed = closeOnArea(part, state.now, operation.areaId, true, types);
    return { ...next, parts: next.parts.map((item) => (item.id === part.id ? closed : item)) };
  }
  if (good === 0) {
    return next;
  }
  return deliver(next, part, batch, state.now, types);
}

/**
 * Отрыв по ведомости дефекта: бракованная деталь уходит в отрывную карту.
 * Потомок не идёт в маршрут заново — пересдача брака в производство сюда
 * не входит.
 */
export function recordDefect(state: PlantState, parentId: string, childId: string): PlantState {
  const parent = requireBatch(state, parentId);
  // Ведомость на брак одна на партию: повторный брак на том же участке
  // дописывается в неё, а не создаёт вторую.
  if (state.batches.some((batch) => batch.id === childId)) {
    const existing = state.batches.find((batch) => batch.id === childId) as PlantBatch;
    const scrapParts = state.parts.filter((part) => part.batchId === parentId && part.status === 'scrap');
    return {
      ...state,
      batches: state.batches.map((batch) =>
        batch.id === childId ? { ...existing, qty: pieces(scrapParts.length) } : batch,
      ),
    };
  }
  const scrapParts = state.parts.filter((part) => part.batchId === parentId && part.status === 'scrap');
  if (scrapParts.length === 0) {
    throw new Error(`В партии «${parentId}» нет бракованных деталей.`);
  }
  const child: PlantBatch = {
    id: childId,
    orderId: parent.orderId,
    typeId: parent.typeId,
    qty: pieces(scrapParts.length),
    partIds: [],
    parentId: parent.id,
    tearOff: 'defect-sheet',
    countsApart: false,
    materialReady: parent.materialReady,
    designDocReady: parent.designDocReady,
    appearedAt: state.now,
  };
  return { ...state, batches: [...state.batches, child] };
}

/** Склад ГП не занимает станок. Приёмка возможна, когда деталь готова к передаче. */
export function receiveToWarehouse(state: PlantState, operationId: string): PlantState {
  const operation = requireOperation(state, operationId);
  const area = state.areas.find((item) => item.id === operation.areaId);
  if (!area || area.role.role !== 'warehouse') {
    throw new Error('На склад принимается только операция склада ГП.');
  }
  if (operation.status !== 'ready') {
    throw new Error('Склад принимает только готовую передачу.');
  }
  const part = requirePart(state, operation.partId);
  // Склад не ресурс: деталь не «в работе», она просто готова к приёмке.
  // Поэтому закрытие идёт отдельным путём, а не через closeOnArea.
  const at = state.now;
  const stocked = {
    ...part,
    status: 'stock' as const,
    areaId: operation.areaId,
    history: [...part.history, { at, type: 'stock' as const, areaId: operation.areaId, sequence: part.sequence, note: 'на складе' }],
  };
  return {
    ...state,
    parts: state.parts.map((item) => (item.id === part.id ? stocked : item)),
    operations: state.operations.map((item) =>
      item.id === operation.id
        ? { ...item, status: 'done' as const, done: item.planned, scrap: pieces(0) }
        : item,
    ),
  };
}

export function passedPieces(state: PlantState, operationId: string): Pieces {
  const operation = requireOperation(state, operationId);
  if (operation.status !== 'done') {
    throw new Error('Незакрытая операция ещё ничего не передала.');
  }
  return goodPieces(operation);
}

/** История детали — из состояния, без отдельного журнала. */
export function partHistory(state: PlantState, partId: string): readonly PartEvent[] {
  return requirePart(state, partId).history;
}

/** Сводка по партии: сколько деталей где. Строится из деталей, не из счётчиков. */
export interface BatchSummary {
  readonly batchId: string;
  readonly typeId: string;
  readonly total: number;
  readonly byStatus: Readonly<Record<string, number>>;
  readonly byArea: Readonly<Record<string, number>>;
  readonly scrap: number;
  readonly stock: number;
  readonly good: number;
  readonly done: boolean;
}

export function summarizeBatch(state: PlantState, batchId: string): BatchSummary {
  const batch = requireBatch(state, batchId);
  const parts = state.parts.filter((part) => part.batchId === batchId);
  const byStatus: Record<string, number> = {};
  const byArea: Record<string, number> = {};
  for (const part of parts) {
    byStatus[part.status] = (byStatus[part.status] ?? 0) + 1;
    if (part.areaId !== null) {
      byArea[part.areaId] = (byArea[part.areaId] ?? 0) + 1;
    }
  }
  const scrap = byStatus['scrap'] ?? 0;
  const stock = byStatus['stock'] ?? 0;
  return {
    batchId,
    typeId: batch.typeId,
    total: parts.length,
    byStatus,
    byArea,
    scrap,
    stock,
    good: parts.length - scrap,
    done: parts.length > 0 && stock === parts.length - scrap,
  };
}

/** Сводка по заказу: все детали всех его партий. Заказ может нести несколько партий. */
export function summarizeOrder(state: PlantState, orderId: string): readonly BatchSummary[] {
  return state.batches
    .filter((batch) => batch.orderId === orderId)
    .map((batch) => summarizeBatch(state, batch.id));
}

/** Заказ выполнен, когда все годные детали всех его партий на складе. */
export function orderDone(state: PlantState, orderId: string): boolean {
  const summaries = summarizeOrder(state, orderId);
  return summaries.length > 0 && summaries.every((summary) => summary.done);
}

/** Норма участка из маршрута типа — для отчётов «откуда время». */
export function stepEffortOf(state: PlantState, partId: string, areaId: string) {
  const part = requirePart(state, partId);
  const type = partTypeById(part.typeId);
  return routeStepOf(type, areaId);
}
