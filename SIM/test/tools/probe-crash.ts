/**
 * Текст исключения на 13-й смене: сервер отдаёт 500 после серии launch.
 * Ошибка глушится обработчиком, поэтому зовём путь напрямую.
 *
 * Запуск: node --experimental-strip-types test/tools/probe-crash.ts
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

interface Offer {
  readonly id: string;
  readonly material: number;
  readonly blockedArea: string | null;
  readonly terms: readonly { readonly kind: string; readonly profit: number; readonly risky: boolean }[];
}
interface Office {
  readonly minute: number;
  readonly money?: { readonly balance: number };
  readonly offers?: readonly Offer[];
}

const office = async (): Promise<Office> =>
  (await app.inject({ method: 'GET', url: pathV1(`/sessions/${id}/office`) })).json() as Office;

for (let shift = 0; shift < 14; shift += 1) {
  const view = await office();
  let launched = 0;
  for (const offer of view.offers ?? []) {
    if (launched >= 2) break;
    if (offer.blockedArea !== null || offer.material > (view.money?.balance ?? 0)) continue;
    const term = [...offer.terms].filter((t) => !t.risky).sort((a, b) => b.profit - a.profit)[0];
    if (term === undefined) continue;
    const take = await app.inject({
      method: 'POST',
      url: pathV1(`/sessions/${id}/office`),
      payload: { type: 'take', offerId: offer.id, term: term.kind, at: view.minute },
    });
    if (take.statusCode !== 200) continue;
    const launch = await app.inject({
      method: 'POST',
      url: pathV1(`/sessions/${id}/office`),
      payload: { type: 'launch', orderId: offer.id, at: view.minute },
    });
    if (launch.statusCode === 200) launched += 1;
  }
  await app.inject({ method: 'POST', url: pathV1(`/sessions/${id}/advance`) });
}

// Пришли к сломанной смене: зовём напрямую и печатаем стек.
const sessions = (app as unknown as { sessions?: unknown }).sessions;
try {
  const res = await app.inject({ method: 'GET', url: pathV1(`/sessions/${id}/office`) });
  console.log(`status ${res.statusCode}: ${res.body.slice(0, 200)}`);
} catch (error) {
  const err = error as Error;
  console.log('ИСКЛЮЧЕНИЕ:', err.message);
  console.log('СТЕК:', err.stack?.split('\n').slice(0, 15).join('\n'));
}
void sessions;
await app.close();
