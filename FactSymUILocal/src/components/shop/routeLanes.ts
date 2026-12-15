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
