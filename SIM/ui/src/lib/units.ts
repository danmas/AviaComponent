/**
 * Группировка очереди по единице измерения.
 *
 * Единицы несложимы: станко-час и сутки садки — разные величины, их сумма
 * не значит ничего. Поэтому группировка только раскладывает участки по
 * единицам и нигде не складывает числа между единицами. Внутри одной
 * единицы участки тоже идут списком: сервер уже выдал готовые количества,
 * и складывать их на клиенте значило бы считать второй раз.
 */

export type UnitKind = 'machine-hour' | 'person-hour' | 'norm-hour' | 'furnace-hour' | 'charge-day';

const UNIT_LABEL: Record<string, string> = {
  'norm-hour': 'н/ч',
  'machine-hour': 'станко-ч',
  'person-hour': 'чел-ч',
  'furnace-hour': 'печь-ч',
  'charge-day': 'сутки садки',
};

/** Подпись единицы. Неизвестная единица показывается как есть, а не «шт». */
export function unitLabel(kind: string): string {
  return UNIT_LABEL[kind] ?? kind;
}

export interface UnitAmount {
  readonly kind: string;
  readonly amount: number;
}

export interface UnitEntry {
  readonly areaId: string;
  readonly areaName: string;
  readonly amount: number;
}

export interface UnitGroup {
  readonly kind: string;
  readonly label: string;
  /** Участки этой единицы. Порядок — как пришёл от сервера. */
  readonly entries: readonly UnitEntry[];
  /** Готовая строка на экран: «Токарная ЧПУ 7, Фрезерная 3 станко-ч». */
  readonly text: string;
}

/**
 * Раскладка по единицам. Сумма внутри единицы не считается: сервер уже
 * выдал количество по каждому участку, и клиент его только печатает.
 */
export function groupByUnit(
  areas: readonly { readonly areaId: string; readonly areaName: string; readonly queue: UnitAmount }[],
): readonly UnitGroup[] {
  const order: string[] = [];
  const byKind = new Map<string, UnitEntry[]>();

  for (const area of areas) {
    const kind = area.queue.kind;
    if (area.queue.amount === 0) {
      continue;
    }
    const entries = byKind.get(kind);
    if (entries === undefined) {
      order.push(kind);
      byKind.set(kind, [{ areaId: area.areaId, areaName: area.areaName, amount: area.queue.amount }]);
    } else {
      entries.push({ areaId: area.areaId, areaName: area.areaName, amount: area.queue.amount });
    }
  }

  return order.map((kind) => {
    const entries = byKind.get(kind) ?? [];
    const label = unitLabel(kind);
    const text = `${entries.map((entry) => `${entry.areaName} ${entry.amount}`).join(', ')} ${label}`;
    return { kind, label, entries, text };
  });
}

/** Есть ли вообще очередь. Пустой список — «очереди нет», а не ноль. */
export function hasQueue(groups: readonly UnitGroup[]): boolean {
  return groups.length > 0;
}
