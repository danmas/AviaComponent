import React from 'react';
import { Eye, Factory } from 'lucide-react';
import type { ShopSnapshot } from '../../engine/replayEngine';
import { formatDurationCompact } from '../../engine/replayEngine';

interface ReviewComparisonBarProps {
  snapshot: ShopSnapshot;
  hasValidTraceFrames: boolean;
}

export const ReviewComparisonBar: React.FC<ReviewComparisonBarProps> = ({
  snapshot,
  hasValidTraceFrames,
}) => {
  const cmp = snapshot.directorComparison;

  return (
    <div className="grid grid-cols-1 lg:grid-cols-2 border border-slate-800 bg-[#0A0F1A]">
      {/* Left: What the Director saw at shift boundary */}
      <div className="p-3.5 border-b lg:border-b-0 lg:border-r border-slate-800">
        <div className="flex items-center justify-between gap-2 mb-2.5">
          <div className="flex items-center gap-2 text-xs font-semibold text-slate-200">
            <Eye className="w-4 h-4 text-sky-400" />
            Что видел директор на границе смены {cmp.shift + 1}
          </div>
          <span className="text-[10px] font-mono text-slate-500">
            {hasValidTraceFrames ? 'срез trace.frames' : 'свод без цеха'}
          </span>
        </div>

        <div className="grid grid-cols-3 gap-2 font-mono">
          <div className="border border-slate-800 bg-[#070A12] px-2.5 py-2">
            <div className="text-[10px] uppercase text-slate-500">Открыто заказов</div>
            <div className="text-base font-bold tabular-nums text-slate-100 mt-0.5">
              {cmp.directorOpenOrders}
            </div>
          </div>
          <div className="border border-slate-800 bg-[#070A12] px-2.5 py-2">
            <div className="text-[10px] uppercase text-slate-500">Риск сроков</div>
            <div className="text-base font-bold tabular-nums text-purple-300 mt-0.5">
              {cmp.directorOverdueReported}
              <span className="text-[10px] text-slate-500 font-normal ml-1">
                проср. / {cmp.directorOnTimeReported} в срок
              </span>
            </div>
          </div>
          <div className="border border-slate-800 bg-[#070A12] px-2.5 py-2">
            <div className="text-[10px] uppercase text-slate-500">Перегруз уч.</div>
            <div className="text-base font-bold tabular-nums text-slate-100 mt-0.5">
              {cmp.directorOverloadedAreas}
            </div>
          </div>
        </div>
      </div>

      {/* Right: What actually happened on the shop floor at this exact minute */}
      <div className="p-3.5 bg-[#0C1220]">
        <div className="flex items-center justify-between gap-2 mb-2.5">
          <div className="flex items-center gap-2 text-xs font-semibold text-slate-100">
            <Factory className="w-4 h-4 text-cyan-400" />
            Что реально происходило в цехе (мин. {Math.round(snapshot.minute)})
          </div>
          {cmp.bottleneckAreaName && (
            <span className="text-[11px] font-mono text-orange-300">
              Затор: {cmp.bottleneckAreaName}
            </span>
          )}
        </div>

        <div className="grid grid-cols-3 gap-2 font-mono">
          <div className="border border-amber-500/35 bg-amber-500/8 px-2.5 py-2">
            <div className="text-[10px] uppercase text-amber-300/90">В очередях</div>
            <div className="text-base font-bold tabular-nums text-amber-200 mt-0.5">
              {cmp.actualQueuedParts}
              <span className="text-[10px] font-normal text-amber-300/80 ml-1">дет.</span>
            </div>
          </div>
          <div className="border border-cyan-500/35 bg-cyan-500/8 px-2.5 py-2">
            <div className="text-[10px] uppercase text-cyan-300/90">На станках / Печь</div>
            <div className="text-base font-bold tabular-nums text-cyan-200 mt-0.5">
              {cmp.actualProcessingParts}
              <span className="text-[10px] font-normal text-orange-300 ml-1.5">
                (печь: {cmp.furnaceActiveCount}/8)
              </span>
            </div>
          </div>
          <div className="border border-slate-800 bg-[#070A12] px-2.5 py-2">
            <div className="text-[10px] uppercase text-slate-400">Макс. пролеж.</div>
            <div className="text-base font-bold tabular-nums text-slate-100 mt-0.5">
              {formatDurationCompact(cmp.actualMaxWaitMinutes)}
            </div>
          </div>
        </div>
      </div>
    </div>
  );
};
