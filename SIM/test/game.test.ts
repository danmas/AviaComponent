/**
 * Игровой контур. Физика стенда не участвует: эталон прогона сверяется отдельно.
 */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';

import { buildApp } from '../api/server.ts';
import { pathV1 } from '../api/version.ts';
import { openAccount, receive, spend } from '../system/account.ts';
import {
  GAME_OFFERS,
  PRICE_CATALOG,
  basePayment,
  materialCost,
  paymentOf,
  penaltyOf,
  presentedOffers,
  priceOf,
  termLength,
  isRisky,
  type GameOffer,
} from '../system/market.ts';
import { MACHINES, PART_TYPES, PLANT_STAND } from '../plant/stand.ts';
import { SHIFT_MINUTES } from '../contract/time.ts';
import { runStand } from '../run/run.ts';
import {
  machinePriceOf,
  OPENING_BALANCE,
  applyCommand,
  buy,
  gameBatchId,
  launch,
  launchBlock,
  launchRefusal,
  manufacturingShifts,
  officeAt,
  officeOf,
  openGame,
  orderResult,
  reject,
  replay,
  settle,
  shopAt,
  shopMovement,
  take,
  type GameCommand,
} from '../run/game.ts';

const FIXTURE = path.join(path.dirname(fileURLToPath(import.meta.url)), 'fixtures', 'run-clean-none-20261126.json');

const OFFER_1 = GAME_OFFERS.find((offer) => offer.id === 'offer-1');
const FULL = MACHINES;

function bannedKeys(value: unknown, trail: string): string[] {
  const banned = new Set(['reality', 'resources', 'parts', 'machines', 'operations', 'queue', 'queues']);
  if (Array.isArray(value)) {
    return value.flatMap((item, index) => bannedKeys(item, `${trail}[${index}]`));
  }
  if (value !== null && typeof value === 'object') {
    const found: string[] = [];
    for (const [key, child] of Object.entries(value as Record<string, unknown>)) {
      if (banned.has(key)) {
        found.push(`${trail}.${key}`);
      }
      found.push(...bannedKeys(child, `${trail}.${key}`));
    }
    return found;
  }
  return [];
}

test('счёт растёт от оплаты и падает только с причиной', () => {
  let account = openAccount(OPENING_BALANCE);
  const opening = account.balance;
  account = receive(account, 50, 0, 'order');
  assert.equal(account.balance, opening + 50);
  assert.equal(account.income, 50);
  account = spend(account, 80, 'material', 1, 'order');
  assert.equal(account.balance, opening + 50 - 80);
  assert.equal(account.expense, 80);
  assert.equal(account.lines[1]?.reason, 'material');
  assert.equal(account.lines[1]?.amount, -80);
  assert.throws(() => spend(account, 10, 'payment' as 'material', 2, 'order'), /причины/);
});

test('каталог хранит цену и материал, без маршрута', () => {
  for (const row of PRICE_CATALOG) {
    assert.deepEqual(Object.keys(row).sort(), ['materialPerPiece', 'pricePerPiece', 'typeId']);
  }
  assert.ok(priceOf(PRICE_CATALOG, 'тип-1').pricePerPiece > 5000);
  // Материал — около 55% цены, округлён до кратного 4 ради целых сроков.
  const price = priceOf(PRICE_CATALOG, 'тип-1').pricePerPiece;
  const material = priceOf(PRICE_CATALOG, 'тип-1').materialPerPiece;
  assert.equal(material % 4, 0);
  assert.ok(Math.abs(material / price - 0.55) < 0.01, `доля материала ${material / price}`);
  assert.ok(priceOf(PRICE_CATALOG, 'тип-2').pricePerPiece < price, 'тип без печи дешевле тип-1');
  assert.throws(() => priceOf(PRICE_CATALOG, 'нет-типа'), /нет типа/);
});

test('заказы предлагаются по id, а не по порядку массива', () => {
  const shuffled: GameOffer[] = [
    { id: 'offer-b', lines: [{ typeId: 'тип-2', pieces: 2 }] },
    { id: 'offer-a', lines: [{ typeId: 'тип-1', pieces: 2 }] },
  ];
  assert.deepEqual(presentedOffers(shuffled).map((offer) => offer.id), ['offer-a', 'offer-b']);
  assert.deepEqual(openGame({ offers: shuffled }).offers.map((offer) => offer.id), ['offer-a', 'offer-b']);
  const numbered: GameOffer[] = [
    { id: 'offer-10', lines: [{ typeId: 'тип-2', pieces: 1 }] },
    { id: 'offer-2', lines: [{ typeId: 'тип-2', pieces: 1 }] },
  ];
  assert.deepEqual(presentedOffers(numbered).map((offer) => offer.id), ['offer-2', 'offer-10']);
});

test('во входящих десять заказов разного состава', () => {
  assert.equal(GAME_OFFERS.length, 10);
  const shown = presentedOffers(GAME_OFFERS);
  assert.deepEqual(shown.map((offer) => offer.id), [
    'offer-1', 'offer-2', 'offer-3', 'offer-4', 'offer-5',
    'offer-6', 'offer-7', 'offer-8', 'offer-9', 'offer-10',
  ]);
  assert.deepEqual(shown.find((offer) => offer.id === 'offer-1')?.lines, [{ typeId: 'тип-1', pieces: 2 }]);
  assert.deepEqual(shown.find((offer) => offer.id === 'offer-2')?.lines, [{ typeId: 'тип-2', pieces: 2 }]);
  const signatures = shown.map((offer) => offer.lines.map((line) => `${line.typeId}×${line.pieces}`).join('+'));
  assert.equal(new Set(signatures).size, shown.length);
  const counts = shown.map((offer) => offer.lines.reduce((sum, line) => sum + line.pieces, 0));
  const materials = shown.map((offer) => materialCost(offer.lines, PRICE_CATALOG));
  const smallest = Math.min(...counts);
  const largest = Math.max(...counts);
  const cheap = Math.min(...materials);
  const dear = Math.max(...materials);
  assert.ok(smallest < largest, `число деталей ${smallest} и ${largest}`);
  assert.ok(cheap < dear, `материал ${cheap} и ${dear}`);
});

test('взятие создаёт заявку с ценой и сроком, отклонение денег не тратит', () => {
  assert.ok(OFFER_1);
  const calculated = manufacturingShifts(OFFER_1.lines);
  assert.ok(calculated > 1);
  const opened = openGame();
  const taken = take(opened, 'offer-1', 'short', 0);
  const order = taken.orders[0];
  assert.ok(order);
  assert.equal(order.payment, paymentOf(basePayment(OFFER_1.lines, PRICE_CATALOG), 'short'));
  assert.equal(order.shifts, termLength(calculated, 'short'));
  assert.equal(order.risky, true);
  assert.equal(isRisky(order.shifts, calculated), true);
  assert.ok(paymentOf(basePayment(OFFER_1.lines, PRICE_CATALOG), 'short') > paymentOf(basePayment(OFFER_1.lines, PRICE_CATALOG), 'long'));
  const before = opened.account;
  const rejected = reject(opened, 'offer-1', 0);
  assert.equal(rejected.orders.length, 0);
  assert.deepEqual(rejected.account, before);
  assert.equal(shopAt(rejected, 0).batches.length, 0);
});

test('заказ из двух типов даёт две партии одного заказа', () => {
  const mix: GameOffer = {
    id: 'offer-mix',
    lines: [
      { typeId: 'тип-1', pieces: 1 },
      { typeId: 'тип-2', pieces: 1 },
    ],
  };
  let state = openGame({ offers: [mix], fleet: FULL });
  state = take(state, 'offer-mix', 'long', 0);
  state = launch(state, 'offer-mix', 0);
  const shop = shopAt(state, 0);
  assert.equal(shop.batches.length, 2);
  assert.deepEqual(shop.batches.map((batch) => batch.orderId), ['offer-mix', 'offer-mix']);
  assert.deepEqual(shop.batches.map((batch) => batch.id), [gameBatchId('offer-mix', 0), gameBatchId('offer-mix', 1)]);
});

test('короткий срок рискованный и берётся, штраф считается от него', () => {
  assert.ok(OFFER_1);
  const calculated = manufacturingShifts(OFFER_1.lines);
  const mid = termLength(calculated, 'mid');
  const short = termLength(calculated, 'short');
  assert.ok(short < calculated);
  assert.equal(mid, calculated);
  assert.equal(isRisky(short, calculated), true);
  assert.equal(isRisky(mid, calculated), false);
  // Полная садка удлинила путь: offer-1 закрывается на 3874 и не успевает
  // ни в один срок. Значит это «закрылась после срока», а не «не закрылась».
  let late = openGame({ fleet: FULL, seed: 42 });
  late = take(late, 'offer-1', 'short', 0);
  late = launch(late, 'offer-1', 0);
  late = settle(late);
  const missed = late.orders[0];
  assert.ok(missed);
  assert.equal(missed.phase, 'penalized');
  assert.ok(missed.finishedAt !== null && missed.finishedAt > missed.due,
    `финиш ${String(missed.finishedAt)} позже срока ${String(missed.due)}`);
  assert.equal(missed.penalty, penaltyOf(missed.payment));
  // В срок — только заказ без печи: offer-1 идёт через печь и закрывается на 3874,
  // что позже самого длинного срока 3600.
  let onTime = openGame({ fleet: FULL, seed: 42 });
  onTime = take(onTime, 'offer-2', 'long', 0);
  onTime = launch(onTime, 'offer-2', 0);
  onTime = settle(onTime);
  const made = onTime.orders[0];
  assert.ok(made);
  assert.equal(made.phase, 'paid');
  assert.equal(made.penalty, 0);
  assert.equal(made.paid, made.payment);
  assert.ok(made.finishedAt !== null && made.finishedAt <= made.due);
});

test('без станка charge запуск закрыт, взять заказ можно', () => {
  const noFurnace = FULL.filter((machine) => machine.machineClass !== 'charge');
  let state = openGame({ fleet: noFurnace });
  state = take(state, 'offer-1', 'mid', 0);
  assert.equal(state.orders.length, 1);
  assert.throws(() => launch(state, 'offer-1', 0), /Термообработка/);
  assert.equal(shopAt(state, 0).batches.length, 0);
});

test('персонал не ворота, маршрут требует станок каждого класса кроме него', () => {
  const noPeople = FULL.filter((machine) => machine.machineClass !== 'personnel');
  const block = launchBlock(
    [{ typeId: 'тип-1', pieces: 2 }],
    noPeople.map((machine) => ({ areaId: machine.areaId, machineClass: machine.machineClass, availableFrom: 0 })),
    0,
  );
  assert.equal(block, null);
  let state = openGame({ fleet: noPeople });
  state = take(state, 'offer-1', 'mid', 0);
  state = launch(state, 'offer-1', 0);
  assert.equal(state.orders[0]?.phase, 'launched');
  const noFurnace = FULL.filter((machine) => machine.machineClass !== 'charge');
  const closed = launchBlock(
    [{ typeId: 'тип-1', pieces: 2 }],
    noFurnace.map((machine) => ({ areaId: machine.areaId, machineClass: machine.machineClass, availableFrom: 0 })),
    0,
  );
  assert.match(closed ?? '', /Термообработка/);
});

test('покупка открывает запуск со следующей смены и видна в цехе', () => {
  // Остаток с запасом: на стартовом капитале станок не купить — это проверяется отдельно.
  // Парк без печи: стартовая печь здесь не участвует, иначе запуск открыт и без покупки.
  const noFurnace = FULL.filter((machine) => machine.machineClass !== 'charge');
  let state = openGame({ opening: 200000, fleet: noFurnace });
  state = take(state, 'offer-1', 'mid', 0);
  const before = state.account.balance;
  state = buy(state, 'area-heat', 'type-heat', 0);
  assert.equal(state.account.balance, before - machinePriceOf('charge'));
  assert.equal(state.owned[0]?.availableFrom, 720);
  assert.throws(() => launch(state, 'offer-1', 0), /Термообработка/);
  assert.equal(shopAt(state, 0).resources.some((resource) => resource.id.startsWith('bought-')), false);
  state = launch(state, 'offer-1', 720);
  const shop = shopAt(state, 720);
  const bought = shop.resources.find((resource) => resource.id === 'bought-area-heat-1');
  assert.ok(bought);
  assert.equal(bought.machineClass, 'charge');
  assert.equal(bought.typeId, 'type-heat');
  assert.ok(shop.batches.some((batch) => batch.orderId === 'offer-1'));
});

test('покупка не того класса и без денег не меняет счёт', () => {
  const poor = openGame({ opening: 10 });
  assert.throws(() => buy(poor, 'area-heat', 'type-heat', 0), /на счёте 10/);
  assert.equal(poor.account.balance, 10);
  assert.equal(poor.owned.length, 0);
  const rich = openGame();
  assert.throws(() => buy(rich, 'area-heat', 'type-mill', 0), /держит станки класса charge/);
  assert.equal(rich.account.balance, OPENING_BALANCE);
});

test('запуск списывает материал за каждую деталь и молчит без денег', () => {
  assert.ok(OFFER_1);
  const cost = materialCost(OFFER_1.lines, PRICE_CATALOG);
  assert.equal(cost, priceOf(PRICE_CATALOG, 'тип-1').materialPerPiece * 2, `материал ${cost}`);
  let state = openGame({ fleet: FULL });
  state = take(state, 'offer-1', 'long', 0);
  state = launch(state, 'offer-1', 0);
  assert.equal(state.account.balance, OPENING_BALANCE - cost);
  assert.ok(state.journal.some((row) => row.action.includes('списание') && row.action.includes('материал') && row.action.includes(String(cost))));
  const broke = take(openGame({ fleet: FULL, opening: cost - 1 }), 'offer-1', 'long', 0);
  assert.throws(() => launch(broke, 'offer-1', 0), /материал стоит/);
  assert.equal(shopAt(broke, 0).batches.length, 0);
  assert.equal(broke.account.balance, cost - 1);
});

test('материал заказа равен материалу предложения, а причина закрыта без денег', () => {
  const offer8 = GAME_OFFERS.find((offer) => offer.id === 'offer-8');
  assert.ok(offer8);
  const price = materialCost(offer8.lines, PRICE_CATALOG);

  // Денег заведомо не хватает: счёт ниже цены материала на один рубль.
  // Числом от OPENING_BALANCE не опираемся — после подъёма стартового капитала
  // до 45 000 материал offer-8 стал доступен, и прежняя предпосылка «дороже
  // стартового счёта» перестала быть верной.
  let state = openGame({ fleet: FULL, opening: Math.max(0, price - 1) });
  state = take(state, 'offer-8', 'mid', 0);
  const poor = officeOf(state, 0, false);
  const poorOrder = poor.orders.find((order) => order.id === 'offer-8');
  assert.ok(poorOrder);
  assert.equal(poorOrder.material, price, 'материал заказа — та же сумма, что у предложения');
  assert.ok(poorOrder.launchBlocked !== null, 'запуск закрыт: денег не хватает');
  assert.ok(poorOrder.launchBlocked.includes(String(price)), `причина называет цену: ${poorOrder.launchBlocked}`);
  assert.ok(
    poorOrder.launchBlocked.includes(String(state.account.balance)),
    `причина называет счёт: ${poorOrder.launchBlocked}`,
  );
  // Сама проверка та же, что у запуска: отказ совпадает по тексту.
  assert.throws(() => launch(state, 'offer-8', 0), (error: Error) => error.message === poorOrder.launchBlocked);

  // Денег хватает — причина пуста, запуск проходит.
  let rich = openGame({ fleet: FULL, opening: price });
  rich = take(rich, 'offer-8', 'mid', 0);
  const richOrder = officeOf(rich, 0, false).orders.find((order) => order.id === 'offer-8');
  assert.ok(richOrder);
  assert.equal(richOrder.launchBlocked, null, 'запуск открыт');
  assert.equal(richOrder.material, price);
  assert.equal(launch(rich, 'offer-8', 0).orders[0]?.phase, 'launched');
});

test('причина закрытого запуска называет участок без станка', () => {
  const noFurnace = FULL.filter((machine) => machine.machineClass !== 'charge');
  let state = openGame({ fleet: noFurnace });
  state = take(state, 'offer-1', 'mid', 0);
  const order = officeOf(state, 0, false).orders.find((item) => item.id === 'offer-1');
  assert.ok(order);
  assert.ok(order.launchBlocked !== null);
  assert.ok(order.launchBlocked.includes('Термообработка'), order.launchBlocked);
  // Та же строка, что отдаёт запуск.
  assert.throws(() => launch(state, 'offer-1', 0), (error: Error) => error.message === order.launchBlocked);
});

test('причина не показывается для запущенного заказа', () => {
  // Счёт ровно в цену материала: после запуска на счёте ноль, и повторная
  // проверка денег уже не прошла бы. Причина у запущенного заказа всё равно
  // пуста — иначе экран гасил бы кнопку у того, что уже в работе.
  const offer8 = GAME_OFFERS.find((offer) => offer.id === 'offer-8');
  assert.ok(offer8);
  const price = materialCost(offer8.lines, PRICE_CATALOG);
  let state = openGame({ fleet: FULL, opening: price });
  state = take(state, 'offer-8', 'long', 0);
  state = launch(state, 'offer-8', 0);
  assert.equal(state.account.balance, 0, 'после запуска счёт пуст');
  const order = officeOf(state, 0, false).orders.find((item) => item.id === 'offer-8');
  assert.ok(order);
  assert.equal(order.phase, 'launched');
  assert.equal(order.launchBlocked, null, 'у запущенного заказа причины нет');
});

test('launchRefusal повторяет проверку запуска', () => {
  const taken = take(openGame({ fleet: FULL }), 'offer-1', 'long', 0).orders[0];
  assert.ok(taken);
  const rich = openGame({ fleet: FULL });
  assert.equal(launchRefusal(rich, taken, 0), null);
  const broke = openGame({ fleet: FULL, opening: 1 });
  const refusal = launchRefusal(broke, taken, 0);
  assert.ok(refusal !== null && refusal.includes('материал стоит'), String(refusal));
});

test('пока станка нет, срок срывается и штрафуется', () => {
  let state = openGame({ seed: 42 });
  state = take(state, 'offer-1', 'short', 0);
  state = settle(state);
  const order = state.orders[0];
  assert.ok(order);
  assert.equal(order.phase, 'missed');
  assert.equal(order.paid, 0);
  assert.equal(order.penalty, penaltyOf(order.payment));
  assert.ok(state.journal.some((row) => row.action.includes('штраф')));
});

test('срыв после запуска убыточен, итог показывает, что съело деньги', () => {
  let state = openGame({ fleet: FULL, seed: 42, opening: 200000 });
  state = buy(state, 'area-mill', 'type-mill', 0);
  state = take(state, 'offer-1', 'short', 0);
  state = launch(state, 'offer-1', 0);
  state = settle(state);
  const order = state.orders[0];
  assert.ok(order);
  assert.ok(orderResult(order) < 0);
  const office = officeOf(state, 11, true);
  const shown = office.orders[0];
  assert.ok(shown);
  assert.ok(shown.result < 0);
  assert.equal(office.outcome?.onTime, 0);
  assert.equal(office.outcome?.missed, 1);
  assert.ok((office.outcome?.material ?? 0) > 0);
  assert.ok((office.outcome?.machineCost ?? 0) > 0);
  assert.ok((office.outcome?.penalties ?? 0) > 0);
  assert.equal(office.outcome?.balance, state.account.balance);
  assert.equal(office.outcome?.profit, state.account.balance - state.account.opening);
  assert.ok(state.journal.some((row) => row.action.includes('покупка')));
  assert.ok(state.journal.some((row) => row.action.includes('материал')));
  assert.ok(state.journal.some((row) => row.action.includes('штраф')));
});

test('в срок оплата полная, кабинет без цеха, загрузка числом', () => {
  // offer-1 идёт через печь и с полной садкой не укладывается ни в один срок.
  // В срок берём то, что печи не требует: offer-2.
  let state = openGame({ fleet: FULL, seed: 42 });
  state = take(state, 'offer-2', 'long', 0);
  state = launch(state, 'offer-2', 0);
  state = settle(state);
  const order = state.orders[0];
  assert.ok(order);
  assert.equal(order.phase, 'paid');
  assert.equal(state.account.balance, OPENING_BALANCE - order.materialSpent + order.payment);
  const office = officeOf(state, 11, true);
  assert.deepEqual(bannedKeys(office, 'office'), []);
  assert.equal(office.outcome?.onTime, 1);
  assert.equal(office.outcome?.missed, 0);
  assert.equal(office.outcome?.penalties, 0);
  const heat = office.areas.find((area) => area.areaId === 'area-heat');
  assert.ok(heat);
  assert.equal(typeof heat.load, 'number');
  assert.equal(heat.coverage, 1);
  assert.equal(office.areas.some((area) => 'parts' in area), false);
});

test('один seed и те же решения дают те же деньги, след денег не содержит', () => {
  const commands: GameCommand[] = [
    { type: 'buy', areaId: 'area-heat', typeId: 'type-heat', at: 0 },
    { type: 'take', offerId: 'offer-1', term: 'long', at: 0 },
    { type: 'launch', orderId: 'offer-1', at: 720 },
  ];
  const first = settle(replay(commands, { seed: 42, fleet: gameFleetSafe(), opening: 200000 }));
  const second = settle(replay(commands, { seed: 42, fleet: gameFleetSafe(), opening: 200000 }));
  assert.equal(first.account.balance, second.account.balance);
  assert.deepEqual(first.account.lines, second.account.lines);
  const movement = JSON.stringify(shopMovement(first));
  assert.equal(movement.includes('списание'), false);
  assert.equal(movement.includes('штраф'), false);
  assert.equal(movement.includes('balance'), false);
  const stand = runStand({ seed: 20261126, level: 'clean', overlay: 'none' });
  assert.equal(stand.reportJson, fs.readFileSync(FIXTURE, 'utf8'));
});

function gameFleetSafe() {
  return FULL.filter((machine) => machine.machineClass !== 'charge');
}

test('кабинет по HTTP не отдаёт цех и принимает взятие', async () => {
  const app = await buildApp();
  try {
    const created = await app.inject({
      method: 'POST',
      url: pathV1('/sessions'),
      payload: { seed: 42, level: 'clean', overlay: 'none' },
    });
    assert.equal(created.statusCode, 201);
    const id = (created.json() as { id: string }).id;
    const office = await app.inject({ method: 'GET', url: pathV1(`/sessions/${id}/office`) });
    assert.equal(office.statusCode, 200, office.body);
    const body = office.json() as {
      layer: string;
      offers: {
        id: string;
        material: number;
        blockedArea: string | null;
        terms: { kind: string; payment: number; profit: number; risky: boolean }[];
      }[];
      purchases: { areaId: string; price: number; opens: string[] }[];
      areas: { load: number; coverage: number }[];
      outcome: unknown;
    };
    assert.equal(body.layer, 'office');
    assert.deepEqual(bannedKeys(body, 'office'), []);
    assert.deepEqual(body.offers.map((offer) => offer.id), [
      'offer-1', 'offer-2', 'offer-3', 'offer-4', 'offer-5',
      'offer-6', 'offer-7', 'offer-8', 'offer-9', 'offer-10',
    ]);
    const short = body.offers[0]?.terms.find((term) => term.kind === 'short');
    const long = body.offers[0]?.terms.find((term) => term.kind === 'long');
    assert.ok(short && long);
    assert.ok(short.payment > long.payment);
    assert.equal(short.risky, true);
    assert.equal(short.profit, short.payment - (body.offers[0]?.material ?? 0));
    assert.equal(body.offers[0]?.blockedArea, null);
    assert.equal(body.offers[1]?.blockedArea, null);
    const heat = body.purchases.find((item) => item.areaId === 'area-heat');
    assert.ok(heat);
    assert.equal(heat.price, machinePriceOf('charge'));
    assert.deepEqual(heat.opens, ['тип-1', 'тип-3']);
    assert.ok(body.areas.every((area) => typeof area.load === 'number' && typeof area.coverage === 'number'));
    assert.equal(body.outcome, null);
    const taken = await app.inject({
      method: 'POST',
      url: pathV1(`/sessions/${id}/office`),
      payload: { type: 'take', offerId: 'offer-1', term: 'short', at: 0 },
    });
    assert.equal(taken.statusCode, 200, taken.body);
    const after = taken.json() as { orders: { id: string; risky: boolean; phaseLabel: string }[] };
    assert.equal(after.orders[0]?.id, 'offer-1');
    assert.equal(after.orders[0]?.risky, true);
    assert.equal(after.orders[0]?.phaseLabel, 'готова к запуску');
    const session = (await app.inject({ method: 'GET', url: pathV1(`/sessions/${id}`) })).json() as {
      decisions: unknown[];
    };
    assert.deepEqual(session.decisions, []);
  } finally {
    await app.close();
  }
});

test('кабинет отдаёт минуту, на которую посчитан', async () => {
  // Решение принимается с `at` = минута кабинета. Клиент обязан брать её из
  // ответа: `shift * 720` — это граница смены, и внутри смены она в прошлом.
  // Раньше поля не было вовсе, клиент подставлял `undefined`, и ЛЮБОЕ решение
  // отбивалось 400 «body must have required property 'at'».
  const app = await buildApp();
  try {
    const created = await app.inject({
      method: 'POST',
      url: pathV1('/sessions'),
      payload: { seed: 42, level: 'clean', overlay: 'incoming', endless: true },
    });
    const id = (created.json() as { id: string }).id;

    const start = (await app.inject({ method: 'GET', url: pathV1(`/sessions/${id}/office`) })).json() as {
      minute: number;
      shift: number;
    };
    assert.equal(start.minute, 0, 'на нулевой смене минута кабинета — ноль');

    await app.inject({ method: 'POST', url: pathV1(`/sessions/${id}/advance`) });
    await app.inject({ method: 'POST', url: pathV1(`/sessions/${id}/advance`) });
    const after = (await app.inject({ method: 'GET', url: pathV1(`/sessions/${id}/office`) })).json() as {
      minute: number;
      shift: number;
    };
    assert.equal(after.minute, after.shift * 720, 'на границе смены минута равна границе');

    // Минута ВНУТРИ смены: здесь `minute` обязан отличаться от `shift * 720`,
    // иначе клиент, взявший границу, попадёт в прошлое.
    const mid = (
      await app.inject({ method: 'GET', url: pathV1(`/sessions/${id}/office?minute=1600`) })
    ).json() as { minute: number; shift: number };
    assert.equal(mid.minute, 1600, 'кабинет считает на запрошенную минуту');
    assert.notEqual(mid.minute, mid.shift * 720, 'внутри смены минута не равна границе');

    // Решение по этой минуте обязано пройти.
    const taken = await app.inject({
      method: 'POST',
      url: pathV1(`/sessions/${id}/office`),
      payload: { type: 'take', offerId: 'offer-1', term: 'mid', at: mid.minute },
    });
    assert.equal(taken.statusCode, 200, taken.body);
  } finally {
    await app.close();
  }
});

test('команда применяется тем же путём, что и прямой вызов', () => {
  const direct = take(openGame(), 'offer-2', 'mid', 0);
  const via = applyCommand(openGame(), { type: 'take', offerId: 'offer-2', term: 'mid', at: 0 });
  assert.equal(direct.orders[0]?.payment, via.orders[0]?.payment);
  const office = officeAt([], { seed: 42, horizonShifts: 12, shift: 0 });
  assert.equal(office.money.balance, OPENING_BALANCE);
});

test('длинный срок покрывает печной маршрут, короткий — нет', () => {
  // Инвариант, а не снимок чисел: заказ с печью обязан укладываться в длинный
  // срок и не обязан — в короткий. Иначе выбор срока перестаёт быть решением,
  // и заказ с печью нельзя взять ни за какую цену.
  const furnace = openGame({ fleet: FULL, seed: 42 });
  const offer = furnace.offers.find((item) => item.id === 'offer-1');
  assert.ok(offer, 'offer-1 есть в каталоге');
  const calculated = manufacturingShifts(offer.lines);
  const long = termLength(calculated, 'long');
  const short = termLength(calculated, 'short');

  let onLong = openGame({ fleet: FULL, seed: 42 });
  onLong = take(onLong, 'offer-1', 'long', 0);
  onLong = launch(onLong, 'offer-1', 0);
  onLong = settle(onLong);
  const paid = onLong.orders[0];
  assert.ok(paid);
  assert.equal(paid.phase, 'paid', `длинный срок ${long} смен обязан вмещать печной маршрут`);
  assert.ok(paid.finishedAt !== null && paid.finishedAt <= paid.due);

  let onShort = openGame({ fleet: FULL, seed: 42 });
  onShort = take(onShort, 'offer-1', 'short', 0);
  onShort = launch(onShort, 'offer-1', 0);
  onShort = settle(onShort);
  const rushed = onShort.orders[0];
  assert.ok(rushed);
  assert.equal(rushed.phase, 'penalized', 'короткий срок печной маршрут не вмещает');
  // Длинный срок длиннее короткого — иначе выбор срока бессмыслен.
  assert.ok(long > short, `длинный ${long} длиннее короткого ${short}`);
});

test('срок объёмного заказа считается по садкам печи, а не за одну', () => {
  // Инвариант: расчётный срок обязан совпадать с физикой цеха. Печь берёт
  // `furnaceChargePieces` мест за садку, поэтому 20 деталей — три нормы печи, а
  // не одна. Без множителя срок выходил короче реальности: замер на 20 штуках
  // давал 11 смен расчёта против 15 смен работы, и заказ гарантированно
  // уходил в штраф 60% за то, что модель сама обещала.
  const type = PART_TYPES.find((item) => item.id === 'тип-1');
  assert.ok(type, 'тип-1 есть в каталоге');
  const perCharge = PLANT_STAND.furnaceChargePieces;

  for (const pieces of [2, 8, 20, 28, 40]) {
    const calculated = manufacturingShifts([{ typeId: 'тип-1', pieces }]);
    // Тот же маршрут, но посчитанный «как в цехе»: печь по садкам, станки и
    // люди на каждую деталь.
    let minutes = 0;
    for (const step of type.route) {
      if (step.machineClass === null) {
        continue;
      }
      minutes +=
        step.machineClass === 'charge'
          ? step.baseMinutes * Math.ceil(pieces / perCharge)
          : step.baseMinutes * pieces;
    }
    const real = Math.max(1, Math.ceil(minutes / SHIFT_MINUTES));
    assert.equal(calculated, real, `${pieces} шт: расчёт ${calculated} смен, физика ${real}`);
  }

  // Ровно на границе садки число садок не удваивается.
  const onEdge = manufacturingShifts([{ typeId: 'тип-1', pieces: perCharge }]);
  const overEdge = manufacturingShifts([{ typeId: 'тип-1', pieces: perCharge + 1 }]);
  assert.ok(overEdge > onEdge, `за садкой (${overEdge}) дольше, чем ровно садка (${onEdge})`);
});
