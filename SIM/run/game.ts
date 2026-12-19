/**
 * Игровой контур: взять заказ, выбрать срок, купить станок.
 * Физика цеха — существующий прогон. Деньги в след не пишутся.
 * Стенд (runStand) этот модуль не вызывает, эталоны цеха не двигает.
 */
import { pieces } from '../contract/quantity.ts';
import { createRng } from '../contract/rng.ts';
import { CONTRACT_STAND } from '../contract/stand.ts';
import {
  areaUpgradePrice,
  MAX_LEVEL,
  defaultShiftCosts,
  orderPriceMultiplierOf,
  officeUpgradePrice,
  OVERHEAD_RULE,
  PRODUCTION_AREAS,
  shiftCostOf,
  WAREHOUSE_AREA,
  type Level,
} from '../contract/progression.ts';
import { instant, SHIFT_MINUTES, shiftWindow } from '../contract/time.ts';
import { launchBatch } from '../plant/batch.ts';
import { MARKET_PART_TYPES, typeOf } from '../plant/catalog.ts';
import { runShop, type ScheduledArrival, type ScheduledLaunch, type ShopCompletion, type ShopPickup, type ShopShipment, type ShopStart } from '../plant/engine.ts';
import {
  AREAS,
  MACHINES,
  areaById,
  machineTypeById,
  PART_TYPES,
  PLANT_STAND,
  routeStepOf,
  type MachineClass,
  type MachinePassport,
  type PartType,
} from '../plant/stand.ts';
import { createShopFrom, type PlantState, type Resource } from '../plant/state.ts';
import { buildFinance } from './finance.ts';
import { spend, receive, openAccount, type Account, type SpendReason } from '../system/account.ts';
import { emptyRecords, type AreaLoadRecord, type OrderRecord, type PlanDateRecord, type SystemRecords } from '../system/types.ts';
import type { SimInstant } from '../contract/time.ts';
import { quantity, type AnyQuantity, type UnitKind } from '../contract/units.ts';
import { fourMetrics } from '../system/metrics.ts';
import { isImpact, recordDecision, type DecisionKind, type DecisionRecord } from '../system/journal.ts';
import {
  GAME_OFFERS,
  PRICE_CATALOG,
  TERM_LABEL,
  basePayment,
  isRisky,
  isTermKind,
  materialCost,
  paymentOf,
  penaltyOf,
  presentedOffers,
  priceCatalogOf,
  priceOf,
  termLength,
  type GameOffer,
  type OfferLine,
  type PricePosition,
  type TermKind,
} from '../system/market.ts';
import {
  marketLotsUpTo,
  nextWaveMinute,
  DEFAULT_MARKET_RHYTHM,
  type MarketLot,
  type MarketRhythm,
  type PartComplexity,
} from '../system/market-generator.ts';
import type { LevelName, OverlayName } from './levels.ts';
import { buildTrace, type Trace, type TraceFrameSource } from './trace.ts';

/**
 * Стартовый остаток.
 *
 * Покрывает накладные за срок самого долгого доступного заказа плюс его
 * материал (спека sim-long-game-balance, задача 3.3). На уровне 1:
 * длинный доступный заказ ~5–8 смен × 1 500 ₽ = 7 500–12 000 ₽ накладных,
 * материал 3–5 тыс. ₽. 45 000 ₽ дают запас на несколько заказов до первой
 * оплаты и не запирают партию на 10-й смене.
 *
 * Партии без явного openingBalance используют это значение.
 */
export const OPENING_BALANCE = 45000;

/**
 * Цена станка зависит от класса: печь в 2.25 раза дороже дискретного, потому
 * что открывает типы с термообработкой (тип-1, тип-3). Одинаковая цена убила бы
 * развилку «дешёвый станок или копить на печь».
 */
export const MACHINE_PRICE: Readonly<Record<string, number>> = {
  discrete: 20000,
  charge: 45000,
  personnel: 20000,
  cooperation: 45000,
};

const SALE: readonly { readonly areaId: string; readonly typeId: string }[] = [
  { areaId: 'area-heat', typeId: 'type-heat' },
  { areaId: 'area-mill', typeId: 'type-mill' },
  { areaId: 'area-cnc-turn', typeId: 'type-turn-a' },
];

/** Цена станка по классу участка. */
export function machinePriceOf(machineClass: string): number {
  const price = MACHINE_PRICE[machineClass];
  if (price === undefined) {
    throw new Error(`Нет цены для класса станка «${machineClass}».`);
  }
  return price;
}

export type OrderPhase = 'taken' | 'launched' | 'paid' | 'penalized' | 'missed';

export interface OwnedMachine {
  readonly id: string;
  readonly areaId: string;
  readonly machineClass: MachineClass;
  readonly typeId: string;
  readonly availableFrom: number;
}

export interface GameOrder {
  readonly id: string;
  readonly lines: readonly OfferLine[];
  readonly term: TermKind;
  readonly shifts: number;
  readonly risky: boolean;
  readonly payment: number;
  readonly due: number;
  readonly takenAt: number;
  readonly launchedAt: number | null;
  readonly finishedAt: number | null;
  readonly phase: OrderPhase;
  readonly materialSpent: number;
  readonly penalty: number;
  readonly paid: number;
}

export interface GameState {
  readonly seed: number;
  readonly horizonShifts: number;
  /** Режим «Рынок заказов» (sim-order-market). По умолчанию false — прежние GAME_OFFERS. */
  readonly market: boolean;
  /**
   * Ритм появления лотов на витрине (sim-market-rhythm). Задаётся при создании
   * партии и дальше не меняется: смена ритма посреди партии переписала бы уже
   * опубликованные лоты, поэтому решения директора его не трогают.
   */
  readonly marketRhythm: MarketRhythm;
  readonly catalog: readonly PricePosition[];
  /** Типы деталей, по которым идут партии этой партии. Маршрут живёт в типе. */
  readonly partTypes: readonly PartType[];
  readonly offers: readonly GameOffer[];
  /**
   * Показанная порция входящих.
   *
   * Раньше порция вычислялась при каждом чтении из номеров решённых заказов, и
   * решение по одному заказу перенумеровывало остальные: руководитель видел
   * `offer-15`, а после решения соседа это был уже другой заказ под тем же
   * местом в списке. Теперь порция — факт партии, как заказы и склад.
   */
  readonly incoming: readonly GameOffer[];
  readonly rejected: readonly string[];
  readonly orders: readonly GameOrder[];
  readonly fleet: readonly MachinePassport[];
  readonly owned: readonly OwnedMachine[];
  readonly account: Account;
  readonly journal: readonly DecisionRecord[];
  /**
   * Уровни участков. Ведёт партия, а не число решений: откат обрезает команды
   * и состояние собирается прогоном заново, поэтому уровень возвращается сам.
   */
  readonly areaLevels: Readonly<Record<string, Level>>;
  /** Уровень кабинета директора. Пятый — победа. */
  readonly officeLevel: Level;
  /** Долг накладных: недосписанное за смену, что не влезло в кассу. */
  readonly overheadDebt: number;
  /** Правило накладных включено (прогрессия). Выключено — прежнее поведение. */
  readonly overheadOn: boolean;
  /**
   * Сколько смен накладных уже списано. Нужно, чтобы списание не повторялось
   * при каждом чтении состояния: прогон команд идёт от нуля, а не инкрементом.
   */
  readonly overheadChargedShifts: number;
  /**
   * Ставки накладных по уровням. Каждая действует с минуты `from`.
   * Уже списанные смены не пересчитываются: ставка берётся на минуту списания.
   */
  readonly overheadRates: readonly { readonly from: number; readonly costs: readonly number[] }[];
}

export interface GameOptions {
  readonly seed?: number;
  readonly horizonShifts?: number;
  readonly opening?: number;
  /** Включить генератор «Рынок заказов». По умолчанию false — эталоны на GAME_OFFERS. */
  readonly market?: boolean;
  /**
   * Ритм витрины. По умолчанию `steady` — «заказы всегда есть». Поле имеет
   * смысл только при `market: true`: без рынка предложения фиксированы.
   */
  readonly marketRhythm?: MarketRhythm;
  readonly offers?: readonly GameOffer[];
  readonly fleet?: readonly MachinePassport[];
  readonly catalog?: readonly PricePosition[];
  /**
   * Каталог типов деталей. Не передан — берётся константа стенда (или MARKET_PART_TYPES при market=true).
   */
  readonly partTypes?: readonly PartType[];
  /**
   * Прогрессия уровней: участки, кабинет, накладные, цена заказов от уровня.
   * По умолчанию выключена — эталоны и фикстуры остаются побайтово прежними.
   */
  readonly progression?: boolean;
}

export type GameCommand =
  | { readonly type: 'take'; readonly offerId: string; readonly term?: TermKind; readonly at: number }
  | { readonly type: 'reject'; readonly offerId: string; readonly at: number }
  | { readonly type: 'buy'; readonly areaId: string; readonly typeId: string; readonly at: number }
  | { readonly type: 'launch'; readonly orderId: string; readonly at: number }
  | { readonly type: 'upgrade-area'; readonly areaId: string; readonly at: number }
  | { readonly type: 'upgrade-office'; readonly at: number }
  | { readonly type: 'set-overhead'; readonly at: number; readonly costs: readonly number[] };

export interface OfficeTerm {
  readonly kind: TermKind;
  readonly label: string;
  readonly shifts: number;
  readonly payment: number;
  readonly profit: number;
  readonly risky: boolean;
}

export interface OfficeOffer {
  readonly id: string;
  readonly lines: readonly OfferLine[];
  readonly material: number;
  /** Имя участка, без станка которого запуск закрыт. null — запуск открыт. */
  readonly blockedArea: string | null;
  readonly terms: readonly OfficeTerm[];
  /** Поля рынка заказов (присутствуют в режиме market=true). */
  readonly templateId?: string;
  readonly complexity?: PartComplexity;
  readonly term?: TermKind;
  readonly shifts?: number;
  readonly payment?: number;
  readonly publishedAt?: number;
  readonly expiresAt?: number;
}

export interface OfficePurchase {
  readonly areaId: string;
  readonly areaName: string;
  readonly typeId: string;
  readonly typeName: string;
  readonly machineClass: string;
  readonly price: number;
  /** Типы деталей, чей маршрут проходит этот участок. Персонал не открывает тип. */
  readonly opens: readonly string[];
}

export interface OfficeOrder {
  readonly id: string;
  readonly phase: OrderPhase;
  readonly phaseLabel: string;
  readonly term: TermKind;
  readonly termLabel: string;
  readonly risky: boolean;
  readonly payment: number;
  readonly due: number;
  readonly result: number;
  /** Сколько зачислено за заказ. Ноль, пока заказ не принят на склад. */
  readonly paid: number;
  /** Цена материала: та же сумма, которую списал запуск. */
  readonly material: number;
  /** Причина, по которой запуск закрыт. null — запуск открыт. */
  readonly launchBlocked: string | null;
}

export interface OfficeArea {
  readonly areaId: string;
  readonly areaName: string;
  readonly load: number;
  readonly coverage: number;
  /**
   * Уровень участка от 1 до 5. При выключенной прогрессии — 1, а не
   * отсутствие поля: экран не должен заводить второе правило «нет поля —
   * значит нет уровней».
   */
  readonly level: Level;
  /** Цена перехода на следующий уровень. null — уже максимум или прогрессия выключена. */
  readonly upgradePrice: number | null;
}

export interface OfficeOutcome {
  readonly balance: number;
  readonly profit: number;
  readonly onTime: number;
  readonly missed: number;
  readonly material: number;
  readonly machineCost: number;
  readonly penalties: number;
}

export interface OfficeJournalLine {
  readonly at: number;
  readonly action: string;
  readonly consequence: string;
}

export interface OfficeBody {
  readonly layer: 'office';
  readonly shift: number;
  /**
   * Минута, на которую посчитан кабинет. Решение принимается `at` этой минуты:
   * клиент обязан брать её отсюда, а не считать `shift * 720` сам. Граница
   * смены и текущая минута расходятся, когда партия шагнула внутрь смены, —
   * тогда `at = shift * 720` попадает в прошлое и решение отклоняется.
   */
  readonly minute: number;
  readonly money: { readonly balance: number; readonly income: number; readonly expense: number };
  readonly offers: readonly OfficeOffer[];
  readonly purchases: readonly OfficePurchase[];
  readonly orders: readonly OfficeOrder[];
  readonly areas: readonly OfficeArea[];
  /** Уровень кабинета директора от 1 до 5. */
  readonly officeLevel: Level;
  /** Цена перехода кабинета на следующий уровень. null — максимум или прогрессия выключена. */
  readonly officeUpgradePrice: number | null;
  /** Включены ли накладные расходы: без флага экран не рисует долг. */
  readonly overheadOn: boolean;
  /** Неоплаченные накладные: из-за них очередная оплата приходит не полностью. */
  readonly overheadDebt: number;
  readonly outcome: OfficeOutcome | null;
  readonly journal: readonly OfficeJournalLine[];
  /**
   * Действующий ритм витрины. Экран подписывает его по-русски: ритм закреплён
   * на партию, поэтому подпись не меняется по ходу.
   */
  readonly marketRhythm?: MarketRhythm;
  /**
   * Минута следующей волны, если витрина пуста в сложном ритме. `null` —
   * витрина не пуста или ритм простой. Без этого поля пустой кабинет читается
   * как поломка, а не как засуха.
   */
  readonly nextWaveMinute?: number | null;
  /** Склад готовой продукции: сколько занято и кто ждёт заказчика. */
  readonly warehouse: OfficeWarehouse;
}

/** Один заказ на складе: собран и ждёт приезда заказчика. */
export interface OfficeWarehouseOrder {
  readonly orderId: string;
  readonly stockedAt: number;
  readonly pickupAt: number;
  /** Через сколько минут заказчик приедет. Ноль — уже приехал. */
  readonly waiting: number;
  readonly pieces: number;
  /**
   * Сколько денег придёт, когда заказчик заберёт партию.
   *
   * Экран показывал «отгрузка через 360 мин» одной строкой на весь склад, и
   * руководитель видел «отгружено», не понимая, почему касса стоит. Сумма
   * нужна рядом с ожиданием: она и есть ответ на «где деньги».
   */
  readonly payment: number;
}

export interface OfficeWarehouse {
  readonly capacity: number;
  /** Занято деталями, штук. */
  readonly stored: number;
  /** Доля занятого места, 0..1. */
  readonly filled: number;
  readonly orders: readonly OfficeWarehouseOrder[];
}

/** Стартовый парк: все станки без садки и ровно одна печь, если она есть в источнике. */
export function gameFleet(source: readonly MachinePassport[] = MACHINES): MachinePassport[] {
  const plain = source.filter((machine) => machine.machineClass !== 'charge');
  const furnace = source.find((machine) => machine.machineClass === 'charge');
  return furnace === undefined ? plain : [...plain, furnace];
}

export function gameBatchId(orderId: string, index: number): string {
  return `${orderId}-п${index + 1}`;
}

/**
 * Расчётный срок изготовления: маршрут типа, печь по садкам, остальное — на
 * каждую деталь.
 *
 * Печь считается по садкам, а не один раз: садка вмещает
 * `PLANT_STAND.furnaceChargePieces` мест, поэтому 20 деталей — это три садки и
 * три нормы печи, а не одна. Раньше множителя не было, и срок выходил короче
 * физики: замер на сложном типе (Т→Ф→Тер→Сл→Исп→К) давал 20 шт — 11 смен
 * расчёта против 15 смен реальной работы. Заказ брался, а срок был недостижим,
 * и штраф 60% приходил за то, что модель сама и обещала.
 *
 * На текущих заказах игры правка ничего не меняет: в них не больше 8 штук,
 * то есть ровно одна садка, и обе формулы дают одно число.
 */
export function manufacturingShifts(
  lines: readonly OfferLine[],
  types: readonly PartType[] = PART_TYPES,
): number {
  const chargePieces = PLANT_STAND.furnaceChargePieces;
  if (!Number.isInteger(chargePieces) || chargePieces < 1) {
    throw new Error('Вместимость садки — целое число мест от одного.');
  }
  let minutes = 0;
  for (const line of lines) {
    if (!Number.isInteger(line.pieces) || line.pieces < 1) {
      throw new Error('В строке заказа штуки — целое число от одной.');
    }
    for (const step of typeOf(types, line.typeId).route) {
      if (step.machineClass === null) {
        continue;
      }
      minutes +=
        step.machineClass === 'charge'
          ? step.baseMinutes * Math.ceil(line.pieces / chargePieces)
          : step.baseMinutes * line.pieces;
    }
  }
  return Math.max(1, Math.ceil(minutes / SHIFT_MINUTES));
}

/** Проверка ритма: неизвестное значение отвергается с подсказкой, а не молча. */
function marketRhythmOf(value: MarketRhythm | undefined): MarketRhythm {
  if (value === undefined) {
    return DEFAULT_MARKET_RHYTHM;
  }
  if (value !== 'steady' && value !== 'uneven') {
    throw new Error(`Ритм рынка неизвестен: «${String(value)}». Допустимые: steady, uneven.`);
  }
  return value;
}

export function openGame(options: GameOptions = {}): GameState {
  const horizonShifts = options.horizonShifts ?? CONTRACT_STAND.horizonShifts;
  if (!Number.isInteger(horizonShifts) || horizonShifts < 1) {
    throw new Error('Горизонт игры — целое число смен от одной.');
  }
  const seed = options.seed ?? 42;
  if (!Number.isInteger(seed)) {
    throw new Error('Seed игры — целое число.');
  }
  const market = options.market === true;
  const marketRhythm = market ? marketRhythmOf(options.marketRhythm) : DEFAULT_MARKET_RHYTHM;
  const partTypes = options.partTypes ?? (market ? MARKET_PART_TYPES : PART_TYPES);
  const initialOffers = market ? [] : presentedOffers(options.offers ?? GAME_OFFERS);
  return {
    seed,
    horizonShifts,
    market,
    marketRhythm,
    partTypes,
    // Цена выводится из тех же маршрутов, по которым пойдут детали: иначе
    // редактор каталога менял бы путь, а оплата оставалась прежней.
    catalog: options.catalog ?? priceCatalogOf(partTypes),
    offers: initialOffers,
    incoming: initialOffers,
    rejected: [],
    orders: [],
    fleet: options.fleet ?? gameFleet(),
    owned: [],
    account: openAccount(options.opening ?? OPENING_BALANCE),
    journal: [],
    // Уровни создаются первыми: партия с прогрессией стартует с первого уровня
    // каждого участка и склада. Склад улучшается отдельно, но уровень у него есть.
    areaLevels: options.progression === true ? initialAreaLevels() : {},
    officeLevel: 1,
    overheadDebt: 0,
    overheadOn: options.progression === true,
    overheadChargedShifts: 0,
    overheadRates: [{ from: 0, costs: defaultShiftCosts() }],
  };
}

/** Все производственные участки и склад первого уровня. */
function initialAreaLevels(): Record<string, Level> {
  const levels: Record<string, Level> = {};
  for (const areaId of [...PRODUCTION_AREAS, WAREHOUSE_AREA]) {
    levels[areaId] = 1;
  }
  return levels;
}

function atMinute(at: number): number {
  if (!Number.isInteger(at) || at < 0) {
    throw new Error('Момент решения — целое число минут от нуля.');
  }
  return at;
}

function note(
  state: GameState,
  at: number,
  kind: DecisionKind,
  subject: string,
  action: string,
  consequence: string,
  basisValue: string,
): GameState {
  const row = recordDecision({
    at: instant(at),
    kind,
    subject,
    action,
    basisMetric: 'scheduleRisk',
    basisValue,
    coverage: 1,
    consequence,
  });
  return { ...state, journal: [...state.journal, row] };
}

function reasonWord(reason: SpendReason): string {
  if (reason === 'material') {
    return 'материал';
  }
  if (reason === 'purchase') {
    return 'покупка';
  }
  if (reason === 'upgrade') {
    return 'уровень';
  }
  if (reason === 'overhead') {
    return 'накладные';
  }
  return 'штраф';
}

function postSpend(state: GameState, amount: number, reason: SpendReason, at: number, ref: string): GameState {
  const account = spend(state.account, amount, reason, at, ref);
  return note(
    { ...state, account },
    at,
    'money',
    ref,
    `списание ${amount}: ${reasonWord(reason)}`,
    `${reasonWord(reason)} ${ref}`,
    String(account.balance),
  );
}

function postPay(state: GameState, amount: number, at: number, ref: string): GameState {
  const account = receive(state.account, amount, at, ref);
  return note(
    { ...state, account },
    at,
    'money',
    ref,
    `зачисление ${amount}: оплата`,
    `оплата ${ref}`,
    String(account.balance),
  );
}

/**
 * Входящие, которые видит руководитель: нерешённые из базового набора, а когда
 * они кончились — следующая порция. Порция выводится из уже известных номеров,
 * поэтому она детерминирована и команда по ней проходит при повторе.
 */
/**
 * Подвоз следующей порции, когда текущая решена.
 *
 * Записываем порцию в состояние, а не отдаём «вычисленную на чтение»: иначе
 * решение по заказу новой порции снова поднимает `top` и соседи меняют номера.
 * Порция обязана быть неизменной, пока её не решат целиком.
 */
function refillIncoming(state: GameState): GameState {
  if (state.market) {
    return state;
  }
  const taken = new Set([...state.orders.map((order) => order.id), ...state.rejected]);
  const pending = state.incoming.filter((offer) => !taken.has(offer.id));
  if (pending.length > 0) {
    return state;
  }
  return { ...state, incoming: nextPortion(state, taken) };
}

/**
 * Минуты снятия лотов с витрины: взятия из заказов, отказы из журнала.
 *
 * Отказ хранится номером без минуты (`state.rejected` — только id), а для
 * витрины нужна именно минута: от неё зависит, когда включится добор пола.
 * Журнал пишет каждое решение с моментом, поэтому минута берётся оттуда.
 */
function claimMinutesOf(state: GameState): readonly { readonly id: string; readonly at: number }[] {
  const claims: { id: string; at: number }[] = [];
  for (const order of state.orders) {
    claims.push({ id: order.id, at: order.takenAt });
  }
  for (const record of state.journal) {
    if (record.kind === 'reject-order') {
      claims.push({ id: record.subject, at: record.at });
    }
  }
  return claims;
}

/** Все лоты рынка до указанной минуты с учётом уже забранных заказов. */
export function marketLotsAt(state: GameState, minute: number): readonly MarketLot[] {
  // Решения передаём вместе с ритмом: в простом ритме именно они включают добор
  // пола, поэтому витрина без них не воспроизводится. Откат обрезает заказы и
  // отказы, значит и здесь окажутся только решения до минуты отката.
  const raw = marketLotsUpTo({
    seed: state.seed,
    types: state.partTypes,
    catalog: state.catalog,
    untilMinute: minute,
    openingBalance: state.account.opening,
    furnaceChargePieces: PLANT_STAND.furnaceChargePieces,
    rhythm: state.marketRhythm,
    claims: claimMinutesOf(state),
  });
  const claimed = new Map<string, number>();
  for (const order of state.orders) {
    claimed.set(order.id, order.takenAt);
  }
  return raw.map((lot) => {
    const claimedAt = claimed.get(lot.id);
    if (claimedAt === undefined) {
      return lot;
    }
    return { ...lot, claimedBy: 'director-1', claimedAt };
  });
}

/** Активные лоты на витрине рынка в указанную минуту. */
export function visibleMarketLots(state: GameState, minute: number): readonly MarketLot[] {
  const rejected = new Set(state.rejected);
  return marketLotsAt(state, minute).filter(
    (lot) => lot.publishedAt <= minute && minute < lot.expiresAt && lot.claimedBy === null && !rejected.has(lot.id),
  );
}

export function visibleOffers(state: GameState): readonly GameOffer[] {
  const taken = new Set([...state.orders.map((order) => order.id), ...state.rejected]);
  // Пока в показанной порции есть нерешённый заказ — показываем её же.
  // Новых не подвозим: иначе список входящих перестаёт быть очередью.
  const pending = state.incoming.filter((offer) => !taken.has(offer.id));
  if (pending.length > 0) {
    return pending;
  }
  return nextPortion(state, taken);
}

function offerById(state: GameState, offerId: string): GameOffer {
  const offer = visibleOffers(state).find((item) => item.id === offerId);
  if (offer === undefined) {
    throw new Error(`Заказа «${offerId}» нет.`);
  }
  if (state.rejected.includes(offerId) || state.orders.some((order) => order.id === offerId)) {
    throw new Error(`Заказ «${offerId}» уже решён.`);
  }
  return offer;
}

function activeMarketLot(state: GameState, offerId: string, moment: number): MarketLot {
  const lots = marketLotsAt(state, moment);
  const lot = lots.find((item) => item.id === offerId);
  if (lot === undefined) {
    throw new Error(`Заказ «${offerId}» ещё не появился на рынке или не существует.`);
  }
  if (lot.claimedBy !== null) {
    throw new Error(`Заказ «${offerId}» уже забран с рынка.`);
  }
  if (state.rejected.includes(offerId)) {
    throw new Error(`Заказ «${offerId}» уже отклонён.`);
  }
  if (moment < lot.publishedAt) {
    throw new Error(`Заказ «${offerId}» ещё не появился на рынке.`);
  }
  if (moment >= lot.expiresAt) {
    throw new Error(`Заказ «${offerId}» уже истёк и ушёл с рынка.`);
  }
  return lot;
}

export function take(state: GameState, offerId: string, term: TermKind | undefined, at: number): GameState {
  const moment = atMinute(at);
  if (state.market) {
    const lot = activeMarketLot(state, offerId, moment);
    if (term !== undefined && term !== lot.term) {
      throw new Error(`Срок заказа «${offerId}» диктует рынок (${lot.term}), а передан ${term}.`);
    }
    const order: GameOrder = {
      id: lot.id,
      lines: lot.lines,
      term: lot.term,
      shifts: lot.shifts,
      risky: lot.risky,
      payment: lot.payment,
      due: moment + lot.shifts * SHIFT_MINUTES,
      takenAt: moment,
      launchedAt: null,
      finishedAt: null,
      phase: 'taken',
      materialSpent: 0,
      penalty: 0,
      paid: 0,
    };
    return note(
      { ...state, orders: [...state.orders, order] },
      moment,
      'take-order',
      lot.id,
      `взять заказ ${lot.id}, срок ${lot.shifts} смен`,
      lot.risky ? 'срок короче расчётного и помечен как рискованный' : 'срок не короче расчётного',
      String(lot.payment),
    );
  }
  if (term === undefined || !isTermKind(term)) {
    throw new Error('Срок обещания: короткий, обычный или длинный.');
  }
  const offer = offerById(state, offerId);
  const calculated = manufacturingShifts(offer.lines, state.partTypes);
  const shifts = termLength(calculated, term);
  const payment = paymentOf(basePayment(offer.lines, state.catalog), term);
  const risky = isRisky(shifts, calculated);
  const order: GameOrder = {
    id: offer.id,
    lines: offer.lines,
    term,
    shifts,
    risky,
    payment,
    due: moment + shifts * SHIFT_MINUTES,
    takenAt: moment,
    launchedAt: null,
    finishedAt: null,
    phase: 'taken',
    materialSpent: 0,
    penalty: 0,
    paid: 0,
  };
  const next = note(
    refillIncoming({ ...state, orders: [...state.orders, order] }),
    moment,
    'take-order',
    offer.id,
    `взять заказ ${offer.id}, срок ${shifts} смен`,
    risky ? 'срок короче расчётного и помечен как рискованный' : 'срок не короче расчётного',
    String(payment),
  );
  return next;
}

/**
 * Заказ, выигранный тендером матча (sim-match-tender).
 *
 * Считается как взятие без рынка с выбранным сроком: тот же `termLength`,
 * `paymentOf`, `isRisky`. Отличие одно — срок заказа отсчитывается от минуты
 * итога, а состав берётся из лота общей витрины, а не из состояния игрока.
 */
export function awardOrder(
  state: GameState,
  lot: { readonly id: string; readonly lines: readonly OfferLine[] },
  term: TermKind,
  at: number,
): GameState {
  const moment = atMinute(at);
  if (!isTermKind(term)) {
    throw new Error('Срок обещания: короткий, обычный или длинный.');
  }
  if (state.orders.some((order) => order.id === lot.id)) {
    throw new Error(`Заказ «${lot.id}» уже есть у игрока.`);
  }
  const calculated = manufacturingShifts(lot.lines, state.partTypes);
  const shifts = termLength(calculated, term);
  const payment = paymentOf(basePayment(lot.lines, state.catalog), term);
  const risky = isRisky(shifts, calculated);
  const order: GameOrder = {
    id: lot.id,
    lines: lot.lines,
    term,
    shifts,
    risky,
    payment,
    due: moment + shifts * SHIFT_MINUTES,
    takenAt: moment,
    launchedAt: null,
    finishedAt: null,
    phase: 'taken',
    materialSpent: 0,
    penalty: 0,
    paid: 0,
  };
  return note(
    { ...state, orders: [...state.orders, order] },
    moment,
    'take-order',
    lot.id,
    `выигран тендер ${lot.id}, срок ${shifts} смен`,
    risky ? 'срок короче расчётного и помечен как рискованный' : 'срок не короче расчётного',
    String(payment),
  );
}

export function reject(state: GameState, offerId: string, at: number): GameState {
  const moment = atMinute(at);
  if (state.market) {
    activeMarketLot(state, offerId, moment);
  } else {
    offerById(state, offerId);
  }
  return note(
    refillIncoming({ ...state, rejected: [...state.rejected, offerId].sort() }),
    moment,
    'reject-order',
    offerId,
    `отклонить заказ ${offerId}`,
    'заявки и партий нет, деньги не тратятся',
    String(state.account.balance),
  );
}

function classOfType(typeId: string): MachineClass {
  const found = MACHINES.find((machine) => machine.typeId === typeId);
  if (found === undefined) {
    throw new Error(`Тип станка «${typeId}» не продаётся.`);
  }
  return found.machineClass;
}

export function buy(state: GameState, areaId: string, typeId: string, at: number): GameState {
  const moment = atMinute(at);
  const area = areaById(areaId);
  if (area.role.role !== 'processing') {
    throw new Error(`Участок «${area.areaName}» станки не принимает.`);
  }
  const machineClass = classOfType(typeId);
  if (machineClass !== area.role.machineClass) {
    throw new Error(`Покупка отклонена: участок «${area.areaName}» держит станки класса ${area.role.machineClass}.`);
  }
  const price = machinePriceOf(machineClass);
  if (price > state.account.balance) {
    throw new Error(`Покупка отклонена: на счёте ${state.account.balance}, цена ${price}.`);
  }
  const id = `bought-${areaId}-${state.owned.filter((machine) => machine.areaId === areaId).length + 1}`;
  const owned: OwnedMachine = {
    id,
    areaId,
    machineClass,
    typeId,
    availableFrom: moment,
  };
  const bought = note(
    state,
    moment,
    'buy-machine',
    id,
    `купить станок ${typeId} на участке ${area.areaName}`,
    'станок сразу встаёт на участок',
    String(price),
  );
  const spent = postSpend(bought, price, 'purchase', moment, id);
  return { ...spent, owned: [...spent.owned, owned] };
}

/**
 * Апгрейд участка на следующий уровень.
 *
 * Порядок проверок — от дешёвой к дорогой, и это не стиль: если сперва проверить
 * деньги, игрок с полным комплектом участков и нехваткой кассы получит
 * «недостаточно средств» вместо «переход закрыт» и будет искать деньги там, где
 * дело не в них.
 */
export function upgradeArea(state: GameState, areaId: string, at: number): GameState {
  if (!state.overheadOn) {
    throw new Error('Прогрессия уровней выключена: улучшать участки нечем.');
  }
  const moment = atMinute(at);
  const area = areaById(areaId);
  if (area.role.role !== 'processing') {
    throw new Error(
      `Участок «${area.areaName}» улучшается отдельным решением: он не производственный.`,
    );
  }
  const level = state.areaLevels[areaId] ?? 1;
  if (level >= MAX_LEVEL) {
    throw new Error(`Участок «${area.areaName}» уже на максимальном ${MAX_LEVEL}-м уровне.`);
  }
  const price = areaUpgradePrice(areaId, level);
  if (price > state.account.balance) {
    throw new Error(`Улучшение отклонено: на счёте ${state.account.balance}, цена ${price}.`);
  }
  const next = (level + 1) as Level;
  const noted = note(
    state,
    moment,
    'upgrade-area',
    areaId,
    `улучшить участок ${area.areaName} до ${next}-го уровня`,
    'участок поднял уровень',
    String(price),
  );
  const spent = postSpend(noted, price, 'upgrade', moment, `upgrade-${areaId}`);
  return {
    ...spent,
    areaLevels: { ...spent.areaLevels, [areaId]: next },
  };
}

/**
 * Переход кабинета на следующий уровень.
 *
 * Условие: все шесть производственных участков достигли `N+1`. Склад в условие
 * не входит — у него нет станка, и держать за ним переход значило бы запереть
 * игрока участком, который не покупается.
 */
export function upgradeOffice(state: GameState, at: number): GameState {
  if (!state.overheadOn) {
    throw new Error('Прогрессия уровней выключена: кабинет не переходит.');
  }
  const moment = atMinute(at);
  const level = state.officeLevel;
  const price = officeUpgradePrice(level);
  if (price === null) {
    throw new Error(`Кабинет уже на максимальном ${MAX_LEVEL}-м уровне.`);
  }
  const next = (level + 1) as Level;
  const ready = PRODUCTION_AREAS.filter((areaId) => (state.areaLevels[areaId] ?? 1) >= next);
  if (ready.length < PRODUCTION_AREAS.length) {
    throw new Error(
      `Переход кабинета на ${next}-й уровень закрыт: улучшите все участки до ${next}-го уровня ` +
        `(готово ${ready.length} из ${PRODUCTION_AREAS.length}).`,
    );
  }
  if (price > state.account.balance) {
    throw new Error(`Переход отклонён: на счёте ${state.account.balance}, цена ${price}.`);
  }
  const noted = note(
    state,
    moment,
    'upgrade-office',
    'office',
    `перевести кабинет на ${next}-й уровень`,
    next >= MAX_LEVEL ? 'достигнут пятый уровень директора' : 'открыты заказы новой лиги',
    String(price),
  );
  const spent = postSpend(noted, price, 'upgrade', moment, 'upgrade-office');
  return { ...spent, officeLevel: next };
}

interface GateMachine {
  readonly areaId: string;
  readonly machineClass: MachineClass;
  readonly availableFrom: number;
}

function gateMachines(state: GameState): readonly GateMachine[] {
  return [
    ...state.fleet.map((machine) => ({
      areaId: machine.areaId,
      machineClass: machine.machineClass,
      availableFrom: 0,
    })),
    ...state.owned.map((machine) => ({
      areaId: machine.areaId,
      machineClass: machine.machineClass,
      availableFrom: machine.availableFrom,
    })),
  ];
}

/** null — запуск открыт. Иначе текст отказа с именем участка. Персонал не проверяется. */
export function launchBlock(
  lines: readonly OfferLine[],
  machines: readonly GateMachine[],
  at: number,
  types: readonly PartType[] = PART_TYPES,
): string | null {
  const seen = new Set<string>();
  for (const line of lines) {
    for (const step of typeOf(types, line.typeId).route) {
      if (step.machineClass === null || step.machineClass === 'personnel') {
        continue;
      }
      const key = `${step.areaId}:${step.machineClass}`;
      if (seen.has(key)) {
        continue;
      }
      seen.add(key);
      const present = machines.some(
        (machine) => machine.areaId === step.areaId && machine.machineClass === step.machineClass && machine.availableFrom <= at,
      );
      if (!present) {
        return `Запуск отклонён: на участке «${areaById(step.areaId).areaName}» нет станка класса ${step.machineClass}.`;
      }
    }
  }
  return null;
}

/**
 * Причина, по которой запуск заказа закрыт. null — запуск открыт.
 * Одна проверка на двоих: ею пользуются и сам запуск, и карточка кабинета,
 * иначе экран показывал бы не то, чем сервер руководствуется.
 */
export function launchRefusal(state: GameState, order: GameOrder, at: number): string | null {
  const block = launchBlock(order.lines, gateMachines(state), at, state.partTypes);
  if (block !== null) {
    return block;
  }
  const cost = materialCost(order.lines, state.catalog);
  if (cost > state.account.balance) {
    return `Запуск отклонён: материал стоит ${cost}, на счёте ${state.account.balance}.`;
  }
  return null;
}

export function launch(state: GameState, orderId: string, at: number): GameState {
  const moment = atMinute(at);
  const order = state.orders.find((item) => item.id === orderId);
  if (order === undefined) {
    throw new Error(`Заявки «${orderId}» нет.`);
  }
  if (order.phase !== 'taken') {
    throw new Error(`Заявка «${orderId}» уже запущена.`);
  }
  const refusal = launchRefusal(state, order, moment);
  if (refusal !== null) {
    throw new Error(refusal);
  }
  const cost = materialCost(order.lines, state.catalog);
  const launched = note(
    state,
    moment,
    'launch-order',
    orderId,
    `запустить заказ ${orderId} в цех`,
    'партии заказа встают в цех с этой минуты',
    String(cost),
  );
  const spent = cost === 0 ? launched : postSpend(launched, cost, 'material', moment, orderId);
  return {
    ...spent,
    orders: spent.orders.map((item) => (
      item.id === orderId
        ? { ...item, phase: 'launched', launchedAt: moment, materialSpent: cost }
        : item
    )),
  };
}

/**
 * Оплаты по приёмке: заказ оплачивается в минуту, когда последняя его деталь
 * принята на склад готовой продукции. Раньше оплата жила только в settle(),
 * который перестал вызываться, и деньги не приходили вовсе.
 */
/**
 * Накладные расходы за прожитые смены.
 *
 * Правило: списываем, пока касса выше резерва на сырьё; недосписанное уходит в
 * долг с потолком. Резерв считается от материала самого дешёвого лота, а не
 * зашит числом: он зависит от каталога и меняется вместе с ним.
 *
 * Почему не «просто списать с кассы»: замер на 16-й смене дал операционную
 * прибыль +118 715 ₽ при кассе 559 ₽ — 133 156 ₽ заморожено в незавершённых
 * заказах. Простое списание обнуляло кассу работающему и не трогало
 * простаивающего: накладные начинали наказывать за труд, а не за простой.
 */
export function chargeOverhead(state: GameState, untilShift: number): GameState {
  if (!state.overheadOn) {
    return state;
  }
  let next = state;
  for (let shift = next.overheadChargedShifts + 1; shift <= untilShift; shift += 1) {
    next = chargeOneShift(next, shift);
  }
  return next;
}

/** Ставка накладных, действовавшая на эту минуту. Поздняя правка прошлое не трогает. */
function shiftCostAt(state: GameState, minute: number, level: Level): number {
  let costs: readonly number[] = defaultShiftCosts();
  for (const row of state.overheadRates) {
    if (row.from <= minute) costs = row.costs;
  }
  return costs[level - 1] ?? shiftCostOf(level);
}

/** Поставить ставки накладных с минуты `at`. Уже списанные смены остаются как были. */
export function setOverhead(state: GameState, costs: readonly number[], at: number): GameState {
  if (costs.length !== 5 || costs.some((value) => !Number.isInteger(value) || value < 0)) {
    throw new Error('Накладные: пять целых неотрицательных сумм, по одной на уровень.');
  }
  return {
    ...state,
    overheadRates: [...state.overheadRates, { from: atMinute(at), costs: [...costs] }],
  };
}

export function overheadCostsNow(state: GameState): readonly number[] {
  const last = state.overheadRates[state.overheadRates.length - 1];
  return last === undefined ? defaultShiftCosts() : last.costs;
}

/** Одна смена накладных: списание в пределах свободной кассы и запись долга. */
function chargeOneShift(state: GameState, shift: number): GameState {
  const at = shift * SHIFT_MINUTES;
  const cost = shiftCostAt(state, at, state.officeLevel);
  const floor = overheadFloor(state);
  const free = Math.max(0, state.account.balance - floor);
  const paid = Math.min(cost, free);
  const unpaid = cost - paid;
  const debt = Math.min(state.overheadDebt + unpaid, cost * OVERHEAD_RULE.debtCapShifts);
  let next = state;
  if (paid > 0) {
    next = postSpend(next, paid, 'overhead', at, `overhead-${shift}`);
  }
  next = note(
    { ...next, overheadDebt: debt },
    at,
    'money',
    `overhead-${shift}`,
    paid > 0
      ? `накладные ${paid} за смену ${shift}, отложено ${cost - paid}`
      : `накладные ${cost} за смену ${shift} отложены: касса ниже резерва`,
    debt > 0 ? `долг накладных ${debt}` : 'долг накладных закрыт',
    String(next.account.balance),
  );
  return { ...next, overheadChargedShifts: shift };
}

/**
 * Резерв на сырьё: материал самого дешёвого лота этой партии.
 *
 * Числом не зашиваем: каталог правится на экране, и зашитый резерв разошёлся бы
 * с ценой материала. Лотов нет — резерв нулевой, списывать нечего защищать.
 */
function overheadFloor(state: GameState): number {
  // Материал лота в самом лоте не лежит: он считается из каталога по строкам.
  // Поэтому берём самый дешёвый материал среди типов, что есть в партии —
  // это и есть минимальная закупка, на которую игрок должен иметь право.
  const perPiece = state.catalog
    .map((row) => row.materialPerPiece)
    .filter((material) => material > 0);
  if (perPiece.length === 0) {
    return 0;
  }
  return Math.min(...perPiece);
}

/**
 * Гашение долга накладных из оплаты заказа.
 *
 * Долей, а не целиком: игрок должен видеть, что заказ принёс деньги, а не
 * только закрыл дыру. Иначе на экране «пришло 12 797, на счету 0» без
 * объяснения — и это читается как пропавшие деньги.
 */
export function repayOverhead(state: GameState, payment: number, at: number): GameState {
  if (!state.overheadOn || state.overheadDebt <= 0) {
    return state;
  }
  const due = Math.min(state.overheadDebt, Math.floor(payment * OVERHEAD_RULE.repaymentShare));
  if (due <= 0) {
    return state;
  }
  const paid = postSpend(state, due, 'overhead', at, 'overhead-repayment');
  return { ...paid, overheadDebt: paid.overheadDebt - due };
}

export function collectPayments(state: GameState, until: number): GameState {
  if (state.orders.every((order) => order.phase !== 'launched')) {
    return state;
  }
  let next = state;
  // Прогон до минуты, в которую упирается команда: приёмки после неё ещё не
  // случились и денег не дают.
  const driven = driveCached(state, Math.max(1, Math.ceil(until / SHIFT_MINUTES)), until);
  for (const order of state.orders) {
    if (order.phase !== 'launched') {
      continue;
    }
    const finishedAt = pickedUpAtOf(order, driven.shipments);
    if (finishedAt === null || finishedAt > until) {
      continue;
    }
    next = postPay(next, order.payment, finishedAt, order.id);
    // Долг накладных гасится из этой же оплаты, но долей: остальное остаётся
    // в кассе, чтобы игрок видел, что заказ принёс деньги.
    next = repayOverhead(next, order.payment, finishedAt);
    next = replaceOrder(next, { ...order, phase: 'paid', paid: order.payment, finishedAt, penalty: 0 });
  }
  return next;
}

export function applyCommand(state: GameState, command: GameCommand): GameState {
  switch (command.type) {
    case 'take':
      return take(state, command.offerId, command.term, command.at);
    case 'reject':
      return reject(state, command.offerId, command.at);
    case 'buy':
      return buy(state, command.areaId, command.typeId, command.at);
    case 'launch':
      return launch(state, command.orderId, command.at);
    case 'upgrade-area':
      return upgradeArea(state, command.areaId, command.at);
    case 'upgrade-office':
      return upgradeOffice(state, command.at);
    case 'set-overhead':
      return setOverhead(state, command.costs, command.at);
    default: {
      const unknown: never = command;
      throw new Error(`Неизвестная команда игры: ${JSON.stringify(unknown)}`);
    }
  }
}

function commandRank(command: GameCommand): number {
  switch (command.type) {
    case 'take':
      return 0;
    case 'reject':
      return 1;
    case 'buy':
      return 2;
    case 'launch':
      return 3;
    case 'upgrade-area':
      return 4;
    case 'upgrade-office':
      return 5;
    case 'set-overhead':
      return 6;
    default: {
      const unknown: never = command;
      return unknown;
    }
  }
}

/**
 * Номер заказа в ключе — числом, а не строкой.
 *
 * Строковое сравнение поставило бы `offer-100` раньше `offer-92`. Замер на 730
 * сменах этого не потребовал: прогон шёл чисто и со строковым ключом, потому
 * что заказы приходят по возрастанию номеров. Но порядок команд не должен
 * зависеть от того, как совпали номера: цена защиты — две строки.
 */
function offerNumberOf(id: string): number {
  const match = /^(?:offer|mkt)-(\d+)$/.exec(id);
  return match?.[1] === undefined ? Number.MAX_SAFE_INTEGER : Number(match[1]);
}

/** Ключ для порядка команд: номер заказа числом, дальше — текст. */
function commandKey(command: GameCommand): [number, string] {
  switch (command.type) {
    case 'take':
    case 'reject':
      return [offerNumberOf(command.offerId), command.offerId];
    case 'buy':
      return [0, `${command.areaId}:${command.typeId}`];
    case 'launch':
      return [offerNumberOf(command.orderId), command.orderId];
    case 'upgrade-area':
      return [0, command.areaId];
    case 'upgrade-office':
      return [0, 'office'];
    case 'set-overhead':
      return [0, 'overhead'];
    default: {
      const unknown: never = command;
      return unknown;
    }
  }
}

/** Сравнение ключей: сначала номер, потом текст. */
function keyOrder(left: [number, string], right: [number, string]): number {
  if (left[0] !== right[0]) {
    return left[0] - right[0];
  }
  return left[1] < right[1] ? -1 : left[1] > right[1] ? 1 : 0;
}

export function replay(commands: readonly GameCommand[], options: GameOptions = {}): GameState {
  const ordered = [...commands].sort((left, right) => {
    if (left.at !== right.at) {
      return left.at - right.at;
    }
    const rank = commandRank(left) - commandRank(right);
    if (rank !== 0) {
      return rank;
    }
    return keyOrder(commandKey(left), commandKey(right));
  });
  let state = openGame(options);
  for (const command of ordered) {
    // Деньги за уже выполненные заказы приходят до решения, которое тратит:
    // иначе запуск отказывал бы при деньгах, которые уже заработаны.
    state = collectPayments(state, command.at);
    state = chargeOverhead(state, Math.floor(command.at / SHIFT_MINUTES));
    state = applyCommand(state, command);
  }
  return state;
}

function resourceOf(machine: OwnedMachine): Resource {
  const type = machineTypeById(machine.typeId);
  return {
    id: machine.id,
    areaId: machine.areaId,
    machineClass: machine.machineClass,
    typeId: type.id,
    typeName: type.name,
    speed: type.speed,
    chargePieces: type.chargePieces,
  };
}


// Кеш прогона цеха: ключ — отпечаток запущенных заказов + минута.
// Без него collectPayments и warehouseAt переигрывают цех от нуля на каждый
// запрос кабинета, и цена растёт с числом заказов.
const driveCache = new Map<string, ReturnType<typeof drive>>();

function driveKey(state: GameState, until: number): string {
  const launched = state.orders
    .filter((order) => order.launchedAt !== null)
    .map((order) => `${order.id}:${order.launchedAt}`)
    .join('|');
  // Seed в ключе: у игроков матча цех крутится от разных seed, и без него
  // один игрок получил бы прогон другого при тех же запусках.
  return `${state.seed}|${launched}@${until}`;
}

function driveCached(
  state: GameState,
  horizonShifts: number,
  stopAt?: number,
): ReturnType<typeof drive> {
  const key = driveKey(state, stopAt ?? horizonShifts * SHIFT_MINUTES);
  const hit = driveCache.get(key);
  if (hit !== undefined) {
    return hit;
  }
  const result = drive(state, horizonShifts, stopAt);
  // Ограничиваем размер: старые ключи не нужны после сдвига минуты.
  if (driveCache.size > 512) {
    const first = driveCache.keys().next().value;
    if (first !== undefined) driveCache.delete(first);
  }
  driveCache.set(key, result);
  return result;
}

function drive(
  state: GameState,
  horizonShifts: number,
  stopAt?: number,
  onShift?: (shift: number, shop: PlantState) => void,
): {
  shop: PlantState;
  completions: readonly ShopCompletion[];
  starts: readonly ShopStart[];
  shipments: readonly ShopShipment[];
  pickups: readonly ShopPickup[];
} {
  let shop = createShopFrom(state.fleet);
  for (const machine of state.owned) {
    if (machine.availableFrom === 0) {
      shop = { ...shop, resources: [...shop.resources, resourceOf(machine)] };
    }
  }
  const dueByBatch = new Map<string, number | null>();
  const launches: ScheduledLaunch[] = [];
  for (const order of state.orders) {
    const launchedAt = order.launchedAt;
    if (launchedAt === null) {
      continue;
    }
    order.lines.forEach((line, index) => {
      const id = gameBatchId(order.id, index);
      dueByBatch.set(id, order.due);
      const batch = {
        id,
        orderId: order.id,
        typeId: line.typeId,
        qty: pieces(line.pieces),
        materialReady: true,
        designDocReady: true,
      };
      if (launchedAt === 0) {
        shop = launchBatch(shop, batch, state.partTypes);
      } else {
        launches.push({ at: launchedAt, due: order.due, batch });
      }
    });
  }
  const arrivals: ScheduledArrival[] = state.owned
    .filter((machine) => machine.availableFrom > 0)
    .map((machine) => ({ at: machine.availableFrom, resource: resourceOf(machine) }));
  const run = runShop({
    shop,
    dueByBatch,
    seed: state.seed,
    rng: createRng(state.seed),
    controlRng: createRng(state.seed),
    controlEnabled: false,
    horizonShifts,
    partTypes: state.partTypes,
    // Склад игры конечен, и заказчик приезжает не сразу: собранный заказ
    // стоит на складе заданное время. Стенд ничего из этого не передаёт.
    warehouseCapacity: CONTRACT_STAND.warehouseCapacity,
    shipOnCompletion: true,
    pickupDelay: CONTRACT_STAND.pickupDelayMinutes,
    ...(stopAt === undefined ? {} : { stopAt }),
    ...(onShift === undefined ? {} : { onShift }),
    ...(launches.length === 0 ? {} : { launches }),
    ...(arrivals.length === 0 ? {} : { arrivals }),
  });
  return { shop: run.shop, completions: run.completions, starts: run.starts, shipments: run.shipments, pickups: run.pickups };
}

export function shopAt(state: GameState, minute: number): PlantState {
  if (!Number.isInteger(minute) || minute < 0) {
    throw new Error('Срез цеха игры снимается на целой минуте от нуля.');
  }
  const horizonEnd = state.horizonShifts * SHIFT_MINUTES;
  if (minute > horizonEnd) {
    throw new Error('Срез цеха игры вне горизонта.');
  }
  // Прогон останавливается на минуте: события после неё не случаются вовсе.
  // Фильтрация готового прогона показывала бы будущее — закрытые операции,
  // которых к этой минуте ещё не было.
  const shifts = Math.max(1, Math.ceil(minute / SHIFT_MINUTES));
  const shop = drive(state, shifts, minute).shop;
  // Станки, купленные позже среза, в срез не входят: ресурс своей даты не
  // хранит, она есть только у владения.
  const absent = new Set(
    state.owned.filter((machine) => machine.availableFrom > minute).map((machine) => machine.id),
  );
  if (absent.size === 0) {
    return shop;
  }
  return { ...shop, resources: shop.resources.filter((resource) => !absent.has(resource.id)) };
}

/**
 * Момент, когда заказ забрал заказчик. Деньги приходят именно тогда: пока
 * заказ лежит на складе, он ещё не продан, а склад занят.
 */
function pickedUpAtOf(order: GameOrder, shipments: readonly ShopShipment[]): number | null {
  const batches = new Set(order.lines.map((_, index) => gameBatchId(order.id, index)));
  let at: number | null = null;
  for (const row of shipments) {
    if (!batches.has(row.batchId)) {
      continue;
    }
    if (at === null || row.at > at) {
      at = row.at;
    }
  }
  return at;
}

function replaceOrder(state: GameState, order: GameOrder): GameState {
  return {
    ...state,
    orders: state.orders.map((item) => (item.id === order.id ? order : item)),
  };
}

export function settle(state: GameState): GameState {
  const horizonEnd = state.horizonShifts * SHIFT_MINUTES;
  const driven = drive(state, state.horizonShifts);
  let next = state;
  const orders = [...state.orders].sort((left, right) => (left.id < right.id ? -1 : left.id > right.id ? 1 : 0));
  for (const order of orders) {
    if (order.phase !== 'taken' && order.phase !== 'launched') {
      continue;
    }
    const finishedAt = pickedUpAtOf(order, driven.shipments);
    if (finishedAt !== null && finishedAt <= order.due) {
      next = postPay(next, order.payment, finishedAt, order.id);
      next = replaceOrder(next, { ...order, phase: 'paid', paid: order.payment, finishedAt, penalty: 0 });
      continue;
    }
    if (finishedAt !== null) {
      const penalty = penaltyOf(order.payment);
      next = postPay(next, order.payment, finishedAt, order.id);
      next = postSpend(next, penalty, 'penalty', finishedAt, order.id);
      next = replaceOrder(next, { ...order, phase: 'penalized', paid: order.payment, penalty, finishedAt });
      continue;
    }
    if (order.due <= horizonEnd) {
      const penalty = penaltyOf(order.payment);
      const at = order.due;
      next = postSpend(next, penalty, 'penalty', at, order.id);
      next = replaceOrder(next, { ...order, phase: 'missed', penalty, paid: 0, finishedAt: null });
    }
  }
  return next;
}

/**
 * Записи системы для кадра партии игры.
 *
 * Метрики кадра считаются не из пустого набора: `emptyRecords()` давал нули во
 * всех блоках и `coverage: 0`, а внешний экран читает `value` и показывает нули
 * как факт — «заказов нет», «перегрузки нет» при живой партии. Норм у партии
 * игры нет (маршрут живёт в типе детали), поэтому `ordersWithoutNorm` честно
 * считает такие заказы, а `remainderNormHours` остаётся нулём.
 */
function gameRecords(state: GameState, shop: PlantState, boundary: number): SystemRecords {
  const orders: OrderRecord[] = state.orders.map((order) => ({
    id: order.id,
    status: order.phase === 'paid' || order.phase === 'penalized' ? 'archive' : 'in-production',
    stage: 'in-production',
    contractDue: order.due as SimInstant,
  }));
  // Нагрузка участка в единицах его шага маршрута: ёмкость — сколько станков,
  // план — сколько единиц занято, очередь — сколько ждёт. Единиц «штуки» в
  // контракте нет (`UNIT_KINDS`), поэтому берётся единица шага маршрута — та же,
  // что стенд читает из очереди.
  const kindOfStep = (areaId: string): UnitKind => {
    for (const type of state.partTypes) {
      const step = type.route.find((item) => item.areaId === areaId);
      if (step?.effort != null) {
        return step.effort.kind;
      }
    }
    return 'norm-hour';
  };
  const areaIds = [...new Set(shop.resources.map((resource) => resource.areaId))];
  const areaLoads: AreaLoadRecord[] = areaIds.map((areaId) => {
    const kind = kindOfStep(areaId);
    // Явный перебор: `quantity` с широким `UnitKind` не сужается до `AnyQuantity`,
    // а инвариант единицы держится именно на конкретном виде.
    const count = (amount: number): AnyQuantity => {
      switch (kind) {
        case 'machine-hour':
          return quantity('machine-hour', amount);
        case 'person-hour':
          return quantity('person-hour', amount);
        case 'charge-day':
          return quantity('charge-day', amount);
        case 'furnace-hour':
          return quantity('furnace-hour', amount);
        case 'norm-hour':
          return quantity('norm-hour', amount);
      }
    };
    const machines = shop.resources.filter((resource) => resource.areaId === areaId);
    // Очередь считается по истории детали на границе смены, а не по её
    // текущему состоянию: `shop.parts` — положение ПОСЛЕ всего прогона, и
    // фильтр по нему давал ноль, хотя в кадре три детали ждали на участке.
    // Правило то же, что у кадра: берём последнее событие до границы.
    const queueParts = shop.parts.filter((part) => {
      const seen = part.history.filter((event) => event.at <= boundary);
      const last = seen[seen.length - 1];
      if (last === undefined) {
        return false;
      }
      return (last.areaId ?? part.areaId) === areaId && last.type === 'ready';
    });
    const busy = new Set(
      shop.operations
        .filter((operation) => operation.status === 'running' && operation.areaId === areaId)
        .map((operation) => operation.resourceId),
    ).size;
    return {
      areaId,
      areaName: shop.areas.find((area) => area.id === areaId)?.id ?? areaId,
      capacity: count(machines.length),
      plan: count(busy),
      queue: count(queueParts.length),
    };
  });
  // Плановая дата — срок, обещанный при взятии заказа. Без неё `scheduleRisk`
  // не может оценить ни один заказ и отдаёт `overdue 0 / onTime 0`: экран
  // читает это как «риска нет», хотя заказ может быть уже просрочен.
  const planDates: PlanDateRecord[] = state.orders
    .filter((order) => order.launchedAt !== null)
    .map((order) => ({
      orderId: order.id,
      versionId: `game-${order.id}`,
      createdAt: order.takenAt as SimInstant,
      calculatedDue: order.due as SimInstant,
    }));
  return { orders, norms: [], facts: [], areaLoads, planDates, cards: [] };
}

/**
 * След игрового цеха. Только запущенные заказы и парк игры.
 * `runStand` не вызывается: каталог стенда в кадр не входит.
 */
/**
 * След на запрошенную смену: те же деньги, что видит кабинет на той же минуте.
 *
 * Зачем отдельная функция: `gameTrace` строит след из состояния, полученного
 * `replay`, а накладные и оплаты по времени начисляет `officeAt` уже после.
 * Из-за этого лента расходилась с кассой — в кабинете 12 000, в следе 15 000
 * и ни одной записи о накладных за две смены. Здесь порядок тот же, что в
 * `officeAt`: replay → оплаты до минуты → накладные за пройденные смены.
 */
export function traceAt(state: GameState, shift: number, level: LevelName, overlay: OverlayName): Trace {
  const until = shift * SHIFT_MINUTES;
  const paid = collectPayments(state, until);
  return gameTrace(chargeOverhead(paid, shift), level, overlay);
}

/**
 * Уровни цеха на заданную минуту.
 *
 * Нужны кадрам записи: `gameTrace` прогоняет партию целиком и получает
 * состояние уже после всех улучшений, поэтому уровни из него годятся только
 * для последнего кадра. Здесь уровень восстанавливается из журнала решений —
 * каждая запись несёт минуту и предмет, а начальный уровень всегда первый.
 *
 * Это не второй расчёт правил модели: журнал — исходные данные, из которых
 * состояние и выведено. Правила улучшения (что растёт, на сколько, какая цена)
 * остаются в `upgradeArea`/`upgradeOffice`: здесь каждое решение поднимает
 * ровно один уровень на единицу, как и в модели.
 */
function levelsAtMinute(
  state: GameState,
  minute: number,
): { readonly areas: Readonly<Record<string, number>>; readonly office: number } {
  const areas: Record<string, number> = {};
  for (const areaId of Object.keys(state.areaLevels)) {
    areas[areaId] = 1;
  }
  let office = 1;
  // Журнал пишется по возрастанию минуты: останавливаемся на первой записи,
  // которая случилась позже кадра.
  for (const record of state.journal) {
    if (record.at > minute) break;
    if (record.kind === 'upgrade-area') {
      areas[record.subject] = (areas[record.subject] ?? 1) + 1;
    } else if (record.kind === 'upgrade-office') {
      office += 1;
    }
  }
  return { areas, office };
}

export function gameTrace(state: GameState, level: LevelName, overlay: OverlayName): Trace {
  // Кадры смен собираются из одного прогона: цех останавливается на каждой
  // границе и отдаёт снимок. Раньше на каждую смену прогонялся весь цех
  // заново, и след дорожал квадратично — на 500 сменах это 388 мс.
  const frames: TraceFrameSource[] = [];
  const driven = drive(state, state.horizonShifts, undefined, (shift, slice) => {
    // Записи партии: раньше здесь стоял `emptyRecords()`, и метрики кадра
    // выходили нулями с `coverage: 0`. Внешний экран читает `value` и рисует
    // нули как факт — «заказов нет», «перегрузки нет», хотя партия в цехе.
    // Заполняем тем, что у партии действительно есть: заказы, их срок и этап.
    const records = gameRecords(state, slice, shift * SHIFT_MINUTES);
    // `coverage` требует ожидаемое > 0: в начале партии записей ещё нет, и
    // ноль валит прогон. Максимум единицы оставляет покрытие честным — при
    // пустом наборе оно 0, а не «всё покрыто».
    const level = {
      orders: Math.max(1, records.orders.length),
      areas: Math.max(1, records.areaLoads.length),
      shiftFacts: 1,
    };
    frames.push({
      shift,
      metrics: fourMetrics(records, level, shiftWindow(shift, state.horizonShifts)),
      batches: slice.batches,
      operations: slice.operations,
      parts: slice.parts,
      resources: slice.resources,
      // Снимок уже остановлен на границе смены — фильтр по минуте не нужен,
      // но пустой список нужен явно: без него фильтр в кадре не применится.
      completions: [],
      // Уровни берутся из состояния партии на минуту кадра, а не из конечного
      // состояния. `gameTrace` прогоняет партию целиком и получает состояние
      // уже после всех улучшений — первая версия так и делала, и все 62 кадра
      // показывали Финальный уровень: рост было видно только в последнем.
      //
      // Восстанавливаем из команд: `upgrade-area`/`upgrade-office` несут минуту
      // решения, а начальный уровень всегда первый. Это не второй расчёт
      // правил — команды и есть исходные данные, из которых состояние выведено.
      //
      // Без прогрессии уровней в партии нет вовсе (`areaLevels` пуст), и тогда
      // поля в кадре тоже нет. Пустой объект `areas: {}` экран прочёл бы как
      // «уровни есть, но ни у одного участка» — это другая величина, чем
      // «уровни не ведутся».
      ...(Object.keys(state.areaLevels).length === 0
        ? {}
        : { levels: levelsAtMinute(state, shift * SHIFT_MINUTES) }),
    });
  });
  const launched = state.orders.filter((order) => order.launchedAt !== null);
  return buildTrace({
    seed: state.seed,
    level,
    overlay,
    horizonShifts: state.horizonShifts,
    playedShifts: state.horizonShifts,
    orders: launched.map((order) => ({
      id: order.id,
      arrivesAt: order.launchedAt ?? 0,
      contractDue: order.due,
      batchIds: order.lines.map((_, index) => gameBatchId(order.id, index)),
    })),
    batches: driven.shop.batches,
    operations: driven.shop.operations,
    parts: driven.shop.parts,
    starts: driven.starts,
    completions: driven.completions,
    // Воздействия руководителя: журнал игры без денежных следствий.
    decisions: state.journal
      .filter(isImpact)
      .map((row) => ({
        type: 'game-decision' as const,
        kind: row.kind,
        subject: row.subject,
        action: row.action,
        appliedAt: row.at as number,
      })),
    frames,
    finance: buildFinance(state.account),
  });
}

/** Движение цеха без денег. След строится только из этого. */
export function shopMovement(state: GameState): {
  readonly completions: readonly ShopCompletion[];
  readonly resourceIds: readonly string[];
} {
  const driven = drive(state, state.horizonShifts);
  return {
    completions: driven.completions,
    resourceIds: driven.shop.resources.map((resource) => resource.id),
  };
}

function phaseLabel(phase: OrderPhase): string {
  switch (phase) {
    case 'taken':
      return 'готова к запуску';
    case 'launched':
      return 'в производстве';
    case 'paid':
      return 'выполнена';
    case 'penalized':
    case 'missed':
      return 'сорвана';
    default: {
      const unknown: never = phase;
      return unknown;
    }
  }
}

/**
 * Загрузка участков на минуту: по фактическому среху цеха, а не по плану партии.
 *
 * Раньше считался план на весь заказ — сумма норм по маршруту, делённая на
 * смену. Величина не зависела от минуты вовсе: замер давал `load: 0.25` на
 * минутах 0, 200, 1440 и 2880 подряд, и даже после того, как заказ был оплачен
 * и цех освободился. Экран показывал это как факт (`coverage: 1`), то есть
 * руководитель видел «Токарная загружена на 25 %» и на пустом цехе, и на
 * занятом.
 *
 * Теперь берётся срез цеха на минуту (`shopAt`) и считаются операции, которые
 * действительно идут: занятые единицы к их числу на участке. Участок без работы
 * отдаёт ноль с `coverage: 1` — это честный ноль, а не «не считали»;
 * `coverage: 0` остаётся только у партии, в которой ничего не запускали.
 */
function areaRows(state: GameState, minute: number): OfficeArea[] {
  const launched = state.orders.filter((order) => order.launchedAt !== null);
  const shop = launched.length === 0 ? null : shopAt(state, minute);
  const rows: OfficeArea[] = [];
  for (const area of AREAS) {
    if (area.role.role !== 'processing') {
      continue;
    }
    // Уровень берём из партии: при выключенной прогрессии его нет, и экран
    // получает первый — иначе пришлось бы заводить на экране второе правило.
    const areaLevel = state.areaLevels[area.areaId] ?? 1;
    const upgradePrice = state.overheadOn ? areaUpgradePrice(area.areaId, areaLevel) : null;
    if (shop === null) {
      rows.push({ areaId: area.areaId, areaName: area.areaName, load: 0, coverage: 0, level: areaLevel, upgradePrice });
      continue;
    }
    const units = shop.resources.filter((resource) => resource.areaId === area.areaId);
    // Занятая единица — та, на которой сейчас идёт операция. Печь держит садку
    // целиком: у неё одна единица и одна садка, поэтому она либо занята, либо нет.
    const busy = units.filter((resource) =>
      shop.operations.some(
        (operation) => operation.resourceId === resource.id && operation.status === 'running',
      ),
    ).length;
    rows.push({
      areaId: area.areaId,
      areaName: area.areaName,
      load: units.length === 0 ? 0 : busy / units.length,
      coverage: 1,
      level: areaLevel,
      upgradePrice,
    });
  }
  return rows;
}

function outcomeOf(state: GameState): OfficeOutcome {
  const sum = (reason: SpendReason): number => state.account.lines
    .filter((line) => line.reason === reason)
    .reduce((total, line) => total + -line.amount, 0);
  const onTime = state.orders.filter((order) => order.phase === 'paid').length;
  const missed = state.orders.filter((order) => order.phase === 'penalized' || order.phase === 'missed').length;
  return {
    balance: state.account.balance,
    profit: state.account.balance - state.account.opening,
    onTime,
    missed,
    material: sum('material'),
    machineCost: sum('purchase'),
    penalties: sum('penalty'),
  };
}

/** Поля исхода, которые хранит запись партии. Считается один раз при сборке записи. */
export function outcomeSnapshot(state: GameState): {
  readonly balance: number;
  readonly onTime: number;
  readonly missed: number;
  readonly penalties: number;
} {
  const outcome = outcomeOf(state);
  return {
    balance: outcome.balance,
    onTime: outcome.onTime,
    missed: outcome.missed,
    penalties: outcome.penalties,
  };
}

/** Типы, которые станок участка открывает: маршрут проходит участок и это не персонал. */
export function typesOpenedBy(areaId: string, types: readonly PartType[] = PART_TYPES): readonly string[] {
  return types
    .filter((type) => type.route.some((step) => (
      step.areaId === areaId && step.machineClass !== null && step.machineClass !== 'personnel'
    )))
    .map((type) => type.id);
}

function blockedAreaName(
  lines: readonly OfferLine[],
  machines: readonly GateMachine[],
  at: number,
  types: readonly PartType[] = PART_TYPES,
): string | null {
  const text = launchBlock(lines, machines, at, types);
  if (text === null) {
    return null;
  }
  const match = /«([^»]+)»/.exec(text);
  return match?.[1] ?? null;
}

/**
 * Следующая порция входящих. Номера идут дальше уже известных, состав — из
 * набора рынка: бесконечная партия не должна менять баланс наугад.
 */
export function nextPortion(state: GameState, taken: ReadonlySet<string>): readonly GameOffer[] {
  const known = [...state.offers.map((offer) => offer.id), ...taken];
  let top = 0;
  for (const id of known) {
    const match = /^offer-(\d+)$/.exec(id);
    if (match !== null && match[1] !== undefined) {
      top = Math.max(top, Number(match[1]));
    }
  }
  return GAME_OFFERS.map((offer, index) => ({ ...offer, id: `offer-${top + index + 1}` }));
}

export function officeOf(
  state: GameState,
  shift: number,
  finished: boolean,
  minute: number = shift * SHIFT_MINUTES,
): OfficeBody {
  // Минута клиента, а не граница смены. Раньше здесь стояло
  // `shift * SHIFT_MINUTES`, и всё, что считается по времени, показывало
  // состояние на начало смены: загрузка участков не двигалась внутри смены, а
  // лоты рынка отбирались по чужой минуте.
  const moment = minute;
  const machines = gateMachines(state);
  const offers: OfficeOffer[] = state.market
    ? visibleMarketLots(state, minute).map((lot) => ({
        id: lot.id,
        templateId: lot.templateId,
        complexity: lot.complexity,
        lines: lot.lines,
        term: lot.term,
        shifts: lot.shifts,
        payment: lot.payment,
        material: lot.material,
        publishedAt: lot.publishedAt,
        expiresAt: lot.expiresAt,
        blockedArea: blockedAreaName(lot.lines, machines, minute, state.partTypes),
        terms: [
          {
            kind: lot.term,
            label: TERM_LABEL[lot.term],
            shifts: lot.shifts,
            payment: lot.payment,
            profit: lot.payment - lot.material,
            risky: lot.risky,
          },
        ],
      }))
    : visibleOffers(state).map((offer) => {
        const calculated = manufacturingShifts(offer.lines, state.partTypes);
        const base = basePayment(offer.lines, state.catalog);
        const material = materialCost(offer.lines, state.catalog);
        const terms = (['short', 'mid', 'long'] as const).map((kind) => {
          const shifts = termLength(calculated, kind);
          const payment = paymentOf(base, kind);
          return {
            kind,
            label: TERM_LABEL[kind],
            shifts,
            payment,
            profit: payment - material,
            risky: isRisky(shifts, calculated),
          };
        });
        return {
          id: offer.id,
          lines: offer.lines,
          material,
          blockedArea: blockedAreaName(offer.lines, machines, moment, state.partTypes),
          terms,
        };
      });
  const purchases: OfficePurchase[] = SALE.map((sale) => {
    const area = areaById(sale.areaId);
    const type = machineTypeById(sale.typeId);
    const machineClass = classOfType(sale.typeId);
    return {
      areaId: sale.areaId,
      areaName: area.areaName,
      typeId: sale.typeId,
      typeName: type.name,
      machineClass,
      price: machinePriceOf(machineClass),
      opens: typesOpenedBy(sale.areaId, state.partTypes),
    };
  });
  return {
    layer: 'office',
    shift,
    minute,
    // Склад заполняет officeAt: у него есть минута. Здесь — пустой, чтобы
    // прямой вызов officeOf не требовал прогона цеха.
    warehouse: { capacity: CONTRACT_STAND.warehouseCapacity, stored: 0, filled: 0, orders: [] },
    money: {
      balance: state.account.balance,
      income: state.account.income,
      expense: state.account.expense,
    },
    offers,
    purchases,
    orders: state.orders.map((order) => ({
      id: order.id,
      phase: order.phase,
      phaseLabel: phaseLabel(order.phase),
      term: order.term,
      termLabel: TERM_LABEL[order.term],
      risky: order.risky,
      payment: order.payment,
      due: order.due,
      // Оплачено показывается по фактическому зачислению: у оплаченного
      // заказа это вся сумма, у остальных — ноль.
      paid: order.paid,
      result: order.paid - order.materialSpent - order.penalty,
      material: materialCost(order.lines, state.catalog),
      // Запуск закрыт по причине, которую знает сам запуск: та же проверка,
      // чтобы экран не заводил второе правило и не разошёлся с ним.
      launchBlocked: order.phase === 'taken' ? launchRefusal(state, order, moment) : null,
      lines: order.lines.map((line) => ({ typeId: line.typeId, pieces: line.pieces })),
    })),
    areas: areaRows(state, moment),
    // Кабинет и накладные отдаются наружу тем же телом: без долга игрок не
    // понимает, почему очередная оплата пришла не полностью.
    officeLevel: state.officeLevel,
    officeUpgradePrice: state.overheadOn ? officeUpgradePrice(state.officeLevel) : null,
    overheadOn: state.overheadOn,
    overheadDebt: state.overheadDebt,
    outcome: finished ? outcomeOf(state) : null,
    journal: state.journal.map((row) => ({
      at: row.at,
      action: row.action,
      consequence: row.consequence,
    })),
  };
}

/**
 * Склад готовой продукции на минуте: что уже лежит и когда приедет заказчик.
 * Считается тем же прогоном, что и срез цеха, поэтому экран и деньги видят
 * одно состояние.
 */
function warehouseAt(state: GameState, minute: number): OfficeWarehouse {
  const capacity = CONTRACT_STAND.warehouseCapacity;
  const launched = state.orders.filter((order) => order.launchedAt !== null);
  if (launched.length === 0) {
    return { capacity, stored: 0, filled: 0, orders: [] };
  }
  const driven = driveCached(state, Math.max(1, Math.ceil(minute / SHIFT_MINUTES)), minute);
  // Что лежит на складе на эту минуту: собрано, но ещё не забрано.
  const batchesOf = new Map<string, readonly string[]>();
  for (const order of launched) {
    batchesOf.set(order.id, order.lines.map((_, index) => gameBatchId(order.id, index)));
  }
  const stored = driven.shop.parts.filter((part) => part.status === 'stock').length;
  const rows: OfficeWarehouseOrder[] = [];
  const seen = new Set<string>();
  for (const pickup of driven.pickups) {
    if (pickup.pickupAt <= minute) {
      continue;
    }
    const orderId = launched.find((order) => batchesOf.get(order.id)?.includes(pickup.batchId))?.id;
    if (orderId === undefined || seen.has(orderId)) {
      continue;
    }
    seen.add(orderId);
    const pieces = launched
      .find((order) => order.id === orderId)
      ?.lines.reduce((sum, line) => sum + line.pieces, 0) ?? 0;
    const order = launched.find((item) => item.id === orderId);
    rows.push({
      orderId,
      stockedAt: pickup.stockedAt,
      pickupAt: pickup.pickupAt,
      waiting: Math.max(0, pickup.pickupAt - minute),
      pieces,
      payment: order?.payment ?? 0,
    });
  }
  return {
    capacity,
    stored,
    filled: Math.min(1, stored / capacity),
    orders: rows,
  };
}


/**
 * Кабинет из уже посчитанного состояния.
 * Не вызывает replay: оплаты и накладные до запрошенной минуты
 * начисляются поверх переданного состояния.
 */
/**
 * Дополнить кабинет полями ритма витрины.
 *
 * Пустая витрина сложного ритма обязана называть минуту следующей волны: иначе
 * засуха читается как поломка. В простом ритме пустой витрины не бывает, и поле
 * остаётся `null` — обещать «волну» там нечего.
 */
function withRhythm(body: OfficeBody, state: GameState, minute: number): OfficeBody {
  const empty = body.offers.length === 0;
  const nextWave = empty && state.market
    ? nextWaveMinute({
        seed: state.seed,
        types: state.partTypes,
        catalog: state.catalog,
        rhythm: state.marketRhythm,
        minute,
        openingBalance: state.account.opening,
      })
    : null;
  return {
    ...body,
    marketRhythm: state.marketRhythm,
    nextWaveMinute: nextWave,
  };
}

export function officeFromState(
  state: GameState,
  input: {
    readonly horizonShifts: number;
    readonly shift: number;
    readonly minute?: number;
    readonly settled?: boolean;
    // Поля ниже уже в состоянии; принимаются для совместимости вызовов.
    readonly partTypes?: readonly PartType[];
    readonly seed?: number;
    readonly market?: boolean;
    readonly marketRhythm?: MarketRhythm;
    readonly progression?: boolean;
  },
): OfficeBody {
  const until = input.minute ?? input.shift * SHIFT_MINUTES;
  let next = collectPayments(state, until);
  next = chargeOverhead(next, Math.floor(until / SHIFT_MINUTES));
  const shift = input.minute === undefined
    ? input.shift
    : Math.min(Math.floor(until / SHIFT_MINUTES), Math.max(0, input.horizonShifts - 1));
  const warehouse = warehouseAt(next, until);
  return {
    ...withRhythm(officeOf(next, shift, input.settled === true, until), next, until),
    warehouse,
  };
}

export function officeAt(
  commands: readonly GameCommand[],
  input: {
    readonly seed: number;
    readonly horizonShifts: number;
    readonly shift: number;
    /** Минута клиента. Без неё кабинет смотрит на границу смены, как раньше. */
    readonly minute?: number;
    /** Считать итог горизонта. По умолчанию нет: партия продолжается. */
    readonly settled?: boolean;
    /** Каталог типов партии. Не передан — константа стенда. */
    readonly partTypes?: readonly PartType[];
    /** Режим «Рынок заказов». */
    readonly market?: boolean;
    /** Ритм витрины рынка. Не передан — `steady`. */
    readonly marketRhythm?: MarketRhythm;
    /** Прогрессия уровней: уровни, накладные, цена от уровня кабинета. */
    readonly progression?: boolean;
  },
): OfficeBody {
  const until = input.minute ?? input.shift * SHIFT_MINUTES;
  const visible = commands.filter((command) => command.at <= until);
  // Экран считает по тому же состоянию, что и команды: оплаты, пришедшие до
  // этой минуты, уже на счёте.
  let state = collectPayments(
    replay(visible, {
      seed: input.seed,
      horizonShifts: input.horizonShifts,
      ...(input.partTypes === undefined ? {} : { partTypes: input.partTypes }),
      ...(input.market === undefined ? {} : { market: input.market }),
      ...(input.marketRhythm === undefined ? {} : { marketRhythm: input.marketRhythm }),
      ...(input.progression === undefined ? {} : { progression: input.progression }),
    }),
    until,
  );
  // Накладные за смены, граница которых пройдена к запрошенной минуте. Раньше
  // они списывались только внутри replay, то есть лишь при наличии команды
  // после границы: партия без действий не платила накладные, а стоило игроку
  // что-то сделать — касса проседала на все прошедшие смены разом.
  state = chargeOverhead(state, Math.floor(until / SHIFT_MINUTES));
  let warehouse: OfficeWarehouse = { capacity: CONTRACT_STAND.warehouseCapacity, stored: 0, filled: 0, orders: [] };
  const shift = input.minute === undefined
    ? input.shift
    : Math.min(Math.floor(until / SHIFT_MINUTES), Math.max(0, input.horizonShifts - 1));
  warehouse = warehouseAt(state, until);
  // Итог не наступает сам: партия идёт, пока играет руководитель. Раньше на
  // последней смене вызывался settle, и он гасил только что взятые заказы
  // штрафом — «взял, а запустить нельзя».
  return {
    ...withRhythm(officeOf(state, shift, input.settled === true, until), state, until),
    warehouse,
  };
}

export function orderResult(order: GameOrder): number {
  return order.paid - order.materialSpent - order.penalty;
}

export { priceOf };
