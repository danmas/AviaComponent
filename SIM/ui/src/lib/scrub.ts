/**
 * Кадр цеха на минуту из уже полученного следа.
 * Модель и прогон отсюда не вызываются.
 */
export const SCRUB_STEP_MINUTES = 5;
export const TRAVEL_MS = 300;

export interface FoldEvent {
  readonly at: number;
  readonly type: string;
  readonly batchId?: string;
  readonly qty?: number;
  readonly operationId?: string;
  /** Есть у событий детали (part-*), у операций вместо него operationId. */
  readonly partId?: string;
  /** Тип детали: приходит в part-appeared. По нему видно маршрут. */
  readonly typeId?: string;
  readonly areaId?: string;
  readonly resourceId?: string | null;
}

export interface WorkPart {
  readonly partId: string;
  readonly batchId: string;
  readonly operationId: string;
  readonly areaId: string;
  readonly resourceId: string | null;
  readonly place: 'queue' | 'machine';
  /** 0..1: сколько операции уже прошло к этой минуте. В очереди всегда 0. */
  readonly progress: number;
  /** Тип детали из part-appeared. Нужен, чтобы объяснить маршрут: у типа-2 печи нет. */
  readonly typeId: string;
}

export interface ScrubMachine {
  readonly id: string;
  /** Человеческое имя типа станка. Пусто у следа: там имени нет. */
  readonly name?: string;
  readonly partIds: readonly string[];
  readonly free: boolean;
}

export interface ScrubBatch {
  readonly batchId: string;
  readonly qty: number;
}

/**
 * Сколько деталей участок уже обработал к этой минуте. Считается по закрытым
 * операциям, а не по числу станков: одна деталь — одно прохождение участка.
 * Это не заглушка «сколько-то прошло», а факт из событий.
 */
export type DoneCount = Readonly<Record<string, number>>;

export interface MinuteFrame {
  readonly minute: number;
  readonly batches: readonly ScrubBatch[];
  readonly parts: readonly WorkPart[];
  readonly machines: readonly ScrubMachine[];
  readonly done: DoneCount;
}

export interface DensityCell {
  readonly shift: number;
  readonly count: number;
  readonly empty: boolean;
}

export interface Travel {
  readonly partId: string;
  readonly fromAreaId: string;
  readonly toAreaId: string;
  readonly ms: number;
}

interface OpState {
  readonly operationId: string;
  readonly partId: string;
  readonly batchId: string;
  readonly sequence: number;
  readonly areaId: string | null;
  readonly resourceId: string | null;
  readonly phase: 'ready' | 'started' | 'completed';
  /** Минута старта операции. По ней считается прогресс детали на станке. */
  readonly startedAt: number | null;
  /** Минута закрытия. Нужна, чтобы прогресс был 1, а не «сколько успело». */
  readonly doneAt: number | null;
}

export function partIdOf(operationId: string): string {
  return operationId.replace(/-оп-\d+$/, '').replace(/-op-\d+$/, '');
}

export function sequenceOf(operationId: string): number {
  const match = /-оп-(\d+)$/.exec(operationId) ?? /-op-(\d+)$/.exec(operationId);
  return match === null ? 0 : Number(match[1]);
}

function phaseOf(type: string): OpState['phase'] | null {
  if (type === 'operation-ready') {
    return 'ready';
  }
  if (type === 'operation-started') {
    return 'started';
  }
  if (type === 'operation-completed') {
    return 'completed';
  }
  return null;
}

function phaseRank(type: string): number {
  if (type === 'operation-ready') {
    return 0;
  }
  if (type === 'operation-started') {
    return 1;
  }
  if (type === 'operation-completed') {
    return 2;
  }
  return 3;
}

/** Свёртка событий с `at` не позже минуты. Более поздние события задают только маршрут. */
/**
 * Палитра партий: десять различимых цветов по кругу. Цвет не оценивает —
 * он только различает партии. Одиннадцатая партия получит цвет первой.
 */
export const BATCH_COLORS = [
  '#38bdf8',
  '#a78bfa',
  '#f59e0b',
  '#34d399',
  '#f472b6',
  '#60a5fa',
  '#fbbf24',
  '#2dd4bf',
  '#c084fc',
  '#fb923c',
] as const;

/**
 * Цвет партии по её месту в списке. Порядок — по id, а не по порядку
 * появления: иначе цвет менялся бы от прогона к прогону.
 */
export function batchColor(batchId: string, allBatches: readonly string[]): string {
  const index = [...allBatches].sort().indexOf(batchId);
  if (index < 0) {
    return BATCH_COLORS[0]!;
  }
  return BATCH_COLORS[index % BATCH_COLORS.length]!;
}

/**
 * Доля операции, пройденная к минуте. В очереди — 0, после закрытия — 1.
 *
 * Важно: длительность считается по doneAt, но в свёртке doneAt уже известен
 * для операций, которые закроются позже. Поэтому делим прошедшее на полную
 * длительность, а не обрезаем по текущей минуте — иначе всегда будет 1.
 */
function progressOf(op: OpState, minute: number, planned: ReadonlyMap<string, number>): number {
  if (op.startedAt === null) {
    return 1;
  }
  const total = planned.get(op.operationId);
  if (total === undefined || total <= 0) {
    return 1;
  }
  const done = minute - op.startedAt;
  return Math.max(0, Math.min(1, done / total));
}

/**
 * Длительность каждой операции: от старта до закрытия. Считается по всему
 * следу, а не по срезу до минуты — иначе у незакрытых операций конца нет.
 */
function plannedOf(events: readonly FoldEvent[]): ReadonlyMap<string, number> {
  const starts = new Map<string, number>();
  const lengths = new Map<string, number>();
  for (const event of events) {
    if (event.operationId === undefined) {
      continue;
    }
    if (event.type === 'operation-started') {
      starts.set(event.operationId, event.at);
      continue;
    }
    if (event.type === 'operation-completed') {
      const from = starts.get(event.operationId);
      if (from !== undefined && event.at > from) {
        lengths.set(event.operationId, event.at - from);
      }
    }
  }
  return lengths;
}

/**
 * Тип каждой детали из первого появления. Тип задаёт маршрут: тип-2 идёт
 * мимо термообработки, и без него непонятно, почему у детали другой путь.
 */
function typesOf(events: readonly FoldEvent[]): ReadonlyMap<string, string> {
  const found = new Map<string, string>();
  for (const event of events) {
    if (event.type !== 'part-appeared' || event.partId === undefined) {
      continue;
    }
    if (typeof event.typeId === 'string' && event.typeId.length > 0) {
      found.set(event.partId, event.typeId);
    }
  }
  return found;
}

export function frameAt(events: readonly FoldEvent[], minute: number): MinuteFrame {
  // Длительности операций из полного следа: свёртка обрезана по минуте,
  // и момент закрытия в ней ещё не известен — прогресс без этого не посчитать.
  const planned = plannedOf(events);
  const types = typesOf(events);
  const ordered = events
    .filter((event) => event.at <= minute)
    .sort((left, right) => left.at - right.at || phaseRank(left.type) - phaseRank(right.type));

  const batches = new Map<string, ScrubBatch>();
  const ops = new Map<string, OpState>();
  const machineIds = new Set<string>();

  for (const event of events) {
    if (typeof event.resourceId === 'string' && event.resourceId.length > 0) {
      machineIds.add(event.resourceId);
    }
  }

  for (const event of ordered) {
    if (event.type === 'batch-appeared' && event.batchId !== undefined) {
      batches.set(event.batchId, { batchId: event.batchId, qty: event.qty ?? 0 });
    }
    const phase = phaseOf(event.type);
    if (phase === null || event.operationId === undefined) {
      continue;
    }
    const prev = ops.get(event.operationId);
    const resourceId = typeof event.resourceId === 'string' && event.resourceId.length > 0
      ? event.resourceId
      : prev?.resourceId ?? null;
    // Момент старта есть только у события старта; дальше он переходит из prev.
    const startedAt = phase === 'started' ? event.at : prev?.startedAt ?? null;
    ops.set(event.operationId, {
      operationId: event.operationId,
      partId: partIdOf(event.operationId),
      batchId: event.batchId ?? prev?.batchId ?? '',
      sequence: sequenceOf(event.operationId),
      areaId: event.areaId ?? prev?.areaId ?? null,
      resourceId,
      phase,
      startedAt,
      doneAt: phase === 'completed' ? event.at : prev?.doneAt ?? null,
    });
  }

  const route = new Map<string, Map<number, string>>();
  for (const event of events) {
    if (event.type !== 'operation-ready' || event.operationId === undefined || event.areaId === undefined) {
      continue;
    }
    const partId = partIdOf(event.operationId);
    const row = route.get(partId) ?? new Map<number, string>();
    row.set(sequenceOf(event.operationId), event.areaId);
    route.set(partId, row);
  }

  const current = new Map<string, OpState>();
  for (const op of ops.values()) {
    const was = current.get(op.partId);
    if (was === undefined || op.sequence >= was.sequence) {
      current.set(op.partId, op);
    }
  }

  const parts: WorkPart[] = [];
  for (const op of current.values()) {
    if (op.phase === 'completed') {
      const nextArea = route.get(op.partId)?.get(op.sequence + 1);
      if (nextArea === undefined) {
        continue;
      }
      parts.push({
        partId: op.partId,
        batchId: op.batchId,
        operationId: op.operationId,
        areaId: nextArea,
        resourceId: null,
        place: 'queue',
        progress: 0,
        typeId: types.get(op.partId) ?? '',
      });
      continue;
    }
    if (op.areaId === null) {
      continue;
    }
    if (op.phase === 'ready') {
      parts.push({
        partId: op.partId,
        batchId: op.batchId,
        operationId: op.operationId,
        areaId: op.areaId,
        resourceId: null,
        place: 'queue',
        progress: 0,
        typeId: types.get(op.partId) ?? '',
      });
      continue;
    }
    parts.push({
      partId: op.partId,
      batchId: op.batchId,
      operationId: op.operationId,
      areaId: op.areaId,
      resourceId: op.resourceId,
      place: 'machine',
      progress: progressOf(op, minute, planned),
      typeId: types.get(op.partId) ?? '',
    });
  }

  const busy = new Map<string, string[]>();
  for (const part of parts) {
    if (part.place !== 'machine' || part.resourceId === null) {
      continue;
    }
    const list = busy.get(part.resourceId) ?? [];
    list.push(part.partId);
    busy.set(part.resourceId, list);
  }

  const machines = [...machineIds].sort().map((id) => {
    const partIds = busy.get(id) ?? [];
    return { id, partIds, free: partIds.length === 0 };
  });

  // Обработанные участком: закрытые операции. Столько деталей участок пропустил.
  const done: Record<string, number> = {};
  for (const op of ops.values()) {
    if (op.phase !== 'completed' || op.areaId === null) {
      continue;
    }
    done[op.areaId] = (done[op.areaId] ?? 0) + 1;
  }

  return {
    minute,
    batches: [...batches.values()].sort((left, right) => left.batchId.localeCompare(right.batchId)),
    parts: parts.sort((left, right) => left.partId.localeCompare(right.partId)),
    machines,
    done,
  };
}

/** Число делений ползунка. Последнее значение шкалы — конец горизонта. */
export function scrubSteps(horizonMinutes: number, step = SCRUB_STEP_MINUTES): number {
  if (!Number.isInteger(horizonMinutes) || horizonMinutes < 0 || horizonMinutes % step !== 0) {
    throw new Error('Горизонт не делится на шаг шкалы.');
  }
  return horizonMinutes / step;
}

export function scrubEnd(horizonMinutes: number): number {
  return horizonMinutes;
}

/** Засечки на границах: на одну больше, чем смен. */
export function tickCount(shiftCount: number): number {
  return shiftCount + 1;
}

export function scrubLabel(minute: number, shiftMinutes = 720): string {
  const shift = Math.floor(minute / shiftMinutes);
  const inside = minute - shift * shiftMinutes;
  return `смена ${shift} · минута ${inside}`;
}

export function densityOf(
  events: readonly { readonly at: number }[],
  shiftCount: number,
  shiftMinutes: number,
): readonly DensityCell[] {
  const cells: DensityCell[] = [];
  for (let shift = 0; shift < shiftCount; shift += 1) {
    const start = shift * shiftMinutes;
    const end = start + shiftMinutes;
    const count = events.filter((event) => event.at >= start && event.at < end).length;
    cells.push({ shift, count, empty: count === 0 });
  }
  return cells;
}

/** Переезд только при смене участка. Статус внутри участка анимации не даёт. */
export function travelsBetween(before: MinuteFrame, after: MinuteFrame): readonly Travel[] {
  const earlier = new Map(before.parts.map((part) => [part.partId, part]));
  const moves: Travel[] = [];
  for (const part of after.parts) {
    const was = earlier.get(part.partId);
    if (was === undefined || was.areaId === part.areaId) {
      continue;
    }
    moves.push({
      partId: part.partId,
      fromAreaId: was.areaId,
      toAreaId: part.areaId,
      ms: TRAVEL_MS,
    });
  }
  return moves;
}

/** Новый переезд заменяет предыдущий, а не встаёт за ним. */
export function replaceTravel(active: readonly Travel[], next: readonly Travel[]): readonly Travel[] {
  return next;
}

/**
 * След читается при первом движении. Дальше ползунок фильтрует те же события.
 */
export function bindTrace(load: () => readonly FoldEvent[]): {
  readonly calls: () => number;
  readonly move: (minute: number) => MinuteFrame;
} {
  let calls = 0;
  let events: readonly FoldEvent[] | null = null;
  return {
    calls: () => calls,
    move(minute: number): MinuteFrame {
      if (events === null) {
        events = load();
        calls += 1;
      }
      return frameAt(events, minute);
    },
  };
}
