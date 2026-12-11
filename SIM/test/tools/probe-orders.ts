import { buildApp } from '../../api/server.ts';
import { pathV1 } from '../../api/version.ts';

const app = await buildApp();
const created = await app.inject({
  method: 'POST',
  url: pathV1('/sessions'),
  payload: { seed: 42, level: 'clean', overlay: 'incoming', endless: true, market: true, progressionMode: true },
});
const id = (created.json() as { id: string }).id;
const office = await app.inject({ method: 'GET', url: pathV1(`/sessions/${id}/office`) });
const body = office.json() as { 
  offers: { id: string; material: number; terms: { kind: string; shifts: number; profit: number }[] }[];
  money: { balance: number };
};
console.log('Balance:', body.money?.balance);
console.log('Offers:', body.offers?.length);
for (const o of (body.offers ?? []).slice(0, 10)) {
  console.log(`  ${o.id}: material=${o.material}, terms=${o.terms.map(t => t.kind+':'+t.shifts+'ш/'+t.profit+'₽').join(', ')}`);
}
await app.close();
