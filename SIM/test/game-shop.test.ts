/**
 * Игровой цех строится из запусков. Каталог стенда в кадр не входит.
 */
import assert from 'node:assert/strict';
import test from 'node:test';

import { buildApp } from '../api/server.ts';
import { pathV1 } from '../api/version.ts';
import { MACHINES, PLANT_STAND } from '../plant/stand.ts';
import { runStand } from '../run/run.ts';
import {
  buy,
  gameFleet,
  gameTrace,
  launch,
  openGame,
  shopAt,
  take,
} from '../run/game.ts';

test('на старте одна печь, заказ с термообработкой запускается', () => {
  const fleet = gameFleet();
  const furnaces = fleet.filter((machine) => machine.machineClass === 'charge');
  assert.equal(furnaces.length, 1);
  assert.equal(furnaces[0]?.id, 'area-heat-1');
  assert.equal(PLANT_STAND.furnaceChargePieces, 8);
  let state = openGame();
  assert.equal(state.fleet.filter((machine) => machine.machineClass === 'charge').length, 1);
  state = take(state, 'offer-1', 'long', 0);
  state = launch(state, 'offer-1', 0);
  assert.equal(state.orders[0]?.phase, 'launched');
  assert.equal(state.orders[0]?.launchedAt, 0);
});

test('незапущенный заказ не в кадре, запущенный виден с минуты запуска', () => {
  let held = openGame();
  held = take(held, 'offer-1', 'long', 0);
  const before = gameTrace(held, 'clean', 'none');
  assert.equal(before.events.some((event) => event.type === 'batch-appeared'), false);
  assert.equal(shopAt(held, 0).batches.length, 0);

  let state = openGame();
  state = take(state, 'offer-2', 'long', 0);
  state = launch(state, 'offer-2', 500);
  const trace = gameTrace(state, 'clean', 'incoming');
  const batches = trace.events.filter((event) => event.type === 'batch-appeared');
  assert.ok(batches.length > 0);
  assert.ok(batches.every((event) => event.at === 500));
  const atLaunch = trace.events.filter((event) => event.type === 'batch-appeared' && event.at === 500);
  assert.ok(atLaunch.length > 0);
  // Воздействие «взял заказ» законно стоит на минуте взятия и тоже называет
  // заказ, поэтому проверяем события партии, а не любое упоминание batchId.
  const batchEvents = trace.events.filter(
    (event) => event.type === 'batch-appeared' || event.type === 'operation-ready' || event.type === 'part-appeared',
  );
  assert.equal(
    batchEvents.some((event) => 'batchId' in event && event.batchId.startsWith('offer-2') && event.at < 500),
    false,
  );
});

test('след цеха из запусков, партии и лишние станки стенда не входят', () => {
  const stand = runStand({ seed: 42, level: 'clean', overlay: 'none' });
  const standBatches = new Set(stand.shop.batches.map((batch) => batch.id));
  assert.ok(standBatches.has('batch-1'));
  let state = openGame({ seed: 42 });
  state = take(state, 'offer-1', 'long', 0);
  state = launch(state, 'offer-1', 0);
  const trace = gameTrace(state, 'clean', 'none');
  const gameBatches = trace.events
    .filter((event) => event.type === 'batch-appeared')
    .map((event) => event.batchId);
  assert.ok(gameBatches.includes('offer-1-п1'));
  for (const id of gameBatches) {
    assert.equal(standBatches.has(id), false, id);
  }
  const fleetIds = new Set(gameFleet().map((machine) => machine.id));
  const shop = shopAt(state, 0);
  assert.equal(shop.resources.length, fleetIds.size);
  for (const resource of shop.resources) {
    assert.equal(fleetIds.has(resource.id), true, resource.id);
  }
  assert.equal(MACHINES.some((machine) => machine.id === 'batch-1'), false);
});

test('садка из двух деталей уходит в печь и не ждёт полного комплекта вечно', () => {
  let state = openGame({ seed: 42 });
  state = take(state, 'offer-1', 'long', 0);
  state = launch(state, 'offer-1', 0);
  const trace = gameTrace(state, 'clean', 'none');
  const heat = trace.events.filter((event) => event.type === 'operation-started' && event.areaId === 'area-heat');
  assert.equal(heat.length, 2, 'обе детали заказа из двух штук садятся в печь');
  for (const event of heat) {
    assert.ok(event.at < state.horizonShifts * 720, `старт печи ${event.at} внутри горизонта`);
  }
});

test('движение по HTTP читает запуски, не прогон стенда', async () => {
  const app = await buildApp();
  try {
    const created = await app.inject({
      method: 'POST',
      url: pathV1('/sessions'),
      payload: { seed: 42, level: 'clean', overlay: 'incoming' },
    });
    const id = (created.json() as { id: string }).id;
    await app.inject({
      method: 'POST',
      url: pathV1(`/sessions/${id}/office`),
      payload: { type: 'take', offerId: 'offer-1', term: 'long', at: 0 },
    });
    const held = await app.inject({ method: 'GET', url: pathV1(`/sessions/${id}/movement`) });
    assert.equal(held.statusCode, 200, held.body);
    const quiet = held.json() as { events: { type: string; batchId?: string }[] };
    assert.equal(quiet.events.some((event) => event.type === 'batch-appeared'), false);
    await app.inject({
      method: 'POST',
      url: pathV1(`/sessions/${id}/office`),
      payload: { type: 'launch', orderId: 'offer-1', at: 500 },
    });
    const moved = await app.inject({ method: 'GET', url: pathV1(`/sessions/${id}/movement`) });
    assert.equal(moved.statusCode, 200, moved.body);
    const body = moved.json() as { events: { type: string; at: number; batchId?: string }[] };
    const text = JSON.stringify(body);
    assert.equal(text.includes('batch-1'), false);
    assert.equal(text.includes('"offer-1-п1"'), true);
    const appeared = body.events.filter((event) => event.type === 'batch-appeared');
    assert.ok(appeared.length > 0);
    assert.ok(appeared.every((event) => event.at === 500));
  } finally {
    await app.close();
  }
});
