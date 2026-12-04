/**
 * Цех читает срез смены, движение читает след и рисует метки на связях.
 * Возврат ползунка минут, снятие очереди или меток роняет эти проверки.
 */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';

import { shopMinute, shopMinuteLabel, shiftOfMinute } from '../src/lib/shop-minute.ts';
import { areaTallies } from '../src/lib/shop.ts';

const SRC = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../src');

function read(name: string): string {
  return fs.readFileSync(path.join(SRC, name), 'utf8');
}

test('карточка считает работу, очередь, неготовые, закрытые и простой', () => {
  const rows = areaTallies({
    areas: [
      { id: 'area-cnc-turn', name: 'Токарная ЧПУ' },
      { id: 'area-mill', name: 'Фрезерная' },
    ],
    operations: [
      { areaId: 'area-cnc-turn', status: 'running', startedAt: 10 },
      { areaId: 'area-cnc-turn', status: 'ready', startedAt: null },
      { areaId: 'area-cnc-turn', status: 'ready', startedAt: 4 },
      { areaId: 'area-cnc-turn', status: 'not-ready', startedAt: null },
      { areaId: 'area-cnc-turn', status: 'done', startedAt: 2 },
    ],
  });
  const turn = rows[0];
  const mill = rows[1];
  assert.ok(turn !== undefined && mill !== undefined);
  assert.equal(turn.running, 1);
  assert.equal(turn.queue, 2);
  assert.equal(turn.idle, 1);
  assert.ok(turn.idle <= turn.queue);
  assert.equal(turn.notReady, 1);
  assert.equal(turn.closed, 1);
  assert.deepEqual(mill, { id: 'area-mill', name: 'Фрезерная', running: 0, queue: 0, notReady: 0, closed: 0, idle: 0 });
});

test('минута цеха идёт вперёд и не откатывается', () => {
  // Поведение, а не текст экрана: тест, читающий .tsx, запрещён AGENTS.md.
  assert.equal(shopMinute(725, 12), 725, 'минута на середине смены');
  assert.equal(shopMinute(725, 12, 800), 800, 'назад не откатывается');
  assert.equal(shopMinute(900, 12, 725), 900, 'вперёд идёт');
  assert.equal(shopMinute(-50, 12), 0, 'отрицательная минута — ноль');
  assert.equal(shopMinute(99999, 12), 12 * 720 - 1, 'за горизонт не выходит');
  assert.equal(shopMinute(724.7, 12), 724, 'минута целая');
});

test('подпись цеха — минута и смена, без ползунка', () => {
  assert.equal(shopMinuteLabel(0), 'минута 0 · смена 0');
  assert.equal(shopMinuteLabel(725), 'минута 725 · смена 1');
  assert.equal(shopMinuteLabel(1440), 'минута 1440 · смена 2');
  assert.equal(shiftOfMinute(719), 0);
  assert.equal(shiftOfMinute(720), 1);
});

test('движение читает след, подписывает минуту и ставит метки на связи', () => {
  const game = read('screens/GameScreen.tsx');
  assert.ok(game.includes('client.movement'));
  assert.equal(game.includes('game-shop'), false);
  assert.equal(game.includes('client.gameShop'), false);
  assert.equal(game.includes('client.shop'), false);
  assert.ok(game.includes('>Движение<'));
  assert.ok(game.includes('минута'));
  assert.ok(game.includes('data-ribbon="shifts"'));
  assert.ok(game.includes('RoutePictureView'));
  const picture = read('screens/RoutePicture.tsx');
  assert.ok(picture.includes('data-mark="link"'));
  const view = picture.slice(picture.indexOf('export function RoutePictureView'));
  assert.equal(view.includes('requestAnimationFrame'), false);
});
