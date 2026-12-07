# FactSymUILocal — цифровой двойник производства

Интерфейс к симулятору предприятия (репозиторий `danmas/AviaComponent`, каталог `SIM`).
React 19 + TypeScript + Vite + Tailwind.

## Запуск

```bash
npm install
npm run dev      # http://localhost:3477 — только интерфейс, данные из встроенных примеров
npm run build    # сборка в dist/
```

Ноутбук без сервера: интерфейс поднимается на встроенных примерах
(`public/assets/aistudio/FILM-EXAMPLE.json`, `TRACE-EXAMPLE.json`).

## Живой режим

Сборка кладётся в `SIM/ui/dist` репозитория `AviaComponent` и открывается с того же
адреса, что и API — **порт 3477**. Клиент обращается к относительному `./v1`, поэтому
CORS не нужен (Вариант A из `INTEGRATION.md`).

```bash
cd C:/ERV/SMK/AviaComponent/SIM
rm -rf ui/dist && cp -r ../../FactSymUILocal/dist ui/dist
npm run api:dist        # 127.0.0.1:3477 — API + экран
```

В кабинете директора: «Стыковка /v1» → `POST /v1/sessions` → дальше все решения идут
на живую сессию.

Важно: `at` решения берётся из `office.minute` ответа API, а не считается как
`shift * 720`. Внутри смены они расходятся — решение уйдёт в прошлое и будет отклонено.

## Документы контракта

`public/assets/aistudio/` — те же документы, что в `AviaComponent/docs/TZ_for_extern_ai/`:
`TZ.md`, `API.md`, `GAME.md`, `FILM.md`, `INTEGRATION.md`, `PROMPT.md`, `RESPONSE-UI.md`.
