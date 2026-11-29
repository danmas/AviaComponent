import assert from 'node:assert/strict';
import test from 'node:test';

import { instant } from '../contract/time.ts';
import { launchBatch, tearOffParts, completeOperation, startOperation } from '../plant/batch.ts';
import { createShop, type PlantState } from '../plant/state.ts';
import { pieces } from '../contract/quantity.ts';

function shopped(): PlantState {
  return { ...createShop(instant(0)), now: instant(0) };
}

/** Первая операция первой детали партии: единица работы теперь деталь. */
function firstOperation(state: PlantState, batchId: string) {
  return state.operations.find((operation) => operation.batchId === batchId && operation.sequence === 0);
}

function launch(id: string, qty: number, material = true, kd = true): PlantState {
  return launchBatch(shopped(), {
    id,
    orderId: 'order-1',
    typeId: 'тип-1',
    qty: pieces(qty),
    materialReady: material,
    designDocReady: kd,
  });
}

test('первая операция готовой партии имеет нулевой момент готовности', () => {
  const state = launch('b1', 4);
  const first = firstOperation(state, 'b1');
  assert.notEqual(first, undefined);
  assert.equal(first?.readyAt, 0, 'первая операция готова с нуля, а не null');
  assert.equal(first?.status, 'ready');
});

test('каждая деталь партии получает свою первую операцию', () => {
  const state = launch('b1', 4);
  const firsts = state.operations.filter((operation) => operation.batchId === 'b1' && operation.sequence === 0);
  assert.equal(firsts.length, 4, 'по операции на каждую деталь');
  for (const operation of firsts) {
    assert.equal(operation.readyAt, 0);
    assert.equal(operation.planned, 1, 'операция несёт одну деталь');
  }
  const partIds = new Set(firsts.map((operation) => operation.partId));
  assert.equal(partIds.size, 4, 'у каждой детали свой id');
});

test('не готовая операция не имеет момента, и это не ноль', () => {
  const state = launch('b1', 4);
  const second = state.operations.find((operation) => operation.sequence === 1);
  assert.notEqual(second, undefined);
  assert.equal(second?.readyAt, null, 'пока предыдущая не закрыта, момента нет');
  assert.equal(second?.status, 'not-ready');
  assert.notEqual(second?.readyAt, 0, 'null и ноль — разные вещи');
});

test('закрытые ворота не дают момента готовности', () => {
  const noMaterial = launch('b2', 4, false, true);
  const first = firstOperation(noMaterial, 'b2');
  assert.equal(first?.status, 'not-ready');
  assert.equal(first?.readyAt, null, 'нет материала — момента нет');

  const noKd = launch('b3', 4, true, false);
  const kdFirst = firstOperation(noKd, 'b3');
  assert.equal(kdFirst?.status, 'not-ready');
  assert.equal(kdFirst?.readyAt, null, 'нет КД — момента нет');
});

test('закрытие предыдущей ставит момент следующей точным временем, а не номером смены', () => {
  let state = launch('b1', 4);
  // Работаем с одной деталью, чтобы у следующего шага был ровно один предшественник.
  const partId = state.parts[0]?.id ?? '';
  const firstOp = `${partId}-оп-0`;
  state = startOperation(state, firstOp, 'area-cnc-turn-1');
  state = { ...state, now: instant(1680) };
  state = completeOperation(state, firstOp, pieces(1), pieces(0));

  const second = state.operations.find((operation) => operation.partId === partId && operation.sequence === 1);
  assert.equal(second?.status, 'ready');
  assert.equal(second?.readyAt, 1680, 'момент равен минуте закрытия, а не 2 или 3 смене');
  assert.equal(second?.planned, 1, 'на следующем шаге одна деталь');
});

test('момент ставится при снятии последнего условия, а не раньше', () => {
  // Синтетическое состояние: партии без материала. Затем материал появляется
  // на минуте 600 — новая партия обязана получить момент 600.
  let state = launch('b1', 4, false, true);
  const first = firstOperation(state, 'b1');
  assert.equal(first?.readyAt, null);

  state = { ...state, now: instant(600) };
  const reopened = launchBatch(state, {
    id: 'b1b',
    orderId: 'order-1',
    typeId: 'тип-1',
    qty: pieces(4),
    materialReady: true,
    designDocReady: true,
  });
  const fresh = firstOperation(reopened, 'b1b');
  assert.equal(fresh?.readyAt, 600, 'момент равен минуте, в которую ворота открылись');
});

test('отрыв не переписывает момент готовности родителя', () => {
  let state = launch('b1', 4);
  const before = firstOperation(state, 'b1');
  assert.equal(before?.readyAt, 0);

  state = { ...state, now: instant(300) };
  const movedId = state.parts[0]?.id ?? '';
  state = tearOffParts(state, 'b1', 'b1-def', [movedId], 'defect-sheet');

  const stayed = state.parts.filter((part) => part.batchId === 'b1');
  assert.equal(stayed.length, 3, 'по ведомости дефекта деталь ушла из партии');
  for (const part of stayed) {
    const operation = state.operations.find((item) => item.partId === part.id && item.sequence === 0);
    assert.equal(operation?.readyAt, 0, 'момент готовности остался нулевым, а не стал 300');
  }
});

test('ручной отрыв уменьшает партию на число переданных деталей', () => {
  let state = launch('b2', 4);
  state = { ...state, now: instant(120) };
  const movedIds = state.parts.slice(0, 2).map((part) => part.id);
  state = tearOffParts(state, 'b2', 'b2-part', movedIds, 'manual');

  const parent = state.batches.find((batch) => batch.id === 'b2');
  assert.equal(parent?.qty, 2, 'родитель уменьшился на две детали');
  assert.equal(parent?.partIds.length, 2);

  const child = state.batches.find((batch) => batch.id === 'b2-part');
  assert.equal(child?.qty, 2, 'потомок получил ровно переданные детали');
  assert.equal(child?.partIds.length, 2);

  // Моменты готовности у оставшихся не переписаны.
  const parentFirst = firstOperation(state, 'b2');
  assert.equal(parentFirst?.readyAt, 0, 'момент родителя прежний — он не начинал работу');
});

test('отрыв переносит именно указанные детали', () => {
  let state = launch('b1', 4);
  const target = state.parts[2]?.id ?? '';
  state = { ...state, now: instant(300) };
  state = tearOffParts(state, 'b1', 'b1-part', [target], 'manual');

  const child = state.batches.find((batch) => batch.id === 'b1-part');
  assert.deepEqual(child?.partIds, [target], 'в потомке ровно указанная деталь');
  const moved = state.parts.find((part) => part.id === target);
  assert.equal(moved?.batchId, 'b1-part');
  assert.equal(moved?.status, 'apart');
  const staying = state.parts.filter((part) => part.batchId === 'b1');
  assert.equal(staying.length, 3);
  assert.ok(!staying.some((part) => part.id === target));
});

test('отрыв в работе не выполняется', () => {
  let state = launch('b1', 4);
  const partId = state.parts[0]?.id ?? '';
  state = startOperation(state, `${partId}-оп-0`, 'area-cnc-turn-1');
  assert.throws(() => tearOffParts(state, 'b1', 'b1-x', [partId], 'manual'));
});

test('пролёживание выводится из момента: start − readyAt', () => {
  let state = launch('b1', 4);
  const partId = state.parts[0]?.id ?? '';
  const opId = `${partId}-оп-0`;
  const op = state.operations.find((operation) => operation.id === opId);
  assert.equal(op?.readyAt, 0);
  state = { ...state, now: instant(240) };
  state = startOperation(state, opId, 'area-cnc-turn-1');
  const started = state.operations.find((operation) => operation.id === opId);
  assert.equal(started?.status, 'running');
  assert.equal(started?.readyAt, 0, 'момент не изменился при запуске');
});

test('уровень empty: у партии без материала момента нет ни у одной операции', () => {
  const state = launch('b5', 4, false, true);
  const ops = state.operations.filter((operation) => operation.batchId === 'b5');
  assert.ok(ops.length > 0);
  for (const operation of ops) {
    assert.equal(operation.readyAt, null, `у ${operation.id} не должно быть момента`);
  }
});

test('запуск ставит момент старта, и пролёживание перестаёт расти', () => {
  let state = launch('b1', 4);
  const partId = state.parts[0]?.id ?? '';
  const opId = `${partId}-оп-0`;
  const before = state.operations.find((operation) => operation.id === opId);
  assert.equal(before?.readyAt, 0);
  assert.equal(before?.startedAt, null, 'до запуска старта нет');

  state = { ...state, now: instant(240) };
  state = startOperation(state, opId, 'area-cnc-turn-1');
  const started = state.operations.find((operation) => operation.id === opId);
  assert.equal(started?.startedAt, 240, 'старт равен минуте запуска');
  assert.equal(started?.readyAt, 0, 'момент готовности не переписан');

  // Дальше минута цеха растёт, а пролёживание — нет.
  state = { ...state, now: instant(6000) };
  const later = state.operations.find((operation) => operation.id === opId);
  assert.equal(later?.startedAt, 240, 'старт неизменен при движении времени');
  assert.equal(later?.readyAt, 0, 'момент готовности неизменен');
});
