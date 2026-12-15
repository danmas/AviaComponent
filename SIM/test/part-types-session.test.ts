/**
 * Каталог партии совпадает с типами, по которым идут заказы.
 *
 * Замер до правки: `/part-types` отдавал `тип-1/2/3`, а рынок шёл по
 * `Т`, `Ф`, `Т-Ф`. Совпадение — ноль из восьми, дорожек на схеме не было.
 */
import assert from 'node:assert/strict';
import test from 'node:test';

import { MARKET_PART_TYPES } from '../plant/catalog.ts';
import { createSessionStore } from '../api/sessions.ts';
import { buildApp } from '../api/server.ts';

test('партия с рынком отдаёт типы рынка', async () => {
  const store = createSessionStore();
  const session = store.create({ seed: 42, level: 'clean', overlay: 'none', market: true });
  const app = await buildApp(store);
  const response = await app.inject({ method: 'GET', url: `/v1/part-types?session=${session.id}` });
  assert.equal(response.statusCode, 200);
  const body = response.json() as { types: { id: string }[] };
  const ids = new Set(body.types.map((type) => type.id));
  for (const type of MARKET_PART_TYPES) {
    assert.ok(ids.has(type.id), `тип ${type.id} есть в ответе`);
  }
  await app.close();
});

test('запрос без партии отдаёт каталог, не рынок', async () => {
  const app = await buildApp();
  const response = await app.inject({ method: 'GET', url: '/v1/part-types' });
  assert.equal(response.statusCode, 200);
  const body = response.json() as { source: string; types: { id: string; route: unknown[] }[] };
  assert.notEqual(body.source, 'session');
  assert.ok(body.types.every((type) => Array.isArray(type.route)));
  assert.ok(!body.types.some((type) => type.id === 'Т-Ф'), 'без партии рынка нет');
  await app.close();
});

test('каждый тип заказа партии есть в /part-types', async () => {
  const store = createSessionStore();
  const session = store.create({ seed: 42, level: 'clean', overlay: 'none', market: true });
  const office = store.office(session.id, 0) as { offers: { lines?: { typeId: string }[] }[] };
  const app = await buildApp(store);
  const response = await app.inject({ method: 'GET', url: `/v1/part-types?session=${session.id}` });
  const ids = new Set((response.json() as { types: { id: string }[] }).types.map((type) => type.id));
  for (const offer of office.offers) {
    for (const line of offer.lines ?? []) {
      assert.ok(ids.has(line.typeId), `заказ ссылается на ${line.typeId}, каталог его знает`);
    }
  }
  await app.close();
});
