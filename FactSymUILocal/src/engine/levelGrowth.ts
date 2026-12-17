/**
 * История роста уровней участков — из кадров записи.
 *
 * Уровень на экране показывает, какой участок сейчас прокачан, но молчит о том,
 * что он вырос и когда. Замер FILM-PLAYER: десять улучшений за партию, Фрезерная
 * 1→2→3→4, и на карточке участка видна только текущая цифра. Человек не может
 * отличить «всегда был Ур.3» от «вырос на 24-й смене».
 *
 * Второй источник для этого не нужен: кадры записи уже содержат уровни, а точка
 * роста — это минута, на которой уровень сменился.
 */

/** Одна ступень роста участка. */
export interface LevelStep {
  /** Минута, с которой действует новый уровень. */
  readonly at: number;
  /** Уровень до роста (1 на первом появлении). */
  readonly from: number;
  /** Уровень после роста. */
  readonly to: number;
}

/** История участка: каким он был в первом кадре и как менялся. */
export interface AreaLevelHistory {
  /** Уровень в самом первом кадре записи, где участок встретился. */
  readonly initial: number;
  /** Ступени по возрастанию минуты. Пусто — уровень не менялся. */
  readonly steps: readonly LevelStep[];
}

/** Рост уровней по участкам. */
export type LevelGrowth = ReadonlyMap<string, AreaLevelHistory>;

/** Уровень участка на минуте вместе с моментом, когда он стал таким. */
export interface LevelNow {
  readonly level: number;
  /**
   * Минута, с которой уровень действует. `null` — уровень не менялся ни разу за
   * всю запись: подписывать нечего, и выдумывать «с самого начала» нельзя, потому
   * что первый кадр может быть уже после старта.
   */
  readonly sinceMinute: number | null;
  /** Предыдущий уровень. `null` — роста не было. */
  readonly previousLevel: number | null;
}

/** Минимальная форма кадра, которая нужна для истории: минута и уровни. */
export interface LevelFrameLike {
  readonly at: number;
  readonly levels?: { readonly areas: Readonly<Record<string, number>> } | undefined;
}

/**
 * Собирает ступени роста по всем участкам.
 *
 * Кадры берутся только те, где уровни есть: запись без `levels` (TRACE-EXAMPLE,
 * FILM-EXAMPLE) не даёт истории вовсе, и это не ошибка — там уровни не игрались.
 */
export function buildLevelGrowth(frames: readonly LevelFrameLike[]): LevelGrowth {
  const growth = new Map<string, { initial: number; steps: LevelStep[] }>();

  // Кадры в записи идут по минуте, но полагаться на порядок файла нельзя:
  // сортировка по минуте делает результат независимым от того, как записан файл.
  const ordered = frames
    .filter((frame) => frame.levels !== undefined)
    .slice()
    .sort((a, b) => a.at - b.at);

  for (const frame of ordered) {
    const areas = frame.levels?.areas ?? {};
    for (const [areaId, level] of Object.entries(areas)) {
      const history = growth.get(areaId);
      if (history === undefined) {
        // Первая встреча участка: это и есть его исходный уровень. Не ступень —
        // иначе подпись сказала бы «Ур.1 → Ур.1 с 1-й смены».
        growth.set(areaId, { initial: level, steps: [] });
        continue;
      }
      const last = history.steps[history.steps.length - 1];
      const known = last === undefined ? history.initial : last.to;
      if (level !== known) {
        history.steps.push({ at: frame.at, from: known, to: level });
      }
    }
  }

  return growth;
}

/**
 * Уровень участка на текущей минуте и момент, с которого он такой.
 *
 * Берётся последняя ступень, чья минута не больше текущей: уровень держится до
 * следующего улучшения. Если ступеней нет — роста не было, и `sinceMinute` равен
 * `null`, а не нулю: ноль означал бы «уровень с самого начала партии», чего мы
 * не знаем.
 */
export function levelAtMinute(
  growth: LevelGrowth,
  areaId: string,
  minute: number,
  fallbackLevel?: number,
): LevelNow | undefined {
  const history = growth.get(areaId);
  if (history === undefined) {
    return fallbackLevel === undefined
      ? undefined
      : { level: fallbackLevel, sinceMinute: null, previousLevel: null };
  }

  let active: LevelStep | undefined;
  for (const step of history.steps) {
    if (step.at <= minute) active = step;
    else break;
  }

  if (active === undefined) {
    return { level: history.initial, sinceMinute: null, previousLevel: null };
  }

  return { level: active.to, sinceMinute: active.at, previousLevel: active.from };
}

/**
 * Подпись роста для карточки участка.
 *
 * Возвращает `null`, когда подписывать нечего: уровень не менялся. Пустая строка
 * тут была бы хуже — она занимала бы место и читалась как «данных нет».
 */
export function growthLabel(
  now: LevelNow | undefined,
  shiftMinutes = 720,
): string | null {
  if (now === undefined || now.sinceMinute === null || now.previousLevel === null) return null;
  // Номер смены считается от единицы, как в шапке партии: минута 0 — смена 1.
  const shift = Math.floor(now.sinceMinute / shiftMinutes) + 1;
  return `Ур.${now.previousLevel} → Ур.${now.level} с ${shift}-й смены`;
}
