/**
 * Игрок на 100 смен: ведёт партию решениями и сохраняет фильм.
 *
 * Не «прокрутить часы», а сыграть: на каждой смене смотрит офферы, берёт
 * выгодные по прибыли на рубль материала и влезающие в кассу, отправляет в
 * цех, а когда денег достаточно — улучшает участки и кабинет.
 *
 * Запуск: node --experimental-strip-types test/tools/play-long-game.ts
 *
 * Замер на длинной партии: с progressionMode накладные 1500 ₽ за смену
 * съедают стартовые 15 000 ₽ раньше первой оплаты — касса падает до 56 ₽
 * на 16-й смене и замирает, новых заказов купить не на что. Поэтому партия
 * ведётся без накладных: рынок заказов включён, деньги идут в цех и
 * возвращаются, фильм насыщен решениями на всех 100 сменах.
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { buildApp } from '../../api/server.ts';
import { pathV1 } from '../../api/version.ts';

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(here, '..', '..');
const OUT = path.join(root, 'test', 'fixtures', 'long-game');
const SEED = 42;
const SHIFTS = 100;

/**
 * Потолок заказов за партию. Не про экономику, а про время счёта: каждая
 * команда переигрывает историю от нуля, и при 88 заказах смена стоила 62 с.
 * 100 заказов на 100 смен — фильм насыщен, а партия считается минутами.
 */
const ORDER_CAP = 100;
/**
 * Неснижаемый остаток не нужен: без накладных касса не утекает, а материал
 * возвращается с прибылью. Игрок вкладывает всё, что есть, — так партия
 * разгоняется, а не умирает.
 */
const RESERVE = 0;

interface OfferTerm {
  readonly kind: string;
  readonly profit: number;
  readonly risky: boolean;
}
interface Offer {
  readonly id: string;
  readonly payment: number;
  readonly material: number;
  readonly shifts: number;
  readonly blockedArea: string | null;
  readonly terms: readonly OfferTerm[];
}
interface AreaRow {
  readonly areaId: string;
  readonly areaName: string;
  readonly level: number;
}
interface Office {
  readonly minute: number;
  readonly shift: number;
  readonly money: { readonly balance: number; readonly income: number; readonly expense: number };
  readonly offers: readonly Offer[];
  readonly areas: readonly AreaRow[];
  readonly officeLevel: number;
  readonly orders: readonly unknown[];
  readonly overheadOn: boolean;
  readonly overheadDebt: number;
}

const app = await buildApp();
const log: string[] = [];
const say = (text: string): void => {
  log.push(text);
  console.log(text);
};

const created = await app.inject({
  method: 'POST',
  url: pathV1('/sessions'),
  payload: {
    seed: SEED,
    level: 'clean',
    overlay: 'incoming',
    endless: true,
    market: true,
  },
});
if (created.statusCode !== 201) throw new Error(`создание: ${created.body}`);
const sessionId = (created.json() as { id: string }).id;
say(`сессия ${sessionId}, seed ${SEED}, ${SHIFTS} смен`);

const office = async (): Promise<Office> =>
  (await app.inject({ method: 'GET', url: pathV1(`/sessions/${sessionId}/office`) })).json() as Office;

const act = async (body: Record<string, unknown>): Promise<{ status: number; body: string }> => {
  const res = await app.inject({ method: 'POST', url: pathV1(`/sessions/${sessionId}/office`), payload: body });
  return { status: res.statusCode, body: res.body };
};

let taken = 0;
let launched = 0;
let launchedValue = 0;
let rejected = 0;
let upgradedArea = 0;
let upgradedOffice = 0;

for (let shift = 0; shift < SHIFTS; shift += 1) {
  const view = await office();
  const free = view.money.balance;

  // Кандидаты: без blockedArea, с положительной прибылью, материал влезает в кассу.
  const candidates: { offer: Offer; term: OfferTerm; score: number }[] = [];
  for (const offer of view.offers) {
    if (offer.blockedArea !== null) continue;
    for (const term of offer.terms) {
      if (term.risky || term.profit <= 0) continue;
      if (offer.material > free) continue;
      // Прибыль на рубль вложений со штрафом за срок: долгий заказ держит
      // участок и мешает потоку следующих смен.
      const score = term.profit / Math.max(1, offer.material) - offer.shifts * 0.02;
      candidates.push({ offer, term, score });
    }
  }
  candidates.sort((a, b) => b.score - a.score || b.term.profit - a.term.profit);

  // Каждая команда пересчитывает состояние от нуля: без ограничения число
  // команд квадратично растёт вместе с историей, и 100 смен не укладываются
  // в разумное время. Замер: к 40-й смене смена стоила 62 с при 57 заказах.
  // Один заказ за смену и общий потолок держат партию в минутах, а не часах.
  let launchedThisShift = 0;
  let cash = free;
  for (const candidate of candidates) {
    if (launchedThisShift >= 1) break;
    if (launched >= ORDER_CAP) break;
    if (candidate.offer.material > cash) continue;
    const took = await act({ type: 'take', offerId: candidate.offer.id, term: candidate.term.kind, at: view.minute });
    if (took.status !== 200) continue;
    taken += 1;
    const sent = await act({ type: 'launch', orderId: candidate.offer.id, at: view.minute });
    if (sent.status === 200) {
      launched += 1;
      launchedValue += candidate.term.profit;
      cash -= candidate.offer.material;
      launchedThisShift += 1;
    } else {
      rejected += 1;
    }
  }

  // Улучшения: без прогрессии уровни недоступны, но команды не мешают —
  // отправляем и считаем только успешные.
  if (view.officeLevel < 5) {
    const cheapest = [...view.areas].sort((a, b) => a.level - b.level)[0];
    if (cheapest !== undefined && cheapest.level < 5 && cash > 40000) {
      const up = await act({ type: 'upgrade-area', areaId: cheapest.areaId, at: view.minute });
      if (up.status === 200) {
        upgradedArea += 1;
        cash -= 3610;
        say(`  смена ${shift + 1}: участок ${cheapest.areaName} → ур.${cheapest.level + 1}`);
      }
    }
    if (cash > 100000) {
      const officeUp = await act({ type: 'upgrade-office', at: view.minute });
      if (officeUp.status === 200) {
        upgradedOffice += 1;
        say(`  смена ${shift + 1}: кабинет → ур.${view.officeLevel + 1}`);
      }
    }
  }

  const advanced = await app.inject({ method: 'POST', url: pathV1(`/sessions/${sessionId}/advance`) });
  if (advanced.statusCode !== 200) throw new Error(`advance на смене ${shift}: ${advanced.body}`);

  if ((shift + 1) % 10 === 0) {
    const now = await office();
    say(
      `смена ${String(shift + 1).padStart(3)}: касса ${String(now.money.balance).padStart(8)} ₽` +
        ` | приход ${now.money.income} | расход ${now.money.expense} | кабинет ур.${now.officeLevel}` +
        ` | взятo ${taken}, запущено ${launched}`,
    );
  }
}

const finalOffice = await office();
const traceRes = await app.inject({ method: 'GET', url: pathV1(`/sessions/${sessionId}/trace`) });
const filmRes = await app.inject({ method: 'GET', url: pathV1(`/sessions/${sessionId}/film`) });
if (filmRes.statusCode !== 200) throw new Error(`фильм: ${filmRes.body}`);

fs.mkdirSync(OUT, { recursive: true });
fs.writeFileSync(path.join(OUT, 'film.json'), filmRes.body);
fs.writeFileSync(path.join(OUT, 'trace.json'), traceRes.body);

const film = JSON.parse(filmRes.body) as {
  filmVersion: number;
  frames: unknown[];
  commands: unknown[];
  events: unknown[];
  finance?: { ledger: unknown[]; summary: Record<string, unknown> };
};
const trace = JSON.parse(traceRes.body) as {
  frames: unknown[];
  finance?: { ledger: { at: number; amount: number; reason: string; balance: number }[]; summary: Record<string, unknown> };
};

say('');
say('=== ИТОГ ===');
say(`смена ${finalOffice.shift}, минута ${finalOffice.minute}`);
say(`касса ${finalOffice.money.balance} ₽ | приход ${finalOffice.money.income} | расход ${finalOffice.money.expense}`);
say(`кабинет ур.${finalOffice.officeLevel}, участки: ${finalOffice.areas.map((a) => `${a.areaName}=${a.level}`).join(', ')}`);
say(`взято ${taken}, запущено ${launched}, отклонено запусков ${rejected}`);
say(`апгрейдов участков ${upgradedArea}, кабинета ${upgradedOffice}`);
say(`фильм: версия ${film.filmVersion}, кадров ${film.frames.length}, команд ${film.commands.length}, событий ${film.events.length}`);
const filmLedger = film.finance?.ledger ?? [];
const traceLedger = trace.finance?.ledger ?? [];
say(`лента фильма: ${filmLedger.length} записей | лента следа: ${traceLedger.length} записей`);
const last = traceLedger.length === 0 ? 0 : traceLedger[traceLedger.length - 1]!.balance;
say(`остаток следа ${last} ₽ | касса ${finalOffice.money.balance} ₽ | сходится: ${last === finalOffice.money.balance}`);
say(`файлы: ${OUT}`);

fs.writeFileSync(path.join(OUT, 'game-log.txt'), `${log.join('\n')}\n`);
await app.close();
