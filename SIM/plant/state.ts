import { pieces, type Pieces, type TearOffGround } from '../contract/quantity.ts';
import { instant, type SimInstant } from '../contract/time.ts';
import type { ShopSlice } from '../contract/slices.ts';
import type { AnyQuantity } from '../contract/units.ts';
import {
  AREAS,
  MACHINES,
  areaById,
  assertStandCatalog,
  machineTypeById,
  type MachinePassport,
  type AreaRole,
  type Evidence,
  type MachineClass,
} from './stand.ts';
import type { Part } from './part.ts';

export type MissingGate = 'material' | 'kd' | 'previous';

export type OperationStatus = 'not-ready' | 'ready' | 'running' | 'done';

export type DowntimeReason = 'no-material' | 'no-task' | 'breakdown';

export interface Area {
  readonly id: string;
  readonly name: string;
  readonly role: AreaRole;
  readonly evidence: Evidence;
  readonly evidenceNote: string;
}

export interface Resource {
  readonly id: string;
  readonly areaId: string;
  readonly machineClass: MachineClass;
  /** Название из типа. На срезе и на экране видно его, а не только id. */
  readonly typeId: string;
  readonly typeName: string;
  /**
   * Скорость типа. На норму детали не умножается: длительность берётся
   * из `baseMinutes` шага маршрута.
   */
  readonly speed: number;
  /** Штук в одной садке. Только у класса charge. */
  readonly chargePieces: number | null;
}

export interface PlantBatch {
  readonly id: string;
  readonly orderId: string;
  /** Тип деталей партии. Правило стенда: партия из деталей одного типа. */
  readonly typeId: string;
  readonly qty: Pieces;
  readonly partIds: readonly string[];
  readonly parentId: string | null;
  readonly tearOff: TearOffGround | null;
  /** false только у потомка по ведомости дефекта: его штуки уже в родителе. */
  readonly countsApart: boolean;
  readonly materialReady: boolean;
  readonly designDocReady: boolean;
  /** Минута, на которой партия создана. У стартовых — ноль. Не подменяется нулём у новых. */
  readonly appearedAt: number;
}

export interface PlantOperation {
  readonly id: string;
  readonly partId: string;
  readonly batchId: string;
  readonly areaId: string;
  readonly sequence: number;
  readonly status: OperationStatus;
  readonly missing: readonly MissingGate[];
  /**
   * Момент, когда операция стала готовой к запуску. Пусто, пока хоть одни
   * ворота закрыты. Хранится момент, а не длительность ожидания: длительность
   * растёт при наблюдении, а момент неизменен — только так прошлый срез
   * остаётся тем же самым.
   */
  readonly readyAt: SimInstant | null;
  /**
   * Момент запуска операции на ресурсе. Пусто, пока операция не начата.
   * Нужен, чтобы пролёживание законченного ожидания не росло: у работающей
   * и закрытой операции оно равно `startedAt − readyAt` и дальше не меняется.
   */
  readonly startedAt: SimInstant | null;
  /** Норма на одну деталь этого типа на этом участке. */
  readonly planned: Pieces;
  readonly done: Pieces;
  readonly scrap: Pieces;
  readonly effort: AnyQuantity | null;
  readonly resourceId: string | null;
}

export interface Downtime {
  readonly id: string;
  readonly resourceId: string;
  readonly from: SimInstant;
  readonly until: SimInstant | null;
  readonly reason: DowntimeReason;
}

/** Наблюдаемое состояние цеха. Расчёт показателей Системы его не получает. */
export interface PlantState {
  readonly now: SimInstant;
  readonly areas: readonly Area[];
  readonly resources: readonly Resource[];
  readonly batches: readonly PlantBatch[];
  readonly parts: readonly Part[];
  readonly operations: readonly PlantOperation[];
  readonly downtimes: readonly Downtime[];
}

/**
 * Цех с заданным списком станков. Пустой участок допустим: это игра,
 * где печи ещё нет. Каталог стенда эта функция не проверяет и не меняет.
 */
export function createShopFrom(passports: readonly MachinePassport[], now: SimInstant = instant(0)): PlantState {
  const areas: Area[] = AREAS.map((area) => ({
    id: area.areaId,
    name: area.areaName,
    role: area.role,
    evidence: area.evidence,
    evidenceNote: area.evidenceNote,
  }));
  const seen = new Set<string>();
  const resources: Resource[] = passports.map((passport) => {
    if (seen.has(passport.id)) {
      throw new Error(`Станок «${passport.id}» повторяется.`);
    }
    seen.add(passport.id);
    const area = areaById(passport.areaId);
    if (area.role.role === 'warehouse') {
      throw new Error(`Склад «${area.areaName}» не содержит станков.`);
    }
    if (passport.machineClass !== area.role.machineClass) {
      throw new Error(`Класс станка «${passport.id}» не совпал с классом участка «${area.areaName}».`);
    }
    const type = machineTypeById(passport.typeId);
    if (passport.machineClass === 'charge' && type.chargePieces === null) {
      throw new Error(`У станка «${passport.id}» класса charge нет ёмкости садки.`);
    }
    return {
      id: passport.id,
      areaId: passport.areaId,
      machineClass: passport.machineClass,
      typeId: type.id,
      typeName: type.name,
      speed: type.speed,
      chargePieces: type.chargePieces,
    };
  });
  return {
    now,
    areas,
    resources,
    batches: [],
    operations: [],
    parts: [],
    downtimes: [],
  };
}

export function createShop(now: SimInstant = instant(0)): PlantState {
  assertStandCatalog();
  const areas: Area[] = AREAS.map((area) => ({
    id: area.areaId,
    name: area.areaName,
    role: area.role,
    evidence: area.evidence,
    evidenceNote: area.evidenceNote,
  }));
  // Порядок каталога сохраняется. Движок при обходе сортирует по id сам:
  // перестановка паспортов не меняет, кто какую деталь берёт.
  const resources: Resource[] = MACHINES.map((passport) => {
    const type = machineTypeById(passport.typeId);
    return {
      id: passport.id,
      areaId: passport.areaId,
      machineClass: passport.machineClass,
      typeId: type.id,
      typeName: type.name,
      speed: type.speed,
      chargePieces: type.chargePieces,
    };
  });
  return {
    now,
    areas,
    resources,
    batches: [],
    operations: [],
    parts: [],
    downtimes: [],
  };
}

export function shopSlice(state: PlantState): ShopSlice<PlantState> {
  return { layer: 'shop', reality: state };
}

export function operationVisibleInShop(state: PlantState, operationId: string): boolean {
  return state.operations.some((operation) => operation.id === operationId);
}

export function at(state: PlantState, now: SimInstant): PlantState {
  return { ...state, now };
}

export function addDowntime(state: PlantState, downtime: Downtime): PlantState {
  if (downtime.until !== null && downtime.until <= downtime.from) {
    throw new Error('Конец простоя должен быть позже начала.');
  }
  if (!state.resources.some((resource) => resource.id === downtime.resourceId)) {
    throw new Error('Простой относится к неизвестному ресурсу.');
  }
  return { ...state, downtimes: [...state.downtimes, downtime] };
}

export function resourceDown(state: PlantState, resourceId: string, atTime: SimInstant): boolean {
  return state.downtimes.some((downtime) => {
    if (downtime.resourceId !== resourceId || downtime.from > atTime) {
      return false;
    }
    return downtime.until === null || atTime < downtime.until;
  });
}

export function goodPieces(operation: PlantOperation): Pieces {
  if (operation.scrap > operation.done) {
    throw new Error('В операции брак больше сделанного.');
  }
  return pieces(operation.done - operation.scrap);
}

export interface FurnaceCharge {
  readonly resourceId: string;
  readonly occupied: number;
  readonly capacity: number;
  readonly free: number;
  readonly batchIds: readonly string[];
  /** Строка среза: «занято 8 из 8». */
  readonly line: string;
}

/** Сколько штук сидит в садке. Считается из среза, отдельной записи нет. */
export function furnaceCharges(state: PlantState): readonly FurnaceCharge[] {
  const charges: FurnaceCharge[] = [];
  for (const resource of state.resources) {
    if (resource.chargePieces === null) {
      continue;
    }
    const sitting = state.operations.filter(
      (operation) => operation.resourceId === resource.id && operation.status === 'running',
    );
    const occupied = sitting.reduce((sum, operation) => sum + operation.planned, 0);
    // Партий в садке — по одной записи на партию, а не на деталь: деталей
    // в партии много, и повторять её имя столько же раз незачем.
    const batchIds = [...new Set(sitting.map((operation) => operation.batchId))].sort();
    charges.push({
      resourceId: resource.id,
      occupied,
      capacity: resource.chargePieces,
      free: resource.chargePieces - occupied,
      batchIds,
      line: `занято ${occupied} из ${resource.chargePieces}`,
    });
  }
  return charges;
}

/** Строка среза по операции: сделанное и годное отдельно от плана. */
export function progressLine(operation: PlantOperation): string {
  const good = operation.scrap > operation.done ? 0 : operation.done - operation.scrap;
  return `сделано ${operation.done} из ${operation.planned}, годное ${good}`;
}
