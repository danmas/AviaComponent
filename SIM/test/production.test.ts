import assert from 'node:assert/strict';
import test from 'node:test';

import { assertStandInSpec, CONTRACT_STAND } from '../contract/stand.ts';
import { applyTearOff, pieces, summedPieces, transferred } from '../contract/quantity.ts';
import { createRng } from '../contract/rng.ts';
import { add, convert, quantity } from '../contract/units.ts';
import { completeOperation, launchBatch, passedPieces, receiveToWarehouse, startOperation, tearOffParts } from '../plant/batch.ts';
import { AREAS, PART_TYPES, scheduleOf } from '../plant/stand.ts';
import { addDowntime, at, createShop, operationVisibleInShop } from '../plant/state.ts';
import { instant } from '../contract/time.ts';

function mixedUnitsAreRejected(): void {
  const hours = quantity('norm-hour', 1);
  const machines = quantity('machine-hour', 1);
  // @ts-expect-error разные единицы не складываются
  add(hours, machines);
}

void mixedUnitsAreRejected;

test('параметры стенда лежат в диапазонах спецификации', () => {
  assertStandInSpec();
  assert.equal(CONTRACT_STAND.shiftHours, 12);
  assert.equal(CONTRACT_STAND.horizonShifts, 12);
  assert.equal(AREAS.length, CONTRACT_STAND.routeLength);
  assert.deepEqual(AREAS.map((step) => step.areaName), [
    'Токарная ЧПУ',
    'Фрезерная',
    'Термообработка',
    'Слесарная',
    'Испытательная',
    'Окончательный контроль',
    'Склад ГП',
  ]);
});

test('типы ресурсов планируются по правилу документа', () => {
  assert.equal(scheduleOf('machines'), 'queue');
  assert.equal(scheduleOf('furnaces'), 'charge-day');
  assert.equal(scheduleOf('personnel'), 'shift');
  assert.equal(scheduleOf('cooperation'), 'external-lead');
  const heat = AREAS.find((area) => area.areaName === 'Термообработка');
  assert.equal(heat?.role.role, 'processing');
  // Норма печи живёт в типе, а не на участке: садка сутки.
  const typeHeat = PART_TYPES[0]?.route.find((step) => step.areaId === 'area-heat');
  assert.equal(typeHeat?.effort?.kind, 'charge-day');
  assert.equal(typeHeat?.effort?.amount, 1);
  assert.equal(AREAS.find((step) => step.areaName === 'Склад ГП')?.role.role, 'warehouse');
});

test('перевод единиц хранит основание', () => {
  const basis = {
    id: 'model-basis-1',
    from: 'norm-hour' as const,
    to: 'machine-hour' as const,
    factor: 0.8,
    sourceNote: 'гипотеза стенда, в документах коэффициента нет',
  };
  const result = convert(quantity('norm-hour', 10), basis);
  assert.equal(result.value.kind, 'machine-hour');
  assert.equal(result.value.amount, 8);
  assert.equal(result.basis.sourceNote, basis.sourceNote);
  assert.throws(() => convert(quantity('norm-hour', 10), { ...basis, sourceNote: '  ' }));
});

test('передача количества — сделано минус брак', () => {
  assert.equal(transferred(pieces(10), pieces(3)), 7);
  assert.throws(() => transferred(pieces(2), pieces(3)));
});

test('отрыв по ведомости не уменьшает родителя и не удваивает сумму', () => {
  const defect = applyTearOff(pieces(10), pieces(2), 'defect-sheet');
  assert.equal(defect.parentQty, 10);
  assert.equal(defect.childCountsApart, false);
  assert.equal(summedPieces([
    { qty: defect.parentQty, countsApart: true },
    { qty: defect.childQty, countsApart: defect.childCountsApart },
  ]), 10);

  const manual = applyTearOff(pieces(10), pieces(2), 'manual');
  assert.equal(manual.parentQty, 8);
  assert.equal(summedPieces([
    { qty: manual.parentQty, countsApart: true },
    { qty: manual.childQty, countsApart: manual.childCountsApart },
  ]), 10);
});

test('условия запуска: нет материала — операция не стартует', () => {
  const state = launchBatch(createShop(), {
    id: 'b',
    orderId: 'order-1',
    typeId: 'тип-1',
    qty: pieces(2),
    materialReady: false,
    designDocReady: true,
  });
  const first = state.operations.find((operation) => operation.sequence === 0);
  assert.ok(first);
  assert.equal(first.status, 'not-ready');
  assert.ok(first.missing.includes('material'));
  assert.throws(() => startOperation(state, first.id, 'area-cnc-turn-1'));
});

test('печь сажает детали по одной до ёмкости, девятая ждёт', () => {
  // Партия из девяти деталей больше садки на восемь. Раньше партия не влезала
  // целиком и печь её не брала. Теперь единица — деталь: восемь садятся,
  // девятая остаётся в очереди.
  let state = launchBatch(createShop(), {
    id: 'b',
    orderId: 'order-1',
    typeId: 'тип-1',
    qty: pieces(9),
    materialReady: true,
    designDocReady: true,
  });
  assert.equal(state.parts.filter((part) => part.batchId === 'b').length, 9);
  // Доводим все девять деталей до печи.
  for (const part of state.parts.filter((item) => item.batchId === 'b')) {
    for (const sequence of [0, 1]) {
      const op = state.operations.find((item) => item.partId === part.id && item.sequence === sequence);
      assert.ok(op);
      state = startOperation(state, op.id, sequence === 0 ? 'area-cnc-turn-1' : 'area-mill-1');
      state = completeOperation(state, op.id, op.planned, pieces(0));
    }
  }
  const heatOps = state.operations
    .filter((op) => op.areaId === 'area-heat' && op.status === 'ready')
    .sort((left, right) => (left.partId < right.partId ? -1 : 1));
  assert.equal(heatOps.length, 9, 'все девять деталей ждут печи');
  // Садка — восемь мест: восемь садятся, девятая не влезает.
  for (const op of heatOps.slice(0, 8)) {
    state = startOperation(state, op.id, 'area-heat-1');
  }
  assert.throws(() => startOperation(state, heatOps[8]!.id, 'area-heat-1'), /садк/);
  assert.equal(state.operations.find((op) => op.id === heatOps[8]!.id)?.status, 'ready');
});

test('годная деталь становится планом следующей операции, брак — нет', () => {
  let state = launchBatch(createShop(), {
    id: 'b',
    orderId: 'order-1',
    typeId: 'тип-1',
    qty: pieces(4),
    materialReady: true,
    designDocReady: true,
  });
  const goodPart = state.parts[0]?.id;
  const badPart = state.parts[1]?.id;
  assert.ok(goodPart !== undefined && badPart !== undefined);
  // Годная деталь идёт дальше: следующий шаг получает план в одну штуку.
  const goodFirst = state.operations.find((op) => op.partId === goodPart && op.sequence === 0);
  assert.ok(goodFirst);
  state = startOperation(state, goodFirst.id, 'area-cnc-turn-1');
  state = completeOperation(state, goodFirst.id, goodFirst.planned, pieces(0));
  assert.equal(passedPieces(state, goodFirst.id), 1, 'операция несёт одну годную деталь');
  const goodNext = state.operations.find((op) => op.partId === goodPart && op.sequence === 1);
  assert.equal(goodNext?.planned, 1);
  assert.equal(goodNext?.status, 'ready');
  // Бракованная остаётся: следующий шаг без плана.
  const badFirst = state.operations.find((op) => op.partId === badPart && op.sequence === 0);
  assert.ok(badFirst);
  state = startOperation(state, badFirst.id, 'area-cnc-turn-1');
  state = completeOperation(state, badFirst.id, badFirst.planned, pieces(1));
  const badNext = state.operations.find((op) => op.partId === badPart && op.sequence === 1);
  assert.equal(badNext?.planned, 0, 'брак дальше не передаётся');
  assert.equal(state.parts.find((part) => part.id === badPart)?.status, 'scrap');
});

test('простой не пускает ресурс, вторая партия ждёт очередь станка', () => {
  let state = at(createShop(), instant(30));
  state = addDowntime(state, {
    id: 'down-1',
    resourceId: 'area-cnc-turn-1',
    from: instant(0),
    until: null,
    reason: 'breakdown',
  });
  state = launchBatch(state, {
    id: 'b1',
    orderId: 'order-1',
    typeId: 'тип-1',
    qty: pieces(1),
    materialReady: true,
    designDocReady: true,
  });
  const blocked = state.operations.find((operation) => operation.batchId === 'b1' && operation.sequence === 0);
  assert.ok(blocked);
  assert.throws(() => startOperation(state, blocked.id, 'area-cnc-turn-1'), /простое/);

  state = at(createShop(), instant(0));
  for (const id of ['b1', 'b2']) {
    state = launchBatch(state, {
      id,
      orderId: 'order-1',
    typeId: 'тип-1',
      qty: pieces(1),
      materialReady: true,
      designDocReady: true,
    });
  }
  const first = state.operations.find((operation) => operation.batchId === 'b1' && operation.sequence === 0);
  const second = state.operations.find((operation) => operation.batchId === 'b2' && operation.sequence === 0);
  assert.ok(first && second);
  state = startOperation(state, first.id, 'area-cnc-turn-1');
  assert.throws(() => startOperation(state, second.id, 'area-cnc-turn-1'), /занят/);
});

test('маршрут стенда доходит до склада, отрыв после старта запрещён', () => {
  const resources = [
    'area-cnc-turn-1',
    'area-mill-1',
    'area-heat-1',
    'area-bench-1',
    'area-test-1',
    'area-final-1',
  ];
  let state = launchBatch(createShop(), {
    id: 'b',
    orderId: 'order-1',
    typeId: 'тип-1',
    qty: pieces(4),
    materialReady: true,
    designDocReady: true,
  });
  const started = startOperation(state, state.operations[0]?.id ?? '', resources[0] ?? '');
  assert.throws(() =>
    tearOffParts(started, 'b', 'b-child', [started.parts[0]?.id ?? ''], 'manual'),
  );

  for (let sequence = 0; sequence < resources.length; sequence += 1) {
    const operation = state.operations.find((item) => item.batchId === 'b' && item.sequence === sequence);
    assert.equal(operation?.status, 'ready');
    assert.ok(operation);
    state = startOperation(state, operation.id, resources[sequence] ?? '');
    state = completeOperation(state, operation.id, operation.planned, pieces(0));
  }
  const warehouse = state.operations.find((operation) => operation.sequence === 6);
  assert.equal(warehouse?.status, 'ready');
  assert.ok(warehouse);
  state = receiveToWarehouse(state, warehouse.id);
  assert.equal(state.operations.find((operation) => operation.id === warehouse.id)?.status, 'done');
  assert.equal(operationVisibleInShop(state, warehouse.id), true);
});

test('три основания отрыва на ещё не начатой партии', () => {
  function split(ground: 'batch-create' | 'defect-sheet' | 'manual') {
    const launched = launchBatch(createShop(), {
      id: 'parent',
      orderId: 'order-1',
      typeId: 'тип-1',
      qty: pieces(10),
      materialReady: true,
      designDocReady: true,
    });
    // Отрыв теперь по списку деталей: переносим четыре конкретные детали.
    const movedIds = launched.parts.slice(0, 4).map((part) => part.id);
    const state = tearOffParts(launched, 'parent', 'child', movedIds, ground);
    return summedPieces(state.batches.map((batch) => ({ qty: batch.qty, countsApart: batch.countsApart })));
  }
  // Сумма штук не меняется ни при одном основании: отрыв переносит детали,
  // а не создаёт их. Ведомость дефекта отдельно не суммируется (countsApart
  // = false), поэтому итог тоже 10.
  assert.equal(split('batch-create'), 10, 'отрыв созданием партии: сумма та же');
  assert.equal(split('manual'), 10, 'ручной отрыв: сумма та же');
  assert.equal(split('defect-sheet'), 10, 'ведомость дефекта не удваивает учёт');
});

test('один seed даёт тот же отчёт, другой seed — другой', () => {
  function report(seed: number): string {
    const roll = createRng(seed)();
    let state = launchBatch(createShop(), {
      id: 'b',
      orderId: 'order-1',
    typeId: 'тип-1',
      qty: pieces(4),
      materialReady: true,
      designDocReady: true,
    });
    const first = state.operations.find((operation) => operation.sequence === 0);
    assert.ok(first);
    state = startOperation(state, first.id, 'area-cnc-turn-1');
    // Операция несёт одну деталь: брак — либо она, либо ничего.
    const scrap = roll < 0.5 ? pieces(1) : pieces(0);
    state = completeOperation(state, first.id, first.planned, scrap);
    return JSON.stringify({ roll, good: passedPieces(state, first.id) });
  }
  assert.equal(report(20261126), report(20261126));
  assert.notEqual(report(1), report(2));
});
