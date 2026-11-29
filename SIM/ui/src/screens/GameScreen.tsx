/**
 * Экран игры: производство в движении по следу прогона.
 *
 * Читает только след. Срез цеха не запрашивается — этим экран игры отличается
 * от разбора, где правда цеха открывается намеренно.
 *
 * Цвет различает состояния, но не оценивает: ждёт, работает, закрыто.
 */
import { useEffect, useMemo, useRef, useState } from 'react';

import { client } from '../lib/api.ts';
import {
  frameReadings,
  gameAt,
  nextEventMinute,
  partsAt,
  ROUTE_STEPS,
  shiftStarts,
  spanOf,
  summarizeBatchAt,
  type GameAt,
  type PartAt,
  type PartStatus,
  type Trace,
} from '../lib/game.ts';
import type { PlayState } from '../lib/session.ts';
import { ScreenTabs } from './ScreenTabs.tsx';

const STATUS_WORD: Record<PartStatus, string> = {
  'not-ready': 'не готова',
  ready: 'в очереди',
  running: 'в работе',
  transfered: 'передана',
  scrap: 'брак',
  stock: 'на складе',
  apart: 'отрыв',
};

/** Плотность линии несёт состояние, а не оценку. */
const STATUS_CLASS: Record<PartStatus, string> = {
  'not-ready': 'st-quiet',
  ready: 'st-wait',
  running: 'st-run',
  transfered: 'st-done',
  scrap: 'st-scrap',
  stock: 'st-stock',
  apart: 'st-apart',
};

/** Короткая подпись детали: batch-1-д3 -> п1·3 */
function partLabel(partId: string): string {
  const match = /^(batch-\d+)-д(\d+)$/.exec(partId);
  return match === null ? partId : `п${match[1]!.replace('batch-', '')}·${match[2]}`;
}

function clock(minute: number): string {
  const total = Math.max(0, Math.round(minute));
  const shiftMinutes = 720;
  const shift = Math.floor(total / shiftMinutes);
  const inside = total - shift * shiftMinutes;
  const hours = Math.floor(inside / 60);
  const minutes = inside % 60;
  return `смена ${shift} · ${String(hours).padStart(2, '0')}:${String(minutes).padStart(2, '0')}`;
}

export function GameScreen(props: {
  readonly play: PlayState;
  readonly onScreen: (screen: 'shop' | 'dashboard' | 'review' | 'game') => void;
  readonly onStep: () => Promise<void>;
}): JSX.Element {
  const [trace, setTrace] = useState<Trace | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [minute, setMinute] = useState(0);
  const [playing, setPlaying] = useState(false);
  const timer = useRef<number | null>(null);

  useEffect(() => {
    let alive = true;
    void (async () => {
      try {
        const loaded = await client.trace(props.play.sessionId);
        if (!alive) {
          return;
        }
        setTrace(loaded as unknown as Trace);
        setMinute((loaded.meta.horizonShifts - 1) * loaded.meta.shiftMinutes);
      } catch (caught: unknown) {
        if (alive) {
          setError(caught instanceof Error ? caught.message : 'След недоступен');
        }
      }
    })();
    return () => {
      alive = false;
    };
  }, [props.play.sessionId]);

  const span = useMemo(() => (trace === null ? null : spanOf(trace)), [trace]);
  const state: GameAt | null = useMemo(
    () => (trace === null ? null : gameAt(trace, minute)),
    [trace, minute],
  );
  // Детали читаются из того же следа: экран показывает их, а партия остаётся
  // сводкой ниже.
  // Сводка по партиям строится из деталей: количество годных не хранится
  // отдельным счётчиком, а пересчитывается из списка.
  const batchRows = useMemo(() => {
    if (trace === null) {
      return [];
    }
    const batchIds = new Set<string>();
    for (const event of trace.events) {
      if (event.type === 'batch-appeared' && event.batchId !== undefined && event.at <= minute) {
        batchIds.add(event.batchId);
      }
    }
    return [...batchIds].sort().map((batchId) => summarizeBatchAt(trace, batchId, minute));
  }, [trace, minute]);

  const parts: readonly PartAt[] = useMemo(
    () => (trace === null ? [] : partsAt(trace, minute)),
    [trace, minute],
  );

  useEffect(() => {
    if (!playing || span === null) {
      return;
    }
    const tick = span.shiftMinutes / 24;
    timer.current = globalThis.setInterval(() => {
      setMinute((current) => {
        const next = current + tick;
        if (next >= span.to) {
          setPlaying(false);
          return span.to;
        }
        return next;
      });
    }, 80) as unknown as number;
    return () => {
      if (timer.current !== null) {
        globalThis.clearInterval(timer.current);
        timer.current = null;
      }
    };
  }, [playing, span]);

  if (error !== null) {
    return (
      <div className="sheet game-sheet" data-ready="error">
        <h1>След недоступен</h1>
        <p className="ink-faint">{error}</p>
        <ScreenTabs screen="game" onScreen={props.onScreen} />
      </div>
    );
  }

  if (trace === null || span === null || state === null) {
    return (
      <div className="sheet game-sheet">
        <h1>Читаем след…</h1>
      </div>
    );
  }

  const starts = shiftStarts(trace);
  const next = nextEventMinute(trace, minute);

  function seek(value: number): void {
    setPlaying(false);
    setMinute(Math.min(Math.max(value, span!.from), span!.to));
  }

  return (
    <div className="sheet game-sheet" data-ready="true">
      <header className="sheet-head">
        <div>
          <h1>Производство в движении</h1>
          <div className="sub">{clock(state.minute)} · событий пройдено {state.eventsSeen} из {trace.events.length}</div>
        </div>
        <ScreenTabs screen="game" onScreen={props.onScreen} />
      </header>

      <section className="game-controls">
        <button type="button" onClick={() => seek(span.from)} title="в начало">
          ⏮
        </button>
        <button type="button" onClick={() => seek(minute - span.shiftMinutes)} title="смена назад">
          ◀ смена
        </button>
        <button type="button" className="play" onClick={() => setPlaying((on) => !on)}>
          {playing ? '❙❙ пауза' : '▶ играть'}
        </button>
        <button
          type="button"
          onClick={() => (playing ? setPlaying(false) : seek(next ?? minute))}
          title="следующее событие"
        >
          событие ⏭
        </button>
        <button type="button" onClick={() => seek(minute + span.shiftMinutes)} title="смена вперёд">
          смена ▶
        </button>
        <button type="button" onClick={() => seek(span.to)} title="в конец">
          ⏭
        </button>
      </section>

      <section className="game-scrub">
        <input
          type="range"
          min={span.from}
          max={span.to}
          step={10}
          value={Math.round(minute)}
          onChange={(event) => seek(Number(event.currentTarget.value))}
          aria-label="время прогона"
        />
        <div className="shift-marks">
          {starts.map((at) => (
            <button
              key={at}
              type="button"
              className={at === state.shift * span.shiftMinutes ? 'mark on' : 'mark'}
              onClick={() => seek(at)}
              title={`смена ${at / span.shiftMinutes}`}
            >
              {at / span.shiftMinutes}
            </button>
          ))}
        </div>
      </section>

      <section className="game-route">
        {ROUTE_STEPS.map((step, index) => {
          const here = parts.filter((part) => part.areaId === step.areaId);
          const waiting = here.filter((part) => part.status === 'ready').length;
          const running = here.filter((part) => part.status === 'running').length;
          return (
            <div key={step.areaId} className="game-area">
              <div className="area-head">
                <span className="step-no">{index + 1}</span>
                <span className="area-name">{step.areaName}</span>
              </div>
              <div className="area-queue">
                <span className="q-wait" title="деталей в очереди">{waiting}</span>
                <span className="q-run" title="деталей в работе">{running}</span>
              </div>
              <div className="area-batches">
                {here.map((part) => (
                  <div key={part.partId} className={`chip ${STATUS_CLASS[part.status]}`} title={`${part.partId} · ${part.typeId}`}>
                    <span className="chip-id">{partLabel(part.partId)}</span>
                    <span className="chip-st">{STATUS_WORD[part.status]}</span>
                    {part.waitedMinutes > 0 ? (
                      <span className="chip-wait">{Math.round(part.waitedMinutes / 60)} ч</span>
                    ) : null}
                  </div>
                ))}
              </div>
            </div>
          );
        })}
      </section>

      <section className="game-below">
        <div className="game-metrics">
          <h2>Показатели на смену</h2>
          {state.frame === null ? (
            <p className="ink-faint">до первой границы смены</p>
          ) : (
            <table className="readings">
              <tbody>
                {frameReadings(state.frame).map((row) => (
                  <tr key={row.id}>
                    <td>{row.title}</td>
                    <td>{row.text}</td>
                    <td className={row.coverage < 1 ? 'cov low' : 'cov'}>{row.coverage.toFixed(2)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </div>

        <div className="game-batches">
          <h2>Партии: сводка из деталей</h2>
          <table className="readings">
            <thead>
              <tr>
                <th>партия</th>
                <th>деталей</th>
                <th>годных</th>
                <th>брак</th>
                <th>на складе</th>
                <th>где остальные</th>
              </tr>
            </thead>
            <tbody>
              {batchRows.map((row) => (
                <tr key={row.batchId}>
                  <td>{row.batchId}</td>
                  <td>{row.total}</td>
                  <td>{row.good}</td>
                  <td>{row.scrap}</td>
                  <td>{row.onStock}</td>
                  <td className="summary-areas">
                    {row.byArea.length === 0
                      ? '—'
                      : row.byArea
                          .map((area) => `${ROUTE_STEPS.find((step) => step.areaId === area.areaId)?.areaName ?? area.areaId}: ${area.count}`)
                          .join(', ')}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>

      <footer className="game-foot">
        <span className="ink-faint">
          Времена модельные. Смена — {span.shiftMinutes} минут. Цех показан как движение по следу; правда смены открывается в разборе.
        </span>
      </footer>
    </div>
  );
}
