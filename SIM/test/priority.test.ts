import assert from 'node:assert/strict';
import test from 'node:test';

import { SHIFT_MINUTES } from '../contract/time.ts';
import { runStand } from '../run/run.ts';

const SEED = 42;
// Детали мельче партий и проходят участки быстрее: решение на 4-й смене
// (2880) применялось, когда обе партии уже прошли слесарную, и обгонять было
// некого. Замер по минутам 0/480/600/720/900/1440 показал: обгон виден на 900 —
// batch-5 встаёт нулевой, batch-2 второй.
const DECISION_AT = 900;

function cleanRun(priority?: readonly { batchId: string; rank: number; appliedAt: number }[]) {
  return priority === undefined
    ? runStand({ seed: SEED, level: 'clean', overlay: 'none' })
    : runStand({ seed: SEED, level: 'clean', overlay: 'none', priority });
}

const key = (c: { operationId: string; at: number }): string => `${c.at}|${c.operationId}`;

function before(completions: readonly { operationId: string; at: number }[], minute: number): string[] {
  return completions.filter((c) => c.at < minute).map(key).sort();
}

/** Длительность каждой операции: от старта до закрытия. */
function durations(result: ReturnType<typeof cleanRun>): Map<string, number> {
  const map = new Map<string, number>();
  for (const start of result.starts) {
    const done = result.report.shopCompletions.find((c) => c.operationId === start.operationId);
    if (done) {
      map.set(start.operationId, done.at - start.at);
    }
  }
  return map;
}

test('пустой список решений даёт прежний отчёт побайтово', () => {
  assert.equal(cleanRun([]).reportJson, cleanRun().reportJson);
});

test('решение не переписывает прошлое', () => {
  const base = cleanRun();
  for (const batchId of ['batch-3', 'batch-5', 'batch-6']) {
    const pushed = cleanRun([{ batchId, rank: 0, appliedAt: DECISION_AT }]);
    assert.deepEqual(
      before(pushed.report.shopCompletions, DECISION_AT),
      before(base.report.shopCompletions, DECISION_AT),
      `решение по ${batchId} изменило закрытия до момента решения`,
    );
  }
});

test('решение меняет будущее: batch-5 обгоняет batch-2 на слесарной', () => {
  // Слесарная — один человек: порядок в очереди решает, кто идёт первым.
  // Ранг batch-5 поднимает её детали вперёд деталей batch-2.
  const base = cleanRun();
  const pushed = cleanRun([{ batchId: 'batch-5', rank: 0, appliedAt: DECISION_AT }]);
  // До решения никто деталей не пропускал: садка сама держит порядок.
  const closedAt = (result: ReturnType<typeof cleanRun>, operationId: string) =>
    result.report.shopCompletions.find((completion) => completion.operationId === operationId)?.at;
  assert.equal(closedAt(pushed, 'batch-2-д1-оп-2'), closedAt(base, 'batch-2-д1-оп-2'), 'ранг не тронул уже сделанное');
  // После решения детали batch-5 обгоняют batch-2 на слесарной.
  const benchOrder = (run: ReturnType<typeof cleanRun>) =>
    run.starts
      .filter((start) => start.resourceId === 'area-bench-1' && start.at >= DECISION_AT)
      .sort((left, right) => left.at - right.at)
      .map((start) => start.operationId);
  const baseOrder = benchOrder(base);
  const pushedOrder = benchOrder(pushed);
  assert.notDeepEqual(pushedOrder, baseOrder, 'решение не изменило порядок слесарной');
  // Смотрю только ту часть очереди, где есть обе партии: до решения batch-2
  // успела пройти слесарную, и сравнивать там нечего.
  const window = (order: string[]) => {
    const first5 = order.findIndex((id) => id.startsWith('batch-5'));
    const first2 = order.findIndex((id) => id.startsWith('batch-2'));
    if (first5 < 0 || first2 < 0) {
      return { first5, first2 };
    }
    return { first5, first2 };
  };
  const b = window(baseOrder);
  const p = window(pushedOrder);
  assert.ok(b.first2 >= 0 && b.first5 >= 0, 'в базе на слесарной есть обе партии');
  assert.ok(b.first2 < b.first5, `в базе batch-2 раньше batch-5 (${b.first2} < ${b.first5})`);
  assert.ok(p.first5 >= 0 && p.first2 >= 0, 'с рангом на слесарной есть обе партии');
  assert.ok(p.first5 < p.first2, `с рангом batch-5 раньше batch-2 (${p.first5} < ${p.first2})`);
});

test('решение не ускоряет ресурс', () => {
  const base = durations(cleanRun());
  const pushed = durations(cleanRun([{ batchId: 'batch-3', rank: 0, appliedAt: DECISION_AT }]));
  let changed = 0;
  for (const [operationId, minutes] of base) {
    const after = pushed.get(operationId);
    if (after !== undefined && after !== minutes) {
      changed += 1;
    }
  }
  assert.equal(changed, 0, 'решение изменило длительность хотя бы одной операции');
});

test('ранг действует только с момента применения', () => {
  const base = cleanRun();
  // Контрольное закрытие берётся ДО момента применения: ранг не имеет права
  // тронуть то, что уже случилось. batch-4-д1-оп-0 закрывается на 65 минуте.
  const atStart = key({ operationId: 'batch-4-д1-оп-0', at: 65 });
  const late = cleanRun([{ batchId: 'batch-3', rank: 0, appliedAt: DECISION_AT }]);
  const early = cleanRun([{ batchId: 'batch-3', rank: 0, appliedAt: 0 }]);
  assert.ok(base.report.shopCompletions.map(key).includes(atStart), 'база не содержит ожидаемого закрытия');
  assert.ok(late.report.shopCompletions.map(key).includes(atStart), `решение на минуте ${DECISION_AT} сдвинуло ранее закрытие`);
  assert.notDeepEqual(
    late.report.shopCompletions.map(key),
    early.report.shopCompletions.map(key),
    'решение с нулевой минуты и с пятой смены дали одинаковый прогон',
  );
});

test('прогон с решениями детерминирован', () => {
  const decision = [{ batchId: 'batch-3', rank: 0, appliedAt: DECISION_AT }];
  assert.equal(cleanRun(decision).reportJson, cleanRun(decision).reportJson);
});

test('повторный ранг перекрывает прежний с этого момента', () => {
  const at = DECISION_AT;
  const competitor = { batchId: 'batch-2', rank: 5, appliedAt: at };
  const best = { batchId: 'batch-5', rank: 0, appliedAt: at };
  const worse = { batchId: 'batch-5', rank: 9, appliedAt: at };
  const onlyBest = cleanRun([competitor, best]);
  const onlyWorse = cleanRun([competitor, worse]);
  const shadowed = cleanRun([competitor, best, worse]);
  assert.notEqual(onlyBest.reportJson, onlyWorse.reportJson);
  assert.equal(shadowed.reportJson, onlyWorse.reportJson);
  assert.deepEqual(before(shadowed.report.shopCompletions, at), before(onlyBest.report.shopCompletions, at));
});

test('ранг не подменяет договорную дату', () => {
  const base = cleanRun();
  const pushed = cleanRun([{ batchId: 'batch-3', rank: 0, appliedAt: DECISION_AT }]);
  assert.deepEqual(
    pushed.records.orders.map((o) => [o.id, o.contractDue]),
    base.records.orders.map((o) => [o.id, o.contractDue]),
  );
});

test('срез на границу смены считается прогоном N+1, а не берётся из горизонта', () => {
  const full = cleanRun();
  const loadsOf = (result: ReturnType<typeof cleanRun>) =>
    JSON.stringify(result.records.areaLoads.map((a) => [a.areaId, a.plan.amount, a.queue.amount]));
  // Детали проходят участки быстрее партий: к шестой смене очередь ПДО уже
  // пуста, и срез совпадает с полным горизонтом. Отличаться обязан только
  // ранний срез, где работа ещё стоит в очереди.
  const first = runStand({ seed: SEED, level: 'clean', overlay: 'none', horizonShifts: 1 });
  assert.notEqual(loadsOf(first), loadsOf(full), 'срез нулевой смены совпал с полным горизонтом');
  for (const shift of [0, 5]) {
    const slice = runStand({ seed: SEED, level: 'clean', overlay: 'none', horizonShifts: shift + 1 });
    assert.deepEqual(
      slice.records.areaLoads.map((a) => a.areaId),
      full.records.areaLoads.map((a) => a.areaId),
      'срез потерял участки загрузки',
    );
  }
  const last = runStand({ seed: SEED, level: 'clean', overlay: 'none', horizonShifts: 12 });
  assert.equal(loadsOf(last), loadsOf(full), 'срез последней смены обязан совпасть с горизонтом');
});

test('префикс устойчив на границах 0, 5 и 11', () => {
  const full = cleanRun();
  for (const shift of [0, 5, 11]) {
    const slice = runStand({ seed: SEED, level: 'clean', overlay: 'none', horizonShifts: shift + 1 });
    const boundary = (shift + 1) * SHIFT_MINUTES;
    const key = (c: { at: number; operationId: string }) => `${c.at}|${c.operationId}`;
    const closesBefore = (result: ReturnType<typeof cleanRun>) =>
      result.report.shopCompletions.filter((c) => c.at < boundary).map(key).sort();
    assert.deepEqual(closesBefore(slice), closesBefore(full), `закрытия до границы ${boundary} разошлись`);
    assert.deepEqual(slice.report.shifts, full.report.shifts.slice(0, shift + 1), `смены до ${shift} разошлись`);
  }
});
