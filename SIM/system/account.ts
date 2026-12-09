/**
 * Счёт сессии. Уменьшение пишется той же записью, что меняет остаток:
 * отдельного «тихого» списания нет.
 *
 * Штраф может опустить остаток ниже нуля: отказ по нехватке относится
 * к покупке и материалу, их проверяет вызывающий до списания.
 */
export type SpendReason = 'material' | 'purchase' | 'penalty' | 'upgrade' | 'overhead';

export type MoneyReason = SpendReason | 'payment';

export interface LedgerLine {
  readonly at: number;
  readonly amount: number;
  readonly reason: MoneyReason;
  readonly ref: string;
}

export interface Account {
  readonly opening: number;
  readonly balance: number;
  readonly income: number;
  readonly expense: number;
  readonly lines: readonly LedgerLine[];
}

const SPEND: readonly SpendReason[] = ['material', 'purchase', 'penalty', 'upgrade', 'overhead'];

export function openAccount(opening: number): Account {
  if (!Number.isInteger(opening) || opening < 0) {
    throw new Error('Начальный остаток — целое число от нуля.');
  }
  return { opening, balance: opening, income: 0, expense: 0, lines: [] };
}

function wholeAmount(amount: number): void {
  if (!Number.isInteger(amount) || amount <= 0) {
    throw new Error('Сумма движения — целое число больше нуля.');
  }
}

export function receive(account: Account, amount: number, at: number, ref: string): Account {
  wholeAmount(amount);
  if (!Number.isInteger(at) || at < 0) {
    throw new Error('Момент движения — целое число минут от нуля.');
  }
  const line: LedgerLine = { at, amount, reason: 'payment', ref };
  return {
    opening: account.opening,
    balance: account.balance + amount,
    income: account.income + amount,
    expense: account.expense,
    lines: [...account.lines, line],
  };
}

export function spend(account: Account, amount: number, reason: SpendReason, at: number, ref: string): Account {
  wholeAmount(amount);
  if (!SPEND.includes(reason)) {
    throw new Error('Списание без причины не записывается.');
  }
  if (!Number.isInteger(at) || at < 0) {
    throw new Error('Момент движения — целое число минут от нуля.');
  }
  const line: LedgerLine = { at, amount: -amount, reason, ref };
  return {
    opening: account.opening,
    balance: account.balance - amount,
    income: account.income,
    expense: account.expense + amount,
    lines: [...account.lines, line],
  };
}
