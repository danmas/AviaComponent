import { routeStepOf, partTypeById, type PartType } from './stand.ts';

/**
 * Детерминированный разброс длительности.
 *
 * Считается хешем от seed прогона и id детали, а не из общего генератора:
 * последовательность генератора не сдвигается, порядок обработки не влияет
 * на норму, и один и тот же seed даёт одинаковое время при любом прогоне.
 *
 * Возвращает число из полуинтервала [0, 1).
 */
function hashFraction(seed: number, key: string): number {
  // FNV-1a по строке «seed:id», затем смешивание, чтобы младшие биты не
  // повторялись у деталей одной партии.
  let hash = 0x811c9dc5 ^ (seed >>> 0);
  for (let index = 0; index < key.length; index += 1) {
    hash ^= key.charCodeAt(index);
    hash = Math.imul(hash, 0x01000193) >>> 0;
  }
  hash ^= hash >>> 16;
  hash = Math.imul(hash, 0x7feb352d) >>> 0;
  hash ^= hash >>> 15;
  hash = Math.imul(hash, 0x846ca68b) >>> 0;
  hash ^= hash >>> 16;
  return (hash >>> 0) / 4294967296;
}

/**
 * Время, которое участок занят одной деталью.
 *
 * Берётся из нормы типа детали. Скорость типа станка сюда не входит и норму
 * не умножает.
 *
 * = база типа ± разброс, округлённое до целых минут и не меньше одной минуты.
 * Участок без нормы (склад) и печь разброса не получают:
 *   - склад ничего не обрабатывает;
 *   - садка идёт сутки от первой посадки, её время задано правилом стенда,
 *     а не нормой типа.
 */
export function durationFor(type: PartType, partId: string, areaId: string, seed: number): number {
  const step = routeStepOf(type, areaId);
  if (step === null) {
    throw new Error(`Участок «${areaId}» не входит в маршрут типа «${type.id}».`);
  }
  if (step.baseMinutes <= 0) {
    throw new Error(`У типа «${type.id}» на участке «${areaId}» нет нормы.`);
  }
  if (step.spread <= 0) {
    return step.baseMinutes;
  }
  // Разброс симметричный: доля уводит базу в обе стороны на spread.
  const shifted = 1 + step.spread * (2 * hashFraction(seed, `${seed}:${partId}:${areaId}`) - 1);
  const minutes = Math.round(step.baseMinutes * shifted);
  return Math.max(1, minutes);
}

/** Норма без разброса — для отчётов и эталонов. */
export function baseMinutesFor(typeId: string, areaId: string): number {
  const type = partTypeById(typeId);
  const step = routeStepOf(type, areaId);
  if (step === null) {
    throw new Error(`Участок «${areaId}» не входит в маршрут типа «${typeId}».`);
  }
  return step.baseMinutes;
}
