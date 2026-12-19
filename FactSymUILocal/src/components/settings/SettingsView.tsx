import React, { useEffect, useState } from 'react';
import { Settings, Play } from 'lucide-react';
import { simApi } from '../../api/client';

/**
 * Ритм появления заказов на рынке. Подписи — по-русски, без внутренних имён:
 * игрок выбирает словами, а в запрос уходит `steady` или `uneven`.
 */
export type MarketRhythm = 'steady' | 'uneven';

export const MARKET_RHYTHM_OPTIONS: ReadonlyArray<{
  readonly value: MarketRhythm;
  readonly label: string;
  readonly hint: string;
}> = [
  {
    value: 'steady',
    label: 'Заказы всегда есть',
    hint: 'На витрине не меньше трёх заказов, каждый час добавляется новый.',
  },
  {
    value: 'uneven',
    label: 'То густо, то пусто',
    hint: 'Пачка заказов сразу, затем несколько часов пустой витрины.',
  },
];

/** Подпись действующего ритма для кабинета и настроек. */
export function marketRhythmLabel(rhythm: MarketRhythm | undefined): string {
  return MARKET_RHYTHM_OPTIONS.find((option) => option.value === rhythm)?.label
    ?? MARKET_RHYTHM_OPTIONS[0]!.label;
}

export interface GameSettings {
  openingBalance: number;
  progressionMode: boolean;
  market: boolean;
  marketRhythm: MarketRhythm;
  level: string;
  overlay: string;
  endless: boolean;
  horizonShifts: number;
  seed: number;
  /** Одиночная партия по умолчанию. Матч создаётся только явным выбором. */
  mode: 'single' | 'match';
  matchHorizonShifts: number;
}

const DEFAULTS: GameSettings = {
  openingBalance: 45000,
  // Прогрессия выключена по умолчанию: она добавляет накладные 1 500 ₽ за
  // смену, и партия с ней разоряется (замер: 4 788 ₽ за 60 смен против
  // 112 524 ₽ без неё). Возможность остаётся — флаг включается галочкой.
  progressionMode: false,
  market: true,
  marketRhythm: 'steady',
  level: 'clean',
  overlay: 'incoming',
  endless: true,
  horizonShifts: 15,
  seed: 42,
  mode: 'single',
  matchHorizonShifts: 48,
};

interface Props {
  onStart: (settings: GameSettings) => void;
  busy?: boolean;
  largeIcons: boolean;
  onLargeIconsChange: (large: boolean) => void;
  volume: number;
  onVolumeChange: (volume: number) => void;
  /** Принятый заказ сразу уходит в цех. По умолчанию включено. */
  autoLaunch: boolean;
  onAutoLaunchChange: (value: boolean) => void;
  /** Сколько секунд висит важное сообщение. */
  toastSeconds: number;
  onToastSecondsChange: (seconds: number) => void;
  /** Пауза в минуту публикации лота, который игрок может сделать. По умолчанию выключена. */
  pauseOnTender: boolean;
  onPauseOnTenderChange: (value: boolean) => void;
  /** Живая партия. Без неё вкладка накладных некуда сохранять. */
  sessionId?: string | null;
}

export const SettingsView: React.FC<Props> = ({
  onStart,
  busy,
  largeIcons,
  onLargeIconsChange,
  volume,
  onVolumeChange,
  autoLaunch,
  onAutoLaunchChange,
  toastSeconds,
  onToastSecondsChange,
  pauseOnTender,
  onPauseOnTenderChange,
  sessionId,
}) => {
  const [settings, setSettings] = useState<GameSettings>(DEFAULTS);
  const [tab, setTab] = useState<'party' | 'overhead'>('party');
  const [costs, setCosts] = useState<number[]>([500, 2750, 8000, 21500, 21500]);
  const [overheadNote, setOverheadNote] = useState<string | null>(null);
  const [overheadBusy, setOverheadBusy] = useState(false);

  useEffect(() => {
    if (!sessionId || tab !== 'overhead') return;
    let stop = false;
    simApi.getOverhead(sessionId).then((row) => {
      if (!stop) setCosts(row.costs.map((value) => value));
    }).catch(() => {
      if (!stop) setOverheadNote('Не удалось прочитать текущие накладные.');
    });
    return () => {
      stop = true;
    };
  }, [sessionId, tab]);

  const saveOverhead = async () => {
    if (!sessionId) return;
    setOverheadBusy(true);
    setOverheadNote(null);
    try {
      const saved = await simApi.saveOverhead(sessionId, costs.map((value) => Math.round(value)));
      setCosts(saved.costs.map((value) => value));
      setOverheadNote(`Сохранено с минуты ${saved.from}. Уже списанные смены не пересчитаны.`);
    } catch (error) {
      setOverheadNote(error instanceof Error ? error.message : 'Не сохранилось.');
    } finally {
      setOverheadBusy(false);
    }
  };

  const set = <K extends keyof GameSettings>(key: K, value: GameSettings[K]) =>
    setSettings((prev) => ({ ...prev, [key]: value }));

  return (
    <div className="p-6 max-w-xl mx-auto space-y-6">
      <div className="flex items-center gap-2 text-cyan-200">
        <Settings className="w-5 h-5" />
        <h1 className="text-lg font-medium">Настройки партии</h1>
      </div>

      <div className="flex gap-2">
        <button
          type="button"
          onClick={() => setTab('party')}
          className={`rounded px-3 py-1.5 text-sm border ${
            tab === 'party' ? 'border-cyan-400 bg-cyan-500/20 text-cyan-100' : 'border-slate-700 text-slate-400'
          }`}
        >
          Партия
        </button>
        <button
          type="button"
          onClick={() => setTab('overhead')}
          className={`rounded px-3 py-1.5 text-sm border ${
            tab === 'overhead' ? 'border-cyan-400 bg-cyan-500/20 text-cyan-100' : 'border-slate-700 text-slate-400'
          }`}
        >
          Накладные
        </button>
      </div>

      {tab === 'overhead' ? (
        <div className="space-y-4">
          <p className="text-xs text-slate-400">
            Сумма за смену для каждого уровня кабинета. Новые суммы списываются со следующей ещё не
            начисленной смены. Уже прошедшие списания не пересчитываются.
          </p>
          {!sessionId && (
            <p className="text-xs text-amber-300">Сначала начните партию — сохранять некуда.</p>
          )}
          {costs.map((cost, index) => (
            <label key={index} className="block space-y-1">
              <span className="text-xs text-slate-400">Уровень {index + 1}, ₽ за смену</span>
              <input
                type="number"
                min={0}
                step={100}
                value={cost}
                onChange={(event) => {
                  const next = [...costs];
                  next[index] = Number(event.target.value);
                  setCosts(next);
                }}
                className="w-full bg-[#07090F] border border-slate-700 rounded px-3 py-2 text-sm text-slate-100"
              />
            </label>
          ))}
          <button
            type="button"
            disabled={!sessionId || overheadBusy}
            onClick={() => void saveOverhead()}
            className="w-full rounded bg-cyan-600 hover:bg-cyan-500 disabled:opacity-50 text-white px-4 py-2.5 text-sm font-medium"
          >
            Сохранить
          </button>
          {overheadNote && <p className="text-xs text-slate-300">{overheadNote}</p>}
        </div>
      ) : (
      <>

      <div className="rounded-lg border border-slate-700 bg-[#0B101B] p-3 space-y-2">
        <div className="text-sm text-slate-100">Картинки заказов</div>
        <div className="flex gap-2">
          <button
            type="button"
            onClick={() => onLargeIconsChange(false)}
            className={`flex-1 rounded px-3 py-2 text-sm border ${
              !largeIcons
                ? 'border-cyan-400 bg-cyan-500/20 text-cyan-100'
                : 'border-slate-700 text-slate-400 hover:text-slate-200'
            }`}
          >
            Маленькие
          </button>
          <button
            type="button"
            onClick={() => onLargeIconsChange(true)}
            className={`flex-1 rounded px-3 py-2 text-sm border ${
              largeIcons
                ? 'border-cyan-400 bg-cyan-500/20 text-cyan-100'
                : 'border-slate-700 text-slate-400 hover:text-slate-200'
            }`}
          >
            Большие
          </button>
        </div>
        <p className="text-xs text-slate-500">
          По умолчанию маленькие: грузятся сразу. Большие чётче, но тяжелее. Партию не перезапускает.
        </p>
      </div>

      <label className="flex items-start gap-3 cursor-pointer">
        <input
          type="checkbox"
          checked={autoLaunch}
          onChange={(e) => onAutoLaunchChange(e.target.checked)}
          className="mt-1"
        />
        <span>
          <span className="text-sm text-slate-100">Сразу в цех после подписания</span>
          <span className="block text-xs text-slate-500">
            Принятый заказ запускается сам. Кнопку «В цех» жать не нужно.
            Если материала не хватает, карточка краснеет и уходит в цех сама,
            как только денег хватит. Сначала более дешёвый.
          </span>
        </span>
      </label>

      <label className="block space-y-1">
        <span className="text-xs text-slate-400">Важные сообщения, секунд</span>
        <input
          type="number"
          min={1}
          max={60}
          step={1}
          value={toastSeconds}
          onChange={(e) => onToastSecondsChange(Math.min(60, Math.max(1, Number(e.target.value) || 1)))}
          className="w-full bg-[#07090F] border border-slate-700 rounded px-3 py-2 text-sm text-slate-100"
        />
        <span className="block text-xs text-slate-500">
          Принятие, запуск, склад, деньги. По умолчанию 5. Партию не перезапускает.
        </span>
      </label>

      <label className="block space-y-1">
        <span className="text-xs text-slate-400">Громкость, {Math.round(volume * 100)}%</span>
        <input
          type="range"
          min={0}
          max={100}
          value={Math.round(volume * 100)}
          onChange={(e) => onVolumeChange(Number(e.target.value) / 100)}
          className="w-full"
        />
        <span className="block text-xs text-slate-500">
          0 — тишина. Движок ползунка сразу играет пробный звук.
        </span>
      </label>

      <label className="block space-y-1">
        <span className="text-xs text-slate-400">Стартовый капитал, ₽</span>
        <input
          type="number"
          min={0}
          step={1000}
          value={settings.openingBalance}
          onChange={(e) => set('openingBalance', Number(e.target.value))}
          className="w-full bg-[#07090F] border border-slate-700 rounded px-3 py-2 text-sm text-slate-100"
        />
      </label>

      <label className="flex items-start gap-3 cursor-pointer">
        <input
          type="checkbox"
          checked={settings.progressionMode}
          onChange={(e) => set('progressionMode', e.target.checked)}
          className="mt-1"
        />
        <span>
          <span className="text-sm text-slate-100">Прогрессия уровней</span>
          <span className="block text-xs text-slate-500">
            Накладные за смену, уровни участков и кабинета, цена заказов от уровня.
            Без прогрессии накладные не списываются и уровни не растут.
          </span>
        </span>
      </label>

      <label className="flex items-start gap-3 cursor-pointer">
        <input
          type="checkbox"
          checked={settings.market}
          onChange={(e) => set('market', e.target.checked)}
          className="mt-1"
        />
        <span>
          <span className="text-sm text-slate-100">Рынок заказов</span>
          <span className="block text-xs text-slate-500">
            Заказы генерируются рынком. Без флага — фиксированный набор офферов.
          </span>
        </span>
      </label>

      {settings.market && (
        <fieldset className="flex flex-col gap-2 pl-1">
          <span className="text-sm text-slate-100">Ритм появления заказов</span>
          <span className="block text-xs text-slate-500">
            Задаётся до старта и на всю партию: поменять его по ходу нельзя,
            иначе уже выложенные заказы пришлось бы переписать.
          </span>
          {MARKET_RHYTHM_OPTIONS.map((option) => (
            <label key={option.value} className="flex items-start gap-3 cursor-pointer">
              <input
                type="radio"
                name="market-rhythm"
                checked={settings.marketRhythm === option.value}
                onChange={() => set('marketRhythm', option.value)}
                className="mt-1"
              />
              <span>
                <span className="text-sm text-slate-100">{option.label}</span>
                <span className="block text-xs text-slate-500">{option.hint}</span>
              </span>
            </label>
          ))}
        </fieldset>
      )}

      <label className="flex items-start gap-3 cursor-pointer">
        <input
          type="checkbox"
          checked={settings.endless}
          onChange={(e) => set('endless', e.target.checked)}
          className="mt-1"
        />
        <span>
          <span className="text-sm text-slate-100">Бесконечная партия</span>
          <span className="block text-xs text-slate-500">
            Горизонт — окно вперёд, а не предел. Смена не бывает последней.
          </span>
        </span>
      </label>

      {!settings.endless && (
        <label className="block space-y-1">
          <span className="text-xs text-slate-400">Горизонт, смен (10–15)</span>
          <input
            type="number"
            min={10}
            max={15}
            value={settings.horizonShifts}
            onChange={(e) => set('horizonShifts', Number(e.target.value))}
            className="w-full bg-[#07090F] border border-slate-700 rounded px-3 py-2 text-sm text-slate-100"
          />
        </label>
      )}

      <div className="grid grid-cols-2 gap-4">
        <label className="block space-y-1">
          <span className="text-xs text-slate-400">Учёт цеха</span>
          <select
            value={settings.level}
            onChange={(e) => set('level', e.target.value)}
            className="w-full bg-[#07090F] border border-slate-700 rounded px-3 py-2 text-sm text-slate-100"
          >
            <option value="clean">Чистый</option>
            <option value="late">С опозданием</option>
            <option value="paper">Бумажный</option>
            <option value="empty">Пустой</option>
          </select>
          <span className="block text-[11px] text-slate-500 leading-snug">
            {settings.level === 'late'
              ? 'Мастер пишет только на следующей смене. Факт отстаёт от цеха.'
              : settings.level === 'paper'
                ? 'Около трети событий остаётся на бумаге и в систему не попадает.'
                : settings.level === 'empty'
                  ? 'Часть стартовых заказов без срока, материала или норм.'
                  : 'Мастер пишет сразу. Почти всё видно в системе.'}
            {' '}Это не уровень кабинета: тот растёт кнопками в игре.
          </span>
        </label>
        <label className="block space-y-1">
          <span className="text-xs text-slate-400">Помеха</span>
          <select
            value={settings.overlay}
            onChange={(e) => set('overlay', e.target.value)}
            className="w-full bg-[#07090F] border border-slate-700 rounded px-3 py-2 text-sm text-slate-100"
          >
            <option value="none">Нет</option>
            <option value="incoming">Входящий заказ</option>
            <option value="urgent">Срочный заказ</option>
            <option value="breakdown">Поломка</option>
            <option value="scrap">Брак</option>
          </select>
          <span className="block text-[11px] text-slate-500 leading-snug">
            {settings.overlay === 'incoming'
              ? 'По ходу партии придёт ещё один заказ.'
              : settings.overlay === 'urgent'
                ? 'Один заказ станет срочным: срок короче, риск выше.'
                : settings.overlay === 'breakdown'
                  ? 'В прогоне будет поломка станка.'
                  : settings.overlay === 'scrap'
                    ? 'В прогоне будет брак на контроле.'
                    : 'Ничего сверх обычного хода партии.'}
          </span>
        </label>
      </div>

      <div className="rounded-lg border border-slate-700 bg-[#0B101B] p-3 space-y-2">
        <div className="text-sm text-slate-100">Режим</div>
        <div className="flex gap-2">
          <button
            type="button"
            onClick={() => set('mode', 'single')}
            className={`flex-1 rounded px-3 py-2 text-sm border ${
              settings.mode === 'single' ? 'border-cyan-400 bg-cyan-500/20 text-cyan-100' : 'border-slate-700 text-slate-400'
            }`}
          >
            Одиночная партия
          </button>
          <button
            type="button"
            onClick={() => set('mode', 'match')}
            className={`flex-1 rounded px-3 py-2 text-sm border ${
              settings.mode === 'match' ? 'border-cyan-400 bg-cyan-500/20 text-cyan-100' : 'border-slate-700 text-slate-400'
            }`}
          >
            Матч: вы против двух ботов
          </button>
        </div>
        {settings.mode === 'match' && (
          <label className="block space-y-1">
            <span className="text-xs text-slate-400">Длина матча, смен</span>
            <input
              type="number"
              min={12}
              max={240}
              value={settings.matchHorizonShifts}
              onChange={(e) => set('matchHorizonShifts', Math.min(240, Math.max(12, Number(e.target.value) || 48)))}
              className="w-full bg-[#07090F] border border-slate-700 rounded px-3 py-2 text-sm text-slate-100"
            />
          </label>
        )}
      </div>

      <label className="flex items-start gap-3 cursor-pointer">
        <input
          type="checkbox"
          checked={pauseOnTender}
          onChange={(e) => onPauseOnTenderChange(e.target.checked)}
          className="mt-1"
        />
        <span>
          <span className="text-sm text-slate-100">Пауза при новом тендере</span>
          <span className="block text-xs text-slate-500">
            По умолчанию выключена. Нужна на темпе ×24 и ×60: окно заявки там короткое.
            Партию не перезапускает.
          </span>
        </span>
      </label>

      <label className="block space-y-1">
        <span className="text-xs text-slate-400">Seed</span>
        <input
          type="number"
          value={settings.seed}
          onChange={(e) => set('seed', Number(e.target.value))}
          className="w-full bg-[#07090F] border border-slate-700 rounded px-3 py-2 text-sm text-slate-100"
        />
      </label>

      <button
        type="button"
        disabled={busy}
        onClick={() => onStart(settings)}
        className="w-full flex items-center justify-center gap-2 bg-cyan-600 hover:bg-cyan-500 disabled:opacity-50 text-white rounded px-4 py-2.5 text-sm font-medium"
      >
        <Play className="w-4 h-4" />
        Начать партию
      </button>
      </>
      )}
    </div>
  );
};

export { DEFAULTS as DEFAULT_GAME_SETTINGS };
