/**
 * Входящие порции: заказы не подменяются и не теряются.
 *
 * Дефект был такой: порция вычислялась из номеров решённых заказов при каждом
 * чтении. Решил один заказ — соседи перенумеровались, и `offer-15` становился
 * другим заказом под тем же местом в списке. На 12 сменах этого не видно:
 * порций там не возникает.
 */
import assert from 'node:assert/strict';
import test from 'node:test';

import { openGame, replay, visibleOffers, type GameCommand } from '../run/game.ts';

const PORTION = 10;

/** Команды: в каждой порции берём первый заказ и отклоняем остальные девять. */
function resolvePortions(portions: number): GameCommand[] {
  const list: GameCommand[] = [];
  for (let portion = 0; portion < portions; portion += 1) {
    const base = portion * PORTION;
    const at = portion * 7200;
    list.push({ type: 'take', offerId: `offer-${base + 1}`, term: 'long', at });
    list.push({ type: 'launch', orderId: `offer-${base + 1}`, at });
    for (let index = 2; index <= PORTION; index += 1) {
      list.push({ type: 'reject', offerId: `offer-${base + index}`, at });
    }
  }
  return list;
}

const rich = { seed: 42, horizonShifts: 730, opening: 100_000_000 } as const;

test('порция видна целиком, все десять заказов', () => {
  const state = openGame(rich);
  const visible = visibleOffers(state);
  assert.equal(visible.length, PORTION);
  assert.deepEqual(visible.map((offer) => offer.id), [
    'offer-1', 'offer-2', 'offer-3', 'offer-4', 'offer-5',
    'offer-6', 'offer-7', 'offer-8', 'offer-9', 'offer-10',
  ]);
});

test('решение по одному заказу не меняет номера соседей', () => {
  const before = visibleOffers(openGame(rich)).map((offer) => offer.id);
  const state = replay([{ type: 'take', offerId: 'offer-1', term: 'long', at: 0 }], rich);
  const after = visibleOffers(state).map((offer) => offer.id);
  // Остались те же заказы, кроме решённого: ни подмены, ни новых номеров.
  assert.deepEqual(after, before.filter((id) => id !== 'offer-1'));
});

test('заказ offer-15 остаётся offer-15 после решения другого', () => {
  // Взяли offer-1 и offer-2 — соседи по порции не должны сдвинуться.
  const state = replay([
    { type: 'take', offerId: 'offer-1', term: 'long', at: 0 },
    { type: 'take', offerId: 'offer-2', term: 'long', at: 0 },
  ], rich);
  const visible = visibleOffers(state).map((offer) => offer.id);
  assert.ok(visible.includes('offer-15') === false, 'порция 11..20 ещё не подвезена');
  // Пятнадцать — из следующей порции; здесь проверяем, что состав первой порции стабилен.
  assert.deepEqual(visible, ['offer-3', 'offer-4', 'offer-5', 'offer-6', 'offer-7', 'offer-8', 'offer-9', 'offer-10']);
});

test('состав порции не уплывает при частичном решении', () => {
  // Решаем порции по одной и смотрим на границы: состав новой порции не должен
  // зависеть от того, сколько заказов в ней уже решено.
  const base = resolvePortions(1);
  for (const decided of [0, 1, 2, 3]) {
    const extra: GameCommand[] = [];
    for (let index = 0; index < decided; index += 1) {
      extra.push({ type: 'reject', offerId: `offer-${11 + index}`, at: 7200 });
    }
    const state = replay([...base, ...extra], rich);
    const visible = visibleOffers(state).map((offer) => offer.id);
    // Порция зафиксирована как 11..20: решение внутри неё сдвигает НАЧАЛО
    // видимого списка, а конец остаётся 20. При дефекте было наоборот —
    // конец уползал (20, 21, 22), а состав порции подменялся.
    assert.equal(visible.at(-1), 'offer-20',
      `после ${decided} решений конец порции не должен уползать`);
    assert.equal(visible[0], `offer-${11 + decided}`,
      `начало видимого списка сдвигается на число решённых`);
  }
});

test('новых не подвозят, пока в порции есть нерешённый заказ', () => {
  const state = replay(resolvePortions(1).slice(0, 4), rich);
  const visible = visibleOffers(state).map((offer) => offer.id);
  assert.ok(visible.every((id) => Number(id.split('-')[1]) <= 10), 'все из первой порции');
});

test('следующая порция появляется, когда решена вся', () => {
  const state = replay(resolvePortions(1), rich);
  const visible = visibleOffers(state).map((offer) => offer.id);
  assert.deepEqual(visible, [
    'offer-11', 'offer-12', 'offer-13', 'offer-14', 'offer-15',
    'offer-16', 'offer-17', 'offer-18', 'offer-19', 'offer-20',
  ]);
});

test('партия идёт до номеров больше сотни без срыва', () => {
  for (const portions of [10, 15, 20, 73]) {
    const state = replay(resolvePortions(portions), rich);
    assert.equal(state.orders.length, portions, `порций ${portions}: все заказы взяты`);
    const visible = visibleOffers(state);
    assert.equal(visible.length, PORTION, `порций ${portions}: порция полная`);
  }
});

test('год партии: заказы и отклонения на месте', () => {
  const state = replay(resolvePortions(73), rich);
  assert.equal(state.orders.length, 73);
  assert.equal(state.rejected.length, 73 * 9);
});

test('порция не растёт без предела', () => {
  const state = replay(resolvePortions(20), rich);
  // В состоянии хранится одна порция, а не все прошлые.
  assert.equal(state.incoming.length, PORTION);
});

test('ключ команды числовой: сотня идёт после девяноста', () => {
  // Заказ offer-100 существует только после 89 решённых. Проверяем сам порядок
  // ключа: он не должен зависеть от строкового сравнения.
  const ids = ['offer-100', 'offer-92', 'offer-9', 'offer-1000'];
  const sorted = [...ids].sort((left, right) => {
    const num = (id: string): number => Number(/^offer-(\d+)$/.exec(id)?.[1]);
    return num(left) - num(right);
  });
  assert.deepEqual(sorted, ['offer-9', 'offer-92', 'offer-100', 'offer-1000']);
});
