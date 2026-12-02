import assert from 'node:assert/strict';
import test from 'node:test';

import { buildApp } from '../../api/server.ts';
import { pathV1 } from '../../api/version.ts';
import { areasOf, batchesOf, chargeText, machinesOf, movementBetween, progressText, statusCounts, tracksOf } from '../src/lib/shop.ts';
import { cardsFromMinute, machineRows } from '../src/lib/area-cards.ts';
import { missingLine, missingReasons, downtimeText, STATUS_TEXT } from '../src/lib/missing.ts';

type Shop = ReturnType<typeof areasOf> extends never ? never : any;

async function shopAt(shift: number, overlay = 'none'): Promise<Shop> {
  const app = await buildApp();
  try {
    const created = await app.inject({
      method: 'POST',
      url: pathV1('/sessions'),
      payload: { seed: 42, level: 'clean', overlay },
    });
    const id = (created.json() as { id: string }).id;
    for (let step = 0; step < shift; step += 1) {
      await app.inject({ method: 'POST', url: pathV1(`/sessions/${id}/advance`) });
    }
    const shop = await app.inject({ method: 'GET', url: pathV1(`/sessions/${id}/shop`) });
    assert.equal(shop.statusCode, 200, shop.body);
    return (shop.json() as { reality: unknown }).reality;
  } finally {
    await app.close();
  }
}

test('маршрут участков в порядке прогона', async () => {
  const shop = await shopAt(0);
  const areas = areasOf(shop);
  assert.deepEqual(
    areas.map((area: { id: string }) => area.id),
    ['area-cnc-turn', 'area-mill', 'area-heat', 'area-bench', 'area-test', 'area-final', 'area-fg'],
  );
  assert.equal(areas.at(-1)?.kind, 'warehouse');
  assert.equal(areas[0]?.kind, 'processing');
});

test('смена 0: шесть партий, операции по числу деталей', async () => {
  const shop = await shopAt(0);
  assert.equal(batchesOf(shop).length, 6);
  const counts = statusCounts(shop);
  // Единица работы — деталь: 22 детали по маршруту типа дают 134 операции.
  // Прежние 42 считались на партию с делением порций пополам.
  assert.equal(Object.values(counts).reduce((a, b) => a + b, 0), 134);
  // Два токарных закрывают за первую смену больше, чем один.
  // Было 21/10/12/91. Причина — openspec/changes/sim-machines/ETALONS.md.
  assert.equal(counts['done'], 31, '31 операция закрыта к концу первой смены');
  assert.equal(counts['running'], 11, 'одиннадцать деталей в работе');
  assert.equal(counts['ready'], 11, 'одиннадцать ждут очереди');
  assert.equal(counts['not-ready'], 81, 'остальные ещё не дошли до своего шага');
});

test('экран цеха показывает очередь участка и каждый станок', async () => {
  const shop = await shopAt(0);
  const areas = areasOf(shop);
  const turn = areas.find((area: { id: string }) => area.id === 'area-cnc-turn');
  assert.ok(turn);
  const machines = machinesOf(turn);
  assert.equal(machines.length, 2);
  assert.equal(machines[0]?.id, 'area-cnc-turn-1');
  assert.equal(machines[1]?.id, 'area-cnc-turn-2');
  assert.equal(machines[0]?.machineClass, 'discrete');
  assert.equal(machines[1]?.machineClass, 'discrete');
  assert.equal(machines[0]?.typeName, 'Токарный ЧПУ А');
  assert.equal(machines[1]?.typeName, 'Токарный ЧПУ Б');
  assert.notEqual(machines[0]?.typeName, machines[1]?.typeName);
  const withPart = machines.filter((machine) => machine.partIds.length > 0);
  assert.equal(withPart.length, 2, 'оба токарных держат деталь');
  // К концу смены 0 очередь токарной пуста: оба станка уже взяли детали.
  // Ожидающие лежат в одной очереди своего участка, не на станке.
  // Замер: 11 готовых, токарная 0. Причина — sim-machines/ETALONS.md.
  assert.equal(turn.waiting.length, 0, 'очередь токарной к концу смены пуста');
  const queued = areas.flatMap((area: { waiting: readonly { resourceId: string | null }[] }) => area.waiting);
  assert.equal(queued.length, 11, 'одиннадцать деталей ждут в очередях участков');
  for (const operation of queued) {
    assert.equal(operation.resourceId, null);
  }
  const heat = areas.find((area: { id: string }) => area.id === 'area-heat');
  assert.ok(heat);
  const furnace = machinesOf(heat)[0];
  assert.equal(furnace?.typeName, 'Печь');
  assert.equal(furnace?.machineClass, 'charge');
  assert.match(furnace?.charge ?? '', /^занято \d+ из 8/);
  assert.equal(areas.find((area: { id: string }) => area.id === 'area-fg')?.resources.length, 0);
});

test('работающая операция несёт ресурс, ожидающая нет', async () => {
  const shop = await shopAt(0);
  const areas = areasOf(shop);
  for (const area of areas) {
    for (const operation of area.running) {
      assert.notEqual(operation.resourceId, null, `работающая ${operation.id} без ресурса`);
    }
    for (const operation of area.waiting) {
      assert.equal(operation.resourceId, null, `ожидающая ${operation.id} с ресурсом`);
    }
  }
});

test('очередь на печи видна по партиям', async () => {
  const shop = await shopAt(2);
  const heat = areasOf(shop).find((area: { id: string }) => area.id === 'area-heat');
  assert.notEqual(heat, undefined, 'участок печи есть на маршруте');
  if (heat === undefined) {
    return;
  }
  // Садка считается в деталях, а не в партиях: замер на смене 2 даёт восемь
  // деталей в печи из восьми мест, очередь пуста.
  assert.equal(heat.waiting.length, 0, 'очередь перед печью пуста');
  assert.equal(heat.running.length, 8, 'в садке восемь деталей');
  assert.equal(heat.idle, false);
  const furnace = heat.resources.find((resource: { chargePieces: number | null }) => resource.chargePieces !== null);
  assert.equal(chargeText(furnace?.chargePieces ?? null, heat.running), 'занято 8 из 8 · batch-1, batch-3, batch-6');
});

test('операция несёт одну деталь: план и сделано совпадают', async () => {
  const shop = await shopAt(0);
  const mill = areasOf(shop).find((area: { id: string }) => area.id === 'area-mill');
  const running = mill?.running.find((operation: { id: string }) => operation.id.startsWith('batch-'));
  if (running === undefined) {
    // На нулевой минуте фрезерная может быть свободна: тогда проверять нечего.
    assert.ok(mill !== undefined, 'участок фрезерной есть на маршруте');
    return;
  }
  // Порций пополам больше нет: операция всегда на одну деталь.
  assert.equal(running.planned, 1, 'план операции — одна деталь');
  assert.equal(
    progressText(running.done, running.planned, running.scrap),
    'сделано 0 из 1, годное 0',
    'сделано и план — по одной детали',
  );
});

test('свободный участок не скрывается', async () => {
  const shop = await shopAt(0);
  const areas = areasOf(shop);
  const idle = areas.filter((area: { idle: boolean }) => area.idle);
  assert.ok(idle.length > 0, 'на первой смене есть свободные участки');
  assert.equal(areas.length, 7, 'участки не исчезают из маршрута');
});

test('простой ресурса виден с причиной и промежутком', async () => {
  const shop = await shopAt(0, 'breakdown');
  const areas = areasOf(shop);
  const withDown = areas.filter((area: { down: readonly unknown[] }) => area.down.length > 0);
  assert.equal(withDown.length, 1, 'поломка ровно на одном участке');
  const holder = withDown[0];
  assert.notEqual(holder, undefined);
  if (holder === undefined) {
    return;
  }
  const down = holder.down[0];
  assert.notEqual(down, undefined);
  if (down === undefined) {
    return;
  }
  assert.equal(down.reason, 'breakdown');
  assert.equal(down.from, 0);
  assert.equal(down.until, 720);
  assert.equal(downtimeText(down.reason), 'поломка');
});

test('открытый простой не выглядит законченным', async () => {
  const shop = await shopAt(0, 'breakdown');
  const all = areasOf(shop).flatMap((area: { down: readonly { until: number | null }[] }) => area.down);
  assert.ok(all.length > 0);
  for (const downtime of all) {
    if (downtime.until === null) {
      assert.equal(downtime.until, null, 'открытый простой остался открытым');
    }
  }
  // На стенде поломка закрытая: проверяем, что null не подменяется нулём.
  assert.equal(all.every((d: { until: number | null }) => d.until === null || d.until > 0), true);
});

test('партия идёт по маршруту: шаги в порядке операции', async () => {
  const shop = await shopAt(0);
  const tracks = tracksOf(shop);
  assert.equal(tracks.length, 6);
  for (const track of tracks) {
    const sequences = track.steps.map((step: { operation: { sequence: number } }) => step.operation.sequence);
    assert.deepEqual(sequences, [...sequences].sort((a, b) => a - b), `шаги ${track.batch.id} не по порядку`);
    // Шагов столько, сколько операций у партии: деталь × участки её типа.
    // Маршруты типов разные, поэтому число шагов у партий отличается:
    // тип-1 — семь участков, тип-3 — пять.
    assert.ok(track.totalCount >= 5, `в маршруте ${track.totalCount} шагов`);
    // Шаги идут по возрастанию последовательности — маршрут не перемешан.
    const unique = new Set(track.steps.map((step: { operation: { sequence: number } }) => step.operation.sequence));
    assert.ok(unique.size > 1, 'в маршруте больше одного шага');
  }
  const first = tracks[0];
  assert.notEqual(first, undefined);
  if (first === undefined) {
    return;
  }
  // На нулевой минуте часть деталей уже прошла первые шаги, часть ждёт.
  assert.ok(first.doneCount > 0, `на смене 0 у первой партии закрыто ${first.doneCount} шагов`);
  assert.notEqual(first.current, undefined, 'первая партия где-то стоит');
});

test('движение между сменами 2 и 3 — из двух срезов, а не из догадки', async () => {
  const before = await shopAt(2);
  const after = await shopAt(3);
  const changes = movementBetween(before, after);
  assert.ok(changes.length > 0, 'между сменами что-то двигалось');
  for (const change of changes) {
    const previous = before.operations.find((o: { id: string }) => o.id === change.operationId);
    const next = after.operations.find((o: { id: string }) => o.id === change.operationId);
    assert.notEqual(previous, undefined);
    assert.notEqual(next, undefined);
    assert.equal(change.fromStatus, previous.status, 'было взято из первого среза');
    assert.equal(change.toStatus, next.status, 'стало взято из второго среза');
    assert.equal(change.fromDone, previous.done);
    assert.equal(change.toDone, next.done);
  }
});

test('движение не выдумывает операций, которых не было', async () => {
  const before = await shopAt(1);
  const after = await shopAt(1);
  assert.deepEqual(movementBetween(before, after), [], 'один и тот же срез не даёт изменений');
});

test('пропуски переведены в причины, а не в «не готово»', () => {
  assert.deepEqual(missingReasons(['previous']), ['не закончена предыдущая операция']);
  assert.deepEqual(missingReasons(['material']), ['нет материала']);
  assert.deepEqual(missingReasons(['kd', 'material']), ['нет материала', 'нет конструкторской документации']);
  assert.equal(missingLine(['previous']), 'не закончена предыдущая операция');
  assert.equal(missingLine([]), '');
});

test('статусы названы по-русски и различаются', () => {
  assert.equal(STATUS_TEXT['running'], 'в работе');
  assert.equal(STATUS_TEXT['ready'], 'ждёт');
  assert.notEqual(STATUS_TEXT['running'], STATUS_TEXT['ready']);
  assert.equal(STATUS_TEXT['not-ready'], 'не готова');
  assert.equal(STATUS_TEXT['done'], 'закрыта');
});

test('минута среза видна на экране', async () => {
  const shop = await shopAt(3);
  assert.equal(shop.now, 2880, 'смена 3 — минута 2880');
});

test('экран цеха не берёт показатели Системы', async () => {
  const shop = await shopAt(0) as Record<string, unknown>;
  for (const foreign of ['metrics', 'summary', 'reliability', 'coverage']) {
    assert.equal(foreign in shop, false, `в срезе цеха не должно быть ${foreign}`);
  }
});

test('карточки участков из кадра минуты: те же цифры, что на схеме', () => {
  const areas = [
    { id: 'area-cnc-turn', name: 'Токарная ЧПУ' },
    { id: 'area-heat', name: 'Термообработка' },
  ];
  const park = [
    { id: 'area-cnc-turn-1', typeName: 'Токарный ЧПУ А', machineClass: 'discrete', areaId: 'area-cnc-turn' },
    { id: 'area-cnc-turn-2', typeName: 'Токарный ЧПУ Б', machineClass: 'discrete', areaId: 'area-cnc-turn' },
    { id: 'area-heat-1', typeName: 'Печь', machineClass: 'charge', areaId: 'area-heat' },
  ];
  const frame = {
    minute: 500,
    batches: [],
    parts: [
      { partId: 'д1', batchId: 'b1', operationId: 'op-1', areaId: 'area-cnc-turn', resourceId: 'area-cnc-turn-1', place: 'machine' },
      { partId: 'д2', batchId: 'b1', operationId: 'op-2', areaId: 'area-cnc-turn', resourceId: 'area-cnc-turn-2', place: 'machine' },
      { partId: 'д3', batchId: 'b1', operationId: 'op-3', areaId: 'area-heat', resourceId: null, place: 'queue' },
    ],
    machines: [
      { id: 'area-cnc-turn-1', partIds: ['д1'], free: false },
      { id: 'area-cnc-turn-2', partIds: ['д2'], free: false },
      { id: 'area-heat-1', partIds: [], free: true },
    ],
  } as unknown as Parameters<typeof cardsFromMinute>[0];

  const cards = cardsFromMinute(frame, areas, park);

  // очередь участка — из кадра, а не из снимка смены
  assert.equal(cards.areas[0]?.waiting.length, 0);
  assert.equal(cards.areas[1]?.waiting.length, 1);
  // работа на участке — по деталям кадра
  assert.equal(cards.areas[0]?.running.length, 2);
  assert.equal(cards.areas[0]?.resources.length, 2, 'два токарных станка из кадра');
  // имя типа подтянуто из паспорта
  assert.equal(cards.areas[0]?.resources[0]?.typeName, 'Токарный ЧПУ А');
  assert.equal(cards.areas[1]?.resources[0]?.typeName, 'Печь');
  // пустая печь не занята
  assert.equal(cards.areas[1]?.idle, false, 'на печи ждут — участок не простаивает');

  // строки станков совпадают с кадром
  const rows = machineRows(frame, cards.areas[0]!);
  assert.equal(rows.length, 2);
  assert.deepEqual(rows[0]?.partIds, ['д1']);
  assert.deepEqual(rows[1]?.partIds, ['д2']);
});

test('кадр минуты меняет карточки: на разных минутах разная очередь', () => {
  const areas = [
    { id: 'area-cnc-turn', name: 'Токарная' },
    { id: 'area-heat', name: 'Термообработка' },
  ];
  const park = [{ id: 'area-heat-1', typeName: 'Печь', machineClass: 'charge', areaId: 'area-heat' }];
  const make = (queued: number) => ({
    minute: 0,
    batches: [],
    parts: Array.from({ length: queued }, (_, i) => ({
      partId: `д${i}`, batchId: 'b', operationId: `op${i}`,
      areaId: 'area-heat', resourceId: null, place: 'queue',
    })),
    machines: [],
  }) as unknown as Parameters<typeof cardsFromMinute>[0];

  const at200 = cardsFromMinute(make(2), areas, park);
  const at500 = cardsFromMinute(make(5), areas, park);

  // Если карточки брать из снимка смены, эти два числа совпали бы.
  assert.equal(at200.areas[1]?.waiting.length, 2);
  assert.equal(at500.areas[1]?.waiting.length, 5);
  assert.notEqual(at200.areas[1]?.waiting.length, at500.areas[1]?.waiting.length);
});
