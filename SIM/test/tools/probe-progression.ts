/**
 * Замер: как включается прогрессия и что она меняет.
 * Две партии рядом — без флага и с флагом.
 *
 * Запуск: node --experimental-strip-types test/tools/probe-progression.ts
 */
import { buildApp } from '../../api/server.ts';
import { pathV1 } from '../../api/version.ts';

const app = await buildApp();

interface Office {
  readonly minute: number;
  readonly officeLevel: number;
  readonly overheadOn: boolean;
  readonly overheadDebt: number;
  readonly money: { readonly balance: number; readonly income: number; readonly expense: number };
  readonly areas: readonly { readonly areaId: string; readonly areaName: string; readonly level: number }[];
}

async function play(label: string, progressionMode: boolean): Promise<void> {
  const created = await app.inject({
    method: 'POST',
    url: pathV1('/sessions'),
    payload: {
      seed: 42,
      level: 'clean',
      overlay: 'incoming',
      endless: true,
      market: true,
      ...(progressionMode ? { progressionMode: true } : {}),
    },
  });
  const id = (created.json() as { id: string }).id;
  const office = async (): Promise<Office> =>
    (await app.inject({ method: 'GET', url: pathV1(`/sessions/${id}/office`) })).json() as Office;

  const first = await office();
  console.log(
    `\n=== ${label} ===\n` +
      `overheadOn: ${first.overheadOn} | кабинет ур.${first.officeLevel} | касса ${first.money.balance}` +
      ` | участки: ${first.areas.map((a) => `${a.areaName}=${a.level}`).join(', ')}`,
  );

  // 30 смен с решениями: берём дешёвые заказы и запускаем.
  for (let shift = 0; shift < 30; shift += 1) {
    const view = await office();
    const offers = (view as { offers?: { id: string; material: number; blockedArea: string | null; terms: { kind: string; profit: number; risky: boolean }[] }[] }).offers ?? [];
    let taken = 0;
    for (const offer of offers) {
      if (taken >= 2) break;
      if (offer.blockedArea !== null || offer.material > view.money.balance) continue;
      const term = [...offer.terms].filter(t => !t.risky).sort((a, b) => b.profit - a.profit)[0];
      if (!term) continue;
      const take = await app.inject({ method: 'POST', url: pathV1(`/sessions/${id}/office`), payload: { type: 'take', offerId: offer.id, term: term.kind, at: view.minute } });
      if (take.statusCode !== 200) continue;
      await app.inject({ method: 'POST', url: pathV1(`/sessions/${id}/office`), payload: { type: 'launch', orderId: offer.id, at: view.minute } });
      taken += 1;
    }
    await app.inject({ method: 'POST', url: pathV1(`/sessions/${id}/advance`) });
  }
  const after = await office();
  console.log(
    `после 20 смен: касса ${after.money.balance} | приход ${after.money.income} | расход ${after.money.expense}` +
      ` | долг накладных ${after.overheadDebt} | overheadOn ${after.overheadOn}`,
  );
}

await play('БЕЗ progressionMode', false);
await play('С progressionMode', true);
await app.close();
