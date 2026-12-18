import React, { useEffect, useRef } from 'react';
import { MoneyBags, OrderScene, useOrderIcons } from './OrderPicture';

export type ToastKind = 'accept' | 'launch' | 'ready' | 'payment' | 'refuse';

export interface GameToastItem {
  id: string;
  kind: ToastKind;
  title: string;
  detail: string;
  /** Строки заказа для картинки. Пусто — запасная картинка по виду события. */
  lines?: Array<{ typeId: string; pieces: number }>;
}

const TITLE: Record<ToastKind, string> = {
  accept: 'Заказ принят',
  launch: 'Запущен в цех',
  ready: 'Ждёт покупателя',
  payment: 'Пришли деньги',
  refuse: 'Не вышло',
};

function Picture({ item }: { item: GameToastItem }) {
  const { icons } = useOrderIcons(false);
  if (item.kind === 'payment') {
    return <MoneyBags amount={12000} icons={icons} scale={0.7} compact />;
  }
  if (item.kind === 'refuse') {
    return <span className="text-2xl leading-none">⛔</span>;
  }
  if (item.lines && item.lines.length > 0) {
    return (
      <OrderScene
        lines={item.lines}
        amount={0}
        urgent={false}
        icons={icons}
        scale={0.45}
      />
    );
  }
  const fallback = item.kind === 'ready' ? '📦' : item.kind === 'launch' ? '🏭' : '📜';
  return <span className="text-2xl leading-none">{fallback}</span>;
}

export const GameToasts: React.FC<{
  items: GameToastItem[];
  onDone: (id: string) => void;
  /** Сколько миллисекунд сообщение висит. По умолчанию пять секунд. */
  durationMs?: number;
}> = ({
  items,
  onDone,
  durationMs = 5000,
}) => {
  if (items.length === 0) return null;
  return (
    <div className="fixed top-4 right-4 z-[80] flex flex-col gap-2 w-[280px] pointer-events-none">
      {items.slice(0, 3).map((item) => (
        <Toast key={item.id} item={item} onDone={onDone} durationMs={durationMs} />
      ))}
    </div>
  );
};

const Toast: React.FC<{ item: GameToastItem; onDone: (id: string) => void; durationMs: number }> = ({
  item,
  onDone,
  durationMs,
}) => {
  const onDoneRef = useRef(onDone);
  onDoneRef.current = onDone;
  useEffect(() => {
    // Не вешать таймер на onDone: экран перерисовывается каждую секунду часов,
    // и новая функция сбрасывала бы отсчёт снова и снова — сообщение не уходило.
    const t = window.setTimeout(() => onDoneRef.current(item.id), durationMs);
    return () => window.clearTimeout(t);
  }, [item.id, durationMs]);

  const accent =
    item.kind === 'payment'
      ? 'border-emerald-500/60'
      : item.kind === 'refuse'
        ? 'border-rose-500/60'
        : item.kind === 'ready'
          ? 'border-amber-400/70'
          : 'border-cyan-500/50';

  return (
    <div
      className={`pointer-events-auto flex items-center gap-2.5 rounded-lg border ${accent} bg-[#12151C]/95 px-2.5 py-2 shadow-xl`}
    >
      <div className="w-12 h-12 shrink-0 flex items-center justify-center overflow-hidden rounded bg-[#0B101B]">
        <Picture item={item} />
      </div>
      <div className="min-w-0 flex-1">
        <div className="text-xs font-medium text-slate-100 truncate">{item.title || TITLE[item.kind]}</div>
        <div className="text-[11px] text-slate-400 leading-snug line-clamp-2">{item.detail}</div>
      </div>
      <button
        type="button"
        onClick={() => onDone(item.id)}
        className="shrink-0 self-start text-slate-500 hover:text-slate-200 text-sm leading-none px-0.5"
        title="Закрыть"
        aria-label="Закрыть"
      >
        ×
      </button>
    </div>
  );
};
