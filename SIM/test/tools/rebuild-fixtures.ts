/**
 * Пересборка эталонов прогона и следа.
 *
 * Запускается один раз после изменения, которое двигает минуты.
 * Перед запуском причины сдвига обязаны быть записаны в
 * openspec/changes/sim-machines/ETALONS.md — иначе это подгонка под цифру.
 * Повторный запуск затирает эталон молча и для sim-machines запрещён.
 *
 * Запуск: node --experimental-strip-types test/tools/rebuild-fixtures.ts
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { buildApp } from '../../api/server.ts';
import { pathV1 } from '../../api/version.ts';

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(here, '..', '..');
const FIXTURES = path.join(root, 'test', 'fixtures');
const TRACE_DIR = path.join(FIXTURES, 'trace');

const SEED = 20261126;
const TRACE_SEED = 42;

fs.mkdirSync(TRACE_DIR, { recursive: true });

// 1. Эталоны прогонов по четырём уровням.
const { runStand } = await import('../../run/run.ts');
const reports: string[] = [];
for (const level of ['clean', 'late', 'paper', 'empty'] as const) {
  const run = runStand({ seed: SEED, level, overlay: 'none' });
  const file = path.join(FIXTURES, `run-${level}-none-${SEED}.json`);
  fs.writeFileSync(file, run.reportJson, 'utf8');
  reports.push(`${level}: ${run.reportJson.length} байт`);
}
console.log('эталоны прогонов:');
for (const row of reports) {
  console.log(' ', row);
}

// 2. Эталон следа: seed 42, clean, incoming, весь горизонт.
const app = await buildApp();
const created = await app.inject({
  method: 'POST',
  url: pathV1('/sessions'),
  payload: { seed: TRACE_SEED, level: 'clean', overlay: 'incoming' },
});
const id = (created.json() as { id: string; horizonShifts: number }).id;
const horizon = (created.json() as { horizonShifts: number }).horizonShifts;
for (let step = 0; step < horizon; step += 1) {
  await app.inject({ method: 'POST', url: pathV1(`/sessions/${id}/advance`) });
}
const traceResponse = await app.inject({ method: 'GET', url: pathV1(`/sessions/${id}/trace`) });
const body = traceResponse.body;
fs.writeFileSync(path.join(TRACE_DIR, `clean-incoming-seed${TRACE_SEED}.json`), body, 'utf8');
await app.close();

console.log();
console.log(`эталон следа: ${body.length} байт, ${Buffer.byteLength(body, 'utf8')} байт UTF-8`);
console.log(`впишите в test/trace.test.ts: const TRACE_BYTES = ${Buffer.byteLength(body, 'utf8')};`);
