/**
 * Игрок из командной строки: сыграть партию и записать фильм.
 *
 *   node --experimental-strip-types run/play.ts --shifts 100 --out film.json
 *   node --experimental-strip-types run/play.ts --shifts 60 --progression --rhythm uneven
 *
 * Игра идёт в процессе, без HTTP: состояние тянется инкрементально, история не
 * переигрывается. Тот же горизонт через API занимал минуты, здесь — секунды,
 * поэтому стратегии можно сравнивать числами.
 */
import fs from 'node:fs';
import path from 'node:path';

import { buildFilm, filmProblems } from './film.ts';
import { outcomeSnapshot, replay, type GameOptions } from './game.ts';
import { playGame, DEFAULT_POLICY, type PlayerPolicy } from './player.ts';
import type { LevelName, OverlayName } from './levels.ts';
import type { MarketRhythm } from '../system/market-generator.ts';

interface Args {
  readonly shifts: number;
  readonly seed: number;
  readonly out: string | null;
  readonly progression: boolean;
  readonly rhythm: MarketRhythm;
  readonly opening: number;
  readonly level: LevelName;
  readonly overlay: OverlayName;
  readonly policy: Partial<PlayerPolicy>;
}

function parseArgs(argv: readonly string[]): Args {
  const value = (name: string): string | undefined => {
    const index = argv.indexOf(`--${name}`);
    return index < 0 ? undefined : argv[index + 1];
  };
  const flag = (name: string): boolean => argv.includes(`--${name}`);
  const shifts = Number(value('shifts') ?? '100');
  if (!Number.isInteger(shifts) || shifts < 1) {
    throw new Error('--shifts — целое число от одного.');
  }
  const seed = Number(value('seed') ?? '42');
  if (!Number.isInteger(seed)) {
    throw new Error('--seed — целое число.');
  }
  const rhythm = (value('rhythm') ?? 'steady') as MarketRhythm;
  if (rhythm !== 'steady' && rhythm !== 'uneven') {
    throw new Error('--rhythm: steady или uneven.');
  }
  // Поля политики только для чтения, поэтому объект собирается, а не правится.
  // Переданное поле перекрывает умолчание, не переданное — остаётся как есть.
  const orders = value('orders-per-shift');
  const reserve = value('reserve');
  const share = value('invest-share');
  const cap = value('order-cap');
  const policy: Partial<PlayerPolicy> = {
    ...(orders === undefined ? {} : { ordersPerShift: Number(orders) }),
    ...(reserve === undefined ? {} : { reserve: Number(reserve) }),
    ...(share === undefined ? {} : { investShare: Number(share) }),
    ...(cap === undefined ? {} : { orderCap: Number(cap) }),
  };
  return {
    shifts,
    seed,
    out: value('out') ?? null,
    // Прогрессия выключена по умолчанию: с ней накладные 1 500 ₽ за смену
  // съедают кассу (замер: 4 788 ₽ за 60 смен против 112 524 ₽ без неё).
  // Для записи с уровнями её включают флагом `--progression`.
  progression: flag('progression'),
    rhythm,
    opening: Number(value('opening') ?? '45000'),
    level: (value('level') ?? 'clean') as LevelName,
    overlay: (value('overlay') ?? 'incoming') as OverlayName,
    policy,
  };
}

const args = parseArgs(process.argv.slice(2));
const options: GameOptions = {
  seed: args.seed,
  market: true,
  marketRhythm: args.rhythm,
  opening: args.opening,
  horizonShifts: args.shifts + 2,
  progression: args.progression,
};
const policy: PlayerPolicy = { ...DEFAULT_POLICY, ...args.policy };

const result = playGame({ ...options, shifts: args.shifts, policy });

console.log(`смен ${result.shifts}, seed ${args.seed}, ритм ${args.rhythm}`);
console.log(`время счёта ${result.elapsedMs} мс`);
console.log(`касса ${result.balance} ₽ | приход ${result.income} | расход ${result.expense}`);
console.log(`взято ${result.taken}, запущено ${result.launched}, отказов модели ${result.refused}`);
console.log(`апгрейдов участков ${result.upgradeAreas}, кабинета ${result.upgradeOffice}`);
console.log(`участки: ${result.areas.map((area) => `${area.name}=${area.level}`).join(', ')}`);

// Партия обязана повторяться обычной переигровкой: игрок не имеет своих правил.
//
// Сверка ограничена по числу команд. `replay` переигрывает историю от нуля на
// каждую команду, поэтому цена растёт квадратично: на 267 командах прогон
// упирается в память и падает, не дойдя до записи фильма. Ограничение честное:
// ниже потолка сверка выполняется всегда, выше — печатается предупреждение, и
// это видно в выводе, а не замалчивается.
const VERIFY_CAP = 350;
const mine = result.state;
if (result.commands.length <= VERIFY_CAP) {
  const replayed = replay(result.commands, options);
  const sameOrders = replayed.orders.length === mine.orders.length;
  console.log(
    `повтор через replay: заказов ${replayed.orders.length} против ${mine.orders.length} — ${sameOrders ? 'сходится' : 'РАСХОДИТСЯ'}`,
  );
  if (!sameOrders) {
    throw new Error('Партия игрока не воспроизводится через replay.');
  }
} else {
  console.log(
    `повтор через replay НЕ проверен: команд ${result.commands.length} против потолка ${VERIFY_CAP}. ` +
      'Причина — квадратичный replay, а не сомнение в партии.',
  );
}

if (args.out === null) {
  process.exit(0);
}

// Фильм собирается тем же сборщиком, что на сервере: второго расчёта нет.
const film = buildFilm({
  state: result.state,
  commands: result.commands,
  level: args.level,
  overlay: args.overlay,
  // Версия пути дублируется в теле фильма. Здесь она не импортируется из
  // `api/`: ядро не имеет права зависеть от сервера, и граница миров это
  // ловит отдельным тестом. Фильм игрока обязан читаться тем же плеером, что
  // фильм сессии, поэтому значение то же — версия HTTP-контракта.
  apiVersion: 'v1',
  outcome: outcomeSnapshot(result.state),
});
const problems = filmProblems(film);
if (problems.length > 0) {
  throw new Error(`фильм негоден: ${problems.join('; ')}`);
}
const out = path.resolve(args.out);
fs.mkdirSync(path.dirname(out), { recursive: true });
fs.writeFileSync(out, JSON.stringify(film));
const size = fs.statSync(out).size;
console.log(
  `фильм: версия ${film.filmVersion}, кадров ${film.frames.length}, команд ${film.commands.length}, ` +
    `событий ${film.events.length}, ${(size / 1048576).toFixed(2)} МБ → ${out}`,
);
