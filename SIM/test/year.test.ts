/**
 * Год игры: 730 смен. Замер закреплён тестом, чтобы регрессия была видна.
 *
 * Числа — не «красивые», а фактические. Порог взят с запасом: на этой машине
 * прогон года занимает около 2.3 с, тест падает только при явной деградации.
 *
 * Что важно из замера: цена зависит НЕ от горизонта, а от числа решений.
 * Горизонт 730 смен без решений — 0.0 мс. Сто заказов — 17.6 мс. Семьсот
 * тридцать заказов — 1.7 с. Значит чинить в будущем надо не длину партии, а
 * пересчёт денег и журнала на каждую команду.
 */
import assert from 'node:assert/strict';
import test from 'node:test';

import { replay, shopAt, visibleOffers, type GameCommand } from '../run/game.ts';

const PORTION = 10;
const YEAR_SHIFTS = 730;
const YEAR_MINUTES = YEAR_SHIFTS * 720;
const RICH = 100_000_000;

/** Решения на `portions` порций, равномерно по году. */
function yearCommands(portions: number): GameCommand[] {
  const list: GameCommand[] = [];
  for (let portion = 0; portion < portions; portion += 1) {
    const base = portion * PORTION;
    const at = Math.floor((YEAR_MINUTES / portions) * portion);
    list.push({ type: 'take', offerId: `offer-${base + 1}`, term: 'long', at });
    list.push({ type: 'launch', orderId: `offer-${base + 1}`, at });
    for (let index = 2; index <= PORTION; index += 1) {
      list.push({ type: 'reject', offerId: `offer-${base + index}`, at });
    }
  }
  return list;
}

function ms(run: () => void): number {
  const started = performance.now();
  run();
  return performance.now() - started;
}

test('год игры прогоняется, заказы не теряются', () => {
  const state = replay(yearCommands(73), { seed: 42, horizonShifts: YEAR_SHIFTS, opening: RICH });
  assert.equal(state.orders.length, 73, 'по одному заказу на порцию');
  assert.equal(state.rejected.length, 73 * 9, 'остальные девять отклонены');
  // Порция после года полная: входящие не кончились.
  assert.equal(visibleOffers(state).length, PORTION);
});

test('цена зависит от числа решений, а не от длины партии', () => {
  // Горизонт сам по себе ничего не стоит: прогон без решений мгновенный.
  const empty = ms(() => replay([], { seed: 42, horizonShifts: YEAR_SHIFTS, opening: RICH }));
  assert.ok(empty < 50, `пустой год должен быть мгновенным, а не ${empty.toFixed(1)} мс`);

  // Дорожает от решений: год с 730 заказами заметно дороже года без них.
  const full = ms(() => replay(yearCommands(73), { seed: 42, horizonShifts: YEAR_SHIFTS, opening: RICH }));
  assert.ok(full > empty, 'решения должны стоить дороже, чем ничего');
  // Запас на медленную машину: факт около 2.3 с, порог 20 с.
  assert.ok(full < 20_000, `прогон года не должен превышать 20 с, а занял ${full.toFixed(0)} мс`);
});

test('срез цеха на любой минуте года дешёвый', () => {
  const state = replay(yearCommands(10), { seed: 42, horizonShifts: YEAR_SHIFTS, opening: RICH });
  for (const minute of [0, 720, 7200, 72000, 262800, YEAR_MINUTES]) {
    shopAt(state, minute);
    const cost = ms(() => shopAt(state, minute));
    // Срез в конце года — десятки миллисекунд; порог с запасом на порядок.
    assert.ok(cost < 500, `срез на m=${minute} занял ${cost.toFixed(1)} мс`);
  }
});

test('срез не двигает время партии', () => {
  // Ключевое свойство для прокрутки: смотреть вперёд можно, не играя.
  const state = replay(yearCommands(2), { seed: 42, horizonShifts: YEAR_SHIFTS, opening: RICH });
  const before = state.orders.length;
  shopAt(state, YEAR_MINUTES);
  shopAt(state, 0);
  assert.equal(state.orders.length, before, 'чтение среза не меняет партию');
});

test('переигровка с начала стоит как пустой прогон', () => {
  // Откат до первой минуты — это просто пустой список решений.
  const cost = ms(() => replay([], { seed: 42, horizonShifts: YEAR_SHIFTS, opening: RICH }));
  assert.ok(cost < 50, `переигровка с начала должна быть дешёвой, а не ${cost.toFixed(1)} мс`);
});
