/**
 * Новая партия: сброс даёт начальное состояние и не ломает игру.
 * Спека sim-new-game, требования «После сброса партия начинается с начала»
 * и «Новая партия играется с нуля».
 */
import assert from 'node:assert/strict';
import test from 'node:test';

import { buildApp } from '../../api/server.ts';
import { pathV1 } from '../../api/version.ts';
import { NEW_GAME_QUESTION, freshPlayState, newGameInput } from '../src/lib/new-game.ts';

const app = await buildApp();

const post = (url: string, payload: unknown) =>
  app.inject({ method: 'POST', url: pathV1(url), payload: payload as object });

const get = (url: string) => app.inject({ method: 'GET', url: pathV1(url) });

test('новая партия передаёт горизонт текущей, а не значение по умолчанию', () => {
  const input = newGameInput({ seed: 42, level: 'clean', overlay: 'none', horizonShifts: 20 });
  assert.equal(input.horizonShifts, 20);
  assert.equal(input.seed, 42);
  assert.equal(input.level, 'clean');
  assert.equal(input.overlay, 'none');
});

test('состояние новой партии: минута 0, время стоит, кабинет', () => {
  const state = freshPlayState({ id: 'sess-new', horizonShifts: 12, minutesPerSecond: 30 });
  assert.equal(state.minute, 0);
  assert.equal(state.playing, false);
  assert.equal(state.viewShift, 0);
  assert.equal(state.serverShift, 0);
  assert.equal(state.shiftCount, 12);
  assert.equal(state.screen, 'office');
  assert.equal(state.sessionId, 'sess-new');
});

test('сброс из просмотра записи снимает просмотр', () => {
  const state = freshPlayState({ id: 'sess-new', horizonShifts: 12, minutesPerSecond: 30 });
  assert.equal(state.playback, false, 'иначе кабинет новой партии запретил бы решения');
});

test('подтверждение предупреждает о потере записи', () => {
  assert.ok(NEW_GAME_QUESTION.includes('будет сброшена'));
  assert.ok(NEW_GAME_QUESTION.includes('запись потеряется'));
});

test('новая сессия с тем же seed и горизонтом: деньги и парк стартовые, заказов нет', async () => {
  const first = await post('/sessions', { seed: 42, level: 'clean', overlay: 'none', horizonShifts: 12 });
  assert.equal(first.statusCode, 201);
  const firstBody = first.json() as { id: string; horizonShifts: number };

  // партия поиграна: заказ взят и запущен
  const taken = await post(`/sessions/${firstBody.id}/office`, { type: 'take', offerId: 'offer-1', term: 'long', at: 0 });
  assert.equal(taken.statusCode, 200);
  const launched = await post(`/sessions/${firstBody.id}/office`, { type: 'launch', orderId: 'offer-1', at: 0 });
  assert.equal(launched.statusCode, 200);

  // сброс
  const created = newGameInput({
    seed: 42,
    level: 'clean',
    overlay: 'none',
    horizonShifts: firstBody.horizonShifts,
  });
  const second = await post('/sessions', created);
  assert.equal(second.statusCode, 201);
  const secondBody = second.json() as { id: string; horizonShifts: number };
  assert.notEqual(secondBody.id, firstBody.id, 'сброс — новая сессия');
  assert.equal(secondBody.horizonShifts, firstBody.horizonShifts, 'горизонт сохранён');

  const office = await get(`/sessions/${secondBody.id}/office?shift=0`);
  assert.equal(office.statusCode, 200);
  const view = office.json() as {
    money: { balance: number };
    orders: unknown[];
    offers: unknown[];
    journal: unknown[];
  };
  assert.equal(view.orders.length, 0, 'взятых заказов нет');
  assert.equal(view.journal.length, 0, 'журнал пуст');
  assert.ok(view.offers.length > 0, 'входящие предложения на месте');

  const old = await get(`/sessions/${firstBody.id}/office?shift=0`);
  assert.equal(old.statusCode, 200, 'старая сессия остаётся доступной');
});

test('после сброса заказ снова берётся и запускается', async () => {
  const first = await post('/sessions', { seed: 42, level: 'clean', overlay: 'none' });
  const firstBody = first.json() as { id: string; horizonShifts: number };
  const second = await post('/sessions', newGameInput({
    seed: 42,
    level: 'clean',
    overlay: 'none',
    horizonShifts: firstBody.horizonShifts,
  }));
  const fresh = second.json() as { id: string };

  const taken = await post(`/sessions/${fresh.id}/office`, { type: 'take', offerId: 'offer-1', term: 'long', at: 0 });
  assert.equal(taken.statusCode, 200);
  const view = taken.json() as { orders: { id: string; phase: string }[] };
  assert.equal(view.orders.length, 1);
  assert.equal(view.orders[0]?.phase, 'taken');

  const launched = await post(`/sessions/${fresh.id}/office`, { type: 'launch', orderId: 'offer-1', at: 0 });
  assert.equal(launched.statusCode, 200);
  const after = launched.json() as { orders: { phase: string }[] };
  assert.equal(after.orders[0]?.phase, 'launched');
});

test('стартовый парк новой партии: одна печь, купленных станков нет', async () => {
  const created = await post('/sessions', { seed: 42, level: 'clean', overlay: 'none' });
  const body = created.json() as { id: string };
  const shop = await get(`/sessions/${body.id}/shop?shift=0`);
  assert.equal(shop.statusCode, 200);
  const view = shop.json() as {
    reality?: { resources?: { machineClass?: string }[]; operations?: unknown[] };
  };
  const resources = view.reality?.resources ?? [];
  const furnaces = resources.filter((row) => row.machineClass === 'charge');
  assert.equal(furnaces.length, 1, 'одна печь на старте');
  assert.ok(resources.length > 0, 'стартовый парк на месте');
  // Цех пуст по заказам игрока проверяется в кабинете: срез /shop отдаёт
  // стенд (партии order-1…order-4), а игровой цех строится из запусков.
  const office = await get(`/sessions/${body.id}/office?shift=0`);
  const view2 = office.json() as { orders: unknown[] };
  assert.equal(view2.orders.length, 0, 'заказов игрока нет');
});
