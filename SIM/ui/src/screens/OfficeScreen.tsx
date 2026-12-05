/**
 * Кабинет руководителя: деньги, карточка заказа, загрузка.
 * Покупка станка — последний блок формы.
 * Очередей, станков цеха и деталей здесь нет.
 */
import { useEffect, useState } from 'react';

import type { OfficeResponse } from '../../../api-client/types.ts';
import { client } from '../lib/api.ts';
import { loadOffice } from '../lib/office.ts';
import { shiftWord } from '../lib/shift-word.ts';
import { viewMode } from '../lib/mode.ts';
import { ScreenTabs } from './ScreenTabs.tsx';
import { launchState, shortfall, spendRows, stampsOf, stampFor } from '../lib/office-view.ts';
import type { ScreenParams } from '../lib/params.ts';
import { screenSearch } from '../lib/params.ts';
import { shiftCaption, type PlayState, type ScreenId } from '../lib/session.ts';

interface ShellProps {
  readonly play: PlayState;
  readonly params: ScreenParams;
  readonly onScreen: (screen: ScreenId) => void;
  readonly onStep: () => Promise<void>;
  readonly onView: (shift: number) => void;
  /** Новая партия: новая сессия с теми же параметрами. */
  readonly onNewGame: () => Promise<void>;
  readonly pendingNew: boolean;
}

function money(value: number): string {
  return String(value);
}

export function OfficeScreen(props: ShellProps): JSX.Element {
  const { play, params } = props;
  const [load, setLoad] = useState<OfficeResponse | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [pending, setPending] = useState(false);

  const at = Math.max(0, Math.floor(play.minute));

  useEffect(() => {
    if (play.playing) {
      return undefined;
    }
    let alive = true;
    void (async () => {
      try {
        // Кабинет читает по смене: это его единица. Минута — только для
        // команд, чтобы решение попало на ту же минуту, что видит экран.
        const next = await loadOffice(client, play.sessionId, play.viewShift);
        if (alive) {
          setLoad(next);
          setError(null);
        }
      } catch (caught: unknown) {
        if (alive) {
          setError(caught instanceof Error ? caught.message : 'Кабинет недоступен');
        }
      }
    })();
    return () => {
      alive = false;
    };
  }, [play.sessionId, play.serverShift, play.viewShift, play.playing]);

  async function act(body: Parameters<typeof client.officeAct>[1]): Promise<void> {
    setPending(true);
    try {
      const next = await client.officeAct(play.sessionId, body);
      setLoad(next);
      setError(null);
    } catch (caught: unknown) {
      setError(caught instanceof Error ? caught.message : 'Решение отклонено');
    } finally {
      setPending(false);
    }
  }

  const ready = load !== null && error === null;
  const stamps = load === null ? [] : stampsOf(load.journal);
  const spends = load === null ? [] : spendRows(load.journal);

  return (
    <div className="sheet" data-screen="office" data-mode={viewMode('office')} data-ready={ready ? 'true' : 'false'}>
      <header className="sheet-head">
        <div>
          <ScreenTabs screen="office" onScreen={props.onScreen} />
          <h1>Кабинет</h1>
          <p className="sub">{shiftCaption(play)}</p>
          <p className="sub">уровень {params.level} · помеха {params.overlay} · seed {params.seed}</p>
        </div>
        <div className="controls">
          <a className="alt-link" href={screenSearch(params, 'dashboard')}>свод</a>
          <button
            type="button"
            className="act"
            onClick={() => void props.onStep()}
            disabled={!play.endless && play.serverShift >= play.shiftCount - 1}
          >
            следующая смена
          </button>
        </div>
      </header>
      {/* Сброс партии — отдельной группой: нажатие по ошибке здесь стоит всей
          партии, а не одного заказа, и рядом с «взять» ему не место. */}
      <div className="new-game" data-block="new-game">
        <button
          type="button"
          className="act quiet"
          data-action="new-game"
          onClick={() => void props.onNewGame()}
          disabled={props.pendingNew}
        >
          Новая партия
        </button>
      </div>
      {play.playback ? <p className="error" data-playback="on">Идёт просмотр записи. Новое решение не принимается.</p> : null}
      {error !== null ? <p className="error">{error}</p> : null}
      {load === null ? <p>Считаем кабинет…</p> : (
        <>
          <section className="money-hero" data-block="money">
            <p className="money-balance">{money(load.money.balance)}</p>
            <p className="sub">доход {money(load.money.income)} · расход {money(load.money.expense)}</p>
            {spends.length === 0 ? <p className="ink-faint">Списаний пока нет.</p> : (
              <ul className="spend-list">
                {spends.map((row, index) => (
                  <li key={`${row.reason}-${index}`}>списание {money(row.amount)}: {row.reason}</li>
                ))}
              </ul>
            )}
          </section>
          <section className="office-block" data-decision="take">
            <h2>Взять заказ</h2>
            <p className="ink-faint">Рядом три варианта. Колонка — <b>срок</b>, оплата и прибыль.</p>
            {load.offers.length === 0 ? <p className="ink-faint">Входящих заказов нет.</p> : (
              <div className="offer-grid">
                {load.offers.map((offer) => (
                  <article key={offer.id} className="offer-card" data-offer={offer.id}>
                    <h3>{offer.id}</h3>
                    <p>{offer.lines.map((line) => `${line.typeId} × ${line.pieces}`).join(', ')}</p>
                    <p className="ink-faint">материал {money(offer.material)}</p>
                    {offer.blockedArea !== null ? (
                      <p className="risk" data-blocked={offer.blockedArea}>участок «{offer.blockedArea}» закрыт, взять можно</p>
                    ) : null}
                    <div className="term-row">
                      {offer.terms.map((term) => (
                        <div key={term.kind} className={term.risky ? 'term-choice term-risky' : 'term-choice'}>
                          <div>{term.label}, {shiftWord(term.shifts)}</div>
                          <div>оплата {money(term.payment)}</div>
                          <div>прибыль {money(term.profit)}</div>
                          {term.risky ? <div className="risk">рискованный</div> : <div className="ink-faint">по расчёту</div>}
                          <button type="button" className="act" disabled={pending} onClick={() => void act({ type: 'take', offerId: offer.id, term: term.kind, at })}>взять</button>
                        </div>
                      ))}
                    </div>
                    <button type="button" disabled={pending} onClick={() => void act({ type: 'reject', offerId: offer.id, at })}>отклонить</button>
                  </article>
                ))}
              </div>
            )}
          </section>
          {stamps.some((stamp) => stamp.kind === 'rejected') ? (
            <section className="office-block" data-decided="closed">
              {stamps.filter((stamp) => stamp.kind === 'rejected').map((stamp) => (
                <article key={stamp.orderId} className="offer-card decided-card" data-order={stamp.orderId}>
                  <h3>{stamp.orderId}</h3>
                  <span className="decision-stamp" data-stamp={stamp.kind}>{stamp.label} · смена {stamp.shift}</span>
                </article>
              ))}
            </section>
          ) : null}
          <section className="office-block" data-block="warehouse">
            <h2>Склад готовой продукции</h2>
            <div className="warehouse">
              <div className="warehouse-meter">
                <div
                  className="warehouse-fill"
                  data-filled={Math.round(load.warehouse.filled * 100)}
                  // Пустой склад — пустая полоса: Math.max(1, ...) рисовал
                  // заметный сегмент при нуле и врал про занятое место.
                  style={{ width: `${Math.round(load.warehouse.filled * 100)}%` }}
                />
              </div>
              <p className="sub" data-stored={load.warehouse.stored}>
                занято {load.warehouse.stored} из {load.warehouse.capacity} деталей
              </p>
              {load.warehouse.orders.length === 0 ? (
                <p className="ink-faint">Склад пуст: заказы уходят сразу, как их забирает заказчик.</p>
              ) : (
                <ul className="warehouse-list">
                  {load.warehouse.orders.map((row) => (
                    <li key={row.orderId} data-waiting={row.orderId}>
                      <span>{row.orderId}</span>
                      <span className="ink-faint">{row.pieces} дет</span>
                      <span className="wait-note">заказчик через {row.waiting} мин</span>
                    </li>
                  ))}
                </ul>
              )}
            </div>
          </section>

          <section className="office-block" data-block="orders">
            <h2>Заказы</h2>
            {load.orders.length === 0 ? <p className="ink-faint">Пока ничего не взято.</p> : (
              <div className="offer-grid">
                {load.orders.map((order) => {
                  const stamp = stampFor(stamps, order.id);
                  // Запуск закрыт: денег на материал не хватает или нет станка
                  // нужного класса. Причину присылает сервер той же проверкой,
                  // которой руководствуется сам запуск.
                  const gate = launchState(order, load.money.balance);
                  return (
                    <article key={order.id} className="offer-card">
                      <h3>{order.id}</h3>
                      {stamp !== null ? (
                        <span className="decision-stamp" data-stamp={stamp.kind}>{stamp.label} · смена {stamp.shift}</span>
                      ) : null}
                      <p>{order.termLabel}{order.risky ? ', рискованный' : ''}</p>
                      <p>{order.phaseLabel}</p>
                      {order.paid > 0 ? (
                        <p className="income" data-paid={order.paid}>оплачено {money(order.paid)}</p>
                      ) : null}
                      <p className="ink-faint">материал {money(order.material)}</p>
                      {gate.closed ? (
                        <div className="risk" data-launch-blocked="true">
                          {gate.reason !== null ? <p>{gate.reason}</p> : null}
                          {gate.lack !== null ? <p>не хватает {money(gate.lack)}</p> : null}
                        </div>
                      ) : null}
                      <p>итог {money(order.result)}</p>
                      {order.phase === 'taken' ? (
                        <button type="button" className="act" disabled={pending || gate.closed} onClick={() => void act({ type: 'launch', orderId: order.id, at })}>запустить</button>
                      ) : null}
                    </article>
                  );
                })}
              </div>
            )}
          </section>
          <section className="office-block" data-block="load">
            <h2>Загрузка</h2>
            <table className="areas-table">
              <thead>
                <tr>
                  <th>участок</th>
                  <th>загрузка</th>
                  <th>покрытие</th>
                </tr>
              </thead>
              <tbody>
                {load.areas.map((area) => (
                  <tr key={area.areaId}>
                    <td>{area.areaName}</td>
                    <td>{area.load.toFixed(2)}</td>
                    <td>{area.coverage.toFixed(2)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </section>
          {load.outcome !== null ? (
            <section className="office-block" data-block="outcome">
              <h2>Итог горизонта</h2>
              <p>
                счёт {money(load.outcome.balance)}, прибыль {money(load.outcome.profit)},
                в срок {load.outcome.onTime}, сорвано {load.outcome.missed}
              </p>
              <p className="ink-faint">
                материал {money(load.outcome.material)}, станки {money(load.outcome.machineCost)}, штрафы {money(load.outcome.penalties)}
              </p>
            </section>
          ) : null}
          <section className="office-block" data-decision="buy">
            <h2>Купить станок</h2>
            <p className="ink-faint">Цена и какие типы откроет. Деньги сейчас, станок со следующей смены.</p>
            <div className="offer-grid">
              {load.purchases.map((item) => {
                const lack = shortfall(load.money.balance, item.price);
                return (
                  <article key={`${item.areaId}-${item.typeId}`} className="offer-card" data-purchase={item.areaId}>
                    <h3>{item.areaName}</h3>
                    <p>{item.typeName}</p>
                    <p>цена {money(item.price)}</p>
                    <p data-opens={item.opens.join(',')}>откроет {item.opens.join(', ')}</p>
                    {lack !== null ? <p className="risk">не хватает {money(lack)}</p> : null}
                    <button type="button" className="act" disabled={pending || lack !== null} onClick={() => void act({ type: 'buy', areaId: item.areaId, typeId: item.typeId, at })}>купить</button>
                  </article>
                );
              })}
            </div>
          </section>
        </>
      )}
    </div>
  );
}
