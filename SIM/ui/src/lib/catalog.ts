/**
 * Каталог типов деталей: чтение и сохранение через api-client.
 *
 * Тип задаёт маршрут — отдельной сущности «маршрут» нет. Экран показывает
 * типы и правит маршрут внутри типа.
 *
 * Собственный fetch здесь запрещён проверкой `check-ui.ts`: приложение
 * разговаривает с сервером только через клиент контракта.
 */
import { client } from './api.ts';
import type { PartTypeRow } from '../../../api-client/types.ts';

export type CatalogStep = PartTypeRow['route'][number];
export type CatalogType = PartTypeRow;

export interface Catalog {
  readonly source: 'file' | 'default';
  readonly types: readonly CatalogType[];
}

export async function loadCatalog(): Promise<Catalog> {
  const body = await client.partTypes();
  return { source: body.source, types: body.types };
}

/** Сохранение. Отказ сервера приходит с причиной — она показывается как есть. */
export async function saveCatalog(types: readonly CatalogType[]): Promise<void> {
  await client.savePartTypes(types);
}
