/**
 * Срез игрового цеха отдаётся отдельно от стенда и только на границе смены.
 * Подмена shopAt на стендовый срез или снятие проверки границы роняет эти тесты.
 */
import assert from 'node:assert/strict';
import test from 'node:test';

import { buildApp } from '../api/server.ts';
import { pathV1 } from '../api/version.ts';
import { openGame, shopAt } from '../run/game.ts';

const STAND_ORDERS = ['order-1', 'order-2', 'order-3', 'order-4'];

interface ShopBody {
  readonly reality: {
    readonly batches: readonly { readonly id: string; readonly orderId: string }[];
    readonly operations: readonly { readonly status: string; readonly missing: readonly string[] }[];
    readonly areas: readonly { readonly id: string }[];
    readonly resources: readonly { readonly id: string }[];
  };
}

function boundaryMessage(): string {
  try {
    // Минута внутри горизонта больше не отказ; за горизонтом — отказ.
    shopAt(openGame(), 99999);
  } catch (error) {
    return error instanceof Error ? error.message : '';
  }
  return '';
}

test('пустая партия даёт пустой цех, запуск игрока не приносит стенд', async () => {
  // Правило «только граница смены» снято в sim-shop-realtime: срез идёт на любой минуте.
  assert.equal(boundaryMessage(), 'Срез цеха игры вне горизонта.');
  const app = await buildApp();
  try {
    const created = await app.inject({
      method: 'POST',
      url: pathV1('/sessions'),
      payload: { seed: 42, level: 'clean', overlay: 'none' },
    });
    const id = (created.json() as { id: string }).id;
    const empty = await app.inject({ method: 'GET', url: pathV1(`/sessions/${id}/game-shop?shift=0`) });
    assert.equal(empty.statusCode, 200);
    const emptyBody = empty.json() as ShopBody;
    assert.equal(emptyBody.reality.batches.length, 0);
    assert.equal(emptyBody.reality.operations.length, 0);
    assert.ok(emptyBody.reality.areas.length > 0);
    assert.ok(emptyBody.reality.resources.length > 0);

    // Минута внутри горизонта больше не отказ: срез снимается на любой минуте.
    const middle = await app.inject({ method: 'GET', url: pathV1(`/sessions/${id}/game-shop?minute=100`) });
    assert.equal(middle.statusCode, 200);
    // Отказ остался только за горизонтом.
    const refused = await app.inject({ method: 'GET', url: pathV1(`/sessions/${id}/game-shop?minute=99999`) });
    assert.equal(refused.statusCode, 400);
    assert.equal((refused.json() as { error: string }).error, boundaryMessage());

    await app.inject({
      method: 'POST',
      url: pathV1(`/sessions/${id}/office`),
      payload: { type: 'take', offerId: 'offer-3', term: 'long', at: 0 },
    });
    await app.inject({
      method: 'POST',
      url: pathV1(`/sessions/${id}/office`),
      payload: { type: 'launch', orderId: 'offer-3', at: 0 },
    });
    const game = await app.inject({ method: 'GET', url: pathV1(`/sessions/${id}/game-shop?shift=0`) });
    assert.equal(game.statusCode, 200);
    const gameBody = game.json() as ShopBody;
    assert.ok(gameBody.reality.batches.some((batch) => batch.id === 'offer-3-п1'));
    for (const batch of gameBody.reality.batches) {
      assert.equal(STAND_ORDERS.includes(batch.orderId), false, batch.orderId);
    }
    const operation = gameBody.reality.operations[0];
    assert.ok(operation !== undefined);
    assert.equal(typeof operation.status, 'string');
    assert.ok(Array.isArray(operation.missing));

    const stand = await app.inject({ method: 'GET', url: pathV1(`/sessions/${id}/shop`) });
    const standBody = stand.json() as ShopBody;
    assert.ok(standBody.reality.batches.some((batch) => batch.orderId === 'order-1'));
  } finally {
    await app.close();
  }
});
