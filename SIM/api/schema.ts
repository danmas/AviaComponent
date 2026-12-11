/**
 * Сборка openapi.json из фактических ответов сервера.
 *
 * Описание не пишется руками: схемы выводятся из ответов, снятых на фиксированном
 * прогоне. Ручная правка обнаруживается тестом сверки — схемы перестают совпадать
 * с ответом.
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { DEFAULT_PORT, buildApp } from './server.ts';
import { pathV1 } from './version.ts';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const OUT = path.resolve(HERE, 'openapi.json');
const SEED = 42;

type Any = Record<string, unknown>;

function isPlainObject(value: unknown): value is Any {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/** Схема значения: объекты — со свойствами, массивы — объединение по всем элементам. */
function schemaOf(value: unknown): Any {
  if (value === null) {
    return { type: 'null', nullable: true };
  }
  if (Array.isArray(value)) {
    if (value.length === 0) {
      return { type: 'array', items: {} };
    }
    return { type: 'array', items: value.map(schemaOf).reduce(mergeSchemas) };
  }
  if (isPlainObject(value)) {
    const properties: Any = {};
    for (const [key, child] of Object.entries(value)) {
      properties[key] = schemaOf(child);
    }
    return { type: 'object', properties, required: Object.keys(value).sort() };
  }
  if (typeof value === 'number') {
    return Number.isInteger(value) ? { type: 'integer' } : { type: 'number' };
  }
  if (typeof value === 'boolean') {
    return { type: 'boolean' };
  }
  return { type: 'string' };
}

/**
 * Объединяет схемы одной формы. Объекты дают союз свойств, а обязательными
 * остаются только общие ключи: так описывается union-строка, у которой набор
 * полей зависит от вида записи.
 */
function mergeSchemas(left: Any, right: Any): Any {
  const leftNullable = left['type'] === 'null' || left['nullable'] === true;
  const rightNullable = right['type'] === 'null' || right['nullable'] === true;
  if (left['type'] === 'null') {
    return { ...right, nullable: true };
  }
  if (right['type'] === 'null') {
    return { ...left, nullable: true };
  }
  if (leftNullable || rightNullable) {
    const base = leftNullable ? { ...right } : { ...left };
    return { ...base, nullable: true };
  }
  if (left['type'] === 'object' && right['type'] === 'object') {
    const leftProps = (left['properties'] ?? {}) as Any;
    const rightProps = (right['properties'] ?? {}) as Any;
    const properties: Any = {};
    for (const key of new Set([...Object.keys(leftProps), ...Object.keys(rightProps)])) {
      const a = leftProps[key];
      const b = rightProps[key];
      properties[key] = a === undefined ? b : b === undefined ? a : mergeSchemas(a as Any, b as Any);
    }
    const leftRequired = new Set((left['required'] ?? []) as string[]);
    const rightRequired = (right['required'] ?? []) as string[];
    const required = Object.keys(properties).filter((key) => leftRequired.has(key) && rightRequired.includes(key)).sort();
    return { type: 'object', properties, required };
  }
  if (left['type'] === 'array' && right['type'] === 'array') {
    const li = (left['items'] ?? {}) as Any;
    const ri = (right['items'] ?? {}) as Any;
    const items = Object.keys(li).length === 0
      ? ri
      : Object.keys(ri).length === 0
        ? li
        : mergeSchemas(li, ri);
    return { type: 'array', items };
  }
  return left;
}

async function main(): Promise<void> {
  const app = await buildApp();
  try {
    const created = await app.inject({
      method: 'POST',
      url: pathV1('/sessions'),
      payload: { seed: SEED, level: 'clean', overlay: 'none' },
    });
    const id = (created.json() as { id: string }).id;

    const shapes: Record<string, Any> = {};
    const record = (name: string, value: unknown): void => {
      const next = schemaOf(value);
      shapes[name] = shapes[name] === undefined ? next : mergeSchemas(shapes[name] as Any, next);
    };

    record('SessionResponse', created.json());
    for (let step = 0; step < 3; step += 1) {
      const advanced = await app.inject({ method: 'POST', url: pathV1(`/sessions/${id}/advance`) });
      record('AdvanceResponse', advanced.json());
      record('SessionResponse', (await app.inject({ method: 'GET', url: pathV1(`/sessions/${id}`) })).json());
      record('ShopResponse', (await app.inject({ method: 'GET', url: pathV1(`/sessions/${id}/shop`) })).json());
      record('RolesResponse', (await app.inject({ method: 'GET', url: pathV1(`/sessions/${id}/roles`) })).json());
    }
    const decided = await app.inject({
      method: 'POST',
      url: pathV1(`/sessions/${id}/decisions`),
      payload: { type: 'priority', batchId: 'batch-3', rank: 0 },
    });
    record('DecisionResponse', decided.json());
    // Срез после решения: иначе `decisions` и `decisionJournal` остаются пустыми
    // массивами и описываются как unknown[], а клиенту нужны их поля.
    record('SessionResponse', (await app.inject({ method: 'GET', url: pathV1(`/sessions/${id}`) })).json());
    const rejected = await app.inject({
      method: 'POST',
      url: pathV1(`/sessions/${id}/decisions`),
      payload: { type: 'priority', batchId: 'batch-3', rank: 0, appliedAt: 0 },
    });
    record('ErrorResponse', rejected.json());
    record('ErrorResponse', { apiVersion: 'v1', error: 'сообщение' });
    record('UnknownVersionResponse', { apiVersion: 'v1', error: 'unknown-api-version', supported: ['v1'] });

    // Срез цеха с помехой: на clean/none простоев нет, и `downtimes` описался бы
    // как unknown[]. Экран цеха обязан показывать простой, значит он должен быть в схеме.
    const broken = await app.inject({
      method: 'POST',
      url: pathV1('/sessions'),
      payload: { seed: SEED, level: 'clean', overlay: 'breakdown' },
    });
    const brokenId = (broken.json() as { id: string }).id;
    record('ShopResponse', (await app.inject({ method: 'GET', url: pathV1(`/sessions/${brokenId}/shop`) })).json());
    // Уровень empty: у партий есть пропуски (material, kd), их надо описать.
    const empty = await app.inject({
      method: 'POST',
      url: pathV1('/sessions'),
      payload: { seed: SEED, level: 'empty', overlay: 'none' },
    });
    const emptyId = (empty.json() as { id: string }).id;
    record('ShopResponse', (await app.inject({ method: 'GET', url: pathV1(`/sessions/${emptyId}/shop`) })).json());
    record('SessionResponse', (await app.inject({ method: 'GET', url: pathV1(`/sessions/${emptyId}`) })).json());

    // Помеха прихода: в партии есть момент появления, в решении — заказ, не партия.
    const incoming = await app.inject({
      method: 'POST',
      url: pathV1('/sessions'),
      payload: { seed: SEED, level: 'clean', overlay: 'incoming' },
    });
    const incomingId = (incoming.json() as { id: string }).id;
    for (let step = 0; step < 4; step += 1) {
      await app.inject({ method: 'POST', url: pathV1(`/sessions/${incomingId}/advance`) });
    }
    record('RolesResponse', (await app.inject({ method: 'GET', url: pathV1(`/sessions/${incomingId}/roles`) })).json());
    record('ShopResponse', (await app.inject({ method: 'GET', url: pathV1(`/sessions/${incomingId}/shop`) })).json());
    const acceptedOrder = await app.inject({
      method: 'POST',
      url: pathV1(`/sessions/${incomingId}/decisions`),
      payload: { type: 'accept-order', orderId: 'order-5' },
    });
    record('DecisionResponse', acceptedOrder.json());
    record('SessionResponse', (await app.inject({ method: 'GET', url: pathV1(`/sessions/${incomingId}`) })).json());
    record('ShopResponse', (await app.inject({ method: 'GET', url: pathV1(`/sessions/${incomingId}/shop`) })).json());

    // След с обоими видами решений: приём заказа и приоритет партии.
    // Схема событий — объединение полей всех шести типов.
    const traced = await app.inject({
      method: 'POST',
      url: pathV1('/sessions'),
      payload: { seed: SEED, level: 'clean', overlay: 'incoming' },
    });
    const tracedId = (traced.json() as { id: string }).id;
    for (;;) {
      const current = (await app.inject({ method: 'GET', url: pathV1(`/sessions/${tracedId}`) })).json() as { currentShift: number };
      if (current.currentShift === 4) {
        await app.inject({
          method: 'POST',
          url: pathV1(`/sessions/${tracedId}/decisions`),
          payload: { type: 'accept-order', orderId: 'order-5' },
        });
        await app.inject({
          method: 'POST',
          url: pathV1(`/sessions/${tracedId}/decisions`),
          payload: { type: 'priority', batchId: 'batch-1', rank: 1 },
        });
      }
      if (current.currentShift >= 11) {
        break;
      }
      await app.inject({ method: 'POST', url: pathV1(`/sessions/${tracedId}/advance`) });
    }
    record('TraceResponse', (await app.inject({ method: 'GET', url: pathV1(`/sessions/${tracedId}/trace`) })).json());

    const cabinet = await app.inject({
      method: 'POST',
      url: pathV1('/sessions'),
      payload: { seed: SEED, level: 'clean', overlay: 'none' },
    });
    const cabinetId = (cabinet.json() as { id: string }).id;
    record('OfficeResponse', (await app.inject({ method: 'GET', url: pathV1(`/sessions/${cabinetId}/office`) })).json());
    const took = await app.inject({
      method: 'POST',
      url: pathV1(`/sessions/${cabinetId}/office`),
      payload: { type: 'take', offerId: 'offer-1', term: 'short', at: 0 },
    });
    record('OfficeResponse', took.json());

    // Второй снимок кабинета: заказ, запуск которого закрыт нехваткой денег.
    // Без него `launchBlocked` выводился бы как `null`, и экран не смог бы
    // показать причину — тип запрещал бы строку.
    const poor = await app.inject({
      method: 'POST',
      url: pathV1('/sessions'),
      payload: { seed: SEED, level: 'clean', overlay: 'none' },
    });
    const poorId = (poor.json() as { id: string }).id;
    record(
      'OfficeResponse',
      (
        await app.inject({
          method: 'POST',
          url: pathV1(`/sessions/${poorId}/office`),
          payload: { type: 'take', offerId: 'offer-8', term: 'mid', at: 0 },
        })
      ).json(),
    );
    // Итог горизонта теперь по требованию: раньше он появлялся сам на последней
    // смене, и схема ловила непустой outcome. Теперь его надо спросить явно,
    // иначе поле в схеме остаётся null и UI-типы теряют весь итог.
    for (;;) {
      const current = (await app.inject({ method: 'GET', url: pathV1(`/sessions/${cabinetId}`) })).json() as { currentShift: number; horizonShifts: number };
      if (current.currentShift >= current.horizonShifts - 1) {
        break;
      }
      await app.inject({ method: 'POST', url: pathV1(`/sessions/${cabinetId}/advance`) });
    }
    record('OfficeResponse', (await app.inject({ method: 'GET', url: pathV1(`/sessions/${cabinetId}/office`) })).json());
    // Склад с ожиданием заказчика: в остальных примерах он пуст, и схема
    // потеряла бы и список заказов, и дробное заполнение.
    const waiting = await app.inject({
      method: 'POST',
      url: pathV1('/sessions'),
      payload: { seed: SEED, level: 'clean', overlay: 'none', endless: true },
    });
    const waitingId = (waiting.json() as { id: string }).id;
    await app.inject({
      method: 'POST',
      url: pathV1(`/sessions/${waitingId}/office`),
      payload: { type: 'take', offerId: 'offer-1', term: 'long', at: 0 },
    });
    await app.inject({
      method: 'POST',
      url: pathV1(`/sessions/${waitingId}/office`),
      payload: { type: 'launch', orderId: 'offer-1', at: 0 },
    });
    // Минута, на которой заказ уже собран, а заказчик ещё не приехал.
    record('OfficeResponse', (await app.inject({
      method: 'GET',
      url: pathV1(`/sessions/${waitingId}/office?minute=2000`),
    })).json());
    const finalShift = ((await app.inject({ method: 'GET', url: pathV1(`/sessions/${cabinetId}`) })).json() as { currentShift: number }).currentShift;
    record('OfficeResponse', (await app.inject({
      method: 'GET',
      url: pathV1(`/sessions/${cabinetId}/office?settled=1&shift=${finalShift}`),
    })).json());

    const played = await app.inject({
      method: 'POST',
      url: pathV1('/sessions'),
      payload: { seed: SEED, level: 'clean', overlay: 'none' },
    });
    const playedId = (played.json() as { id: string }).id;
    await app.inject({
      method: 'POST',
      url: pathV1(`/sessions/${playedId}/office`),
      payload: { type: 'take', offerId: 'offer-2', term: 'long', at: 0 },
    });
    await app.inject({
      method: 'POST',
      url: pathV1(`/sessions/${playedId}/office`),
      payload: { type: 'reject', offerId: 'offer-1', at: 10 },
    });
    await app.inject({
      method: 'POST',
      url: pathV1(`/sessions/${playedId}/office`),
      payload: { type: 'launch', orderId: 'offer-2', at: 20 },
    });
    record('RecordResponse', (await app.inject({ method: 'GET', url: pathV1(`/sessions/${playedId}/record`) })).json());
    record('RecordResponse', (await app.inject({ method: 'POST', url: pathV1(`/sessions/${playedId}/playback`) })).json());
    record('RecordResponse', {
      apiVersion: 'v1',
      commands: [{ type: 'buy', areaId: 'area-mill', typeId: 'type-mill', at: 30 }],
      outcome: { balance: 0, onTime: 0, missed: 0, penalties: 0 },
    });
    record('TraceResponse', (await app.inject({ method: 'GET', url: pathV1(`/sessions/${playedId}/movement`) })).json());

    // Игровой цех: пустая партия и запущенный заказ на двух границах смены.
    // Смена 0 держит startedAt пустым, смена 1 — числом. Оба нужны схеме.
    const gameShopSession = await app.inject({
      method: 'POST',
      url: pathV1('/sessions'),
      payload: { seed: SEED, level: 'clean', overlay: 'none' },
    });
    const gameShopId = (gameShopSession.json() as { id: string }).id;
    record('GameShopResponse', (await app.inject({ method: 'GET', url: pathV1(`/sessions/${gameShopId}/game-shop?shift=0`) })).json());
    await app.inject({
      method: 'POST',
      url: pathV1(`/sessions/${gameShopId}/office`),
      payload: { type: 'take', offerId: 'offer-3', term: 'long', at: 0 },
    });
    await app.inject({
      method: 'POST',
      url: pathV1(`/sessions/${gameShopId}/office`),
      payload: { type: 'launch', orderId: 'offer-3', at: 0 },
    });
    record('GameShopResponse', (await app.inject({ method: 'GET', url: pathV1(`/sessions/${gameShopId}/game-shop?shift=0`) })).json());
    record('GameShopResponse', (await app.inject({ method: 'GET', url: pathV1(`/sessions/${gameShopId}/game-shop?shift=1`) })).json());

    // Справочник цеха: нужен до первой партии, поэтому снимается без сессии.
    record('AreasResponse', (await app.inject({ method: 'GET', url: pathV1('/areas') })).json());
    record('ResourcesResponse', (await app.inject({ method: 'GET', url: pathV1('/resources') })).json());
    record('PartTypesResponse', (await app.inject({ method: 'GET', url: pathV1('/part-types') })).json());
    // Фильм: тот же прогон с решениями, что и слепок для рисовальщика.
    record('FilmResponse', (await app.inject({ method: 'GET', url: pathV1(`/sessions/${playedId}/film`) })).json());
    // Переигровка: своя сессия. На `playedId` уже включён просмотр записи, и
    // откат ответил бы отказом — схема записала бы `error` вместо полей ответа.
    const rw = await app.inject({
      method: 'POST',
      url: pathV1('/sessions'),
      payload: { seed: SEED, level: 'clean', overlay: 'none', endless: true },
    });
    const rwId = (rw.json() as { id: string }).id;
    for (let step = 0; step < 3; step += 1) {
      await app.inject({ method: 'POST', url: pathV1(`/sessions/${rwId}/advance`) });
    }
    await app.inject({
      method: 'POST',
      url: pathV1(`/sessions/${rwId}/office`),
      payload: { type: 'take', offerId: 'offer-1', term: 'short', at: 2200 },
    });
    await app.inject({
      method: 'POST',
      url: pathV1(`/sessions/${rwId}/office`),
      payload: { type: 'take', offerId: 'offer-2', term: 'short', at: 4000 },
    });
    const rewound = await app.inject({
      method: 'POST',
      url: pathV1(`/sessions/${rwId}/rewind`),
      payload: { to: 2200 },
    });
    record('RewindResponse', rewound.json());
    record('ScenarioListResponse', (await app.inject({ method: 'GET', url: pathV1(`/sessions/${rwId}/scenarios`) })).json());
    const scenarioId = ((rewound.json() as { scenario: { id: string } }).scenario).id;
    record('ScenarioRemovedResponse', (await app.inject({
      method: 'DELETE',
      url: pathV1(`/sessions/${rwId}/scenarios/${scenarioId}`),
    })).json());

    // Режим рынка заказов: объединяет поля лота (templateId, complexity, term,
    // shifts, payment, publishedAt, expiresAt) как необязательные в OfficeOffer.
    const marketSession = await app.inject({
      method: 'POST',
      url: pathV1('/sessions'),
      payload: { seed: SEED, level: 'clean', overlay: 'none', market: true },
    });
    const marketId = (marketSession.json() as { id: string }).id;
    record('OfficeResponse', (await app.inject({
      method: 'GET',
      url: pathV1(`/sessions/${marketId}/office`),
    })).json());

    const openapi = {
      x_generated: true,
      'x-generated-by': 'node --experimental-strip-types api/schema.ts',
      'x-fixture': { seed: SEED, level: 'clean', overlay: 'none' },
      openapi: '3.1.0',
      info: {
        title: 'Симулятор: контракт API',
        version: 'v1',
        description:
          'Схемы выведены из фактических ответов сервера на фиксированном прогоне. ' +
          'Ручная правка файла запрещена: изменение типа в ядре обязано менять описание.',
      },
      servers: [{ url: `http://127.0.0.1:${DEFAULT_PORT}` }],
      paths: {
        [pathV1('/sessions')]: {
          post: {
            summary: 'Создать сессию',
            requestBody: {
              required: true,
              content: {
                'application/json': {
                  schema: {
                    type: 'object',
                    required: ['seed', 'level', 'overlay'],
                    additionalProperties: false,
                    properties: {
                      seed: { type: 'integer' },
                      level: { type: 'string', enum: ['clean', 'late', 'paper', 'empty'] },
                      overlay: { type: 'string', enum: ['none', 'urgent', 'breakdown', 'scrap', 'incoming'] },
                      horizonShifts: { type: 'integer', minimum: 10, maximum: 15 },
                      endless: { type: 'boolean' },
                      market: { type: 'boolean' },
                      progressionMode: { type: 'boolean' },
                      openingBalance: { type: 'integer', minimum: 0 },
                    },
                  },
                },
              },
            },
            responses: {
              201: { description: 'Сессия создана', content: { 'application/json': { schema: { $ref: '#/components/schemas/SessionResponse' } } } },
              400: { description: 'Тело отклонено', content: { 'application/json': { schema: { $ref: '#/components/schemas/ErrorResponse' } } } },
            },
          },
        },
        [pathV1('/sessions/{id}')]: {
          get: {
            summary: 'Срез свода без состояния цеха',
            parameters: [{ name: 'id', in: 'path', required: true, schema: { type: 'string' } }],
            responses: {
              200: { description: 'Свод', content: { 'application/json': { schema: { $ref: '#/components/schemas/SessionResponse' } } } },
              404: { description: 'Сессия не найдена', content: { 'application/json': { schema: { $ref: '#/components/schemas/ErrorResponse' } } } },
            },
          },
        },
        [pathV1('/sessions/{id}/shop')]: {
          get: {
            summary: 'Срез цеха, только по явному запросу',
            parameters: [{ name: 'id', in: 'path', required: true, schema: { type: 'string' } }],
            responses: {
              200: { description: 'Слой shop', content: { 'application/json': { schema: { $ref: '#/components/schemas/ShopResponse' } } } },
            },
          },
        },
        [pathV1('/sessions/{id}/game-shop')]: {
          get: {
            summary: 'Срез игрового цеха на границе смены',
            parameters: [
              { name: 'id', in: 'path', required: true, schema: { type: 'string' } },
              { name: 'shift', in: 'query', required: false, schema: { type: 'integer', minimum: 0 } },
              { name: 'minute', in: 'query', required: false, schema: { type: 'integer', minimum: 0 } },
            ],
            responses: {
              200: { description: 'Срез игрока', content: { 'application/json': { schema: { $ref: '#/components/schemas/GameShopResponse' } } } },
              400: { description: 'Минута не на границе смены', content: { 'application/json': { schema: { $ref: '#/components/schemas/ErrorResponse' } } } },
              404: { description: 'Сессия не найдена', content: { 'application/json': { schema: { $ref: '#/components/schemas/ErrorResponse' } } } },
            },
          },
        },
        [pathV1('/sessions/{id}/roles')]: {
          get: {
            summary: 'Записи ролей, слой roles',
            parameters: [{ name: 'id', in: 'path', required: true, schema: { type: 'string' } }],
            responses: {
              200: { description: 'Слой roles', content: { 'application/json': { schema: { $ref: '#/components/schemas/RolesResponse' } } } },
            },
          },
        },
        [pathV1('/sessions/{id}/trace')]: {
          get: {
            summary: 'След прогона: события движения и кадры выданных смен',
            parameters: [{ name: 'id', in: 'path', required: true, schema: { type: 'string' } }],
            responses: {
              200: { description: 'След', content: { 'application/json': { schema: { $ref: '#/components/schemas/TraceResponse' } } } },
              404: { description: 'Сессия не найдена', content: { 'application/json': { schema: { $ref: '#/components/schemas/ErrorResponse' } } } },
            },
          },
        },
        [pathV1('/sessions/{id}/movement')]: {
          get: {
            summary: 'След игрового цеха из запусков, без каталога стенда',
            parameters: [{ name: 'id', in: 'path', required: true, schema: { type: 'string' } }],
            responses: {
              200: { description: 'След игры', content: { 'application/json': { schema: { $ref: '#/components/schemas/TraceResponse' } } } },
              404: { description: 'Сессия не найдена', content: { 'application/json': { schema: { $ref: '#/components/schemas/ErrorResponse' } } } },
            },
          },
        },
        [pathV1('/sessions/{id}/record')]: {
          get: {
            summary: 'Запись партии: команды с минутой и исход',
            parameters: [{ name: 'id', in: 'path', required: true, schema: { type: 'string' } }],
            responses: {
              200: { description: 'Запись', content: { 'application/json': { schema: { $ref: '#/components/schemas/RecordResponse' } } } },
              404: { description: 'Сессия не найдена', content: { 'application/json': { schema: { $ref: '#/components/schemas/ErrorResponse' } } } },
            },
          },
        },
        [pathV1('/sessions/{id}/playback')]: {
          post: {
            summary: 'Открыть запись для просмотра. Новые решения не принимаются',
            parameters: [{ name: 'id', in: 'path', required: true, schema: { type: 'string' } }],
            responses: {
              200: { description: 'Запись', content: { 'application/json': { schema: { $ref: '#/components/schemas/RecordResponse' } } } },
              404: { description: 'Сессия не найдена', content: { 'application/json': { schema: { $ref: '#/components/schemas/ErrorResponse' } } } },
            },
          },
        },
        [pathV1('/sessions/{id}/decisions')]: {
          post: {
            summary: 'Решение о приоритете, действует вперёд',
            parameters: [{ name: 'id', in: 'path', required: true, schema: { type: 'string' } }],
            responses: {
              200: { description: 'Решение записано', content: { 'application/json': { schema: { $ref: '#/components/schemas/DecisionResponse' } } } },
              409: { description: 'Момент применения в прошлом', content: { 'application/json': { schema: { $ref: '#/components/schemas/ErrorResponse' } } } },
            },
          },
        },
        [pathV1('/sessions/{id}/office')]: {
          get: {
            summary: 'Кабинет: деньги, заказы, загрузка числом. Цеха нет',
            parameters: [{ name: 'id', in: 'path', required: true, schema: { type: 'string' } }],
            responses: {
              200: { description: 'Кабинет', content: { 'application/json': { schema: { $ref: '#/components/schemas/OfficeResponse' } } } },
              404: { description: 'Сессия не найдена', content: { 'application/json': { schema: { $ref: '#/components/schemas/ErrorResponse' } } } },
            },
          },
          post: {
            summary: 'Решение кабинета: взять, срок, купить, запустить',
            parameters: [{ name: 'id', in: 'path', required: true, schema: { type: 'string' } }],
            responses: {
              200: { description: 'Кабинет после решения', content: { 'application/json': { schema: { $ref: '#/components/schemas/OfficeResponse' } } } },
              409: { description: 'Решение отклонено', content: { 'application/json': { schema: { $ref: '#/components/schemas/ErrorResponse' } } } },
            },
          },
        },
        [pathV1('/areas')]: {
          get: {
            summary: 'Справочник цеха: участки и станки',
            responses: {
              200: { description: 'Схема цеха', content: { 'application/json': { schema: { $ref: '#/components/schemas/AreasResponse' } } } },
            },
          },
        },
        [pathV1('/resources')]: {
          get: {
            summary: 'Станки и типы станков',
            responses: {
              200: { description: 'Станки', content: { 'application/json': { schema: { $ref: '#/components/schemas/ResourcesResponse' } } } },
            },
          },
        },
        [pathV1('/part-types')]: {
          get: {
            summary: 'Каталог типов деталей: маршрут живёт в типе',
            responses: {
              200: { description: 'Каталог', content: { 'application/json': { schema: { $ref: '#/components/schemas/PartTypesResponse' } } } },
            },
          },
          put: {
            summary: 'Сохранить каталог типов',
            responses: {
              200: { description: 'Каталог сохранён', content: { 'application/json': { schema: { $ref: '#/components/schemas/PartTypesResponse' } } } },
              400: { description: 'Каталог отклонён', content: { 'application/json': { schema: { $ref: '#/components/schemas/ErrorResponse' } } } },
            },
          },
        },
        [pathV1('/sessions/{id}/rewind')]: {
          post: {
            summary: 'Переигровка: откат к минуте с сохранением ветки',
            parameters: [{ name: 'id', in: 'path', required: true, schema: { type: 'string' } }],
            responses: {
              200: { description: 'Откат выполнен', content: { 'application/json': { schema: { $ref: '#/components/schemas/RewindResponse' } } } },
              400: { description: 'Минута не число', content: { 'application/json': { schema: { $ref: '#/components/schemas/ErrorResponse' } } } },
              409: { description: 'Откат отклонён', content: { 'application/json': { schema: { $ref: '#/components/schemas/ErrorResponse' } } } },
            },
          },
        },
        [pathV1('/sessions/{id}/scenarios')]: {
          get: {
            summary: 'Список сценариев партии',
            parameters: [{ name: 'id', in: 'path', required: true, schema: { type: 'string' } }],
            responses: {
              200: { description: 'Сценарии', content: { 'application/json': { schema: { $ref: '#/components/schemas/ScenarioListResponse' } } } },
            },
          },
        },
        [pathV1('/sessions/{id}/scenarios/{scenarioId}')]: {
          delete: {
            summary: 'Удалить сценарий',
            parameters: [
              { name: 'id', in: 'path', required: true, schema: { type: 'string' } },
              { name: 'scenarioId', in: 'path', required: true, schema: { type: 'string' } },
            ],
            responses: {
              200: { description: 'Сценарий удалён', content: { 'application/json': { schema: { $ref: '#/components/schemas/ScenarioRemovedResponse' } } } },
              404: { description: 'Сценария нет', content: { 'application/json': { schema: { $ref: '#/components/schemas/ErrorResponse' } } } },
            },
          },
        },
        [pathV1('/sessions/{id}/film')]: {
          get: {
            summary: 'Фильм партии: самодостаточный слепок для внешнего рисовальщика',
            parameters: [{ name: 'id', in: 'path', required: true, schema: { type: 'string' } }],
            responses: {
              200: { description: 'Фильм', content: { 'application/json': { schema: { $ref: '#/components/schemas/FilmResponse' } } } },
              404: { description: 'Сессия не найдена', content: { 'application/json': { schema: { $ref: '#/components/schemas/ErrorResponse' } } } },
            },
          },
        },
        [pathV1('/sessions/{id}/advance')]: {
          post: {
            summary: 'Шаг на следующую смену',
            parameters: [{ name: 'id', in: 'path', required: true, schema: { type: 'string' } }],
            responses: {
              200: { description: 'Смена закрыта, события возвращены', content: { 'application/json': { schema: { $ref: '#/components/schemas/AdvanceResponse' } } } },
              409: { description: 'Горизонт исчерпан', content: { 'application/json': { schema: { $ref: '#/components/schemas/ErrorResponse' } } } },
            },
          },
        },
      },
      components: {
        schemas: {
          ...(shapes as Any),
          EventTypes: {
            type: 'string',
            enum: ['shift-started', 'shift-completed', 'metrics-updated', 'decision-applied', 'session-finished'],
          },
        },
      },
    };

    fs.writeFileSync(OUT, `${JSON.stringify(openapi, null, 2)}\n`, 'utf8');
    process.stdout.write(`openapi.json записан: ${Object.keys(shapes).length} схем\n`);
  } finally {
    await app.close();
  }
}

main().catch((error: unknown) => {
  process.stderr.write(`${error instanceof Error ? error.message : String(error)}\n`);
  process.exit(1);
});
