import React from 'react';
import type { MatchPlayerRow, MatchSummary, MatchTender, OfficeOffer } from '../../types/sim';
import { formatRubles } from '../../utils/visualTokens';

export function realCountdown(gameMinutes: number, timeScale: number): string {
  const minutesPerSecond = 0.2 * timeScale;
  const seconds = minutesPerSecond <= 0 ? 0 : gameMinutes / minutesPerSecond;
  if (seconds < 90) return `${gameMinutes} мин ≈ ${Math.max(1, Math.round(seconds))} с`;
  return `${gameMinutes} мин ≈ ${Math.max(1, Math.round(seconds / 60))} мин`;
}

export function MatchTenderNote({
  tender,
  minute,
  timeScale,
}: {
  tender: MatchTender | undefined;
  minute: number;
  timeScale: number;
}): React.ReactElement {
  if (tender?.closesAt == null) {
    return <div className="text-[11px] font-mono text-slate-400">Тендер не открыт — окно 360 мин. с первой заявки</div>;
  }
  const left = Math.max(0, tender.closesAt - minute);
  return <div className="text-[11px] font-mono text-amber-200">До итога {realCountdown(left, timeScale)}</div>;
}

export function MatchBidButtons({
  offer,
  tender,
  busy,
  finished,
  onBid,
  onWithdraw,
}: {
  offer: OfficeOffer;
  tender: MatchTender | undefined;
  busy: boolean;
  finished: boolean;
  onBid: (offer: OfficeOffer, term: 'short' | 'mid' | 'long') => void;
  onWithdraw: (offer: OfficeOffer) => void;
}): React.ReactElement {
  return (
    <div className="space-y-2">
      <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
        {offer.terms.map((term) => {
          const active = tender?.myBid === term.kind;
          return (
            <button
              key={term.kind}
              type="button"
              disabled={busy || finished}
              onClick={() => onBid(offer, term.kind)}
              className={`text-left p-2 border text-xs font-mono ${
                active ? 'border-cyan-300 bg-cyan-500/20' : 'border-slate-700 hover:border-cyan-500'
              }`}
            >
              <div className="flex justify-between">
                <span>{term.label}</span>
                <span>{term.shifts} см.</span>
              </div>
              <div className="mt-1 flex justify-between text-slate-300">
                <span>{formatRubles(term.payment)}</span>
                <span>прибыль {formatRubles(term.profit)}</span>
              </div>
              {term.risky && <div className="text-purple-300 mt-1">рискованный</div>}
              <div className="mt-1 text-cyan-200">Подать заявку</div>
            </button>
          );
        })}
      </div>
      {tender?.myBid && !finished && (
        <button
          type="button"
          disabled={busy}
          onClick={() => onWithdraw(offer)}
          className="text-xs font-mono text-slate-300 underline"
        >
          Отозвать заявку
        </button>
      )}
    </div>
  );
}

function paidCount(row: MatchPlayerRow): number {
  return row.done.filter((order) => order.phase === 'paid').length;
}

function failedCount(row: MatchPlayerRow): number {
  return row.done.filter((order) => order.phase === 'penalized' || order.phase === 'missed').length;
}

export function MatchRivalPanel({
  summary,
  onOpenRival,
}: {
  summary: MatchSummary;
  onOpenRival: (playerId: string) => void;
}): React.ReactElement {
  const rows = [...summary.players].sort((a, b) => b.balance - a.balance);
  return (
    <div className="border border-slate-800 bg-[#0B101B] p-3 space-y-2">
      <div className="text-xs font-mono uppercase tracking-wider text-slate-400">Соперники</div>
      <table className="w-full text-xs font-mono">
        <thead className="text-slate-500">
          <tr>
            <th className="text-left font-normal">Место</th>
            <th className="text-left font-normal">Игрок</th>
            <th className="text-right font-normal">Касса</th>
            <th className="text-right font-normal">Надёжность</th>
            <th className="text-right font-normal">В работе</th>
            <th className="text-right font-normal">Выполнено</th>
          </tr>
        </thead>
        <tbody>
          {rows.map((row, index) => (
            <tr
              key={row.playerId}
              className={row.playerId === 'player-1' ? 'text-cyan-100' : 'text-slate-200 cursor-pointer hover:bg-slate-800/60'}
              onClick={() => {
                if (row.playerId !== 'player-1') onOpenRival(row.playerId);
              }}
            >
              <td>{index + 1}</td>
              <td>{row.name}</td>
              <td className="text-right">{formatRubles(row.balance)}</td>
              <td className="text-right">{Math.round(row.reliability * 100)} %</td>
              <td className="text-right">{row.inWork.length}</td>
              <td className="text-right">{paidCount(row)} / {failedCount(row)}</td>
            </tr>
          ))}
        </tbody>
      </table>
      <div className="text-[11px] font-mono text-slate-400 space-y-1">
        {summary.results.slice(-8).map((row) => (
          <div key={`${row.lotId}-${row.closedAt}`}>
            {row.lotId}: {row.winnerName ?? 'без победителя'}
            {row.term ? `, ${row.term}` : ''}, заявок {row.bidCount}
          </div>
        ))}
      </div>
    </div>
  );
}

export function MatchRivalView({
  row,
  onBack,
}: {
  row: MatchPlayerRow;
  onBack: () => void;
}): React.ReactElement {
  return (
    <div className="border border-slate-800 bg-[#0B101B] p-4 space-y-3">
      <div className="flex items-center justify-between">
        <div className="text-sm text-slate-100">Игра соперника: {row.name}</div>
        <button type="button" onClick={onBack} className="text-xs font-mono text-cyan-200 underline">
          Вернуться к своей игре
        </button>
      </div>
      <div className="text-xs font-mono text-slate-300">
        Касса {formatRubles(row.balance)} · надёжность {Math.round(row.reliability * 100)} %
      </div>
      <div className="text-xs font-mono text-slate-400">В работе</div>
      {row.inWork.map((order) => (
        <div key={order.id} className="text-xs font-mono border border-slate-800 px-2 py-1">
          {order.id} · {order.phase} · {order.term} · до мин. {order.due}
        </div>
      ))}
      <div className="text-xs font-mono text-slate-400">Выполненные</div>
      {row.done.map((order) => (
        <div key={order.id} className="text-xs font-mono border border-slate-800 px-2 py-1">
          {order.id} · {order.phase} · {formatRubles(order.result)}
        </div>
      ))}
    </div>
  );
}

export function MatchEndScreen({
  summary,
  onRestart,
  onNewMatch,
}: {
  summary: MatchSummary;
  onRestart: () => void;
  onNewMatch: () => void;
}): React.ReactElement {
  const places = summary.places ?? [];
  return (
    <div className="border border-amber-500/40 bg-[#0B101B] p-4 space-y-3">
      <div className="text-sm text-amber-100">Итог матча</div>
      {places.map((place) => {
        const row = summary.players.find((item) => item.playerId === place.playerId);
        return (
          <div key={place.playerId} className="text-xs font-mono text-slate-200">
            {place.place}. {row?.name ?? place.playerId} · {formatRubles(place.balance)} · {Math.round(place.reliability * 100)} %
            {row ? ` · оплачено ${paidCount(row)} · сорвано ${failedCount(row)}` : ''}
          </div>
        );
      })}
      <div className="flex gap-2">
        <button type="button" onClick={onRestart} className="px-3 py-1.5 text-xs font-mono border border-cyan-400 text-cyan-100">
          Начать заново
        </button>
        <button type="button" onClick={onNewMatch} className="px-3 py-1.5 text-xs font-mono border border-slate-600 text-slate-200">
          Новый матч
        </button>
      </div>
    </div>
  );
}
