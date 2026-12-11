import React from 'react';
import type { Finance } from '../../types/sim';

interface Props {
  finance?: Finance;
  /** Текущая минута прокрутки. Записи после неё скрыты. */
  minute?: number;
  /** Максимум записей ленты на экране. */
  maxRows?: number;
}

const REASON_LABEL: Record<string, string> = {
  payment: 'Оплата',
  material: 'Материал',
  purchase: 'Покупка',
  upgrade: 'Апгрейд',
  overhead: 'Накладные',
  penalty: 'Штраф',
};

export function FinanceView({ finance, minute, maxRows = 40 }: Props) {
  if (!finance) {
    return (
      <div className="p-6 text-slate-400 text-sm">
        Финансовых данных в этом фильме нет.
      </div>
    );
  }

  const { ledger, summary } = finance;
  // Срез по минуте прокрутки: записи после текущей минуты ещё не наступили.
  const visible = minute === undefined
    ? ledger
    : ledger.filter((line) => line.at <= minute);
  const shown = visible.slice(-maxRows);
  const hidden = visible.length - shown.length;
  // Сводка по видимому срезу, а не по всему фильму.
  const slicedIncome = visible.filter((l) => l.amount > 0).reduce((s, l) => s + l.amount, 0);
  const slicedExpense = visible.filter((l) => l.amount < 0).reduce((s, l) => s + Math.abs(l.amount), 0);
  const slicedBalance = visible.length > 0 ? visible[visible.length - 1]!.balance : summary.opening;
  const slicedByReason: Record<string, number> = {};
  for (const line of visible) {
    slicedByReason[line.reason] = (slicedByReason[line.reason] ?? 0) + Math.abs(line.amount);
  }

  // Простой SVG-график остатка
  const points = visible.map((line, i) => ({
    x: i,
    y: line.balance,
    at: line.at,
  }));
  const maxY = Math.max(...points.map((p) => p.y), summary.opening, 1);
  const minY = Math.min(...points.map((p) => p.y), summary.opening, 0);
  const range = Math.max(1, maxY - minY);
  const w = 600;
  const h = 160;
  const path = points
    .map((p, i) => {
      const x = (i / Math.max(1, points.length - 1)) * w;
      const y = h - ((p.y - minY) / range) * (h - 10) - 5;
      return `${i === 0 ? 'M' : 'L'}${x.toFixed(1)},${y.toFixed(1)}`;
    })
    .join(' ');

  return (
    <div className="p-4 space-y-4 text-sm">
      <h2 className="text-lg font-semibold text-slate-100">Финансы</h2>

      {/* Сводка */}
      <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
        <div className="bg-slate-900/60 border border-slate-800 p-2 rounded">
          <div className="text-[10px] text-slate-500">Начальный</div>
          <div className="font-mono">{summary.opening}</div>
        </div>
        <div className="bg-slate-900/60 border border-slate-800 p-2 rounded">
          <div className="text-[10px] text-slate-500">Приход</div>
          <div className="font-mono text-emerald-400">+{slicedIncome}</div>
        </div>
        <div className="bg-slate-900/60 border border-slate-800 p-2 rounded">
          <div className="text-[10px] text-slate-500">Расход</div>
          <div className="font-mono text-rose-400">−{slicedExpense}</div>
        </div>
        <div className="bg-slate-900/60 border border-slate-800 p-2 rounded">
          <div className="text-[10px] text-slate-500">Остаток</div>
          <div className="font-mono">
            {slicedBalance}
          </div>
        </div>
      </div>

      {/* byReason */}
      <div className="flex flex-wrap gap-2 text-xs">
        {Object.entries(slicedByReason).map(([reason, sum]) => (
          <span key={reason} className="bg-slate-800/80 px-2 py-0.5 rounded">
            {REASON_LABEL[reason] ?? reason}: {sum}
          </span>
        ))}
      </div>

      {/* График */}
      <div className="bg-slate-900/40 border border-slate-800 rounded p-2">
        <div className="text-[10px] text-slate-500 mb-1">Остаток во времени</div>
        <svg viewBox={`0 0 ${w} ${h}`} className="w-full h-40">
          <path d={path} fill="none" stroke="#22d3ee" strokeWidth="1.5" />
        </svg>
      </div>

      {/* Лента */}
      <div>
        <div className="text-xs text-slate-400 mb-1">
          Движения: до этой минуты {visible.length} из {ledger.length} всего
          {hidden > 0 ? ` (показано ${shown.length}, скрыто ${hidden} ранних)` : ''}
        </div>
        <div className="overflow-auto max-h-80 border border-slate-800 rounded">
          <table className="w-full text-xs">
            <thead className="bg-slate-900 sticky top-0">
              <tr className="text-slate-500 text-left">
                <th className="p-1.5">Мин</th>
                <th className="p-1.5">Сумма</th>
                <th className="p-1.5">Причина</th>
                <th className="p-1.5">Ссылка</th>
                <th className="p-1.5">Остаток</th>
              </tr>
            </thead>
            <tbody>
              {shown.map((line, i) => (
                <tr key={i} className="border-t border-slate-800/60">
                  <td className="p-1.5 font-mono">{line.at}</td>
                  <td
                    className={`p-1.5 font-mono ${
                      line.amount > 0 ? 'text-emerald-400' : 'text-rose-400'
                    }`}
                  >
                    {line.amount > 0 ? '+' : ''}
                    {line.amount}
                  </td>
                  <td className="p-1.5">{REASON_LABEL[line.reason] ?? line.reason}</td>
                  <td className="p-1.5 text-slate-400 truncate max-w-[120px]">{line.ref}</td>
                  <td className="p-1.5 font-mono">{line.balance}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
}
