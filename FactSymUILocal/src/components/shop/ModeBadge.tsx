import React from 'react';
import { Film, Pause, Radio } from 'lucide-react';
import type { PlayMode } from '../../types/sim';

interface ModeBadgeProps {
  mode: PlayMode;
  /**
   * Идёт ли время на самом деле.
   *
   * Приходит из подтверждённого состояния часов (`running` из `GET /clock`), а
   * не из нажатия кнопки. Пока сервер не ответил, здесь `false`: экран не должен
   * утверждать «время идёт», если минута стоит.
   */
  clockRunning: boolean;
  /** Подпись источника: имя набора в записи, номер сессии в партии. */
  sourceLabel: string;
  onSwitchMode: (mode: PlayMode) => void;
}

const PULSE_KEYFRAMES = `
@keyframes sim-mode-pulse {
  0%, 100% { opacity: 1; transform: scale(1); }
  50% { opacity: 0.35; transform: scale(0.82); }
}
`;

/**
 * Индикатор режима экрана.
 *
 * Режим нельзя показывать одной подписью: подпись читают один раз, а дальше
 * смотрят на цех. Поэтому режим различим четырьмя каналами — цвет, форма значка,
 * слово и пульсация маркера, — чтобы его нельзя было перепутать даже при
 * обесцвечивании.
 *
 * Пульсирует только маркер 8×8: мигание крупных областей в этом экране читается
 * как авария и через десять минут перестаёт замечаться. Частота пульса привязана
 * к темпу часов (шаг 1 с), а не к кадрам анимации.
 */
export const ModeBadge: React.FC<ModeBadgeProps> = ({
  mode,
  clockRunning,
  sourceLabel,
  onSwitchMode,
}) => {
  const isParty = mode === 'party';
  const showPulse = isParty && clockRunning;

  return (
    <div className="flex items-center gap-1" data-testid="mode-badge" data-mode={mode}>
      <style>{PULSE_KEYFRAMES}</style>
      <div className="flex items-center border border-slate-800 bg-[#07090F]">
        <button
          type="button"
          onClick={() => onSwitchMode('party')}
          aria-pressed={isParty}
          title="Живая партия: время идёт от сервера, ускорить нельзя"
          className={`px-2 py-1 text-[10px] font-mono leading-none flex items-center gap-1 transition-colors ${
            isParty
              ? 'bg-amber-500/20 text-amber-200'
              : 'text-slate-500 hover:text-slate-200'
          }`}
        >
          <span
            data-testid="mode-marker"
            aria-hidden
            className={`inline-block w-2 h-2 rounded-full ${
              isParty ? 'bg-amber-400' : 'bg-slate-600'
            }`}
            style={
              showPulse
                ? { animation: 'sim-mode-pulse 1s ease-in-out infinite' }
                : undefined
            }
          />
          {isParty ? <Radio className="w-3 h-3" /> : <Film className="w-3 h-3" />}
          <span>Партия</span>
          {isParty && !clockRunning && <Pause className="w-3 h-3 opacity-70" />}
        </button>
        <button
          type="button"
          onClick={() => onSwitchMode('record')}
          aria-pressed={!isParty}
          title="Запись: проигрыватель, можно быстрее и назад"
          className={`px-2 py-1 text-[10px] font-mono leading-none border-l border-slate-800 flex items-center gap-1 transition-colors ${
            isParty
              ? 'text-slate-500 hover:text-slate-200'
              : 'bg-cyan-500/20 text-cyan-200'
          }`}
        >
          <Film className="w-3 h-3" />
          <span>Запись</span>
        </button>
      </div>
      <span
        className="text-[10px] font-mono text-slate-400 truncate max-w-[180px] hidden md:block"
        data-testid="mode-source"
        title={sourceLabel}
      >
        {sourceLabel}
      </span>
    </div>
  );
};
