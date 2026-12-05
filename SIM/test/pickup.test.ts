/**
 * Задержка забора заказчиком: заказ стоит на складе, занимает место,
 * оплата приходит при заборе. И видимость этого на экране.
 */
import assert from 'node:assert/strict';
import test from 'node:test';

import { pieces } from '../contract/quantity.ts';
import { createRng } from '../contract/rng.ts';
import { CONTRACT_STAND } from '../contract/stand.ts';
import { launchBatch } from '../plant/batch.ts';
import { runShop } from '../plant/engine.ts';
import { createShop } from '../plant/state.ts';
import { officeAt, type GameCommand } from '../run/game.ts';

const SHIFT = 720;
const OPTIONS = { seed: 7, horizonShifts: 14 } as const;

function runWith(delay: number, qty = 2) {
  const shop = launchBatch(createShop(), {
    id: 'b1',
    orderId: 'o1',
    typeId: 'тип-1',
    qty: pieces(qty),
    materialReady: true,
    designDocReady: true,
  });
  return runShop({
    shop,
    dueByBatch: new Map([['b1', 90000]]),
    rng: createRng(1),
    controlRng: createRng(1),
    seed: 42,
    controlEnabled: false,
    horizonShifts: 6,
    warehouseCapacity: CONTRACT_STAND.warehouseCapacity,
    shipOnCompletion: true,
    pickupDelay: delay,
  });
}

test('задержка забора задана в контракте', () => {
  assert.equal(CONTRACT_STAND.pickupDelayMinutes, 360);
});

test('без задержки заказчик забирает в минуту приёмки', () => {
  const run = runWith(0);
  const last = run.completions.filter((row) => row.warehouse).at(-1);
  assert.ok(last !== undefined);
  assert.equal(run.shipments.length, 1);
  assert.equal(run.shipments[0]?.at, last.at, 'забрал сразу');
});

test('с задержкой забор ровно через заданное время', () => {
  const run = runWith(360);
  const last = run.completions.filter((row) => row.warehouse).at(-1);
  assert.ok(last !== undefined);
  assert.equal(run.shipments.length, 1);
  // Забор — точка времени, а не граница смены: иначе выходило «до конца смены».
  assert.equal(run.shipments[0]?.at, last.at + 360);
});

test('заказ ждёт на складе: собран, но не забран', () => {
  const run = runWith(360);
  const last = run.completions.filter((row) => row.warehouse).at(-1);
  assert.ok(last !== undefined);
  assert.equal(run.pickups.length, 1, 'ожидание записано');
  assert.equal(run.pickups[0]?.stockedAt, last.at);
  assert.equal(run.pickups[0]?.pickupAt, last.at + 360);
});

test('пока заказ на складе, деньги не пришли', () => {
  const commands: GameCommand[] = [
    { type: 'take', offerId: 'offer-1', term: 'long', at: 0 },
    { type: 'launch', orderId: 'offer-1', at: 10 },
  ];
  const onStock = officeAt(commands, { ...OPTIONS, shift: 0, minute: 1920 });
  const order = onStock.orders.find((o) => o.id === 'offer-1');
  assert.ok(onStock.warehouse.stored > 0, 'детали лежат на складе');
  assert.equal(order?.paid, 0, 'но оплаты ещё нет');
});

test('после забора деньги пришли', () => {
  const commands: GameCommand[] = [
    { type: 'take', offerId: 'offer-1', term: 'long', at: 0 },
    { type: 'launch', orderId: 'offer-1', at: 10 },
  ];
  const after = officeAt(commands, { ...OPTIONS, shift: 0, minute: 2400 });
  const order = after.orders.find((o) => o.id === 'offer-1');
  assert.equal(after.warehouse.stored, 0, 'склад свободен');
  assert.ok((order?.paid ?? 0) > 0, 'оплата пришла при заборе');
});

test('экран видит, кто ждёт заказчика и сколько минут', () => {
  const commands: GameCommand[] = [
    { type: 'take', offerId: 'offer-1', term: 'long', at: 0 },
    { type: 'launch', orderId: 'offer-1', at: 10 },
  ];
  const early = officeAt(commands, { ...OPTIONS, shift: 0, minute: 1920 });
  const waiting = early.warehouse.orders.find((row) => row.orderId === 'offer-1');
  assert.ok(waiting !== undefined, 'заказ в списке ожидания');
  assert.ok(waiting.waiting > 0, `ждать ещё ${waiting.waiting} мин`);

  const later = officeAt(commands, { ...OPTIONS, shift: 0, minute: 2160 });
  const same = later.warehouse.orders.find((row) => row.orderId === 'offer-1');
  assert.ok(same !== undefined);
  assert.ok(same.waiting < waiting.waiting, 'ожидание убывает');

  const after = officeAt(commands, { ...OPTIONS, shift: 0, minute: 2400 });
  assert.equal(after.warehouse.orders.length, 0, 'забрали — из ожидания ушёл');
});

test('склад показывает занятое место', () => {
  const commands: GameCommand[] = [
    { type: 'take', offerId: 'offer-1', term: 'long', at: 0 },
    { type: 'launch', orderId: 'offer-1', at: 10 },
  ];
  const body = officeAt(commands, { ...OPTIONS, shift: 0, minute: 1920 });
  assert.equal(body.warehouse.capacity, CONTRACT_STAND.warehouseCapacity);
  assert.ok(body.warehouse.stored > 0);
  assert.ok(body.warehouse.filled > 0 && body.warehouse.filled <= 1, 'доля в пределах 0..1');
});

test('стенд задержки не знает: прогон без неё не меняется', () => {
  const without = runWith(0);
  const withDelay = runWith(360);
  const count = (run: typeof without) => run.completions.length;
  assert.equal(count(without), count(withDelay), 'состав операций тот же');
});
