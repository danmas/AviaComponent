import React, { useState } from 'react';
import type { Finance, FinanceLine } from '../../types/sim';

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

const REASON_COLOR: Record<string, string> = {
  payment: '#34d399',
  material: '#f87171',
  purchase: '#fb923c',
  upgrade: '#a78bfa',
  overhead: '#fbbf24',
  penalty: '#f472b6',
};

const LEVEL_COLOR = ['#1e293b', '#1e3a5f', '#1e4d3a', '#4a3a1e', '#3a1e4a'];

function levelAt(ledger: readonly FinanceLine[], at: number): number {
  let level = 1;
  for (const line of ledger) {
    if (line.at > at) break;
    if (line.ref === 'upgrade-office') level += 1;
  }
  return level;
}

export function FinanceView({ finance, minute, maxRows = 40 }: Props) {
  const [hover, setHover] = useState<{ at: number; x: number } | null>(null);

  if (!finance) {
    return (
      <div className="p-6 text-slate-400 text-sm">
        Финансовых данных в этом фильме нет.
      </div>
    );
  }

  const { ledger, summary } = finance;
  const visible = minute === undefined ? ledger : ledger.filter((line) => line.at <= minute);
  const shown = visible.slice(-maxRows);
  const hidden = visible.length - shown.length;

  const slicedIncome = visible.filter((l) => l.amount > 0).reduce((s, l) => s + l.amount, 0);
  const slicedExpense = visible.filter((l) => l.amount < 0).reduce((s, l) => s + Math.abs(l.amount), 0);
  const slicedBalance = visible.length > 0 ? visible[visible.length - 1]!.balance : summary.opening;
  const slicedByReason: Record<string, number> = {};
  for (const line of visible) {
    slicedByReason[line.reason] = (slicedByReason[line.reason] ?? 0) + Math.abs(line.amount);
  }

  const maxAt = visible.length > 0 ? visible[visible.length - 1]!.at : 1;
  const w = 600;
  const h = 220;

  const xOf = (at: number) => (at / Math.max(1, maxAt)) * w;

  // Остаток
  const balPoints = [{ at: 0, y: summary.opening }, ...visible.map((l) => ({ at: l.at, y: l.balance }))];
  const maxBal = Math.max(...balPoints.map((p) => p.y), 1);
  const minBal = Math.min(...balPoints.map((p) => p.y), 0);
  const balRange = Math.max(1, maxBal - minBal);


  // Накопительный приход
  let accIncome = 0;
  const incomePoints = visible
    .filter((l) => l.amount > 0)
    .map((l) => {
      accIncome += l.amount;
      return { at: l.at, y: accIncome };
    });
  const maxIncome = Math.max(...incomePoints.map((p) => p.y), 1);
  const incomePath = incomePoints
    .map((p, i) => {
      const x = xOf(p.at);
      const y = h - (p.y / maxIncome) * (h - 10) - 5;
      return `${i === 0 ? 'M' : 'L'}${x.toFixed(1)},${y.toFixed(1)}`;
    })
    .join(' ');

  // Накопительный расход по причинам
  const expenseReasons = ['material', 'overhead', 'purchase', 'upgrade', 'penalty'];
  const expenseSeries: Record<string, { at: number; y: number }[]> = {};
  const acc: Record<string, number> = {};
  for (const reason of expenseReasons) {
    expenseSeries[reason] = [];
    acc[reason] = 0;
  }
  for (const line of visible) {
    if (line.amount >= 0 || !expenseReasons.includes(line.reason)) continue;
    acc[line.reason] = (acc[line.reason] ?? 0) + Math.abs(line.amount);
    expenseSeries[line.reason]!.push({ at: line.at, y: acc[line.reason]! });
  }
  const maxExpense = Math.max(
    1,
    ...expenseReasons.flatMap((r) => expenseSeries[r]!.map((p) => p.y)),
  );

  const maxScale = Math.max(maxBal, maxIncome, maxExpense, 1);
  const balPathScaled = balPoints
    .map((p, i) => {
      const x = xOf(p.at);
      const y = h - ((p.y - minBal) / Math.max(1, maxBal - minBal)) * (h - 16) - 8;
      return `${i === 0 ? 'M' : 'L'}${x.toFixed(1)},${y.toFixed(1)}`;
    })
    .join(' ');
  const incomePathScaled = incomePoints
    .map((p, i) => {
      const x = xOf(p.at);
      const y = h - (p.y / maxScale) * (h - 16) - 8;
      return `${i === 0 ? 'M' : 'L'}${x.toFixed(1)},${y.toFixed(1)}`;
    })
    .join(' ');


  // Уровень по сменам для фона
  const shiftMinutes = 720;
  const shifts = Math.ceil(maxAt / shiftMinutes) || 1;
  const bands: { x: number; width: number; level: number }[] = [];
  for (let s = 0; s < shifts; s++) {
    const at = s * shiftMinutes;
    const level = levelAt(visible, at);
    bands.push({
      x: xOf(at),
      width: xOf(at + shiftMinutes) - xOf(at),
      level,
    });
  }

  // Маркеры апгрейдов
  const upgrades = visible.filter((l) => l.reason === 'upgrade');

  const onMove = (e: React.MouseEvent<SVGSVGElement>) => {
    const rect = e.currentTarget.getBoundingClientRect();
    const x = ((e.clientX - rect.left) / rect.width) * w;
    const at = Math.round((x / w) * maxAt);
    setHover({ at, x });
  };

  const hoverEvents = hover
    ? visible.filter((l) => Math.abs(l.at - hover.at) < shiftMinutes / 4)
    : [];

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
          <div className="font-mono">{slicedBalance}</div>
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

      {/* Единый график */}
      <div className="bg-slate-900/40 border border-slate-800 rounded p-2 relative">
        <div className="flex items-center justify-between mb-1">
          <div className="text-[10px] text-slate-500">Финансы во времени</div>
          <div className="flex flex-wrap gap-2 text-[10px]">
            <span className="flex items-center gap-1"><span className="w-2 h-2 rounded-full bg-cyan-400" /> Остаток</span>
            <span className="flex items-center gap-1"><span className="w-2 h-2 rounded-full bg-emerald-400" /> Приход</span>
            {expenseReasons.map((r) => (
              <span key={r} className="flex items-center gap-1">
                <span className="w-2 h-2 rounded-full" style={{ background: REASON_COLOR[r] }} />
                {REASON_LABEL[r]}
              </span>
            ))}
          </div>
        </div>
        <svg viewBox={`0 0 ${w} ${h}`} className="w-full h-64" onMouseMove={onMove} onMouseLeave={() => setHover(null)}>
          {bands.map((b, i) => (
            <rect key={i} x={b.x} y={0} width={b.width} height={h} fill={LEVEL_COLOR[(b.level - 1) % LEVEL_COLOR.length]} opacity={0.35} />
          ))}
          {/* Расход по причинам */}
          {expenseReasons.map((reason) => {
            const series = expenseSeries[reason]!;
            if (series.length === 0) return null;
            const path = series
              .map((p, i) => {
                const x = xOf(p.at);
                const y = h - (p.y / maxScale) * (h - 16) - 8;
                return `${i === 0 ? 'M' : 'L'}${x.toFixed(1)},${y.toFixed(1)}`;
              })
              .join(' ');
            return <path key={reason} d={path} fill="none" stroke={REASON_COLOR[reason]} strokeWidth="1.2" opacity={0.85} />;
          })}
          {/* Приход */}
          {incomePath && <path d={incomePathScaled} fill="none" stroke="#34d399" strokeWidth="1.5" />}
          {/* Остаток */}
          <path d={balPathScaled} fill="none" stroke="#22d3ee" strokeWidth="1.8" />
          {/* Маркеры апгрейдов */}
          {upgrades.map((u, i) => {
            const x = xOf(u.at);
            const y = h - ((u.balance - minBal) / balRange) * (h - 16) - 8;
            return <circle key={i} cx={x} cy={y} r={3.5} fill="#a78bfa" stroke="#1e1b4b" strokeWidth="0.5" />;
          })}
          {hover && <line x1={hover.x} y1={0} x2={hover.x} y2={h} stroke="#94a3b8" strokeDasharray="3,2" />}
        </svg>
        {hover && hoverEvents.length > 0 && (
          <div
            className="absolute top-10 bg-slate-800 border border-slate-600 rounded p-2 text-[10px] font-mono z-10 pointer-events-none max-w-[220px]"
            style={{ left: Math.min(Math.max(8, hover.x * 0.85), 480) }}
          >
            <div className="text-slate-400 mb-1">мин {hover.at}</div>
            {hoverEvents.slice(0, 6).map((e, i) => (
              <div key={i} className={e.amount > 0 ? 'text-emerald-400' : 'text-rose-400'}>
                {REASON_LABEL[e.reason] ?? e.reason}: {e.amount > 0 ? '+' : ''}{e.amount} → {e.balance}
                {e.reason === 'upgrade' && <span className="text-violet-300"> ({e.ref})</span>}
              </div>
            ))}
            {hoverEvents.length > 6 && <div className="text-slate-500">…ещё {hoverEvents.length - 6}</div>}
          </div>
        )}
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
                  <td className={`p-1.5 font-mono ${line.amount > 0 ? 'text-emerald-400' : 'text-rose-400'}`}>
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

function ChartBox({
  title,
  children,
  hover,
  hoverEvents,
}: {
  title: string;
  children: React.ReactNode;
  hover: { at: number; x: number } | null;
  hoverEvents: FinanceLine[];
}) {
  return (
    <div className="bg-slate-900/40 border border-slate-800 rounded p-2 relative">
      <div className="text-[10px] text-slate-500 mb-1">{title}</div>
      {children}
      {hover && hoverEvents.length > 0 && (
        <div
          className="absolute top-8 bg-slate-800 border border-slate-600 rounded p-2 text-[10px] font-mono z-10 pointer-events-none"
          style={{ left: Math.min(hover.x * 0.9, 400) }}
        >
          <div className="text-slate-400 mb-1">мин {hover.at}</div>
          {hoverEvents.slice(0, 5).map((e, i) => (
            <div key={i} className={e.amount > 0 ? 'text-emerald-400' : 'text-rose-400'}>
              {REASON_LABEL[e.reason] ?? e.reason}: {e.amount > 0 ? '+' : ''}
              {e.amount} → {e.balance}
              {e.reason === 'upgrade' && <span className="text-violet-300"> ({e.ref})</span>}
            </div>
          ))}
          {hoverEvents.length > 5 && <div className="text-slate-500">…ещё {hoverEvents.length - 5}</div>}
        </div>
      )}
    </div>
  );
}
