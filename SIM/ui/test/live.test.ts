/**
 * Игровой вид: режим по экрану, акцент, риск, карточка, схема, лента.
 */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';

import { openScreen, type PlayState } from '../src/lib/session.ts';
import { viewMode } from '../src/lib/mode.ts';
import { shortfall, spendRows, stampsOf } from '../src/lib/office-view.ts';
import { chargeGroup, markBefore, markBetween, pictureFromMinute, pictureFromShop, stackThickness } from '../src/lib/route-picture.ts';
import { ribbonOf, shiftOutcome, viewedMinute } from '../src/lib/shift-card.ts';
import type { ShopResponse } from '../../api-client/types.ts';

const SRC = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../src');

function read(name: string): string {
  return fs.readFileSync(path.join(SRC, name), 'utf8');
}

test('режим по экрану: office, game, shop — live, остальные — paper', () => {
  assert.equal(viewMode('office'), 'live');
  assert.equal(viewMode('game'), 'live');
  assert.equal(viewMode('shop'), 'live');
  assert.equal(viewMode('dashboard'), 'paper');
  assert.equal(viewMode('review'), 'paper');
  assert.equal(viewMode('work'), 'paper');
  assert.equal(viewMode('stand'), 'paper');
  assert.notEqual(String(viewMode('game')), 'game');
  for (const [file, screen] of [
    ['screens/OfficeScreen.tsx', 'office'],
    ['screens/GameScreen.tsx', 'game'],
    ['screens/ShopScreen.tsx', 'shop'],
    ['screens/DashboardScreen.tsx', 'dashboard'],
    ['screens/ReviewScreen.tsx', 'review'],
    ['screens/WorkScreen.tsx', 'work'],
  ] as const) {
    assert.ok(read(file).includes(`viewMode('${screen}')`), file);
  }
  assert.equal(read('App.tsx').includes('data-mode-toggle'), false);
});

test('переключение экрана меняет режим и не создаёт прогон', () => {
  const before: PlayState = {
    sessionId: 'сессия-1',
    viewShift: 4,
    serverShift: 4,
    shiftCount: 12,
    endless: false,
    screen: 'dashboard',
    minute: 0,
    playing: false,
    minutesPerSecond: 60,
    playback: false,
  };
  const after = openScreen(before, 'shop');
  assert.equal(after.sessionId, before.sessionId);
  assert.equal(after.viewShift, before.viewShift);
  assert.equal(after.serverShift, before.serverShift);
  assert.equal(viewMode(before.screen), 'paper');
  assert.equal(viewMode(after.screen), 'live');
});

test('живой режим: акцент и янтарь, красного для оценки нет', () => {
  const css = read('styles.css');
  const start = css.indexOf('[data-mode="live"]');
  assert.ok(start > 0);
  const live = css.slice(start);
  assert.ok(live.includes('#38bdf8'));
  assert.ok(live.includes('#f59e0b'));
  assert.ok(live.includes('--paper: #070a12'));
  assert.equal(css.slice(0, start).includes('--paper: #070a12'), false);
  for (const red of ['#ef4444', '#ff3366', '#ff0000', '#f00', 'red']) {
    assert.equal(live.includes(red), false, red);
  }
  assert.match(live, /\.act[\s\S]*#38bdf8/);
  assert.match(live, /\.money-balance[\s\S]*tabular-nums/);
  assert.match(live, /\.money-balance[\s\S]*26px/);
});

test('списание называет материал, станок и штраф', () => {
  const rows = spendRows([
    { action: 'списание 80: материал' },
    { action: 'списание 100: покупка' },
    { action: 'списание 40: штраф' },
    { action: 'взять заказ offer-1, срок 2 смен' },
  ]);
  assert.deepEqual(rows.map((row) => row.reason), ['материал', 'станок', 'штраф']);
  assert.deepEqual(rows.map((row) => row.amount), [80, 100, 40]);
});

test('нехватка денег и рискованный срок видны, кнопка покупки закрыта в разметке', () => {
  assert.equal(shortfall(15000, 20000), 5000);
  assert.equal(shortfall(20000, 20000), null);
  const screen = read('screens/OfficeScreen.tsx');
  assert.ok(screen.includes('не хватает'));
  assert.ok(screen.includes('className="risk"'));
  assert.ok(screen.includes('рискованный'));
  assert.ok(screen.includes('term-risky'));
  assert.ok(screen.includes('disabled={pending || lack !== null}'));
  assert.ok(screen.includes('data-opens'));
  assert.ok(screen.includes('blockedArea'));
  assert.equal(screen.includes('shop('), false);
});

test('штамп один раз: повторный шаг смены не дублирует', () => {
  const journal = [
    { at: 0, action: 'взять заказ offer-1, срок 2 смен' },
    { at: 0, action: 'отклонить заказ offer-2' },
  ];
  const once = stampsOf(journal);
  assert.equal(once.length, 2);
  assert.equal(once[0]?.label, 'ПРИНЯТО');
  assert.equal(once[0]?.shift, 0);
  assert.equal(once[1]?.label, 'ОТКАЗАНО');
  const again = stampsOf([
    ...journal,
    { at: 720, action: 'взять заказ offer-1, срок 2 смен' },
    { at: 1440, action: 'зачисление 90: оплата' },
  ]);
  assert.equal(again.length, once.length);
  const screen = read('screens/OfficeScreen.tsx');
  const takeAt = screen.indexOf('data-decision="take"');
  const closedAt = screen.indexOf('data-decided="closed"');
  assert.ok(takeAt > 0 && closedAt > takeAt);
  assert.ok(screen.includes('ПРИНЯТО') === false);
  assert.ok(screen.includes("label"));
  assert.ok(screen.includes('decision-stamp'));
});

test('метка на связи участка со следующим, очередь толще от числа, садка — группа', () => {
  const areas = [
    { id: 'area-mill' },
    { id: 'area-heat' },
    { id: 'area-fg' },
  ];
  assert.deepEqual(markBetween('area-mill', areas), { from: 'area-mill', to: 'area-heat' });
  assert.equal(markBetween('area-fg', areas), null);
  assert.ok(stackThickness(8) > stackThickness(1));
  assert.equal(chargeGroup(['a', 'b', 'c', 'd', 'e', 'f', 'g', 'h']).length, 8);
  const shop = {
    now: 720,
    areas: [
      { id: 'area-heat', name: 'Термообработка' },
      { id: 'area-fg', name: 'Склад ГП' },
    ],
    resources: [
      { id: 'area-heat-1', areaId: 'area-heat', typeName: 'Печь', machineClass: 'charge' },
    ],
    operations: Array.from({ length: 8 }, (_, index) => ({
      id: `op-${index}`,
      partId: `д${index}`,
      batchId: 'batch-1',
      areaId: 'area-heat',
      status: 'running',
      sequence: 2,
      resourceId: 'area-heat-1',
    })),
  } as unknown as ShopResponse['reality'];
  const picture = pictureFromShop(shop);
  assert.equal(picture.areas[0]?.machines[0]?.chargePartIds.length, 8);
  assert.equal(picture.marks.length, 0);
  const waiting = {
    ...shop,
    operations: [
      { id: 'op-1', partId: 'д1', batchId: 'batch-1', areaId: 'area-heat', status: 'ready', sequence: 2, resourceId: null },
    ],
  } as unknown as ShopResponse['reality'];
  const queued = pictureFromShop(waiting);
  assert.equal(queued.areas[0]?.queue, 1);
  assert.deepEqual(queued.marks[0], { partId: 'д1', fromAreaId: 'area-heat', toAreaId: 'area-fg' });
  const view = read('screens/RoutePicture.tsx');
  assert.ok(view.includes('data-thickness'));
  assert.ok(view.includes('data-charge'));
  assert.ok(view.includes('data-from'));
  const shopScreen = read('screens/ShopScreen.tsx');
  const pictureAt = shopScreen.indexOf('RoutePictureView');
  const tableAt = shopScreen.indexOf('Партии по маршруту');
  assert.ok(pictureAt > 0 && tableAt > pictureAt);
});

test('лента считает решения, итог читает два среза и не вызывает модель', () => {
  const ribbon = ribbonOf(3, [
    { at: 0, type: 'decision-applied' },
    { at: 10, type: 'decision-applied' },
    { at: 800, type: 'part-started' },
  ], 720);
  assert.deepEqual(ribbon.map((cell) => cell.decisions), [2, 0, 0]);
  assert.equal(viewedMinute(4, 720), 2880);
  const before = [
    { partId: 'д1', batchId: 'batch-1', areaId: 'area-mill', status: 'ready', waitedMinutes: 10 },
  ];
  const after = [
    { partId: 'д1', batchId: 'batch-1', areaId: 'area-heat', status: 'running', waitedMinutes: 40 },
  ];
  const lines = shiftOutcome(before, after, [{ action: 'приоритет партии batch-1: ранг 0' }], [
    { id: 'area-mill', name: 'Фрезерная' },
    { id: 'area-heat', name: 'Термообработка' },
  ]);
  assert.ok(lines.some((line) => line.includes('сменили статус 1')));
  assert.ok(lines.some((line) => line.includes('очереди')));
  assert.ok(lines.some((line) => line.includes('узкое место')));
  assert.ok(lines.some((line) => line.includes('пролежала')));
  assert.ok(lines.some((line) => line.includes('приоритет batch-1')));
  const source = read('lib/shift-card.ts');
  assert.equal(source.includes('runShop'), false);
  assert.equal(source.includes('client.shop'), false);
  assert.equal(source.includes("from '../plant"), false);
  const game = read('screens/GameScreen.tsx');
  assert.ok(game.includes('data-ribbon="shifts"'));
  assert.ok(game.includes('viewedMinute'));
  assert.ok(game.includes('data-block="outcome"'));
});

test('кадр минуты ставит метку на связь, а не молчит', () => {
  const areas = [
    { id: 'area-cnc-turn', name: 'Токарная' },
    { id: 'area-heat', name: 'Термообработка' },
    { id: 'area-fg', name: 'Окончательный контроль' },
  ];
  // д1 сидит на станке, д2 ждёт следующей операции — это она и есть «на связи»
  const frame = {
    minute: 200,
    batches: [{ batchId: 'batch-1', qty: 2 }],
    parts: [
      { partId: 'д1', batchId: 'batch-1', operationId: 'op-1', areaId: 'area-heat', resourceId: 'area-heat-1', place: 'machine' },
      { partId: 'д2', batchId: 'batch-1', operationId: 'op-2', areaId: 'area-heat', resourceId: null, place: 'queue' },
    ],
    machines: [{ id: 'area-heat-1', partIds: ['д1'], free: false }],
    done: { 'area-cnc-turn': 3 },
  } as unknown as Parameters<typeof pictureFromMinute>[0];

  const picture = pictureFromMinute(frame, areas);

  // сидящая на станке метки не получает: она видна внутри узла
  assert.equal(picture.marks.some((mark) => mark.partId === 'д1'), false);
  // ждущая получает метку на связи со следующим участком
  // Поток слева направо: ждущая деталь стоит на связи ПЕРЕД участком.
  assert.deepEqual(picture.marks, [{ partId: 'д2', fromAreaId: 'area-cnc-turn', toAreaId: 'area-heat' }]);
});

test('кадр минуты: первый участок метки не даёт', () => {
  const areas = [
    { id: 'area-heat', name: 'Термообработка' },
    { id: 'area-fg', name: 'Окончательный контроль' },
  ];
  const frame = {
    minute: 200,
    batches: [],
    parts: [
      { partId: 'д1', batchId: 'b', operationId: 'op', areaId: 'area-heat', resourceId: null, place: 'queue' },
    ],
    machines: [],
    done: {},
  } as unknown as Parameters<typeof pictureFromMinute>[0];

  const picture = pictureFromMinute(frame, areas);

  // Первый участок: деталь ещё не в цехе, связи слева нет.
  assert.equal(picture.marks.length, 0);
  assert.equal(picture.areas[0]?.queue, 1);
});

test('метка перед участком: связь слева, у первого участка нет', () => {
  const areas = [{ id: 'area-cnc-turn' }, { id: 'area-heat' }, { id: 'area-fg' }];
  assert.deepEqual(markBefore('area-heat', areas), { from: 'area-cnc-turn', to: 'area-heat' });
  assert.equal(markBefore('area-cnc-turn', areas), null);
  // у первого участка связи слева нет: деталь ещё не в цехе
  assert.deepEqual(markBetween('area-cnc-turn', areas), { from: 'area-cnc-turn', to: 'area-heat' });
});

test('счётчик обработанных: факт из событий, а не число станков', () => {
  const areas = [
    { id: 'area-cnc-turn', name: 'Токарная' },
    { id: 'area-heat', name: 'Термообработка' },
    { id: 'area-fg', name: 'Контроль' },
  ];
  const frame = {
    minute: 500,
    batches: [],
    parts: [],
    machines: [],
    done: { 'area-cnc-turn': 6, 'area-heat': 8 },
  } as unknown as Parameters<typeof pictureFromMinute>[0];

  const picture = pictureFromMinute(frame, areas);

  assert.equal(picture.areas[0]?.done, 6);
  assert.equal(picture.areas[1]?.done, 8);
  // участок без прошедших деталей — ноль, а не отсутствие поля
  assert.equal(picture.areas[2]?.done, 0);
});

test('счётчик растёт по минутам и не зависит от числа станков', () => {
  const areas = [{ id: 'area-heat', name: 'Термообработка' }];
  const make = (doneCount: number) => ({
    minute: 0, batches: [], parts: [], machines: [{ id: 'area-heat-1', partIds: [], free: true }],
    done: { 'area-heat': doneCount },
  }) as unknown as Parameters<typeof pictureFromMinute>[0];

  const at500 = pictureFromMinute(make(3), areas);
  const at900 = pictureFromMinute(make(8), areas);

  assert.equal(at500.areas[0]?.done, 3);
  assert.equal(at900.areas[0]?.done, 8);
  // при одном станке счётчик всё равно растёт: это не «сколько прошло разом»
  assert.notEqual(at500.areas[0]?.done, at900.areas[0]?.done);
});
