/**
 * Подпись экрана. Игровой цех не показывает уровень, помеху и seed стенда.
 */
export function shopCaption(
  variant: 'game' | 'stand',
  level: string,
  overlay: string,
  seed: number,
): string | null {
  if (variant === 'game') {
    return null;
  }
  return `уровень ${level} · помеха ${overlay} · seed ${seed}`;
}
