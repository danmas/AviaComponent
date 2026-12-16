import React, { useState } from 'react';
import {
  ArrowRight,
  Clock,
  Coffee,
  Coins,
  FastForward,
  FileCode2,
  History,
  Images,
  Package,
  Pause,
  Play,
  RotateCcw,
  Server,
  ShoppingCart,
  Stamp,
  Trash2,
  Flame,
  Lock,
  TrendingUp,
  TrendingDown,
  Circle,
} from 'lucide-react';
import type {
  OfficeOffer,
  OfficeOrder,
  OfficePurchaseItem,
  OfficeState,
  ClockState,
  ScenarioSummary,
} from '../../types/sim';
import {
  ALL_MACHINE_TIERS,
  GAME_IMAGES,
  getDirectorMoodQuip,
  getMachinePurchaseImage,
  MiniaturePartIcon,
  resolveTieredMachineAsset,
  type MachineTier,
} from '../../utils/gameAssets';
import { formatRubles, getPartTypeStyle } from '../../utils/visualTokens';
import { sounds } from '../../utils/gameSounds';
import { MoneyBags, OrderScene, useOrderIcons } from './OrderPicture';

interface GameDirectorDeskPresentationProps {
  office: OfficeState;
  officeTier?: MachineTier;
  onChangeOfficeTier?: (tier: MachineTier) => void;
  scenarios: ScenarioSummary[];
  partTypeNames: Map<string, string>;
  /** Маршрут типа: идентификаторы участков или их названия, по порядку цеха. */
  partRoutes: ReadonlyMap<string, readonly string[]>;
  allTypeIds: string[];
  liveSessionId: string | null;
  apiBusy: boolean;
  apiStatusMsg: string | null;
  openApiInfo: { version: string; pathCount: number; paths: string[] } | null;
  showIntegrationPanel: boolean;
  decisionMadeThisShift: boolean;
  onToggleIntegrationPanel: () => void;
  onInspectOpenApi: () => void;
  onConnectLiveSession: () => void;
  onTakeOffer: (offer: OfficeOffer, term: 'short' | 'mid' | 'long') => void;
  onRejectOffer: (offer: OfficeOffer) => void;
  onLaunchOrder: (order: OfficeOrder) => void;
  onPurchaseMachine: (item: OfficePurchaseItem) => void;
  onUpgradeArea: (areaId: string) => void;
  onUpgradeOffice: () => void;
  onAdvanceShift: () => void;
  onRewind: () => void;
  clock?: ClockState | null;
  clockBusy?: boolean;
  paceBusy?: boolean;
  paceNotice?: string | null;
  onToggleClock?: () => void;
  onSetPace?: (scale: number) => void;
  onDeleteScenario: (id: string) => void;
  onOpenShopReview: (atMinute?: number) => void;
  onOpenGallery?: () => void;
  /** Большие иконки заказов. По умолчанию маленькие — они легче. */
  largeIcons?: boolean;
  volume?: number;
  onVolumeChange?: (volume: number) => void;
}

export const GameDirectorDeskPresentation: React.FC<GameDirectorDeskPresentationProps> = ({
  office,
  officeTier = 1,
  onChangeOfficeTier,
  scenarios,
  partTypeNames,
  partRoutes,
  allTypeIds,
  liveSessionId,
  apiBusy,
  apiStatusMsg,
  openApiInfo,
  showIntegrationPanel,
  decisionMadeThisShift,
  onToggleIntegrationPanel,
  onInspectOpenApi,
  onConnectLiveSession,
  onTakeOffer,
  onRejectOffer,
  onLaunchOrder,
  onPurchaseMachine,
  onUpgradeArea,
  onUpgradeOffice,
  onAdvanceShift,
  onRewind,
  clock,
  clockBusy,
  paceBusy,
  paceNotice,
  onToggleClock,
  onSetPace,
  onDeleteScenario,
  onOpenShopReview,
  onOpenGallery,
  largeIcons = false,
  volume = 0.7,
  onVolumeChange,
}) => {
  const orderIcons = useOrderIcons(largeIcons);
  const [lastStampedText, setLastStampedText] = useState<string | null>(null);
  const [cashPulse, setCashPulse] = useState<'up' | 'down' | null>(null);
  const soundOn = volume > 0;
  const prevBalance = React.useRef(office.money.balance);
  const mutedVolume = React.useRef(volume || 0.7);
  React.useEffect(() => {
    if (office.money.balance > prevBalance.current) {
      setCashPulse('up');
      if (soundOn) sounds.coin();
    } else if (office.money.balance < prevBalance.current) {
      setCashPulse('down');
      if (soundOn) sounds.spend();
    }
    prevBalance.current = office.money.balance;
    if (office.money.balance !== prevBalance.current) {
      const t = window.setTimeout(() => setCashPulse(null), 600);
      return () => window.clearTimeout(t);
    }
  }, [office.money.balance, soundOn]);
  const mood = getDirectorMoodQuip(office);
  const officeAsset = resolveTieredMachineAsset('office', officeTier);
  const officeHeroImg = officeAsset?.image ?? GAME_IMAGES.directorOffice;

  const triggerStampFeedback = (label: string) => {
    if (soundOn) sounds.stamp();
    setLastStampedText(label);
    window.setTimeout(() => {
      setLastStampedText((cur) => (cur === label ? null : cur));
    }, 1500);
  };

  return (
    <div className="space-y-5">
      {/* Hero Isometric Director's Office Diorama + Shift Control Desk */}
      <div className="grid grid-cols-1 lg:grid-cols-12 border-2 border-amber-500/35 rounded-xl overflow-hidden bg-[#1A1715] game-diorama-stage shadow-2xl">
        {/* Left: Warm Isometric Cutaway Diorama of Director's Office (Levels 1 → 5) */}
        <div className="lg:col-span-7 relative min-h-[260px] sm:min-h-[320px] bg-[#1A1715] overflow-hidden flex flex-col justify-between">
          <img
            src={officeHeroImg}
            alt={officeAsset?.name ?? 'Изометрический кабинет директора завода'}
            className="absolute inset-0 w-full h-full object-cover object-center transition-all duration-300"
            draggable={false}
          />
          {/* Subtle warm studio vignette */}
          <div className="absolute inset-0 bg-gradient-to-t from-[#1A1715] via-[#1A1715]/20 to-[#1A1715]/55 pointer-events-none" />
          <div className="absolute inset-0 bg-gradient-to-r from-[#1A1715]/35 via-transparent to-[#1A1715]/55 pointer-events-none" />

          {/* Top Bar: Office Level Name + Instant Tier Switcher (1 → 5) */}
          <div className="relative z-10 p-3.5 flex flex-wrap items-center justify-between gap-2">
            <div className="px-2.5 py-1 rounded-md border border-amber-500/45 bg-[#1B1613]/88 backdrop-blur-sm text-[11px] font-mono text-amber-100 flex items-center gap-2">
              <span
                className={`font-bold ${
                  officeTier === 5
                    ? 'text-purple-300'
                    : officeTier === 4
                      ? 'text-cyan-300'
                      : 'text-amber-300'
                }`}
              >
                Ур.{officeTier}
              </span>
              <span className="text-amber-100/90 truncate max-w-[220px] sm:max-w-none">
                {officeAsset?.name ?? 'Кабинет директора'}
              </span>
            </div>

            {onChangeOfficeTier && (
              <div className="flex items-center gap-2">
                {office.officeLevel !== undefined && (
                  <div className="flex items-center gap-1.5 rounded-md border border-amber-600/50 bg-[#151210]/90 backdrop-blur-sm px-2 py-1 text-[11px] font-mono">
                    <span className="text-amber-100">Кабинет Ур.{office.officeLevel}</span>
                    {office.officeUpgradePrice != null && (
                      <button
                        type="button"
                        disabled={apiBusy || office.money.balance < office.officeUpgradePrice}
                        onClick={() => {
                          triggerStampFeedback('КАБИНЕТ!');
                          onUpgradeOffice();
                        }}
                        title="Поднять кабинет. Сначала все шесть участков должны быть на следующем уровне."
                        className="px-1.5 py-0.5 rounded border border-cyan-400/60 text-cyan-200 hover:bg-cyan-500/20 disabled:opacity-40 disabled:cursor-not-allowed cursor-pointer"
                      >
                        ↑ {formatRubles(office.officeUpgradePrice)}
                      </button>
                    )}
                  </div>
                )}
                <div className="flex items-center rounded-md border border-amber-600/50 bg-[#151210]/90 backdrop-blur-sm overflow-hidden text-[11px] font-mono">
                {ALL_MACHINE_TIERS.map((t) => (
                  <button
                    key={t}
                    type="button"
                    onClick={() => onChangeOfficeTier(t)}
                    title={`Примерить кабинет Уровня ${t}`}
                    className={`px-2 py-1 border-l first:border-l-0 border-amber-800/50 transition-colors cursor-pointer ${
                      officeTier === t
                        ? t === 5
                          ? 'bg-purple-400 text-[#15101c] font-bold'
                          : t === 4
                            ? 'bg-cyan-400 text-[#0c1820] font-bold'
                            : 'bg-amber-400 text-[#1A1510] font-bold'
                        : 'text-amber-200/80 hover:bg-amber-500/20 hover:text-white'
                    }`}
                  >
                    {t}
                  </button>
                ))}
                </div>
              </div>
            )}
          </div>

          {/* Floating Coffee Steam & Mood Plaque */}
          <div className="relative z-10 w-full p-4 flex flex-wrap items-end justify-between gap-3">
            <div className="max-w-lg rounded-lg border border-amber-500/45 bg-[#1B1613]/92 backdrop-blur-sm px-3.5 py-2.5 shadow-xl">
              <div className="flex items-center gap-2">
                <span className="relative inline-flex items-center justify-center">
                  <Coffee className="w-4 h-4 text-amber-300" />
                  <span className="absolute -top-2 left-1 text-[9px] text-amber-200/80 animate-steam-rise pointer-events-none">
                    ~
                  </span>
                </span>
                <span className={`text-xs font-bold tracking-wide ${mood.moodColor}`}>
                  {mood.title}
                </span>
                <span className="text-[10px] font-mono text-amber-200/60 ml-auto">
                  Смена {office.shift + 1}/{office.horizonShifts}
                </span>
              </div>
              <p className="text-xs text-amber-100/90 mt-1 leading-relaxed">{mood.quote}</p>
            </div>

            {lastStampedText && (
              <div className="animate-stamp-pop px-3 py-1.5 rounded-md border-2 border-amber-300 bg-[#2C1A12]/95 text-xs font-mono font-bold uppercase tracking-wider text-amber-200 shadow-lg flex items-center gap-1.5">
                <Stamp className="w-3.5 h-3.5 text-amber-300" />
                {lastStampedText}
              </div>
            )}
          </div>
        </div>

        {/* Right: Director's Brass Control Panel (Safe, Clock, Warehouse, Advance Shift) */}
        <div className="lg:col-span-5 p-4 sm:p-5 bg-[#201B17] border-t lg:border-t-0 lg:border-l border-amber-900/45 flex flex-col justify-between gap-4">
          {/* 3 Compact Desk Gauges (Strictly Director's Asymmetry — NO shopfloor queues/machines!) */}
          <div className="grid grid-cols-3 gap-2.5">
            <div className="rounded-lg border border-amber-700/45 bg-[#171310] p-2.5">
              <div className="flex items-center justify-between text-[10px] font-mono text-amber-200/70">
                <span>Сейф</span>
                <button
                  type="button"
                  onClick={() => {
                    if (volume > 0) {
                      mutedVolume.current = volume;
                      onVolumeChange?.(0);
                    } else {
                      onVolumeChange?.(mutedVolume.current || 0.7);
                    }
                  }}
                  className={`text-[10px] ${soundOn ? 'text-amber-300' : 'text-slate-500'}`}
                  title={soundOn ? 'Звук вкл' : 'Звук выкл'}
                >
                  {soundOn ? '🔊' : '🔇'}
                </button>
              </div>
              <div
                className={`text-lg sm:text-xl font-mono font-bold tabular-nums mt-1 transition-all duration-300 ${
                  cashPulse === 'up' ? 'text-emerald-300 scale-110' :
                  cashPulse === 'down' ? 'text-rose-400 scale-110' :
                  office.money.balance < 0 ? 'text-orange-300' : 'text-amber-100'
                }`}
              >
                {formatRubles(office.money.balance)}
              </div>
              <div className="text-[9px] font-mono tabular-nums text-emerald-300/80 mt-0.5 truncate">
                +{formatRubles(office.money.income)}
              </div>
            </div>

            <div className="rounded-lg border border-amber-700/45 bg-[#171310] p-2.5">
              <div className="flex items-center justify-between text-[10px] font-mono text-amber-200/70">
                <span>Часы</span>
                <Clock className="w-3.5 h-3.5 text-amber-400" />
              </div>
              <div className="text-sm sm:text-base font-mono font-bold tabular-nums text-amber-100 mt-1">
                Смена {office.shift + 1}
              </div>
              <div className="text-[9px] font-mono tabular-nums text-amber-200/65 mt-0.5">
                мин. {office.minute} / +720м
              </div>
            </div>

            <div className="rounded-lg border border-amber-700/45 bg-[#171310] p-2.5">
              <div className="flex items-center justify-between text-[10px] font-mono text-amber-200/70">
                <span>Склад</span>
                <Package className="w-3.5 h-3.5 text-emerald-400" />
              </div>
              <div className="text-sm sm:text-base font-mono font-bold tabular-nums text-amber-100 mt-1">
                {office.warehouse.stored}
                <span className="text-[11px] font-normal text-amber-200/55">
                  /{office.warehouse.capacity}
                </span>
              </div>
              <div className="text-[9px] font-mono tabular-nums text-emerald-300/80 mt-0.5">
                заполнен {office.warehouse.filled}%
              </div>
            </div>
          </div>

          {/* Primary Shift Advance & Rewind Controls */}
          <div className="space-y-2.5">
            <div className="flex items-center gap-2">
              <button
                type="button"
                disabled={apiBusy || clockBusy}
                onClick={() => {
                  if (liveSessionId && onToggleClock) {
                    onToggleClock();
                    return;
                  }
                  triggerStampFeedback(`СМЕНА ${office.shift + 2}!`);
                  onAdvanceShift();
                }}
                className="flex-1 px-4 py-2.5 rounded-lg text-xs font-mono font-bold bg-amber-400 text-[#1A1510] hover:bg-amber-300 active:scale-[0.99] transition-all flex items-center justify-center gap-2 shadow-lg cursor-pointer"
              >
                {liveSessionId ? (
                  clock?.running ? (
                    <>
                      <Pause className="w-4 h-4" /> Пауза
                    </>
                  ) : (
                    <>
                      <Play className="w-4 h-4" /> Продолжить
                    </>
                  )
                ) : (
                  <>
                    <FastForward className="w-4 h-4" />
                    Закрыть смену (+720 мин)
                  </>
                )}
              </button>
              <button
                type="button"
                disabled={apiBusy}
                onClick={onRewind}
                title="Откат к смене 1 с сохранением сценария"
                className="px-3 py-2.5 rounded-lg text-xs font-mono border border-amber-700/60 bg-[#171310] text-amber-200 hover:border-amber-400 hover:text-amber-100 transition-colors cursor-pointer"
              >
                <RotateCcw className="w-4 h-4" />
              </button>
            </div>
            {liveSessionId && onSetPace && (
              <div className="flex flex-wrap items-center gap-1.5">
                <span className="text-[11px] font-mono text-amber-200/70 uppercase tracking-wide mr-1">
                  Темп
                </span>
                {[
                  { scale: 1, label: '1×', hint: 'смена за час' },
                  { scale: 6, label: '6×', hint: 'смена за 10 минут' },
                  { scale: 24, label: '24×', hint: 'смена за 2,5 минуты' },
                  { scale: 60, label: '60×', hint: 'смена за минуту' },
                ].map((item) => {
                  const active = (clock?.timeScale ?? 1) === item.scale;
                  return (
                    <button
                      key={item.scale}
                      type="button"
                      disabled={clockBusy || paceBusy}
                      onClick={() => onSetPace(item.scale)}
                      title={`Темп ${item.label}: ${item.hint}`}
                      className={`px-2.5 py-1.5 rounded text-xs font-mono font-semibold border transition-colors cursor-pointer ${
                        active
                          ? 'border-amber-400 bg-amber-400/20 text-amber-100'
                          : 'border-amber-800/60 text-amber-200/80 hover:border-amber-400 hover:text-amber-100'
                      }`}
                    >
                      {item.label}
                    </button>
                  );
                })}
                {paceNotice && (
                  <span className="text-[11px] font-mono text-rose-300">{paceNotice}</span>
                )}
              </div>
            )}

            {/* Post-Decision Shopfloor Diorama Walkdown CTA */}
            <div className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-amber-900/40">
              <button
                type="button"
                onClick={() => onOpenShopReview(office.minute > 0 ? office.minute : undefined)}
                className="flex-1 px-3 py-2 rounded-lg text-xs font-mono font-semibold border border-emerald-400/60 bg-emerald-500/15 text-emerald-200 hover:bg-emerald-500/25 transition-colors flex items-center justify-center gap-1.5 cursor-pointer"
              >
                <span>
                  {decisionMadeThisShift
                    ? 'Спуститься в макет цеха на разбор'
                    : 'Открыть разбор в макете цеха'}
                </span>
                <ArrowRight className="w-3.5 h-3.5" />
              </button>

              <button
                type="button"
                onClick={onToggleIntegrationPanel}
                className="px-2.5 py-2 rounded-lg text-[11px] font-mono border border-amber-800/60 bg-[#171310] text-amber-200/80 hover:border-amber-400 hover:text-amber-100 flex items-center gap-1 cursor-pointer"
              >
                <Server className="w-3.5 h-3.5" />
                {liveSessionId ? 'API /v1' : '/v1'}
              </button>
            </div>
          </div>
        </div>
      </div>

      {/* Optional Variant A API & OpenAPI Connection Panel */}
      {(showIntegrationPanel || apiStatusMsg) && (
        <div className="rounded-xl border border-amber-700/45 bg-[#1D1916] game-diorama-stage p-4 space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2 text-xs font-mono text-amber-100">
              <FileCode2 className="w-4 h-4 text-amber-400" />
              <span>
                Вариант A (один адрес <code className="text-amber-300">/v1</code>, hash-маршруты,
                без CORS)
              </span>
            </div>
            <div className="flex items-center gap-2">
              <button
                type="button"
                disabled={apiBusy}
                onClick={onInspectOpenApi}
                className="px-3 py-1 rounded text-xs font-mono border border-amber-800/70 bg-[#14110E] text-amber-100 hover:border-amber-400"
              >
                GET /v1/openapi.json
              </button>
              <button
                type="button"
                disabled={apiBusy}
                onClick={onConnectLiveSession}
                className="px-3 py-1 rounded text-xs font-mono border border-amber-400/70 bg-amber-500/20 text-amber-100 hover:bg-amber-500/30"
              >
                POST /v1/sessions
              </button>
            </div>
          </div>

          {apiStatusMsg && (
            <div className="text-xs font-mono text-amber-200 bg-amber-500/12 border border-amber-500/40 rounded px-3 py-2">
              {apiStatusMsg}
            </div>
          )}

          {openApiInfo && (
            <div className="text-[11px] font-mono text-amber-200/70 border-t border-amber-900/40 pt-2">
              Схема OpenAPI ({openApiInfo.version}), маршрутов: {openApiInfo.pathCount} —{' '}
              <span className="text-amber-100">{openApiInfo.paths.slice(0, 6).join(', ')}…</span>
            </div>
          )}
        </div>
      )}

      {/* Main Wooden Desk Split: Incoming Contract Folders (Left) + Orders, Gauges, Equipment Shop (Right) */}
      <div className="grid grid-cols-1 xl:grid-cols-12 gap-5">
        {/* Left: Incoming Order Folders with Tactile Rubber-Stamp Buttons */}
        <div className="xl:col-span-7 rounded-xl border border-amber-700/35 bg-[#0B101B] overflow-hidden">
          <div className="flex items-center justify-between px-4 py-3 border-b border-amber-700/30 bg-[#101726]">
            <div>
              <h2 className="text-sm font-bold text-slate-100 flex items-center gap-2">
                <Stamp className="w-4 h-4 text-amber-400" />
                Папки заказов на столе ({office.offers.length})
              </h2>
              <p className="text-xs text-slate-400">
                Поставьте печать на срок (короткий / обычный / длинный) или отправьте папку в шредер
              </p>
            </div>
          </div>

          <div className="p-3.5 space-y-3 max-h-[680px] overflow-y-auto">
            {office.offers.length === 0 ? (
              <div className="p-8 text-center rounded-lg border border-dashed border-amber-700/40 text-xs font-mono text-slate-400">
                Стол блестит чистотой — все контракты разобраны! Нажмите «Закрыть смену (+720 мин)».
              </div>
            ) : (
              office.offers.map((offer) => (
                <div
                  key={offer.id}
                  className="game-contract-paper rounded-xl border p-3.5 space-y-3 shadow-md transition-transform hover:-translate-y-0.5"
                >
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="px-2 py-0.5 rounded bg-amber-500/20 border border-amber-500/45 font-mono text-xs font-bold text-amber-200">
                        {offer.id}
                      </span>
                      {offer.complexity && (
                        <span className="inline-flex items-center gap-0.5" title={offer.complexity}>
                          {[1, 2, 3].slice(0, offer.complexity === 'simple' ? 1 : offer.complexity === 'medium' ? 2 : 3).map((n) => (
                            <Circle key={n} className={`w-2.5 h-2.5 ${
                              offer.complexity === 'complex' ? 'text-rose-400 fill-rose-400' :
                              offer.complexity === 'medium' ? 'text-amber-400 fill-amber-400' :
                              'text-slate-400 fill-slate-400'
                            }`} />
                          ))}
                        </span>
                      )}
                      {offer.blockedArea && <Lock className="w-3.5 h-3.5 text-rose-400" />}
                      <div className="flex flex-wrap items-center gap-1.5">
                        {offer.lines.map((line) => {
                          const st = getPartTypeStyle(line.typeId, allTypeIds);
                          return (
                            <span
                              key={`${offer.id}-${line.typeId}`}
                              className="inline-flex items-center gap-1 px-2 py-0.5 rounded bg-[#161310]/80 border border-amber-900/45 text-xs font-mono text-amber-100"
                            >
                              <MiniaturePartIcon typeId={line.typeId} color={st.accentHex} size={14} />
                              <span>{partTypeNames.get(line.typeId) ?? line.typeId}</span>
                              <strong className="text-amber-300">×{line.pieces}</strong>
                            </span>
                          );
                        })}
                      </div>
                    </div>

                    <div className="flex items-center gap-3">
                      <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded bg-rose-500/15 border border-rose-500/30 text-xs font-mono text-rose-300">
                        <TrendingDown className="w-+3 h-3" />
                        {formatRubles(offer.material)}
                      </span>
                      <button
                        type="button"
                        onClick={() => {
                          if (soundOn) sounds.shred();
                          triggerStampFeedback('В ШРЕДЕР!');
                          onRejectOffer(offer);
                        }}
                        className="px-2 py-1 rounded text-[11px] font-mono border border-slate-700/70 text-slate-400 hover:border-orange-400 hover:text-orange-300 transition-colors cursor-pointer active:scale-90"
                      >
                        🗑
                      </button>
                    </div>
                  </div>

                  <OrderScene
                    lines={offer.lines}
                    routes={partRoutes}
                    amount={Math.max(0, ...offer.terms.map((t) => t.payment), offer.payment ?? 0)}
                    urgent={offer.terms.some((t) => t.risky)}
                    icons={orderIcons.icons}
                    scale={orderIcons.scale}
                  />

                  {/* Three Tactile Stamp Term Options */}
                  <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
                    {offer.terms.map((t) => (
                      <button
                        key={t.kind}
                        type="button"
                        disabled={apiBusy || Boolean(offer.blockedArea)}
                        onClick={() => {
                          triggerStampFeedback(`ВЗЯТ: ${t.label.toUpperCase()}`);
                          onTakeOffer(offer, t.kind);
                        }}
                        className={`text-left p-2.5 rounded-lg border-2 transition-all active:scale-[0.98] cursor-pointer ${
                          t.risky
                            ? 'border-orange-500/50 bg-orange-500/10 hover:border-orange-400 hover:bg-orange-500/15'
                            : 'border-amber-700/45 bg-[#15120F]/90 hover:border-amber-400 hover:bg-amber-500/10'
                        }`}
                      >
                        <div className="flex items-center justify-between text-xs font-mono">
                          <span className="font-bold text-amber-100 uppercase">{t.label}</span>
                          <span className="text-amber-200/70 tabular-nums">{t.shifts} см.</span>
                        </div>
                        <div className="mt-1.5 flex items-center justify-between font-mono tabular-nums">
                          <span className="text-sm font-bold text-emerald-300">
                            {formatRubles(t.payment)}
                          </span>
                          <MoneyBags amount={t.payment} compact icons={orderIcons.icons} scale={orderIcons.scale} />
                        </div>
                        <div className="mt-1 flex items-center justify-between text-[10px]">
                          <span className={`inline-flex items-center gap-0.5 font-mono ${
                            t.profit > 5000 ? 'text-emerald-300 text-xs' : 'text-emerald-400/80'
                          }`}>
                            <TrendingUp className="w-3 h-3" />
                            +{formatRubles(t.profit)}
                          </span>
                          {t.risky && <Flame className="w-3.5 h-3.5 text-orange-400" />}
                        </div>
                      </button>
                    ))}
                  </div>
                </div>
              ))
            )}
          </div>
        </div>

        {/* Right Column: Signed Orders, Workshop Load Gauges (numbers only), Illustrated Machine Catalog, Notebook */}
        <div className="xl:col-span-5 space-y-5">
          {/* Active Orders Tray */}
          <div className="rounded-xl border border-amber-700/35 bg-[#0B101B] overflow-hidden">
            <div className="px-4 py-3 border-b border-amber-700/30 bg-[#101726]">
              <h2 className="text-sm font-bold text-slate-100">
                Подписанные заказы ({office.orders.length})
              </h2>
            </div>
            <div className="divide-y divide-slate-800/70 max-h-[230px] overflow-y-auto">
              {office.orders.length === 0 ? (
                <div className="p-5 text-xs font-mono text-slate-400 text-center">
                  Штампуйте заказ слева, затем нажмите «Пустить в цех!».
                </div>
              ) : (
                [...office.orders].reverse().map((ord) => {
                  const isTaken = ord.phase === 'taken';
                  const deficit = Math.max(0, ord.material - office.money.balance);
                  const refusalText = isTaken
                    ? deficit > 0
                      ? `Запуск отклонён: материал стоит ${ord.material}, на счёте ${office.money.balance}.`
                      : ord.launchBlocked
                    : null;
                  return (
                  <div
                    key={ord.id}
                    className="px-4 py-3 flex items-start justify-between gap-3 text-xs"
                  >
                    <div className="min-w-0">
                      <div className="flex items-center gap-2 font-mono">
                        <span className="font-bold text-slate-100">{ord.id}</span>
                        <span className="text-slate-400">({ord.termLabel})</span>
                        <span
                          className={
                            ord.phase === 'paid' || ord.phase === 'done'
                              ? 'text-emerald-300'
                              : ord.phase === 'launched'
                                ? 'text-cyan-300'
                                : ord.phase === 'penalized'
                                  ? 'text-rose-400'
                                  : 'text-amber-300'
                          }
                        >
                          {ord.phase === 'paid' ? '✓' : ord.phase === 'launched' ? '⚙' : ord.phase === 'penalized' ? '✗' : '○'}
                        </span>
                      </div>
                      <div className="h-1 bg-slate-800 mt-1 rounded overflow-hidden">
                        <div
                          className={`h-full ${
                            ord.phase === 'paid' ? 'bg-emerald-400 w-full' :
                            ord.phase === 'done' ? 'bg-cyan-400 w-3/4' :
                            ord.phase === 'launched' ? 'bg-cyan-400 w-1/2' :
                            ord.phase === 'penalized' ? 'bg-rose-400 w-full' :
                            'bg-amber-400 w-1/4'
                          }`}
                        />
                      </div>
                      <div className="font-mono text-[11px] text-slate-400 tabular-nums mt-0.5">
                        Выручка {formatRubles(ord.payment)} · Сырьё {formatRubles(ord.material)}
                        {ord.due !== null ? ` · Срок м.${ord.due}` : ''}
                      </div>
                    </div>

                    {ord.phase === 'taken' && (
                      <div className="flex flex-col items-end gap-1 shrink-0 max-w-[240px]">
                        <button
                          type="button"
                          disabled={apiBusy}
                          onClick={() => {
                            triggerStampFeedback('В ЦЕХ!');
                            onLaunchOrder(ord);
                          }}
                          className="px-3 py-1.5 rounded-lg text-xs font-mono font-bold bg-emerald-500/20 border border-emerald-400 text-emerald-200 hover:bg-emerald-500/30 shrink-0 inline-flex items-center gap-1 cursor-pointer"
                        >
                          <Play className="w-3 h-3" /> В цех!
                        </button>
                        {refusalText && (
                          <p className="text-[10px] leading-snug font-mono text-amber-200 text-right">
                            {refusalText}
                          </p>
                        )}
                      </div>
                    )}
                  </div>
                  );
                })
              )}
            </div>
          </div>

          {/* Numeric Area Load Gauges (Strictly NO shopfloor queues!) */}
          <div className="rounded-xl border border-amber-700/35 bg-[#0B101B] overflow-hidden">
            <div className="px-4 py-2.5 border-b border-amber-700/30 bg-[#101726] flex items-center justify-between">
              <h2 className="text-xs font-mono uppercase tracking-wider text-slate-300">
                Сводка мастера по участкам (%)
              </h2>
              <span className="text-[10px] font-mono text-slate-500">очереди скрыты</span>
            </div>
            <div className="p-3.5 grid grid-cols-2 gap-2.5">
              {office.areas.map((a) => {
                const loadPct: number = a.loadPct ?? 0;
                const canUpgrade = a.upgradePrice != null && office.money.balance >= a.upgradePrice;
                return (
                <div
                  key={a.areaId}
                  className="rounded-lg border border-slate-800 bg-[#070A12] px-3 py-2 font-mono"
                >
                  <div className="flex items-center justify-between gap-2 text-[11px]">
                    <span className="text-slate-200 truncate">{a.areaName}</span>
                    <span
                      className={`font-bold tabular-nums ${
                        loadPct >= 80
                          ? 'text-orange-300'
                          : loadPct >= 45
                            ? 'text-amber-300'
                            : 'text-emerald-300'
                      }`}
                    >
                      {loadPct}%
                    </span>
                  </div>
                  <div className="h-1.5 rounded-full bg-slate-800 mt-1.5 overflow-hidden">
                    <div
                      className={`h-full rounded-full transition-all duration-300 ${
                        loadPct >= 80
                          ? 'bg-orange-400'
                          : loadPct >= 45
                            ? 'bg-amber-400'
                            : 'bg-emerald-400'
                      }`}
                      style={{ width: `${Math.min(100, loadPct)}%` }}
                    />
                  </div>
                  <div className="flex items-center justify-between gap-2 mt-1.5">
                    <span className="text-[10px] text-slate-500 tabular-nums">
                      {a.level !== undefined ? `Ур.${a.level}` : ''}
                      {a.level !== undefined ? ' · ' : ''}
                      станков: {a.machinesCount}
                    </span>
                    {a.upgradePrice != null && (
                      <button
                        type="button"
                        disabled={apiBusy || !canUpgrade}
                        onClick={() => {
                          triggerStampFeedback('УЧАСТОК!');
                          onUpgradeArea(a.areaId);
                        }}
                        className="px-1.5 py-0.5 rounded text-[10px] font-mono border border-violet-400/50 text-violet-200 hover:bg-violet-500/20 disabled:opacity-40 disabled:cursor-not-allowed cursor-pointer"
                      >
                        ↑ {formatRubles(a.upgradePrice)}
                      </button>
                    )}
                  </div>
                </div>
                );
              })}
            </div>
          </div>

          {/* Illustrated Miniature Equipment Catalog */}
          <div className="rounded-xl border border-amber-700/35 bg-[#0B101B] overflow-hidden">
            <div className="px-4 py-2.5 border-b border-amber-700/30 bg-[#101726] flex items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <ShoppingCart className="w-3.5 h-3.5 text-amber-400" />
                <h2 className="text-xs font-mono uppercase tracking-wider text-slate-300">
                  Каталог станков-миниатюр
                </h2>
              </div>
              {onOpenGallery && (
                <button
                  type="button"
                  onClick={onOpenGallery}
                  className="px-2 py-1 rounded text-[11px] font-mono font-semibold border border-amber-400/60 bg-amber-500/15 text-amber-200 hover:bg-amber-400 hover:text-slate-950 transition-colors inline-flex items-center gap-1 cursor-pointer whitespace-nowrap"
                >
                  <Images className="w-3 h-3" />
                  Все уровни 1–5
                </button>
              )}
            </div>
            <div className="divide-y divide-slate-800/70">
              {office.purchases.map((item) => {
                const canAfford = office.money.balance >= item.price;
                const thumbImg = getMachinePurchaseImage(item.typeId, item.areaId);
                return (
                  <div
                    key={item.typeId}
                    className="px-3.5 py-2.5 flex items-center justify-between gap-3 text-xs"
                  >
                    <div className="flex items-center gap-2.5 min-w-0">
                      <div className="w-12 h-12 rounded-lg overflow-hidden border border-amber-700/50 bg-[#1A1715] game-diorama-stage shrink-0">
                        <img
                          src={thumbImg}
                          alt={item.name}
                          className="w-full h-full object-cover"
                          draggable={false}
                        />
                      </div>
                      <div className="min-w-0">
                        <div className="font-semibold text-slate-100 truncate">{item.name}</div>
                        <div className="text-[11px] font-mono text-slate-400 tabular-nums">
                          {item.areaName} · в цехе: {item.owned ?? 0}
                        </div>
                      </div>
                    </div>

                    <button
                      type="button"
                      disabled={apiBusy || !canAfford}
                      onClick={() => {
                        triggerStampFeedback('КУПЛЕНО В ЦЕХ!');
                        onPurchaseMachine(item);
                      }}
                      className={`px-2.5 py-1.5 rounded-lg text-xs font-mono font-semibold tabular-nums border transition-colors shrink-0 ${
                        canAfford
                          ? 'border-amber-400/70 bg-amber-500/20 text-amber-200 hover:bg-amber-500/30 cursor-pointer'
                          : 'border-slate-800 bg-[#07090F] text-slate-500 cursor-not-allowed'
                      }`}
                    >
                      Купить · {formatRubles(item.price)}
                    </button>
                  </div>
                );
              })}
            </div>
          </div>

          {/* Director's Decision Notebook & Saved Scenarios */}
          <div className="rounded-xl border border-amber-700/35 bg-[#0B101B] overflow-hidden">
            <div className="px-4 py-2.5 border-b border-amber-700/30 bg-[#101726] flex items-center justify-between">
              <span className="text-xs font-mono uppercase tracking-wider text-slate-300 flex items-center gap-1.5">
                <History className="w-3.5 h-3.5 text-amber-400" />
                Блокнот директора ({office.journal.length}) и сценарии ({scenarios.length})
              </span>
            </div>
            <div className="p-3 space-y-2 max-h-[180px] overflow-y-auto text-[11px] font-mono">
              {scenarios.map((sc) => (
                <div
                  key={sc.id}
                  className="flex items-center justify-between rounded px-2.5 py-1.5 border border-purple-500/35 bg-purple-500/8 text-purple-200"
                >
                  <span className="truncate">
                    Сценарий: {sc.name} (баланс {formatRubles(sc.outcome.balance)})
                  </span>
                  <button
                    type="button"
                    onClick={() => onDeleteScenario(sc.id)}
                    className="text-purple-300 hover:text-white ml-2"
                    title="Удалить сценарий"
                  >
                    <Trash2 className="w-3 h-3" />
                  </button>
                </div>
              ))}
              {office.journal.length === 0 ? (
                <div className="text-slate-500 text-center py-2">
                  Блокнот чист — подпишите первый заказ!
                </div>
              ) : (
                office.journal.map((j, idx) => (
                  <div
                    key={`${j.at}-${idx}`}
                    className="flex items-start justify-between gap-2 text-slate-300 border-b border-slate-800/50 pb-1.5"
                  >
                    <span>{j.summary}</span>
                    <span className="text-slate-500 tabular-nums shrink-0">м.{j.at}</span>
                  </div>
                ))
              )}
            </div>
          </div>
        </div>
      </div>
    </div>
  );
};
