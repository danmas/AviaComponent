/** Разводка общего ребра: полоса на тип, не больше шести, остальное одной полосой. */
export const LANE_LIMIT = 6;

export interface Lane {
  typeId: string;
  overflow: boolean;
  rest: number;
}

export function lanesOf(typeIds: readonly string[]): Lane[] {
  const sorted = [...typeIds].sort();
  const shown = sorted.slice(0, LANE_LIMIT);
  const rest = sorted.length - shown.length;
  const lanes: Lane[] = shown.map((typeId) => ({ typeId, overflow: false, rest: 0 }));
  if (rest > 0) lanes.push({ typeId: `ещё ${rest}`, overflow: true, rest });
  return lanes;
}

export interface AreaBox {
  x: number;
  y: number;
  w: number;
  h: number;
  cx: number;
  cy: number;
  row: number;
}

/** Ломаная от края участка к краю следующего — та же, что рисуется на схеме. */
export function routePolyline(from: AreaBox, to: AreaBox, shift = 0): Array<{ x: number; y: number }> {
  if (from.row === to.row) {
    const left = from.x < to.x ? from : to;
    const right = from.x < to.x ? to : from;
    const y = left.cy + shift;
    const x1 = left.x + left.w;
    const x2 = right.x;
    const skips = Math.abs(from.x - to.x) > from.w + 80;
    if (skips) {
      return [
        { x: x1, y },
        { x: x1, y: left.y - 16 + shift },
        { x: x2, y: right.y - 16 + shift },
        { x: x2, y: right.cy + shift },
      ];
    }
    return [
      { x: x1, y },
      { x: x2, y: right.cy + shift },
    ];
  }
  const upper = from.y < to.y ? from : to;
  const lower = from.y < to.y ? to : from;
  const x = upper.cx + shift;
  const y1 = upper.y + upper.h;
  const y2 = lower.y;
  const midY = (y1 + y2) / 2;
  return [
    { x, y: y1 },
    { x, y: midY },
    { x: lower.cx + shift, y: midY },
    { x: lower.cx + shift, y: y2 },
  ];
}

/** Точка на ломаной по доле пути 0..1. */
export function pointOnPolyline(points: ReadonlyArray<{ x: number; y: number }>, t: number): { x: number; y: number } {
  if (points.length === 0) return { x: 0, y: 0 };
  if (points.length === 1) return points[0]!;
  const lengths: number[] = [];
  let total = 0;
  for (let i = 1; i < points.length; i++) {
    const dx = points[i]!.x - points[i - 1]!.x;
    const dy = points[i]!.y - points[i - 1]!.y;
    const len = Math.hypot(dx, dy);
    lengths.push(len);
    total += len;
  }
  if (total === 0) return points[0]!;
  let remain = Math.max(0, Math.min(1, t)) * total;
  for (let i = 1; i < points.length; i++) {
    const len = lengths[i - 1]!;
    if (remain <= len) {
      const k = len === 0 ? 0 : remain / len;
      return {
        x: points[i - 1]!.x + (points[i]!.x - points[i - 1]!.x) * k,
        y: points[i - 1]!.y + (points[i]!.y - points[i - 1]!.y) * k,
      };
    }
    remain -= len;
  }
  return points[points.length - 1]!;
}
