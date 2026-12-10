/**
 * Финансовая лента: сборка из account.lines, остаток накопительно,
 * версия фильма 2 и совместимость с версией 1.
 */
import assert from 'node:assert/strict';
import test from 'node:test';

import { openAccount, receive, spend } from '../system/account.ts';
import { buildFinance, SUPPORTED_FILM_VERSIONS } from '../run/finance.ts';
import { FILM_VERSION, buildFilm, filmProblems, type Film } from '../run/film.ts';
import { officeAt, outcomeSnapshot, replay, settle, traceAt } from '../run/game.ts';

test('balance каждой записи — накопительная сумма от opening', () => {
  let account = openAccount(1000);
  account = receive(account, 500, 10, 'pay-1');
  account = spend(account, 200, 'material', 20, 'mat-1');
  account = spend(account, 100, 'overhead', 30, 'oh-1');

  const finance = buildFinance(account);
  assert.equal(finance.ledger[0]!.balance, 1500);
  assert.equal(finance.ledger[1]!.balance, 1300);
  assert.equal(finance.ledger[2]!.balance, 1200);
  assert.equal(finance.ledger.at(-1)!.balance, account.balance);
});

test('лента совпадает с моделью по суммам, причинам и порядку (без привязки к длине)', () => {
  let account = openAccount(500);
  account = receive(account, 300, 5, 'p');
  account = spend(account, 50, 'penalty', 15, 'pen');

  const finance = buildFinance(account);
  const lines = account.lines;
  for (let i = 0; i < lines.length; i++) {
    assert.equal(finance.ledger[i]!.amount, lines[i]!.amount);
    assert.equal(finance.ledger[i]!.reason, lines[i]!.reason);
    assert.equal(finance.ledger[i]!.ref, lines[i]!.ref);
  }
});

test('сводка: income, expense, byReason, сходимость остатка', () => {
  let account = openAccount(1000);
  account = receive(account, 400, 1, 'in');
  account = spend(account, 150, 'purchase', 2, 'buy');
  account = spend(account, 50, 'upgrade', 3, 'up');

  const { summary } = buildFinance(account);
  assert.equal(summary.opening, 1000);
  assert.equal(summary.income, 400);
  assert.equal(summary.expense, 200);
  assert.equal(summary.byReason.payment, 400);
  assert.equal(summary.byReason.purchase, 150);
  assert.equal(summary.byReason.upgrade, 50);
  assert.equal(summary.opening + summary.income - summary.expense, account.balance);
});

test('фильм версии 2 несёт finance', () => {
  const commands = [
    { type: 'take' as const, offerId: 'offer-1', term: 'short' as const, at: 0 },
    { type: 'launch' as const, orderId: 'offer-1', at: 0 },
  ];
  const state = replay(commands, { seed: 7, horizonShifts: 3 });
  const film = buildFilm({
    state,
    level: 'clean',
    overlay: 'none',
    commands,
    apiVersion: 'v1',
    outcome: outcomeSnapshot(settle(state)),
  });
  assert.equal(film.filmVersion, 2);
  assert.equal(FILM_VERSION, 2);
  assert.ok(film.finance);
  assert.equal(film.finance.ledger.at(-1)?.balance, state.account.balance);
});

test('фильм версии 1 без finance проходит filmProblems', () => {
  const commands = [
    { type: 'take' as const, offerId: 'offer-1', term: 'short' as const, at: 0 },
  ];
  const state = replay(commands, { seed: 1, horizonShifts: 2 });
  const film = buildFilm({
    state,
    level: 'clean',
    overlay: 'none',
    commands,
    apiVersion: 'v1',
    outcome: outcomeSnapshot(settle(state)),
  });
  const v1: Film = { ...film, filmVersion: 1 };
  delete (v1 as { finance?: unknown }).finance;
  const problems = filmProblems(v1);
  assert.equal(problems.length, 0);
});

test('фильм версии 3 отвергается с перечислением поддерживаемых', () => {
  const commands = [
    { type: 'take' as const, offerId: 'offer-1', term: 'short' as const, at: 0 },
  ];
  const state = replay(commands, { seed: 1, horizonShifts: 2 });
  const film = buildFilm({
    state,
    level: 'clean',
    overlay: 'none',
    commands,
    apiVersion: 'v1',
    outcome: outcomeSnapshot(settle(state)),
  });
  const v3: Film = { ...film, filmVersion: 3 };
  const problems = filmProblems(v3);
  assert.ok(problems.length > 0);
  assert.match(problems[0]!, /не поддерживается/);
  for (const v of SUPPORTED_FILM_VERSIONS) {
    assert.match(problems[0]!, new RegExp(String(v)));
  }
});

test('LedgerLine не содержит поля balance (остаток только у счёта)', () => {
  const account = openAccount(100);
  // Счёт имеет balance — это нормально. Строка ленты — нет.
  assert.equal(typeof account.balance, 'number');
  for (const line of account.lines) {
    assert.equal('balance' in line, false);
  }
});

test('след на смене видит накладные по времени и совпадает с кассой кабинета', () => {
  // Регресс: `gameTrace` строил след из состояния `replay`, а накладные
  // начисляет `officeAt` уже после. Лента показывала остаток 9 128 при
  // кассе 7 628 и ни одной записи о накладных за пройденные смены.
  const commands = [
    { type: 'take' as const, offerId: 'offer-1', term: 'mid' as const, at: 0 },
    { type: 'launch' as const, orderId: 'offer-1', at: 0 },
  ];
  const state = replay(commands, { seed: 42, horizonShifts: 12, progression: true });
  const shift = 2;
  const until = shift * 720;

  const office = officeAt(commands, {
    seed: 42,
    horizonShifts: 12,
    progression: true,
    shift,
    minute: until,
  });
  const trace = traceAt(state, shift, 'clean', 'incoming');
  const ledger = trace.finance.ledger;
  const last = ledger.length === 0 ? trace.finance.summary.opening : ledger.at(-1)!.balance;

  assert.equal(last, office.money.balance, 'остаток в следе и кассе кабинета расходится');
  assert.ok(
    ledger.some((line) => line.reason === 'overhead'),
    'в ленте нет накладных за пройденные смены',
  );
  // Balance каждой записи — накопительная сумма от opening.
  let running = trace.finance.summary.opening;
  for (const line of ledger) {
    running += line.amount;
    assert.equal(line.balance, running);
  }
});
