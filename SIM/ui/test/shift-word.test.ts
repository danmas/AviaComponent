/**
 * Склонение срока и полоса склада при нуле.
 */
import assert from 'node:assert/strict';
import test from 'node:test';

import { shiftWord } from '../src/lib/shift-word.ts';

test('срок склоняется по-русски', () => {
  assert.equal(shiftWord(1), '1 смена');
  assert.equal(shiftWord(2), '2 смены');
  assert.equal(shiftWord(3), '3 смены');
  assert.equal(shiftWord(4), '4 смены');
  assert.equal(shiftWord(5), '5 смен');
  assert.equal(shiftWord(10), '10 смен');
  assert.equal(shiftWord(11), '11 смен');
  assert.equal(shiftWord(12), '12 смен');
  assert.equal(shiftWord(13), '13 смен');
  assert.equal(shiftWord(14), '14 смен');
  assert.equal(shiftWord(21), '21 смена');
  assert.equal(shiftWord(22), '22 смены');
  assert.equal(shiftWord(25), '25 смен');
  assert.equal(shiftWord(101), '101 смена');
  assert.equal(shiftWord(111), '111 смен');
});
