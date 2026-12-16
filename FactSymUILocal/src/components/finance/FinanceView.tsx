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
  const [tip, setTip] = useState<{
    line: FinanceLine;
    series: string;
    cumulative?: number;
    cx: number;
    cy: number;
  } | null>(null);

  if (!finance) {
    return (
      <div className="p-6 text-slate-400 text-sm">
        Финансовых данных нет. В живой партии они появятся после старта. В записи — только если фильм их содержит.
      </div>
    );
  }

  const { ledger, summary } = finance;
  const visible = minute === undefined ? ledger : ledger.filter((line) => line.at <= minute);
  // Лента не гарантирует порядок по времени: без сортировки линия идёт назад.
  // Сортируем ТОЛЬКО по времени. Второй ключ по balance разворачивал записи
  // внутри одной минуты (на нулевой минуте их пачка), и остаток брался от
  // первой записи вместо последней. Сортировка в JS стабильная, поэтому
  // порядок ленты внутри одинакового at сохраняется как есть.
  const ordered = [...visible].sort((a, b) => a.at - b.at);
  const shown = ordered.slice(-maxRows);
  const hidden = visible.length - shown.length;

  const slicedIncome = ordered.filter((l) => l.amount > 0).reduce((s, l) => s + l.amount, 0);
  const slicedExpense = ordered.filter((l) => l.amount < 0).reduce((s, l) => s + Math.abs(l.amount), 0);
  const slicedBalance = ordered.length > 0 ? ordered[ordered.length - 1]!.balance : summary.opening;
  const slicedByReason: Record<string, number> = {};
  for (const line of ordered) {
    slicedByReason[line.reason] = (slicedByReason[line.reason] ?? 0) + Math.abs(line.amount);
  }

  const maxAt = visible.length > 0 ? visible[visible.length - 1]!.at : 1;
  const minAt = visible.length > 0 ? visible[0]!.at : 0;
  const w = 600;
  const h = 220;

  const xOf = (at: number) => ((at - minAt) / Math.max(1, maxAt - minAt)) * w;

  // Остаток. Пустая лента — точка на стартовом остатке, иначе график пустой.
  const balPoints = ordered.length > 0
    ? ordered.map((l) => ({ at: l.at, y: l.balance }))
    : [{ at: 0, y: summary.opening }];
  const maxBal = Math.max(...balPoints.map((p) => p.y), 1);
  const minBal = Math.min(...balPoints.map((p) => p.y), 0);
  const balRange = Math.max(1, maxBal - minBal);


  // Накопительный приход
  let accIncome = 0;
  const incomePoints = ordered
    .filter((l) => l.amount > 0)
    .map((l) => {
      accIncome += l.amount;
      return { at: l.at, y: accIncome, line: l };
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
  const expenseSeries: Record<string, { at: number; y: number; line: FinanceLine }[]> = {};
  const acc: Record<string, number> = {};
  for (const reason of expenseReasons) {
    expenseSeries[reason] = [];
    acc[reason] = 0;
  }
  for (const line of ordered) {
    if (line.amount >= 0 || !expenseReasons.includes(line.reason)) continue;
    acc[line.reason] = (acc[line.reason] ?? 0) + Math.abs(line.amount);
    expenseSeries[line.reason]!.push({ at: line.at, y: acc[line.reason]!, line });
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


  const yBal = (balance: number) =>
    h - ((balance - minBal) / balRange) * (h - 16) - 8;
  const yScaled = (value: number) => h - (value / maxScale) * (h - 16) - 8;

  // Уровень по сменам для фона
  const shiftMinutes = 720;
  const bands: { x: number; width: number; level: number }[] = [];
  const startShift = Math.floor(minAt / shiftMinutes);
  const endShift = Math.ceil(maxAt / shiftMinutes);
  for (let s = startShift; s <= endShift; s++) {
    const at = s * shiftMinutes;
    const level = levelAt(visible, at);
    const x1 = Math.max(0, xOf(at));
    const x2 = Math.min(w, xOf(at + shiftMinutes));
    if (x2 > x1) bands.push({ x: x1, width: x2 - x1, level });
  }

  // Маркеры апгрейдов рисуются крупнее на линии остатка.

  const showTip = (
    line: FinanceLine,
    series: string,
    cx: number,
    cy: number,
    cumulative?: number,
  ) => setTip({ line, series, cx, cy, cumulative });

  const dot = (
    key: string,
    line: FinanceLine,
    cx: number,
    cy: number,
    fill: string,
    series: string,
    r = 2.4,
    cumulative?: number,
  ) => (
    <g
      key={key}
      onMouseEnter={() => showTip(line, series, cx, cy, cumulative)}
      onMouseLeave={() => setTip(null)}
      style={{ cursor: 'pointer' }}
    >
      <circle cx={cx} cy={cy} r={9} fill="transparent" />
      <circle cx={cx} cy={cy} r={r} fill={fill} stroke="#0f172a" strokeWidth="0.5" />
    </g>
  );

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
        <div className="relative">
        <svg viewBox={`0 0 ${w} ${h}`} preserveAspectRatio="none" className="w-full h-64">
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
          {incomePoints.map((p, i) =>
            dot(`in-${i}`, p.line, xOf(p.at), yScaled(p.y), '#34d399', 'Приход, накоплено', 2.4, p.y),
          )}
          {/* Остаток */}
          <path d={balPathScaled} fill="none" stroke="#22d3ee" strokeWidth="1.8" />
          {ordered.map((line, i) =>
            dot(
              `bal-${i}`,
              line,
              xOf(line.at),
              yBal(line.balance),
              REASON_COLOR[line.reason] ?? '#22d3ee',
              'Остаток',
              line.reason === 'upgrade' ? 4 : 2.2,
            ),
          )}
          {/* Расход по причинам — точки на своих линиях */}
          {expenseReasons.map((reason) =>
            expenseSeries[reason]!.map((p, i) =>
              dot(
                `${reason}-${i}`,
                p.line,
                xOf(p.at),
                yScaled(p.y),
                REASON_COLOR[reason] ?? '#f87171',
                `${REASON_LABEL[reason] ?? reason}, накоплено`,
                2.4,
                p.y,
              ),
            ),
          )}
          {/* Апгрейды крупнее, чтобы уровень читался среди остальных точек */}
          {tip && <line x1={tip.cx} y1={0} x2={tip.cx} y2={h} stroke="#94a3b8" strokeDasharray="3,2" pointerEvents="none" />}
        </svg>
        {tip && (
          <div
            className="absolute z-20 pointer-events-none bg-slate-900 border border-slate-500 rounded px-2 py-1.5 text-[11px] font-mono shadow-lg min-w-[180px]"
            style={{
              left: `${(tip.cx / w) * 100}%`,
              top: `${(tip.cy / h) * 100}%`,
              transform: tip.cx > w * 0.62 ? 'translate(-108%, -110%)' : 'translate(10px, -110%)',
            }}
          >
            <div className="text-slate-400">мин {tip.line.at} · {tip.series}</div>
            <div className={tip.line.amount > 0 ? 'text-emerald-400' : 'text-rose-400'}>
              {REASON_LABEL[tip.line.reason] ?? tip.line.reason}: {tip.line.amount > 0 ? '+' : ''}{tip.line.amount}
            </div>
            <div className="text-cyan-300">остаток {tip.line.balance}</div>
            {tip.cumulative !== undefined && <div className="text-slate-300">на линии {tip.cumulative}</div>}
            {tip.line.ref && <div className="text-slate-400 break-all">{tip.line.ref}</div>}
          </div>
        )}
        </div>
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
