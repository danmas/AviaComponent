/**
 * Детерминированный генератор «Рынка заказов» (sim-order-market).
 *
 * Живёт в слое Системы и не импортирует `plant/`: каталог типов и маршрутов
 * приходит параметром. Использует отдельный поток PRNG (`seed ^ SALT`), чтобы
 * генерация лотов никогда не сдвигала случайность цеха и контроля брака.
 *
 * Последовательность лотов — чистая функция от `(seed, types, untilMinute)`.
 * Поэтому переигровка (`rewind`) восстанавливает витрину на любую минуту точно.
 */
import { createRng, type Rng } from '../contract/rng.ts';
import { SHIFT_MINUTES } from '../contract/time.ts';
import {
  basePayment,
  isRisky,
  materialCost,
  paymentOf,
  priceCatalogOf,
  priceOf,
  termLength,
  type OfferLine,
  type PricePosition,
  type PriceRoute,
  type PriceRouteStep,
  type TermKind,
} from './market.ts';

export type PartComplexity = 'simple' | 'medium' | 'complex';

/** Отдельная соль PRNG рынка: изолирована от цеха и контроля. */
export const MARKET_RNG_SALT = 0x51a7c3e9;

/** Сколько лотов на стартовой витрине в минуту 0. */
export const INITIAL_MARKET_SIZE = 6;

/** Вместимость садки печи по умолчанию (синхронна с PLANT_STAND.furnaceChargePieces). */
export const DEFAULT_FURNACE_CHARGE_PIECES = 8;

export interface OrderTemplate {
  readonly id: string;
  readonly complexity: PartComplexity;
  /** Обязательные уровни сложности позиций в заказе. */
  readonly primarySlots: readonly PartComplexity[];
  /** Необязательная вторая позиция (добавляется с вероятностью 50%). */
  readonly optionalSlot: PartComplexity | null;
  readonly minPieces: number;
  readonly maxPieces: number;
  readonly term: TermKind;
  readonly weight: number;
  /** Сколько смен лот висит на витрине до истечения. */
  readonly ttlShifts: number;
}

/**
 * Шаблоны заказов, откалиброванные под текущую экономику (2–40 деталей).
 * Сумма весов = 100: простые 57%, средние 30%, сложные 13%.
 */
export const ORDER_TEMPLATES: readonly OrderTemplate[] = [
  {
    id: 'simple-small',
    complexity: 'simple',
    primarySlots: ['simple'],
    optionalSlot: null,
    minPieces: 2,
    maxPieces: 6,
    term: 'mid',
    weight: 30,
    ttlShifts: 3,
  },
  {
    id: 'simple-urgent',
    complexity: 'simple',
    primarySlots: ['simple'],
    optionalSlot: null,
    minPieces: 2,
    maxPieces: 4,
    term: 'short',
    weight: 15,
    ttlShifts: 2,
  },
  {
    id: 'simple-bulk',
    complexity: 'simple',
    primarySlots: ['simple'],
    optionalSlot: 'simple',
    minPieces: 12,
    maxPieces: 28,
    term: 'mid',
    weight: 12,
    ttlShifts: 3,
  },
  {
    id: 'medium-small',
    complexity: 'medium',
    primarySlots: ['medium'],
    optionalSlot: null,
    minPieces: 4,
    maxPieces: 8,
    term: 'mid',
    weight: 18,
    ttlShifts: 3,
  },
  {
    id: 'medium-mix',
    complexity: 'medium',
    primarySlots: ['simple', 'medium'],
    optionalSlot: null,
    minPieces: 8,
    maxPieces: 16,
    term: 'mid',
    weight: 12,
    ttlShifts: 3,
  },
  {
    id: 'complex-small',
    complexity: 'complex',
    primarySlots: ['complex'],
    optionalSlot: null,
    minPieces: 4,
    maxPieces: 8,
    term: 'long',
    weight: 8,
    ttlShifts: 4,
  },
  {
    id: 'complex-bulk',
    complexity: 'complex',
    primarySlots: ['complex'],
    optionalSlot: 'medium',
    minPieces: 20,
    maxPieces: 40,
    term: 'long',
    weight: 5,
    ttlShifts: 4,
  },
];

export interface MarketLot {
  readonly id: string;
  readonly templateId: string;
  readonly complexity: PartComplexity;
  readonly lines: readonly OfferLine[];
  readonly term: TermKind;
  readonly shifts: number;
  readonly risky: boolean;
  readonly payment: number;
  readonly material: number;
  readonly publishedAt: number;
  readonly expiresAt: number;
  /** Идентификатор директора, забравшего лот (задел под конкуренцию). null — свободен. */
  readonly claimedBy: string | null;
  readonly claimedAt: number | null;
}

/**
 * Ритм появления лотов на витрине рынка.
 *
 * - `steady` — «заказы всегда есть»: пол из `STEADY_FLOOR` лотов и капля
 *   по одному лоту в начале каждой смены.
 * - `uneven` — «то густо, то пусто»: волна лотов, затем засуха, во время
 *   которой витрина пуста даже без взятий.
 */
export type MarketRhythm = 'steady' | 'uneven';

/**
 * Пол простого ритма: сколько свободных лотов обязано быть на витрине.
 *
 * Три, а не два: при двух директор, методично забирающий всё, видел бы
 * ровно два лота и не чувствовал выбора.
 */
export const STEADY_FLOOR = 3;

/** Размер волны сложного ритма: первая фаза партии и все последующие. */
export const UNEVEN_FIRST_WAVE = { min: 8, max: 10 } as const;
export const UNEVEN_WAVE = { min: 6, max: 8 } as const;

/** Длина засухи сложного ритма в сменах. */
export const UNEVEN_DROUGHT = { min: 3, max: 5 } as const;

/**
 * Ритм по умолчанию. Простой режим — обычная партия; сложный включается явно.
 * Клиент, не приславший поле, получает `steady`, а не прежнее расписание 1–2.
 */
export const DEFAULT_MARKET_RHYTHM: MarketRhythm = 'steady';

/**
 * Объём витрины (sim-match-tender).
 *
 * - `single` — одиночная партия, прежние числа. Не передан — тоже `single`.
 * - `match` — матч трёх игроков: лотов больше, но не вдвое.
 */
export type MarketVolume = 'single' | 'match';

/** Числа объёма: стартовая витрина, пол, капля и волны сложного ритма. */
export interface MarketVolumeSpec {
  readonly initialSize: number;
  readonly steadyFloor: number;
  /** Дополнительный лот в начале смены, кроме смен с номером 3k+1. */
  readonly extraLotMostShifts: boolean;
  readonly unevenFirstWave: { readonly min: number; readonly max: number };
  readonly unevenWave: { readonly min: number; readonly max: number };
  /**
   * Надбавка волны: волна из `size` лотов получает ещё `base + floor(size / per)`.
   * `null` — волна без надбавки.
   */
  readonly waveBonus: { readonly base: number; readonly per: number } | null;
}

/**
 * Числа матча подобраны замером на 400 `seed`: первый черновик (волны 12–15 и
 * 9–12) выходил за 1,3–1,7, потому что крупная волна сдвигала засуху. Поэтому
 * волна и засуха сложного ритма бросаются ровно как в одиночной партии, а матч
 * добавляет к волне надбавку из отдельного потока случайности — фазы волн
 * совпадают с одиночной партией. Итог замера за 24 смены: 1,31–1,62 в простом
 * ритме и 1,38–1,49 в сложном.
 */
export const MARKET_VOLUMES: Readonly<Record<MarketVolume, MarketVolumeSpec>> = {
  single: {
    initialSize: INITIAL_MARKET_SIZE,
    steadyFloor: STEADY_FLOOR,
    extraLotMostShifts: false,
    unevenFirstWave: UNEVEN_FIRST_WAVE,
    unevenWave: UNEVEN_WAVE,
    waveBonus: null,
  },
  match: {
    initialSize: 8,
    steadyFloor: 4,
    extraLotMostShifts: true,
    unevenFirstWave: UNEVEN_FIRST_WAVE,
    unevenWave: UNEVEN_WAVE,
    waveBonus: { base: 1, per: 3 },
  },
};

/** Отдельный поток надбавки матча: основной поток идёт как в одиночной партии. */
export const MATCH_BONUS_RNG_SALT = 0x2c9e4b71;

export interface MarketGenerateInput {
  readonly seed: number;
  readonly types: readonly PriceRoute[];
  readonly catalog?: readonly PricePosition[];
  readonly untilMinute: number;
  readonly openingBalance: number;
  readonly furnaceChargePieces?: number;
  /** Ритм витрины. Не передан — `steady` (прежние партии получают простой режим). */
  readonly rhythm?: MarketRhythm;
  /** Объём витрины. Не передан — `single`: одиночная партия не меняется. */
  readonly volume?: MarketVolume;
  /**
   * Матч: минута первой заявки на лот. Лот с заявкой снимается с витрины в
   * `min(первая заявка + tenderWindow, expiresAt)` — в минуту итога тендера.
   * Без поля лот снимают только `claims`.
   */
  readonly tenderOpenings?: readonly MarketClaim[];
  /** Окно тендера в минутах. Обязательно вместе с `tenderOpenings`. */
  readonly tenderWindow?: number;
  /**
   * Решения директора по лотам: какие лоты и на какой минуте он снял с витрины
   * (взял или отклонил). В простом ритме именно они включают добор пола, поэтому
   * минута публикации зависит от решений, а не только от `seed`.
   *
   * Откат к минуте `t` передаёт решения с `at <= t` — витрина воспроизводится
   * ровно в том виде, в каком была до стёртого будущего.
   */
  readonly claims?: readonly MarketClaim[];
}

/** Снятие лота с витрины: он больше не свободен с минуты `at`. */
export interface MarketClaim {
  readonly id: string;
  readonly at: number;
}

/**
 * Классификация типа детали по структуре его маршрута (без привязки к id).
 * - simple: 1–2 дискретных шага, без печи и персонала;
 * - medium: 3–4 рабочих шага (либо печь/персонал на коротком маршруте);
 * - complex: 5 и более рабочих шагов.
 */
export function complexityOfRoute(route: readonly PriceRouteStep[]): PartComplexity {
  const working = route.filter((step) => step.machineClass !== null);
  const hasCharge = working.some((step) => step.machineClass === 'charge');
  const hasPersonnel = working.some((step) => step.machineClass === 'personnel');
  if (working.length <= 2 && !hasCharge && !hasPersonnel) {
    return 'simple';
  }
  if (working.length >= 5) {
    return 'complex';
  }
  return 'medium';
}

/** Расчётный срок изготовления по маршрутам с учётом садок печи. */
export function marketManufacturingShifts(
  lines: readonly OfferLine[],
  types: readonly PriceRoute[],
  furnaceChargePieces: number = DEFAULT_FURNACE_CHARGE_PIECES,
): number {
  let minutes = 0;
  for (const line of lines) {
    const found = types.find((type) => type.id === line.typeId);
    if (found === undefined) {
      throw new Error(`Тип детали «${line.typeId}» не найден в каталоге рынка.`);
    }
    for (const step of found.route) {
      if (step.machineClass === null) {
        continue;
      }
      minutes += step.machineClass === 'charge'
        ? step.baseMinutes * Math.ceil(line.pieces / furnaceChargePieces)
        : step.baseMinutes * line.pieces;
    }
  }
  return Math.max(1, Math.ceil(minutes / SHIFT_MINUTES));
}

function intBetween(rng: Rng, min: number, max: number): number {
  if (max <= min) {
    return min;
  }
  return min + Math.floor(rng() * (max - min + 1));
}

function pickWeightedTemplate(rng: Rng): OrderTemplate {
  const total = ORDER_TEMPLATES.reduce((sum, item) => sum + item.weight, 0);
  let target = rng() * total;
  for (const template of ORDER_TEMPLATES) {
    target -= template.weight;
    if (target < 0) {
      return template;
    }
  }
  return ORDER_TEMPLATES[ORDER_TEMPLATES.length - 1] as OrderTemplate;
}

function bucketTypes(types: readonly PriceRoute[]): Record<PartComplexity, readonly PriceRoute[]> {
  const simple: PriceRoute[] = [];
  const medium: PriceRoute[] = [];
  const complex: PriceRoute[] = [];
  for (const type of types) {
    const level = complexityOfRoute(type.route);
    if (level === 'simple') {
      simple.push(type);
    } else if (level === 'medium') {
      medium.push(type);
    } else {
      complex.push(type);
    }
  }
  // Если в кастомном каталоге нет какого-то уровня — мягкий откат к доступным типам.
  return {
    simple: simple.length > 0 ? simple : types,
    medium: medium.length > 0 ? medium : types,
    complex: complex.length > 0 ? complex : types,
  };
}

function pickTypeFrom(
  rng: Rng,
  pool: readonly PriceRoute[],
  exclude: ReadonlySet<string>,
): PriceRoute {
  const distinct = pool.filter((item) => !exclude.has(item.id));
  const candidates = distinct.length > 0 ? distinct : pool;
  const index = Math.floor(rng() * candidates.length);
  return candidates[index] as PriceRoute;
}

function buildLot(params: {
  readonly id: string;
  readonly template: OrderTemplate;
  readonly lines: readonly OfferLine[];
  readonly types: readonly PriceRoute[];
  readonly catalog: readonly PricePosition[];
  readonly publishedAt: number;
  readonly furnaceChargePieces: number;
}): MarketLot {
  const { id, template, lines, types, catalog, publishedAt, furnaceChargePieces } = params;
  const calculated = marketManufacturingShifts(lines, types, furnaceChargePieces);
  const shifts = termLength(calculated, template.term);
  const base = basePayment(lines, catalog);
  const payment = paymentOf(base, template.term);
  const material = materialCost(lines, catalog);
  return {
    id,
    templateId: template.id,
    complexity: template.complexity,
    lines,
    term: template.term,
    shifts,
    risky: isRisky(shifts, calculated),
    payment,
    material,
    publishedAt,
    expiresAt: publishedAt + template.ttlShifts * SHIFT_MINUTES,
    claimedBy: null,
    claimedAt: null,
  };
}

function drawLinesForTemplate(
  rng: Rng,
  template: OrderTemplate,
  buckets: Record<PartComplexity, readonly PriceRoute[]>,
): readonly OfferLine[] {
  const slots: PartComplexity[] = [...template.primarySlots];
  if (template.optionalSlot !== null && rng() < 0.5) {
    slots.push(template.optionalSlot);
  }
  const chosen: PriceRoute[] = [];
  const used = new Set<string>();
  for (const slot of slots) {
    const picked = pickTypeFrom(rng, buckets[slot], used);
    if (!used.has(picked.id)) {
      chosen.push(picked);
      used.add(picked.id);
    }
  }
  const totalPieces = intBetween(rng, template.minPieces, template.maxPieces);
  if (chosen.length <= 1) {
    return [{ typeId: (chosen[0] as PriceRoute).id, pieces: totalPieces }];
  }
  // Делим суммарный объём на две ненулевые позиции в пределах [1, totalPieces - 1].
  const firstPieces = intBetween(rng, 1, totalPieces - 1);
  const secondPieces = totalPieces - firstPieces;
  return [
    { typeId: (chosen[0] as PriceRoute).id, pieces: firstPieces },
    { typeId: (chosen[1] as PriceRoute).id, pieces: secondPieces },
  ];
}

function drawStarterLot(params: {
  readonly id: string;
  readonly rng: Rng;
  readonly buckets: Record<PartComplexity, readonly PriceRoute[]>;
  readonly types: readonly PriceRoute[];
  readonly catalog: readonly PricePosition[];
  readonly openingBalance: number;
  readonly furnaceChargePieces: number;
}): MarketLot {
  const { id, rng, buckets, types, catalog, openingBalance, furnaceChargePieces } = params;
  const template = ORDER_TEMPLATES[0] as OrderTemplate; // simple-small
  // Выбираем простой тип, у которого хотя бы одна штука влезает в стартовый остаток;
  // если в кастомном каталоге все дорогие — берём самый дешёвый.
  const simplePool = buckets.simple;
  const affordable = simplePool.filter(
    (type) => priceOf(catalog, type.id).materialPerPiece <= openingBalance,
  );
  const candidates = affordable.length > 0
    ? affordable
    : [...simplePool].sort(
        (a, b) => priceOf(catalog, a.id).materialPerPiece - priceOf(catalog, b.id).materialPerPiece,
      );
  const picked = candidates[Math.floor(rng() * candidates.length)] as PriceRoute;
  const unitMaterial = priceOf(catalog, picked.id).materialPerPiece;
  const maxAffordable = unitMaterial > 0 ? Math.floor(openingBalance / unitMaterial) : template.maxPieces;
  const upper = Math.max(1, Math.min(template.maxPieces, maxAffordable));
  const lower = Math.min(template.minPieces, upper);
  const count = intBetween(rng, lower, upper);
  return buildLot({
    id,
    template,
    lines: [{ typeId: picked.id, pieces: count }],
    types,
    catalog,
    publishedAt: 0,
    furnaceChargePieces,
  });
}

/**
 * Все лоты рынка, опубликованные с минуты 0 до `untilMinute` включительно.
 *
 * Чистая функция от `(seed, types, ритм, решения, untilMinute)`: одинаковые
 * аргументы дают идентичный список лотов — те же id, состав, сроки, цены и
 * окна жизни. Поэтому переигровка восстанавливает витрину точно: откат к
 * минуте `t` передаёт решения с `at <= t` и получает то же состояние.
 */
export function marketLotsUpTo(input: MarketGenerateInput): readonly MarketLot[] {
  if (!Number.isInteger(input.untilMinute) || input.untilMinute < 0) {
    throw new Error('Минута генерации рынка — целое число от нуля.');
  }
  if (input.types.length === 0) {
    throw new Error('Каталог типов рынка не может быть пуст.');
  }
  const rhythm = input.rhythm ?? DEFAULT_MARKET_RHYTHM;
  // Неизвестный ритм — ошибка, а не тихий откат: опечатка в поле иначе
  // выглядела бы как «режим не работает».
  if (rhythm !== 'steady' && rhythm !== 'uneven') {
    throw new Error(`Ритм рынка неизвестен: «${String(rhythm)}». Допустимые: steady, uneven.`);
  }
  const volume = input.volume ?? 'single';
  if (volume !== 'single' && volume !== 'match') {
    throw new Error(`Объём рынка неизвестен: «${String(volume)}». Допустимые: single, match.`);
  }
  const lots = rhythm === 'uneven' ? unevenLots(input) : steadyLots(input);
  return applyTenders(lots, input);
}

function volumeOf(input: MarketGenerateInput): MarketVolumeSpec {
  return MARKET_VOLUMES[input.volume ?? 'single'];
}

/** Минута, с которой лот снят с витрины решением директора (или null). */
function claimMinuteOf(input: MarketGenerateInput): Map<string, number> {
  const claimed = new Map<string, number>();
  for (const claim of input.claims ?? []) {
    const known = claimed.get(claim.id);
    if (known === undefined || claim.at < known) {
      claimed.set(claim.id, claim.at);
    }
  }
  return claimed;
}

/** Первая заявка на лот: минута открытия тендера. */
function tenderOpeningOf(input: MarketGenerateInput): ReadonlyMap<string, number> | null {
  if (input.tenderOpenings === undefined) {
    return null;
  }
  if (!Number.isInteger(input.tenderWindow) || (input.tenderWindow ?? 0) < 1) {
    throw new Error('Окно тендера — целое число минут от одной.');
  }
  const opened = new Map<string, number>();
  for (const opening of input.tenderOpenings) {
    const known = opened.get(opening.id);
    if (known === undefined || opening.at < known) {
      opened.set(opening.id, opening.at);
    }
  }
  return opened;
}

/**
 * Дописать снятия по тендерам: лот с заявкой уходит с витрины в минуту итога.
 *
 * Считается после генерации, а не внутри неё: итог зависит от `expiresAt`
 * лота, а лот уже создан. Добор пола в простом ритме поэтому видит лот с
 * открытым тендером свободным — см. design sim-match-tender.
 */
function applyTenders(lots: readonly MarketLot[], input: MarketGenerateInput): readonly MarketLot[] {
  const opened = tenderOpeningOf(input);
  if (opened === null) {
    return lots;
  }
  const window = input.tenderWindow as number;
  return lots.map((lot) => {
    const first = opened.get(lot.id);
    if (first === undefined || first < lot.publishedAt || first >= lot.expiresAt) {
      return lot;
    }
    if (lot.claimedAt !== null && lot.claimedAt <= first) {
      return lot;
    }
    return { ...lot, claimedAt: Math.min(first + window, lot.expiresAt) };
  });
}

/** Свободен ли лот на минуту `minute` с учётом решений директора. */
function isFreeAt(
  lot: MarketLot,
  minute: number,
  claims: ReadonlyMap<string, number>,
): boolean {
  if (lot.publishedAt > minute || minute >= lot.expiresAt) return false;
  const claimedAt = claims.get(lot.id);
  return claimedAt === undefined || claimedAt > minute;
}

/** Сколько лотов из списка свободно на минуту `minute`. */
function freeCountAt(
  lots: readonly MarketLot[],
  minute: number,
  claims: ReadonlyMap<string, number>,
): number {
  let count = 0;
  for (const lot of lots) {
    if (isFreeAt(lot, minute, claims)) count += 1;
  }
  return count;
}

/** Новый лот из следующих вытягиваний PRNG: шаблон, состав, цена, срок. */
function drawLot(params: {
  readonly id: string;
  readonly rng: Rng;
  readonly buckets: Record<PartComplexity, readonly PriceRoute[]>;
  readonly types: readonly PriceRoute[];
  readonly catalog: readonly PricePosition[];
  readonly publishedAt: number;
  readonly furnaceChargePieces: number;
}): MarketLot {
  const { id, rng, buckets, types, catalog, publishedAt, furnaceChargePieces } = params;
  const template = pickWeightedTemplate(rng);
  const lines = drawLinesForTemplate(rng, template, buckets);
  return buildLot({ id, template, lines, types, catalog, publishedAt, furnaceChargePieces });
}

/**
 * Простой ритм: витрина не опускается ниже `STEADY_FLOOR` лотов, а в начале
 * каждой смены добавляется один новый лот.
 *
 * Оба механизма нужны вместе. Пол один не даёт выбора: после разбора стартовой
 * шестёрки директор видел бы вечно одни и те же три лота. Капля без пола не
 * спасает от пустоты: один лот в смену не покрывает взятие нескольких.
 *
 * Добор считается по каждой минуте, а не по границе смены: взятие в середине
 * смены тоже обязано оставить пол в ту же минуту, иначе директор видит пустоту
 * ровно тогда, когда только что забрал лот.
 */
function steadyLots(input: MarketGenerateInput): readonly MarketLot[] {
  const catalog = input.catalog ?? priceCatalogOf(input.types);
  const furnaceChargePieces = input.furnaceChargePieces ?? DEFAULT_FURNACE_CHARGE_PIECES;
  const buckets = bucketTypes(input.types);
  const rng = createRng((input.seed ^ MARKET_RNG_SALT) | 0);
  const claims = claimMinuteOf(input);
  const openings = tenderOpeningOf(input);
  const volume = volumeOf(input);
  const lots: MarketLot[] = [];
  let seq = 1;
  /**
   * Дописать снятия по тендерам, закрывшимся к минуте `minute`.
   *
   * Только в простом ритме: там от снятий зависит добор пола, и лот,
   * выигранный тендером, обязан освободить место на витрине в минуту итога —
   * как взятый лот в одиночной партии. Минута итога зависит от `expiresAt`
   * лота, поэтому снятия дописываются по ходу генерации, а не заранее.
   */
  const closeTendersUpTo = (minute: number): void => {
    if (openings === null) return;
    for (const lot of lots) {
      if (claims.has(lot.id)) continue;
      const first = openings.get(lot.id);
      if (first === undefined || first < lot.publishedAt || first >= lot.expiresAt) continue;
      const closesAt = Math.min(first + (input.tenderWindow as number), lot.expiresAt);
      if (closesAt <= minute) claims.set(lot.id, closesAt);
    }
  };

  // Смена 0: стартовая витрина с гарантированным подъёмным простым лотом.
  lots.push(
    drawStarterLot({
      id: `mkt-${seq}`,
      rng,
      buckets,
      types: input.types,
      catalog,
      openingBalance: input.openingBalance,
      furnaceChargePieces,
    }),
  );
  seq += 1;

  for (let i = 1; i < volume.initialSize; i += 1) {
    lots.push(drawLot({
      id: `mkt-${seq}`, rng, buckets, types: input.types, catalog, publishedAt: 0, furnaceChargePieces,
    }));
    seq += 1;
  }

  const maxShift = Math.floor(input.untilMinute / SHIFT_MINUTES);
  for (let shift = 0; shift <= maxShift; shift += 1) {
    const shiftStart = shift * SHIFT_MINUTES;
    const shiftEnd = Math.min(shiftStart + SHIFT_MINUTES - 1, input.untilMinute);

    // Капля. С первой смены, даже если пол уже держится.
    if (shift >= 1) {
      lots.push(drawLot({
        id: `mkt-${seq}`, rng, buckets, types: input.types, catalog,
        publishedAt: shiftStart, furnaceChargePieces,
      }));
      seq += 1;
      // Матч: ещё один лот в начале смены, кроме каждой третьей, — поток
      // растёт, но не вдвое. Замер: на каждой смене отношение доходило до 1,72.
      if (volume.extraLotMostShifts && shift % 3 !== 1) {
        lots.push(drawLot({
          id: `mkt-${seq}`, rng, buckets, types: input.types, catalog,
          publishedAt: shiftStart, furnaceChargePieces,
        }));
        seq += 1;
      }
    }

    // Добор пола: на каждой минуте смены, включая минуту капли.
    for (let minute = shiftStart; minute <= shiftEnd; minute += 1) {
      closeTendersUpTo(minute);
      const missing = volume.steadyFloor - freeCountAt(lots, minute, claims);
      for (let i = 0; i < missing; i += 1) {
        lots.push(drawLot({
          id: `mkt-${seq}`, rng, buckets, types: input.types, catalog,
          publishedAt: minute, furnaceChargePieces,
        }));
        seq += 1;
      }
    }
  }

  return lots;
}

/**
 * Сложный ритм: волна, затем засуха, по кругу. Первая фаза — волна, чтобы
 * минута 0 была играбельной.
 *
 * Лот волны гаснет к началу следующей смены, а не по шаблонному сроку. Иначе
 * засуха не опустошила бы витрину: обычный лот живёт 2–4 смены, то есть всю
 * паузу целиком. Поэтому шаблонный `ttlShifts` здесь не применяется, и вся
 * засуха проходит при пустой витрине, даже если директор ничего не брал.
 */
function unevenLots(input: MarketGenerateInput): readonly MarketLot[] {
  const catalog = input.catalog ?? priceCatalogOf(input.types);
  const furnaceChargePieces = input.furnaceChargePieces ?? DEFAULT_FURNACE_CHARGE_PIECES;
  const buckets = bucketTypes(input.types);
  const rng = createRng((input.seed ^ MARKET_RNG_SALT) | 0);
  const bonusRng = createRng((input.seed ^ MARKET_RNG_SALT ^ MATCH_BONUS_RNG_SALT) | 0);
  const lots: MarketLot[] = [];
  let seq = 1;
  let phaseStart = 0;
  let firstWave = true;
  const volume = volumeOf(input);

  while (phaseStart <= input.untilMinute) {
    const range = firstWave ? volume.unevenFirstWave : volume.unevenWave;
    const size = intBetween(rng, range.min, range.max);
    const waveExpiresAt = phaseStart + SHIFT_MINUTES;

    for (let i = 0; i < size; i += 1) {
      // Первый лот первой волны — подъёмный простой, как на старте простого ритма.
      const lot = firstWave && i === 0
        ? drawWaveStarter({
            id: `mkt-${seq}`, rng, buckets, types: input.types, catalog,
            openingBalance: input.openingBalance, publishedAt: phaseStart, furnaceChargePieces,
          })
        : drawLot({
            id: `mkt-${seq}`, rng, buckets, types: input.types, catalog,
            publishedAt: phaseStart, furnaceChargePieces,
          });
      lots.push({ ...lot, expiresAt: waveExpiresAt });
      seq += 1;
    }
    // Надбавка матча — из своего потока: основной поток тратит столько же
    // бросков, сколько одиночная партия, и следующая волна приходит в ту же минуту.
    if (volume.waveBonus !== null) {
      const extra = volume.waveBonus.base + Math.floor(size / volume.waveBonus.per);
      for (let i = 0; i < extra; i += 1) {
        const lot = drawLot({
          id: `mkt-${seq}`, rng: bonusRng, buckets, types: input.types, catalog,
          publishedAt: phaseStart, furnaceChargePieces,
        });
        lots.push({ ...lot, expiresAt: waveExpiresAt });
        seq += 1;
      }
    }

    phaseStart += (droughtShifts(size) + 1) * SHIFT_MINUTES;
    firstWave = false;
  }

  return lots;
}

/**
 * Длина засухи после волны из `size` лотов, в сменах.
 *
 * Засуха связана с размером волны и только с ним: чем больше лотов выложила
 * волна, тем дольше за ней пусто. Связь обязана быть монотонной — иначе
 * «наказание за жадность» не видно: разобрал восемь лотов и получил ту же
 * паузу, что после шести. Случайный выбор внутри диапазона это ломал (волна
 * из шести могла дать пять смен, а из восьми — четыре), поэтому длина
 * выводится из размера волны без броска.
 */
function droughtShifts(size: number): number {
  const { min, max } = UNEVEN_DROUGHT;
  const smallest: number = UNEVEN_WAVE.min;
  const largest: number = UNEVEN_FIRST_WAVE.max;
  if (largest <= smallest) {
    return min;
  }
  const share = Math.max(0, Math.min(1, (size - smallest) / (largest - smallest)));
  return min + Math.round(share * (max - min));
}

/**
 * Минута следующей волны после `minute` в сложном ритме.
 *
 * Нужна кабинету: пустая витрина обязана объяснить, когда придут заказы, иначе
 * засуха читается как поломка. Минута берётся из настоящего списка лотов, а не
 * из повторного обхода фаз: копия обхода разошлась с генератором на первом же
 * замере (волна из шести лотов тянет разное число чисел PRNG, чем волна с
 * подъёмным стартовым лотом), и обещать игроку неверную минуту хуже, чем
 * потратить лишний прогон.
 *
 * Горизонт генерации ограничен: следующая волна не дальше самой длинной засухи
 * плюс смена, поэтому весь год смен считать не нужно.
 */
export function nextWaveMinute(input: {
  readonly seed: number;
  readonly types: readonly PriceRoute[];
  readonly catalog?: readonly PricePosition[];
  readonly rhythm?: MarketRhythm;
  readonly minute: number;
  /**
   * Стартовый остаток партии. Обязателен: от него зависит состав подъёмного
   * лота первой волны, а тот тратит разное число вытягиваний PRNG. С нулём
   * последовательность сдвигается и минута волны выходит неверной.
   */
  readonly openingBalance: number;
  /** Объём витрины. Не передан — `single`. */
  readonly volume?: MarketVolume;
}): number | null {
  if ((input.rhythm ?? DEFAULT_MARKET_RHYTHM) !== 'uneven') {
    return null;
  }
  const lookahead = input.minute + (UNEVEN_DROUGHT.max + 1) * SHIFT_MINUTES;
  const lots = unevenLots({
    seed: input.seed,
    types: input.types,
    ...(input.catalog === undefined ? {} : { catalog: input.catalog }),
    untilMinute: lookahead,
    openingBalance: input.openingBalance,
    ...(input.volume === undefined ? {} : { volume: input.volume }),
  });
  for (const lot of lots) {
    if (lot.publishedAt > input.minute) {
      return lot.publishedAt;
    }
  }
  return null;
}

/** Подъёмный простой лот волны: материал не дороже стартовой кассы. */
function drawWaveStarter(params: {
  readonly id: string;
  readonly rng: Rng;
  readonly buckets: Record<PartComplexity, readonly PriceRoute[]>;
  readonly types: readonly PriceRoute[];
  readonly catalog: readonly PricePosition[];
  readonly openingBalance: number;
  readonly publishedAt: number;
  readonly furnaceChargePieces: number;
}): MarketLot {
  const starter = drawStarterLot({
    id: params.id,
    rng: params.rng,
    buckets: params.buckets,
    types: params.types,
    catalog: params.catalog,
    openingBalance: params.openingBalance,
    furnaceChargePieces: params.furnaceChargePieces,
  });
  return { ...starter, publishedAt: params.publishedAt };
}
