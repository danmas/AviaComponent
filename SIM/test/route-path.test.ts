/**
 * Эталонный случай: одна деталь проходит ВСЕ участки маршрута до склада.
 *
 * Зачем: остальные тесты проверяют отдельные правила — очередь, садку, ворота,
 * приоритет. Ни один не отвечает на вопрос «а партия вообще доходит до склада
 * и в каком порядке участков». Этот файл отвечает.
 *
 * Числа сняты замером на seed 42, clean, incoming. При смене модели (например,
 * правила садки) они сдвинутся — тогда пересобрать один раз и записать причину.
 */
import assert from 'node:assert/strict';
import test from 'node:test';

import { AREAS, MACHINES, MACHINE_TYPES } from '../plant/stand.ts';
import { runStand } from '../run/run.ts';

const SEED = 42;

/** Семь участков маршрута тип-1 в порядке прохождения, склад последним. */
const ROUTE = [
  'area-cnc-turn',
  'area-mill',
  'area-heat',
  'area-bench',
  'area-test',
  'area-final',
  'area-fg',
] as const;

interface Leg {
  readonly areaId: string;
  /** Минута старта. У склада старта нет: приёмка идёт без станка. */
  readonly from: number | null;
  readonly to: number;
}

/** Путь детали по участкам — из её собственной истории, а не из операций. */
function pathOf(partId: string): readonly Leg[] {
  const run = runStand({ seed: SEED, level: 'clean', overlay: 'incoming' });
  const part = run.shop.parts.find((item) => item.id === partId);
  assert.ok(part, `деталь ${partId} есть в прогоне`);

  const legs: Leg[] = [];
  const started = new Map<string, number>();
  for (const event of part.history) {
    if (event.areaId === null) {
      continue;
    }
    const key = `${event.areaId}#${event.sequence}`;
    if (event.type === 'started') {
      started.set(key, event.at);
      continue;
    }
    if (event.type === 'closed') {
      legs.push({ areaId: event.areaId, from: started.get(key) ?? null, to: event.at });
      continue;
    }
    if (event.type === 'stock') {
      legs.push({ areaId: event.areaId, from: null, to: event.at });
    }
  }
  return legs.sort((left, right) => (left.from ?? left.to) - (right.from ?? right.to));
}

test('эталон: деталь проходит все семь участков и попадает на склад', () => {
  const legs = pathOf('batch-1-д1');

  assert.deepEqual(
    legs.map((leg) => leg.areaId),
    [...ROUTE],
    'порядок участков совпадает с маршрутом тип-1, склад последний',
  );

  // Участки не пересекаются по времени: деталь не может быть в двух местах.
  for (let index = 1; index < legs.length; index += 1) {
    const previous = legs[index - 1]!;
    const current = legs[index]!;
    assert.ok(
      (current.from ?? current.to) >= previous.to,
      `${current.areaId} начинается не раньше конца ${previous.areaId}`,
    );
  }
});

test('эталон: минуты каждого участка для batch-1-д1', () => {
  const legs = pathOf('batch-1-д1');

  assert.deepEqual(
    legs.map((leg) => [leg.areaId, leg.from, leg.to]),
    [
      ['area-cnc-turn', 128, 182],
      ['area-mill', 359, 417],
      ['area-heat', 518, 1958],
      ['area-bench', 2418, 2513],
      ['area-test', 2513, 2577],
      ['area-final', 2577, 2604],
      // Приёмка на склад станка не занимает: старта нет, минута одна.
      ['area-fg', null, 2604],
    ],
    'пара минут каждого участка',
  );

  // Садка держит деталь сутки: главный вклад в длительность партии.
  const heat = legs.find((leg) => leg.areaId === 'area-heat');
  assert.ok(heat?.from !== null && heat?.from !== undefined);
  assert.equal(heat.to - heat.from, 1440, 'садка — одни сутки');
});

test('эталон: деталь без печи идёт мимо термообработки', () => {
  // Тип-2 не имеет участка area-heat в маршруте: это технология, а не пропуск.
  const legs = pathOf('batch-2-д1');

  assert.deepEqual(
    legs.map((leg) => leg.areaId),
    ['area-cnc-turn', 'area-mill', 'area-bench', 'area-test', 'area-final', 'area-fg'],
    'тип-2 не проходит термообработку',
  );
});

test('эталон: весь прогон заканчивается складом, а не висит в цехе', () => {
  const run = runStand({ seed: SEED, level: 'clean', overlay: 'incoming' });
  const stocked = run.shop.parts.filter((part) => part.status === 'stock');

  assert.ok(stocked.length > 0, 'на склад что-то пришло');
  // Ни одна деталь не осталась в цехе на середине маршрута, если дошла до финиша.
  const atFinish = run.shop.parts.filter((part) => part.areaId === 'area-fg' && part.status !== 'stock');
  assert.equal(atFinish.length, 0, 'на приёмке никто не застрял');
});

test('эталон: садка держит не меньше суток, даже если деталь пришла раньше', () => {
  const legs = pathOf('batch-1-д1');
  const heat = legs.find((leg) => leg.areaId === 'area-heat');
  assert.ok(heat);
  assert.equal(heat.from, 518, 'первая садка стартует на 518');
  assert.equal(heat.to - heat.from, 1440, 'и держит ровно сутки');
});

test('эталон: печь одна, ёмкость садки восемь мест', () => {
  const furnace = AREAS.filter((area) => area.role.role === 'processing' && area.role.machineClass === 'charge');
  assert.equal(furnace.length, 1, 'печь одна: садка — единица мощности');
  assert.equal(furnace[0]?.areaId, 'area-heat', 'печь на термообработке');

  // Станок печи в парке один: садка не делится на две печи.
  const heatMachines = MACHINES.filter((machine) => machine.machineClass === 'charge');
  assert.equal(heatMachines.length, 1, 'станок печи в парке один');

  // Ёмкость лежит в типе станка, а не в участке.
  const heatType = MACHINE_TYPES.find((type) => type.id === 'type-heat');
  assert.ok(heatType, 'тип печи есть в паспорте');
  assert.equal(heatType.chargePieces, 8, 'в садке восемь мест');

  // И у класса charge ёмкость есть только у печи: у станков и людей её нет.
  for (const type of MACHINE_TYPES) {
    if (type.id !== 'type-heat') {
      assert.equal(type.chargePieces, null, `${type.id} не садка`);
    }
  }
});
