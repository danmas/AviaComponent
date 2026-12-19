/**
 * Фаза заказа и его место в цехе.
 *
 * Замер: левая стопка на схеме показывала и принятые, и уже запущенные заказы
 * одинаково — с суммой и прибылью, без фазы. Проверено на живой партии: взял
 * mkt-2, запустил, фаза стала `launched`, а карточка осталась в стопке с теми же
 * «5 200 ₽ / + 2 332 ₽» и без единого слова о том, что заказ уже в цехе.
 */

import test from 'node:test';
import assert from 'node:assert/strict';

import {
  orderStage,
  locateOrders,
  locationOf,
  orderCardCaption,
  orderColumns,
  orderFrame,
  takenOrdersReadyToLaunch,
  orderPieceCount,
  orderWarehouseFill,
  stockedByOrder,
  ORDER_CARD_WIDTH,
  ORDER_COLUMN_GAP,
  type PartAreaLike,
} from '../src/engine/orderPlacement.ts';

test('принятый, но не запущенный заказ — «ждёт запуска»', () => {
  const info = orderStage('taken');
  assert.equal(info.stage, 'waiting');
  assert.equal(info.label, 'ждёт запуска');
  assert.equal(info.tone, 'amber');
});

test('запущенный заказ — «в цехе», а не то же, что принятый', () => {
  const taken = orderStage('taken');
  const launched = orderStage('launched');
  assert.equal(launched.stage, 'production');
  assert.equal(launched.label, 'в цехе');
  assert.notEqual(launched.label, taken.label, 'запущенный и принятый подписаны одинаково');
  assert.notEqual(launched.tone, taken.tone, 'фазы не различаются цветом');
});

test('лот на рынке не считается принятым', () => {
  // У рыночного лота фазы нет вовсе: приравнять его к «взятому» — соврать.
  const market = orderStage(undefined, true);
  assert.equal(market.stage, 'market');
  assert.equal(market.label, 'на рынке');
});

test('закрытые и складские фазы подписаны каждая по-своему', () => {
  assert.equal(orderStage('done').stage, 'stock');
  assert.equal(orderStage('paid').stage, 'stock');
  for (const phase of ['failed', 'missed', 'penalized']) {
    assert.equal(orderStage(phase).stage, 'closed', `${phase} не закрыт`);
  }
  // Все четыре состояния различимы: иначе карточка врёт.
  const labels = ['taken', 'launched', 'done', 'failed'].map((p) => orderStage(p).label);
  assert.equal(new Set(labels).size, labels.length, 'фазы не различимы по подписи');
});

test('неизвестная фаза не выдаётся за «в цехе»', () => {
  const unknown = orderStage('неведомая-фаза');
  assert.notEqual(unknown.stage, 'production', 'неизвестная фаза показана как производство');
});

test('заказ привязан к участку по своим деталям', () => {
  const parts: PartAreaLike[] = [
    { orderId: 'mkt-2', areaId: 'area-cnc-turn' },
    { orderId: 'mkt-2', areaId: 'area-cnc-turn' },
    { orderId: 'mkt-2', areaId: 'area-mill' },
  ];
  const route = new Map([
    ['area-cnc-turn', 1],
    ['area-mill', 2],
  ]);
  const located = locateOrders(parts, (id) => route.get(id) ?? 0);
  const at = locationOf(located, 'mkt-2');
  assert.equal(at.partCount, 3);
  assert.deepEqual(at.areaIds, ['area-cnc-turn', 'area-mill']);
  // Текущий участок — самый дальний по маршруту.
  assert.equal(at.primaryAreaId, 'area-mill');
});

test('порядок деталей не влияет на порядок участков', () => {
  // Детали приходят в любом порядке: место заказа не должно от него зависеть.
  const route = new Map([
    ['area-a', 1],
    ['area-b', 2],
    ['area-c', 3],
  ]);
  const forward = locateOrders(
    [
      { orderId: 'o', areaId: 'area-c' },
      { orderId: 'o', areaId: 'area-a' },
      { orderId: 'o', areaId: 'area-b' },
    ],
    (id) => route.get(id) ?? 0,
  );
  const backward = locateOrders(
    [
      { orderId: 'o', areaId: 'area-a' },
      { orderId: 'o', areaId: 'area-b' },
      { orderId: 'o', areaId: 'area-c' },
    ],
    (id) => route.get(id) ?? 0,
  );
  assert.deepEqual(locationOf(forward, 'o').areaIds, locationOf(backward, 'o').areaIds);
});

test('заказ без деталей в цехе не привязан ни к какому участку', () => {
  // Так выглядит взятый, но не запущенный заказ: деталей ещё нет.
  const located = locateOrders([], () => 0);
  const at = locationOf(located, 'mkt-9');
  assert.deepEqual(at.areaIds, []);
  assert.equal(at.primaryAreaId, null);
  assert.equal(at.partCount, 0);
});

test('детали разных заказов не путаются', () => {
  const located = locateOrders(
    [
      { orderId: 'a', areaId: 'area-mill' },
      { orderId: 'b', areaId: 'area-heat' },
      { orderId: 'a', areaId: 'area-mill' },
    ],
    () => 1,
  );
  assert.equal(locationOf(located, 'a').partCount, 2);
  assert.equal(locationOf(located, 'b').partCount, 1);
  assert.deepEqual(locationOf(located, 'b').areaIds, ['area-heat']);
});

test('колонка ожидания левее самого левого участка, склад — правее самого правого', () => {
  const cols = orderColumns([
    { x: 226, w: 286 },
    { x: 544, w: 286 },
  ]);
  assert.equal(cols.leftX, 226 - ORDER_CARD_WIDTH - ORDER_COLUMN_GAP);
  assert.equal(cols.rightX, 544 + 286 + ORDER_COLUMN_GAP);
  assert.equal(cols.topY, 8);
  assert.ok(cols.leftX + ORDER_CARD_WIDTH + ORDER_COLUMN_GAP <= 226, 'левая колонка заходит на участок');
  assert.ok(cols.rightX >= 544 + 286, 'правая колонка заходит на участок');
});

test('рамка: в работе зелёная логика, ожидание жёлтое, материал красный', () => {
  assert.equal(orderFrame('launched', null, false), 'work');
  assert.equal(orderFrame('taken', null, false), 'wait');
  assert.equal(
    orderFrame('taken', 'Запуск отклонён: материал стоит 100, на счёте 0.', false),
    'material',
  );
  // Нет станка — не нехватка материала.
  assert.equal(
    orderFrame('taken', 'Запуск отклонён: на участке «Фрезерная» нет станка класса mill.', false),
    'wait',
  );
  assert.equal(orderFrame('done', null, true), 'stock');
});

test('автозапуск берёт только открытые принятые заказы, дешёвые раньше', () => {
  const ready = takenOrdersReadyToLaunch([
    { id: 'mkt-4', phase: 'taken', material: 70904, launchBlocked: 'Запуск отклонён: материал стоит 70904, на счёте 22711.' },
    { id: 'mkt-21', phase: 'taken', material: 20020, launchBlocked: null },
    { id: 'mkt-148', phase: 'taken', material: 17616, launchBlocked: null },
    { id: 'mkt-160', phase: 'launched', material: 11744, launchBlocked: null },
    { id: 'mkt-9', phase: 'taken', material: 1000, launchBlocked: 'Запуск отклонён: на участке «Фрезерная» нет станка класса mill.' },
  ]);
  assert.deepEqual(ready.map((order) => order.id), ['mkt-148', 'mkt-21']);
});

test('полоска склада — сколько деталей заказа уже на складе', () => {
  assert.equal(orderPieceCount([{ pieces: 2 }, { pieces: 3 }]), 5);
  const counts = stockedByOrder([
    { orderId: 'mkt-1', status: 'stock' },
    { orderId: 'mkt-1', status: 'processing' },
    { orderId: 'mkt-1', status: 'stock' },
    { orderId: 'mkt-2', status: 'queued' },
  ]);
  assert.equal(counts.get('mkt-1'), 2);
  assert.equal(counts.get('mkt-2'), undefined);
  const fill = orderWarehouseFill(5, 2);
  assert.equal(fill.stocked, 2);
  assert.equal(fill.total, 5);
  assert.equal(fill.ratio, 0.4);
  // Сверх состава полоска не переполняется.
  assert.equal(orderWarehouseFill(2, 9).ratio, 1);
  assert.equal(orderWarehouseFill(0, 0).ratio, 0);
});

test('подпись карточки соединяет фазу и место', () => {
  const launched = orderStage('launched');
  assert.equal(orderCardCaption(launched, 'Фрезерная'), 'в цехе · Фрезерная');
  // Без места остаётся только фаза — и это не пустая строка.
  assert.equal(orderCardCaption(launched, null), 'в цехе');
  assert.equal(orderCardCaption(orderStage('taken'), null), 'ждёт запуска');
});
