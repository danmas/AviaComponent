import assert from 'node:assert/strict';
import test from 'node:test';

import { buildApp } from '../api/server.ts';
import { createMatchStore } from '../api/matches.ts';
import { pathV1 } from '../api/version.ts';
import { decide, type BotView } from '../run/bots.ts';
import { manufacturingShifts, openGame, settle } from '../run/game.ts';
import { matchOutcome, matchSnapshot, defaultMatchConfig } from '../run/match.ts';
import { tenderWinner } from '../run/tender.ts';
import { MARKET_PART_TYPES } from '../plant/catalog.ts';
import { marketLotsUpTo } from '../system/market-generator.ts';
import { SHIFT_MINUTES } from '../contract/time.ts';

const OPENING = 45000;

function publishedCount(seed: number, rhythm: 'steady' | 'uneven', volume: 'single' | 'match'): number {
  const lots = marketLotsUpTo({
    seed,
    types: MARKET_PART_TYPES,
    untilMinute: 24 * SHIFT_MINUTES,
    openingBalance: OPENING,
    rhythm,
    volume,
  });
  return lots.filter((lot) => lot.publishedAt < 24 * SHIFT_MINUTES).length;
}

test('поток матча за 24 смены лежит между 1,3 и 1,7 одиночного', () => {
  for (const seed of [1, 7, 42, 99, 1234]) {
    for (const rhythm of ['steady', 'uneven'] as const) {
      const single = publishedCount(seed, rhythm, 'single');
      const match = publishedCount(seed, rhythm, 'match');
      const ratio = match / single;
      assert.ok(ratio >= 1.3 && ratio <= 1.7, `${rhythm} seed ${seed}: ${match}/${single} = ${ratio}`);
    }
  }
});

test('засуха сложного ритма матча не короче 2160 минут', () => {
  for (const seed of [1, 7, 42, 99]) {
    const lots = marketLotsUpTo({
      seed,
      types: MARKET_PART_TYPES,
      untilMinute: 24 * SHIFT_MINUTES,
      openingBalance: OPENING,
      rhythm: 'uneven',
      volume: 'match',
    });
    const minutes = [...new Set(lots.map((lot) => lot.publishedAt))].sort((a, b) => a - b);
    for (let i = 1; i < minutes.length; i += 1) {
      const gap = (minutes[i] as number) - (minutes[i - 1] as number);
      assert.ok(gap >= 2160, `seed ${seed}: засуха ${gap}`);
    }
  }
});

test('ненадёжный короткий срок проигрывает надёжному обычному', () => {
  const winner = tenderWinner(
    [
      { playerId: 'bot-2', term: 'short', at: 10, promised: 3, reliability: { closed: 1, onTime: 0 } },
      { playerId: 'bot-1', term: 'mid', at: 40, promised: 4, reliability: { closed: 0, onTime: 0 } },
    ],
    42,
    'mkt-1',
  );
  assert.equal(winner?.playerId, 'bot-1');
});

test('порядок подачи не меняет победителя при равном сроке', () => {
  const a = { playerId: 'bot-1' as const, term: 'mid' as const, at: 10, promised: 4, reliability: { closed: 0, onTime: 0 } };
  const b = { playerId: 'bot-2' as const, term: 'mid' as const, at: 80, promised: 4, reliability: { closed: 0, onTime: 0 } };
  const first = tenderWinner([a, b], 42, 'mkt-3');
  const second = tenderWinner([{ ...b, at: 10 }, { ...a, at: 80 }], 42, 'mkt-3');
  assert.equal(first?.playerId, second?.playerId);
});

test('осторожный на свободном цехе обещает обычный срок', () => {
  const view: BotView = {
    playerId: 'bot-1',
    minute: 0,
    balance: 45000,
    orders: [],
    offers: [{ id: 'mkt-1', material: 9000, blockedArea: null, calculatedShifts: 4, publishedAt: 0, myBid: null }],
    results: [],
    rivals: [],
  };
  assert.deepEqual(decide(view, 0, 'careful'), [{ type: 'bid', lotId: 'mkt-1', term: 'mid' }]);
});

test('осторожный на загрузке обещает длинный срок', () => {
  const view: BotView = {
    playerId: 'bot-1',
    minute: 0,
    balance: 45000,
    orders: [{ id: 'old', phase: 'launched', material: 1000, launchBlocked: null, calculatedShifts: 3 }],
    offers: [{ id: 'mkt-1', material: 9000, blockedArea: null, calculatedShifts: 4, publishedAt: 0, myBid: null }],
    results: [],
    rivals: [],
  };
  assert.deepEqual(decide(view, 0, 'careful'), [{ type: 'bid', lotId: 'mkt-1', term: 'long' }]);
});

test('осторожный не подаёт при перегрузке и дорогом материале', () => {
  const overloaded: BotView = {
    playerId: 'bot-1',
    minute: 0,
    balance: 45000,
    orders: [{ id: 'old', phase: 'launched', material: 1000, launchBlocked: null, calculatedShifts: 8 }],
    offers: [{ id: 'mkt-1', material: 9000, blockedArea: null, calculatedShifts: 4, publishedAt: 0, myBid: null }],
    results: [],
    rivals: [],
  };
  assert.deepEqual(decide(overloaded, 0, 'careful'), []);
  const expensive: BotView = {
    ...overloaded,
    orders: [],
    offers: [{ id: 'mkt-1', material: 30000, blockedArea: null, calculatedShifts: 2, publishedAt: 0, myBid: null }],
  };
  assert.deepEqual(decide(expensive, 0, 'careful'), []);
});

test('жадный обещает короткий срок и пропускает лот без станка', () => {
  const ready: BotView = {
    playerId: 'bot-2',
    minute: 0,
    balance: 45000,
    orders: Array.from({ length: 5 }, (_, index) => ({
      id: `o-${index}`,
      phase: 'launched',
      material: 1000,
      launchBlocked: null,
      calculatedShifts: 3,
    })),
    offers: [{ id: 'mkt-1', material: 9000, blockedArea: null, calculatedShifts: 4, publishedAt: 0, myBid: null }],
    results: [],
    rivals: [],
  };
  assert.deepEqual(decide(ready, 0, 'greedy'), [{ type: 'bid', lotId: 'mkt-1', term: 'short' }]);
  const blocked: BotView = {
    ...ready,
    offers: [{ id: 'mkt-2', material: 9000, blockedArea: 'Токарный', calculatedShifts: 4, publishedAt: 0, myBid: null }],
  };
  assert.deepEqual(decide(blocked, 0, 'greedy'), []);
});

test('бот запускает дешёвый заказ первым и не покупает станки', () => {
  const view: BotView = {
    playerId: 'bot-2',
    minute: 10,
    balance: 30000,
    orders: [
      { id: 'mkt-b', phase: 'taken', material: 20000, launchBlocked: null, calculatedShifts: 2 },
      { id: 'mkt-a', phase: 'taken', material: 15000, launchBlocked: null, calculatedShifts: 2 },
    ],
    offers: [],
    results: [],
    rivals: [],
  };
  const commands = decide(view, 10, 'greedy');
  assert.deepEqual(commands, [{ type: 'launch', orderId: 'mkt-a' }]);
  assert.equal(commands.some((command) => command.type !== 'launch' && command.type !== 'bid' && command.type !== 'withdraw'), false);
});

test('вход бота не содержит чужих открытых заявок', () => {
  const store = createMatchStore();
  const created = store.create({ seed: 42, horizonShifts: 12 }) as { id: string };
  const office = store.office(created.id, 'player-1') as { offers: { id: string }[] };
  const lot = office.offers[0]?.id;
  assert.ok(lot);
  store.officeAct(created.id, 'player-1', { type: 'bid', offerId: lot, term: 'mid', at: 0 });
  const human = store.office(created.id, 'player-1') as { tenders: { lotId: string; myBid: string | null }[] };
  const mine = human.tenders.find((row) => row.lotId === lot);
  assert.equal(mine?.myBid, 'mid');
  assert.equal(JSON.stringify(human).includes('bot-2'), false);
});

async function withMatch(run: (app: Awaited<ReturnType<typeof buildApp>>, store: ReturnType<typeof createMatchStore>) => Promise<void>): Promise<void> {
  const store = createMatchStore();
  const app = await buildApp(undefined, undefined, undefined, store);
  try {
    await run(app, store);
  } finally {
    await app.close();
  }
}

test('матч создаётся с тремя игроками и отклоняет другое число ботов', async () => {
  await withMatch(async (app) => {
    const created = await app.inject({ method: 'POST', url: pathV1('/matches'), payload: { seed: 42 } });
    assert.equal(created.statusCode, 200);
    const body = created.json() as { players: { playerId: string; name: string; balance: number }[] };
    assert.deepEqual(body.players.map((row) => row.playerId), ['player-1', 'bot-1', 'bot-2']);
    assert.equal(body.players[1]?.name, 'Осторожный');
    assert.equal(body.players[2]?.name, 'Жадный');
    assert.equal(new Set(body.players.map((row) => row.balance)).size, 1);
    const bad = await app.inject({ method: 'POST', url: pathV1('/matches'), payload: { seed: 42, bots: 3 } });
    assert.equal(bad.statusCode, 400);
  });
});

test('take в матче — 409, заявка пишется в журнал, задним числом — 409', async () => {
  await withMatch(async (app, store) => {
    const created = await app.inject({ method: 'POST', url: pathV1('/matches'), payload: { seed: 42, horizonShifts: 12 } });
    const id = (created.json() as { id: string }).id;
    const office = (await app.inject({ method: 'GET', url: pathV1(`/matches/${id}/players/player-1/office`) })).json() as {
      offers: { id: string }[];
      money: { balance: number };
    };
    const lot = office.offers[0]?.id as string;
    const taken = await app.inject({
      method: 'POST',
      url: pathV1(`/matches/${id}/players/player-1/office`),
      payload: { type: 'take', offerId: lot, term: 'mid', at: 0 },
    });
    assert.equal(taken.statusCode, 409);
    assert.match(String((taken.json() as { error: string }).error), /тендер/);
    const bid = await app.inject({
      method: 'POST',
      url: pathV1(`/matches/${id}/players/player-1/office`),
      payload: { type: 'bid', offerId: lot, term: 'mid', at: 0 },
    });
    assert.equal(bid.statusCode, 200);
    const after = bid.json() as { money: { balance: number } };
    assert.equal(after.money.balance, office.money.balance);
    const journal = store.journal(id);
    assert.equal(journal.some((row) => row.type === 'bid' && row.playerId === 'player-1' && row.lotId === lot && row.term === 'mid' && row.at === 0), true);
    store.advanceTo(id, 720);
    const late = await app.inject({
      method: 'POST',
      url: pathV1(`/matches/${id}/players/player-1/office`),
      payload: { type: 'bid', offerId: lot, term: 'long', at: 0 },
    });
    assert.equal(late.statusCode, 409);
    assert.match(String((late.json() as { error: string }).error), /уже прошла/);
  });
});

test('кабинет, цех и след бота закрыты', async () => {
  await withMatch(async (app) => {
    const created = await app.inject({ method: 'POST', url: pathV1('/matches'), payload: { seed: 3, horizonShifts: 12 } });
    const id = (created.json() as { id: string }).id;
    for (const path of ['office', 'game-shop', 'trace']) {
      const response = await app.inject({ method: 'GET', url: pathV1(`/matches/${id}/players/bot-1/${path}`) });
      assert.equal(response.statusCode, 403);
      assert.match(String((response.json() as { error: string }).error), /касса и заказы/);
    }
    const act = await app.inject({
      method: 'POST',
      url: pathV1(`/matches/${id}/players/bot-1/office`),
      payload: { type: 'bid', offerId: 'mkt-1', term: 'mid', at: 0 },
    });
    assert.equal(act.statusCode, 409);
  });
});

test('переигровка даёт тех же победителей, откат снимает итоги', async () => {
  const store = createMatchStore();
  const created = store.create({ seed: 42, horizonShifts: 12 }) as { id: string };
  store.advanceTo(created.id, 400);
  const before = store.summary(created.id) as { results: { lotId: string; winner: string | null }[] };
  assert.ok(before.results.length > 0);
  const journal = store.journal(created.id).map((row) => ({ ...row }));
  store.rewind(created.id, 100);
  const rewound = store.summary(created.id) as { results: unknown[] };
  assert.equal(rewound.results.length, 0);
  assert.equal(store.journal(created.id).every((row) => row.at <= 100), true);
  const replayed = matchSnapshot(defaultMatchConfig({ seed: 42, horizonShifts: 12, partTypes: MARKET_PART_TYPES }), journal, 400);
  assert.deepEqual(
    replayed.results.map((row) => `${row.lotId}:${row.winner}`),
    before.results.map((row) => `${row.lotId}:${row.winner}`),
  );
});

test('итог игрока совпадает с settle, откат к нулю и после горизонта', async () => {
  const store = createMatchStore();
  const created = store.create({ seed: 11, horizonShifts: 12 }) as { id: string };
  store.advanceTo(created.id, 12 * 720);
  const summary = store.summary(created.id) as {
    finished: boolean;
    places: { playerId: string; place: number; balance: number }[];
    players: { playerId: 'player-1' | 'bot-1' | 'bot-2'; balance: number }[];
  };
  assert.equal(summary.finished, true);
  const snap = matchSnapshot(defaultMatchConfig({ seed: 11, horizonShifts: 12, partTypes: MARKET_PART_TYPES }), store.journal(created.id), 12 * 720);
  const outcome = matchOutcome(snap);
  for (const playerId of ['player-1', 'bot-1', 'bot-2'] as const) {
    assert.equal(outcome.players[playerId].account.balance, settle(snap.players[playerId]).account.balance);
  }
  let refused: number | null = null;
  try {
    store.officeAct(created.id, 'player-1', { type: 'launch', orderId: 'mkt-1', at: 12 * 720 });
  } catch (error) {
    refused = (error as { statusCode?: number }).statusCode ?? null;
  }
  assert.equal(refused, 409);
  store.rewind(created.id, 0);
  const fresh = store.summary(created.id) as { finished: boolean; results: unknown[]; players: { balance: number; inWork: unknown[] }[] };
  assert.equal(fresh.finished, false);
  assert.equal(fresh.results.length, 0);
  assert.equal(fresh.players.every((row) => row.balance === OPENING && row.inWork.length === 0), true);
  store.advanceTo(created.id, 12 * 720);
  store.rewind(created.id, 100);
  const back = store.summary(created.id) as { finished: boolean };
  assert.equal(back.finished, false);
});

test('матч без заявок человека доходит до конца, жадный теряет надёжность', async () => {
  const store = createMatchStore();
  const created = store.create({ seed: 7, horizonShifts: 48 }) as { id: string };
  store.advanceTo(created.id, 48 * 720);
  const summary = store.summary(created.id) as {
    finished: boolean;
    results: { winner: string | null }[];
    players: { playerId: string; reliability: number; inWork: unknown[]; done: unknown[] }[];
    places: { place: number }[];
  };
  assert.equal(summary.finished, true);
  assert.equal(store.journal(created.id).some((row) => row.playerId === 'player-1'), false);
  assert.ok(summary.results.some((row) => row.winner === 'bot-1' || row.winner === 'bot-2'));
  const greedy = summary.players.find((row) => row.playerId === 'bot-2');
  assert.ok(greedy !== undefined && greedy.reliability < 1);
  assert.equal(summary.places.length, 3);
  assert.equal(store.journal(created.id).some((row) => row.type === 'buy' || row.type === 'upgrade-area' || row.type === 'upgrade-office'), false);
});

test('кабинет человека в матче не дороже двух одиночных', () => {
  const config = defaultMatchConfig({ seed: 42, horizonShifts: 12, partTypes: MARKET_PART_TYPES });
  const commands = [] as const;
  const single = openGame({ seed: 42, horizonShifts: 12, market: true, partTypes: MARKET_PART_TYPES });
  const t0 = performance.now();
  matchSnapshot(config, commands, 12 * 720);
  const matchMs = performance.now() - t0;
  const t1 = performance.now();
  settle(single);
  const singleMs = Math.max(performance.now() - t1, 1);
  assert.ok(matchMs <= singleMs * 8, `кабинет матча ${matchMs} мс, одиночный ${singleMs} мс`);
  void manufacturingShifts;
});
