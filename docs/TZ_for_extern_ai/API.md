# API игры: справочник для внешнего разработчика

**Актуализация:** 2026-12-06
**База:** `http://<host>:3477/v1`
**Схема:** `GET /v1/openapi.json` — 19 путей, 19 схем, 158 688 байт.
**Стыковка:** см. `INTEGRATION.md`. Отдаётся
**сырыми байтами файла**: то, что пришло, побайтово равно `SIM/api/openapi.json`.
Список путей по HTTP: `GET /v1/docs` — простая HTML-страница со ссылками, **не
Swagger UI**. Машинная схема — она же и справочник, что выше.

> Все примеры в этом документе сняты с живого сервера: `seed 42`, `clean`,
> `incoming`. Формулировки ошибок — дословно из ответов.

## Правила ответа

Каждый ответ несёт `apiVersion: "v1"`. Ошибка — тоже:

```json
{ "apiVersion": "v1", "error": "Минута 0 уже прошла: идёт смена 3, а решение
  относится к смене 0. Задним числом решение не принимается — откатитесь назад." }
```

Незнакомый `apiVersion` плеер обязан отвергнуть.

## Коды ответов

| Код | Когда |
|---|---|
| 200 | успех |
| 201 | сессия создана |
| 400 | неверный параметр (не число, не целое, отрицательное) |
| 404 | нет такой сессии или сценария |
| 409 | действие недопустимо сейчас: прошлое, просмотр записи, конец горизонта |

## Справочники (не нужна партия)

### `GET /v1/areas` — участки и станки

```json
{ "apiVersion": "v1",
  "areas": [
    { "areaId": "area-cnc-turn", "areaName": "Токарная ЧПУ",
      "role": "processing", "machineClass": "discrete",
      "machineClassLabel": "станок", "decidesFitness": false,
      "routeStep": 1,
      "evidenceNote": "Участок карты. Класс discrete: два станка, одна очередь участка." }
  ],
  "resources": [ { "id": "area-cnc-turn-1", "areaId": "area-cnc-turn",
                   "machineClass": "discrete", "typeId": "type-turn-a",
                   "typeName": "Токарный ЧПУ А", "speed": 1, "chargePieces": null } ] }
```

Семь участков:

| id | Название | Класс | Подпись | Решает годность |
|---|---|---|---|---|
| `area-cnc-turn` | Токарная ЧПУ | `discrete` | станок | нет | 2 станка |
| `area-mill` | Фрезерная | `discrete` | станок | нет |
| `area-heat` | Термообработка | `charge` | печь | нет |
| `area-bench` | Слесарная | `personnel` | человек | нет |
| `area-test` | Испытательная | `personnel` | человек | **да** |
| `area-final` | Окончательный контроль | `personnel` | человек | **да** |
| `area-fg` | Склад ГП | `null` | — | нет |

**Доступен до первой партии** — рисовать цех можно, не начав игру.

### `GET /v1/resources` — станки и типы станков

```json
{ "apiVersion": "v1",
  "resources": [ { "id": "area-heat-1", "areaId": "area-heat",
                   "machineClass": "charge", "typeId": "type-heat",
                   "typeName": "Печь", "speed": 1, "chargePieces": 8 } ],
  "machineTypes": [ { "id": "type-heat", "name": "Печь", "speed": 1,
                      "chargePieces": 8 } ] }
```

`chargePieces` — сколько деталей берёт садка. У печи **8**, у станков `null`.

Семь единиц оборудования (живой замер):

| id | Класс | Тип | `speed` | `chargePieces` |
|---|---|---|---|---|
| `area-cnc-turn-1` | `discrete` | Токарный ЧПУ А | 1 | — |
| `area-cnc-turn-2` | `discrete` | Токарный ЧПУ Б | **2** | — |
| `area-mill-1` | `discrete` | Фрезерный | 1 | — |
| `area-heat-1` | `charge` | Печь | 1 | **8** |
| `area-bench-1` | `personnel` | Слесарный пост | 1 | — |
| `area-test-1` | `personnel` | Испытательный пост | 1 | — |
| `area-final-1` | `personnel` | Пост контроля | 1 | — |

**ЧПУ Б вдвое быстрее ЧПУ А** (`speed: 2`) — две единицы на одном участке не
равны.

### `GET /v1/part-types` — каталог типов

```json
{ "apiVersion": "v1", "source": "default",
  "types": [ { "id": "тип-1", "name": "Вал ступенчатый",
    "route": [ { "machineClass": "discrete", "areaId": "area-cnc-turn",
                 "baseMinutes": 60, "spread": 0.1,
                 "effort": { "kind": "machine-hour", "amount": 1 } },
               { "machineClass": "charge", "areaId": "area-heat",
                 "baseMinutes": 1440, "spread": 0,
                 "effort": { "kind": "charge-day", "amount": 1 } } ] } ] }
```

Три типа и их маршруты (живой замер, шаг 6 — склад, работы нет):

| Тип | Название | Шагов | Маршрут |
|---|---|---|---|
| `тип-1` | Вал ступенчатый | 7 | ЧПУ 60 → Фрезерная 60 → **Печь 1 440** → Слесарная 90 → Испытательная 60 → Контроль 30 → Склад |
| `тип-2` | Корпус литой | 6 | ЧПУ 60 → Фрезерная 60 → Слесарная 90 → Испытательная 60 → Контроль 30 → Склад |
| `тип-3` | Втулка | 5 | ЧПУ 90 → **Печь 1 440** → Слесарная 90 → Контроль 30 → Склад |

`spread: 0.1` — разброс нормы ±10%; у печи `spread: 0` — садка не разбрасывается.
`effort` — работа: `machine-hour` (станко-час), `charge-day` (садка-день),
`person-hour` (чел-час).

**Маршрут живёт в типе.** Цена детали выводится из маршрута, поэтому менять
маршрут «только на экране» нельзя — цена поедет за ним.

**Цен в этом ответе нет** — только `{id, name, route}`. `pricePerPiece` и
`materialPerPiece` лежат в `GET /v1/sessions/{id}/film` → `prices[]`, а живой
экран берёт готовые `payment`/`profit` из `GET /v1/sessions/{id}/office` →
`offers[].terms[]`.

### `PUT /v1/part-types` — сохранить каталог

Тело: `{ "types": [...] }`. Пересобирает цены из маршрутов.

## Партия

### `POST /v1/sessions` — создать

```json
{ "seed": 42, "level": "clean", "overlay": "incoming", "endless": true }
```

| Поле | Значения |
|---|---|
| `seed` | целое; один seed + одни решения = один результат побайтово |
| `level` | `clean` |
| `overlay` | `none`, `urgent`, `breakdown`, `scrap`, `incoming` |
| `endless` | `true` — партия без горизонта; иначе 12 смен |

Ответ 201: `apiVersion`, `id`, `seed`, `level`, `overlay`, `horizonShifts`,
`currentShift`, `decisions`, `createdAt`, `replayable`, `summary`,
`decisionJournal`, `minutesPerSecond` (0.2).

### `GET /v1/sessions/{id}` — свод без цеха

Срез без состояния цеха. Параметр `?shift=` вид смены.

### `POST /v1/sessions/{id}/start` — пуск часов

Время партии начинает идти само: 0.2 минуты за секунду реального времени, смена
(720 минут) проходит за час. Минуту ведёт сервер — экран её не считает.

Ответ: `running`, `minute`, `currentShift`, `horizonShifts`, `minutesPerSecond`.

### `POST /v1/sessions/{id}/pause` — пауза

Останавливает время, сохраняя прожитые минуты. Продолжение (`start`) возвращает
партию на ту же минуту. Ответ тот же, что у `start`.

### `GET /v1/sessions/{id}/clock` — состояние часов

`running`, `minute`, `currentShift`, `horizonShifts`, `minutesPerSecond`. По этому
запросу экран показывает минуту; своего таймера у экрана нет.

### `POST /v1/sessions/{id}/advance` — шаг на смену (только вне часов)

Продвигает партию на 720 минут. **Пока часы идут, отвечает 409**: время двигают
они, и второй способ дал бы двух хозяев у одной минуты. Ручной шаг остался для
просмотра записей, где часов нет. На последней смене горизонта — 409 «Сессия
дошла до последней смены горизонта».

### `GET /v1/sessions/{id}/shop` — срез цеха

Только по явному запросу, по смене `?shift=`.

### `GET /v1/sessions/{id}/office` — кабинет

Деньги, заказы, загрузка числом. **Цеха нет** — осознанно.

Минута кабинета берётся из часов: без параметра — текущая минута партии, а не
начало смены. Параметр `?shift=` даёт состояние на начало указанной смены.

Ключи: `apiVersion`, `layer`, `shift`, `minute`, `warehouse`, `money`, `offers`,
`purchases`, `orders`, `areas`, `outcome`, `journal`.

```json
"warehouse": { "capacity": 2000, "stored": 0, "filled": 0, "orders": [] },
"money":     { "balance": 15000, "income": 0, "expense": 0 },
"offers": [ { "id": "offer-2",
              "lines": [ { "typeId": "тип-2", "pieces": 2 } ],
              "material": 552, "blockedArea": null,
              "terms": [ { "kind": "short", "label": "короткий", "shifts": 1,
                           "payment": 1200, "profit": 648, "risky": false },
                         { "kind": "mid", "label": "обычный", "shifts": 1,
                           "payment": 1000, "profit": 448, "risky": false },
                         { "kind": "long", "label": "длинный", "shifts": 4,
                           "payment": 850, "profit": 298, "risky": false } ] } ],
"orders": [ { "id": "offer-1", "phase": "taken",
              "phaseLabel": "готова к запуску", "term": "short",
              "termLabel": "короткий", "risky": true, "payment": 12797,
              "due": 3640, "paid": 0, "result": 0,
              "material": 5872, "launchBlocked": null } ]
```

- `launchBlocked` — почему запуск закрыт (`null` — открыт);
- `blockedArea` — участок, которого не хватает для заказа;
- `phase` — `taken`, `launched`, `done`, `failed` (по ходу игры).

### `POST /v1/sessions/{id}/office` — решение

**Взять заказ:**

```json
{ "type": "take", "offerId": "offer-1", "term": "short", "at": 2200 }
```

**Отклонить:**

```json
{ "type": "reject", "offerId": "offer-2", "at": 2300 }
```

**Купить станок:**

```json
{ "type": "purchase", "typeId": "type-turn-a", "at": 2400 }
```

**Запустить партию:**

```json
{ "type": "launch", "orderId": "offer-1", "at": 2200 }
```

`at` — минута решения, целое от нуля.

**Проверка минуты — до прогона.** Минута меньше `currentShift × 720` — 409 с
причиной. Минута за горизонтом — 400.

### `GET /v1/sessions/{id}/game-shop` — срез игрового цеха

```json
{ "apiVersion": "v1", "layer": "game-shop", "shift": 0,
  "reality": { "now": 0, "areas": [...], "resources": [...],
               "operations": [...], "batches": [...], "parts": [...] } }
```

Параметр `?minute=` — срез на любой минуте. **Чтение не двигает партию.**

### `GET /v1/sessions/{id}/trace` — след партии

`apiVersion`, `meta`, `events`, `frames`. Живой замер партии игры: 86 событий,
13 кадров, 32 844 байт. След стенда (12 смен) — 877 событий, 12 кадров,
238 721 байт.

**Партия игры отдаётся прогоном из решений** (раньше на бесконечной партии этот
путь отвечал 500). След партии игры совпадает с `/movement`.

### `GET /v1/sessions/{id}/movement` — след без каталога стенда

То же, что `/trace`, но без `meta`-обвязки стенда.

### `GET /v1/sessions/{id}/film` — фильм (самодостаточный слепок)

`filmVersion`, `apiVersion`, `meta`, `areas`, `resources`, `machineTypes`,
`partTypes`, `prices`, `orders`, `commands`, `events`, `frames`, `outcome`.

Живой замер: **42 861 байт**, 86 событий, 13 кадров. **Сервер после скачивания
не нужен.**

То же файлом:

```bash
cd SIM && npm run film -- --take offer-1 --out film.json
```

`filmVersion` — версия формата слепка, отдельно от `apiVersion`. Незнакомую
отвергать.

### `POST /v1/sessions/{id}/rewind` — переигровка

```json
{ "to": 2200 }
```

Ответ: `shift`, `cutoff`, `kept`, `dropped`, `scenario`, `scenarios`, `office`.

- `kept` / `dropped` — сколько решений осталось / стёрто;
- `scenario` — сохранённый сценарий или `null`, если терять было нечего;
- `office` — кабинет на минуте отката.

**Что стирается:** решения с `at > to` — безвозвратно. Накопители
пересобираются: поток событий сбрасывается, срезы правее удаляются, запись
сбрасывается. Откат до 0 — чистый старт.

Отказы: 409 «Переигрывать нечего: решений ещё нет», 409 «Минута отката 999999 за
горизонтом партии (8640)», 409 «Идёт просмотр записи. Переигровка недоступна».

### `GET /v1/sessions/{id}/scenarios` — сценарии

```json
{ "apiVersion": "v1",
  "scenarios": [ { "id": "sc-1-2200", "name": "до отката, смена 3",
                   "createdAt": "2026-12-06T12:50:31.205Z", "cutoff": 2200,
                   "dropped": 1, "kept": 1, "orders": 2,
                   "outcome": { "balance": 15000, "onTime": 0,
                                "missed": 0, "penalties": 0 } } ] }
```

Сценарий хранит **решения**, а не состояние. Держим 20, свежие сверху, старые
вытесняются.

### `DELETE /v1/sessions/{id}/scenarios/{scenarioId}` — удалить

Ответ: `{ "removed": "sc-1-2200", "scenarios": 0 }`. Нет такого — 404.

### `GET /v1/sessions/{id}/record` — запись партии

Команды с минутой и исход. Пустая партия — 97 байт.

### `POST /v1/sessions/{id}/playback` — открыть запись

После этого новые решения не принимаются (409). Просмотр записи.

### `GET /v1/sessions/{id}/roles` — записи ролей

Слой `roles`. Параметр `?shift=`.

### `POST /v1/sessions/{id}/decisions` — приоритет

Решение о приоритете партии, действует вперёд.

## Поток событий

Подписка на события сессии — WebSocket. История отдаётся с `lastSeq`.

## Формулировки ошибок (дословно)

```
Минута 0 уже прошла: идёт смена 3, а решение относится к смене 0.
Задним числом решение не принимается — откатитесь назад.

Решение кабинета требует минуту.
Минута — целое число от нуля.
Минута за горизонтом сессии.
Переигрывать нечего: решений ещё нет.
Минута отката 999999 за горизонтом партии (8640).
Идёт просмотр записи. Переигровка недоступна.
Идёт просмотр записи. Новое решение не принимается.
Сессия дошла до последней смены горизонта.
Сценария нет.
Номер смены — целое число от нуля.
Внутренняя ошибка сервера.
```

## Замеры

| Что | Время |
|---|---|
| срез цеха `shopAt`, минута 0 | 0.21 мс |
| срез, минута 720 | 1.63 мс |
| срез, минута 8640 (конец горизонта) | 1.43 мс |
| пустая партия | 0.01–0.05 мс |
| полный прогон 12 смен | 0.31 мс |
| год без решений (730 смен) | 0.0 мс |
| год, 803 решения | 1 749–2 277 мс |
| срез на конце года | 74 мс |
| переигровка с начала | 0.3 мс |

**Длина партии бесплатна. Дорожает число решений.** Прогон цеха на 730 смен —
1.2 мс; дорожает пересчёт денег и журнала на каждую команду.

Через HTTP на Windows накладные ~270 мс на запрос — это транспорт, не модель.

## Пример целиком

```bash
# 1. Создать партию с рынком
SID=$(curl -s -X POST http://127.0.0.1:3477/v1/sessions \
  -H 'content-type: application/json' \
  -d '{"seed":42,"level":"clean","overlay":"incoming","endless":true,"market":true}' \
  | python -c 'import json,sys; print(json.load(sys.stdin)["id"])')

# 2. Пустить время. Часы ведёт сервер: 0.2 минуты за секунду, смена — за час.
curl -s -X POST "http://127.0.0.1:3477/v1/sessions/$SID/start" -o /dev/null

# 3. Взять лот и запустить — в текущей минуте, не задним числом.
#    С рыночным лотом `term` не нужен: условия уже в лоте.
#    Без `market` лоты называются `offer-N` и требуют `term`.
MIN=$(curl -s "http://127.0.0.1:3477/v1/sessions/$SID/clock" \
  | python -c 'import json,sys; print(json.load(sys.stdin)["minute"])')
LOT=$(curl -s "http://127.0.0.1:3477/v1/sessions/$SID/office" \
  | python -c 'import json,sys; print(json.load(sys.stdin)["offers"][0]["id"])')
curl -s -X POST "http://127.0.0.1:3477/v1/sessions/$SID/office" \
  -H 'content-type: application/json' \
  -d "{\"type\":\"take\",\"offerId\":\"$LOT\",\"at\":$MIN}"
curl -s -X POST "http://127.0.0.1:3477/v1/sessions/$SID/office" \
  -H 'content-type: application/json' \
  -d "{\"type\":\"launch\",\"orderId\":\"$LOT\",\"at\":$MIN}"

# 4. Дождаться хода времени и забрать фильм
curl -s "http://127.0.0.1:3477/v1/sessions/$SID/clock"

# 5. Остановить время, откатиться на минуту приёма
curl -s -X POST "http://127.0.0.1:3477/v1/sessions/$SID/pause" -o /dev/null
curl -s -X POST "http://127.0.0.1:3477/v1/sessions/$SID/rewind" \
  -H 'content-type: application/json' -d "{\"to\":$MIN}"

# 6. Посмотреть сценарии
curl -s "http://127.0.0.1:3477/v1/sessions/$SID/scenarios"
```

`advance` в живом прогоне не нужен: пока часы идут, он отвечает 409. Он остался
для просмотра записей и для проб, где часы не пускались.
