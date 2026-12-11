/**
 * Проверка графиков на фильме С апгрейдами: маркеры, полосы уровней, причины.
 * Длинная партия ботом не берёт апгрейды, поэтому покупаем их принудительно
 * и собираем фильм, где level действительно меняется.
 *
 * Запуск: node --experimental-strip-types test/tools/probe-film-upgrades.ts
 */
import fs from 'node:fs';
import path from 'node:path';

import { buildApp } from '../../api/server.ts';
import { pathV1 } from '../../api/version.ts';

const app = await buildApp();

interface Office {
  readonly minute: number;
  readonly officeLevel: number;
  readonly overheadOn: boolean;
  readonly money: { readonly balance: number };
  readonly officeUpgradePrice?: number | null;
  readonly areas: readonly {
    readonly areaId: string;
    readonly areaName: string;
    readonly level: number;
    readonly upgradePrice?: number | null;
    readonly upgradeCost?: number | null;
  }[];
  readonly offers?: readonly {
    readonly id: string;
    readonly material: number;
    readonly blockedArea: string | null;
    readonly terms: readonly { readonly kind: string; readonly profit: number; readonly risky: boolean }[];
  }[];
}

const SHIFTS = 24;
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
    openingBalance: 400000,
  },
});
const id = (created.json() as { id: string }).id;
const office = async (): Promise<Office> =>
  (await app.inject({ method: 'GET', url: pathV1(`/sessions/${id}/office`) })).json() as Office;
const act = async (body: Record<string, unknown>): Promise<number> => {
  const res = await app.inject({ method: 'POST', url: pathV1(`/sessions/${id}/office`), payload: body });
  return res.statusCode;
};

let upgrades = 0;
for (let shift = 0; shift < SHIFTS; shift += 1) {
  const view = await office();

  // Заказы, чтобы в ленте были и оплаты, и материал.
  let done = 0;
  for (const offer of view.offers ?? []) {
    if (done >= 2) break;
    if (offer.blockedArea !== null || offer.material > view.money.balance) continue;
    const term = [...offer.terms].filter((t) => !t.risky && t.profit > 0).sort((a, b) => b.profit - a.profit)[0];
    if (term === undefined) continue;
    if ((await act({ type: 'take', offerId: offer.id, term: term.kind, at: view.minute })) !== 200) continue;
    if ((await act({ type: 'launch', orderId: offer.id, at: view.minute })) === 200) done += 1;
  }

  // Апгрейды: сначала участки до 2-го уровня, потом кабинет.
  for (const area of view.areas) {
    if (area.level >= 2) continue;
    const price = area.upgradePrice ?? area.upgradeCost ?? null;
    if (price === null || price > view.money.balance) continue;
    if ((await act({ type: 'upgrade-area', areaId: area.areaId, at: view.minute })) === 200) upgrades += 1;
  }
  const afterAreas = await office();
  if (afterAreas.areas.every((a) => a.level >= 2) && afterAreas.officeLevel < 2) {
    const price = afterAreas.officeUpgradePrice ?? null;
    if (price !== null && price <= afterAreas.money.balance) {
      if ((await act({ type: 'upgrade-office', at: afterAreas.minute })) === 200) upgrades += 1;
    }
  }

  await app.inject({ method: 'POST', url: pathV1(`/sessions/${id}/advance`) });
}

const fin = await office();
const filmRes = await app.inject({ method: 'GET', url: pathV1(`/sessions/${id}/film`) });
if (filmRes.statusCode !== 200) {
  console.log(`film ${filmRes.statusCode}: ${filmRes.body.slice(0, 200)}`);
  await app.close();
  process.exit(1);
}
const film = filmRes.json() as {
  finance: { ledger: { at: number; amount: number; reason: string; ref?: string }[] };
  frames?: unknown[];
  filmVersion?: number;
};
const ledger = film.finance.ledger;

const byReason: Record<string, number> = {};
for (const line of ledger) {
  byReason[line.reason] = (byReason[line.reason] ?? 0) + Math.abs(line.amount);
}

// Маркеры апгрейдов и полосы уровней считаются так же, как в FinanceView.
const upgradeLines = ledger.filter((l) => l.reason === 'upgrade');
let level = 1;
const levelSteps: { at: number; level: number }[] = [];
for (const line of ledger) {
  if (line.reason === 'upgrade') {
    level += 1;
    levelSteps.push({ at: line.at, level });
  }
}

console.log('=== ФИЛЬМ С АПГРЕЙДАМИ ===');
console.log(`смен ${SHIFTS}, апгрейдов совершенно ${upgrades}, касса ${fin.money.balance} ₽`);
console.log(`кабинет ур.${fin.officeLevel} | участки: ${fin.areas.map((a) => `${a.areaName}=${a.level}`).join(', ')}`);
console.log(`лента: ${ledger.length} записей`);
console.log(`по причинам: ${JSON.stringify(byReason)}`);
console.log(`\nмаркеры апгрейдов (записи reason=upgrade): ${upgradeLines.length}`);
console.log(`ступени уровня кабинета: ${levelSteps.map((s) => `мин ${s.at} → ур.${s.level}`).join(', ') || 'НЕТ'}`);
console.log(`уровней полос фона: ${new Set(levelSteps.map((s) => s.level)).size + 1} (1 + апгрейды)`);

const out = path.resolve('test/fixtures/long-game-upgrades/film.json');
fs.mkdirSync(path.dirname(out), { recursive: true });
fs.writeFileSync(out, JSON.stringify(film));
console.log(`\nсохранён: ${out}`);
console.log(`ПРОВЕРКА: маркеры ${upgradeLines.length > 0 ? 'есть (ок)' : 'НЕТ (провал)'}, полосы уровней ${levelSteps.length > 0 ? 'разные (ок)' : 'одного цвета'}`);
await app.close();
