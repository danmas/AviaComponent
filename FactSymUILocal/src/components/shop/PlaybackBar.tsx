import React from 'react';
import { FastForward, Pause, Play, Rewind, Upload } from 'lucide-react';
import type { PlayMode } from '../../types/sim';
import type { TimelineIndex } from '../../engine/replayEngine';
import { formatMinuteLabel } from '../../engine/replayEngine';
import { playerButtonLabel, playerButtonTitle } from '../../engine/datasetLabels';

export interface SpeedPreset {
  label: string;
  minutesPerSecond: number;
}

export const SPEED_PRESETS: SpeedPreset[] = [
  { label: '0.2м/с (реал)', minutesPerSecond: 0.2 },
  { label: '15×', minutesPerSecond: 15 },
  { label: '60×', minutesPerSecond: 60 },
  { label: '240×', minutesPerSecond: 240 },
  { label: '600×', minutesPerSecond: 600 },
];

interface PlaybackBarProps {
  index: TimelineIndex;
  minute: number;
  isPlaying: boolean;
  speedMinutesPerSec: number;
  activeDatasetKey: 'trace' | 'film' | 'player' | 'custom';
  /** Идёт загрузка партии игрока: файл на 6.6 МБ, кнопка показывает ожидание. */
  playerLoading: boolean;
  /**
   * Режим экрана. В `party` проигрывателя нет: остаются показание минуты и
   * «Пауза»/«Продолжить», которые дёргают часы сервера.
   */
  mode: PlayMode;
  /** Идёт ли время партии — по подтверждению часов, не по нажатию кнопки. */
  clockRunning: boolean;
  /** Часы заняты запросом: кнопка времени не принимает нажатий. */
  clockBusy: boolean;
  onTogglePlay: () => void;
  onToggleClock: () => void;
  onChangeMinute: (minute: number) => void;
  onChangeSpeed: (mps: number) => void;
  onSelectBundledDataset: (key: 'trace' | 'film' | 'player') => void;
  onUploadFile: (file: File) => void;
}

export const PlaybackBar: React.FC<PlaybackBarProps> = ({
  index,
  minute,
  isPlaying,
  speedMinutesPerSec,
  activeDatasetKey,
  playerLoading,
  mode,
  clockRunning,
  clockBusy,
  onTogglePlay,
  onToggleClock,
  onChangeMinute,
  onChangeSpeed,
  onSelectBundledDataset,
  onUploadFile,
}) => {
  const isParty = mode === 'party';
  const shiftMinutes = index.dataset.shiftMinutes || 720;
  const currentShift = Math.floor(minute / shiftMinutes);
  const maxMin = Math.max(1, Math.round(index.maxMinute));
  const progressPct = Math.min(100, Math.max(0, (minute / maxMin) * 100));
  const playing = isParty ? clockRunning : isPlaying;

  return (
    <div
      className="sticky top-14 z-30 border border-slate-800 bg-[#0B101B]/95 backdrop-blur-sm shadow-[0_6px_20px_rgba(0,0,0,0.5)] px-3 py-1.5 space-y-1.5"
      data-testid="playback-bar"
      data-mode={mode}
      data-minute={Math.round(minute)}
      data-clock-running={clockRunning ? '1' : '0'}
    >
      {/* Row 1: Play/Pause, Inline Clock, Speed Presets, Dataset Source */}
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap items-center gap-1.5">
          {/*
            В партии минутой владеет сервер: перемотка и ±60 там не появляются,
            иначе ползунок показал бы кадр будущего, которое директор ещё не
            решил. Управление сводится к остановке и продолжению.
          */}
          {!isParty && (
            <button
              type="button"
              onClick={() => onChangeMinute(Math.max(0, minute - 60))}
              title="Назад на 60 минут"
              className="p-1 border border-slate-800 bg-[#07090F] text-slate-300 hover:border-cyan-500/60 hover:text-cyan-300 transition-colors"
            >
              <Rewind className="w-3.5 h-3.5" />
            </button>
          )}

          <button
            type="button"
            onClick={isParty ? onToggleClock : onTogglePlay}
            disabled={isParty && clockBusy}
            data-testid={isParty ? 'party-clock-toggle' : 'record-play-toggle'}
            className={`px-3 py-1 text-[11px] font-mono font-semibold flex items-center gap-1 transition-colors disabled:opacity-60 ${
              playing
                ? 'bg-amber-400 text-slate-950 hover:bg-amber-300'
                : 'bg-cyan-400 text-slate-950 hover:bg-cyan-300'
            }`}
          >
            {playing ? <Pause className="w-3 h-3" /> : <Play className="w-3 h-3" />}
            {playing ? 'Пауза' : 'Пуск'}
          </button>

          {!isParty && (
            <button
              type="button"
              onClick={() => onChangeMinute(Math.min(index.maxMinute, minute + 60))}
              title="Вперёд на 60 минут"
              className="p-1 border border-slate-800 bg-[#07090F] text-slate-300 hover:border-cyan-500/60 hover:text-cyan-300 transition-colors"
            >
              <FastForward className="w-3.5 h-3.5" />
            </button>
          )}

          {/* Compact Single-Line Digital Clock */}
          <div className="px-2 py-1 border border-slate-800 bg-[#070A12] font-mono tabular-nums flex items-center gap-2">
            <span className="text-[11px] font-bold text-cyan-300 leading-none">
              {formatMinuteLabel(minute, shiftMinutes)}
            </span>
            <span className="text-[10px] text-slate-500 leading-none border-l border-slate-800 pl-2">
              {isParty
                ? `${Math.round(minute)}м`
                : `${Math.round(minute)} / ${Math.round(index.maxMinute)}м`}
            </span>
          </div>

          {/* Speed Presets — только у записи: у партии темп задан контрактом */}
          {!isParty && (
            <div className="flex items-center border border-slate-800 bg-[#07090F]">
              {SPEED_PRESETS.map((sp, idx) => (
                <button
                  key={sp.label}
                  type="button"
                  onClick={() => onChangeSpeed(sp.minutesPerSecond)}
                  className={`px-2 py-1 text-[10px] font-mono leading-none transition-colors ${
                    idx > 0 ? 'border-l border-slate-800' : ''
                  } ${
                    speedMinutesPerSec === sp.minutesPerSecond
                      ? 'bg-cyan-500/20 text-cyan-300'
                      : 'text-slate-400 hover:text-slate-200'
                  }`}
                >
                  {sp.label}
                </button>
              ))}
            </div>
          )}
        </div>

        {/* Dataset Source Selector — только у записи: у партии источник задаёт сервер */}
        {!isParty && (
          <div className="flex flex-wrap items-center gap-1">
            <button
              type="button"
              onClick={() => onSelectBundledDataset('trace')}
              className={`px-2 py-1 text-[10px] font-mono leading-none border transition-colors ${
                activeDatasetKey === 'trace'
                  ? 'border-cyan-400 bg-cyan-500/15 text-cyan-200'
                  : 'border-slate-800 bg-[#07090F] text-slate-400 hover:text-slate-200'
              }`}
            >
              TRACE-EXAMPLE (24 дет.)
            </button>
            <button
              type="button"
              onClick={() => onSelectBundledDataset('film')}
              className={`px-2 py-1 text-[10px] font-mono leading-none border transition-colors ${
                activeDatasetKey === 'film'
                  ? 'border-cyan-400 bg-cyan-500/15 text-cyan-200'
                  : 'border-slate-800 bg-[#07090F] text-slate-400 hover:text-slate-200'
              }`}
            >
              FILM-EXAMPLE (партия)
            </button>
            <button
              type="button"
              onClick={() => onSelectBundledDataset('player')}
              disabled={playerLoading}
              /*
                Смены и заказы считаются из открытой записи: в подписи стояло
                «100 смен, 267 заказов» при 62 сменах и 116 заказах в файле.
              */
              title={playerButtonTitle({
                activeDatasetKey,
                playerLoading,
                shiftCount: index.shiftCount,
                orderCount: index.orders.size,
              })}
              className={`px-2 py-1 text-[10px] font-mono leading-none border transition-colors ${
                activeDatasetKey === 'player'
                  ? 'border-cyan-400 bg-cyan-500/15 text-cyan-200'
                  : 'border-slate-800 bg-[#07090F] text-slate-400 hover:text-slate-200'
              } ${playerLoading ? 'opacity-50 cursor-wait' : ''}`}
            >
              {playerButtonLabel({
                activeDatasetKey,
                playerLoading,
                shiftCount: index.shiftCount,
                orderCount: index.orders.size,
              })}
            </button>
            <label className="px-2 py-1 text-[10px] font-mono leading-none border border-slate-700 bg-[#0D1322] text-slate-200 hover:border-cyan-400 cursor-pointer inline-flex items-center gap-1 transition-colors">
              <Upload className="w-3 h-3 text-cyan-400" />
              <span>film.json / trace.json</span>
              <input
                type="file"
                accept=".json,application/json"
                className="hidden"
                onChange={(e) => {
                  const f = e.target.files?.[0];
                  if (f) onUploadFile(f);
                  e.currentTarget.value = '';
                }}
              />
            </label>
          </div>
        )}
      </div>

      {/* Row 2: Compact Range Scrubber + Tight Shift Boundary Markers — только у записи */}
      {!isParty && (
        <div className="space-y-1">
          <div className="flex items-center">
            <input
              type="range"
              min={0}
              max={maxMin}
              step={1}
              value={Math.round(minute)}
              onChange={(e) => onChangeMinute(Number(e.target.value))}
              style={{
                background: `linear-gradient(to right, var(--sim-accent-primary) 0%, var(--sim-accent-primary) ${progressPct}%, var(--sim-scrubber-track) ${progressPct}%, var(--sim-scrubber-track) 100%)`,
              }}
              className="w-full sim-scrubber cursor-pointer"
            />
          </div>
          <div className="flex items-center justify-between gap-1 overflow-x-auto">
            {Array.from({ length: index.shiftCount }, (_, s) => {
              const m = s * shiftMinutes;
              const active = s === currentShift;
              return (
                <button
                  key={s}
                  type="button"
                  onClick={() => onChangeMinute(m)}
                  className={`px-1.5 py-0.5 text-[10px] font-mono leading-none tabular-nums border transition-colors shrink-0 ${
                    active
                      ? 'border-cyan-400 bg-cyan-500/20 text-cyan-200'
                      : 'border-slate-800/80 bg-[#070A12] text-slate-500 hover:text-slate-300'
                  }`}
                >
                  См.{s + 1}
                </button>
              );
            })}
          </div>
        </div>
      )}
    </div>
  );
};
