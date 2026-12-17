import { SHIFT_MINUTES } from '../contract/time.ts';

import { buildFinance, type Finance } from './finance.ts';

function emptyFinance(): Finance {
  return {
    ledger: [],
    summary: {
      opening: 0,
      income: 0,
      expense: 0,
      byReason: {
        payment: 0,
        material: 0,
        purchase: 0,
        upgrade: 0,
        overhead: 0,
        penalty: 0,
      },
    },
  };
}

import type { ShopCompletion, ShopStart } from '../plant/engine.ts';
import type { OperationStatus, PlantBatch, PlantOperation, Resource } from '../plant/state.ts';
import type { Part, PartEvent } from '../plant/part.ts';
import type {
  AcceptedShiftValue,
  FourMetrics,
  PortfolioValue,
  ScheduleRiskValue,
} from '../system/metrics.ts';
import type { LevelName, OverlayName } from './levels.ts';

/**
 * Предупреждение для того, кто читает след отдельно от модели.
 * Текст совпадает с шапкой docs/TRACE-EXAMPLE.json: ключи шапки те же.
 */
export const TRACE_NOTE = 'Числа модельные. Структура и ключи — реальные, из срезов прогона.';

export interface TraceMeta {
  readonly seed: number;
  readonly level: LevelName;
  readonly overlay: OverlayName;
  readonly horizonShifts: number;
  readonly shiftMinutes: number;
  readonly note: string;
}

export interface TraceOrderEvent {
  readonly at: number;
  readonly type: 'order-registered';
  readonly orderId: string;
  readonly contractDue: number | null;
}

export interface TraceBatchEvent {
  readonly at: number;
  readonly type: 'batch-appeared';
  readonly batchId: string;
  readonly orderId: string;
  readonly appearedAt: number;
  readonly qty: number;
}

export interface TraceReadyEvent {
  readonly at: number;
  readonly type: 'operation-ready';
  readonly operationId: string;
  readonly batchId: string;
  readonly areaId: string;
  readonly readyAt: number;
}

export interface TraceStartedEvent {
  readonly at: number;
  readonly type: 'operation-started';
  readonly operationId: string;
  readonly batchId: string;
  readonly areaId: string;
  /** Станок, который взял деталь. Участка мало: экран движения читает только след. */
  readonly resourceId: string;
  readonly startedAt: number;
}

export interface TraceCompletedEvent {
  readonly at: number;
  readonly type: 'operation-completed';
  readonly operationId: string;
  readonly batchId: string;
  /**
   * Станок, который освободился. У приёмки на склад станка нет — null.
   * Поле есть всегда: у события закрытия один набор ключей.
   */
  readonly resourceId: string | null;
  readonly done: number;
  readonly good: number;
}

/**
 * Одно и то же поле у обоих решений, как в docs/TRACE-EXAMPLE.json.
 * Приоритет заполняет ранг. Приём и отложение ранга не имеют: в поле null,
 * партия — та, которую заказ запускает. Пустое поле не выкидывается.
 */
export interface TraceDecisionEvent {
  readonly at: number;
  readonly type: 'decision-applied';
  readonly decisionType:
    | 'priority'
    | 'accept-order'
    | 'defer-order'
    | 'take-order'
    | 'reject-order'
    | 'launch-order'
    | 'buy-machine'
    | 'upgrade-area'
    | 'upgrade-office';
  readonly batchId: string;
  readonly appliedAt: number;
  readonly rank: number | null;
}

/**
 * Событие детали. Пишется из истории самой детали, а не пересчитывается
 * из операций: история — часть модели, и след обязан показывать то же самое.
 *
 * Шесть типов из ТЗ: появилась, встала в очередь, взята ресурсом, закрыта
 * (передана дальше), признана браком, достигла склада. Седьмой — отрыв.
 */
export interface TracePartEvent {
  readonly at: number;
  readonly type:
    | 'part-appeared'
    | 'part-ready'
    | 'part-started'
    | 'part-closed'
    | 'part-scrap'
    | 'part-stock'
    | 'part-apart';
  readonly partId: string;
  readonly batchId: string;
  readonly typeId: string;
  readonly areaId: string | null;
  readonly sequence: number;
}

export type TraceEvent =
  | TraceOrderEvent
  | TraceBatchEvent
  | TraceReadyEvent
  | TraceStartedEvent
  | TraceCompletedEvent
  | TraceDecisionEvent
  | TracePartEvent;

export interface TraceMetric<T> {
  readonly value: T;
  readonly coverage: number;
}

export interface TraceOverloadValue {
  readonly overloadedCount: number;
  readonly queueByUnit: readonly { readonly unit: string; readonly amount: number }[];
  /**
   * Разбивка по участкам. Без неё внешний экран видит только счётчик
   * `overloadedCount` и не может показать, КАКОЙ участок перегружен: разбор
   * печатает «0» вместо названия. Поля совпадают с `OverloadArea`.
   */
  readonly areas: readonly {
    readonly areaId: string;
    readonly areaName: string;
    readonly load: number | null;
    readonly overloaded: boolean;
    readonly queueUnit: string;
    readonly queueAmount: number;
    readonly problem: string;
  }[];
}

export interface TraceFrameBatch {
  readonly batchId: string;
  readonly areaId: string;
  readonly status: string;
  readonly waitedMinutes: number;
}

export interface TraceFramePart {
  readonly partId: string;
  readonly batchId: string;
  readonly typeId: string;
  readonly areaId: string | null;
  readonly status: string;
  readonly sequence: number;
  readonly waitedMinutes: number;
}

/**
 * Загрузка станка на границе смены.
 * Деталь в очереди сюда не попадает: у неё нет запуска и нет id станка.
 */
export interface TraceFrameMachine {
  readonly id: string;
  readonly machineClass: string;
  readonly busy: boolean;
  /** Первая по id деталь, если станок занят. Пусто, если станок свободен. */
  readonly partId: string | null;
  /** Все детали на станке. У садки их несколько, у discrete и personnel — одна. */
  readonly partIds: readonly string[];
}

/** Уровни цеха в кадре: участки по id и уровень кабинета. */
export interface TraceFrameLevels {
  /** Уровень каждого участка. Единица — начальный, как в модели. */
  readonly areas: Readonly<Record<string, number>>;
  /** Уровень кабинета директора. */
  readonly office: number;
}

export interface TraceFrame {
  readonly shift: number;
  readonly at: number;
  /**
   * Уровни цеха на границе смены.
   *
   * Необязательное: записи, снятые до появления поля, читаются как есть, и
   * экран тогда не рисует уровень вовсе. Показать «Ур.1» там, где уровни не
   * писались, значило бы выдать отсутствие данных за факт.
   *
   * Берётся из состояния партии, а не пересчитывается из команд: пересчёт
   * дублировал бы правила модели и разошёлся бы при первом их изменении.
   */
  readonly levels?: TraceFrameLevels;
  readonly metrics: {
    readonly portfolio: TraceMetric<PortfolioValue>;
    readonly overload: TraceMetric<TraceOverloadValue>;
    readonly acceptedShift: TraceMetric<AcceptedShiftValue>;
    readonly scheduleRisk: TraceMetric<ScheduleRiskValue>;
  };
  readonly batches: readonly TraceFrameBatch[];
  /** Положение каждой детали на границе смены. */
  readonly parts: readonly TraceFramePart[];
  /** Загрузка каждого станка. Склад станков не имеет, поэтому его здесь нет. */
  readonly machines: readonly TraceFrameMachine[];
}

export interface Trace {
  readonly meta: TraceMeta;
  readonly events: readonly TraceEvent[];
  readonly frames: readonly TraceFrame[];
  /** Финансовая лента и сводка. Собирается из account.lines того же прогона. */
  readonly finance: Finance;
}

export type TraceDecision =
  | {
      readonly type: 'priority';
      readonly batchId: string;
      readonly rank: number;
      readonly appliedAt: number;
    }
  | {
      readonly type: 'accept-order' | 'defer-order';
      readonly orderId: string;
      readonly appliedAt: number;
    }
  /**
   * Воздействие руководителя в игре: взятие, отклонение, запуск, покупка станка.
   * Несёт вид и предмет, чтобы запись не разбирала текст действия.
   */
  | {
      readonly type: 'game-decision';
      readonly kind:
        | 'take-order'
        | 'reject-order'
        | 'launch-order'
        | 'buy-machine'
        | 'upgrade-area'
        | 'upgrade-office'
        | 'priority';
      readonly subject: string;
      readonly action: string;
      readonly appliedAt: number;
    };

export interface TraceFrameSource {
  readonly shift: number;
  readonly metrics: FourMetrics;
  readonly batches: readonly PlantBatch[];
  readonly operations: readonly PlantOperation[];
  readonly parts: readonly Part[];
  readonly resources: readonly Resource[];
  /** Закрытия операций: нужны, чтобы кадр не показывал ещё не случившееся. */
  readonly completions?: readonly ShopCompletion[];
  /**
   * Уровни цеха на границе смены — из состояния партии.
   *
   * Необязательное, потому что не всякий источник кадра ведёт уровни: стенд их
   * не знает вовсе. Кадр без уровней остаётся годным, экран просто не рисует
   * уровень.
   */
  readonly levels?: TraceFrameLevels;
}

export interface TraceBuildInput {
  readonly seed: number;
  readonly level: LevelName;
  readonly overlay: OverlayName;
  /** Горизонт сессии. В шапке, даже если сыграны ещё не все смены. */
  readonly horizonShifts: number;
  /** Сколько смен уже прогнано: горизонт последнего выданного среза. */
  readonly playedShifts: number;
  readonly orders: readonly {
    readonly id: string;
    readonly arrivesAt: number;
    readonly contractDue: number | null;
    readonly batchIds: readonly string[];
  }[];
  readonly batches: readonly PlantBatch[];
  readonly operations: readonly PlantOperation[];
  /** Детали: положение в кадре и события в следе берутся отсюда. */
  readonly parts: readonly Part[];
  readonly starts: readonly ShopStart[];
  readonly completions: readonly ShopCompletion[];
  readonly decisions: readonly TraceDecision[];
  readonly frames: readonly TraceFrameSource[];
  /** Финансовая лента. Собирается снаружи из account.lines. Для следов без счёта — отсутствует. */
  readonly finance?: import('./finance.ts').Finance;
}

interface SortKey {
  readonly at: number;
  readonly group: number;
  readonly id: string;
  readonly phase: number;
  readonly index: number;
}

function byKey(left: SortKey, right: SortKey): number {
  if (left.at !== right.at) {
    return left.at - right.at;
  }
  if (left.group !== right.group) {
    return left.group - right.group;
  }
  if (left.id !== right.id) {
    return left.id < right.id ? -1 : 1;
  }
  if (left.phase !== right.phase) {
    return left.phase - right.phase;
  }
  return left.index - right.index;
}

function requireOperation(operations: ReadonlyMap<string, PlantOperation>, operationId: string): PlantOperation {
  const operation = operations.get(operationId);
  if (operation === undefined) {
    throw new Error(`Операция «${operationId}» есть в ходе прогона и отсутствует в цехе.`);
  }
  return operation;
}


/** Тип события следа по событию истории детали. */
function partEventType(event: PartEvent): TracePartEvent['type'] | null {
  switch (event.type) {
    case 'appeared':
      return 'part-appeared';
    case 'ready':
      return 'part-ready';
    case 'started':
      return 'part-started';
    case 'closed':
      return 'part-closed';
    case 'scrap':
      return 'part-scrap';
    case 'stock':
      return 'part-stock';
    case 'apart':
      return 'part-apart';
    default:
      return null;
  }
}

/** Порядок событий внутри одной минуты: от появления к складу. */
function partPhase(event: PartEvent): number {
  switch (event.type) {
    case 'appeared':
      return 0;
    case 'ready':
      return 1;
    case 'started':
      return 2;
    case 'closed':
      return 3;
    case 'scrap':
      return 4;
    case 'apart':
      return 5;
    case 'stock':
      return 6;
    default:
      return 7;
  }
}

/**
 * Положение деталей на границе смены.
 *
 * Берётся из истории детали, а не из операций: деталь помнит свои переходы,
 * и кадр обязан показывать то же состояние, что и её история на эту минуту.
 */
function partsOf(parts: readonly Part[], boundary: number): TraceFramePart[] {
  const rows: TraceFramePart[] = [];
  for (const part of parts) {
    const seen = part.history.filter((event) => event.at <= boundary);
    const appeared = seen.find((event) => event.type === 'appeared');
    if (appeared === undefined) {
      continue;
    }
    const last = seen[seen.length - 1];
    if (last === undefined) {
      continue;
    }
    const status = statusAt(last);
    if (status === null) {
      continue;
    }
    // Участок и шаг маршрута берутся из события, а не с детали: у детали это
    // ТЕКУЩЕЕ положение после полного прогона, и кадр показывал будущее —
    // «партия на складе, а детали ещё в печи».
    const readyAt = seen.find((event) => event.type === 'ready');
    const startedAt = seen.find((event) => event.type === 'started');
    let waited = 0;
    if (status === 'ready' && readyAt !== undefined) {
      waited = boundary - readyAt.at;
    } else if (startedAt !== undefined && readyAt !== undefined) {
      waited = startedAt.at - readyAt.at;
    }
    rows.push({
      partId: part.id,
      batchId: part.batchId,
      typeId: part.typeId,
      areaId: last.areaId ?? part.areaId,
      status,
      sequence: last.sequence,
      waitedMinutes: Math.max(0, waited),
    });
  }
  return rows;
}

/** Состояние детали по последнему событию её истории на минуту. */
function statusAt(event: PartEvent): string | null {
  switch (event.type) {
    case 'appeared':
      return 'not-ready';
    case 'ready':
      return 'ready';
    case 'started':
      return 'running';
    case 'closed':
      return 'transfered';
    case 'scrap':
      return 'scrap';
    case 'stock':
      return 'stock';
    // Отгруженная деталь у заказчика — она всё ещё существует: скрывать её
    // из кадра нельзя, иначе партия «на складе», а деталей нет, хотя цех их
    // видит. Раньше `shipped` не был известен и деталь молча пропадала.
    case 'shipped':
      return 'shipped';
    case 'apart':
      return 'apart';
    default:
      return null;
  }
}

function frameOf(source: TraceFrameSource): TraceFrame {
  const boundary = source.shift * SHIFT_MINUTES;
  const batches: TraceFrameBatch[] = [];
  for (const batch of source.batches) {
    if (batch.appearedAt > boundary) {
      continue;
    }
    const ops = source.operations.filter((operation) => operation.batchId === batch.id);
    // Учётная ведомость (брак, отрыв) — не партия движения: у неё нет
    // операций и маршрута, по цеху она не идёт. В кадр она не попадает,
    // иначе у неё «нет участка».
    if (ops.length === 0) {
      continue;
    }
    // Статус операции НА ГРАНИЦЕ кадра, а не в конце прогона. Срез смены снят
    // на её конец (прогон horizonShifts = shift + 1), поэтому без пересчёта
    // кадр показывал будущее: партия «done на складе», когда детали ещё шли.
    // Снимок из `gameTrace` уже остановлен на границе — там пересчёт не нужен.
    const closedBy = new Map<string, number>();
    for (const completion of source.completions ?? []) {
      if (completion.final) {
        closedBy.set(completion.operationId, completion.at);
      }
    }
    type AtBoundary = { operation: PlantOperation; status: OperationStatus };
    const atBoundary: AtBoundary[] = [];
    for (const operation of ops) {
      if (source.completions === undefined) {
        atBoundary.push({ operation, status: operation.status });
        continue;
      }
      // Ещё не открылась к этой минуте — её в кадре нет.
      if (operation.readyAt !== null && operation.readyAt > boundary) {
        continue;
      }
      if (operation.startedAt !== null && operation.startedAt > boundary) {
        atBoundary.push({ operation, status: 'ready' });
        continue;
      }
      const closedAt = closedBy.get(operation.id);
      const running = operation.status === 'done' && (closedAt === undefined || closedAt > boundary);
      atBoundary.push({ operation, status: running ? 'running' : operation.status });
    }
    if (atBoundary.length === 0) {
      continue;
    }
    // Текущее положение партии — самый ДАЛЬНИЙ шаг маршрута, видимый к границе.
    // Первая операция списка — всегда шаг 0, поэтому партия «застревала» на ЧПУ.
    const farthest = (rows: AtBoundary[]): AtBoundary | null => {
      let best: AtBoundary | null = null;
      for (const row of rows) {
        if (best === null || row.operation.sequence > best.operation.sequence) {
          best = row;
        }
      }
      return best;
    };
    const current = farthest(atBoundary.filter((row) => row.status === 'running'))
      ?? farthest(atBoundary.filter((row) => row.status === 'ready'))
      ?? farthest(atBoundary.filter((row) => row.status === 'not-ready'))
      ?? null;
    const lastDone = farthest(atBoundary.filter((row) => row.status === 'done'));
    // Партия закрыта, когда все её видимые детали уже на складе ГП: склад —
    // конец маршрута. Статус операции там не помогает: склад закрывается
    // отдельным событием, а не порцией операции.
    const partsHere = source.parts.filter((part) => part.batchId === batch.id);
    const partsAtBoundary = partsOf(partsHere, boundary);
    // Деталей в цехе больше нет — они либо на складе, либо уже забраны
    // заказчиком. И то и другое значит: партия прошла маршрут.
    const gone = partsAtBoundary.length === 0;
    const allStocked = partsAtBoundary.length > 0 && partsAtBoundary.every((part) => part.status === 'stock');
    const allDone = atBoundary.every((row) => row.status === 'done') || allStocked || gone;
    if (allDone) {
      batches.push({
        batchId: batch.id,
        areaId: 'area-fg',
        status: 'done',
        waitedMinutes: 0,
      });
      continue;
    }
    const areaId = current?.operation.areaId ?? lastDone?.operation.areaId;
    if (areaId === undefined) {
      throw new Error(`У партии «${batch.id}» на смене ${source.shift} нет участка.`);
    }
    const readyAt = current?.operation.readyAt ?? null;
    const waitedMinutes = current !== null && readyAt !== null && readyAt <= boundary ? boundary - readyAt : 0;
    batches.push({
      batchId: batch.id,
      areaId,
      status: allDone ? 'done' : (current?.status ?? 'done'),
      waitedMinutes,
    });
  }
  const metrics = source.metrics;
  return {
    shift: source.shift,
    at: boundary,
    metrics: {
      portfolio: {
        value: {
          openCount: metrics.portfolio.value.openCount,
          remainderNormHours: metrics.portfolio.value.remainderNormHours,
          ordersWithoutNorm: metrics.portfolio.value.ordersWithoutNorm,
        },
        coverage: metrics.portfolio.coverage,
      },
      overload: {
        value: {
          overloadedCount: metrics.overload.value.overloadedCount,
          queueByUnit: metrics.overload.value.queueByUnit.map((row) => ({ unit: row.unit, amount: row.amount })),
          areas: metrics.overload.value.areas.map((row) => ({
            areaId: row.areaId,
            areaName: row.areaName,
            load: row.load,
            overloaded: row.overloaded,
            queueUnit: row.queueUnit,
            queueAmount: row.queueAmount,
            problem: row.problem,
          })),
        },
        coverage: metrics.overload.coverage,
      },
      acceptedShift: {
        value: {
          normHours: metrics.acceptedShift.value.normHours,
          masterCloses: metrics.acceptedShift.value.masterCloses,
          workerCloses: metrics.acceptedShift.value.workerCloses,
          duplicateFacts: metrics.acceptedShift.value.duplicateFacts,
        },
        coverage: metrics.acceptedShift.coverage,
      },
      scheduleRisk: {
        value: {
          overdue: metrics.scheduleRisk.value.overdue,
          onTime: metrics.scheduleRisk.value.onTime,
          unevaluated: metrics.scheduleRisk.value.unevaluated,
        },
        coverage: metrics.scheduleRisk.coverage,
      },
    },
    batches,
    parts: partsOf(source.parts, boundary),
    machines: machinesOfFrame(source),
    // Поле добавляется только когда источник его знает: пустой объект уровней
    // означал бы «уровней нет», а это другая величина, чем «не записывали».
    ...(source.levels === undefined ? {} : { levels: source.levels }),
  };
}

/** Станки кадра — по возрастанию id, чтобы порядок каталога не менял след. */
function machinesOfFrame(source: TraceFrameSource): TraceFrameMachine[] {
  return [...source.resources]
    .sort((left, right) => (left.id < right.id ? -1 : left.id > right.id ? 1 : 0))
    .map((resource) => {
      const partIds = source.operations
        .filter((operation) => operation.resourceId === resource.id && operation.status === 'running')
        .map((operation) => operation.partId)
        .sort((left, right) => (left < right ? -1 : left > right ? 1 : 0));
      return {
        id: resource.id,
        machineClass: resource.machineClass,
        busy: partIds.length > 0,
        partId: partIds[0] ?? null,
        partIds,
      };
    });
}

/**
 * След из уже посчитанного прогона и выданных срезов.
 * Очередь, садку и контроль не вызывает: только раскладывает то, что прогон уже записал.
 */
export function buildTrace(input: TraceBuildInput): Trace {
  const end = input.playedShifts * SHIFT_MINUTES;
  const orderOfBatch = new Map<string, string>();
  for (const order of input.orders) {
    for (const batchId of order.batchIds) {
      orderOfBatch.set(batchId, order.id);
    }
  }
  const operationOf = new Map(input.operations.map((operation) => [operation.id, operation]));
  const tagged: { readonly key: SortKey; readonly event: TraceEvent }[] = [];

  function push(key: Omit<SortKey, 'index'>, event: TraceEvent): void {
    tagged.push({ key: { ...key, index: tagged.length }, event });
  }

  for (const order of input.orders) {
    if (order.arrivesAt >= end) {
      continue;
    }
    push(
      { at: order.arrivesAt, group: 0, id: order.id, phase: 0 },
      { at: order.arrivesAt, type: 'order-registered', orderId: order.id, contractDue: order.contractDue },
    );
  }

  for (const batch of input.batches) {
    // Партия знает свою заявку сама. Каталог её не содержит, если партия
    // создана по ходу прогона: ведомость на брак, отрыв, деталь брака.
    // Искать только по каталогу — значит падать на первом же таком случае.
    const orderId = orderOfBatch.get(batch.id) ?? batch.orderId;
    if (orderId === undefined || orderId === '') {
      throw new Error(`Партия «${batch.id}» без заявки.`);
    }
    push(
      { at: batch.appearedAt, group: 1, id: batch.id, phase: 0 },
      {
        at: batch.appearedAt,
        type: 'batch-appeared',
        batchId: batch.id,
        orderId,
        appearedAt: batch.appearedAt,
        qty: batch.qty,
      },
    );
  }

  for (const operation of input.operations) {
    if (operation.readyAt === null) {
      continue;
    }
    push(
      { at: operation.readyAt, group: 3, id: operation.id, phase: 0 },
      {
        at: operation.readyAt,
        type: 'operation-ready',
        operationId: operation.id,
        batchId: operation.batchId,
        areaId: operation.areaId,
        readyAt: operation.readyAt,
      },
    );
  }

  for (const start of input.starts) {
    const operation = requireOperation(operationOf, start.operationId);
    push(
      { at: start.at, group: 3, id: start.operationId, phase: 1 },
      {
        at: start.at,
        type: 'operation-started',
        operationId: start.operationId,
        batchId: operation.batchId,
        areaId: operation.areaId,
        resourceId: start.resourceId,
        startedAt: start.at,
      },
    );
  }

  for (const completion of input.completions) {
    const good = completion.done - completion.scrap;
    if (!Number.isInteger(completion.done) || !Number.isInteger(good) || good < 0 || good > completion.done) {
      throw new Error(`Порция «${completion.operationId}» не сходится: сделано ${completion.done}, годных ${good}.`);
    }
    push(
      { at: completion.at, group: 3, id: completion.operationId, phase: 2 },
      {
        at: completion.at,
        type: 'operation-completed',
        operationId: completion.operationId,
        batchId: completion.batchId,
        resourceId: completion.resourceId,
        done: completion.done,
        good,
      },
    );
  }

  for (const decision of input.decisions) {
    if (decision.type === 'game-decision') {
      // Воздействие руководителя. Стоит после готовности операций (group 3),
      // чтобы причина была раньше следствия, но раньше событий деталей (group 4).
      push(
        { at: decision.appliedAt, group: 3, id: decision.subject, phase: 3 },
        {
          at: decision.appliedAt,
          type: 'decision-applied',
          decisionType: decision.kind,
          batchId: decision.subject,
          appliedAt: decision.appliedAt,
          rank: null,
        },
      );
      continue;
    }
    if (decision.type === 'priority') {
      push(
        { at: decision.appliedAt, group: 2, id: decision.batchId, phase: 2 },
        {
          at: decision.appliedAt,
          type: 'decision-applied',
          decisionType: 'priority',
          batchId: decision.batchId,
          appliedAt: decision.appliedAt,
          rank: decision.rank,
        },
      );
      continue;
    }
    const order = input.orders.find((item) => item.id === decision.orderId);
    if (order === undefined || order.batchIds.length === 0) {
      throw new Error(`Решение по заказу «${decision.orderId}» без партии.`);
    }
    const phase = decision.type === 'accept-order' ? 0 : 1;
    for (const batchId of order.batchIds) {
      push(
        { at: decision.appliedAt, group: 2, id: batchId, phase },
        {
          at: decision.appliedAt,
          type: 'decision-applied',
          decisionType: decision.type,
          batchId,
          appliedAt: decision.appliedAt,
          rank: null,
        },
      );
    }
  }

  // События деталей берутся из их истории: модель уже записала каждый
  // переход, и след не пересчитывает его заново.
  for (const part of input.parts) {
    for (const event of part.history) {
      if (event.at >= end) {
        continue;
      }
      const type = partEventType(event);
      if (type === null) {
        continue;
      }
      push(
        { at: event.at, group: 4, id: part.id, phase: partPhase(event) },
        {
          at: event.at,
          type,
          partId: part.id,
          batchId: part.batchId,
          typeId: part.typeId,
          areaId: event.areaId,
          // Шаг берётся из события: у детали `sequence` — текущий шаг, и по
          // нему все её прошлые события показывали бы последний.
          sequence: event.sequence,
        },
      );
    }
  }

  tagged.sort((left, right) => byKey(left.key, right.key));
  return {
    meta: {
      seed: input.seed,
      level: input.level,
      overlay: input.overlay,
      horizonShifts: input.horizonShifts,
      shiftMinutes: SHIFT_MINUTES,
      note: TRACE_NOTE,
    },
    events: tagged.map((row) => row.event),
    frames: input.frames.map(frameOf),
    finance: input.finance ?? emptyFinance(),
  };
}
