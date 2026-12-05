/**
 * Схема маршрута из уже пришедшего среза. Модель цеха не пересчитывается.
 */
import type { ShopResponse } from '../../../api-client/types.ts';
import { batchColor } from './scrub.ts';
import type { MinuteFrame } from './scrub.ts';

type Shop = ShopResponse['reality'];

export interface PictureMachine {
  readonly id: string;
  readonly name: string;
  readonly machineClass: string;
  readonly chargePartIds: readonly string[];
  /**
   * Прогресс каждой детали на станке: 0..1. Пусто у снимков смены, где
   * прогресса нет. Порядок совпадает с chargePartIds.
   */
  readonly partProgress?: readonly number[];
  /** Цвет партии для каждой детали. Различает партии, не оценивает. */
  readonly partColors?: readonly string[];
  /** Подпись детали для тултипа: тип, партия, шаг маршрута. */
  readonly partLabels?: readonly string[];
}

export interface PictureArea {
  readonly id: string;
  readonly name: string;
  readonly queue: number;
  /** Сколько деталей участок уже обработал к этой минуте. Факт из событий. */
  readonly done: number;
  readonly machines: readonly PictureMachine[];
  /**
   * Ждущие детали с цветом и подписью. Пусто у снимков смены: там цвет
   * партии не считается, и схема рисует метки без него.
   */
  readonly waitingMarks: readonly {
    readonly partId: string;
    readonly fromAreaId: string;
    readonly toAreaId: string;
    readonly color: string;
    readonly label: string;
  }[];
}

export interface PictureMark {
  readonly partId: string;
  readonly fromAreaId: string;
  readonly toAreaId: string;
}

export interface RoutePicture {
  readonly areas: readonly PictureArea[];
  readonly marks: readonly PictureMark[];
}

/** Толщина стопки очереди растёт с числом ожидающих. */
export function stackThickness(count: number): number {
  if (count < 0) {
    return 0;
  }
  return count;
}

/**
 * Метка стоит на связи ПЕРЕД участком: деталь ждёт этот участок, значит уже
 * прошла предыдущий. У первого участка связи нет — там детали ещё не в цехе.
 *
 * Поток слева направо: ожидание читается слева от узла, а не справа.
 */
export function markBefore(
  areaId: string,
  areas: readonly { readonly id: string }[],
): { readonly from: string; readonly to: string } | null {
  const index = areas.findIndex((area) => area.id === areaId);
  if (index <= 0) {
    return null;
  }
  return { from: areas[index - 1]!.id, to: areaId };
}

/** Метка стоит на связи участка с следующим. У последнего участка связи нет. */
export function markBetween(
  areaId: string,
  areas: readonly { readonly id: string }[],
): { readonly from: string; readonly to: string } | null {
  const index = areas.findIndex((area) => area.id === areaId);
  const next = areas[index + 1];
  if (index < 0 || next === undefined) {
    return null;
  }
  return { from: areaId, to: next.id };
}

/** Детали садки — группа, а не одно число. */
export function chargeGroup(partIds: readonly string[]): readonly string[] {
  return [...partIds];
}

export function pictureFromShop(shop: Shop): RoutePicture {
  const areas = shop.areas.map((area) => ({ id: area.id, name: area.name }));
  const pictureAreas: PictureArea[] = shop.areas.map((area) => {
    const waiting = shop.operations.filter((operation) => operation.areaId === area.id && operation.status === 'ready');
    const machines = shop.resources
      .filter((resource) => resource.areaId === area.id)
      .sort((left, right) => (left.id < right.id ? -1 : left.id > right.id ? 1 : 0))
      .map((resource) => {
        const chargePartIds = resource.machineClass === 'charge'
          ? shop.operations
            .filter((operation) => operation.resourceId === resource.id && operation.status === 'running')
            .map((operation) => operation.partId)
          : [];
        return {
          id: resource.id,
          name: resource.typeName,
          machineClass: resource.machineClass,
          chargePartIds: chargeGroup(chargePartIds),
        };
      });
    return { id: area.id, name: area.name, queue: waiting.length, done: 0, machines, waitingMarks: [] };
  });

  const marks: PictureMark[] = [];
  const partIds = [...new Set(shop.operations.map((operation) => operation.partId))];
  for (const partId of partIds) {
    const steps = shop.operations
      .filter((operation) => operation.partId === partId)
      .sort((left, right) => left.sequence - right.sequence);
    const current = steps.find((operation) => operation.status !== 'done');
    if (current === undefined) {
      continue;
    }
    const sitting = pictureAreas
      .find((area) => area.id === current.areaId)
      ?.machines.some((machine) => machine.chargePartIds.includes(partId)) ?? false;
    if (sitting) {
      continue;
    }
    const link = markBetween(current.areaId, areas);
    if (link === null) {
      continue;
    }
    marks.push({ partId, fromAreaId: link.from, toAreaId: link.to });
  }

  return { areas: pictureAreas, marks };
}

/** Та же схема из кадра следа: участки, детали и станки уже посчитаны. */
export function pictureFromTrace(input: {
  readonly areas: readonly { readonly id: string; readonly name: string }[];
  readonly parts: readonly { readonly partId: string; readonly areaId: string | null; readonly status: string }[];
  readonly machines: readonly {
    readonly id: string;
    readonly name: string;
    readonly machineClass: string;
    readonly areaId: string;
    readonly partIds: readonly string[];
  }[];
}): RoutePicture {
  const areas: PictureArea[] = input.areas.map((area) => ({
    id: area.id,
    name: area.name,
    queue: input.parts.filter((part) => part.areaId === area.id && part.status === 'ready').length,
    done: 0,
    machines: input.machines
      .filter((machine) => machine.areaId === area.id)
      .map((machine) => ({
        id: machine.id,
        name: machine.name,
        machineClass: machine.machineClass,
        chargePartIds: machine.machineClass === 'charge' ? chargeGroup(machine.partIds) : [],
      })),
    waitingMarks: [],
  }));
  const marks: PictureMark[] = [];
  for (const part of input.parts) {
    if (part.areaId === null || part.status === 'stock') {
      continue;
    }
    const sitting = areas.some((area) => area.machines.some((machine) => machine.chargePartIds.includes(part.partId)));
    if (sitting) {
      continue;
    }
    const link = markBetween(part.areaId, input.areas);
    if (link === null) {
      continue;
    }
    marks.push({ partId: part.partId, fromAreaId: link.from, toAreaId: link.to });
  }
  return { areas, marks };
}

function areaOfResource(id: string, areas: readonly { readonly id: string }[]): string | null {
  const found = [...areas]
    .sort((left, right) => right.id.length - left.id.length)
    .find((area) => id === area.id || id.startsWith(`${area.id}-`));
  return found?.id ?? null;
}

/** Схема из кадра на минуту: очередь стопкой, деталь на станке, свободный станок пуст. */
export function pictureFromMinute(
  frame: MinuteFrame,
  areas: readonly { readonly id: string; readonly name: string }[],
): RoutePicture {
  const pictureAreas: PictureArea[] = areas.map((area) => {
    const queue = frame.parts.filter((part) => part.place === 'queue' && part.areaId === area.id).length;
    const machines = frame.machines
      .filter((machine) => areaOfResource(machine.id, areas) === area.id)
      .map((machine) => ({
        id: machine.id,
        name: machine.free ? 'свободен' : (machine.name ?? machine.id),
        machineClass: machine.partIds.length > 1 ? 'charge' : 'discrete',
        chargePartIds: machine.partIds,
        partProgress: machine.partIds.map((partId) =>
          frame.parts.find((part) => part.partId === partId)?.progress ?? 0),
        partColors: machine.partIds.map((partId) => {
          const part = frame.parts.find((item) => item.partId === partId);
          return part === undefined ? '#38bdf8' : batchColor(part.batchId, frame.batches.map((b) => b.batchId));
        }),
        partLabels: machine.partIds.map((partId) => {
          const part = frame.parts.find((item) => item.partId === partId);
          if (part === undefined) {
            return partId;
          }
          const type = part.typeId === '' ? 'тип не указан' : part.typeId;
          return `${partId} · ${type} · партия ${part.batchId}`;
        }),
      }));
    const allBatches = frame.batches.map((batch) => batch.batchId);
    const waitingMarks = frame.parts
      .filter((part) => part.place === 'queue' && part.areaId === area.id)
      .map((part) => {
        const link = markBefore(area.id, areas);
        return {
          partId: part.partId,
          fromAreaId: link?.from ?? area.id,
          toAreaId: area.id,
          color: batchColor(part.batchId, allBatches),
          label: `${part.partId} · ${part.typeId === '' ? 'тип не указан' : part.typeId} · партия ${part.batchId}`,
        };
      })
      .filter((mark) => mark.fromAreaId !== mark.toAreaId);
    return { id: area.id, name: area.name, queue, done: frame.done[area.id] ?? 0, machines, waitingMarks };
  });

  // Деталь на связи — та, что уже готова к следующей операции, но ещё не встала
  // на станок. Сидящие на станках в marks не попадают: они видны внутри узла.
  const marks: PictureMark[] = [];
  for (const part of frame.parts) {
    const sitting = pictureAreas.some((area) =>
      area.machines.some((machine) => machine.chargePartIds.includes(part.partId)));
    if (sitting) {
      continue;
    }
    const link = markBefore(part.areaId, areas);
    if (link === null) {
      continue;
    }
    marks.push({ partId: part.partId, fromAreaId: link.from, toAreaId: link.to });
  }

  return { areas: pictureAreas, marks };
}
