/**
 * Кадр из среза: деталь на станке, деталь в очереди, закрытая не видна.
 * Проверяется поведение перехода срез→кадр, а не текст исходника.
 */
import assert from 'node:assert/strict';
import test from 'node:test';

import { frameFromSlice, type ShopSlice } from '../src/lib/frame-from-slice.ts';
import { pictureFromMinute } from '../src/lib/route-picture.ts';

const AREAS = [
  { id: 'area-turn', name: 'Токарная' },
  { id: 'area-mill', name: 'Фрезерная' },
];

function slice(operations: ShopSlice['operations']): ShopSlice {
  return {
    operations,
    parts: [
      { id: 'д1', typeId: 'тип-1' },
      { id: 'д2', typeId: 'тип-1' },
    ],
    resources: [
      { id: 'area-turn-1', areaId: 'area-turn', typeName: 'Токарный' },
      { id: 'area-mill-1', areaId: 'area-mill', typeName: 'Фрезерный' },
    ],
    batches: [{ id: 'batch-1', qty: 2 }],
  };
}

const RUNNING = {
  partId: 'д1',
  batchId: 'batch-1',
  id: 'д1-оп-0',
  areaId: 'area-turn',
  status: 'running',
  resourceId: 'area-turn-1',
  startedAt: 100,
  done: 1,
  planned: 2,
} as const;

const WAITING = {
  partId: 'д2',
  batchId: 'batch-1',
  id: 'д2-оп-1',
  areaId: 'area-mill',
  status: 'ready',
  resourceId: null,
  startedAt: null,
  done: 0,
  planned: 2,
} as const;

test('деталь в работе стоит на станке, ждущая — в очереди участка', () => {
  const frame = frameFromSlice(slice([RUNNING, WAITING]), 120);
  assert.equal(frame.minute, 120);
  const onMachine = frame.parts.find((part) => part.partId === 'д1');
  const inQueue = frame.parts.find((part) => part.partId === 'д2');
  assert.equal(onMachine?.place, 'machine');
  assert.equal(onMachine?.resourceId, 'area-turn-1');
  assert.equal(inQueue?.place, 'queue');
  assert.equal(inQueue?.progress, 0, 'в очереди прогресса нет');
  assert.equal(onMachine?.progress, 0.5, 'прогресс — доля закрытых штук');
});

test('закрытая и неготовая операции в кадр не попадают', () => {
  const done = { ...WAITING, id: 'д2-оп-0', status: 'done', startedAt: 0 };
  const notReady = { ...WAITING, id: 'д2-оп-2', status: 'not-ready' };
  const frame = frameFromSlice(slice([RUNNING, done, notReady]), 120);
  assert.equal(frame.parts.length, 1);
  assert.equal(frame.parts[0]?.partId, 'д1');
});

test('станок без детали свободен, с деталью — занят', () => {
  const frame = frameFromSlice(slice([RUNNING]), 100);
  const busy = frame.machines.find((machine) => machine.id === 'area-turn-1');
  const idle = frame.machines.find((machine) => machine.id === 'area-mill-1');
  assert.equal(busy?.free, false);
  assert.deepEqual(busy?.partIds, ['д1']);
  assert.equal(idle?.free, true);
  assert.deepEqual(idle?.partIds, []);
});

test('картина из кадра ставит метку на связь перед участком', () => {
  const frame = frameFromSlice(slice([RUNNING, WAITING]), 120);
  const picture = pictureFromMinute(frame, AREAS);
  const waiting = picture.areas.find((area) => area.id === 'area-mill');
  assert.equal(waiting?.queue, 1, 'в очереди фрезерной одна деталь');
  const mark = picture.marks.find((item) => item.partId === 'д2');
  assert.ok(mark !== undefined, 'метка ждущей детали есть');
  assert.equal(mark?.fromAreaId, 'area-turn');
  assert.equal(mark?.toAreaId, 'area-mill');
});

test('пустой цех даёт пустую картину без меток', () => {
  const frame = frameFromSlice(slice([]), 0);
  const picture = pictureFromMinute(frame, AREAS);
  assert.equal(picture.marks.length, 0);
  assert.equal(picture.areas.every((area) => area.queue === 0), true);
});
