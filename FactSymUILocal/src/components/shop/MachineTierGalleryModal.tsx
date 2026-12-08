import React, { useState } from 'react';
import {
  ArrowRight,
  Check,
  ChevronLeft,
  ChevronRight,
  Eye,
  FolderOpen,
  Layers,
  X,
  ZoomIn,
} from 'lucide-react';
import {
  ALL_MACHINE_TIERS,
  EXTRA_WORKSHOP_MINIATURES,
  MACHINE_TIER_CATALOG,
  resolveTieredMachineAsset,
  type MachineLineId,
  type MachineTier,
  type MachineTierAsset,
  type MachineTierLine,
  type MachineTierPreviewMap,
} from '../../utils/gameAssets';

interface MachineTierGalleryModalProps {
  open: boolean;
  previewTiers: MachineTierPreviewMap;
  onChangePreviewTier: (lineId: MachineLineId, tier: MachineTier) => void;
  onSetAllPreviewTiers: (tier: MachineTier) => void;
  onClose: () => void;
}

export const MachineTierGalleryModal: React.FC<MachineTierGalleryModalProps> = ({
  open,
  previewTiers,
  onChangePreviewTier,
  onSetAllPreviewTiers,
  onClose,
}) => {
  const [activeTab, setActiveTab] = useState<'production' | 'support'>('production');
  const [lightboxAsset, setLightboxAsset] = useState<MachineTierAsset | null>(null);
  const [lightboxExtra, setLightboxExtra] = useState<
    (typeof EXTRA_WORKSHOP_MINIATURES)[number] | null
  >(null);

  if (!open) return null;

  const productionLines = MACHINE_TIER_CATALOG.filter((l) => l.category === 'production');
  const supportLines = MACHINE_TIER_CATALOG.filter((l) => l.category === 'support');

  const openTierLightbox = (asset: MachineTierAsset) => {
    setLightboxExtra(null);
    setLightboxAsset(asset);
  };

  const stepLightboxTier = (delta: -1 | 1) => {
    if (!lightboxAsset) return;
    const line = MACHINE_TIER_CATALOG.find((l) => l.lineId === lightboxAsset.lineId);
    if (!line || line.tiers.length === 0) return;
    const curIdx = line.tiers.findIndex((t) => t.tier === lightboxAsset.tier);
    const safeCur = curIdx >= 0 ? curIdx : 0;
    const nextIdx = (safeCur + delta + line.tiers.length) % line.tiers.length;
    setLightboxAsset(line.tiers[nextIdx]);
  };

  const selectLightboxTier = (tier: MachineTier) => {
    if (!lightboxAsset) return;
    const line = MACHINE_TIER_CATALOG.find((l) => l.lineId === lightboxAsset.lineId);
    const next = line?.tiers.find((t) => t.tier === tier);
    if (next) setLightboxAsset(next);
  };

  const renderTierLineSection = (line: MachineTierLine) => {
    const resolvedCurrent = resolveTieredMachineAsset(line.lineId, previewTiers[line.lineId]);
    const activeTierInShop = resolvedCurrent?.tier ?? previewTiers[line.lineId];
    const gridColsClass =
      line.tiers.length >= 5
        ? 'grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-5'
        : 'grid-cols-1 md:grid-cols-3';

    return (
      <section key={line.lineId} className="space-y-3">
        <div className="flex flex-wrap items-baseline justify-between gap-2 pb-2 border-b border-amber-900/40">
          <div>
            <h3 className="text-base font-bold text-amber-50">{line.title}</h3>
            <p className="text-xs text-amber-200/70">{line.subtitle}</p>
          </div>
          <div className="text-xs font-mono text-amber-300 tabular-nums">
            Сейчас в макете цеха: Уровень {activeTierInShop}
          </div>
        </div>

        <div className={`grid ${gridColsClass} gap-3.5`}>
          {line.tiers.map((asset, idx) => {
            const isActiveInShop = activeTierInShop === asset.tier;
            const tierAccentText =
              asset.tier === 5
                ? 'text-purple-300'
                : asset.tier === 4
                  ? 'text-cyan-300'
                  : 'text-amber-300';
            const activeBorderClass =
              asset.tier === 5
                ? 'border-purple-400 shadow-[0_0_24px_rgba(192,132,252,0.22)]'
                : asset.tier === 4
                  ? 'border-cyan-400 shadow-[0_0_24px_rgba(34,211,238,0.2)]'
                  : 'border-amber-400 shadow-[0_0_24px_rgba(251,191,36,0.18)]';

            return (
              <div
                key={`${asset.lineId}-${asset.tier}`}
                className={`rounded-xl border overflow-hidden bg-[#1D1916] flex flex-col transition-all ${
                  isActiveInShop
                    ? activeBorderClass
                    : 'border-amber-900/50 hover:border-amber-600/70'
                }`}
              >
                <button
                  type="button"
                  onClick={() => openTierLightbox(asset)}
                  className="group relative aspect-square w-full bg-[#1A1715] overflow-hidden cursor-zoom-in text-left"
                >
                  <img
                    src={asset.image}
                    alt={`${asset.name} — ${asset.tierLabel}`}
                    referrerPolicy="no-referrer"
                    className="w-full h-full object-cover transition-transform duration-300 group-hover:scale-[1.04]"
                    draggable={false}
                  />
                  <div className="absolute inset-0 bg-gradient-to-t from-[#1A1715]/88 via-transparent to-transparent pointer-events-none" />

                  <span className="absolute top-2.5 right-2.5 p-1.5 rounded-lg bg-[#1A1715]/80 border border-amber-700/50 text-amber-200 opacity-0 group-hover:opacity-100 transition-opacity">
                    <ZoomIn className="w-3.5 h-3.5" />
                  </span>

                  <div className="absolute bottom-2.5 left-3 right-3 flex items-end justify-between gap-1.5">
                    <div className="min-w-0">
                      <div className={`text-[10px] font-mono ${tierAccentText}`}>
                        {asset.tierLabel}
                      </div>
                      <div className="text-[13px] font-bold text-amber-50 leading-snug truncate">
                        {asset.name}
                      </div>
                    </div>
                    {idx < line.tiers.length - 1 && (
                      <ArrowRight className="w-3.5 h-3.5 text-amber-400/60 hidden xl:block shrink-0" />
                    )}
                  </div>
                </button>

                <div className="p-3.5 flex-1 flex flex-col justify-between gap-3">
                  <div className="space-y-1.5">
                    <div className="text-[11px] font-mono text-amber-200/75">{asset.eraLabel}</div>
                    <p className="text-xs text-amber-100/85 leading-relaxed">{asset.description}</p>
                    <p className="text-[11px] text-amber-300/80 italic">«{asset.humorNote}»</p>
                  </div>

                  <div className="pt-2.5 border-t border-amber-900/40 flex items-center justify-between gap-2">
                    <span
                      className="text-[10px] font-mono text-amber-200/50 truncate flex items-center gap-1"
                      title={`src/assets/images/${asset.fileName}`}
                    >
                      <FolderOpen className="w-3 h-3 shrink-0" />
                      {asset.fileName.replace(/_\d+\.jpg$/, '.jpg')}
                    </span>

                    <button
                      type="button"
                      onClick={() => onChangePreviewTier(line.lineId, asset.tier)}
                      className={`px-2.5 py-1.5 rounded-lg text-[11px] font-mono font-semibold transition-colors shrink-0 inline-flex items-center gap-1 cursor-pointer ${
                        isActiveInShop
                          ? 'bg-amber-400 text-[#1A1510]'
                          : 'border border-amber-700/60 bg-[#151210] text-amber-200 hover:border-amber-400 hover:text-white'
                      }`}
                    >
                      {isActiveInShop ? (
                        <>
                          <Check className="w-3 h-3" /> В цеху
                        </>
                      ) : (
                        'Примерить'
                      )}
                    </button>
                  </div>
                </div>
              </div>
            );
          })}
        </div>
      </section>
    );
  };

  const activeLightboxLine = lightboxAsset
    ? MACHINE_TIER_CATALOG.find((l) => l.lineId === lightboxAsset.lineId) ?? null
    : null;

  return (
    <div
      className="fixed inset-0 z-50 bg-black/80 backdrop-blur-sm flex items-center justify-center p-3 sm:p-6"
      onClick={onClose}
    >
      <div
        onClick={(e) => e.stopPropagation()}
        className="w-full max-w-[1440px] max-h-[92vh] rounded-xl border-2 border-amber-500/40 bg-[#1A1715] game-diorama-stage flex flex-col overflow-hidden shadow-2xl"
      >
        {/* Top Modal Header */}
        <div className="px-5 py-4 border-b border-amber-800/45 bg-[#221D19] flex flex-wrap items-center justify-between gap-3">
          <div>
            <h2 className="text-base sm:text-lg font-bold text-amber-50">
              Галерея завода · Все участки и уровни (1 → 5)
            </h2>
            <p className="text-xs text-amber-200/70 mt-0.5">
              25 изометрических миниатюр сохранены в{' '}
              <code className="font-mono text-amber-300">src/assets/images/</code> — примерьте любую эпоху на макете цеха
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {/* Quick Preview Entire Plant at Tier 1..5 */}
            <div className="flex items-center border border-amber-800/60 bg-[#151210] rounded-lg overflow-hidden text-xs font-mono">
              <span className="px-2.5 py-1.5 text-amber-200/70 hidden md:inline">Весь цех:</span>
              {ALL_MACHINE_TIERS.map((t) => {
                const allMatch =
                  previewTiers.lathe === t &&
                  previewTiers.mill === t &&
                  previewTiers.furnace === t &&
                  previewTiers.bench === t &&
                  previewTiers.qc === t &&
                  previewTiers.warehouse === t;
                return (
                  <button
                    key={t}
                    type="button"
                    onClick={() => onSetAllPreviewTiers(t)}
                    className={`px-2.5 py-1.5 border-l border-amber-800/60 transition-colors cursor-pointer whitespace-nowrap ${
                      allMatch
                        ? t === 5
                          ? 'bg-purple-400 text-[#15101c] font-bold'
                          : t === 4
                            ? 'bg-cyan-400 text-[#0c1820] font-bold'
                            : 'bg-amber-400 text-[#1A1510] font-bold'
                        : 'text-amber-200 hover:bg-amber-500/15'
                    }`}
                  >
                    Ур.{t}
                  </button>
                );
              })}
            </div>

            <button
              type="button"
              onClick={onClose}
              className="p-2 rounded-lg border border-amber-800/60 bg-[#151210] text-amber-200 hover:text-white hover:border-amber-400 transition-colors cursor-pointer"
              title="Закрыть галерею"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        </div>

        {/* Sub-navigation Tabs */}
        <div className="px-5 py-2.5 border-b border-amber-900/40 bg-[#1E1A16] flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-1 p-1 rounded-lg bg-[#14110E] border border-amber-900/50">
            <button
              type="button"
              onClick={() => setActiveTab('production')}
              className={`px-3 py-1.5 rounded-md text-xs font-medium transition-colors cursor-pointer whitespace-nowrap flex items-center gap-1.5 ${
                activeTab === 'production'
                  ? 'bg-amber-400 text-[#1A1510] font-semibold'
                  : 'text-amber-200/80 hover:text-amber-100'
              }`}
            >
              <Layers className="w-3.5 h-3.5" />
              Станки производства (Токарка, Фреза, Печь · 1–5)
            </button>
            <button
              type="button"
              onClick={() => setActiveTab('support')}
              className={`px-3 py-1.5 rounded-md text-xs font-medium transition-colors cursor-pointer whitespace-nowrap flex items-center gap-1.5 ${
                activeTab === 'support'
                  ? 'bg-amber-400 text-[#1A1510] font-semibold'
                  : 'text-amber-200/80 hover:text-amber-100'
              }`}
            >
              <Eye className="w-3.5 h-3.5" />
              Слесарка, Испытания/ОТК, Склад и Кабинет
            </button>
          </div>

          <span className="text-[11px] font-mono text-amber-200/60 hidden xl:inline">
            Нажмите на любую миниатюру, чтобы рассмотреть крупно и полистать уровни
          </span>
        </div>

        {/* Scrollable Gallery Showcase Body */}
        <div className="flex-1 overflow-y-auto p-5 space-y-8">
          {activeTab === 'production' ? (
            productionLines.map(renderTierLineSection)
          ) : (
            <>
              {supportLines.map(renderTierLineSection)}

              {/* Director's Office Hero Miniature Showcase */}
              <section className="space-y-3">
                <div className="pb-2 border-b border-amber-900/40">
                  <h3 className="text-base font-bold text-amber-50">Штаб управления</h3>
                  <p className="text-xs text-amber-200/70">Изометрический разрез кабинета директора</p>
                </div>
                <div className="grid grid-cols-1 md:grid-cols-2 gap-5">
                  {EXTRA_WORKSHOP_MINIATURES.map((item) => (
                    <div
                      key={item.id}
                      className="rounded-xl border border-amber-900/50 hover:border-amber-500/70 bg-[#1D1916] overflow-hidden flex flex-col transition-colors"
                    >
                      <button
                        type="button"
                        onClick={() => {
                          setLightboxAsset(null);
                          setLightboxExtra(item);
                        }}
                        className="group relative aspect-video w-full bg-[#1A1715] overflow-hidden cursor-zoom-in"
                      >
                        <img
                          src={item.image}
                          alt={item.title}
                          referrerPolicy="no-referrer"
                          className="w-full h-full object-cover transition-transform duration-300 group-hover:scale-[1.03]"
                          draggable={false}
                        />
                        <span className="absolute top-3 right-3 p-1.5 rounded-lg bg-[#1A1715]/80 border border-amber-700/50 text-amber-200 opacity-0 group-hover:opacity-100 transition-opacity">
                          <ZoomIn className="w-4 h-4" />
                        </span>
                      </button>
                      <div className="p-4 flex items-center justify-between gap-2">
                        <div>
                          <div className="text-sm font-bold text-amber-50">{item.title}</div>
                          <div className="text-xs text-amber-200/70 mt-0.5">{item.subtitle}</div>
                        </div>
                        <span className="text-[10px] font-mono text-amber-200/50">
                          {item.fileName.replace(/_\d+\.jpg$/, '.jpg')}
                        </span>
                      </div>
                    </div>
                  ))}
                </div>
              </section>
            </>
          )}
        </div>
      </div>

      {/* Full-Size Lightbox Inspector (Quick Tier Comparison) */}
      {(lightboxAsset || lightboxExtra) && (
        <div
          className="fixed inset-0 z-[60] bg-black/90 backdrop-blur-md flex items-center justify-center p-4"
          onClick={(e) => {
            e.stopPropagation();
            setLightboxAsset(null);
            setLightboxExtra(null);
          }}
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="w-full max-w-[920px] rounded-xl border-2 border-amber-500/50 bg-[#1A1715] game-diorama-stage overflow-hidden shadow-2xl"
          >
            {lightboxAsset && activeLightboxLine ? (
              <div className="grid grid-cols-1 md:grid-cols-12">
                <div className="md:col-span-7 relative bg-[#1A1715] aspect-square flex items-center justify-center">
                  <img
                    src={lightboxAsset.image}
                    alt={lightboxAsset.name}
                    referrerPolicy="no-referrer"
                    className="w-full h-full object-contain"
                  />
                  <button
                    type="button"
                    onClick={() => stepLightboxTier(-1)}
                    className="absolute left-3 top-1/2 -translate-y-1/2 p-2 rounded-lg bg-[#1A1715]/85 border border-amber-600/60 text-amber-200 hover:text-white hover:border-amber-300 cursor-pointer"
                    title="Предыдущий уровень"
                  >
                    <ChevronLeft className="w-5 h-5" />
                  </button>
                  <button
                    type="button"
                    onClick={() => stepLightboxTier(1)}
                    className="absolute right-3 top-1/2 -translate-y-1/2 p-2 rounded-lg bg-[#1A1715]/85 border border-amber-600/60 text-amber-200 hover:text-white hover:border-amber-300 cursor-pointer"
                    title="Следующий уровень"
                  >
                    <ChevronRight className="w-5 h-5" />
                  </button>
                </div>

                <div className="md:col-span-5 p-5 bg-[#211C18] border-t md:border-t-0 md:border-l border-amber-900/45 flex flex-col justify-between gap-4">
                  <div className="space-y-4">
                    <div className="flex items-start justify-between gap-2">
                      <div>
                        <div className="text-xs font-mono text-amber-300">
                          {lightboxAsset.tierLabel}
                        </div>
                        <h3 className="text-lg font-bold text-amber-50 mt-0.5">
                          {lightboxAsset.name}
                        </h3>
                      </div>
                      <button
                        type="button"
                        onClick={() => setLightboxAsset(null)}
                        className="p-1.5 rounded-lg border border-amber-800/60 text-amber-200 hover:text-white cursor-pointer"
                      >
                        <X className="w-4 h-4" />
                      </button>
                    </div>

                    {/* Rapid Available Tiers Flipper */}
                    <div className="space-y-1.5">
                      <div className="text-[11px] font-mono text-amber-200/70">
                        Сравнить уровни ({activeLightboxLine.title}):
                      </div>
                      <div
                        className="grid gap-1.5"
                        style={{
                          gridTemplateColumns: `repeat(${activeLightboxLine.tiers.length}, minmax(0, 1fr))`,
                        }}
                      >
                        {activeLightboxLine.tiers.map((item) => (
                          <button
                            key={item.tier}
                            type="button"
                            onClick={() => selectLightboxTier(item.tier)}
                            className={`py-2 rounded-lg text-xs font-mono font-bold transition-colors cursor-pointer ${
                              lightboxAsset.tier === item.tier
                                ? item.tier === 5
                                  ? 'bg-purple-400 text-[#15101c]'
                                  : item.tier === 4
                                    ? 'bg-cyan-400 text-[#0c1820]'
                                    : 'bg-amber-400 text-[#1A1510]'
                                : 'border border-amber-800/60 bg-[#161310] text-amber-200 hover:border-amber-400'
                            }`}
                          >
                            Ур.{item.tier}
                          </button>
                        ))}
                      </div>
                    </div>

                    <div className="space-y-2 text-xs">
                      <div className="font-mono text-amber-300/90">{lightboxAsset.eraLabel}</div>
                      <p className="text-amber-100/90 leading-relaxed">
                        {lightboxAsset.description}
                      </p>
                      <p className="text-amber-300/85 italic pt-1">«{lightboxAsset.humorNote}»</p>
                    </div>
                  </div>

                  <div className="space-y-2.5 pt-3 border-t border-amber-900/45">
                    <div className="text-[10px] font-mono text-amber-200/55 break-all">
                      Файл: src/assets/images/{lightboxAsset.fileName}
                    </div>
                    <button
                      type="button"
                      onClick={() =>
                        onChangePreviewTier(lightboxAsset.lineId, lightboxAsset.tier)
                      }
                      className={`w-full py-2.5 rounded-lg text-xs font-mono font-bold transition-colors cursor-pointer ${
                        resolveTieredMachineAsset(
                          lightboxAsset.lineId,
                          previewTiers[lightboxAsset.lineId]
                        )?.tier === lightboxAsset.tier
                          ? 'bg-emerald-500/25 border border-emerald-400 text-emerald-200'
                          : 'bg-amber-400 text-[#1A1510] hover:bg-amber-300'
                      }`}
                    >
                      {resolveTieredMachineAsset(
                        lightboxAsset.lineId,
                        previewTiers[lightboxAsset.lineId]
                      )?.tier === lightboxAsset.tier
                        ? '✓ Установлен в макете цеха'
                        : `Примерить Уровень ${lightboxAsset.tier} в макете цеха`}
                    </button>
                  </div>
                </div>
              </div>
            ) : (
              lightboxExtra && (
                <div>
                  <div className="flex items-center justify-between px-5 py-3 border-b border-amber-900/45 bg-[#211C18]">
                    <div>
                      <h3 className="text-sm font-bold text-amber-50">{lightboxExtra.title}</h3>
                      <p className="text-xs text-amber-200/70">{lightboxExtra.subtitle}</p>
                    </div>
                    <button
                      type="button"
                      onClick={() => setLightboxExtra(null)}
                      className="p-1.5 rounded-lg border border-amber-800/60 text-amber-200 hover:text-white cursor-pointer"
                    >
                      <X className="w-4 h-4" />
                    </button>
                  </div>
                  <div className="bg-[#1A1715] max-h-[75vh] flex items-center justify-center overflow-hidden">
                    <img
                      src={lightboxExtra.image}
                      alt={lightboxExtra.title}
                      referrerPolicy="no-referrer"
                      className="max-h-[75vh] w-full object-contain"
                    />
                  </div>
                </div>
              )
            )}
          </div>
        </div>
      )}
    </div>
  );
};
