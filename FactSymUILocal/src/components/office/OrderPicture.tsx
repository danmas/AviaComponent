import { useEffect, useState } from 'react';
import moneySmall from '../../assets/images/lite/orders/money-small.jpg';
import moneyMid from '../../assets/images/lite/orders/money-mid.jpg';
import moneyLarge from '../../assets/images/lite/orders/money-large.jpg';
import partBushing from '../../assets/images/lite/orders/part-bushing.jpg';
import partShaft from '../../assets/images/lite/orders/part-shaft.jpg';
import partHousing from '../../assets/images/lite/orders/part-housing.jpg';
import urgentSeal from '../../assets/images/lite/orders/urgent-seal.jpg';
import procTurn from '../../assets/images/lite/orders/proc-turn.jpg';
import procMill from '../../assets/images/lite/orders/proc-mill.jpg';
import procHeat from '../../assets/images/lite/orders/proc-heat.jpg';
import procBench from '../../assets/images/lite/orders/proc-bench.jpg';
import procInspect from '../../assets/images/lite/orders/proc-inspect.jpg';

export type OrderIconSet = {
  moneySmall: string;
  moneyMid: string;
  moneyLarge: string;
  partBushing: string;
  partShaft: string;
  partHousing: string;
  urgentSeal: string;
  procTurn: string;
  procMill: string;
  procHeat: string;
  procBench: string;
  procInspect: string;
};

const liteIcons: OrderIconSet = {
  moneySmall,
  moneyMid,
  moneyLarge,
  partBushing,
  partShaft,
  partHousing,
  urgentSeal,
  procTurn,
  procMill,
  procHeat,
  procBench,
  procInspect,
};

/** Маленькие сразу. Большие — отдельным куском, только если их включили. */
export function useOrderIcons(large: boolean): { icons: OrderIconSet; scale: number } {
  const [icons, setIcons] = useState<OrderIconSet>(liteIcons);
  useEffect(() => {
    if (!large) {
      setIcons(liteIcons);
      return;
    }
    let alive = true;
    void import('./orderPicturesLarge').then((mod) => {
      if (alive) setIcons(mod.largeIcons);
    });
    return () => {
      alive = false;
    };
  }, [large]);
  return { icons, scale: large ? 1.7 : 1 };
}

/** Операции, которые игрок отличает взглядом. Порядок — ход детали по цеху. */
const PROCESS_STEPS: ReadonlyArray<{
  id: string;
  title: string;
  pick: keyof OrderIconSet;
  test: RegExp;
}> = [
  { id: 'turn', title: 'Токарка', pick: 'procTurn', test: /токар|area-cnc-turn|cnc-turn/i },
  { id: 'mill', title: 'Фреза', pick: 'procMill', test: /фрез|area-mill/i },
  { id: 'heat', title: 'Термо', pick: 'procHeat', test: /термо|печ|area-heat/i },
  { id: 'bench', title: 'Слесарка', pick: 'procBench', test: /слесар|area-bench/i },
  { id: 'inspect', title: 'Контроль', pick: 'procInspect', test: /контрол|испыта|area-test|area-final/i },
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

function partPicture(typeId: string, icons: OrderIconSet): string {
  const key = typeId.toLowerCase();
  if (key.includes('3') || key.includes('втул')) return icons.partBushing;
  if (key.includes('2') || key.includes('корп')) return icons.partHousing;
  return icons.partShaft;
}

/** Шаги цеха по маршрутам строк заказа. Повтор операции не дублируется. */
export function processOf(
  typeIds: readonly string[],
  icons: OrderIconSet,
  routes?: ReadonlyMap<string, readonly string[]>,
): ReadonlyArray<{ id: string; title: string; src: string }> {
  const tokens: string[] = [];
  for (const typeId of typeIds) {
    const route = routes?.get(typeId) ?? KNOWN_ROUTES[typeId];
    if (route) tokens.push(...route);
    else tokens.push(typeId);
  }
  return PROCESS_STEPS.filter((step) => tokens.some((token) => step.test.test(token))).map((step) => ({
    id: step.id,
    title: step.title,
    src: icons[step.pick],
  }));
}

/** Чем больше сумма, тем крупнее мешок и тем их больше. */
export function moneyBags(amount: number, icons: OrderIconSet, scale = 1): { src: string; count: number; px: number } {
  const src = amount < 6000 ? icons.moneySmall : amount < 18000 ? icons.moneyMid : icons.moneyLarge;
  const count = amount < 10000 ? 1 : amount < 28000 ? 2 : 3;
  const px = Math.round((amount < 6000 ? 40 : amount < 18000 ? 52 : 68) * scale);
  return { src, count, px };
}

export function MoneyBags({
  amount,
  title,
  compact = false,
  icons,
  scale = 1,
}: {
  amount: number;
  title?: string;
  compact?: boolean;
  icons: OrderIconSet;
  scale?: number;
}) {
  const bags = moneyBags(amount, icons, scale);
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
  icons,
  scale = 1,
}: {
  lines: ReadonlyArray<{ typeId: string; pieces: number }>;
  routes?: ReadonlyMap<string, readonly string[]>;
  amount: number;
  urgent: boolean;
  icons: OrderIconSet;
  scale?: number;
}) {
  const steps = processOf(lines.map((line) => line.typeId), icons, routes);
  const px = Math.round(56 * scale);
  const seal = Math.round(52 * scale);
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
              style={{ width: px, height: px }}
            />
          ))
        : lines.map((line) => (
            <img
              key={line.typeId}
              src={partPicture(line.typeId, icons)}
              alt=""
              title={line.typeId}
              className="rounded-md object-cover shadow-sm"
              style={{ width: px, height: px }}
            />
          ))}
      <MoneyBags amount={amount} icons={icons} scale={scale} />
      {urgent && (
        <img
          src={icons.urgentSeal}
          alt="Срочно"
          title="Горячий срок"
          className="rounded-md object-cover shadow-sm ring-2 ring-orange-500/70"
          style={{ width: seal, height: seal }}
        />
      )}
    </div>
  );
}