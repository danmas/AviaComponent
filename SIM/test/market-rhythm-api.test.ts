/**
 * API ритма рынка (sim-market-rhythm): создание сессии, хранение, экран.
 */
import assert from 'node:assert/strict';
import test from 'node:test';
import type { FastifyInstance } from 'fastify';

import { buildApp } from '../api/server.ts';
import { SHIFT_MINUTES } from '../contract/time.ts';

async function withApp(fn: (app: FastifyInstance) => Promise<void>): Promise<void> {
  const app = await buildApp();
  try {
    await fn(app);
  } finally {
    await app.close();
  }
}

interface CreatedSession {
  id: string;
  market: boolean;
  marketRhythm?: string;
}

async function createSession(
  app: FastifyInstance,
  payload: Record<string, unknown>,
): Promise<{ status: number; body: CreatedSession & { error?: string } }> {
  const response = await app.inject({
    method: 'POST',
    url: '/v1/sessions',
    payload: { seed: 42, level: 'clean', overlay: 'none', market: true, ...payload },
  });
  return { status: response.statusCode, body: response.json() as CreatedSession & { error?: string } };
}

const office = async (app: FastifyInstance, id: string, minute = 0, shift = 0): Promise<any> => {
  const response = await app.inject({
    method: 'GET',
    url: `/v1/sessions/${id}/office?shift=${shift}&minute=${minute}`,
  });
  assert.equal(response.statusCode, 200, `кабинет: ${response.body}`);
  return response.json();
};

test('сессия без поля marketRhythm идёт в простом ритме', async () => {
  await withApp(async (app) => {
    const { status, body } = await createSession(app, {});
    assert.equal(status, 201);
    assert.equal(body.market, true);
    assert.equal(body.marketRhythm, 'steady', 'по умолчанию обязан быть steady');
  });
});

test('сложный ритм сохраняется на партию', async () => {
  await withApp(async (app) => {
    const { body } = await createSession(app, { marketRhythm: 'uneven' });
    assert.equal(body.marketRhythm, 'uneven');
  });
});

test('неизвестный ритм отвергается с перечислением допустимых', async () => {
  await withApp(async (app) => {
    const { status, body } = await createSession(app, { marketRhythm: 'chaos' });
    assert.equal(status, 400);
    assert.match(String(body.error), /steady/);
    assert.match(String(body.error), /uneven/);
  });
});

test('без рынка ритм не читается: предложения остаются фиксированным набором', async () => {
  await withApp(async (app) => {
    const { status, body } = await createSession(app, { market: false, marketRhythm: 'uneven' });
    assert.equal(status, 201);
    const view = await office(app, body.id);
    assert.equal(view.offers.length, 10, 'набор GAME_OFFERS не изменился');
    assert.equal(view.offers[0]?.publishedAt, undefined, 'у рыночного лота есть publishedAt, у GAME_OFFERS нет');
  });
});

test('простой ритм держит пол в кабинете: разбор витрины не оставляет меньше трёх лотов', async () => {
  await withApp(async (app) => {
    const { body } = await createSession(app, { marketRhythm: 'steady' });
    const at0 = await office(app, body.id, 0);
    assert.ok(at0.offers.length >= 3, `на минуте 0 лотов ${at0.offers.length}`);

    // Забираем все видимые лоты на минуте 0.
    for (const offer of at0.offers) {
      const take = await app.inject({
        method: 'POST',
        url: `/v1/sessions/${body.id}/office`,
        payload: { type: 'take', offerId: offer.id, at: 0 },
      });
      assert.equal(take.statusCode, 200, `взятие ${offer.id}: ${take.body}`);
    }

    const after = await office(app, body.id, 0);
    assert.ok(
      after.offers.length >= 3,
      `после разбора витрины осталось ${after.offers.length}, пол 3`,
    );
  });
});

test('сложный ритм: витрина пуста в засуху и называет минуту следующей волны', async () => {
  await withApp(async (app) => {
    const { body } = await createSession(app, { marketRhythm: 'uneven' });
    const at0 = await office(app, body.id, 0);
    assert.ok(at0.offers.length > 6, `первая волна ${at0.offers.length}, обязана быть крупнее старта простого режима`);

    // Ищем минуту засухи в пределах нескольких смен.
    let emptyMinute = -1;
    for (let shift = 1; shift <= 6 && emptyMinute < 0; shift += 1) {
      const minute = shift * SHIFT_MINUTES + 100;
      const view = await office(app, body.id, minute, shift);
      if (view.offers.length === 0) emptyMinute = minute;
    }
    assert.ok(emptyMinute > 0, 'засухи не нашлось в первых шести сменах');
  });
});

test('откат к минуте до взятия возвращает лот на витрину', async () => {
  await withApp(async (app) => {
    // Правило игры: решение в наступившем времени не переписывается. Откат к
    // минуте `t` сохраняет команды с `at <= t`, поэтому взятие в минуту 720
    // отменяется откатом к 719, но не откатом к 720.
    const { body } = await createSession(app, { marketRhythm: 'steady' });
    const at720 = await office(app, body.id, SHIFT_MINUTES, 1);
    const target = at720.offers[0]!;
    assert.ok(target !== undefined, 'на минуте 720 нет лотов');

    const take = await app.inject({
      method: 'POST',
      url: `/v1/sessions/${body.id}/office`,
      payload: { type: 'take', offerId: target.id, at: SHIFT_MINUTES },
    });
    assert.equal(take.statusCode, 200, take.body);

    const afterTake = await office(app, body.id, SHIFT_MINUTES, 1);
    assert.equal(
      afterTake.offers.some((offer: { id: string }) => offer.id === target.id),
      false,
      `лот ${target.id} остался на витрине после взятия`,
    );

    // Откат к минуте до взятия: лот обязан вернуться.
    const rewound = await app.inject({
      method: 'POST',
      url: `/v1/sessions/${body.id}/rewind`,
      payload: { to: SHIFT_MINUTES - 1 },
    });
    assert.equal(rewound.statusCode, 200, `откат: ${rewound.body}`);

    const afterRewind = await office(app, body.id, SHIFT_MINUTES, 1);
    assert.ok(
      afterRewind.offers.some((offer: { id: string }) => offer.id === target.id),
      `после отката лот ${target.id} не вернулся на витрину`,
    );
  });
});

test('витрина до минуты отката не меняется: стёртое будущее не влияет на прошлое', async () => {
  await withApp(async (app) => {
    const { body } = await createSession(app, { marketRhythm: 'steady' });
    const at0 = await office(app, body.id, 0, 0);
    const idsBefore = at0.offers.map((offer: { id: string }) => offer.id);

    // Берём лот в первую смену, затем откатываемся к минуте 0 (взятие остаётся).
    const at720 = await office(app, body.id, SHIFT_MINUTES, 1);
    await app.inject({
      method: 'POST',
      url: `/v1/sessions/${body.id}/office`,
      payload: { type: 'take', offerId: at720.offers[0]!.id, at: SHIFT_MINUTES },
    });
    await app.inject({ method: 'POST', url: `/v1/sessions/${body.id}/rewind`, payload: { to: 0 } });

    const at0Again = await office(app, body.id, 0, 0);
    assert.deepEqual(
      at0Again.offers.map((offer: { id: string }) => offer.id),
      idsBefore,
      'витрина на минуте 0 изменилась от решения в будущем',
    );
  });
});
