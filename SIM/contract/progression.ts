/**
 * Правила прогрессии уровней: участки, кабинет, накладные, темп.
 *
 * Здесь только числа и их вывод друг из друга — ни импортов из модели, ни из
 * сервера. Так эталоны стенда не могут поехать от правки игры, а игра не
 * зависит от того, кто её читает.
 *
 * Откуда числа. Бюджеты эпох и цены кабинета взяты из согласованной таблицы,
 * проверенной на живом движке (см. `openspec/changes/sim-level-progression/`).
 * Прибыль за смену — не оценка, а замер: 1 596 ₽ при одном заказе в работе,
 * 4 637 ₽ при трёх, 7 919 ₽ при шести. Кампания 758 800 ₽ укладывается в
 * ~19.8 смены только при 4–6 одновременных заказах; при одном заказе та же
 * кампания занимает вчетверо дольше. Это свойство модели, а не ошибка баланса:
 * параллельность — навык, которому тренажёр учит.
 */

/** Уровень участка или кабинета: от первого до пятого. */
export type Level = 1 | 2 | 3 | 4 | 5;

export const LEVELS: readonly Level[] = [1, 2, 3, 4, 5];

/** Потолок уровня: выше пятого не поднимается ни участок, ни кабинет. */
export const MAX_LEVEL: Level = 5;

/**
 * Веса участков внутри эпохи.
 *
 * Одна цена на все участки превращает апгрейд в шесть одинаковых галочек.
 * Вес задаёт тактику: печь дороже всех (она узкое место), склады и слесарка
 * дешевле. Сумма шести производственных весов — 6.2, вместе со складом — 7.0.
 */
export const AREA_WEIGHTS = {
  'area-heat': 1.35,
  'area-cnc-turn': 1.15,
  'area-mill': 1.1,
  'area-test': 0.9,
  'area-final': 0.9,
  'area-bench': 0.8,
  'area-fg': 0.8,
} as const;

/**
 * Шесть производственных участков — те, что входят в условие перехода кабинета.
 *
 * Склада (`area-fg`) здесь нет намеренно: у него роль `warehouse` и нет класса
 * станка, `buy` на нём отклоняется. Он улучшается отдельным решением и кабинет
 * не блокирует. Счёт 6, а не 7 — решение заказчика.
 */
export const PRODUCTION_AREAS: readonly string[] = [
  'area-cnc-turn',
  'area-mill',
  'area-heat',
  'area-bench',
  'area-test',
  'area-final',
];

/** Склад готовой продукции: улучшается отдельно, переход кабинета не держит. */
export const WAREHOUSE_AREA = 'area-fg';

/**
 * Бюджет каждой эпохи.
 *
 * `areas` — сколько всего стоит поднять на следующий уровень все шесть
 * производственных участков. `office` — цена перехода самого кабинета.
 * Индекс 0 — переход с 1-го уровня на 2-й.
 */
export const EPOCHS = [
  // Плоский срез 1 000 ₽ с каждой ставки. Потолок отношения к множителю — 1 500.
  { areas: 20_371, office: 7_000, orderPriceMultiplier: 1, shiftCost: 500 },
  { areas: 53_143, office: 20_000, orderPriceMultiplier: 2.5, shiftCost: 2_750 },
  { areas: 132_857, office: 50_000, orderPriceMultiplier: 6, shiftCost: 8_000 },
  { areas: 345_429, office: 130_000, orderPriceMultiplier: 15, shiftCost: 21_500 },
] as const;

/**
 * Накладные расходы: резерв, долг, гашение.
 *
 * Замер, который эти правила вызвал: на 16-й смене операционная прибыль
 * +118 715 ₽, а касса 559 ₽ — 133 156 ₽ заморожено в незавершённых заказах.
 * Наивное «списывать с кассы» даёт перевёрнутую логику: игрок с полной
 * загрузкой платит ноль (касса пуста, деньги в цехе), а простаивающий платит
 * честно. Накладные должны чувствовать перегруз, а не бездействие.
 */
export const OVERHEAD_RULE = {
  /**
   * Потолок долга накладных в сменах: больше двух смен в долг не уходит.
   * Значение не меняется: потолок остаётся shiftCost × debtCapShifts.
   * Правило применения не меняется. Соотношение shiftCost/выручка
   * приведено к уровню 1, поэтому потолок больше не растёт быстрее
   * выручки и не запирает партию навсегда после первой оплаты.
   */
  debtCapShifts: 2,
  /**
   * Доля оплаты, уходящая в гашение долга. Остальное остаётся в кассе:
   * игрок должен видеть, что заказ принёс деньги, а не только закрыл дыру.
   */
  repaymentShare: 0.5,
} as const;

/** Темп партии: множитель к контрактному `minutesPerSecond`. */
export const TIME_SCALES = [1, 6, 24, 60] as const;
export type TimeScale = (typeof TIME_SCALES)[number];

/** Три темпа в настройках партии, как их называет интерфейс. */
export const PACES = {
  fast: 60,
  medium: 24,
  long: 6,
} as const;
export type Pace = keyof typeof PACES;

/** Правило победы: рекорд по числу смен или жёсткий лимит. */
export type WinRule = 'record' | 'limit';

/** Медаль за скорость: порог в сменах на каждую. */
export const MEDALS = {
  fast: { gold: 18, silver: 23 },
  medium: { gold: 24, silver: 30 },
  long: { gold: 34, silver: 42 },
} as const;

/** Сумма весов шести производственных участков. */
export function productionWeight(): number {
  return PRODUCTION_AREAS.reduce((sum, id) => sum + weightOf(id), 0);
}

/** Вес участка. Незнакомый участок — ошибка, а не ноль: молча ноль даёт бесплатный апгрейд. */
export function weightOf(areaId: string): number {
  const weight = (AREA_WEIGHTS as Record<string, number>)[areaId];
  if (weight === undefined) {
    throw new Error(`Нет веса участка «${areaId}» в правилах прогрессии.`);
  }
  return weight;
}

/**
 * Цена подъёма участка с уровня `level` на следующий.
 *
 * Доля участка в бюджете эпохи по весу. Эпоха входит в цену номером уровня:
 * участок, который отстал и улучшается позже, платит по бюджету своей эпохи —
 * иначе выгодно было бы держать дешёвые участки на потом.
 */
export function areaUpgradePrice(areaId: string, level: Level): number {
  const epoch = epochOf(level);
  if (epoch === null) {
    throw new Error(`Участок на максимальном уровне: поднимать с ${level}-го некуда.`);
  }
  const share = weightOf(areaId) / productionWeight();
  return Math.round((epoch.areas * share) / 10) * 10;
}

/** Цена перехода кабинета с уровня `level` на следующий. `null` — уже максимум. */
export function officeUpgradePrice(level: Level): number | null {
  const epoch = epochOf(level);
  return epoch === null ? null : epoch.office;
}

/** Эпоха для уровня: последний уровень берёт бюджет предыдущей эпохи. */
function epochFor(level: Level): (typeof EPOCHS)[number] {
  const epoch = EPOCHS[Math.min(level, EPOCHS.length) - 1];
  if (epoch === undefined) {
    throw new Error(`Нет бюджета эпохи для уровня ${level}.`);
  }
  return epoch;
}

/** Множитель выручки и сырья заказов для уровня кабинета. */
export function orderPriceMultiplierOf(level: Level): number {
  return epochFor(level).orderPriceMultiplier;
}

/** Накладные расходы за смену для уровня кабинета. */
export function shiftCostOf(level: Level): number {
  return epochFor(level).shiftCost;
}

/** Накладные за смену по уровням кабинета: уровень 5 берёт сумму четвёртого. */
export function defaultShiftCosts(): readonly number[] {
  return LEVELS.map((level) => shiftCostOf(level));
}

/** Потолок долга накладных для уровня кабинета. */
export function overheadDebtCap(level: Level): number {
  return shiftCostOf(level) * OVERHEAD_RULE.debtCapShifts;
}

/** Эпоха, в которой участок с таким уровнем поднимается. `null` — уровень максимальный. */
function epochOf(level: Level): (typeof EPOCHS)[number] | null {
  if (level >= MAX_LEVEL) {
    return null;
  }
  const epoch = EPOCHS[level - 1];
  if (epoch === undefined) {
    throw new Error(`Нет бюджета для уровня ${level}.`);
  }
  return epoch;
}

/** Пора ли победа: кабинет на пятом уровне. */
export function isVictory(officeLevel: Level): boolean {
  return officeLevel >= MAX_LEVEL;
}

/** Медаль по числу смен и темпу. `null` — в медаль не уложился. */
export function medalOf(pace: Pace, shifts: number): 'gold' | 'silver' | 'bronze' | null {
  const thresholds = MEDALS[pace];
  if (shifts <= thresholds.gold) {
    return 'gold';
  }
  if (shifts <= thresholds.silver) {
    return 'silver';
  }
  return shifts > thresholds.silver ? 'bronze' : null;
}

/**
 * Проверка правил на согласованность.
 *
 * Числа связаны: сумма весов определяет цены, цены определяют срок кампании,
 * а он должен совпадать с заявленным. Разъедутся — узнать об этом надо здесь,
 * а не через полчаса игры.
 */
export function assertProgressionInSpec(): void {
  const weight = productionWeight();
  if (Math.abs(weight - 6.2) > 1e-9) {
    throw new Error(`Сумма весов шести участков должна быть 6.2, получено ${weight}.`);
  }
  if (PRODUCTION_AREAS.length !== 6) {
    throw new Error(`Производственных участков должно быть шесть, получено ${PRODUCTION_AREAS.length}.`);
  }
  if (PRODUCTION_AREAS.includes(WAREHOUSE_AREA)) {
    throw new Error('Склад не входит в производственные участки: он улучшается отдельно.');
  }
  if (EPOCHS.length !== MAX_LEVEL - 1) {
    throw new Error(`Эпох должно быть ${MAX_LEVEL - 1}: по одной на переход уровня.`);
  }
  const total = EPOCHS.reduce((sum, epoch) => sum + epoch.areas + epoch.office, 0);
  if (Math.abs(total - 758_800) > 1) {
    throw new Error(`Кампания должна стоить 758 800 ₽, получено ${total}.`);
  }
}
