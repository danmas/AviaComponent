/**
 * Рабочие места ролей и этап на своде. Цех не читается.
 */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';

import { buildApp } from '../../api/server.ts';
import { pathV1 } from '../../api/version.ts';
import { deskDuty, loadWork, preparationRows, workplacesOf } from '../src/lib/preparation.ts';
import { screenParams, screenSearch } from '../src/lib/params.ts';

const SRC = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../src');

test('этап на своде идёт после показателей, цех не читается', () => {
  const screen = fs.readFileSync(path.join(SRC, 'screens', 'DashboardScreen.tsx'), 'utf8');
  const work = fs.readFileSync(path.join(SRC, 'screens', 'WorkScreen.tsx'), 'utf8');
  const loader = fs.readFileSync(path.join(SRC, 'lib', 'preparation.ts'), 'utf8');
  assert.ok(screen.indexOf('data-block="metrics"') < screen.indexOf('data-block="preparation"'));
  assert.ok(screen.indexOf('data-block="preparation"') < screen.indexOf('data-block="areas"'));
  assert.equal(work.includes('shop'), false);
  assert.equal(loader.includes('shop('), false);
  assert.equal(loader.includes('/shop'), false);
});

test('три рабочих места называют долг роли по этапу', () => {
  const roles = {
    records: [
      { kind: 'order', ref: 'order-open', stage: 'in-norms', stageLabel: 'в нормах' },
      { kind: 'order', ref: 'order-1', stage: 'in-production', stageLabel: 'в производстве' },
      { kind: 'norm', ref: 'order-1:op' },
    ],
  };
  const desks = workplacesOf(roles);
  assert.deepEqual(desks.technologist.map((row) => row.duty), ['структура и ТП закрыты', 'структура и ТП закрыты']);
  assert.deepEqual(desks.normer.map((row) => row.duty), ['проставить нормы', 'нормы закрыты']);
  assert.deepEqual(desks.pdo.map((row) => row.duty), ['запуск ещё закрыт', 'запуск уже был']);
  assert.equal(deskDuty('pdo', 'received'), 'принять заявку');
  assert.equal(deskDuty('pdo', 'ready'), 'запустить');
  assert.equal(deskDuty('technologist', 'received'), 'сначала приём ПДО');
  assert.equal(screenParams('?view=work&shift=4&overlay=incoming').view, 'work');
  assert.equal(
    screenSearch({ shift: 4, mode: 'now', overlay: 'incoming', level: 'clean', seed: 42, view: 'shop', minute: null }, 'work'),
    '?view=work&shift=4&level=clean&overlay=incoming&seed=42',
  );
});

test('смена 4 incoming: свод называет этап order-5, рабочие места не ходят в цех', async () => {
  const app = await buildApp();
  try {
    const created = await app.inject({
      method: 'POST',
      url: pathV1('/sessions'),
      payload: { seed: 42, level: 'clean', overlay: 'incoming' },
    });
    assert.equal(created.statusCode, 201, created.body);
    const id = (created.json() as { id: string }).id;
    for (let step = 0; step < 4; step += 1) {
      assert.equal((await app.inject({ method: 'POST', url: pathV1(`/sessions/${id}/advance`) })).statusCode, 200);
    }
    const calls: string[] = [];
    const session = async (sessionId: string, shift?: number) => {
      calls.push(`session:${shift ?? 'none'}`);
      const response = await app.inject({ method: 'GET', url: pathV1(`/sessions/${sessionId}?shift=${shift ?? 0}`) });
      return response.json();
    };
    const roles = async (sessionId: string, shift?: number) => {
      calls.push('roles');
      const response = await app.inject({ method: 'GET', url: pathV1(`/sessions/${sessionId}/roles?shift=${shift ?? 0}`) });
      return response.json();
    };
    const loaded = await loadWork({ session, roles }, id, 4);
    assert.deepEqual(calls, ['session:4', 'roles']);
    const row = preparationRows(loaded.session.summary).find((item) => item.orderId === 'order-5');
    assert.equal(row?.label, 'готова к запуску');
    const pdo = loaded.desks.pdo.find((item) => item.id === 'order-5');
    assert.equal(pdo?.duty, 'запустить');
    const technologist = loaded.desks.technologist.find((item) => item.id === 'order-5');
    assert.equal(technologist?.duty, 'структура и ТП закрыты');
  } finally {
    await app.close();
  }
});
