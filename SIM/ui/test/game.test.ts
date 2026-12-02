import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';

import { buildApp } from '../../api/server.ts';
import { pathV1 } from '../../api/version.ts';
import {
  batchesAt,
  areasAt,
  partsAt,
  summarizeBatchAt,
  summarizeOrderAt,
  frameAt,
  frameReadings,
  gameAt,
  nextEventMinute,
  ROUTE_STEPS,
  shiftStarts,
  spanOf,
  type Trace,
} from '../src/lib/game.ts';

const HORIZON = 12;
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

/** Прогон с помехой scrap: контроль бракует конкретные детали. */
async function traceWithScrap(): Promise<Trace> {
  const app = await buildApp();
  try {
    const created = await app.inject({
      method: 'POST',
      url: pathV1('/sessions'),
      payload: { seed: 42, level: 'clean', overlay: 'scrap' },
    });
    const id = (created.json() as { id: string }).id;
    // Смена 0 уже выдана при создании: остаётся HORIZON - 1 переходов.
    // Двенадцатый advance вернёт 409, и след не соберётся.
    for (let shift = 1; shift < HORIZON; shift += 1) {
      await app.inject({ method: 'POST', url: pathV1(`/sessions/${id}/advance`) });
    }
    const response = await app.inject({ method: 'GET', url: pathV1(`/sessions/${id}/trace`) });
    if (response.statusCode !== 200) {
      assert.fail(`след не отдался: ${response.statusCode} ${response.body.slice(0, 120)}`);
    }
    return response.json() as Trace;
  } finally {
    await app.close();
  }
}

/** Партия, в которой есть брак. */
function batchWithScrap(trace: Trace): string {
  const scrap = trace.events.find((event) => event.type === 'part-scrap');
  if (scrap === undefined || scrap.batchId === undefined) {
    assert.fail(`в следе нет бракованной детали (событий ${trace.events.length})`);
  }
  return scrap.batchId;
}

async function traceOf(options: {
  readonly decisions?: readonly { readonly shift: number; readonly body: Record<string, unknown> }[];
}): Promise<Trace> {
  const app = await buildApp();
  try {
    const created = await app.inject({
      method: 'POST',
      url: pathV1('/sessions'),
      payload: { seed: 42, level: 'clean', overlay: 'incoming' },
    });
    const id = (created.json() as { id: string }).id;
    const pending = [...(options.decisions ?? [])];
    for (let shift = 0; shift < HORIZON; shift += 1) {
      if (shift > 0) {
        await app.inject({ method: 'POST', url: pathV1(`/sessions/${id}/advance`) });
      }
      for (const decision of pending.filter((row) => row.shift === shift)) {
        const applied = await app.inject({
          method: 'POST',
          url: pathV1(`/sessions/${id}/decisions`),
          payload: decision.body,
        });
        assert.equal(applied.statusCode, 200, applied.body);
      }
    }
    const trace = await app.inject({ method: 'GET', url: pathV1(`/sessions/${id}/trace`) });
    assert.equal(trace.statusCode, 200);
    return trace.json() as Trace;
  } finally {
    await app.close();
  }
}

const reference = traceOf({});
const accepted = traceOf({
  decisions: [{ shift: 4, body: { type: 'accept-order', orderId: 'order-5' } }],
});

test('семь шагов маршрута и границы смен', async () => {
  const trace = await reference;
  assert.equal(ROUTE_STEPS.length, 7);
  const span = spanOf(trace);
  assert.equal(span.shiftMinutes, 720);
  assert.equal(span.shifts, 12);
  assert.equal(span.to, 8640);
  assert.deepEqual(shiftStarts(trace), [0, 720, 1440, 2160, 2880, 3600, 4320, 5040, 5760, 6480, 7200, 7920]);
});

test('кадр действует от своей границы до следующей', async () => {
  const trace = await reference;
  assert.equal(frameAt(trace, 0)?.shift, 0);
  assert.equal(frameAt(trace, 719)?.shift, 0);
  assert.equal(frameAt(trace, 720)?.shift, 1);
  assert.equal(frameAt(trace, 2880)?.shift, 4);
});

test('на нулевой минуте партии уже в цехе, но ничего не пролежало', async () => {
  const trace = await reference;
  const batches = batchesAt(trace, 0);
  assert.equal(batches.length, 6);
  for (const batch of batches) {
    assert.equal(batch.appearedAt, 0);
    assert.equal(batch.step, 1, batch.batchId);
    assert.equal(batch.waitedMinutes, 0, batch.batchId);
  }
});

test('пролёживание считается от готовности и только у ожидающих', async () => {
  const trace = await reference;
  const at = 2000;
  for (const batch of batchesAt(trace, at)) {
    if (batch.status === 'running' || batch.status === 'done') {
      assert.equal(batch.waitedMinutes, 0, `у работающей ${batch.batchId} ожидания нет`);
    }
    if (batch.status === 'ready') {
      assert.ok(batch.waitedMinutes >= 0);
    }
  }
});

test('закрытая операция сдвигает партию на следующий шаг', async () => {
  const trace = await reference;
  // На минуте 800 batch-1 закрыл вторую операцию и ждёт термообработку:
  // партия уже не на фрезерной, но печь её ещё не взяла. Замер по минутам
  // 0/200/400/600/800: до 800 она занята фрезерной, с 800 стоит в очереди.
  const early = batchesAt(trace, 800).find((batch) => batch.batchId === 'batch-1');
  assert.ok(early !== undefined);
  assert.equal(early.step, 3, 'после закрытия шаг 3, а не 2');
  assert.equal(early.areaId, 'area-heat', 'партия на следующем участке');
  assert.equal(early.status, 'ready', 'закрыта операция, не партия: она ждёт');
  assert.ok(early.waitedMinutes >= 0);
});

test('закрытая последняя операция доводит партию до склада', async () => {
  const trace = await reference;
  const late = batchesAt(trace, 8640).find((batch) => batch.batchId === 'batch-1');
  assert.ok(late !== undefined);
  assert.equal(late.step, 7, 'склад — седьмой шаг');
  assert.equal(late.areaId, 'area-fg');
  assert.equal(late.status, 'done', 'на складе партия закрыта');
});

test('участки считают очередь, работу и закрытые', async () => {
  const trace = await reference;
  const areas = areasAt(trace, 720);
  assert.equal(areas.length, 7);
  const total = areas.reduce((sum, area) => sum + area.waiting + area.running + area.done, 0);
  const batches = batchesAt(trace, 720);
  assert.equal(total, batches.length, 'каждая партия стоит ровно на одном участке');
});

test('партия не появляется в цехе раньше приёма заказа', async () => {
  const trace = await accepted;
  const before = batchesAt(trace, 2879).map((batch) => batch.batchId);
  assert.equal(before.includes('batch-7'), false, 'до приёма партии нет');
  const after = batchesAt(trace, 2880).map((batch) => batch.batchId);
  assert.equal(after.includes('batch-7'), true, 'в минуту приёма партия есть');
  const b7 = batchesAt(trace, 2880).find((batch) => batch.batchId === 'batch-7');
  assert.equal(b7?.appearedAt, 2880);
});

test('состояние игры не выходит за границы прогона', async () => {
  const trace = await reference;
  assert.equal(gameAt(trace, -500).minute, 0);
  assert.equal(gameAt(trace, 999999).minute, 8640);
  assert.equal(gameAt(trace, 999999).shift, 11);
});

test('счётчик событий растёт по минуте', async () => {
  const trace = await reference;
  const early = gameAt(trace, 0).eventsSeen;
  const late = gameAt(trace, 8640).eventsSeen;
  assert.ok(late > early);
  assert.equal(late, trace.events.length, 'к концу пройдены все события');
});

test('следующее событие ищется после выбранной минуты', async () => {
  const trace = await reference;
  const first = nextEventMinute(trace, 0);
  assert.ok(first !== null && first > 0);
  assert.equal(nextEventMinute(trace, 8640), null, 'после конца событий нет');
});

test('показатели кадра читаются с покрытием каждого', async () => {
  const trace = await reference;
  const frame = frameAt(trace, 2880);
  assert.ok(frame !== null);
  const rows = frameReadings(frame);
  assert.equal(rows.length, 4);
  assert.deepEqual(rows.map((row) => row.id), ['portfolio', 'overload', 'acceptedShift', 'scheduleRisk']);
  for (const row of rows) {
    assert.ok(row.coverage >= 0 && row.coverage <= 1, row.id);
    assert.ok(row.text.length > 0, row.id);
  }
  const portfolio = rows.find((row) => row.id === 'portfolio');
  assert.equal(portfolio?.coverage, 0.8, 'на смене 4 неразобранный заказ снижает покрытие');
});

test('игра не запрашивает срез цеха: только след', async () => {
  // Проверка границы: экран игры в списке файлов UI, а собственного транспорта у него нет.
  const { scanUi } = await import('../check-ui.ts');
  const violations = scanUi();
  assert.deepEqual(violations, [], 'граница UI чистая');
});


test('детали видны по одной: у каждой свой участок и состояние', async () => {
  const trace = await reference;
  // Минута 500: партия ещё разъезжается по участкам. На 2160 брать нельзя —
  // там все четыре детали в одной садке печи, и участок у них общий.
  const parts = partsAt(trace, 500);
  assert.equal(parts.length, 22, 'все детали каталога');
  // Внутри одной партии детали стоят на разных участках: партия не монолит.
  const first = parts.filter((part) => part.batchId === 'batch-1');
  assert.equal(first.length, 4);
  const areas = new Set(first.map((part) => part.areaId));
  assert.ok(areas.size > 1, `деталей batch-1 на разных участках: ${areas.size}`);
  // Состояния читаются из событий, а не из счётчиков.
  for (const part of parts) {
    assert.ok(part.typeId.length > 0, `${part.partId}: тип потерян`);
    assert.ok(part.partId.startsWith(part.batchId), `${part.partId}: партия потеряна`);
  }
});

test('до появления детали нет, после склада участка нет', async () => {
  const trace = await reference;
  assert.equal(partsAt(trace, 0).length, 22, 'все детали появляются на нуле');
  const atEnd = partsAt(trace, 8640);
  assert.equal(atEnd.length, 22);
  for (const part of atEnd) {
    assert.equal(part.status, 'stock', `${part.partId} не на складе`);
    assert.equal(part.areaId, null, 'на складе участка нет');
  }
});

test('сводка по партии считает годные из деталей', async () => {
  const trace = await reference;
  const row = summarizeBatchAt(trace, 'batch-1', 8640);
  assert.equal(row.total, 4);
  assert.equal(row.good, row.total - row.scrap, 'годные = детали минус брак');
  assert.equal(row.onStock, 4);
  // Сумма по статусам равна числу деталей: ничего не теряется.
  const sum = Object.values(row.byStatus).reduce((all, count) => all + count, 0);
  assert.equal(sum, row.total);
});

test('заказ выполнен, когда все годные на складе', async () => {
  const trace = await reference;
  const done = summarizeOrderAt(trace, 'order-1', 8640);
  assert.equal(done.batches.length, 2, 'у order-1 две партии');
  assert.equal(done.total, 8);
  assert.equal(done.onStock, done.good);
  assert.equal(done.done, true);
  // В середине прогона заказ ещё не выполнен.
  assert.equal(summarizeOrderAt(trace, 'order-1', 720).done, false);
});

test('экран читает только след: срез цеха не запрашивается', async () => {
  // Граница мира: модуль «other» не импортирует сервер и не ходит в /shop.
  const source = fs.readFileSync(path.join(root, 'src', 'lib', 'game.ts'), 'utf8');
  assert.equal(source.includes('/shop'), false, 'чтение среза цеха в экране игры');
  assert.equal(source.includes('buildApp'), false, 'сервер в модуле экрана');
});


test('шаг детали растёт по маршруту и обнуляется на выходе', async () => {
  const trace = await reference;
  const partId = 'batch-1-д1';
  // Первый шаг — токарная, второй — фрезерная: номер читается из sequence.
  const atStart = partsAt(trace, 400).find((part) => part.partId === partId);
  assert.ok(atStart !== undefined);
  assert.ok(atStart.step >= 1, `на минуте 400 шаг ${atStart.step}, а не ноль`);
  // Замер по событиям batch-1-д1: шаг 1 на 306, шаг 2 на 426, шаг 4 на 2111,
  // шаг 6 (склад) на 2251. Между 400 и 2000 деталь проходит четыре шага.
  const later = partsAt(trace, 2000).find((part) => part.partId === partId);
  assert.ok(later !== undefined);
  assert.ok(later.step > atStart.step, `шаг вырос: ${atStart.step} -> ${later.step}`);
  // На 2000 деталь закрыла термообработку и ждёт слесарную: шаг 3.
  assert.ok(later.step >= 3, `к минуте 2000 деталь на третьем шаге или дальше, а step=${later.step}`);
  // На складе шаг обнуляется: деталь вышла из маршрута.
  const atEnd = partsAt(trace, 8640).find((part) => part.partId === partId);
  assert.equal(atEnd?.step, 0, 'на складе шага нет');
});

test('брак вычитается из годных и не идёт дальше', async () => {
  const withScrap = await traceWithScrap();
  const row = summarizeBatchAt(withScrap, batchWithScrap(withScrap), 8640);
  assert.ok(row.scrap > 0, 'в прогоне с помехой scrap брак есть');
  assert.equal(row.good, row.total - row.scrap, 'годные = детали минус брак');
  assert.ok(row.good < row.total, 'брак уменьшает годные');
  // Заказ с браком не выполнен, если годные не все на складе.
  const orderDone = summarizeOrderAt(withScrap, 'order-4', 8640);
  assert.equal(orderDone.onStock, orderDone.good, 'на складе ровно годные');
});

test('полная садка держит всю партию вместе: на минуте 2160 одна печь', async () => {
  const trace = await reference;
  const parts = partsAt(trace, 2160).filter((part) => part.batchId === 'batch-1');
  assert.equal(parts.length, 4, 'вся партия в цехе');
  // Садка — единица: все четыре детали стоят на одном участке, а не разъехались.
  const areas = new Set(parts.map((part) => part.areaId));
  assert.equal(areas.size, 1, 'садка держит партию вместе');
  assert.equal([...areas][0], 'area-heat', 'и держит именно печь');
});

test('экран движения открывается там, где есть движение', async () => {
  const trace = await reference;
  const lastMinute = (trace.meta.horizonShifts - 1) * trace.meta.shiftMinutes;

  // Причина, по которой экран обязан открываться на первой смене, а не на
  // последней: движение заканчивается раньше горизонта. К последней смене все
  // детали уже на складе, и лента выглядит пустой.
  const atStart = partsAt(trace, 0);
  const atEnd = partsAt(trace, lastMinute);
  assert.ok(atStart.length > 0, 'на первой смене детали есть');
  assert.equal(
    atEnd.filter((part) => part.areaId !== null).length,
    0,
    'на последней смене в цехе никого: движение закончилось',
  );
  // И это не «ничего не произошло»: детали дошли до склада.
  assert.ok(
    atEnd.filter((part) => part.areaId === null).length > 0,
    'детали на складе, а не потеряны',
  );
});
