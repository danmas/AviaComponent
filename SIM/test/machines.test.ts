import assert from 'node:assert/strict';
import test from 'node:test';

import { buildApp } from '../api/server.ts';
import { pathV1 } from '../api/version.ts';
import { pieces } from '../contract/quantity.ts';
import { createRng } from '../contract/rng.ts';
import { instant } from '../contract/time.ts';
import { completeOperation, launchBatch, startOperation, summarizeBatch, summarizeOrder } from '../plant/batch.ts';
import { durationFor } from '../plant/duration.ts';
import { runShop, type ShopRun } from '../plant/engine.ts';
import {
  AREAS,
  MACHINES,
  MACHINE_TYPES,
  PART_TYPES,
  areaById,
  assertAreaMachines,
  assertRouteStep,
  machineTypeById,
  partTypeById,
  routeStepOf,
  PLANT_STAND,
} from '../plant/stand.ts';
import { addDowntime, createShop, furnaceCharges, type PlantOperation, type PlantState } from '../plant/state.ts';
import { runStand } from '../run/run.ts';
import { buildTrace } from '../run/trace.ts';
import type { FourMetrics } from '../system/metrics.ts';

const TURN_A = 'area-cnc-turn-1';
const TURN_B = 'area-cnc-turn-2';
const MILL = 'area-mill-1';
const HEAT = 'area-heat-1';
const BENCH = 'area-bench-1';

function fresh(id: string, qty: number, typeId = 'тип-1') {
  return {
    id,
    orderId: 'order-1',
    typeId,
    qty: pieces(qty),
    materialReady: true,
    designDocReady: true,
  };
}

function drive(shop: PlantState, seed = 1, horizonShifts = 1, launches?: ShopRun extends never ? never : Parameters<typeof runShop>[0]['launches'], priority?: Parameters<typeof runShop>[0]['priority'], due?: ReadonlyMap<string, number | null>): ShopRun {
  return runShop({
    shop,
    dueByBatch: due ?? new Map([['b', 9000], ['a', 8000], ['old', 9000], ['new', 100]]),
    seed,
    rng: createRng(seed),
    controlRng: createRng(seed),
    controlEnabled: false,
    horizonShifts,
    ...(launches === undefined ? {} : { launches }),
    ...(priority === undefined ? {} : { priority }),
  });
}

/** Довести деталь по шагам 0..upto включительно и закрыть их. */
function finishThrough(state: PlantState, partId: string, upto: number): PlantState {
  for (let sequence = 0; sequence <= upto; sequence += 1) {
    const op = state.operations.find((item) => item.partId === partId && item.sequence === sequence);
    assert.ok(op, `${partId} шаг ${sequence}`);
    const resourceId = op.areaId === 'area-cnc-turn' ? TURN_A : op.areaId === 'area-mill' ? MILL : HEAT;
    state = startOperation(state, op.id, resourceId);
    state = completeOperation(state, op.id, op.planned, pieces(0));
  }
  return state;
}

test('два станка одного класса различаются типом и несут название', () => {
  const shop = createShop();
  const turn = shop.resources.filter((resource) => resource.areaId === 'area-cnc-turn');
  assert.equal(turn.length, 2);
  assert.equal(turn[0]?.machineClass, 'discrete');
  assert.equal(turn[1]?.machineClass, 'discrete');
  assert.notEqual(turn[0]?.id, turn[1]?.id);
  assert.notEqual(turn[0]?.typeId, turn[1]?.typeId);
  assert.equal(turn[0]?.typeName, 'Токарный ЧПУ А');
  assert.equal(turn[1]?.typeName, 'Токарный ЧПУ Б');
  assert.ok(turn.every((resource) => resource.typeName.length > 0));
});

test('скорость типа не умножает норму детали', () => {
  const slow = machineTypeById('type-turn-b');
  assert.notEqual(slow.speed, 1);
  const turn = routeStepOf(partTypeById('тип-1'), 'area-cnc-turn');
  const bush = routeStepOf(partTypeById('тип-3'), 'area-cnc-turn');
  assert.equal(turn?.baseMinutes, 60);
  assert.equal(bush?.baseMinutes, 90);
  const minutes = durationFor(partTypeById('тип-1'), 'batch-1-д1', 'area-cnc-turn', 42);
  assert.notEqual(minutes * slow.speed, minutes);
  const run = runStand({ seed: 42, level: 'clean', overlay: 'none', horizonShifts: 1 });
  const start = run.starts.find((item) => item.resourceId === TURN_B);
  assert.ok(start);
  const operation = run.shop.operations.find((item) => item.id === start.operationId);
  const part = run.shop.parts.find((item) => item.id === operation?.partId);
  assert.ok(operation && part);
  const expected = durationFor(partTypeById(part.typeId), part.id, 'area-cnc-turn', 42);
  const closed = run.completions.find((item) => item.operationId === start.operationId && item.final);
  assert.ok(closed);
  assert.equal(closed.at - start.at, expected, 'длительность на быстром и на медленном типе одна — норма детали');
});

test('каталог стенда: два discrete на токарной, печь на 8, персонал по одному, склад пуст', () => {
  const shop = createShop();
  const ofArea = (areaId: string) => shop.resources.filter((resource) => resource.areaId === areaId);
  assert.equal(ofArea('area-cnc-turn').length, 2);
  assert.ok(ofArea('area-cnc-turn').every((resource) => resource.machineClass === 'discrete'));
  assert.equal(ofArea('area-mill').length, 1);
  assert.equal(ofArea('area-mill')[0]?.machineClass, 'discrete');
  const heat = ofArea('area-heat');
  assert.equal(heat.length, 1);
  assert.equal(heat[0]?.machineClass, 'charge');
  assert.equal(heat[0]?.chargePieces, 8);
  for (const areaId of ['area-bench', 'area-test', 'area-final']) {
    const row = ofArea(areaId);
    assert.equal(row.length, 1, areaId);
    assert.equal(row[0]?.machineClass, 'personnel');
  }
  assert.equal(ofArea('area-fg').length, 0);
  assert.equal(AREAS.find((area) => area.areaId === 'area-fg')?.role.role, 'warehouse');
  assert.equal(MACHINES.some((machine) => machine.machineClass === 'cooperation'), false);
  assert.equal(MACHINE_TYPES.find((type) => type.id === 'type-heat')?.chargePieces, 8);
});

test('смешение классов на участке отвергается', () => {
  const turn = areaById('area-cnc-turn');
  assert.throws(
    () => assertAreaMachines(turn, [
      { id: 'a', areaId: turn.areaId, machineClass: 'discrete', typeId: 'type-turn-a' },
      { id: 'b', areaId: turn.areaId, machineClass: 'charge', typeId: 'type-heat' },
    ]),
    /Смешение классов/,
  );
});

test('шаг маршрута называет класс и участок, не станок', () => {
  const step = routeStepOf(partTypeById('тип-1'), 'area-cnc-turn');
  assert.ok(step);
  assert.equal(step.machineClass, 'discrete');
  assert.equal(step.areaId, 'area-cnc-turn');
  assert.equal(step.baseMinutes, 60);
  assert.equal('machineId' in step, false);
  assert.equal('typeId' in step, false);
  assert.throws(
    () => assertRouteStep({ areaId: 'area-cnc-turn', machineClass: 'charge' }),
    /не совпал/,
  );
  for (const type of PART_TYPES) {
    for (const routeStep of type.route) {
      assert.equal('machineId' in routeStep, false);
    }
  }
});

test('запуск станка класса cooperation — ошибка', () => {
  let shop = createShop();
  shop = {
    ...shop,
    resources: shop.resources.map((resource) => (
      resource.id === TURN_A ? { ...resource, machineClass: 'cooperation' as const } : resource
    )),
  };
  shop = launchBatch(shop, fresh('b', 1));
  assert.throws(() => drive(shop), /Кооперации на маршруте стенда нет/);
});

test('очередь одна на участок, два свободных станка разбирают её по id', () => {
  let shop = createShop();
  shop = launchBatch(shop, fresh('b', 3));
  const ready = shop.operations.filter((operation) => operation.areaId === 'area-cnc-turn' && operation.status === 'ready');
  assert.equal(ready.length, 3);
  assert.ok(ready.every((operation) => operation.resourceId === null));
  assert.equal(shop.resources.some((resource) => 'queue' in resource), false);
  const run = drive(shop);
  const atZero = run.starts
    .filter((start) => start.at === 0 && (start.resourceId === TURN_A || start.resourceId === TURN_B))
    .sort((left, right) => (left.resourceId < right.resourceId ? -1 : 1));
  assert.deepEqual(atZero.map((start) => start.resourceId), [TURN_A, TURN_B]);
  assert.equal(atZero[0]?.operationId, 'b-д1-оп-0');
  assert.equal(atZero[1]?.operationId, 'b-д2-оп-0');
  const waiting = run.shop.operations.find((operation) => operation.id === 'b-д3-оп-0');
  assert.equal(waiting?.resourceId === null || (waiting?.startedAt ?? 0) > 0, true);
  const stillQueuedAtStart = run.starts.find((start) => start.operationId === 'b-д3-оп-0');
  assert.ok(stillQueuedAtStart === undefined || stillQueuedAtStart.at > 0);
});

test('простой одного токарного не останавливает второй', () => {
  let shop = createShop();
  shop = addDowntime(shop, {
    id: 'down-turn-1',
    resourceId: TURN_A,
    from: instant(0),
    until: null,
    reason: 'breakdown',
  });
  shop = launchBatch(shop, fresh('b', 1));
  const run = drive(shop);
  const taken = run.starts.find((start) => start.operationId === 'b-д1-оп-0');
  assert.ok(taken);
  assert.equal(taken.resourceId, TURN_B);
  assert.equal(run.starts.some((start) => start.resourceId === TURN_A), false);
});

test('персонал берёт следующую деталь, если первая не влезает в смену', () => {
  let state = createShop();
  state = launchBatch(state, fresh('b', 8));
  for (const part of state.parts.filter((item) => item.batchId === 'b')) {
    state = finishThrough(state, part.id, 2);
  }
  const parts = state.parts.filter((item) => item.batchId === 'b').map((item) => item.id);
  let chosen: { seed: number; head: string; headMinutes: number } | null = null;
  for (let seed = 1; seed < 40 && chosen === null; seed += 1) {
    const durations = parts.map((partId) => durationFor(partTypeById('тип-1'), partId, 'area-bench', seed));
    const headMinutes = durations[0] ?? 0;
    if (durations.slice(1).some((minutes) => minutes < headMinutes)) {
      chosen = { seed, head: parts[0] ?? '', headMinutes };
    }
  }
  assert.ok(chosen, 'разброс слесарной не дал пару «первая длиннее следующей»');
  const remain = chosen.headMinutes - 1;
  const now = 720 - remain;
  assert.ok(now > 0 && now < 720);
  state = addDowntime(state, {
    id: 'bench-hold',
    resourceId: BENCH,
    from: instant(0),
    until: instant(now),
    reason: 'no-task',
  });
  const run = drive(state, chosen.seed, 1);
  assert.equal(run.starts.some((start) => start.operationId === `${chosen.head}-оп-3`), false, 'первая не влезла и осталась в очереди');
  const taken = run.starts.find((start) => start.resourceId === BENCH && start.at === now);
  assert.ok(taken, 'станок взял следующую, которая помещается');
  assert.notEqual(taken.operationId, `${chosen.head}-оп-3`);
  const head = run.shop.operations.find((operation) => operation.id === `${chosen.head}-оп-3`);
  assert.equal(head?.status, 'ready');
  assert.equal(head?.resourceId, null);
});

test('печь берёт только полную садку: восемь, а девятая ждёт комплекта', () => {
  let state = createShop();
  // Девять деталей одной партии: одна лишняя сверх ёмкости садки.
  for (const item of [fresh('a', 9)]) {
    state = launchBatch(state, item);
  }
  for (const part of state.parts) {
    state = finishThrough(state, part.id, 1);
  }
  const run = drive(state, 42, 5);
  const heatStarts = run.starts.filter((start) => start.resourceId === HEAT).sort((left, right) => left.at - right.at);
  // Восемь уходят полной садкой в одну минуту, девятая — отдельной по таймеру:
  // печь не держит её вечно в ожидании комплекта, которого не будет.
  const byStart = new Map<number, number>();
  for (const start of heatStarts) byStart.set(start.at, (byStart.get(start.at) ?? 0) + 1);
  const starts = [...byStart.entries()].sort((left, right) => left[0] - right[0]);

  assert.equal(starts.length, 2, 'две садки: полная и по таймеру');
  assert.equal(starts[0]![1], PLANT_STAND.furnaceChargePieces, 'первая садка полная — восемь');
  assert.equal(starts[1]![1], 1, 'вторая — одна деталь по таймеру');

  // Внутри каждой садки режим один: все закрываются одним сроком.
  const heatClosures = run.completions.filter((completion) => completion.areaId === 'area-heat');
  assert.equal(heatClosures.length, 9, 'все девять прошли печь');

  // Восемь закрытий относятся к первой садке — по одной минуте на всех.
  // Вторая садка идёт следом, и её закрытие может лечь на ту же минуту.
  const byEnd = new Map<number, number>();
  for (const completion of heatClosures) {
    byEnd.set(completion.at, (byEnd.get(completion.at) ?? 0) + 1);
  }
  const biggest = Math.max(...byEnd.values());
  assert.equal(biggest, PLANT_STAND.furnaceChargePieces, 'полная садка закрылась вместе — восемь');
});

// Правило изменено по требованию заказчика: печь стартует сразу, если
// набирать некого. Прежний тест утверждал ожидание полного таймера (1440)
// при трёх готовых деталях и пустом цехе — ровно то поведение, которое
// отменено. Спека sim-charge-idle-start, требование «Печь стартует, когда
// набирать некого».
test('печь стартует сразу, когда набирать некого', () => {
  let state = createShop();
  state = launchBatch(state, fresh('a', 3));
  for (const part of state.parts) {
    state = finishThrough(state, part.id, 1);
  }
  const run = drive(state, 42, 5);
  const heatStarts = run.starts.filter((start) => start.resourceId === HEAT);

  // Детали в цехе, но набирать больше некого: третья не придёт, комплекта из
  // восьми не будет никогда. Печь обязана взять то, что есть, а не ждать.
  assert.equal(heatStarts.length, 3, 'все три детали уходят в садку');
  const ats = new Set(heatStarts.map((start) => start.at));
  assert.equal(ats.size, 1, 'садка стартует одной минутой');

  // Ключевое: старт не отложен на таймер набора.
  const deadline = heatStarts[0]!.at;
  assert.ok(
    deadline < PLANT_STAND.chargeGatherMinutes,
    `печь не ждала таймер: старт ${deadline} при таймере ${PLANT_STAND.chargeGatherMinutes}`,
  );
});

// Таймер набора — страховка для долгой очереди, а не общее правило. В обычном
// случае деталь в пути доходит раньше, и печь уходит сразу, как только
// набирать становится некого. Здесь проверяется именно это: печь НЕ уходит
// с одной деталью, пока вторая ещё в цехе.
test('печь не уходит недособранной, пока деталь в пути', () => {
  let state = createShop();
  state = launchBatch(state, fresh('c', 2));
  const firstPart = state.parts[0]!.id;
  state = finishThrough(state, firstPart, 1);

  // HEAT — идентификатор РЕСУРСА (area-heat-1), а операции лежат по УЧАСТКУ
  // (area-heat). Фильтр по ресурсу дал бы пусто.
  const heatOps = state.operations.filter((op) => op.areaId === 'area-heat');
  assert.equal(heatOps.filter((op) => op.status === 'ready').length, 1, 'первая деталь стоит у печи');
  assert.equal(heatOps.filter((op) => op.status === 'not-ready').length, 1, 'вторая деталь ещё в пути');

  const run = drive(state, 42, 5);
  const heatStarts = run.starts.filter((start) => start.resourceId === HEAT);
  assert.equal(heatStarts.length, 2, 'в садку ушли обе детали');

  // Обе в одной садке, и она не на нуле: движок дождался вторую деталь.
  const ats = new Set(heatStarts.map((start) => start.at));
  assert.equal(ats.size, 1, 'садка одна: вторая деталь не осталась за бортом');
  assert.ok(heatStarts[0]!.at > 0, `печь ждала деталь в пути, а не ушла на нуле: ${heatStarts[0]!.at}`);
});

// Занятая печь не должна попадать в точки пробуждения по таймеру набора:
// иначе цикл просыпался бы впустую, а при неудачном совпадении — закрывал
// заслонку посреди чужой работы.
test('таймер набора не трогает занятую печь', () => {
  let state = createShop();
  state = launchBatch(state, fresh('d', 3));
  for (const part of state.parts) {
    state = finishThrough(state, part.id, 1);
  }
  // Первый прогон сажает все три детали в печь: дальше печь занята.
  const run = drive(state, 42, 5);
  const heatStarts = run.starts.filter((start) => start.resourceId === HEAT);
  const heatFinishes = run.completions.filter((completion) => completion.resourceId === HEAT);

  assert.equal(heatStarts.length, 3, 'садка одна — три детали');
  // Внутри одной садки не бывает двух закрытий на разных минутах от разных
  // наборов: режим один на всю садку.
  const finishMinutes = new Set(heatFinishes.map((completion) => completion.at));
  assert.equal(finishMinutes.size, 1, 'садка закрылась одной минутой, а не рвалась на части');
});

test('невлезающая деталь останавливает посадку в этом проходе', () => {
  let state = createShop();
  state = launchBatch(state, fresh('b', 8));
  for (const part of state.parts) {
    state = finishThrough(state, part.id, 1);
  }
  state = {
    ...state,
    operations: state.operations.map((operation) => (
      operation.id === 'b-д7-оп-2' ? { ...operation, planned: pieces(3) } : operation
    )),
  };
  const run = drive(state, 1, 1);
  const seated = run.starts.filter((start) => start.resourceId === HEAT && start.at === 0).map((start) => start.operationId);
  assert.deepEqual(seated, ['b-д1-оп-2', 'b-д2-оп-2', 'b-д3-оп-2', 'b-д4-оп-2', 'b-д5-оп-2', 'b-д6-оп-2']);
  assert.equal(seated.includes('b-д7-оп-2'), false);
  assert.equal(seated.includes('b-д8-оп-2'), false, 'стоящая за невлезающей тоже не садится');
});


test('срез: деталь в очереди без станка, на станке — с id, печь показывает занято', () => {
  let state = createShop();
  state = launchBatch(state, fresh('b', 3));
  const run = drive(state, 1, 1);
  const head = run.shop.operations.find((operation) => operation.id === 'b-д1-оп-0');
  assert.equal(head?.resourceId, TURN_A);
  const thirdStart = run.starts.find((start) => start.operationId === 'b-д3-оп-0');
  assert.ok(thirdStart === undefined || thirdStart.at > 0);
  // Четыре детали в печи: срез в середине садки.
  let heat = createShop();
  heat = launchBatch(heat, fresh('b', 4));
  for (const part of heat.parts) {
    heat = finishThrough(heat, part.id, 1);
  }
  for (const part of heat.parts) {
    const op = heat.operations.find((item) => item.partId === part.id && item.areaId === 'area-heat');
    assert.ok(op);
    heat = startOperation(heat, op.id, HEAT);
  }
  const charge = furnaceCharges(heat);
  assert.equal(charge[0]?.line, 'занято 4 из 8');
  const queued = heat.operations.find((operation) => operation.areaId === 'area-cnc-turn' && operation.status === 'ready');
  assert.equal(queued, undefined);
});

test('сводка партии и заказа не зависит от того, какой станок взял деталь', () => {
  let state = createShop();
  state = launchBatch(state, fresh('b', 1));
  const first = state.operations.find((operation) => operation.id === 'b-д1-оп-0');
  assert.ok(first);
  state = startOperation(state, first.id, TURN_A);
  const before = summarizeBatch(state, 'b');
  const beforeOrder = summarizeOrder(state, 'order-1');
  const swapped = {
    ...state,
    operations: state.operations.map((operation) => (
      operation.resourceId === TURN_A ? { ...operation, resourceId: TURN_B } : operation
    )),
  };
  assert.equal(swapped.operations.find((operation) => operation.id === first.id)?.resourceId, TURN_B);
  assert.deepEqual(summarizeBatch(swapped, 'b'), before);
  assert.deepEqual(summarizeOrder(swapped, 'order-1'), beforeOrder);
});

test('два прогона с одним seed совпадают, перестановка станков прогон не меняет', () => {
  let shop = createShop();
  shop = launchBatch(shop, fresh('b', 4));
  const left = drive(shop, 7, 2);
  const right = drive(shop, 7, 2);
  assert.deepEqual(left.starts, right.starts);
  assert.deepEqual(left.completions, right.completions);
  const reversed = { ...shop, resources: [...shop.resources].reverse() };
  assert.notEqual(reversed.resources[0]?.id, shop.resources[0]?.id);
  const shuffled = drive(reversed, 7, 2);
  assert.deepEqual(shuffled.starts, left.starts);
  assert.deepEqual(shuffled.completions, left.completions);
  assert.deepEqual(shuffled.failureBusyMinute, left.failureBusyMinute);
});

test('след несёт станок в запуске и закрытии, кадр — загрузку станков', async () => {
  const app = await buildApp();
  try {
    const created = await app.inject({
      method: 'POST',
      url: pathV1('/sessions'),
      payload: { seed: 42, level: 'clean', overlay: 'none' },
    });
    const id = (created.json() as { id: string }).id;
    const response = await app.inject({ method: 'GET', url: pathV1(`/sessions/${id}/trace`) });
    assert.equal(response.statusCode, 200);
    const body = response.json() as {
      events: { type: string; operationId?: string; resourceId?: string | null; areaId?: string }[];
      frames: { machines: { id: string; machineClass: string; busy: boolean; partId: string | null; partIds: string[] }[]; parts: { partId: string; status: string }[] }[];
    };
    const again = await app.inject({ method: 'GET', url: pathV1(`/sessions/${id}/trace`) });
    assert.equal(again.body, response.body, 'два чтения одного прогона совпадают побайтово');
    const started = body.events.filter((event) => event.type === 'operation-started');
    const completed = body.events.filter((event) => event.type === 'operation-completed');
    assert.ok(started.length > 0);
    for (const event of started) {
      assert.equal(typeof event.resourceId, 'string');
      assert.notEqual(event.resourceId, event.areaId);
    }
    for (const event of completed) {
      assert.equal('resourceId' in event, true);
    }
    const machineClosed = completed.find((event) => typeof event.resourceId === 'string');
    assert.ok(machineClosed);
    const same = started.find((event) => event.operationId === machineClosed.operationId);
    assert.equal(same?.resourceId, machineClosed.resourceId);
    const frame = body.frames[0];
    assert.ok(frame);
    const turn = frame.machines.filter((machine) => machine.id === TURN_A || machine.id === TURN_B);
    assert.equal(turn.length, 2);
    for (const machine of frame.machines) {
      assert.equal(typeof machine.machineClass, 'string');
      assert.equal(typeof machine.busy, 'boolean');
      if (machine.busy) {
        assert.equal(typeof machine.partId, 'string');
        assert.ok(machine.partIds.includes(machine.partId ?? ''));
      } else {
        assert.equal(machine.partId, null);
        assert.deepEqual(machine.partIds, []);
      }
    }
  } finally {
    await app.close();
  }
});

test('кадр: деталь в очереди без станка, занятый станок несёт её id', () => {
  const shop = createShop();
  const running = shop.operations[0];
  void running;
  const partOn = 'b-д1';
  const partWait = 'b-д2';
  const operations = [
    operationRow(partOn, 'running', TURN_A),
    operationRow(partWait, 'ready', null),
  ];
  const trace = buildTrace({
    seed: 1,
    level: 'clean',
    overlay: 'none',
    horizonShifts: 1,
    playedShifts: 1,
    orders: [{ id: 'order-1', arrivesAt: 0, contractDue: 9000, batchIds: ['b'] }],
    batches: [{
      id: 'b',
      orderId: 'order-1',
      typeId: 'тип-1',
      qty: pieces(2),
      partIds: [partOn, partWait],
      parentId: null,
      tearOff: null,
      countsApart: true,
      materialReady: true,
      designDocReady: true,
      appearedAt: 0,
    }],
    operations,
    parts: [],
    starts: [{ operationId: operations[0]?.id ?? '', resourceId: TURN_A, at: 0 }],
    completions: [{
      operationId: operations[0]?.id ?? '',
      batchId: 'b',
      areaId: 'area-cnc-turn',
      resourceId: TURN_A,
      at: 60,
      done: 1,
      scrap: 0,
      cumulativeDone: 1,
      cumulativeScrap: 0,
      final: true,
      warehouse: false,
    }],
    decisions: [],
    frames: [{
      shift: 0,
      metrics: emptyMetrics(),
      batches: [],
      operations,
      parts: [],
      resources: shop.resources,
    }],
  });
  const started = trace.events.find((event) => event.type === 'operation-started');
  const closed = trace.events.find((event) => event.type === 'operation-completed');
  assert.equal(started?.type === 'operation-started' ? started.resourceId : '', TURN_A);
  assert.equal(closed?.type === 'operation-completed' ? closed.resourceId : '', TURN_A);
  const machines = trace.frames[0]?.machines ?? [];
  const busy = machines.find((machine) => machine.id === TURN_A);
  const idle = machines.find((machine) => machine.id === TURN_B);
  assert.equal(busy?.busy, true);
  assert.equal(busy?.partId, partOn);
  assert.deepEqual(busy?.partIds, [partOn]);
  assert.equal(idle?.busy, false);
  assert.equal(idle?.partId, null);
  assert.equal(machines.some((machine) => machine.partIds.includes(partWait)), false);
});

function operationRow(partId: string, status: 'running' | 'ready', resourceId: string | null): PlantOperation {
  return {
    id: `${partId}-оп-0`,
    partId,
    batchId: 'b',
    areaId: 'area-cnc-turn',
    sequence: 0,
    status,
    missing: [],
    readyAt: instant(0),
    startedAt: status === 'running' ? instant(0) : null,
    planned: pieces(1),
    done: pieces(0),
    scrap: pieces(0),
    effort: null,
    resourceId,
  };
}

function emptyMetrics(): FourMetrics {
  return {
    portfolio: { id: 'portfolio', value: { openCount: 0, remainderNormHours: 0, ordersWithoutNorm: 0 }, coverage: 1, reads: [] },
    overload: { id: 'overload', value: { areas: [], overloadedCount: 0, queueByUnit: [] }, coverage: 1, reads: [] },
    acceptedShift: { id: 'acceptedShift', value: { normHours: 0, masterCloses: 0, workerCloses: 0, duplicateFacts: 0 }, coverage: 1, reads: [] },
    scheduleRisk: { id: 'scheduleRisk', value: { overdue: 0, onTime: 0, unevaluated: 0 }, coverage: 1, reads: [] },
  };
}
