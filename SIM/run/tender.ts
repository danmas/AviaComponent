/**
 * Тендер матча (sim-match-tender): книга заявок и выбор победителя.
 *
 * Модуль не знает ни про цех, ни про HTTP. Итог тендера — вывод из заявок, а
 * не команда журнала: откат и переигровка пересчитывают его сами, и итога без
 * породивших его заявок не бывает.
 */
import type { TermKind } from '../system/market.ts';

/** Окно тендера от первой заявки, игровых минут. */
export const TENDER_WINDOW = 360;

export const MATCH_PLAYER_IDS = ['player-1', 'bot-1', 'bot-2'] as const;
export type MatchPlayerId = (typeof MATCH_PLAYER_IDS)[number];

export function isMatchPlayerId(value: string): value is MatchPlayerId {
  return (MATCH_PLAYER_IDS as readonly string[]).includes(value);
}

/** Заявка или отзыв в журнале матча. */
export type TenderCommand =
  | { readonly type: 'bid'; readonly playerId: MatchPlayerId; readonly lotId: string; readonly term: TermKind; readonly at: number }
  | { readonly type: 'withdraw'; readonly playerId: MatchPlayerId; readonly lotId: string; readonly at: number };

export interface TenderLot {
  readonly id: string;
  readonly publishedAt: number;
  readonly expiresAt: number;
}

/** Заявка игрока, действующая на минуту итога. */
export interface ActiveBid {
  readonly playerId: MatchPlayerId;
  readonly term: TermKind;
  /** Минута последней подачи или замены. На исход не влияет. */
  readonly at: number;
}

export interface TenderState {
  readonly lotId: string;
  /** Минута первой заявки. `null` — заявок не было, тендера нет. */
  readonly openedAt: number | null;
  /** Минута итога. `null` — тендера нет. */
  readonly closesAt: number | null;
  /** Заявки, действующие на минуту `min(minute, closesAt)`. */
  readonly bids: readonly ActiveBid[];
}

/** Минута итога тендера, открытого на `openedAt`. */
export function tenderClosesAt(openedAt: number, expiresAt: number): number {
  return Math.min(openedAt + TENDER_WINDOW, expiresAt);
}

/**
 * Состояние тендера лота на минуту `minute` по журналу заявок.
 *
 * Окно открывает первая заявка и больше не закрывает: отзыв всех заявок не
 * возвращает лот в «без тендера», иначе отзыв стал бы способом тянуть время.
 */
export function tenderStateOf(
  lot: TenderLot,
  commands: readonly TenderCommand[],
  minute: number,
): TenderState {
  const own = commands
    .filter((command) => command.lotId === lot.id && command.at <= minute)
    .filter((command) => command.at >= lot.publishedAt && command.at < lot.expiresAt);
  if (own.length === 0) {
    return { lotId: lot.id, openedAt: null, closesAt: null, bids: [] };
  }
  const openedAt = own.reduce((min, command) => Math.min(min, command.at), Number.POSITIVE_INFINITY);
  const closesAt = tenderClosesAt(openedAt, lot.expiresAt);
  // После итога книга не меняется: поздние заявки сервер отклоняет, а если
  // такая всё же попала в журнал, она не должна переписать итог.
  const until = Math.min(minute, closesAt);
  const active = new Map<MatchPlayerId, ActiveBid>();
  const ordered = own
    .filter((command) => command.at <= until)
    .map((command, index) => ({ command, index }))
    .sort((left, right) => left.command.at - right.command.at || left.index - right.index);
  for (const { command } of ordered) {
    if (command.type === 'bid') {
      active.set(command.playerId, { playerId: command.playerId, term: command.term, at: command.at });
    } else {
      active.delete(command.playerId);
    }
  }
  const bids = MATCH_PLAYER_IDS.flatMap((id) => {
    const bid = active.get(id);
    return bid === undefined ? [] : [bid];
  });
  return { lotId: lot.id, openedAt, closesAt, bids };
}

/** Первые заявки по лотам: вход генератора витрины. */
export function tenderOpenings(
  commands: readonly TenderCommand[],
  minute: number,
): readonly { readonly id: string; readonly at: number }[] {
  const first = new Map<string, number>();
  for (const command of commands) {
    if (command.at > minute) continue;
    const known = first.get(command.lotId);
    if (known === undefined || command.at < known) {
      first.set(command.lotId, command.at);
    }
  }
  return [...first.entries()].map(([id, at]) => ({ id, at }));
}

/** Закрытые заказы игрока на минуту итога: всего и оплаченных без штрафа. */
export interface ReliabilityRecord {
  readonly closed: number;
  readonly onTime: number;
}

/** Надёжность: (вовремя + 1) / (закрыто + 1). У нового игрока — 1. */
export function reliabilityOf(record: ReliabilityRecord): number {
  return (record.onTime + 1) / (record.closed + 1);
}

export interface ScoredBid extends ActiveBid {
  /** Обещанный срок в сменах: `termLength(расчётный, срок)`. */
  readonly promised: number;
  readonly reliability: ReliabilityRecord;
}

/**
 * Победитель тендера.
 *
 * Меньший балл `обещанный срок / надёжность`; ничья — меньший обещанный срок;
 * снова ничья — жребий от `seed` и id лота. Сравнение крест-накрест целыми
 * числами: деление дробей дало бы ложную ничью на округлении. Минута подачи
 * не участвует ни на одном шаге.
 */
export function tenderWinner(bids: readonly ScoredBid[], seed: number, lotId: string): ScoredBid | null {
  if (bids.length === 0) {
    return null;
  }
  let best: ScoredBid[] = [];
  for (const bid of bids) {
    if (best.length === 0) {
      best = [bid];
      continue;
    }
    const top = best[0] as ScoredBid;
    // bid.promised / bid.rel ? top.promised / top.rel
    const left = bid.promised * (bid.reliability.closed + 1) * (top.reliability.onTime + 1);
    const right = top.promised * (top.reliability.closed + 1) * (bid.reliability.onTime + 1);
    if (left < right) {
      best = [bid];
    } else if (left === right) {
      if (bid.promised < top.promised) {
        best = [bid];
      } else if (bid.promised === top.promised) {
        best.push(bid);
      }
    }
  }
  if (best.length === 1) {
    return best[0] as ScoredBid;
  }
  const sorted = [...best].sort((a, b) => (a.playerId < b.playerId ? -1 : 1));
  return sorted[drawIndex(seed, lotId, sorted.length)] as ScoredBid;
}

/** Жребий: номер из `seed` и id лота, одинаковый при каждой переигровке. */
function drawIndex(seed: number, lotId: string, count: number): number {
  let hash = (seed ^ 0x7f4a7c15) | 0;
  for (let i = 0; i < lotId.length; i += 1) {
    hash = Math.imul(hash ^ lotId.charCodeAt(i), 0x01000193) | 0;
  }
  return (hash >>> 0) % count;
}
