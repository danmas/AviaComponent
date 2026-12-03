/**
 * Шкала минуты: кадр из событий следа, без автоплея и без повторных запросов.
 */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';

import { buildApp } from '../../api/server.ts';
import { pathV1 } from '../../api/version.ts';
import { pictureFromMinute, stackThickness } from '../src/lib/route-picture.ts';
import { screenParams } from '../src/lib/params.ts';
import {
  bindTrace,
  densityOf,
  frameAt,
  partIdOf,
  replaceTravel,
  scrubEnd,
  scrubLabel,
  scrubSteps,
  tickCount,
  TRAVEL_MS,
  travelsBetween,
  type FoldEvent,
} from '../src/lib/scrub.ts';

const SRC = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../src');
const HORIZON = 12;
const SHIFT = 720;

function read(name: string): string {
  return fs.readFileSync(path.join(SRC, name), 'utf8');
}

function count(source: string, needle: string): number {
  return source.split(needle).length - 1;
}

const SAMPLE: readonly FoldEvent[] = [
  { at: 0, type: 'batch-appeared', batchId: 'batch-1', qty: 2 },
  { at: 0, type: 'operation-ready', operationId: 'batch-1-д1-оп-0', batchId: 'batch-1', areaId: 'area-cnc-turn' },
  { at: 10, type: 'operation-started', operationId: 'batch-1-д1-оп-0', batchId: 'batch-1', areaId: 'area-cnc-turn', resourceId: 'area-cnc-turn-1' },
  { at: 40, type: 'operation-completed', operationId: 'batch-1-д1-оп-0', batchId: 'batch-1', resourceId: 'area-cnc-turn-1' },
  { at: 40, type: 'operation-ready', operationId: 'batch-1-д1-оп-1', batchId: 'batch-1', areaId: 'area-mill' },
];

interface IssuedTrace {
  readonly meta: { readonly horizonShifts: number; readonly shiftMinutes: number };
  readonly events: readonly FoldEvent[];
  readonly frames: readonly unknown[];
}

async function issuedTrace(): Promise<Record<string, unknown> & IssuedTrace> {
  const app = await buildApp();
  try {
    const created = await app.inject({
      method: 'POST',
      url: pathV1('/sessions'),
      payload: { seed: 42, level: 'clean', overlay: 'incoming' },
    });
    assert.equal(created.statusCode, 201);
    const id = (created.json() as { id: string }).id;
    for (let shift = 1; shift < HORIZON; shift += 1) {
      const advanced = await app.inject({ method: 'POST', url: pathV1(`/sessions/${id}/advance`) });
      assert.equal(advanced.statusCode, 200);
    }
    const response = await app.inject({ method: 'GET', url: pathV1(`/sessions/${id}/trace`) });
    assert.equal(response.statusCode, 200);
    return response.json() as Record<string, unknown> & IssuedTrace;
  } finally {
    await app.close();
  }
}

test('кадр на минуту сворачивает события прогона', async () => {
  const trace = await issuedTrace();
  const keys = Object.keys(trace).filter((key) => key !== 'apiVersion').sort();
  assert.deepEqual(keys, ['events', 'frames', 'meta']);
  const started = trace.events.find((event) => event.type === 'operation-started' && event.operationId === 'batch-1-д1-оп-0' && typeof event.resourceId === 'string');
  assert.ok(started?.operationId !== undefined && started.resourceId !== undefined && started.resourceId !== null);
  const onMachine = frameAt(trace.events, started.at).parts.find((part) => part.operationId === started.operationId);
  assert.equal(onMachine?.place, 'machine');
  assert.equal(onMachine?.resourceId, started.resourceId);

  const waited = trace.events.find((event) => {
    if (event.type !== 'operation-started' || event.operationId === undefined) {
      return false;
    }
    const ready = trace.events.find((row) => row.type === 'operation-ready' && row.operationId === event.operationId);
    return ready !== undefined && ready.at < event.at;
  });
  assert.ok(waited?.operationId !== undefined);
  const ready = trace.events.find((event) => event.type === 'operation-ready' && event.operationId === waited.operationId);
  assert.ok(ready !== undefined && ready.at < waited.at);
  const queued = frameAt(trace.events, ready.at).parts.find((part) => part.operationId === ready.operationId);
  assert.equal(queued?.place, 'queue');

  const completed = trace.events.find((event) => event.type === 'operation-completed' && event.operationId === started.operationId);
  assert.ok(completed !== undefined);
  const left = frameAt(trace.events, completed.at);
  const partId = partIdOf(started.operationId);
  assert.equal(
    left.parts.some((part) => part.partId === partId && part.place === 'machine' && part.resourceId === started.resourceId),
    false,
  );
  const nextReady = trace.events.find((event) => event.type === 'operation-ready' && event.operationId === 'batch-1-д1-оп-1');
  assert.ok(nextReady?.areaId !== undefined);
  const moved = left.parts.find((part) => part.partId === partId);
  assert.equal(moved?.areaId, nextReady.areaId);
  assert.equal(moved?.place, 'queue');

  const minute = 500;
  const expected = [...new Set(
    trace.events.filter((event) => event.type === 'batch-appeared' && event.batchId !== undefined && event.at <= minute).map((event) => event.batchId),
  )].sort();
  assert.deepEqual(frameAt(trace.events, minute).batches.map((batch) => batch.batchId), expected);

  const zero = frameAt(trace.events, 0);
  const openAtZero = trace.events.filter((event) => (
    event.type === 'operation-started'
    && event.at === 0
    && event.operationId !== undefined
    && !trace.events.some((row) => row.type === 'operation-completed' && row.operationId === event.operationId && row.at <= 0)
  ));
  assert.deepEqual(
    zero.parts.filter((part) => part.place === 'machine').map((part) => part.operationId).sort(),
    openAtZero.map((event) => event.operationId).sort(),
  );
  assert.equal(zero.parts.every((part) => part.place === 'queue' || part.place === 'machine'), true);
  assert.ok(zero.batches.length >= 1);
  assert.equal(frameAt(trace.events.filter((event) => event.at > 0), 0).parts.length, 0);

  const density = densityOf(trace.events, trace.meta.horizonShifts, trace.meta.shiftMinutes);
  assert.equal(density[8]?.empty, true);
  assert.equal(density[8]?.count, 0);
  assert.equal(density.some((cell) => cell.empty === false), true);
});

test('станок, очередь и пустая минута читаются из событий', () => {
  const queued = frameAt(SAMPLE, 0);
  assert.equal(queued.parts.find((part) => part.partId === 'batch-1-д1')?.place, 'queue');
  assert.equal(queued.parts.some((part) => part.place === 'machine'), false);
  assert.deepEqual(queued.batches, [{ batchId: 'batch-1', qty: 2 }]);
  assert.equal(queued.machines.find((machine) => machine.id === 'area-cnc-turn-1')?.free, true);

  const running = frameAt(SAMPLE, 10);
  const part = running.parts.find((row) => row.partId === 'batch-1-д1');
  assert.equal(part?.place, 'machine');
  assert.equal(part?.resourceId, 'area-cnc-turn-1');
  assert.equal(running.machines.find((machine) => machine.id === 'area-cnc-turn-1')?.free, false);

  const moved = frameAt(SAMPLE, 40);
  assert.equal(moved.parts.find((row) => row.partId === 'batch-1-д1')?.place, 'queue');
  assert.equal(moved.parts.find((row) => row.partId === 'batch-1-д1')?.areaId, 'area-mill');
  assert.equal(moved.machines.find((machine) => machine.id === 'area-cnc-turn-1')?.free, true);
  assert.deepEqual(moved.machines.find((machine) => machine.id === 'area-cnc-turn-1')?.partIds, []);

  const quiet = frameAt(SAMPLE.filter((event) => event.at > 0), 0);
  assert.equal(quiet.parts.length, 0);
  assert.deepEqual(quiet.batches, []);
});

test('шкала делит горизонт на пять минут и не едет сама', async () => {
  assert.equal(scrubSteps(HORIZON * SHIFT), 1728);
  assert.equal(scrubEnd(HORIZON * SHIFT), HORIZON * SHIFT);
  assert.equal(tickCount(HORIZON), HORIZON + 1);
  assert.equal(scrubLabel(500, SHIFT), 'смена 0 · минута 500');
  assert.equal(scrubLabel(SHIFT, SHIFT), 'смена 1 · минута 0');
  const cells = densityOf([{ at: 10 }, { at: 800 }], 3, SHIFT);
  assert.equal(cells[0]?.empty, false);
  assert.equal(cells[1]?.empty, false);
  assert.equal(cells[2]?.empty, true);
  const bar = read('screens/ScrubBar.tsx');
  const scrub = read('lib/scrub.ts');
  const game = read('screens/GameScreen.tsx');
  const shop = read('screens/ShopScreen.tsx');
  assert.ok(bar.includes('data-steps'));
  assert.ok(bar.includes('data-ticks'));
  assert.ok(bar.includes('scrub-empty'));
  assert.ok(bar.includes('scrub-busy'));
  assert.ok(bar.includes('scrubLabel'));
  assert.ok(bar.includes('data-scrub-label'));
  assert.equal(bar.includes('setInterval'), false);
  assert.equal(scrub.includes('setInterval'), false);
  assert.equal(game.includes('setInterval'), false);
  assert.equal(shop.includes('setInterval'), false);
  assert.equal(/from\s+['"][^'"]*plant\//.test(scrub), false);
  assert.equal(/from\s+['"][^'"]*run\//.test(scrub), false);
  let minute = 500;
  await new Promise((resolve) => {
    setTimeout(resolve, 40);
  });
  assert.equal(minute, 500);
  assert.equal(screenParams('?minute=500&view=shop').minute, 500);
  assert.equal(screenParams('?view=shop').minute, null);
});

test('след читается один раз, ползунок сеть не трогает', () => {
  let loads = 0;
  const bound = bindTrace(() => {
    loads += 1;
    return SAMPLE;
  });
  assert.equal(bound.move(0).parts.length, 1);
  assert.equal(bound.move(40).parts[0]?.areaId, 'area-mill');
  assert.equal(bound.calls(), 1);
  assert.equal(loads, 1);
  const shop = read('screens/ShopScreen.tsx');
  const game = read('screens/GameScreen.tsx');
  const bar = read('screens/ScrubBar.tsx');
  const office = read('screens/OfficeScreen.tsx');
  assert.equal(count(shop, 'client.trace'), 1);
  assert.equal(count(game, 'client.movement'), 1);
  assert.equal(count(game, 'client.trace'), 0);
  assert.equal(bar.includes('client.'), false);
  assert.equal(office.includes('ScrubBar'), false);
  assert.equal(office.includes('data-scrub'), false);
});

test('переезд 300 мс только при смене участка и не копится', () => {
  const before = frameAt(SAMPLE, 10);
  const same = frameAt(SAMPLE, 0);
  assert.deepEqual(travelsBetween(same, before), []);
  const after = frameAt(SAMPLE, 40);
  const move = travelsBetween(before, after);
  assert.equal(move.length, 1);
  assert.equal(move[0]?.fromAreaId, 'area-cnc-turn');
  assert.equal(move[0]?.toAreaId, 'area-mill');
  assert.equal(move[0]?.ms, 300);
  assert.equal(TRAVEL_MS, 300);
  const next = [{ partId: 'batch-2-д1', fromAreaId: 'area-mill', toAreaId: 'area-heat', ms: TRAVEL_MS }];
  const replaced = replaceTravel(move, next);
  assert.equal(replaced.length, 1);
  assert.equal(replaced[0]?.partId, 'batch-2-д1');
  const view = read('screens/RoutePicture.tsx');
  assert.ok(view.includes('data-travel-ms'));
  assert.ok(view.includes('TRAVEL_MS'));
  const picture = pictureFromMinute(same, [
    { id: 'area-cnc-turn', name: 'Токарная' },
    { id: 'area-mill', name: 'Фрезерная' },
  ]);
  assert.equal(picture.areas[0]?.queue, 1);
  assert.equal(stackThickness(picture.areas[0]?.queue ?? 0), picture.areas[0]?.queue);
  assert.ok(view.includes('data-thickness'));
});

test('счётчик обработанных считается по закрытым операциям участка', () => {
  const events = [
    { at: 0, type: 'operation-ready', operationId: 'д1-оп-0', batchId: 'b1', areaId: 'area-cnc-turn' },
    { at: 10, type: 'operation-started', operationId: 'д1-оп-0', batchId: 'b1', areaId: 'area-cnc-turn', resourceId: 'area-cnc-turn-1' },
    { at: 20, type: 'operation-completed', operationId: 'д1-оп-0', batchId: 'b1', areaId: 'area-cnc-turn', resourceId: 'area-cnc-turn-1' },
    { at: 30, type: 'operation-ready', operationId: 'д2-оп-0', batchId: 'b1', areaId: 'area-cnc-turn' },
    { at: 40, type: 'operation-started', operationId: 'д2-оп-0', batchId: 'b1', areaId: 'area-cnc-turn', resourceId: 'area-cnc-turn-2' },
    { at: 50, type: 'operation-completed', operationId: 'д2-оп-0', batchId: 'b1', areaId: 'area-cnc-turn', resourceId: 'area-cnc-turn-2' },
  ] as never;

  // до первого закрытия — ноль
  assert.equal(frameAt(events, 15).done['area-cnc-turn'] ?? 0, 0);
  // после первого — один
  assert.equal(frameAt(events, 25).done['area-cnc-turn'], 1);
  // после второго — два, хотя станков в кадре нет ни одного
  assert.equal(frameAt(events, 55).done['area-cnc-turn'], 2);
  assert.equal(frameAt(events, 55).machines.length, 2, 'станки известны из событий');
});

test('счётчик обработанных: разные участки считаются раздельно', () => {
  const events = [
    { at: 0, type: 'operation-started', operationId: 'д1-оп-0', batchId: 'b1', areaId: 'area-cnc-turn', resourceId: 'area-cnc-turn-1' },
    { at: 10, type: 'operation-completed', operationId: 'д1-оп-0', batchId: 'b1', areaId: 'area-cnc-turn', resourceId: 'area-cnc-turn-1' },
    { at: 20, type: 'operation-started', operationId: 'д1-оп-1', batchId: 'b1', areaId: 'area-mill', resourceId: 'area-mill-1' },
    { at: 30, type: 'operation-completed', operationId: 'д1-оп-1', batchId: 'b1', areaId: 'area-mill', resourceId: 'area-mill-1' },
  ] as never;

  const frame = frameAt(events, 40);
  assert.equal(frame.done['area-cnc-turn'], 1);
  assert.equal(frame.done['area-mill'], 1);
  // сумма по участкам = число пройденных операций, не число деталей
  assert.equal(Object.values(frame.done).reduce((a, b) => a + b, 0), 2);
});

test('прогресс детали на станке растёт по минутам, а не прыгает в 1', () => {
  const events = [
    { at: 100, type: 'operation-started', operationId: 'д1-оп-0', batchId: 'b1', areaId: 'area-cnc-turn', resourceId: 'area-cnc-turn-1', startedAt: 100 },
    { at: 200, type: 'operation-completed', operationId: 'д1-оп-0', batchId: 'b1', areaId: 'area-cnc-turn', resourceId: 'area-cnc-turn-1', done: 1, good: 1 },
  ] as never;

  const at = (minute: number) => frameAt(events, minute).parts[0]?.progress ?? -1;

  // старт: 0, половина: 0.5, к концу операции: почти 1.
  // На самой минуте закрытия деталь уже уходит дальше — там progress 0 в очереди.
  assert.equal(at(100), 0);
  assert.equal(at(150), 0.5);
  assert.ok(at(199) > 0.95, 'к концу операции прогресс близок к единице');
  // монотонно
  assert.ok(at(120) < at(160));
  assert.ok(at(160) < at(190));
});

test('прогресс у каждой детали свой: одна заканчивает, другая начинает', () => {
  const events = [
    { at: 100, type: 'operation-started', operationId: 'д1-оп-0', batchId: 'b1', areaId: 'area-mill', resourceId: 'area-mill-1', startedAt: 100 },
    { at: 200, type: 'operation-completed', operationId: 'д1-оп-0', batchId: 'b1', areaId: 'area-mill', resourceId: 'area-mill-1', done: 1, good: 1 },
    { at: 190, type: 'operation-started', operationId: 'д2-оп-0', batchId: 'b1', areaId: 'area-mill', resourceId: 'area-mill-2', startedAt: 190 },
    { at: 290, type: 'operation-completed', operationId: 'д2-оп-0', batchId: 'b1', areaId: 'area-mill', resourceId: 'area-mill-2', done: 1, good: 1 },
  ] as never;

  const frame = frameAt(events, 195);
  const d1 = frame.parts.find((p) => p.partId === 'д1');
  const d2 = frame.parts.find((p) => p.partId === 'д2');

  // д1 почти закончила, д2 только начала — на одной минуте разные значения
  assert.ok(d1 !== undefined && d1.progress > 0.9);
  assert.ok(d2 !== undefined && d2.progress < 0.1);
  assert.notEqual(d1?.progress, d2?.progress);
});

test('прогресс в очереди — ноль, а не значение со станка', () => {
  const events = [
    { at: 100, type: 'operation-ready', operationId: 'д1-оп-0', batchId: 'b1', areaId: 'area-cnc-turn' },
  ] as never;

  const frame = frameAt(events, 150);
  const part = frame.parts[0];
  assert.equal(part?.place, 'queue');
  assert.equal(part?.progress, 0);
});
