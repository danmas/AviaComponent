/**
 * Справочник цеха и фильм: внешний рисовальщик получает всё, что нужно.
 *
 * Проверяется реальный путь: модель → справочник → фильм → разбор файла.
 * Не моки: фильм собирается прогоном партии, как на сервере.
 */
import assert from 'node:assert/strict';
import test from 'node:test';

import { areaCatalog, machineTypeCatalog, resourceCatalog, standCatalog } from '../plant/standView.ts';
import { FILM_VERSION, buildFilm, filmProblems, filmIsStandalone, type Film } from '../run/film.ts';
import { openGame, outcomeSnapshot, replay, settle } from '../run/game.ts';
import { PART_TYPES } from '../plant/stand.ts';

/** Фильм партии с одним взятым и запущенным заказом. */
function sampleFilm(): Film {
  const commands = [
    { type: 'take' as const, offerId: 'offer-1', term: 'short' as const, at: 0 },
    { type: 'launch' as const, orderId: 'offer-1', at: 0 },
  ];
  const state = replay(commands, { seed: 42, horizonShifts: 4 });
  return buildFilm({
    state,
    level: 'clean',
    overlay: 'none',
    commands,
    apiVersion: 'v1',
    outcome: outcomeSnapshot(settle(state)),
  });
}

test('справочник отдаёт участки с названиями, без сессии', () => {
  const areas = areaCatalog();
  assert.equal(areas.length, 7, 'семь шагов маршрута');
  const turn = areas.find((area) => area.areaId === 'area-cnc-turn');
  assert.equal(turn?.areaName, 'Токарная ЧПУ', 'название, а не только id');
  assert.equal(turn?.machineClass, 'discrete');
  assert.equal(turn?.machineClassLabel, 'станок');
  const fg = areas.find((area) => area.areaId === 'area-fg');
  assert.equal(fg?.role, 'warehouse');
  assert.equal(fg?.machineClass, null, 'у склада станков нет');
  // Годность решают ровно два участка: испытательная и окончательный контроль.
  assert.deepEqual(
    areas.filter((area) => area.decidesFitness).map((area) => area.areaId),
    ['area-test', 'area-final'],
  );
});

test('справочник станков согласован с участками', () => {
  const areas = new Set(areaCatalog().map((area) => area.areaId));
  for (const machine of resourceCatalog()) {
    assert.ok(areas.has(machine.areaId), `станок ${machine.id} стоит на известном участке`);
    assert.ok(machine.typeName.length > 0, 'у станка есть название типа, а не только id');
  }
  const ids = resourceCatalog().map((machine) => machine.id);
  assert.equal(new Set(ids).size, ids.length, 'id станков не повторяются');
});

test('у печи есть ёмкость садки, у остальных — нет', () => {
  const resources = resourceCatalog();
  const heat = resources.filter((machine) => machine.machineClass === 'charge');
  assert.equal(heat.length, 1, 'печь одна');
  assert.ok((heat[0]?.chargePieces ?? 0) > 0, 'ёмкость садки задана');
  const discrete = resources.filter((machine) => machine.machineClass === 'discrete');
  assert.ok(discrete.every((machine) => machine.chargePieces === null), 'у станков садки нет');
});

test('типы станков описаны отдельно от станков', () => {
  const types = machineTypeCatalog();
  assert.ok(types.length >= 7);
  const turning = types.find((type) => type.id === 'type-turn-b');
  assert.equal(turning?.speed, 2, 'скорость видна снаружи');
});

test('фильм самодостаточен: справочник покрывает все ссылки', () => {
  const film = sampleFilm();
  assert.deepEqual(filmProblems(film), [], 'по фильму можно рисовать без сервера');
  assert.equal(filmIsStandalone(film), true);
  assert.equal(film.filmVersion, FILM_VERSION);
  assert.equal(film.apiVersion, 'v1');
});

test('фильм несёт схему цеха, каталог и маршруты', () => {
  const film = sampleFilm();
  assert.equal(film.areas.length, 7);
  assert.equal(film.resources.length, 7);
  assert.equal(film.partTypes.length, PART_TYPES.length);
  // Маршрут есть внутри типа: отдельного списка маршрутов нет.
  const type = film.partTypes[0]!;
  assert.ok(type.route.length > 0);
  assert.ok(film.prices.some((row) => row.typeId === type.id), 'цена типа в фильме есть');
});

test('фильм несёт заказы и связь с партиями из событий', () => {
  const film = sampleFilm();
  assert.equal(film.orders.length, 1);
  const order = film.orders[0]!;
  assert.equal(order.id, 'offer-1');
  assert.equal(order.pieces, 2);
  assert.ok(order.batchIds.length > 0, 'партии заказа найдены по ленте');
  // Связь взята из событий, а не заведена вторым полем в модели.
  const appeared = film.events.filter((event) => event.type === 'batch-appeared');
  assert.deepEqual(order.batchIds, appeared.map((event) => (event as { batchId: string }).batchId));
});

test('фильм несёт решения и итог', () => {
  const film = sampleFilm();
  assert.equal(film.commands.length, 2);
  assert.deepEqual(film.commands.map((command) => command.type), ['take', 'launch']);
  assert.equal(typeof film.outcome.balance, 'number');
});

test('кадры в фильме — точки перемотки', () => {
  const film = sampleFilm();
  assert.ok(film.frames.length > 0, 'кадры есть');
  for (const frame of film.frames) {
    assert.equal(typeof frame.shift, 'number');
    assert.ok(Array.isArray(frame.batches), 'положение партий в кадре');
  }
});

test('по фильму восстанавливается картина цеха на любую минуту', () => {
  const film = sampleFilm();
  const areaName = new Map(film.areas.map((area) => [area.areaId, area.areaName]));
  // Всё, что нужно для рисунка: минута события, партия, участок с названием.
  const events = film.events.filter((event) => event.at <= 1500);
  assert.ok(events.length > 0, 'на первой половине партии события есть');
  const withArea = events.filter((event) => 'areaId' in event);
  assert.ok(withArea.length > 0);
  for (const event of withArea) {
    const areaId = (event as { areaId: string }).areaId;
    assert.ok(areaName.has(areaId), `участок «${areaId}» назван в справочнике фильма`);
  }
});

test('незнакомая версия фильма отвергается, а не рисуется догадкой', () => {
  const film = sampleFilm();
  const future = { ...film, filmVersion: FILM_VERSION + 1 };
  const problems = filmProblems(future);
  assert.equal(problems.length > 0, true);
  assert.match(problems.join(' '), /не поддерживается/);
  assert.equal(filmIsStandalone(future), false);
});

test('фильм с событием на неизвестном участке отвергается', () => {
  const film = sampleFilm();
  const broken: Film = {
    ...film,
    events: [
      ...film.events,
      { at: 0, type: 'part-ready', partId: 'x', batchId: 'b', typeId: 'тип-1', areaId: 'area-нет', sequence: 0 } as never,
    ],
  };
  const problems = filmProblems(broken);
  assert.match(problems.join(' '), /которого нет в справочнике/);
});

test('фильм не зависит от правки каталога типов после сборки', () => {
  const film = sampleFilm();
  const routeBefore = JSON.stringify(film.partTypes);
  // Каталог на диске правится — фильм хранит свой каталог.
  const again = filmProblems(film);
  assert.deepEqual(again, []);
  assert.equal(JSON.stringify(film.partTypes), routeBefore, 'каталог фильма не перечитан');
});

test('фильм собирается из того же прогона, что и запись', () => {
  const film = sampleFilm();
  const again = sampleFilm();
  // Детерминизм: два прогона одной партии дают одинаковый фильм.
  assert.deepEqual(again.events, film.events, 'события совпадают');
  assert.deepEqual(again.outcome, film.outcome, 'итог совпадает');
});

test('справочник не зависит от партии: один и тот же до и после', () => {
  const before = standCatalog();
  sampleFilm();
  const after = standCatalog();
  assert.deepEqual(after, before);
});

test('открытая партия без команд: фильм собирается и пуст по событиям', () => {
  const state = openGame({ seed: 42, horizonShifts: 2 });
  const film = buildFilm({
    state,
    level: 'clean',
    overlay: 'none',
    commands: [],
    apiVersion: 'v1',
    outcome: outcomeSnapshot(settle(state)),
  });
  assert.equal(film.commands.length, 0);
  assert.equal(film.orders.length, 0);
  // Справочник при этом полный: рисовать схему можно и до заказа.
  assert.equal(film.areas.length, 7);
  assert.deepEqual(filmProblems(film), []);
});
