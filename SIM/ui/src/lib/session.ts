/**
 * Состояние прогона общее для цеха, свода и разбора.
 * Переключение экрана не меняет сессию и смену и не создаёт новый прогон.
 */
export type ScreenId = 'shop' | 'dashboard' | 'review' | 'game' | 'work' | 'office' | 'stand' | 'types';

export interface PlayState {
  readonly sessionId: string;
  readonly viewShift: number;
  readonly serverShift: number;
  /**
   * Смен в окне горизонта. В партии игры это не предел: окно едет за партией,
   * поэтому экран не гасит шаг смены по этому числу.
   */
  readonly shiftCount: number;
  /** Партия игры: смена не бывает последней. */
  readonly endless: boolean;
  readonly screen: ScreenId;
  /** Одна минута сессии: кабинет, запуск, покупка и цех. */
  readonly minute: number;
  readonly playing: boolean;
  /** Минут симуляции за секунду. Приходит из сессии, не из экрана. */
  readonly minutesPerSecond: number;
  readonly playback: boolean;
}

/**
 * Закладки навигации. Кабинет и рабочие места здесь не случайно: без них
 * из цеха нельзя было вернуться к решениям, а в кабинет — к цеху.
 */
export const SCREEN_TABS = [
  { id: 'office', label: 'кабинет' },
  { id: 'shop', label: 'цех' },
  { id: 'stand', label: 'Стенд' },
  { id: 'game', label: 'движение' },
  { id: 'dashboard', label: 'свод' },
  { id: 'review', label: 'разбор' },
  { id: 'work', label: 'места' },
  { id: 'types', label: 'типы' },
] as const;

/** Пуск есть только у цеха и движения. Стенд его не получает. */
export function showsPlay(screen: ScreenId): boolean {
  return screen === 'shop' || screen === 'game';
}

export function tabsOf(screen: ScreenId): readonly { id: ScreenId; label: string; active: boolean }[] {
  return SCREEN_TABS.map((tab) => ({ id: tab.id, label: tab.label, active: tab.id === screen }));
}

export function openScreen(state: PlayState, screen: ScreenId): PlayState {
  return { ...state, screen };
}

/** Ползунок ставит минуту и не снимает паузу. */
export function seekMinute(state: PlayState, minute: number): PlayState {
  return { ...state, minute };
}

export function setPlaying(state: PlayState, playing: boolean): PlayState {
  return { ...state, playing };
}

/** Смотреть уже выданную смену, не двигая серверную. */
export function viewShift(state: PlayState, shift: number): PlayState {
  return { ...state, viewShift: shift };
}

/** После шага смены смотрим ту смену, на которой теперь сервер. */
/**
 * Подпись смены. В бесконечной партии «из N» было бы ложью: окно горизонта
 * едет, и сыгранных смен всегда столько же, сколько пройдено.
 */
export function shiftCaption(state: PlayState): string {
  return state.endless
    ? `смена ${state.viewShift} · сыграно ${state.serverShift}`
    : `смена ${state.viewShift} из ${state.shiftCount - 1}`;
}

export function followServer(state: PlayState, serverShift: number): PlayState {
  // В бесконечной партии окно горизонта едет за сервером: иначе экран считал бы
  // прежнюю смену последней и гасил шаг.
  const shiftCount = state.endless
    ? Math.max(state.shiftCount, serverShift + 1)
    : state.shiftCount;
  return { ...state, shiftCount, serverShift, viewShift: serverShift };
}
