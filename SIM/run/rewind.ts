/**
 * Переигровка: откат к минуте с сохранением прожитой ветки.
 *
 * Правило игры: решение принимается в наступившем времени. Прошлое не
 * переписывается — иначе руководитель может «поправить» уже случившееся, и
 * асимметрия «что видел ↔ что было» рассыпается.
 *
 * Откат — единственный способ вернуться. Он стирает решения правее минуты
 * отката, а перед стиранием сохраняет ветку сценарием: иначе прожитый час
 * исчезает, и сравнивать нечего.
 *
 * Модуль не знает про HTTP и про сессию: только правила и данные. Так правила
 * проверяются тестами без поднятия сервера.
 */
import { outcomeSnapshot, replay, type GameCommand, type GameState } from './game.ts';
import type { GameRecordOutcome } from './record.ts';
import type { PartType } from '../plant/stand.ts';
import type { MarketRhythm } from '../system/market-generator.ts';

/** Смена в минутах. Дублируется из контракта: модуль не тянет серверное. */
export const SHIFT_MINUTES = 720;

/** Сколько сценариев держим. Больше двадцати сравнивать уже неудобно. */
export const SCENARIO_LIMIT = 20;

/**
 * Сценарий — запись ветки, а не сохранённое состояние.
 *
 * Храним решения, а не цех: состояние выводится прогоном, поэтому сценарий не
 * разойдётся с моделью, когда модель изменится.
 */
export interface Scenario {
  readonly id: string;
  readonly name: string;
  readonly createdAt: string;
  /** Минута, до которой откатились. Решения правее неё — содержимое сценария. */
  readonly cutoff: number;
  /** Решения, которые были стёрты откатом. */
  readonly dropped: readonly GameCommand[];
  /** Решения, которые остались в партии. */
  readonly kept: readonly GameCommand[];
  /** Итог ветки на момент сохранения. Считается один раз, чтобы список был дешёвым. */
  readonly outcome: GameRecordOutcome;
  /** Заказов в ветке: для списка, без прогона. */
  readonly orders: number;
}

/**
 * Проверка минуты решения.
 *
 * Возвращает причину отказа или null. Отдельная функция, потому что проверка
 * нужна и кабинету, и откату, и тестам — второй копии правила быть не должно.
 */
export function pastMinuteRefusal(at: number, currentShift: number): string | null {
  if (!Number.isInteger(at) || at < 0) {
    return 'Момент решения — целое число минут от нуля.';
  }
  const boundary = currentShift * SHIFT_MINUTES;
  if (at < boundary) {
    const shift = Math.floor(at / SHIFT_MINUTES);
    return `Минута ${at} уже прошла: идёт смена ${currentShift}, а решение относится к смене ${shift}. Задним числом решение не принимается — откатитесь назад.`;
  }
  return null;
}

/** Верхняя граница горизонта в минутах: дальше решения не принимаются. */
export function horizonEnd(horizonShifts: number): number {
  return horizonShifts * SHIFT_MINUTES;
}

/**
 * Делит решения по минуте отката.
 *
 * `kept` — до минуты включительно, `dropped` — строго правее. Минута отката
 * входит в оставшееся: откат «к минуте t» значит «здесь я и был».
 */
export function splitAt(
  commands: readonly GameCommand[],
  cutoff: number,
): { readonly kept: readonly GameCommand[]; readonly dropped: readonly GameCommand[] } {
  const kept: GameCommand[] = [];
  const dropped: GameCommand[] = [];
  for (const command of commands) {
    if (command.at <= cutoff) {
      kept.push(command);
    } else {
      dropped.push(command);
    }
  }
  return { kept, dropped };
}

/** Состояние партии по решениям. Единственный способ получить цех — прогон. */
export function stateOf(
  commands: readonly GameCommand[],
  options: {
    readonly seed: number;
    readonly horizonShifts: number;
    readonly partTypes: readonly PartType[];
    readonly market?: boolean;
    /** Ритм витрины: откат обязан вернуть ту же витрину, что была до него. */
    readonly marketRhythm?: MarketRhythm;
    /** Прогрессия уровней: состояние ветки должно знать уровни и накладные. */
    readonly progression?: boolean;
  },
): GameState {
  return replay(commands, {
    seed: options.seed,
    horizonShifts: options.horizonShifts,
    partTypes: options.partTypes,
    ...(options.market === undefined ? {} : { market: options.market }),
    ...(options.marketRhythm === undefined ? {} : { marketRhythm: options.marketRhythm }),
    ...(options.progression === undefined ? {} : { progression: options.progression }),
  });
}

/** Итог ветки: считается прогоном, а не хранится рядом с решениями. */
export function outcomeOfState(state: GameState): GameRecordOutcome {
  return outcomeSnapshot(state);
}

export interface Plan {
  /** Что останется в партии. */
  readonly kept: readonly GameCommand[];
  /** Что уйдёт в сценарий. */
  readonly dropped: readonly GameCommand[];
  /** Смена, на которую встанет партия после отката. */
  readonly shift: number;
  /** Итог прожитой ветки — для сценария. */
  readonly outcome: GameRecordOutcome;
  /** Заказов в прожитой ветке. */
  readonly orders: number;
}

/**
 * План отката: что стирается, что остаётся, куда откатываемся.
 *
 * Вынесено отдельно от применения, чтобы проверить правила без мутации сессии и
 * чтобы отказ приходил до любых изменений.
 */
export function planRewind(
  commands: readonly GameCommand[],
  cutoff: number,
  options: {
    readonly seed: number;
    readonly horizonShifts: number;
    readonly partTypes: readonly PartType[];
    readonly market?: boolean;
    /** Ритм витрины: откат обязан вернуть ту же витрину, что была до него. */
    readonly marketRhythm?: MarketRhythm;
    /** Прогрессия уровней: откат должен вернуть уровни вместе с деньгами. */
    readonly progression?: boolean;
  },
): Plan {
  if (!Number.isInteger(cutoff) || cutoff < 0) {
    throw new Error('Минута отката — целое число от нуля.');
  }
  const limit = horizonEnd(options.horizonShifts);
  if (cutoff > limit) {
    throw new Error(`Минута отката ${cutoff} за горизонтом партии (${limit}).`);
  }
  const { kept, dropped } = splitAt(commands, cutoff);
  // Итог считается по ПРОЖИТОЙ ветке: сценарий описывает то, что было.
  const lived = stateOf(commands, options);
  return {
    kept,
    dropped,
    shift: Math.floor(cutoff / SHIFT_MINUTES),
    outcome: outcomeOfState(lived),
    orders: lived.orders.length,
  };
}

/** Имя сценария по умолчанию: по минуте отката. Руководитель не обязан придумывать. */
export function scenarioName(cutoff: number): string {
  const shift = Math.floor(cutoff / SHIFT_MINUTES);
  return `до отката, смена ${shift}`;
}

/**
 * Добавление сценария с вытеснением.
 *
 * Свежие сверху: список читают, чтобы вспомнить недавнее. Вытесняется самый
 * старый — тот, что в конце.
 */
export function withScenario(
  scenarios: readonly Scenario[],
  scenario: Scenario,
  limit: number = SCENARIO_LIMIT,
): readonly Scenario[] {
  const next = [scenario, ...scenarios];
  return next.slice(0, Math.max(1, limit));
}

/** Проверка сценария на связность: переигровка даёт тот же итог, что записан. */
export function scenarioOutcomeMatches(
  scenario: Scenario,
  options: {
    readonly seed: number;
    readonly horizonShifts: number;
    readonly partTypes: readonly PartType[];
    readonly market?: boolean;
    /** Ритм витрины: откат обязан вернуть ту же витрину, что была до него. */
    readonly marketRhythm?: MarketRhythm;
  },
): boolean {
  const state = stateOf(scenario.kept, options);
  const again = outcomeOfState(state);
  return (
    again.balance === scenario.outcome.balance &&
    again.onTime === scenario.outcome.onTime &&
    again.missed === scenario.outcome.missed
  );
}
