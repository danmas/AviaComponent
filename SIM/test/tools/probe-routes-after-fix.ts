/**
 * Замер ДО правки: сколько дорожек нарисуется, если свести типы каталога и рынка.
 * Считает по правилам liveRoutes + routeEdges из GameIsometricShopView.
 */
import { buildApp } from '../../api/server.ts';
import { pathV1 } from '../../api/version.ts';
import { MARKET_PART_TYPES } from '../../plant/catalog.ts';

const app = await buildApp();

// Типы каталога (то, что видит UI через /part-types)
const pts = (await app.inject({ method: 'GET', url: pathV1('/part-types') })).json() as any;
const catalogTypes: any[] = pts.types ?? [];
const catalogIds = new Set(catalogTypes.map((t) => t.id));

console.log('=== КАТАЛОГ (/part-types) ===');
console.log(`типов: ${catalogTypes.length}, id: ${JSON.stringify([...catalogIds].slice(0, 5))}`);

console.log('\n=== РЫНОК (MARKET_PART_TYPES) ===');
console.log(`типов: ${MARKET_PART_TYPES.length}`);
const marketIds = MARKET_PART_TYPES.map((t) => t.id);
console.log(`id: ${JSON.stringify(marketIds)}`);

// Считаем дорожки для рынка: рёбра = пары соседних участков в маршруте
const areasRes = (await app.inject({ method: 'GET', url: pathV1('/areas') })).json() as any;
const areaStep = new Map<string, number>();
for (const a of areasRes.areas ?? []) areaStep.set(a.areaId, a.routeStep);

function edgesOf(route: readonly { areaId: string }[]): string[] {
  const out: string[] = [];
  for (let i = 0; i < route.length - 1; i += 1) out.push(`${route[i]!.areaId}__${route[i + 1]!.areaId}`);
  return out;
}

console.log('\n=== ДОРОЖКИ, ЕСЛИ БРАТЬ ТИПЫ РЫНКА ===');
const allEdges = new Set<string>();
const edgesByType = new Map<string, string[]>();
for (const t of MARKET_PART_TYPES) {
  const e = edgesOf(t.route);
  edgesByType.set(t.id, e);
  for (const x of e) allEdges.add(x);
  const bypass = e.filter((key) => {
    const [f, to] = key.split('__');
    return Math.abs((areaStep.get(to!) ?? 0) - (areaStep.get(f!) ?? 0)) > 1;
  });
  console.log(`  ${t.id} «${t.name}»: ${t.route.length} шагов, ${e.length} рёбер` + (bypass.length ? `, обходов ${bypass.length}` : ''));
}
console.log(`\nвсего уникальных рёбер (дорожек): ${allEdges.size}`);

console.log('\n=== ДОРОЖКИ ПО ТЕКУЩЕМУ КОДУ (типы каталога) ===');
const curEdges = new Set<string>();
for (const t of catalogTypes) for (const x of edgesOf(t.route ?? [])) curEdges.add(x);
console.log(`типов в каталоге: ${catalogTypes.length}, рёбер: ${curEdges.size}`);

console.log('\n=== СОВПАДЕНИЕ ===');
const overlap = marketIds.filter((id) => catalogIds.has(id));
console.log(`типов рынка, найденных в каталоге: ${overlap.length} из ${marketIds.length}`);
console.log(`потеряно дорожек: ${allEdges.size - curEdges.size > 0 ? allEdges.size : 0} → фактически рисуется ${overlap.length === 0 ? 'НОЛЬ' : 'часть'}`);

// Сколько типов реально встретится в партии с рынком
const created = await app.inject({
  method: 'POST', url: pathV1('/sessions'),
  payload: { seed: 42, level: 'clean', overlay: 'incoming', endless: true, market: true, openingBalance: 300000 },
});
const id = (created.json() as any).id;
const office = (await app.inject({ method: 'GET', url: pathV1(`/sessions/${id}/office`) })).json() as any;
const offerTypes = new Set<string>();
for (const o of office.offers ?? []) for (const l of o.lines ?? []) offerTypes.add(l.typeId);
console.log(`\nтипов в офферах партии: ${offerTypes.size} → ${JSON.stringify([...offerTypes])}`);
await app.close();
