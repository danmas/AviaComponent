/**
 * Игра идёт бесконечно: смена не бывает последней, взятый заказ не срывается
 * сам, входящие не кончаются.
 */
import assert from 'node:assert/strict';
import test from 'node:test';

import { nextPortion, officeAt, openGame, take, type GameCommand } from '../run/game.ts';
import { buildApp } from '../api/server.ts';
import { pathV1 } from '../api/version.ts';

const SHIFT = 720;

async function advance(app: Awaited<ReturnType<typeof buildApp>>, id: string) {
  return app.inject({ method: 'POST', url: pathV1(`/sessions/${id}/advance`) });
}

test('смена не бывает последней: одиннадцатая переходит в двенадцатую', async () => {
  const app = await buildApp();
  try {
    const created = await app.inject({
      method: 'POST',
      url: pathV1('/sessions'),
      payload: { seed: 7, level: 'clean', overlay: 'none', endless: true },
    });
    assert.equal(created.statusCode, 201);
    const id = (created.json() as { id: string }).id;

    for (let shift = 1; shift <= 11; shift += 1) {
      const step = await advance(app, id);
      assert.equal(step.statusCode, 200, step.body);
    }
    // Прежняя игра здесь отвечала 409: «Сессия дошла до последней смены».
    const beyond = await advance(app, id);
    assert.equal(beyond.statusCode, 200, beyond.body);
    assert.equal((beyond.json() as { currentShift: number }).currentShift, 12);
  } finally {
    await app.close();
  }
});

test('долгая партия: двадцать смен подряд проходят', async () => {
  const app = await buildApp();
  try {
    const created = await app.inject({
      method: 'POST',
      url: pathV1('/sessions'),
      payload: { seed: 7, level: 'clean', overlay: 'none', endless: true },
    });
    const id = (created.json() as { id: string }).id;
    for (let shift = 1; shift <= 20; shift += 1) {
      const step = await advance(app, id);
      assert.equal(step.statusCode, 200, `смена ${shift}: ${step.body}`);
    }
    const view = (await app.inject({ method: 'GET', url: pathV1(`/sessions/${id}`) })).json() as { currentShift: number };
    assert.equal(view.currentShift, 20);
  } finally {
    await app.close();
  }
});

test('стенд конечен: его горизонт остаётся пределом', async () => {
  const app = await buildApp();
  try {
    const created = await app.inject({
      method: 'POST',
      url: pathV1('/sessions'),
      payload: { seed: 7, level: 'clean', overlay: 'none' },
    });
    const id = (created.json() as { id: string }).id;
    const horizon = (created.json() as { horizonShifts: number }).horizonShifts;
    for (let shift = 1; shift < horizon; shift += 1) {
      assert.equal((await advance(app, id)).statusCode, 200);
    }
    const refused = await advance(app, id);
    assert.equal(refused.statusCode, 409);
  } finally {
    await app.close();
  }
});

test('взятый заказ не срывается сам на границе горизонта', () => {
  const commands: GameCommand[] = [
    { type: 'take', offerId: 'offer-1', term: 'long', at: 11 * SHIFT + 100 },
  ];
  // Минута сразу за границей исходного горизонта: раньше здесь срабатывал
  // settle и переводил заказ в 'missed' со штрафом.
  const body = officeAt(commands, { seed: 7, horizonShifts: 14, shift: 0, minute: 12 * SHIFT });
  const order = body.orders.find((item) => item.id === 'offer-1');
  assert.equal(order?.phase, 'taken');
  assert.equal(order?.result, 0, 'штрафа нет: итог заказа нулевой');
  assert.equal(body.outcome, null, 'итог не наступает сам');
});

test('итог считается по требованию', () => {
  const commands: GameCommand[] = [{ type: 'take', offerId: 'offer-1', term: 'long', at: 0 }];
  const body = officeAt(commands, { seed: 7, horizonShifts: 12, shift: 0, minute: 12 * SHIFT, settled: true });
  assert.notEqual(body.outcome, null);
});

test('входящие не кончаются: после решения по всем подвозится порция', () => {
  const commands: GameCommand[] = [];
  for (let i = 1; i <= 10; i += 1) {
    commands.push({ type: 'reject', offerId: `offer-${i}`, at: 0 });
  }
  const body = officeAt(commands, { seed: 7, horizonShifts: 12, shift: 0, minute: 0 });
  assert.equal(body.offers.length, 10, 'порция того же размера');
  assert.equal(body.offers[0]?.id, 'offer-11', 'номера продолжают ряд');
});

test('решение по новой порции проходит и повторяется', () => {
  const commands: GameCommand[] = [];
  for (let i = 1; i <= 10; i += 1) {
    commands.push({ type: 'reject', offerId: `offer-${i}`, at: 0 });
  }
  const withNew: GameCommand[] = [...commands, { type: 'take', offerId: 'offer-11', term: 'long', at: 5 }];
  const first = officeAt(withNew, { seed: 7, horizonShifts: 12, shift: 0, minute: 5 });
  const second = officeAt(withNew, { seed: 7, horizonShifts: 12, shift: 0, minute: 5 });
  assert.equal(first.orders.length, 1);
  assert.equal(first.orders[0]?.id, 'offer-11');
  assert.deepEqual(first.orders, second.orders, 'повтор даёт тот же итог');
});

test('новая порция не повторяет уже решённые номера', () => {
  const state = openGame({ seed: 7, horizonShifts: 12 });
  const portion = nextPortion(state, new Set(['offer-1', 'offer-10']));
  assert.equal(portion[0]?.id, 'offer-11');
  assert.equal(new Set(portion.map((offer) => offer.id)).size, portion.length);
});

test('долгая партия считается дёшево', () => {
  const commands: GameCommand[] = [];
  for (let shift = 0; shift < 20; shift += 1) {
    commands.push({ type: 'take', offerId: `offer-${shift + 1}`, term: 'long', at: shift * SHIFT + 5 });
  }
  const t0 = performance.now();
  const body = officeAt(commands, { seed: 7, horizonShifts: 24, shift: 0, minute: 19 * SHIFT + 500 });
  const ms = performance.now() - t0;
  assert.equal(body.orders.length, 20);
  // Щедрая граница: замер давал около 1 мс, здесь проверяется порядок, не точность.
  assert.ok(ms < 500, `кабинет на 20 заказах занял ${ms.toFixed(0)} мс`);
});
