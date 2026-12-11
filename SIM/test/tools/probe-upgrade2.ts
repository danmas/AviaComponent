/**
 * Два вопроса замером:
 * 1. применяется ли openingBalance из CreateSessionInput;
 * 2. почему upgrade-office отдаёт 409.
 *
 * Запуск: node --experimental-strip-types test/tools/probe-upgrade2.ts
 */
import { buildApp } from '../../api/server.ts';
import { pathV1 } from '../../api/version.ts';

const app = await buildApp();

interface Office {
  readonly minute: number;
  readonly officeLevel: number;
  readonly overheadOn: boolean;
  readonly money: { readonly balance: number };
  readonly officeUpgradePrice?: number | null;
  readonly officeUpgradeBlocked?: string | null;
}
interface SessionCreated {
  readonly id: string;
  readonly finance?: { readonly summary?: { readonly opening?: number } };
}

// 1. openingBalance
for (const opening of [45000, 500000, 120000]) {
  const res = await app.inject({
    method: 'POST',
    url: pathV1('/sessions'),
    payload: { seed: 42, level: 'clean', overlay: 'incoming', endless: true, market: true, openingBalance: opening },
  });
  const body = res.json() as SessionCreated & { opening?: number };
  const view = (await app.inject({ method: 'GET', url: pathV1(`/sessions/${body.id}/office`) })).json() as Office;
  console.log(`openingBalance запрошен ${opening} → касса кабинета ${view.money.balance} | в ответе opening=${body.opening ?? 'нет'}`);
}

// 2. upgrade-office 409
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
    openingBalance: 500000,
  },
});
const id = (created.json() as SessionCreated).id;
const office = async (): Promise<Office> =>
  (await app.inject({ method: 'GET', url: pathV1(`/sessions/${id}/office`) })).json() as Office;
const before = await office();
console.log(`\nпрогрессия: кабинет ур.${before.officeLevel} | касса ${before.money.balance} | цена ${before.officeUpgradePrice}`);
console.log(`причина блока апгрейда: ${before.officeUpgradeBlocked ?? 'нет поля'}`);

const res = await app.inject({
  method: 'POST',
  url: pathV1(`/sessions/${id}/office`),
  payload: { type: 'upgrade-office', at: before.minute },
});
console.log(`POST upgrade-office → ${res.statusCode}: ${res.body.slice(0, 300)}`);

// То же на пустой партии без progressionMode
const plain = await app.inject({
  method: 'POST',
  url: pathV1('/sessions'),
  payload: { seed: 42, level: 'clean', overlay: 'incoming', endless: true, market: true, openingBalance: 500000 },
});
const pid = (plain.json() as SessionCreated).id;
const pv = (await app.inject({ method: 'GET', url: pathV1(`/sessions/${pid}/office`) })).json() as Office;
const pres = await app.inject({
  method: 'POST',
  url: pathV1(`/sessions/${pid}/office`),
  payload: { type: 'upgrade-office', at: pv.minute },
});
console.log(`без прогрессии: POST upgrade-office → ${pres.statusCode}: ${pres.body.slice(0, 200)}`);

await app.close();
