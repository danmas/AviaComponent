/**
 * Лента смен и названия воздействий: вид читается из события, а не из текста.
 */
import assert from 'node:assert/strict';
import test from 'node:test';

import { ribbonOf } from '../src/lib/shift-card.ts';

function impact(at: number, decisionType: string): { at: number; type: string; decisionType: string } {
  return { at, type: 'decision-applied', decisionType };
}

test('лента считает воздействия по своей смене', () => {
  const events = [impact(0, 'take-order'), impact(730, 'launch-order'), impact(1441, 'buy-machine')];
  const cells = ribbonOf(4, events, 720);
  assert.deepEqual(cells.map((cell) => cell.decisions), [1, 1, 1, 0]);
});

test('события деталей в ленту воздействий не попадают', () => {
  const events = [
    { at: 100, type: 'part-appeared' },
    { at: 200, type: 'operation-ready' },
    impact(300, 'take-order'),
  ];
  const cells = ribbonOf(2, events, 720);
  assert.deepEqual(cells.map((cell) => cell.decisions), [1, 0]);
});

test('лента без воздействий пустая по счёту', () => {
  const cells = ribbonOf(3, [{ at: 10, type: 'batch-appeared' }], 720);
  assert.deepEqual(cells.map((cell) => cell.decisions), [0, 0, 0]);
});
