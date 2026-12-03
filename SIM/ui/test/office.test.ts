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
import { launchState } from '../src/lib/office-view.ts';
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

test('запуск закрыт при нехватке денег, и видно сколько не хватает', () => {
  // Заказ из реального кабинета: материал дороже баланса.
  const order = { phase: 'taken', material: 23488, launchBlocked: 'Запуск отклонён: материал стоит 23488, на счёте 15000.' };
  const poor = launchState(order, 15000);
  assert.equal(poor.closed, true);
  assert.equal(poor.lack, 8488);
  assert.equal(poor.reason, order.launchBlocked);

  // Денег хватает — запуск открыт.
  const rich = launchState({ ...order, launchBlocked: null }, 30000);
  assert.equal(rich.closed, false);
  assert.equal(rich.lack, null);
  assert.equal(rich.reason, null);

  // Ровно в цену — тоже хватает: граница включительная.
  assert.equal(launchState({ ...order, launchBlocked: null }, 23488).closed, false);
  // На единицу меньше — уже закрыто.
  assert.equal(launchState({ ...order, launchBlocked: null }, 23487).closed, true);
});

test('запуск закрыт и без денег, и без станка — причина с сервера сохраняется', () => {
  // Нет станка нужного класса: денег достаточно, но сервер запуск запретил.
  const order = { phase: 'taken', material: 100, launchBlocked: 'Запуск отклонён: на участке «Термообработка» нет станка класса charge.' };
  const gate = launchState(order, 50000);
  assert.equal(gate.closed, true, 'причина сервера закрывает запуск, даже когда денег хватает');
  assert.equal(gate.lack, null, 'недостачи денег нет');
  assert.equal(gate.reason, order.launchBlocked);
});

test('запущенный заказ кнопку не гасит', () => {
  // У запущенного заказа причины нет, и решать уже нечего.
  const gate = launchState({ phase: 'launched', material: 23488, launchBlocked: null }, 0);
  assert.equal(gate.closed, false, 'запущенный заказ не показывается как закрытый');
  assert.equal(gate.lack, null, 'для запущенного заказа недостача не считается');
});
