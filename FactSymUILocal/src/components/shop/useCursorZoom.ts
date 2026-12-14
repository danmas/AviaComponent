import { useEffect, useRef, type RefObject } from 'react';

/**
 * Колёсико зумит только схему и держит под курсором ту же точку чертежа.
 * Слушатель не passive: иначе браузер зумит или прокручивает всю страницу.
 */
export function useCursorZoom(
  viewportRef: RefObject<HTMLDivElement | null>,
  zoom: number,
  pan: { x: number; y: number },
  setZoom: (zoom: number) => void,
  setPan: (pan: { x: number; y: number }) => void,
  min: number,
  max: number,
): void {
  const zoomRef = useRef(zoom);
  const panRef = useRef(pan);
  zoomRef.current = zoom;
  panRef.current = pan;

  useEffect(() => {
    const el = viewportRef.current;
    if (!el) return;
    const onWheel = (event: WheelEvent) => {
      event.preventDefault();
      const rect = el.getBoundingClientRect();
      const mx = event.clientX - rect.left;
      const my = event.clientY - rect.top;
      const z = zoomRef.current;
      const p = panRef.current;
      const dy = event.deltaMode === 1 ? event.deltaY * 16 : event.deltaY;
      const next = Math.min(max, Math.max(min, z * Math.exp(-dy * 0.0016)));
      if (next === z) return;
      const cx = (mx - p.x) / z;
      const cy = (my - p.y) / z;
      const nextPan = { x: mx - cx * next, y: my - cy * next };
      zoomRef.current = next;
      panRef.current = nextPan;
      setZoom(next);
      setPan(nextPan);
    };
    el.addEventListener('wheel', onWheel, { passive: false });
    return () => el.removeEventListener('wheel', onWheel);
  }, [viewportRef, setZoom, setPan, min, max]);
}
