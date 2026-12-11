/**
 * Проверка: приходят ли офферы в режиме рынка после перехода на
 * инкрементальный счёт. Замер, а не чтение кода.
 *
 * Запуск: node --experimental-strip-types test/tools/probe-offers.ts
 */
import { buildApp } from '../../api/server.ts';
import { pathV1 } from '../../api/version.ts';

const app = await buildApp();
const created = await app.inject({
  method: 'POST',
  url: pathV1('/sessions'),
  payload: { seed: 42, level: 'clean', overlay: 'incoming', endless: true, market: true },
});
const id = (created.json() as { id: string }).id;
console.log(`сессия ${id}`);

for (let shift = 0; shift < 6; shift += 1) {
  const res = await app.inject({ method: 'GET', url: pathV1(`/sessions/${id}/office`) });
  const body = res.json() as Record<string, unknown>;
  const offers = body['offers'];
  console.log(
    `смена ${shift}: status ${res.statusCode} | ключи: ${Object.keys(body).join(', ')} | offers: ${Array.isArray(offers) ? offers.length : String(offers)}`,
  );
  const adv = await app.inject({ method: 'POST', url: pathV1(`/sessions/${id}/advance`) });
  if (adv.statusCode !== 200) console.log(`  advance: ${adv.statusCode} ${adv.body.slice(0, 120)}`);
}
await app.close();
