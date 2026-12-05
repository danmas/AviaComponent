/**
 * Типы деталей: маршрут принадлежит типу.
 *
 * Экран показывает типы и маршрут внутри каждого. Правка идёт в черновике и
 * уходит на сервер только по кнопке «сохранить»: сервер проверяет каталог до
 * записи и отказывает с причиной, если маршрут рассогласован.
 *
 * Расчётного сюда не тянем: цена — дело кабинета. Здесь только «какой путь у
 * детали» и «сколько она стоит на участке».
 */
import { useEffect, useMemo, useState } from 'react';

import type { ScreenParams } from '../lib/params.ts';
import { ScreenTabs } from './ScreenTabs.tsx';
import { loadCatalog, saveCatalog, type CatalogStep, type CatalogType } from '../lib/catalog.ts';
import { ROUTE_STEPS } from '../lib/game.ts';
import type { PlayState, ScreenId } from '../lib/session.ts';

interface ShellProps {
  readonly play: PlayState;
  readonly params: ScreenParams;
  readonly onScreen: (screen: ScreenId) => void;
}

/** Подписи классов участков: в каталоге они латиницей, на экране — по-русски. */
const CLASS_LABEL: Record<string, string> = {
  discrete: 'станок',
  charge: 'печь',
  personnel: 'человек',
  cooperation: 'смежник',
};

/** Название участка: в каталоге лежит id, на экране нужно имя. */
function areaLabel(areaId: string): string {
  return ROUTE_STEPS.find((step) => step.areaId === areaId)?.areaName ?? areaId;
}

function classLabel(value: string | null): string {
  if (value === null) {
    return 'склад';
  }
  return CLASS_LABEL[value] ?? value;
}

/** Минуты в понятную длительность: 1440 → «24 ч», 90 → «1 ч 30 мин». */
function durationText(minutes: number): string {
  if (minutes <= 0) {
    return '—';
  }
  const hours = Math.floor(minutes / 60);
  const rest = minutes % 60;
  if (hours === 0) {
    return `${rest} мин`;
  }
  return rest === 0 ? `${hours} ч` : `${hours} ч ${rest} мин`;
}

/** Сумма норм маршрута — грубая мера «сколько путь занимает». */
function routeMinutes(route: readonly CatalogStep[]): number {
  return route.reduce((sum, step) => sum + (step.machineClass === 'charge' ? step.baseMinutes : step.baseMinutes), 0);
}

function TypeCard(props: {
  readonly type: CatalogType;
  readonly edited: boolean;
  readonly onNorm: (areaId: string, minutes: number) => void;
}): JSX.Element {
  const total = routeMinutes(props.type.route);
  return (
    <article className="type-card" data-type={props.type.id} data-edited={props.edited ? 'true' : 'false'}>
      <header className="type-head">
        <h2>{props.type.name}</h2>
        <span className="ink-faint" data-block="type-id">{props.type.id}</span>
        <span className="type-total" data-block="type-total">{durationText(total)} по маршруту</span>
      </header>
      <table className="areas-table">
        <thead>
          <tr>
            <th>шаг</th>
            <th>участок</th>
            <th>класс</th>
            <th>норма на деталь</th>
          </tr>
        </thead>
        <tbody>
          {props.type.route.map((step, index) => (
            <tr key={`${props.type.id}-${step.areaId}`} data-step={index + 1} data-area={step.areaId}>
              <td>{index + 1}</td>
              <td>{areaLabel(step.areaId)}</td>
              <td className="ink-faint">{classLabel(step.machineClass)}</td>
              <td>
                {/* Правка нормы: единственное, что меняет цену и срок. */}
                <input
                  type="number"
                  min={0}
                  step={1}
                  value={step.baseMinutes}
                  data-norm={step.areaId}
                  onChange={(event) => props.onNorm(step.areaId, Number(event.target.value))}
                />
                <span className="ink-faint"> {durationText(step.baseMinutes)}</span>
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </article>
  );
}

export function TypesScreen(props: ShellProps): JSX.Element {
  const [types, setTypes] = useState<readonly CatalogType[] | null>(null);
  const [source, setSource] = useState<'file' | 'default'>('default');
  const [error, setError] = useState<string | null>(null);
  const [saved, setSaved] = useState<string | null>(null);
  // Черновик считается изменённым только после первой правки: иначе на чистом
  // каталоге экран писал «есть несохранённые правки» сразу при открытии.
  const [touched, setTouched] = useState(false);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    let alive = true;
    void (async () => {
      try {
        const catalog = await loadCatalog();
        if (alive) {
          setTypes(catalog.types);
          setSource(catalog.source);
          setError(null);
        }
      } catch (caught: unknown) {
        if (alive) {
          setError(caught instanceof Error ? caught.message : 'Каталог недоступен');
        }
      }
    })();
    return () => {
      alive = false;
    };
  }, []);

  const dirty = useMemo(() => touched && saved === null, [touched, saved]);

  function changeNorm(typeId: string, areaId: string, minutes: number): void {
    setTouched(true);
    setSaved(null);
    setTypes((current) => {
      if (current === null) {
        return current;
      }
      return current.map((type) => {
        if (type.id !== typeId) {
          return type;
        }
        return {
          ...type,
          route: type.route.map((step) => (step.areaId === areaId ? { ...step, baseMinutes: minutes } : step)),
        };
      });
    });
  }

  async function save(): Promise<void> {
    if (types === null) {
      return;
    }
    setBusy(true);
    try {
      await saveCatalog(types);
      setError(null);
      setSaved('Каталог сохранён');
      setSource('file');
    } catch (caught: unknown) {
      // Причина отказа приходит с сервера — показываем как есть, без «ошибка».
      setError(caught instanceof Error ? caught.message : 'Каталог не сохранён');
      setSaved(null);
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="sheet" data-screen="types" data-source={source}>
      <header className="sheet-head">
        <div>
          <ScreenTabs screen="types" onScreen={props.onScreen} />
          <h1>Типы деталей</h1>
          <p className="sub" data-block="catalog-source">
            {source === 'file' ? 'каталог из файла' : 'каталог по умолчанию'}
            {dirty ? ' · есть несохранённые правки' : ''}
          </p>
        </div>
        <div className="controls">
          <button type="button" onClick={() => void save()} disabled={busy || types === null} data-act="save">
            сохранить
          </button>
        </div>
      </header>

      {error !== null ? <p className="error" data-block="catalog-error">{error}</p> : null}
      {saved !== null ? <p className="hint" data-block="catalog-saved">{saved}</p> : null}
      {types === null ? <p>Читаем каталог…</p> : (
        <section className="type-list">
          {types.map((type) => (
            <TypeCard
              key={type.id}
              type={type}
              edited={dirty}
              onNorm={(areaId, minutes) => changeNorm(type.id, areaId, minutes)}
            />
          ))}
        </section>
      )}
    </div>
  );
}
