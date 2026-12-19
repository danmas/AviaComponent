export type MachineClass = 'discrete' | 'charge' | 'personnel';

export type DesignVariantId = 'spatial' | 'thermal' | 'gantt';
export type RouteView = 'shop' | 'office' | 'analytics' | 'finance' | 'settings';

export interface FinanceLine {
  readonly at: number;
  readonly amount: number;
  readonly reason: string;
  readonly ref: string;
  readonly balance: number;
}

export interface FinanceSummary {
  readonly opening: number;
  readonly income: number;
  readonly expense: number;
  readonly byReason: Readonly<Record<string, number>>;
}

export interface Finance {
  readonly ledger: readonly FinanceLine[];
  readonly summary: FinanceSummary;
}

/**
 * Режим экрана: что показывает время.
 *
 * `record` — проигрыватель записи: минуту крутит сам экран, можно быстрее и назад.
 * `party` — живая партия: минуту даёт только сервер, ускорить и перемотать нельзя.
 *
 * Режим выводится из источника кадра, а не хранится отдельным флагом: живая
 * сессия даёт `party`, эталон или загруженный файл — `record`. Иначе возможна
 * несогласованная пара «источник один, режим другой», и подпись начинает врать.
 */
export type PlayMode = 'record' | 'party';
/**
 * Вид подачи одного и того же состояния.
 *
 * `simulator` — строгие инженерные экраны, `game` — изометрические диорамы.
 * Механика общая: переключается только картинка, расчёты не меняются.
 */
export type PresentationMode = 'simulator' | 'game';
/**
 * Цветовая тема.
 *
 * `obsidian` — тёмная неоновая (по умолчанию), `daylight` — светлая инженерная,
 * `industrial` — тёмная тёплая. Цвета живут в CSS-переменных `--sim-*`
 * (`index.css`), а не в коде компонентов: иначе каждая тема требовала бы правки
 * в каждом компоненте.
 */
export type ThemeId = 'obsidian' | 'daylight' | 'industrial';

export interface Area {
  areaId: string;
  areaName: string;
  role: 'processing' | 'warehouse';
  machineClass: MachineClass | null;
  machineClassLabel: string | null;
  decidesFitness: boolean;
  routeStep: number;
  evidenceNote?: string;
}

export interface Resource {
  id: string;
  areaId: string;
  machineClass: MachineClass;
  typeId: string;
  typeName: string;
  speed: number;
  chargePieces: number | null;
}

export interface MachineType {
  id: string;
  name: string;
  speed: number;
  chargePieces: number | null;
}

export interface RouteStep {
  machineClass: MachineClass | null;
  areaId: string;
  baseMinutes: number;
  spread: number;
  effort: {
    kind: 'machine-hour' | 'charge-day' | 'person-hour';
    amount: number;
  } | null;
}

export interface PartType {
  id: string;
  name: string;
  route: RouteStep[];
}

export interface PriceEntry {
  typeId: string;
  pricePerPiece: number;
  materialPerPiece: number;
}

export interface FilmOrder {
  id: string;
  typeIds: string[];
  pieces: number;
  batchIds: string[];
  launchedAt: number;
}

export interface SimCommand {
  type: 'take' | 'reject' | 'purchase' | 'launch' | string;
  offerId?: string;
  orderId?: string;
  typeId?: string;
  term?: 'short' | 'mid' | 'long';
  at: number;
}

export interface SimEventBase {
  at: number;
  type: string;
}

export interface OrderRegisteredEvent extends SimEventBase {
  type: 'order-registered';
  orderId: string;
  contractDue: number | null;
}

export interface BatchAppearedEvent extends SimEventBase {
  type: 'batch-appeared';
  batchId: string;
  orderId: string;
  appearedAt: number;
  qty: number;
}

export interface OperationReadyEvent extends SimEventBase {
  type: 'operation-ready';
  operationId: string;
  batchId: string;
  areaId: string;
  readyAt: number;
}

export interface OperationStartedEvent extends SimEventBase {
  type: 'operation-started';
  operationId: string;
  batchId: string;
  areaId: string;
  resourceId: string;
  startedAt: number;
}

export interface OperationCompletedEvent extends SimEventBase {
  type: 'operation-completed';
  operationId: string;
  batchId: string;
  resourceId: string | null;
  done: number;
  good: number;
}

export interface PartEvent extends SimEventBase {
  type: 'part-appeared' | 'part-ready' | 'part-started' | 'part-closed' | 'part-stock';
  partId: string;
  batchId: string;
  typeId: string;
  areaId: string;
  sequence: number;
}

export interface DecisionAppliedEvent extends SimEventBase {
  type: 'decision-applied';
  decisionType: string;
  batchId: string;
  appliedAt: number;
  rank: number | null;
}

export type SimEvent =
  | OrderRegisteredEvent
  | BatchAppearedEvent
  | OperationReadyEvent
  | OperationStartedEvent
  | OperationCompletedEvent
  | PartEvent
  | DecisionAppliedEvent;

export interface MetricBlock<T> {
  value: T;
  coverage: number;
}

export interface TraceFrame {
  shift: number;
  at: number;
  /**
   * Уровни цеха на границе смены.
   *
   * Необязательное: в записях до появления поля его нет, и тогда экран не
   * рисует уровень вовсе. Единица вместо отсутствия была бы выдумкой.
   */
  levels?: {
    areas: Record<string, number>;
    office: number;
  };
  metrics?: {
    portfolio?: MetricBlock<{
      openCount: number;
      remainderNormHours: number;
      ordersWithoutNorm: number;
    }>;
    overload?: MetricBlock<{
      overloadedCount: number;
      queueByUnit: Array<{ areaId?: string; unit?: string; count?: number }>;
    }>;
    acceptedShift?: MetricBlock<{
      normHours: number;
      masterCloses: number;
      workerCloses: number;
      duplicateFacts: number;
    }>;
    scheduleRisk?: MetricBlock<{
      overdue: number;
      onTime: number;
      unevaluated: number;
    }>;
  };
  batches?: Array<{
    batchId: string;
    areaId: string;
    status: string;
    waitedMinutes: number;
  }>;
  parts?: Array<{
    partId: string;
    batchId: string;
    typeId: string;
    areaId: string;
    status: string;
    sequence: number;
    waitedMinutes: number;
  }>;
  machines?: Array<{
    id: string;
    machineClass: MachineClass;
    busy: boolean;
    partId: string | null;
    partIds: string[];
  }>;
}

export interface FilmOutcome {
  balance: number;
  onTime: number;
  missed: number;
  penalties: number;
}

export interface FilmData {
  apiVersion: string;
  filmVersion: number;
  meta?: {
    horizonShifts?: number;
    shiftMinutes?: number;
  };
  areas: Area[];
  resources: Resource[];
  machineTypes: MachineType[];
  partTypes: PartType[];
  prices: PriceEntry[];
  orders?: FilmOrder[];
  commands?: SimCommand[];
  events: SimEvent[];
  frames?: TraceFrame[];
  outcome?: FilmOutcome;
  /** Финансовая лента. Отсутствует у фильмов версии 1. */
  finance?: Finance;
}

export interface TraceData {
  apiVersion: string;
  meta?: {
    horizonShifts?: number;
    shiftMinutes?: number;
  };
  events: SimEvent[];
  frames?: TraceFrame[];
  /** Финансовая лента. Приходит в следе с сервера, начиная с версии фильма 2. */
  finance?: Finance;
}

export interface LoadedDataset {
  sourceKind: 'bundled-trace' | 'bundled-film' | 'uploaded-file' | 'live-api';
  label: string;
  areas: Area[];
  resources: Resource[];
  machineTypes: MachineType[];
  partTypes: PartType[];
  prices: PriceEntry[];
  orders: FilmOrder[];
  commands: SimCommand[];
  events: SimEvent[];
  /** Validated shift frames strictly from trace (never from film.json due to off-by-one shift bug). */
  traceFrames: TraceFrame[];
  hasValidTraceFrames: boolean;
  shiftMinutes: number;
  horizonShifts: number;
  /**
   * Минута, на которой находится живая сессия. Приходит только от `live-api`:
   * у неё нет «всех событий сразу», цех на текущей минуте, и начинать показ
   * с выдуманной минуты (360) значит рисовать пустой цех при живых партиях.
   */
  startMinute?: number;
  /**
   * Идентификатор живой партии. Приходит только от `live-api`.
   *
   * Нужен, чтобы цех брал минуту из серверных часов, а не из своего таймера
   * проигрывания: иначе цех и кабинет показывают разное «сейчас».
   */
  liveSessionId?: string;
  outcome?: FilmOutcome;
  /** Финансовая лента. Отсутствует у фильмов версии 1 и у следов без счёта. */
  finance?: Finance;
}

export interface OfferTerm {
  kind: 'short' | 'mid' | 'long';
  label: string;
  shifts: number;
  payment: number;
  profit: number;
  risky: boolean;
}

export type OfferComplexity = 'simple' | 'medium' | 'complex';

export interface OfficeOffer {
  id: string;
  lines: Array<{ typeId: string; pieces: number }>;
  material: number;
  blockedArea: string | null;
  terms: OfferTerm[];
  /** Поля генератора «Рынок заказов» (sim-order-market). */
  templateId?: string;
  complexity?: OfferComplexity;
  term?: 'short' | 'mid' | 'long';
  shifts?: number;
  payment?: number;
  publishedAt?: number;
  expiresAt?: number;
}

export interface OfficeOrder {
  id: string;
  phase: 'taken' | 'launched' | 'done' | 'failed' | 'paid' | 'penalized' | 'missed';
  phaseLabel: string;
  term: 'short' | 'mid' | 'long';
  termLabel: string;
  risky: boolean;
  payment: number;
  due: number | null;
  paid: number;
  result: number;
  material: number;
  launchBlocked: string | null;
  lines?: Array<{ typeId: string; pieces: number }>;
  batchIds?: string[];
}

export interface OfficePurchaseItem {
  typeId: string;
  name?: string;
  typeName?: string;
  areaId: string;
  areaName?: string;
  machineClass: MachineClass;
  price: number;
  owned?: number;
  affordable?: boolean;
  opens?: string[];
}

export interface OfficeAreaLoad {
  areaId: string;
  areaName: string;
  loadPct?: number;
  load?: number;
  coverage?: number;
  machinesCount?: number;
  queuedPieces?: number;
  /** Уровень участка от 1 до 5. При выключенной прогрессии сервер отдаёт 1. */
  level?: number;
  /** Цена перехода на следующий уровень. null — максимум или прогрессия выключена. */
  upgradePrice?: number | null;
}

/**
 * Часы партии.
 *
 * Время ведёт сервер, чтобы «сейчас» было одно на кабинет и цех. Экран только
 * просит пустить или остановить и читает минуту — своего таймера у него нет.
 */
export interface ClockState {
  running: boolean;
  minute: number;
  currentShift: number;
  horizonShifts: number;
  /**
   * Темп живых часов, мин модели в секунду. Равен `0.2 * timeScale`.
   *
   * Не путать со скоростью прокрутки записи: там своя шкала, и подпись
   * «минут в секунду» рядом с проигрывателем означала бы другое.
   */
  minutesPerSecond: number;
  /** Множитель темпа партии: 1, 6, 24 или 60. */
  timeScale: number;
}

export interface MatchTender {
  lotId: string;
  openedAt: number | null;
  closesAt: number | null;
  myBid: 'short' | 'mid' | 'long' | null;
}

export interface MatchRivalOrder {
  id: string;
  phase: string;
  term: 'short' | 'mid' | 'long';
  due: number;
  result: number;
}

export interface MatchPlayerRow {
  playerId: string;
  name: string;
  balance: number;
  reliability: number;
  inWork: MatchRivalOrder[];
  done: MatchRivalOrder[];
  place: number | null;
}

export interface MatchResultRow {
  lotId: string;
  closedAt: number;
  winner: string | null;
  winnerName: string | null;
  term: 'short' | 'mid' | 'long' | null;
  promised: number | null;
  bidCount: number;
}

export interface MatchSummary {
  apiVersion: string;
  id: string;
  seed: number;
  minute: number;
  horizonShifts: number;
  marketRhythm: 'steady' | 'uneven';
  finished: boolean;
  clock: ClockState;
  players: MatchPlayerRow[];
  results: MatchResultRow[];
  places: { playerId: string; place: number; balance: number; reliability: number }[] | null;
}

export interface OfficeState {
  apiVersion: string;
  /** Матч: витрина общая, лот берётся заявкой. В одиночной партии поля нет. */
  match?: boolean;
  playerId?: string;
  tenders?: MatchTender[];
  layer?: string;
  shift: number;
  minute: number;
  horizonShifts?: number;
  /** Действующий ритм витрины: `steady` или `uneven`. Ритм закреплён на партию. */
  marketRhythm?: 'steady' | 'uneven';
  /**
   * Минута следующей волны заказов, когда витрина пуста в сложном ритме.
   * `null` — витрина не пуста или ритм простой.
   */
  nextWaveMinute?: number | null;
  warehouse: {
    capacity: number;
    stored: number;
    filled: number;
    orders: Array<
      | string
      | {
          orderId: string;
          stockedAt: number;
          pickupAt: number;
          waiting: number;
          pieces: number;
          /** Сколько придёт в кассу, когда заказчик заберёт партию. */
          payment?: number;
        }
    >;
  };
  money: {
    balance: number;
    income: number;
    expense: number;
  };
  offers: OfficeOffer[];
  purchases: OfficePurchaseItem[];
  orders: OfficeOrder[];
  areas: OfficeAreaLoad[];
  /** Уровень кабинета директора от 1 до 5. */
  officeLevel?: number;
  /** Цена перехода кабинета на следующий уровень. */
  officeUpgradePrice?: number | null;
  /** Включены ли накладные расходы. */
  overheadOn?: boolean;
  /** Неоплаченные накладные: из-за них оплата приходит не полностью. */
  overheadDebt?: number;
  outcome: FilmOutcome | null;
  journal: Array<{
    at: number;
    shift?: number;
    type?: string;
    summary?: string;
    action?: string;
    consequence?: string;
  }>;
}

export interface ScenarioSummary {
  id: string;
  name: string;
  createdAt: string;
  cutoff: number;
  dropped: number;
  kept: number;
  orders: number;
  outcome: FilmOutcome;
}

export interface AlertThresholds {
  waitMinutes: number;
  queueLength: number;
  deadlineRiskMinutes: number;
  browserPushEnabled: boolean;
}

export interface AlertItem {
  id: string;
  at: number;
  severity: 'critical' | 'warning' | 'info';
  category: 'wait' | 'queue' | 'deadline' | 'pickup';
  title: string;
  detail: string;
  areaId?: string;
  partId?: string;
  orderId?: string;
}
