/**
 * Переезд метки при смене кадра. Внутри кадра метка стоит:
 * через 300 мс переезд заканчивается и остаётся статичная метка на связи.
 */
import { useEffect, useRef, useState } from 'react';

import { TRAVEL_MS, replaceTravel, travelsBetween, type MinuteFrame, type Travel } from './scrub.ts';

export function useTravel(frame: MinuteFrame | null): readonly Travel[] {
  const prev = useRef<MinuteFrame | null>(null);
  const [motion, setMotion] = useState<readonly Travel[]>([]);
  useEffect(() => {
    if (frame === null) {
      return undefined;
    }
    const before = prev.current;
    prev.current = frame;
    if (before === null) {
      return undefined;
    }
    const next = travelsBetween(before, frame);
    setMotion(replaceTravel([], next));
    if (next.length === 0) {
      return undefined;
    }
    const timer = globalThis.setTimeout(() => setMotion([]), TRAVEL_MS);
    return () => {
      globalThis.clearTimeout(timer);
    };
  }, [frame]);
  return motion;
}
