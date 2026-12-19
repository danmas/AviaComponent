/**
 * Боты-директора матча (sim-match-bots).
 *
 * Решение — чистая функция вида, минуты и характера. Бот видит свой кабинет,
 * публичную ленту итогов и сводку соперников в том же объёме, что человек.
 * Чужих открытых заявок, чужого цеха и журнала во входе нет.
 */
import type { TermKind } from '../system/market.ts';
import { termLength } from '../system/market.ts';
import type { MatchPlayerId } from './tender.ts';
import type { RivalRow, TenderResult } from './match.ts';

export type BotStyle = 'careful' | 'greedy';

export const BOT_STYLES: Readonly<Record<'bot-1' | 'bot-2', BotStyle>> = {
  'bot-1': 'careful',
  'bot-2': 'greedy',
};

/** Доля кассы, которую «Осторожный» готов отдать за материал одного лота. */
export const CAREFUL_MATERIAL_SHARE = 0.6;

export interface BotOrderView {
  readonly id: string;
  readonly phase: string;
  readonly material: number;
  readonly launchBlocked: string | null;
  /** Расчётный срок заказа в сменах. Своя загрузка, не чужая. */
  readonly calculatedShifts: number;
}

export interface BotOfferView {
  readonly id: string;
  readonly material: number;
  readonly blockedArea: string | null;
  readonly calculatedShifts: number;
  readonly publishedAt: number;
  readonly myBid: TermKind | null;
}

export interface BotView {
  readonly playerId: MatchPlayerId;
  readonly minute: number;
  readonly balance: number;
  readonly orders: readonly BotOrderView[];
  readonly offers: readonly BotOfferView[];
  readonly results: readonly TenderResult[];
  readonly rivals: readonly RivalRow[];
}

export type BotCommand =
  | { readonly type: 'bid'; readonly lotId: string; readonly term: TermKind }
  | { readonly type: 'withdraw'; readonly lotId: string }
  | { readonly type: 'launch'; readonly orderId: string };

function unfinishedLoad(view: BotView): number {
  let load = 0;
  for (const order of view.orders) {
    if (order.phase === 'taken' || order.phase === 'launched') {
      load += order.calculatedShifts;
    }
  }
  return load;
}

function carefulTerm(view: BotView, offer: BotOfferView): TermKind | null {
  if (offer.blockedArea !== null) return null;
  if (offer.material > view.balance * CAREFUL_MATERIAL_SHARE) return null;
  const load = unfinishedLoad(view) + offer.calculatedShifts;
  for (const term of ['mid', 'long'] as const) {
    if (load <= termLength(offer.calculatedShifts, term)) {
      return term;
    }
  }
  return null;
}

function greedyTerm(view: BotView, offer: BotOfferView): TermKind | null {
  if (offer.blockedArea !== null) return null;
  if (offer.material > view.balance) return null;
  return 'short';
}

/**
 * Команды бота на минуту.
 *
 * Сначала запуски: дешёвый материал раньше, при равенстве меньший id.
 * Запуск тратит кассу, поэтому заявки считаются уже после него — иначе бот
 * обещал бы лот деньгами, которые сам же собирается потратить.
 * Покупки и улучшения бот не отправляет.
 */
export function decide(view: BotView, minute: number, style: BotStyle): readonly BotCommand[] {
  void minute;
  const commands: BotCommand[] = [];
  const ready = view.orders
    .filter((order) => order.phase === 'taken' && order.launchBlocked === null)
    .slice()
    .sort((left, right) => left.material - right.material || (left.id < right.id ? -1 : 1));
  let cash = view.balance;
  for (const order of ready) {
    if (order.material > cash) continue;
    commands.push({ type: 'launch', orderId: order.id });
    cash -= order.material;
  }
  const funded: BotView = { ...view, balance: cash };
  for (const offer of view.offers) {
    if (offer.myBid !== null) continue;
    const term = style === 'careful' ? carefulTerm(funded, offer) : greedyTerm(funded, offer);
    if (term === null) continue;
    commands.push({ type: 'bid', lotId: offer.id, term });
  }
  return commands;
}
