/**
 * Справочник цеха для внешнего рисовальщика.
 *
 * Живёт рядом с моделью, а не в `api/`: это вид данных, а не серверный модуль.
 * Граница миров запрещает `run/` импортировать серверное, и справочник нужен
 * и серверу, и сборке фильма.
 *
 * Схема цеха — статичная часть: она нужна до первой партии, чтобы нарисовать
 * участки и станки. Раньше имена жили только внутри среза `game-shop`, а он
 * без взятого заказа пуст: рисовальщик видел пустоту вместо схемы.
 *
 * Здесь только чтение модели. Расчёта нет, эталоны не двигаются.
 */
import { AREAS, MACHINE_TYPES, MACHINES, machineTypeById, type Area, type MachinePassport } from './stand.ts';

/** Подписи классов: в модели латиница, наружу — и латиница, и русская подпись. */
const CLASS_LABEL: Record<string, string> = {
  discrete: 'станок',
  charge: 'печь',
  personnel: 'человек',
  cooperation: 'смежник',
};

export interface AreaRow {
  readonly areaId: string;
  readonly areaName: string;
  /** `processing` — участок обработки, `warehouse` — склад. */
  readonly role: 'processing' | 'warehouse';
  /** Класс станков участка. У склада станков нет — null. */
  readonly machineClass: string | null;
  readonly machineClassLabel: string | null;
  /** Участок сам решает годность: брак возникает здесь. */
  readonly decidesFitness: boolean;
  /** Порядковый номер в маршруте: 1..7. Ноль — участок вне маршрута. */
  readonly routeStep: number;
  readonly evidenceNote: string;
}

export interface ResourceRow {
  readonly id: string;
  readonly areaId: string;
  readonly machineClass: string;
  readonly typeId: string;
  readonly typeName: string;
  /** Множитель скорости обработки. Норму детали не меняет. */
  readonly speed: number;
  /** Ёмкость садки у печи. У остальных классов null. */
  readonly chargePieces: number | null;
}

export interface AreaCatalog {
  readonly areas: readonly AreaRow[];
  readonly resources: readonly ResourceRow[];
}

/**
 * Порядок участков в маршруте. Маршрут живёт в типе детали, но схема цеха
 * рисуется один раз и не зависит от типа: берём порядок из первого типа,
 * который проходит участок.
 */
function routeOrderOf(areaId: string): number {
  // Порядок задан планировкой цеха: маршрут идёт по участкам слева направо.
  const index = AREAS.findIndex((area) => area.areaId === areaId);
  return index < 0 ? 0 : index + 1;
}

function areaRow(area: Area): AreaRow {
  const role = area.role;
  const machineClass = role.role === 'processing' ? role.machineClass : null;
  return {
    areaId: area.areaId,
    areaName: area.areaName,
    role: role.role,
    machineClass,
    machineClassLabel: machineClass === null ? null : (CLASS_LABEL[machineClass] ?? machineClass),
    decidesFitness: area.decidesFitness,
    routeStep: routeOrderOf(area.areaId),
    evidenceNote: area.evidenceNote,
  };
}

function resourceRow(machine: MachinePassport): ResourceRow {
  const type = machineTypeById(machine.typeId);
  return {
    id: machine.id,
    areaId: machine.areaId,
    machineClass: machine.machineClass,
    typeId: machine.typeId,
    typeName: type.name,
    speed: type.speed,
    chargePieces: type.chargePieces,
  };
}

/** Участки цеха. */
export function areaCatalog(): readonly AreaRow[] {
  return AREAS.map(areaRow);
}

/** Станки цеха. */
export function resourceCatalog(): readonly ResourceRow[] {
  return MACHINES.map(resourceRow);
}

/** Справочник целиком: то, что нужно рисовальщику до первой партии. */
export function standCatalog(): AreaCatalog {
  return { areas: areaCatalog(), resources: resourceCatalog() };
}

/** Типы станков отдельно: ёмкость садки и скорость без привязки к станку. */
export function machineTypeCatalog(): readonly {
  readonly id: string;
  readonly name: string;
  readonly speed: number;
  readonly chargePieces: number | null;
}[] {
  return MACHINE_TYPES.map((type) => ({
    id: type.id,
    name: type.name,
    speed: type.speed,
    chargePieces: type.chargePieces,
  }));
}
