/**
 * Минута цеха игры. Время идёт вперёд и не откатывается: экран показывает
 * текущую минуту партии, ползунка нет. Прокрутка живёт только на движении.
 */
import { SHIFT_MINUTES } from './office-view.ts';

/**
 * Минута партии для цеха: в пределах горизонта, целая, без отката назад.
 * `previous` нужен, чтобы показание не уменьшалось — время в производстве
 * не идёт вспять, даже если часы проигрывания дёрнулись назад.
 */
export function shopMinute(
  minute: number,
  shiftCount: number,
  previous: number | null = null,
): number {
  const horizonEnd = Math.max((shiftCount - 1) * SHIFT_MINUTES + SHIFT_MINUTES - 1, 0);
  const clamped = Math.min(Math.max(0, Math.floor(minute)), horizonEnd);
  if (previous === null) {
    return clamped;
  }
  return Math.max(clamped, Math.min(previous, horizonEnd));
}

/** Смена, на которой стоит минута. Целое от деления, без округления вверх. */
export function shiftOfMinute(minute: number): number {
  return Math.floor(minute / SHIFT_MINUTES);
}

/** Подпись цеха: минута и смена. Ползунка нет. */
export function shopMinuteLabel(minute: number): string {
  return `минута ${minute} · смена ${shiftOfMinute(minute)}`;
}
