/**
 * Каталог типов деталей: чтение и сохранение через api-client.
 *
 * Тип задаёт маршрут — отдельной сущности «маршрут» нет. Экран показывает
 * типы и правит маршрут внутри типа.
 *
 * Типы берутся из схемы контракта, а не пишутся руками: ручная копия типа
 * расходится со схемой при первом же изменении ответа.
 */
import { client } from './api.ts';
import type { PartTypesResponse } from '../../../api-client/types.ts';

export type CatalogType = PartTypesResponse['types'][number];
export type CatalogStep = CatalogType['route'][number];

export interface Catalog {
  /** Откуда взят каталог: файл после правки или константа стенда. */
  readonly source: 'file' | 'default';
  readonly types: readonly CatalogType[];
}

export async function loadCatalog(): Promise<Catalog> {
  const body = await client.partTypes();
  return {
    // Схема отдаёт строку; значение вне двух известных — считаем умолчанием.
    source: body.source === 'file' ? 'file' : 'default',
    types: body.types,
  };
}

/** Сохранение. Отказ сервера приходит с причиной — она показывается как есть. */
export async function saveCatalog(types: readonly CatalogType[]): Promise<void> {
  await client.savePartTypes(types);
}
