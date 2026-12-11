/**
 * Замер: жива ли партия с прогрессией после подъёма стартового капитала.
 * Ведём решениями 100 смен и смотрим кассу, приход, расход, долг.
 *
 * Запуск: node --experimental-strip-types test/tools/probe-progression-long.ts
 */
import { buildApp } from '../../api/server.ts';
import { pathV1 } from '../../api/version.ts';

const app = await buildApp();

interface Offer {
  readonly id: string;
  readonly material: number;
  readonly blockedArea: string | null;
  readonly terms: readonly { readonly kind: string; readonly profit: number; readonly risky: boolean }[];
}
interface Office {
  readonly minute: number;
  readonly officeLevel: number;
  readonly overheadOn: boolean;
  readonly overheadDebt: number;
  readonly money: { readonly balance: number; readonly income: number; readonly expense: number };
  readonly offers?: readonly Offer[];
  readonly areas: readonly { readonly areaId: string; readonly areaName: string; readonly level: number }[];
}

const SHIFTS = 100;
const created = await app.inject({
  method: 'POST',
  url: pathV1('/sessions'),
  payload: {
    seed: 42,
    level: 'clean',
    overlay: 'incoming',
    endless: true,
    market: true,
    progressionMode: true,
  },
});
const id = (created.json() as { id: string }).id;
const office = async (): Promise<Office> =>
  (await app.inject({ method: 'GET', url: pathV1(`/sessions/${id}/office`) })).json() as Office;
const act = async (body: Record<string, unknown>): Promise<number> => {
  const res = await app.inject({ method: 'POST', url: pathV1(`/sessions/${id}/office`), payload: body });
  return res.statusCode;
};

console.log(`сессия ${id}, progressionMode: true, ${SHIFTS} смен`);
let taken = 0;
let launched = 0;

for (let shift = 0; shift < SHIFTS; shift += 1) {
  const view = await office();
  let done = 0;
  for (const offer of view.offers ?? []) {
    if (done >= 2) break;
    if (offer.blockedArea !== null || offer.material > view.money.balance) continue;
    const term = [...offer.terms].filter((t) => !t.risky && t.profit > 0).sort((a, b) => b.profit - a.profit)[0];
    if (term === undefined) continue;
    if ((await act({ type: 'take', offerId: offer.id, term: term.kind, at: view.minute })) !== 200) continue;
    taken += 1;
    if ((await act({ type: 'launch', orderId: offer.id, at: view.minute })) === 200) {
      launched += 1;
      done += 1;
    }
  }
  await app.inject({ method: 'POST', url: pathV1(`/sessions/${id}/advance`) });

  if ((shift + 1) % 10 === 0) {
    const now = await office();
    console.log(
      `смена ${String(shift + 1).padStart(3)}: касса ${String(now.money.balance).padStart(7)}` +
        ` | приход ${String(now.money.income).padStart(7)} | расход ${String(now.money.expense).padStart(7)}` +
        ` | долг ${String(now.overheadDebt).padStart(5)} | кабинет ур.${now.officeLevel}` +
        ` | взято ${taken}, запущено ${launched}`,
    );
  }
}

const fin = await office();
console.log('\n=== ИТОГ ===');
console.log(`смена ${SHIFTS}: касса ${fin.money.balance} ₽ | приход ${fin.money.income} | расход ${fin.money.expense}`);
console.log(`долг накладных ${fin.overheadDebt} | overheadOn ${fin.overheadOn} | кабинет ур.${fin.officeLevel}`);
console.log(`взято ${taken}, запущено ${launched}`);
console.log(`участки: ${fin.areas.map((a) => `${a.areaName}=${a.level}`).join(', ')}`);
console.log(`ЖИВА: ${fin.money.balance > 0}`);
await app.close();
