/**
 * Переигровка через API: запрет прошлого, откат, сценарии.
 *
 * Проверяется живой сервер в процессе (`app.inject`), а не заглушки: важно, что
 * обрезка накопителей сессии действительно происходит, а не только модель
 * считает правильные числа.
 */
import assert from 'node:assert/strict';
import test from 'node:test';

import { buildApp } from '../api/server.ts';
import { createSessionStore } from '../api/sessions.ts';
import { createClient } from '../api-client/client.ts';
import { pathV1 } from '../api/version.ts';

interface Kit {
  readonly app: Awaited<ReturnType<typeof buildApp>>;
  readonly id: string;
  close(): Promise<void>;
}

/** Партия игры с бесконечным горизонтом: откат нужен именно ей. */
async function kit(seed = 42): Promise<Kit> {
  const app = await buildApp();
  const created = await app.inject({
    method: 'POST',
    url: pathV1('/sessions'),
    payload: { seed, level: 'clean', overlay: 'none', endless: true },
  });
  const id = (created.json() as { id: string }).id;
  return { app, id, close: async () => { await app.close(); } };
}

async function advance(k: Kit, times: number): Promise<void> {
  for (let index = 0; index < times; index += 1) {
    await k.app.inject({ method: 'POST', url: pathV1(`/sessions/${k.id}/advance`) });
  }
}

async function act(k: Kit, body: Record<string, unknown>): Promise<{ code: number; body: unknown }> {
  const response = await k.app.inject({
    method: 'POST',
    url: pathV1(`/sessions/${k.id}/office`),
    payload: body,
  });
  return { code: response.statusCode, body: response.json() };
}

async function rewind(k: Kit, to: number): Promise<{ code: number; body: Record<string, unknown> }> {
  const response = await k.app.inject({
    method: 'POST',
    url: pathV1(`/sessions/${k.id}/rewind`),
    payload: { to },
  });
  return { code: response.statusCode, body: response.json() as Record<string, unknown> };
}

async function scenarios(k: Kit): Promise<readonly Record<string, unknown>[]> {
  const response = await k.app.inject({ method: 'GET', url: pathV1(`/sessions/${k.id}/scenarios`) });
  return (response.json() as { scenarios: readonly Record<string, unknown>[] }).scenarios;
}

test('решение задним числом отклоняется с причиной', async () => {
  const k = await kit();
  try {
    await advance(k, 3);
    const result = await act(k, { type: 'take', offerId: 'offer-1', term: 'short', at: 0 });
    assert.equal(result.code, 409);
    const text = JSON.stringify(result.body);
    assert.match(text, /уже прошла/, 'причина названа');
    assert.match(text, /откатитесь назад/, 'и сказано, что делать');
  } finally {
    await k.close();
  }
});

test('решение в текущей смене проходит', async () => {
  const k = await kit();
  try {
    await advance(k, 3);
    const result = await act(k, { type: 'take', offerId: 'offer-1', term: 'short', at: 2200 });
    assert.equal(result.code, 200);
  } finally {
    await k.close();
  }
});

test('прошлое не переписывается: событие не появляется в минуте 0', async () => {
  const k = await kit();
  try {
    await advance(k, 3);
    await act(k, { type: 'take', offerId: 'offer-1', term: 'short', at: 0 });
    const movement = await k.app.inject({ method: 'GET', url: pathV1(`/sessions/${k.id}/movement`) });
    const body = movement.json() as { events: readonly { at: number; type: string }[] };
    const atZero = body.events.filter((event) => event.at === 0);
    assert.equal(atZero.length, 0, 'в нулевой минуте событий нет');
  } finally {
    await k.close();
  }
});

test('откат стирает решения правее и оставляет левее', async () => {
  const k = await kit();
  try {
    // Смена 3 — граница 2160: минуты 2200+ допустимы, прошлое не задевается.
    await advance(k, 3);
    await act(k, { type: 'take', offerId: 'offer-1', term: 'short', at: 2200 });
    await act(k, { type: 'take', offerId: 'offer-2', term: 'short', at: 3000 });
    await act(k, { type: 'take', offerId: 'offer-3', term: 'short', at: 4000 });
    const result = await rewind(k, 3000);
    assert.equal(result.code, 200);
    assert.equal(result.body.kept, 2, 'решения до 3000 включительно');
    assert.equal(result.body.dropped, 1, 'одно правее');
  } finally {
    await k.close();
  }
});

test('откат сохраняет сценарий сам, без подтверждения', async () => {
  const k = await kit();
  try {
    await advance(k, 3);
    await act(k, { type: 'take', offerId: 'offer-1', term: 'short', at: 2200 });
    await act(k, { type: 'take', offerId: 'offer-2', term: 'short', at: 4000 });
    const result = await rewind(k, 2200);
    assert.equal(result.code, 200);
    const saved = result.body.scenario as Record<string, unknown> | null;
    assert.ok(saved !== null, 'сценарий создан');
    // В теле ответа сценарий несёт сами решения; счётчик — в строке списка.
    const dropped = saved!.dropped as readonly unknown[];
    assert.equal(dropped.length, 1, 'в сценарии стёртое решение');
    assert.equal((await scenarios(k)).length, 1);
  } finally {
    await k.close();
  }
});

test('пустой откат сценария не создаёт', async () => {
  const k = await kit();
  try {
    await advance(k, 3);
    await act(k, { type: 'take', offerId: 'offer-1', term: 'short', at: 2200 });
    const result = await rewind(k, 5000);
    assert.equal(result.code, 200);
    assert.equal(result.body.scenario, null, 'терять нечего — сценария нет');
    assert.equal((await scenarios(k)).length, 0);
  } finally {
    await k.close();
  }
});

test('откат до нуля: чистый старт', async () => {
  const k = await kit();
  try {
    await advance(k, 3);
    await act(k, { type: 'take', offerId: 'offer-1', term: 'short', at: 2200 });
    await act(k, { type: 'take', offerId: 'offer-2', term: 'short', at: 2300 });
    const result = await rewind(k, 0);
    assert.equal(result.code, 200);
    assert.equal(result.body.shift, 0, 'партия на нулевой смене');
    assert.equal(result.body.kept, 0, 'решений не осталось');
    const office = result.body.office as { orders: readonly unknown[] };
    assert.equal(office.orders.length, 0, 'кабинет пуст');
  } finally {
    await k.close();
  }
});

test('откат за горизонт отклоняется', async () => {
  const k = await kit();
  try {
    await advance(k, 2);
    await act(k, { type: 'take', offerId: 'offer-1', term: 'short', at: 1500 });
    const result = await rewind(k, 999_999);
    assert.equal(result.code, 409);
    assert.match(JSON.stringify(result.body), /за горизонтом/);
  } finally {
    await k.close();
  }
});

test('откат без решений отклоняется с причиной', async () => {
  const k = await kit();
  try {
    const result = await rewind(k, 0);
    assert.equal(result.code, 409);
    assert.match(JSON.stringify(result.body), /нечего/);
  } finally {
    await k.close();
  }
});

test('сценарий удаляется по идентификатору, соседи целы', async () => {
  const k = await kit();
  try {
    await advance(k, 3);
    await act(k, { type: 'take', offerId: 'offer-1', term: 'short', at: 2200 });
    await act(k, { type: 'take', offerId: 'offer-2', term: 'short', at: 4000 });
    await rewind(k, 2200);
    await act(k, { type: 'take', offerId: 'offer-3', term: 'short', at: 2300 });
    await act(k, { type: 'take', offerId: 'offer-4', term: 'short', at: 2500 });
    await rewind(k, 2300);

    const list = await scenarios(k);
    assert.equal(list.length, 2);
    const first = String(list[0]!.id);
    const removed = await k.app.inject({
      method: 'DELETE',
      url: pathV1(`/sessions/${k.id}/scenarios/${first}`),
    });
    assert.equal(removed.statusCode, 200);
    const after = await scenarios(k);
    assert.equal(after.length, 1, 'один сценарий остался');
    assert.notEqual(String(after[0]!.id), first, 'удалён именно выбранный');
  } finally {
    await k.close();
  }
});

test('удаление несуществующего сценария — 404', async () => {
  const k = await kit();
  try {
    const response = await k.app.inject({
      method: 'DELETE',
      url: pathV1(`/sessions/${k.id}/scenarios/нет-такого`),
    });
    assert.equal(response.statusCode, 404);
  } finally {
    await k.close();
  }
});

test('после отката партия продолжается: новые решения проходят', async () => {
  const k = await kit();
  try {
    await advance(k, 3);
    await act(k, { type: 'take', offerId: 'offer-1', term: 'short', at: 2200 });
    await act(k, { type: 'take', offerId: 'offer-2', term: 'short', at: 4000 });
    await rewind(k, 2200);
    // Тот же заказ, но другой срок: путь изменился.
    const again = await act(k, { type: 'take', offerId: 'offer-2', term: 'long', at: 2300 });
    assert.equal(again.code, 200, 'после отката решение принимается');
    const office = again.body as { orders: readonly { id: string }[] };
    assert.ok(office.orders.some((order) => order.id === 'offer-2'), 'заказ в партии');
  } finally {
    await k.close();
  }
});

test('откат не меняет seed партии', async () => {
  const k = await kit(77);
  try {
    await advance(k, 3);
    await act(k, { type: 'take', offerId: 'offer-1', term: 'short', at: 2200 });
    await rewind(k, 2200);
    const view = await k.app.inject({ method: 'GET', url: pathV1(`/sessions/${k.id}`) });
    assert.equal((view.json() as { seed: number }).seed, 77);
  } finally {
    await k.close();
  }
});

test('откат пересобирает поток событий смен', async () => {
  // Поток событий (session.events) — отдельная от движения лента: её читают
  // подписчики. Замер: до отката в потоке смены [1,2,3], после отката в 2200 —
  // пусто, потому что партия возвращается на смену 3 и смены будут прожиты заново.
  const store = createSessionStore();
  const created = store.create({ seed: 42, level: 'clean', overlay: 'none', endless: true });
  const id = created.id;

  for (let index = 0; index < 3; index += 1) {
    store.advance(id);
  }
  store.officeAct(id, { type: 'take', offerId: 'offer-1', term: 'short', at: 2200 });
  store.officeAct(id, { type: 'take', offerId: 'offer-2', term: 'short', at: 4000 });

  const drain = (): { at: number; type: string; payload?: { shift?: number } }[] => {
    const events: { at: number; type: string; payload?: { shift?: number } }[] = [];
    store.attach(id, { send: (text: string) => { events.push(JSON.parse(text)); }, close: () => {} } as never, 0);
    return events;
  };

  const before = drain();
  const shiftsBefore = before.filter((event) => event.type === 'shift-started').map((event) => event.payload?.shift);
  assert.deepEqual(shiftsBefore, [1, 2, 3], 'до отката прожиты смены 1..3');

  store.rewind(id, 2200);

  const after = drain();
  const shiftsAfter = after.filter((event) => event.type === 'shift-started').map((event) => event.payload?.shift);
  // Поток пересобран: события прожитых смен относились к стёртой ветке.
  assert.equal(shiftsAfter.length, 0, 'поток пуст: смены будут прожиты заново');
});

test('клиент умеет откат, список и удаление сценариев', async () => {
  // Методы клиента — ручной код, генератор их не создаёт. Проверяем через
  // транспорт поверх app.inject: клиент не знает, что за ним Fastify.
  const app = await buildApp();
  try {
    const transport = async (input: string, init?: { method?: string; headers?: Record<string, string>; body?: string }) => {
      const response = await app.inject({
        method: (init?.method ?? 'GET') as 'GET' | 'POST' | 'DELETE',
        url: input.replace(/^https?:\/\/[^/]+/, ''),
        ...(init?.body === undefined ? {} : { payload: init.body, headers: init.headers ?? {} }),
      });
      return {
        status: response.statusCode,
        headers: { get: (name: string) => (response.headers[name.toLowerCase()] as string | null) ?? null },
        text: async () => response.body,
        json: async () => response.json(),
      };
    };
    const client = createClient({ baseUrl: 'http://test', transport: transport as never });
    const session = await client.createSession({ seed: 42, level: 'clean', overlay: 'none', endless: true });
    for (let index = 0; index < 3; index += 1) {
      await client.advance(session.id);
    }
    await client.officeAct(session.id, { type: 'take', offerId: 'offer-1', term: 'short', at: 2200 });
    await client.officeAct(session.id, { type: 'take', offerId: 'offer-2', term: 'short', at: 4000 });

    const rewound = await client.rewind(session.id, 2200);
    assert.equal(rewound.dropped, 1, 'одно решение стёрто');

    const list = await client.scenarios(session.id);
    assert.equal(list.scenarios.length, 1, 'сценарий в списке');
    const scenarioId = list.scenarios[0]!.id;

    const removed = await client.deleteScenario(session.id, scenarioId);
    assert.equal(removed.removed, scenarioId, 'удалён именно он');
  } finally {
    await app.close();
  }
});
