import { SHIFT_MINUTES } from '../contract/time.ts';
import type { LevelName, OverlayName } from './levels.ts';

/** Штук в партии. Садка печи — 8 штук, две партии садятся вместе. */
export const BATCH_PIECES = 4;

export const URGENT_DUE_MINUTE = SHIFT_MINUTES;
export const BREAKDOWN_RESOURCE = 'area-cnc-turn-1';
export const BREAKDOWN_UNTIL = SHIFT_MINUTES;

export interface StandOrder {
  readonly id: string;
  readonly contractDue: number | null;
  readonly material: boolean;
  readonly designDoc: boolean;
  readonly norms: boolean;
  readonly batchIds: readonly string[];
  /**
   * Тип деталей и размер каждой партии заказа.
   * Размер — атрибут: константы стенда здесь нет.
   */
  readonly batchTypes: Readonly<Record<string, { readonly typeId: string; readonly pieces: number }>>;
  /** Минута, на которой заказ регистрируется. Не выводится из других полей. */
  readonly arrivesAt: number;
  /**
   * Принят в момент поступления без отдельного решения.
   * Задаётся каталогом. Из `arrivesAt === 0` не следует.
   */
  readonly acceptedByDefault: boolean;
  /**
   * `done` — заявка пришла уже подготовленной. Этапы закрыты в минуту
   * появления, а журнал остаётся прежним: новые типы событий не пишутся,
   * иначе эталон цеха сдвинулся бы от числа отметок, а не от движения.
   * `open` — структуру, ТП, нормы и запуск закрывают роли.
   */
  readonly preparation: 'done' | 'open';
}

const BASE_ORDERS: readonly StandOrder[] = [
  {
    id: 'order-1',
    contractDue: 9 * SHIFT_MINUTES,
    material: true,
    designDoc: true,
    norms: true,
    batchIds: ['batch-1', 'batch-2'],
    batchTypes: { 'batch-1': { typeId: 'тип-1', pieces: 4 }, 'batch-2': { typeId: 'тип-2', pieces: 4 } },
    arrivesAt: 0,
    acceptedByDefault: true,
    preparation: 'done',
  },
  {
    id: 'order-2',
    contractDue: 11 * SHIFT_MINUTES,
    material: true,
    designDoc: true,
    norms: true,
    batchIds: ['batch-3'],
    batchTypes: { 'batch-3': { typeId: 'тип-3', pieces: 3 } },
    arrivesAt: 0,
    acceptedByDefault: true,
    preparation: 'done',
  },
  {
    id: 'order-3',
    contractDue: 8 * SHIFT_MINUTES,
    material: true,
    designDoc: true,
    norms: true,
    batchIds: ['batch-4'],
    batchTypes: { 'batch-4': { typeId: 'тип-1', pieces: 5 } },
    arrivesAt: 0,
    acceptedByDefault: true,
    preparation: 'done',
  },
  {
    id: 'order-4',
    contractDue: 10 * SHIFT_MINUTES,
    material: true,
    designDoc: true,
    norms: true,
    batchIds: ['batch-5', 'batch-6'],
    batchTypes: { 'batch-5': { typeId: 'тип-2', pieces: 2 }, 'batch-6': { typeId: 'тип-3', pieces: 4 } },
    arrivesAt: 0,
    acceptedByDefault: true,
    preparation: 'done',
  },
];

/** Помеха incoming: смена 4, минута 2880. Срок — две смены от поступления. */
export const INCOMING_ARRIVAL = 4 * SHIFT_MINUTES;
export const INCOMING_DUE = INCOMING_ARRIVAL + 2 * SHIFT_MINUTES;

const INCOMING_ORDER: StandOrder = {
  id: 'order-5',
  contractDue: INCOMING_DUE,
  material: true,
  designDoc: true,
  norms: true,
  batchIds: ['batch-7'],
    batchTypes: { 'batch-7': { typeId: 'тип-1', pieces: 2 } },
  arrivesAt: INCOMING_ARRIVAL,
  acceptedByDefault: false,
  preparation: 'done',
};

/** Уровень и помеха возвращают новый каталог. Базовая таблица не меняется. */
export function ordersFor(level: LevelName, overlay: OverlayName): readonly StandOrder[] {
  return BASE_ORDERS.map((order) => {
    let next = order;
    if (level === 'empty' && order.id === 'order-3') {
      next = { ...next, contractDue: null, norms: false };
    }
    if (level === 'empty' && order.id === 'order-4') {
      next = { ...next, material: false };
    }
    if (overlay === 'urgent' && next.id === 'order-4') {
      next = { ...next, contractDue: URGENT_DUE_MINUTE };
    }
    return next;
  }).concat(overlay === 'incoming' ? [INCOMING_ORDER] : []);
}
