/**
 * Замер: почему игрок перестаёт брать заказы после 15-й смены.
 * Смотрим кассу, офферы и причины отказа.
 *
 * Запуск: node --experimental-strip-types test/tools/probe-stall.ts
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
  readonly shift: number;
  readonly money: { readonly balance: number; readonly income: number; readonly expense: number };
  readonly offers?: readonly Offer[];
  readonly orders?: readonly { readonly phase: string }[];
}

const office = async (): Promise<Office> =>
  (await app.inject({ method: 'GET', url: pathV1(`/sessions/${id}/office`) })).json() as Office;

let commands = 0;
for (let shift = 0; shift < 22; shift += 1) {
  const view = await office();
  const offers = view.offers ?? [];
  let attempts = 0;
  let launched = 0;
  for (const offer of offers) {
    if (launched >= 2) break;
    if (offer.blockedArea !== null) {
      attempts += 1;
      continue;
    }
    const term = [...offer.terms].filter((t) => !t.risky).sort((a, b) => b.profit - a.profit)[0];
    if (term === undefined) continue;
    if (offer.material > view.money.balance) {
      attempts += 1;
      continue;
    }
    const take = await app.inject({
      method: 'POST',
      url: pathV1(`/sessions/${id}/office`),
      payload: { type: 'take', offerId: offer.id, term: term.kind, at: view.minute },
    });
    if (take.statusCode !== 200) {
      console.log(`  смена ${shift}: take ${offer.id} → ${take.statusCode} ${take.body.slice(0, 90)}`);
      attempts += 1;
      continue;
    }
    commands += 1;
    const launch = await app.inject({
      method: 'POST',
      url: pathV1(`/sessions/${id}/office`),
      payload: { type: 'launch', orderId: offer.id, at: view.minute },
    });
    if (launch.statusCode === 200) {
      commands += 1;
      launched += 1;
    } else {
      console.log(`  смена ${shift}: launch ${offer.id} → ${launch.statusCode} ${launch.body.slice(0, 90)}`);
    }
  }
  const phases: Record<string, number> = {};
  for (const order of view.orders ?? []) phases[order.phase] = (phases[order.phase] ?? 0) + 1;
  console.log(
    `смена ${String(shift).padStart(2)}: касса ${String(view.money.balance).padStart(7)} | офферов ${offers.length}` +
      ` | запущено ${launched} | отказов ${attempts} | заказы: ${JSON.stringify(phases)}`,
  );
  await app.inject({ method: 'POST', url: pathV1(`/sessions/${id}/advance`) });
}
await app.close();
