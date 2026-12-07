/**
 * Генератор примера игрового фильма для `docs/TZ_for_extern_ai/FILM-EXAMPLE.json`.
 *
 * Берёт готовый ответ `GET /v1/sessions/:id/film` бесконечной партии и кладёт
 * его в документацию как есть. Ничего не пересобирается руками: пример не может
 * разойтись с реализацией ни формой, ни полями, ни метриками кадров.
 *
 * Лежит в `test/tools/`: граница мира запрещает модулям «other» импортировать
 * сервер, а тестам — разрешает. Генератор поднимает сервер, значит он тестовый
 * инструмент.
 *
 * Запуск: node --experimental-strip-types test/tools/make-film-example.ts
 */
import fs from 'node:fs';
import { buildApp } from '../../api/server.ts';

const OUT = new URL('../../../docs/TZ_for_extern_ai/FILM-EXAMPLE.json', import.meta.url);

const app = await buildApp();
const created = await app.inject({
  method: 'POST',
  url: '/v1/sessions',
  payload: { seed: 42, level: 'clean', overlay: 'incoming', endless: true },
});
const id = (created.json() as { id: string }).id;

// Смена 0 → 1: заказ приходит и берётся на первой же минуте партии.
await app.inject({ method: 'POST', url: `/v1/sessions/${id}/advance` });
const taken = await app.inject({
  method: 'POST',
  url: `/v1/sessions/${id}/office`,
  payload: { type: 'take', offerId: 'offer-1', term: 'mid', at: 720 },
});
if (taken.statusCode !== 200) {
  throw new Error(`взятие заказа не прошло: ${taken.statusCode} ${taken.body}`);
}
const launched = await app.inject({
  method: 'POST',
  url: `/v1/sessions/${id}/office`,
  payload: { type: 'launch', orderId: 'offer-1', at: 720 },
});
if (launched.statusCode !== 200) {
  throw new Error(`запуск заказа не прошёл: ${launched.statusCode} ${launched.body}`);
}

// Доходим до конца горизонта: партия проходит цех целиком, кадры копятся.
await app.inject({ method: 'POST', url: `/v1/sessions/${id}/advance` });

const response = await app.inject({ method: 'GET', url: `/v1/sessions/${id}/film` });
if (response.statusCode !== 200) {
  throw new Error(`фильм не отдался: ${response.statusCode} ${response.body}`);
}
const film = response.json() as any;

// Пример обязан быть годным по кадрам: сдвиг нумерации и дубль границы уже
// стоили одному внешнему клиенту отключения кадров. Проверяем здесь, а не
// глазами читателя документации.
const ats = new Set<number>();
const shifts = new Set<number>();
for (const frame of film.frames ?? []) {
  if (ats.has(frame.at)) {
    throw new Error(`кадр с at=${frame.at} повторяется`);
  }
  if (shifts.has(frame.shift)) {
    throw new Error(`кадр со сменой ${frame.shift} повторяется`);
  }
  if (frame.at !== frame.shift * 720) {
    throw new Error(`кадр ${frame.shift}: at=${frame.at}, ожидалось ${frame.shift * 720}`);
  }
  ats.add(frame.at);
  shifts.add(frame.shift);
}

fs.writeFileSync(new URL(OUT, import.meta.url), `${JSON.stringify(film, null, 2)}\n`, 'utf8');

const bytes = Buffer.byteLength(JSON.stringify(film));
console.log(`кадров: ${film.frames?.length ?? 0}`);
console.log(`событий: ${film.events?.length ?? 0}`);
console.log(`байт: ${bytes}`);
console.log(`записан: ${OUT}`);

await app.close();
