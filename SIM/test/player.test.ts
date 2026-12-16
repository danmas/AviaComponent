/**
 * Игрок: партия ведётся решениями, без HTTP, и повторяется через `replay`.
 */
import test from 'node:test';
import assert from 'node:assert/strict';

import { DEFAULT_POLICY, planStep, playGame, scoreOffer, type PlayerPolicy } from '../run/player.ts';
import { officeOf, openGame, replay } from '../run/game.ts';

const BASE = {
  seed: 42,
  market: true,
  opening: 45000,
  horizonShifts: 40,
  shifts: 40,
} as const;

test('игрок играет сорок смен и остаётся при деньгах', () => {
  const result = playGame({ ...BASE, policy: { reserve: 5000 } });
  assert.equal(result.shifts, 40);
  assert.ok(result.taken > 0, 'игрок не взял ни одного заказа');
  assert.ok(result.launched > 0, 'игрок ничего не запустил');
  assert.ok(
    result.balance > 0,
    `касса ушла в минус или в ноль: ${result.balance} ₽ при приходе ${result.income} и расходе ${result.expense}`,
  );
});

test('партия игрока воспроизводится через replay', () => {
  // Главное свойство: игрок не имеет своих правил. Любой его ход — команда,
  // поэтому обычная переигровка обязана дать то же состояние. Если это
  // разойдётся, значит игрок где-то обошёл модель.
  const result = playGame({ ...BASE, shifts: 20, policy: { reserve: 5000 } });
  const { state: _state, ...rest } = result;
  void rest;
  const replayed = replay(result.commands, {
    seed: BASE.seed,
    market: true,
    opening: BASE.opening,
    horizonShifts: BASE.horizonShifts,
  });
  const mine = officeOf(result.state, 20, false, 20 * 720);
  const theirs = officeOf(replayed, 20, false, 20 * 720);
  assert.equal(theirs.money.balance, mine.money.balance, 'касса после replay разошлась');
  assert.equal(theirs.money.income, mine.money.income, 'приход после replay разошёлся');
  assert.equal(theirs.money.expense, mine.money.expense, 'расход после replay разошёлся');
});

test('игрок быстрый: сорок смен считаются секундами, а не минутами', () => {
  // Смысл игры в процессе: через HTTP тот же горизонт шёл минутами, потому что
  // каждый ход переигрывал историю от нуля. Порог заведомо выше факта, чтобы
  // регрессия была видна, но медленная машина не валила прогон.
  const result = playGame({ ...BASE, shifts: 30, policy: { reserve: 5000 } });
  assert.ok(result.elapsedMs < 120000, `тридцать смен заняли ${result.elapsedMs} мс`);
});

test('игрок не берёт лот дороже кассы', () => {
  // Проверяется на кассе, при которой дорогих лотов заведомо больше нуля:
  // замер показал 5 таких лотов из 6 при кассе 100 ₽. Раньше здесь стоял
  // тест на настоящей партии — он не ловил поломку, потому что игрок и так
  // не брал дорогое из-за проверки выше, и подпорка была не нужна.
  const state = openGame({ seed: 42, market: true, opening: 100 });
  const office = officeOf(state, 0, false, 0);
  const expensive = office.offers.filter((offer) => offer.material > office.money.balance);
  assert.ok(expensive.length > 0, 'нет дорогих лотов — тест ничего не проверяет');

  const plan = planStep(state, office, { ...DEFAULT_POLICY, reserve: 0 }, { orders: 0 });
  for (const command of plan.commands) {
    if (command.type !== 'take') continue;
    const offer = office.offers.find((row) => row.id === command.offerId)!;
    assert.ok(
      offer.material <= office.money.balance,
      `взят лот ${offer.id} за ${offer.material} ₽ при кассе ${office.money.balance} ₽`,
    );
  }
});

test('игрок не берёт лот с закрытым запуском', () => {
  // Замер: у рынка заказов нет лотов с закрытым запуском — 0 из 6 на всех
  // проверенных seed и сменах. Поэтому проверяется не партия, а само правило:
  // подсовываем лот с заполненным blockedArea и смотрим, попадёт ли он в план.
  const state = openGame({ seed: 42, market: true, opening: 45000 });
  const office = officeOf(state, 0, false, 0);
  const blocked = {
    ...office.offers[0]!,
    id: 'blocked-lot',
    blockedArea: 'Токарная ЧПУ',
  };
  const spoilt = { ...office, offers: [blocked, ...office.offers] };
  const plan = planStep(state, spoilt, DEFAULT_POLICY, { orders: 0 });
  assert.equal(
    plan.commands.some((command) => command.type === 'take' && command.offerId === 'blocked-lot'),
    false,
    'взят лот с закрытым запуском',
  );
});

test('рискованные сроки берутся только по разрешению политики', () => {
  const offer = {
    id: 'x',
    lines: [],
    material: 1000,
    blockedArea: null,
    terms: [
      { kind: 'short' as const, label: 'короткий', profit: 300, risky: true, payment: 1300 },
      { kind: 'mid' as const, label: 'средний', profit: 200, risky: false, payment: 1200 },
    ],
  };
  const без = scoreOffer(offer as never, DEFAULT_POLICY);
  assert.equal(без.length, 1, 'рискованный срок попал в кандидаты без разрешения');
  assert.equal(без[0]!.term.risky, false);

  const с = scoreOffer(offer as never, { ...DEFAULT_POLICY, allowRisky: true });
  assert.equal(с.length, 2, 'рискованный срок не попал в кандидаты по разрешению');
});

test('убыточный срок не берётся никогда', () => {
  const offer = {
    id: 'x',
    lines: [],
    material: 1000,
    blockedArea: null,
    terms: [{ kind: 'short' as const, label: 'короткий', profit: -500, risky: false, payment: 500 }],
  };
  const policy: PlayerPolicy = { ...DEFAULT_POLICY, allowRisky: true };
  assert.equal(scoreOffer(offer as never, policy).length, 0, 'убыточный срок попал в кандидаты');
});

test('потолок заказов за смену соблюдается', () => {
  const result = playGame({ ...BASE, shifts: 10, policy: { ordersPerShift: 2, reserve: 0 } });
  // За смену не больше двух взятий: проверяем по журналу команд.
  const byMinute = new Map<number, number>();
  for (const command of result.commands) {
    if (command.type !== 'take') continue;
    byMinute.set(command.at, (byMinute.get(command.at) ?? 0) + 1);
  }
  for (const [at, count] of byMinute) {
    assert.ok(count <= 2, `на минуте ${at} взято ${count} заказов при потолке 2`);
  }
});

test('участок улучшается только при загрузке выше порога', () => {
  // Замер: улучшение незагруженного участка — чистый расход, касса падала до
  // 56 ₽ при тринадцати апгрейдах. Правило проверяется на реальной партии.
  const result = playGame({ ...BASE, shifts: 40, progression: true, policy: { reserve: 0, investShare: 0.5 } });
  for (const note of result.notes) {
    const match = note.match(/загрузка (\d+)%/);
    if (match === null) continue;
    const load = Number(match[1]);
    assert.ok(load >= 50, `улучшен участок с загрузкой ${load}%: ${note}`);
  }
});

test('партия с прогрессией не уводит кассу в ноль', () => {
  const result = playGame({ ...BASE, shifts: 30, progression: true, policy: { reserve: 10000 } });
  assert.ok(
    result.balance > 0,
    `прогрессия разорила игрока: касса ${result.balance} ₽, приход ${result.income}, расход ${result.expense}, апгрейдов ${result.upgradeAreas}`,
  );
});
