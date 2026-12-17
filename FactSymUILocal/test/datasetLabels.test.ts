/**
 * Подписи записей не должны врать о том, что играет.
 *
 * Замер: на кнопке стояло «FILM-PLAYER (игрок, 100 смен)» при 62 сменах в файле,
 * в подсказке — «100 смен, 267 заказов» при 62 и 116. Число, написанное руками,
 * устаревает молча: файл пересобрали, подпись осталась.
 *
 * Проверяются те самые функции, которые зовёт разметка.
 */

import test from 'node:test';
import assert from 'node:assert/strict';

import {
  playerButtonLabel,
  playerButtonTitle,
  type PlayerLabelParams,
} from '../src/engine/datasetLabels.ts';

const base = {
  activeDatasetKey: 'player',
  playerLoading: false,
  shiftCount: 62,
  orderCount: 116,
} as const satisfies PlayerLabelParams;

test('подпись считает смены из записи, а не пишет число', () => {
  // В записи 62 смены — подпись обязана сказать 62, а не 100.
  assert.equal(playerButtonLabel(base), 'FILM-PLAYER (игрок, 62 смен)');
});

test('подсказка считает и смены, и заказы', () => {
  assert.equal(playerButtonTitle(base), 'Партия, сыгранная игроком: 62 смен, 116 заказов');
});

test('другая запись даёт другую подпись', () => {
  // Та же кнопка на другой записи не должна показывать чужое число.
  const short = playerButtonLabel({ ...base, shiftCount: 12, orderCount: 10 });
  const long = playerButtonLabel({ ...base, shiftCount: 100, orderCount: 200 });
  assert.notEqual(short, long, 'подпись не зависит от записи');
  assert.ok(short.includes('12'), 'смены не попали в подпись');
  assert.ok(long.includes('100'));
});

test('когда запись не открыта, число не пишется', () => {
  // Ноль или чужое число здесь соврали бы: играет другая запись.
  const label = playerButtonLabel({ ...base, activeDatasetKey: 'trace', shiftCount: 0, orderCount: 0 });
  assert.ok(!/\d/.test(label), `в подписи число при неизвестной записи: ${label}`);
  const title = playerButtonTitle({ ...base, activeDatasetKey: 'trace', orderCount: 0 });
  assert.ok(!/\d/.test(title), `в подсказке число при неизвестной записи: ${title}`);
});

test('идёт загрузка — подпись без чисел', () => {
  const label = playerButtonLabel({ ...base, playerLoading: true });
  assert.ok(!/\d/.test(label), `во время загрузки показано число: ${label}`);
});

test('число в подписи равно числу смен записи', () => {
  for (const shifts of [1, 12, 62, 100]) {
    const label = playerButtonLabel({ ...base, shiftCount: shifts, orderCount: shifts * 2 });
    const found = label.match(/(\d+) смен/);
    assert.ok(found !== null, `в подписи нет смен: ${label}`);
    assert.equal(Number(found[1]), shifts, 'подпись разошлась с записью');
  }
});
