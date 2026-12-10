/**
 * Финансовая лента и сводка для следа и фильма.
 *
 * Источник — только account.lines. Остаток в записи считается
 * накопительно от opening при сборке: модель строку не расширяет,
 * второго источника истины о деньгах нет.
 */
import type { Account, LedgerLine, MoneyReason } from '../system/account.ts';

export interface FinanceLine {
  readonly at: number;
  readonly amount: number;
  readonly reason: MoneyReason;
  readonly ref: string;
  /** Остаток после этого движения. Считается при сборке, в модели не хранится. */
  readonly balance: number;
}

export interface FinanceSummary {
  readonly opening: number;
  readonly income: number;
  readonly expense: number;
  readonly byReason: Readonly<Record<MoneyReason, number>>;
}

export interface Finance {
  readonly ledger: readonly FinanceLine[];
  readonly summary: FinanceSummary;
}

function emptyByReason(): Record<MoneyReason, number> {
  return {
    payment: 0,
    material: 0,
    purchase: 0,
    upgrade: 0,
    overhead: 0,
    penalty: 0,
  };
}

/**
 * Сборка финансовой ленты и сводки из счёта.
 *
 * balance записи k = opening + сумма amount[1..k].
 * Сводка считается по всей ленте.
 */
export function buildFinance(account: Account): Finance {
  const byReason = emptyByReason();
  let running = account.opening;
  let income = 0;
  let expense = 0;

  const ledger: FinanceLine[] = account.lines.map((line: LedgerLine) => {
    running += line.amount;
    if (line.amount > 0) {
      income += line.amount;
    } else {
      expense += -line.amount;
    }
    byReason[line.reason] += line.amount > 0 ? line.amount : -line.amount;
    return {
      at: line.at,
      amount: line.amount,
      reason: line.reason,
      ref: line.ref,
      balance: running,
    };
  });

  return {
    ledger,
    summary: {
      opening: account.opening,
      income,
      expense,
      byReason,
    },
  };
}

/** Поддерживаемые версии формата фильма. */
export const SUPPORTED_FILM_VERSIONS: readonly number[] = [1, 2];
