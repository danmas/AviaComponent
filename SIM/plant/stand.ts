import { quantity, type AnyQuantity, type UnitKind } from '../contract/units.ts';

export type Evidence = 'confirmed' | 'limitation' | 'hypothesis' | 'model';

export type ResourceKind = 'machines' | 'furnaces' | 'personnel' | 'cooperation';

export type Schedule = 'queue' | 'charge-day' | 'shift' | 'external-lead';

export type AreaRole =
  | { readonly role: 'processing'; readonly resourceKind: ResourceKind; readonly schedule: Schedule }
  | { readonly role: 'warehouse' };

/**
 * Паспорт участка. Не содержит времени обработки: время — свойство типа
 * детали, а не участка. Один участок обрабатывает разные типы с разной
 * скоростью, поэтому норма живёт в маршруте типа.
 */
export interface Area {
  readonly areaId: string;
  readonly areaName: string;
  readonly role: AreaRole;
  /** Участок сам решает годность. Брак возникает здесь, а не константой на токарной. */
  readonly decidesFitness: boolean;
  readonly evidence: Evidence;
  readonly evidenceNote: string;
}

/**
 * Ёмкости стенда. Числа модельные: живой завод в стенд не копируется.
 * Садка — 8 штук: восемь деталей садятся вместе.
 * Это не паспорт цеха. Сутки садки по длительности не менялись.
 */
export const PLANT_STAND = {
  furnaceChargePieces: 8,
  resourcesPerArea: 1,
} as const;

/**
 * Брак на контроле — вероятность, что операция получит брак, и сколько штук.
 *
 * Правило задано двумя числами стенда, чтобы его можно было прочитать одной
 * строкой и не зависеть от размера партии:
 *   вероятность — доля операций, на которых контроль что-то находит;
 *   штук — сколько штук бракуется, если контроль сработал.
 *
 * С деталями операция несёт одну штуку, поэтому «сколько штук» здесь не
 * больше одной: брак — это бракованная деталь.
 *
 * Вероятность берётся из отдельного генератора контроля, поэтому брак разный
 * на разных seed и не сдвигает последовательность для занятости станков.
 */
export const CONTROL_SCRAP_CHANCE = 0.5;
export const CONTROL_SCRAP_PIECES = 1;

/**
 * Сколько штук бракует контроль.
 *
 * `draw` — число из полуинтервала [0, 1) от генератора контроля.
 * Если оно попало в вероятность, контроль находит `pieces` штук брака,
 * но не больше, чем пришло. Иначе брака нет.
 */
export function controlScrapFor(draw: number, portion: number, pieces = CONTROL_SCRAP_PIECES, chance = CONTROL_SCRAP_CHANCE): number {
  if (!(draw >= 0 && draw < 1)) {
    throw new Error('Генератор контроля вернул число вне полуинтервала [0, 1).');
  }
  if (!(chance >= 0 && chance <= 1)) {
    throw new Error('Вероятность брака контроля должна быть в отрезке [0, 1].');
  }
  if (!Number.isInteger(pieces) || pieces < 0) {
    throw new Error('Брак контроля должен быть целым числом штук.');
  }
  if (!Number.isInteger(portion) || portion <= 0) {
    throw new Error('Порция контроля должна быть целым положительным числом штук.');
  }
  if (draw >= chance) {
    return 0;
  }
  return Math.min(pieces, portion);
}

export function scheduleOf(kind: ResourceKind): Schedule {
  switch (kind) {
    case 'machines':
      return 'queue';
    case 'furnaces':
      return 'charge-day';
    case 'personnel':
      return 'shift';
    case 'cooperation':
      return 'external-lead';
  }
}

/**
 * Паспорта участков маршрута MVP.
 *
 * Здесь нет времени: `effort` ушёл в тип детали. Участок отвечает только за
 * то, чем он является — станки, печь, человек или склад.
 */
export const AREAS: readonly Area[] = [
  {
    areaId: 'area-cnc-turn',
    areaName: 'Токарная ЧПУ',
    role: { role: 'processing', resourceKind: 'machines', schedule: 'queue' },
    decidesFitness: false,
    evidence: 'confirmed',
    evidenceNote: 'Участок карты. Тип «станки», станок планируется очередью.',
  },
  {
    areaId: 'area-mill',
    areaName: 'Фрезерная',
    role: { role: 'processing', resourceKind: 'machines', schedule: 'queue' },
    decidesFitness: false,
    evidence: 'confirmed',
    evidenceNote: 'Участок карты. Очередь по фрезерным станкам есть в описании ёмкостной модели.',
  },
  {
    areaId: 'area-heat',
    areaName: 'Термообработка',
    role: { role: 'processing', resourceKind: 'furnaces', schedule: 'charge-day' },
    decidesFitness: false,
    evidence: 'confirmed',
    evidenceNote: 'Печь планируется садкой, срок садки — одни сутки.',
  },
  {
    areaId: 'area-bench',
    areaName: 'Слесарная',
    role: { role: 'processing', resourceKind: 'personnel', schedule: 'shift' },
    decidesFitness: false,
    evidence: 'hypothesis',
    evidenceNote: 'Тип «персонал» в документах есть. Поимённая привязка слесарной к персоналу не найдена.',
  },
  {
    areaId: 'area-test',
    areaName: 'Испытательная',
    role: { role: 'processing', resourceKind: 'personnel', schedule: 'shift' },
    decidesFitness: true,
    evidence: 'hypothesis',
    evidenceNote: 'Годность решается на испытаниях: тип роли участка — персонал.',
  },
  {
    areaId: 'area-final',
    areaName: 'Окончательный контроль',
    role: { role: 'processing', resourceKind: 'personnel', schedule: 'shift' },
    decidesFitness: true,
    evidence: 'limitation',
    evidenceNote: 'Годность решается на контроле. Отдельного рабочего места в документах нет.',
  },
  {
    areaId: 'area-fg',
    areaName: 'Склад ГП',
    role: { role: 'warehouse' },
    decidesFitness: false,
    evidence: 'confirmed',
    evidenceNote: 'Приёмка на склад ГП. Станка не занимает.',
  },
];

export function areaById(areaId: string): Area {
  const found = AREAS.find((area) => area.areaId === areaId);
  if (!found) {
    throw new Error(`Участок «${areaId}» не найден в паспортах стенда.`);
  }
  return found;
}

export function areaDecidesFitness(areaId: string): boolean {
  return AREAS.some((area) => area.areaId === areaId && area.decidesFitness);
}

/**
 * Шаг маршрута типа: участок и норма на ОДНУ деталь этого типа.
 *
 * `baseMinutes` — время, которое участок занят одной деталью. Это не время
 * партии: партия из семи деталей займёт участок семь раз.
 *
 * `spread` — доля разброса. Фактическое время детали = база ± разброс,
 * детерминированно от seed прогона и id детали. Ноль — без разброса.
 *
 * `effort` — основание нормы в единицах стенда. Нужно для отчёта «из чего
 * взято время» и для перевода в минуты. Участок без нормы (склад) — null.
 */
export interface PartRouteStep {
  readonly areaId: string;
  readonly baseMinutes: number;
  readonly spread: number;
  readonly effort: AnyQuantity | null;
}

/** Тип детали: маршрут и нормы живут здесь, а не на участке. */
export interface PartType {
  readonly id: string;
  readonly name: string;
  readonly route: readonly PartRouteStep[];
}

/**
 * Каталог типов стенда. Три типа с разными наборами участков.
 *
 * Нормы на общих участках намеренно разные: на токарной первый тип идёт
 * 60 минут, третий — 90. Это и проверяет правило «на одном участке разные
 * типы обрабатываются с разной длительностью».
 *
 * База на деталь взята как прежнее время операции на партию из 4 штук,
 * делённое на 4. Так загрузка участка не меняется: четыре детали занимают
 * станок те же 240 минут, что и раньше занимала партия.
 *
 * Печь — исключение. У неё `baseMinutes` равен сроку садки, а время не
 * умножается на число деталей: садка идёт сутки от первой посадки на всех
 * сидящих сразу. Это правило стенда, а не норма на деталь.
 */
export const PART_TYPES: readonly PartType[] = [
  {
    id: 'тип-1',
    name: 'Вал ступенчатый',
    route: [
      { areaId: 'area-cnc-turn', baseMinutes: 60, spread: 0.1, effort: quantity('machine-hour', 1) },
      { areaId: 'area-mill', baseMinutes: 60, spread: 0.1, effort: quantity('machine-hour', 1) },
      { areaId: 'area-heat', baseMinutes: 1440, spread: 0, effort: quantity('charge-day', 1) },
      { areaId: 'area-bench', baseMinutes: 90, spread: 0.1, effort: quantity('person-hour', 1.5) },
      { areaId: 'area-test', baseMinutes: 60, spread: 0.1, effort: quantity('person-hour', 1) },
      { areaId: 'area-final', baseMinutes: 30, spread: 0.1, effort: quantity('person-hour', 0.5) },
      { areaId: 'area-fg', baseMinutes: 0, spread: 0, effort: null },
    ],
  },
  {
    id: 'тип-2',
    name: 'Корпус литой',
    route: [
      { areaId: 'area-cnc-turn', baseMinutes: 60, spread: 0.1, effort: quantity('machine-hour', 1) },
      { areaId: 'area-mill', baseMinutes: 60, spread: 0.1, effort: quantity('machine-hour', 1) },
      { areaId: 'area-bench', baseMinutes: 90, spread: 0.1, effort: quantity('person-hour', 1.5) },
      { areaId: 'area-test', baseMinutes: 60, spread: 0.1, effort: quantity('person-hour', 1) },
      { areaId: 'area-final', baseMinutes: 30, spread: 0.1, effort: quantity('person-hour', 0.5) },
      { areaId: 'area-fg', baseMinutes: 0, spread: 0, effort: null },
    ],
  },
  {
    id: 'тип-3',
    name: 'Втулка',
    route: [
      { areaId: 'area-cnc-turn', baseMinutes: 90, spread: 0.1, effort: quantity('machine-hour', 1.5) },
      { areaId: 'area-heat', baseMinutes: 1440, spread: 0, effort: quantity('charge-day', 1) },
      { areaId: 'area-bench', baseMinutes: 90, spread: 0.1, effort: quantity('person-hour', 1.5) },
      { areaId: 'area-final', baseMinutes: 30, spread: 0.1, effort: quantity('person-hour', 0.5) },
      { areaId: 'area-fg', baseMinutes: 0, spread: 0, effort: null },
    ],
  },
];

export function partTypeById(typeId: string): PartType {
  const found = PART_TYPES.find((type) => type.id === typeId);
  if (!found) {
    throw new Error(`Тип детали «${typeId}» не найден в каталоге стенда.`);
  }
  return found;
}

/** Шаг маршрута типа на участке. Участка нет в маршруте — null. */
export function routeStepOf(type: PartType, areaId: string): PartRouteStep | null {
  return type.route.find((step) => step.areaId === areaId) ?? null;
}

/** Номер шага участка в маршруте типа. Склад — последний. */
export function sequenceOf(type: PartType, areaId: string): number {
  const index = type.route.findIndex((step) => step.areaId === areaId);
  if (index < 0) {
    throw new Error(`Участок «${areaId}» не входит в маршрут типа «${type.id}».`);
  }
  return index;
}

/**
 * Участки, которые тип проходит. Порядок — по первому появлению в любом
 * маршруте, чтобы реестр участков стенда не зависел от порядка типов.
 */
export function standAreaIds(): readonly string[] {
  return AREAS.map((area) => area.areaId);
}

/** Единица нормы участка. У склада нормы нет. */
export function effortUnitOf(areaId: string): UnitKind | null {
  const area = areaById(areaId);
  if (area.role.role !== 'processing') {
    return null;
  }
  return area.role.resourceKind === 'furnaces' ? 'charge-day' : null;
}
