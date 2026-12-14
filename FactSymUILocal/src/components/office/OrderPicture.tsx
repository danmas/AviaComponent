import moneySmall from '../../assets/images/orders/money-small.jpg';
import moneyMid from '../../assets/images/orders/money-mid.jpg';
import moneyLarge from '../../assets/images/orders/money-large.jpg';
import partBushing from '../../assets/images/orders/part-bushing.jpg';
import partShaft from '../../assets/images/orders/part-shaft.jpg';
import partHousing from '../../assets/images/orders/part-housing.jpg';
import urgentSeal from '../../assets/images/orders/urgent-seal.jpg';
import procTurn from '../../assets/images/orders/proc-turn.jpg';
import procMill from '../../assets/images/orders/proc-mill.jpg';
import procHeat from '../../assets/images/orders/proc-heat.jpg';
import procBench from '../../assets/images/orders/proc-bench.jpg';
import procInspect from '../../assets/images/orders/proc-inspect.jpg';

/** Операции, которые игрок отличает взглядом. Порядок — ход детали по цеху. */
const PROCESS_STEPS: ReadonlyArray<{ id: string; title: string; src: string; test: RegExp }> = [
  { id: 'turn', title: 'Токарка', src: procTurn, test: /токар|area-cnc-turn|cnc-turn/i },
  { id: 'mill', title: 'Фреза', src: procMill, test: /фрез|area-mill/i },
  { id: 'heat', title: 'Термо', src: procHeat, test: /термо|печ|area-heat/i },
  { id: 'bench', title: 'Слесарка', src: procBench, test: /слесар|area-bench/i },
  { id: 'inspect', title: 'Контроль', src: procInspect, test: /контрол|испыта|area-test|area-final/i },
];

/** Запасной маршрут, если каталог типа ещё не пришёл. */
const KNOWN_ROUTES: Readonly<Record<string, readonly string[]>> = {
  'тип-1': ['area-cnc-turn', 'area-mill', 'area-heat', 'area-bench', 'area-test', 'area-final'],
  'тип-2': ['area-cnc-turn', 'area-mill', 'area-bench', 'area-test', 'area-final'],
  'тип-3': ['area-cnc-turn', 'area-heat', 'area-bench', 'area-final'],
  'Т': ['area-cnc-turn'],
  'Ф': ['area-mill'],
  'Т-Ф': ['area-cnc-turn', 'area-mill'],
  'Т-Ф-К': ['area-cnc-turn', 'area-mill', 'area-final'],
  'Т-Ф-Тер': ['area-cnc-turn', 'area-mill', 'area-heat'],
  'Т-Ф-Сл-К': ['area-cnc-turn', 'area-mill', 'area-bench', 'area-final'],
  'Т-Ф-Тер-Сл-К': ['area-cnc-turn', 'area-mill', 'area-heat', 'area-bench', 'area-final'],
  'Т-Ф-Тер-Сл-Исп-К': ['area-cnc-turn', 'area-mill', 'area-heat', 'area-bench', 'area-test', 'area-final'],
};

function partPicture(typeId: string): string {
  const key = typeId.toLowerCase();
  if (key.includes('3') || key.includes('втул')) return partBushing;
  if (key.includes('2') || key.includes('корп')) return partHousing;
  return partShaft;
}

/** Шаги цеха по маршрутам строк заказа. Повтор операции не дублируется. */
export function processOf(
  typeIds: readonly string[],
  routes?: ReadonlyMap<string, readonly string[]>,
): ReadonlyArray<{ id: string; title: string; src: string }> {
  const tokens: string[] = [];
  for (const typeId of typeIds) {
    const route = routes?.get(typeId) ?? KNOWN_ROUTES[typeId];
    if (route) tokens.push(...route);
    else tokens.push(typeId);
  }
  return PROCESS_STEPS.filter((step) => tokens.some((token) => step.test.test(token)));
}

/** Чем больше сумма, тем крупнее мешок и тем их больше. */
export function moneyBags(amount: number): { src: string; count: number; px: number } {
  const src = amount < 6000 ? moneySmall : amount < 18000 ? moneyMid : moneyLarge;
  const count = amount < 10000 ? 1 : amount < 28000 ? 2 : 3;
  const px = amount < 6000 ? 40 : amount < 18000 ? 52 : 68;
  return { src, count, px };
}

export function MoneyBags({ amount, title, compact = false }: { amount: number; title?: string; compact?: boolean }) {
  const bags = moneyBags(amount);
  const count = compact ? 1 : bags.count;
  const px = compact ? Math.round(bags.px * 0.55) : bags.px;
  return (
    <span className="inline-flex items-end" title={title}>
      {Array.from({ length: count }, (_, i) => (
        <img
          key={i}
          src={bags.src}
          alt=""
          className="rounded-md object-cover shadow-sm"
          style={{ width: px, height: px, marginLeft: i === 0 ? 0 : -px * 0.35 }}
        />
      ))}
    </span>
  );
}

export function OrderScene({
  lines,
  routes,
  amount,
  urgent,
}: {
  lines: ReadonlyArray<{ typeId: string; pieces: number }>;
  routes?: ReadonlyMap<string, readonly string[]>;
  amount: number;
  urgent: boolean;
}) {
  const steps = processOf(lines.map((line) => line.typeId), routes);
  return (
    <div className="flex items-end gap-1.5 flex-wrap">
      {steps.length > 0
        ? steps.map((step) => (
            <img
              key={step.id}
              src={step.src}
              alt=""
              title={step.title}
              className={`rounded-md object-cover shadow-sm ${
                step.id === 'heat' ? 'ring-2 ring-orange-500/80' : ''
              }`}
              style={{ width: 56, height: 56 }}
            />
          ))
        : lines.map((line) => (
            <img
              key={line.typeId}
              src={partPicture(line.typeId)}
              alt=""
              title={line.typeId}
              className="rounded-md object-cover shadow-sm"
              style={{ width: 56, height: 56 }}
            />
          ))}
      <MoneyBags amount={amount} />
      {urgent && (
        <img
          src={urgentSeal}
          alt="Срочно"
          title="Горячий срок"
          className="rounded-md object-cover shadow-sm ring-2 ring-orange-500/70"
          style={{ width: 52, height: 52 }}
        />
      )}
    </div>
  );
}
