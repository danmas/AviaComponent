/**
 * Клиент контракта v1. Не знает ни про React, ни про DOM, ни про конкретный
 * транспорт: fetch передаётся снаружи, поэтому тот же клиент работает в Node
 * (прогоны в тестах) и в браузере (экраны).
 *
 * Правила, которые клиент соблюдает сам:
 * - версия в пути, поэтому все маршруты строятся от `/v1`;
 * - ответ помечается версией, и клиент её проверяет, а не доверяет молча;
 * - неизвестный тип события не ломает чтение потока.
 */
import type {
  AdvanceResponse,
  PartTypesResponse,
  RewindResponse,
  ScenarioListResponse,
  ScenarioRemovedResponse,
  DecisionResponse,
  RolesResponse,
  SessionResponse,
  ShopResponse,
  GameShopResponse,
  OfficeResponse,
  TraceResponse,
} from './types.ts';

export interface Transport {
  (input: string, init?: { method?: string; headers?: Record<string, string>; body?: string }): Promise<{
    status: number;
    headers: { get(name: string): string | null };
    json(): Promise<unknown>;
    text(): Promise<string>;
  }>;
}

export interface ClientOptions {
  readonly baseUrl: string;
  /** Транспорт. По умолчанию — fetch среды. */
  readonly transport?: Transport;
  /** Версия, которую ждёт клиент. Ответ с другой версией — ошибка, а не тихий пропуск. */
  readonly apiVersion?: string;
}

function refusalText(status: number, body: unknown): string {
  if (typeof body === 'object' && body !== null && 'error' in body) {
    const error = (body as { error: unknown }).error;
    if (typeof error === 'string' && error.trim() !== '') {
      return error;
    }
  }
  return `Запрос отклонён: ${status}`;
}

export class ApiClientError extends Error {
  readonly status: number;
  readonly body: unknown;

  constructor(status: number, body: unknown) {
    super(refusalText(status, body));
    this.name = 'ApiClientError';
    this.status = status;
    this.body = body;
  }
}

export interface CreateSessionBody {
  readonly seed: number;
  readonly level: string;
  readonly overlay: string;
  readonly horizonShifts?: number;
  /** Партия игры: горизонт окно, смена не бывает последней. */
  readonly endless?: boolean;
}

export interface DecisionBody {
  readonly type: string;
  readonly batchId?: string;
  readonly rank?: number;
  readonly orderId?: string;
  readonly appliedAt?: number;
}

export interface OfficeActBody {
  readonly type: 'take' | 'reject' | 'buy' | 'launch';
  readonly offerId?: string;
  readonly term?: string;
  readonly areaId?: string;
  readonly typeId?: string;
  readonly orderId?: string;
  /** Минута клиента. Сервер пишет команду на неё. */
  readonly at: number;
}

export interface GameRecordBody {
  readonly apiVersion?: string;
  readonly commands: readonly {
    readonly type: string;
    readonly at: number;
    readonly offerId?: string;
    readonly term?: string;
    readonly orderId?: string;
    readonly areaId?: string;
    readonly typeId?: string;
  }[];
  readonly outcome: {
    readonly balance: number;
    readonly onTime: number;
    readonly missed: number;
    readonly penalties: number;
  };
}

/** Событие потока. Клиент обязан понимать пять типов и игнорировать остальные. */
export interface StreamEvent {
  readonly apiVersion?: string | undefined;
  readonly seq: number;
  readonly at: number;
  readonly type: string;
  readonly payload: unknown;
}

export const KNOWN_EVENTS = [
  'shift-started',
  'shift-completed',
  'metrics-updated',
  'decision-applied',
  'session-finished',
] as const;

export type KnownEventType = (typeof KNOWN_EVENTS)[number];

export function isKnownEvent(event: StreamEvent): event is StreamEvent & { type: KnownEventType } {
  return (KNOWN_EVENTS as readonly string[]).includes(event.type);
}

export interface Client {
  createSession(body: CreateSessionBody): Promise<SessionResponse>;
  session(id: string, shift?: number): Promise<SessionResponse>;
  shop(id: string, shift?: number): Promise<ShopResponse>;
  /** Срез завода игрока на любой минуте горизонта. Стендовый /shop не вызывает. */
  gameShop(id: string, minute?: number): Promise<GameShopResponse>;
  roles(id: string, shift?: number): Promise<RolesResponse>;
  decide(id: string, body: DecisionBody): Promise<DecisionResponse>;
  /**
   * Кабинет живёт по сменам, а не по минутам: `shift` — его единица.
   * `minute` оставлен для точных срезов внутри смены (движение, проверки).
   */
  office(id: string, shift?: number, minute?: number): Promise<OfficeResponse>;
  officeAct(id: string, body: OfficeActBody): Promise<OfficeResponse>;
  advance(id: string): Promise<AdvanceResponse>;
  trace(id: string): Promise<TraceResponse>;
  /** След игрового цеха. Путь не читает прогон стенда. */
  movement(id: string): Promise<TraceResponse>;
  record(id: string): Promise<GameRecordBody>;
  /** Каталог типов деталей: маршрут живёт внутри типа. */
  partTypes(): Promise<PartTypesResponse>;
  /** Сохранение каталога. Отказ приходит с причиной — её и показывать. */
  savePartTypes(types: PartTypesResponse['types']): Promise<PartTypesResponse>;
  playback(id: string): Promise<GameRecordBody>;
  /** Откат к минуте: стирает решения правее, прожитую ветку сохраняет сценарием. */
  rewind(id: string, to: number): Promise<RewindResponse>;
  scenarios(id: string): Promise<ScenarioListResponse>;
  deleteScenario(id: string, scenarioId: string): Promise<ScenarioRemovedResponse>;
  streamUrl(id: string, lastSeq?: number): string;
}

/** fetch среды. Не вызывается при создании клиента: только в момент запроса. */
function defaultTransport(): Transport {
  const native = (globalThis as { fetch?: unknown }).fetch;
  if (typeof native !== 'function') {
    throw new Error('В среде нет fetch: передайте транспорт в createClient.');
  }
  return native as unknown as Transport;
}

export function createClient(options: ClientOptions): Client {
  const base = options.baseUrl.replace(/\/+$/, '');
  const expected = options.apiVersion ?? 'v1';
  const send = options.transport ?? defaultTransport();

  function url(path: string, shift?: number): string {
    const suffix = shift === undefined ? '' : `?shift=${shift}`;
    return `${base}/v1${path}${suffix}`;
  }

  async function call<T>(path: string, init?: { method?: string; body?: string }): Promise<T> {
    // Content-Type ставится только когда есть тело: Fastify отвергает запрос
    // с application/json и пустым телом (POST advance, POST без параметров).
    const headers: Record<string, string> = init?.body === undefined ? {} : { 'Content-Type': 'application/json' };
    const response = await send(path, {
      ...(init?.method === undefined ? {} : { method: init.method }),
      headers,
      ...(init?.body === undefined ? {} : { body: init.body }),
    });
    const text = await response.text();
    const body: unknown = text === '' ? null : JSON.parse(text);
    if (response.status >= 400) {
      throw new ApiClientError(response.status, body);
    }
    const version = (body as { apiVersion?: unknown }).apiVersion;
    if (version !== expected) {
      throw new Error(`Ответ версии «${String(version)}», клиент ждёт «${expected}».`);
    }
    return body as T;
  }

  return {
    createSession(body) {
      return call<SessionResponse>(url('/sessions'), { method: 'POST', body: JSON.stringify(body) });
    },
    session(id, shift) {
      return call<SessionResponse>(url(`/sessions/${id}`, shift));
    },
    shop(id, shift) {
      return call<ShopResponse>(url(`/sessions/${id}/shop`, shift));
    },
    gameShop(id, minute) {
      const query = minute === undefined ? '' : `?minute=${minute}`;
      return call<GameShopResponse>(`${url(`/sessions/${id}/game-shop`)}${query}`);
    },
    roles(id, shift) {
      return call<RolesResponse>(url(`/sessions/${id}/roles`, shift));
    },
    decide(id, body) {
      return call<DecisionResponse>(url(`/sessions/${id}/decisions`), { method: 'POST', body: JSON.stringify(body) });
    },
    office(id, shift, minute) {
      const query = new URLSearchParams();
      if (shift !== undefined) {
        query.set('shift', String(shift));
      }
      if (minute !== undefined) {
        query.set('minute', String(minute));
      }
      const suffix = query.toString();
      return call<OfficeResponse>(`${url(`/sessions/${id}/office`)}${suffix ? `?${suffix}` : ''}`);
    },
    officeAct(id, body) {
      return call<OfficeResponse>(url(`/sessions/${id}/office`), { method: 'POST', body: JSON.stringify(body) });
    },
    advance(id) {
      return call<AdvanceResponse>(url(`/sessions/${id}/advance`), { method: 'POST' });
    },
    trace(id) {
      return call<TraceResponse>(url(`/sessions/${id}/trace`));
    },
    movement(id) {
      return call<TraceResponse>(url(`/sessions/${id}/movement`));
    },
    record(id) {
      return call<GameRecordBody>(url(`/sessions/${id}/record`));
    },
    partTypes() {
      return call<PartTypesResponse>(url('/part-types'));
    },
    savePartTypes(types) {
      return call<PartTypesResponse>(url('/part-types'), {
        method: 'PUT',
        body: JSON.stringify({ types }),
      });
    },
    
    playback(id) {
      return call<GameRecordBody>(url(`/sessions/${id}/playback`), { method: 'POST' });
    },

    rewind(id, to) {
      return call<RewindResponse>(url(`/sessions/${id}/rewind`), {
        method: 'POST',
        body: JSON.stringify({ to }),
      });
    },
    scenarios(id) {
      return call<ScenarioListResponse>(url(`/sessions/${id}/scenarios`));
    },
    deleteScenario(id, scenarioId) {
      return call<ScenarioRemovedResponse>(url(`/sessions/${id}/scenarios/${scenarioId}`), {
        method: 'DELETE',
      });
    },
    streamUrl(id, lastSeq) {
      const wsBase = base.replace(/^http/, 'ws');
      const suffix = lastSeq === undefined ? '' : `?lastSeq=${lastSeq}`;
      return `${wsBase}/v1/sessions/${id}/stream${suffix}`;
    },
  };
}
