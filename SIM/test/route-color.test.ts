/**
 * Цвет типа не скачет при смене состава активных типов.
 */
import assert from 'node:assert/strict';
import test from 'node:test';

import { lanesOf } from '../../FactSymUILocal/src/components/shop/routeLanes.ts';
import { getPartTypeStyle } from '../../FactSymUILocal/src/utils/visualTokens.ts';

test('два типа дают разные цвета', () => {
  const all = ['Т', 'Ф', 'Т-Ф'];
  const a = getPartTypeStyle('Т', all).accentHex;
  const b = getPartTypeStyle('Ф', all).accentHex;
  assert.notEqual(a, b);
});

test('цвет не зависит от состава активных типов', () => {
  const alone = getPartTypeStyle('Т', ['Т']).accentHex;
  const withOther = getPartTypeStyle('Т', ['Ф', 'Т']).accentHex;
  const reordered = getPartTypeStyle('Т', ['Т-Ф', 'Т', 'Ф']).accentHex;
  assert.equal(alone, withOther);
  assert.equal(alone, reordered);
});

test('два типа на общем ребре дают две полосы', () => {
  const lanes = lanesOf(['Т-Ф', 'Т-Ф-Сл-К']);
  assert.equal(lanes.length, 2);
  assert.equal(lanes[0]!.overflow, false);
  assert.equal(lanes[1]!.overflow, false);
  const colors = lanes.map((lane) => getPartTypeStyle(lane.typeId, ['Т-Ф', 'Т-Ф-Сл-К']).accentHex);
  assert.notEqual(colors[0], colors[1]);
});

test('сверх шести типов — одна полоса «и ещё N»', () => {
  const lanes = lanesOf(['a', 'b', 'c', 'd', 'e', 'f', 'g', 'h']);
  assert.equal(lanes.length, 7);
  assert.equal(lanes[6]!.overflow, true);
  assert.equal(lanes[6]!.rest, 2);
});
