/**
 * Новая партия: сброс — это новая сессия с теми же параметрами.
 *
 * Очистка текущей сессии не делается: всё состояние партии выводится из
 * решений и прогона, и стирание журнала задним числом дало бы второй способ
 * получить минуту 0. Новая сессия получает минуту 0 по построению, а старая
 * остаётся доступной по id — запись партии не теряется на сервере.
 */
import type { PlayState } from './session.ts';

export interface NewGameParams {
  readonly seed: number;
  readonly level: string;
  readonly overlay: string;
  /** Горизонт текущей партии. Передаётся явно: иначе сервер возьмёт своё значение. */
  readonly horizonShifts: number;
}

export interface NewGameSession {
  readonly id: string;
  readonly horizonShifts: number;
  readonly minutesPerSecond: number;
}

/**
 * Состояние каркаса для начатой заново партии.
 * Экран — кабинет: после сброса первое осмысленное действие — взять заказ.
 */
export function freshPlayState(created: NewGameSession): PlayState {
  return {
    sessionId: created.id,
    viewShift: 0,
    serverShift: 0,
    shiftCount: created.horizonShifts,
    endless: true,
    screen: 'office',
    minute: 0,
    playing: false,
    minutesPerSecond: created.minutesPerSecond,
    // Просмотр записи сбрасывается: иначе кабинет новой партии запретил бы
    // решения, и сброс из записи оставил бы игру неиграбельной.
    playback: false,
  };
}

/** Какие параметры уходят в новую сессию. Партия всегда бесконечная. */
export function newGameInput(params: NewGameParams): NewGameParams & { readonly endless: true } {
  return {
    seed: params.seed,
    level: params.level,
    overlay: params.overlay,
    horizonShifts: params.horizonShifts,
    endless: true,
  };
}

/** Текст подтверждения. Запись предупреждается до сброса, а не после. */
export const NEW_GAME_QUESTION = 'Текущая партия будет сброшена. Несохранённая запись потеряется.';
