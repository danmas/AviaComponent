/**
 * Запись игры несёт управляющие воздействия руководителя: причина стоит в том
 * же потоке, что и следствие.
 */
import assert from 'node:assert/strict';
import test from 'node:test';

import { gameTrace, launch, openGame, reject, take } from '../run/game.ts';
import type { TraceEvent } from '../run/trace.ts';

function impacts(events: readonly TraceEvent[]): { at: number; decisionType?: string; batchId?: string }[] {
  return events.filter(
    (event): event is Extract<TraceEvent, { type: 'decision-applied' }> => event.type === 'decision-applied',
  );
}

test('пустая игра не даёт воздействий в записи', () => {
  const trace = gameTrace(openGame({ seed: 7, horizonShifts: 12 }), 'clean', 'none');
  assert.equal(impacts(trace.events).length, 0);
});

test('взятый заказ виден в записи на минуте взятия', () => {
  const state = take(openGame({ seed: 7, horizonShifts: 12 }), 'offer-3', 'mid', 730);
  const trace = gameTrace(state, 'clean', 'none');
  const rows = impacts(trace.events);
  assert.equal(rows.length, 1);
  assert.equal(rows[0]?.at, 730);
  assert.equal(rows[0]?.decisionType, 'take-order');
  assert.equal(rows[0]?.batchId, 'offer-3');
});

test('запуск заказа даёт воздействие, списания среди воздействий нет', () => {
  let state = take(openGame({ seed: 7, horizonShifts: 12 }), 'offer-3', 'mid', 0);
  state = launch(state, 'offer-3', 0);
  const rows = impacts(gameTrace(state, 'clean', 'none').events);
  assert.equal(rows.length, 2);
  assert.deepEqual(rows.map((row) => row.decisionType), ['take-order', 'launch-order']);
  assert.equal(rows.some((row) => row.decisionType === 'money'), false);
});

test('отклонение заказа даёт воздействие своего вида', () => {
  const state = reject(openGame({ seed: 7, horizonShifts: 12 }), 'offer-2', 120);
  const rows = impacts(gameTrace(state, 'clean', 'none').events);
  assert.equal(rows.length, 1);
  assert.equal(rows[0]?.decisionType, 'reject-order');
  assert.equal(rows[0]?.batchId, 'offer-2');
});

test('на одной минуте воздействие раньше событий детали и готовности операции', () => {
  let state = take(openGame({ seed: 7, horizonShifts: 12 }), 'offer-3', 'mid', 730);
  state = launch(state, 'offer-3', 730);
  const same = gameTrace(state, 'clean', 'none').events.filter((event) => event.at === 730);
  const impactAt = same.findIndex((event) => event.type === 'decision-applied');
  const readyAt = same.findIndex((event) => event.type === 'operation-ready');
  const partAt = same.findIndex((event) => event.type === 'part-appeared');
  assert.ok(impactAt >= 0, 'воздействие есть на своей минуте');
  assert.ok(readyAt > impactAt, 'готовность операции идёт после воздействия');
  assert.ok(partAt > impactAt, 'событие детали идёт после воздействия');
});

test('запись привязана к своей смене', () => {
  const state = take(openGame({ seed: 7, horizonShifts: 12 }), 'offer-3', 'mid', 730);
  const rows = impacts(gameTrace(state, 'clean', 'none').events);
  const shift = Math.floor((rows[0]?.at ?? 0) / 720);
  assert.equal(shift, 1);
});
