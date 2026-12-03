/**
 * Различение «нет данных» и нуля.
 *
 * `null` и `0` — разные ответы: null значит «неизвестно», 0 значит «измерено,
 * вышло ноль». Заменять null нулём нельзя ни на экране, ни в вычислении:
 * нулевое покрытие на пустых данных выглядит как уверенное знание.
 *
 * Оформление — знаком и подписью, не цветом: цвет занят достоверностью.
 */

/** Знак отсутствия данных. Не дефис: он рядом с минусом в отрицательных числах. */
export const NO_VALUE_MARK = '—';

/** Подпись к прочерку: почему нет числа. */
export const NO_VALUE_NOTE = 'не заполнено';

export interface NumberText {
  /** Что печатать в ячейке показателя. */
  readonly text: string;
  /** Подпись рядом с прочерком. Пустая, когда число есть. */
  readonly note: string;
  /** Неизвестно ли значение. Экран не рисует прочерк нулём. */
  readonly missing: boolean;
}

/**
 * Число или прочерк. `null` и `undefined` — отсутствие данных,
 * `0` — полноценное значение.
 */
export function numberOrMark(value: number | null | undefined): NumberText {
  if (value === null || value === undefined || !Number.isFinite(value)) {
    return { text: NO_VALUE_MARK, note: NO_VALUE_NOTE, missing: true };
  }
  return { text: String(value), note: '', missing: false };
}

export interface MarkField {
  /** Подпись поля. Пустая — печатается только значение с единицей. */
  readonly label: string;
  readonly value: number | null | undefined;
  /** Единица после значения: «1 н/ч». */
  readonly unit?: string;
}

/**
 * Одно поле в строку: «остаток 1 н/ч» либо «остаток — н/ч (не заполнено)».
 * Порядок «подпись, значение, единица» сохранён прежним: экран не должен
 * менять вид из-за того, что появился прочерк.
 */
export function fieldText(field: MarkField): string {
  const shown = numberOrMark(field.value);
  const unit = field.unit === undefined ? '' : ` ${field.unit}`;
  const head = field.label === '' ? '' : `${field.label} `;
  if (shown.missing) {
    return `${head}${shown.text}${unit} (${shown.note})`;
  }
  return `${head}${shown.text}${unit}`;
}

/** Строка показателя из нескольких полей. null-поле печатается прочерком. */
export function joinedOrMark(fields: readonly MarkField[]): string {
  return fields.map(fieldText).join(', ');
}
