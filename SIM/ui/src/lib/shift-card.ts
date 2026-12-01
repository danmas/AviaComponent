/**
 * Итог закрытой смены и лента. Разница двух уже выданных срезов.
 * Модель цеха отсюда не вызывается.
 */
import { bottleneckOf } from './flow.ts';

export interface SlicePart {
  readonly partId: string;
  readonly batchId: string;
  readonly areaId: string;
  readonly status: string;
  readonly waitedMinutes: number;
}

export interface RibbonCell {
  readonly shift: number;
  readonly decisions: number;
}

export function ribbonOf(
  shiftCount: number,
  events: readonly { readonly at: number; readonly type: string }[],
  shiftMinutes: number,
): readonly RibbonCell[] {
  const cells: RibbonCell[] = [];
  for (let shift = 0; shift < shiftCount; shift += 1) {
    const start = shift * shiftMinutes;
    const end = start + shiftMinutes;
    const decisions = events.filter((event) => (
      event.type === 'decision-applied' && event.at >= start && event.at < end
    )).length;
    cells.push({ shift, decisions });
  }
  return cells;
}

/** Минута среза выбранной смены. Просмотр не двигает сервер. */
export function viewedMinute(shift: number, shiftMinutes: number): number {
  return shift * shiftMinutes;
}

export function shiftOutcome(
  before: readonly SlicePart[],
  after: readonly SlicePart[],
  decisions: readonly { readonly action: string }[],
  areas: readonly { readonly id: string; readonly name: string }[],
): readonly string[] {
  const earlier = new Map(before.map((part) => [part.partId, part]));
  let statusMoves = 0;
  for (const part of after) {
    const was = earlier.get(part.partId);
    if (was !== undefined && was.status !== part.status) {
      statusMoves += 1;
    }
  }
  const readyOn = (rows: readonly SlicePart[], areaId: string): number => (
    rows.filter((part) => part.areaId === areaId && part.status === 'ready').length
  );
  const queues = areas
    .map((area) => ({ name: area.name, from: readyOn(before, area.id), to: readyOn(after, area.id) }))
    .filter((row) => row.from !== row.to);
  const neck = (rows: readonly SlicePart[]): string | null => {
    const loads = areas.map((area, order) => {
      const waiting = rows.filter((part) => part.areaId === area.id && part.status === 'ready');
      return {
        id: area.id,
        order,
        sumMinutes: waiting.reduce((sum, part) => sum + part.waitedMinutes, 0),
        waitingCount: waiting.length,
      };
    });
    return bottleneckOf(loads);
  };
  const nameOf = (id: string | null, rows: readonly { readonly id: string; readonly name: string }[]): string => {
    if (id === null) {
      return 'нет';
    }
    return rows.find((area) => area.id === id)?.name ?? id;
  };
  const beforeNeck = neck(before);
  const afterNeck = neck(after);
  const neckLine = beforeNeck === afterNeck
    ? (afterNeck === null ? 'узкого места не было' : `узкое место не сдвинулось: ${nameOf(afterNeck, areas)}`)
    : `узкое место: ${nameOf(beforeNeck, areas)} → ${nameOf(afterNeck, areas)}`;
  let longest: { readonly batchId: string; readonly areaId: string; readonly wait: number } | null = null;
  for (const part of after) {
    if (!longest || part.waitedMinutes > longest.wait) {
      longest = { batchId: part.batchId, areaId: part.areaId, wait: part.waitedMinutes };
    }
  }
  const lines = [
    `сменили статус ${statusMoves} дет.`,
    queues.length === 0
      ? 'очереди по участкам не изменились'
      : `очереди: ${queues.map((row) => `${row.name} ${row.from}→${row.to}`).join(', ')}`,
    neckLine,
    longest === null || longest.wait === 0
      ? 'ожидания в очереди не было'
      : `дольше всех пролежала ${longest.batchId} на «${nameOf(longest.areaId, areas)}»: ${longest.wait} мин`,
  ];
  for (const decision of decisions) {
    const match = /^приоритет партии (\S+)/.exec(decision.action);
    const batchId = match?.[1];
    if (batchId === undefined) {
      continue;
    }
    const moved = after.filter((part) => {
      const was = earlier.get(part.partId);
      return part.batchId === batchId && was !== undefined && was.status !== part.status;
    }).length;
    lines.push(moved === 0
      ? `приоритет ${batchId}: статусы партии за смену не сдвинулись`
      : `приоритет ${batchId}: статус сменили ${moved} дет.`);
  }
  return lines;
}
