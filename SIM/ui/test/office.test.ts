/**
 * Кабинет показывает три решения и не читает цех.
 */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';

import { buildApp } from '../../api/server.ts';
import { pathV1 } from '../../api/version.ts';
import { loadOffice } from '../src/lib/office.ts';
import { screenParams, screenSearch } from '../src/lib/params.ts';

const SRC = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../src');

test('кабинет называет взять, срок и купить и не ходит в цех', () => {
  const screen = fs.readFileSync(path.join(SRC, 'screens', 'OfficeScreen.tsx'), 'utf8');
  const loader = fs.readFileSync(path.join(SRC, 'lib', 'office.ts'), 'utf8');
  assert.ok(screen.includes('data-decision="take"'));
  assert.ok(screen.includes('>срок<'));
  assert.ok(screen.includes('data-decision="buy"'));
  assert.ok(screen.includes('>взять<'));
  assert.ok(screen.includes('>купить<'));
  const buyAt = screen.indexOf('<h2>Купить станок</h2>');
  const loadAt = screen.indexOf('<h2>Загрузка</h2>');
  const outcomeAt = screen.indexOf('<h2>Итог горизонта</h2>');
  assert.ok(buyAt > loadAt && buyAt > outcomeAt);
  assert.equal(screen.includes('shop'), false);
  assert.equal(loader.includes('shop('), false);
  assert.equal(loader.includes('/shop'), false);
  assert.equal(screenParams('?view=office&shift=0&seed=42').view, 'office');
  assert.equal(
    screenSearch({ shift: 0, mode: 'now', overlay: 'none', level: 'clean', seed: 42, view: 'shop', minute: null }, 'office'),
    '?view=office&shift=0&level=clean&overlay=none&seed=42',
  );
});

test('загрузчик кабинета берёт только срез кабинета', async () => {
  const app = await buildApp();
  try {
    const created = await app.inject({
      method: 'POST',
      url: pathV1('/sessions'),
      payload: { seed: 42, level: 'clean', overlay: 'none' },
    });
    const id = (created.json() as { id: string }).id;
    const seen: string[] = [];
    const office = await loadOffice({
      office(sessionId) {
        seen.push(sessionId);
        return app.inject({ method: 'GET', url: pathV1(`/sessions/${sessionId}/office`) }).then((response) => response.json() as never);
      },
    }, id);
    assert.deepEqual(seen, [id]);
    assert.equal(office.layer, 'office');
    assert.ok(office.offers.length >= 1);
    assert.ok(office.purchases.length >= 1);
    assert.equal(office.offers[0]?.terms.some((term) => term.kind === 'short'), true);
  } finally {
    await app.close();
  }
});
