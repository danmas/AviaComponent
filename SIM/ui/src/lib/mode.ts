/**
 * Режим вида задаётся экраном. Имя режима — live, не game:
 * экран движения уже называется game.
 */
import type { ScreenId } from './session.ts';

export type ViewMode = 'live' | 'paper';

export function viewMode(screen: ScreenId): ViewMode {
  if (screen === 'office' || screen === 'game' || screen === 'shop') {
    return 'live';
  }
  return 'paper';
}
