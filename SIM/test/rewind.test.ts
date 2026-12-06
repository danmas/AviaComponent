/**
 * Переигровка: правила отката и сценарии.
 *
 * Проверяется модель, без сервера: минута решения, деление решений, итог ветки.
 * Серверная часть (обрезка накопителей) проверяется в api-тестах.
 */
import assert from 'node:assert/strict';
import test from 'node:test';

import { PART_TYPES } from '../plant/stand.ts';
import type { GameCommand } from '../run/game.ts';
import {
  SCENARIO_LIMIT,
  horizonEnd,
  pastMinuteRefusal,
  planRewind,
  scenarioName,
  scenarioOutcomeMatches,
  splitAt,
  stateOf,
  withScenario,
  type Scenario,
} from '../run/rewind.ts';

const options = { seed: 42, horizonShifts: 730, partTypes: PART_TYPES };

/** Заказ на `at`, без запуска: дешевле и достаточно для правил. */
function take(offerId: string, at: number): GameCommand {
  return { type: 'take', offerId, term: 'long', at };
}

test('прошлое не переписывается: решение в прошедшей смене отклонено', () => {
  const refusal = pastMinuteRefusal(0, 3);
  assert.ok(refusal !== null, 'минута 0 при смене 3 — прошлое');
  assert.match(refusal!, /уже прошла/);
  assert.match(refusal!, /откатитесь назад/, 'причина говорит, что делать');
});

test('решение в текущей смене проходит', () => {
  // Смена 3 покрывает минуты 2160..2879.
  assert.equal(pastMinuteRefusal(2160, 3), null, 'начало смены допустимо');
  assert.equal(pastMinuteRefusal(2500, 3), null, 'середина смены допустима');
  assert.equal(pastMinuteRefusal(2879, 3), null, 'последняя минута смены допустима');
});

test('минута предыдущей смены уже прошлое', () => {
  assert.ok(pastMinuteRefusal(2159, 3) !== null);
});

test('на нулевой смене допустима любая неотрицательная минута', () => {
  assert.equal(pastMinuteRefusal(0, 0), null);
  assert.equal(pastMinuteRefusal(719, 0), null);
});

test('отрицательная и дробная минута отклоняются', () => {
  assert.ok(pastMinuteRefusal(-1, 0) !== null);
  assert.ok(pastMinuteRefusal(1.5, 0) !== null);
});

test('деление решений: минута отката входит в оставшееся', () => {
  const commands = [take('offer-1', 0), take('offer-2', 100), take('offer-3', 200)];
  const { kept, dropped } = splitAt(commands, 100);
  assert.deepEqual(kept.map((command) => command.at), [0, 100]);
  assert.deepEqual(dropped.map((command) => command.at), [200], 'строго правее');
});

test('откат до нуля оставляет только решения нулевой минуты', () => {
  const commands = [take('offer-1', 0), take('offer-2', 0), take('offer-3', 720)];
  const { kept, dropped } = splitAt(commands, 0);
  assert.equal(kept.length, 2, 'оба нулевые остались');
  assert.equal(dropped.length, 1);
});

test('план отката: смена считается из минуты', () => {
  const commands = [take('offer-1', 0), take('offer-2', 2000)];
  const plan = planRewind(commands, 1440, options);
  assert.equal(plan.shift, 2, '1440 / 720 = 2');
  assert.equal(plan.kept.length, 1);
  assert.equal(plan.dropped.length, 1);
});

test('план отката считает итог прожитой ветки, а не будущей', () => {
  const commands = [take('offer-1', 0), take('offer-2', 0), { type: 'launch', orderId: 'offer-1', at: 0 } as GameCommand];
  const plan = planRewind(commands, 0, options);
  // Итог — по всем решениям: сценарий описывает то, что было прожито.
  assert.equal(typeof plan.outcome.balance, 'number');
  assert.equal(plan.orders, 2, 'оба заказа в прожитой ветке');
  assert.equal(plan.dropped.length, 0, 'решений правее нуля нет');
});

test('откат за горизонт отклоняется', () => {
  assert.throws(() => planRewind([], horizonEnd(730) + 1, options), /за горизонтом/);
});

test('откат на конец горизонта допустим', () => {
  assert.doesNotThrow(() => planRewind([], horizonEnd(730), options));
});

test('имя сценария по умолчанию — по смене', () => {
  assert.equal(scenarioName(0), 'до отката, смена 0');
  assert.equal(scenarioName(1440), 'до отката, смена 2');
});

/** Сценарий-заготовка: содержимое для проверок вытеснения и переигровки. */
function scenario(id: string, kept: readonly GameCommand[], cutoff: number): Scenario {
  const state = stateOf(kept, options);
  return {
    id,
    name: `сценарий ${id}`,
    createdAt: '2026-12-06T00:00:00.000Z',
    cutoff,
    dropped: [],
    kept,
    outcome: { balance: state.account.balance, onTime: 0, missed: 0, penalties: 0 },
    orders: state.orders.length,
  };
}

test('сценарии вытесняются при переполнении', () => {
  let list: readonly Scenario[] = [];
  for (let index = 0; index < SCENARIO_LIMIT + 5; index += 1) {
    list = withScenario(list, scenario(`s${index}`, [], 0));
  }
  assert.equal(list.length, SCENARIO_LIMIT, 'список не растёт без предела');
  assert.equal(list[0]?.id, `s${SCENARIO_LIMIT + 4}`, 'свежий сверху');
  assert.equal(list.at(-1)?.id, 's5', 'самый старый вытеснен');
});

test('сценарий переигрывается и даёт тот же итог', () => {
  const kept = [take('offer-1', 0), { type: 'launch', orderId: 'offer-1', at: 0 } as GameCommand];
  const saved = scenario('a', kept, 100);
  assert.equal(scenarioOutcomeMatches(saved, options), true, 'итог сходится с прогоном');
});

test('сценарий с подменённым итогом не сходится', () => {
  const kept = [take('offer-1', 0)];
  const saved = scenario('a', kept, 100);
  const broken: Scenario = { ...saved, outcome: { ...saved.outcome, balance: 999_999 } };
  assert.equal(scenarioOutcomeMatches(broken, options), false);
});

test('состояние из решений детерминировано', () => {
  const commands = [take('offer-1', 0), { type: 'launch', orderId: 'offer-1', at: 0 } as GameCommand];
  const first = stateOf(commands, options);
  const second = stateOf(commands, options);
  assert.deepEqual(first.account, second.account);
  assert.equal(first.orders.length, second.orders.length);
});

test('откат не меняет seed: другой путь по тому же цеху', () => {
  const plan = planRewind([take('offer-1', 0)], 0, options);
  const state = stateOf(plan.kept, options);
  // Seed — часть партии, откат его не трогает.
  assert.equal(state.seed, options.seed);
});
