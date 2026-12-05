/**
 * Цех читает срез смены, движение читает след и рисует метки на связях.
 * Возврат ползунка минут, снятие очереди или меток роняет эти проверки.
 */
import assert from 'node:assert/strict';
import test from 'node:test';

import { shopMinute, shopMinuteLabel, shiftOfMinute } from '../src/lib/shop-minute.ts';
import { areaTallies } from '../src/lib/shop.ts';

test('карточка считает работу, очередь, неготовые, закрытые и простой', () => {
  const rows = areaTallies({
    areas: [
      { id: 'area-cnc-turn', name: 'Токарная ЧПУ' },
      { id: 'area-mill', name: 'Фрезерная' },
    ],
    operations: [
      { areaId: 'area-cnc-turn', status: 'running', startedAt: 10, resourceId: 'turn-1' },
      { areaId: 'area-cnc-turn', status: 'ready', startedAt: null },
      { areaId: 'area-cnc-turn', status: 'ready', startedAt: 4 },
      { areaId: 'area-cnc-turn', status: 'not-ready', startedAt: null },
      { areaId: 'area-cnc-turn', status: 'done', startedAt: 2 },
    ],
    resources: [
      { id: 'turn-1', areaId: 'area-cnc-turn' },
      { id: 'turn-2', areaId: 'area-cnc-turn' },
    ],
  });
  const turn = rows[0];
  const mill = rows[1];
  assert.ok(turn !== undefined && mill !== undefined);
  assert.equal(turn.running, 1);
  assert.equal(turn.queue, 2);
  assert.equal(turn.notReady, 1);
  assert.equal(turn.closed, 1);
  // Простой — станки без работы, а не ждущие детали: из двух один занят.
  assert.equal(turn.idle, 1);
  assert.equal(mill.idle, 0, 'у участка без станков простоя нет');
  assert.deepEqual(mill, { id: 'area-mill', name: 'Фрезерная', running: 0, queue: 0, notReady: 0, closed: 0, idle: 0 });
});

test('простой не повторяет очередь: деталь ждёт, а станок занят', () => {
  // На минуте 120 фрезерная работает, но у неё одна деталь в очереди:
  // раньше счётчик показывал «очередь 1, простой 1» при занятом станке.
  const rows = areaTallies({
    areas: [{ id: 'area-mill', name: 'Фрезерная' }],
    operations: [
      { areaId: 'area-mill', status: 'running', resourceId: 'mill-1' },
      { areaId: 'area-mill', status: 'ready' },
    ],
    resources: [{ id: 'mill-1', areaId: 'area-mill' }],
  });
  const mill = rows[0];
  assert.ok(mill !== undefined);
  assert.equal(mill.queue, 1);
  assert.equal(mill.running, 1);
  assert.equal(mill.idle, 0, 'станок занят — простоя нет');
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


