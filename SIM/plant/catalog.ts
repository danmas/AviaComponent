/**
 * Резолвер каталога типов деталей.
 *
 * Тип задаёт маршрут: отдельной сущности «маршрут» в модели нет. Каталог
 * читается из файла, а при его отсутствии берётся константа стенда — так
 * чистый клон и прогон стенда работают без подготовки.
 *
 * Почему один резолвер: каталог нужен и цеху, и расчёту цены, и API. Если
 * каждая часть читает своё, редактор правит одно, а цена считается по другому.
 *
 * Границы:
 *   - стенд (`run/run.ts`) читает константу напрямую и про файл не знает:
 *     эталоны — замер модели, а не каталога директора;
 *   - `system/` не импортирует `plant/`: каталог приходит в него параметром.
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { quantity, UNIT_KINDS, type AnyQuantity, type UnitKind } from '../contract/units.ts';
import { AREAS, PART_TYPES, assertRouteStep, areaById, type MachineClass, type PartRouteStep, type PartType } from './stand.ts';

const here = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(here, '..');
export const CATALOG_FILE = path.join(ROOT, 'data', 'part-types.json');

/** Классы участков, которые допускает модель. */
const MACHINE_CLASSES: readonly (MachineClass | null)[] = ['discrete', 'charge', 'personnel', 'cooperation', null];

export interface PartTypeCatalog {
  /** Откуда взят каталог: файл или константа стенда. */
  readonly source: 'file' | 'default';
  readonly types: readonly PartType[];
}

/** Каталог по умолчанию — константа стенда. */
export function defaultCatalog(): PartTypeCatalog {
  return { source: 'default', types: PART_TYPES };
}

const STEP_TURN: PartRouteStep = {
  machineClass: 'discrete',
  areaId: 'area-cnc-turn',
  baseMinutes: 60,
  spread: 0.1,
  effort: quantity('machine-hour', 1),
};

const STEP_MILL: PartRouteStep = {
  machineClass: 'discrete',
  areaId: 'area-mill',
  baseMinutes: 60,
  spread: 0.1,
  effort: quantity('machine-hour', 1),
};

const STEP_HEAT: PartRouteStep = {
  machineClass: 'charge',
  areaId: 'area-heat',
  baseMinutes: 1440,
  spread: 0,
  effort: quantity('charge-day', 1),
};

const STEP_BENCH: PartRouteStep = {
  machineClass: 'personnel',
  areaId: 'area-bench',
  baseMinutes: 90,
  spread: 0.1,
  effort: quantity('person-hour', 1.5),
};

const STEP_TEST: PartRouteStep = {
  machineClass: 'personnel',
  areaId: 'area-test',
  baseMinutes: 60,
  spread: 0.1,
  effort: quantity('person-hour', 1),
};

const STEP_FINAL: PartRouteStep = {
  machineClass: 'personnel',
  areaId: 'area-final',
  baseMinutes: 30,
  spread: 0.1,
  effort: quantity('person-hour', 0.5),
};

const STEP_FG: PartRouteStep = {
  machineClass: null,
  areaId: 'area-fg',
  baseMinutes: 0,
  spread: 0,
  effort: null,
};

/**
 * Каталог типов деталей рынка заказов (sim-order-market).
 *
 * Код типа читается человеком (Т, Ф, Тер, Сл, Исп, К), а маршрут хранится
 * отдельно списком шагов и всегда заканчивается складом ГП. Три уровня
 * сложности: простые (1–2 операции, 0% брака, без печи), средние (3–4),
 * сложные (5–6, полный цикл).
 */
export const MARKET_PART_TYPES: readonly PartType[] = [
  {
    id: 'Т',
    name: 'Втулка простая',
    route: [STEP_TURN, STEP_FG],
  },
  {
    id: 'Ф',
    name: 'Кронштейн плоский',
    route: [STEP_MILL, STEP_FG],
  },
  {
    id: 'Т-Ф',
    name: 'Фланец базовый',
    route: [STEP_TURN, STEP_MILL, STEP_FG],
  },
  {
    id: 'Т-Ф-К',
    name: 'Корпус контрольный',
    route: [STEP_TURN, STEP_MILL, STEP_FINAL, STEP_FG],
  },
  {
    id: 'Т-Ф-Тер',
    name: 'Вал закалённый',
    route: [STEP_TURN, STEP_MILL, STEP_HEAT, STEP_FG],
  },
  {
    id: 'Т-Ф-Сл-К',
    name: 'Рычаг слесарный',
    route: [STEP_TURN, STEP_MILL, STEP_BENCH, STEP_FINAL, STEP_FG],
  },
  {
    id: 'Т-Ф-Тер-Сл-К',
    name: 'Вал силовой',
    route: [STEP_TURN, STEP_MILL, STEP_HEAT, STEP_BENCH, STEP_FINAL, STEP_FG],
  },
  {
    id: 'Т-Ф-Тер-Сл-Исп-К',
    name: 'Узел ответственный',
    route: [STEP_TURN, STEP_MILL, STEP_HEAT, STEP_BENCH, STEP_TEST, STEP_FINAL, STEP_FG],
  },
];

/**
 * Проверка каталога до записи. Возвращает список причин отказа: пустой список —
 * каталог согласован.
 *
 * Проверки повторяют то, на что опирается модель: участок существует, класс шага
 * совпадает с классом участка, норма положительна, у печи есть ёмкость садки.
 * Сохранение рассогласованного каталога сломало бы прогон на первом же шаге,
 * поэтому отказ — здесь, а не в глубине цикла.
 */
export function catalogProblems(types: readonly PartType[]): string[] {
  const problems: string[] = [];
  if (types.length === 0) {
    problems.push('Каталог пуст: нужен хотя бы один тип детали.');
    return problems;
  }

  const seen = new Set<string>();
  for (const type of types) {
    if (type.id.trim().length === 0) {
      problems.push('У типа пустой id.');
      continue;
    }
    if (seen.has(type.id)) {
      problems.push(`Тип «${type.id}» встречается дважды.`);
    }
    seen.add(type.id);
    if (type.name.trim().length === 0) {
      problems.push(`У типа «${type.id}» пустое название.`);
    }
    if (type.route.length === 0) {
      problems.push(`У типа «${type.id}» пустой маршрут.`);
      continue;
    }

    const areas = new Set<string>();
    for (const step of type.route) {
      const label = `тип «${type.id}», участок «${step.areaId}»`;
      if (!AREAS.some((area) => area.areaId === step.areaId)) {
        problems.push(`${label}: такого участка нет в цехе.`);
        continue;
      }
      if (areas.has(step.areaId)) {
        problems.push(`${label}: участок встречается в маршруте дважды.`);
      }
      areas.add(step.areaId);

      try {
        assertRouteStep(step);
      } catch (caught: unknown) {
        problems.push(`${label}: ${caught instanceof Error ? caught.message : 'класс шага не совпал.'}`);
      }

      const area = areaById(step.areaId);
      // Склад ничего не обрабатывает: норма ноль — это его норма, а не ошибка.
      if (area.role.role !== 'warehouse' && !(step.baseMinutes > 0)) {
        problems.push(`${label}: норма должна быть больше нуля.`);
      }
      if (!Number.isFinite(step.baseMinutes) || step.baseMinutes < 0) {
        problems.push(`${label}: норма должна быть конечным числом не меньше нуля.`);
      }
      if (!Number.isFinite(step.spread) || step.spread < 0 || step.spread >= 1) {
        problems.push(`${label}: разброс задаётся долей от нуля до единицы.`);
      }
      if (step.effort !== null) {
        if (!UNIT_KINDS.includes(step.effort.kind)) {
          problems.push(`${label}: неизвестная единица трудоёмкости «${String(step.effort.kind)}».`);
        } else if (!(step.effort.amount > 0)) {
          problems.push(`${label}: трудоёмкость должна быть больше нуля.`);
        }
      }
    }

    // Печь в маршруте должна существовать в цехе: садка — единица мощности.
    const hasCharge = type.route.some((step) => step.machineClass === 'charge');
    if (hasCharge) {
      const furnace = AREAS.some(
        (area) => area.role.role === 'processing' && area.role.machineClass === 'charge',
      );
      if (!furnace) {
        problems.push(`Тип «${type.id}» требует печи, а участка класса charge в цехе нет.`);
      }
    }
  }

  return problems;
}

/** Количество по единице, известной в рантайме. */
function quantityOf(kind: UnitKind, amount: number): AnyQuantity {
  switch (kind) {
    case 'norm-hour':
      return quantity('norm-hour', amount);
    case 'machine-hour':
      return quantity('machine-hour', amount);
    case 'person-hour':
      return quantity('person-hour', amount);
    case 'furnace-hour':
      return quantity('furnace-hour', amount);
    case 'charge-day':
      return quantity('charge-day', amount);
  }
}

/** Разбор шага из файла: единица трудоёмкости приходит строкой. */
function stepFromJson(raw: unknown, where: string): PartRouteStep {
  if (typeof raw !== 'object' || raw === null) {
    throw new Error(`${where}: шаг должен быть объектом.`);
  }
  const row = raw as Record<string, unknown>;
  const areaId = row.areaId;
  const machineClass = row.machineClass;
  const baseMinutes = row.baseMinutes;
  const spread = row.spread;
  if (typeof areaId !== 'string') {
    throw new Error(`${where}: у шага нет участка.`);
  }
  if (machineClass !== null && typeof machineClass !== 'string') {
    throw new Error(`${where}: класс шага задаётся строкой или null.`);
  }
  if (typeof machineClass === 'string' && !MACHINE_CLASSES.includes(machineClass as MachineClass)) {
    throw new Error(`${where}: неизвестный класс шага «${machineClass}».`);
  }
  if (typeof baseMinutes !== 'number') {
    throw new Error(`${where}: норма должна быть числом.`);
  }
  if (typeof spread !== 'number') {
    throw new Error(`${where}: разброс должен быть числом.`);
  }

  let effort: AnyQuantity | null = null;
  const rawEffort = row.effort;
  if (rawEffort !== null && rawEffort !== undefined) {
    if (typeof rawEffort !== 'object') {
      throw new Error(`${where}: трудоёмкость задаётся объектом или null.`);
    }
    const eff = rawEffort as Record<string, unknown>;
    if (typeof eff.kind !== 'string' || !UNIT_KINDS.includes(eff.kind as UnitKind)) {
      throw new Error(`${where}: неизвестная единица трудоёмкости «${String(eff.kind)}».`);
    }
    if (typeof eff.amount !== 'number') {
      throw new Error(`${where}: количество трудоёмкости должно быть числом.`);
    }
    // Единица известна только в рантайме: собираем значение по каждой единице
    // отдельно, чтобы сохранить инвариант Quantity<K>.
    const kind = eff.kind as UnitKind;
    const amount = eff.amount;
    effort = quantityOf(kind, amount);
  }

  return {
    machineClass: (machineClass as MachineClass | null) ?? null,
    areaId,
    baseMinutes,
    spread,
    effort,
  };
}

/**
 * Чтение каталога из файла.
 *
 * Ошибка чтения или разбора — исключение с причиной, а не тихий откат на
 * константу: молча работать не тем каталогом, который директор видит в файле,
 * хуже, чем отказать.
 */
export function readCatalog(file: string = CATALOG_FILE): PartTypeCatalog {
  if (!fs.existsSync(file)) {
    return defaultCatalog();
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(fs.readFileSync(file, 'utf8'));
  } catch (caught: unknown) {
    throw new Error(`Каталог типов не читается: ${caught instanceof Error ? caught.message : 'ошибка разбора'}.`);
  }
  if (typeof parsed !== 'object' || parsed === null || !Array.isArray((parsed as { types?: unknown }).types)) {
    throw new Error('Каталог типов: ожидался объект с полем «types».');
  }
  const rows = (parsed as { types: unknown[] }).types;
  const types: PartType[] = rows.map((raw, index) => {
    const where = `тип №${index + 1}`;
    if (typeof raw !== 'object' || raw === null) {
      throw new Error(`${where}: ожидался объект.`);
    }
    const row = raw as Record<string, unknown>;
    if (typeof row.id !== 'string' || row.id.trim().length === 0) {
      throw new Error(`${where}: нет id.`);
    }
    if (typeof row.name !== 'string' || row.name.trim().length === 0) {
      throw new Error(`${where}: нет названия.`);
    }
    if (!Array.isArray(row.route)) {
      throw new Error(`тип «${row.id}»: ожидался список шагов «route».`);
    }
    const route = row.route.map((step, stepIndex) => stepFromJson(step, `тип «${row.id}», шаг №${stepIndex + 1}`));
    return { id: row.id, name: row.name, route };
  });

  const problems = catalogProblems(types);
  if (problems.length > 0) {
    throw new Error(`Каталог типов рассогласован:\n- ${problems.join('\n- ')}`);
  }
  return { source: 'file', types };
}

/** Запись каталога в файл. Сначала проверка, потом запись. */
export function writeCatalog(types: readonly PartType[], file: string = CATALOG_FILE): void {
  const problems = catalogProblems(types);
  if (problems.length > 0) {
    throw new Error(`Каталог типов рассогласован:\n- ${problems.join('\n- ')}`);
  }
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const body = {
    note: 'Каталог типов деталей. Маршрут принадлежит типу. Правится редактором на экране «Типы».',
    types,
  };
  fs.writeFileSync(file, `${JSON.stringify(body, null, 2)}\n`, 'utf8');
}

/** Поиск типа в переданном каталоге. */
export function typeOf(types: readonly PartType[], typeId: string): PartType {
  const found = types.find((type) => type.id === typeId);
  if (found === undefined) {
    throw new Error(`Тип детали «${typeId}» не найден в каталоге.`);
  }
  return found;
}
