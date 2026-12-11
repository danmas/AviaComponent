/**
 * Тот же прогон, что probe-stall, но с сырым ответом на сменах 12-16.
 * Ищем: после каких команд /office теряет поля.
 *
 * Запуск: node --experimental-strip-types test/tools/probe-keys2.ts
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

for (let shift = 0; shift < 20; shift += 1) {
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
  const res = await app.inject({ method: 'GET', url: pathV1(`/sessions/${id}/office`) });
  const keys = Object.keys(res.json() as Record<string, unknown>);
  if (shift >= 10) {
    console.log(`смена ${shift}: запущено ${launched} | ключей ${keys.length}${keys.includes('money') ? '' : ' ← БЕЗ money'}`);
    if (!keys.includes('money')) console.log(`  СЫРОЙ: ${res.body.slice(0, 500)}`);
  }
  await app.inject({ method: 'POST', url: pathV1(`/sessions/${id}/advance`) });
}
await app.close();
