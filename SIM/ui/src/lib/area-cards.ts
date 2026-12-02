/**
 * Карточки участков из кадра минуты. Не снимок смены: под ползунком карточки
 * должны меняться вместе со схемой, иначе ползунок двигает половину экрана.
 *
 * Модель не вызывается: всё берётся из событий, уже свёрнутых в кадр.
 */
import type { AreaCard, MachineView } from './shop.ts';
import type { MinuteFrame } from './scrub.ts';

/** Станок описывается типом из паспорта парка: имя нужно для карточки. */
export interface AreaNamed {
  readonly id: string;
  readonly name: string;
}

export interface MachineNamed {
  readonly id: string;
  readonly typeName: string;
  readonly machineClass: string;
  readonly areaId: string;
}

export interface AreaCards {
  readonly areas: readonly AreaCard[];
  readonly machines: readonly (readonly MachineView[])[];
}

/**
 * Имя участка, которому принадлежит станок. Станки названы «area-x-N»:
 * отрезаем номер, остаётся id участка. Так же делает route-picture.ts.
 */
export function areaOfMachine(machineId: string): string {
  const cut = machineId.replace(/-\d+$/, '');
  return cut;
}

/** Кадр минуты → карточки участков в порядке маршрута. */
export function cardsFromMinute(
  frame: MinuteFrame,
  areas: readonly AreaNamed[],
  park: readonly MachineNamed[],
): AreaCards {
  const cards: AreaCard[] = areas.map((area) => {
    const inArea = frame.machines.filter((machine) => areaOfMachine(machine.id) === area.id);
    const waiting = frame.parts.filter((part) => part.place === 'queue' && part.areaId === area.id);
    const running = frame.parts.filter((part) => part.place === 'machine' && part.areaId === area.id);
    const idle = inArea.every((machine) => machine.partIds.length === 0);
    return {
      id: area.id,
      name: area.name,
      kind: 'processing',
      // Ресурсы кадра подменяем паспортом: карточке нужен тип станка, а не голый id.
      resources: inArea.map((machine) => {
        const named = park.find((item) => item.id === machine.id);
        return {
          id: machine.id,
          areaId: area.id,
          typeName: named?.typeName ?? machine.id,
          machineClass: named?.machineClass ?? 'discrete',
          chargePieces: 0,
        } as unknown as AreaCard['resources'][number];
      }),
      running: running as unknown as AreaCard['running'],
      waiting: waiting as unknown as AreaCard['waiting'],
      finished: [],
      down: [],
      idle: idle && waiting.length === 0,
    };
  });
  return { areas: cards, machines: [] };
}

/** Строки станков для карточки: имя типа и что на нём стоит. */
export function machineRows(frame: MinuteFrame, area: AreaCard): readonly MachineView[] {
  return frame.machines
    .filter((machine) => areaOfMachine(machine.id) === area.id)
    .sort((left, right) => (left.id < right.id ? -1 : left.id > right.id ? 1 : 0))
    .map((machine) => {
      const named = area.resources.find((resource) => resource.id === machine.id);
      const onCharge = machine.partIds.length;
      return {
        id: machine.id,
        typeName: named?.typeName ?? machine.id,
        machineClass: named?.machineClass ?? 'discrete',
        down: false,
        idle: onCharge === 0,
        partIds: machine.partIds,
        charge: onCharge > 1 ? `${onCharge} из ${onCharge}` : null,
      };
    });
}
