/**
 * Реальное время и запись партии.
 * Скорость читается из контракта. Минута решения приходит от клиента.
 */
import assert from 'node:assert/strict';
import test from 'node:test';

import { buildApp } from '../api/server.ts';
import { pathV1 } from '../api/version.ts';
import { CONTRACT_STAND } from '../contract/stand.ts';
import { SHIFT_MINUTES } from '../contract/time.ts';
import {
  buy,
  gameTrace,
  launch,
  officeAt,
  openGame,
  replay,
  shopAt,
  take,
  type GameCommand,
} from '../run/game.ts';
import { readRecord, recordOf } from '../run/record.ts';

test('скорость одна и лежит в контракте: смена идёт ровно час', () => {
  assert.equal(typeof CONTRACT_STAND.minutesPerSecond, 'number');
  // Реальное время: смена 720 минут длится час. 720 / 3600 = 0.2.
  const shiftSeconds = SHIFT_MINUTES / CONTRACT_STAND.minutesPerSecond;
  assert.equal(shiftSeconds, 60 * 60, 'смена идёт час, а не 12 секунд');
});

test('минута 500 записывается как 500, без минуты отказ', async () => {
  const app = await buildApp();
  try {
    const created = await app.inject({
      method: 'POST',
      url: pathV1('/sessions'),
      payload: { seed: 42, level: 'clean', overlay: 'none' },
    });
    const id = (created.json() as { id: string }).id;
    const session = created.json() as { currentShift: number; minutesPerSecond: number };
    assert.equal(session.currentShift, 0);
    assert.equal(session.minutesPerSecond, CONTRACT_STAND.minutesPerSecond);
    const missing = await app.inject({
      method: 'POST',
      url: pathV1(`/sessions/${id}/office`),
      payload: { type: 'take', offerId: 'offer-1', term: 'short' },
    });
    assert.equal(missing.statusCode, 400, missing.body);
    const taken = await app.inject({
      method: 'POST',
      url: pathV1(`/sessions/${id}/office`),
      payload: { type: 'take', offerId: 'offer-1', term: 'short', at: 500 },
    });
    assert.equal(taken.statusCode, 200, taken.body);
    const record = await app.inject({ method: 'GET', url: pathV1(`/sessions/${id}/record`) });
    const body = record.json() as { commands: { type: string; at: number }[] };
    assert.equal(body.commands.length, 1);
    assert.equal(body.commands[0]?.type, 'take');
    assert.equal(body.commands[0]?.at, 500);
    const early = await app.inject({ method: 'GET', url: pathV1(`/sessions/${id}/office?minute=100`) });
    const earlyBody = early.json() as { orders: unknown[] };
    assert.equal(earlyBody.orders.length, 0);
    const seen = await app.inject({ method: 'GET', url: pathV1(`/sessions/${id}/office?minute=500`) });
    const seenBody = seen.json() as { orders: { id: string }[] };
    assert.equal(seenBody.orders[0]?.id, 'offer-1');
  } finally {
    await app.close();
  }
});

test('запуск и покупка смотрят в минуту цеха', () => {
  let state = openGame({ opening: 200000, seed: 42 });
  state = take(state, 'offer-2', 'long', 0);
  state = launch(state, 'offer-2', 500);
  const trace = gameTrace(state, 'clean', 'none');
  const appeared = trace.events.filter((event) => event.type === 'batch-appeared');
  assert.ok(appeared.length > 0);
  assert.ok(appeared.every((event) => event.at === 500));
  state = buy(state, 'area-mill', 'type-mill', 500);
  assert.equal(state.owned[0]?.availableFrom, 720);
  assert.equal(shopAt(state, 0).resources.some((resource) => resource.id.startsWith('bought-')), false);
  const later = shopAt(state, 720);
  assert.equal(later.resources.some((resource) => resource.id === 'bought-area-mill-1'), true);
});

test('запись хранит четыре команды и исход, файл и объект читаются одинаково', () => {
  const commands: GameCommand[] = [
    { type: 'take', offerId: 'offer-2', term: 'long', at: 0 },
    { type: 'reject', offerId: 'offer-1', at: 10 },
    { type: 'launch', orderId: 'offer-2', at: 20 },
    { type: 'buy', areaId: 'area-mill', typeId: 'type-mill', at: 30 },
  ];
  const options = { seed: 42, opening: 200000, horizonShifts: 12 };
  const record = recordOf(commands, options);
  assert.deepEqual(record.commands.map((command) => command.type), ['take', 'reject', 'launch', 'buy']);
  assert.equal(record.commands.every((command) => typeof command === 'object' && typeof command.type === 'string'), true);
  assert.equal(JSON.stringify(record).includes('взять заказ'), false);
  assert.equal(typeof record.outcome.balance, 'number');
  assert.equal(typeof record.outcome.onTime, 'number');
  assert.equal(typeof record.outcome.missed, 'number');
  assert.equal(typeof record.outcome.penalties, 'number');
  const fromFile = readRecord(JSON.stringify(record));
  const fromObject = readRecord(record);
  assert.deepEqual(fromFile, fromObject);
  const tampered = readRecord({
    commands: record.commands,
    outcome: { balance: 1, onTime: 2, missed: 3, penalties: 4 },
  });
  assert.equal(tampered.outcome.balance, 1);
  assert.equal(tampered.outcome.onTime, 2);
  const live = gameTrace(replay(commands, options), 'clean', 'none');
  const played = gameTrace(replay(fromFile.commands, options), 'clean', 'none');
  assert.deepEqual(played.events, live.events);
});

test('решение видно со своей минуты', () => {
  const commands: GameCommand[] = [
    { type: 'take', offerId: 'offer-2', term: 'mid', at: 100 },
    { type: 'reject', offerId: 'offer-1', at: 400 },
  ];
  const early = officeAt(commands, { seed: 42, horizonShifts: 12, shift: 0, minute: 100 });
  assert.equal(early.orders.length, 1);
  assert.equal(early.journal.some((row) => row.action.includes('offer-1')), false);
  const later = officeAt(commands, { seed: 42, horizonShifts: 12, shift: 0, minute: 400 });
  assert.equal(later.journal.some((row) => row.action.includes('offer-1')), true);
  assert.equal(later.orders.length, 1);
});

test('просмотр не меняет запись и отказ виден, повтор даёт то же', async () => {
  const app = await buildApp();
  try {
    const created = await app.inject({
      method: 'POST',
      url: pathV1('/sessions'),
      payload: { seed: 42, level: 'clean', overlay: 'none' },
    });
    const id = (created.json() as { id: string }).id;
    await app.inject({
      method: 'POST',
      url: pathV1(`/sessions/${id}/office`),
      payload: { type: 'take', offerId: 'offer-2', term: 'long', at: 0 },
    });
    await app.inject({
      method: 'POST',
      url: pathV1(`/sessions/${id}/office`),
      payload: { type: 'reject', offerId: 'offer-1', at: 15 },
    });
    const first = await app.inject({ method: 'POST', url: pathV1(`/sessions/${id}/playback`) });
    assert.equal(first.statusCode, 200, first.body);
    const second = await app.inject({ method: 'POST', url: pathV1(`/sessions/${id}/playback`) });
    assert.deepEqual(second.json(), first.json());
    const again = await app.inject({ method: 'GET', url: pathV1(`/sessions/${id}/record`) });
    assert.deepEqual(again.json(), first.json());
    const refused = await app.inject({
      method: 'POST',
      url: pathV1(`/sessions/${id}/office`),
      payload: { type: 'launch', orderId: 'offer-2', at: 20 },
    });
    assert.equal(refused.statusCode, 409, refused.body);
    const error = (refused.json() as { error: string }).error;
    assert.match(error, /просмотр/);
    const after = await app.inject({ method: 'GET', url: pathV1(`/sessions/${id}/record`) });
    assert.deepEqual(after.json(), first.json());
  } finally {
    await app.close();
  }
});

test('стенд не пишется в запись', async () => {
  const app = await buildApp();
  try {
    const created = await app.inject({
      method: 'POST',
      url: pathV1('/sessions'),
      payload: { seed: 42, level: 'clean', overlay: 'none' },
    });
    const id = (created.json() as { id: string }).id;
    const decided = await app.inject({
      method: 'POST',
      url: pathV1(`/sessions/${id}/decisions`),
      payload: { type: 'priority', batchId: 'batch-1', rank: 1 },
    });
    assert.equal(decided.statusCode, 200, decided.body);
    const record = await app.inject({ method: 'GET', url: pathV1(`/sessions/${id}/record`) });
    const body = record.json() as { commands: unknown[] };
    assert.deepEqual(body.commands, []);
    assert.equal(JSON.stringify(body).includes('batch-1'), false);
  } finally {
    await app.close();
  }
});
