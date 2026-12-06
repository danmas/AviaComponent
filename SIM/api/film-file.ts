/**
 * Выгрузка фильма в файл: отдать стороннему разработчику без запуска сервера.
 *
 *   npm run film -- --seed 42 --take offer-1 --term short --shifts 12 --out film.json
 *
 * Партия проигрывается теми же командами, что и на сервере, поэтому файл
 * совпадает с ответом `GET /v1/sessions/:id/film`.
 */
import fs from 'node:fs';
import path from 'node:path';

import { API_VERSION } from './version.ts';
import { outcomeSnapshot, replay, settle, type GameCommand } from '../run/game.ts';
import type { TermKind } from '../system/market.ts';
import type { LevelName, OverlayName } from '../run/levels.ts';
import { buildFilm, filmProblems } from '../run/film.ts';

interface Args {
  readonly seed: number;
  readonly shifts: number;
  readonly offers: readonly string[];
  readonly term: TermKind;
  readonly out: string;
  readonly level: LevelName;
  readonly overlay: OverlayName;
}

function parseArgs(argv: readonly string[]): Args {
  const get = (name: string, fallback: string): string => {
    const index = argv.indexOf(`--${name}`);
    const value = index < 0 ? undefined : argv[index + 1];
    return value ?? fallback;
  };
  const shared = argv.filter((_, index) => index % 2 === 1);
  // Отбор --take повторяется: один флаг на заказ.
  const takes: string[] = [];
  for (let index = 0; index < argv.length; index += 1) {
    if (argv[index] === '--take' && argv[index + 1] !== undefined) {
      takes.push(argv[index + 1]!);
    }
  }
  void shared;
  const seed = Number(get('seed', '42'));
  const shifts = Number(get('shifts', '12'));
  if (!Number.isInteger(seed)) {
    throw new Error('--seed — целое число.');
  }
  if (!Number.isInteger(shifts) || shifts < 1) {
    throw new Error('--shifts — целое число от одного.');
  }
  return {
    seed,
    shifts,
    offers: takes,
    term: get('term', 'short') as TermKind,
    out: get('out', 'film.json'),
    level: get('level', 'clean') as Args['level'],
    overlay: get('overlay', 'none') as Args['overlay'],
  };
}

const args = parseArgs(process.argv.slice(2));

// Команды: взять и запустить каждый указанный заказ в нулевую минуту.
const commands: GameCommand[] = [];
for (const offerId of args.offers) {
  commands.push({ type: 'take', offerId, term: args.term, at: 0 });
  commands.push({ type: 'launch', orderId: offerId, at: 0 });
}

const state = replay(commands, { seed: args.seed, horizonShifts: args.shifts });
const film = buildFilm({
  state,
  level: args.level,
  overlay: args.overlay,
  commands,
  apiVersion: API_VERSION,
  outcome: outcomeSnapshot(settle(state)),
});

const problems = filmProblems(film);
if (problems.length > 0) {
  throw new Error(`Фильм рассогласован:\n- ${problems.join('\n- ')}`);
}

const target = path.resolve(args.out);
fs.mkdirSync(path.dirname(target), { recursive: true });
const text = `${JSON.stringify(film, null, 2)}\n`;
fs.writeFileSync(target, text, 'utf8');

console.log(`фильм записан: ${target}`);
console.log(`  формат v${film.filmVersion}, ${Buffer.byteLength(text, 'utf8')} байт`);
console.log(`  заказов ${film.orders.length}, событий ${film.events.length}, кадров ${film.frames.length}`);
console.log(`  участков ${film.areas.length}, станков ${film.resources.length}, типов ${film.partTypes.length}`);
