/**
 * Проверка задач 6.1-6.3 спеки sim-game-settings.
 * 6.1 без прогрессии накладные не списываются
 * 6.2 с прогрессией видны уровни и апгрейды (цена следующего уровня)
 * 6.3 перезапуск создаёт новую сессию, старая удалена на сервере
 *
 * Запуск: node --experimental-strip-types test/tools/probe-settings.ts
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
  readonly upgradeOffice?: number | null;
}

const create = async (payload: Record<string, unknown>): Promise<string> => {
  const res = await app.inject({ method: 'POST', url: pathV1('/sessions'), payload });
  if (res.statusCode !== 200 && res.statusCode !== 201) throw new Error(`create ${res.statusCode}: ${res.body}`);
  return (res.json() as { id: string }).id;
};
const officeOf = async (id: string): Promise<Office> =>
  (await app.inject({ method: 'GET', url: pathV1(`/sessions/${id}/office`) })).json() as Office;
const advance = async (id: string, times: number): Promise<void> => {
  for (let i = 0; i < times; i += 1) {
    await app.inject({ method: 'POST', url: pathV1(`/sessions/${id}/advance`) });
  }
};

// --- 6.1: без прогрессии накладные не списываются ---
const plain = await create({ seed: 42, level: 'clean', overlay: 'incoming', endless: true, market: true });
const startPlain = await officeOf(plain);
await advance(plain, 15);
const endPlain = await officeOf(plain);
console.log('=== 6.1 БЕЗ прогрессии ===');
console.log(`overheadOn ${startPlain.overheadOn} | касса ${startPlain.money.balance} -> ${endPlain.money.balance}`);
console.log(`расход ${endPlain.money.expense} | долг ${endPlain.overheadDebt}`);
console.log(`ИТОГ 6.1: накладные ${endPlain.overheadOn ? 'СПИСЫВАЮТСЯ (провал)' : 'не списываются (ок)'}, расход за 15 смен ${endPlain.money.expense}`);

// --- 6.2: с прогрессией уровни и апгрейды ---
const prog = await create({
  seed: 42,
  level: 'clean',
  overlay: 'incoming',
  endless: true,
  market: true,
  progressionMode: true,
});
const startProg = await officeOf(prog);
await advance(prog, 5);
const endProg = await officeOf(prog);
console.log('\n=== 6.2 С прогрессией ===');
console.log(`overheadOn ${startProg.overheadOn} | долг ${endProg.overheadDebt} | расход ${endProg.money.expense}`);
console.log(`кабинет ур.${endProg.officeLevel} | участки: ${endProg.areas.map((a) => `${a.areaName}=${a.level}`).join(', ')}`);
const upKeys = Object.keys(endProg).filter((k) => k.toLowerCase().includes('upgrad'));
console.log(`поля апгрейда в кабинете: ${upKeys.length > 0 ? upKeys.map((k) => `${k}=${JSON.stringify((endProg as unknown as Record<string, unknown>)[k])}`).join(', ') : 'НЕТ (провал 4.1/4.2)'}`);

// --- 6.3: перезапуск гасит старую сессию ---
const a = await create({ seed: 7, level: 'clean', overlay: 'incoming', endless: true, market: true });
const before = await app.inject({ method: 'GET', url: pathV1(`/sessions/${a}/office`) });
const del = await app.inject({ method: 'DELETE', url: pathV1(`/sessions/${a}`) });
const b = await create({ seed: 8, level: 'clean', overlay: 'incoming', endless: true, market: true });
const after = await app.inject({ method: 'GET', url: pathV1(`/sessions/${a}/office`) });
console.log('\n=== 6.3 Перезапуск ===');
console.log(`старая сессия ${a.slice(0, 8)}: до DELETE ${before.statusCode}, DELETE ${del.statusCode}, после ${after.statusCode}`);
console.log(`новая сессия ${b.slice(0, 8)}: ${b !== a ? 'другая (ок)' : 'та же (провал)'}`);
console.log(`ИТОГ 6.3: старая ${after.statusCode === 404 ? 'удалена (ок)' : `жива, ${after.statusCode} (провал)`}`);

await app.close();
