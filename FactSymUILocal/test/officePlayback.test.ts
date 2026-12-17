/**
 * Замер: состояние кабинета на минуту записи.
 *
 * Проверяет на настоящей фикстуре, что кабинет следует за минутой: заказы
 * появляются, берутся в работу, деньги меняются.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

import { buildOfficeTimeline, officeAtMinute } from '../src/engine/officePlayback.ts';
import type { LoadedDataset } from '../src/types/sim.ts';

const FIXTURE = new URL(
  '../../SIM/test/fixtures/long-game/film-player.json',
  import.meta.url,
);

function load(): LoadedDataset {
  const film = JSON.parse(readFileSync(FIXTURE, 'utf8')) as {
    events?: unknown;
    orders?: unknown;
    frames?: unknown;
    areas?: unknown;
    resources?: unknown;
    machineTypes?: unknown;
    partTypes?: unknown;
    prices?: unknown;
    commands?: unknown;
    meta?: { horizonShifts?: number; shiftMinutes?: number };
    finance?: unknown;
  };
  return {
    sourceKind: 'bundled-film',
    label: 'FILM-PLAYER',
    areas: (film.areas ?? []) as never,
    resources: (film.resources ?? []) as never,
    machineTypes: (film.machineTypes ?? []) as never,
    partTypes: (film.partTypes ?? []) as never,
    prices: (film.prices ?? []) as never,
    orders: (film.orders ?? []) as never,
    commands: (film.commands ?? []) as never,
    events: (film.events ?? []) as never,
    traceFrames: (film.frames ?? []) as never,
    hasValidTraceFrames: true,
    shiftMinutes: film.meta?.shiftMinutes ?? 720,
    horizonShifts: film.meta?.horizonShifts ?? 62,
    outcome: null,
    finance: film.finance as never,
    meta: film.meta,
  } as unknown as LoadedDataset;
}

const dataset = load();
const timeline = buildOfficeTimeline(dataset);

test('горизонт и смена берутся из записи, а не из умолчания', () => {
  // Кабинет писал «Смена 1 / 12» при записи на 62 смены: горизонт брался не оттуда.
  assert.equal(timeline.horizonShifts, 62, 'горизонт не из записи');
  const at40 = officeAtMinute(timeline, 40 * 720);
  assert.equal(at40.shift, 40, 'смена не следует за минутой');
});

test('заказ не виден до своей минуты и виден после', () => {
  const first = timeline.orders[0];
  assert.ok(first !== undefined, 'в записи нет заказов');
  const before = officeAtMinute(timeline, first.order.registeredAt - 1);
  const at = officeAtMinute(timeline, first.order.registeredAt);
  assert.ok(
    !before.orders.some((order) => order.id === first.order.id),
    'заказ виден до своей минуты',
  );
  assert.ok(
    at.orders.some((order) => order.id === first.order.id),
    'заказ не виден на своей минуте',
  );
});

test('заказ помечен взятым после решения о взятии', () => {
  // Заказ появляется и берётся на одной минуте (замер: take-order и
  // order-registered оба на минуте 0), поэтому сравнивать надо не «до и после
  // решения», а заказ с решением и заказ без него.
  const taken = timeline.orders.find((entry) => entry.takenAt !== null);
  const notTaken = timeline.orders.find((entry) => entry.takenAt === null);
  assert.ok(taken !== undefined, 'в записи нет взятых заказов');

  const at = officeAtMinute(timeline, taken.takenAt!);
  const takenOrder = at.orders.find((order) => order.id === taken.order.id);
  assert.equal(takenOrder?.taken, true, 'заказ не взят после решения');
  assert.equal(takenOrder?.takenAt, taken.takenAt, 'минута взятия не совпала с решением');

  // Заказ без решения о взятии обязан остаться невзятым: иначе признак
  // «взят» ставится всем подряд и ничего не значит.
  if (notTaken !== undefined) {
    const state = officeAtMinute(timeline, notTaken.order.registeredAt);
    const order = state.orders.find((item) => item.id === notTaken.order.id);
    assert.equal(order?.taken, false, 'невзятый заказ помечен взятым');
  }
});

test('счёт на минуту равен балансу ленты', () => {
  // Баланс обязан быть тем же числом, что в записи. Пересчёт из причин
  // разошёлся бы с деньгами на том же экране.
  const ledger = (dataset.finance as unknown as { ledger: { at: number; balance: number }[] }).ledger;
  for (const minute of [0, 720, 28800, 40000]) {
    const state = officeAtMinute(timeline, minute);
    let expected: number | null = null;
    for (const line of ledger) {
      if (line.at <= minute) expected = line.balance;
      else break;
    }
    assert.equal(state.money.balance, expected, `счёт на минуте ${minute} не равен ленте`);
  }
});

test('счёт меняется при перемотке', () => {
  const start = officeAtMinute(timeline, 0);
  const end = officeAtMinute(timeline, 40 * 720);
  assert.notEqual(start.money.balance, end.money.balance, 'счёт не меняется при перемотке');
});

test('приход и расход равны суммам ленты', () => {
  const ledger = (dataset.finance as unknown as { ledger: { at: number; amount: number }[] }).ledger;
  const minute = 28800;
  const state = officeAtMinute(timeline, minute);
  let income = 0;
  let expense = 0;
  for (const line of ledger) {
    if (line.at > minute) break;
    if (line.amount >= 0) income += line.amount;
    else expense += -line.amount;
  }
  assert.equal(state.money.income, income, 'приход не равен сумме оплат');
  assert.equal(state.money.expense, expense, 'расход не равен сумме списаний');
});

test('журнал показывает решения с суммой', () => {
  const state = officeAtMinute(timeline, 720);
  assert.ok(state.journal.length > 0, 'журнал пуст');
  const withAmount = state.journal.filter((line) => line.amount !== null);
  assert.ok(withAmount.length > 0, 'ни у одного решения нет суммы из ленты');
  for (const line of state.journal) {
    assert.ok(line.at <= 720, 'в журнале решение позже минуты');
  }
});

test('решения не появляются раньше своей минуты', () => {
  const first = timeline.decisions[0];
  assert.ok(first !== undefined, 'в записи нет решений');
  const before = officeAtMinute(timeline, first.at - 1);
  assert.equal(before.journal.length, 0, 'журнал показывает решения до их минуты');
});

test('запись без ленты даёт прочерк, а не ноль', () => {
  // Ноль означал бы «денег нет». Отсутствие данных — другая величина.
  const bare = { ...dataset, finance: null } as unknown as LoadedDataset;
  const bareTimeline = buildOfficeTimeline(bare);
  const state = officeAtMinute(bareTimeline, 720, null);
  assert.equal(state.hasFinance, false, 'запись без ленты считает, что лента есть');
  assert.equal(state.money.balance, null, 'отсутствие ленты подменено нулём');
});

test('лента показана новыми сверху и не позже минуты', () => {
  const state = officeAtMinute(timeline, 720);
  assert.ok(state.ledger.length > 0, 'лента пуста');
  for (const line of state.ledger) {
    assert.ok(line.at <= 720, 'в ленте строка позже минуты');
  }
  for (let index = 1; index < state.ledger.length; index += 1) {
    assert.ok(
      state.ledger[index - 1]!.at >= state.ledger[index]!.at,
      'лента не упорядочена новыми сверху',
    );
  }
});
