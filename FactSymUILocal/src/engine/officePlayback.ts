/**
 * Кабинет директора на минуту записи.
 *
 * При воспроизведении записи кабинет показывал синтетическую партию из каталога
 * и стоял на первой смене, сколько ни двигай ползунок: замер на FILM-PLAYER —
 * ползунок на смене 40, а кабинет пишет «Смена 1 / 12», счёт 45 000 ₽, склад 0.
 * При этом в записи всё есть: 116 регистраций заказов, 116 взятий, 298 строк
 * финансовой ленты.
 *
 * Здесь состояние собирается из записанных событий по минуту. Ничего не
 * пересчитывается: баланс берётся из ленты, заказы — из событий, суммы решений —
 * по ссылке `ref` на строку ленты.
 *
 * Сборка заказов и журнала делается один раз на фильм (`buildOfficeTimeline`), а
 * на минуту они только отбираются: иначе каждая перемотка пересобирала бы всё
 * заново.
 */
import type { LoadedDataset } from '../types/sim';

/** Заказ в том виде, в каком его показывает кабинет на минуте. */
export interface PlaybackOrder {
  readonly id: string;
  /** Минута появления заказа в партии. */
  readonly registeredAt: number;
  /** Срок исполнения из записи. `null` — запись срока не несёт. */
  readonly due: number | null;
  /** Взят ли заказ в работу к текущей минуте. */
  readonly taken: boolean;
  readonly takenAt: number | null;
  /** Запущен ли в цех к текущей минуте. */
  readonly launched: boolean;
  readonly launchedAt: number | null;
  /** Сколько деталей в заказе. */
  readonly pieces: number;
  readonly typeIds: readonly string[];
}

/** Строка журнала решений: что решили, когда и на какую сумму. */
export interface PlaybackJournalLine {
  readonly at: number;
  readonly kind: string;
  /** Что это было, словами. */
  readonly summary: string;
  /** Сумма из ленты по ссылке `ref`. `null` — суммы у решения нет. */
  readonly amount: number | null;
}

/** Состояние денег на минуте. */
export interface PlaybackMoney {
  /**
   * Счёт на минуте.
   *
   * `null` означает «в записи нет финансовой ленты». Ноль означал бы «денег
   * нет», а это другая величина: подменять отсутствие данных нулём нельзя.
   */
  readonly balance: number | null;
  readonly income: number;
  readonly expense: number;
}

/** Строка финансовой ленты для показа. */
export interface PlaybackLedgerLine {
  readonly at: number;
  readonly amount: number;
  readonly reason: string;
  readonly ref: string;
}

export interface OfficeAtMinute {
  readonly minute: number;
  readonly shift: number;
  readonly orders: readonly PlaybackOrder[];
  readonly journal: readonly PlaybackJournalLine[];
  readonly money: PlaybackMoney;
  /** Строки ленты до минуты, новые сверху. */
  readonly ledger: readonly PlaybackLedgerLine[];
  /**
   * Есть ли в записи финансовая лента. Когда нет — экран показывает прочерк, а
   * не 0 ₽.
   */
  readonly hasFinance: boolean;
}

/**
 * Заказ и его решения, собранные по всему фильму: перемотка только отбирает.
 */
interface OrderTimeline {
  readonly order: PlaybackOrder;
  /** Минута взятия — `null`, если не брали. */
  readonly takenAt: number | null;
  readonly launchedAt: number | null;
}

interface RawLedgerLine {
  at: number;
  amount: number;
  reason: string;
  ref?: string;
}

interface RawDecisionEvent {
  at: number;
  type?: string;
  decisionType?: string;
  batchId?: string;
  orderId?: string;
  ref?: string;
}

/** Готовый слепок фильма: то, что не зависит от минуты. */
export interface OfficeTimeline {
  readonly orders: readonly OrderTimeline[];
  readonly decisions: readonly { at: number; kind: string; ref: string }[];
  readonly ledger: readonly RawLedgerLine[];
  readonly horizonShifts: number;
  readonly shiftMinutes: number;
}

/** Названия решений для журнала. */
const DECISION_LABELS: Record<string, string> = {
  'take-order': 'Заказ взят в работу',
  'launch-order': 'Заказ запущен в цех',
  'reject-order': 'Заказ отклонён',
  'upgrade-area': 'Участок улучшен',
  'upgrade-office': 'Кабинет улучшен',
  'buy-machine': 'Куплен станок',
  priority: 'Изменён приоритет',
};

/**
 * Собирает из записи то, что не зависит от минуты.
 *
 * Один раз на фильм: заказы, решения и лента. Дальше `officeAtMinute` только
 * отбирает их по минуте.
 */
export function buildOfficeTimeline(dataset: LoadedDataset): OfficeTimeline {
  const events = (dataset.events ?? []) as readonly RawDecisionEvent[];
  const ordersRaw = (dataset.orders ?? []) as readonly {
    id: string;
    pieces?: number;
    typeIds?: readonly string[];
  }[];
  const ordersById = new Map(ordersRaw.map((order) => [order.id, order]));

  // Заказы: появление из события, срок оттуда же. `batchId` у решения — это
  // партия (`mkt-1-п1`), а заказ — её владелец (`mkt-1`): связь через префикс,
  // потому что отдельного поля с заказом решение не несёт.
  const registered = new Map<string, { at: number; due: number | null }>();
  for (const event of events) {
    if (event.type !== 'order-registered') continue;
    const orderId = event.orderId ?? event.batchId;
    if (orderId === undefined || registered.has(orderId)) continue;
    registered.set(orderId, {
      at: event.at,
      due: (event as { contractDue?: number | null }).contractDue ?? null,
    });
  }

  const takenAt = new Map<string, number>();
  const launchedAt = new Map<string, number>();
  const decisions: { at: number; kind: string; ref: string }[] = [];
  for (const event of events) {
    if (event.type !== 'decision-applied') continue;
    const kind = event.decisionType ?? 'decision';
    const subject = event.orderId ?? event.batchId ?? '';
    // Заказ из партии: `mkt-1-п1` → `mkt-1`. Записи без партии оставляем как есть.
    const orderId = subject.includes('-п') ? subject.slice(0, subject.indexOf('-п')) : subject;
    decisions.push({ at: event.at, kind, ref: orderId });
    if (kind === 'take-order' && !takenAt.has(orderId)) takenAt.set(orderId, event.at);
    if (kind === 'launch-order' && !launchedAt.has(orderId)) launchedAt.set(orderId, event.at);
  }

  const orderList: OrderTimeline[] = [];
  for (const [orderId, entry] of registered) {
    const raw = ordersById.get(orderId);
    orderList.push({
      order: {
        id: orderId,
        registeredAt: entry.at,
        due: entry.due,
        // Заполняется отбором по минуте, здесь — исходное «не взяли».
        taken: false,
        takenAt: null,
        launched: false,
        launchedAt: null,
        pieces: raw?.pieces ?? 0,
        typeIds: raw?.typeIds ?? [],
      },
      takenAt: takenAt.get(orderId) ?? null,
      launchedAt: launchedAt.get(orderId) ?? null,
    });
  }
  orderList.sort((left, right) => left.order.registeredAt - right.order.registeredAt);

  const finance = (dataset.finance ?? null) as { ledger?: readonly RawLedgerLine[] } | null;
  const ledger = (finance?.ledger ?? []).slice().sort((left, right) => left.at - right.at);

  const meta = (dataset as { meta?: { horizonShifts?: number; shiftMinutes?: number } }).meta;

  return {
    orders: orderList,
    decisions: decisions.sort((left, right) => left.at - right.at),
    ledger,
    horizonShifts: meta?.horizonShifts ?? dataset.horizonShifts ?? 0,
    shiftMinutes: meta?.shiftMinutes ?? dataset.shiftMinutes ?? 720,
  };
}

/** Баланс на минуту: последняя строка ленты не позже минуты. */
function balanceAt(ledger: readonly (RawLedgerLine & { balance?: number })[], minute: number): number | null {
  let balance: number | null = null;
  for (const line of ledger) {
    if (line.at > minute) break;
    if (typeof line.balance === 'number') balance = line.balance;
    else if (balance !== null) balance += line.amount;
    else balance = line.amount;
  }
  return balance;
}

/**
 * Состояние кабинета на минуту записи.
 *
 * Всё берётся из записанного: заказы из событий, деньги из ленты, суммы решений
 * по ссылке `ref`. Пересчёт правил модели здесь запрещён — он разошёлся бы с
 * записью при первом же изменении правил.
 */
export function officeAtMinute(
  timeline: OfficeTimeline,
  minute: number,
  openingBalance: number | null = null,
): OfficeAtMinute {
  const orders: PlaybackOrder[] = [];
  for (const entry of timeline.orders) {
    if (entry.order.registeredAt > minute) break;
    const taken = entry.takenAt !== null && entry.takenAt <= minute;
    const launched = entry.launchedAt !== null && entry.launchedAt <= minute;
    orders.push({
      ...entry.order,
      taken,
      takenAt: taken ? entry.takenAt : null,
      launched,
      launchedAt: launched ? entry.launchedAt : null,
    });
  }

  // Сумма решения — из ленты по ссылке: у взятия заказа это материалы, у
  // улучшения — его цена. Придумывать сумму нельзя, иначе журнал разойдётся с
  // деньгами на том же экране.
  const amountByRef = new Map<string, number>();
  for (const line of timeline.ledger) {
    if (line.at > minute) break;
    const ref = line.ref ?? '';
    if (ref === '') continue;
    if (!amountByRef.has(ref)) amountByRef.set(ref, line.amount);
  }

  const journal: PlaybackJournalLine[] = [];
  for (const decision of timeline.decisions) {
    if (decision.at > minute) break;
    journal.push({
      at: decision.at,
      kind: decision.kind,
      summary: DECISION_LABELS[decision.kind] ?? decision.kind,
      amount: amountByRef.get(decision.ref) ?? null,
    });
  }

  const hasFinance = timeline.ledger.length > 0;
  let income = 0;
  let expense = 0;
  const shownLedger: PlaybackLedgerLine[] = [];
  for (const line of timeline.ledger) {
    if (line.at > minute) break;
    if (line.amount >= 0) income += line.amount;
    else expense += -line.amount;
  }
  // Лента для показа — новые сверху, иначе нужное уезжает за край экрана.
  for (let index = timeline.ledger.length - 1; index >= 0; index -= 1) {
    const line = timeline.ledger[index]!;
    if (line.at > minute) continue;
    shownLedger.push({ at: line.at, amount: line.amount, reason: line.reason, ref: line.ref ?? '' });
  }

  const balance = hasFinance
    ? balanceAt(timeline.ledger as readonly (RawLedgerLine & { balance?: number })[], minute)
    : openingBalance;

  return {
    minute,
    shift: Math.floor(minute / timeline.shiftMinutes),
    orders,
    journal,
    money: { balance, income, expense },
    ledger: shownLedger,
    hasFinance,
  };
}
