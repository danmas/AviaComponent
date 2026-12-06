/**
 * Сборка живого примера следа для внешнего разработчика.
 *
 * Пример — след СТЕНДА (не партии игры): сессия без `endless`, 12 смен,
 * `clean`/`incoming`, seed 42, одно решение о приёме на смене 4. Ровно так его
 * строит тест `trace.test.ts` — поэтому пример и ответ API совпадают по полям.
 *
 * Смен именно 12: пробовал урезать до трёх ради веса (110 КБ вместо 239), но
 * тогда другой становится картина прогона — приоритет на смене 1 меняет порядок
 * операций, и тест совпадения с примером падает. Вес не главное; совпадение с
 * живым ответом главное.
 *
 * Запуск: node --experimental-strip-types api/trace-example.ts
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { buildApp } from './server.ts';
import { pathV1 } from './version.ts';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const out = path.resolve(root, '..', 'docs', 'TZ_for_extern_ai', 'TRACE-EXAMPLE.json');

const app = await buildApp();
try {
  const created = await app.inject({
    method: 'POST',
    url: pathV1('/sessions'),
    payload: { seed: 42, level: 'clean', overlay: 'incoming' },
  });
  const id = (created.json() as { id: string }).id;

  // Ровно то же, что делает тест `trace.test.ts`: 12 смен, приём `order-5` на
  // смене 4. Отступать нельзя — пример обязан совпадать с ответом API по полям
  // и по поведению, иначе тест «шапка, порядок и набор полей» падает.
  for (;;) {
    const view = (await app.inject({ method: 'GET', url: pathV1(`/sessions/${id}`) })).json() as {
      currentShift: number;
      horizonShifts: number;
    };
    if (view.currentShift === 4) {
      const posted = await app.inject({
        method: 'POST',
        url: pathV1(`/sessions/${id}/decisions`),
        payload: { type: 'accept-order', orderId: 'order-5' },
      });
      if (posted.statusCode >= 400) {
        process.stderr.write(`решение не принято: ${posted.statusCode} ${posted.body}\n`);
      }
    }
    if (view.currentShift >= view.horizonShifts - 1) {
      break;
    }
    await app.inject({ method: 'POST', url: pathV1(`/sessions/${id}/advance`) });
  }

  const response = await app.inject({ method: 'GET', url: pathV1(`/sessions/${id}/trace`) });
  if (response.statusCode !== 200) {
    throw new Error(`След не отдался: ${response.statusCode} ${response.body}`);
  }
  const trace = response.json() as { events: readonly unknown[]; frames: readonly unknown[] };
  fs.writeFileSync(out, JSON.stringify(trace, null, 1), 'utf8');
  console.log(`TRACE-EXAMPLE.json записан: ${fs.statSync(out).size} байт, событий ${trace.events.length}, кадров ${trace.frames.length}`);
} finally {
  await app.close();
}
