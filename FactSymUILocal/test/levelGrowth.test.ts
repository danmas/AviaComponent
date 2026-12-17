/**
 * История роста уровней участков.
 *
 * Замер FILM-PLAYER: десять улучшений за партию, Фрезерная 1→2→3→4. На экране
 * видна только текущая цифра — «всегда был Ур.3» и «вырос на 23-й смене»
 * выглядят одинаково.
 *
 * Тесты идут по настоящей записи, а не по выдуманным кадрам: выдуманные
 * подтверждают форму кода, а не совпадение с игрой.
 */

import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

import {
  buildLevelGrowth,
  levelAtMinute,
  growthLabel,
  type LevelFrameLike,
} from '../src/engine/levelGrowth.ts';

const film = JSON.parse(
  readFileSync(
    new URL('../public/assets/aistudio/FILM-PLAYER.json', import.meta.url),
    'utf8',
  ),
) as { frames: LevelFrameLike[] };

test('в записи FILM-PLAYER десять роста уровней — как в событиях', () => {
  const growth = buildLevelGrowth(film.frames);
  let steps = 0;
  for (const history of growth.values()) steps += history.steps.length;
  // Сверено с событиями: decisionType === 'upgrade-area' — 10 штук.
  assert.equal(steps, 10, 'число роста разошлось с решениями upgrade-area');
});

test('Фрезерная проходит 1→2→3→4 на своих минутах', () => {
  const growth = buildLevelGrowth(film.frames);
  const mill = growth.get('area-mill');
  assert.ok(mill !== undefined, 'Фрезерной нет в истории роста');
  assert.equal(mill.initial, 1, 'исходный уровень Фрезерной не 1');
  assert.deepEqual(
    mill.steps.map((s) => [s.at, s.from, s.to]),
    [
      [4320, 1, 2],
      [12960, 2, 3],
      [16560, 3, 4],
    ],
  );
});

test('уровень на минуте — последняя пройденная ступень', () => {
  const growth = buildLevelGrowth(film.frames);

  // До первого улучшения Фрезерной — Ур.1, роста ещё не было.
  const before = levelAtMinute(growth, 'area-mill', 1000);
  assert.equal(before?.level, 1);
  assert.equal(before?.sinceMinute, null, 'подписали рост, которого не было');

  // Точно на минуте улучшения уровень уже новый.
  const onStep = levelAtMinute(growth, 'area-mill', 4320);
  assert.equal(onStep?.level, 2);
  assert.equal(onStep?.sinceMinute, 4320);
  assert.equal(onStep?.previousLevel, 1);

  // Между ступенями держится предыдущий уровень.
  const between = levelAtMinute(growth, 'area-mill', 15000);
  assert.equal(between?.level, 3);
  assert.equal(between?.sinceMinute, 12960);

  // В конце партии — последний.
  const end = levelAtMinute(growth, 'area-mill', 44280);
  assert.equal(end?.level, 4);
  assert.equal(end?.sinceMinute, 16560);
});

test('участок без роста подписывать нечего', () => {
  const growth = buildLevelGrowth(film.frames);
  // Испытательная осталась Ур.1 всю партию.
  const test1 = levelAtMinute(growth, 'area-test', 44280);
  assert.equal(test1?.level, 1);
  assert.equal(test1?.sinceMinute, null);
  assert.equal(growthLabel(test1), null, 'подпись у участка без роста');
});

test('подпись роста называет смену и оба уровня', () => {
  const growth = buildLevelGrowth(film.frames);
  // Фрезерная 3→4 на минуте 16560 = смена 24 (16560/720 + 1).
  const mill = levelAtMinute(growth, 'area-mill', 20000);
  assert.equal(growthLabel(mill), 'Ур.3 → Ур.4 с 24-й смены');
});

test('запись без уровней не даёт истории', () => {
  // TRACE-EXAMPLE и FILM-EXAMPLE: поля levels нет ни в одном кадре.
  const noLevels: LevelFrameLike[] = [{ at: 0 }, { at: 720 }, { at: 1440 }];
  const growth = buildLevelGrowth(noLevels);
  assert.equal(growth.size, 0, 'история появилась из кадров без уровней');
  assert.equal(levelAtMinute(growth, 'area-mill', 1000), undefined);
});

test('порядок кадров в файле не важен', () => {
  // Запись может быть собрана как угодно: история не должна зависеть от порядка.
  const shuffled: LevelFrameLike[] = [
    { at: 1440, levels: { areas: { a: 3 } } },
    { at: 0, levels: { areas: { a: 1 } } },
    { at: 720, levels: { areas: { a: 2 } } },
  ];
  const growth = buildLevelGrowth(shuffled);
  assert.deepEqual(
    growth.get('a')?.steps.map((s) => [s.at, s.to]),
    [
      [720, 2],
      [1440, 3],
    ],
  );
});

test('уровень может не только расти — понижение тоже ступень', () => {
  // В игре понижения нет, но функция не должна молча терять такую запись:
  // иначе при появлении понижения экран покажет несуществующий рост.
  const drop: LevelFrameLike[] = [
    { at: 0, levels: { areas: { a: 3 } } },
    { at: 720, levels: { areas: { a: 1 } } },
  ];
  const growth = buildLevelGrowth(drop);
  assert.deepEqual(
    growth.get('a')?.steps.map((s) => [s.at, s.from, s.to]),
    [[720, 3, 1]],
  );
});

test('неизменный уровень не превращается в ступень каждый кадр', () => {
  const flat: LevelFrameLike[] = [
    { at: 0, levels: { areas: { a: 1 } } },
    { at: 720, levels: { areas: { a: 1 } } },
    { at: 1440, levels: { areas: { a: 1 } } },
  ];
  const growth = buildLevelGrowth(flat);
  assert.deepEqual(growth.get('a')?.steps, [], 'неизменный уровень дал ступень');
  assert.equal(growth.get('a')?.initial, 1, 'исходный уровень потерялся');
});
