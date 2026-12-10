/**
 * Фильм партии: самодостаточный слепок для внешнего рисовальщика.
 *
 * Зачем: сторонний разработчик должен нарисовать производство, не заходя в
 * модель. Компактная запись (`record`) — это «seed + команды», для картинки
 * нужен наш движок. Фильм содержит всё нужное: справочник цеха, каталог типов,
 * события, кадры, команды и итог.
 *
 * Ключевое: фильм **собирается** из того же прогона, что и след. Второго расчёта
 * нет, расхождения между форматами быть не может по построению.
 *
 * Версия формата отдельная от версии HTTP: `apiVersion` — про пути и коды,
 * `filmVersion` — про поля слепка. Плеер обязан отвергать незнакомую версию.
 */
import type { Finance } from './finance.ts';
import { buildFinance, SUPPORTED_FILM_VERSIONS } from './finance.ts';
import type { PartType } from '../plant/stand.ts';
import type { PricePosition } from '../system/market.ts';
import { standCatalog, machineTypeCatalog, type AreaCatalog } from '../plant/standView.ts';
import type { GameCommand, GameOrder, GameState } from '../run/game.ts';
import { gameTrace } from '../run/game.ts';
import type { GameRecordOutcome } from '../run/record.ts';
import type { Trace } from '../run/trace.ts';
import type { LevelName, OverlayName } from '../run/levels.ts';

/**
 * Версия формата фильма.
 *
 * Меняется, когда меняются поля слепка. Плеер сверяет её и отказывается
 * рисовать незнакомую версию: явный отказ лучше тихо неверной анимации.
 */
export const FILM_VERSION = 2;

export interface FilmMeta {
  readonly seed: number;
  readonly level: LevelName;
  readonly overlay: OverlayName;
  readonly horizonShifts: number;
  readonly shiftMinutes: number;
  /** Смена — 720 минут; темп экрана в фильм не входит: он про показ, не про данные. */
  readonly note: string;
}

export interface FilmOrder {
  readonly id: string;
  readonly typeIds: readonly string[];
  readonly pieces: number;
  readonly batchIds: readonly string[];
  readonly launchedAt: number | null;
}

export interface Film {
  readonly filmVersion: number;
  readonly apiVersion: string;
  readonly meta: FilmMeta;
  /** Схема цеха: участки и станки. Нужна до первой партии. */
  readonly areas: AreaCatalog['areas'];
  readonly resources: AreaCatalog['resources'];
  /** Типы станков: скорость и ёмкость садки без привязки к станку. */
  readonly machineTypes: ReturnType<typeof machineTypeCatalog>;
  /** Маршруты деталей: путь и норма на шаге. */
  readonly partTypes: readonly PartType[];
  /** Цена и материал — те, что были у партии, а не текущие в каталоге. */
  readonly prices: readonly PricePosition[];
  /** Заказы партии: что взяли и какие партии из них вышли. */
  readonly orders: readonly FilmOrder[];
  /** Решения руководителя по минутам. */
  readonly commands: readonly GameCommand[];
  /** Лента событий: что произошло в какую минуту. */
  readonly events: Trace['events'];
  /** Кадры по границам выданных смен: точки перемотки. */
  readonly frames: Trace['frames'];
  readonly outcome: GameRecordOutcome;
  /** Финансовая лента. В версии 1 отсутствует (трактуется как «данных нет»). */
  readonly finance?: Finance;
}

export interface FilmInput {
  readonly state: GameState;
  readonly level: LevelName;
  readonly overlay: OverlayName;
  readonly commands: readonly GameCommand[];
  readonly apiVersion: string;
  readonly outcome: GameRecordOutcome;
}

/**
 * Заказ партии в виде, удобном рисовальщику.
 *
 * Партии заказа не лежат в заказе: связь «заказ → партия» есть только в
 * событиях (`batch-appeared`). Берём её оттуда, чтобы не заводить второе поле
 * связи рядом с моделью.
 */
function orderRow(order: GameOrder, batchIds: readonly string[]): FilmOrder {
  const pieces = order.lines.reduce((sum, line) => sum + line.pieces, 0);
  return {
    id: order.id,
    typeIds: order.lines.map((line) => line.typeId),
    pieces,
    batchIds,
    launchedAt: order.launchedAt,
  };
}

/** Партии заказа по ленте: `batch-appeared` несёт и партию, и заказ. */
function batchesOf(events: readonly Trace['events'][number][]): Map<string, string[]> {
  const map = new Map<string, string[]>();
  for (const event of events) {
    if (event.type !== 'batch-appeared') {
      continue;
    }
    const list = map.get(event.orderId) ?? [];
    list.push(event.batchId);
    map.set(event.orderId, list);
  }
  return map;
}

/**
 * Сборка фильма.
 *
 * Кадры берутся из того же следа, что отдаёт `/trace`: один расчёт на два
 * формата. Справочник — из модели, не из каталога на диске: фильм описывает
 * цех, в котором шла партия.
 */
export function buildFilm(input: FilmInput): Film {
  const { state } = input;
  const catalog = standCatalog();
  const trace = gameTrace(state, input.level, input.overlay);
  return {
    filmVersion: FILM_VERSION,
    apiVersion: input.apiVersion,
    meta: {
      seed: state.seed,
      level: input.level,
      overlay: input.overlay,
      horizonShifts: state.horizonShifts,
      shiftMinutes: 720,
      note: 'Слепок партии для внешнего рисовальщика. Справочник и каталог — на момент сборки.',
    },
    areas: catalog.areas,
    resources: catalog.resources,
    machineTypes: machineTypeCatalog(),
    partTypes: state.partTypes,
    prices: state.catalog,
    orders: state.orders.map((order) => orderRow(order, batchesOf(trace.events).get(order.id) ?? [])),
    commands: input.commands,
    events: trace.events,
    frames: trace.frames,
    outcome: input.outcome,
    finance: buildFinance(state.account),
  };
}

/**
 * Проверка фильма перед рисованием: версия и связность.
 *
 * Зачем проверять связность: рисовальщик берёт название участка из
 * справочника. Если событие ссылается на участок, которого в справочнике нет,
 * он нарисует `undefined` вместо «Токарная».
 */
export function filmProblems(
  film: Film,
  knownVersions: readonly number[] = SUPPORTED_FILM_VERSIONS,
): string[] {
  const problems: string[] = [];
  if (!knownVersions.includes(film.filmVersion)) {
    const supported = knownVersions.join(', ');
    problems.push(
      `Формат фильма ${film.filmVersion} не поддерживается: плеер знает версии ${supported}.`,
    );
    return problems;
  }
  const areas = new Set(film.areas.map((area) => area.areaId));
  for (const event of film.events) {
    if ('areaId' in event && typeof event.areaId === 'string' && !areas.has(event.areaId)) {
      problems.push(`Событие «${event.type}» ссылается на участок «${event.areaId}», которого нет в справочнике.`);
      break;
    }
  }
  for (const frame of film.frames) {
    for (const batch of frame.batches) {
      if (batch.areaId !== null && !areas.has(batch.areaId)) {
        problems.push(`Кадр смены ${frame.shift} ссылается на участок «${batch.areaId}», которого нет в справочнике.`);
        break;
      }
    }
  }
  const machines = new Set(film.resources.map((row) => row.id));
  for (const resource of film.resources) {
    if (!areas.has(resource.areaId)) {
      problems.push(`Станок «${resource.id}» стоит на участке «${resource.areaId}», которого нет в справочнике.`);
      break;
    }
  }
  const types = new Set(film.partTypes.map((type) => type.id));
  for (const order of film.orders) {
    for (const typeId of order.typeIds) {
      if (!types.has(typeId)) {
        problems.push(`Заказ «${order.id}» просит тип «${typeId}», которого нет в каталоге фильма.`);
        break;
      }
    }
  }
  if (machines.size !== film.resources.length) {
    problems.push('В справочнике станков повторяются id.');
  }
  return problems;
}

/**
 * Проверка «фильм самодостаточен»: всё, на что ссылаются события, есть внутри.
 * Возвращает пустой список, если по фильму можно рисовать без сервера.
 */
export function filmIsStandalone(film: Film): boolean {
  return filmProblems(film).length === 0;
}
