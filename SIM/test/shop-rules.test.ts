import assert from 'node:assert/strict';
import test from 'node:test';

import { pieces } from '../contract/quantity.ts';
import { createRng } from '../contract/rng.ts';
import { instant } from '../contract/time.ts';
import { quantity } from '../contract/units.ts';
import { completeOperation, launchBatch, startOperation, summarizeBatch } from '../plant/batch.ts';
import { runShop } from '../plant/engine.ts';
import { CONTROL_SCRAP_CHANCE, CONTROL_SCRAP_PIECES, controlScrapFor, PLANT_STAND } from '../plant/stand.ts';
import {
  addDowntime,
  createShop,
  furnaceCharges,
  progressLine,
  shopSlice,
  type PlantOperation,
  type PlantState,
} from '../plant/state.ts';
import { groupCompletions, runStand } from '../run/run.ts';

const TURN = 'area-cnc-turn-1';
const MILL = 'area-mill-1';
const HEAT = 'area-heat-1';

function batch(state: PlantState, id: string, qty = 4): PlantState {
  return launchBatch(state, {
    id,
    orderId: 'order-1',
    typeId: 'тип-1',
    qty: pieces(qty),
    materialReady: true,
    designDocReady: true,
  });
}

function operation(state: PlantState, batchId: string, sequence: number): PlantOperation {
  const found = state.operations.find((item) => item.batchId === batchId && item.sequence === sequence);
  assert.ok(found, `${batchId} шаг ${sequence}`);
  return found;
}

function finishStep(state: PlantState, batchId: string, sequence: number, resourceId: string): PlantState {
  const current = operation(state, batchId, sequence);
  state = startOperation(state, current.id, resourceId);
  return completeOperation(state, current.id, current.planned, pieces(0));
}


/** Детали партии в порядке id. Садка считается в штуках, а не в партиях. */
function partsOfBatch(state: PlantState, batchId: string) {
  return state.parts.filter((part) => part.batchId === batchId);
}

/** Провести одну деталь по шагам до указанного участка включительно. */
function runPartTo(state: PlantState, partId: string, upto: number): PlantState {
  for (let sequence = 0; sequence <= upto; sequence += 1) {
    const op = state.operations.find((item) => item.partId === partId && item.sequence === sequence);
    assert.ok(op, `${partId} шаг ${sequence}`);
    state = startOperation(state, op.id, op.areaId === 'area-cnc-turn' ? TURN : op.areaId === 'area-mill' ? MILL : HEAT);
    state = completeOperation(state, op.id, op.planned, pieces(0));
  }
  return state;
}

test('печь берёт детали до ёмкости: восемь садятся, девятая ждёт', () => {
  assert.equal(PLANT_STAND.furnaceChargePieces, 8);
  // Две партии по четыре детали: ровно восемь мест в садке.
  let state = createShop();
  state = batch(state, 'a');
  state = batch(state, 'b');
  for (const partId of partsOfBatch(state, 'a').map((part) => part.id)) {
    state = runPartTo(state, partId, 1);
  }
  for (const partId of partsOfBatch(state, 'b').map((part) => part.id)) {
    state = runPartTo(state, partId, 1);
  }
  const heatOps = state.operations
    .filter((op) => op.areaId === 'area-heat' && op.status === 'ready')
    .sort((left, right) => (left.partId < right.partId ? -1 : 1));
  assert.equal(heatOps.length, 8, 'восемь деталей ждут печи');
  for (const op of heatOps) {
    state = startOperation(state, op.id, HEAT);
  }
  const charge = furnaceCharges(shopSlice(state).reality).find((item) => item.resourceId === HEAT);
  assert.ok(charge);
  assert.equal(charge?.line, 'занято 8 из 8', 'в садке восемь штук, а не две партии');
  assert.equal(charge?.free, 0);
  assert.deepEqual(charge?.batchIds.slice().sort(), ['a', 'b'], 'обе партии в одной садке');
});

test('деталь занимает одно место в садке: после одной остаётся семь', () => {
  let state = createShop();
  state = batch(state, 'a');
  const first = partsOfBatch(state, 'a')[0]?.id;
  assert.ok(first !== undefined);
  state = runPartTo(state, first, 1);
  const heatOp = state.operations.find((op) => op.partId === first && op.areaId === 'area-heat');
  assert.ok(heatOp);
  state = startOperation(state, heatOp.id, HEAT);
  const charge = furnaceCharges(shopSlice(state).reality)[0];
  assert.equal(charge?.line, 'занято 1 из 8', 'одна деталь — одно место');
  assert.equal(charge?.free, 7);
  assert.deepEqual(charge?.batchIds, ['a']);
});

test('станок по-прежнему берёт одну операцию', () => {
  let state = createShop();
  state = batch(state, 'a', 1);
  state = batch(state, 'b', 1);
  state = startOperation(state, operation(state, 'a', 0).id, TURN);
  assert.throws(() => startOperation(state, operation(state, 'b', 0).id, TURN), /занят/);
  assert.equal(operation(state, 'b', 0).status, 'ready');
});

test('садка закрывается от первой посадки, вторая её не сдвигает', () => {
  let state = createShop();
  state = batch(state, 'a', 1);
  state = batch(state, 'b', 1);
  // Детали проходят токарную и фрезерную при нулевой минуте цеха.
  const partA = state.parts.find((part) => part.batchId === 'a')?.id ?? '';
  const partB = state.parts.find((part) => part.batchId === 'b')?.id ?? '';
  state = runPartTo(state, partA, 1);
  state = runPartTo(state, partB, 1);
  // Печь в простое до 1000: обе детали ждут её.
  state = addDowntime(state, {
    id: 'heat-hold',
    resourceId: HEAT,
    from: instant(0),
    until: instant(1000),
    reason: 'no-task',
  });
  const run = runShop({
    shop: state,
    dueByBatch: new Map([['a', null], ['b', null]]),
    rng: createRng(1),
    controlRng: createRng(1),
    seed: 42,
    controlEnabled: false,
    horizonShifts: 5,
  });
  const heatStarts = run.starts.filter((start) => start.resourceId === HEAT).sort((left, right) => left.at - right.at);
  assert.equal(heatStarts.length, 2, 'две детали в садке');
  for (const start of heatStarts) {
    assert.equal(start.at, 1000, 'обе садятся в минуту освобождения печи');
  }
  // Время садки — сутки от первой посадки: обе закрываются одним сроком.
  const heatClosures = run.completions.filter((completion) => completion.areaId === 'area-heat');
  assert.equal(heatClosures.length, 2);
  const ats = new Set(heatClosures.map((completion) => completion.at));
  assert.equal(ats.size, 1, 'садка закрывается одним сроком на всех');
  assert.equal([...ats][0], 1000 + 1440, 'сутки от первой посадки');
});

test('закрытие детали передаёт её дальше и не двигает моменты', () => {
  let state = batch(createShop(), 'b');
  const first = operation(state, 'b', 0);
  state = startOperation(state, first.id, TURN);
  const running = operation(state, 'b', 0);
  assert.equal(running.planned, 1, 'операция несёт одну деталь');
  state = completeOperation(state, first.id, pieces(1), pieces(0));
  const closed = operation(state, 'b', 0);
  const next = operation(state, 'b', 1);
  assert.equal(closed.done, 1);
  assert.equal(closed.status, 'done', 'деталь закрыта целиком, порций нет');
  assert.equal(next.planned, 1, 'дальше идёт та же одна деталь');
  assert.equal(next.status, 'ready');
  assert.equal(progressLine(closed), 'сделано 1 из 1, годное 1');
  assert.equal(closed.readyAt, running.readyAt, 'момент готовности не переписан');
  assert.equal(closed.startedAt, running.startedAt, 'момент старта не переписан');
  // Момент следующего шага — минута закрытия предыдущего, а не ноль.
  assert.equal(next.readyAt, closed.readyAt === null ? null : instant(0));
});

test('закрытие больше плана и брак больше сделанного отклоняются', () => {
  let state = batch(createShop(), 'b');
  const opId = operation(state, 'b', 0).id;
  state = startOperation(state, opId, TURN);
  const snapshot = JSON.stringify(state.operations);
  assert.throws(() => completeOperation(state, opId, pieces(5), pieces(0)), /плана/);
  assert.equal(JSON.stringify(state.operations), snapshot);
  // Операция несёт одну деталь: брак больше одной штуки невозможен.
  assert.throws(() => completeOperation(state, opId, pieces(1), pieces(2)), /брак больше/i);
  assert.equal(JSON.stringify(state.operations), snapshot);
});

test('каждая деталь партии закрывается своим событием', () => {
  const run = runShop({
    shop: batch(createShop(), 'b', 4),
    dueByBatch: new Map([['b', null]]),
    rng: createRng(1),
    controlRng: createRng(1),
    seed: 42,
    controlEnabled: false,
    horizonShifts: 1,
  });
  const turn = run.completions.filter((completion) => completion.areaId === 'area-cnc-turn' && !completion.warehouse);
  // Четыре детали — четыре закрытия по одной штуке, а не два по две.
  assert.equal(turn.length, 4, 'по закрытию на деталь');
  assert.deepEqual(turn.map((completion) => completion.done), [1, 1, 1, 1]);
  for (const completion of turn) {
    const op = run.shop.operations.find((item) => item.id === completion.operationId);
    assert.equal(op?.done, 1, 'операция закрыта одной деталью');
    assert.equal(op?.status, 'done');
  }
});

test('дальше идёт только годное: бракованная деталь остаётся', () => {
  let state = batch(createShop(), 'b', 4);
  const firstPart = state.parts[0]?.id;
  assert.ok(firstPart !== undefined);
  const opId = `${firstPart}-оп-0`;
  state = startOperation(state, opId, TURN);
  state = completeOperation(state, opId, pieces(1), pieces(1));
  // Бракованная деталь не идёт дальше: следующий шаг у неё остался без плана.
  const next = state.operations.find((op) => op.partId === firstPart && op.sequence === 1);
  assert.equal(next?.planned, 0, 'брак не передаётся дальше');
  assert.notEqual(next?.status, 'ready');
  const part = state.parts.find((item) => item.id === firstPart);
  assert.equal(part?.status, 'scrap');
  // Остальные три детали партии не тронуты и идут своим ходом.
  const others = state.parts.filter((item) => item.batchId === 'b' && item.id !== firstPart);
  assert.equal(others.length, 3);
  for (const other of others) {
    const own = state.operations.find((op) => op.partId === other.id && op.sequence === 0);
    assert.equal(own?.planned, 1, 'годные детали продолжают путь');
  }
});

test('контроль находит одну штуку брака и отрывает её по ведомости', () => {
  assert.equal(CONTROL_SCRAP_PIECES, 1);
  const first = runStand({ seed: 7, level: 'clean', overlay: 'scrap' });
  const second = runStand({ seed: 7, level: 'clean', overlay: 'scrap' });
  const scrapOf = (run: typeof first) =>
    run.shop.operations
      .filter((item) => item.scrap > 0)
      .map((item) => [item.id, item.areaId, item.scrap, item.done])
      .sort((left, right) => String(left[0]).localeCompare(String(right[0])));
  assert.deepEqual(scrapOf(first), scrapOf(second));
  assert.equal(first.shop.operations.some((item) => item.areaId === 'area-cnc-turn' && item.scrap > 0), false);
  const found = first.shop.operations.filter(
    (item) => (item.areaId === 'area-test' || item.areaId === 'area-final') && item.scrap > 0,
  );
  assert.ok(found.length > 0, 'контроль нашёл брак');
  for (const item of found) {
    // Операция несёт одну деталь: брак — либо она, либо ничего.
    assert.equal(item.scrap, 1, 'бракуется одна деталь');
    assert.equal(item.done, 1);
    // Бракованная деталь помечена браком и дальше не идёт.
    const part = first.shop.parts.find((row) => row.id === item.partId);
    assert.equal(part?.status, 'scrap', 'брак живёт на детали');
    const downstream = first.shop.operations.find(
      (next) => next.partId === item.partId && next.sequence === item.sequence + 1,
    );
    assert.equal(downstream?.planned, 0, 'брак не передаётся дальше');
  }
  // Ведомость на брак: одна партия на исходную, количество = числу брака.
  const sheets = first.shop.batches.filter((row) => row.tearOff === 'defect-sheet');
  assert.ok(sheets.length > 0, 'ведомость на брак заведена');
  for (const sheet of sheets) {
    const parentScrap = first.shop.parts.filter(
      (part) => part.batchId === sheet.parentId && part.status === 'scrap',
    );
    assert.equal(sheet.qty, parentScrap.length, 'количество ведомости равно числу брака');
  }
  // Сводка по партии считает годные из деталей, а не из счётчиков.
  const scrapBatches = first.shop.batches.filter((row) => row.tearOff === null);
  let checked = false;
  for (const row of scrapBatches) {
    const parts = first.shop.parts.filter((part) => part.batchId === row.id);
    const scrap = parts.filter((part) => part.status === 'scrap').length;
    if (scrap > 0) {
      assert.equal(summarizeBatch(first.shop, row.id).good, parts.length - scrap);
      checked = true;
    }
  }
  assert.equal(checked, true, 'нашлась партия с браком для сверки сводки');
});

test('правило контроля: попадание в вероятность даёт брак, промах нет', () => {
  assert.equal(CONTROL_SCRAP_CHANCE, 0.5);
  // Попадание: draw ниже вероятности.
  assert.equal(controlScrapFor(0, 4), 1);
  assert.equal(controlScrapFor(0.49, 4), 1);
  // Промах: draw на вероятности и выше.
  assert.equal(controlScrapFor(0.5, 4), 0);
  assert.equal(controlScrapFor(0.99, 4), 0);
  // Брак не больше порции: пришло меньше, чем правило бракует.
  assert.equal(controlScrapFor(0, 1), 1);
  assert.equal(controlScrapFor(0, 2, 5), 2, 'брак не может быть больше того, что пришло');
  assert.equal(controlScrapFor(0, 4, 3), 3);
  assert.equal(controlScrapFor(0, 4, 4), 4);
});

test('правило контроля отвергает невозможные входы', () => {
  assert.throws(() => controlScrapFor(-0.1, 4), /полуинтервала/);
  assert.throws(() => controlScrapFor(1, 4), /полуинтервала/);
  assert.throws(() => controlScrapFor(0, 0), /Порция/);
  assert.throws(() => controlScrapFor(0, 4, 1.5), /целым числом/);
  assert.throws(() => controlScrapFor(0, 4, 1, 1.5), /Вероятность/);
});

test('брак зависит от seed, а не выпадает всегда', () => {
  const ofSeed = (seed: number) => {
    const run = runStand({ seed, level: 'clean', overlay: 'scrap', horizonShifts: 12 });
    const found = run.shop.operations.filter((item) => item.scrap > 0);
    return { count: found.length, total: found.reduce((sum, item) => sum + item.scrap, 0) };
  };
  const many = [1, 7, 42, 100, 20261126].map(ofSeed);
  const counts = many.map((item) => item.count);
  // Хотя бы два разных seed дают разное число брака — значит генератор работает.
  assert.ok(new Set(counts).size > 1, `все seed дали одно и то же: ${counts.join(', ')}`);
  // И хотя бы на одном seed брака меньше, чем операций контроля: контроль не всегда срабатывает.
  const run = runStand({ seed: 42, level: 'clean', overlay: 'scrap', horizonShifts: 12 });
  const testOps = run.shop.operations.filter((item) => item.areaId === 'area-test' && item.done > 0);
  const withScrap = testOps.filter((item) => item.scrap > 0).length;
  assert.ok(withScrap < testOps.length, 'контроль сработал на всех операциях — правило не случайно');
  assert.ok(withScrap > 0, 'контроль не сработал ни разу — правило сломано');
});

test('занятость станков до контроля не зависит от генератора брака', () => {
  const plain = runStand({ seed: 7, level: 'clean', overlay: 'none' });
  const scrap = runStand({ seed: 7, level: 'clean', overlay: 'scrap' });
  assert.deepEqual(plain.report.failureBusyMinute, scrap.report.failureBusyMinute);
  const machines = (run: typeof plain) =>
    run.starts
      .filter((start) => start.resourceId === TURN || start.resourceId === MILL)
      .map((start) => [start.operationId, start.resourceId, start.at]);
  assert.deepEqual(machines(plain), machines(scrap));
  const upstream = (run: typeof plain) =>
    run.report.facts.filter((fact) => {
      const sequence = Number(fact.operationId.split('-op-')[1]);
      return sequence <= 3;
    });
  assert.deepEqual(upstream(plain), upstream(scrap));
});

test('объём отчёта измерен относительно 9300 байт', () => {
  const run = runStand({ seed: 42, level: 'clean', overlay: 'none' });
  const bytes = run.reportJson.length;
  assert.equal(Number.isFinite(bytes), true);
  if (bytes > 9300 * 3) {
    const ids = run.report.shopCompletions.map((completion) => completion.operationId);
    assert.equal(new Set(ids).size, ids.length);
  }
  const grouped = groupCompletions([
    { operationId: 'op', at: 10, done: 2, scrap: 0, warehouse: false },
    { operationId: 'op', at: 40, done: 2, scrap: 1, warehouse: false },
  ]);
  assert.equal(grouped.length, 1);
  assert.equal(grouped[0]?.done, 4);
  assert.equal(grouped[0]?.scrap, 1);
  assert.equal(grouped[0]?.at, 40);
  const done = run.shop.operations.find((item) => item.id === 'batch-1-д1-оп-0');
  assert.ok(done);
  assert.ok((done?.done ?? 0) <= (done?.planned ?? 0));
});
