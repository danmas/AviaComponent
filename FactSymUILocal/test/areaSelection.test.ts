/**
 * Проверки выбора панели: деталь или участок, но не обе.
 *
 * Логика выбора вынесена в чистую функцию `nextSelection`, чтобы её можно было
 * проверить без React: в компоненте она живёт в двух `useCallback`, и тест через
 * рендер мерил бы разметку, а не правило.
 */

import test from 'node:test';
import assert from 'node:assert/strict';

import {
  EMPTY_SELECTION,
  nextSelection,
  type PanelClick,
  type PanelSelection,
} from '../src/engine/panelSelection.ts';

const empty: PanelSelection = EMPTY_SELECTION;

test('клик по участку гасит деталь', () => {
  const withPart: PanelSelection = { partId: 'дет-1', areaId: null };
  const after = nextSelection(withPart, { kind: 'area', id: 'area-1' });
  assert.equal(after.areaId, 'area-1');
  assert.equal(after.partId, null, 'маршрутная карта осталась открытой рядом с участком');
});

test('клик по детали гасит участок', () => {
  const withArea: PanelSelection = { partId: null, areaId: 'area-1' };
  const after = nextSelection(withArea, { kind: 'part', id: 'дет-1' });
  assert.equal(after.partId, 'дет-1');
  assert.equal(after.areaId, null, 'панель участка осталась открытой рядом с деталью');
});

test('закрытие одной панели не открывает другую', () => {
  // Крестик закрывает то, что открыто, и не воскрешает предыдущий выбор.
  const withArea: PanelSelection = { partId: null, areaId: 'area-1' };
  const after = nextSelection(withArea, { kind: 'area', id: null });
  assert.deepEqual(after, empty, 'закрытие одной панели открыло другую');
});

test('в любом состоянии открыта не более одной панели', () => {
  const areas = [null, 'area-1', 'area-2'];
  const parts = [null, 'дет-1', 'дет-2'];
  let state: PanelSelection = EMPTY_SELECTION;
  const clicks: PanelClick[] = [];
  for (const id of areas) clicks.push({ kind: 'area', id });
  for (const id of parts) clicks.push({ kind: 'part', id });

  for (const click of clicks) {
    state = nextSelection(state, click);
    const open = [state.partId, state.areaId].filter((value) => value !== null);
    assert.ok(open.length <= 1, `открыто ${open.length} панели: ${JSON.stringify(state)}`);
  }
});

test('выбор того же участка повторно его не дублирует', () => {
  const once = nextSelection(empty, { kind: 'area', id: 'area-1' });
  const twice = nextSelection(once, { kind: 'area', id: 'area-1' });
  assert.deepEqual(twice, once);
});
