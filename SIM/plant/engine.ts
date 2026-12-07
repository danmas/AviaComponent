import { pieces } from '../contract/quantity.ts';
import type { Rng } from '../contract/rng.ts';
import { instant, SHIFT_MINUTES, type SimInstant } from '../contract/time.ts';
import { PLANT_STAND } from './stand.ts';
import { chargeSeats, completeOperation, launchBatch, receiveToWarehouse, recordDefect, startOperation, type NewBatch } from './batch.ts';
import { durationFor } from './duration.ts';
import { partTypeById, areaDecidesFitness, controlScrapFor, type PartType } from './stand.ts';
import {
  addDowntime,
  at,
  resourceDown,
  type PlantOperation,
  type PlantState,
  type Resource,
} from './state.ts';

/** Модель: в документах наработки нет. 20 смен занятого времени станка. */
export const MACHINE_MTBF_BUSY_MINUTES = 20 * SHIFT_MINUTES;

/** Модель: после пересечения порога станок стоит одну смену. Текущая работа дозакрывается целиком. */
export const REPAIR_MINUTES = SHIFT_MINUTES;

export interface ShopStart {
  readonly operationId: string;
  readonly resourceId: string;
  readonly at: number;
}

export interface ShopCompletion {
  readonly operationId: string;
  readonly batchId: string;
  readonly areaId: string;
  readonly resourceId: string | null;
  readonly at: number;
  /** Штуки этой порции, не накопительный итог. */
  readonly done: number;
  readonly scrap: number;
  readonly cumulativeDone: number;
  readonly cumulativeScrap: number;
  /** Порция, после которой операция закрыта и предыдущая больше ничего не пришлёт. */
  readonly final: boolean;
  readonly warehouse: boolean;
}

/** Забор партии заказчиком: место на складе готовой продукции освободилось. */
export interface ShopShipment {
  readonly batchId: string;
  readonly at: number;
}

/**
 * Ожидание заказчика: заказ собран, лежит на складе и занимает место до
 * приезда. Экран показывает это как «на складе, ждёт заказчика».
 */
export interface ShopPickup {
  readonly batchId: string;
  /** Минута, когда заказ собран и встал на склад. */
  readonly stockedAt: number;
  /** Минута, на которую назначен приезд. */
  readonly pickupAt: number;
}

export interface ReadySnap {
  readonly index: number;
  readonly operationIds: readonly string[];
}

export interface FailureDraw {
  readonly resourceId: string;
  readonly busyMinute: number;
}

export interface ShopRun {
  readonly shop: PlantState;
  readonly starts: readonly ShopStart[];
  readonly completions: readonly ShopCompletion[];
  /** Заборы со склада готовой продукции: партия ушла заказчику. */
  readonly shipments: readonly ShopShipment[];
  /** Ожидания заказчика: сколько заказ лежал на складе до приезда. */
  readonly pickups: readonly ShopPickup[];
  readonly readyAtShift: readonly ReadySnap[];
  readonly failureBusyMinute: readonly FailureDraw[];
}

/** Приоритет партии, действующий с момента решения. Ранг меньше — очередь раньше. */
export interface PriorityOrder {
  readonly batchId: string;
  readonly rank: number;
  /** Минута прогона, с которой ранг действует. Раньше этого момента приоритет прежний. */
  readonly appliedAt: number;
}

/** Партия, которую цех создаёт в заданную минуту, а не до прогона. */
export interface ScheduledLaunch {
  readonly at: number;
  readonly due: number | null;
  readonly batch: NewBatch;
}

/**
 * Станок, которого не было в начальном списке. Появляется в минуту `at`.
 * В генератор отказов не входит: набор стенда и порядок жеребьёвки не меняются.
 */
export interface ScheduledArrival {
  readonly at: number;
  readonly resource: Resource;
}

export interface ShopRunInput {
  readonly shop: PlantState;
  readonly dueByBatch: ReadonlyMap<string, number | null>;
  /** Seed прогона. От него считается разброс длительности деталей. */
  readonly seed: number;
  /** Генератор отказов станков. Контроль его не трогает. */
  readonly rng: Rng;
  /** Отдельная последовательность из того же seed. Только годность на контроле. */
  readonly controlRng: Rng;
  /** Помеха брака. Без неё контроль брак не назначает и генератор не расходует. */
  readonly controlEnabled: boolean;
  readonly horizonShifts: number;
  /**
   * Минута остановки прогона. Пусто — прогон идёт до конца горизонта.
   * Нужна цеху игры: срез на середине смены берётся из остановленного прогона.
   */
  readonly stopAt?: number;
  /**
   * Приёмник снимков цеха на границах смен. Нужен следу: он собирает кадры
   * из одного прогона, а не прогоняет цех заново на каждую смену.
   * Ничего не возвращает и поведения не меняет.
   */
  readonly onShift?: (shift: number, shop: PlantState) => void;
  /**
   * Ёмкость склада готовой продукции, деталей. Пусто — склад не ограничен:
   * стенд ёмкости не знает, его отчёт не должен от неё зависеть.
   */
  readonly warehouseCapacity?: number;
  /**
   * Отгружать заказ, как только все его детали приняты на склад: заказчик
   * забирает сразу и место освобождается. Правило игры; стенд его не включает.
   */
  readonly shipOnCompletion?: boolean;
  /**
   * Минут между приёмкой заказа на склад и его забором заказчиком. Это время
   * заказ стоит на нашем складе и занимает место. Ноль — забирает сразу.
   */
  readonly pickupDelay?: number;
  /** Решения о приоритете. Пустой список — очередь сортируется как до этого изменения. */
  readonly priority?: readonly PriorityOrder[];
  /** Запуски после нулевой минуты. Нулевые партии передаются уже созданными. */
  readonly launches?: readonly ScheduledLaunch[];
  /** Станки после нулевой минуты. Пусто на стенде: физика прежняя. */
  readonly arrivals?: readonly ScheduledArrival[];
  /** Каталог типов деталей прогона. Пусто — константа стенда PART_TYPES. */
  readonly partTypes?: readonly PartType[];
}

interface Job {
  readonly operationId: string;
  readonly resourceId: string;
  readonly startedAt: number;
  readonly finishAt: number;
  /** Штуки этой порции. null — закрыть всё, что осталось к моменту finishAt. */
  readonly closePieces: number | null;
  /** false — середина операции, ресурс остаётся занят до finalAt. */
  readonly release: boolean;
  readonly finalAt: number;
}

function drawBusyMinute(rng: Rng, mean: number): number {
  const unit = rng();
  if (!(unit >= 0 && unit < 1)) {
    throw new Error('Генератор вернул число вне полуинтервала [0, 1).');
  }
  const span = Math.floor(-mean * Math.log(1 - unit));
  if (!Number.isInteger(span) || span < 0) {
    throw new Error('Момент отказа должен быть целым числом минут занятого времени.');
  }
  return span;
}

function byId(left: string, right: string): number {
  if (left < right) {
    return -1;
  }
  if (left > right) {
    return 1;
  }
  return 0;
}

/** Обход станков задан явно: по возрастанию id, независимо от порядка каталога. */
function orderedResources(resources: readonly Resource[]): Resource[] {
  return [...resources].sort((left, right) => byId(left.id, right.id));
}

/**
 * Физический прогон цеха. Записи Системы не читает и не пишет.
 * Генератор отказов тратится только на поломки станков класса discrete,
 * в порядке возрастания id, а не в порядке массива каталога.
 * Годность на контроле берётся из отдельного генератора и эту последовательность не сдвигает.
 */
export function runShop(input: ShopRunInput): ShopRun {
  if (input.shop.now !== 0) {
    throw new Error('Прогон цеха начинается с нулевой минуты.');
  }
  if (!Number.isInteger(input.horizonShifts) || input.horizonShifts <= 0) {
    throw new Error('Горизонт прогона — целое число смен больше нуля.');
  }
  const horizonEnd = input.horizonShifts * SHIFT_MINUTES;
  let shop = input.shop;
  const dueByBatch = new Map(input.dueByBatch);
  const pendingLaunches = [...(input.launches ?? [])].sort(
    (left, right) => left.at - right.at || byId(left.batch.id, right.batch.id),
  );
  const pendingArrivals = [...(input.arrivals ?? [])].sort(
    (left, right) => left.at - right.at || byId(left.resource.id, right.resource.id),
  );
  const jobs: Job[] = [];
  const starts: ShopStart[] = [];
  const completions: ShopCompletion[] = [];
  const readyAtShift: ReadySnap[] = [];
  const seenShift = new Set<number>();
  const snapshots = input.onShift === undefined ? null : input.onShift;
  const capacity = input.warehouseCapacity === undefined ? null : input.warehouseCapacity;
  const shipFull = input.shipOnCompletion === true;
  const pickupDelay = Math.max(0, Math.trunc(input.pickupDelay ?? 0));
  /** Партия → минута, на которую приедет заказчик. */
  const pickups = new Map<string, number>();
  const pickupLog: ShopPickup[] = [];
  const shipments: ShopShipment[] = [];

  const machines = orderedResources(shop.resources).filter((resource) => resource.machineClass === 'discrete');
  const failureBusyMinute: FailureDraw[] = machines.map((resource) => ({
    resourceId: resource.id,
    busyMinute: drawBusyMinute(input.rng, MACHINE_MTBF_BUSY_MINUTES),
  }));
  const failureAt = new Map(failureBusyMinute.map((row) => [row.resourceId, row.busyMinute]));
  const busy = new Map<string, number>(machines.map((resource) => [resource.id, 0]));
  const repairOpened = new Set<string>();

  function requireOperation(id: string): PlantOperation {
    const found = shop.operations.find((item) => item.id === id);
    if (!found) {
      throw new Error(`Операция «${id}» не найдена.`);
    }
    return found;
  }

  function dueOf(batchId: string): number | null {
    const due = dueByBatch.get(batchId);
    return due === undefined ? null : due;
  }

  function appearedAtOf(batchId: string): number {
    const batch = shop.batches.find((item) => item.id === batchId);
    return batch === undefined ? 0 : batch.appearedAt;
  }

  function machinesArrived(now: number): void {
    let count = 0;
    while (count < pendingArrivals.length) {
      const arrival = pendingArrivals[count];
      if (arrival === undefined || arrival.at > now) {
        break;
      }
      if (arrival.at !== now) {
        throw new Error('Часы цеха проскочили минуту появления станка.');
      }
      if (shop.resources.some((item) => item.id === arrival.resource.id)) {
        throw new Error(`Станок «${arrival.resource.id}» уже есть.`);
      }
      shop = { ...shop, resources: [...shop.resources, arrival.resource] };
      count += 1;
    }
    pendingArrivals.splice(0, count);
  }

  function launchArrived(now: number): void {
    let count = 0;
    while (count < pendingLaunches.length) {
      const launch = pendingLaunches[count];
      if (launch === undefined || launch.at > now) {
        break;
      }
      if (launch.at !== now) {
        throw new Error('Часы цеха проскочили минуту запуска партии.');
      }
      shop = launchBatch(shop, launch.batch, input.partTypes);
      dueByBatch.set(launch.batch.id, launch.due);
      count += 1;
    }
    pendingLaunches.splice(0, count);
  }

  /**
   * Ранг, действующий на этот момент. До appliedAt решение не видно.
   * Повтор по той же партии перекрывает прежний ранг с нового момента:
   * берётся запись с большим appliedAt, при равном моменте — более поздняя в списке.
   */
  function rankOf(batchId: string, now: number): number | null {
    let best: PriorityOrder | null = null;
    for (const row of input.priority ?? []) {
      if (row.batchId !== batchId || row.appliedAt > now) {
        continue;
      }
      if (best === null || row.appliedAt >= best.appliedAt) {
        best = row;
      }
    }
    return best === null ? null : best.rank;
  }

  function compareReady(left: PlantOperation, right: PlantOperation, now: number): number {
    const leftRank = rankOf(left.batchId, now);
    const rightRank = rankOf(right.batchId, now);
    if (leftRank !== null || rightRank !== null) {
      const leftValue = leftRank ?? Number.MAX_SAFE_INTEGER;
      const rightValue = rightRank ?? Number.MAX_SAFE_INTEGER;
      if (leftValue !== rightValue) {
        return leftValue - rightValue;
      }
    }
    // Ранг, затем признак новизны, затем договорная дата, затем идентификатор.
    // Партия, появившаяся после старта, без более высокого ранга встаёт после
    // уже ожидавших. Ранний срок сам её не проталкивает.
    const leftNew = appearedAtOf(left.batchId) > 0;
    const rightNew = appearedAtOf(right.batchId) > 0;
    if (leftNew !== rightNew) {
      return leftNew ? 1 : -1;
    }
    const leftDue = dueOf(left.batchId);
    const rightDue = dueOf(right.batchId);
    if ((leftDue === null) !== (rightDue === null)) {
      return leftDue === null ? 1 : -1;
    }
    if (leftDue !== null && rightDue !== null && leftDue !== rightDue) {
      return leftDue - rightDue;
    }
    if (left.batchId !== right.batchId) {
      return byId(left.batchId, right.batchId);
    }
    return left.sequence - right.sequence;
  }

  function snap(now: number): void {
    if (now % SHIFT_MINUTES !== 0) {
      return;
    }
    const index = now / SHIFT_MINUTES;
    if (!Number.isInteger(index) || index < 0 || index >= input.horizonShifts || seenShift.has(index)) {
      return;
    }
    seenShift.add(index);
    const operationIds = shop.operations
      .filter((item) => item.status === 'ready')
      .map((item) => item.id)
      .sort(byId);
    readyAtShift.push({ index, operationIds });
  }

  function controlScrap(operation: PlantOperation, portion: number, release: boolean): number {
    if (!input.controlEnabled || !areaDecidesFitness(operation.areaId)) {
      return 0;
    }
    const draw = input.controlRng();
    if (!release) {
      return 0;
    }
    return controlScrapFor(draw, portion);
  }

  /** Тип детали операции: от него зависит время на участке. */
  function typeOf(operation: PlantOperation): PartType {
    const part = shop.parts.find((item) => item.id === operation.partId);
    if (part === undefined) {
      throw new Error(`Деталь «${operation.partId}» операции «${operation.id}» не найдена.`);
    }
    return partTypeById(part.typeId, input.partTypes);
  }

  /** Время, которое участок занят этой деталью. Норма типа плюс разброс. */
  function durationOf(operation: PlantOperation): number {
    return durationFor(typeOf(operation), operation.partId, operation.areaId, input.seed);
  }

  function completeDue(now: number): void {
    const due = jobs
      .filter((job) => job.finishAt === now)
      .sort((left, right) => byId(left.operationId, right.operationId));
    for (const job of due) {
      const current = requireOperation(job.operationId);
      const remaining = current.planned - current.done;
      const portion = job.closePieces === null ? remaining : job.closePieces;
      if (!Number.isInteger(portion) || portion <= 0 || portion > remaining) {
        throw new Error(`Порция операции «${job.operationId}» вне оставшегося количества.`);
      }
      const release = job.release || portion === remaining;
      const scrap = controlScrap(current, portion, release);
      if (scrap > portion) {
        throw new Error(`Брак операции «${job.operationId}» больше порции.`);
      }
      shop = completeOperation(shop, job.operationId, pieces(portion), pieces(scrap), input.partTypes);
      const index = jobs.findIndex((item) => item.operationId === job.operationId && item.finishAt === job.finishAt);
      if (index < 0) {
        throw new Error(`Работа «${job.operationId}» уже снята.`);
      }
      jobs.splice(index, 1);
      const updated = requireOperation(job.operationId);
      const final = updated.status === 'done';
      completions.push({
        operationId: job.operationId,
        batchId: updated.batchId,
        areaId: updated.areaId,
        resourceId: job.resourceId,
        at: now,
        done: portion,
        scrap,
        cumulativeDone: updated.done,
        cumulativeScrap: updated.scrap,
        final,
        warehouse: false,
      });
      if (final && scrap > 0 && areaDecidesFitness(updated.areaId)) {
        // Ведомость на брак одна на партию, а не на участок: иначе у партии
        // появилось бы несколько листов с одним и тем же числом брака.
        shop = recordDefect(shop, updated.batchId, `${updated.batchId}-брак`);
      }
      if (updated.status === 'running') {
        if (release || job.finalAt <= now) {
          throw new Error(`Операция «${job.operationId}» не закрылась и не оставила хвост.`);
        }
        jobs.push({
          operationId: job.operationId,
          resourceId: job.resourceId,
          startedAt: job.startedAt,
          finishAt: job.finalAt,
          closePieces: null,
          release: true,
          finalAt: job.finalAt,
        });
        continue;
      }
      const resource = shop.resources.find((item) => item.id === job.resourceId);
      if (resource?.machineClass !== 'discrete') {
        continue;
      }
      const spent = (busy.get(job.resourceId) ?? 0) + (job.finalAt - job.startedAt);
      busy.set(job.resourceId, spent);
      const limit = failureAt.get(job.resourceId);
      if (limit === undefined || repairOpened.has(job.resourceId) || spent < limit) {
        continue;
      }
      repairOpened.add(job.resourceId);
      shop = addDowntime(shop, {
        id: `repair-${job.resourceId}-${now}`,
        resourceId: job.resourceId,
        from: instant(now),
        until: instant(now + REPAIR_MINUTES),
        reason: 'breakdown',
      });
    }
  }

  function receiveWarehouses(now: number): void {
    let guard = 0;
    for (;;) {
      const waiting = shop.operations
        .filter((item) => {
          if (item.status !== 'ready') {
            return false;
          }
          const area = shop.areas.find((candidate) => candidate.id === item.areaId);
          return area?.role.role === 'warehouse';
        })
        .sort((left, right) => byId(left.id, right.id));
      const next = waiting[0];
      if (!next) {
        return;
      }
      // Склад конечен: сверх ёмкости деталь остаётся готовой на последней
      // операции и ждёт, пока место освободится. Без ёмкости (стенд) правило
      // прежнее — принимается всё.
      if (capacity !== null) {
        const stored = shop.parts.filter((part) => part.status === 'stock').length;
        const portion = next.planned - next.done;
        if (stored + portion > capacity) {
          return;
        }
      }
      const portion = next.planned - next.done;
      const upstream = shop.operations.find(
        (item) => item.batchId === next.batchId && item.sequence === next.sequence - 1,
      );
      shop = receiveToWarehouse(shop, next.id);
      const accepted = requireOperation(next.id);
      if (shipFull) {
        markCollected(next.batchId, now);
      }
      completions.push({
        operationId: next.id,
        batchId: next.batchId,
        areaId: next.areaId,
        resourceId: null,
        at: now,
        done: portion,
        scrap: 0,
        cumulativeDone: accepted.done,
        cumulativeScrap: accepted.scrap,
        final: upstream === undefined || upstream.status === 'done',
        warehouse: true,
      });
      guard += 1;
      if (guard > shop.operations.length) {
        throw new Error('Приёмка на склад зациклилась.');
      }
    }
  }

  /**
   * Заказ собран целиком — назначаем приезд заказчика. Заказ стоит на складе
   * и занимает место до этой минуты: без задержки склад был бы проходным
   * двором, а требование про конечную ёмкость не имело бы смысла.
   */
  function markCollected(batchId: string, now: number): void {
    if (pickups.has(batchId)) {
      return;
    }
    const batch = shop.batches.find((item) => item.id === batchId);
    const orderId = batch?.orderId;
    if (orderId === undefined) {
      return;
    }
    const siblings = shop.batches.filter((item) => item.orderId === orderId);
    if (siblings.some((item) => pickups.has(item.id))) {
      return;
    }
    const collected = siblings.every((item) => {
      const parts = shop.parts.filter((part) => part.batchId === item.id);
      return parts.length > 0 && parts.every((part) => part.status === 'stock' || part.status === 'scrap');
    });
    if (!collected) {
      return;
    }
    for (const item of siblings) {
      pickups.set(item.id, now + pickupDelay);
      pickupLog.push({ batchId: item.id, stockedAt: now, pickupAt: now + pickupDelay });
    }
  }

  /** Забор: детали уходят с нашего склада, место освобождается. */
  function shipDue(now: number): void {
    for (const [batchId, due] of [...pickups]) {
      if (due > now) {
        continue;
      }
      pickups.delete(batchId);
      shop = {
        ...shop,
        parts: shop.parts.map((part) =>
          part.batchId === batchId && part.status === 'stock'
            ? {
                ...part,
                status: 'shipped' as const,
                history: [
                  ...part.history,
                  {
                    at: instant(now),
                    type: 'shipped' as const,
                    areaId: part.areaId,
                    sequence: part.sequence,
                    note: 'забрал заказчик',
                  },
                ],
              }
            : part,
        ),
      };
      shipments.push({ batchId, at: now });
    }
  }

  function place(operation: PlantOperation, resourceId: string, now: number, finishAt: number, closePieces: number | null, release: boolean, finalAt: number): void {
    shop = startOperation(shop, operation.id, resourceId);
    jobs.push({
      operationId: operation.id,
      resourceId,
      startedAt: now,
      finishAt,
      closePieces,
      release,
      finalAt,
    });
    starts.push({ operationId: operation.id, resourceId, at: now });
  }

  /** Детали участка, которые уже в цехе и дойдут до печи. */
  function hasInFlight(areaId: string): boolean {
    return shop.operations.some((item) => item.areaId === areaId && item.status === 'not-ready');
  }

  /** Самая ранняя готовность среди кандидатов: от неё считается таймер набора. */
  function firstReadyAt(candidates: readonly PlantOperation[]): SimInstant | null {
    const times = candidates
      .map((item) => item.readyAt)
      .filter((value): value is SimInstant => value !== null);
    return times.length === 0 ? null : instant(Math.min(...times));
  }

  /** Моменты, когда неполная садка досрочно закрывается по таймеру набора. */
  function gatherDeadlines(from: number, to: number): SimInstant[] {
    const moments: SimInstant[] = [];
    for (const resource of shop.resources) {
      if (resource.chargePieces === null) {
        continue;
      }
      if (jobs.some((job) => job.resourceId === resource.id)) {
        continue;
      }
      const candidates = shop.operations
        .filter((item) => item.status === 'ready' && item.areaId === resource.areaId);
      if (candidates.length === 0) {
        continue;
      }
      const readySeats = candidates.reduce((sum, item) => sum + chargeSeats(shop, item.id), 0);
      if (readySeats >= resource.chargePieces) {
        continue;
      }
      if (!hasInFlight(resource.areaId)) {
        continue;
      }
      const firstReady = firstReadyAt(candidates);
      if (firstReady === null) {
        continue;
      }
      const due = instant(firstReady + PLANT_STAND.chargeGatherMinutes);
      if (due > from && due < to) {
        moments.push(due);
      }
    }
    return moments;
  }

  function startResources(now: number): void {
    // Меньший id берёт голову очереди, если на одной минуте свободны оба.
    for (const resource of orderedResources(shop.resources)) {
      if (resourceDown(shop, resource.id, instant(now))) {
        continue;
      }
      const candidates = shop.operations
        .filter((item) => item.status === 'ready' && item.areaId === resource.areaId)
        .sort((left, right) => compareReady(left, right, now));
      if (resource.chargePieces === null) {
        if (shop.operations.some((item) => item.resourceId === resource.id && item.status === 'running')) {
          continue;
        }
        for (const candidate of candidates) {
          const duration = durationOf(candidate);
          if (duration <= 0) {
            throw new Error(`У операции «${candidate.id}» нет длительности.`);
          }
          if (resource.machineClass === 'personnel') {
            const shiftEnd = (Math.floor(now / SHIFT_MINUTES) + 1) * SHIFT_MINUTES;
            if (now + duration > shiftEnd) {
              continue;
            }
          }
          if (resource.machineClass === 'cooperation') {
            throw new Error('Кооперации на маршруте стенда нет.');
          }
          // Станок и человек берут одну деталь целиком: порций пополам больше
          // нет, потому что единица работы — деталь, а не партия.
          place(candidate, resource.id, now, now + duration, null, true, now + duration);
          break;
        }
        continue;
      }
      // Садка — неделимая единица: закрываем заслонку только когда набралось
      // полное число мест. Деталь, пришедшая в середине цикла, ждёт следующего
      // набора целиком — иначе у одной садки получалось бы разное время.
      // Занятость проверяю по работам ЭТОЙ печи: jobs хранит все работы цеха.
      const busyHere = jobs.some((job) => job.resourceId === resource.id);
      if (busyHere) {
        continue;
      }
      const readySeats = candidates.reduce((sum, item) => sum + chargeSeats(shop, item.id), 0);
      if (readySeats < resource.chargePieces) {
        // Полного комплекта нет. Ждём таймер только если у участка есть
        // детали в пути (not-ready): они физически в цехе и дойдут. Если
        // набирать некого — садка уходит с тем, что есть. Иначе одиночный
        // заказ из двух деталей стоял бы впустую весь таймер при пустом цехе.
        if (candidates.length === 0) {
          continue;
        }
        if (!hasInFlight(resource.areaId)) {
          // Набирать некого: пустая печь ждёт только тех, кто уже в пути.
          // Ниже идёт укладка «что есть» без проверки таймера.
        } else {
        // readyAt есть у готовой операции; null означает «ещё не готова».
        const firstReady = firstReadyAt(candidates);
        if (firstReady === null) {
          continue;
        }
        if (now - firstReady < PLANT_STAND.chargeGatherMinutes) {
          continue;
        }
        }
      }
      let occupied = 0;
      let chargeEnd: number | null = null;
      for (const candidate of candidates) {
        const seats = chargeSeats(shop, candidate.id);
        if (occupied + seats > resource.chargePieces) {
          break;
        }
        // Режим термообработки один на всю садку: время берётся у первой
        // детали, остальные закрываются с ней одновременно.
        const duration = durationOf(candidate);
        if (duration <= 0) {
          throw new Error(`У операции «${candidate.id}» нет длительности.`);
        }
        const finish: number = chargeEnd ?? now + duration;
        place(candidate, resource.id, now, finish, null, true, finish);
        if (chargeEnd === null) {
          chargeEnd = finish;
        }
        occupied += seats;
      }
    }
  }

  function tick(now: number, allowStart: boolean): void {
    shop = at(shop, instant(now));
    machinesArrived(now);
    launchArrived(now);
    completeDue(now);
    receiveWarehouses(now);
    // Забор идёт сразу после приёмки: собранный в эту минуту заказ получил
    // время приезда, и если оно уже наступило, склад освобождается.
    shipDue(now);
    snap(now);
    if (allowStart) {
      startResources(now);
    }
  }

  tick(0, true);
  let now = 0;
  let steps = 0;
  // Прогон можно остановить на минуте: срез цеха игры берётся тогда из середины
  // прогона, а не фильтрацией готового результата. Иначе события после минуты
  // уже случились, и срез показывает будущее.
  const stopAt = input.stopAt;
  const limit = Math.min(horizonEnd, stopAt ?? horizonEnd);
  while (now < limit) {
    let next = limit;
    for (const job of jobs) {
      if (job.finishAt > now && job.finishAt < next) {
        next = job.finishAt;
      }
    }
    for (const downtime of shop.downtimes) {
      if (downtime.until !== null && downtime.until > now && downtime.until < next) {
        next = downtime.until;
      }
    }
    const boundary = (Math.floor(now / SHIFT_MINUTES) + 1) * SHIFT_MINUTES;
    if (boundary > now && boundary < next) {
      next = boundary;
    }
    // Забор — не операция и не простой, поэтому сам в список событий не
    // попадает. Без этой точки он ждал бы границы смены, и заданная задержка
    // превращалась бы в «до конца смены».
    for (const due of pickups.values()) {
      if (due > now && due < next) {
        next = due;
      }
    }

    // Снимок смены НЕ здесь: `next` ещё может уменьшиться из-за запуска или
    // прихода станка (ниже), и тогда условие по `boundary` проверено на
    // устаревшем `next` — снимок брался раньше времени, а на следующем витке
    // брался ещё раз для той же границы. Отсюда дубль кадра `at=2160`.
    // Снимок отдаётся после `now = next`, когда минута действительно достигнута.
    for (const launch of pendingLaunches) {
      if (launch.at > now && launch.at < next) {
        next = launch.at;
      }
    }
    for (const arrival of pendingArrivals) {
      if (arrival.at > now && arrival.at < next) {
        next = arrival.at;
      }
    }
    // Таймер набора — не событие: без отдельной точки пробуждения он
    // срабатывал на границе смены, перелетая на сотни минут.
    for (const due of gatherDeadlines(now, next)) {
      next = due;
    }
    if (next <= now) {
      throw new Error('Часы цеха не продвинулись.');
    }
    now = next;
    // Снимок смены: одна точка на смену. Метка — номер ТЕКУЩЕЙ смены (та, что
    // закончилась на этой минуте), а `at` в кадре = shift * SHIFT_MINUTES,
    // поэтому кадр показывает состояние на конец своей смены. Раньше снимок
    // брался до финального выбора `next` — одна смена попадала дважды.
    if (snapshots !== null && now % SHIFT_MINUTES === 0 && now > 0) {
      snapshots(now / SHIFT_MINUTES - 1, at(shop, instant(now)));
    }
    steps += 1;
    if (steps > horizonEnd) {
      throw new Error('Слишком много шагов прогона.');
    }
    // На минуте остановки старты ещё разрешены — иначе срез отстаёт на шаг и
    // показывает операцию, которая к этой минуте уже началась. За пределом
    // остановки стартов нет: прогон кончился.
    // Без остановки (стенд) правило прежнее: на последней минуте горизонта
    // стартов нет, эталоны стенда держатся на этом.
    tick(now, stopAt === undefined ? now < horizonEnd : now <= stopAt);
  }

  return { shop, starts, completions, shipments, pickups: pickupLog, readyAtShift, failureBusyMinute };
}

export function shiftEnd(at: SimInstant): number {
  return (Math.floor(at / SHIFT_MINUTES) + 1) * SHIFT_MINUTES;
}
