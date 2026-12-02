/**
 * Минимальные рабочие места технолога, нормировщика и ПДО.
 * Срез цеха не запрашивается.
 */
import { useEffect, useState } from 'react';

import type { ScreenParams } from '../lib/params.ts';
import { viewMode } from '../lib/mode.ts';
import { ScreenTabs } from './ScreenTabs.tsx';
import { screenSearch } from '../lib/params.ts';
import { client } from '../lib/api.ts';
import { loadWork, type DeskOrder, type WorkLoad } from '../lib/preparation.ts';
import type { PlayState, ScreenId } from '../lib/session.ts';

interface ShellProps {
  readonly play: PlayState;
  readonly params: ScreenParams;
  readonly onScreen: (screen: ScreenId) => void;
  readonly onStep: () => Promise<void>;
  readonly onView: (shift: number) => void;
}

const DESKS = [
  {
    id: 'technologist',
    title: 'Технолог',
    note: 'Закрывает структуру и ТП. Нормы и запуск не его.',
  },
  {
    id: 'normer',
    title: 'Нормировщик',
    note: 'Закрывает нормы. Маршрут и запуск не его.',
  },
  {
    id: 'pdo',
    title: 'ПДО',
    note: 'Принимает заявку и запускает готовую. ТП и нормы не его.',
  },
] as const;

function Desk(props: {
  readonly id: string;
  readonly title: string;
  readonly note: string;
  readonly orders: readonly DeskOrder[];
}): JSX.Element {
  return (
    <section className="desk" data-desk={props.id}>
      <h2>{props.title}</h2>
      <p className="ink-faint">{props.note}</p>
      <table className="areas-table">
        <thead>
          <tr>
            <th>заявка</th>
            <th>этап</th>
            <th>сейчас</th>
          </tr>
        </thead>
        <tbody>
          {props.orders.map((order) => (
            <tr key={order.id}>
              <td>{order.id}</td>
              <td>{order.label}</td>
              <td>{order.duty}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </section>
  );
}

export function WorkScreen(props: ShellProps): JSX.Element {
  const { play, params } = props;
  const [load, setLoad] = useState<WorkLoad | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let alive = true;
    void (async () => {
      try {
        const next = await loadWork(client, play.sessionId, play.viewShift);
        if (!alive) {
          return;
        }
        setLoad(next);
        setError(null);
      } catch (caught: unknown) {
        if (alive) {
          setError(caught instanceof Error ? caught.message : 'Рабочие места недоступны');
        }
      }
    })();
    return () => {
      alive = false;
    };
  }, [play.sessionId, play.viewShift]);

  const ready = load !== null && error === null;

  return (
    <div className="sheet" data-screen="work" data-mode={viewMode('work')} data-ready={ready ? 'true' : 'false'}>
      <header className="sheet-head">
        <div>
          <ScreenTabs screen="work" onScreen={props.onScreen} />
          <h1>Рабочие места</h1>
          <p className="sub">смена {play.viewShift} из {play.shiftCount - 1}</p>
          <p className="sub">уровень {params.level} · помеха {params.overlay} · seed {params.seed}</p>
        </div>
        <div className="controls">
          <a className="alt-link" href={screenSearch(params, 'dashboard')}>свод</a>
          <button type="button" onClick={() => void props.onStep()} disabled={play.serverShift >= play.shiftCount - 1}>
            следующая смена
          </button>
        </div>
      </header>
      {error !== null ? <p className="error">{error}</p> : null}
      {load === null ? <p>Считаем этапы…</p> : (
        <div className="desks">
          {DESKS.map((desk) => (
            <Desk key={desk.id} id={desk.id} title={desk.title} note={desk.note} orders={load.desks[desk.id]} />
          ))}
        </div>
      )}
    </div>
  );
}
