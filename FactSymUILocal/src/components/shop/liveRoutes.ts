import type { PartSnapshot } from '../../engine/replayEngine';

const ACTIVE = new Set(['queued', 'in-transit', 'processing']);

export interface LiveRoute {
  typeId: string;
  typeName: string;
  orderIds: string[];
  pieces: number;
  /** Ждут станка: ни одна деталь заказа ещё не в работе. */
  waiting: boolean;
}

/** Живые партии: есть детали в очереди, в пути или в работе. Склад и отгрузка не считаются. */
export function liveRoutes(parts: readonly PartSnapshot[]): LiveRoute[] {
  const byOrder = new Map<string, PartSnapshot[]>();
  for (const part of parts) {
    if (!ACTIVE.has(part.status)) continue;
    const list = byOrder.get(part.orderId) ?? [];
    list.push(part);
    byOrder.set(part.orderId, list);
  }

  const byType = new Map<string, LiveRoute>();
  for (const [orderId, rows] of byOrder) {
    const typeId = rows[0]!.typeId;
    const existing = byType.get(typeId);
    const waiting = rows.every((row) => row.status === 'queued');
    if (existing) {
      existing.orderIds.push(orderId);
      existing.pieces += rows.length;
      existing.waiting = existing.waiting && waiting;
    } else {
      byType.set(typeId, {
        typeId,
        typeName: rows[0]!.typeName,
        orderIds: [orderId],
        pieces: rows.length,
        waiting,
      });
    }
  }
  return [...byType.values()];
}

/** Заказы, которые уже в цехе, но ещё не начали обработку. */
export function waitingOrders(parts: readonly PartSnapshot[]): Array<{
  orderId: string;
  typeId: string;
  typeName: string;
  pieces: number;
}> {
  const byOrder = new Map<string, PartSnapshot[]>();
  for (const part of parts) {
    const list = byOrder.get(part.orderId) ?? [];
    list.push(part);
    byOrder.set(part.orderId, list);
  }
  const waiting: Array<{ orderId: string; typeId: string; typeName: string; pieces: number }> = [];
  for (const [orderId, rows] of byOrder) {
    const live = rows.filter((row) => ACTIVE.has(row.status) || row.status === 'stock');
    if (live.length === 0) continue;
    if (!live.every((row) => row.status === 'queued')) continue;
    waiting.push({
      orderId,
      typeId: rows[0]!.typeId,
      typeName: rows[0]!.typeName,
      pieces: live.length,
    });
  }
  return waiting;
}
