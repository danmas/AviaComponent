/**
 * Язык экрана: вес покрытия, несложимые единицы, различение null и нуля.
 * Спека sim-ui, требования «Несложимые единицы не складываются»,
 * «Нет данных отличается от нуля», «Число несёт свой вес достоверности».
 */
import assert from 'node:assert/strict';
import test from 'node:test';

import { groupByUnit, hasQueue, unitLabel } from '../src/lib/units.ts';
import { NO_VALUE_MARK, joinedOrMark, numberOrMark } from '../src/lib/absence.ts';
import { coverageWeight } from '../src/lib/coverage.ts';
import { valueText } from '../src/lib/metrics.ts';

test('вес покрытия один и на границах не перескакивает', () => {
  assert.equal(coverageWeight(1), 'full');
  assert.equal(coverageWeight(0.9), 'full', '0.9 уже полный вес');
  assert.equal(coverageWeight(0.89), 'plain');
  assert.equal(coverageWeight(0.6), 'plain', '0.6 уже обычный');
  assert.equal(coverageWeight(0.59), 'faded');
  assert.equal(coverageWeight(0.3), 'faded', '0.3 уже пунктир');
  assert.equal(coverageWeight(0.29), 'outline');
  assert.equal(coverageWeight(0), 'outline');
});

test('4 станко-часа и 2 суток дают две строки, суммы нет', () => {
  const groups = groupByUnit([
    { areaId: 'a1', areaName: 'Токарная', queue: { kind: 'machine-hour', amount: 4 } },
    { areaId: 'a2', areaName: 'Печь', queue: { kind: 'charge-day', amount: 2 } },
  ]);

  assert.equal(groups.length, 2, 'две единицы — две строки');
  const [machine, charge] = groups;
  assert.ok(machine !== undefined && charge !== undefined);
  assert.equal(machine.kind, 'machine-hour');
  assert.equal(charge.kind, 'charge-day');

  const all = groups.map((group) => group.text).join(' ');
  assert.ok(!/\b6\b/.test(all), 'шестёрки быть не может: станко-часы с сутками не складываются');
  assert.ok(machine.text.includes('4 станко-ч'), machine.text);
  assert.ok(charge.text.includes('2 сутки садки'), charge.text);
});

test('внутри одной единицы участки идут списком, без сложения на клиенте', () => {
  const groups = groupByUnit([
    { areaId: 'a1', areaName: 'Токарная', queue: { kind: 'machine-hour', amount: 7 } },
    { areaId: 'a2', areaName: 'Фрезерная', queue: { kind: 'machine-hour', amount: 3 } },
  ]);

  assert.equal(groups.length, 1, 'одна единица — одна группа');
  const [machine] = groups;
  assert.ok(machine !== undefined);
  assert.equal(machine.entries.length, 2, 'оба участка внутри');
  assert.ok(machine.text.includes('Токарная 7'), machine.text);
  assert.ok(machine.text.includes('Фрезерная 3'), machine.text);
  assert.ok(!machine.text.includes('10'), 'сумма 7+3 не появляется');
});

test('пустая очередь — не ноль, а отсутствие строк', () => {
  const groups = groupByUnit([
    { areaId: 'a1', areaName: 'Токарная', queue: { kind: 'machine-hour', amount: 0 } },
    { areaId: 'a2', areaName: 'Печь', queue: { kind: 'charge-day', amount: 0 } },
  ]);

  assert.equal(groups.length, 0, 'нулевые очереди не дают строк');
  assert.equal(hasQueue(groups), false);
});

test('null даёт прочерк с подписью, ноль даёт ноль', () => {
  const missing = numberOrMark(null);
  assert.equal(missing.text, NO_VALUE_MARK);
  assert.equal(missing.note, 'не заполнено');
  assert.equal(missing.missing, true);

  const zero = numberOrMark(0);
  assert.equal(zero.text, '0', 'ноль печатается нулём');
  assert.equal(zero.note, '');
  assert.equal(zero.missing, false, 'ноль не считается отсутствием данных');
});

test('null-поле не превращается в ноль на экране показателя', () => {
  const withNull = valueText('portfolio', { openCount: 5, remainderNormHours: null, ordersWithoutNorm: 1 });
  assert.ok(!withNull.includes('остаток 0 н/ч'), `null не должен стать нулём: ${withNull}`);
  assert.ok(withNull.includes('остаток — н/ч'), withNull);
  assert.ok(withNull.includes('не заполнено'), withNull);

  const withZero = valueText('portfolio', { openCount: 5, remainderNormHours: 0, ordersWithoutNorm: 1 });
  assert.ok(withZero.includes('остаток 0 н/ч'), withZero);
  assert.ok(!withZero.includes('не заполнено'), 'ноль не помечается как незаполненное');
});

test('пустой объект показателя даёт прочерк, а не пустую строку', () => {
  assert.equal(
    valueText('portfolio', {}),
    joinedOrMark([
      { label: 'открыто', value: null },
      { label: 'остаток', value: null, unit: 'н/ч' },
      { label: 'без нормы', value: null },
    ]),
  );
  assert.ok(valueText('portfolio', {}).includes(NO_VALUE_MARK));
  assert.equal(valueText('нет-такого', {}), NO_VALUE_MARK);
});

test('неизвестная единица показывается как есть, не подменяется штуками', () => {
  assert.equal(unitLabel('machine-hour'), 'станко-ч');
  assert.equal(unitLabel('charge-day'), 'сутки садки');
  assert.equal(unitLabel('barrel'), 'barrel', 'неизвестная единица не выдаётся за известную');
});
