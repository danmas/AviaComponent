import { parseEventV1, type ContractEventV1 } from '../contract/v1/events.ts';
import type { OrderStatus, PreparationStage } from './types.ts';

/**
 * Подготовка заявки до цеха. Этап — отдельное поле, статус не подменяется.
 * Модуль не читает цех: маршрут из каталога типов приходит уже выбранным.
 */

export const PREPARATION_STAGES = [
  'received',
  'in-structure',
  'in-route',
  'in-norms',
  'ready',
  'in-production',
] as const;

export const STAGE_LABEL: Record<PreparationStage, string> = {
  received: 'поступила',
  'in-structure': 'в структуре',
  'in-route': 'в ТП',
  'in-norms': 'в нормах',
  ready: 'готова к запуску',
  'in-production': 'в производстве',
};

export function stageLabel(stage: PreparationStage): string {
  return STAGE_LABEL[stage];
}

export interface StructureLine {
  readonly batchId: string;
  readonly typeId: string;
  readonly pieces: number;
}

export interface PreparationNorm {
  readonly operationId: string;
  readonly normHours: number;
}

export interface PreparationState {
  readonly orderId: string;
  readonly stage: PreparationStage;
  readonly status: OrderStatus;
  readonly lines: readonly StructureLine[];
  readonly routes: Readonly<Record<string, readonly string[]>>;
  readonly routeApproved: Readonly<Record<string, boolean>>;
  readonly norms: readonly PreparationNorm[];
  readonly launchedAt: number | null;
}

export interface PreparationInput {
  readonly role: string;
  readonly type: string;
  readonly orderId: string;
  readonly at: number;
  readonly lines?: readonly StructureLine[];
  readonly typeId?: string;
  readonly areas?: readonly string[];
  readonly source?: 'catalog' | 'custom';
  readonly norms?: readonly PreparationNorm[];
  /**
   * Маршрут типа из каталога типов. Нужен для `source: 'catalog'`, когда участки
   * не перечислены. Модуль Системы не читает предприятие — маршрут приходит
   * снаружи, из `run/`.
   */
  readonly routeOfType?: (typeId: string) => readonly string[];
}

export interface PreparationStep {
  readonly state: PreparationState;
  readonly events: readonly ContractEventV1[];
}

const ROLE_OF = {
  accept: 'pdo',
  structure: 'technologist',
  route: 'technologist',
  'revise-route': 'technologist',
  norms: 'normer',
  launch: 'pdo',
} as const;

type ActionType = keyof typeof ROLE_OF;

export function openPreparation(orderId: string): PreparationState {
  return {
    orderId,
    stage: 'received',
    status: 'draft',
    lines: [],
    routes: {},
    routeApproved: {},
    norms: [],
    launchedAt: null,
  };
}

/** Архив не стирает этап: поля читаются независимо. */
export function archivePreparation(state: PreparationState): PreparationState {
  return { ...state, status: 'archive' };
}

export function applyPreparation(state: PreparationState, input: PreparationInput): PreparationStep {
  const at = minuteOf(input.at);
  if (input.orderId !== state.orderId) {
    throw new Error(`Действие относится к заявке «${input.orderId}», а состояние — к «${state.orderId}».`);
  }
  const action = actionOf(input.type);
  assertRole(action, input.role);
  switch (action) {
    case 'accept':
      return accept(state, at);
    case 'structure':
      return structure(state, at, input.lines ?? []);
    case 'route':
      return route(state, at, input);
    case 'revise-route':
      return revise(state, at, input);
    case 'norms':
      return norms(state, at, input.norms ?? []);
    case 'launch':
      return launch(state, at);
    default: {
      const neverAction: never = action;
      throw new Error(`Неразобранное действие «${String(neverAction)}».`);
    }
  }
}

function accept(state: PreparationState, at: number): PreparationStep {
  if (state.stage !== 'received') {
    throw new Error('Приём доступен только для поступившей заявки.');
  }
  return {
    state: { ...state, stage: 'in-structure', status: 'dse' },
    events: [event({
      version: 1,
      type: 'order-accepted',
      author: 'pdo',
      flow: 'into-system',
      orderId: state.orderId,
      recordedAt: at,
    })],
  };
}

function structure(state: PreparationState, at: number, lines: readonly StructureLine[]): PreparationStep {
  if (state.stage === 'received') {
    throw new Error('Без приёма структура недоступна.');
  }
  if (state.stage !== 'in-structure') {
    throw new Error('Структура закрывается на этапе «в структуре».');
  }
  const saved = normalizeLines(lines);
  return {
    state: { ...state, stage: 'in-route', lines: saved },
    events: saved.map((line) => event({
      version: 1,
      type: 'structure-recorded',
      author: 'technologist',
      flow: 'into-system',
      orderId: state.orderId,
      recordedAt: at,
      batchId: line.batchId,
      typeId: line.typeId,
      pieces: line.pieces,
    })),
  };
}

function route(state: PreparationState, at: number, input: PreparationInput): PreparationStep {
  if (state.stage === 'received' || state.stage === 'in-structure') {
    throw new Error('Сначала закрывается структура.');
  }
  if (state.stage !== 'in-route') {
    throw new Error('Этап ТП не открыт.');
  }
  const typeId = requiredType(input.typeId);
  if (!state.lines.some((line) => line.typeId === typeId)) {
    throw new Error('Типа нет в структуре заявки.');
  }
  const areas = resolveAreas(input);
  const routes = { ...state.routes, [typeId]: areas };
  const routeApproved = { ...state.routeApproved, [typeId]: true };
  const types = [...new Set(state.lines.map((line) => line.typeId))];
  const done = types.every((id) => routeApproved[id] === true);
  return {
    state: { ...state, routes, routeApproved, stage: done ? 'in-norms' : 'in-route' },
    events: [event({
      version: 1,
      type: 'route-approved',
      author: 'technologist',
      flow: 'into-system',
      orderId: state.orderId,
      recordedAt: at,
    })],
  };
}

function revise(state: PreparationState, at: number, input: PreparationInput): PreparationStep {
  if (state.stage === 'in-production') {
    throw new Error('Правка ТП отклонена: партия уже в цехе, откатить его нельзя.');
  }
  if (state.stage === 'received' || state.stage === 'in-structure') {
    throw new Error('Сначала закрывается структура.');
  }
  const typeId = requiredType(input.typeId);
  if (!state.lines.some((line) => line.typeId === typeId)) {
    throw new Error('Типа нет в структуре заявки.');
  }
  const areas = resolveAreas(input);
  const routes = { ...state.routes, [typeId]: areas };
  const hadNorms = state.norms.length > 0;
  const pastRoute = state.stage === 'in-norms' || state.stage === 'ready' || hadNorms;
  const events: ContractEventV1[] = [];
  if (hadNorms) {
    events.push(event({
      version: 1,
      type: 'norms-withdrawn',
      author: 'technologist',
      flow: 'into-system',
      orderId: state.orderId,
      recordedAt: at,
    }));
  }
  if (pastRoute) {
    return {
      state: { ...state, stage: 'in-route', routes, routeApproved: {}, norms: [] },
      events,
    };
  }
  return {
    state: {
      ...state,
      routes,
      routeApproved: { ...state.routeApproved, [typeId]: false },
    },
    events,
  };
}

function norms(state: PreparationState, at: number, rows: readonly PreparationNorm[]): PreparationStep {
  if (state.stage !== 'in-norms') {
    throw new Error('Нормирование недоступно: ТП не согласован.');
  }
  const saved = normalizeNorms(rows);
  return {
    state: { ...state, stage: 'ready', norms: saved },
    events: saved.map((row) => event({
      version: 1,
      type: 'norm-assigned',
      author: 'normer',
      flow: 'into-system',
      orderId: state.orderId,
      operationId: row.operationId,
      normHours: row.normHours,
      recordedAt: at,
    })),
  };
}

function launch(state: PreparationState, at: number): PreparationStep {
  if (state.stage !== 'ready') {
    throw new Error('Запуск закрыт: заявка не готова.');
  }
  return {
    state: { ...state, stage: 'in-production', launchedAt: at },
    events: [event({
      version: 1,
      type: 'order-launched',
      author: 'pdo',
      flow: 'into-system',
      orderId: state.orderId,
      recordedAt: at,
    })],
  };
}

function actionOf(type: string): ActionType {
  if (type in ROLE_OF) {
    return type as ActionType;
  }
  throw new Error(`Неизвестное действие подготовки «${type}».`);
}

function assertRole(action: ActionType, role: string): void {
  if (role === ROLE_OF[action]) {
    return;
  }
  if (action === 'route' || action === 'revise-route') {
    if (role === 'normer') {
      throw new Error('Нормировщик не меняет маршрут.');
    }
    if (role === 'pdo') {
      throw new Error('ПДО не закрывает ТП.');
    }
  }
  if (action === 'norms') {
    if (role === 'technologist') {
      throw new Error('Технолог не закрывает нормы.');
    }
    if (role === 'pdo') {
      throw new Error('ПДО не закрывает нормы.');
    }
  }
  if (action === 'launch') {
    if (role === 'technologist') {
      throw new Error('Технолог не запускает заявку.');
    }
    if (role === 'normer') {
      throw new Error('Нормировщик не запускает заявку.');
    }
  }
  if (action === 'structure' && role === 'pdo') {
    throw new Error('ПДО не закрывает структуру.');
  }
  if (action === 'accept' && role === 'technologist') {
    throw new Error('Технолог не принимает заявку.');
  }
  throw new Error(`Роль «${role}» не закрывает «${action}».`);
}

function minuteOf(at: number): number {
  if (!Number.isInteger(at) || at < 0) {
    throw new Error('Минута этапа — целое число, не меньше нуля.');
  }
  return at;
}

function requiredType(typeId: string | undefined): string {
  if (typeId === undefined || typeId.trim().length === 0) {
    throw new Error('ТП задаётся для типа из структуры.');
  }
  return typeId;
}

/**
 * Участки шага ТП. Три случая:
 *   - участки перечислены явно — берём их;
 *   - `source: 'catalog'` без участков — маршрут типа из каталога типов;
 *   - иначе — ошибка: маршрут задаётся участками.
 */
function resolveAreas(input: PreparationInput): readonly string[] {
  const given = input.areas;
  if (given !== undefined && given.length > 0) {
    return requiredAreas(given, false);
  }
  if (input.source === 'catalog') {
    if (input.routeOfType === undefined) {
      throw new Error('Типовой маршрут: каталог типов не передан в подготовку.');
    }
    const typeId = requiredType(input.typeId);
    return requiredAreas(input.routeOfType(typeId), true);
  }
  return requiredAreas(given, false);
}

function requiredAreas(areas: readonly string[] | undefined, fromCatalog: boolean): readonly string[] {
  if (areas === undefined || areas.length === 0 || areas.some((area) => area.trim().length === 0)) {
    throw new Error(fromCatalog
      ? 'Типовой маршрут берётся из каталога типов.'
      : 'Маршрут задаёт участки.');
  }
  return [...areas];
}

function normalizeLines(lines: readonly StructureLine[]): StructureLine[] {
  if (lines.length === 0) {
    throw new Error('Структура задаёт типы и количество.');
  }
  const seen = new Set<string>();
  return lines.map((line) => {
    if (line.batchId.trim().length === 0 || line.typeId.trim().length === 0) {
      throw new Error('Структура задаёт типы и количество.');
    }
    if (!Number.isInteger(line.pieces) || line.pieces < 1) {
      throw new Error('Количество деталей — целое число больше нуля.');
    }
    if (seen.has(line.batchId)) {
      throw new Error(`Партия «${line.batchId}» повторяется в структуре.`);
    }
    seen.add(line.batchId);
    return { batchId: line.batchId, typeId: line.typeId, pieces: line.pieces };
  });
}

function normalizeNorms(rows: readonly PreparationNorm[]): PreparationNorm[] {
  if (rows.length === 0) {
    throw new Error('Норма задаётся на операцию.');
  }
  const seen = new Set<string>();
  return rows.map((row) => {
    if (row.operationId.trim().length === 0) {
      throw new Error('Норма задаётся на операцию.');
    }
    if (typeof row.normHours !== 'number' || !Number.isFinite(row.normHours) || row.normHours < 0) {
      throw new Error('Норма задаётся конечным числом нормо-часов, не меньше нуля.');
    }
    if (seen.has(row.operationId)) {
      throw new Error(`Норма операции «${row.operationId}» повторяется.`);
    }
    seen.add(row.operationId);
    return { operationId: row.operationId, normHours: row.normHours };
  });
}

function event(raw: unknown): ContractEventV1 {
  return parseEventV1(raw);
}
