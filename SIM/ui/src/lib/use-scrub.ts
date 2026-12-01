/**
 * Переезд метки при смене минуты. Таймера нет: минуту задаёт ползунок.
 */
import { useEffect, useRef, useState } from 'react';

import { replaceTravel, travelsBetween, type MinuteFrame, type Travel } from './scrub.ts';

export function useTravel(frame: MinuteFrame | null): readonly Travel[] {
  const prev = useRef<MinuteFrame | null>(null);
  const [motion, setMotion] = useState<readonly Travel[]>([]);
  useEffect(() => {
    if (frame === null) {
      return;
    }
    const before = prev.current;
    prev.current = frame;
    if (before === null) {
      return;
    }
    const next = travelsBetween(before, frame);
    setMotion((current) => replaceTravel(current, next));
  }, [frame]);
  return motion;
}
