/**
 * Замер замедления: сколько стоит смена в зависимости от того, сколько
 * команд уже записано в историю. Игра на 100 смен идёт часами — нужно
 * понять закон роста, а не ждать.
 *
 * Запуск: node --experimental-strip-types test/tools/probe-slowdown.ts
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
  readonly money: { readonly balance: number };
  readonly offers: readonly Offer[];
}

const office = async (): Promise<Office> =>
  (await app.inject({ method: 'GET', url: pathV1(`/sessions/${id}/office`) })).json() as Office;
const act = async (body: Record<string, unknown>): Promise<number> => {
  const res = await app.inject({ method: 'POST', url: pathV1(`/sessions/${id}/office`), payload: body });
  return res.statusCode;
};

let commands = 0;
const rows: string[] = [];
for (let shift = 0; shift < 100; shift += 1) {
  const started = Date.now();
  const view = await office();
  const tOffice = Date.now() - started;

  let launched = 0;
  for (const offer of view.offers ?? []) {
    if (launched >= 2) break;
    if (offer.blockedArea !== null || offer.material > view.money.balance) continue;
    const term = [...offer.terms].filter((t) => !t.risky).sort((a, b) => b.profit - a.profit)[0];
    if (term === undefined) continue;
    if ((await act({ type: 'take', offerId: offer.id, term: term.kind, at: view.minute })) !== 200) continue;
    commands += 1;
    if ((await act({ type: 'launch', orderId: offer.id, at: view.minute })) === 200) {
      commands += 1;
      launched += 1;
    }
  }

  const tAdvance = Date.now();
  await app.inject({ method: 'POST', url: pathV1(`/sessions/${id}/advance`) });
  const dAdvance = Date.now() - tAdvance;

  const total = Date.now() - started;
  if ((shift + 1) % 5 === 0) {
    rows.push(`смена ${String(shift + 1).padStart(2)}: office ${String(tOffice).padStart(4)} мс | advance ${String(dAdvance).padStart(4)} мс | смена ${String(total).padStart(5)} мс | команд ${commands}`);
    console.log(rows[rows.length - 1]);
  }
}
await app.close();
