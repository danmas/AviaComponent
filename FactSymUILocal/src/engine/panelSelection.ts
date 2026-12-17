/**
 * Выбор правой панели: маршрутная карта детали или подробности участка.
 *
 * Правило одно и жёсткое: справа помещается ровно одна панель. Два независимых
 * состояния (`selectedPartId`, `selectedAreaId`) без взаимного сброса дают кадр,
 * в котором открыты обе, — и это не мигание, а именно кадр, который видит
 * человек.
 *
 * Логика вынесена из компонента сюда, чтобы её можно было проверить без React:
 * тест через рендер мерил бы разметку, а не правило.
 */

/** Что выбрано на экране. Ровно одно поле не-`null` или оба `null`. */
export interface PanelSelection {
  readonly partId: string | null;
  readonly areaId: string | null;
}

/** Клик: по детали или по участку. `null` — закрытие панели. */
export type PanelClick =
  | { readonly kind: 'part'; readonly id: string | null }
  | { readonly kind: 'area'; readonly id: string | null };

export const EMPTY_SELECTION: PanelSelection = { partId: null, areaId: null };

/**
 * Новый выбор после клика.
 *
 * Открытие одного гасит другое; закрытие (`id === null`) не воскрешает
 * предыдущий выбор, иначе крестик открывал бы соседнюю панель.
 */
export function nextSelection(current: PanelSelection, clicked: PanelClick): PanelSelection {
  if (clicked.kind === 'part') {
    return {
      partId: clicked.id,
      areaId: clicked.id === null ? current.areaId : null,
    };
  }
  return {
    areaId: clicked.id,
    partId: clicked.id === null ? current.partId : null,
  };
}
