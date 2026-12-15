import { useEffect, useRef, useState } from 'react';

/** Сколько реальных секунд деталь едет между участками. Не зависит от темпа игры. */
export const FLIGHT_MS = 5500;

export interface FlyingPart {
  partId: string;
  fromAreaId: string;
  toAreaId: string;
  typeId: string;
  typeName: string;
  startedAt: number;
}

export interface AreaPart {
  partId: string;
  areaId: string;
  typeId: string;
  typeName: string;
}

/**
 * Полёт по смене участка, а не по статусу «в пути».
 *
 * Движок помечает деталь «в пути» только первые 8 игровых минут после
 * перехода. На быстром темпе этот миг уже прошёл к следующему кадру, и на
 * схеме ничего не едет. Здесь сравниваем участок детали с прошлым кадром:
 * сменился — тележка едет 5,5 реальных секунд, темп игры не влияет.
 */
export function useFlyingParts(parts: readonly AreaPart[]): {
  flying: FlyingPart[];
  progress: (partId: string) => number;
} {
  const lastArea = useRef<Map<string, string>>(new Map());
  const held = useRef<Map<string, FlyingPart>>(new Map());
  const primed = useRef(false);
  const [, setTick] = useState(0);

  useEffect(() => {
    const now = Date.now();
    if (!primed.current) {
      for (const part of parts) lastArea.current.set(part.partId, part.areaId);
      primed.current = true;
      return;
    }
    for (const part of parts) {
      const prev = lastArea.current.get(part.partId);
      lastArea.current.set(part.partId, part.areaId);
      if (!prev || prev === part.areaId) continue;
      held.current.set(part.partId, {
        partId: part.partId,
        fromAreaId: prev,
        toAreaId: part.areaId,
        typeId: part.typeId,
        typeName: part.typeName,
        startedAt: now,
      });
    }
    for (const [id, row] of held.current) {
      if (now - row.startedAt > FLIGHT_MS) held.current.delete(id);
    }
    if (held.current.size > 0) setTick((n) => n + 1);
  }, [parts]);

  useEffect(() => {
    let frame = 0;
    const step = () => {
      const now = Date.now();
      let alive = false;
      for (const [id, row] of held.current) {
        if (now - row.startedAt > FLIGHT_MS) held.current.delete(id);
        else alive = true;
      }
      if (alive) {
        setTick((n) => n + 1);
        frame = window.requestAnimationFrame(step);
      }
    };
    frame = window.requestAnimationFrame(step);
    return () => window.cancelAnimationFrame(frame);
  }, [parts]);

  return {
    flying: [...held.current.values()],
    progress: (partId: string) => {
      const row = held.current.get(partId);
      if (!row) return 0.06;
      const t = (Date.now() - row.startedAt) / FLIGHT_MS;
      return Math.max(0.06, Math.min(0.94, t));
    },
  };
}
