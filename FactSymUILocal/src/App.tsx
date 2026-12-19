import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Settings,
  Activity,
  Bell,
  Briefcase,
  Cpu,
  Eye,
  Factory,
  Flame,
  GanttChartSquare,
  Gamepad2,
  Map as MapIcon,
  Monitor,
  Moon,
  Radar,
  Search,
  Sun,
} from 'lucide-react';
import { loadBundledDatasets, simApi, validateAndBuildDatasetFromJson } from './api/client';
import pkg from '../package.json';
import { GameIsometricShopView } from './components/shop/GameIsometricShopView';
import { MachineTierGalleryModal } from './components/shop/MachineTierGalleryModal';
import {
  DEFAULT_MACHINE_TIERS,
  type MachineTier,
  type MachineTierPreviewMap,
  type MachineLineId,
} from './utils/gameAssets';
import { AlertCenterDrawer } from './components/alerts/AlertCenterDrawer';
import { AnalyticsView } from './components/analytics/AnalyticsView';
import { FinanceView } from './components/finance/FinanceView';
import { DirectorOfficeView } from './components/office/DirectorOfficeView';
import { GameToasts, type GameToastItem } from './components/office/GameToasts';
import { SettingsView, type GameSettings } from './components/settings/SettingsView';
import { GanttFlowView } from './components/shop/GanttFlowView';
import { MachineDetailModal } from './components/shop/MachineDetailModal';
import { PartRouteInspector } from './components/shop/PartRouteInspector';
import { AreaInspector } from './components/shop/AreaInspector';
import { nextSelection } from './engine/panelSelection';
import { PlaybackBar } from './components/shop/PlaybackBar';
import { ModeBadge } from './components/shop/ModeBadge';
import { ReviewComparisonBar } from './components/shop/ReviewComparisonBar';
import { SpatialBlueprintView } from './components/shop/SpatialBlueprintView';
import { ThermalRadarView } from './components/shop/ThermalRadarView';
import {
  computeAnalytics,
  evaluateAlerts,
  type WhatIfExtraCapacity,
} from './engine/analyticsEngine';
import { buildTimelineIndex, computeShopSnapshotAt } from './engine/replayEngine';
import { buildLevelGrowth, levelAtMinute, growthLabel } from './engine/levelGrowth';
import { sounds, setVolume as applySoundVolume } from './utils/gameSounds';
import type {
  AlertItem,
  AlertThresholds,
  ClockState,
  DesignVariantId,
  LoadedDataset,
  OfficeOrder,
  PlayMode,
  RouteView,
  ThemeId,
} from './types/sim';

function parseHashRoute(): RouteView {
  const hash = window.location.hash.replace(/^#\/?/, '').split('?')[0];
  if (hash === 'settings') return 'settings';
  if (hash === 'office') return 'office';
  if (hash === 'analytics') return 'analytics';
  if (hash === 'finance') return 'finance';
  return 'shop';
}

/**
 * Тема из прошлого визита.
 *
 * Хранится в `localStorage`, а не в конфиге сервера: это личное предпочтение
 * смотрящего, а не свойство партии. Неизвестное значение (старая тема, чужая
 * запись) тихо сбрасывается на тёмную — экран не должен падать из-за настройки.
 */
function readInitialTheme(): ThemeId {
  try {
    const saved = window.localStorage.getItem('sim-theme-id');
    if (saved === 'obsidian' || saved === 'daylight' || saved === 'industrial') {
      return saved;
    }
  } catch {
    // Доступ к хранилищу закрыт — работаем на теме по умолчанию.
  }
  return 'obsidian';
}

/**
 * Версия сборки на экране.
 *
 * Видна в шапке рядом с названием модели: по ней сверяют, что открыт именно
 * развёрнутый билд, а не закешированная старая страница.
 *
 * Берётся из package.json, а не дублируется константой: раньше значение жило
 * в трёх местах (здесь, package.json, CHANGELOG) и разъехалось — на экране
 * было 0.64.0 при 0.65.0 в пакете. Теперь источник один, правится в одном
 * месте вместе с CHANGELOG.
 */
const APP_VERSION: string = pkg.version;

export default function App() {
  const [route, setRoute] = useState<RouteView>(() => parseHashRoute());
  const [designVariant, setDesignVariant] = useState<DesignVariantId>('spatial');
  const [theme, setTheme] = useState<ThemeId>(() => readInitialTheme());

  /**
   * Стиль интерфейса: `game` — изометрическая миниатюра цеха с юмором,
   * `simulator` — прежний инженерный вид. Механику не меняет: считается всё
   * теми же данными, отличается только отрисовка цеха.
   */
  const [presentationMode, setPresentationMode] = useState<'game' | 'simulator'>(() => {
    try {
      const saved = window.localStorage.getItem('sim-presentation-mode');
      if (saved === 'game' || saved === 'simulator') return saved;
    } catch {
      // Хранилище недоступно — работаем в инженерном виде.
    }
    return 'simulator';
  });

  /** Галерея уровней станков: витрина картинок, на механику не влияет. */
  const [machineGalleryOpen, setMachineGalleryOpen] = useState(false);
  const [previewTiers, setPreviewTiers] = useState<MachineTierPreviewMap>(DEFAULT_MACHINE_TIERS);

  // Тема ставится атрибутом на `html`: цвета подставляет CSS из `index.css`.
  // Компоненты про темы не знают — они читают переменные `--sim-*`.
  useEffect(() => {
    document.documentElement.dataset.theme = theme;
    try {
      window.localStorage.setItem('sim-theme-id', theme);
    } catch {
      // Хранилище недоступно: тема живёт до перезагрузки, это не ошибка.
    }
  }, [theme]);

  // Режим представления переживает перезагрузку: директор выбирает его один раз.
  useEffect(() => {
    try {
      window.localStorage.setItem('sim-presentation-mode', presentationMode);
    } catch {
      // Хранилище недоступно: режим живёт до перезагрузки, это не ошибка.
    }
  }, [presentationMode]);

  const [largeIcons, setLargeIcons] = useState<boolean>(() => {
    try {
      return window.localStorage.getItem('sim-large-icons') === '1';
    } catch {
      return false;
    }
  });
  useEffect(() => {
    try {
      window.localStorage.setItem('sim-large-icons', largeIcons ? '1' : '0');
    } catch {
      // Хранилище недоступно: размер иконок живёт до перезагрузки.
    }
  }, [largeIcons]);

  const [volume, setVolumeState] = useState<number>(() => {
    try {
      const saved = window.localStorage.getItem('sim-volume');
      const n = saved === null ? 0.7 : Number(saved);
      return Number.isFinite(n) ? Math.max(0, Math.min(1, n)) : 0.7;
    } catch {
      return 0.7;
    }
  });
  useEffect(() => {
    applySoundVolume(volume);
    try {
      window.localStorage.setItem('sim-volume', String(volume));
    } catch {
      // Хранилище недоступно: громкость живёт до перезагрузки.
    }
  }, [volume]);
  const [pauseOnTender, setPauseOnTender] = useState<boolean>(() => {
    try {
      return window.localStorage.getItem('sim-pause-on-tender') === '1';
    } catch {
      return false;
    }
  });
  useEffect(() => {
    try {
      window.localStorage.setItem('sim-pause-on-tender', pauseOnTender ? '1' : '0');
    } catch {
      // Хранилище недоступно: флаг живёт до перезагрузки.
    }
  }, [pauseOnTender]);
  const [matchSettings, setMatchSettings] = useState<GameSettings | null>(null);
  const [autoLaunch, setAutoLaunch] = useState<boolean>(() => {
    try {
      return window.localStorage.getItem('sim-auto-launch') !== '0';
    } catch {
      return true;
    }
  });
  useEffect(() => {
    try {
      window.localStorage.setItem('sim-auto-launch', autoLaunch ? '1' : '0');
    } catch {
      // Хранилище недоступно: флаг живёт до перезагрузки.
    }
  }, [autoLaunch]);
  const [toastSeconds, setToastSeconds] = useState<number>(() => {
    try {
      const saved = Number(window.localStorage.getItem('sim-toast-seconds'));
      if (Number.isFinite(saved) && saved >= 1 && saved <= 60) return saved;
    } catch {
      // Хранилище недоступно.
    }
    return 5;
  });
  useEffect(() => {
    try {
      window.localStorage.setItem('sim-toast-seconds', String(toastSeconds));
    } catch {
      // Хранилище недоступно.
    }
  }, [toastSeconds]);
  const [toasts, setToasts] = useState<GameToastItem[]>([]);
  const pushToast = (item: Omit<GameToastItem, 'id'>) => {
    const id = `${item.kind}-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
    setToasts((prev) => [{ ...item, id }, ...prev].slice(0, 3));
  };
  const dismissToast = (id: string) => setToasts((prev) => prev.filter((t) => t.id !== id));

  /** Выбор уровня в галерее — только предпросмотр картинки, не покупка. */
  const handleChangePreviewTier = (lineId: MachineLineId, tier: MachineTier) => {
    setPreviewTiers((prev) => ({ ...prev, [lineId]: tier }));
  };

  /** «Поставить все» — уровни всех линий сразу, чтобы сравнить цех целиком. */
  const handleSetAllPreviewTiers = (tier: MachineTier) => {
    setPreviewTiers((prev) => {
      const next = { ...prev };
      for (const key of Object.keys(next) as MachineLineId[]) next[key] = tier;
      return next;
    });
  };

  const [bundledData, setBundledData] = useState<{
    trace: LoadedDataset;
    film: LoadedDataset;
    catalog: {
      areas: LoadedDataset['areas'];
      resources: LoadedDataset['resources'];
      machineTypes: LoadedDataset['machineTypes'];
      partTypes: LoadedDataset['partTypes'];
      prices: LoadedDataset['prices'];
    };
    /** Партия игрока грузится по требованию: файл на 6.6 МБ, при старте не нужен. */
    loadPlayerFilm: () => Promise<LoadedDataset>;
  } | null>(null);
  const [dataset, setDataset] = useState<LoadedDataset | null>(null);
  const [activeDatasetKey, setActiveDatasetKey] = useState<'trace' | 'film' | 'player' | 'custom'>('trace');
  /** Идёт загрузка партии игрока: файл на 6.6 МБ, поэтому кнопка показывает ожидание. */
  const [playerLoading, setPlayerLoading] = useState(false);
  const [loadError, setLoadError] = useState<string | null>(null);

  // Playback & Inspection State
  const [minute, setMinute] = useState<number>(360);
  const [isPlaying, setIsPlaying] = useState<boolean>(false);
  const [speedMinutesPerSec, setSpeedMinutesPerSec] = useState<number>(60);
  /**
   * Идентификатор живой партии, если цех показывает её, а не запись.
   *
   * Показывать запись эталона и живую партию одновременно нельзя: секундная
   * стрелка в цеху шла бы от своего таймера, а кабинет — от серверных часов, и
   * два экрана показывали бы разное «сейчас».
   */
  const [liveSessionId, setLiveSessionId] = useState<string | null>(null);
  /**
   * Смотрим ли живую партию прямо сейчас.
   *
   * Сессия может существовать, а экран при этом показывать запись: директор
   * ушёл смотреть эталон. Режим выводится из пары «сессия есть + смотрим её»,
   * а не хранится отдельным флагом: иначе возможна несогласованная пара
   * «источник один, режим другой», и подпись начинает врать.
   */
  const [partyActive, setPartyActive] = useState<boolean>(true);
  /**
   * Подтверждённое состояние часов партии.
   *
   * `null` — часов нет (сессия не создана или сервер недоступен). Источник
   * правды для индикатора режима: пока сервер не подтвердил запуск, экран не
   * утверждает «время идёт».
   */
  const [partyClock, setPartyClock] = useState<ClockState | null>(null);
  /** Лента живой партии. Страница «Финансы» читает её, а не запись примера. */
  const [liveFinance, setLiveFinance] = useState<LoadedDataset['finance']>(undefined);
  /** Запрос к часам в полёте: кнопка времени не принимает повторных нажатий. */
  const [clockBusy, setClockBusy] = useState<boolean>(false);
  const [paceBusy, setPaceBusy] = useState(false);
  const [waitingCards, setWaitingCards] = useState<OfficeOrder[]>([]);
  const [stockCards, setStockCards] = useState<OfficeOrder[]>([]);
  const [modeNotice, setModeNotice] = useState<string | null>(null);
  const [selectedPartId, setSelectedPartId] = useState<string | null>(null);
  /**
   * Выбранный участок для панели подробностей.
   *
   * Живёт рядом с `selectedPartId`, но открыта всегда только одна панель: справа
   * помещается ровно одна. Правило вытеснения — в `nextSelection`, а не в
   * разметке: два независимых состояния без взаимного сброса дают кадр, в
   * котором открыты обе панели.
   */
  const [selectedAreaId, setSelectedAreaId] = useState<string | null>(null);

  const selectPart = useCallback((partId: string | null) => {
    const next = nextSelection(
      { partId: selectedPartId, areaId: selectedAreaId },
      { kind: 'part', id: partId },
    );
    setSelectedPartId(next.partId);
    setSelectedAreaId(next.areaId);
  }, [selectedPartId, selectedAreaId]);

  const selectArea = useCallback((areaId: string | null) => {
    const next = nextSelection(
      { partId: selectedPartId, areaId: selectedAreaId },
      { kind: 'area', id: areaId },
    );
    setSelectedPartId(next.partId);
    setSelectedAreaId(next.areaId);
  }, [selectedPartId, selectedAreaId]);
  const [selectedMachineId, setSelectedMachineId] = useState<string | null>(null);

  // Filters & Overlays
  const [filterOrderId, setFilterOrderId] = useState<string>('all');
  const [filterTypeId, setFilterTypeId] = useState<string>('all');
  const [partSearch, setPartSearch] = useState<string>('');
  const [showHeatmap, setShowHeatmap] = useState<boolean>(true);
  const [showDirectorComparison, setShowDirectorComparison] = useState<boolean>(true);

  // Predictive What-If State
  const [whatIf, setWhatIf] = useState<WhatIfExtraCapacity>({
    extraCnc: 0,
    extraMill: 0,
    extraHeat: 0,
  });

  // Client-Side Alert & Browser Push Notification State
  const [alertDrawerOpen, setAlertDrawerOpen] = useState<boolean>(false);
  const [thresholds, setThresholds] = useState<AlertThresholds>({
    waitMinutes: 180,
    queueLength: 4,
    deadlineRiskMinutes: 480,
    browserPushEnabled: false,
  });
  const [notificationPermission, setNotificationPermission] = useState<
    NotificationPermission | 'unsupported'
  >(() =>
    typeof window !== 'undefined' && 'Notification' in window
      ? window.Notification.permission
      : 'unsupported'
  );
  const notifiedIdsRef = useRef<Set<string>>(new Set());

  // Hash-based routing (Variant A safe — zero server SPA fallback needed)
  useEffect(() => {
    const onHashChange = () => setRoute(parseHashRoute());
    window.addEventListener('hashchange', onHashChange);
    return () => window.removeEventListener('hashchange', onHashChange);
  }, []);

  const navigate = (next: RouteView) => {
    window.location.hash = `#/${next}`;
    setRoute(next);
  };

  // Load bundled real model datasets on startup
  useEffect(() => {
    let cancelled = false;
    loadBundledDatasets()
      .then((res) => {
        if (cancelled) return;
        setBundledData(res);
        setDataset(res.trace);
        setActiveDatasetKey('trace');
        // Start at minute 360 so queues, machines, and furnace activity are immediately visible
        setMinute(360);
        setSelectedPartId('batch-1-д1');
      })
      .catch((err) => {
        if (cancelled) return;
        setLoadError(err instanceof Error ? err.message : 'Ошибка загрузки данных модели.');
      });
    return () => {
      cancelled = true;
    };
  }, []);

  // Build deterministic event-sourced timeline index whenever dataset changes
  const timelineIndex = useMemo(() => {
    if (!dataset) return null;
    return buildTimelineIndex(dataset);
  }, [dataset]);

  /**
   * Режим экрана: смотрим партию или запись.
   *
   * Выводится из источника, а не хранится отдельным флагом. Нет живой сессии —
   * показывать нечего, кроме записи, поэтому режим `record` независимо от
   * намерения.
   */
  const mode: PlayMode = liveSessionId !== null && partyActive ? 'party' : 'record';

  /** Идёт ли время партии: только подтверждённое сервером, не нажатие. */
  const clockRunning = mode === 'party' && partyClock?.running === true;

  // Smooth requestAnimationFrame playback loop
  //
  // В партии этот цикл минуту не двигает: там минутой владеет сервер, и второй
  // писатель дал бы дёрганье — кадр уходил бы вперёд, а секундный опрос часов
  // возвращал его назад. Цикл остаётся работать только как перерисовка: кадры
  // следа приходят раз в 3 секунды, и без перерисовки цех замирал бы.
  useEffect(() => {
    if (!isPlaying || !timelineIndex || mode !== 'record') return;
    let rafId = 0;
    let lastTs = performance.now();

    const tick = (now: number) => {
      const dtSec = Math.min(0.25, (now - lastTs) / 1000);
      lastTs = now;
      setMinute((prev) => {
        const next = prev + dtSec * speedMinutesPerSec;
        if (next >= timelineIndex.maxMinute) {
          setIsPlaying(false);
          return timelineIndex.maxMinute;
        }
        return next;
      });
      rafId = requestAnimationFrame(tick);
    };
    rafId = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(rafId);
  }, [isPlaying, speedMinutesPerSec, timelineIndex, mode]);

  // Минута живой партии: цех идёт за серверными часами, а не за записью.
  //
  // У записи своё время — её можно крутить быстрее и назад. У живой партии
  // время одно на всех, и ведёт его сервер: иначе в цеху движение от прокрутки,
  // а в кабинете от часов, и экраны показывают разное «сейчас».
  //
  // Опрос идёт только в режиме партии: в записи экран не спрашивает сервер о
  // времени вообще, иначе запись оказалась бы подвешена к живому темпу партии.
  useEffect(() => {
    if (mode !== 'party' || liveSessionId === null) return;
    let cancelled = false;
    const poll = async () => {
      try {
        const next = await simApi.getClock(liveSessionId);
        if (cancelled) return;
        setPartyClock(next);
        if (next.running) {
          setMinute(next.minute);
        }
      } catch {
        // Сеть моргнула: следующая секунда догонит.
      }
    };
    void poll();
    const ticker = setInterval(() => {
      void poll();
    }, 1000);
    return () => {
      cancelled = true;
      clearInterval(ticker);
    };
  }, [mode, liveSessionId]);

  // Финансы живой партии: лента не лежит в примере, её отдаёт след сессии.
  useEffect(() => {
    if (mode !== 'party' || liveSessionId === null || route !== 'finance') return;
    let cancelled = false;
    const pull = async () => {
      try {
        const trace = await simApi.getTrace(liveSessionId);
        if (!cancelled) setLiveFinance(trace.finance);
      } catch {
        // Следующий опрос догонит.
      }
    };
    void pull();
    const ticker = setInterval(() => {
      void pull();
    }, 3000);
    return () => {
      cancelled = true;
      clearInterval(ticker);
    };
  }, [mode, liveSessionId, route]);

  /**
   * Пуск и пауза часов партии.
   *
   * Индикатор зажигается по ответу сервера, а не по нажатию: если запрос не
   * дошёл, экран не должен утверждать «время идёт», пока минута стоит.
   */
  const handleTogglePartyClock = async () => {
    if (liveSessionId === null || clockBusy) return;
    setClockBusy(true);
    try {
      const next = clockRunning
        ? await simApi.pauseClock(liveSessionId)
        : await simApi.startClock(liveSessionId);
      setPartyClock(next);
      setMinute(next.minute);
      setModeNotice(null);
    } catch (err) {
      setModeNotice(
        err instanceof Error ? `Часы партии: ${err.message}` : 'Ошибка часов партии'
      );
    } finally {
      setClockBusy(false);
    }
  };

  useEffect(() => {
    if (mode !== 'party' || !liveSessionId) {
      setWaitingCards([]);
      setStockCards([]);
      return;
    }
    let stop = false;
    const pull = async () => {
      try {
        const office = await simApi.getOffice(liveSessionId);
        if (stop) return;
        const byId = new Map(office.orders.map((order) => [order.id, order]));
        const stocked = office.warehouse.orders
          .map((row) => (typeof row === 'string' ? { orderId: row, pickupAt: Number.POSITIVE_INFINITY } : row))
          .filter((row) => row.pickupAt > office.minute)
          .map((row) => byId.get(row.orderId))
          .filter((order): order is OfficeOrder => order !== undefined);
        const onStock = new Set(stocked.map((order) => order.id));
        setStockCards(stocked);
        setWaitingCards(
          office.orders.filter(
            (order) =>
              (order.phase === 'taken' || order.phase === 'launched') && !onStock.has(order.id),
          ),
        );
      } catch {
        // Кабинет недоступен — стопка просто пустая.
      }
    };
    void pull();
    const timer = window.setInterval(pull, 2000);
    return () => {
      stop = true;
      window.clearInterval(timer);
    };
  }, [mode, liveSessionId]);

  const handleSetPace = async (scale: number) => {
    if (liveSessionId === null || paceBusy) return;
    setPaceBusy(true);
    try {
      let next = await simApi.setPace(liveSessionId, scale);
      if (!next.running) {
        next = await simApi.startClock(liveSessionId);
        if (next.timeScale !== scale) next = await simApi.setPace(liveSessionId, scale);
      }
      setPartyClock(next);
      setMinute(next.minute);
      setModeNotice(null);
    } catch (err) {
      setModeNotice(err instanceof Error ? `Темп: ${err.message}` : 'Темп не сменился');
    } finally {
      setPaceBusy(false);
    }
  };

  /**
   * Переключение режима.
   *
   * Уход в запись ставит часы на паузу: иначе партия живёт без наблюдателя, и
   * директор возвращается к смене, в которой всё случилось без него. Обратное
   * неверно — возврат в партию время не запускает: остановить безопасно,
   * запустить без спроса нет.
   */
  const handleSwitchMode = async (next: PlayMode) => {
    if (next === mode) return;
    if (next === 'record') {
      setPartyActive(false);
      setIsPlaying(false);
      // Запись не показывает след живой партии: он тянется на весь горизонт,
      // и в записи стало бы видно будущее, которое директор ещё не решил.
      // Поэтому уход в запись возвращает эталонный набор.
      if (dataset?.sourceKind === 'live-api' && bundledData) {
        setActiveDatasetKey('trace');
        setDataset(bundledData.trace);
        setFilterOrderId('all');
        setFilterTypeId('all');
        setSelectedMachineId(null);
        setMinute(360);
        setSelectedPartId('batch-1-д1');
      }
      if (liveSessionId !== null && clockRunning) {
        try {
          const paused = await simApi.pauseClock(liveSessionId);
          setPartyClock(paused);
          setModeNotice('Партия на паузе: время стоит, пока вы смотрите запись.');
        } catch {
          setModeNotice('Не удалось поставить партию на паузу.');
        }
      } else {
        setModeNotice('Партия на паузе: время стоит, пока вы смотрите запись.');
      }
      return;
    }
    setPartyActive(true);
    setIsPlaying(false);
    // Минуту берём у часов сразу: пока смотрели запись, проигрыватель ушёл на
    // свою минуту, а партия стояла на прежней. Оставить минуту записи значило
    // бы показать цех на времени, которого в партии не было.
    if (liveSessionId !== null) {
      try {
        const next = await simApi.getClock(liveSessionId);
        setPartyClock(next);
        setMinute(next.minute);
        setModeNotice(
          next.running ? null : 'Часы партии стоят. Нажмите «Продолжить» или выберите темп — время пойдёт.'
        );
        return;
      } catch {
        // Часы недоступны: остаёмся на текущей минуте, ниже скажем об этом.
      }
    }
    setModeNotice(
      clockRunning ? null : 'Часы партии стоят. Нажмите «Продолжить» или выберите темп — время пойдёт.'
    );
  };

  // Compute live shop snapshot & calibrated predictive analytics
  const snapshot = useMemo(() => {
    if (!timelineIndex) return null;
    return computeShopSnapshotAt(timelineIndex, minute);
  }, [timelineIndex, minute]);

  /**
   * Уровни цеха на текущей минуте — из ближайшего кадра записи.
   *
   * Берётся последний кадр, чья минута не больше текущей: уровень держится до
   * следующего улучшения, поэтому «последний пройденный» и есть верный. Для
   * живой партии кадров нет — там уровни приходят из кабинета, и подставлять
   * сюда выдуманную единицу нельзя.
   */
  const levels = useMemo(() => {
    if (!dataset) return undefined;
    const withLevels = dataset.traceFrames.filter((frame) => frame.levels !== undefined);
    if (withLevels.length === 0) return undefined;
    let picked = withLevels[0]!;
    for (const frame of withLevels) {
      if (frame.at <= minute) picked = frame;
      else break;
    }
    return picked.levels;
  }, [dataset, minute]);

  /**
   * История роста уровней — из тех же кадров, что и `levels`.
   *
   * Считается один раз на запись, а не на каждую минуту: ступени роста от
   * перемотки не меняются, и пересобирать их 62 раза на фильм незачем.
   */
  const levelGrowth = useMemo(
    () => (dataset ? buildLevelGrowth(dataset.traceFrames) : undefined),
    [dataset],
  );

  /** Уровень выбранного участка вместе с моментом роста — для подписи на панели. */
  const selectedAreaLevel = useMemo(() => {
    if (levelGrowth === undefined || selectedAreaId === null) return undefined;
    // Запасной уровень — из текущего кадра: если истории нет (запись без уровней),
    // цифру всё равно покажем, но без подписи роста.
    return levelAtMinute(levelGrowth, selectedAreaId, minute, levels?.areas[selectedAreaId]);
  }, [levelGrowth, selectedAreaId, minute, levels]);

  const analytics = useMemo(() => {
    if (!timelineIndex || !snapshot) return null;
    return computeAnalytics(timelineIndex, snapshot, whatIf);
  }, [timelineIndex, snapshot, whatIf]);

  // Evaluate factual client-side alerts
  const alerts = useMemo(() => {
    if (!snapshot || !analytics) return [];
    return evaluateAlerts(snapshot, analytics, thresholds);
  }, [snapshot, analytics, thresholds]);

  // Fire optional Browser Notification API alerts for newly observed critical issues
  useEffect(() => {
    if (
      !thresholds.browserPushEnabled ||
      notificationPermission !== 'granted' ||
      typeof window === 'undefined' ||
      !('Notification' in window)
    ) {
      return;
    }

    for (const al of alerts) {
      if (al.severity === 'critical' && !notifiedIdsRef.current.has(al.id)) {
        notifiedIdsRef.current.add(al.id);
        try {
          new window.Notification(al.title, {
            body: al.detail,
            tag: al.id,
          });
        } catch {
          // Ignore browser notification restrictions inside iframes
        }
      }
    }
  }, [alerts, thresholds.browserPushEnabled, notificationPermission]);

  const handleRequestBrowserPush = async () => {
    if (typeof window === 'undefined' || !('Notification' in window)) return;
    try {
      const perm = await window.Notification.requestPermission();
      setNotificationPermission(perm);
      if (perm === 'granted') {
        setThresholds((t) => ({ ...t, browserPushEnabled: true }));
      }
    } catch {
      // Ignore permission prompt errors
    }
  };

  const handleSendTestNotification = () => {
    if (typeof window === 'undefined' || !('Notification' in window)) return;
    if (window.Notification.permission === 'granted') {
      try {
        new window.Notification('Директор предприятия — Телеметрия цеха', {
          body: `Текущая минута ${Math.round(minute)}: в очереди ${snapshot?.queuedPartsCount ?? 0} дет., в обработке ${snapshot?.processingPartsCount ?? 0} дет.`,
        });
      } catch {
        // Ignore iframe notification blocks
      }
    }
  };

  const handleSelectBundledDataset = async (key: 'trace' | 'film' | 'player') => {
    if (!bundledData) return;
    setIsPlaying(false);
    // Выбор набора — это уход в запись: живой след больше не показываем, даже
    // если сессия открыта. Иначе подпись «Запись · FILM-EXAMPLE» стояла бы над
    // кадром живой партии.
    setPartyActive(false);
    setFilterOrderId('all');
    setFilterTypeId('all');
    setSelectedMachineId(null);

    if (key === 'player') {
      // Файл на 6.6 МБ: грузим по клику, а не при старте экрана. Ошибку
      // показываем текстом, а не молчанием — иначе кнопка выглядит сломанной.
      setPlayerLoading(true);
      try {
        const player = await bundledData.loadPlayerFilm();
        setDataset(player);
        setActiveDatasetKey('player');
        const firstMinute = player.events[0]?.at ?? 0;
        setMinute(firstMinute);
        setSelectedPartId(null);
        setLoadError(null);
      } catch (err) {
        setLoadError(err instanceof Error ? err.message : 'Не удалось загрузить партию игрока.');
      } finally {
        setPlayerLoading(false);
      }
      return;
    }

    setActiveDatasetKey(key);
    const nextDs = key === 'trace' ? bundledData.trace : bundledData.film;
    setDataset(nextDs);
    if (key === 'film') {
      setMinute(2320);
      setSelectedPartId('offer-1-п1-д1');
    } else {
      setMinute(360);
      setSelectedPartId('batch-1-д1');
    }
  };

  const handleUploadFile = async (file: File) => {
    try {
      const text = await file.text();
      const parsed = JSON.parse(text);
      const nextDs = validateAndBuildDatasetFromJson(
        parsed,
        file.name,
        bundledData?.catalog
      );
      setIsPlaying(false);
      // Загруженный файл — тоже запись: живой партии он не принадлежит.
      setPartyActive(false);
      setDataset(nextDs);
      setActiveDatasetKey('custom');
      setFilterOrderId('all');
      setFilterTypeId('all');
      setSelectedPartId(null);
      setSelectedMachineId(null);
      const firstEvMinute = nextDs.events[0]?.at ?? 0;
      setMinute(firstEvMinute);
      setLoadError(null);
    } catch (err) {
      setLoadError(
        err instanceof Error ? err.message : 'Не удалось прочитать загруженный JSON-файл.'
      );
    }
  };

  const handleSelectAlert = (al: AlertItem) => {
    navigate('shop');
    setMinute(al.at);
    if (al.partId) setSelectedPartId(al.partId);
    if (al.orderId && !al.partId) setFilterOrderId(al.orderId);
    setAlertDrawerOpen(false);
  };

  // Matching parts for quick search dropdown
  const quickSearchResults = useMemo(() => {
    if (!snapshot || !partSearch.trim()) return [];
    const q = partSearch.trim().toLowerCase();
    return snapshot.parts
      .filter(
        (p) =>
          p.partId.toLowerCase().includes(q) ||
          p.orderId.toLowerCase().includes(q) ||
          p.batchId.toLowerCase().includes(q) ||
          p.typeName.toLowerCase().includes(q)
      )
      .slice(0, 8);
  }, [snapshot, partSearch]);

  const selectedPart =
    snapshot && selectedPartId ? snapshot.partsById.get(selectedPartId) ?? null : null;
  const selectedMachine =
    snapshot && selectedMachineId ? snapshot.machinesById.get(selectedMachineId) ?? null : null;

  const criticalAlertsCount = alerts.filter((a) => a.severity === 'critical').length;

  return (
    <div className="min-h-screen flex flex-col bg-[#07090F] text-slate-100" style={{ backgroundColor: 'var(--sim-bg-canvas)' }}>
      <GameToasts items={toasts} onDone={dismissToast} durationMs={toastSeconds * 1000} />
      {/* 3-Zone Top Header Bar (Wordmark — Navigation — Primary Alert Action) */}
      <header
        className="sticky top-0 z-40 h-14 border-b border-slate-800 bg-[#0A0E17]/95 backdrop-blur-sm px-4 lg:px-6 flex items-center justify-between gap-4"
        style={{ backgroundColor: 'var(--sim-bg-surface)' }}
        data-testid="app-header"
        data-mode={mode}
        data-session={liveSessionId ?? ''}
        data-clock-running={clockRunning ? '1' : '0'}
      >
        {/* Left: Brand Wordmark */}
        <div className="flex items-center gap-3 min-w-0">
          <div className="w-8 h-8 border border-cyan-400/70 bg-cyan-500/15 flex items-center justify-center shrink-0">
            <Factory className="w-4 h-4 text-cyan-300" />
          </div>
          <div className="min-w-0">
            <div className="text-sm font-bold tracking-tight text-white truncate">
              Директор предприятия
            </div>
            <div className="text-[10px] font-mono text-slate-400 truncate hidden sm:block">
              {mode === 'party'
                ? `${simApi.isMatch(liveSessionId) ? 'Матч' : 'Партия'} · сессия ${liveSessionId}`
                : `Запись · ${dataset ? dataset.label : 'загрузка…'}`}
            </div>
            <div className="text-[9px] font-mono text-slate-500 truncate hidden sm:block">
              версия {APP_VERSION}
            </div>
          </div>
        </div>

        {/* Center: Primary Screen Navigation (Hash Routes) */}
        <nav className="flex items-center border border-slate-800 bg-[#07090F]">
          <button
            type="button"
            onClick={() => navigate('office')}
            className={`px-3.5 py-2 text-xs font-medium flex items-center gap-1.5 whitespace-nowrap transition-colors ${
              route === 'office'
                ? 'bg-cyan-500/20 text-cyan-200 border-b-2 border-cyan-400'
                : 'text-slate-400 hover:text-slate-100'
            }`}
          >
            <Briefcase className="w-3.5 h-3.5" />
            <span>Кабинет директора</span>
          </button>

          <button
            type="button"
            onClick={() => navigate('shop')}
            className={`px-3.5 py-2 text-xs font-medium flex items-center gap-1.5 border-l border-slate-800 whitespace-nowrap transition-colors ${
              route === 'shop'
                ? 'bg-cyan-500/20 text-cyan-200 border-b-2 border-cyan-400'
                : 'text-slate-400 hover:text-slate-100'
            }`}
          >
            <Factory className="w-3.5 h-3.5" />
            <span>Цифровой двойник цеха</span>
          </button>

          <button
            type="button"
            onClick={() => navigate('analytics')}
            className={`px-3.5 py-2 text-xs font-medium flex items-center gap-1.5 border-l border-slate-800 whitespace-nowrap transition-colors ${
              route === 'analytics'
                ? 'bg-cyan-500/20 text-cyan-200 border-b-2 border-cyan-400'
                : 'text-slate-400 hover:text-slate-100'
            }`}
          >
            <Activity className="w-3.5 h-3.5" />
            <span>Прогноз и аналитика</span>
          </button>

          <button
            type="button"
            onClick={() => navigate('finance')}
            className={`px-3.5 py-2 text-xs font-medium flex items-center gap-1.5 border-l border-slate-800 whitespace-nowrap transition-colors ${
              route === 'finance'
                ? 'bg-cyan-500/20 text-cyan-200 border-b-2 border-cyan-400'
                : 'text-slate-400 hover:text-slate-100'
            }`}
          >
            <Activity className="w-3.5 h-3.5" />
            <span>Финансы</span>
          </button>

          <button
            type="button"
            onClick={() => navigate('settings')}
            className={`px-3.5 py-2 text-xs font-medium flex items-center gap-1.5 border-l border-slate-800 whitespace-nowrap transition-colors ${
              route === 'settings'
                ? 'bg-cyan-500/20 text-cyan-200 border-b-2 border-cyan-400'
                : 'text-slate-400 hover:text-slate-100'
            }`}
          >
            <Settings className="w-3.5 h-3.5" />
            <span>Настройки</span>
          </button>
        </nav>

        {/* Right: Theme Switcher + Alerts Utility */}
        <div className="flex items-center gap-2 shrink-0">
          {/* Стиль интерфейса: «Игра» — изометрия, «Симулятор» — инженерный вид. */}
          <div
            role="group"
            aria-label="Стиль интерфейса"
            className="flex items-center border border-slate-800 bg-[#07090F]"
          >
            <button
              type="button"
              onClick={() => setPresentationMode('simulator')}
              title="Симулятор — инженерный чертёж цеха"
              aria-pressed={presentationMode === 'simulator'}
              className={`px-2 py-1.5 text-[11px] font-mono flex items-center gap-1 whitespace-nowrap transition-colors ${
                presentationMode === 'simulator'
                  ? 'bg-cyan-500/20 text-cyan-200'
                  : 'text-slate-400 hover:text-slate-100'
              }`}
            >
              <Monitor className="w-3.5 h-3.5" />
              <span className="hidden lg:inline">Симулятор</span>
            </button>
            <button
              type="button"
              onClick={() => setPresentationMode('game')}
              title="Игра — изометрическая миниатюра цеха"
              aria-pressed={presentationMode === 'game'}
              className={`px-2 py-1.5 text-[11px] font-mono border-l border-slate-800 flex items-center gap-1 whitespace-nowrap transition-colors ${
                presentationMode === 'game'
                  ? 'bg-cyan-500/20 text-cyan-200'
                  : 'text-slate-400 hover:text-slate-100'
              }`}
            >
              <Gamepad2 className="w-3.5 h-3.5" />
              <span className="hidden lg:inline">Игра</span>
            </button>
          </div>

          {/* Темы: цвета подставляет CSS по `data-theme` на `html`. */}
          <div
            role="group"
            aria-label="Цветовая тема"
            className="flex items-center border border-slate-800 bg-[#07090F]"
          >
            <button
              type="button"
              onClick={() => setTheme('obsidian')}
              title="Обсидиан — тёмная неоновая"
              aria-pressed={theme === 'obsidian'}
              className={`px-2 py-1.5 text-[11px] font-mono flex items-center gap-1 whitespace-nowrap transition-colors ${
                theme === 'obsidian'
                  ? 'bg-cyan-500/20 text-cyan-200'
                  : 'text-slate-400 hover:text-slate-100'
              }`}
            >
              <Moon className="w-3.5 h-3.5" />
              <span className="hidden lg:inline">Тёмная</span>
            </button>
            <button
              type="button"
              onClick={() => setTheme('daylight')}
              title="Чертёж — светлая инженерная"
              aria-pressed={theme === 'daylight'}
              className={`px-2 py-1.5 text-[11px] font-mono border-l border-slate-800 flex items-center gap-1 whitespace-nowrap transition-colors ${
                theme === 'daylight'
                  ? 'bg-cyan-500/20 text-cyan-200'
                  : 'text-slate-400 hover:text-slate-100'
              }`}
            >
              <Sun className="w-3.5 h-3.5" />
              <span className="hidden lg:inline">Светлая</span>
            </button>
            <button
              type="button"
              onClick={() => setTheme('industrial')}
              title="Индустриальная — тёплая тёмная"
              aria-pressed={theme === 'industrial'}
              className={`px-2 py-1.5 text-[11px] font-mono border-l border-slate-800 flex items-center gap-1 whitespace-nowrap transition-colors ${
                theme === 'industrial'
                  ? 'bg-cyan-500/20 text-cyan-200'
                  : 'text-slate-400 hover:text-slate-100'
              }`}
            >
              <Cpu className="w-3.5 h-3.5" />
              <span className="hidden lg:inline">Цех</span>
            </button>
          </div>
          <button
            type="button"
            onClick={() => setAlertDrawerOpen(true)}
            className={`px-3 py-1.5 text-xs font-mono border flex items-center gap-2 whitespace-nowrap transition-colors ${
              criticalAlertsCount > 0
                ? 'border-orange-500/70 bg-orange-500/15 text-orange-200 hover:bg-orange-500/25'
                : 'border-slate-700 bg-[#0D121F] text-slate-200 hover:border-cyan-400'
            }`}
          >
            <Bell className="w-3.5 h-3.5" />
            <span className="hidden sm:inline">Алерты</span>
            <span className="tabular-nums font-bold">{alerts.length}</span>
          </button>
          <ModeBadge
            mode={mode}
            clockRunning={clockRunning}
            sourceLabel={
              mode === 'party'
                ? `сессия ${liveSessionId}`
                : dataset
                  ? dataset.label
                  : 'загрузка…'
            }
            onSwitchMode={(next) => void handleSwitchMode(next)}
          />
        </div>
      </header>

      {/* Main Content Container */}
      {/*
        Кромка рабочей области — четвёртый канал различия режимов. Янтарная у
        партии, нейтральная у записи: один цветовой сигнал по всему периметру
        видно даже боковым зрением, когда смотришь на поток деталей.
      */}
      <main
        className={`flex-1 max-w-[1640px] w-full mx-auto px-4 lg:px-6 py-4 space-y-4 border-t-2 ${
          mode === 'party' ? 'border-amber-500/50' : 'border-slate-800'
        }`}
        data-testid="app-main"
        data-mode={mode}
      >
        {loadError && (
          <div className="border border-orange-500/60 bg-orange-500/10 px-4 py-3 text-xs font-mono text-orange-200 flex items-center justify-between">
            <span>{loadError}</span>
            <button
              type="button"
              onClick={() => setLoadError(null)}
              className="text-orange-300 hover:text-white underline ml-3"
            >
              Скрыть
            </button>
          </div>
        )}

        {modeNotice && (
          <div className="border border-sky-500/50 bg-sky-500/10 px-4 py-2 text-[11px] font-mono text-sky-200 flex items-center justify-between">
            <span>{modeNotice}</span>
            <button
              type="button"
              onClick={() => setModeNotice(null)}
              className="text-sky-300 hover:text-white underline ml-3"
            >
              Скрыть
            </button>
          </div>
        )}

        {!timelineIndex || !snapshot || !analytics ? (
          <div className="border border-slate-800 bg-[#0B101B] p-12 text-center font-mono text-xs text-slate-400">
            Инициализация ленты событий и справочников производства…
          </div>
        ) : (
          <>
            <div className={route === 'settings' ? '' : 'hidden'}>
              <SettingsView
                busy={false}
                sessionId={liveSessionId}
                largeIcons={largeIcons}
                onLargeIconsChange={setLargeIcons}
                volume={volume}
                onVolumeChange={(next) => {
                  setVolumeState(next);
                  applySoundVolume(next);
                  if (next > 0) sounds.coin();
                }}
                autoLaunch={autoLaunch}
                onAutoLaunchChange={setAutoLaunch}
                toastSeconds={toastSeconds}
                onToastSecondsChange={setToastSeconds}
                pauseOnTender={pauseOnTender}
                onPauseOnTenderChange={setPauseOnTender}
                onStart={async (settings: GameSettings) => {
                  try {
                    if (settings.mode === 'match') {
                      const created = await simApi.createMatch({
                        seed: settings.seed,
                        marketRhythm: settings.marketRhythm,
                        progressionMode: settings.progressionMode,
                        openingBalance: settings.openingBalance,
                        horizonShifts: settings.matchHorizonShifts,
                      });
                      simApi.bindMatch(created.id);
                      setLiveSessionId(created.id);
                      setPartyActive(true);
                      setMatchSettings(settings);
                      const started = await simApi.startClock(created.id);
                      setPartyClock(started);
                      navigate('office');
                      return;
                    }
                    simApi.bindMatch(null);
                    setMatchSettings(null);
                    const created = await simApi.createSession({
                      seed: settings.seed,
                      level: settings.level,
                      overlay: settings.overlay,
                      endless: settings.endless,
                      market: settings.market,
                      marketRhythm: settings.marketRhythm,
                      progressionMode: settings.progressionMode,
                      openingBalance: settings.openingBalance,
                      horizonShifts: settings.endless ? undefined : settings.horizonShifts,
                    });
                    setLiveSessionId(created.id);
                    setPartyActive(true);
                    setPreviewTiers({
                      lathe: 1,
                      mill: 1,
                      furnace: 1,
                      bench: 1,
                      test: 1,
                      qc: 1,
                      warehouse: 1,
                      office: 1,
                    });
                    navigate('office');
                  } catch (err) {
                    console.error('Не удалось создать сессию', err);
                  }
                }}
              />
            </div>
            <div className={route === 'office' ? '' : 'hidden'}>
              <DirectorOfficeView
                dataset={timelineIndex.dataset}
                presentationMode={presentationMode}
                largeIcons={largeIcons}
                volume={volume}
                onVolumeChange={setVolumeState}
                autoLaunch={autoLaunch}
                pauseOnTender={pauseOnTender}
                matchSettings={matchSettings}
                onMatchSettingsChange={setMatchSettings}
                officeTier={previewTiers.office}
                onChangeOfficeTier={(tier) => handleChangePreviewTier('office', tier)}
                onChangeAreaTier={(areaId, tier) => {
                  const line =
                    areaId.includes('cnc') || areaId.includes('turn')
                      ? 'lathe'
                      : areaId.includes('mill')
                        ? 'mill'
                        : areaId.includes('heat') || areaId.includes('furnace')
                          ? 'furnace'
                          : areaId.includes('bench')
                            ? 'bench'
                            : areaId.includes('test')
                              ? 'test'
                              : areaId.includes('final') || areaId.includes('qc')
                                ? 'qc'
                                : 'warehouse';
                  handleChangePreviewTier(line, tier);
                }}
                onOpenGallery={() => setMachineGalleryOpen(true)}
                partyMode={mode === 'party'}
                sessionId={liveSessionId}
                playbackMinute={minute}
                playbackMode={mode === 'record'}
                clock={partyClock}
                clockBusy={clockBusy}
                onToggleClock={() => void handleTogglePartyClock()}
                onClockChange={setPartyClock}
                onSessionOpened={(sessionId) => {
                  if (sessionId === null) return;
                  setLiveSessionId(sessionId);
                  setPartyActive(true);
                }}
                onOpenShopReview={(atMin) => {
                  if (atMin !== undefined) setMinute(Math.min(timelineIndex.maxMinute, atMin));
                  navigate('shop');
                }}
                onToast={pushToast}
                onLiveDatasetLoaded={(liveDs) => {
                  setDataset(liveDs);
                  setActiveDatasetKey('custom');
                  // Живая сессия: встаём на её текущую минуту. Дефолт 360 рассчитан
                  // на встроенный пример, где событий уже много; у живой сессии
                  // кадров мало, и цех на 360 выглядел пустым при живых партиях.
                  // Запоминаем сессию: дальше минуту ведут серверные часы, а не
                  // здешний таймер проигрывания.
                  if (liveDs.liveSessionId) {
                    setLiveSessionId(liveDs.liveSessionId);
                  }
                  if (liveDs.startMinute !== undefined) {
                    setIsPlaying(false);
                    setMinute(liveDs.startMinute);
                  }
                }}
              />
            </div>

            {route === 'finance' ? (
              <div className="space-y-4">
                <PlaybackBar
                  index={timelineIndex}
                  minute={minute}
                  isPlaying={isPlaying}
                  speedMinutesPerSec={speedMinutesPerSec}
                  activeDatasetKey={activeDatasetKey}
                  playerLoading={playerLoading}
                  mode={mode}
                  clockRunning={clockRunning}
                  clockBusy={clockBusy}
                  onTogglePlay={() => setIsPlaying((p) => !p)}
                  onToggleClock={() => void handleTogglePartyClock()}
                  onChangeMinute={(m) => {
                    setIsPlaying(false);
                    setMinute(m);
                  }}
                  onChangeSpeed={setSpeedMinutesPerSec}
                  onSelectBundledDataset={handleSelectBundledDataset}
                  onUploadFile={handleUploadFile}
                />
                <FinanceView
                  finance={mode === 'party' ? liveFinance ?? dataset?.finance : dataset?.finance}
                  minute={mode === 'party' ? partyClock?.minute ?? minute : minute}
                />
              </div>
            ) : route === 'analytics' ? (
          <>
            <PlaybackBar
              index={timelineIndex}
              minute={minute}
              isPlaying={isPlaying}
              speedMinutesPerSec={speedMinutesPerSec}
              activeDatasetKey={activeDatasetKey}
                  playerLoading={playerLoading}
              mode={mode}
              clockRunning={clockRunning}
              clockBusy={clockBusy}
              onTogglePlay={() => setIsPlaying((p) => !p)}
              onToggleClock={() => void handleTogglePartyClock()}
              onChangeMinute={(m) => {
                setIsPlaying(false);
                setMinute(m);
              }}
              onChangeSpeed={setSpeedMinutesPerSec}
              onSelectBundledDataset={handleSelectBundledDataset}
              onUploadFile={handleUploadFile}
            />
            <AnalyticsView
              index={timelineIndex}
              snapshot={snapshot}
              analytics={analytics}
              whatIf={whatIf}
              onUpdateWhatIf={setWhatIf}
              onJumpToOrderInShop={(orderId) => {
                setFilterOrderId(orderId);
                navigate('shop');
              }}
            />
          </>
        ) : null}
          {/* Цех не размонтируется: сжатие участков и масштаб переживают уход на другую вкладку. */}
          <div className={route === 'shop' ? 'space-y-4' : 'hidden'}>
            {/* Playback Controls & File Switcher */}
            <PlaybackBar
              index={timelineIndex}
              minute={minute}
              isPlaying={isPlaying}
              speedMinutesPerSec={speedMinutesPerSec}
              activeDatasetKey={activeDatasetKey}
                  playerLoading={playerLoading}
              mode={mode}
              clockRunning={clockRunning}
              clockBusy={clockBusy}
              onTogglePlay={() => setIsPlaying((p) => !p)}
              onToggleClock={() => void handleTogglePartyClock()}
              onChangeMinute={(m) => {
                setIsPlaying(false);
                setMinute(m);
              }}
              onChangeSpeed={setSpeedMinutesPerSec}
              onSelectBundledDataset={handleSelectBundledDataset}
              onUploadFile={handleUploadFile}
            />
            {mode === 'party' && liveSessionId && (
              <div className="flex flex-wrap items-center gap-1.5 border border-slate-800 bg-[#0B101B] px-3.5 py-2">
                <span className="text-[11px] font-mono uppercase tracking-wider text-slate-500 mr-1">
                  Темп
                </span>
                {[
                  { scale: 1, label: '1×', hint: 'смена за час' },
                  { scale: 6, label: '6×', hint: 'смена за 10 минут' },
                  { scale: 24, label: '24×', hint: 'смена за 2,5 минуты' },
                  { scale: 60, label: '60×', hint: 'смена за минуту' },
                ].map((item) => {
                  const active = (partyClock?.timeScale ?? 1) === item.scale;
                  return (
                    <button
                      key={item.scale}
                      type="button"
                      disabled={clockBusy || paceBusy}
                      onClick={() => void handleSetPace(item.scale)}
                      title={`Темп ${item.label}: ${item.hint}`}
                      className={`px-2.5 py-1 text-xs font-mono font-semibold border transition-colors ${
                        active
                          ? 'border-cyan-400 bg-cyan-500/20 text-cyan-100'
                          : 'border-slate-700 text-slate-300 hover:border-cyan-400 hover:text-cyan-100'
                      }`}
                    >
                      {item.label}
                    </button>
                  );
                })}
              </div>
            )}

            {/* Design Variant Switcher + Live Filters Bar */}
            <div className="flex flex-wrap items-center justify-between gap-3 border border-slate-800 bg-[#0B101B] px-3.5 py-2.5">
              {/* 3 Curated Dark-Neon Design Variants */}
              <div className="flex flex-wrap items-center gap-1.5">
                <span className="text-[11px] font-mono uppercase tracking-wider text-slate-500 mr-1">
                  Вариант дизайна:
                </span>
                <button
                  type="button"
                  onClick={() => setDesignVariant('spatial')}
                  className={`px-3 py-1.5 text-xs font-medium border flex items-center gap-1.5 transition-colors ${
                    designVariant === 'spatial'
                      ? 'border-cyan-400 bg-cyan-500/20 text-cyan-200'
                      : 'border-slate-800 bg-[#07090F] text-slate-400 hover:text-slate-200'
                  }`}
                >
                  <MapIcon className="w-3.5 h-3.5" />
                  1. Топология цеха
                </button>
                <button
                  type="button"
                  onClick={() => setDesignVariant('thermal')}
                  className={`px-3 py-1.5 text-xs font-medium border flex items-center gap-1.5 transition-colors ${
                    designVariant === 'thermal'
                      ? 'border-orange-400 bg-orange-500/20 text-orange-200'
                      : 'border-slate-800 bg-[#07090F] text-slate-400 hover:text-slate-200'
                  }`}
                >
                  <Radar className="w-3.5 h-3.5" />
                  2. Тепловой радар
                </button>
                <button
                  type="button"
                  onClick={() => setDesignVariant('gantt')}
                  className={`px-3 py-1.5 text-xs font-medium border flex items-center gap-1.5 transition-colors ${
                    designVariant === 'gantt'
                      ? 'border-sky-400 bg-sky-500/20 text-sky-200'
                      : 'border-slate-800 bg-[#07090F] text-slate-400 hover:text-slate-200'
                  }`}
                >
                  <GanttChartSquare className="w-3.5 h-3.5" />
                  3. Поток операций
                </button>
              </div>

              {/* Operational Filters & Layer Toggles */}
              <div className="flex flex-wrap items-center gap-2">
                {/* Part Search */}
                <div className="relative">
                  <Search className="w-3.5 h-3.5 text-slate-500 absolute left-2.5 top-1/2 -translate-y-1/2" />
                  <input
                    type="text"
                    value={partSearch}
                    onChange={(e) => setPartSearch(e.target.value)}
                    placeholder="Найти деталь / партию…"
                    className="pl-8 pr-2.5 py-1.5 text-xs font-mono bg-[#07090F] border border-slate-800 text-slate-200 placeholder:text-slate-500 focus:outline-none focus:border-cyan-400 w-48"
                  />
                  {quickSearchResults.length > 0 && (
                    <div className="absolute right-0 mt-1 w-72 border border-slate-700 bg-[#0B101B] shadow-2xl z-30 divide-y divide-slate-800">
                      {quickSearchResults.map((p) => (
                        <button
                          key={p.partId}
                          type="button"
                          onClick={() => {
                            setSelectedPartId(p.partId);
                            setPartSearch('');
                          }}
                          className="w-full px-3 py-2 text-left text-xs font-mono hover:bg-cyan-500/15 flex items-center justify-between"
                        >
                          <span className="text-cyan-300 font-semibold">{p.partId}</span>
                          <span className="text-[10px] text-slate-400">
                            {p.orderId} · {p.areaName}
                          </span>
                        </button>
                      ))}
                    </div>
                  )}
                </div>

                {/* Order Filter */}
                <select
                  value={filterOrderId}
                  onChange={(e) => setFilterOrderId(e.target.value)}
                  className="px-2.5 py-1.5 text-xs font-mono bg-[#07090F] border border-slate-800 text-slate-200 focus:outline-none focus:border-cyan-400"
                >
                  <option value="all">Все заказы ({timelineIndex.orders.size})</option>
                  {Array.from(timelineIndex.orders.values()).map((o) => (
                    <option key={o.orderId} value={o.orderId}>
                      {o.orderId} ({o.partIds.length} дет.)
                    </option>
                  ))}
                </select>

                {/* Part Type Filter */}
                <select
                  value={filterTypeId}
                  onChange={(e) => setFilterTypeId(e.target.value)}
                  className="px-2.5 py-1.5 text-xs font-mono bg-[#07090F] border border-slate-800 text-slate-200 focus:outline-none focus:border-cyan-400"
                >
                  <option value="all">Все типы</option>
                  {timelineIndex.dataset.partTypes.map((pt) => (
                    <option key={pt.id} value={pt.id}>
                      {pt.id} — {pt.name}
                    </option>
                  ))}
                </select>

                <button
                  type="button"
                  onClick={() => setShowHeatmap((v) => !v)}
                  className={`px-2.5 py-1.5 text-xs font-mono border flex items-center gap-1 transition-colors ${
                    showHeatmap
                      ? 'border-orange-500/60 bg-orange-500/15 text-orange-200'
                      : 'border-slate-800 bg-[#07090F] text-slate-400'
                  }`}
                >
                  <Flame className="w-3.5 h-3.5" /> Теплокарта
                </button>

                <button
                  type="button"
                  onClick={() => setShowDirectorComparison((v) => !v)}
                  className={`px-2.5 py-1.5 text-xs font-mono border flex items-center gap-1 transition-colors ${
                    showDirectorComparison
                      ? 'border-sky-500/60 bg-sky-500/15 text-sky-200'
                      : 'border-slate-800 bg-[#07090F] text-slate-400'
                  }`}
                >
                  <Eye className="w-3.5 h-3.5" /> Директор ↔ Цех
                </button>
              </div>
            </div>

            {/* Director vs Shopfloor Reality Comparison Bar */}
            {showDirectorComparison && (
              <ReviewComparisonBar
                snapshot={snapshot}
                hasValidTraceFrames={timelineIndex.dataset.hasValidTraceFrames}
              />
            )}

            {/* Main Viewport + Per-Part Routing Card Inspector Split */}
            <div className="flex flex-col xl:flex-row gap-4 items-start">
              <div className="flex-1 min-w-0 w-full">
                {/* Игровой режим: та же модель и те же данные, другая отрисовка. */}
                {presentationMode === 'game' ? (
                  <GameIsometricShopView
                    index={timelineIndex}
                    snapshot={snapshot}
                    selectedPartId={selectedPartId}
                    selectedMachineId={selectedMachineId}
                    filterOrderId={filterOrderId}
                    filterTypeId={filterTypeId}
                    showHeatmap={showHeatmap}
                    previewTiers={previewTiers}
                    onOpenGallery={() => setMachineGalleryOpen(true)}
                    onSelectPart={(pid) => setSelectedPartId(pid)}
                    onSelectMachine={(mid) => setSelectedMachineId(mid)}
                    waitingOrders={waitingCards}
                    stockOrders={stockCards}
                    partyMode={mode === 'party'}
                  />
                ) : designVariant === 'spatial' && (
                  <SpatialBlueprintView
                    index={timelineIndex}
                    snapshot={snapshot}
                    selectedPartId={selectedPartId}
                    selectedMachineId={selectedMachineId}
                    filterOrderId={filterOrderId}
                    filterTypeId={filterTypeId}
                    showHeatmap={showHeatmap}
                    onSelectPart={(pid) => setSelectedPartId(pid)}
                    onSelectMachine={(mid) => setSelectedMachineId(mid)}
                    waitingOrders={waitingCards}
                    stockOrders={stockCards}
                    partyMode={mode === 'party'}
                    levels={levels}
                    onSelectArea={selectArea}
                  />
                )}

                {designVariant === 'thermal' && (
                  <ThermalRadarView
                    index={timelineIndex}
                    snapshot={snapshot}
                    selectedPartId={selectedPartId}
                    filterOrderId={filterOrderId}
                    filterTypeId={filterTypeId}
                    onJumpToMinute={(m) => {
                      setIsPlaying(false);
                      setMinute(m);
                    }}
                    onSelectPart={(pid) => setSelectedPartId(pid)}
                    onSelectMachine={(mid) => setSelectedMachineId(mid)}
                  />
                )}

                {designVariant === 'gantt' && (
                  <GanttFlowView
                    index={timelineIndex}
                    snapshot={snapshot}
                    selectedPartId={selectedPartId}
                    filterOrderId={filterOrderId}
                    filterTypeId={filterTypeId}
                    onSelectPart={(pid) => setSelectedPartId(pid)}
                    onSelectMachine={(mid) => setSelectedMachineId(mid)}
                    onJumpToMinute={(m) => {
                      setIsPlaying(false);
                      setMinute(m);
                    }}
                  />
                )}
              </div>

              {/* Правая колонка: одна панель — либо карта детали, либо участок */}
              {selectedPart && (
                <PartRouteInspector
                  index={timelineIndex}
                  snapshot={snapshot}
                  part={selectedPart}
                  onClose={() => selectPart(null)}
                  onSelectMachine={(mid) => setSelectedMachineId(mid)}
                  onJumpToMinute={(m) => {
                    setIsPlaying(false);
                    setMinute(m);
                  }}
                  onSelectPart={(pid) => selectPart(pid)}
                />
              )}

              {/*
                Подробности участка — в той же колонке и в том же месте, что и
                маршрутная карта. Деталь и участок взаимоисключают друг друга
                через selectPart/selectArea, поэтому `selectedPart` здесь не
                проверяется второй раз.
              */}
              {!selectedPart && selectedAreaId !== null && (
                <AreaInspector
                  areaSnap={snapshot?.areasById.get(selectedAreaId) ?? null}
                  areaLevel={levels?.areas[selectedAreaId]}
                  areaGrowthLabel={growthLabel(selectedAreaLevel)}
                  minute={minute}
                  onClose={() => selectArea(null)}
                  onSelectPart={(pid) => selectPart(pid)}
                  onSelectMachine={(mid) => setSelectedMachineId(mid)}
                  onJumpToMinute={(m) => {
                    setIsPlaying(false);
                    setMinute(m);
                  }}
                />
              )}
            </div>
          </div>
          </>
        )}
      </main>

      {/* Machine Detail Zoom Modal */}
      {timelineIndex && snapshot && selectedMachine && (
        <MachineDetailModal
          index={timelineIndex}
          snapshot={snapshot}
          machine={selectedMachine}
          onClose={() => setSelectedMachineId(null)}
          onSelectPart={(pid) => setSelectedPartId(pid)}
          onJumpToMinute={(m) => {
            setIsPlaying(false);
            setMinute(m);
          }}
        />
      )}

      {/* Client-Side Alert Center & Browser Push Drawer */}
      <AlertCenterDrawer
        open={alertDrawerOpen}
        alerts={alerts}
        thresholds={thresholds}
        notificationPermission={notificationPermission}
        onClose={() => setAlertDrawerOpen(false)}
        onUpdateThresholds={setThresholds}
        onRequestBrowserPush={handleRequestBrowserPush}
        onSendTestNotification={handleSendTestNotification}
        onSelectAlert={handleSelectAlert}
      />

      {/* Галерея уровней станков: витрина картинок, покупки не совершает. */}
      <MachineTierGalleryModal
        open={machineGalleryOpen}
        previewTiers={previewTiers}
        onChangePreviewTier={handleChangePreviewTier}
        onSetAllPreviewTiers={handleSetAllPreviewTiers}
        onClose={() => setMachineGalleryOpen(false)}
      />
    </div>
  );
}
