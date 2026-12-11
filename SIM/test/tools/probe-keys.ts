/**
 * Сырой ответ /office на сменах 12-14: какие ключи приходят.
 * Проверка регрессии инкрементального счёта — на части смен ответ усечён.
 *
 * Запуск: node --experimental-strip-types test/tools/probe-keys.ts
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

for (let shift = 0; shift < 16; shift += 1) {
  const res = await app.inject({ method: 'GET', url: pathV1(`/sessions/${id}/office`) });
  const body = res.json() as Record<string, unknown>;
  const keys = Object.keys(body);
  if (shift >= 11) {
    console.log(`смена ${shift}: status ${res.statusCode} | ключей ${keys.length}: ${keys.join(', ')}`);
    if (!keys.includes('money')) {
      console.log(`  СЫРОЙ ОТВЕТ: ${res.body.slice(0, 400)}`);
    }
  }
  await app.inject({ method: 'POST', url: pathV1(`/sessions/${id}/advance`) });
}
await app.close();
