/**
 * Ритм витрины рынка (sim-market-rhythm).
 *
 * Проверяются свойства, а не сегодняшние константы: пол витрины, капля в смене,
 * волна с засухой, монотонность связи и воспроизводимость по seed и решениям.
 */
import test from 'node:test';
import assert from 'node:assert/strict';

import {
  INITIAL_MARKET_SIZE,
  STEADY_FLOOR,
  UNEVEN_DROUGHT,
  UNEVEN_FIRST_WAVE,
  UNEVEN_WAVE,
  marketLotsUpTo,
  type MarketClaim,
  type MarketLot,
  type MarketRhythm,
} from '../system/market-generator.ts';
import { MARKET_PART_TYPES } from '../plant/catalog.ts';
import { priceCatalogOf } from '../system/market.ts';
import { SHIFT_MINUTES } from '../contract/time.ts';

const CATALOG = priceCatalogOf(MARKET_PART_TYPES);
const OPENING = 15000;
const SEEDS = [1, 7, 42, 99, 999, 2026, 12345];

function lots(
  seed: number,
  rhythm: MarketRhythm,
  untilMinute: number,
  claims: readonly MarketClaim[] = [],
): readonly MarketLot[] {
  return marketLotsUpTo({
    seed,
    types: MARKET_PART_TYPES,
    catalog: CATALOG,
    untilMinute,
    openingBalance: OPENING,
    rhythm,
    claims,
  });
}

/** Свободные лоты на минуту: окно жизни и решения директора. */
function freeAt(
  all: readonly MarketLot[],
  minute: number,
  claims: readonly MarketClaim[] = [],
): readonly MarketLot[] {
  const claimedAt = new Map(claims.map((claim) => [claim.id, claim.at]));
  return all.filter((lot) => {
    if (lot.publishedAt > minute || minute >= lot.expiresAt) return false;
    const at = claimedAt.get(lot.id);
    return at === undefined || at > minute;
  });
}

const publishedAtMinutes = (all: readonly MarketLot[]): Map<number, number> => {
  const byMinute = new Map<number, number>();
  for (const lot of all) byMinute.set(lot.publishedAt, (byMinute.get(lot.publishedAt) ?? 0) + 1);
  return byMinute;
};

/** Самая длинная непрерывная полоса минут с пустой витриной. */
function longestEmptyRun(all: readonly MarketLot[], untilMinute: number): number {
  let best = 0;
  let run = 0;
  for (let minute = 0; minute <= untilMinute; minute += 1) {
    if (freeAt(all, minute).length === 0) {
      run += 1;
      best = Math.max(best, run);
    } else {
      run = 0;
    }
  }
  return best;
}

// --- Простой ритм -----------------------------------------------------------

test('steady: стартовая витрина — шесть лотов, среди них подъёмный простой', () => {
  for (const seed of SEEDS) {
    const at0 = freeAt(lots(seed, 'steady', 0), 0);
    assert.equal(at0.length, INITIAL_MARKET_SIZE, `seed ${seed}: лотов на минуте 0`);
    const starter = at0.find((lot) => lot.complexity === 'simple' && lot.material <= OPENING);
    assert.ok(starter !== undefined, `seed ${seed}: нет подъёмного простого лота`);
  }
});

test('steady: пол равен трём лотам — числу, согласованному в спеке', () => {
  // Проверка не через константу: при поле в два директор, забирающий всё,
  // видел бы ровно два лота и не чувствовал выбора. Тест обязан упасть, если
  // кто-то опустит пол обратно, даже поправив константу рядом.
  assert.equal(STEADY_FLOOR, 3, 'пол простого ритма обязан быть три лота');
  for (const seed of SEEDS) {
    const all = lots(seed, 'steady', 6 * SHIFT_MINUTES);
    for (let minute = 0; minute <= 6 * SHIFT_MINUTES; minute += 1) {
      const free = freeAt(all, minute).length;
      assert.ok(free >= 3, `seed ${seed}, минута ${minute}: свободных ${free}, ожидалось не меньше трёх`);
    }
  }
});

test('steady: витрина не опускается ниже пола ни на одной минуте', () => {
  for (const seed of SEEDS) {
    const all = lots(seed, 'steady', 6 * SHIFT_MINUTES);
    for (let minute = 0; minute <= 6 * SHIFT_MINUTES; minute += 1) {
      const free = freeAt(all, minute).length;
      assert.ok(
        free >= STEADY_FLOOR,
        `seed ${seed}, минута ${minute}: свободных ${free}, пол ${STEADY_FLOOR}`,
      );
    }
  }
});

test('steady: взятие в середине смены не роняет витрину ниже пола в ту же минуту', () => {
  for (const seed of SEEDS) {
    const minute = 400; // середина первой смены, не граница
    const base = lots(seed, 'steady', 3 * SHIFT_MINUTES);
    const before = freeAt(base, minute);
    assert.ok(before.length >= STEADY_FLOOR);

    // Директор забирает всё, что видит.
    const claims = before.map((lot) => ({ id: lot.id, at: minute }));
    const after = freeAt(lots(seed, 'steady', 3 * SHIFT_MINUTES, claims), minute, claims);
    assert.ok(
      after.length >= STEADY_FLOOR,
      `seed ${seed}: после разбора осталось ${after.length}, пол ${STEADY_FLOOR}`,
    );
    // Забранные лоты не вернулись в число свободных.
    for (const taken of before) {
      assert.equal(after.some((lot) => lot.id === taken.id), false, `лот ${taken.id} остался свободным`);
    }
  }
});

test('steady: истечение не опускает витрину ниже пола', () => {
  for (const seed of SEEDS) {
    const all = lots(seed, 'steady', 8 * SHIFT_MINUTES);
    // Минуты сразу после истечения стартовых лотов — самое узкое место.
    const expiries = [...new Set(all.map((lot) => lot.expiresAt))].filter((at) => at > 0 && at <= 8 * SHIFT_MINUTES);
    for (const at of expiries) {
      const free = freeAt(all, at).length;
      assert.ok(free >= STEADY_FLOOR, `seed ${seed}, минута истечения ${at}: свободных ${free}`);
    }
  }
});

test('steady: в начале каждой смены публикуется лот, даже на полной витрине', () => {
  for (const seed of SEEDS) {
    const all = lots(seed, 'steady', 6 * SHIFT_MINUTES);
    const byMinute = publishedAtMinutes(all);
    for (let shift = 1; shift <= 6; shift += 1) {
      const at = shift * SHIFT_MINUTES;
      const published = byMinute.get(at) ?? 0;
      assert.ok(published >= 1, `seed ${seed}, смена ${shift}: публикаций на границе ${published}`);
    }
  }
});

// --- Сложный ритм -----------------------------------------------------------

test('uneven: первая фаза — волна, дальше засуха; первая волна крупнее старта простого режима', () => {
  for (const seed of SEEDS) {
    const all = lots(seed, 'uneven', SHIFT_MINUTES);
    const byMinute = publishedAtMinutes(all);
    const firstWave = byMinute.get(0) ?? 0;
    assert.ok(
      firstWave >= 8 && firstWave <= 10,
      `seed ${seed}: первая волна ${firstWave}, ожидалось ${UNEVEN_FIRST_WAVE.min}..${UNEVEN_FIRST_WAVE.max}`,
    );
    assert.ok(
      firstWave > INITIAL_MARKET_SIZE,
      `seed ${seed}: волна ${firstWave} не крупнее старта простого режима (${INITIAL_MARKET_SIZE})`,
    );
  }
});

test('uneven: следующие волны в своих границах', () => {
  for (const seed of SEEDS) {
    const all = lots(seed, 'uneven', 24 * SHIFT_MINUTES);
    const waves = [...publishedAtMinutes(all).entries()].sort((a, b) => a[0] - b[0]);
    assert.ok(waves.length >= 3, `seed ${seed}: волн всего ${waves.length}`);
    for (const [at, size] of waves.slice(1)) {
      assert.ok(
        size >= 6 && size <= 8,
        `seed ${seed}, волна на ${at}: ${size} лотов вне ${UNEVEN_WAVE.min}..${UNEVEN_WAVE.max}`,
      );
    }
  }
});

test('uneven: засуха пуста, даже если директор ничего не брал', () => {
  for (const seed of SEEDS) {
    const until = 24 * SHIFT_MINUTES;
    const all = lots(seed, 'uneven', until);
    const run = longestEmptyRun(all, until);
    assert.ok(
      run >= 3 * SHIFT_MINUTES,
      `seed ${seed}: самая длинная пустота ${run} мин, ожидалось не меньше ${UNEVEN_DROUGHT.min} смен`,
    );
  }
});

test('uneven: любой seed даёт минуту с публикацией не меньше шести лотов', () => {
  for (const seed of SEEDS) {
    const all = lots(seed, 'uneven', 24 * SHIFT_MINUTES);
    const biggest = Math.max(...[...publishedAtMinutes(all).values()]);
    assert.ok(biggest >= UNEVEN_WAVE.min, `seed ${seed}: максимум публикаций в минуту ${biggest}`);
  }
});

test('uneven: засуха после большей волны не короче засухи после меньшей', () => {
  // Связь обязана быть монотонной, иначе «наказание за жадность» не видно.
  for (const seed of SEEDS) {
    const all = lots(seed, 'uneven', 40 * SHIFT_MINUTES);
    const waves = [...publishedAtMinutes(all).entries()].sort((a, b) => a[0] - b[0]);
    const pairs: Array<{ size: number; drought: number }> = [];
    for (let i = 0; i < waves.length - 1; i += 1) {
      const [at, size] = waves[i]!;
      const nextAt = waves[i + 1]![0];
      const drought = Math.round((nextAt - at) / SHIFT_MINUTES) - 1;
      pairs.push({ size, drought });
    }
    for (const big of pairs) {
      for (const small of pairs) {
        if (big.size > small.size) {
          assert.ok(
            big.drought >= small.drought,
            `seed ${seed}: волна ${big.size} дала засуху ${big.drought}, а волна ${small.size} — ${small.drought}`,
          );
        }
      }
    }
  }
});

test('uneven: взятие не наполняет витрину во время засухи', () => {
  const seed = 42;
  const until = 8 * SHIFT_MINUTES;
  const base = lots(seed, 'uneven', until);
  // Находим минуту в середине засухи: витрина пуста.
  let emptyMinute = -1;
  for (let minute = SHIFT_MINUTES; minute <= until; minute += 1) {
    if (freeAt(base, minute).length === 0) {
      emptyMinute = minute;
      break;
    }
  }
  assert.ok(emptyMinute > 0, 'засухи не нашлось');
  const claims = [{ id: 'mkt-1', at: 0 }];
  const withClaims = lots(seed, 'uneven', until, claims);
  assert.equal(
    freeAt(withClaims, emptyMinute, claims).length,
    0,
    `на минуте ${emptyMinute} засуха перестала быть пустой после взятия`,
  );
});

test('uneven: первый лот первой волны подъёмный на любом seed', () => {
  for (const seed of SEEDS) {
    const firstWave = lots(seed, 'uneven', 0).filter((lot) => lot.publishedAt === 0);
    const starter = firstWave.find((lot) => lot.complexity === 'simple' && lot.material <= OPENING);
    assert.ok(starter !== undefined, `seed ${seed}: первая волна без подъёмного простого лота`);
  }
});

test('uneven: лот волны гаснет к началу засухи, а не по шаблонному сроку', () => {
  for (const seed of SEEDS) {
    const all = lots(seed, 'uneven', 24 * SHIFT_MINUTES);
    const waves = [...publishedAtMinutes(all).entries()].sort((a, b) => a[0] - b[0]);
    for (const [at] of waves) {
      const wave = all.filter((lot) => lot.publishedAt === at);
      for (const lot of wave) {
        assert.equal(
          lot.expiresAt,
          at + SHIFT_MINUTES,
          `seed ${seed}, лот ${lot.id}: окно жизни ${lot.expiresAt - at} мин вместо одной смены`,
        );
      }
    }
  }
});

// --- Воспроизводимость и откат ---------------------------------------------

test('витрина воспроизводится по seed, ритму и решениям', () => {
  for (const rhythm of ['steady', 'uneven'] as const) {
    for (const seed of SEEDS.slice(0, 3)) {
      const first = lots(seed, rhythm, 6 * SHIFT_MINUTES);
      const second = lots(seed, rhythm, 6 * SHIFT_MINUTES);
      assert.deepEqual(first, second, `${rhythm}, seed ${seed}: повтор разошёлся`);
    }
  }
});

test('откат возвращает забранный лот и не показывает лоты из стёртого будущего', () => {
  const seed = 42;
  const until = 5 * SHIFT_MINUTES;
  const base = lots(seed, 'steady', until);
  const target = freeAt(base, 100)[0]!;
  const claims: MarketClaim[] = [{ id: target.id, at: 100 }];

  const after = lots(seed, 'steady', until, claims);
  assert.equal(freeAt(after, 100, claims).some((lot) => lot.id === target.id), false, 'лот остался свободным после взятия');
  assert.equal(freeAt(after, 99, claims).some((lot) => lot.id === target.id), true, 'лот не был свободен до взятия');

  // Откат к минуте 99: решения позже не передаются, витрина та же, что была.
  const rewound = lots(seed, 'steady', 99);
  assert.deepEqual(
    rewound.filter((lot) => lot.publishedAt <= 99),
    base.filter((lot) => lot.publishedAt <= 99),
    'витрина на минуте отката разошлась с исходной',
  );
  assert.equal(freeAt(rewound, 99).some((lot) => lot.id === target.id), true, 'откат не освободил лот');
});

test('ритм закреплён: смена ритма меняет расписание, но не порядок лотов цеха', () => {
  const seed = 42;
  const steady = lots(seed, 'steady', 12 * SHIFT_MINUTES);
  const uneven = lots(seed, 'uneven', 12 * SHIFT_MINUTES);
  assert.notDeepEqual(
    steady.map((lot) => lot.publishedAt),
    uneven.map((lot) => lot.publishedAt),
    'ритмы дали одинаковое расписание',
  );
  // Идентификаторы идут одним рядом без пропусков: поток PRNG рынка один.
  for (const set of [steady, uneven]) {
    set.forEach((lot, index) => {
      assert.equal(lot.id, `mkt-${index + 1}`, `нарушен ряд идентификаторов: ${lot.id} на месте ${index + 1}`);
    });
  }
});

test('неизвестный ритм отвергается, пропущенный — простой', () => {
  const implicit = marketLotsUpTo({
    seed: 42,
    types: MARKET_PART_TYPES,
    catalog: CATALOG,
    untilMinute: 0,
    openingBalance: OPENING,
  });
  const explicit = lots(42, 'steady', 0);
  assert.deepEqual(implicit, explicit, 'без поля ритма витрина не совпала с steady');

  assert.throws(
    () => marketLotsUpTo({
      seed: 42,
      types: MARKET_PART_TYPES,
      catalog: CATALOG,
      untilMinute: 0,
      openingBalance: OPENING,
      rhythm: 'chaos' as MarketRhythm,
    }),
    /steady|uneven/,
    'неизвестный ритм не отвергнут',
  );
});
