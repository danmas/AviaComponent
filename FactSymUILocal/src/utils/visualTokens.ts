import type { PartRuntimeStatus } from '../engine/replayEngine';

export interface TypeVisualStyle {
  accentHex: string;
  bgClass: string;
  borderClass: string;
  textClass: string;
  shortCode: string;
}

const PALETTE: TypeVisualStyle[] = [
  {
    accentHex: '#22d3ee', // Cyan
    bgClass: 'bg-cyan-500/15',
    borderClass: 'border-cyan-400/60',
    textClass: 'text-cyan-300',
    shortCode: 'Т1',
  },
  {
    accentHex: '#38bdf8', // Ice blue
    bgClass: 'bg-sky-500/15',
    borderClass: 'border-sky-400/60',
    textClass: 'text-sky-300',
    shortCode: 'Т2',
  },
  {
    accentHex: '#c084fc', // Violet
    bgClass: 'bg-purple-500/15',
    borderClass: 'border-purple-400/60',
    textClass: 'text-purple-300',
    shortCode: 'Т3',
  },
  {
    accentHex: '#fbbf24', // Amber
    bgClass: 'bg-amber-500/15',
    borderClass: 'border-amber-400/60',
    textClass: 'text-amber-300',
    shortCode: 'Т4',
  },
];

export function getPartTypeStyle(typeId: string, allTypeIds?: string[]): TypeVisualStyle {
  if (allTypeIds && allTypeIds.length > 0) {
    const sorted = [...allTypeIds].sort();
    const idx = sorted.indexOf(typeId);
    if (idx >= 0) {
      return PALETTE[idx % PALETTE.length];
    }
  }
  let hash = 0;
  for (let i = 0; i < typeId.length; i++) {
    hash = (hash * 31 + typeId.charCodeAt(i)) >>> 0;
  }
  return PALETTE[hash % PALETTE.length];
}

/**
 * Calibrated thermal heat color for physical bottleneck & queue load (0..1).
 * Strictly encodes physical load/waiting intensity — never red/green judgment.
 */
export function getHeatColorHex(heat: number): string {
  const h = Math.max(0, Math.min(1, heat));
  if (h < 0.2) return '#1e293b'; // Idle slate
  if (h < 0.45) return '#0891b2'; // Nominal cyan flow
  if (h < 0.7) return '#d97706'; // Queue pressure amber
  return '#ea580c'; // High bottleneck thermal orange
}

export function getHeatBorderStyle(heat: number): string {
  const h = Math.max(0, Math.min(1, heat));
  if (h >= 0.7) return 'border-orange-500/80 shadow-[0_0_24px_rgba(249,115,22,0.22)]';
  if (h >= 0.45) return 'border-amber-500/60 shadow-[0_0_18px_rgba(245,158,11,0.14)]';
  if (h >= 0.2) return 'border-cyan-500/45';
  return 'border-slate-800';
}

export function getStatusLabel(status: PartRuntimeStatus): {
  label: string;
  symbol: string;
  textClass: string;
  barClass: string;
} {
  switch (status) {
    case 'processing':
      return {
        label: 'В обработке',
        symbol: '●',
        textClass: 'text-cyan-300',
        barClass: 'bg-cyan-400',
      };
    case 'queued':
      return {
        label: 'Очередь',
        symbol: '▲',
        textClass: 'text-amber-300',
        barClass: 'bg-amber-400',
      };
    case 'in-transit':
      return {
        label: 'Перемещение',
        symbol: '→',
        textClass: 'text-sky-300',
        barClass: 'bg-sky-400',
      };
    case 'stock':
      return {
        label: 'Склад ГП (ожидание отгрузки)',
        symbol: '◆',
        textClass: 'text-sky-300',
        barClass: 'bg-sky-400',
      };
    case 'picked-up':
      return {
        label: 'Отгружена со склада',
        symbol: '✓',
        textClass: 'text-slate-400',
        barClass: 'bg-slate-500',
      };
    default:
      return {
        label: 'Не запущена',
        symbol: '○',
        textClass: 'text-slate-500',
        barClass: 'bg-slate-700',
      };
  }
}

export function formatRubles(amount: number): string {
  return `${Math.round(amount).toLocaleString('ru-RU')} ₽`;
}
