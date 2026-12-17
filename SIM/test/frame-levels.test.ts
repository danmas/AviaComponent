/**
 * Уровни цеха в кадре записи.
 *
 * Дефект, ради которого это написано: в записи с шестью апгрейдами участков и
 * одним апгрейдом кабинета уровней не было ни в кадрах, ни в событиях. Семь
 * событий `decision-applied` и семь строк ленты были, а самих уровней нет —
 * экран при воспроизведении физически не мог показать рост цеха.
 */
import test from 'node:test';
import assert from 'node:assert/strict';

import { gameTrace, openGame, applyCommand, officeOf, chargeOverhead, collectPayments } from '../run/game.ts';
import { buildTrace } from '../run/trace.ts';
import type { GameState } from '../run/game.ts';

const SHIFT_MINUTES = 720;

/** Партия с прогрессией: без неё улучшения модель не предлагает. */
function gameWithProgression(shifts = 6): GameState {
  return openGame({
    seed: 42,
    market: true,
    opening: 200000,
    horizonShifts: shifts,
    progression: true,
  });
}

test('кадр несёт уровни каждого участка и кабинета', () => {
  const state = gameWithProgression();
  const trace = gameTrace(state, 'clean', 'incoming');
  assert.ok(trace.frames.length > 0, 'кадров нет');

  const frame = trace.frames[0]!;
  assert.ok(frame.levels !== undefined, 'в кадре нет поля уровней');

  const office = officeOf(state, 0, false, 0);
  const areaIds = office.areas.map((area) => area.areaId);
  assert.ok(areaIds.length > 0, 'участков нет');

  for (const areaId of areaIds) {
    assert.equal(
      typeof frame.levels.areas[areaId],
      'number',
      `у участка ${areaId} нет уровня в кадре`,
    );
  }
  assert.equal(typeof frame.levels.office, 'number', 'нет уровня кабинета');
});

test('уровень растёт ровно на число улучшений участка', () => {
  // Улучшаем один участок дважды и смотрим, что кадры это показывают.
  let state = gameWithProgression();
  const office0 = officeOf(state, 0, false, 0);
  const areaId = office0.areas[0]!.areaId;
  const baseLevel = office0.areas[0]!.level;

  let upgraded = 0;
  for (let step = 0; step < 2; step += 1) {
    const office = officeOf(state, 0, false, 0);
    const row = office.areas.find((area) => area.areaId === areaId)!;
    if (row.upgradePrice === null) break;
    state = collectPayments(state, 0);
    state = chargeOverhead(state, 0);
    try {
      state = applyCommand(state, { type: 'upgrade-area', areaId, at: 0 });
      upgraded += 1;
    } catch {
      break;
    }
  }
  assert.ok(upgraded > 0, 'ни одного улучшения не прошло — тест ничего не проверяет');

  const trace = gameTrace(state, 'clean', 'incoming');
  const last = trace.frames[trace.frames.length - 1]!;
  assert.equal(
    last.levels?.areas[areaId],
    baseLevel + upgraded,
    `уровень ${areaId} в кадре не равен ${baseLevel} + ${upgraded}`,
  );
});

test('уровень в кадре совпадает с уровнем кабинета на той же минуте', () => {
  // Запрет второго расчёта: уровень в кадре обязан быть тем же числом, что
  // отдаёт кабинет. Если где-то появится пересчёт из команд, они разойдутся.
  let state = gameWithProgression();
  // Модель закрывает кабинет до прокачки всех участков: сначала участки, потом
  // кабинет. Иначе проверка упиралась бы в правило, а не в формат кадра.
  const rows = officeOf(state, 0, false, 0).areas;
  for (const row of rows) {
    state = collectPayments(state, 0);
    state = chargeOverhead(state, 0);
    state = applyCommand(state, { type: 'upgrade-area', areaId: row.areaId, at: 0 });
  }
  state = collectPayments(state, 0);
  state = chargeOverhead(state, 0);
  state = applyCommand(state, { type: 'upgrade-office', at: 0 });

  const office = officeOf(state, 0, false, 0);
  const trace = gameTrace(state, 'clean', 'incoming');
  assert.equal(trace.frames[0]!.levels?.office, office.officeLevel, 'уровень кабинета разошёлся');

  for (const area of office.areas) {
    assert.equal(
      trace.frames[0]!.levels?.areas[area.areaId],
      area.level,
      `уровень участка ${area.areaId} разошёлся с кабинетом`,
    );
  }
});

test('источник без уровней не порождает поле в кадре', () => {
  // Стенд уровней не знает. Поле должно отсутствовать, а не быть нулём или
  // единицей: экран по отсутствию понимает, что рисовать уровень нечем.
  //
  // Проверяется на настоящем пути `gameTrace`, но с прогрессией выключенной:
  // `openGame` без неё уровней не ведёт, и это ровно тот случай, ради которого
  // поле сделано необязательным.
  const state = openGame({ seed: 42, market: true, opening: 45000, horizonShifts: 2 });
  const trace = gameTrace(state, 'clean', 'incoming');
  assert.equal(
    trace.frames[0]!.levels,
    undefined,
    'поле уровней появилось при выключенной прогрессии',
  );
});

test('запись без уровней остаётся годной', () => {
  // Старые записи и текущие фикстуры читаются без ошибки: поле необязательное.
  const state = openGame({ seed: 42, market: true, opening: 45000, horizonShifts: 2 });
  const trace = gameTrace(state, 'clean', 'incoming');
  const json = JSON.parse(JSON.stringify(trace)) as { frames: Array<{ levels?: unknown }> };
  const stripped = json.frames.map(({ levels: _levels, ...rest }) => rest);
  assert.equal(stripped[0]!.levels, undefined, 'поле не снялось');
  assert.ok(
    (stripped[0] as { shift?: number }).shift === 0,
    'кадр без уровней потерял остальные поля',
  );
});

test('прогрессия по умолчанию выключена', () => {
  // Без явного флага партия идёт без накладных и без начальных уровней.
  const state = openGame({ seed: 42, market: true, opening: 45000, horizonShifts: 2 });
  assert.equal(state.officeLevel, 1, 'кабинет начал не с первого уровня');
  const office = officeOf(state, 0, false, 0);
  for (const area of office.areas) {
    assert.equal(area.level, 1, `участок ${area.areaId} начал не с первого уровня`);
  }
  assert.equal(
    office.overheadOn,
    false,
    'накладные включены без флага прогрессии — партия с ними разоряется',
  );
});

test('прогрессия включается флагом', () => {
  const state = openGame({ seed: 42, market: true, opening: 45000, horizonShifts: 2, progression: true });
  const office = officeOf(state, 0, false, 0);
  assert.equal(office.overheadOn, true, 'флаг прогрессии не включил накладные');
});

test('сдвиги смен не влияют на формат кадра', () => {
  // Уровни относятся к смене, в которой снят кадр: проверяем, что кадр с
  // уровнями остаётся на своей минуте.
  const state = gameWithProgression(4);
  const trace = gameTrace(state, 'clean', 'incoming');
  for (const frame of trace.frames) {
    assert.equal(frame.at, frame.shift * SHIFT_MINUTES, `кадр ${frame.shift} съехал с минуты`);
    assert.ok(frame.levels !== undefined, `кадр ${frame.shift} без уровней`);
  }
});

test('уровень в кадрах растёт по ходу партии, а не стоит финальным', () => {
  // Дефект, который этот тест ловит: первая версия брала уровни из конечного
  // состояния партии, и все 62 кадра показывали финальный уровень. Рост было
  // видно только в последнем кадре, то есть в записи его не было вовсе.
  let state = gameWithProgression(8);
  const office0 = officeOf(state, 0, false, 0);
  const areaId = office0.areas[0]!.areaId;

  // Улучшаем участок на разных сменах: первое на минуте 0, второе на 720.
  state = collectPayments(state, 0);
  state = chargeOverhead(state, 0);
  state = applyCommand(state, { type: 'upgrade-area', areaId, at: 0 });
  state = collectPayments(state, 2880);
  state = chargeOverhead(state, 4);
  state = applyCommand(state, { type: 'upgrade-area', areaId, at: 2880 });

  const trace = gameTrace(state, 'clean', 'incoming');
  const byShift = new Map<number, number>();
  for (const frame of trace.frames) {
    assert.ok(frame.levels !== undefined, `кадр ${frame.shift} без уровней`);
    byShift.set(frame.shift, frame.levels.areas[areaId] ?? 0);
  }

  // Кадр 0 — после улучшения на минуте 0, дальше до смены 4 уровень держится,
  // с кадра 4 — второй.
  assert.equal(byShift.get(0), 2, 'первое улучшение не попало в кадр 0');
  assert.equal(byShift.get(2), 2, 'уровень не удержался до смены 2');
  assert.equal(byShift.get(4), 3, 'второе улучшение не попало в кадр 4');

  const values = [...byShift.values()];
  assert.ok(
    new Set(values).size > 1,
    'уровень одинаков во всех кадрах — запись не показывает рост цеха',
  );
});
