/**
 * Вид кабинета из уже пришедшего среза. Цены и участки не считаются заново.
 */
import type { OfficeResponse } from '../../../api-client/types.ts';

export const SHIFT_MINUTES = 720;

export interface SpendRow {
  readonly amount: number;
  readonly reason: 'материал' | 'станок' | 'штраф';
}

export interface DecisionStamp {
  readonly orderId: string;
  readonly kind: 'taken' | 'rejected';
  readonly shift: number;
  readonly label: 'ПРИНЯТО' | 'ОТКАЗАНО';
}

const SPEND = /^(?:списание|Списание) (\d+): (материал|покупка|штраф)$/;
const TAKE = /^взять заказ (\S+),/;
const REJECT = /^отклонить заказ (\S+)$/;

/** Списания из журнала. Покупка на экране называется «станок». */
export function spendRows(journal: readonly { readonly action: string }[]): readonly SpendRow[] {
  const rows: SpendRow[] = [];
  for (const line of journal) {
    const match = SPEND.exec(line.action);
    if (match === null) {
      continue;
    }
    const word = match[2];
    const reason = word === 'покупка' ? 'станок' : word === 'штраф' ? 'штраф' : 'материал';
    rows.push({ amount: Number(match[1]), reason });
  }
  return rows;
}

/**
 * Штамп один на заказ: первое решение в журнале. Повторный шаг смены
 * новой записи о том же заказе не добавляет.
 */
export function stampsOf(
  journal: readonly { readonly at: number; readonly action: string }[],
  shiftMinutes = SHIFT_MINUTES,
): readonly DecisionStamp[] {
  const seen = new Set<string>();
  const stamps: DecisionStamp[] = [];
  for (const line of journal) {
    const taken = TAKE.exec(line.action);
    const rejected = REJECT.exec(line.action);
    const orderId = taken?.[1] ?? rejected?.[1];
    if (orderId === undefined || seen.has(orderId)) {
      continue;
    }
    seen.add(orderId);
    const kind = taken !== null ? 'taken' : 'rejected';
    stamps.push({
      orderId,
      kind,
      shift: Math.floor(line.at / shiftMinutes),
      label: kind === 'taken' ? 'ПРИНЯТО' : 'ОТКАЗАНО',
    });
  }
  return stamps;
}

/** Сколько не хватает до цены. null — денег хватает. */
export function shortfall(balance: number, price: number): number | null {
  if (price <= balance) {
    return null;
  }
  return price - balance;
}

export interface LaunchState {
  /** Запуск закрыт: причина непустая или денег не хватает. */
  readonly closed: boolean;
  /** Причина от сервера. null — сервер запуск не запрещал. */
  readonly reason: string | null;
  /** Сколько не хватает до цены материала. null — хватает. */
  readonly lack: number | null;
}

/**
 * Можно ли запустить заказ. Решение принимается по ответу сервера, а не по
 * своим правилам: причину присылает та же проверка, что и сам запуск.
 * Деньги считаются здесь только чтобы показать недостающую сумму.
 */
export function launchState(
  order: { readonly phase: string; readonly material: number; readonly launchBlocked: string | null },
  balance: number,
): LaunchState {
  if (order.phase !== 'taken') {
    return { closed: false, reason: null, lack: null };
  }
  const lack = shortfall(balance, order.material);
  return {
    closed: order.launchBlocked !== null || lack !== null,
    reason: order.launchBlocked,
    lack,
  };
}

export function stampFor(stamps: readonly DecisionStamp[], orderId: string): DecisionStamp | null {
  return stamps.find((stamp) => stamp.orderId === orderId) ?? null;
}

export type OfficeOffer = OfficeResponse['offers'][number];
export type OfficePurchase = OfficeResponse['purchases'][number];
