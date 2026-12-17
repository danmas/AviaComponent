/**
 * Подписи записей на проигрывателе.
 *
 * Числа в подписях считаются из открытой записи, а не пишутся руками. Замер: на
 * кнопке стояло «FILM-PLAYER (игрок, 100 смен)» при 62 сменах в файле, а в
 * подсказке — «267 заказов» при 116. Рукописное число устаревает молча: файл
 * пересобрали, подпись осталась.
 *
 * Когда запись не открыта, число не пишется вовсе: чужое число или ноль соврали
 * бы сильнее, чем отсутствие числа.
 */

/** Вид открытой записи. `custom` — загруженный файл. */
export type DatasetKey = 'trace' | 'film' | 'player' | 'custom';

export interface PlayerLabelParams {
  readonly activeDatasetKey: DatasetKey;
  /** Идёт загрузка партии игрока: файл большой, показывает ожидание. */
  readonly playerLoading: boolean;
  /** Смен в открытой записи. */
  readonly shiftCount: number;
  /** Заказов в открытой записи. */
  readonly orderCount: number;
}

/**
 * Надпись на кнопке записи игрока.
 *
 * Смены берутся из записи только когда она открыта: на кнопке другой записи
 * число смен партии игрока было бы про чужой файл.
 */
export function playerButtonLabel(params: PlayerLabelParams): string {
  if (params.playerLoading) return 'FILM-PLAYER …';
  if (params.activeDatasetKey !== 'player') return 'FILM-PLAYER (игрок)';
  return `FILM-PLAYER (игрок, ${params.shiftCount} смен)`;
}

/** Подсказка на кнопке записи игрока: смены и заказы открытой записи. */
export function playerButtonTitle(params: PlayerLabelParams): string {
  if (params.activeDatasetKey !== 'player') return 'Партия, сыгранная игроком';
  return `Партия, сыгранная игроком: ${params.shiftCount} смен, ${params.orderCount} заказов`;
}
