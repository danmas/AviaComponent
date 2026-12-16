import assert from 'node:assert/strict';
import test from 'node:test';

import { buildApp } from '../api/server.ts';
import { pathV1 } from '../api/version.ts';
import { SHIFT_MINUTES } from '../contract/time.ts';
import { MARKET_PART_TYPES, catalogProblems } from '../plant/catalog.ts';
import { AREAS, PLANT_STAND, areaDecidesFitness } from '../plant/stand.ts';
import {
  OPENING_BALANCE,
  launch,
  manufacturingShifts,
  marketLotsAt,
  officeAt,
  officeOf,
  openGame,
  reject,
  replay,
  settle,
  shopAt,
  take,
  visibleMarketLots,
} from '../run/game.ts';
import { planRewind } from '../run/rewind.ts';
import {
  ORDER_TEMPLATES,
  complexityOfRoute,
  marketLotsUpTo,
  marketManufacturingShifts,
} from '../system/market-generator.ts';
import { basePayment, materialCost, paymentOf, priceCatalogOf } from '../system/market.ts';

test('каталог MARKET_PART_TYPES валиден, разделяет код и маршрут и заканчивается складом ГП', () => {
  assert.deepEqual(catalogProblems(MARKET_PART_TYPES), []);
  const ids = MARKET_PART_TYPES.map((type) => type.id);
  assert.deepEqual(ids, [
    'Т',
    'Ф',
    'Т-Ф',
    'Т-Ф-К',
    'Т-Ф-Тер',
    'Т-Ф-Сл-К',
    'Т-Ф-Тер-Сл-К',
    'Т-Ф-Тер-Сл-Исп-К',
  ]);
  for (const type of MARKET_PART_TYPES) {
    assert.ok(type.route.length >= 2);
    const last = type.route[type.route.length - 1];
    assert.equal(last?.areaId, 'area-fg');
  }
});

test('простые типы рынка не используют печь и участки контроля годности (0% брака)', () => {
  const simpleIds = new Set(['Т', 'Ф', 'Т-Ф']);
  for (const type of MARKET_PART_TYPES) {
    const level = complexityOfRoute(type.route);
    if (simpleIds.has(type.id)) {
      assert.equal(level, 'simple');
      for (const step of type.route) {
        assert.notEqual(step.machineClass, 'charge');
        assert.equal(areaDecidesFitness(step.areaId), false);
      }
    }
  }
  const complex = MARKET_PART_TYPES.find((type) => type.id === 'Т-Ф-Тер-Сл-Исп-К');
  assert.ok(complex !== undefined);
  assert.equal(complexityOfRoute(complex.route), 'complex');
  assert.equal(
    complex.route.filter((step) => step.machineClass !== null).length,
    AREAS.filter((area) => area.role.role === 'processing').length,
  );
});

test('шаблоны заказов: сумма весов 100, объёмы в пределах 2..40, цена и материал выводятся из маршрута', () => {
  const totalWeight = ORDER_TEMPLATES.reduce((sum, item) => sum + item.weight, 0);
  assert.equal(totalWeight, 100);

  const catalog = priceCatalogOf(MARKET_PART_TYPES);
  const lots = marketLotsUpTo({
    seed: 42,
    types: MARKET_PART_TYPES,
    catalog,
    untilMinute: 200 * SHIFT_MINUTES,
    openingBalance: OPENING_BALANCE,
  });
  // Порог по числу лотов — не свойство шаблонов, а следствие расписания витрины:
  // раньше было 1–2 лота на смену, теперь простой ритм держит пол из трёх.
  // Проверяем инвариант: на каждой смене рынок хоть что-то выложил, иначе
  // шаблоны не на чем проверять.
  const published = new Set(lots.map((lot) => lot.publishedAt));
  assert.ok(lots.length >= 200, `лотов за 200 смен: ${lots.length}`);
  assert.ok(published.size >= 200, `минут с публикацией: ${published.size}`);

  const byTemplate = new Map(ORDER_TEMPLATES.map((item) => [item.id, item]));
  let simpleCount = 0;
  let mediumCount = 0;
  let complexCount = 0;
  for (const lot of lots) {
    const template = byTemplate.get(lot.templateId);
    assert.ok(template !== undefined);
    const totalPieces = lot.lines.reduce((sum, line) => sum + line.pieces, 0);
    assert.ok(totalPieces >= 2 && totalPieces <= 40, `объём ${totalPieces} вне 2..40`);
    assert.ok(
      totalPieces >= template.minPieces && totalPieces <= template.maxPieces,
      `объём ${totalPieces} вне [${template.minPieces}, ${template.maxPieces}] для ${template.id}`,
    );
    const expectedPayment = paymentOf(basePayment(lot.lines, catalog), lot.term);
    const expectedMaterial = materialCost(lot.lines, catalog);
    assert.equal(lot.payment, expectedPayment);
    assert.equal(lot.material, expectedMaterial);
    if (lot.complexity === 'simple') simpleCount += 1;
    if (lot.complexity === 'medium') mediumCount += 1;
    if (lot.complexity === 'complex') complexCount += 1;
  }
  assert.ok(simpleCount > complexCount);
  assert.ok(simpleCount > 0 && mediumCount > 0 && complexCount > 0);
});

test('срок объёмного лота с печью сходится с расчётом по садкам', () => {
  const lots = marketLotsUpTo({
    seed: 42,
    types: MARKET_PART_TYPES,
    untilMinute: 150 * SHIFT_MINUTES,
    openingBalance: OPENING_BALANCE,
    furnaceChargePieces: PLANT_STAND.furnaceChargePieces,
  });
  const bulky = lots.filter(
    (lot) => lot.lines.reduce((sum, line) => sum + line.pieces, 0) > PLANT_STAND.furnaceChargePieces,
  );
  assert.ok(bulky.length > 0);
  for (const lot of bulky) {
    const expectedByPlant = manufacturingShifts(lot.lines, MARKET_PART_TYPES);
    const expectedByMarket = marketManufacturingShifts(
      lot.lines,
      MARKET_PART_TYPES,
      PLANT_STAND.furnaceChargePieces,
    );
    assert.equal(expectedByMarket, expectedByPlant);
    assert.ok(lot.shifts >= expectedByPlant, `лот ${lot.id}: срок ${lot.shifts} короче расчёта ${expectedByPlant}`);
  }
});

test('генератор рынка детерминирован по seed и воспроизводим', () => {
  const a = marketLotsUpTo({
    seed: 777,
    types: MARKET_PART_TYPES,
    untilMinute: 20 * SHIFT_MINUTES,
    openingBalance: OPENING_BALANCE,
  });
  const b = marketLotsUpTo({
    seed: 777,
    types: MARKET_PART_TYPES,
    untilMinute: 20 * SHIFT_MINUTES,
    openingBalance: OPENING_BALANCE,
  });
  const c = marketLotsUpTo({
    seed: 778,
    types: MARKET_PART_TYPES,
    untilMinute: 20 * SHIFT_MINUTES,
    openingBalance: OPENING_BALANCE,
  });
  assert.deepEqual(a, b);
  assert.notDeepEqual(a, c);
});

test('стартовая витрина играбельна на 50 разных seed и при завышенных нормах каталога', () => {
  for (let seed = 1; seed <= 50; seed += 1) {
    const lots = marketLotsUpTo({
      seed,
      types: MARKET_PART_TYPES,
      untilMinute: 0,
      openingBalance: OPENING_BALANCE,
    });
    assert.ok(lots.length >= 1);
    const starter = lots.find((lot) => lot.complexity === 'simple' && lot.material <= OPENING_BALANCE);
    assert.ok(starter !== undefined, `seed ${seed} не дал подъёмного простого старта`);
  }

  // Кастомный дорогой каталог: потолок объёма ограничивает стартовый лот по балансу.
  const expensiveCatalog = MARKET_PART_TYPES.map((type) => ({
    ...type,
    route: type.route.map((step) =>
      step.machineClass === null ? step : { ...step, baseMinutes: step.baseMinutes * 50 },
    ),
  }));
  const lots = marketLotsUpTo({
    seed: 19,
    types: expensiveCatalog,
    untilMinute: 0,
    openingBalance: OPENING_BALANCE,
  });
  assert.ok(lots[0] !== undefined);
  assert.ok(lots[0].material <= OPENING_BALANCE);
});

test('лоты появляются по сменам и исчезают с витрины после expiresAt', () => {
  const state = openGame({ seed: 42, market: true });
  const at0 = visibleMarketLots(state, 0);
  assert.equal(at0.length, 6);
  for (const lot of at0) {
    assert.equal(lot.publishedAt, 0);
    assert.ok(lot.expiresAt > 0);
  }

  const maxExpiry = Math.max(...at0.map((lot) => lot.expiresAt));
  const afterExpiry = visibleMarketLots(state, maxExpiry);
  const initialIds = new Set(at0.map((lot) => lot.id));
  for (const lot of afterExpiry) {
    assert.equal(initialIds.has(lot.id), false, `истёкший лот ${lot.id} остался на витрине`);
    assert.ok(lot.publishedAt <= maxExpiry && maxExpiry < lot.expiresAt);
  }
});

test('взятие лота фиксирует рыночный срок, отказ на чужой срок, истёкший или уже забранный лот', () => {
  let state = openGame({ seed: 42, market: true });
  const first = visibleMarketLots(state, 0)[0];
  assert.ok(first !== undefined);

  const wrongTerm = first.term === 'short' ? 'long' : 'short';
  assert.throws(() => take(state, first.id, wrongTerm, 0), /диктует рынок/);

  state = take(state, first.id, undefined, 0);
  assert.equal(state.orders.length, 1);
  assert.equal(state.orders[0]?.term, first.term);
  assert.equal(state.orders[0]?.shifts, first.shifts);
  assert.equal(state.orders[0]?.payment, first.payment);

  const claimed = marketLotsAt(state, 0).find((lot) => lot.id === first.id);
  assert.equal(claimed?.claimedBy, 'director-1');
  assert.equal(claimed?.claimedAt, 0);

  // Повторное взятие забранного лота — отказ.
  assert.throws(() => take(state, first.id, undefined, 10), /уже забран/);

  // Попытка взять истёкший лот — отказ.
  const second = visibleMarketLots(state, 0)[0];
  assert.ok(second !== undefined);
  assert.throws(() => take(state, second.id, undefined, second.expiresAt), /истёк/);

  // Отклонение активного лота убирает его с витрины.
  state = reject(state, second.id, 0);
  assert.equal(visibleMarketLots(state, 0).some((lot) => lot.id === second.id), false);
});

test('запуск и прогон заказа с MARKET_PART_TYPES проходит цех до оплаты без ошибок', () => {
  let state = openGame({ seed: 42, market: true, horizonShifts: 15 });
  const starter = visibleMarketLots(state, 0)[0];
  assert.ok(starter !== undefined);
  state = take(state, starter.id, undefined, 0);
  state = launch(state, starter.id, 0);

  const midShop = shopAt(state, 60);
  assert.ok(midShop.parts.length >= 1);

  const settled = settle(state);
  const order = settled.orders[0];
  assert.ok(order !== undefined);
  assert.equal(order.phase, 'paid');
  assert.equal(order.paid, starter.payment);
});

test('переигровка (rewind) восстанавливает витрину рынка и освобождает забранный в будущем лот', () => {
  const seed = 42;
  const base = openGame({ seed, market: true, horizonShifts: 12 });
  const shift0Lot = visibleMarketLots(base, 0)[0]!;
  const shift1Lots = visibleMarketLots(base, SHIFT_MINUTES);
  const shift1Only = shift1Lots.find((lot) => lot.publishedAt === SHIFT_MINUTES)!;
  assert.ok(shift1Only !== undefined);

  const commands = [
    { type: 'take' as const, offerId: shift0Lot.id, at: 0 },
    { type: 'take' as const, offerId: shift1Only.id, at: SHIFT_MINUTES + 10 },
  ];

  // После смены 1 лот shift1Only забран.
  const before = replay(commands, { seed, horizonShifts: 12, market: true });
  assert.equal(visibleMarketLots(before, SHIFT_MINUTES + 10).some((l) => l.id === shift1Only.id), false);

  // Откатываемся к минуте 720 (до взятия shift1Only в 730).
  const plan = planRewind(commands, SHIFT_MINUTES, {
    seed,
    horizonShifts: 12,
    partTypes: MARKET_PART_TYPES,
    market: true,
  });
  assert.equal(plan.kept.length, 1);
  assert.equal(plan.dropped.length, 1);

  const afterOffice = officeAt(plan.kept, {
    seed,
    horizonShifts: 12,
    shift: 1,
    minute: SHIFT_MINUTES,
    partTypes: MARKET_PART_TYPES,
    market: true,
  });
  assert.ok(afterOffice.offers.some((offer) => offer.id === shift1Only.id));

  // При откате к минуте 0 лот смены 1 ещё не появился.
  const atZeroOffice = officeAt(plan.kept, {
    seed,
    horizonShifts: 12,
    shift: 0,
    minute: 0,
    partTypes: MARKET_PART_TYPES,
    market: true,
  });
  assert.equal(atZeroOffice.offers.some((offer) => offer.id === shift1Only.id), false);
});

test('загрузка участков меняется по минутам, а не стоит константой', () => {
  // Инвариант: кабинет показывает фактическую занятость на минуту. Раньше
  // считался план на весь заказ и делился на смену — величина не зависела от
  // минуты: замер давал одно и то же число на минутах 0, 200, 1440 и 2880, и
  // даже после оплаты заказа, когда цех уже освободился. Экран рисовал это как
  // факт (`coverage: 1`).
  const seed = 42;
  const opened = openGame({ seed, market: true, partTypes: MARKET_PART_TYPES });
  const lot = officeOf(opened, 0, false, 0).offers[0];
  assert.ok(lot, 'на витрине есть лот');

  const commands = [
    { type: 'take' as const, offerId: lot.id, at: 0 },
    { type: 'launch' as const, orderId: lot.id, at: 0 },
  ];
  const officeAtMinute = (minute: number) =>
    officeAt(commands, {
      seed,
      horizonShifts: 12,
      shift: Math.floor(minute / SHIFT_MINUTES),
      minute,
      partTypes: MARKET_PART_TYPES,
      market: true,
    });

  const atStart = officeAtMinute(0);
  // В начале работы цех занят: суммарная загрузка участков больше нуля.
  const loadAtStart = atStart.areas.reduce((sum, row) => sum + row.load, 0);
  assert.ok(loadAtStart > 0, `в начале работы цех загружен, получено ${loadAtStart}`);

  // К концу партии заказ выполнен и увезён — участки свободны.
  const late = officeAtMinute(SHIFT_MINUTES * 11);
  assert.equal(late.orders[0]?.phase, 'paid', 'к концу горизонта заказ оплачен');
  const loadLate = late.areas.reduce((sum, row) => sum + row.load, 0);
  assert.equal(loadLate, 0, `цех свободен после выполнения, получено ${loadLate}`);

  // Главное: загрузка не константа — она обязана отличаться между минутами.
  const loads = [0, 70, 130, 200].map((minute) =>
    officeAtMinute(minute).areas.reduce((sum, row) => sum + row.load, 0),
  );
  assert.ok(
    new Set(loads).size > 1,
    `загрузка обязана меняться по минутам, получено ${JSON.stringify(loads)}`,
  );
});

test('API: сессия с market=true отдаёт рыночные поля, принимает take без term, отклоняет чужой срок и истёкший лот', async () => {
  const app = await buildApp();
  try {
    const created = await app.inject({
      method: 'POST',
      url: pathV1('/sessions'),
      payload: { seed: 42, level: 'clean', overlay: 'none', market: true },
    });
    assert.equal(created.statusCode, 201);
    const id = (created.json() as { id: string }).id;

    const officeRes = await app.inject({ method: 'GET', url: pathV1(`/sessions/${id}/office`) });
    assert.equal(officeRes.statusCode, 200);
    const office = officeRes.json() as {
      offers: Array<{
        id: string;
        templateId: string;
        complexity: string;
        term: string;
        shifts: number;
        payment: number;
        material: number;
        publishedAt: number;
        expiresAt: number;
      }>;
    };
    assert.equal(office.offers.length, 6);
    const first = office.offers[0]!;
    assert.ok(first.id.startsWith('mkt-'));
    assert.ok(typeof first.templateId === 'string');
    assert.ok(typeof first.complexity === 'string');
    assert.ok(typeof first.term === 'string');
    assert.ok(typeof first.shifts === 'number');
    assert.ok(typeof first.payment === 'number');
    assert.ok(typeof first.publishedAt === 'number');
    assert.ok(typeof first.expiresAt === 'number');

    // Неверный срок отклоняется с 409.
    const wrongTerm = first.term === 'short' ? 'long' : 'short';
    const bad = await app.inject({
      method: 'POST',
      url: pathV1(`/sessions/${id}/office`),
      payload: { type: 'take', offerId: first.id, term: wrongTerm, at: 0 },
    });
    assert.equal(bad.statusCode, 409);

    // Взятие без term применяет рыночный срок.
    const ok = await app.inject({
      method: 'POST',
      url: pathV1(`/sessions/${id}/office`),
      payload: { type: 'take', offerId: first.id, at: 0 },
    });
    assert.equal(ok.statusCode, 200);
    const afterTake = ok.json() as {
      offers: Array<{ id: string }>;
      orders: Array<{ id: string; term: string; payment: number }>;
    };
    assert.equal(afterTake.orders.length, 1);
    assert.equal(afterTake.orders[0]?.id, first.id);
    assert.equal(afterTake.orders[0]?.term, first.term);
    assert.equal(afterTake.orders[0]?.payment, first.payment);
    assert.equal(afterTake.offers.some((o) => o.id === first.id), false);

    // Повторное взятие того же лота — 409.
    const dup = await app.inject({
      method: 'POST',
      url: pathV1(`/sessions/${id}/office`),
      payload: { type: 'take', offerId: first.id, at: 10 },
    });
    assert.equal(dup.statusCode, 409);
  } finally {
    await app.close();
  }
});

test('officeOf на обычной партии без market не меняет форму ответа (обратная совместимость)', () => {
  const legacy = openGame({ seed: 42 });
  assert.equal(legacy.market, false);
  const body = officeOf(legacy, 0, false, 0);
  assert.ok(body.offers.length === 10);
  assert.equal(body.offers[0]?.publishedAt, undefined);
  assert.equal(body.offers[0]?.expiresAt, undefined);
});
