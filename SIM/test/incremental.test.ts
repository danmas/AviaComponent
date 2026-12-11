/**
 * Инкрементальный счёт даёт то же состояние, что replay.
 */
import assert from 'node:assert/strict';
import test from 'node:test';

import { applyCommand, collectPayments, chargeOverhead, openGame, replay } from '../run/game.ts';
import { buildFinance } from '../run/finance.ts';
import type { GameCommand } from '../run/game.ts';

test('инкрементальный счёт совпадает с replay по деньгам и заказам', () => {
  const commands: GameCommand[] = [
    { type: 'take', offerId: 'offer-1', term: 'short', at: 0 },
    { type: 'launch', orderId: 'offer-1', at: 0 },
    { type: 'take', offerId: 'offer-2', term: 'short', at: 720 },
  ];

  const fromReplay = replay(commands, { seed: 42, horizonShifts: 4 });

  let incremental = openGame({ seed: 42, horizonShifts: 4 });
  for (const command of commands) {
    incremental = collectPayments(incremental, command.at);
    incremental = chargeOverhead(incremental, Math.floor(command.at / 720));
    incremental = applyCommand(incremental, command);
  }

  assert.equal(incremental.account.balance, fromReplay.account.balance);
  assert.equal(incremental.orders.length, fromReplay.orders.length);
  assert.equal(incremental.account.lines.length, fromReplay.account.lines.length);

  const finInc = buildFinance(incremental.account);
  const finRep = buildFinance(fromReplay.account);
  assert.equal(finInc.summary.income, finRep.summary.income);
  assert.equal(finInc.summary.expense, finRep.summary.expense);
});
