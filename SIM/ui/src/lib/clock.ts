/**
 * Ход минуты. Скорость приходит снаружи: экран её не хранит.
 * Пауза возвращает ту же минуту.
 */
export function nextMinute(
  minute: number,
  elapsedMs: number,
  minutesPerSecond: number,
  playing: boolean,
): number {
  if (!playing || elapsedMs <= 0 || minutesPerSecond <= 0) {
    return minute;
  }
  return minute + (elapsedMs / 1000) * minutesPerSecond;
}
