import websocket from '@fastify/websocket';
import Fastify from 'fastify';
import type { FastifyInstance } from 'fastify';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));

import { decideCors, originFromEnv, type CorsConfig } from './cors.ts';
import {
  ApiError,
  createSessionStore,
  type CreateSessionInput,
  type DecisionInput,
  type OfficeActInput,
  type Sender,
  type SessionStore,
} from './sessions.ts';
import { replayWithinWindow, trimToWindow, type WindowExceeded } from './stream.ts';
import { readCatalog, writeCatalog } from '../plant/catalog.ts';
import { machineTypeCatalog, resourceCatalog, standCatalog } from '../plant/standView.ts';
import { SUPPORTED_VERSIONS, VERSION_PREFIX, pathV1, unknownVersionBody, versioned } from './version.ts';
import { createMatchStore, type CreateMatchInput, type MatchStore } from './matches.ts';

/**
 * Порт один и тот же везде: локально, в собранной версии, на сервере.
 * Меняется только переменной SIM_API_PORT, если порт занят.
 */
export const DEFAULT_PORT = 3477;

/**
 * Порт, на который Vite проксирует запросы в разработке. Наружу он не
 * выходит: в браузере всегда 3477, и там же живёт API в собранной версии.
 *
 * Не 3478: этот порт на сервере usa занят coturn (turnserver), и dev-режим
 * там просто не поднялся бы.
 */
export const DEV_PROXY_PORT = 3479;

export class PortBusyError extends Error {
  readonly port: number;

  constructor(port: number) {
    super(`Порт ${port} занят. Сервер остановлен.`);
    this.name = 'PortBusyError';
    this.port = port;
  }
}

export function portFromEnv(env: NodeJS.ProcessEnv = process.env, fallback: number = DEFAULT_PORT): number {
  const raw = env.SIM_API_PORT;
  if (raw === undefined || raw.trim() === '') {
    return fallback;
  }
  if (!/^[0-9]+$/.test(raw)) {
    throw new Error(`SIM_API_PORT должен быть целым номером порта, получено «${raw}».`);
  }
  const port = Number(raw);
  if (port < 1 || port > 65535) {
    throw new Error(`SIM_API_PORT должен быть целым номером порта, получено «${raw}».`);
  }
  return port;
}

const anyObject = { type: 'object', additionalProperties: true };
const errorBody = {
  type: 'object',
  required: ['error'],
  properties: { error: { type: 'string' } },
};

function readShift(query: unknown): number | undefined {
  if (query === null || typeof query !== 'object' || !('shift' in query)) {
    return undefined;
  }
  const shift = (query as { shift?: unknown }).shift;
  if (shift === undefined) {
    return undefined;
  }
  if (typeof shift !== 'string' || !/^[0-9]+$/.test(shift)) {
    throw new ApiError(400, 'Номер смены — целое число от нуля.');
  }
  return Number(shift);
}

function readMinute(query: unknown): number | undefined {
  if (query === null || typeof query !== 'object' || !('minute' in query)) {
    return undefined;
  }
  const minute = (query as { minute?: unknown }).minute;
  if (minute === undefined) {
    return undefined;
  }
  if (typeof minute !== 'string' || !/^[0-9]+$/.test(minute)) {
    throw new ApiError(400, 'Минута — целое число от нуля.');
  }
  return Number(minute);
}

function isAddrInUse(error: unknown): boolean {
  return typeof error === 'object' && error !== null && 'code' in error && (error as { code?: unknown }).code === 'EADDRINUSE';
}

function serializeType(type: { id: string; name: string; route: readonly { areaId: string; machineClass: string | null; baseMinutes: number; spread: number; effort: { kind: string; amount: number } | null }[] }) {
  return {
    id: type.id,
    name: type.name,
    route: type.route.map((step) => ({
      areaId: step.areaId,
      machineClass: step.machineClass,
      baseMinutes: step.baseMinutes,
      spread: step.spread,
      effort: step.effort === null ? null : { kind: step.effort.kind, amount: step.effort.amount },
    })),
  };
}

export async function buildApp(
  store: SessionStore = createSessionStore(),
  cors: CorsConfig = { origins: [] },
  statics?: { readonly root: string },
  matches: MatchStore = createMatchStore(),
): Promise<FastifyInstance> {
  const app = Fastify({ logger: false });
  await app.register(websocket);

  // CORS: разрешающий заголовок только для источников из списка.
  app.addHook('onRequest', async (request, reply) => {
    const decision = decideCors(cors, request.headers.origin);
    if (decision.allowOrigin !== null) {
      void reply.header('Access-Control-Allow-Origin', decision.allowOrigin);
      void reply.header('Vary', 'Origin');
    }
    if (request.method === 'OPTIONS') {
      void reply.header('Access-Control-Allow-Methods', 'GET, POST, OPTIONS');
      void reply.header('Access-Control-Allow-Headers', 'Content-Type');
      return reply.status(204).send();
    }
    return undefined;
  });

  app.setErrorHandler((error, _request, reply) => {
    if (error instanceof ApiError) {
      return reply.status(error.statusCode).send(versioned({ error: error.message }));
    }
    const statusCode = typeof error === 'object' && error !== null && 'statusCode' in error
      ? (error as { statusCode?: unknown }).statusCode
      : undefined;
    const message = error instanceof Error ? error.message : 'Запрос отклонён.';
    if (typeof statusCode === 'number' && statusCode >= 400 && statusCode < 500) {
      return reply.status(statusCode).send(versioned({ error: message }));
    }
    return reply.status(500).send(versioned({ error: 'Внутренняя ошибка сервера.' }));
  });

  // Ошибки из обработчиков маршрутов Fastify отдаёт через этот же handler,
  // но ApiError, брошенный внутри async-обработчика, доходит сюда как есть.
  app.addHook('onSend', async (_request, reply, payload) => {
    if (reply.statusCode < 400) {
      return payload;
    }
    const body = payload as unknown;
    if (typeof body !== 'string') {
      return payload;
    }
    try {
      const parsed = JSON.parse(body) as Record<string, unknown>;
      if (parsed['apiVersion'] !== undefined) {
        return payload;
      }
      return JSON.stringify(versioned(parsed));
    } catch {
      return payload;
    }
  });

  // Неизвестная версия адресована другой версии, а не сломана: 404, не 400.
  app.setNotFoundHandler((request, reply) => {
    const prefix = `/${request.url.split('?')[0]?.split('/')[1] ?? ''}`;
    if (prefix !== VERSION_PREFIX && /^\/v[0-9]+(\/|$)/.test(request.url)) {
      return reply.status(404).send(unknownVersionBody());
    }
    return reply.status(404).send(versioned({ error: 'Маршрут не найден.', supported: [...SUPPORTED_VERSIONS] }));
  });

  app.post(pathV1('/sessions'), {
    schema: {
      body: {
        type: 'object',
        required: ['seed', 'level', 'overlay'],
        additionalProperties: false,
        properties: {
          seed: { type: 'integer' },
          level: { type: 'string' },
          overlay: { type: 'string' },
          horizonShifts: { type: 'integer' },
          endless: { type: 'boolean' },
          market: { type: 'boolean' },
          // Без `enum`: значение проверяет store и отвечает по-русски с
          // перечислением допустимых. Схема ответила бы «must be equal to one of
          // the allowed values» — текст, по которому нельзя понять, что делать.
          marketRhythm: { type: 'string' },
          progressionMode: { type: 'boolean' },
          openingBalance: { type: 'integer', minimum: 0 },
          pace: { type: 'string', enum: ['fast', 'medium', 'long'] },
          timeScale: { type: 'integer', enum: [1, 6, 24, 60] },
        },
      },
      response: { 201: anyObject, 400: errorBody },
    },
  }, async (request, reply) => {
    const body = request.body as CreateSessionInput;
    const input: CreateSessionInput = {
      seed: body.seed,
      level: body.level,
      overlay: body.overlay,
      ...(body.endless === undefined ? {} : { endless: body.endless }),
      ...(body.market === undefined ? {} : { market: body.market }),
      // Ритм витрины: без проброса схема вырезает поле, и партия молча играет
      // в простом режиме, хотя экран показал выбранный сложный.
      ...(body.marketRhythm === undefined ? {} : { marketRhythm: body.marketRhythm }),
      // Прогрессия и темп партии: без проброса они молча терялись бы, и экран
      // получал бы контрактный темп, считая, что ускорение включено.
      ...(body.progressionMode === undefined ? {} : { progressionMode: body.progressionMode }),
      // Стартовый капитал: без проброса схема его вырезала, и экран настроек
      // молча играл на контрактных 45 000 — любое введённое число терялось.
      ...(body.openingBalance === undefined ? {} : { openingBalance: body.openingBalance }),
      ...(body.pace === undefined ? {} : { pace: body.pace }),
      ...(body.timeScale === undefined ? {} : { timeScale: body.timeScale }),
    };
    const created = body.horizonShifts === undefined
      ? store.create(input)
      : store.create({ ...input, horizonShifts: body.horizonShifts });
    return reply.status(201).send(versioned(created));
  });

  // Справочник цеха: схема нужна до первой партии, поэтому отдельно от сессии.
  app.get(pathV1('/areas'), {
    schema: { response: { 200: anyObject } },
  }, async (_request, reply) => {
    const catalog = standCatalog();
    return reply.send(versioned({ areas: catalog.areas, resources: catalog.resources }));
  });

  app.get(pathV1('/resources'), {
    schema: { response: { 200: anyObject } },
  }, async (_request, reply) => {
    return reply.send(versioned({
      resources: resourceCatalog(),
      machineTypes: machineTypeCatalog(),
    }));
  });

  // Схема контракта: раздаётся тот же файл, что собран и проверен тестами.
  // Сборка на лету дала бы третий вариант схемы.
  app.get(pathV1('/openapi.json'), {
    schema: { response: { 200: anyObject } },
  }, async (_request, reply) => {
    // Отдаём сырые байты файла, а не разобранный объект: Fastify сериализует
    // объект по-своему, и «та же схема» расходится с файлом побайтово.
    const file = path.join(here, 'openapi.json');
    return reply.type('application/json; charset=utf-8').send(fs.readFileSync(file, 'utf8'));
  });

  app.get(pathV1('/docs'), {
    schema: { response: { 200: anyObject } },
  }, async (_request, reply) => {
    const file = path.join(here, 'openapi.json');
    const schema = JSON.parse(fs.readFileSync(file, 'utf8')) as { paths?: Record<string, unknown> };
    const paths = Object.keys(schema.paths ?? {}).sort();
    const rows = paths.map((row) => `<li><code>${row}</code></li>`).join('');
    const html = `<!doctype html><meta charset="utf-8"><title>Контракт v1</title>
<h1>Контракт API v1</h1>
<p>Схема: <a href="/v1/openapi.json">/v1/openapi.json</a></p>
<ul>${rows}</ul>`;
    return reply.type('text/html; charset=utf-8').send(html);
  });

  // Каталог типов: маршрут принадлежит типу, отдельного списка маршрутов нет.
  app.get(pathV1('/part-types'), {
    schema: { response: { 200: anyObject, 400: errorBody, 404: errorBody } },
  }, async (request, reply) => {
    const sessionId = (request.query as { session?: string }).session;
    if (sessionId) {
      const types = store.partTypes(sessionId);
      return reply.send(versioned({
        source: 'session',
        types: types.map(serializeType),
      }));
    }
    const catalog = readCatalog();
    return reply.send(versioned({
      source: catalog.source,
      types: catalog.types.map(serializeType),
    }));
  });

  app.put(pathV1('/part-types'), {
    schema: {
      body: {
        type: 'object',
        required: ['types'],
        additionalProperties: false,
        properties: { types: { type: 'array' } },
      },
      response: { 200: anyObject, 400: errorBody },
    },
  }, async (request, reply) => {
    const body = request.body as { types: unknown };
    try {
      writeCatalog(body.types as never);
    } catch (caught: unknown) {
      return reply.status(400).send(versioned({
        error: caught instanceof Error ? caught.message : 'Каталог отклонён.',
      }));
    }
    const saved = readCatalog();
    return reply.send(versioned({ source: saved.source, types: saved.types.length, saved: true }));
  });

  // Переигровка: откат к минуте со сохранением прожитой ветки сценарием.
  app.post(pathV1('/sessions/:id/rewind'), {
    schema: { response: { 200: anyObject, 400: errorBody, 404: errorBody, 409: errorBody } },
  }, async (request) => {
    const { id } = request.params as { id: string };
    const body = request.body as { to?: unknown } | undefined;
    const to = body?.to;
    if (typeof to !== 'number' || !Number.isInteger(to) || to < 0) {
      throw new ApiError(400, 'Переигровка требует минуту: целое число от нуля.');
    }
    return versioned(store.rewind(id, to));
  });

  app.get(pathV1('/sessions/:id/scenarios'), {
    schema: { response: { 200: anyObject, 404: errorBody } },
  }, async (request) => {
    const { id } = request.params as { id: string };
    return versioned(store.scenarios(id));
  });

  app.delete(pathV1('/sessions/:id/scenarios/:scenarioId'), {
    schema: { response: { 200: anyObject, 404: errorBody } },
  }, async (request) => {
    const { id, scenarioId } = request.params as { id: string; scenarioId: string };
    return versioned(store.deleteScenario(id, scenarioId));
  });

  // Накладные по уровням кабинета. Новые суммы — с минуты сохранения.
  app.get(pathV1('/sessions/:id/overhead'), {
    schema: { response: { 200: anyObject, 404: errorBody } },
  }, async (request) => {
    const { id } = request.params as { id: string };
    return versioned(store.overhead(id));
  });

  app.put(pathV1('/sessions/:id/overhead'), {
    schema: {
      body: {
        type: 'object',
        required: ['costs'],
        additionalProperties: false,
        properties: { costs: { type: 'array', items: { type: 'integer', minimum: 0 }, minItems: 5, maxItems: 5 } },
      },
      response: { 200: anyObject, 400: errorBody, 404: errorBody, 409: errorBody },
    },
  }, async (request) => {
    const { id } = request.params as { id: string };
    const body = request.body as { costs: number[] };
    return versioned(store.setOverhead(id, body.costs));
  });

  // Фильм: самодостаточный слепок партии для внешнего рисовальщика.
  app.get(pathV1('/sessions/:id/film'), {
    schema: { response: { 200: anyObject, 400: errorBody, 404: errorBody } },
  }, async (request) => {
    const { id } = request.params as { id: string };
    return versioned(store.film(id));
  });

  app.get(pathV1('/sessions/:id'), {
    schema: { response: { 200: anyObject, 400: errorBody, 404: errorBody } },
  }, async (request) => {
    const { id } = request.params as { id: string };
    return versioned(store.view(id, readShift(request.query)));
  });

  app.get(pathV1('/sessions/:id/shop'), {
    schema: { response: { 200: anyObject, 400: errorBody, 404: errorBody } },
  }, async (request) => {
    const { id } = request.params as { id: string };
    return versioned(store.shop(id, readShift(request.query)));
  });

  app.get(pathV1('/sessions/:id/game-shop'), {
    schema: { response: { 200: anyObject, 400: errorBody, 404: errorBody } },
  }, async (request) => {
    const { id } = request.params as { id: string };
    return versioned(store.gameShop(id, readShift(request.query), readMinute(request.query)));
  });

  app.get(pathV1('/sessions/:id/roles'), {
    schema: { response: { 200: anyObject, 400: errorBody, 404: errorBody } },
  }, async (request) => {
    const { id } = request.params as { id: string };
    return versioned(store.roles(id, readShift(request.query)));
  });

  app.get(pathV1('/sessions/:id/trace'), {
    schema: { response: { 200: anyObject, 404: errorBody } },
  }, async (request) => {
    const { id } = request.params as { id: string };
    return versioned(store.trace(id));
  });

  app.get(pathV1('/sessions/:id/movement'), {
    schema: { response: { 200: anyObject, 404: errorBody } },
  }, async (request) => {
    const { id } = request.params as { id: string };
    return versioned(store.movement(id));
  });

  app.get(pathV1('/sessions/:id/record'), {
    schema: { response: { 200: anyObject, 404: errorBody } },
  }, async (request) => {
    const { id } = request.params as { id: string };
    return versioned(store.record(id));
  });

  app.post(pathV1('/sessions/:id/playback'), {
    schema: { response: { 200: anyObject, 404: errorBody } },
  }, async (request) => {
    const { id } = request.params as { id: string };
    return versioned(store.playback(id));
  });

  app.post(pathV1('/sessions/:id/decisions'), {
    schema: {
      body: {
        type: 'object',
        required: ['type'],
        additionalProperties: false,
        properties: {
          type: { type: 'string' },
          batchId: { type: 'string' },
          rank: { type: 'integer' },
          orderId: { type: 'string' },
          appliedAt: { type: 'integer' },
        },
      },
      response: { 200: anyObject, 400: errorBody, 404: errorBody, 409: errorBody },
    },
  }, async (request) => {
    const { id } = request.params as { id: string };
    const body = request.body as {
      type: string;
      batchId?: string;
      rank?: number;
      orderId?: string;
      appliedAt?: number;
    };
    const input: DecisionInput = {
      type: body.type,
      ...(body.batchId === undefined ? {} : { batchId: body.batchId }),
      ...(body.rank === undefined ? {} : { rank: body.rank }),
      ...(body.orderId === undefined ? {} : { orderId: body.orderId }),
      ...(body.appliedAt === undefined ? {} : { appliedAt: body.appliedAt }),
    };
    return versioned(store.decide(id, input));
  });

  app.get(pathV1('/sessions/:id/office'), {
    schema: { response: { 200: anyObject, 400: errorBody, 404: errorBody } },
  }, async (request) => {
    const { id } = request.params as { id: string };
    // Итог горизонта спрашивается явно: `settled=1`. Без него партия идёт и
    // итога нет — иначе он появлялся бы сам на последней смене.
    const settled = String((request.query as { settled?: string }).settled ?? '') === '1';
    return versioned(
      store.office(id, readShift(request.query), readMinute(request.query), settled),
    );
  });

  app.post(pathV1('/sessions/:id/office'), {
    schema: {
      body: {
        type: 'object',
        required: ['type', 'at'],
        additionalProperties: false,
        properties: {
          type: {
            type: 'string',
            description:
              'Действие кабинета: take, reject, buy, launch, upgrade-area, upgrade-office.',
          },
          offerId: { type: 'string' },
          term: { type: 'string' },
          areaId: { type: 'string', description: 'Участок. Нужен для buy и upgrade-area.' },
          typeId: { type: 'string' },
          orderId: { type: 'string' },
          at: { type: 'integer', minimum: 0 },
        },
      },
      response: { 200: anyObject, 400: errorBody, 404: errorBody, 409: errorBody },
    },
  }, async (request) => {
    const { id } = request.params as { id: string };
    const body = request.body as OfficeActInput;
    const input: OfficeActInput = {
      type: body.type,
      ...(body.offerId === undefined ? {} : { offerId: body.offerId }),
      ...(body.term === undefined ? {} : { term: body.term }),
      ...(body.areaId === undefined ? {} : { areaId: body.areaId }),
      ...(body.typeId === undefined ? {} : { typeId: body.typeId }),
      ...(body.orderId === undefined ? {} : { orderId: body.orderId }),
      ...(body.at === undefined ? {} : { at: body.at }),
    };
    return versioned(store.officeAct(id, input));
  });

  app.post(pathV1('/sessions/:id/advance'), {
    schema: { response: { 200: anyObject, 404: errorBody, 409: errorBody } },
  }, async (request) => versioned(store.advance((request.params as { id: string }).id)));

  /**
   * Часы партии: пуск, пауза, состояние.
   *
   * Время идёт на сервере, чтобы «сейчас» было одно на все экраны. Экран только
   * просит пустить или остановить — своего таймера у него нет.
   */
  app.post(pathV1('/sessions/:id/start'), {
    schema: { response: { 200: anyObject, 404: errorBody, 409: errorBody } },
  }, async (request) => versioned(store.start((request.params as { id: string }).id)));

  app.post(pathV1('/sessions/:id/pause'), {
    schema: { response: { 200: anyObject, 404: errorBody } },
  }, async (request) => versioned(store.pause((request.params as { id: string }).id)));

  /**
   * Смена темпа живой партии.
   *
   * Отдельный маршрут, а не поле в `/start`: пуск и темп — разные действия.
   * Руководитель ставит 60× на спокойном участке и сбрасывает на 1×, когда в
   * цехе накопилась очередь, не останавливая партию.
   */
  app.post(pathV1('/sessions/:id/pace'), {
    schema: {
      body: {
        type: 'object',
        required: ['timeScale'],
        additionalProperties: false,
        properties: {
          timeScale: { type: 'integer', enum: [1, 6, 24, 60] },
        },
      },
      response: { 200: anyObject, 400: errorBody, 404: errorBody },
    },
  }, async (request) => {
    const { timeScale } = request.body as { timeScale: number };
    return versioned(store.pace((request.params as { id: string }).id, timeScale));
  });

  app.get(pathV1('/sessions/:id/clock'), {
    schema: { response: { 200: anyObject, 404: errorBody } },
  }, async (request) => versioned(store.clock((request.params as { id: string }).id)));

  app.post(pathV1('/matches'), {
    schema: { response: { 200: anyObject, 400: errorBody } },
  }, async (request) => {
    const body = (request.body ?? {}) as CreateMatchInput;
    return versioned(matches.create(body));
  });

  app.get(pathV1('/matches/:id'), {
    schema: { response: { 200: anyObject, 404: errorBody } },
  }, async (request) => versioned(matches.summary((request.params as { id: string }).id)));

  app.get(pathV1('/matches/:id/clock'), {
    schema: { response: { 200: anyObject, 404: errorBody } },
  }, async (request) => versioned(matches.clock((request.params as { id: string }).id)));

  app.post(pathV1('/matches/:id/start'), {
    schema: { response: { 200: anyObject, 404: errorBody, 409: errorBody } },
  }, async (request) => versioned(matches.start((request.params as { id: string }).id)));

  app.post(pathV1('/matches/:id/pause'), {
    schema: { response: { 200: anyObject, 404: errorBody } },
  }, async (request) => versioned(matches.pause((request.params as { id: string }).id)));

  app.post(pathV1('/matches/:id/pace'), {
    schema: {
      body: {
        type: 'object',
        required: ['timeScale'],
        additionalProperties: false,
        properties: { timeScale: { type: 'integer', enum: [1, 6, 24, 60] } },
      },
      response: { 200: anyObject, 400: errorBody, 404: errorBody },
    },
  }, async (request) => {
    const { timeScale } = request.body as { timeScale: number };
    return versioned(matches.pace((request.params as { id: string }).id, timeScale));
  });

  app.post(pathV1('/matches/:id/rewind'), {
    schema: { response: { 200: anyObject, 400: errorBody, 404: errorBody, 409: errorBody } },
  }, async (request) => {
    const body = request.body as { to?: unknown } | undefined;
    const to = body?.to;
    if (typeof to !== 'number' || !Number.isInteger(to) || to < 0) {
      throw new ApiError(400, 'Переигровка требует минуту: целое число от нуля.');
    }
    return versioned(matches.rewind((request.params as { id: string }).id, to));
  });

  app.get(pathV1('/matches/:id/scenarios'), {
    schema: { response: { 200: anyObject, 404: errorBody } },
  }, async (request) => versioned(matches.scenarios((request.params as { id: string }).id)));

  app.get(pathV1('/matches/:id/players/:playerId/office'), {
    schema: { response: { 200: anyObject, 403: errorBody, 404: errorBody } },
  }, async (request) => {
    const { id, playerId } = request.params as { id: string; playerId: string };
    return versioned(matches.office(id, playerId));
  });

  app.post(pathV1('/matches/:id/players/:playerId/office'), {
    schema: {
      body: {
        type: 'object',
        required: ['type', 'at'],
        additionalProperties: false,
        properties: {
          type: { type: 'string' },
          offerId: { type: 'string' },
          term: { type: 'string' },
          areaId: { type: 'string' },
          typeId: { type: 'string' },
          orderId: { type: 'string' },
          at: { type: 'integer', minimum: 0 },
        },
      },
      response: { 200: anyObject, 400: errorBody, 403: errorBody, 404: errorBody, 409: errorBody },
    },
  }, async (request) => {
    const { id, playerId } = request.params as { id: string; playerId: string };
    const body = request.body as OfficeActInput;
    return versioned(matches.officeAct(id, playerId, {
      type: body.type,
      ...(body.offerId === undefined ? {} : { offerId: body.offerId }),
      ...(body.term === undefined ? {} : { term: body.term }),
      ...(body.areaId === undefined ? {} : { areaId: body.areaId }),
      ...(body.typeId === undefined ? {} : { typeId: body.typeId }),
      ...(body.orderId === undefined ? {} : { orderId: body.orderId }),
      ...(body.at === undefined ? {} : { at: body.at }),
    }));
  });

  app.get(pathV1('/matches/:id/players/:playerId/game-shop'), {
    schema: { response: { 200: anyObject, 400: errorBody, 403: errorBody, 404: errorBody } },
  }, async (request) => {
    const { id, playerId } = request.params as { id: string; playerId: string };
    return versioned(matches.gameShop(id, playerId, readMinute(request.query)));
  });

  app.get(pathV1('/matches/:id/players/:playerId/trace'), {
    schema: { response: { 200: anyObject, 403: errorBody, 404: errorBody } },
  }, async (request) => {
    const { id, playerId } = request.params as { id: string; playerId: string };
    return versioned(matches.trace(id, playerId));
  });

  app.get(pathV1('/matches/:id/stream'), { websocket: true }, (socket, request) => {
    const { id } = request.params as { id: string };
    const sender: Sender = {
      send(data: string) {
        socket.send(data);
      },
    };
    try {
      matches.attach(id, sender);
    } catch (error) {
      const message = error instanceof ApiError ? error.message : 'Матч не найден.';
      socket.send(JSON.stringify(versioned({ error: message })));
      socket.close();
      return;
    }
    socket.on('close', () => {
      matches.detach(id, sender);
    });
  });

  app.get(pathV1('/sessions/:id/stream'), { websocket: true }, (socket, request) => {
    const { id } = request.params as { id: string };
    const query = request.query as { lastSeq?: unknown };
    const sender: Sender = {
      send(data: string) {
        socket.send(data);
      },
    };
    const rawSeq = query.lastSeq;
    let lastSeq = 0;
    if (typeof rawSeq === 'string' && rawSeq !== '') {
      if (!/^[0-9]+$/.test(rawSeq)) {
        socket.send(JSON.stringify(versioned({ error: 'lastSeq — целое число от нуля.' })));
        socket.close();
        return;
      }
      lastSeq = Number(rawSeq);
    }
    try {
      const replay = store.replay(id, lastSeq);
      const exceeded: WindowExceeded | null = replay.exceeded;
      if (exceeded !== null) {
        socket.send(JSON.stringify(versioned(exceeded)));
        socket.close();
        return;
      }
      for (const event of replay.events) {
        socket.send(JSON.stringify(versioned(event)));
      }
      store.attach(id, sender, lastSeq, { replay: false });
    } catch (error) {
      const message = error instanceof ApiError ? error.message : 'Сессия не найдена.';
      socket.send(JSON.stringify(versioned({ error: message })));
      socket.close();
      return;
    }
    socket.on('close', () => {
      store.detach(id, sender);
    });
    socket.on('message', (raw: unknown) => {
      let body: unknown;
      try {
        const text = typeof raw === 'string' ? raw : Buffer.isBuffer(raw) ? raw.toString('utf8') : String(raw);
        body = JSON.parse(text);
      } catch {
        socket.send(JSON.stringify(versioned({ error: 'Сообщение не JSON.' })));
        return;
      }
      if (body === null || typeof body !== 'object' || (body as { type?: unknown }).type !== 'advance') {
        socket.send(JSON.stringify(versioned({ error: 'Ожидается сообщение { "type": "advance" }.' })));
        return;
      }
      try {
        store.advance(id);
      } catch (error) {
        const message = error instanceof ApiError ? error.message : 'Внутренняя ошибка сервера.';
        socket.send(JSON.stringify(versioned({ error: message })));
      }
    });
  });

  // Раздача собранного экрана — до ready(): Fastify не даёт добавлять маршруты
  // после того, как приложение объявлено готовым.
  if (statics !== undefined) {
    const indexFile = path.join(statics.root, 'index.html');
    const assetsDir = path.join(statics.root, 'assets');
    const mime: Record<string, string> = {
      '.html': 'text/html; charset=utf-8',
      '.js': 'text/javascript; charset=utf-8',
      '.css': 'text/css; charset=utf-8',
      '.png': 'image/png',
      '.svg': 'image/svg+xml',
    };
    app.get('/', (_request, reply) => {
      if (!fs.existsSync(indexFile)) {
        return reply.status(404).send(versioned({ error: 'сборка экрана не найдена: нужен vite build' }));
      }
      return reply.type(mime['.html'] ?? 'text/html').send(fs.readFileSync(indexFile, 'utf8'));
    });
    app.get('/assets/*', (request, reply) => {
      const relative = (request.params as Record<string, string>)['*'] ?? '';
      const file = path.join(assetsDir, relative);
      if (!file.startsWith(assetsDir) || !fs.existsSync(file)) {
        return reply.status(404).send(versioned({ error: 'нет такого файла' }));
      }
      return reply.type(mime[path.extname(file)] ?? 'application/octet-stream').send(fs.readFileSync(file));
    });
  }

  await app.ready();
  return app;
}

export async function startApi(options: {
  port: number;
  host?: string;
  store?: SessionStore;
  cors?: CorsConfig;
  statics?: { readonly root: string };
}): Promise<FastifyInstance> {
  const app = await buildApp(
    options.store ?? createSessionStore(),
    options.cors ?? originFromEnv(),
    options.statics,
  );
  const host = options.host ?? '127.0.0.1';
  try {
    await app.listen({ port: options.port, host });
  } catch (error) {
    await app.close();
    if (isAddrInUse(error)) {
      throw new PortBusyError(options.port);
    }
    throw error;
  }
  return app;
}
