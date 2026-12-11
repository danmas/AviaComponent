/**
 * Замер стоимости смены: сколько занимает advance и чтение офиса на разных
 * сменах. Нужен, чтобы понять, почему партия на 100 смен не уложилась в 10 мин.
 *
 * Запуск: node --experimental-strip-types test/tools/probe-cost.ts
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

let last = Date.now();
for (let shift = 0; shift < 100; shift += 1) {
  const tAdvance = Date.now();
  await app.inject({ method: 'POST', url: pathV1(`/sessions/${id}/advance`) });
  const dAdvance = Date.now() - tAdvance;
  const tOffice = Date.now();
  await app.inject({ method: 'GET', url: pathV1(`/sessions/${id}/office`) });
  const dOffice = Date.now() - tOffice;
  if ((shift + 1) % 5 === 0) {
    console.log(`смена ${shift + 1}: advance ${dAdvance} мс | office ${dOffice} мс | круг ${Date.now() - last} мс`);
    last = Date.now();
  }
}
await app.close();
