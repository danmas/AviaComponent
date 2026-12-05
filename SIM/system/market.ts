/**
 * Каталог игры: цена и материал за штуку. Маршрута и классов станков здесь нет —
 * они живут в типе детали.
 *
 * Числа модельные, не из документов заказчика. Из замера взяты соотношения:
 * цена — из норм маршрута, срок — из фактического времени партии, материал —
 * доля цены. Абсолютные значения — настройка баланса.
 * Якорь: один станко-час = 100 денег. Обоснование каждого числа —
 * openspec/changes/sim-game-loop/NUMBERS.md.
 */

export interface PricePosition {
  readonly typeId: string;
  readonly pricePerPiece: number;
  readonly materialPerPiece: number;
}

/**
 * Цена выводится из маршрута типа: сумма станко-часов, у шагов `charge` —
 * через ёмкость печи. Типы с печью получают наценку ×1.3: без неё прибыль по
 * заказам почти равна и выбор «жирный или тощий» исчезает.
 *
 * Материал — 55% цены: при меньшей доле ошибка ничего не стоит.
 * Обоснование — openspec/changes/sim-game-loop/NUMBERS.md.
 */
export const STAND_HOUR_PRICE = 100;
const CHARGE_DAY_HOURS = 12;
const HEAT_MARKUP = 13 / 10;
const MATERIAL_SHARE = 55;

/**
 * Норма шага, какой её видит расчёт цены. Маршрут приходит снаружи: своего
 * каталога маршрутов здесь нет.
 *
 * Почему не константа: раньше в этом файле лежала копия маршрутов стенда,
 * потому что граница миров запрещает импорт из `plant/`. Копия расходилась с
 * каталогом при первой же правке: редактор менял норму, цена оставалась
 * прежней. Теперь каталог передаётся параметром — граница соблюдена, копии нет.
 */
export interface PriceRouteStep {
  readonly machineClass: string | null;
  readonly baseMinutes: number;
}

/** Тип для расчёта цены: id и его маршрут. */
export interface PriceRoute {
  readonly id: string;
  readonly route: readonly PriceRouteStep[];
}

/**
 * Цена одной детали типа по его маршруту.
 *
 * Сумма станко-часов; у шага садки минуты делятся на ёмкость печи, потому что
 * один час печи обслуживает восемь деталей сразу. Типы с печью получают
 * наценку: без неё прибыль по всем заказам почти равна и выбор «жирный или
 * тощий» исчезает.
 */
export function priceOfRoute(route: readonly PriceRouteStep[]): number {
  let sum = 0;
  let hasCharge = false;
  for (const step of route) {
    if (step.machineClass === 'charge') {
      hasCharge = true;
      // Смена садки = 12 часов и 8 деталей: минуты делятся на ёмкость.
      sum += (step.baseMinutes / 60) * (STAND_HOUR_PRICE * CHARGE_DAY_HOURS) / 8;
    } else {
      sum += (step.baseMinutes / 60) * STAND_HOUR_PRICE;
    }
  }
  const raw = hasCharge ? sum * HEAT_MARKUP : sum;
  // Кратно 4: иначе сроки дают дробь смен.
  return Math.ceil(raw / 4) * 4;
}

/** Каталог цен по переданным типам. */
export function priceCatalogOf(types: readonly PriceRoute[]): readonly PricePosition[] {
  return types.map((type) => {
    const price = priceOfRoute(type.route);
    return {
      typeId: type.id,
      pricePerPiece: price,
      materialPerPiece: Math.ceil((price * MATERIAL_SHARE) / 100 / 4) * 4,
    };
  });
}

/**
 * Маршруты стенда — только как значение по умолчанию.
 *
 * Стенд цен не использует, но тесты и прогон игры вызывают каталог без
 * параметров. Эти строки повторяют `PART_TYPES` и держатся синхронными
 * проверкой `test/catalog.test.ts`: расхождение с константой стенда — отказ.
 */
export const STAND_PRICE_ROUTES: readonly PriceRoute[] = [
  { id: 'тип-1', route: [
    { machineClass: 'discrete', baseMinutes: 60 },
    { machineClass: 'discrete', baseMinutes: 60 },
    { machineClass: 'charge', baseMinutes: 1440 },
    { machineClass: 'personnel', baseMinutes: 90 },
    { machineClass: 'personnel', baseMinutes: 60 },
    { machineClass: 'personnel', baseMinutes: 30 },
  ] },
  { id: 'тип-2', route: [
    { machineClass: 'discrete', baseMinutes: 60 },
    { machineClass: 'discrete', baseMinutes: 60 },
    { machineClass: 'personnel', baseMinutes: 90 },
    { machineClass: 'personnel', baseMinutes: 60 },
    { machineClass: 'personnel', baseMinutes: 30 },
  ] },
  { id: 'тип-3', route: [
    { machineClass: 'discrete', baseMinutes: 90 },
    { machineClass: 'charge', baseMinutes: 1440 },
    { machineClass: 'personnel', baseMinutes: 90 },
    { machineClass: 'personnel', baseMinutes: 30 },
  ] },
];

export const PRICE_CATALOG: readonly PricePosition[] = priceCatalogOf(STAND_PRICE_ROUTES);

export const TERM_KINDS = ['short', 'mid', 'long'] as const;

export type TermKind = (typeof TERM_KINDS)[number];

export const TERM_LABEL: Record<TermKind, string> = {
  short: 'короткий',
  mid: 'обычный',
  long: 'длинный',
};

export interface OfferLine {
  readonly typeId: string;
  readonly pieces: number;
}

export interface GameOffer {
  readonly id: string;
  readonly lines: readonly OfferLine[];
}

/**
 * Десять входящих. Цена и материал считаются из каталога по строкам,
 * отдельной цены у заказа нет. `offer-1` и `offer-2` — прежние якоря замеров.
 * Остальные отличаются числом деталей и составом: одна штука, полная садка,
 * длинная партия без печи, смесь двух типов.
 * Порядок массива прогону не важен.
 */
export const GAME_OFFERS: readonly GameOffer[] = [
  { id: 'offer-2', lines: [{ typeId: 'тип-2', pieces: 2 }] },
  { id: 'offer-10', lines: [{ typeId: 'тип-3', pieces: 2 }, { typeId: 'тип-2', pieces: 4 }] },
  { id: 'offer-1', lines: [{ typeId: 'тип-1', pieces: 2 }] },
  { id: 'offer-7', lines: [{ typeId: 'тип-1', pieces: 1 }] },
  { id: 'offer-4', lines: [{ typeId: 'тип-2', pieces: 12 }] },
  { id: 'offer-8', lines: [{ typeId: 'тип-1', pieces: 8 }] },
  { id: 'offer-3', lines: [{ typeId: 'тип-2', pieces: 1 }] },
  { id: 'offer-9', lines: [{ typeId: 'тип-2', pieces: 6 }] },
  { id: 'offer-5', lines: [{ typeId: 'тип-3', pieces: 1 }] },
  { id: 'offer-6', lines: [{ typeId: 'тип-3', pieces: 4 }] },
];

export function priceOf(catalog: readonly PricePosition[], typeId: string): PricePosition {
  const found = catalog.find((row) => row.typeId === typeId);
  if (found === undefined) {
    throw new Error(`В каталоге цен нет типа «${typeId}».`);
  }
  const keys = Object.keys(found).sort();
  if (keys.join(',') !== 'materialPerPiece,pricePerPiece,typeId') {
    throw new Error(`Позиция «${typeId}» хранит лишнее поле.`);
  }
  return found;
}

export function basePayment(lines: readonly OfferLine[], catalog: readonly PricePosition[]): number {
  let sum = 0;
  for (const line of lines) {
    sum += priceOf(catalog, line.typeId).pricePerPiece * line.pieces;
  }
  if (sum % 4 !== 0) {
    throw new Error('База оплаты делится на 4, иначе сроки дают дробь.');
  }
  return sum;
}

export function materialCost(lines: readonly OfferLine[], catalog: readonly PricePosition[]): number {
  let sum = 0;
  for (const line of lines) {
    sum += priceOf(catalog, line.typeId).materialPerPiece * line.pieces;
  }
  return sum;
}

/**
 * Короткий срок — на смену короче расчётного, длинный — на три длиннее.
 *
 * Расчётный срок считается по нормам операций и не включает ожидание в
 * очередях. Главное ожидание — садка печи: она держит деталь сутки и берёт
 * только полный комплект, поэтому реальный путь длиннее расчётного примерно
 * на две смены. Запас длинного срока в три смены покрывает это с остатком —
 * замер offer-1: расчёт 3 смены, факт 5.38 смены, длинный срок 6 смен.
 */
export function termLength(calculatedShifts: number, kind: TermKind): number {
  if (!Number.isInteger(calculatedShifts) || calculatedShifts < 1) {
    throw new Error('Расчётный срок — целое число смен от одной.');
  }
  if (kind === 'short') {
    return Math.max(1, calculatedShifts - 1);
  }
  if (kind === 'long') {
    return calculatedShifts + 3;
  }
  return calculatedShifts;
}

export function isRisky(chosenShifts: number, calculatedShifts: number): boolean {
  return chosenShifts < calculatedShifts;
}

/**
 * Оплата за обещанный срок: короткий +20%, длинный −15%.
 *
 * Разрыв между коротким и длинным — менее двух раз по прибыли. Больше нельзя:
 * при трёхкратном разрыве брать всегда короткий, и выбор срока исчезает.
 */
export function paymentOf(base: number, kind: TermKind): number {
  if (!Number.isInteger(base) || base < 0) {
    throw new Error('База оплаты — целое неотрицательное число.');
  }
  if (kind === 'short') {
    return Math.round((base * 6) / 5);
  }
  if (kind === 'long') {
    return Math.round((base * 17) / 20);
  }
  return base;
}

/**
 * Штраф — 60% обещанной оплаты.
 *
 * Доля выбрана замером, а не на глаз. При 30% срыв оставался выгодным: на
 * offer-1 короткий срок даёт прибыль 6925, штраф 30% = 3839, итог срыва +3086.
 * Игроку было выгодно обещать короткий срок и не успевать. При 60% срыв
 * убыточен на всех трёх сроках (−753 / −1606 / −2246), и обещание становится
 * решением с ценой.
 */
export function penaltyOf(payment: number): number {
  if (!Number.isInteger(payment) || payment < 0) {
    throw new Error('Оплата — целое неотрицательное число.');
  }
  return Math.round((payment * 3) / 5);
}

/** Номер в id сравнивается как число, чтобы offer-10 шёл после offer-9. Прочие id — как строки. */
function offerKey(id: string): string {
  const match = /^offer-(\d+)$/.exec(id);
  if (match === null || match[1] === undefined) {
    return id;
  }
  return `offer-${match[1].padStart(4, '0')}`;
}

export function presentedOffers(offers: readonly GameOffer[]): readonly GameOffer[] {
  return [...offers].sort((left, right) => {
    const a = offerKey(left.id);
    const b = offerKey(right.id);
    return a < b ? -1 : a > b ? 1 : 0;
  });
}

export function isTermKind(value: string): value is TermKind {
  return (TERM_KINDS as readonly string[]).includes(value);
}
