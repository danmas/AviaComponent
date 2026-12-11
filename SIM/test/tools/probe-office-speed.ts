import { openGame, applyCommand, collectPayments, chargeOverhead, officeFromState } from '../../run/game.ts';
import type { GameCommand } from '../../run/game.ts';

function bench(commands: GameCommand[], label: string) {
  let state = openGame({ seed: 42, horizonShifts: 40, progression: true });
  for (const cmd of commands) {
    state = collectPayments(state, cmd.at);
    state = chargeOverhead(state, Math.floor(cmd.at / 720));
    state = applyCommand(state, cmd);
  }
  const minute = commands.length > 0 ? commands[commands.length - 1]!.at : 0;
  // warm
  officeFromState(state, { horizonShifts: 40, shift: Math.floor(minute / 720), minute });
  const start = performance.now();
  for (let i = 0; i < 3; i++) {
    officeFromState(state, { horizonShifts: 40, shift: Math.floor(minute / 720), minute });
  }
  const ms = (performance.now() - start) / 3;
  console.log(`${label}: ${ms.toFixed(1)} ms`);
}

bench([
  { type: 'take', offerId: 'offer-1', term: 'short', at: 0 },
  { type: 'launch', orderId: 'offer-1', at: 0 },
], '2 cmds');

const many: GameCommand[] = [];
for (let s = 0; s < 40; s++) {
  many.push({ type: 'take', offerId: `offer-${s}`, term: 'short', at: s * 720 });
  many.push({ type: 'launch', orderId: `offer-${s}`, at: s * 720 });
}
bench(many, '40 shifts / 80 cmds');
