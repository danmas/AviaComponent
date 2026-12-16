/**
 * Накладные по уровням меняются с минуты сохранения.
 * Уже списанная смена остаётся со старой суммой.
 */
import assert from 'node:assert/strict';
import test from 'node:test';

import { createSessionStore } from '../api/sessions.ts';
import { chargeOverhead, openGame, replay, setOverhead } from '../run/game.ts';

test('уже списанная смена не пересчитывается', () => {
  let state = openGame({ seed: 1, progression: true, opening: 100_000 });
  state = chargeOverhead(state, 1);
  const before = state.account.lines.filter((line) => line.reason === 'overhead');
  assert.equal(before.length, 1);
  assert.equal(before[0]!.amount, -500);

  state = setOverhead(state, [100, 100, 100, 100, 100], 800);
  state = chargeOverhead(state, 2);
  const after = state.account.lines.filter((line) => line.reason === 'overhead');
  assert.deepEqual(after.map((line) => line.amount), [-500, -100]);
});

test('прогон с командой даёт ту же вторую смену', () => {
  const options = { seed: 1, progression: true, opening: 100_000 };
  const replayed = replay(
    [{ type: 'set-overhead', at: 800, costs: [100, 100, 100, 100, 100] }],
    options,
  );
  const charged = chargeOverhead(replayed, 2);
  const amounts = charged.account.lines.filter((line) => line.reason === 'overhead').map((line) => line.amount);
  assert.deepEqual(amounts, [-500, -100]);
});

test('сохранение через API пишет ставки текущей партии', async () => {
  const store = createSessionStore();
  const session = store.create({
    seed: 1,
    level: 'clean',
    overlay: 'none',
    progressionMode: true,
    market: false,
    openingBalance: 100_000,
  });
  const saved = store.setOverhead(session.id, [2000, 3000, 4000, 5000, 6000]);
  assert.deepEqual(saved.costs, [2000, 3000, 4000, 5000, 6000]);
  assert.equal(store.overhead(session.id).costs[0], 2000);
});
