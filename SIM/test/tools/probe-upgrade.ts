/**
 * Замер: работают ли апгрейды на практике (задачи 4.3, 6.2).
 * Копим кассу и покупаем уровень кабинета и участка, смотрим что меняется.
 *
 * Запуск: node --experimental-strip-types test/tools/probe-upgrade.ts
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
  readonly officeUpgradePrice?: number | null;
  readonly areas: readonly {
    readonly areaId: string;
    readonly areaName: string;
    readonly level: number;
    readonly upgradeCost?: number | null;
    readonly upgradePrice?: number | null;
  }[];
}

// Большой капитал: цель замера — сам апгрейд, а не накопление.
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
const id = (created.json() as { id: string }).id;
const office = async (): Promise<Office> =>
  (await app.inject({ method: 'GET', url: pathV1(`/sessions/${id}/office`) })).json() as Office;
const act = async (body: Record<string, unknown>): Promise<number> => {
  const res = await app.inject({ method: 'POST', url: pathV1(`/sessions/${id}/office`), payload: body });
  return res.statusCode;
};

const before = await office();
console.log('=== ДО АПГРЕЙДОВ ===');
console.log(`кабинет ур.${before.officeLevel} | цена следующего ${before.officeUpgradePrice ?? 'нет'}`);
console.log(`касса ${before.money.balance}`);
console.log(`участки: ${before.areas.map((a) => `${a.areaName}=${a.level} (${a.upgradeCost ?? a.upgradePrice ?? '—'})`).join(', ')}`);

const price = before.officeUpgradePrice ?? 0;
const code = await act({ type: 'upgrade-office', at: before.minute });
const afterOffice = await office();
console.log('\n=== АПГРЕЙД КАБИНЕТА ===');
console.log(`команда upgrade-office → ${code} | цена ${price}`);
console.log(`кабинет ${before.officeLevel} -> ${afterOffice.officeLevel} | касса ${before.money.balance} -> ${afterOffice.money.balance}`);
console.log(`долг накладных ${afterOffice.overheadDebt}`);

// Апгрейд участка
const area = afterOffice.areas.find((a) => (a.upgradeCost ?? a.upgradePrice ?? null) !== null);
if (area !== undefined) {
  const areaPrice = area.upgradeCost ?? area.upgradePrice ?? 0;
  const code2 = await act({ type: 'upgrade-area', areaId: area.areaId, at: afterOffice.minute });
  const afterArea = await office();
  const now = afterArea.areas.find((a) => a.areaId === area.areaId);
  console.log('\n=== АПГРЕЙД УЧАСТКА ===');
  console.log(`участок ${area.areaName} цена ${areaPrice} | команда → ${code2}`);
  console.log(`уровень ${area.level} -> ${now?.level} | касса ${afterOffice.money.balance} -> ${afterArea.money.balance}`);
  console.log(`ЖИВО: ${(now?.level ?? 0) > area.level}`);
} else {
  console.log('\nучастков с известной ценой апгрейда НЕТ');
}

console.log(`\nИТОГ: апгрейд кабинета ${afterOffice.officeLevel > before.officeLevel ? 'работает' : 'НЕ работает'}`);
await app.close();
