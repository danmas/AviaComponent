/**
 * Каталог типов деталей: файл, проверки и связь с ценой.
 *
 * Проверяется реальный путь: файл на диске → резолвер → цена. Не моки.
 */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';

import { CATALOG_FILE, catalogProblems, defaultCatalog, readCatalog, typeOf, writeCatalog } from '../plant/catalog.ts';
import { PART_TYPES } from '../plant/stand.ts';
import { PRICE_CATALOG, priceCatalogOf, priceOfRoute } from '../system/market.ts';

function tempFile(): string {
  return path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'ptcat-')), 'part-types.json');
}

/** Копия типа-1 с другой нормой на слесарной. */
function withBench(minutes: number) {
  return PART_TYPES.map((type) => {
    if (type.id !== 'тип-1') {
      return type;
    }
    return {
      ...type,
      route: type.route.map((step) => (step.areaId === 'area-bench' ? { ...step, baseMinutes: minutes } : step)),
    };
  });
}

test('файла нет — каталог берётся из константы стенда', () => {
  const catalog = readCatalog(tempFile());
  assert.equal(catalog.source, 'default');
  assert.equal(catalog.types.length, PART_TYPES.length);
  assert.deepEqual(catalog.types.map((type) => type.id), PART_TYPES.map((type) => type.id));
});

test('правка нормы сохраняется и читается обратно', () => {
  const file = tempFile();
  writeCatalog(withBench(300), file);

  const read = readCatalog(file);
  assert.equal(read.source, 'file');
  const bench = typeOf(read.types, 'тип-1').route.find((step) => step.areaId === 'area-bench');
  assert.equal(bench?.baseMinutes, 300, 'норма прочитана из файла');
  // Остальные типы не тронуты.
  assert.deepEqual(typeOf(read.types, 'тип-2').route, typeOf(PART_TYPES, 'тип-2').route);
});

test('цена считается из отредактированного маршрута, а не из константы', () => {
  const before = priceCatalogOf(PART_TYPES).find((row) => row.typeId === 'тип-1');
  const after = priceCatalogOf(withBench(300)).find((row) => row.typeId === 'тип-1');
  assert.ok(before && after);
  assert.ok(after.pricePerPiece > before.pricePerPiece, `цена выросла: ${before.pricePerPiece} → ${after.pricePerPiece}`);
  // Тип без печи и без правки не сдвинулся.
  const t2 = priceCatalogOf(withBench(300)).find((row) => row.typeId === 'тип-2');
  const t2base = priceCatalogOf(PART_TYPES).find((row) => row.typeId === 'тип-2');
  assert.equal(t2?.pricePerPiece, t2base?.pricePerPiece, 'тип-2 не тронут');
});

test('каталог цен стенда совпадает с константой маршрутов', () => {
  // Защита от расхождения: копия маршрутов для стенда обязана повторять PART_TYPES.
  const fromTypes = priceCatalogOf(PART_TYPES);
  assert.deepEqual(PRICE_CATALOG, fromTypes, 'каталог цен повторяет маршруты стенда');
});

test('цена берётся из норм: изменение одной нормы двигает только свой тип', () => {
  const route = withBench(60).find((type) => type.id === 'тип-1')!;
  const base = priceOfRoute(PART_TYPES.find((type) => type.id === 'тип-1')!.route);
  const changed = priceOfRoute(route.route);
  assert.ok(changed < base, `меньше норма — меньше цена: ${base} → ${changed}`);
});

test('отказ: участка нет в цехе', () => {
  const types = [{ id: 'тип-X', name: 'Тест', route: [{ machineClass: 'discrete' as const, areaId: 'area-нет', baseMinutes: 60, spread: 0, effort: null }] }];
  const problems = catalogProblems(types);
  assert.equal(problems.length > 0, true);
  assert.match(problems.join(' '), /такого участка нет/);
});

test('отказ: класс шага не совпал с классом участка', () => {
  const types = [{ id: 'тип-X', name: 'Тест', route: [{ machineClass: 'personnel' as const, areaId: 'area-cnc-turn', baseMinutes: 60, spread: 0, effort: null }] }];
  const problems = catalogProblems(types);
  assert.match(problems.join(' '), /не совпал с классом участка/);
});

test('отказ: норма не положительна там, где участок работает', () => {
  const types = [{ id: 'тип-X', name: 'Тест', route: [{ machineClass: 'discrete' as const, areaId: 'area-mill', baseMinutes: 0, spread: 0, effort: null }] }];
  const problems = catalogProblems(types);
  assert.match(problems.join(' '), /норма должна быть больше нуля/);
});

test('склад с нулевой нормой — не ошибка', () => {
  const types = [{
    id: 'тип-X',
    name: 'Тест',
    route: [
      { machineClass: 'discrete' as const, areaId: 'area-mill', baseMinutes: 60, spread: 0, effort: null },
      { machineClass: null, areaId: 'area-fg', baseMinutes: 0, spread: 0, effort: null },
    ],
  }];
  assert.deepEqual(catalogProblems(types), []);
});

test('отказ: участок повторяется в маршруте', () => {
  const types = [{
    id: 'тип-X',
    name: 'Тест',
    route: [
      { machineClass: 'discrete' as const, areaId: 'area-mill', baseMinutes: 60, spread: 0, effort: null },
      { machineClass: 'discrete' as const, areaId: 'area-mill', baseMinutes: 30, spread: 0, effort: null },
    ],
  }];
  assert.match(catalogProblems(types).join(' '), /встречается в маршруте дважды/);
});

test('отказ: пустой каталог и пустой маршрут', () => {
  assert.match(catalogProblems([]).join(' '), /Каталог пуст/);
  const empty = [{ id: 'тип-X', name: 'Тест', route: [] }];
  assert.match(catalogProblems(empty).join(' '), /пустой маршрут/);
});

test('сохранение рассогласованного каталога не пишет файл', () => {
  const file = tempFile();
  const bad = [{ id: 'тип-X', name: 'Тест', route: [{ machineClass: 'personnel' as const, areaId: 'area-mill', baseMinutes: 60, spread: 0, effort: null }] }];
  assert.throws(() => writeCatalog(bad, file), /рассогласован/);
  assert.equal(fs.existsSync(file), false, 'файл не создан');
});

test('каталог по умолчанию не меняется от записи файла', () => {
  const file = tempFile();
  writeCatalog(withBench(120), file);
  readCatalog(file);
  assert.equal(defaultCatalog().source, 'default');
  const heat = defaultCatalog().types.find((type) => type.id === 'тип-1')?.route.find((step) => step.areaId === 'area-heat');
  assert.equal(heat?.baseMinutes, 1440, 'садка стенда осталась 1440');
});

test('путь рабочего каталога лежит в data рядом с кодом', () => {
  assert.match(CATALOG_FILE.replace(/\\/g, '/'), /SIM\/data\/part-types\.json$/);
});
