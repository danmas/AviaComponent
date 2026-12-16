/**
 * Запись партии: команды с минутой и исход.
 * Формат один для объекта сессии и для текста файла.
 * Журнал решений сюда не входит: цех восстанавливается через replay().
 */
import { outcomeSnapshot, replay, settle, type GameCommand, type GameOptions } from './game.ts';

export interface GameRecordOutcome {
  readonly balance: number;
  readonly onTime: number;
  readonly missed: number;
  readonly penalties: number;
}

export interface GameRecord {
  readonly commands: readonly GameCommand[];
  readonly outcome: GameRecordOutcome;
}

function copyCommand(command: GameCommand): GameCommand {
  switch (command.type) {
    case 'take':
      return {
        type: 'take',
        offerId: command.offerId,
        ...(command.term === undefined ? {} : { term: command.term }),
        at: command.at,
      };
    case 'reject':
      return { type: 'reject', offerId: command.offerId, at: command.at };
    case 'buy':
      return { type: 'buy', areaId: command.areaId, typeId: command.typeId, at: command.at };
    case 'launch':
      return { type: 'launch', orderId: command.orderId, at: command.at };
    case 'upgrade-area':
      return { type: 'upgrade-area', areaId: command.areaId, at: command.at };
    case 'upgrade-office':
      return { type: 'upgrade-office', at: command.at };
    case 'set-overhead':
      return { type: 'set-overhead', at: command.at, costs: [...command.costs] };
    default: {
      const unknown: never = command;
      throw new Error(`Неизвестная команда записи: ${JSON.stringify(unknown)}`);
    }
  }
}

function outcomeOf(value: unknown): GameRecordOutcome {
  if (value === null || typeof value !== 'object') {
    throw new Error('В записи нет исхода.');
  }
  const row = value as Record<string, unknown>;
  const read = (name: keyof GameRecordOutcome): number => {
    const field = row[name];
    if (typeof field !== 'number' || !Number.isFinite(field)) {
      throw new Error(`В исходе записи нет числа «${name}».`);
    }
    return field;
  };
  return {
    balance: read('balance'),
    onTime: read('onTime'),
    missed: read('missed'),
    penalties: read('penalties'),
  };
}

function commandsOf(value: unknown): readonly GameCommand[] {
  if (!Array.isArray(value)) {
    throw new Error('В записи нет списка команд.');
  }
  return value.map((item) => {
    if (item === null || typeof item !== 'object') {
      throw new Error('Команда записи — объект, не строка журнала.');
    }
    const row = item as { type?: unknown };
    if (typeof row.type !== 'string') {
      throw new Error('У команды записи нет типа.');
    }
    return copyCommand(item as GameCommand);
  });
}

/** Снимок партии. Исход считается здесь один раз, из тех же команд, что и живой цех. */
export function recordOf(commands: readonly GameCommand[], options: GameOptions = {}): GameRecord {
  const settled = settle(replay(commands, options));
  return {
    commands: commands.map(copyCommand),
    outcome: outcomeSnapshot(settled),
  };
}

/**
 * Чтение записи. Строка файла и объект дают одну форму.
 * Исход копируется из записи и заново не считается.
 */
export function readRecord(input: string | GameRecord): GameRecord {
  const parsed: unknown = typeof input === 'string' ? JSON.parse(input) : input;
  if (parsed === null || typeof parsed !== 'object') {
    throw new Error('Запись партии — объект.');
  }
  const body = parsed as { commands?: unknown; outcome?: unknown };
  return {
    commands: commandsOf(body.commands),
    outcome: outcomeOf(body.outcome),
  };
}
