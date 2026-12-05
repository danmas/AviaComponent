/**
 * Экран цеха: маршрут участков, место партий, очереди, простои, движение.
 * Мощность и очередь не считает: берёт срез `shop`. Неразобранные заказы
 * читает из среза ролей и отдаёт два решения — принять или отложить.
 *
 * Начальное состояние берётся из адреса (`?shift=3&mode=movement`), чтобы
 * снимок экрана был воспроизводим: одна ссылка — одно состояние.
 */
import { useEffect, useMemo, useRef, useState } from 'react';

import type { GameShopResponse, ShopResponse, TraceResponse } from '../../../api-client/types.ts';
import { client } from '../lib/api.ts';
import { shopCaption } from '../lib/caption.ts';
import { ROUTE_STEPS } from '../lib/game.ts';
import { pendingOrders, type PendingOrder } from '../lib/orders.ts';
import { viewMode } from '../lib/mode.ts';
import { pictureFromMinute } from '../lib/route-picture.ts';
import { densityOf, frameAt } from '../lib/scrub.ts';
import { useTravel } from '../lib/use-scrub.ts';
import { shopMinute, shopMinuteLabel } from '../lib/shop-minute.ts';
import { frameFromSlice } from '../lib/frame-from-slice.ts';

/**
 * Шаг обновления среза цеха, минуты игры. Выводится из темпа, а не задан
 * числом: кадр должен приходить примерно раз в секунду реального времени.
 *
 * При темпе 60 минут в секунду шаг был бы 60 — но час модели проскакивает за
 * секунду, и кадр всё равно не частит. При реальном темпе 0.2 минуты в секунду
 * шаг упирается в одну минуту: срез отдаётся по целым минутам, мельче некуда.
 * Одна минута при этом темпе — пять секунд экрана, и метка переезжает, а не
 * стоит.
 */
const SHOP_FRAME_SECONDS = 1;

function shopStepMinutes(minutesPerSecond: number): number {
  if (!Number.isFinite(minutesPerSecond) || minutesPerSecond <= 0) {
    return 1;
  }
  return Math.max(1, Math.round(minutesPerSecond * SHOP_FRAME_SECONDS));
}
import { cardsFromMinute, machineRows } from '../lib/area-cards.ts';
import { areaTallies, areasOf, arrivalText, machinesOf, movementBetween, progressText, statusCounts, tracksOf } from '../lib/shop.ts';
import { downtimeText, missingLine, STATUS_TEXT } from '../lib/missing.ts';
import type { ScreenParams } from '../lib/params.ts';
import { flowOf, hoursOf, waitMinutes } from '../lib/flow.ts';
import type { PlayState, ScreenId } from '../lib/session.ts';
import { waitingOf, waitingText } from '../lib/waiting.ts';
import { PlayControls } from './PlayControls.tsx';
import { RouteFlow } from './RouteFlow.tsx';
import { RoutePictureView } from './RoutePicture.tsx';
import { ScreenTabs } from './ScreenTabs.tsx';
import { ScrubBar } from './ScrubBar.tsx';

export type Shop = ShopResponse['reality'];

interface LocalState {
  readonly shop: Shop | null;
  readonly orders: readonly PendingOrder[];
  readonly error: string | null;
  readonly previous: Shop | null;
  readonly loading: boolean;
  readonly mode: 'now' | 'movement';
}

function minutesText(minutes: number): string {
  const shift = Math.floor(minutes / 720);
  const rest = minutes % 720;
  return `${minutes} мин · смена ${shift}${rest === 0 ? '' : ` +${rest}`}`;
}

function OperationLine(props: {
  readonly title: string;
  readonly status: string;
  readonly done: number;
  readonly planned: number;
  readonly scrap: number;
  readonly reason?: string;
  readonly resource?: string | null;
}): JSX.Element {
  const tone = props.status === 'running' ? 'ink-full' : props.status === 'ready' ? 'ink-dashed' : 'ink-faint';
  return (
    <div className={`op-line ${tone}`}>
      <span className="op-batch">{props.title}</span>
      <span className="op-resource">{props.resource ?? '—'}</span>
      <span className="op-status">{STATUS_TEXT[props.status as keyof typeof STATUS_TEXT] ?? props.status}</span>
      <span className="op-count">
        {progressText(props.done, props.planned, props.scrap)}
        {props.scrap > 0 ? ` · брак ${props.scrap}` : ''}
      </span>
      {props.reason !== undefined && props.reason !== '' ? <span className="op-reason">{props.reason}</span> : null}
    </div>
  );
}

async function ordersAt(sessionId: string, shift: number): Promise<readonly PendingOrder[]> {
  const roles = await client.roles(sessionId, shift);
  return pendingOrders(roles);
}

export function ShopScreen(props: {
  readonly play: PlayState;
  readonly params: ScreenParams;
  readonly variant: 'game' | 'stand';
  readonly onScreen: (screen: ScreenId) => void;
  readonly onStep: () => Promise<void>;
  readonly onView: (shift: number) => void;
  readonly onMinute?: (minute: number) => void;
  readonly onPlay?: () => void;
  readonly onPause?: () => void;
}): JSX.Element {
  const { play, params } = props;
  const [state, setState] = useState<LocalState>({
    shop: null,
    orders: [],
    error: null,
    previous: null,
    loading: true,
    mode: params.mode,
  });
  const nav = useRef<'sync' | 'step' | 'past'>('sync');
  const lastShop = useRef<Shop | null>(null);
  const [trace, setTrace] = useState<TraceResponse | null>(null);
  const [minute, setMinute] = useState<number | null>(params.minute);
  const [gameShop, setGameShop] = useState<GameShopResponse | null>(null);
  // Показанная минута помнится: время в цехе не идёт вспять.
  const shownMinute = useRef<number | null>(null);
  const [gameError, setGameError] = useState<string | null>(null);
  const game = props.variant === 'game';
  // Время в цехе идёт само и вперёд: минута партии, без откатов назад.
  const gameMinute = shopMinute(play.minute, play.shiftCount, shownMinute.current);
  // Шаг среза следует за темпом: кадр примерно раз в секунду реального времени.
  const stepSize = shopStepMinutes(play.minutesPerSecond);
  const stepMinute = Math.floor(gameMinute / stepSize) * stepSize;
  // Тот же путь, что в «Движении»: кадр → pictureFromMinute → RoutePictureView.
  // Источник кадра другой (срез, а не запись), картина — общая.
  const gameFrame = useMemo(
    () => (gameShop === null ? null : frameFromSlice(gameShop.reality as never, stepMinute)),
    [gameShop, stepMinute],
  );
  const gameTravel = useTravel(gameFrame);
  const gamePicture = useMemo(
    () => (gameFrame === null ? null : pictureFromMinute(gameFrame, ROUTE_STEPS.map((step) => ({ id: step.areaId, name: step.areaName })))),
    [gameFrame],
  );

  useEffect(() => {
    if (game) {
      return undefined;
    }
    let alive = true;
    const kind = nav.current;
    nav.current = 'sync';
    const carried = lastShop.current;
    setState((current) => ({ ...current, loading: true, error: null }));
    void (async () => {
      try {
        const now = await client.shop(play.sessionId, play.viewShift);
        const orders = await ordersAt(play.sessionId, play.viewShift);
        let previous: Shop | null = null;
        if (kind === 'step' && state.mode === 'movement') {
          previous = carried;
        } else if (kind === 'past') {
          previous = null;
        } else if (state.mode === 'movement' && play.viewShift > 0) {
          const before = await client.shop(play.sessionId, play.viewShift - 1);
          previous = before.reality;
        }
        if (!alive) {
          return;
        }
        lastShop.current = now.reality;
        setState((current) => ({
          ...current,
          shop: now.reality,
          orders,
          previous,
          loading: false,
          error: null,
        }));
      } catch (error: unknown) {
        if (alive) {
          setState((current) => ({
            ...current,
            loading: false,
            error: error instanceof Error ? error.message : 'Сервер недоступен',
          }));
        }
      }
    })();
    return () => {
      alive = false;
    };
  }, [game, play.sessionId, play.viewShift, state.mode]);

  useEffect(() => {
    if (game) {
      return undefined;
    }
    let alive = true;
    const openedShift = play.viewShift;
    void (async () => {
      try {
        const loaded = await client.trace(play.sessionId);
        if (!alive) {
          return;
        }
        setTrace(loaded);
        setMinute((current) => {
          if (current !== null) {
            return current;
          }
          const horizon = loaded.meta.horizonShifts * loaded.meta.shiftMinutes;
          const atShiftEnd = (openedShift + 1) * loaded.meta.shiftMinutes;
          return Math.min(atShiftEnd, horizon);
        });
      } catch (error: unknown) {
        if (alive) {
          setState((current) => ({
            ...current,
            error: error instanceof Error ? error.message : 'След недоступен',
          }));
        }
      }
    })();
    return () => {
      alive = false;
    };
  }, [game, play.sessionId]);

  useEffect(() => {
    if (!game) {
      return undefined;
    }
    let alive = true;
    void (async () => {
      try {
        const loaded = await client.gameShop(play.sessionId, stepMinute);
        if (alive) {
          shownMinute.current = stepMinute;
          setGameShop(loaded);
          setGameError(null);
        }
      } catch (error: unknown) {
        if (alive) {
          setGameError(error instanceof Error ? error.message : 'Срез недоступен');
        }
      }
    })();
    return () => {
      alive = false;
    };
  }, [game, stepMinute, play.sessionId]);

  async function step(): Promise<void> {
    nav.current = 'step';
    try {
      await props.onStep();
    } catch (error: unknown) {
      nav.current = 'sync';
      setState((current) => ({
        ...current,
        error: error instanceof Error ? error.message : 'Шаг смены отклонён',
      }));
    }
  }

  function loadPast(): void {
    nav.current = 'past';
    props.onView(play.viewShift - 1);
  }

  async function choose(orderId: string, type: 'accept-order' | 'defer-order'): Promise<void> {
    try {
      await client.decide(play.sessionId, { type, orderId });
      const [shop, orders] = await Promise.all([
        client.shop(play.sessionId, play.viewShift),
        ordersAt(play.sessionId, play.viewShift),
      ]);
      lastShop.current = shop.reality;
      setState((current) => ({ ...current, shop: shop.reality, orders, error: null }));
    } catch (error: unknown) {
      setState((current) => ({
        ...current,
        error: error instanceof Error ? error.message : 'Решение отклонено',
      }));
    }
  }

  function toggleMode(): void {
    setState((current) => ({
      ...current,
      mode: current.mode === 'now' ? 'movement' : 'now',
      previous: current.mode === 'now' ? current.previous : null,
    }));
  }

  const shopAreas = useMemo(() => (state.shop === null ? [] : areasOf(state.shop)), [state.shop]);
  const tracks = useMemo(() => (state.shop === null ? [] : tracksOf(state.shop)), [state.shop]);
  const counts = useMemo(() => (state.shop === null ? null : statusCounts(state.shop)), [state.shop]);
  const changes = useMemo(
    () => (state.shop === null || state.previous === null ? [] : movementBetween(state.previous, state.shop)),
    [state.shop, state.previous],
  );
  const flow = useMemo(() => (state.shop === null ? null : flowOf(state.shop)), [state.shop]);
  const minuteFrame = useMemo(
    () => (trace === null || minute === null ? null : frameAt(trace.events, minute)),
    [trace, minute],
  );
  const travel = useTravel(minuteFrame);
  const routeAreas = useMemo(
    () => ROUTE_STEPS.map((step) => ({ id: step.areaId, name: step.areaName })),
    [],
  );
  // Под ползунком карточки идут из кадра минуты, а не из снимка смены:
  // иначе ползунок двигает схему, но не карточки.
  const minuteCards = useMemo(() => {
    if (minuteFrame === null || state.shop === null) {
      return null;
    }
    // Имена станков берём из снимка смены: паспорт парка на клиент не приходит.
    const park = state.shop.resources.map((resource) => ({
      id: resource.id,
      typeName: resource.typeName,
      machineClass: resource.machineClass,
      areaId: resource.areaId,
    }));
    return cardsFromMinute(minuteFrame, routeAreas, park);
  }, [minuteFrame, routeAreas, state.shop]);
  const areas = minuteCards?.areas ?? shopAreas;

  const ready = state.shop !== null && counts !== null && !state.loading && trace !== null && minute !== null && minuteFrame !== null;

  const standCaption = shopCaption('stand', params.level, params.overlay, params.seed);
  const gameAreas = gameShop === null ? [] : areaTallies(gameShop.reality);

  if (game) {
    return (
      <div className="sheet" data-screen="shop" data-mode={viewMode('shop')} data-minute={gameMinute} data-ready={gameShop !== null && gameError === null ? 'true' : 'false'}>
        <header className="sheet-head">
          <div>
            <ScreenTabs screen="shop" onScreen={props.onScreen} />
            <h1>Цех</h1>
            <p className="sub" data-block="minute">{shopMinuteLabel(gameMinute)}</p>
          </div>
          <div className="controls">
            {/* Ползунка и отката назад нет: временем в цехе не управляют.
                «Пауза» останавливает показ, но не возвращает время. */}
            {props.onPlay !== undefined && props.onPause !== undefined ? (
              <PlayControls playing={play.playing} onPlay={props.onPlay} onPause={props.onPause} />
            ) : null}
          </div>
        </header>
        {gameError !== null ? <p className="error">{gameError}</p> : null}
        {gameShop !== null && gameShop.reality.parts.length === 0 ? (
          // Пустой цех — не сбой: работа начинается с взятого заказа.
          // Без этой строки экран выглядит сломанным.
          <p className="hint" data-block="shop-empty">
            В цехе пока нет деталей: работу начинает заказ из кабинета.
            Возьмите заказ и запустите его — партии пойдут по маршруту.
          </p>
        ) : null}
        {gameShop === null ? <p>Считаем срез…</p> : (
          <>
          {gamePicture !== null ? (
            <section data-block="picture" data-screen-part="route">
              <RoutePictureView picture={gamePicture} travel={gameTravel} />
            </section>
          ) : null}
          <section className="route" data-areas="game">
            {gameAreas.map((area) => (
              <article key={area.id} className="area" data-area={area.id}>
                <h2>{area.name}</h2>
                <div data-count="running">в работе {area.running}</div>
                <div data-count="queue">очередь {area.queue}</div>
                <div data-count="not-ready">не готово {area.notReady}</div>
                <div data-count="done">закрыто {area.closed}</div>
                <div data-count="idle">простой {area.idle}</div>
              </article>
            ))}
          </section>
          </>
        )}
      </div>
    );
  }

  return (
    <div className="sheet" data-screen="stand" data-mode={viewMode('stand')} data-ready={ready ? 'true' : 'false'}>
      <header className="sheet-head">
        <div>
          <ScreenTabs screen="stand" onScreen={props.onScreen} />
          <h1>Стенд</h1>
          <p className="sub">
            смена {play.viewShift} из {play.shiftCount - 1}
            {state.shop !== null ? ` · ${minutesText(state.shop.now)}` : ''}
          </p>
          {standCaption !== null ? <p className="sub">{standCaption}</p> : null}
        </div>
        <div className="controls">
          <a
            className="alt-link"
            href={`http://127.0.0.1:8766/?shift=${play.viewShift}&level=${params.level}&overlay=${params.overlay}&seed=${params.seed}`}
          >
            холст
          </a>
          <button type="button" className="act" onClick={() => void step()} disabled={play.serverShift >= play.shiftCount - 1}>
            следующая смена
          </button>
          <button type="button" className={state.mode === 'movement' ? 'active' : ''} onClick={toggleMode}>
            {state.mode === 'movement' ? 'движение вкл' : 'движение'}
          </button>
          {play.viewShift > 0 ? (
            <button type="button" onClick={loadPast}>
              смена −1
            </button>
          ) : null}
        </div>
      </header>

      {state.error !== null ? <p className="error">{state.error}</p> : null}
      {!ready ? (
        <p>
          {state.error !== null && state.shop === null
            ? 'Запустите сервер с источниками UI: npm run api:ui в каталоге SIM, порт 3400.'
            : 'Считаем срез…'}
        </p>
      ) : null}

      {ready && counts !== null && state.shop !== null ? <>
      <section className="counts">
        <span>не готово: <b>{counts['not-ready']}</b></span>
        <span>ждёт: <b>{counts['ready']}</b></span>
        <span>в работе: <b>{counts['running']}</b></span>
        <span>закрыто: <b>{counts['done']}</b></span>
      </section>

      {trace !== null && minute !== null ? (
        <ScrubBar
          minute={minute}
          horizonMinutes={trace.meta.horizonShifts * trace.meta.shiftMinutes}
          shiftMinutes={trace.meta.shiftMinutes}
          shiftCount={trace.meta.horizonShifts}
          density={densityOf(trace.events, trace.meta.horizonShifts, trace.meta.shiftMinutes)}
          onMinute={setMinute}
        />
      ) : null}
      {minuteFrame !== null ? (
        <RoutePictureView picture={pictureFromMinute(minuteFrame, routeAreas)} travel={travel} />
      ) : null}
      {flow !== null ? <RouteFlow flow={flow} /> : null}

      <section className="route">
        {areas.map((area) => (
          <article key={area.id} className={`area ${area.idle ? 'area-idle' : ''}`}>
            <h2>
              {area.name}
              <span className="area-kind">{area.kind === 'warehouse' ? 'склад' : area.resources[0]?.machineClass}</span>
            </h2>

            {machinesOf(area).map((machine) => (
              <div key={machine.id} className="machine">
                <div className="group-title">{machine.typeName}</div>
                {machine.down ? <div className="machine-state">простой</div> : null}
                {machine.idle ? <div className="machine-state">простаивает</div> : null}
                {machine.partIds.map((partId) => (
                  <div key={partId} className="machine-state">{partId}</div>
                ))}
                {machine.charge !== null ? <div className="charge">садка: {machine.charge}</div> : null}
              </div>
            ))}

            {area.down.length > 0 ? (
              <div className="down">
                {area.down.map((downtime) => (
                  <div key={downtime.id}>
                    простой: {downtimeText(downtime.reason)} · {downtime.from}→{downtime.until === null ? 'сейчас' : downtime.until}
                  </div>
                ))}
              </div>
            ) : null}

            {area.running.length > 0 ? (
              <div className="group">
                <div className="group-title">в работе</div>
                {area.running.map((operation) => (
                  <OperationLine
                    key={operation.id}
                    title={`${operation.batchId} · шаг ${operation.sequence}`}
                    status={operation.status}
                    done={operation.done}
                    planned={operation.planned}
                    scrap={operation.scrap}
                    resource={operation.resourceId}
                  />
                ))}
              </div>
            ) : null}

            {area.waiting.length > 0 ? (
              <div className="group">
                <div className="group-title">очередь: {area.waiting.length}</div>
                {area.waiting.map((operation) => (
                  <div key={operation.id}>
                    <OperationLine
                      title={`${operation.batchId} · шаг ${operation.sequence}`}
                      status={operation.status}
                      done={operation.done}
                      planned={operation.planned}
                      scrap={operation.scrap}
                    />
                    <span className="op-wait">
                      {waitingText(
                        waitingOf({
                          status: operation.status,
                          readyAt: operation.readyAt ?? null,
                          startedAt: operation.startedAt ?? null,
                          now: state.shop?.now ?? 0,
                        }),
                      )}
                    </span>
                  </div>
                ))}
              </div>
            ) : null}

            {area.idle ? <div className="group-title">свободен</div> : null}
            {area.finished.length > 0 ? (
              <div className="group-title">закрыто здесь: {area.finished.length}</div>
            ) : null}
          </article>
        ))}
      </section>

      {state.orders.length > 0 ? (
        <section className="inbox">
          <h2>Неразобранные заказы</h2>
          <ul>
            {state.orders.map((order) => (
              <li key={order.id}>
                <span>{order.id}</span>
                <span>{order.due === null ? 'срок не задан' : `срок ${order.due} мин`}</span>
                <button type="button" onClick={() => void choose(order.id, 'accept-order')}>принять</button>
                <button type="button" onClick={() => void choose(order.id, 'defer-order')}>отложить</button>
              </li>
            ))}
          </ul>
        </section>
      ) : null}

      <section className="tracks">
        <h2>Партии по маршруту</h2>
        <table>
          <thead>
            <tr>
              <th>партия</th>
              <th>появление</th>
              <th>штук</th>
              <th>пройдено</th>
              <th>сейчас</th>
              <th>ожидание</th>
              <th>причина</th>
            </tr>
          </thead>
          <tbody>
            {tracks.map((track) => (
              <tr key={track.batch.id}>
                <td>{track.batch.id}</td>
                <td className={arrivalText(track.batch) === '' ? '' : 'batch-new'}>{arrivalText(track.batch)}</td>
                <td>{track.batch.qty}</td>
                <td>
                  {track.doneCount}/{track.totalCount}
                </td>
                <td>
                  {track.current === null
                    ? 'маршрут пройден'
                    : `${track.current.areaName} · шаг ${track.current.operation.sequence} · ${STATUS_TEXT[track.current.operation.status as keyof typeof STATUS_TEXT] ?? track.current.operation.status}`}
                </td>
                <td className="wait">
                  {track.current === null
                    ? ''
                    : waitingText(
                        waitingOf({
                          status: track.current.operation.status,
                          readyAt: track.current.operation.readyAt ?? null,
                          startedAt: track.current.operation.startedAt ?? null,
                          now: state.shop?.now ?? 0,
                        }),
                      )}
                </td>
                <td className="reason">
                  {track.current === null
                    ? ''
                    : missingLine(track.current.operation.missing) ||
                      (track.batch.materialReady ? '' : 'нет материала') ||
                      (track.batch.designDocReady ? '' : 'нет КД')}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </section>

      {state.mode === 'movement' ? (
        <section className="movement">
          <h2>Движение за смену</h2>
          {state.previous === null ? (
            <p className="ink-faint">Прошлый срез не загружен.</p>
          ) : changes.length === 0 ? (
            <p className="ink-faint">Изменений нет.</p>
          ) : (
            <table>
              <thead>
                <tr>
                  <th>партия</th>
                  <th>участок</th>
                  <th>было</th>
                  <th>стало</th>
                  <th>счёт</th>
                </tr>
              </thead>
              <tbody>
                {changes.map((change) => (
                  <tr key={change.operationId}>
                    <td>{change.batchId}</td>
                    <td>{change.areaId}</td>
                    <td>{STATUS_TEXT[change.fromStatus] ?? change.fromStatus}</td>
                    <td>{STATUS_TEXT[change.toStatus] ?? change.toStatus}</td>
                    <td>
                      {change.fromDone}→{change.toDone}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </section>
      ) : null}
      </> : null}
    </div>
  );
}
