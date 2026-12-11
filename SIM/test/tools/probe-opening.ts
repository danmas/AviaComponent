/**
 * Прямая проверка: доходит ли opening до openGame.
 *
 * Запуск: node --experimental-strip-types test/tools/probe-opening.ts
 */
import { openGame } from '../../run/game.ts';

for (const opening of [45000, 500000, 120000]) {
  const state = openGame({ seed: 42, opening });
  console.log(`openGame({ opening: ${opening} }) → balance ${state.account.balance}, opening ${state.account.opening}`);
}

// Через сервер: что видит кабинет
import { buildApp } from '../../api/server.ts';
import { pathV1 } from '../../api/version.ts';
const app = await buildApp();
const res = await app.inject({
  method: 'POST',
  url: pathV1('/sessions'),
  payload: { seed: 42, level: 'clean', overlay: 'incoming', endless: true, market: true, openingBalance: 500000 },
});
const body = res.json() as Record<string, unknown>;
console.log('\nсервер, openingBalance 500000:');
console.log(`  status ${res.statusCode}`);
console.log(`  поля ответа: ${Object.keys(body).slice(0, 20).join(', ')}`);
const id = body.id as string;
for (const url of [`/sessions/${id}/office`, `/sessions/${id}`]) {
  const r = await app.inject({ method: 'GET', url: pathV1(url) });
  const txt = r.body;
  const m = txt.match(/"balance":(\d+)/);
  console.log(`  GET ${url} → ${r.statusCode}, balance=${m?.[1] ?? 'нет'}`);
}
await app.close();
