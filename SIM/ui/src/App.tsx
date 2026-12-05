/**
 * Каркас трёх экранов. Сессия создаётся здесь один раз.
 * Цех, свод и разбор только переключают вид.
 */
import { useEffect, useMemo, useRef, useState } from 'react';

import { client } from './lib/api.ts';
import { nextMinute } from './lib/clock.ts';
import { NEW_GAME_QUESTION, freshPlayState, newGameInput } from './lib/new-game.ts';
import { screenParams, type ScreenParams } from './lib/params.ts';
import { followServer, openScreen, seekMinute, setPlaying, viewShift, type PlayState, type ScreenId } from './lib/session.ts';
import { TypesScreen } from './screens/TypesScreen.tsx';
import { DashboardScreen } from './screens/DashboardScreen.tsx';
import { GameScreen } from './screens/GameScreen.tsx';
import { ReviewScreen } from './screens/ReviewScreen.tsx';
import { OfficeScreen } from './screens/OfficeScreen.tsx';
import { ShopScreen } from './screens/ShopScreen.tsx';
import { WorkScreen } from './screens/WorkScreen.tsx';

export function App(): JSX.Element {
  const params = useMemo(() => screenParams(), []);
  const [play, setPlay] = useState<PlayState | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [pendingNew, setPendingNew] = useState(false);
  const playRef = useRef<PlayState | null>(null);
  playRef.current = play;

  useEffect(() => {
    let alive = true;
    void (async () => {
      try {
        const created = await client.createSession({
          seed: params.seed,
          level: params.level,
          overlay: params.overlay,
          // Партия игры: смена не бывает последней, горизонт — окно вперёд.
          endless: true,
        });
        let shift = 0;
        for (let step = 0; step < params.shift; step += 1) {
          const advanced = await client.advance(created.id);
          shift = advanced.currentShift;
        }
        const playback = new URLSearchParams(globalThis.location?.search ?? '').get('playback') === '1';
        if (playback) {
          await client.playback(created.id);
        }
        if (!alive) {
          return;
        }
        setPlay({
          sessionId: created.id,
          viewShift: shift,
          serverShift: shift,
          shiftCount: created.horizonShifts,
          endless: true,
          screen: params.view,
          minute: params.minute ?? 0,
          playing: false,
          minutesPerSecond: created.minutesPerSecond,
          playback,
        });
      } catch (caught: unknown) {
        if (alive) {
          setError(caught instanceof Error ? caught.message : 'Сервер недоступен');
        }
      }
    })();
    return () => {
      alive = false;
    };
  }, [params]);

  useEffect(() => {
    if (play === null || !play.playing) {
      return undefined;
    }
    let last = performance.now();
    const speed = play.minutesPerSecond;
    const timer = globalThis.setInterval(() => {
      const now = performance.now();
      const elapsed = now - last;
      last = now;
      setPlay((current) => {
        if (current === null || !current.playing) {
          return current;
        }
        // В бесконечной партии время не упирается в горизонт: окно едет за
        // партией, и упор останавливал бы показ на последней смене окна.
        if (current.endless) {
          return { ...current, minute: nextMinute(current.minute, elapsed, speed, true) };
        }
        const horizon = current.shiftCount * 720;
        const next = Math.min(horizon, nextMinute(current.minute, elapsed, speed, true));
        if (next >= horizon) {
          return { ...current, minute: horizon, playing: false };
        }
        return { ...current, minute: next };
      });
    }, 200);
    return () => {
      globalThis.clearInterval(timer);
    };
  }, [play?.playing, play?.minutesPerSecond, play?.sessionId]);

  async function step(): Promise<void> {
    const current = playRef.current;
    if (current === null) {
      return;
    }
    const advanced = await client.advance(current.sessionId);
    setPlay(followServer(current, advanced.currentShift));
  }

  function select(screen: ScreenId): void {
    setPlay((current) => (current === null ? current : openScreen(current, screen)));
  }

  function show(shift: number): void {
    setPlay((current) => (current === null ? current : viewShift(current, shift)));
  }

  function seek(minute: number): void {
    setPlay((current) => (current === null ? current : seekMinute(current, minute)));
  }

  function playOn(): void {
    setPlay((current) => (current === null ? current : setPlaying(current, true)));
  }

  function playOff(): void {
    setPlay((current) => (current === null ? current : setPlaying(current, false)));
  }

  /**
   * Новая партия: новая сессия с теми же параметрами, состояние с нуля.
   * Подтверждение спрашивается до вызова: отказ оставляет партию как есть.
   */
  async function newGame(): Promise<void> {
    const current = playRef.current;
    if (current === null) {
      return;
    }
    if (!globalThis.confirm(NEW_GAME_QUESTION)) {
      return;
    }
    setPendingNew(true);
    try {
      const created = await client.createSession(
        newGameInput({
          seed: params.seed,
          level: params.level,
          overlay: params.overlay,
          horizonShifts: current.shiftCount,
        }),
      );
      setPlay(freshPlayState(created));
      setError(null);
    } catch (caught: unknown) {
      setError(caught instanceof Error ? caught.message : 'Не удалось начать новую партию');
    } finally {
      setPendingNew(false);
    }
  }

  if (play === null) {
    return (
      <div className="sheet">
        <h1>{error === null ? 'Считаем срез…' : 'Цех недоступен'}</h1>
        {error !== null ? <p className="ink-faint">{error}</p> : null}
      </div>
    );
  }

  const shared = { play, params, onScreen: select, onStep: step, onView: show };
  if (play.screen === 'dashboard') {
    return <DashboardScreen {...shared} />;
  }
  if (play.screen === 'review') {
    return <ReviewScreen {...shared} />;
  }
  if (play.screen === 'game') {
    return <GameScreen play={play} onScreen={select} onStep={step} onMinute={seek} onPlay={playOn} onPause={playOff} />;
  }
  if (play.screen === 'work') {
    return <WorkScreen {...shared} />;
  }
  if (play.screen === 'office') {
    return <OfficeScreen {...shared} onNewGame={newGame} pendingNew={pendingNew} />;
  }
  if (play.screen === 'stand') {
    return <ShopScreen {...shared} variant="stand" />;
  }
  if (play.screen === 'types') {
    return <TypesScreen play={play} params={params} onScreen={select} />;
  }
  return <ShopScreen {...shared} variant="game" onMinute={seek} onPlay={playOn} onPause={playOff} />;
}

export type { ScreenParams };
