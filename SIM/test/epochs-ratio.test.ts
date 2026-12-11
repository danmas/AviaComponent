/**
 * Инвариант: shiftCost / orderPriceMultiplier не превышает уровень 1.
 */
import assert from 'node:assert/strict';
import test from 'node:test';

import { EPOCHS } from '../contract/progression.ts';

const LEVEL1_RATIO = EPOCHS[0]!.shiftCost / EPOCHS[0]!.orderPriceMultiplier;

test('отношение накладных к множителю не превышает уровень 1', () => {
  for (let i = 1; i < EPOCHS.length; i++) {
    const ratio = EPOCHS[i]!.shiftCost / EPOCHS[i]!.orderPriceMultiplier;
    assert.ok(
      ratio <= LEVEL1_RATIO + 0.01,
      `уровень ${i + 1}: ${ratio} > ${LEVEL1_RATIO}`,
    );
  }
});
