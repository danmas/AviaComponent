/**
 * Каталог типов доходит до партии: цена, срок и путь детали.
 *
 * Проверяется реальный путь через API-сессию, а не моки: каталог на диске →
 * `create` → `office`. Здесь же ловится разрыв, который был найден замером:
 * файл сохранялся, а цена в кабинете оставалась прежней.
 */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';

import { CATALOG_FILE, readCatalog, writeCatalog } from '../plant/catalog.ts';
import { PART_TYPES } from '../plant/stand.ts';
import { createSessionStore } from '../api/sessions.ts';

/** Копия каталога с другой нормой на слесарной у тип-1. */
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

/** Материал первой строки первого предложения: он растёт вместе с ценой. */
function materialOfFirstOffer(store: ReturnType<typeof createSessionStore>): number {
  const session = store.create({ seed: 42, level: 'clean', overlay: 'none' });
  const office = store.office(session.id, 0) as { offers: readonly { material: number }[] };
  assert.ok(office.offers.length > 0, 'предложения есть');
  return office.offers[0]!.material;
}

/**
 * Тесты пишут рабочий файл каталога, поэтому исходное состояние
 * восстанавливается: иначе правка протекла бы в соседние тесты и в прогон.
 */
function withCatalogFile<T>(types: ReturnType<typeof withBench>, body: () => T): T {
  const before = fs.existsSync(CATALOG_FILE) ? fs.readFileSync(CATALOG_FILE, 'utf8') : null;
  try {
    writeCatalog(types);
    return body();
  } finally {
    if (before === null) {
      fs.rmSync(CATALOG_FILE, { force: true });
    } else {
      fs.writeFileSync(CATALOG_FILE, before, 'utf8');
    }
  }
}

test('каталог из файла задаёт цену новой партии', () => {
  const base = withCatalogFile(withBench(90), () => materialOfFirstOffer(createSessionStore()));
  const edited = withCatalogFile(withBench(300), () => materialOfFirstOffer(createSessionStore()));
  assert.equal(base, 5872, 'норма 90 — прежняя цена');
  assert.equal(edited, 6368, 'норма 300 — цена выросла');
  assert.ok(edited > base, `${base} → ${edited}`);
});

test('партия держит каталог, с которым открыта', () => {
  withCatalogFile(withBench(300), () => {
    const store = createSessionStore();
    const session = store.create({ seed: 42, level: 'clean', overlay: 'none' });
    const before = store.office(session.id, 0) as { offers: readonly { material: number }[] };

    // Каталог правят, пока партия идёт: обещанная оплата меняться не должна.
    writeCatalog(withBench(90));
    const after = store.office(session.id, 0) as { offers: readonly { material: number }[] };

    assert.equal(before.offers[0]!.material, 6368);
    assert.equal(after.offers[0]!.material, 6368, 'правка задним числом не тронула партию');
  });
});

test('новая партия после правки берёт новый каталог', () => {
  withCatalogFile(withBench(300), () => {
    const store = createSessionStore();
    const first = store.create({ seed: 42, level: 'clean', overlay: 'none' });
    const materialsFirst = (store.office(first.id, 0) as { offers: readonly { material: number }[] }).offers[0]!.material;

    writeCatalog(withBench(90));
    const second = store.create({ seed: 42, level: 'clean', overlay: 'none' });
    const materialsSecond = (store.office(second.id, 0) as { offers: readonly { material: number }[] }).offers[0]!.material;

    assert.equal(materialsFirst, 6368);
    assert.equal(materialsSecond, 5872, 'новая партия читает файл заново');
  });
});

test('каталог по умолчанию не зависит от файла', () => {
  const before = readCatalog().source;
  assert.ok(before === 'file' || before === 'default');
  // Константа стенда остаётся нетронутой при любом содержимом файла.
  const heat = PART_TYPES.find((type) => type.id === 'тип-1')?.route.find((step) => step.areaId === 'area-heat');
  assert.equal(heat?.baseMinutes, 1440, 'садка стенда 1440');
});

test('рабочий каталог лежит в data рядом с кодом', () => {
  assert.match(path.resolve(CATALOG_FILE).replace(/\\/g, '/'), /SIM\/data\/part-types\.json$/);
});
