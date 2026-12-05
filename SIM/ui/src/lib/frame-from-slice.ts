/**
 * Кадр цеха из среза API. Единственный переход «срез → кадр»: и цех игры,
 * и стенд, и движение дальше рисуются одним `pictureFromMinute`.
 *
 * Дублирования нет намеренно: срез и след — разные источники, но кадр у них
 * общий, поэтому картина рисуется одним кодом, а не тремя похожими.
 */
import type { MinuteFrame, ScrubBatch, ScrubMachine, WorkPart } from './scrub.ts';

/** Минимум, который нужен от среза. Форма совпадает у игрового и стендового. */
export interface ShopSlice {
  readonly operations: readonly {
    readonly partId: string;
    readonly batchId: string;
    readonly id: string;
    readonly areaId: string;
    readonly status: string;
    readonly resourceId: string | null;
    readonly startedAt: number | null;
    readonly done: number;
    readonly planned: number;
  }[];
  readonly parts: readonly {
    readonly id: string;
    readonly typeId?: string;
    readonly status?: string;
  }[];
  readonly resources: readonly {
    readonly id: string;
    readonly areaId: string;
    readonly typeName: string;
  }[];
  readonly batches: readonly {
    readonly id: string;
    readonly qty: number;
  }[];
}

/**
 * Кадр на минуту из среза. Деталь стоит на станке, если операция в работе;
 * иначе ждёт в очереди участка. Прогресс — доля закрытых штук операции.
 */
export function frameFromSlice(slice: ShopSlice, minute: number): MinuteFrame {
  const machineIds = slice.resources.map((resource) => resource.id);
  const parts: WorkPart[] = [];
  for (const operation of slice.operations) {
    if (operation.status === 'done' || operation.status === 'not-ready') {
      continue;
    }
    const onMachine = operation.status === 'running' && operation.resourceId !== null;
    const progress = operation.planned <= 0 ? 0 : Math.min(1, operation.done / operation.planned);
    parts.push({
      partId: operation.partId,
      batchId: operation.batchId,
      operationId: operation.id,
      areaId: operation.areaId,
      resourceId: operation.resourceId,
      place: onMachine ? 'machine' : 'queue',
      progress: onMachine ? progress : 0,
      typeId: slice.parts.find((part) => part.id === operation.partId)?.typeId ?? '',
    });
  }

  const machines: ScrubMachine[] = machineIds.map((id) => {
    const sitting = parts.filter((part) => part.place === 'machine' && part.resourceId === id);
    const resource = slice.resources.find((item) => item.id === id);
    return {
      id,
      ...(resource === undefined ? {} : { name: resource.typeName }),
      partIds: sitting.map((part) => part.partId),
      free: sitting.length === 0,
    };
  });

  const batches: ScrubBatch[] = slice.batches.map((batch) => ({
    batchId: batch.id,
    qty: batch.qty,
  }));

  return { minute, batches, parts, machines, done: {} };
}
