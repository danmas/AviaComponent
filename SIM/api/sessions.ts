import { randomUUID } from 'node:crypto';

import { CONTRACT_STAND } from '../contract/stand.ts';
import { PACES, TIME_SCALES, type Pace } from '../contract/progression.ts';
import type { RoleRecordsSlice, ShopSlice } from '../contract/slices.ts';
import { SHIFT_MINUTES, instant, shiftWindow } from '../contract/time.ts';
import type { UnitKind } from '../contract/units.ts';
import type { PriorityOrder } from '../plant/engine.ts';
import { shopSlice } from '../plant/state.ts';
import type { PlantState } from '../plant/state.ts';
import { MARKET_PART_TYPES, readCatalog } from '../plant/catalog.ts';
import {
  planRewind,
  pastMinuteRefusal,
  scenarioName,
  withScenario,
  type Scenario,
} from '../run/rewind.ts';
import { buildFilm, type Film } from '../run/film.ts';
import type { PartType } from '../plant/stand.ts';
import { ordersFor } from '../run/catalog.ts';
import { gameTrace, officeAt, officeFromState, openGame, applyCommand, collectPayments, chargeOverhead, outcomeSnapshot, replay, settle, shopAt, traceAt, setOverhead, overheadCostsNow, type GameCommand, type OfficeBody, type GameState } from '../run/game.ts';
import { readRecord, recordOf, type GameRecord, type GameRecordOutcome } from '../run/record.ts';
import { EXPECTED, LEVEL_NAMES, OVERLAY_NAMES, type LevelName, type OverlayName } from '../run/levels.ts';
import { type OrderChoice } from '../run/run.ts';
import { runStand } from '../run/run.ts';
import { buildTrace, type Trace, type TraceDecision, type TraceFrameSource } from '../run/trace.ts';
import { orderDecisionRecord, recordDecision, type DecisionRecord } from '../system/journal.ts';
import { isTermKind } from '../system/market.ts';
import { DEFAULT_MARKET_RHYTHM, type MarketRhythm } from '../system/market-generator.ts';
import { fourMetrics, summarySlice, type FourMetrics, type MetricId } from '../system/metrics.ts';
import { STAGE_LABEL } from '../system/preparation.ts';
import type { SystemRecords } from '../system/types.ts';
import { replayWithinWindow, trimToWindow, type ReplaySlice } from './stream.ts';
import { API_VERSION, type ApiVersion } from './version.ts';

export const DECISION_TYPES = ['priority', 'accept-order', 'defer-order'] as const;

const METRIC_IDS = ['portfolio', 'overload', 'acceptedShift', 'scheduleRisk'] as const satisfies readonly MetricId[];

export class ApiError extends Error {
  readonly statusCode: number;

  constructor(statusCode: number, message: string) {
    super(message);
    this.name = 'ApiError';
    this.statusCode = statusCode;
  }
}

export interface QuantityPlain {
  readonly kind: UnitKind;
  readonly amount: number;
}

export interface SummaryArea {
  readonly areaId: string;
  readonly areaName: string;
  readonly capacity: QuantityPlain;
  readonly plan: QuantityPlain;
  readonly queue: QuantityPlain;
}

export interface ReliabilityRow {
  readonly id: MetricId;
  readonly coverage: number;
}

/** Реестр — те же покрытия, что уже лежат в показателях. Отдельной формулы нет. */
export interface SummaryBody {
  readonly layer: 'summary';
  readonly shift: number;
  readonly metrics: FourMetrics;
  readonly reliability: readonly ReliabilityRow[];
  readonly areas: readonly SummaryArea[];
  /** Этап подготовки. Очередей и станков здесь нет. */
  readonly preparation: readonly {
    readonly orderId: string;
    readonly stage: string;
    readonly label: string;
  }[];
}

export interface ShopBody extends ShopSlice<PlantState> {
  readonly shift: number;
}

/** Срез завода игрока. Партии стенда сюда не входят. */
export interface GameShopBody {
  readonly layer: 'game-shop';
  readonly shift: number;
  readonly reality: PlantState;
}

export type RoleRow =
  | {
      readonly role: 'commercial';
      readonly kind: 'order';
      readonly ref: string;
      readonly at: null;
      readonly status: string;
      readonly contractDue: number | null;
      readonly stage: string;
      readonly stageLabel: string;
    }
  | {
      readonly role: 'normer';
      readonly kind: 'norm';
      readonly ref: string;
      readonly at: null;
      readonly orderId: string;
      readonly operationId: string | null;
      readonly norm: QuantityPlain;
    }
  | {
      readonly role: 'master' | 'worker';
      readonly kind: 'fact';
      readonly ref: string;
      readonly at: number;
      readonly orderId: string;
      readonly operationId: string;
      readonly trueTime: number;
    }
  | {
      readonly role: 'pdo';
      readonly kind: 'plan-date';
      readonly ref: string;
      readonly at: number;
      readonly orderId: string;
      readonly versionId: string;
      readonly calculatedDue: number | null;
    }
  | {
      readonly role: 'technologist';
      readonly kind: 'card';
      readonly ref: string;
      readonly at: null;
      readonly operationId: string;
      readonly technology: string | null;
      readonly production: string | null;
      readonly control: string | null;
      readonly done: number | null;
      readonly scrap: number | null;
    }
  | {
      readonly role: 'pdo';
      readonly kind: 'area-load';
      readonly ref: string;
      readonly at: null;
      readonly areaName: string;
      readonly capacity: QuantityPlain;
      readonly plan: QuantityPlain;
      readonly queue: QuantityPlain;
    };

export interface RolesBody extends RoleRecordsSlice<RoleRow> {
  readonly shift: number;
}

export type DecisionRow =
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
    };

export type SessionEvent =
  | { readonly seq: number; readonly at: number; readonly type: 'shift-started'; readonly payload: { readonly shift: number } }
  | { readonly seq: number; readonly at: number; readonly type: 'shift-completed'; readonly payload: { readonly shift: number } }
  | {
      readonly seq: number;
      readonly at: number;
      readonly type: 'metrics-updated';
      readonly payload: { readonly shift: number; readonly summary: SummaryBody };
    }
  | {
      readonly seq: number;
      readonly at: number;
      readonly type: 'decision-applied';
      readonly payload:
        | { readonly type: 'priority'; readonly batchId: string; readonly rank: number; readonly appliedAt: number }
        | { readonly type: 'accept-order' | 'defer-order'; readonly orderId: string; readonly appliedAt: number };
    }
  | {
      readonly seq: number;
      readonly at: number;
      readonly type: 'session-finished';
      readonly payload: { readonly shift: number; readonly horizonShifts: number };
    };

export interface SessionView {
  readonly id: string;
  readonly seed: number;
  readonly level: LevelName;
  readonly overlay: OverlayName;
  readonly horizonShifts: number;
  readonly currentShift: number;
  readonly decisions: readonly DecisionRow[];
  readonly createdAt: string;
  readonly replayable: true;
  readonly summary: SummaryBody;
  readonly decisionJournal: readonly DecisionRecord[];
  /** Минут симуляции за секунду. Число из контракта стенда, не из экрана. */
  readonly minutesPerSecond: number;
  /** Версия HTTP-контракта. Дублируется в теле: ответ может жить в файле, где пути уже нет. */
  readonly apiVersion?: ApiVersion;
  /** Режим «Рынок заказов» включён. Без него ритм не читается. */
  readonly market?: boolean;
  /** Ритм витрины: `steady` или `uneven`. Экран подписывает его по-русски. */
  readonly marketRhythm?: MarketRhythm;
}

export interface CreateSessionInput {
  readonly seed: number;
  readonly level: string;
  readonly overlay: string;
  readonly horizonShifts?: number;
  /**
   * Партия игры: горизонт окно, а не предел, и смена не бывает последней.
   * Стенд режим не включает, его горизонт остаётся 10–15 смен.
   */
  readonly endless?: boolean;
  /** Включить генератор «Рынок заказов» (sim-order-market). По умолчанию false. */
  readonly market?: boolean;
  /**
   * Ритм витрины рынка (sim-market-rhythm): `steady` или `uneven`.
   * Не передано — `steady`. Без рынка поле не читается.
   */
  readonly marketRhythm?: string;
  /**
   * Прогрессия уровней: участки, кабинет, накладные, цена заказов от уровня.
   * По умолчанию выключена — эталоны и фикстуры остаются прежними.
   */
  readonly progressionMode?: boolean;
  /** Темп партии словами: `fast` / `medium` / `long`. */
  readonly pace?: string;
  /** Множитель темпа напрямую: 1, 6, 24 или 60. Сильнее `pace`. */
  readonly timeScale?: number;
  /**
   * Стартовый капитал. По умолчанию 15 000 — партии без поля считаются как раньше.
   */
  readonly openingBalance?: number;
}

export interface DecisionInput {
  readonly type: string;
  readonly batchId?: string;
  readonly rank?: number;
  readonly orderId?: string;
  readonly appliedAt?: number;
}

export interface OfficeActInput {
  readonly type: string;
  readonly offerId?: string;
  readonly term?: string;
  readonly areaId?: string;
  readonly typeId?: string;
  readonly orderId?: string;
  /** Минута клиента. Без неё решение не записывается. */
  readonly at?: number;
}

export interface Sender {
  send(data: string): void;
}

interface IssuedSlice {
  readonly summary: SummaryBody;
  readonly shop: ShopBody;
  readonly roles: RolesBody;
}

interface Session {
  readonly id: string;
  readonly seed: number;
  readonly level: LevelName;
  readonly overlay: OverlayName;
  /**
   * Горизонт — окно вперёд от текущей смены, а не предел партии. Партия идёт,
   * пока играет руководитель, поэтому окно сдвигается на каждом шаге.
   * У стенда горизонт остаётся пределом: там партия конечна по смыслу.
   */
  horizonShifts: number;
  readonly endless: boolean;
  readonly market: boolean;
  /**
   * Ритм витрины. Фиксируется при создании и не меняется решениями директора:
   * иначе уже опубликованные лоты пришлось бы переписать.
   */
  readonly marketRhythm: MarketRhythm;
  /**
   * Прогрессия уровней включена. Ведёт партию: уровни, кабинет, накладные,
   * цена заказов от уровня. У стенда выключена.
   */
  readonly progression: boolean;
  currentShift: number;
  readonly decisions: DecisionRow[];
  readonly createdAt: string;
  readonly issued: IssuedSlice[];
  readonly events: SessionEvent[];
  readonly decisionJournal: DecisionRecord[];
  readonly gameCommands: GameCommand[];
  /**
   * Текущее состояние партии. Двигается инкрементально при командах.
   * replay используется только для загрузки и сборки фильма.
   */
  gameState: GameState;
  /**
   * Каталог типов, с которым открыта партия.
   *
   * Фиксируется при создании и не перечитывается: иначе правка нормы задним
   * числом меняла бы уже обещанную оплату взятого заказа. Новая партия берёт
   * каталог с диска заново.
   */
  readonly partTypes: readonly PartType[];
  /** Снимок записи. Пока просмотр не открыт, поле пустое и исход считается заново. */
  record: GameRecord | null;
  /** Просмотр записи: новые решения не принимаются. */
  playback: boolean;
  /**
   * Прожитые ветки: сохраняются перед откатом автоматически.
   *
   * Без этого откат стирал бы прожитое бесследно, а сравнивать варианты — это и
   * есть смысл тренажёра.
   */
  scenarios: Scenario[];
  nextSeq: number;
  /**
   * Часы партии.
   *
   * Время идёт само от реального с реальным темпом: иначе «сейчас» у кабинета и
   * цеха оказывается разным, и связка «решил → увидел, что стало» рвётся.
   * Минуту ведёт сервер, а не экран: закрытая вкладка не должна
   * останавливать производство.
   *
   * `elapsedMinutes` — сколько минут уже прожито (накоплено). При пуске
   * запоминается `lastTickAt`, и текущая минута считается как накопленное плюс
   * прошедшее с последнего тика. Так пауза и продолжение не теряют минуту.
   */
  clock: SessionClock;
  readonly listeners: Set<Sender>;
}

/**
 * Состояние часов партии.
 *
 * Отдельный объект, а не поля рядом: часы останавливаются на откате, паузе и
 * завершении партии, и держать три связанных поля вразброс — способ забыть
 * остановить одно из них.
 */
interface SessionClock {
  /** Сколько минут модели прожито. Копится тиком и не сбрасывается паузой. */
  elapsedMinutes: number;
  /** Идут ли часы. */
  running: boolean;
  /** Момент последнего тика, мс от эпохи. Нужен, чтобы не потерять дробную часть. */
  lastTickAt: number | null;
  /** Тикер процесса. `null`, когда часы стоят. */
  timer: ReturnType<typeof setInterval> | null;
  /**
   * Множитель темпа этой партии. Контрактный темп стенда не меняется: множитель
   * живёт в сессии, чтобы эталоны и фикстуры остались прежними.
   */
  timeScale: number;
}

/**
 * Часы партии наружу.
 *
 * `minute` — целое число: срез цеха отдаётся по целым минутам, и дробная часть
 * на экране была бы шумом. Темп отдаётся вместе с минутой, чтобы экран не держал
 * своего числа: иначе при смене темпа на сервере экраны разойдутся.
 */
export interface ClockState {
  readonly running: boolean;
  readonly minute: number;
  readonly currentShift: number;
  readonly horizonShifts: number;
  /** Фактический темп живых часов: темп контракта, умноженный на `timeScale`. */
  readonly minutesPerSecond: number;
  /** Множитель темпа этой партии. 1 — контрактный темп стенда. */
  readonly timeScale: number;
  /** Явный синоним темпа живых часов: отличать от скорости прокрутки записи. */
  readonly liveMinutesPerSecond: number;
}

function isLevel(value: string): value is LevelName {
  return (LEVEL_NAMES as readonly string[]).includes(value);
}

function isOverlay(value: string): value is OverlayName {
  return (OVERLAY_NAMES as readonly string[]).includes(value);
}

function snapshot<T>(value: T): T {
  return JSON.parse(JSON.stringify(value)) as T;
}

function plainQuantity(value: { readonly kind: UnitKind; readonly amount: number }): QuantityPlain {
  return { kind: value.kind, amount: value.amount };
}

function reliabilityOf(metrics: FourMetrics): readonly ReliabilityRow[] {
  return METRIC_IDS.map((id) => ({ id, coverage: metrics[id].coverage }));
}

function roleRows(records: SystemRecords): RoleRow[] {
  const rows: RoleRow[] = [];
  for (const order of records.orders) {
    rows.push({
      role: 'commercial',
      kind: 'order',
      ref: order.id,
      at: null,
      status: order.status,
      contractDue: order.contractDue,
      stage: order.stage,
      stageLabel: STAGE_LABEL[order.stage],
    });
  }
  for (const norm of records.norms) {
    rows.push({
      role: 'normer',
      kind: 'norm',
      ref: `${norm.orderId}:${norm.operationId ?? 'order'}`,
      at: null,
      orderId: norm.orderId,
      operationId: norm.operationId,
      norm: plainQuantity(norm.norm),
    });
  }
  for (const fact of records.facts) {
    rows.push({
      role: fact.author,
      kind: 'fact',
      ref: fact.id,
      at: fact.recordTime,
      orderId: fact.orderId,
      operationId: fact.operationId,
      trueTime: fact.trueTime,
    });
  }
  for (const plan of records.planDates) {
    rows.push({
      role: 'pdo',
      kind: 'plan-date',
      ref: `${plan.versionId}:${plan.orderId}`,
      at: plan.createdAt,
      orderId: plan.orderId,
      versionId: plan.versionId,
      calculatedDue: plan.calculatedDue,
    });
  }
  for (const card of records.cards) {
    rows.push({
      role: 'technologist',
      kind: 'card',
      ref: card.operationId,
      at: null,
      operationId: card.operationId,
      technology: card.technology,
      production: card.production,
      control: card.control,
      done: card.totals === null ? null : card.totals.done,
      scrap: card.totals === null ? null : card.totals.scrap,
    });
  }
  for (const load of records.areaLoads) {
    rows.push({
      role: 'pdo',
      kind: 'area-load',
      ref: load.areaId,
      at: null,
      areaName: load.areaName,
      capacity: plainQuantity(load.capacity),
      plan: plainQuantity(load.plan),
      queue: plainQuantity(load.queue),
    });
  }
  return rows;
}

/**
 * Срез на смену — прогон с горизонтом shift+1.
 * Мощность копируется из AreaLoadRecord, обработчик её не считает.
 * Выданный снимок хранится: решение на этой же смене меняет следующий перепрогон,
 * а уже отданный срез остаётся прежним.
 */
/**
 * Срез свода для партии игры. Считается из цеха игры, а не прогоном стенда:
 * стенд ограничен пятнадцатью сменами, и длинная партия на нём падала.
 */
function gameSlice(session: Session): IssuedSlice {
  // Состояние берём из кеша: он уже собран и двигается командами. replay здесь
  // стоил квадратично — смена 60 занимала 35 с вместо 200 мс.
  const state = session.gameState;
  const at = session.currentShift * SHIFT_MINUTES;
  const shop = shopAt(state, Math.min(at, session.horizonShifts * SHIFT_MINUTES));
  const done = shop.operations.filter((operation) => operation.status === 'done').length;
  const running = shop.operations.filter((operation) => operation.status === 'running').length;
  const queued = shop.operations.filter((operation) => operation.status === 'ready').length;
  const areas = shop.areas.map((area) => {
    const inArea = shop.operations.filter((operation) => operation.areaId === area.id);
    return {
      areaId: area.id,
      areaName: area.name,
      capacity: SHIFT_MINUTES,
      plan: inArea.length,
      queue: inArea.filter((operation) => operation.status === 'ready').length,
    };
  });
  const summary: SummaryBody = {
    layer: 'summary',
    shift: session.currentShift,
    metrics: {
      done: { value: done, unit: 'операций', coverage: 1 },
      running: { value: running, unit: 'операций', coverage: 1 },
      queue: { value: queued, unit: 'операций', coverage: 1 },
      parts: { value: shop.parts.length, unit: 'деталей', coverage: 1 },
    },
    reliability: { onTime: 0, missed: 0, scrap: 0 },
    areas,
    preparation: [],
  } as unknown as SummaryBody;
  return {
    summary,
    shop: { layer: 'shop', shift: session.currentShift, areas: [], resources: [], operations: [] } as unknown as ShopBody,
    roles: { layer: 'roles' } as unknown as RolesBody,
  };
}

function buildSlice(input: {
  readonly seed: number;
  readonly level: LevelName;
  readonly overlay: OverlayName;
  readonly shift: number;
  readonly priority: readonly PriorityOrder[];
  readonly orderChoices: readonly OrderChoice[];
}): IssuedSlice {
  const horizonShifts = input.shift + 1;
  const result = runStand({
    seed: input.seed,
    level: input.level,
    overlay: input.overlay,
    horizonShifts,
    priority: input.priority,
    ...(input.orderChoices.length === 0 ? {} : { orderChoices: input.orderChoices }),
  });
  const metrics = fourMetrics(
    result.records,
    { orders: result.records.orders.length, areas: EXPECTED.loadAreas, shiftFacts: EXPECTED.marks },
    shiftWindow(input.shift, horizonShifts),
  );
  const base = summarySlice(metrics);
  return snapshot({
    summary: {
      layer: base.layer,
      shift: input.shift,
      metrics: base.metrics,
      reliability: reliabilityOf(metrics),
      areas: result.records.areaLoads.map((row) => ({
        areaId: row.areaId,
        areaName: row.areaName,
        capacity: plainQuantity(row.capacity),
        plan: plainQuantity(row.plan),
        queue: plainQuantity(row.queue),
      })),
      preparation: result.records.orders.map((order) => ({
        orderId: order.id,
        stage: order.stage,
        label: STAGE_LABEL[order.stage],
      })),
    },
    shop: { ...shopSlice(result.shop), shift: input.shift },
    roles: { layer: 'roles', shift: input.shift, records: roleRows(result.records) },
  });
}

function priorityFor(session: Session, shift: number): PriorityOrder[] {
  const until = shift * SHIFT_MINUTES;
  const rows: PriorityOrder[] = [];
  for (const decision of session.decisions) {
    if (decision.type !== 'priority' || decision.appliedAt > until) {
      continue;
    }
    rows.push({ batchId: decision.batchId, rank: decision.rank, appliedAt: decision.appliedAt });
  }
  return rows;
}

function orderChoicesFor(session: Session, shift: number): OrderChoice[] {
  const until = shift * SHIFT_MINUTES;
  const rows: OrderChoice[] = [];
  for (const decision of session.decisions) {
    if ((decision.type !== 'accept-order' && decision.type !== 'defer-order') || decision.appliedAt > until) {
      continue;
    }
    rows.push({
      type: decision.type,
      orderId: decision.orderId,
      at: decision.appliedAt,
      basisMetric: 'portfolio',
    });
  }
  return rows;
}

function issue(session: Session, force = false): IssuedSlice {
  const existing = session.issued[session.currentShift];
  if (existing !== undefined && !force) {
    return existing;
  }
  // В партии игры стенда нет: свод считается из цеха игры. Прогон стенда
  // ограничен пятнадцатью сменами, поэтому длинная партия падала на 15-й.
  const slice = session.endless
    ? gameSlice(session)
    : buildSlice({
    seed: session.seed,
    level: session.level,
    overlay: session.overlay,
    shift: session.currentShift,
    priority: priorityFor(session, session.currentShift),
    orderChoices: orderChoicesFor(session, session.currentShift),
      });
  session.issued[session.currentShift] = slice;
  return slice;
}

function issuedFor(session: Session, shift: number | undefined): IssuedSlice {
  const index = shift ?? session.currentShift;
  if (!Number.isInteger(index) || index < 0) {
    throw new ApiError(400, 'Номер смены — целое число от нуля.');
  }
  const slice = session.issued[index];
  if (slice === undefined) {
    throw new ApiError(400, `Срез смены ${index} ещё не выдан.`);
  }
  return slice;
}

function publish(session: Session, event: Omit<SessionEvent, 'seq'>): SessionEvent {
  const stored = { ...event, seq: session.nextSeq } as SessionEvent;
  session.nextSeq += 1;
  session.events.push(stored);
  trimToWindow(session.events);
  const text = JSON.stringify(stored);
  for (const listener of [...session.listeners]) {
    try {
      listener.send(text);
    } catch {
      session.listeners.delete(listener);
    }
  }
  return stored;
}

/**
 * Текущая минута партии: прожитое плюс то, что идёт прямо сейчас.
 *
 * Считается на чтение, а не хранится целым числом: тик раз в секунду не совпадает
 * с моментом запроса, и без дробной части экран показывал бы минуту, отставшую на
 * секунду. Дробь усекается при выдаче — срез отдаётся по целым минутам.
 */
/**
 * Темп живых часов с учётом множителя партии.
 *
 * Одна точка: если множитель применять в нескольких местах, часы и смены
 * разойдутся — `minute` будет считать по контракту, а граница смены по сессии.
 */
function liveMinutesPerSecond(clock: SessionClock): number {
  return CONTRACT_STAND.minutesPerSecond * clock.timeScale;
}

/**
 * Множитель темпа из запроса.
 *
 * Принимаем только объявленные значения: произвольное число сделало бы игру
 * непроверяемой — при `timeScale: 1000` смена проходила бы за 3.6 секунды и
 * модель просто не успевала бы отработать смену внутри тика.
 */
function isPace(value: string): value is Pace {
  return (Object.keys(PACES) as readonly string[]).includes(value);
}

/**
 * Ритм витрины из запроса.
 *
 * Неизвестное значение — ошибка 400 с перечислением допустимых, а не тихий
 * откат к умолчанию: иначе опечатка в поле выглядела бы как «ритм не работает».
 */
function marketRhythmOf(value: string | undefined): MarketRhythm {
  if (value === undefined) {
    return DEFAULT_MARKET_RHYTHM;
  }
  if (value !== 'steady' && value !== 'uneven') {
    throw new ApiError(400, `Ритм рынка: steady, uneven. Получено «${String(value)}».`);
  }
  return value;
}

function timeScaleOf(input: CreateSessionInput): number {
  if (input.timeScale !== undefined) {
    const value = input.timeScale;
    if (!(TIME_SCALES as readonly number[]).includes(value)) {
      throw new ApiError(400, `Множитель темпа: ${TIME_SCALES.join(', ')}. Получено ${String(value)}.`);
    }
    return value;
  }
  if (input.pace !== undefined) {
    if (!isPace(input.pace)) {
      throw new ApiError(400, `Темп партии: ${Object.keys(PACES).join(', ')}. Получено «${String(input.pace)}».`);
    }
    return PACES[input.pace];
  }
  return 1;
}

/**
 * Шаг тика из темпа партии.
 *
 * Тик раз в секунду годится только для контрактного темпа: при `timeScale: 60`
 * за секунду проходит 12 минут модели, и тик перешагивает границу смены. Шаг
 * держим так, чтобы за один тик проходило не больше ~30 минут модели, но не чаще
 * десяти раз в секунду — иначе сервер займётся одним таймером.
 */
function tickIntervalMs(clock: SessionClock): number {
  const perSecond = liveMinutesPerSecond(clock);
  if (perSecond <= 0) {
    return 1000;
  }
  const wanted = (30 / perSecond) * 1000;
  return Math.max(100, Math.min(1000, Math.round(wanted)));
}

function clockMinute(session: Session): number {
  const clock = session.clock;
  if (!clock.running || clock.lastTickAt === null) {
    return clock.elapsedMinutes;
  }
  const sinceTick = (Date.now() - clock.lastTickAt) / 1000;
  return clock.elapsedMinutes + sinceTick * liveMinutesPerSecond(clock);
}

/**
 * Остановить часы, сохранив прожитое.
 *
 * Накопление до остановки обязательно: иначе пауза теряла бы дробную часть, а
 * откат — минуты, прошедшие после последнего тика.
 */
function clockStop(session: Session): void {
  const clock = session.clock;
  if (clock.timer !== null) {
    clearInterval(clock.timer);
    clock.timer = null;
  }
  if (clock.running) {
    clock.elapsedMinutes = clockMinute(session);
  }
  clock.running = false;
  clock.lastTickAt = null;
}

/**
 * Пустить часы.
 *
 * Тик раз в секунду, шаг из контракта. `unref()` — чтобы тикер не держал процесс
 * живым: сервер с открытой партией иначе не завершится по `SIGINT`.
 *
 * На границе смены публикуются события — те же, что раньше давала команда шага.
 * Экран по ним читает срез, поэтому каждая минута отдельного события не требует.
 */
function clockStart(session: Session): void {
  const clock = session.clock;
  if (clock.running) {
    return;
  }
  clock.running = true;
  clock.lastTickAt = Date.now();
  clock.timer = clockStartTimer(session);
}

/**
 * Создать тикер часов. Отдельно от `clockStart`, потому что тик пересоздаётся
 * при смене темпа: шаг выводится из темпа, и старый шаг после смены перешагивал
 * бы границу смены.
 */
function clockStartTimer(session: Session): ReturnType<typeof setInterval> {
  const clock = session.clock;
  const timer = setInterval(() => {
    if (!session.clock.running) {
      return;
    }
    const minute = clockMinute(session);
    const shift = Math.floor(minute / SHIFT_MINUTES);
    if (shift > session.currentShift) {
      // Пересекли границу смены: фиксируем прожитое до границы, чтобы шаг не
      // «съел» лишние минуты следующей смены. Именно `minute`, а не `shift *
      // SHIFT_MINUTES`: при ускоренном темпе тик перешагивает границу, и запись
      // «ровно на границу» теряла бы прошедшие сверх неё минуты на каждом тике.
      clock.elapsedMinutes = minute;
      clock.lastTickAt = Date.now();
      for (let next = session.currentShift + 1; next <= shift; next += 1) {
        enterShift(session, next);
      }
    }
  }, tickIntervalMs(clock));
  // Тикер не должен удерживать процесс после закрытия сервера.
  if (typeof timer.unref === 'function') {
    timer.unref();
  }
  return timer;
}

/**
 * Перейти в новую смену: та же работа, что делала команда `advance`.
 *
 * Вынесено отдельно, потому что теперь смену двигают часы, а не запрос. Команда
 * шага осталась для просмотра записей, где часов нет.
 */
function enterShift(session: Session, next: number): void {
  session.currentShift = next;
  // Партия игры не кончается: сыгранная смена отодвигает горизонт вперёд.
  if (session.endless && session.currentShift >= session.horizonShifts - 1) {
    session.horizonShifts = session.currentShift + SHIFT_WINDOW;
    // Кеш состояния открыт со своим горизонтом, и цех за его пределами
    // считается «вне горизонта». Горизонт растёт вместе с партией — растёт и он.
    session.gameState = { ...session.gameState, horizonShifts: session.horizonShifts };
  }
  const at = session.currentShift * SHIFT_MINUTES;
  // Оплаты приходят по времени, а не по решению: смена сменилась — долги по
  // заказам закрыты. Без этого кеш отдавал фильм без последних оплат, и лента
  // фильма расходилась со следом (194 записи против 196).
  session.gameState = chargeOverhead(collectPayments(session.gameState, at), session.currentShift);
  publish(session, { at, type: 'shift-started', payload: { shift: session.currentShift } });
  const slice = issue(session);
  publish(session, { at, type: 'shift-completed', payload: { shift: session.currentShift } });
  publish(session, {
    at,
    type: 'metrics-updated',
    payload: { shift: session.currentShift, summary: slice.summary },
  });
  if (!session.endless && session.currentShift === session.horizonShifts - 1) {
    publish(session, {
      at,
      type: 'session-finished',
      payload: { shift: session.currentShift, horizonShifts: session.horizonShifts },
    });
    clockStop(session);
  }
}

/**
 * Часы партии наружу. Одна сборка на все ответы: иначе `start` и `clock` начнут
 * расходиться по набору полей, и экран будет видеть разное в зависимости от того,
 * каким запросом он спросил.
 */
function clockStateOf(session: Session): ClockState {
  return {
    running: session.clock.running,
    minute: Math.floor(clockMinute(session)),
    currentShift: session.currentShift,
    horizonShifts: session.horizonShifts,
    minutesPerSecond: liveMinutesPerSecond(session.clock),
    timeScale: session.clock.timeScale,
    liveMinutesPerSecond: liveMinutesPerSecond(session.clock),
  };
}

function view(session: Session, shift?: number): SessionView {
  const slice = issuedFor(session, shift);
  return {
    id: session.id,
    seed: session.seed,
    level: session.level,
    overlay: session.overlay,
    horizonShifts: session.horizonShifts,
    currentShift: session.currentShift,
    decisions: session.decisions.map((row) => ({ ...row })),
    createdAt: session.createdAt,
    replayable: true,
    summary: slice.summary,
    decisionJournal: session.decisionJournal.map((row) => ({
      at: row.at,
      kind: row.kind,
      subject: row.subject,
      action: row.action,
      basisMetric: row.basisMetric,
      basisValue: row.basisValue,
      coverage: row.coverage,
      consequence: row.consequence,
    })),
    minutesPerSecond: CONTRACT_STAND.minutesPerSecond,
    // Ритм отдаётся в каждом ответе сессии: экран подписывает действующий режим,
    // а не показывает умолчание из формы создания.
    market: session.market,
    marketRhythm: session.marketRhythm,
  };
}

function horizonMessage(): string {
  return `Горизонт сессии — целое число от ${CONTRACT_STAND.horizonShiftsMin} до ${CONTRACT_STAND.horizonShiftsMax} смен.`;
}

/**
 * Запас смен вперёд от текущей. Горизонт игры не предел, а окно: партия идёт,
 * пока играет руководитель, и последняя смена всё время отодвигается.
 */
const SHIFT_WINDOW = 3;

export /** Ответ переигровки: что осталось, что стёрто и что сохранено. */
interface RewindResult {
  readonly shift: number;
  readonly cutoff: number;
  readonly kept: number;
  readonly dropped: number;
  readonly scenario: Scenario | null;
  readonly scenarios: number;
  readonly office: OfficeBody;
}

/** Строка списка сценариев: без решений, только то, что нужно для выбора. */
export interface ScenarioRow {
  readonly id: string;
  readonly name: string;
  readonly createdAt: string;
  readonly cutoff: number;
  readonly dropped: number;
  readonly kept: number;
  readonly orders: number;
  readonly outcome: GameRecordOutcome;
}

export interface ScenarioList {
  readonly scenarios: readonly ScenarioRow[];
}

export interface SessionStore {
  create(input: CreateSessionInput): SessionView;
  view(id: string, shift?: number): SessionView;
  shop(id: string, shift?: number): ShopBody;
  gameShop(id: string, shift?: number, minute?: number): GameShopBody;
  roles(id: string, shift?: number): RolesBody;
  decide(id: string, input: DecisionInput): { decision: DecisionRow; journal: DecisionRecord; event: SessionEvent };
  advance(id: string): { currentShift: number; summary: SummaryBody; events: readonly SessionEvent[] };
  /** Пустить часы партии: время пойдёт само от реального. */
  start(id: string): ClockState;
  /** Остановить часы, сохранив прожитые минуты. */
  pause(id: string): ClockState;
  /** Текущее состояние часов: минута, смена, темп. */
  clock(id: string): ClockState;
  /**
   * Сменить темп живой партии.
   *
   * Темп задаётся и при создании, но менять его по ходу нужно: партия на 60×
   * проскакивает спокойные участки, и руководитель хочет сбавить, когда в цехе
   * накапливается очередь. Прожитые минуты при смене темпа сохраняются — иначе
   * смена темпа откатывала бы партию назад.
   */
  pace(id: string, timeScale: number): ClockState;
  /** Типы деталей этой партии. Совпадают с теми, по которым идут заказы. */
  partTypes(id: string): readonly PartType[];
  trace(id: string): Trace;
  /** Фильм партии: самодостаточный слепок для внешнего рисовальщика. */
  film(id: string): Film;
  /** Откат к минуте: стирает решения правее, сохраняет ветку сценарием. */
  rewind(id: string, to: number): RewindResult;
  scenarios(id: string): ScenarioList;
  deleteScenario(id: string, scenarioId: string): { removed: string; scenarios: number };
  office(id: string, shift?: number, minute?: number, settled?: boolean): OfficeBody;
  officeAct(id: string, input: OfficeActInput): OfficeBody;
  /** Текущие ставки накладных по уровням кабинета. */
  overhead(id: string): { from: number; costs: readonly number[] };
  /** Поставить ставки с текущей минуты. Прошлые списания не пересчитываются. */
  setOverhead(id: string, costs: readonly number[]): { from: number; costs: readonly number[] };
  movement(id: string): Trace;
  record(id: string): GameRecord;
  playback(id: string): GameRecord;
  replay(id: string, lastSeq: number): ReplaySlice<SessionEvent>;
  attach(id: string, sender: Sender, lastSeq: number, options?: { replay?: boolean }): void;
  detach(id: string, sender: Sender): void;
}

function requiredText(value: string | undefined, message: string): string {
  const text = (value ?? '').trim();
  if (text.length === 0) {
    throw new ApiError(400, message);
  }
  return text;
}

function officeCommand(input: OfficeActInput, at: number, market: boolean): GameCommand {
  if (input.type === 'take') {
    const offerId = requiredText(input.offerId, 'Взятие заказа требует идентификатор.');
    if (market && input.term === undefined) {
      return { type: 'take', offerId, at };
    }
    const term = input.term ?? '';
    if (!isTermKind(term)) {
      throw new ApiError(400, 'Срок обещания: short, mid или long.');
    }
    return { type: 'take', offerId, term, at };
  }
  if (input.type === 'reject') {
    return { type: 'reject', offerId: requiredText(input.offerId, 'Отклонение заказа требует идентификатор.'), at };
  }
  if (input.type === 'buy') {
    return {
      type: 'buy',
      areaId: requiredText(input.areaId, 'Покупка станка требует участок.'),
      typeId: requiredText(input.typeId, 'Покупка станка требует тип.'),
      at,
    };
  }
  if (input.type === 'launch') {
    return { type: 'launch', orderId: requiredText(input.orderId, 'Запуск требует заявку.'), at };
  }
  // Апгрейды уровней: модель их умеет с самого начала, но наружу они не
  // выходили, и поднять уровень участка через экран было нельзя.
  if (input.type === 'upgrade-area') {
    return { type: 'upgrade-area', areaId: requiredText(input.areaId, 'Апгрейд участка требует участок.'), at };
  }
  if (input.type === 'upgrade-office') {
    return { type: 'upgrade-office', at };
  }
  throw new ApiError(
    400,
    'Решение кабинета: взять, отклонить, купить, запустить или улучшить участок либо кабинет.',
  );
}

export function createSessionStore(): SessionStore {
  const sessions = new Map<string, Session>();

  function take(id: string): Session {
    const session = sessions.get(id);
    if (session === undefined) {
      throw new ApiError(404, 'Сессия не найдена.');
    }
    return session;
  }

  return {
    create(input) {
      if (!Number.isInteger(input.seed)) {
        throw new ApiError(400, 'Seed должен быть целым числом.');
      }
      if (!isLevel(input.level)) {
        throw new ApiError(400, `Уровень отметки неизвестен. Допустимые уровни: ${LEVEL_NAMES.join(', ')}.`);
      }
      if (!isOverlay(input.overlay)) {
        throw new ApiError(400, `Помеха неизвестна. Допустимые помехи: ${OVERLAY_NAMES.join(', ')}.`);
      }
      const horizonShifts = input.horizonShifts ?? CONTRACT_STAND.horizonShifts;
      if (!Number.isInteger(horizonShifts) || horizonShifts < CONTRACT_STAND.horizonShiftsMin || horizonShifts > CONTRACT_STAND.horizonShiftsMax) {
        throw new ApiError(400, horizonMessage());
      }
      if (input.openingBalance !== undefined) {
        if (!Number.isInteger(input.openingBalance) || input.openingBalance < 0) {
          throw new ApiError(400, 'openingBalance должен быть целым неотрицательным числом.');
        }
      }
      const market = input.market === true;
      const marketRhythm = marketRhythmOf(input.marketRhythm);
      const catalog = readCatalog();
      const partTypes = market && catalog.source === 'default' ? MARKET_PART_TYPES : catalog.types;
      const session: Session = {
        id: randomUUID(),
        seed: input.seed,
        level: input.level,
        overlay: input.overlay,
        horizonShifts,
        endless: input.endless === true && input.horizonShifts === undefined,
        market,
        marketRhythm,
        progression: input.progressionMode === true,
        currentShift: 0,
        decisions: [],
        createdAt: new Date().toISOString(),
        issued: [],
        events: [],
        decisionJournal: [],
        gameCommands: [],
        gameState: openGame({
          seed: input.seed,
          horizonShifts,
          partTypes,
          market,
          marketRhythm,
          progression: input.progressionMode === true,
          ...(input.openingBalance === undefined ? {} : { opening: input.openingBalance }),
        }),
        partTypes,
        record: null,
        scenarios: [],
        playback: false,
        nextSeq: 1,
        clock: {
          elapsedMinutes: 0,
          running: false,
          lastTickAt: null,
          timer: null,
          timeScale: timeScaleOf(input),
        },
        listeners: new Set(),
      };
      issue(session);
      sessions.set(session.id, session);
      return view(session);
    },

    view(id, shift) {
      return view(take(id), shift);
    },

    partTypes(id) {
      return take(id).partTypes;
    },

    shop(id, shift) {
      return issuedFor(take(id), shift).shop;
    },

    gameShop(id, shift, minute) {
      const session = take(id);
      const state = replay(session.gameCommands, {
        partTypes: session.partTypes,
          progression: session.progression,
        seed: session.seed,
        horizonShifts: session.horizonShifts,
        market: session.market,
            marketRhythm: session.marketRhythm,
      });
      const at = minute ?? (shift ?? 0) * SHIFT_MINUTES;
      try {
        const reality = shopAt(state, at);
        return { layer: 'game-shop', shift: at / SHIFT_MINUTES, reality };
      } catch (error) {
        const message = error instanceof Error ? error.message : 'Срез цеха игры недоступен.';
        throw new ApiError(400, message);
      }
    },

    film(id) {
      const session = take(id);
      // След и фильм собираются из одного состояния: кеш уже принял все оплаты
      // и накладные к текущей смене. replay здесь давал другую ленту, и фильм
      // расходился со следом на суммы последних заказов.
      const state = session.gameState;
      const outcome = outcomeSnapshot(settle(state));
      return buildFilm({
        state,
        level: session.level,
        overlay: session.overlay,
        commands: session.gameCommands,
        apiVersion: API_VERSION,
        outcome,
      });
    },

    roles(id, shift) {
      return issuedFor(take(id), shift).roles;
    },

    decide(id, input) {
      const session = take(id);
      if (!(DECISION_TYPES as readonly string[]).includes(input.type)) {
        throw new ApiError(400, `Неизвестный тип решения «${input.type}». Допустимые типы: ${DECISION_TYPES.join(', ')}.`);
      }
      const appliedAt = session.currentShift * SHIFT_MINUTES;
      if (input.appliedAt !== undefined) {
        if (!Number.isInteger(input.appliedAt)) {
          throw new ApiError(400, 'Момент применения решения — целое число минут.');
        }
        if (input.appliedAt < appliedAt) {
          throw new ApiError(409, 'Решение с моментом применения раньше текущей смены отклонено.');
        }
        if (input.appliedAt > appliedAt) {
          throw new ApiError(400, 'Решение применяется на текущую смену. Момент задаёт сервер.');
        }
      }
      const seen = issuedFor(session, session.currentShift);
      if (input.type === 'accept-order' || input.type === 'defer-order') {
        const orderType = input.type;
        const orderId = (input.orderId ?? '').trim();
        if (orderId.length === 0) {
          throw new ApiError(400, 'Решение по заказу требует идентификатор заказа.');
        }
        const order = ordersFor(session.level, session.overlay).find((item) => item.id === orderId);
        if (order === undefined) {
          throw new ApiError(400, `Заказа «${orderId}» в этом прогоне нет.`);
        }
        if (order.acceptedByDefault) {
          throw new ApiError(409, `Заказ «${order.id}» уже принят.`);
        }
        if (order.arrivesAt > appliedAt) {
          throw new ApiError(409, `Заказ «${order.id}» ещё не поступил.`);
        }
        const book = seen.summary.metrics.portfolio;
        const journal = orderDecisionRecord({
          type: orderType,
          orderId,
          at: appliedAt,
          basisMetric: 'portfolio',
          basisValue: JSON.stringify(book.value),
          coverage: book.coverage,
        });
        const decision: DecisionRow = { type: orderType, orderId, appliedAt };
        session.decisions.push(decision);
        session.decisionJournal.push(journal);
        const event = publish(session, {
          at: appliedAt,
          type: 'decision-applied',
          payload: { type: orderType, orderId, appliedAt },
        });
        // Срез этой смены пересобирается: решение датировано её началом,
        // партии должны быть видны в ней же. Прошлые смены не трогаются.
        // Решение о приоритете по-прежнему выданный срез не переписывает.
        issue(session, true);
        return { decision, journal, event };
      }
      const batchId = (input.batchId ?? '').trim();
      if (batchId.length === 0) {
        throw new ApiError(400, 'Решение о приоритете требует партию.');
      }
      const rank = input.rank;
      if (typeof rank !== 'number' || !Number.isInteger(rank)) {
        throw new ApiError(400, 'Ранг приоритета — целое число.');
      }
      const risk = seen.summary.metrics.scheduleRisk;
      const journal = recordDecision({
        at: instant(appliedAt),
        kind: 'priority',
        subject: batchId,
        action: `приоритет партии ${batchId}: ранг ${rank}`,
        basisMetric: 'scheduleRisk',
        basisValue: JSON.stringify(risk.value),
        coverage: risk.coverage,
        consequence: 'ранг действует с начала этой смены; уже выданный срез не пересчитывается',
      });
      const decision: DecisionRow = { type: 'priority', batchId, rank, appliedAt };
      session.decisions.push(decision);
      session.decisionJournal.push(journal);
      const event = publish(session, {
        at: appliedAt,
        type: 'decision-applied',
        payload: { type: 'priority', batchId, rank, appliedAt },
      });
      return { decision, journal, event };
    },

    office(id, shift, minute, settled = false) {
      const session = take(id);
      if (minute !== undefined) {
        if (!Number.isInteger(minute) || minute < 0) {
          throw new ApiError(400, 'Минута — целое число от нуля.');
        }
        const limit = session.endless
          ? (session.currentShift + SHIFT_WINDOW) * SHIFT_MINUTES
          : session.horizonShifts * SHIFT_MINUTES;
        if (minute > limit) {
          throw new ApiError(400, 'Минута за горизонтом сессии.');
        }
        const index = Math.min(Math.floor(minute / SHIFT_MINUTES), session.horizonShifts - 1);
        // Кеш держит все команды партии, включая будущие. Если запрошенная минута
        // раньше последней команды, кабинет собирается из команд до неё — иначе
        // экран на прошлой минуте показывал бы решения, которых тогда не было.
        const lastAt = session.gameCommands.reduce((max, command) => Math.max(max, command.at), 0);
        if (minute < lastAt) {
          return officeAt(session.gameCommands, {
            partTypes: session.partTypes,
            progression: session.progression,
            seed: session.seed,
            horizonShifts: session.horizonShifts,
            market: session.market,
            marketRhythm: session.marketRhythm,
            shift: index,
            minute,
            ...(settled ? { settled } : {}),
          });
        }
        return officeFromState(session.gameState, {
          partTypes: session.partTypes,
          progression: session.progression,
          seed: session.seed,
          horizonShifts: session.horizonShifts,
          market: session.market,
            marketRhythm: session.marketRhythm,
          shift: index,
          minute,
          ...(settled ? { settled } : {}),
        });
      }
      const index = shift ?? session.currentShift;
      if (!Number.isInteger(index) || index < 0 || index > session.currentShift) {
        throw new ApiError(400, 'Номер смены кабинета — уже выданная смена.');
      }
      // Минуту берём из часов, а не с границы смены. Раньше здесь была только
      // смена, и кабинет показывал состояние на её начале: при живом ходе работы
      // это «застывшие» цифры — ровно тот дефект, из-за которого экран не двигался.
      const nowMinute =
        shift === undefined ? Math.floor(clockMinute(session)) : index * SHIFT_MINUTES;
      return officeFromState(session.gameState, {
        partTypes: session.partTypes,
          progression: session.progression,
        seed: session.seed,
        horizonShifts: session.horizonShifts,
        market: session.market,
            marketRhythm: session.marketRhythm,
        shift: index,
        minute: nowMinute,
        ...(settled ? { settled } : {}),
      });
    },

    officeAct(id, input) {
      const session = take(id);
      if (session.playback) {
        throw new ApiError(409, 'Идёт просмотр записи. Новое решение не принимается.');
      }
      if (input.at === undefined || !Number.isInteger(input.at) || input.at < 0) {
        throw new ApiError(400, 'Решение кабинета требует минуту.');
      }
      // Прошлое не переписывается: решение возможно только в наступившем
      // времени. Проверка идёт до прогона, иначе она бы сообщала про экономику
      // решения, которое всё равно недопустимо по времени.
      const past = pastMinuteRefusal(input.at, session.currentShift);
      if (past !== null) {
        throw new ApiError(409, past);
      }
      // В партии игры горизонт тянется за партией, поэтому отказ по минуте
      // остаётся только для минут из будущего. У стенда предел прежний.
      const limit = session.endless
        ? (session.currentShift + SHIFT_WINDOW) * SHIFT_MINUTES
        : session.horizonShifts * SHIFT_MINUTES;
      if (input.at > limit) {
        throw new ApiError(400, 'Минута за горизонтом сессии.');
      }
      const at = input.at;
      const command = officeCommand(input, at, session.market);
      try {
        // Инкрементально: оплаты и накладные до минуты, затем команда.
        // replay остаётся для загрузки и фильма.
        let next = collectPayments(session.gameState, command.at);
        next = chargeOverhead(next, Math.floor(command.at / SHIFT_MINUTES));
        next = applyCommand(next, command);
        session.gameState = next;
      } catch (error) {
        const message = error instanceof Error ? error.message : 'Решение кабинета отклонено.';
        throw new ApiError(409, message);
      }
      session.gameCommands.push(command);
      const index = Math.min(Math.floor(at / SHIFT_MINUTES), session.horizonShifts - 1);
      return officeFromState(session.gameState, {
        partTypes: session.partTypes,
          progression: session.progression,
        seed: session.seed,
        horizonShifts: session.horizonShifts,
        market: session.market,
            marketRhythm: session.marketRhythm,
        shift: index,
        minute: at,
      });
    },

    overhead(id) {
      const session = take(id);
      const rates = session.gameState.overheadRates;
      const last = rates[rates.length - 1];
      return { from: last?.from ?? 0, costs: overheadCostsNow(session.gameState) };
    },

    setOverhead(id, costs) {
      const session = take(id);
      if (session.playback) {
        throw new ApiError(409, 'Идёт просмотр записи. Накладные не меняются.');
      }
      const at = Math.floor(clockMinute(session));
      const command: GameCommand = { type: 'set-overhead', at, costs };
      try {
        let next = collectPayments(session.gameState, at);
        next = chargeOverhead(next, Math.floor(at / SHIFT_MINUTES));
        next = setOverhead(next, costs, at);
        session.gameState = next;
      } catch (error) {
        const message = error instanceof Error ? error.message : 'Накладные отклонены.';
        throw new ApiError(400, message);
      }
      session.gameCommands.push(command);
      const rates = session.gameState.overheadRates;
      const last = rates[rates.length - 1]!;
      return { from: last.from, costs: last.costs };
    },

    /**
     * Откат к минуте: стирает решения правее, сохраняет прожитую ветку.
     *
     * Накопители не правятся, а пересобираются: лента событий и выданные срезы
     * относились к стёртому будущему. Оставить их значило бы показывать свод
     * ветки, которой больше нет.
     */
    rewind(id, to) {
      const session = take(id);
      if (session.playback) {
        throw new ApiError(409, 'Идёт просмотр записи. Переигровка недоступна.');
      }
      const commands = session.gameCommands;
      if (commands.length === 0) {
        throw new ApiError(409, 'Переигрывать нечего: решений ещё нет.');
      }
      let plan;
      try {
        plan = planRewind(commands, to, {
          seed: session.seed,
          horizonShifts: session.horizonShifts,
          partTypes: session.partTypes,
          progression: session.progression,
          market: session.market,
            marketRhythm: session.marketRhythm,
        });
      } catch (error) {
        const message = error instanceof Error ? error.message : 'Переигровка отклонена.';
        throw new ApiError(409, message);
      }

      // Сценарий сохраняется ДО обрезки: дальше решения правее уже не вернуть.
      let scenario: Scenario | null = null;
      if (plan.dropped.length > 0) {
        scenario = {
          id: `sc-${session.scenarios.length + 1}-${to}`,
          name: scenarioName(to),
          createdAt: new Date().toISOString(),
          cutoff: to,
          dropped: [...plan.dropped],
          kept: [...plan.kept],
          outcome: plan.outcome,
          orders: plan.orders,
        };
        session.scenarios = [...withScenario(session.scenarios, scenario)];
      }

      session.gameCommands.length = 0;
      session.gameCommands.push(...plan.kept);
      // Срезы смен правее отката относятся к стёртому будущему.
      for (const key of Object.keys(session.issued)) {
        if (Number(key) > plan.shift) {
          delete session.issued[Number(key)];
        }
      }
      // Лента пересобирается: свод в её событиях считался по стёртой ветке.
      session.events.length = 0;
      session.decisions.length = 0;
      session.decisionJournal.length = 0;
      session.record = null;
      session.playback = false;
      session.currentShift = plan.shift;
      // Состояние партии пересобирается из оставшихся команд: кеш не знает об
      // откате, и без этого после отката кабинет показывает стёртые заказы,
      // а новые решения упираются в «заявки нет».
      session.gameState = replay(session.gameCommands, {
        seed: session.seed,
        horizonShifts: session.currentShift + SHIFT_WINDOW,
        partTypes: session.partTypes,
        market: session.market,
            marketRhythm: session.marketRhythm,
        progression: session.progression,
      });

      return {
        shift: session.currentShift,
        cutoff: to,
        kept: plan.kept.length,
        dropped: plan.dropped.length,
        scenario,
        scenarios: session.scenarios.length,
        office: officeFromState(session.gameState, {
          partTypes: session.partTypes,
          progression: session.progression,
          seed: session.seed,
          horizonShifts: session.horizonShifts,
          market: session.market,
            marketRhythm: session.marketRhythm,
          shift: session.currentShift,
          minute: to,
        }),
      };
    },

    scenarios(id) {
      const session = take(id);
      return {
        scenarios: session.scenarios.map((row) => ({
          id: row.id,
          name: row.name,
          createdAt: row.createdAt,
          cutoff: row.cutoff,
          dropped: row.dropped.length,
          kept: row.kept.length,
          orders: row.orders,
          outcome: row.outcome,
        })),
      };
    },

    deleteScenario(id, scenarioId) {
      const session = take(id);
      const index = session.scenarios.findIndex((row) => row.id === scenarioId);
      if (index < 0) {
        throw new ApiError(404, 'Сценария нет.');
      }
      session.scenarios.splice(index, 1);
      return { removed: scenarioId, scenarios: session.scenarios.length };
    },

    movement(id) {
      const session = take(id);
      // Состояние уже в сессии; traceAt доначислит оплаты и накладные до смены.
      return traceAt(session.gameState, session.currentShift, session.level, session.overlay);
    },

    record(id) {
      const session = take(id);
      if (session.playback) {
        session.record ??= recordOf(session.gameCommands, {
          seed: session.seed,
          horizonShifts: session.horizonShifts,
        });
        return readRecord(session.record);
      }
      return recordOf(session.gameCommands, {
        seed: session.seed,
        horizonShifts: session.horizonShifts,
      });
    },

    playback(id) {
      const session = take(id);
      session.playback = true;
      session.record ??= recordOf(session.gameCommands, {
        seed: session.seed,
        horizonShifts: session.horizonShifts,
      });
      return readRecord(session.record);
    },

    trace(id) {
      const session = take(id);
      // Партия игры: срез цеха выдаётся из решений прогоном, а не срезом стенда.
      // Срез `gameSlice` намеренно пустой по цеху (стенда в партии нет), поэтому
      // кадры из него взять нельзя — прежний код падал с
      // «Cannot read properties of undefined (reading 'batches')».
      if (session.endless) {
        // Деньги следа должны совпадать с кассой кабинета на той же минуте.
        // `replay` знает только команды, а накладные начисляются по времени:
        // без traceAt лента показывала 9 128 при кассе 7 628 и ни одной
        // записи о накладных за пройденные смены.
        return traceAt(
          session.gameState,
          session.currentShift,
          session.level,
          session.overlay,
        );
      }
      const playedShifts = session.currentShift + 1;
      const orderChoices = orderChoicesFor(session, session.currentShift);
      const result = runStand({
        seed: session.seed,
        level: session.level,
        overlay: session.overlay,
        horizonShifts: playedShifts,
        priority: priorityFor(session, session.currentShift),
        ...(orderChoices.length === 0 ? {} : { orderChoices }),
      });
      const frames: TraceFrameSource[] = [];
      for (let shift = 0; shift < playedShifts; shift += 1) {
        const slice = session.issued[shift];
        if (slice === undefined) {
          throw new ApiError(500, `Срез смены ${shift} не выдан.`);
        }
        frames.push({
          shift,
          metrics: slice.summary.metrics,
          batches: slice.shop.reality.batches,
          operations: slice.shop.reality.operations,
          parts: slice.shop.reality.parts,
          resources: slice.shop.reality.resources,
          completions: result.completions,
        });
      }
      const decisions: TraceDecision[] = session.decisions.map((decision) => {
        if (decision.type === 'priority') {
          return { type: 'priority', batchId: decision.batchId, rank: decision.rank, appliedAt: decision.appliedAt };
        }
        return { type: decision.type, orderId: decision.orderId, appliedAt: decision.appliedAt };
      });
      return buildTrace({
        seed: session.seed,
        level: session.level,
        overlay: session.overlay,
        horizonShifts: session.horizonShifts,
        playedShifts,
        orders: ordersFor(session.level, session.overlay),
        batches: result.shop.batches,
        operations: result.shop.operations,
        parts: result.shop.parts,
        starts: result.starts,
        completions: result.completions,
        decisions,
        frames,
      });
    },

    advance(id) {
      const session = take(id);
      // Ручной шаг остался только для просмотра записей, где часов партии нет.
      // В живой партии время двигают часы, и второй способ дал бы двух хозяев
      // у одной минуты: часы говорят «400», кнопка — «смена 2».
      if (session.clock.running) {
        throw new ApiError(409, 'Партия идёт: время двигается само. Поставьте паузу, чтобы шагнуть вручную.');
      }
      if (!session.endless && session.currentShift >= session.horizonShifts - 1) {
        throw new ApiError(409, 'Сессия дошла до последней смены горизонта.');
      }
      const produced: SessionEvent[] = [];
      const before = session.events.length;
      enterShift(session, session.currentShift + 1);
      // Ручной шаг двигает и минуту: иначе кабинет после него показывал бы
      // состояние на старой границе, то есть ровно тот дефект, что и был.
      session.clock.elapsedMinutes = session.currentShift * SHIFT_MINUTES;
      produced.push(...session.events.slice(before));
      const slice = issuedFor(session, session.currentShift);
      return { currentShift: session.currentShift, summary: slice.summary, events: produced };
    },

    start(id) {
      const session = take(id);
      if (session.playback) {
        throw new ApiError(409, 'Идёт просмотр записи: часы партии не запускаются.');
      }
      clockStart(session);
      return clockStateOf(session);
    },

    pause(id) {
      const session = take(id);
      clockStop(session);
      return clockStateOf(session);
    },

    clock(id) {
      return clockStateOf(take(id));
    },

    pace(id, timeScale) {
      const session = take(id);
      if (!(TIME_SCALES as readonly number[]).includes(timeScale)) {
        throw new ApiError(
          400,
          `Множитель темпа: ${TIME_SCALES.join(', ')}. Получено ${String(timeScale)}.`,
        );
      }
      // Фиксируем прожитое по старому темпу, потом меняем множитель: иначе уже
      // прошедшее время пересчиталось бы по новому темпу и минута прыгнула.
      const elapsed = clockMinute(session);
      session.clock.elapsedMinutes = elapsed;
      session.clock.lastTickAt = session.clock.running ? Date.now() : null;
      session.clock.timeScale = timeScale;
      if (session.clock.running && session.clock.timer !== null) {
        // Тик пересоздаётся: шаг выводится из темпа, и старый шаг после смены
        // темпа перешагивал бы границу смены.
        clearInterval(session.clock.timer);
        session.clock.timer = clockStartTimer(session);
      }
      return clockStateOf(session);
    },

    attach(id, sender, lastSeq, options) {
      const session = take(id);
      if (options?.replay !== false) {
        const replay = replayWithinWindow(session.events, lastSeq);
        if (replay.exceeded !== null) {
          sender.send(JSON.stringify(replay.exceeded));
          return;
        }
        for (const event of replay.events) {
          sender.send(JSON.stringify(event));
        }
      }
      session.listeners.add(sender);
    },

    replay(id, lastSeq) {
      return replayWithinWindow(take(id).events, lastSeq);
    },

    detach(id, sender) {
      const session = sessions.get(id);
      session?.listeners.delete(sender);
    },
  };
}
