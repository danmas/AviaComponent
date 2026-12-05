/**
 * Оплата по приёмке на склад и конечная ёмкость склада.
 * Проверка по настоящему пути: replay, officeAt, движок цеха.
 */
import assert from 'node:assert/strict';
import test from 'node:test';

import { pieces } from '../contract/quantity.ts';
import { createRng } from '../contract/rng.ts';
import { CONTRACT_STAND } from '../contract/stand.ts';
import { launchBatch } from '../plant/batch.ts';
import { runShop } from '../plant/engine.ts';
import { createShop } from '../plant/state.ts';
import { officeAt, replay, type GameCommand } from '../run/game.ts';

const SHIFT = 720;
const OPTIONS = { seed: 7, horizonShifts: 12 } as const;

function batchOf(id: string, qty = 6, typeId = 'тип-2') {
  return {
    id,
    orderId: 'o1',
    typeId,
    qty: pieces(qty),
    materialReady: true,
    designDocReady: true,
  };
}

function runWith(warehouseCapacity: number | undefined, qty = 6) {
  const shop = launchBatch(createShop(), batchOf('batch-cap', qty));
  return runShop({
    shop,
    dueByBatch: new Map([['batch-cap', 90000]]),
    rng: createRng(1),
    controlRng: createRng(1),
    seed: 42,
    controlEnabled: false,
    horizonShifts: 4,
    ...(warehouseCapacity === undefined ? {} : { warehouseCapacity }),
  });
}

test('ёмкость склада в контракте — 2000 деталей', () => {
  assert.equal(CONTRACT_STAND.warehouseCapacity, 2000);
});

test('без ёмкости склад принимает все детали', () => {
  const run = runWith(undefined);
  const stored = run.shop.parts.filter((part) => part.status === 'stock').length;
  assert.equal(stored, 6, 'все шесть деталей на складе');
});

test('склад полон: деталь ждёт, приёмок ровно по ёмкости', () => {
  for (const capacity of [1, 2, 3]) {
    const run = runWith(capacity);
    const stored = run.shop.parts.filter((part) => part.status === 'stock').length;
    const waiting = run.shop.parts.filter((part) => part.status === 'ready').length;
    const accepted = run.completions.filter((row) => row.warehouse).length;
    assert.equal(stored, capacity, `ёмкость ${capacity}: на складе ровно столько`);
    assert.equal(accepted, capacity, `ёмкость ${capacity}: приёмок столько же`);
    assert.equal(stored + waiting, 6, `ёмкость ${capacity}: остальные ждут`);
  }
});

test('ёмкость не меньше партии — ждущих нет', () => {
  const run = runWith(6);
  assert.equal(run.shop.parts.filter((part) => part.status === 'ready').length, 0);
});

test('оплата приходит в минуту приёмки, а не в конце партии', () => {
  const commands: GameCommand[] = [
    { type: 'take', offerId: 'offer-1', term: 'long', at: 0 },
    { type: 'launch', orderId: 'offer-1', at: 10 },
  ];
  const early = officeAt(commands, { ...OPTIONS, shift: 0, minute: 1440 });
  assert.equal(early.orders.find((o) => o.id === 'offer-1')?.phase, 'launched');
  assert.equal(early.orders.find((o) => o.id === 'offer-1')?.paid, 0);

  const late = officeAt(commands, { ...OPTIONS, shift: 0, minute: 2880 });
  const order = late.orders.find((o) => o.id === 'offer-1');
  assert.equal(order?.phase, 'paid');
  assert.ok((order?.paid ?? 0) > 0, 'оплата зачислена');
  assert.ok(late.money.balance > early.money.balance, `баланс вырос: ${early.money.balance} → ${late.money.balance}`);
});

test('баланс растёт ровно на оплату заказа', () => {
  const commands: GameCommand[] = [
    { type: 'take', offerId: 'offer-1', term: 'long', at: 0 },
    { type: 'launch', orderId: 'offer-1', at: 10 },
  ];
  const before = officeAt(commands, { ...OPTIONS, shift: 0, minute: 1440 });
  const after = officeAt(commands, { ...OPTIONS, shift: 0, minute: 2880 });
  const order = after.orders.find((o) => o.id === 'offer-1');
  assert.equal(after.money.balance - before.money.balance, order?.paid);
});

test('оплата видна до тратящей команды: второй заказ запускается на заработанные', () => {
  const commands: GameCommand[] = [
    { type: 'take', offerId: 'offer-1', term: 'long', at: 0 },
    { type: 'launch', orderId: 'offer-1', at: 10 },
    { type: 'take', offerId: 'offer-4', term: 'long', at: 5000 },
    { type: 'launch', orderId: 'offer-4', at: 5000 },
  ];
  const state = replay(commands, OPTIONS);
  const second = state.orders.find((o) => o.id === 'offer-4');
  assert.equal(second?.phase, 'launched', 'второй запуск прошёл на деньги первого');
  assert.ok(state.account.balance > 0, 'баланс не ушёл в минус');
});

test('повтор даёт тот же итог', () => {
  const commands: GameCommand[] = [
    { type: 'take', offerId: 'offer-1', term: 'long', at: 0 },
    { type: 'launch', orderId: 'offer-1', at: 10 },
    { type: 'take', offerId: 'offer-4', term: 'long', at: 5000 },
    { type: 'launch', orderId: 'offer-4', at: 5000 },
  ];
  const first = officeAt(commands, { ...OPTIONS, shift: 0, minute: 5000 });
  const second = officeAt(commands, { ...OPTIONS, shift: 0, minute: 5000 });
  assert.deepEqual(first.orders, second.orders);
  assert.equal(first.money.balance, second.money.balance);
});

test('стенд без ёмкости: отчёт не зависит от правила склада', () => {
  const open = runWith(undefined);
  const limited = runWith(CONTRACT_STAND.warehouseCapacity);
  // Партия из шести деталей много меньше ёмкости игры: итог совпадает.
  assert.equal(
    open.shop.parts.filter((part) => part.status === 'stock').length,
    limited.shop.parts.filter((part) => part.status === 'stock').length,
  );
});
