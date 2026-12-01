import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';

import { buildApp } from '../api/server.ts';
import { pathV1 } from '../api/version.ts';
import { SHIFT_MINUTES } from '../contract/time.ts';
import { quantity } from '../contract/units.ts';
import { partTypeById } from '../plant/stand.ts';
import { ordersFor, type StandOrder } from '../run/catalog.ts';
import { runStand } from '../run/run.ts';
import { buildTrace } from '../run/trace.ts';
import { portfolio } from '../system/metrics.ts';
import {
  applyPreparation,
  archivePreparation,
  openPreparation,
  stageLabel,
  type PreparationInput,
  type PreparationState,
} from '../system/preparation.ts';
import { emptyRecords, type SystemRecords } from '../system/types.ts';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const SEED = 20261126;
const AREAS = partTypeById('тип-1').route.map((step) => step.areaId);
const LINES = [{ batchId: 'batch-open', typeId: 'тип-1', pieces: 2 }] as const;

function openStand(): StandOrder {
  return {
    id: 'order-open',
    contractDue: 9 * SHIFT_MINUTES,
    material: true,
    designDoc: true,
    norms: false,
    batchIds: [],
    batchTypes: {},
    arrivesAt: 0,
    acceptedByDefault: false,
    preparation: 'open',
  };
}

function act(
  type: string,
  role: string,
  extra: Omit<PreparationInput, 'type' | 'role' | 'orderId' | 'at'> & { readonly at?: number } = {},
): PreparationInput {
  const { at, ...rest } = extra;
  return { role, type, orderId: 'order-open', at: at ?? 0, ...rest };
}

function walk(steps: readonly PreparationInput[], start: PreparationState = openPreparation('order-open')): PreparationState {
  return steps.reduce((state, step) => applyPreparation(state, step).state, start);
}

/**
 * Маршрут типа из каталога типов. В `run/` его подставляет резолвер из
 * `plant/stand.ts`; в тестах модуль Системы проверяется так же — резолвер
 * передаётся снаружи, граница миров не нарушается.
 */
function areasOfType(typeId: string): readonly string[] {
  return partTypeById(typeId).route.map((step) => step.areaId);
}

function gates(until: 'accept' | 'structure' | 'route' | 'norms' | 'launch'): PreparationInput[] {
  const all: PreparationInput[] = [
    act('accept', 'pdo', { at: 0 }),
    act('structure', 'technologist', { at: 1, lines: LINES }),
    act('route', 'technologist', { at: 2, typeId: 'тип-1', source: 'catalog', routeOfType: areasOfType }),
    act('norms', 'normer', { at: 3, norms: [{ operationId: 'op-1', normHours: 1 }] }),
    act('launch', 'pdo', { at: 4 }),
  ];
  const count = { accept: 1, structure: 2, route: 3, norms: 4, launch: 5 }[until];
  return all.slice(0, count);
}

function eventOf(events: readonly unknown[], type: string, orderId: string): { readonly author: string; readonly recordedAt: number } {
  const found = events.find((item) => {
    if (typeof item !== 'object' || item === null) {
      return false;
    }
    const row = item as { type?: string; orderId?: string };
    return row.type === type && row.orderId === orderId;
  }) as { author?: string; recordedAt?: number } | undefined;
  assert.ok(found, `в журнале нет ${type} для ${orderId}`);
  assert.equal(typeof found.author, 'string');
  assert.equal(typeof found.recordedAt, 'number');
  return { author: found.author ?? '', recordedAt: found.recordedAt ?? -1 };
}

test('нормы без запуска не делают статус «в производстве»', () => {
  const ready = walk(gates('norms'));
  assert.equal(ready.stage, 'ready');
  assert.equal(stageLabel(ready.stage), 'готова к запуску');
  assert.notEqual(ready.status, 'in-production');
  assert.equal(ready.norms.length, 1);

  const incoming = runStand({ seed: 42, level: 'clean', overlay: 'incoming', horizonShifts: 5 });
  const order = incoming.records.orders.find((item) => item.id === 'order-5');
  assert.ok(order);
  assert.equal(order.stage, 'ready');
  assert.equal(stageLabel(order.stage), 'готова к запуску');
  assert.equal(order.status, 'unparsed');
  assert.ok(incoming.records.norms.some((norm) => norm.orderId === 'order-5'));
});

test('этапы идут по порядку и не перескакиваются', () => {
  const labels: string[] = [];
  let state = openPreparation('order-open');
  for (const step of gates('launch')) {
    state = applyPreparation(state, step).state;
    labels.push(stageLabel(state.stage));
  }
  assert.deepEqual(labels, ['в структуре', 'в ТП', 'в нормах', 'готова к запуску', 'в производстве']);
  assert.throws(() => applyPreparation(openPreparation('order-open'), act('route', 'technologist', { typeId: 'тип-1', areas: AREAS })), /структур/);
  assert.throws(() => applyPreparation(walk(gates('accept')), act('norms', 'normer', { norms: [{ operationId: 'op-1', normHours: 1 }] })), /Нормирование недоступно/);
  assert.throws(() => applyPreparation(walk(gates('route')), act('launch', 'pdo')), /Запуск закрыт/);
});

test('статус и этап читаются независимо', () => {
  const held = walk(gates('route'));
  assert.equal(held.stage, 'in-norms');
  const archived = archivePreparation(held);
  assert.equal(archived.status, 'archive');
  assert.equal(archived.stage, 'in-norms');
  assert.equal(held.status, 'dse');
});

test('приём ПДО открывает структуру, без приёма она закрыта', () => {
  assert.throws(() => applyPreparation(openPreparation('order-open'), act('structure', 'technologist', { lines: LINES })), /Без приёма/);
  const accepted = applyPreparation(openPreparation('order-open'), act('accept', 'pdo'));
  assert.equal(accepted.state.stage, 'in-structure');
  assert.equal(accepted.events[0]?.type, 'order-accepted');
  assert.equal(accepted.events[0]?.author, 'pdo');
  const saved = applyPreparation(accepted.state, act('structure', 'technologist', { at: 5, lines: LINES }));
  assert.equal(saved.state.stage, 'in-route');
  assert.deepEqual(saved.state.lines, [...LINES]);
  assert.equal(eventOf(saved.events, 'structure-recorded', 'order-open').recordedAt, 5);
});

test('технолог закрывает структуру и ТП, нормы и запуск ему закрыты', () => {
  const routed = walk(gates('route'));
  assert.equal(routed.stage, 'in-norms');
  assert.deepEqual(routed.routes['тип-1'], AREAS);
  assert.equal(routed.norms.length, 0);
  assert.throws(() => applyPreparation(routed, act('norms', 'technologist', { norms: [{ operationId: 'op-1', normHours: 1 }] })), /Технолог не закрывает нормы/);
  const ready = walk(gates('norms'));
  assert.throws(() => applyPreparation(ready, act('launch', 'technologist')), /Технолог не запускает/);
});

test('типовой маршрут из каталога берёт участки из типа', () => {
  // Участки НЕ перечислены: маршрут обязан прийти из каталога типов.
  const routed = applyPreparation(walk(gates('structure')), act('route', 'technologist', {
    typeId: 'тип-1',
    source: 'catalog',
    routeOfType: areasOfType,
  }));
  assert.equal(routed.state.stage, 'in-norms');
  assert.equal(routed.state.norms.length, 0);
  assert.equal(routed.events[0]?.type, 'route-approved');
  assert.equal(routed.events[0]?.author, 'technologist');

  // Маршрут совпадает с каталогом типов, а не с пустым списком.
  const expected = partTypeById('тип-1').route.map((step) => step.areaId);
  assert.deepEqual(routed.state.routes['тип-1'], expected);
  assert.ok(expected.length > 1);
});

test('типовой маршрут без каталога типов отвергается', () => {
  assert.throws(
    () => applyPreparation(walk(gates('structure')), act('route', 'technologist', {
      typeId: 'тип-1',
      source: 'catalog',
    })),
    /каталог типов не передан/,
  );
});

test('свой маршрут без участков отвергается', () => {
  assert.throws(
    () => applyPreparation(walk(gates('structure')), act('route', 'technologist', {
      typeId: 'тип-1',
      source: 'custom',
    })),
    /Маршрут задаёт участки/,
  );
});

test('нормировщик закрывает нормы и не меняет маршрут', () => {
  const ready = applyPreparation(walk(gates('route')), act('norms', 'normer', { at: 8, norms: [{ operationId: 'op-1', normHours: 1.5 }] }));
  assert.equal(ready.state.stage, 'ready');
  assert.equal(ready.state.norms[0]?.normHours, 1.5);
  assert.equal(eventOf(ready.events, 'norm-assigned', 'order-open').author, 'normer');
  assert.equal(eventOf(ready.events, 'norm-assigned', 'order-open').recordedAt, 8);
  assert.throws(() => applyPreparation(walk(gates('structure')), act('route', 'normer', { typeId: 'тип-1', areas: AREAS })), /Нормировщик не меняет маршрут/);
  assert.throws(() => applyPreparation(ready.state, act('launch', 'normer')), /Нормировщик не запускает/);
  assert.throws(() => applyPreparation(walk(gates('structure')), act('norms', 'normer', { norms: [{ operationId: 'op-1', normHours: 1 }] })), /Нормирование недоступно/);
});

test('правка ТП до запуска сбрасывает нормы, после запуска отклоняется', () => {
  const ready = walk(gates('norms'));
  const revised = applyPreparation(ready, act('revise-route', 'technologist', {
    at: 9,
    typeId: 'тип-1',
    areas: ['area-mill', 'area-fg'],
  }));
  assert.equal(revised.state.stage, 'in-route');
  assert.equal(stageLabel(revised.state.stage), 'в ТП');
  assert.equal(revised.state.norms.length, 0);
  assert.equal(revised.events[0]?.type, 'norms-withdrawn');
  assert.equal(revised.events[0]?.author, 'technologist');
  assert.equal(revised.events[0]?.recordedAt, 9);
  const launched = walk(gates('launch'));
  const before = JSON.stringify(launched);
  assert.throws(
    () => applyPreparation(launched, act('revise-route', 'technologist', { typeId: 'тип-1', areas: AREAS })),
    /уже в цехе/,
  );
  assert.equal(JSON.stringify(launched), before);
});

test('ПДО запускает только готовую заявку и не закрывает ТП', () => {
  const launched = applyPreparation(walk(gates('norms')), act('launch', 'pdo', { at: 4 }));
  assert.equal(launched.state.stage, 'in-production');
  assert.equal(launched.state.launchedAt, 4);
  assert.equal(launched.events[0]?.type, 'order-launched');
  assert.equal(launched.events[0]?.author, 'pdo');
  assert.throws(() => applyPreparation(walk(gates('structure')), act('route', 'pdo', { typeId: 'тип-1', areas: AREAS })), /ПДО не закрывает ТП/);
  assert.throws(() => applyPreparation(walk(gates('accept')), act('structure', 'pdo', { lines: LINES })), /ПДО не закрывает структуру/);
});

test('детали появляются только после запуска', () => {
  const base = { seed: 42, level: 'clean' as const, overlay: 'none' as const, horizonShifts: 1, catalog: [openStand()] };
  const held = runStand({ ...base, preparationActions: gates('norms') });
  assert.equal(held.shop.batches.length, 0);
  assert.equal(held.shop.parts.length, 0);
  assert.equal(held.records.orders[0]?.stage, 'ready');
  assert.notEqual(held.records.orders[0]?.status, 'in-production');
  const released = runStand({ ...base, preparationActions: gates('launch') });
  assert.ok(released.shop.parts.length > 0);
  assert.ok(released.shop.parts.every((part) => part.batchId === 'batch-open'));
  assert.equal(released.records.orders[0]?.stage, 'in-production');
  assert.equal(released.records.orders[0]?.status, 'in-production');
});

test('покрытие портфеля не растёт, пока норма не проставлена', () => {
  const blank = emptyRecords();
  const stuck: SystemRecords = {
    ...blank,
    orders: [
      { id: 'a', status: 'dse', stage: 'in-production', contractDue: null },
      { id: 'b', status: 'dse', stage: 'in-norms', contractDue: null },
    ],
    norms: [{ orderId: 'a', operationId: null, norm: quantity('norm-hour', 6) }],
  };
  const full: SystemRecords = {
    ...stuck,
    norms: [
      ...stuck.norms,
      { orderId: 'b', operationId: null, norm: quantity('norm-hour', 6) },
    ],
  };
  const without = portfolio(stuck, 2);
  const withNorm = portfolio(full, 2);
  assert.equal(withNorm.coverage, 1);
  assert.equal(without.coverage, 0.5);
  assert.equal(without.value.ordersWithoutNorm, 1);
  assert.ok(without.coverage < withNorm.coverage);

  const held = runStand({
    seed: 42,
    level: 'clean',
    overlay: 'none',
    horizonShifts: 1,
    catalog: [openStand()],
    preparationActions: gates('route'),
  });
  const book = portfolio(held.records, held.records.orders.length);
  assert.equal(held.records.orders[0]?.stage, 'in-norms');
  assert.equal(book.coverage, 0);
  assert.equal(book.value.ordersWithoutNorm, 1);
});

test('свод показывает этап и не отдаёт цех', async () => {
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
      const advanced = await app.inject({ method: 'POST', url: pathV1(`/sessions/${id}/advance`) });
      assert.equal(advanced.statusCode, 200, advanced.body);
    }
    const view = (await app.inject({ method: 'GET', url: pathV1(`/sessions/${id}`) })).json() as {
      summary: {
        layer: string;
        preparation: readonly { orderId: string; stage: string; label: string }[];
      };
    };
    assert.equal(view.summary.layer, 'summary');
    for (const key of ['reality', 'resources', 'parts', 'machines', 'operations']) {
      assert.equal(key in view.summary, false, key);
    }
    const row = view.summary.preparation.find((item) => item.orderId === 'order-5');
    assert.ok(row);
    assert.equal(row.stage, 'ready');
    assert.equal(row.label, 'готова к запуску');
    const roles = (await app.inject({ method: 'GET', url: pathV1(`/sessions/${id}/roles`) })).json() as {
      records: readonly { kind?: string; ref?: string; stage?: string; stageLabel?: string }[];
    };
    const order = roles.records.find((item) => item.kind === 'order' && item.ref === 'order-5');
    assert.equal(order?.stageLabel, 'готова к запуску');
  } finally {
    await app.close();
  }
});

test('пометка preparation done не отменяет ворота чужой заявки и не двигает эталон', () => {
  const done = ordersFor('clean', 'none');
  assert.ok(done.every((order) => order.preparation === 'done'));
  const open = openStand();
  assert.throws(
    () => runStand({
      seed: 42,
      level: 'clean',
      overlay: 'none',
      horizonShifts: 1,
      catalog: [...done, open],
      preparationActions: [act('route', 'technologist', { typeId: 'тип-1', areas: AREAS, source: 'catalog' })],
    }),
    /структур/,
  );
  assert.throws(
    () => runStand({
      seed: 42,
      level: 'clean',
      overlay: 'none',
      horizonShifts: 1,
      catalog: done,
      preparationActions: [{ role: 'pdo', type: 'accept', orderId: 'order-1', at: 0 }],
    }),
    /уже подготовлена/,
  );
  const mixed = runStand({
    seed: 42,
    level: 'clean',
    overlay: 'none',
    horizonShifts: 1,
    catalog: [...done, open],
    preparationActions: gates('norms'),
  });
  assert.ok(mixed.shop.batches.some((batch) => batch.id === 'batch-1'));
  assert.equal(mixed.shop.batches.some((batch) => batch.id === 'batch-open'), false);
  assert.equal(mixed.records.orders.find((order) => order.id === 'order-open')?.stage, 'ready');

  const dir = path.join(root, 'test', 'fixtures');
  for (const level of ['clean', 'late', 'paper', 'empty'] as const) {
    const result = runStand({ seed: SEED, level, overlay: 'none' });
    const stored = fs.readFileSync(path.join(dir, `run-${level}-none-${SEED}.json`), 'utf8');
    assert.equal(result.reportJson, stored, level);
  }
});

test('закрытие и откат этапа пишутся в журнал и не попадают в след', () => {
  const base = { seed: 42, level: 'clean' as const, overlay: 'none' as const, horizonShifts: 1, catalog: [openStand()] };
  const approved = runStand({ ...base, preparationActions: gates('route') });
  const route = eventOf(approved.contractEvents, 'route-approved', 'order-open');
  assert.equal(route.author, 'technologist');
  assert.equal(route.recordedAt, 2);

  const revised = runStand({
    ...base,
    preparationActions: [
      ...gates('norms'),
      act('revise-route', 'technologist', { at: 9, typeId: 'тип-1', areas: ['area-mill', 'area-fg'] }),
    ],
  });
  const withdrawn = eventOf(revised.contractEvents, 'norms-withdrawn', 'order-open');
  assert.equal(withdrawn.author, 'technologist');
  assert.equal(withdrawn.recordedAt, 9);
  assert.equal(revised.records.orders[0]?.stage, 'in-route');
  assert.equal(revised.records.norms.some((norm) => norm.orderId === 'order-open'), false);

  const released = runStand({ ...base, preparationActions: gates('launch') });
  const trace = buildTrace({
    seed: 42,
    level: 'clean',
    overlay: 'none',
    horizonShifts: 1,
    playedShifts: 1,
    orders: [{ id: 'order-open', arrivesAt: 0, contractDue: 9 * SHIFT_MINUTES, batchIds: ['batch-open'] }],
    batches: released.shop.batches,
    operations: released.shop.operations,
    parts: released.shop.parts,
    starts: released.starts,
    completions: released.completions,
    decisions: [],
    frames: [],
  });
  const text = JSON.stringify(trace);
  for (const banned of ['order-accepted', 'structure-recorded', 'route-approved', 'norm-assigned', 'norms-withdrawn', 'order-launched']) {
    assert.equal(text.includes(`"${banned}"`), false, banned);
  }
  assert.equal(eventOf(released.contractEvents, 'order-launched', 'order-open').author, 'pdo');
});
