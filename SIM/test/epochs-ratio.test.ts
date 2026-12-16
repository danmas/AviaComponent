/**
 * Потолок: shiftCost / orderPriceMultiplier не выше 1 500.
 * Плоский срез делает верхние уровни дороже первого относительно множителя,
 * поэтому сравнение идёт с потолком, а не со ставкой первого уровня.
 */
import assert from 'node:assert/strict';
import test from 'node:test';

import { EPOCHS } from '../contract/progression.ts';

const CAP = 1_500;

test('отношение накладных к множителю не выше 1500', () => {
  for (let i = 0; i < EPOCHS.length; i++) {
    const epoch = EPOCHS[i]!;
    const ratio = epoch.shiftCost / epoch.orderPriceMultiplier;
    assert.ok(ratio <= CAP + 0.01, `уровень ${i + 1}: ${ratio} > ${CAP}`);
  }
});