/**
 * Подпись срока: «1 смена», «2 смены», «5 смен».
 * Отдельный модуль, а не функция в экране: её проверяет тест, а .tsx
 * в node-тест не импортируется.
 */
export function shiftWord(count: number): string {
  const tail = Math.abs(count) % 100;
  if (tail >= 11 && tail <= 14) {
    return `${count} смен`;
  }
  const last = Math.abs(count) % 10;
  if (last === 1) {
    return `${count} смена`;
  }
  if (last >= 2 && last <= 4) {
    return `${count} смены`;
  }
  return `${count} смен`;
}
