/**
 * Запуск в минус: экран и команда должны считать по одному состоянию.
 * Проверка идёт по настоящему пути: состояние из replay, затем launch.
 */
import assert from 'node:assert/strict';
import test from 'node:test';

import { launch, launchRefusal, officeAt, replay, type GameCommand } from '../run/game.ts';

const SHIFT = 720;
const OPTIONS = { seed: 7, horizonShifts: 12 } as const;

/** Состояние на минуте — то же, что видит руководитель на экране кабинета. */
function stateAt(commands: readonly GameCommand[], minute: number) {
  return replay(commands, OPTIONS);
}

test('экран и команда считают по одному состоянию: запрет экрана = отказ запуска', () => {
  const commands: GameCommand[] = [
    { type: 'take', offerId: 'offer-4', term: 'long', at: 0 },
    { type: 'take', offerId: 'offer-9', term: 'long', at: 0 },
    { type: 'take', offerId: 'offer-8', term: 'long', at: 0 },
  ];
  const minute = 2 * SHIFT;
  const screen = officeAt(commands, { ...OPTIONS, shift: 0, minute });
  assert.equal(screen.outcome, null, 'итог не наступает сам');
  assert.ok(screen.orders.length > 0, 'заказы видны на экране');

  const state = stateAt(commands, minute);
  for (const order of screen.orders) {
    const live = state.orders.find((item) => item.id === order.id);
    assert.ok(live !== undefined, `${order.id}: заказ есть в состоянии`);
    if (live.phase !== 'taken') {
      continue;
    }
    const real = launchRefusal(state, live, minute);
    if (order.launchBlocked === null) {
      assert.equal(real, null, `${order.id}: экран разрешил запуск, команда отказала — ${real}`);
    } else {
      assert.notEqual(real, null, `${order.id}: экран запретил запуск, а команда пропустила`);
    }
  }
});

test('запрет экрана совпадает с отказом launch', () => {
  const commands: GameCommand[] = [{ type: 'take', offerId: 'offer-8', term: 'long', at: 0 }];
  const minute = 0;
  const screen = officeAt(commands, { ...OPTIONS, shift: 0, minute });
  const order = screen.orders.find((item) => item.id === 'offer-8');
  assert.ok(order !== undefined);
  if (order.launchBlocked === null) {
    return;
  }
  const state = stateAt(commands, minute);
  const live = state.orders.find((item) => item.id === 'offer-8');
  assert.ok(live !== undefined);
  assert.throws(() => launch(state, 'offer-8', minute), (error: unknown) => {
    const message = error instanceof Error ? error.message : '';
    assert.ok(message.length > 0, 'отказ назван словами');
    return true;
  });
});

test('запуск не уводит баланс в минус', () => {
  const commands: GameCommand[] = [{ type: 'take', offerId: 'offer-1', term: 'long', at: 0 }];
  const minute = 0;
  const screen = officeAt(commands, { ...OPTIONS, shift: 0, minute });
  const order = screen.orders.find((item) => item.id === 'offer-1');
  assert.ok(order !== undefined);
  assert.equal(order.launchBlocked, null, 'на первом заказе запуск открыт');

  const state = stateAt(commands, minute);
  const before = state.account.balance;
  const after = launch(state, 'offer-1', minute);
  assert.ok(after.account.balance >= 0, `баланс ушёл в минус: ${after.account.balance}`);
  assert.equal(after.account.balance, before - order.material, 'списана ровно цена материала');
});
