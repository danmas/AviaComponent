/**
 * Состояние прогона общее для цеха, свода и разбора.
 * Переключение экрана не меняет сессию и смену и не создаёт новый прогон.
 */
export type ScreenId = 'shop' | 'dashboard' | 'review' | 'game' | 'work' | 'office';

export interface PlayState {
  readonly sessionId: string;
  readonly viewShift: number;
  readonly serverShift: number;
  readonly shiftCount: number;
  readonly screen: ScreenId;
}

/**
 * Закладки навигации. Кабинет и рабочие места здесь не случайно: без них
 * из цеха нельзя было вернуться к решениям, а в кабинет — к цеху.
 */
export const SCREEN_TABS = [
  { id: 'office', label: 'кабинет' },
  { id: 'shop', label: 'цех' },
  { id: 'game', label: 'движение' },
  { id: 'dashboard', label: 'свод' },
  { id: 'review', label: 'разбор' },
  { id: 'work', label: 'места' },
] as const;

export function tabsOf(screen: ScreenId): readonly { id: ScreenId; label: string; active: boolean }[] {
  return SCREEN_TABS.map((tab) => ({ id: tab.id, label: tab.label, active: tab.id === screen }));
}

export function openScreen(state: PlayState, screen: ScreenId): PlayState {
  return {
    sessionId: state.sessionId,
    viewShift: state.viewShift,
    serverShift: state.serverShift,
    shiftCount: state.shiftCount,
    screen,
  };
}

/** Смотреть уже выданную смену, не двигая серверную. */
export function viewShift(state: PlayState, shift: number): PlayState {
  return { ...state, viewShift: shift };
}

/** После шага смены смотрим ту смену, на которой теперь сервер. */
export function followServer(state: PlayState, serverShift: number): PlayState {
  return { ...state, serverShift, viewShift: serverShift };
}
