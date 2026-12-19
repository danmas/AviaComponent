/**
 * Матч по HTTP: одни часы, общая витрина, журнал решений всех игроков.
 *
 * Одиночная сессия этот модуль не вызывает. Часы скопированы с сессии:
 * приватные функции `sessions.ts` наружу не выходят.
 */
import { randomUUID } from 'node:crypto';

import { CONTRACT_STAND } from '../contract/stand.ts';
import { TIME_SCALES } from '../contract/progression.ts';
import { SHIFT_MINUTES } from '../contract/time.ts';
import { MARKET_PART_TYPES, readCatalog } from '../plant/catalog.ts';
import { pastMinuteRefusal } from '../run/rewind.ts';
import { collectPayments, launchRefusal, manufacturingShifts, shopAt, traceAt, type GameState } from '../run/game.ts';
import { materialCost } from '../system/market.ts';
import { isTermKind, type TermKind } from '../system/market.ts';
import { DEFAULT_MARKET_RHYTHM, type MarketRhythm } from '../system/market-generator.ts';
import { BOT_STYLES, decide, type BotStyle, type BotView } from '../run/bots.ts';
import {
  advanceMatch,
  matchLotsAt,
  MATCH_HORIZON_DEFAULT,
  MATCH_HORIZON_MAX,
  MATCH_HORIZON_MIN,
  MATCH_PLAYER_NAMES,
  bidRefusal,
  defaultMatchConfig,
  isTenderCommand,
  matchHorizonEnd,
  hasMachinesFor,
  lotOnBoard,
  matchOffice,
  matchOutcome,
  matchSnapshot,
  playerReliability,
  rivalRows,
  withdrawRefusal,
  type MatchCommand,
  type MatchConfig,
  type MatchPlayerCommand,
  type MatchSnapshot,
} from '../run/match.ts';
import { MATCH_PLAYER_IDS, isMatchPlayerId, tenderStateOf, type MatchPlayerId, type TenderCommand } from '../run/tender.ts';
import { ApiError, type ClockState, type OfficeActInput, type Sender } from './sessions.ts';

const RIVAL_CLOSED = 'О сопернике видны касса и заказы.';

export interface CreateMatchInput {
  readonly seed: number;
  readonly marketRhythm?: string;
  readonly progressionMode?: boolean;
  readonly openingBalance?: number;
  readonly timeScale?: number;
  readonly horizonShifts?: number;
  readonly bots?: number;
}

interface MatchClock {
  elapsedMinutes: number;
  running: boolean;
  lastTickAt: number | null;
  timer: ReturnType<typeof setInterval> | null;
  timeScale: number;
}

interface MatchScenario {
  readonly id: string;
  readonly name: string;
  readonly createdAt: string;
  readonly cutoff: number;
  readonly dropped: readonly MatchCommand[];
  readonly kept: readonly MatchCommand[];
}

interface Match {
  readonly id: string;
  readonly config: MatchConfig;
  readonly timeScaleStart: number;
  commands: MatchCommand[];
  scenarios: MatchScenario[];
  clock: MatchClock;
  /** Минута, до которой боты уже рассмотрели мир. −1 — ещё не ходили. */
  botsThrough: number;
  finished: boolean;
  listeners: Set<Sender>;
  seq: number;
}

export interface MatchStore {
  create(input: CreateMatchInput): object;
  summary(id: string): object;
  office(id: string, playerId: string): object;
  officeAct(id: string, playerId: string, input: OfficeActInput): object;
  gameShop(id: string, playerId: string, minute?: number): object;
  trace(id: string, playerId: string): object;
  start(id: string): ClockState;
  pause(id: string): ClockState;
  pace(id: string, timeScale: number): ClockState;
  clock(id: string): ClockState;
  rewind(id: string, to: number): object;
  scenarios(id: string): object;
  journal(id: string): readonly MatchCommand[];
  /** Прокрутить часы и ботов до минуты. Для тестов и догона, не отдельный игровой маршрут. */
  advanceTo(id: string, minute: number): ClockState;
  attach(id: string, sender: Sender): void;
  detach(id: string, sender: Sender): void;
}

function rhythmOf(value: string | undefined): MarketRhythm {
  if (value === undefined) return DEFAULT_MARKET_RHYTHM;
  if (value !== 'steady' && value !== 'uneven') {
    throw new ApiError(400, `Ритм рынка: steady, uneven. Получено «${String(value)}».`);
  }
  return value;
}

function timeScaleOf(value: number | undefined): number {
  if (value === undefined) return 1;
  if (!(TIME_SCALES as readonly number[]).includes(value)) {
    throw new ApiError(400, `Множитель темпа: ${TIME_SCALES.join(', ')}. Получено ${String(value)}.`);
  }
  return value;
}

function liveMinutesPerSecond(clock: MatchClock): number {
  return CONTRACT_STAND.minutesPerSecond * clock.timeScale;
}

function clockMinute(match: Match): number {
  const clock = match.clock;
  const end = matchHorizonEnd(match.config);
  let minute = clock.elapsedMinutes;
  if (clock.running && clock.lastTickAt !== null) {
    minute += ((Date.now() - clock.lastTickAt) / 1000) * liveMinutesPerSecond(clock);
  }
  return Math.min(minute, end);
}

function clockStop(match: Match): void {
  const clock = match.clock;
  if (clock.timer !== null) {
    clearInterval(clock.timer);
    clock.timer = null;
  }
  if (clock.running) {
    clock.elapsedMinutes = clockMinute(match);
  }
  clock.running = false;
  clock.lastTickAt = null;
}

function clockView(match: Match): ClockState {
  const minute = Math.floor(clockMinute(match));
  return {
    running: match.clock.running,
    minute,
    currentShift: Math.min(Math.floor(minute / SHIFT_MINUTES), match.config.horizonShifts),
    horizonShifts: match.config.horizonShifts,
    minutesPerSecond: match.clock.running ? liveMinutesPerSecond(match.clock) : 0,
    timeScale: match.clock.timeScale,
    liveMinutesPerSecond: liveMinutesPerSecond(match.clock),
  };
}

const snapshotCache = new WeakMap<Match, { key: string; count: number; byMinute: Map<number, MatchSnapshot> }>();

function journalKey(match: Match): string {
  return `${match.commands.length}:${match.commands.at(-1)?.at ?? -1}:${match.commands.at(-1)?.type ?? ''}`;
}

function snapshotOf(match: Match, minute: number): MatchSnapshot {
  const key = journalKey(match);
  let cache = snapshotCache.get(match);
  if (cache === undefined || cache.key !== key) {
    const previous = cache;
    cache = { key, count: match.commands.length, byMinute: new Map() };
    snapshotCache.set(match, cache);
    // Журнал дописан: снимки с минуты новой команды устарели, более ранние можно продолжить.
    if (previous !== undefined && match.commands.length >= previous.count) {
      const fresh = match.commands.slice(previous.count);
      const earliest = fresh.reduce((min, command) => Math.min(min, command.at), minute);
      for (const snap of previous.byMinute.values()) {
        if (snap.minute < earliest) cache.byMinute.set(snap.minute, snap);
      }
    }
  }
  const hit = cache.byMinute.get(minute);
  if (hit !== undefined) return hit;
  let base: MatchSnapshot | null = null;
  for (const snap of cache.byMinute.values()) {
    if (snap.minute <= minute && (base === null || snap.minute > base.minute)) base = snap;
  }
  const snap = base === null
    ? matchSnapshot(match.config, match.commands, minute)
    : advanceMatch(match.config, base, match.commands, minute);
  cache.byMinute.set(minute, snap);
  return snap;
}

function requireHuman(playerId: string): void {
  if (!isMatchPlayerId(playerId)) {
    throw new ApiError(404, 'Игрока нет.');
  }
  if (playerId !== 'player-1') {
    throw new ApiError(403, RIVAL_CLOSED);
  }
}

function styleOf(playerId: MatchPlayerId): BotStyle | null {
  if (playerId === 'bot-1' || playerId === 'bot-2') return BOT_STYLES[playerId];
  return null;
}

function botView(match: Match, snapshot: MatchSnapshot, playerId: MatchPlayerId): BotView {
  const state = snapshot.players[playerId];
  const rivals = rivalRows(snapshot);
  const tender = match.commands.filter(isTenderCommand);
  return {
    playerId,
    minute: snapshot.minute,
    balance: state.account.balance,
    orders: state.orders.map((order) => ({
      id: order.id,
      phase: order.phase,
      material: materialCost(order.lines, state.catalog),
      launchBlocked: order.phase === 'taken' ? launchRefusal(state, order, snapshot.minute) : null,
      calculatedShifts: manufacturingShifts(order.lines, state.partTypes),
    })),
    offers: snapshot.lots.filter((lot) => lotOnBoard(lot, snapshot.minute)).map((lot) => {
      const book = tenderStateOf(lot, tender, snapshot.minute);
      const mine = book.bids.find((bid) => bid.playerId === playerId);
      return {
        id: lot.id,
        material: lot.material,
        blockedArea: hasMachinesFor(state, lot, snapshot.minute) ? null : 'нет станка',
        calculatedShifts: manufacturingShifts(lot.lines, state.partTypes),
        publishedAt: lot.publishedAt,
        myBid: mine?.term ?? null,
      };
    }),
    results: snapshot.results.map((row) => ({
      lotId: row.lotId,
      closedAt: row.closedAt,
      winner: row.winner,
      term: row.term,
      promised: row.promised,
      bidCount: row.bidCount,
      // Кто именно подавал, боту для решения не нужно. Сроки проигравших
      // в итоге и так не раскрываются.
      bidders: [],
    })),
    rivals,
  };
}

function applyBotCommand(match: Match, playerId: MatchPlayerId, command: { type: string; lotId?: string; term?: TermKind; orderId?: string }, at: number): void {
  const snapshot = snapshotOf(match, at);
  if (command.type === 'bid' && command.lotId !== undefined && command.term !== undefined) {
    const refusal = bidRefusal(match.config, snapshot, playerId, command.lotId, command.term, at);
    if (refusal !== null) return;
    match.commands.push({ type: 'bid', playerId, lotId: command.lotId, term: command.term, at });
    return;
  }
  if (command.type === 'launch' && command.orderId !== undefined) {
    const next: MatchPlayerCommand = { type: 'launch', playerId, orderId: command.orderId, at };
    try {
      const snap = snapshotOf(match, at);
      const state = snap.players[playerId];
      const order = state.orders.find((item) => item.id === command.orderId);
      if (order === undefined || order.phase !== 'taken') return;
      match.commands.push(next);
      try {
        snapshotOf(match, at);
      } catch {
        match.commands.pop();
        return;
      }
    } catch {
      return;
    }
  }
}

function nextPaymentMinute(state: GameState, after: number, until: number): number | null {
  if (!state.orders.some((order) => order.phase === 'launched')) return null;
  // Прогон только до ближайшей границы: оплата позже неё и так попадёт
  // на начало следующей смены, а полный горизонт на каждом событии слишком дорог.
  const paid = collectPayments(state, until);
  let best: number | null = null;
  for (const order of paid.orders) {
    if (order.finishedAt === null || order.finishedAt <= after || order.finishedAt > until) continue;
    if (best === null || order.finishedAt < best) best = order.finishedAt;
  }
  return best;
}

function nextBotMinute(match: Match, after: number, until: number): number | null {
  const end = matchHorizonEnd(match.config);
  const limit = Math.min(until, end - 1);
  if (after >= limit) return null;
  const lots = matchLotsAt(match.config, match.commands, limit);
  const candidates: number[] = [];
  const consider = (minute: number) => {
    if (minute > after && minute <= limit) candidates.push(minute);
  };
  if (after < 0) consider(0);
  const firstShift = after < 0 ? 0 : (Math.floor(after / SHIFT_MINUTES) + 1) * SHIFT_MINUTES;
  consider(firstShift);
  for (const lot of lots) {
    consider(lot.publishedAt);
    if (lot.claimedAt !== null) consider(lot.claimedAt);
  }
  if (after >= 0 && after % SHIFT_MINUTES === 0) {
    const shiftEnd = Math.min(limit, after + SHIFT_MINUTES);
    const snap = snapshotOf(match, after);
    for (const id of MATCH_PLAYER_IDS) {
      const pay = nextPaymentMinute(snap.players[id], after, shiftEnd);
      if (pay !== null) consider(pay);
    }
  }
  if (candidates.length === 0) return null;
  return Math.min(...candidates);
}

function runBotsAt(match: Match, minute: number): void {
  const end = matchHorizonEnd(match.config);
  if (minute >= end) return;
  const snapshot = snapshotOf(match, minute);
  for (const playerId of ['bot-1', 'bot-2'] as const) {
    const style = styleOf(playerId);
    if (style === null) continue;
    const view = botView(match, snapshot, playerId);
    const commands = decide(view, minute, style);
    for (const command of commands) {
      applyBotCommand(match, playerId, command, minute);
    }
  }
}

function catchUpBots(match: Match, until: number): void {
  const end = matchHorizonEnd(match.config);
  const limit = Math.min(Math.floor(until), end - 1);
  if (limit < 0) return;
  let guard = 0;
  while (guard < 20000) {
    guard += 1;
    const next = nextBotMinute(match, match.botsThrough, limit);
    if (next === null) break;
    runBotsAt(match, next);
    match.botsThrough = next;
  }
  if (match.botsThrough < limit) match.botsThrough = limit;
}

function finishIfDue(match: Match, minute: number): void {
  const end = matchHorizonEnd(match.config);
  if (minute < end) return;
  clockStop(match);
  match.clock.elapsedMinutes = end;
  match.finished = true;
  catchUpBots(match, end - 1);
}

function syncClock(match: Match): number {
  const minute = clockMinute(match);
  finishIfDue(match, minute);
  if (!match.finished && match.clock.running) {
    catchUpBots(match, Math.floor(minute));
  }
  return Math.floor(clockMinute(match));
}

function publicResults(snapshot: MatchSnapshot) {
  return snapshot.results.map((row) => ({
    lotId: row.lotId,
    closedAt: row.closedAt,
    winner: row.winner,
    winnerName: row.winner === null ? null : MATCH_PLAYER_NAMES[row.winner],
    term: row.term,
    promised: row.promised,
    bidCount: row.bidCount,
  }));
}

export function createMatchStore(): MatchStore {
  const matches = new Map<string, Match>();

  function take(id: string): Match {
    const match = matches.get(id);
    if (match === undefined) throw new ApiError(404, 'Матч не найден.');
    return match;
  }

  function publish(match: Match, type: string, payload: unknown): void {
    match.seq += 1;
    const message = JSON.stringify({ seq: match.seq, type, payload });
    for (const listener of match.listeners) listener.send(message);
  }

  function startTimer(match: Match): void {
    const timer = setInterval(() => {
      if (!match.clock.running) return;
      const before = match.finished;
      const minute = syncClock(match);
      if (!before && match.finished) {
        publish(match, 'match-finished', { minute });
      }
    }, 200);
    if (typeof timer.unref === 'function') timer.unref();
    match.clock.timer = timer;
  }

  return {
    create(input) {
      if (!Number.isInteger(input.seed)) throw new ApiError(400, 'Seed должен быть целым числом.');
      if (input.bots !== undefined && input.bots !== 2) {
        throw new ApiError(400, 'В матче два бота: другое число не поддерживается.');
      }
      const horizonShifts = input.horizonShifts ?? MATCH_HORIZON_DEFAULT;
      if (!Number.isInteger(horizonShifts) || horizonShifts < MATCH_HORIZON_MIN || horizonShifts > MATCH_HORIZON_MAX) {
        throw new ApiError(400, `Горизонт матча: целое число смен от ${MATCH_HORIZON_MIN} до ${MATCH_HORIZON_MAX}.`);
      }
      if (input.openingBalance !== undefined && (!Number.isInteger(input.openingBalance) || input.openingBalance < 0)) {
        throw new ApiError(400, 'openingBalance должен быть целым неотрицательным числом.');
      }
      const catalog = readCatalog();
      const partTypes = catalog.source === 'default' ? MARKET_PART_TYPES : catalog.types;
      const config = defaultMatchConfig({
        seed: input.seed,
        horizonShifts,
        marketRhythm: rhythmOf(input.marketRhythm),
        progression: input.progressionMode === true,
        ...(input.openingBalance === undefined ? {} : { openingBalance: input.openingBalance }),
        partTypes,
      });
      const timeScale = timeScaleOf(input.timeScale);
      const match: Match = {
        id: randomUUID(),
        config,
        timeScaleStart: timeScale,
        commands: [],
        scenarios: [],
        clock: { elapsedMinutes: 0, running: false, lastTickAt: null, timer: null, timeScale },
        botsThrough: -1,
        finished: false,
        listeners: new Set(),
        seq: 0,
      };
      matches.set(match.id, match);
      const snap = snapshotOf(match, 0);
      return {
        id: match.id,
        seed: config.seed,
        horizonShifts: config.horizonShifts,
        marketRhythm: config.marketRhythm,
        players: MATCH_PLAYER_IDS.map((playerId) => ({
          playerId,
          name: MATCH_PLAYER_NAMES[playerId],
          balance: snap.players[playerId].account.balance,
        })),
        clock: clockView(match),
      };
    },

    summary(id) {
      const match = take(id);
      const minute = syncClock(match);
      const snap = snapshotOf(match, minute);
      const rivals = rivalRows(snap);
      const outcome = match.finished ? matchOutcome(snap) : null;
      return {
        id: match.id,
        seed: match.config.seed,
        minute,
        horizonShifts: match.config.horizonShifts,
        marketRhythm: match.config.marketRhythm,
        finished: match.finished,
        clock: clockView(match),
        players: rivals.map((row) => ({
          ...row,
          place: outcome?.places.find((place) => place.playerId === row.playerId)?.place ?? null,
          balance: outcome === null ? row.balance : outcome.players[row.playerId].account.balance,
          reliability: outcome === null ? row.reliability : playerReliability(outcome.players[row.playerId]),
        })),
        results: publicResults(snap),
        places: outcome?.places ?? null,
      };
    },

    office(id, playerId) {
      requireHuman(playerId);
      const match = take(id);
      const minute = syncClock(match);
      const snap = snapshotOf(match, minute);
      return matchOffice(match.config, snap, match.commands, 'player-1');
    },

    officeAct(id, playerId, input) {
      if (!isMatchPlayerId(playerId)) throw new ApiError(404, 'Игрока нет.');
      if (playerId !== 'player-1') {
        throw new ApiError(409, 'За бота решать нельзя.');
      }
      const match = take(id);
      const minute = syncClock(match);
      if (match.finished || minute >= matchHorizonEnd(match.config)) {
        throw new ApiError(409, 'Матч закончен: решения больше не принимаются.');
      }
      if (input.at === undefined || !Number.isInteger(input.at) || input.at < 0) {
        throw new ApiError(400, 'Решение кабинета требует минуту.');
      }
      const past = pastMinuteRefusal(input.at, Math.floor(minute / SHIFT_MINUTES));
      if (past !== null) throw new ApiError(409, past);
      if (input.at > minute) {
        throw new ApiError(409, 'Минута решения ещё не наступила.');
      }
      if (input.type === 'take') {
        throw new ApiError(409, 'Заказы матча идут через тендер.');
      }
      const at = input.at;
      let command: MatchCommand;
      if (input.type === 'bid') {
        const lotId = (input.offerId ?? '').trim();
        if (lotId.length === 0) throw new ApiError(400, 'Заявка требует идентификатор лота.');
        const term = input.term ?? '';
        if (!isTermKind(term)) throw new ApiError(400, 'Срок заявки: short, mid или long.');
        const refusal = bidRefusal(match.config, snapshotOf(match, at), 'player-1', lotId, term, at);
        if (refusal !== null) throw new ApiError(409, refusal);
        command = { type: 'bid', playerId: 'player-1', lotId, term, at };
      } else if (input.type === 'withdraw') {
        const lotId = (input.offerId ?? '').trim();
        if (lotId.length === 0) throw new ApiError(400, 'Отзыв требует идентификатор лота.');
        const refusal = withdrawRefusal(snapshotOf(match, at), match.commands, 'player-1', lotId, at);
        if (refusal !== null) throw new ApiError(409, refusal);
        command = { type: 'withdraw', playerId: 'player-1', lotId, at };
      } else if (input.type === 'launch') {
        const orderId = (input.orderId ?? '').trim();
        if (orderId.length === 0) throw new ApiError(400, 'Запуск требует заявку.');
        command = { type: 'launch', playerId: 'player-1', orderId, at };
      } else if (input.type === 'buy') {
        command = {
          type: 'buy',
          playerId: 'player-1',
          areaId: (input.areaId ?? '').trim(),
          typeId: (input.typeId ?? '').trim(),
          at,
        };
        if (command.areaId.length === 0 || command.typeId.length === 0) {
          throw new ApiError(400, 'Покупка станка требует участок и тип.');
        }
      } else if (input.type === 'upgrade-area') {
        const areaId = (input.areaId ?? '').trim();
        if (areaId.length === 0) throw new ApiError(400, 'Апгрейд участка требует участок.');
        command = { type: 'upgrade-area', playerId: 'player-1', areaId, at };
      } else if (input.type === 'upgrade-office') {
        command = { type: 'upgrade-office', playerId: 'player-1', at };
      } else {
        throw new ApiError(400, 'Решение кабинета матча: bid, withdraw, launch, buy, upgrade-area, upgrade-office.');
      }
      if (!isTenderCommand(command)) {
        try {
          matchSnapshot(match.config, [...match.commands, command], at);
        } catch (error) {
          const message = error instanceof Error ? error.message : 'Решение кабинета отклонено.';
          throw new ApiError(409, message);
        }
      }
      match.commands.push(command);
      publish(match, 'decision', { playerId: 'player-1', type: command.type, at });
      const snap = snapshotOf(match, minute);
      return matchOffice(match.config, snap, match.commands, 'player-1');
    },

    gameShop(id, playerId, minute) {
      requireHuman(playerId);
      const match = take(id);
      const now = syncClock(match);
      const at = minute ?? now;
      if (!Number.isInteger(at) || at < 0 || at > now) {
        throw new ApiError(400, 'Минута среза — уже наступившая минута матча.');
      }
      const snap = snapshotOf(match, at);
      try {
        const reality = shopAt(snap.players['player-1'], at);
        return { layer: 'game-shop', shift: at / SHIFT_MINUTES, reality };
      } catch (error) {
        const message = error instanceof Error ? error.message : 'Срез цеха игры недоступен.';
        throw new ApiError(400, message);
      }
    },

    trace(id, playerId) {
      requireHuman(playerId);
      const match = take(id);
      const minute = syncClock(match);
      const snap = snapshotOf(match, minute);
      const shift = Math.min(Math.floor(minute / SHIFT_MINUTES), match.config.horizonShifts - 1);
      return traceAt(snap.players['player-1'], shift, 'clean', 'none');
    },

    start(id) {
      const match = take(id);
      syncClock(match);
      if (match.finished) throw new ApiError(409, 'Матч закончен: часы стоят.');
      if (!match.clock.running) {
        match.clock.running = true;
        match.clock.lastTickAt = Date.now();
        startTimer(match);
      }
      catchUpBots(match, Math.floor(clockMinute(match)));
      return clockView(match);
    },

    pause(id) {
      const match = take(id);
      syncClock(match);
      clockStop(match);
      return clockView(match);
    },

    pace(id, timeScale) {
      const match = take(id);
      syncClock(match);
      const next = timeScaleOf(timeScale);
      const wasRunning = match.clock.running;
      clockStop(match);
      match.clock.timeScale = next;
      if (wasRunning && !match.finished) {
        match.clock.running = true;
        match.clock.lastTickAt = Date.now();
        startTimer(match);
      }
      return clockView(match);
    },

    clock(id) {
      const match = take(id);
      syncClock(match);
      return clockView(match);
    },

    rewind(id, to) {
      const match = take(id);
      syncClock(match);
      if (!Number.isInteger(to) || to < 0) {
        throw new ApiError(400, 'Переигровка требует минуту: целое число от нуля.');
      }
      const now = Math.floor(clockMinute(match));
      if (to > now && !match.finished) {
        throw new ApiError(409, 'Откат в будущее не делается.');
      }
      clockStop(match);
      const kept = match.commands.filter((command) => command.at <= to);
      const dropped = match.commands.filter((command) => command.at > to);
      let scenario: MatchScenario | null = null;
      if (dropped.length > 0) {
        scenario = {
          id: `sc-${match.scenarios.length + 1}-${to}`,
          name: `Откат к минуте ${to}`,
          createdAt: new Date().toISOString(),
          cutoff: to,
          dropped,
          kept,
        };
        match.scenarios = [scenario, ...match.scenarios].slice(0, 20);
      }
      match.commands = kept;
      match.finished = false;
      match.clock.elapsedMinutes = to;
      // Решения на минуте отката остаются. Боты заново ходят только правее неё,
      // когда часы снова пойдут: иначе повторный ход на той же минуте удвоил бы заявки.
      match.botsThrough = to;
      publish(match, 'rewind', { cutoff: to, dropped: dropped.length });
      return {
        cutoff: to,
        kept: kept.length,
        dropped: dropped.length,
        scenario,
        scenarios: match.scenarios.length,
        clock: clockView(match),
      };
    },

    scenarios(id) {
      const match = take(id);
      return { scenarios: match.scenarios.map((row) => ({ id: row.id, name: row.name, cutoff: row.cutoff, dropped: row.dropped.length })) };
    },

    journal(id) {
      return take(id).commands;
    },

    advanceTo(id, minute) {
      const match = take(id);
      if (!Number.isInteger(minute) || minute < 0) {
        throw new ApiError(400, 'Минута догона — целое число от нуля.');
      }
      clockStop(match);
      const end = matchHorizonEnd(match.config);
      match.clock.elapsedMinutes = Math.min(minute, end);
      match.finished = false;
      finishIfDue(match, match.clock.elapsedMinutes);
      if (!match.finished) catchUpBots(match, Math.floor(match.clock.elapsedMinutes));
      return clockView(match);
    },

    attach(id, sender) {
      const match = take(id);
      match.listeners.add(sender);
      sender.send(JSON.stringify({ seq: match.seq, type: 'match', payload: { id: match.id } }));
    },

    detach(id, sender) {
      const match = matches.get(id);
      match?.listeners.delete(sender);
    },
  };
}
