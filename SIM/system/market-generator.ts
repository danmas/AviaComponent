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

export interface MarketGenerateInput {
  readonly seed: number;
  readonly types: readonly PriceRoute[];
  readonly catalog?: readonly PricePosition[];
  readonly untilMinute: number;
  readonly openingBalance: number;
  readonly furnaceChargePieces?: number;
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
 * Чистая детерминированная функция: одинаковые `(seed, types, untilMinute)`
 * всегда дают идентичный список лотов с теми же id, составом, сроками и окнами.
 */
export function marketLotsUpTo(input: MarketGenerateInput): readonly MarketLot[] {
  if (!Number.isInteger(input.untilMinute) || input.untilMinute < 0) {
    throw new Error('Минута генерации рынка — целое число от нуля.');
  }
  if (input.types.length === 0) {
    throw new Error('Каталог типов рынка не может быть пуст.');
  }
  const catalog = input.catalog ?? priceCatalogOf(input.types);
  const furnaceChargePieces = input.furnaceChargePieces ?? DEFAULT_FURNACE_CHARGE_PIECES;
  const buckets = bucketTypes(input.types);
  const rng = createRng((input.seed ^ MARKET_RNG_SALT) | 0);
  const lots: MarketLot[] = [];
  let seq = 1;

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

  for (let i = 1; i < INITIAL_MARKET_SIZE; i += 1) {
    const template = pickWeightedTemplate(rng);
    const lines = drawLinesForTemplate(rng, template, buckets);
    lots.push(
      buildLot({
        id: `mkt-${seq}`,
        template,
        lines,
        types: input.types,
        catalog,
        publishedAt: 0,
        furnaceChargePieces,
      }),
    );
    seq += 1;
  }

  // Последующие смены: 1–2 новых лота в начале каждой смены.
  const maxShift = Math.floor(input.untilMinute / SHIFT_MINUTES);
  for (let shift = 1; shift <= maxShift; shift += 1) {
    const publishedAt = shift * SHIFT_MINUTES;
    const count = rng() < 0.5 ? 1 : 2;
    for (let j = 0; j < count; j += 1) {
      const template = pickWeightedTemplate(rng);
      const lines = drawLinesForTemplate(rng, template, buckets);
      lots.push(
        buildLot({
          id: `mkt-${seq}`,
          template,
          lines,
          types: input.types,
          catalog,
          publishedAt,
          furnaceChargePieces,
        }),
      );
      seq += 1;
    }
  }

  return lots;
}
