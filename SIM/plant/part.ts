import { instant, type SimInstant } from '../contract/time.ts';
import { PART_TYPES, areaById, partTypeById, routeStepOf, type PartType } from './stand.ts';

/**
 * Состояние детали. Шесть значений из ТЗ, плюс «в отрыве» — деталь ушла из
 * партии в отрывную карту и своего маршрута в партии больше не проходит.
 */
export type PartStatus =
  /** Появилась, но ворота закрыты: нет материала, КД или предыдущего шага. */
  | 'not-ready'
  /** Готова встать в очередь участка. */
  | 'ready'
  /** Взята ресурсом: станок, человек или садка печи. */
  | 'running'
  /** Передана на следующий участок маршрута. */
  | 'transferred'
  /** Признана браком. Дальше не идёт. */
  | 'scrap'
  /** Дошла до склада ГП. */
  | 'stock'
  /** Заказчик забрал со склада: деталь покинула завод. */
  | 'shipped'
  /** Перенесена отрывом в отрывную карту. */
  | 'apart';

/** Одно событие истории детали. История — часть модели, а не только след. */
export interface PartEvent {
  readonly at: SimInstant;
  readonly type: 'appeared' | 'ready' | 'started' | 'closed' | 'scrap' | 'stock' | 'shipped' | 'apart';
  readonly areaId: string | null;
  /**
   * Шаг маршрута на момент события.
   *
   * Хранится в событии, а не читается из детали: у детали `sequence` — текущий
   * шаг, и история, собранная из него, показывала бы последний шаг у всех
   * событий. По этой же причине шаг попал в след.
   */
  readonly sequence: number;
  readonly note: string;
}

/**
 * Деталь — самостоятельный объект со своим id, типом и историей.
 *
 * Тип читается с детали, а не с партии: маршрут и нормы живут в типе.
 * Партия группирует детали и несёт срок, приоритет и отрыв.
 */
export interface Part {
  readonly id: string;
  readonly typeId: string;
  readonly batchId: string;
  readonly status: PartStatus;
  /** Номер шага маршрута типа, на котором деталь сейчас. Склад — последний. */
  readonly sequence: number;
  readonly areaId: string | null;
  /** Момент готовности на текущем участке. Пусто, пока ворота закрыты. */
  readonly readyAt: SimInstant | null;
  /** Момент взятия ресурсом. */
  readonly startedAt: SimInstant | null;
  readonly history: readonly PartEvent[];
}

export function requireType(part: Part, types: readonly PartType[] = PART_TYPES): PartType {
  return partTypeById(part.typeId, types);
}

/** Маршрут детали: массив шагов её типа. */
export function routeOf(part: Part, types: readonly PartType[] = PART_TYPES): PartType['route'] {
  return requireType(part, types).route;
}

/** Последний шаг маршрута — склад. */
export function isLastStep(part: Part, types: readonly PartType[] = PART_TYPES): boolean {
  return part.sequence >= routeOf(part, types).length - 1;
}

/** Участок следующего шага маршрута. null — деталь на последнем шаге. */
export function nextAreaOf(part: Part, types: readonly PartType[] = PART_TYPES): string | null {
  const route = routeOf(part, types);
  const next = route[part.sequence + 1];
  return next === undefined ? null : next.areaId;
}

/**
 * Создание деталей партии.
 *
 * Одна партия — детали одного типа. Это правило стенда, а не структуры:
 * тип всё равно хранится на каждой детали, поэтому смешанная партия моделью
 * не запрещена.
 *
 * id детали включает id партии и номер штуки: так он стабилен между
 * прогонами и от него можно считать разброс длительности.
 */
export function createParts(
  batchId: string,
  typeId: string,
  count: number,
  at: SimInstant,
  types: readonly PartType[] = PART_TYPES,
): readonly Part[] {
  if (!Number.isInteger(count) || count <= 0) {
    throw new Error('Партия создаётся из целого положительного числа деталей.');
  }
  const type = partTypeById(typeId, types);
  const first = type.route[0];
  if (first === undefined) {
    throw new Error(`У типа «${typeId}» пустой маршрут.`);
  }
  const parts: Part[] = [];
  for (let index = 0; index < count; index += 1) {
    const id = `${batchId}-д${index + 1}`;
    parts.push({
      id,
      typeId,
      batchId,
      status: 'not-ready',
      sequence: 0,
      areaId: first.areaId,
      readyAt: null,
      startedAt: null,
      history: [{ at, type: 'appeared', areaId: first.areaId, sequence: 0, note: `создана на «${first.areaId}»` }],
    });
  }
  return parts;
}

/** Добавление события в историю. История только дописывается. */
export function withEvent(part: Part, event: PartEvent): Part {
  return { ...part, history: [...part.history, event] };
}

/** Готова ли деталь встать в очередь. */
export function makeReady(part: Part, at: SimInstant, areaId: string): Part {
  if (part.status !== 'not-ready') {
    throw new Error(`Деталь «${part.id}» не в состоянии «не готова».`);
  }
  return withEvent(
    { ...part, status: 'ready', readyAt: at, areaId },
    { at, type: 'ready', areaId, sequence: part.sequence, note: 'встала в очередь' },
  );
}

/** Взятие ресурсом. */
export function takeRunning(part: Part, at: SimInstant, areaId: string): Part {
  if (part.status !== 'ready') {
    throw new Error(`Взять можно только готовую деталь, а «${part.id}» в состоянии «${part.status}».`);
  }
  return withEvent(
    { ...part, status: 'running', startedAt: at, areaId },
    { at, type: 'started', areaId, sequence: part.sequence, note: 'взята ресурсом' },
  );
}

/**
 * Закрытие на участке: деталь передана дальше, признана браком или пришла
 * на склад. Следующий шаг берётся из маршрута её типа.
 */
export function closeOnArea(
  part: Part,
  at: SimInstant,
  areaId: string,
  scrap: boolean,
  types: readonly PartType[] = PART_TYPES,
): Part {
  if (part.status !== 'running') {
    throw new Error(`Закрывается только деталь в работе, а «${part.id}» в состоянии «${part.status}».`);
  }
  if (scrap) {
    return withEvent(
      { ...part, status: 'scrap', areaId },
      { at, type: 'scrap', areaId, sequence: part.sequence, note: 'признана браком' },
    );
  }
  // Склад — это роль участка, а не отсутствие следующего шага. Так деталь не
  // попадёт на склад, если её маршрут просто закончился на обработке.
  if (areaById(areaId).role.role === 'warehouse') {
    return withEvent(
      { ...part, status: 'stock', areaId },
      { at, type: 'stock', areaId, sequence: part.sequence, note: 'на складе' },
    );
  }
  const route = routeOf(part, types);
  const next = route[part.sequence + 1];
  if (next === undefined) {
    throw new Error(`У детали «${part.id}» маршрут кончился на участке «${areaId}», а склада в нём нет.`);
  }
  const closed = withEvent(
    { ...part, status: 'transferred', areaId },
    { at, type: 'closed', areaId, sequence: part.sequence, note: 'передана дальше' },
  );
  return {
    ...closed,
    status: 'not-ready',
    sequence: part.sequence + 1,
    areaId: next.areaId,
    readyAt: null,
    startedAt: null,
  };
}

/** Отрыв: деталь уходит в отрывную карту и своего маршрута не проходит. */
export function tearOffPart(part: Part, at: SimInstant): Part {
  if (part.status === 'stock' || part.status === 'scrap' || part.status === 'apart') {
    throw new Error(`Деталь «${part.id}» уже не в партии: «${part.status}».`);
  }
  return withEvent(
    { ...part, status: 'apart' },
    { at, type: 'apart', areaId: part.areaId, sequence: part.sequence, note: 'перенесена отрывом' },
  );
}

/** Сколько деталь пролежала на минуту: от готовности до взятия или до минуты. */
export function waitedMinutes(part: Part, now: SimInstant): number {
  if (part.readyAt === null) {
    return 0;
  }
  const until = part.startedAt ?? now;
  return Math.max(0, until - part.readyAt);
}

/** Проверка: тип детали есть в каталоге и участок входит в его маршрут. */
export function assertPartInRoute(part: Part, types: readonly PartType[] = PART_TYPES): void {
  if (part.areaId === null) {
    return;
  }
  const type = requireType(part, types);
  if (routeStepOf(type, part.areaId) === null) {
    throw new Error(`Деталь «${part.id}» стоит на участке «${part.areaId}», которого нет в маршруте «${type.id}».`);
  }
}

/** Все типы стенда с маршрутами — для проверок и реестра. */
export function catalogTypes(): readonly PartType[] {
  return PART_TYPES;
}

export const START_OF_RUN: SimInstant = instant(0);
