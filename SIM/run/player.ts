/**
 * Игрок: ведёт партию решениями, не заходя в HTTP.
 *
 * Зачем отдельно от `test/tools/play-long-game.ts`: тот игрок ходил через API и
 * на каждое решение переигрывал историю от нуля. Замер того прогона: смена к
 * сороковой стоила больше секунды, а 100 смен шли минутами. Здесь состояние
 * тянется инкрементально через `applyCommand`, поэтому те же 100 смен
 * считаются секундами, а стратегии можно сравнивать числами, а не на глаз.
 *
 * Игрок ничего не решает за модель: он только выбирает команды. Правила
 * (что видно, что можно, чем платят) остаются в `game.ts`. Поэтому любой
 * расчёт игрока воспроизводится обычным `replay` — это и проверяется тестом.
 */
import {
  applyCommand,
  collectPayments,
  chargeOverhead,
  officeOf,
  openGame,
  type GameCommand,
  type GameOptions,
  type GameState,
  type OfficeBody,
  type OfficeOffer,
  type OfficeTerm,
} from './game.ts';
import { SHIFT_MINUTES } from '../contract/time.ts';

/**
 * Что игрок думает о предложении: одно число, по которому он сортирует.
 * Вынесено в чистую функцию, чтобы стратегию можно было проверить без партии.
 */
export interface CandidateScore {
  readonly offer: OfficeOffer;
  readonly term: OfficeTerm;
  /** Прибыль на рубль материала: главная мера выгоды. */
  readonly perRuble: number;
  /** Итоговый балл: выгода минус плата за срок. */
  readonly score: number;
}

/** Плата за долгий срок: заказ держит участок и мешает следующим. */
const TERM_PENALTY = 0.02;

/**
 * Стоимость вложений в участок против ожидаемой отдачи.
 *
 * Улучшение участка не приносит денег само: оно ускоряет проход, а деньги
 * приходят с заказов. Поэтому окупаемость считается в заказах: сколько
 * прибыли нужно провести через участок, чтобы вернуть цену уровня. Порог
 * выбран не жадным: игрок копит на поток, а не на первое улучшение.
 */
export interface UpgradeDecision {
  readonly areaId: string;
  readonly areaName: string;
  readonly price: number;
  readonly level: number;
}

export interface PlayerPolicy {
  /** Потолок одновременно запущенных заказов за смену. */
  readonly ordersPerShift: number;
  /** Неснижаемый остаток кассы: подушка на накладные. */
  readonly reserve: number;
  /** Общий потолок заказов за партию: ограничивает время счёта. */
  readonly orderCap: number;
  /** Доля кассы, которую можно вложить в участки. */
  readonly investShare: number;
  /** Берёт ли игрок рискованные сроки. */
  readonly allowRisky: boolean;
  /**
   * Порог загрузки, ниже которого участок не улучшается.
   *
   * Замер: улучшение незагруженного участка — чистый расход. Касса падала до
   * 56 ₽ при тринадцати апгрейдах, потому что деньги уходили, а поток не рос.
   */
  readonly upgradeLoadThreshold: number;
}

export const DEFAULT_POLICY: PlayerPolicy = {
  // Три заказа за смену, а не один: цех должен быть занят, иначе фильм пуст,
  // а очередь на участке — единственный способ увидеть узкое место.
  ordersPerShift: 3,
  reserve: 0,
  orderCap: 400,
  investShare: 0.5,
  allowRisky: false,
  // Половина загрузки: участок с затором в прогонах показывал 0.6–0.9, а
  // свободный — 0.1–0.3, поэтому порог разделяет их уверенно.
  upgradeLoadThreshold: 0.5,
};

/** Кандидаты по одному предложению: по каждому сроку отдельно. */
export function scoreOffer(offer: OfficeOffer, policy: PlayerPolicy): readonly CandidateScore[] {
  const rows: CandidateScore[] = [];
  for (const term of offer.terms) {
    if (!policy.allowRisky && term.risky) {
      continue;
    }
    if (term.profit <= 0) {
      continue;
    }
    const perRuble = term.profit / Math.max(1, offer.material);
    const shifts = offer.shifts ?? 0;
    rows.push({ offer, term, perRuble, score: perRuble - shifts * TERM_PENALTY });
  }
  return rows;
}

/**
 * Один шаг игрока: что взять и что запустить.
 *
 * Возвращает команды, а не применяет их, — так шаг проверяется отдельно от
 * последствий, и стратегию можно прогнать на записанном состоянии.
 */
export interface StepPlan {
  readonly commands: readonly GameCommand[];
  readonly notes: readonly string[];
}

export function planStep(
  state: GameState,
  office: OfficeBody,
  policy: PlayerPolicy,
  taken: { readonly orders: number },
): StepPlan {
  const commands: GameCommand[] = [];
  const notes: string[] = [];
  const at = office.minute;

  const candidates: CandidateScore[] = [];
  for (const offer of office.offers) {
    if (offer.blockedArea !== null) {
      // Запуск закрыт: без станка участка заказ встанет в очередь навсегда.
      continue;
    }
    // Цена материала проверяется ниже, вместе с резервом: две проверки кассы
    // подряд означали, что ослабление одной не видно ни тестом, ни прогоном.
    candidates.push(...scoreOffer(offer, policy));
  }
  candidates.sort((left, right) => right.score - left.score || right.term.profit - left.term.profit);

  let cash = office.money.balance;
  let launchedThisShift = 0;
  for (const candidate of candidates) {
    if (launchedThisShift >= policy.ordersPerShift) break;
    if (taken.orders >= policy.orderCap) break;
    if (candidate.offer.material > cash - policy.reserve) continue;
    commands.push({
      type: 'take',
      offerId: candidate.offer.id,
      term: candidate.term.kind,
      at,
    });
    commands.push({ type: 'launch', orderId: candidate.offer.id, at });
    cash -= candidate.offer.material;
    launchedThisShift += 1;
  }

  // Улучшения: только загруженного участка и только из подушки.
  //
  // Замер на сетке стратегий: игрок, улучшавший всё подряд, разорялся — касса
  // падала до 56 ₽, потому что улучшение стоит денег, а приток не растёт:
  // узкое место не там, где улучшают. Улучшать надо тот участок, что стоит в
  // заторе, иначе апгрейд — чистый расход. Раньше здесь ещё и была жёсткая
  // цена 3 610 ₽, из-за которой при растущих уровнях не было ни одного
  // улучшения за сто смен.
  const investable = (office.money.balance - policy.reserve) * policy.investShare;
  let budget = Math.max(0, investable);
  const busiest = office.areas
    .filter((area) => area.upgradePrice !== null && area.upgradePrice <= budget)
    // Загруженный участок важнее дешёвого: смысл улучшения — разгрузить затор.
    .sort((left, right) => right.load - left.load || left.level - right.level)
    .find((area) => area.load >= policy.upgradeLoadThreshold);
  if (busiest !== undefined) {
    const price = busiest.upgradePrice ?? 0;
    commands.push({ type: 'upgrade-area', areaId: busiest.areaId, at });
    budget -= price;
    notes.push(
      `участок ${busiest.areaName} → ур.${busiest.level + 1} за ${price} ₽ (загрузка ${(busiest.load * 100).toFixed(0)}%)`,
    );
  }
  // Кабинет поднимаем только на свободные деньги: он повышает цену заказов, но
  // сам по себе поток не ускоряет, поэтому идёт после участка и из остатка.
  if (office.officeUpgradePrice !== null && office.officeUpgradePrice <= budget) {
    commands.push({ type: 'upgrade-office', at });
    budget -= office.officeUpgradePrice;
    notes.push(`кабинет → ур.${office.officeLevel + 1} за ${office.officeUpgradePrice} ₽`);
  }

  return { commands, notes };
}

/**
 * Прожить одну смену: дойти до её начала, дать решения, дойти до конца.
 *
 * Между решениями деньги и накладные доводятся до минуты решения — иначе
 * запуск отказывал бы при уже заработанных деньгах. Это то же правило, что в
 * `replay`, и без него партия в процессе разошлась бы с партией по командам.
 */
export function advanceShift(
  state: GameState,
  commands: readonly GameCommand[],
  toShift: number,
): { state: GameState; commands: readonly GameCommand[] } {
  const until = toShift * SHIFT_MINUTES;
  let next = collectPayments(state, until);
  next = chargeOverhead(next, Math.floor(until / SHIFT_MINUTES));
  return { state: next, commands };
}

/** Итог партии: то, что игрок предъявляет как результат, а не как процесс. */
export interface PlayResult {
  readonly state: GameState;
  readonly commands: readonly GameCommand[];
  readonly shifts: number;
  readonly taken: number;
  readonly launched: number;
  readonly upgradeAreas: number;
  readonly upgradeOffice: number;
  /** Сколько команд модель отвергла: видно, где стратегия упирается в правила. */
  readonly refused: number;
  readonly balance: number;
  readonly income: number;
  readonly expense: number;
  readonly notes: readonly string[];
  readonly officeLevel: number;
  readonly areas: readonly { readonly name: string; readonly level: number }[];
  /** Сколько миллисекунд заняла партия: игрок обязан быть быстрым. */
  readonly elapsedMs: number;
}

/**
 * Сыграть партию целиком.
 *
 * Один проход по сменам: состояние тянется инкрементально, история не
 * переигрывается. Команды складываются в журнал — по нему любой может
 * повторить партию через `replay` и получить то же состояние.
 */
export function playGame(
  options: GameOptions & { readonly shifts: number; readonly policy?: Partial<PlayerPolicy> },
): PlayResult {
  const startedAt = Date.now();
  const policy: PlayerPolicy = { ...DEFAULT_POLICY, ...(options.policy ?? {}) };
  const { shifts, policy: _ignored, ...gameOptions } = options;
  let state = openGame(gameOptions);
  const commands: GameCommand[] = [];
  const notes: string[] = [];
  let taken = 0;
  let launched = 0;
  let upgradeAreas = 0;
  let upgradeOffice = 0;
  let refused = 0;

  for (let index = 0; index < shifts; index += 1) {
    const shiftStart = index * SHIFT_MINUTES;
    const advanced = advanceShift(state, commands, index);
    state = advanced.state;

    const office = officeOf(state, index, false, shiftStart);
    // Решения принимаются на границе смены: минута берётся из кабинета, потому
    // что `shift * 720` внутри смены попала бы в прошлое и решение отклонилось.
    const plan = planStep(state, office, policy, { orders: taken });
    for (const command of plan.commands) {
      state = collectPayments(state, command.at);
      state = chargeOverhead(state, Math.floor(command.at / SHIFT_MINUTES));
      // Отказ модели — не повод падать: игрок обязан пережить запрет (кабинет
      // закрыт до прокачки участков, лот уже забрали, деньги ушли на накладные)
      // и идти дальше. Отказ считается, чтобы провал стратегии был виден.
      try {
        state = applyCommand(state, command);
      } catch {
        refused += 1;
        continue;
      }
      commands.push(command);
      if (command.type === 'take') taken += 1;
      if (command.type === 'launch') launched += 1;
      if (command.type === 'upgrade-area') upgradeAreas += 1;
      if (command.type === 'upgrade-office') upgradeOffice += 1;
    }
    for (const note of plan.notes) notes.push(`смена ${index + 1}: ${note}`);
  }

  const last = officeOf(state, shifts, false, shifts * SHIFT_MINUTES);
  return {
    state,
    commands,
    shifts,
    taken,
    launched,
    upgradeAreas,
    upgradeOffice,
    refused,
    balance: last.money.balance,
    income: last.money.income,
    expense: last.money.expense,
    notes,
    officeLevel: last.officeLevel,
    areas: last.areas.map((area) => ({ name: area.areaName, level: area.level })),
    elapsedMs: Date.now() - startedAt,
  };
}
