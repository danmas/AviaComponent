import { quantity, type AnyQuantity, type UnitKind } from '../contract/units.ts';

export type Evidence = 'confirmed' | 'limitation' | 'hypothesis' | 'model';

/**
 * Класс станка — алгоритм обработки.
 * discrete — одна деталь, charge — садка, personnel — одна деталь в пределах
 * смены, cooperation — внешний срок. Новый способ обработки — новый класс.
 */
export type MachineClass = 'discrete' | 'charge' | 'personnel' | 'cooperation';

export type Schedule = 'queue' | 'charge-day' | 'shift' | 'external-lead';

export type AreaRole =
  | { readonly role: 'processing'; readonly machineClass: MachineClass; readonly schedule: Schedule }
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
  /**
   * Таймер набора садки. Печь ждёт полный комплект, но не дольше этого срока
   * от первой детали в очереди — иначе деталь, пришедшая после основной волны,
   * не дождётся комплекта никогда и встанет навсегда.
   *
   * Срок равен длительности самой садки: за сутки ожидания подходит ровно
   * столько деталей, сколько успевает выпустить предыдущий участок.
   */
  chargeGatherMinutes: 1440,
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

export function scheduleOf(machineClass: MachineClass): Schedule {
  switch (machineClass) {
    case 'discrete':
      return 'queue';
    case 'charge':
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
    role: { role: 'processing', machineClass: 'discrete', schedule: 'queue' },
    decidesFitness: false,
    evidence: 'confirmed',
    evidenceNote: 'Участок карты. Класс discrete: два станка, одна очередь участка.',
  },
  {
    areaId: 'area-mill',
    areaName: 'Фрезерная',
    role: { role: 'processing', machineClass: 'discrete', schedule: 'queue' },
    decidesFitness: false,
    evidence: 'confirmed',
    evidenceNote: 'Участок карты. Один станок класса discrete.',
  },
  {
    areaId: 'area-heat',
    areaName: 'Термообработка',
    role: { role: 'processing', machineClass: 'charge', schedule: 'charge-day' },
    decidesFitness: false,
    evidence: 'confirmed',
    evidenceNote: 'Печь — станок класса charge. Срок садки — одни сутки от первой посадки.',
  },
  {
    areaId: 'area-bench',
    areaName: 'Слесарная',
    role: { role: 'processing', machineClass: 'personnel', schedule: 'shift' },
    decidesFitness: false,
    evidence: 'hypothesis',
    evidenceNote: 'Тип «персонал» в документах есть. Поимённая привязка слесарной к персоналу не найдена.',
  },
  {
    areaId: 'area-test',
    areaName: 'Испытательная',
    role: { role: 'processing', machineClass: 'personnel', schedule: 'shift' },
    decidesFitness: true,
    evidence: 'hypothesis',
    evidenceNote: 'Годность решается на испытаниях: класс станка — personnel.',
  },
  {
    areaId: 'area-final',
    areaName: 'Окончательный контроль',
    role: { role: 'processing', machineClass: 'personnel', schedule: 'shift' },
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

/**
 * Тип станка — атрибуты, не алгоритм.
 *
 * `speed` на стенде может отличаться от единицы. Норму детали она не умножает:
 * `baseMinutes` шага берётся из типа детали. Поле есть, чтобы это было видно
 * и чтобы тест мог отличить «скорость задана» от «скорости нет».
 *
 * `chargePieces` — ёмкость садки. Только у класса `charge`.
 */
export interface MachineType {
  readonly id: string;
  readonly name: string;
  readonly speed: number;
  readonly chargePieces: number | null;
}

export const MACHINE_TYPES: readonly MachineType[] = [
  { id: 'type-turn-a', name: 'Токарный ЧПУ А', speed: 1, chargePieces: null },
  { id: 'type-turn-b', name: 'Токарный ЧПУ Б', speed: 2, chargePieces: null },
  { id: 'type-mill', name: 'Фрезерный', speed: 1, chargePieces: null },
  { id: 'type-heat', name: 'Печь', speed: 1, chargePieces: PLANT_STAND.furnaceChargePieces },
  { id: 'type-bench', name: 'Слесарный пост', speed: 1, chargePieces: null },
  { id: 'type-test', name: 'Испытательный пост', speed: 1, chargePieces: null },
  { id: 'type-final', name: 'Пост контроля', speed: 1, chargePieces: null },
];

/** Паспорт станка. Участок держит список таких паспортов, не один ресурс. */
export interface MachinePassport {
  readonly id: string;
  readonly areaId: string;
  readonly machineClass: MachineClass;
  readonly typeId: string;
}

/**
 * Каталог стенда. На токарной два станка одного класса и разных типов.
 * Порядок массива прогону не важен: движок обходит станки по возрастанию id.
 */
export const MACHINES: readonly MachinePassport[] = [
  { id: 'area-cnc-turn-1', areaId: 'area-cnc-turn', machineClass: 'discrete', typeId: 'type-turn-a' },
  { id: 'area-cnc-turn-2', areaId: 'area-cnc-turn', machineClass: 'discrete', typeId: 'type-turn-b' },
  { id: 'area-mill-1', areaId: 'area-mill', machineClass: 'discrete', typeId: 'type-mill' },
  { id: 'area-heat-1', areaId: 'area-heat', machineClass: 'charge', typeId: 'type-heat' },
  { id: 'area-bench-1', areaId: 'area-bench', machineClass: 'personnel', typeId: 'type-bench' },
  { id: 'area-test-1', areaId: 'area-test', machineClass: 'personnel', typeId: 'type-test' },
  { id: 'area-final-1', areaId: 'area-final', machineClass: 'personnel', typeId: 'type-final' },
];

export function machineTypeById(typeId: string): MachineType {
  const found = MACHINE_TYPES.find((type) => type.id === typeId);
  if (!found) {
    throw new Error(`Тип станка «${typeId}» не найден в каталоге стенда.`);
  }
  return found;
}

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
  /** Требуемый класс. У склада станка нет — null. Id станка и тип станка в шаге не живут. */
  readonly machineClass: MachineClass | null;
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
      { machineClass: 'discrete', areaId: 'area-cnc-turn', baseMinutes: 60, spread: 0.1, effort: quantity('machine-hour', 1) },
      { machineClass: 'discrete', areaId: 'area-mill', baseMinutes: 60, spread: 0.1, effort: quantity('machine-hour', 1) },
      { machineClass: 'charge', areaId: 'area-heat', baseMinutes: 1440, spread: 0, effort: quantity('charge-day', 1) },
      { machineClass: 'personnel', areaId: 'area-bench', baseMinutes: 90, spread: 0.1, effort: quantity('person-hour', 1.5) },
      { machineClass: 'personnel', areaId: 'area-test', baseMinutes: 60, spread: 0.1, effort: quantity('person-hour', 1) },
      { machineClass: 'personnel', areaId: 'area-final', baseMinutes: 30, spread: 0.1, effort: quantity('person-hour', 0.5) },
      { machineClass: null, areaId: 'area-fg', baseMinutes: 0, spread: 0, effort: null },
    ],
  },
  {
    id: 'тип-2',
    name: 'Корпус литой',
    route: [
      { machineClass: 'discrete', areaId: 'area-cnc-turn', baseMinutes: 60, spread: 0.1, effort: quantity('machine-hour', 1) },
      { machineClass: 'discrete', areaId: 'area-mill', baseMinutes: 60, spread: 0.1, effort: quantity('machine-hour', 1) },
      { machineClass: 'personnel', areaId: 'area-bench', baseMinutes: 90, spread: 0.1, effort: quantity('person-hour', 1.5) },
      { machineClass: 'personnel', areaId: 'area-test', baseMinutes: 60, spread: 0.1, effort: quantity('person-hour', 1) },
      { machineClass: 'personnel', areaId: 'area-final', baseMinutes: 30, spread: 0.1, effort: quantity('person-hour', 0.5) },
      { machineClass: null, areaId: 'area-fg', baseMinutes: 0, spread: 0, effort: null },
    ],
  },
  {
    id: 'тип-3',
    name: 'Втулка',
    route: [
      { machineClass: 'discrete', areaId: 'area-cnc-turn', baseMinutes: 90, spread: 0.1, effort: quantity('machine-hour', 1.5) },
      { machineClass: 'charge', areaId: 'area-heat', baseMinutes: 1440, spread: 0, effort: quantity('charge-day', 1) },
      { machineClass: 'personnel', areaId: 'area-bench', baseMinutes: 90, spread: 0.1, effort: quantity('person-hour', 1.5) },
      { machineClass: 'personnel', areaId: 'area-final', baseMinutes: 30, spread: 0.1, effort: quantity('person-hour', 0.5) },
      { machineClass: null, areaId: 'area-fg', baseMinutes: 0, spread: 0, effort: null },
    ],
  },
];

export function partTypeById(typeId: string, types: readonly PartType[] = PART_TYPES): PartType {
  const found = types.find((type) => type.id === typeId);
  if (!found) {
    throw new Error(`Тип детали «${typeId}» не найден в каталоге.`);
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
  return area.role.machineClass === 'charge' ? 'charge-day' : null;
}

/**
 * Участок обработки — от одного до двух станков одного класса.
 * Склад станков не содержит. Смешение классов отвергается.
 */
export function assertAreaMachines(area: Area, machines: readonly MachinePassport[]): void {
  const own = machines.filter((machine) => machine.areaId === area.areaId);
  if (area.role.role === 'warehouse') {
    if (own.length > 0) {
      throw new Error(`Склад «${area.areaName}» не содержит станков.`);
    }
    return;
  }
  if (own.length < 1 || own.length > 2) {
    throw new Error(`Участок «${area.areaName}» должен содержать от одного до двух станков.`);
  }
  const classes = new Set(own.map((machine) => machine.machineClass));
  if (classes.size !== 1) {
    throw new Error(`Смешение классов на участке «${area.areaName}» отвергнуто.`);
  }
  const only = own[0]?.machineClass;
  if (only !== area.role.machineClass) {
    throw new Error(`Класс станков участка «${area.areaName}» не совпал с классом участка.`);
  }
}

/** Шаг называет класс участка. Несовпадение отвергается при сборке маршрута. */
export function assertRouteStep(step: Pick<PartRouteStep, 'areaId' | 'machineClass'>): void {
  const area = areaById(step.areaId);
  if (area.role.role === 'warehouse') {
    if (step.machineClass !== null) {
      throw new Error(`Склад «${area.areaName}» не требует станка.`);
    }
    return;
  }
  if (step.machineClass !== area.role.machineClass) {
    throw new Error(`Класс шага «${String(step.machineClass)}» не совпал с классом участка «${area.areaId}».`);
  }
}

/** Каталог стенда: участки, станки и маршруты согласованы. */
export function assertStandCatalog(
  areas: readonly Area[] = AREAS,
  machines: readonly MachinePassport[] = MACHINES,
  types: readonly PartType[] = PART_TYPES,
): void {
  for (const area of areas) {
    assertAreaMachines(area, machines);
  }
  const known = new Set(areas.map((area) => area.areaId));
  for (const machine of machines) {
    if (!known.has(machine.areaId)) {
      throw new Error(`Станок «${machine.id}» ссылается на неизвестный участок.`);
    }
    const type = machineTypeById(machine.typeId);
    if (machine.machineClass === 'charge' && type.chargePieces === null) {
      throw new Error(`У станка «${machine.id}» класса charge нет ёмкости садки.`);
    }
    if (machine.machineClass !== 'charge' && type.chargePieces !== null) {
      throw new Error(`Ёмкость садки задана станку «${machine.id}» не класса charge.`);
    }
  }
  for (const type of types) {
    for (const step of type.route) {
      assertRouteStep(step);
    }
  }
}
