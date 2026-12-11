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

  // 20 смен простоя: без прогрессии касса не двигается, с ней платятся накладные.
  for (let shift = 0; shift < 20; shift += 1) {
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
