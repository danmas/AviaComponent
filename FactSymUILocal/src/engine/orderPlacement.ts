/**
 * Где заказ сейчас в цехе и как его подписывать.
 *
 * Замер: левая стопка на схеме показывала и принятые, и уже запущенные заказы
 * одинаково — с суммой и прибылью, без фазы. Три разных состояния («на рынке»,
 * «взят, но не запущен», «в производстве») выглядели неотличимо, а карточки
 * висели поверх схемы, не будучи к ней привязанными: непонятно, к какому
 * участку относится заказ и относится ли вообще.
 *
 * Здесь два ответа, оба из данных партии, а не из догадок:
 * - фаза словами (что заказ делает прямо сейчас);
 * - участок, где сейчас его детали (по деталям, у которых есть orderId).
 */

/** Фаза заказа на экране. `market` — лот ещё не принят. */
export type OrderStage = 'market' | 'waiting' | 'production' | 'stock' | 'closed';

export interface OrderStageInfo {
  readonly stage: OrderStage;
  /** Подпись фазы для карточки. */
  readonly label: string;
  /** Цвет фазы — общий для всех мест, где заказ рисуется. */
  readonly tone: 'slate' | 'amber' | 'emerald' | 'sky' | 'rose';
}

/**
 * Фаза заказа по данным кабинета.
 *
 * `phase` берётся из партии, а `market` — для лота, который ещё не принят:
 * у рыночного лота фазы нет вовсе, и приравнивать его к «взятому» нельзя.
 */
export function orderStage(phase: string | undefined, isMarketLot = false): OrderStageInfo {
  if (isMarketLot) {
    return { stage: 'market', label: 'на рынке', tone: 'slate' };
  }
  switch (phase) {
    case 'taken':
      // Взят, но не запущен: деталей в цехе ещё нет. Это и есть «ждёт запуска».
      return { stage: 'waiting', label: 'ждёт запуска', tone: 'amber' };
    case 'launched':
      return { stage: 'production', label: 'в цехе', tone: 'emerald' };
    case 'done':
    case 'paid':
      return { stage: 'stock', label: 'на складе', tone: 'sky' };
    case 'failed':
    case 'missed':
    case 'penalized':
      return { stage: 'closed', label: 'закрыт', tone: 'rose' };
    default:
      // Неизвестную фазу не выдаём за «в цехе»: молчание честнее догадки.
      return { stage: 'closed', label: phase === undefined ? '—' : 'закрыт', tone: 'rose' };
  }
}

/** Минимальная форма детали, нужная для привязки заказа к участку. */
export interface PartAreaLike {
  /**
   * Заказ, к которому относится деталь. В срезе игры этого поля у детали нет —
   * заказ живёт на партии, и вызывающий передаёт его оттуда. Оставлять деталь
   * без заказа нельзя: тогда карточка заказа не привяжется ни к одному участку,
   * и метка на схеме не появится вовсе.
   */
  readonly orderId: string;
  readonly areaId: string;
}

/** Где детали заказа стоят сейчас. */
export interface OrderLocation {
  /**
   * Участки, где сейчас есть детали заказа, по возрастанию шага маршрута.
   * Пусто — деталей в цехе нет: заказ не запущен либо уже на складе.
   */
  readonly areaIds: readonly string[];
  /** Сколько деталей заказа видно в цехе. */
  readonly partCount: number;
  /**
   * Участок, где заказ сейчас «сидит», — последний по маршруту. Именно к нему
   * карточку и стоит привязывать: это место, где деталь проходит обработку.
   */
  readonly primaryAreaId: string | null;
}

const EMPTY_LOCATION: OrderLocation = { areaIds: [], partCount: 0, primaryAreaId: null };

/**
 * Привязка заказов к участкам по деталям.
 *
 * Считается один проход по деталям: у каждой есть orderId и areaId, поэтому
 * расположение заказа — факт из среза цеха, а не вычисление по маршруту.
 * Порядок участков берётся из маршрута: деталь может стоять на нескольких
 * участках сразу (одна обработка идёт, другая ждёт), и «текущий» — самый
 * дальний по маршруту.
 */
export function locateOrders(
  parts: readonly PartAreaLike[],
  routeOrderOf: (areaId: string) => number,
): ReadonlyMap<string, OrderLocation> {
  const collected = new Map<string, { areaIds: Set<string>; partCount: number }>();
  for (const part of parts) {
    const entry = collected.get(part.orderId);
    if (entry === undefined) {
      collected.set(part.orderId, { areaIds: new Set([part.areaId]), partCount: 1 });
      continue;
    }
    entry.areaIds.add(part.areaId);
    entry.partCount += 1;
  }

  const located = new Map<string, OrderLocation>();
  for (const [orderId, entry] of collected) {
    const areaIds = [...entry.areaIds].sort((a, b) => routeOrderOf(a) - routeOrderOf(b));
    const last = areaIds[areaIds.length - 1];
    located.set(orderId, {
      areaIds,
      partCount: entry.partCount,
      primaryAreaId: last === undefined ? null : last,
    });
  }
  return located;
}

/** Расположение заказа или пустое: единая точка, чтобы экран не изобретал своё. */
export function locationOf(
  located: ReadonlyMap<string, OrderLocation>,
  orderId: string,
): OrderLocation {
  return located.get(orderId) ?? EMPTY_LOCATION;
}

/**
 * Подпись карточки заказа: фаза плюс место.
 *
 * Возвращает ровно то, что видит человек. Примеры:
 * «в цехе · Фрезерная», «ждёт запуска», «на складе».
 */
export function orderCardCaption(
  info: OrderStageInfo,
  place: string | null,
): string {
  if (place === null) return info.label;
  return `${info.label} · ${place}`;
}
