/**
 * Матч: один человек и два бота на общей витрине (sim-match-tender).
 *
 * Состояние матча на минуту — чистая функция `seed`, настроек, журнала решений
 * всех игроков и минуты. Журнал хранит только решения: заявки, отзывы, запуски,
 * покупки, улучшения. Итоги тендеров и выигранные заказы выводятся из журнала,
 * поэтому откат — это обрезка журнала, а переигровка даёт тех же победителей.
 *
 * Цех каждого игрока считается существующими функциями одиночной партии:
 * `collectPayments`, `chargeOverhead`, `launch`, `buy`, `settle`. Матч добавляет
 * только связку «итог тендера → заказ победителя».
 */
import { SHIFT_MINUTES } from '../contract/time.ts';
import { MARKET_PART_TYPES } from '../plant/catalog.ts';
import type { PartType } from '../plant/stand.ts';
import {
  TENDER_WINDOW,
  isMatchPlayerId,
  reliabilityOf,
  tenderOpenings,
  tenderStateOf,
  tenderWinner,
  type MatchPlayerId,
  type ReliabilityRecord,
  type TenderCommand,
} from './tender.ts';
import {
  OPENING_BALANCE,
  awardOrder,
  buy,
  chargeOverhead,
  collectPayments,
  launch,
  launchBlock,
  manufacturingShifts,
  officeFromState,
  openGame,
  settle,
  upgradeArea,
  upgradeOffice,
  type GameState,
  type OfficeBody,
} from './game.ts';
import {
  basePayment,
  isRisky,
  isTermKind,
  paymentOf,
  termLength,
  TERM_LABEL,
  type TermKind,
} from '../system/market.ts';
import {
  marketLotsUpTo,
  nextWaveMinute,
  DEFAULT_MARKET_RHYTHM,
  type MarketLot,
  type MarketRhythm,
} from '../system/market-generator.ts';

export const MATCH_HORIZON_DEFAULT = 48;
export const MATCH_HORIZON_MIN = 12;
export const MATCH_HORIZON_MAX = 240;

export const MATCH_PLAYER_NAMES: Readonly<Record<MatchPlayerId, string>> = {
  'player-1': 'Вы',
  'bot-1': 'Осторожный',
  'bot-2': 'Жадный',
};

/** Соль цеха игрока: у каждого свой поток случайности от `seed` матча. */
const PLAYER_SEED_SALT: Readonly<Record<MatchPlayerId, number>> = {
  'player-1': 0x1f123bb5,
  'bot-1': 0x5bd1e995,
  'bot-2': 0x27d4eb2f,
};

export interface MatchConfig {
  readonly seed: number;
  readonly horizonShifts: number;
  readonly marketRhythm: MarketRhythm;
  readonly progression: boolean;
  readonly openingBalance: number;
  readonly partTypes: readonly PartType[];
}

/** Решение игрока в журнале матча. */
export type MatchPlayerCommand =
  | { readonly type: 'launch'; readonly playerId: MatchPlayerId; readonly orderId: string; readonly at: number }
  | { readonly type: 'buy'; readonly playerId: MatchPlayerId; readonly areaId: string; readonly typeId: string; readonly at: number }
  | { readonly type: 'upgrade-area'; readonly playerId: MatchPlayerId; readonly areaId: string; readonly at: number }
  | { readonly type: 'upgrade-office'; readonly playerId: MatchPlayerId; readonly at: number };

export type MatchCommand = TenderCommand | MatchPlayerCommand;

export function isTenderCommand(command: MatchCommand): command is TenderCommand {
  return command.type === 'bid' || command.type === 'withdraw';
}

/** Итог подведённого тендера. Публичен целиком, кроме проигравших сроков. */
export interface TenderResult {
  readonly lotId: string;
  readonly closedAt: number;
  readonly winner: MatchPlayerId | null;
  readonly term: TermKind | null;
  readonly promised: number | null;
  readonly bidCount: number;
  /** Кто подавал заявку. Сроки проигравших не раскрываются. */
  readonly bidders: readonly MatchPlayerId[];
}

export interface MatchSnapshot {
  readonly minute: number;
  readonly lots: readonly MarketLot[];
  readonly players: Readonly<Record<MatchPlayerId, GameState>>;
  readonly results: readonly TenderResult[];
}

export function playerSeed(seed: number, playerId: MatchPlayerId): number {
  return (seed ^ PLAYER_SEED_SALT[playerId]) | 0;
}

export function matchHorizonEnd(config: MatchConfig): number {
  return config.horizonShifts * SHIFT_MINUTES;
}

function openPlayer(config: MatchConfig, playerId: MatchPlayerId): GameState {
  // Рынок выключен: заказы игроку даёт только итог тендера. Каталог типов —
  // рыночный, тот же, по которому собрана витрина.
  return openGame({
    seed: playerSeed(config.seed, playerId),
    horizonShifts: config.horizonShifts,
    opening: config.openingBalance,
    partTypes: config.partTypes,
    progression: config.progression,
    // Каталог рыночный: классические предложения ссылаются на типы стенда,
    // которых в этом каталоге нет, и кабинет падает на первом же заказе.
    // Витрину игрока матч всё равно подменяет общей.
    market: true,
    marketRhythm: config.marketRhythm,
  });
}

/** Витрина матча на минуту: общий `seed`, объём матча, снятия по итогам тендеров. */
export function matchLotsAt(config: MatchConfig, commands: readonly MatchCommand[], minute: number): readonly MarketLot[] {
  const capped = Math.min(minute, matchHorizonEnd(config));
  const tender = commands.filter(isTenderCommand);
  return marketLotsUpTo({
    seed: config.seed,
    types: config.partTypes,
    untilMinute: capped,
    openingBalance: config.openingBalance,
    rhythm: config.marketRhythm,
    volume: 'match',
    tenderOpenings: tenderOpenings(tender, capped),
    tenderWindow: TENDER_WINDOW,
  });
}

function advancePlayer(state: GameState, minute: number): GameState {
  const paid = collectPayments(state, minute);
  return chargeOverhead(paid, Math.floor(minute / SHIFT_MINUTES));
}

function reliabilityRecord(state: GameState): ReliabilityRecord {
  let closed = 0;
  let onTime = 0;
  for (const order of state.orders) {
    if (order.phase === 'paid' || order.phase === 'penalized' || order.phase === 'missed') {
      closed += 1;
      if (order.phase === 'paid') onTime += 1;
    }
  }
  return { closed, onTime };
}

function applyPlayerCommand(state: GameState, command: MatchPlayerCommand): GameState {
  switch (command.type) {
    case 'launch':
      return launch(state, command.orderId, command.at);
    case 'buy':
      return buy(state, command.areaId, command.typeId, command.at);
    case 'upgrade-area':
      return upgradeArea(state, command.areaId, command.at);
    case 'upgrade-office':
      return upgradeOffice(state, command.at);
    default: {
      const unknown: never = command;
      throw new Error(`Неизвестная команда матча: ${JSON.stringify(unknown)}`);
    }
  }
}

/**
 * Состояние матча на минуту.
 *
 * События идут по времени: итог тендера, затем решения игроков этой минуты.
 * Надёжность для итога берётся ДО выдачи заказов этой же минуты — два тендера,
 * закрывшихся разом, судятся по одной истории.
 */
export function matchSnapshot(config: MatchConfig, commands: readonly MatchCommand[], minute: number): MatchSnapshot {
  return advanceMatch(config, null, commands, minute);
}

/**
 * Продолжить снимок вперёд.
 *
 * `from` — снимок на своей минуте по тому же журналу. Команды с `at` не больше
 * этой минуты уже учтены. Полный пересчёт с нуля на каждом событии делал
 * догон горизонта квадратичным: цех трёх игроков гонялся заново на каждой
 * публикации.
 */
export function advanceMatch(
  config: MatchConfig,
  from: MatchSnapshot | null,
  commands: readonly MatchCommand[],
  minute: number,
): MatchSnapshot {
  if (!Number.isInteger(minute) || minute < 0) {
    throw new Error('Минута матча — целое число от нуля.');
  }
  const end = matchHorizonEnd(config);
  const until = Math.min(minute, end);
  if (from !== null && until < from.minute) {
    return matchSnapshot(config, commands, until);
  }
  const lots = matchLotsAt(config, commands, until);
  const lotById = new Map(lots.map((lot) => [lot.id, lot]));
  const tender = commands.filter(isTenderCommand);
  const startAfter = from?.minute ?? -1;

  type Event =
    | { readonly at: number; readonly kind: 'close'; readonly lot: MarketLot }
    | { readonly at: number; readonly kind: 'command'; readonly command: MatchPlayerCommand; readonly index: number };
  const events: Event[] = [];
  for (const lot of lots) {
    if (lot.claimedAt !== null && lot.claimedAt <= until && lot.claimedAt <= end && lot.claimedAt > startAfter) {
      events.push({ at: lot.claimedAt, kind: 'close', lot });
    }
  }
  commands.forEach((command, index) => {
    if (!isTenderCommand(command) && command.at <= until && command.at > startAfter) {
      events.push({ at: command.at, kind: 'command', command, index });
    }
  });
  events.sort((left, right) => {
    if (left.at !== right.at) return left.at - right.at;
    if (left.kind !== right.kind) return left.kind === 'close' ? -1 : 1;
    if (left.kind === 'close' && right.kind === 'close') return left.lot.id < right.lot.id ? -1 : 1;
    if (left.kind === 'command' && right.kind === 'command') return left.index - right.index;
    return 0;
  });

  const players: Record<MatchPlayerId, GameState> = from === null
    ? {
        'player-1': openPlayer(config, 'player-1'),
        'bot-1': openPlayer(config, 'bot-1'),
        'bot-2': openPlayer(config, 'bot-2'),
      }
    : {
        'player-1': from.players['player-1'],
        'bot-1': from.players['bot-1'],
        'bot-2': from.players['bot-2'],
      };
  const results: TenderResult[] = from === null ? [] : [...from.results];

  let cursor = 0;
  while (cursor < events.length) {
    const at = (events[cursor] as Event).at;
    // Итоги этой минуты — все разом, по надёжности до выдачи заказов.
    const records: Record<MatchPlayerId, ReliabilityRecord> = {
      'player-1': reliabilityRecord(advancePlayer(players['player-1'], at)),
      'bot-1': reliabilityRecord(advancePlayer(players['bot-1'], at)),
      'bot-2': reliabilityRecord(advancePlayer(players['bot-2'], at)),
    };
    while (cursor < events.length && (events[cursor] as Event).at === at) {
      const event = events[cursor] as Event;
      if (event.kind === 'close') {
        const lot = lotById.get(event.lot.id) as MarketLot;
        const state = tenderStateOf(lot, tender, at);
        const scored = state.bids.map((bid) => {
          const calculated = manufacturingShifts(lot.lines, config.partTypes);
          return { ...bid, promised: termLength(calculated, bid.term), reliability: records[bid.playerId] };
        });
        const winner = tenderWinner(scored, config.seed, lot.id);
        results.push({
          lotId: lot.id,
          closedAt: at,
          winner: winner?.playerId ?? null,
          term: winner?.term ?? null,
          promised: winner?.promised ?? null,
          bidCount: state.bids.length,
          bidders: state.bids.map((bid) => bid.playerId),
        });
        if (winner !== null) {
          players[winner.playerId] = awardOrder(advancePlayer(players[winner.playerId], at), lot, winner.term, at);
        }
      } else {
        const id = event.command.playerId;
        players[id] = applyPlayerCommand(advancePlayer(players[id], at), event.command);
      }
      cursor += 1;
    }
  }

  for (const id of Object.keys(players) as MatchPlayerId[]) {
    players[id] = advancePlayer(players[id], until);
  }
  results.sort((left, right) => left.closedAt - right.closedAt || (left.lotId < right.lotId ? -1 : 1));
  const winners = new Map(results.filter((row) => row.winner !== null).map((row) => [row.lotId, row]));
  const stamped = lots.map((lot) => {
    const result = winners.get(lot.id);
    if (result === undefined || result.closedAt > until) return lot;
    return { ...lot, claimedBy: result.winner, claimedAt: result.closedAt };
  });
  return { minute: until, lots: stamped, players, results };
}

/** Лот на витрине матча: свободен, опубликован и ещё не снят. */
export function lotOnBoard(lot: MarketLot, minute: number): boolean {
  if (lot.publishedAt > minute || minute >= lot.expiresAt) return false;
  return lot.claimedAt === null || lot.claimedAt > minute;
}

export interface MatchTermOffer {
  readonly kind: TermKind;
  readonly label: string;
  readonly shifts: number;
  readonly payment: number;
  readonly profit: number;
  readonly risky: boolean;
}

/** Три срока лота для карточки тендера. */
export function matchTermsOf(lot: MarketLot, partTypes: readonly PartType[], catalogPrices: GameState['catalog']): readonly MatchTermOffer[] {
  const calculated = manufacturingShifts(lot.lines, partTypes);
  const base = basePayment(lot.lines, catalogPrices);
  const material = lot.material;
  return (['short', 'mid', 'long'] as const).map((kind) => {
    const shifts = termLength(calculated, kind);
    const payment = paymentOf(base, kind);
    return { kind, label: TERM_LABEL[kind], shifts, payment, profit: payment - material, risky: isRisky(shifts, calculated) };
  });
}

/** Проверка заявки до записи в журнал. Возвращает причину отказа или `null`. */
export function bidRefusal(
  config: MatchConfig,
  snapshot: MatchSnapshot,
  playerId: MatchPlayerId,
  lotId: string,
  term: string,
  at: number,
): string | null {
  if (!isTermKind(term)) {
    return 'Срок заявки: short, mid или long.';
  }
  const lot = snapshot.lots.find((item) => item.id === lotId);
  if (lot === undefined || lot.publishedAt > at) {
    return `Лота «${lotId}» на витрине нет.`;
  }
  if (!lotOnBoard(lot, at)) {
    return lot.claimedAt !== null && lot.claimedAt <= at
      ? `Тендер по лоту «${lotId}» уже подведён.`
      : `Лот «${lotId}» уже ушёл с витрины.`;
  }
  void config;
  void playerId;
  return null;
}

export function withdrawRefusal(snapshot: MatchSnapshot, commands: readonly MatchCommand[], playerId: MatchPlayerId, lotId: string, at: number): string | null {
  const lot = snapshot.lots.find((item) => item.id === lotId);
  if (lot === undefined) {
    return `Лота «${lotId}» на витрине нет.`;
  }
  const state = tenderStateOf(lot, commands.filter(isTenderCommand), at);
  if (state.closesAt !== null && at >= state.closesAt) {
    return `Тендер по лоту «${lotId}» уже подведён.`;
  }
  if (!state.bids.some((bid) => bid.playerId === playerId)) {
    return `Заявки на лот «${lotId}» у вас нет.`;
  }
  return null;
}

/** Надёжность игрока на минуту снимка. */
export function playerReliability(state: GameState): number {
  return reliabilityOf(reliabilityRecord(state));
}

export interface MatchOffice extends OfficeBody {
  readonly match: true;
  readonly playerId: MatchPlayerId;
  /** Открытые тендеры: своя заявка и минуты окна. Чужих заявок здесь нет. */
  readonly tenders: readonly {
    readonly lotId: string;
    readonly openedAt: number | null;
    readonly closesAt: number | null;
    readonly myBid: TermKind | null;
  }[];
}

/**
 * Кабинет игрока в матче: обычный кабинет одиночной партии, но витрина —
 * общая, с тремя сроками и окном тендера. Чужая заявка не попадает в ответ.
 */
export function matchOffice(
  config: MatchConfig,
  snapshot: MatchSnapshot,
  commands: readonly MatchCommand[],
  playerId: MatchPlayerId,
): MatchOffice {
  const state = snapshot.players[playerId];
  const minute = snapshot.minute;
  const body = officeFromState(state, {
    horizonShifts: config.horizonShifts,
    shift: Math.min(Math.floor(minute / SHIFT_MINUTES), config.horizonShifts - 1),
    minute,
  });
  const tender = commands.filter(isTenderCommand);
  const board = snapshot.lots.filter((lot) => lotOnBoard(lot, minute));
  const offers = board.map((lot) => {
    return {
      id: lot.id,
      templateId: lot.templateId,
      complexity: lot.complexity,
      lines: lot.lines,
      material: lot.material,
      blockedArea: blockedAreaOf(state, lot, minute),
      terms: matchTermsOf(lot, config.partTypes, state.catalog),
      publishedAt: lot.publishedAt,
      expiresAt: lot.expiresAt,
    };
  });
  const tenders = board.map((lot) => {
    const tenderState = tenderStateOf(lot, tender, minute);
    const mine = tenderState.bids.find((bid) => bid.playerId === playerId);
    return {
      lotId: lot.id,
      openedAt: tenderState.openedAt,
      closesAt: tenderState.closesAt,
      myBid: mine?.term ?? null,
    };
  });
  const empty = offers.length === 0;
  const nextWave = empty && config.marketRhythm === 'uneven'
    ? nextWaveMinute({
        seed: config.seed,
        types: config.partTypes,
        rhythm: config.marketRhythm,
        minute,
        openingBalance: config.openingBalance,
        volume: 'match',
      })
    : null;
  return {
    ...body,
    offers,
    marketRhythm: config.marketRhythm,
    nextWaveMinute: nextWave,
    match: true,
    playerId,
    tenders,
  };
}

/**
 * Участок без станка для маршрута лота — та же проверка `launchBlock`, что у
 * запуска в одиночной партии. Наружу идёт только имя участка, как в кабинете.
 */
function blockedAreaOf(state: GameState, lot: MarketLot, minute: number): string | null {
  const machines = [
    ...state.fleet.map((machine) => ({ areaId: machine.areaId, machineClass: machine.machineClass, availableFrom: 0 })),
    ...state.owned.map((machine) => ({ areaId: machine.areaId, machineClass: machine.machineClass, availableFrom: machine.availableFrom })),
  ];
  const refusal = launchBlock(lot.lines, machines, minute, state.partTypes);
  if (refusal === null) return null;
  const match = /«([^»]+)»/.exec(refusal);
  return match?.[1] ?? null;
}

/** Есть ли у игрока все станки маршрута лота. */
export function hasMachinesFor(state: GameState, lot: MarketLot, minute: number): boolean {
  return blockedAreaOf(state, lot, minute) === null;
}

export interface RivalOrder {
  readonly id: string;
  readonly phase: string;
  readonly term: TermKind;
  readonly due: number;
  readonly result: number;
}

export interface RivalRow {
  readonly playerId: MatchPlayerId;
  readonly name: string;
  readonly balance: number;
  readonly reliability: number;
  readonly inWork: readonly RivalOrder[];
  readonly done: readonly RivalOrder[];
}

/** Сводка соперников: касса, надёжность, в работе, выполненные. Без цеха. */
export function rivalRows(snapshot: MatchSnapshot): readonly RivalRow[] {
  return (Object.keys(snapshot.players) as MatchPlayerId[]).map((playerId) => {
    const state = snapshot.players[playerId];
    const row = (order: GameState['orders'][number]): RivalOrder => ({
      id: order.id,
      phase: order.phase,
      term: order.term,
      due: order.due,
      result: order.paid - order.materialSpent - order.penalty,
    });
    return {
      playerId,
      name: MATCH_PLAYER_NAMES[playerId],
      balance: state.account.balance,
      reliability: playerReliability(state),
      inWork: state.orders.filter((order) => order.phase === 'taken' || order.phase === 'launched').map(row),
      done: state.orders.filter((order) => order.phase === 'paid' || order.phase === 'penalized' || order.phase === 'missed').map(row),
    };
  });
}

export interface MatchPlace {
  readonly playerId: MatchPlayerId;
  readonly place: number;
  readonly balance: number;
  readonly reliability: number;
}

/**
 * Итог матча: каждому игроку `settle` одиночной партии, места по кассе,
 * при равной кассе — по надёжности, при равенстве обоих место общее.
 */
export function matchOutcome(snapshot: MatchSnapshot): { readonly players: Readonly<Record<MatchPlayerId, GameState>>; readonly places: readonly MatchPlace[] } {
  const settled: Record<MatchPlayerId, GameState> = {
    'player-1': settle(snapshot.players['player-1']),
    'bot-1': settle(snapshot.players['bot-1']),
    'bot-2': settle(snapshot.players['bot-2']),
  };
  const rows = (Object.keys(settled) as MatchPlayerId[]).map((playerId) => ({
    playerId,
    balance: settled[playerId].account.balance,
    reliability: playerReliability(settled[playerId]),
  }));
  rows.sort((a, b) => b.balance - a.balance || b.reliability - a.reliability);
  const places: MatchPlace[] = [];
  rows.forEach((row, index) => {
    const previous = places[index - 1];
    const tied = previous !== undefined && previous.balance === row.balance && previous.reliability === row.reliability;
    places.push({ ...row, place: tied ? previous.place : index + 1 });
  });
  return { players: settled, places };
}

export function defaultMatchConfig(input: Partial<MatchConfig> & { readonly seed: number }): MatchConfig {
  return {
    seed: input.seed,
    horizonShifts: input.horizonShifts ?? MATCH_HORIZON_DEFAULT,
    marketRhythm: input.marketRhythm ?? DEFAULT_MARKET_RHYTHM,
    progression: input.progression ?? false,
    openingBalance: input.openingBalance ?? OPENING_BALANCE,
    partTypes: input.partTypes ?? MARKET_PART_TYPES,
  };
}

export { isMatchPlayerId };
