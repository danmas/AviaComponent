/**
 * Этап подготовки на своде и трёх рабочих местах.
 * Среза цеха здесь нет: очереди и станки роли не показывают.
 */
import type { RolesResponse, SessionResponse } from '../../../api-client/types.ts';

export interface PreparationRow {
  readonly orderId: string;
  readonly stage: string;
  readonly label: string;
}

export function preparationRows(summary: SessionResponse['summary']): readonly PreparationRow[] {
  return summary.preparation.map((row) => ({
    orderId: row.orderId,
    stage: row.stage,
    label: row.label,
  }));
}

export interface DeskOrder {
  readonly id: string;
  readonly label: string;
  readonly duty: string;
}

export interface Workplaces {
  readonly technologist: readonly DeskOrder[];
  readonly normer: readonly DeskOrder[];
  readonly pdo: readonly DeskOrder[];
}

type DeskRole = 'technologist' | 'normer' | 'pdo';

export function deskDuty(role: DeskRole, stage: string): string {
  if (role === 'technologist') {
    if (stage === 'received') {
      return 'сначала приём ПДО';
    }
    if (stage === 'in-structure') {
      return 'закрыть структуру';
    }
    if (stage === 'in-route') {
      return 'согласовать ТП';
    }
    return 'структура и ТП закрыты';
  }
  if (role === 'normer') {
    if (stage === 'in-norms') {
      return 'проставить нормы';
    }
    if (stage === 'received' || stage === 'in-structure' || stage === 'in-route') {
      return 'нормирование ещё закрыто';
    }
    return 'нормы закрыты';
  }
  if (stage === 'received') {
    return 'принять заявку';
  }
  if (stage === 'ready') {
    return 'запустить';
  }
  if (stage === 'in-production') {
    return 'запуск уже был';
  }
  return 'запуск ещё закрыт';
}

export function workplacesOf(roles: {
  readonly records: readonly {
    readonly kind: string;
    readonly ref: string;
    readonly stage?: string;
    readonly stageLabel?: string;
  }[];
}): Workplaces {
  const orders = roles.records.filter((row) => row.kind === 'order');
  function desk(role: DeskRole): DeskOrder[] {
    return orders.map((row) => ({
      id: row.ref,
      label: row.stageLabel ?? row.stage ?? '',
      duty: deskDuty(role, row.stage ?? ''),
    }));
  }
  return {
    technologist: desk('technologist'),
    normer: desk('normer'),
    pdo: desk('pdo'),
  };
}

export interface WorkClient {
  session(id: string, shift?: number): Promise<SessionResponse>;
  roles(id: string, shift?: number): Promise<RolesResponse>;
}

export interface WorkLoad {
  readonly session: SessionResponse;
  readonly roles: RolesResponse;
  readonly desks: Workplaces;
}

export async function loadWork(api: WorkClient, sessionId: string, shift: number): Promise<WorkLoad> {
  const [session, roles] = await Promise.all([
    api.session(sessionId, shift),
    api.roles(sessionId, shift),
  ]);
  return { session, roles, desks: workplacesOf(roles) };
}
