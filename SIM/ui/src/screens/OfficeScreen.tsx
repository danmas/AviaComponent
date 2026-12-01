/**
 * Кабинет руководителя: взять заказ, выбрать срок, купить станок.
 * Очередей, станков и деталей здесь нет.
 */
import { useEffect, useState } from 'react';

import type { OfficeResponse } from '../../../api-client/types.ts';
import { client } from '../lib/api.ts';
import { loadOffice } from '../lib/office.ts';
import type { ScreenParams } from '../lib/params.ts';
import { screenSearch } from '../lib/params.ts';
import type { PlayState, ScreenId } from '../lib/session.ts';

interface ShellProps {
  readonly play: PlayState;
  readonly params: ScreenParams;
  readonly onScreen: (screen: ScreenId) => void;
  readonly onStep: () => Promise<void>;
  readonly onView: (shift: number) => void;
}

function money(value: number): string {
  return String(value);
}

export function OfficeScreen(props: ShellProps): JSX.Element {
  const { play, params } = props;
  const [load, setLoad] = useState<OfficeResponse | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [pending, setPending] = useState(false);

  useEffect(() => {
    let alive = true;
    void (async () => {
      try {
        const next = await loadOffice(client, play.sessionId);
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
  }, [play.sessionId, play.serverShift]);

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

  return (
    <div className="sheet" data-screen="office" data-ready={ready ? 'true' : 'false'}>
      <header className="sheet-head">
        <div>
          <h1>Кабинет</h1>
          <p className="sub">смена {play.viewShift} из {play.shiftCount - 1}</p>
          <p className="sub">уровень {params.level} · помеха {params.overlay} · seed {params.seed}</p>
          {load !== null ? (
            <p className="sub">счёт {money(load.money.balance)} · доход {money(load.money.income)} · расход {money(load.money.expense)}</p>
          ) : null}
        </div>
        <div className="controls">
          <a className="alt-link" href={screenSearch(params, 'dashboard')}>свод</a>
          <button type="button" onClick={() => void props.onStep()} disabled={play.serverShift >= play.shiftCount - 1}>
            следующая смена
          </button>
        </div>
      </header>
      {error !== null ? <p className="error">{error}</p> : null}
      {load === null ? <p>Считаем кабинет…</p> : (
        <>
          <section className="office-block" data-decision="take">
            <h2>Взять заказ</h2>
            <p className="ink-faint">Срок выбирается здесь. Короткий платит больше и помечен, если он раньше расчётного.</p>
            <table className="areas-table">
              <thead>
                <tr>
                  <th>заявка</th>
                  <th>срок</th>
                  <th>оплата</th>
                  <th>риск</th>
                  <th></th>
                </tr>
              </thead>
              <tbody>
                {load.offers.flatMap((offer) => offer.terms.map((term) => (
                  <tr key={`${offer.id}-${term.kind}`}>
                    <td>{offer.id}</td>
                    <td>{term.label}, {term.shifts} смен</td>
                    <td>{money(term.payment)}</td>
                    <td>{term.risky ? 'рискованный' : 'по расчёту'}</td>
                    <td>
                      <button type="button" disabled={pending} onClick={() => void act({ type: 'take', offerId: offer.id, term: term.kind })}>взять</button>
                    </td>
                  </tr>
                )))}
              </tbody>
            </table>
          </section>
          <section className="office-block" data-decision="buy">
            <h2>Купить станок</h2>
            <p className="ink-faint">Деньги списываются сразу. Станок доступен со следующей смены.</p>
            <table className="areas-table">
              <thead>
                <tr>
                  <th>участок</th>
                  <th>тип</th>
                  <th>цена</th>
                  <th></th>
                </tr>
              </thead>
              <tbody>
                {load.purchases.map((item) => (
                  <tr key={`${item.areaId}-${item.typeId}`}>
                    <td>{item.areaName}</td>
                    <td>{item.typeName}</td>
                    <td>{money(item.price)}</td>
                    <td>
                      <button type="button" disabled={pending} onClick={() => void act({ type: 'buy', areaId: item.areaId, typeId: item.typeId })}>купить</button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </section>
          <section className="office-block" data-block="orders">
            <h2>Заказы</h2>
            {load.orders.length === 0 ? <p className="ink-faint">Пока ничего не взято.</p> : (
              <table className="areas-table">
                <thead>
                  <tr>
                    <th>заявка</th>
                    <th>срок</th>
                    <th>состояние</th>
                    <th>итог</th>
                    <th></th>
                  </tr>
                </thead>
                <tbody>
                  {load.orders.map((order) => (
                    <tr key={order.id}>
                      <td>{order.id}</td>
                      <td>{order.termLabel}{order.risky ? ', рискованный' : ''}</td>
                      <td>{order.phaseLabel}</td>
                      <td>{money(order.result)}</td>
                      <td>
                        {order.phase === 'taken' ? (
                          <button type="button" disabled={pending} onClick={() => void act({ type: 'launch', orderId: order.id })}>
                            запустить
                          </button>
                        ) : null}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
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
        </>
      )}
    </div>
  );
}
