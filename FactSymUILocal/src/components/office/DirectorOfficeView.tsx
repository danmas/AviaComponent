import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  ArrowRight,
  Briefcase,
  Check,
  ChevronDown,
  ChevronUp,
  Clock,
  Coins,
  FastForward,
  FileCode2,
  History,
  Package,
  Pause,
  Play,
  RotateCcw,
  Server,
  ShoppingCart,
  Trash2,
  XCircle,
} from 'lucide-react';
import { simApi } from '../../api/client';
import type {
  ClockState,
  LoadedDataset,
  OfferComplexity,
  OfficeOffer,
  OfficeOrder,
  OfficePurchaseItem,
  OfficeState,
  PresentationMode,
  Resource,
  ScenarioSummary,
  MatchSummary,
} from '../../types/sim';
import type { GameSettings } from '../settings/SettingsView';
import {
  MatchBidButtons,
  MatchEndScreen,
  MatchRivalPanel,
  MatchRivalView,
  MatchTenderNote,
} from './MatchChrome';
import type { MachineTier } from '../../utils/gameAssets';
import { formatRubles } from '../../utils/visualTokens';
import { sounds } from '../../utils/gameSounds';
import { takenOrdersReadyToLaunch } from '../../engine/orderPlacement';
import { marketRhythmLabel } from '../settings/SettingsView';
import {
  buildOfficeTimeline,
  officeAtMinute,
  type OfficeAtMinute,
} from '../../engine/officePlayback';
import { GameDirectorDeskPresentation } from './GameDirectorDeskPresentation';
import { type GameToastItem, type ToastKind } from './GameToasts';

interface DirectorOfficeViewProps {
  dataset: LoadedDataset;
  /** Вид кабинета: «симулятор» — прежний строгий, «игра» — изометрическая диорама. */
  presentationMode?: PresentationMode;
  /** Выбранный уровень кабинета (1–5) для диорамы. */
  officeTier?: MachineTier;
  onChangeOfficeTier?: (tier: MachineTier) => void;
  /** Картинка участка следует за настоящим уровнем, не за примеркой. */
  onChangeAreaTier?: (areaId: string, tier: MachineTier) => void;
  onOpenShopReview: (atMinute?: number) => void;
  onLiveDatasetLoaded: (dataset: LoadedDataset) => void;
  onOpenGallery?: () => void;
  /**
   * Режим экрана. В `record` кабинет не двигает время и не кормит цех живым
   * следом: минутой владеет проигрыватель, а партия стоит на паузе.
   */
  partyMode: boolean;
  /**
   * Сессия, которую уже ведёт экран.
   * После обновления кода кабинет не заводит вторую партию поверх этой.
   */
  sessionId?: string | null;
  /**
   * Минута проигрывателя записи. В режиме записи ею владеет он, а не кабинет.
   *
   * `undefined` — кабинет в живом режиме: время идёт своими часами, состояние
   * приходит с сервера.
   */
  playbackMinute?: number;
  /**
   * Открыта запись, а не живая партия.
   *
   * В этом режиме кабинет читает фильм на минуту проигрывателя: заказы, журнал
   * и деньги берутся из записанного, а не из синтетической партии каталога.
   */
  playbackMode?: boolean;
  /** Подтверждённое состояние часов партии. Опрашивает их экран, не кабинет. */
  clock: ClockState | null;
  /** Часы заняты запросом: кнопка времени не принимает нажатий. */
  clockBusy: boolean;
  onToggleClock: () => void;
  /** Кабинет сообщает наверх состояние часов после автостарта партии. */
  onClockChange: (clock: ClockState | null) => void;
  /**
   * Кабинет сообщает идентификатор открытой сессии.
   *
   * Нужен сразу после создания, а не после первого снимка цеха: экран решает
   * по нему, опрашивать ли часы, а без опроса не будет ни снимка, ни режима
   * партии — получается замкнутый круг «нет сессии → нет часов → нет снимка».
   */
  onSessionOpened: (sessionId: string | null) => void;
  /** Большие иконки на карточках заказов. Не влияет на партию. */
  largeIcons?: boolean;
  /**
   * Заказ сам уходит в цех: сразу после подписания и позже,
   * когда отказ из‑за материала снят и денег уже хватает.
   * По умолчанию включено: кнопку «В цех» жать не нужно.
   */
  autoLaunch?: boolean;
  pauseOnTender?: boolean;
  matchSettings?: GameSettings | null;
  onMatchSettingsChange?: (settings: GameSettings | null) => void;
  volume?: number;
  onVolumeChange?: (volume: number) => void;
  /** Важное событие: тост рисует экран, чтобы он был виден на всех вкладках. */
  onToast?: (item: Omit<GameToastItem, 'id'>) => void;
}

const COMPLEXITY_META: Record<OfferComplexity, { label: string; badgeClass: string }> = {
  simple: {
    label: 'Простой',
    badgeClass: 'border-emerald-500/40 bg-emerald-500/12 text-emerald-300',
  },
  medium: {
    label: 'Средний',
    badgeClass: 'border-amber-500/40 bg-amber-500/12 text-amber-300',
  },
  complex: {
    label: 'Сложный',
    badgeClass: 'border-purple-500/40 bg-purple-500/12 text-purple-300',
  },
};

const MARKET_TYPE_FALLBACK: Readonly<Record<string, { name: string; route: string[] }>> = {
  'Т': { name: 'Втулка простая', route: ['Токарная ЧПУ', 'Склад ГП'] },
  'Ф': { name: 'Кронштейн плоский', route: ['Фрезерная', 'Склад ГП'] },
  'Т-Ф': { name: 'Фланец базовый', route: ['Токарная ЧПУ', 'Фрезерная', 'Склад ГП'] },
  'Т-Ф-К': { name: 'Корпус контрольный', route: ['Токарная ЧПУ', 'Фрезерная', 'Окончательный контроль', 'Склад ГП'] },
  'Т-Ф-Тер': { name: 'Вал закалённый', route: ['Токарная ЧПУ', 'Фрезерная', 'Термообработка', 'Склад ГП'] },
  'Т-Ф-Сл-К': { name: 'Рычаг слесарный', route: ['Токарная ЧПУ', 'Фрезерная', 'Слесарная', 'Окончательный контроль', 'Склад ГП'] },
  'Т-Ф-Тер-Сл-К': { name: 'Вал силовой', route: ['Токарная ЧПУ', 'Фрезерная', 'Термообработка', 'Слесарная', 'Окончательный контроль', 'Склад ГП'] },
  'Т-Ф-Тер-Сл-Исп-К': { name: 'Узел ответственный', route: ['Токарная ЧПУ', 'Фрезерная', 'Термообработка', 'Слесарная', 'Испытательная', 'Окончательный контроль', 'Склад ГП'] },
};

function buildInitialOfflineOffice(dataset: LoadedDataset): OfficeState {
  const priceMap = new Map(dataset.prices.map((p) => [p.typeId, p]));
  const types = dataset.partTypes;

  // Generate authentic incoming batch of 10 offers derived strictly from real catalog prices & routes
  const offerBlueprints: Array<{
    id: string;
    lines: Array<{ typeId: string; pieces: number }>;
  }> = [
    { id: 'offer-1', lines: [{ typeId: types[0]?.id ?? 'тип-1', pieces: 2 }] },
    { id: 'offer-2', lines: [{ typeId: types[1]?.id ?? 'тип-2', pieces: 3 }] },
    { id: 'offer-3', lines: [{ typeId: types[2]?.id ?? 'тип-3', pieces: 2 }] },
    {
      id: 'offer-4',
      lines: [
        { typeId: types[0]?.id ?? 'тип-1', pieces: 2 },
        { typeId: types[1]?.id ?? 'тип-2', pieces: 2 },
      ],
    },
    { id: 'offer-5', lines: [{ typeId: types[2]?.id ?? 'тип-3', pieces: 4 }] },
    { id: 'offer-6', lines: [{ typeId: types[1]?.id ?? 'тип-2', pieces: 5 }] },
    { id: 'offer-7', lines: [{ typeId: types[0]?.id ?? 'тип-1', pieces: 3 }] },
    {
      id: 'offer-8',
      lines: [
        { typeId: types[1]?.id ?? 'тип-2', pieces: 2 },
        { typeId: types[2]?.id ?? 'тип-3', pieces: 2 },
      ],
    },
    { id: 'offer-9', lines: [{ typeId: types[0]?.id ?? 'тип-1', pieces: 1 }] },
    { id: 'offer-10', lines: [{ typeId: types[2]?.id ?? 'тип-3', pieces: 3 }] },
  ];

  const offers: OfficeOffer[] = offerBlueprints.map((bp) => {
    let basePay = 0;
    let material = 0;
    let needsFurnace = false;

    for (const line of bp.lines) {
      const pr = priceMap.get(line.typeId);
      basePay += (pr?.pricePerPiece ?? 2500) * line.pieces;
      material += (pr?.materialPerPiece ?? 1300) * line.pieces;
      const pt = types.find((t) => t.id === line.typeId);
      if (pt?.route.some((r) => r.areaId === 'area-heat')) {
        needsFurnace = true;
      }
    }

    const shortPay = Math.round(basePay * 1.2);
    const midPay = Math.round(basePay);
    const longPay = Math.round(basePay * 0.85);
    const shortShifts = needsFurnace ? 2 : 1;
    const midShifts = needsFurnace ? 4 : 2;
    const longShifts = needsFurnace ? 6 : 4;

    return {
      id: bp.id,
      lines: bp.lines,
      material,
      blockedArea: null,
      terms: [
        {
          kind: 'short',
          label: 'короткий',
          shifts: shortShifts,
          payment: shortPay,
          profit: shortPay - material,
          risky: needsFurnace,
        },
        {
          kind: 'mid',
          label: 'обычный',
          shifts: midShifts,
          payment: midPay,
          profit: midPay - material,
          risky: false,
        },
        {
          kind: 'long',
          label: 'длинный',
          shifts: longShifts,
          payment: longPay,
          profit: longPay - material,
          risky: false,
        },
      ],
    };
  });

  const purchases: OfficePurchaseItem[] = [
    {
      typeId: 'type-turn-a',
      name: 'Токарный ЧПУ А',
      areaId: 'area-cnc-turn',
      areaName: 'Токарная ЧПУ',
      machineClass: 'discrete',
      price: 20000,
      owned: dataset.resources.filter((r) => r.typeId === 'type-turn-a').length,
    },
    {
      typeId: 'type-turn-b',
      name: 'Токарный ЧПУ Б',
      areaId: 'area-cnc-turn',
      areaName: 'Токарная ЧПУ',
      machineClass: 'discrete',
      price: 20000,
      owned: dataset.resources.filter((r) => r.typeId === 'type-turn-b').length,
    },
    {
      typeId: 'type-mill',
      name: 'Фрезерный станок',
      areaId: 'area-mill',
      areaName: 'Фрезерная',
      machineClass: 'discrete',
      price: 20000,
      owned: dataset.resources.filter((r) => r.typeId === 'type-mill').length,
    },
    {
      typeId: 'type-heat',
      name: 'Печь термообработки (садка до 8)',
      areaId: 'area-heat',
      areaName: 'Термообработка',
      machineClass: 'charge',
      price: 45000,
      owned: dataset.resources.filter((r) => r.typeId === 'type-heat').length,
    },
  ];

  const areas = dataset.areas
    .filter((a) => a.role === 'processing')
    .map((a) => ({
      areaId: a.areaId,
      areaName: a.areaName,
      loadPct: 0,
      machinesCount: dataset.resources.filter((r) => r.areaId === a.areaId).length,
    }));

  return {
    apiVersion: 'v1',
    layer: 'office',
    shift: 0,
    minute: 0,
    horizonShifts: dataset.horizonShifts || 12,
    warehouse: { capacity: 2000, stored: 0, filled: 0, orders: [] },
    money: { balance: 15000, income: 0, expense: 0 },
    offers,
    purchases,
    orders: [],
    areas,
    outcome: { balance: 15000, onTime: 0, missed: 0, penalties: 0 },
    journal: [],
  };
}

export const DirectorOfficeView: React.FC<DirectorOfficeViewProps> = ({
  dataset,
  presentationMode = 'simulator',
  officeTier = 3,
  onChangeOfficeTier,
  onChangeAreaTier,
  onOpenShopReview,
  onLiveDatasetLoaded,
  onOpenGallery,
  partyMode,
  sessionId = null,
  playbackMinute,
  playbackMode = false,
  clock,
  clockBusy,
  onToggleClock,
  onClockChange,
  onSessionOpened,
  largeIcons = false,
  autoLaunch = true,
  pauseOnTender = false,
  matchSettings = null,
  onMatchSettingsChange,
  volume = 0.7,
  onVolumeChange,
  onToast,
}) => {
  const [office, setOffice] = useState<OfficeState>(() => buildInitialOfflineOffice(dataset));

  /**
   * Слепок записи, не зависящий от минуты: заказы, решения, лента.
   *
   * Собирается один раз на фильм — иначе каждая перемотка пересобирала бы всё
   * заново.
   */
  const playbackTimeline = useMemo(
    () => (playbackMode ? buildOfficeTimeline(dataset) : null),
    [dataset, playbackMode],
  );

  /**
   * Состояние кабинета на минуту проигрывателя.
   *
   * В живом режиме `null`: там состояние идёт с сервера, и подменять его
   * записью нельзя.
   */
  const playbackOffice: OfficeAtMinute | null = useMemo(() => {
    if (playbackTimeline === null) return null;
    return officeAtMinute(playbackTimeline, playbackMinute ?? 0);
  }, [playbackTimeline, playbackMinute]);

  /**
   * Состояние для показа.
   *
   * В живом режиме — обычное `office` с сервера. В режиме записи — собранное из
   * фильма на минуту проигрывателя. Подменяем только то, что читает отрисовка;
   * действия (`setOffice`) в записи недоступны, потому что партия на паузе.
   */
  const playbackShown: OfficeState | null = useMemo(() => {
    if (playbackOffice === null) return null;
    const view = playbackOffice;

    // Уровни и загрузка берутся из кадров записи: последний кадр, чья минута не
    // больше текущей. Уровень держится до следующего улучшения, поэтому
    // «последний пройденный» и есть верный.
    const frames = dataset.traceFrames ?? [];
    let frame = null as (typeof frames)[number] | null;
    for (const candidate of frames) {
      if (candidate.at <= view.minute) frame = candidate;
      else break;
    }
    const levelsNow = frame?.levels;
    // Загрузка участка — доля занятых станков. В кадре у станка есть `busy`, а
    // не `load`: считать из него и есть единственный доступный способ.
    const busyByArea = new Map<string, { busy: number; total: number }>();
    for (const machine of frame?.machines ?? []) {
      const areaId = machine.id.replace(/-\d+$/, '');
      const entry = busyByArea.get(areaId) ?? { busy: 0, total: 0 };
      entry.total += 1;
      if (machine.busy) entry.busy += 1;
      busyByArea.set(areaId, entry);
    }
    const loadByArea = new Map<string, number>();
    for (const [areaId, entry] of busyByArea) {
      loadByArea.set(areaId, entry.total === 0 ? 0 : entry.busy / entry.total);
    }
    return {
      ...office,
      shift: view.shift,
      minute: view.minute,
      // Предложения витрины в записи не записаны: они синтетические из
      // каталога (десять выдуманных `offer-1…offer-10`). Показывать их рядом с
      // настоящими заказами значило бы смешать запись с вымыслом.
      offers: [],
      purchases: [],
      // Горизонт из записи: кабинет писал «12» на записи в 62 смены.
      horizonShifts: playbackTimeline?.horizonShifts ?? office.horizonShifts,
      money: {
        // `null` в ленте означает «финансов не записывали». Показываем прочерк
        // отдельно, а здесь оставляем ноль, чтобы арифметика не падала.
        balance: view.money.balance ?? 0,
        income: view.money.income,
        expense: view.money.expense,
      },
      journal: view.journal.map((line) => ({
        at: line.at,
        shift: Math.floor(line.at / (playbackTimeline?.shiftMinutes ?? 720)),
        type: line.kind,
        summary: line.summary,
        action: line.summary,
        consequence:
          line.amount === null ? undefined : `${line.amount >= 0 ? '+' : ''}${line.amount} ₽`,
      })),
      // Участки в записи: уровень из кадров записи, загрузка из кадров. Раньше
      // кабинет показывал «Ур.1» и 0% на любой минуте — синтетика из каталога.
      areas: office.areas.map((area) => ({
        ...area,
        level: levelsNow?.areas[area.areaId] ?? area.level,
        load: loadByArea.get(area.areaId) ?? area.load,
        coverage: loadByArea.has(area.areaId) ? 1 : area.coverage,
      })),
      officeLevel: levelsNow?.office ?? office.officeLevel,
      // Заказы записи в форме кабинета: показываем взятые и невзятые, с
      // состоянием и сроком.
      orders: view.orders.map((order) => ({
        id: order.id,
        phase: order.launched ? 'launched' : order.taken ? 'taken' : 'taken',
        phaseLabel: order.launched ? 'в цехе' : order.taken ? 'в работе' : 'не взят',
        term: 'mid',
        termLabel: order.due === null ? '—' : `${order.due} мин`,
        risky: false,
        payment: 0,
        due: order.due,
        paid: 0,
        result: 0,
        material: 0,
        launchBlocked: null,
        lines: order.typeIds.map((typeId) => ({ typeId, pieces: order.pieces })),
        batchIds: [],
      })),
    };
  }, [office, playbackOffice, playbackTimeline]);

  /**
   * Действующее состояние для отрисовки: запись, если она открыта, иначе живое.
   *
   * Отдельной переменной, а не тернарником в каждом месте: отрисовка читает
   * `shown`, и одно место решает, откуда берутся данные.
   */
  const shown: OfficeState = playbackShown ?? office;
  const [scenarios, setScenarios] = useState<ScenarioSummary[]>([]);
  const [liveSessionId, setLiveSessionId] = useState<string | null>(null);
  const [matchSummary, setMatchSummary] = useState<MatchSummary | null>(null);
  const [rivalId, setRivalId] = useState<string | null>(null);
  const seenLotsRef = useRef<Set<string>>(new Set());
  const myBidsRef = useRef<Set<string>>(new Set());
  const matchPrimedRef = useRef(false);
  // Сессия, для которой цех уже получил первый снимок: повторные синхронизации
  // обновляют только данные, не возвращая прокрутку цеха назад.
  const traceSyncedRef = useRef<string | null>(null);
  // Поколение синхронизации цеха. Ответ, ушедший до покупки, не имеет права
  // перезаписать снимок, снятый уже после неё: иначе станок исчезает.
  const syncGenRef = useRef(0);
  // Уже показанные станки. Неудачный срез не подменяет их пустым каталогом.
  const knownShopResourcesRef = useRef<Resource[]>(dataset.resources);
  const syncLiveRef = useRef<(sessionId: string, minute?: number) => Promise<void>>(
    async () => {},
  );
  /**
   * Часы в ref для секундного тикера.
   *
   * Эффект тикера не должен перезапускаться на каждое обновление часов: это
   * рвало бы WebSocket и обнуляло счётчики минут каждую секунду. Часы читаем
   * из ref — так эффект зависит только от сессии и режима.
   */
  const clockRef = useRef<ClockState | null>(clock);
  clockRef.current = clock;
  /**
   * Смена темпа. Отдельный флаг занятости: темп меняется на живой партии, и
   * блокировать заодно кнопку паузы значило бы мешать остановить время именно
   * тогда, когда оно понеслось слишком быстро.
   */
  const [paceBusy, setPaceBusy] = useState(false);
  const [paceNotice, setPaceNotice] = useState<string | null>(null);
  const [marketMode, setMarketMode] = useState<boolean>(true);
  const [selectedOfferId, setSelectedOfferId] = useState<string | null>(null);
  const [selectedTermByOffer, setSelectedTermByOffer] = useState<
    Record<string, 'short' | 'mid' | 'long'>
  >({});
  const [apiBusy, setApiBusy] = useState(false);
  const [apiStatusMsg, setApiStatusMsg] = useState<string | null>(null);
  const [openApiInfo, setOpenApiInfo] = useState<{
    version: string;
    pathCount: number;
    paths: string[];
  } | null>(null);
  const [showIntegrationPanel, setShowIntegrationPanel] = useState(false);
  const [decisionMadeThisShift, setDecisionMadeThisShift] = useState(false);
  const seenJournal = useRef<Set<string>>(new Set());
  const seenWaiting = useRef<Set<string>>(new Set());
  const primed = useRef(false);

  const pushToast = (kind: ToastKind, title: string, detail: string, lines?: GameToastItem['lines']) => {
    onToast?.({ kind, title, detail, lines });
    if (kind === 'accept') sounds.accept();
    else if (kind === 'launch') sounds.stamp();
    else if (kind === 'ready') sounds.ready();
    else if (kind === 'payment') sounds.coin();
    else sounds.refuse();
  };

  // Готовность и оплата приходят не от кнопки, а от часов. Первый снимок
  // только запоминаем, иначе тосты всплывут на всю историю сразу.
  useEffect(() => {
    const journalKeys = shown.journal.map((row) => `${row.at}|${row.action ?? ''}|${row.consequence ?? row.summary ?? ''}`);
    const waitingIds = (office.warehouse.orders ?? [])
      .filter((row): row is Exclude<typeof row, string> => typeof row !== 'string' && row.waiting > 0)
      .map((row) => row.orderId);
    if (!primed.current) {
      for (const key of journalKeys) seenJournal.current.add(key);
      for (const id of waitingIds) seenWaiting.current.add(id);
      primed.current = true;
      return;
    }
    for (const row of shown.journal) {
      const key = `${row.at}|${row.action ?? ''}|${row.consequence ?? row.summary ?? ''}`;
      if (seenJournal.current.has(key)) continue;
      seenJournal.current.add(key);
      const text = row.consequence ?? row.summary ?? '';
      if (row.action === 'money' && text.includes('зачисление')) {
        pushToast('payment', 'Пришли деньги', text);
      }
    }
    for (const row of office.warehouse.orders ?? []) {
      if (typeof row === 'string' || row.waiting <= 0) continue;
      if (seenWaiting.current.has(row.orderId)) continue;
      seenWaiting.current.add(row.orderId);
      const order = shown.orders.find((item) => item.id === row.orderId);
      pushToast(
        'ready',
        'Ждёт покупателя',
        `${row.orderId}: ${row.pieces} шт, оплата ${formatRubles(row.payment ?? 0)}`,
        order?.lines,
      );
    }
  }, [shown.journal, office.warehouse, shown.orders]);

  // Названия типов деталей — для диорамы кабинета: она подписывает состав заказа
  // человеческими именами, а не идентификаторами `Т-Ф-Сл-К`.
  const partTypeNames = useMemo(
    () => new Map(dataset.partTypes.map((pt) => [pt.id, pt.name])),
    [dataset.partTypes]
  );

  const partRoutes = useMemo(() => {
    const map = new Map<string, string[]>();
    for (const [id, info] of Object.entries(MARKET_TYPE_FALLBACK)) {
      map.set(id, info.route);
    }
    for (const pt of dataset.partTypes) {
      map.set(
        pt.id,
        pt.route.map((step) => step.areaId).filter((areaId) => areaId !== 'area-fg'),
      );
    }
    return map;
  }, [dataset.partTypes]);

  const areaNameById = useMemo(
    () => new Map(dataset.areas.map((a) => [a.areaId, a.areaName])),
    [dataset.areas]
  );

  const partTypeInfo = useMemo(() => {
    const map = new Map<string, { name: string; route: string[]; hasFurnace: boolean; hasControl: boolean }>();
    for (const [id, info] of Object.entries(MARKET_TYPE_FALLBACK)) {
      map.set(id, {
        name: info.name,
        route: info.route,
        hasFurnace: info.route.includes('Термообработка'),
        hasControl:
          info.route.includes('Окончательный контроль') || info.route.includes('Испытательная'),
      });
    }
    for (const pt of dataset.partTypes) {
      const routeNames = pt.route.map((step) => areaNameById.get(step.areaId) ?? step.areaId);
      map.set(pt.id, {
        name: pt.name,
        route: routeNames,
        hasFurnace: pt.route.some((s) => s.areaId === 'area-heat' || s.machineClass === 'charge'),
        hasControl: pt.route.some((s) => s.areaId === 'area-final' || s.areaId === 'area-test'),
      });
    }
    return map;
  }, [dataset.partTypes, areaNameById]);

  // Live API (Variant A: relative /v1) handlers
  const handleInspectOpenApi = async () => {
    setApiBusy(true);
    setApiStatusMsg(null);
    try {
      const schema = await simApi.getOpenApiSchema();
      const paths = Object.keys(schema.paths ?? {});
      setOpenApiInfo({
        version: schema.info?.version ?? schema.openapi ?? 'v1',
        pathCount: paths.length,
        paths,
      });
      setApiStatusMsg(`Подключено к /v1/openapi.json (${paths.length} путей).`);
    } catch (err) {
      setApiStatusMsg(
        err instanceof Error
          ? `Сервер /v1 недоступен в локальном превью (${err.message}). Работает автономный кабинет директора.`
          : 'Сервер /v1 недоступен. Работает автономный кабинет директора.'
      );
    } finally {
      setApiBusy(false);
    }
  };

  const handleConnectLiveSession = async (useMarket: boolean = marketMode) => {
    setApiBusy(true);
    setApiStatusMsg(null);
    try {
      const created = await simApi.createSession({
        seed: 42,
        level: 'clean',
        overlay: 'incoming',
        endless: true,
        market: useMarket,
        progressionMode: false,
      });
      const liveOffice = await simApi.getOffice(created.id);
      setLiveSessionId(created.id);
      onSessionOpened(created.id);
      setSelectedOfferId(null);
      setOffice({
        ...liveOffice,
        minute: liveOffice.minute ?? created.currentShift * 720,
        horizonShifts: created.horizonShifts,
      });
      setApiStatusMsg(
        `Живая сессия ${created.id} создана (${useMarket ? 'Рынок заказов' : 'Классика'}) через /v1/sessions.`
      );
    } catch (err) {
      setApiStatusMsg(
        err instanceof Error
          ? `Не удалось создать сессию на /v1: ${err.message}`
          : 'Не удалось создать сессию на /v1.'
      );
    } finally {
      setApiBusy(false);
    }
  };

  // Автоподключение к живому «Рынку заказов» при открытии кабинета на одном порту с /v1.
  // Если экран уже держит партию, новую не создаём: иначе обновление кода
  // подменяло бы прожитую сессию пустой.
  useEffect(() => {
    if (sessionId) {
      setLiveSessionId(sessionId);
      return;
    }
    let cancelled = false;
    (async () => {
      try {
        const created = await simApi.createSession({
          seed: 42,
          level: 'clean',
          overlay: 'incoming',
          endless: true,
          market: true,
          // Прогрессия выключена: автоподключение создаёт партию с настройками
          // по умолчанию, а умолчание теперь без неё. Включение — только через
          // настройки, где флаг виден и понятен.
          progressionMode: false,
        });
        const liveOffice = await simApi.getOffice(created.id);
        if (cancelled) return;
        setLiveSessionId(created.id);
        // Идентификатор отдаём сразу: по нему экран начинает опрашивать часы,
        // а без опроса не появится ни режим партии, ни свежий след цеха.
        onSessionOpened(created.id);
        setSelectedOfferId(null);
        setOffice({
          ...liveOffice,
          minute: liveOffice.minute ?? created.currentShift * 720,
          horizonShifts: created.horizonShifts,
        });
        // Часы читаем и сразу пускаем: время должно идти само, а не ждать
        // нажатия. Паузу руководитель ставит, когда хочет подумать.
        // Состояние часов живёт на экране, а не в кабинете: индикатор режима
        // показывает подтверждённое время, и второй хозяин у этих часов дал бы
        // расхождение между подписью и минутой.
        const started = await simApi.startClock(created.id);
        if (!cancelled) {
          onClockChange(started);
        }
      } catch {
        // Если /v1 недоступен (например, автономный превью-режим) — тихо работаем локально.
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [sessionId]);

  // Живой поток изменений партии.
  //
  // Без подписки кабинет читал состояние один раз при открытии: цех работал,
  // детали поступали на склад, а цифры на экране оставались от первой минуты.
  // Сервер уже отдаёт события (`shift-started`, `shift-completed`,
  // `metrics-updated`) через `GET /v1/sessions/:id/stream`, клиент умел
  // подключаться, но кабинет этот метод не вызывал — поток был мёртвым кодом.
  //
  // На каждое событие перезапрашиваем кабинет целиком: событие несёт сводку
  // смены, а кабинету нужны ещё деньги, склад и очередь лотов. Пересобирать их
  // из события значило бы завести второе правило расчёта.
  useEffect(() => {
    if (liveSessionId === null) {
      return;
    }
    let cancelled = false;
    let timer: ReturnType<typeof setTimeout> | null = null;

    const refresh = () => {
      // События идут пачкой за один шаг смены: три подряд. Собираем их в один
      // запрос, иначе на каждый шаг уходит три одинаковых.
      if (timer !== null) {
        return;
      }
      timer = setTimeout(() => {
        timer = null;
        void (async () => {
          try {
            const next = await simApi.getOffice(liveSessionId);
            if (!cancelled) {
              setOffice((prev) => ({ ...next, horizonShifts: prev.horizonShifts }));
            }
          } catch {
            // Поток мог обогнать готовность сессии: следующее событие исправит.
          }
        })();
      }, 120);
    };

    const disconnect = simApi.connectEventStream(liveSessionId, 0, refresh, (connected) => {
      if (!connected && !cancelled) {
        setApiStatusMsg('Живой поток отключился — данные могут отставать.');
      }
    });

    // Минуту показываем по часам сервера, но сами часы не опрашиваем: это
    // делает экран, чтобы у времени был один хозяин и один индикатор.
    //
    // Вместе с минутой перезапрашиваем и кабинет: события приходят только на
    // границе смены, а внутри смены меняются склад, деньги и загрузка участков.
    // Без этого экран показывал минуту, которая растёт, и цифры, которые стоят.
    let lastMinute = -1;
    let syncedShift = -1;
    // живой срез цеха обновляем не чаще одного раза в 3 секунды: минуты идут
    // быстрее, чем успевает прийти ответ API, а лишние запросы не нужны.
    const LIVE_TRACE_REFRESH_MS = 3000;
    let lastTraceSyncAt = 0;
    let traceInFlight = false;
    const ticker = setInterval(() => {
      void (async () => {
        try {
          // Часы приходят пропсом: экран — единственный, кто их спрашивает.
          // Читаем из ref, иначе эффект перезапускался бы каждую секунду.
          const next = clockRef.current;
          if (next === null) {
            return;
          }
          // Условие — «время идёт», а не режим: пока часы идут, цех должен
          // получать свежий след. Проверять здесь режим нельзя ещё и потому,
          // что сессию открывает сам кабинет: до первого снимка экран ещё не
          // знает о партии и не может считать себя в режиме `party`.
          // Минута сменилась — перечитываем кабинет. Условие на `running`
          // здесь нельзя: на паузе тоже меняется картина (свежая партия легла
          // на склад, заказчик забрал предыдущую), и экран замирал на старом
          // снимке до следующего пуска часов. Достаточно того, что минута
          // другая: без неё запрос не нужен, с ней — всегда полезен.
          if (next.minute !== lastMinute) {
            lastMinute = next.minute;
            const fresh = await simApi.getOffice(liveSessionId);
            if (!cancelled) {
              setOffice((prev) => ({ ...fresh, horizonShifts: prev.horizonShifts }));
            }
            // Цех кормим живой партией, чтобы он не оставался на записи эталона:
            // иначе в цеху движение от прокрутки TRACE-EXAMPLE, а в кабинете —
            // от часов, и два экрана живут в разных временах.
            //
            // Данные цеха берутся не только на границе смены: склад, участки и
            // партии меняются внутри смены, а смена — это 720 минут, то есть
            // около часа реального времени. Обновляя срез только при смене
            // смены, цех замирал на снимке, снятом в её начале, и показывал
            // пустой цех при живых деталях. Поэтому переснимаем срез с шагом
            // в минуту игрового времени, но не чаще, чем раз в LIVE_TRACE_REFRESH_MS.
            const shiftChanged = next.currentShift !== syncedShift;
            const staleByTime = Date.now() - lastTraceSyncAt >= LIVE_TRACE_REFRESH_MS;
            // Пока предыдущий след ещё едет, новый не стартуем. След партии
            // тяжелее паузы между тиками: второй запрос обнулял поколение
            // первого, и ответ выбрасывался. Цех оставался пустым.
            if ((shiftChanged || staleByTime) && !traceInFlight) {
              syncedShift = next.currentShift;
              lastTraceSyncAt = Date.now();
              traceInFlight = true;
              try {
                // Минуту берём из часов, а не из замыкания эффекта: эффект живёт
                // всю сессию, и минута открытия партии отсекала купленный станок.
                await syncLiveRef.current(liveSessionId, next.minute);
              } finally {
                traceInFlight = false;
              }
            }
          }
        } catch {
          // Сеть моргнула: следующая секунда догонит.
        }
      })();
    }, 1000);

    return () => {
      cancelled = true;
      if (timer !== null) {
        clearTimeout(timer);
      }
      clearInterval(ticker);
      disconnect();
    };
  }, [liveSessionId, partyMode, syncLiveRef]);

  const syncLiveTraceToShop = async (sessionId: string, minute?: number) => {
    const at = minute ?? clockRef.current?.minute ?? shown.minute;
    const gen = ++syncGenRef.current;
    try {
      const [catalog, trace] = await Promise.all([
        simApi.getCatalog(sessionId),
        simApi.getTrace(sessionId),
      ]);
      // Пустой ответ или ошибка среза не стирают купленные станки. Раньше
      // сбой подменялся `{ resources: [] }`, и на участке оставался только
      // каталог стенда.
      let shopResources: Resource[] | null = null;
      try {
        const shop = await simApi.getGameShop(sessionId, at);
        shopResources = shop.resources;
      } catch {
        shopResources = null;
      }
      if (gen !== syncGenRef.current) {
        return;
      }
      const resources = [...catalog.resources];
      const seen = new Set(resources.map((resource) => resource.id));
      const extras = [...(shopResources ?? []), ...knownShopResourcesRef.current];
      for (const resource of extras) {
        if (!seen.has(resource.id)) {
          seen.add(resource.id);
          resources.push(resource);
        }
      }
      knownShopResourcesRef.current = resources;
      // Первым снимок садимся на текущую минуту: у живой сессии кадров мало,
      // и цех на дефолтной 360 выглядел пустым при живых партиях.
      // Дальше минуту ведёт серверный таймер, и повторная синхронизация
      // обновляет только данные — иначе каждый запрос возвращал бы цех на
      // минуту кабинета и прокрутка назад была бы невозможна.
      const firstSync = traceSyncedRef.current !== sessionId;
      traceSyncedRef.current = sessionId;
      onLiveDatasetLoaded({
        sourceKind: 'live-api',
        label: `Живая сессия ${sessionId}`,
        liveSessionId: sessionId,
        areas: catalog.areas,
        resources,
        machineTypes: catalog.machineTypes,
        partTypes: catalog.partTypes,
        prices: dataset.prices,
        orders: [],
        commands: [],
        events: trace.events,
        traceFrames: trace.frames ?? [],
        hasValidTraceFrames: Array.isArray(trace.frames) && trace.frames.length > 0,
        shiftMinutes: trace.meta?.shiftMinutes ?? 720,
        horizonShifts: trace.meta?.horizonShifts ?? 12,
        // Текущая минута живой сессии: разбор открывается на ней, а не на
        // выдуманной 360, иначе цех пуст при живых партиях. При повторной
        // синхронизации минуту не навязываем — её уже ведёт серверный таймер.
        startMinute: firstSync ? at : undefined,
        // Финансовая лента приходит в том же ответе следа. Без неё страница
        // «Финансы» в живой партии писала «данных нет», хотя они есть.
        finance: trace.finance,
      });
    } catch {
      // Fall back to current dataset if live trace fetch fails
    }
  };
  syncLiveRef.current = syncLiveTraceToShop;

  const autoLaunchRef = useRef(autoLaunch);
  autoLaunchRef.current = autoLaunch;
  const apiBusyRef = useRef(apiBusy);
  apiBusyRef.current = apiBusy;

  // Заказы, которым при подписании не хватило материала, догоняем сами.
  // Сервер снимает отказ, когда денег хватает: тогда заказ снова «открыт»,
  // и его можно запустить без кнопки. Дешёвые идут первыми.
  const activeSessionId = liveSessionId ?? sessionId;
  useEffect(() => {
    if (!activeSessionId || !partyMode || playbackMode || !autoLaunch) return;
    const session = activeSessionId;
    let stop = false;
    let busy = false;
    const catchUp = async () => {
      if (stop || busy || !autoLaunchRef.current || apiBusyRef.current) return;
      busy = true;
      try {
        let nextOffice = await simApi.getOffice(session);
        let launched = false;
        const skipped = new Set<string>();
        let guard = nextOffice.orders.length + 1;
        while (guard-- > 0) {
          if (stop || !autoLaunchRef.current) break;
          const next = takenOrdersReadyToLaunch(nextOffice.orders).find((order) => !skipped.has(order.id));
          if (next === undefined) break;
          const at = Math.floor(clockRef.current?.minute ?? nextOffice.minute);
          try {
            nextOffice = await simApi.postOfficeDecision(session, {
              type: 'launch',
              orderId: next.id,
              at,
            });
            launched = true;
            pushToast('launch', 'Запущен в цех', `${next.id}: материал ${formatRubles(next.material)}`, next.lines);
          } catch (err) {
            const message = err instanceof Error ? err.message : 'Ошибка запуска';
            if (message.includes('уже запущена')) {
              skipped.add(next.id);
              continue;
            }
            break;
          }
        }
        if (!launched || stop) return;
        setOffice((prev) => ({ ...nextOffice, horizonShifts: prev.horizonShifts }));
        await syncLiveRef.current(session, Math.floor(clockRef.current?.minute ?? nextOffice.minute));
      } catch {
        // Следующий заход повторит: деньги могли появиться между запросами.
      } finally {
        busy = false;
      }
    };
    void catchUp();
    const timer = window.setInterval(() => void catchUp(), 5000);
    return () => {
      stop = true;
      window.clearInterval(timer);
    };
  }, [activeSessionId, partyMode, playbackMode, autoLaunch]);

  // Director Decision Handlers (Live /v1 when connected, otherwise deterministic local simulation)
  const handleTakeOffer = async (offer: OfficeOffer, termKind?: 'short' | 'mid' | 'long') => {
    const isMarketLot = offer.term !== undefined;
    const effectiveTermKind = isMarketLot ? offer.term! : (termKind ?? offer.terms[0]?.kind ?? 'mid');
    const term = offer.terms.find((t) => t.kind === effectiveTermKind) ?? offer.terms[0];
    if (!term) return;

    if (liveSessionId && office.match) {
      const term = termKind ?? offer.terms[1]?.kind ?? 'mid';
      setApiBusy(true);
      try {
        const nextOffice = await simApi.postOfficeDecision(liveSessionId, {
          type: 'bid',
          offerId: offer.id,
          term,
          at: shown.minute,
        });
        setOffice((prev) => ({ ...nextOffice, horizonShifts: prev.horizonShifts }));
        pushToast('accept', 'Заявка подана', `${offer.id}: ${term}`, offer.lines);
      } catch (err) {
        pushToast('refuse', 'Заявка не принята', err instanceof Error ? err.message : 'Ошибка заявки', offer.lines);
      } finally {
        setApiBusy(false);
      }
      return;
    }

    if (liveSessionId) {
      setApiBusy(true);
      try {
        let nextOffice = await simApi.postOfficeDecision(liveSessionId, {
          type: 'take',
          offerId: offer.id,
          ...(isMarketLot ? {} : { term: effectiveTermKind }),
          at: shown.minute,
        });
        pushToast('accept', 'Заказ принят', `${offer.id}: ${formatRubles(term.payment)}`, offer.lines);
        if (autoLaunch) {
          const taken = nextOffice.orders.find((order) => order.id === offer.id && order.phase === 'taken');
          if (taken) {
            try {
              nextOffice = await simApi.postOfficeDecision(liveSessionId, {
                type: 'launch',
                orderId: taken.id,
                at: nextOffice.minute,
              });
              await syncLiveTraceToShop(liveSessionId);
              pushToast('launch', 'Запущен в цех', `${taken.id}: материал ${formatRubles(taken.material)}`, taken.lines);
            } catch (err) {
              const message = err instanceof Error ? err.message : 'Ошибка запуска';
              pushToast('refuse', 'Не вышло', message, taken.lines);
              nextOffice = {
                ...nextOffice,
                orders: nextOffice.orders.map((order) =>
                  order.id === taken.id ? { ...order, launchBlocked: message } : order,
                ),
              };
            }
          }
        }
        setOffice({ ...nextOffice, horizonShifts: shown.horizonShifts });
        setSelectedOfferId((prev) => (prev === offer.id ? null : prev));
        setDecisionMadeThisShift(true);
      } catch (err) {
        const message = err instanceof Error ? err.message : 'Ошибка принятия заказа';
        setApiStatusMsg(message);
        pushToast('refuse', 'Не вышло', message, offer.lines);
      } finally {
        setApiBusy(false);
      }
      return;
    }

    const dueMinute = shown.minute + term.shifts * 720;
    const newOrder: OfficeOrder = {
      id: offer.id,
      phase: 'taken',
      phaseLabel: 'готова к запуску',
      term: term.kind,
      termLabel: term.label,
      risky: term.risky,
      payment: term.payment,
      due: dueMinute,
      paid: 0,
      result: 0,
      material: offer.material,
      launchBlocked:
        shown.money.balance < offer.material
          ? `Запуск отклонён: материал стоит ${offer.material}, на счёте ${shown.money.balance}.`
          : null,
      lines: offer.lines,
    };

    setOffice((prev) => ({
      ...prev,
      offers: prev.offers.filter((o) => o.id !== offer.id),
      orders: [newOrder, ...prev.orders],
      journal: [
        {
          at: prev.minute,
          shift: prev.shift,
          type: 'take',
          summary: `Принят ${offer.id} (${term.label}, срок мин. ${dueMinute}, выручка ${formatRubles(term.payment)})`,
        },
        ...prev.journal,
      ],
    }));
    setSelectedOfferId((prev) => (prev === offer.id ? null : prev));
    setDecisionMadeThisShift(true);
    pushToast('accept', 'Заказ принят', `${offer.id}: ${formatRubles(term.payment)}`, offer.lines);
    if (autoLaunch && shown.money.balance >= offer.material) {
      await handleLaunchOrder(newOrder);
    }
  };

  const handleRejectOffer = async (offer: OfficeOffer) => {
    if (liveSessionId) {
      setApiBusy(true);
      try {
        const nextOffice = await simApi.postOfficeDecision(liveSessionId, {
          type: 'reject',
          offerId: offer.id,
          at: shown.minute,
        });
        setOffice({ ...nextOffice, horizonShifts: shown.horizonShifts });
        setSelectedOfferId((prev) => (prev === offer.id ? null : prev));
      } catch (err) {
        setApiStatusMsg(err instanceof Error ? err.message : 'Ошибка отклонения');
      } finally {
        setApiBusy(false);
      }
      return;
    }

    setOffice((prev) => ({
      ...prev,
      offers: prev.offers.filter((o) => o.id !== offer.id),
      journal: [
        {
          at: prev.minute,
          shift: prev.shift,
          type: 'reject',
          summary: `Отклонён входящий заказ ${offer.id}`,
        },
        ...prev.journal,
      ],
    }));
    setSelectedOfferId((prev) => (prev === offer.id ? null : prev));
  };

  const handleLaunchOrder = async (order: OfficeOrder) => {
    if (liveSessionId) {
      setApiBusy(true);
      try {
        const nextOffice = await simApi.postOfficeDecision(liveSessionId, {
          type: 'launch',
          orderId: order.id,
          at: shown.minute,
        });
        setOffice({ ...nextOffice, horizonShifts: shown.horizonShifts });
        await syncLiveTraceToShop(liveSessionId);
        setDecisionMadeThisShift(true);
        pushToast('launch', 'Запущен в цех', `${order.id}: материал ${formatRubles(order.material)}`, order.lines);
      } catch (err) {
        const message = err instanceof Error ? err.message : 'Ошибка запуска';
        setApiStatusMsg(message);
        pushToast('refuse', 'Не вышло', message, order.lines);
        setOffice((prev) => ({
          ...prev,
          orders: prev.orders.map((o) => (o.id === order.id ? { ...o, launchBlocked: message } : o)),
        }));
      } finally {
        setApiBusy(false);
      }
      return;
    }

    if (shown.money.balance < order.material) {
      const message = `Запуск отклонён: материал стоит ${order.material}, на счёте ${shown.money.balance}.`;
      setApiStatusMsg(message);
      pushToast('refuse', 'Не вышло', message, order.lines);
      setOffice((prev) => ({
        ...prev,
        orders: prev.orders.map((o) => (o.id === order.id ? { ...o, launchBlocked: message } : o)),
      }));
      return;
    }

    setOffice((prev) => {
      const nextBalance = prev.money.balance - order.material;
      const nextExpense = prev.money.expense + order.material;
      const nextOrders = prev.orders.map((o) =>
        o.id === order.id
          ? { ...o, phase: 'launched' as const, phaseLabel: 'в производстве', launchBlocked: null }
          : o.phase === 'taken'
            ? {
                ...o,
                launchBlocked:
                  nextBalance < o.material
                    ? `Запуск отклонён: материал стоит ${o.material}, на счёте ${nextBalance}.`
                    : null,
              }
            : o
      );

      // Update numeric area load based on launched pieces (no shopfloor queues exposed!)
      const addedLoadByArea = new Map<string, number>();
      for (const line of order.lines ?? []) {
        const pt = dataset.partTypes.find((t) => t.id === line.typeId);
        if (!pt) continue;
        for (const step of pt.route) {
          if (step.machineClass === null) continue;
          addedLoadByArea.set(
            step.areaId,
            (addedLoadByArea.get(step.areaId) ?? 0) + line.pieces * (step.baseMinutes >= 1440 ? 22 : 11)
          );
        }
      }

      const nextAreas = prev.areas.map((a) => ({
        ...a,
        loadPct: Math.min(
          100,
          (a.loadPct ?? Math.round((a.load ?? 0) * 100)) +
            Math.round((addedLoadByArea.get(a.areaId) ?? 0) / Math.max(1, a.machinesCount ?? 1))
        ),
      }));

      return {
        ...prev,
        money: { ...prev.money, balance: nextBalance, expense: nextExpense },
        orders: nextOrders,
        areas: nextAreas,
        outcome: prev.outcome ? { ...prev.outcome, balance: nextBalance } : null,
        journal: [
          {
            at: prev.minute,
            shift: prev.shift,
            type: 'launch',
            summary: `Запущен в цех ${order.id} (сырьё −${formatRubles(order.material)})`,
          },
          ...prev.journal,
        ],
      };
    });
    setDecisionMadeThisShift(true);
    pushToast('launch', 'Запущен в цех', `${order.id}: материал ${formatRubles(order.material)}`, order.lines);
  };

  const handlePurchaseMachine = async (item: OfficePurchaseItem) => {
    const label = item.name ?? item.typeName ?? item.typeId;
    if (liveSessionId) {
      setApiBusy(true);
      try {
        const nextOffice = await simApi.postOfficeDecision(liveSessionId, {
          type: 'buy',
          areaId: item.areaId,
          typeId: item.typeId,
          at: shown.minute,
        });
        setOffice({ ...nextOffice, horizonShifts: shown.horizonShifts });
        setDecisionMadeThisShift(true);
        await syncLiveTraceToShop(liveSessionId, nextOffice.minute);
      } catch (err) {
        setApiStatusMsg(err instanceof Error ? err.message : 'Ошибка покупки оборудования');
      } finally {
        setApiBusy(false);
      }
      return;
    }

    if (shown.money.balance < item.price) {
      setApiStatusMsg(
        `Недостаточно средств для покупки «${label}»: требуется ${formatRubles(item.price)}.`
      );
      return;
    }

    setOffice((prev) => {
      const nextBalance = prev.money.balance - item.price;
      return {
        ...prev,
        money: {
          ...prev.money,
          balance: nextBalance,
          expense: prev.money.expense + item.price,
        },
        purchases: prev.purchases.map((p) =>
          p.typeId === item.typeId ? { ...p, owned: (p.owned ?? 0) + 1 } : p
        ),
        areas: prev.areas.map((a) =>
          a.areaId === item.areaId
            ? {
                ...a,
                machinesCount: (a.machinesCount ?? 1) + 1,
                loadPct: Math.round((a.loadPct ?? Math.round((a.load ?? 0) * 100)) * 0.72),
              }
            : a
        ),
        outcome: prev.outcome ? { ...prev.outcome, balance: nextBalance } : null,
        journal: [
          {
            at: prev.minute,
            shift: prev.shift,
            type: 'purchase',
            summary: `Куплено оборудование «${label}» (−${formatRubles(item.price)})`,
          },
          ...prev.journal,
        ],
      };
    });
    setDecisionMadeThisShift(true);
  };

  const handleUpgradeArea = async (areaId: string) => {
    if (!liveSessionId) {
      setApiStatusMsg('Улучшение участка доступно в живой партии.');
      return;
    }
    setApiBusy(true);
    try {
      const nextOffice = await simApi.postOfficeDecision(liveSessionId, {
        type: 'upgrade-area',
        areaId,
        at: shown.minute,
      });
      setOffice({ ...nextOffice, horizonShifts: shown.horizonShifts });
      const raised = nextOffice.areas.find((area) => area.areaId === areaId)?.level;
      if (raised !== undefined && raised >= 1 && raised <= 5) {
        onChangeAreaTier?.(areaId, raised as MachineTier);
      }
      setDecisionMadeThisShift(true);
    } catch (err) {
      setApiStatusMsg(err instanceof Error ? err.message : 'Участок не улучшен');
    } finally {
      setApiBusy(false);
    }
  };

  const handleUpgradeOffice = async () => {
    if (!liveSessionId) {
      setApiStatusMsg('Переход кабинета доступен в живой партии.');
      return;
    }
    setApiBusy(true);
    try {
      const nextOffice = await simApi.postOfficeDecision(liveSessionId, {
        type: 'upgrade-office',
        at: shown.minute,
      });
      setOffice({ ...nextOffice, horizonShifts: shown.horizonShifts });
      const nextLevel = nextOffice.officeLevel;
      if (nextLevel !== undefined && nextLevel >= 1 && nextLevel <= 5) {
        onChangeOfficeTier?.(nextLevel as MachineTier);
      }
      setDecisionMadeThisShift(true);
    } catch (err) {
      setApiStatusMsg(err instanceof Error ? err.message : 'Кабинет не перешёл');
    } finally {
      setApiBusy(false);
    }
  };

  /**
   * Пуск и пауза часов партии.
   *
   * Раньше здесь был только шаг на смену: время двигалось нажатием, а внутри
   * смены стояло. Теперь время идёт само (ведёт сервер), а руководитель может
   * его остановить, чтобы подумать, и продолжить с той же минуты. Ручного шага
   * в живой партии нет: два способа двигать время дали бы двух хозяев у одной
   * минуты — часы говорят «400», кнопка «смена 2».
   *
   * Сами часы дёргает экран: у времени и его индикатора должен быть один
   * хозяин, иначе кнопка в кабинете и подпись в шапке расходятся.
   */
  const handleToggleClock = () => {
    if (!liveSessionId) {
      return;
    }
    onToggleClock();
  };

  /**
   * Сменить темп живой партии.
   *
   * Темп применяем по ответу сервера, а не по нажатию: если запрос не дошёл,
   * подсветка не должна показывать ускорение, которого нет. Прожитые минуты
   * сервер сохраняет сам — экран только обновляет часы из ответа.
   */
  const handleSetPace = async (scale: number) => {
    if (!liveSessionId || paceBusy) {
      return;
    }
    setPaceBusy(true);
    setPaceNotice(null);
    try {
      let next = await simApi.setPace(liveSessionId, scale);
      // Нажатие темпа означает «хочу, чтобы время шло быстрее». Если часы стоят
      // — после паузы, после просмотра записи или на старте партии, — одного
      // множителя мало: минута остаётся на месте, и кнопка выглядит сломанной.
      // Поэтому темп сам пускает время. Остановить его по-прежнему можно
      // паузой: она рядом и остаётся единственным способом встать.
      if (!next.running) {
        next = await simApi.startClock(liveSessionId);
        // Пуск не должен терять только что выбранный темп, поэтому проверяем,
        // что сервер его сохранил, и при расхождении ставим заново.
        if (next.timeScale !== scale) {
          next = await simApi.setPace(liveSessionId, scale);
        }
      }
      // Экран ведёт минуту из часов партии: `onClockChange` обновляет их, а
      // тикер в App.tsx подхватит новую минуту следующим опросом.
      onClockChange(next);
    } catch (err) {
      setPaceNotice(err instanceof Error ? err.message : 'Темп не сменился');
    } finally {
      setPaceBusy(false);
    }
  };

  /**
   * Шаг на смену для автономного режима, где сервера нет.
   *
   * Оставлен только для него: в живой партии время двигают часы, и кнопка шага
   * на экране не показывается.
   */
  const handleAdvanceShift = async () => {
    if (liveSessionId) {
      setApiBusy(true);
      try {
        await simApi.advanceShift(liveSessionId);
        const nextOffice = await simApi.getOffice(liveSessionId);
        // Минуту берём из ответа, а не считаем shift * 720: сервер знает
        // точную минуту, на которую посчитан кабинет. Своя арифметика
        // расходится, когда партия шагнула внутрь смены.
        setOffice({
          ...nextOffice,
          horizonShifts: shown.horizonShifts,
        });
        await syncLiveTraceToShop(liveSessionId);
        setDecisionMadeThisShift(true);
      } catch (err) {
        setApiStatusMsg(err instanceof Error ? err.message : 'Ошибка шага смены');
      } finally {
        setApiBusy(false);
      }
      return;
    }

    const horizon = shown.horizonShifts ?? 12;
    if (shown.shift >= horizon) {
      setApiStatusMsg(`Сессия дошла до последней смены горизонта (${horizon} смен).`);
      return;
    }

    setOffice((prev) => {
      const nextShift = prev.shift + 1;
      const nextMinute = nextShift * 720;
      let addedIncome = 0;
      let onTimeInc = 0;
      let storedInc = 0;

      const nextOrders = prev.orders.map((ord) => {
        if (ord.phase === 'launched' && ord.due !== null && nextMinute >= ord.due - 360) {
          addedIncome += ord.payment;
          onTimeInc += 1;
          storedInc += (ord.lines ?? []).reduce((s, l) => s + l.pieces, 0);
          return {
            ...ord,
            phase: 'done' as const,
            phaseLabel: 'выполнен',
            paid: ord.payment,
            result: ord.payment - ord.material,
          };
        }
        return ord;
      });

      const nextBalance = prev.money.balance + addedIncome;
      const refreshedOrders = nextOrders.map((ord) =>
        ord.phase === 'taken'
          ? {
              ...ord,
              launchBlocked:
                nextBalance < ord.material
                  ? `Запуск отклонён: материал стоит ${ord.material}, на счёте ${nextBalance}.`
                  : null,
            }
          : ord
      );
      const nextStored = Math.min(prev.warehouse.capacity, prev.warehouse.stored + storedInc);

      return {
        ...prev,
        shift: nextShift,
        minute: nextMinute,
        money: {
          ...prev.money,
          balance: nextBalance,
          income: prev.money.income + addedIncome,
        },
        warehouse: {
          ...prev.warehouse,
          stored: nextStored,
          filled: Math.round((nextStored / prev.warehouse.capacity) * 100),
        },
        orders: refreshedOrders,
        areas: prev.areas.map((a) => ({
          ...a,
          loadPct: Math.max(0, (a.loadPct ?? Math.round((a.load ?? 0) * 100)) - 18),
        })),
        outcome: prev.outcome
          ? {
              ...prev.outcome,
              balance: nextBalance,
              onTime: prev.outcome.onTime + onTimeInc,
            }
          : null,
        journal: [
          {
            at: nextMinute,
            shift: nextShift,
            type: 'advance',
            summary: `Смена ${nextShift} завершена (+720 мин)${addedIncome > 0 ? `, поступления +${formatRubles(addedIncome)}` : ''}`,
          },
          ...prev.journal,
        ],
      };
    });
    setDecisionMadeThisShift(true);
  };

  const startFreshMatch = async () => {
    if (!matchSettings) return;
    const created = await simApi.createMatch({
      seed: Math.floor(Math.random() * 1_000_000_000),
      marketRhythm: matchSettings.marketRhythm,
      progressionMode: matchSettings.progressionMode,
      openingBalance: matchSettings.openingBalance,
      horizonShifts: matchSettings.matchHorizonShifts,
    });
    simApi.bindMatch(created.id);
    setLiveSessionId(created.id);
    onSessionOpened(created.id);
    const started = await simApi.startClock(created.id);
    onClockChange(started);
    const next = await simApi.getOffice(created.id);
    setOffice({ ...next, horizonShifts: created.horizonShifts });
    setMatchSummary(await simApi.getMatchSummary(created.id));
    setRivalId(null);
    seenLotsRef.current = new Set();
    myBidsRef.current = new Set();
    matchPrimedRef.current = false;
    onMatchSettingsChange?.(matchSettings);
  };

  useEffect(() => {
    if (!liveSessionId || !simApi.isMatch(liveSessionId)) {
      setMatchSummary(null);
      return;
    }
    let stop = false;
    const pull = async () => {
      try {
        const summary = await simApi.getMatchSummary(liveSessionId);
        if (stop) return;
        setMatchSummary(summary);
        const fresh = await simApi.getOffice(liveSessionId);
        if (stop) return;
        for (const tender of fresh.tenders ?? []) {
          if (tender.myBid) myBidsRef.current.add(tender.lotId);
        }
        if (!matchPrimedRef.current) {
          matchPrimedRef.current = true;
          for (const offer of fresh.offers) seenLotsRef.current.add(offer.id);
          for (const row of summary.results) seenLotsRef.current.add(`result:${row.lotId}:${row.closedAt}`);
        } else {
          for (const row of summary.results) {
            const key = `result:${row.lotId}:${row.closedAt}`;
            if (seenLotsRef.current.has(key)) continue;
            seenLotsRef.current.add(key);
            if (!myBidsRef.current.has(row.lotId)) continue;
            if (row.winner === 'player-1') {
              pushToast('accept', `Выиграли ${row.lotId}`, `срок ${row.promised ?? '—'} смен`, undefined);
            } else {
              pushToast('refuse', `Проиграли ${row.lotId}`, `${row.winnerName ?? 'соперник'}, срок ${row.promised ?? '—'}`, undefined);
            }
          }
          if (pauseOnTender) {
            for (const offer of fresh.offers) {
              if (seenLotsRef.current.has(offer.id)) continue;
              seenLotsRef.current.add(offer.id);
              if (offer.blockedArea === null && summary.clock.running) {
                const paused = await simApi.pauseClock(liveSessionId);
                onClockChange(paused);
              }
            }
          } else {
            for (const offer of fresh.offers) seenLotsRef.current.add(offer.id);
          }
        }
      } catch {
        // Следующий опрос догонит.
      }
    };
    void pull();
    const timer = window.setInterval(() => void pull(), 1000);
    return () => {
      stop = true;
      window.clearInterval(timer);
    };
  }, [liveSessionId, pauseOnTender]);

  const handleRewind = async () => {
    if (office.match) {
      const ok = window.confirm('Откатить матч? Решения ботов после выбранной минуты тоже будут стёрты.');
      if (!ok) return;
    } else if (shown.journal.length === 0) {
      setApiStatusMsg('Переигрывать нечего: решений ещё нет.');
      return;
    }

    if (liveSessionId) {
      setApiBusy(true);
      try {
        const res = await simApi.rewindSession(liveSessionId, 0);
        setOffice({ ...res.office, minute: res.cutoff, horizonShifts: shown.horizonShifts });
        setScenarios(Array.isArray(res.scenarios) ? res.scenarios : []);
        setSelectedOfferId(null);
        setApiStatusMsg(`Откат к мин. ${res.cutoff} выполнен.`);
      } catch (err) {
        setApiStatusMsg(err instanceof Error ? err.message : 'Ошибка отката');
      } finally {
        setApiBusy(false);
      }
      return;
    }

    const sc: ScenarioSummary = {
      id: `sc-${scenarios.length + 1}-${shown.minute}`,
      name: `до отката, смена ${shown.shift + 1}`,
      createdAt: new Date().toISOString(),
      cutoff: shown.minute,
      dropped: shown.journal.length,
      kept: 0,
      orders: shown.orders.length,
      outcome: office.outcome ?? { balance: shown.money.balance, onTime: 0, missed: 0, penalties: 0 },
    };
    setScenarios((prev) => [sc, ...prev].slice(0, 20));
    setOffice(buildInitialOfflineOffice(dataset));
    setSelectedOfferId(null);
    setDecisionMadeThisShift(false);
    setApiStatusMsg(`Сценарий «${sc.name}» сохранён автоматически. Партия сброшена к смене 1.`);
  };

  /** Заказы, которые уже собраны и ждут приезда заказчика: где именно деньги. */
  const waitingRows = (office.warehouse.orders ?? []).filter(
    (row): row is Exclude<typeof row, string> => typeof row !== 'string' && row.waiting > 0
  );
  const waitingTotal = waitingRows.reduce((sum, row) => sum + (row.payment ?? 0), 0);
  const warehouseFillPct =
    office.warehouse.filled <= 1 && office.warehouse.stored > 0
      ? Math.round(office.warehouse.filled * 100)
      : Math.round(office.warehouse.filled);

  const isAnyMarketOffer = shown.offers.some((o) => o.term !== undefined || o.expiresAt !== undefined);

  const allTypeIds = useMemo(
    () => dataset.partTypes.map((pt) => pt.id),
    [dataset.partTypes]
  );

  // Игровой вид кабинета: та же модель, но подача — изометрическая диорама.
  // Возвращаемся рано, чтобы строгий экран не платил за лишнюю разметку.
  if (presentationMode === 'game' && !office.match) {
    return (
      <>
      <GameDirectorDeskPresentation
        office={office}
        officeTier={officeTier}
        onChangeOfficeTier={onChangeOfficeTier}
        scenarios={scenarios}
        partTypeNames={partTypeNames}
        partRoutes={partRoutes}
        allTypeIds={allTypeIds}
        liveSessionId={liveSessionId}
        apiBusy={apiBusy}
        apiStatusMsg={apiStatusMsg}
        openApiInfo={openApiInfo}
        showIntegrationPanel={showIntegrationPanel}
        decisionMadeThisShift={decisionMadeThisShift}
        onToggleIntegrationPanel={() => setShowIntegrationPanel((v) => !v)}
        onInspectOpenApi={handleInspectOpenApi}
        onConnectLiveSession={handleConnectLiveSession}
        onTakeOffer={handleTakeOffer}
        onRejectOffer={handleRejectOffer}
        onLaunchOrder={handleLaunchOrder}
        onPurchaseMachine={handlePurchaseMachine}
        onUpgradeArea={handleUpgradeArea}
        onUpgradeOffice={handleUpgradeOffice}
        onAdvanceShift={handleAdvanceShift}
        onRewind={handleRewind}
        clock={clock}
        clockBusy={clockBusy}
        paceBusy={paceBusy}
        paceNotice={paceNotice}
        onToggleClock={handleToggleClock}
        onSetPace={(scale) => void handleSetPace(scale)}
        onDeleteScenario={(id) => setScenarios((prev) => prev.filter((x) => x.id !== id))}
        onOpenShopReview={onOpenShopReview}
        onOpenGallery={onOpenGallery}
        largeIcons={largeIcons}
        volume={volume}
        onVolumeChange={onVolumeChange}
      />
      </>
    );
  }

  return (
    <div className="space-y-5">
      {/* Top Executive KPI Strip (Strictly Director's Asymmetry: NO shopfloor queues/machines) */}
      <div className="grid grid-cols-1 md:grid-cols-4 border border-slate-800 bg-[#0B101B]">
        <div className="p-4 border-b md:border-b-0 md:border-r border-slate-800">
          <div className="flex items-center justify-between text-[11px] font-mono uppercase tracking-wider text-slate-400">
            <span>Счёт предприятия</span>
            <Coins className="w-4 h-4 text-cyan-400" />
          </div>
          <div className="text-2xl font-mono font-bold tabular-nums text-white mt-1.5">
            {formatRubles(shown.money.balance)}
          </div>
          <div className="flex items-center gap-3 mt-1 text-[11px] font-mono tabular-nums text-slate-400">
            <span>Приход: {formatRubles(shown.money.income)}</span>
            <span>Расход: {formatRubles(shown.money.expense)}</span>
          </div>
        </div>

        <div className="p-4 border-b md:border-b-0 md:border-r border-slate-800">
          <div className="flex items-center justify-between text-[11px] font-mono uppercase tracking-wider text-slate-400">
            <span>Текущая смена</span>
            <Briefcase className="w-4 h-4 text-sky-400" />
          </div>
          <div className="text-2xl font-mono font-bold tabular-nums text-slate-100 mt-1.5">
            Смена {(playbackMode ? shown.shift : (clock?.currentShift ?? shown.shift)) + 1}{' '}
            <span className="text-sm font-normal text-slate-500">
              /{' '}
              {playbackMode
                ? shown.horizonShifts ?? 12
                : (clock?.horizonShifts ?? shown.horizonShifts ?? 12)}
            </span>
          </div>
          <div className="text-[11px] font-mono tabular-nums text-slate-400 mt-1">
            {playbackMode ? (
              // В записи минутой владеет проигрыватель: часы партии к ней
              // отношения не имеют, и брать их смену значило бы врать.
              <>Минута {shown.minute} · по записи</>
            ) : clock ? (
              <>
                Минута {clock.minute} · {clock.running ? 'время идёт' : 'пауза'}
              </>
            ) : (
              <>Минута {shown.minute} · шаг вперёд +720 мин</>
            )}
          </div>
        </div>

        <div className="p-4 border-b md:border-b-0 md:border-r border-slate-800">
          <div className="flex items-center justify-between text-[11px] font-mono uppercase tracking-wider text-slate-400">
            <span>Склад готовой продукции</span>
            <Package className="w-4 h-4 text-sky-400" />
          </div>
          <div className="text-2xl font-mono font-bold tabular-nums text-slate-100 mt-1.5">
            {office.warehouse.stored}{' '}
            <span className="text-sm font-normal text-slate-500">/ {office.warehouse.capacity}</span>
          </div>
          <div className="text-[11px] font-mono text-slate-400 mt-1">
            Заполнено {warehouseFillPct}%
            {waitingRows.length === 0
              ? ' · никто не ждёт заказчика'
              : ` · ждут заказчика: ${waitingRows.length}`}
          </div>
          {/* Ожидание оплаты. Без этих строк экран показывал «отгружено» и
              молчал о том, что деньги придут только с приездом заказчика:
              касса стояла, и ускорение выглядело сломанным. */}
          {waitingRows.length > 0 && (
            <div className="mt-2 space-y-1 border-t border-slate-800 pt-2">
              {waitingRows.slice(0, 3).map((row) => (
                <div
                  key={row.orderId}
                  className="flex items-baseline justify-between gap-2 text-[11px] font-mono"
                >
                  <span className="text-slate-300 truncate">{row.orderId}</span>
                  <span className="text-slate-400 whitespace-nowrap">
                    {row.pieces} шт · через {row.waiting} мин
                  </span>
                  <span className="text-emerald-300 font-semibold tabular-nums whitespace-nowrap">
                    +{(row.payment ?? 0).toLocaleString('ru-RU')} ₽
                  </span>
                </div>
              ))}
              {waitingRows.length > 3 && (
                <div className="text-[11px] font-mono text-slate-500">
                  и ещё {waitingRows.length - 3}
                </div>
              )}
              <div className="text-[11px] font-mono text-emerald-200/80">
                ждёт оплаты: +{waitingTotal.toLocaleString('ru-RU')} ₽
              </div>
            </div>
          )}
        </div>

        <div className="p-4 flex flex-col justify-between bg-[#0E1525]">
          <div className="flex items-center justify-between gap-2">
            <span className="text-[11px] font-mono uppercase tracking-wider text-slate-400">
              Управление ходом
            </span>
            <button
              type="button"
              onClick={() => setShowIntegrationPanel((v) => !v)}
              className="text-[11px] font-mono text-cyan-400 hover:text-cyan-200 flex items-center gap-1"
            >
              <Server className="w-3.5 h-3.5" /> {liveSessionId ? 'API /v1' : 'Стыковка /v1'}
            </button>
          </div>
          <div className="flex flex-wrap items-center gap-2 mt-2">
            <button
              type="button"
              disabled={apiBusy || clockBusy}
              onClick={liveSessionId ? handleToggleClock : handleAdvanceShift}
              className="flex-1 px-3 py-2 text-xs font-mono font-semibold bg-cyan-500 text-slate-950 hover:bg-cyan-400 transition-colors flex items-center justify-center gap-1.5 whitespace-nowrap"
            >
              {liveSessionId ? (
                clock?.running ? (
                  <>
                    <Pause className="w-3.5 h-3.5" /> Пауза
                  </>
                ) : (
                  <>
                    <Play className="w-3.5 h-3.5" /> Продолжить
                  </>
                )
              ) : (
                <>
                  <FastForward className="w-3.5 h-3.5" /> Следующая смена (+720м)
                </>
              )}
            </button>
            <button
              type="button"
              disabled={apiBusy}
              onClick={handleRewind}
              title={office.match ? 'Откатить матч' : 'Откат к началу с сохранением сценария'}
              className="px-2.5 py-2 text-xs font-mono border border-slate-700 text-slate-300 hover:border-amber-400 hover:text-amber-200 transition-colors"
            >
              <RotateCcw className="w-3.5 h-3.5" />
            </button>
          </div>
          {liveSessionId && (
            <div className="flex flex-wrap items-center gap-1.5 mt-2">
              <span className="text-[11px] font-mono text-slate-400 uppercase tracking-wide mr-1">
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
                    onClick={() => void handleSetPace(item.scale)}
                    title={`Темп ${item.label}: ${item.hint}`}
                    className={`px-2.5 py-1.5 text-xs font-mono font-semibold border transition-colors ${
                      active
                        ? 'border-amber-400 bg-amber-400/20 text-amber-200'
                        : 'border-slate-700 text-slate-400 hover:border-slate-500 hover:text-slate-200'
                    }`}
                  >
                    {item.label}
                  </button>
                );
              })}
              {paceNotice && (
                <span className="text-[11px] font-mono text-rose-300 ml-1">{paceNotice}</span>
              )}
            </div>
          )}
        </div>
      </div>

      {/* Post-Decision Shopfloor Review Banner (Preserving Strict Asymmetry Workflow) */}
      <div className="flex flex-wrap items-center justify-between gap-3 px-4 py-3 border border-cyan-500/35 bg-cyan-500/8">
        <div className="text-xs text-slate-200">
          <strong className="text-cyan-300 font-semibold">Принцип кабинета директора:</strong>{' '}
          очереди и состояние станков скрыты до принятия решения. После шага смены откройте разбор,
          чтобы сравнить показатели кабинета с реальным движением деталей в цехе.
        </div>
        <button
          type="button"
          onClick={() => onOpenShopReview(shown.minute > 0 ? shown.minute : undefined)}
          className="px-3.5 py-1.5 text-xs font-mono font-semibold border border-cyan-400 bg-cyan-500/20 text-cyan-200 hover:bg-cyan-500/30 transition-colors inline-flex items-center gap-1.5 shrink-0"
        >
          {decisionMadeThisShift ? 'Открыть разбор смены в цехе' : 'Перейти к разбору цеха'}
          <ArrowRight className="w-3.5 h-3.5" />
        </button>
      </div>

      {/* Действующие настройки и перезапуск */}
      {liveSessionId && (
        <div className="border border-slate-800 bg-[#0D1321] px-4 py-2 flex flex-wrap items-center justify-between gap-2 text-xs font-mono">
          <div className="flex flex-wrap items-center gap-3 text-slate-400">
            <span className={office.overheadOn ? 'text-amber-300' : 'text-slate-500'}>
              Прогрессия: {office.overheadOn ? 'вкл' : 'выкл'}
            </span>
            {office.overheadOn && (
              <span>Кабинет ур.{office.officeLevel} · накладные {(office.overheadDebt ?? 0) > 0 ? `долг ${office.overheadDebt} ₽` : 'нет долга'}</span>
            )}
            <span>Касса {shown.money.balance.toLocaleString('ru-RU')} ₽</span>
            {shown.money.income > 0 && shown.money.balance < shown.money.income && (
              <span className="text-cyan-300" title="Материал запущенных заказов ещё не вернулся оплатой">
                деньги в цехе: {shown.orders.filter(o => o.phase === 'launched').reduce((s, o) => s + (o.material ?? 0), 0).toLocaleString('ru-RU')} ₽
              </span>
            )}
          </div>
          <button
            type="button"
            onClick={() => {
              window.location.hash = '#/settings';
            }}
            className="px-+2 py-1 text-[11px] border border-slate-700 text-slate-300 hover:border-cyan-400 hover:text-cyan-200"
          >
            Перезапустить
          </button>
        </div>
      )}

      {/* Optional Variant A API & OpenAPI Connection Panel */}
      {(showIntegrationPanel || apiStatusMsg) && (
        <div className="border border-slate-800 bg-[#0D1321] p-4 space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2 text-xs font-mono text-slate-200">
              <FileCode2 className="w-4 h-4 text-cyan-400" />
              <span>
                Вариант A (один адрес <code className="text-cyan-300">/v1</code>, hash-маршруты,
                без CORS)
              </span>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <div className="inline-flex border border-slate-700 text-[11px] font-mono">
                <button
                  type="button"
                  onClick={() => setMarketMode(true)}
                  className={`px-2.5 py-1 transition-colors ${
                    marketMode
                      ? 'bg-cyan-500/20 text-cyan-200'
                      : 'bg-[#07090F] text-slate-400 hover:text-slate-200'
                  }`}
                >
                  Рынок заказов
                </button>
                <button
                  type="button"
                  onClick={() => setMarketMode(false)}
                  className={`px-2.5 py-1 border-l border-slate-700 transition-colors ${
                    !marketMode
                      ? 'bg-cyan-500/20 text-cyan-200'
                      : 'bg-[#07090F] text-slate-400 hover:text-slate-200'
                  }`}
                >
                  Классика
                </button>
              </div>
              <button
                type="button"
                disabled={apiBusy}
                onClick={handleInspectOpenApi}
                className="px-3 py-1 text-xs font-mono border border-slate-700 bg-[#07090F] text-slate-200 hover:border-cyan-400"
              >
                GET /v1/openapi.json
              </button>
              <button
                type="button"
                disabled={apiBusy}
                onClick={() => handleConnectLiveSession(marketMode)}
                className="px-3 py-1 text-xs font-mono border border-cyan-500/60 bg-cyan-500/15 text-cyan-200 hover:bg-cyan-500/25"
              >
                POST /v1/sessions {marketMode ? '(рынок)' : '(классика)'}
              </button>
            </div>
          </div>

          {apiStatusMsg && (
            <div className="text-xs font-mono text-amber-200 bg-amber-500/10 border border-amber-500/35 px-3 py-2">
              {apiStatusMsg}
            </div>
          )}

          {openApiInfo && (
            <div className="text-[11px] font-mono text-slate-400 border-t border-slate-800 pt-2">
              Схема OpenAPI ({openApiInfo.version}), маршрутов: {openApiInfo.pathCount} —{' '}
              <span className="text-slate-300">{openApiInfo.paths.slice(0, 6).join(', ')}…</span>
            </div>
          )}
        </div>
      )}

      {office.match && matchSummary?.finished && (
        <MatchEndScreen
          summary={matchSummary}
          onRestart={() => {
            const ok = window.confirm('Сбросятся решения всех игроков, включая ботов. Прожитая игра сохранится сценарием.');
            if (ok) void handleRewind();
          }}
          onNewMatch={() => void startFreshMatch()}
        />
      )}
      {office.match && rivalId && matchSummary && (
        <MatchRivalView
          row={matchSummary.players.find((row) => row.playerId === rivalId) ?? matchSummary.players[0]!}
          onBack={() => setRivalId(null)}
        />
      )}
      {office.match && matchSummary && !rivalId && !matchSummary.finished && (
        <MatchRivalPanel summary={matchSummary} onOpenRival={setRivalId} />
      )}
      {office.match && !matchSummary?.finished && (
        <div className="flex gap-2">
          <button
            type="button"
            className="px-3 py-1.5 text-xs font-mono border border-cyan-400 text-cyan-100"
            onClick={() => {
              const ok = window.confirm('Сбросятся решения всех игроков, включая ботов. Прожитая игра сохранится сценарием.');
              if (ok) void handleRewind();
            }}
          >
            Начать заново
          </button>
          <button type="button" className="px-3 py-1.5 text-xs font-mono border border-slate-600 text-slate-200" onClick={() => void startFreshMatch()}>
            Новый матч
          </button>
        </div>
      )}

      {/* Main Split: Incoming Offers (Left) + Active Orders, Area Numeric Load, Purchases (Right) */}
      <div className="grid grid-cols-1 xl:grid-cols-12 gap-5">
        {/* Incoming Orders Queue — click row to inspect details BEFORE taking */}
        <div className="xl:col-span-7 border border-slate-800 bg-[#0B101B]">
          <div className="flex flex-wrap items-center justify-between gap-2 px-4 py-3 border-b border-slate-800 bg-[#101726]">
            <div>
              <h2 className="text-sm font-semibold text-slate-100">
                {isAnyMarketOffer
                  ? `Рынок заказов — входящие лоты (${shown.offers.length})`
                  : `Входящие предложения заказов (${shown.offers.length})`}
              </h2>
              {office.marketRhythm !== undefined && (
                <p className="text-xs font-mono text-cyan-300/90">
                  Ритм: {marketRhythmLabel(office.marketRhythm)}
                </p>
              )}
              <p className="text-xs text-slate-400">
                Нажмите на предложение, чтобы посмотреть состав, маршрут, срок и затраты на сырьё перед принятием
              </p>
            </div>
          </div>

          <div className="divide-y divide-slate-800/80 max-h-[680px] overflow-y-auto">
            {shown.offers.length === 0 ? (
              <div className="p-8 text-center text-xs font-mono text-slate-500">
                {office.nextWaveMinute !== null && office.nextWaveMinute !== undefined ? (
                  <>
                    <span className="block text-slate-300">На витрине пусто — это засуха, а не сбой.</span>
                    <span className="block mt-1">
                      Следующая партия заказов: смена{' '}
                      {Math.floor(office.nextWaveMinute / 720) + 1},{' '}
                      минута {office.nextWaveMinute}
                    </span>
                  </>
                ) : isAnyMarketOffer
                  ? 'На витрине сейчас нет свободных лотов. Перейдите к следующей смене — появятся новые заказы.'
                  : 'Все предложения текущего пакета обработаны. Перейдите к следующей смене.'}
              </div>
            ) : (
              shown.offers.map((offer) => {
                const isExpanded = selectedOfferId === offer.id;
                const isMarketLot = offer.term !== undefined;
                const totalPieces = offer.lines.reduce((sum, l) => sum + l.pieces, 0);
                const chosenTermKind = isMarketLot
                  ? offer.term!
                  : (selectedTermByOffer[offer.id] ?? offer.terms[1]?.kind ?? offer.terms[0]?.kind ?? 'mid');
                const activeTerm =
                  offer.terms.find((t) => t.kind === chosenTermKind) ?? offer.terms[0];
                const materialShortfall = Math.max(0, offer.material - shown.money.balance);
                const remainingShifts =
                  offer.expiresAt !== undefined
                    ? Math.max(0, Math.ceil((offer.expiresAt - shown.minute) / 720))
                    : null;
                const complexityBadge = offer.complexity ? COMPLEXITY_META[offer.complexity] : null;
                const penalty = activeTerm ? Math.round(activeTerm.payment * 0.6) : 0;

                return (
                  <div
                    key={offer.id}
                    className={`transition-colors ${
                      isExpanded ? 'bg-[#0F1729]' : 'hover:bg-[#0E1422]'
                    }`}
                  >
                    {/* Compact Summary Row — strictly toggles preview, NEVER takes the order */}
                    <button
                      type="button"
                      onClick={() => setSelectedOfferId(isExpanded ? null : offer.id)}
                      className="w-full text-left px-4 py-3.5 flex flex-wrap items-center justify-between gap-3"
                    >
                      <div className="min-w-0 space-y-1">
                        <div className="flex flex-wrap items-center gap-2">
                          <span className="font-mono text-sm font-bold text-slate-100">
                            {offer.id}
                          </span>
                          {complexityBadge && (
                            <span
                              className={`px-1.5 py-0.5 text-[10px] font-mono uppercase border ${complexityBadge.badgeClass}`}
                            >
                              {complexityBadge.label}
                            </span>
                          )}
                          <span className="text-xs font-mono text-cyan-300">
                            {offer.lines.map((l) => `${l.typeId} × ${l.pieces} шт.`).join(' + ')}
                          </span>
                          <span className="text-[11px] font-mono text-slate-400">
                            (всего {totalPieces} шт.)
                          </span>
                        </div>
                        <div className="flex flex-wrap items-center gap-3 text-[11px] font-mono tabular-nums text-slate-400">
                          {activeTerm && (
                            <span>
                              Срок:{' '}
                              <strong className="text-slate-200">
                                {activeTerm.label} ({activeTerm.shifts} см.)
                              </strong>
                            </span>
                          )}
                          {activeTerm && (
                            <span>
                              Оплата:{' '}
                              <strong className="text-cyan-300">
                                {formatRubles(activeTerm.payment)}
                              </strong>
                            </span>
                          )}
                          <span>
                            Сырьё:{' '}
                            <strong
                              className={materialShortfall > 0 ? 'text-amber-300' : 'text-slate-200'}
                            >
                              {formatRubles(offer.material)}
                            </strong>
                          </span>
                          {remainingShifts !== null && (
                            <span className="inline-flex items-center gap-1 text-slate-400">
                              <Clock className="w-3 h-3" /> на рынке: ещё {remainingShifts} см.
                            </span>
                          )}
                        </div>
                      </div>

                      <div className="flex items-center gap-2 shrink-0 text-xs font-mono text-cyan-400">
                        <span>{isExpanded ? 'Скрыть детали' : 'Подробнее'}</span>
                        {isExpanded ? (
                          <ChevronUp className="w-4 h-4" />
                        ) : (
                          <ChevronDown className="w-4 h-4" />
                        )}
                      </div>
                    </button>

                    {/* Expanded Detail Preview Panel */}
                    {isExpanded && (
                      <div className="px-4 pb-4 pt-1 border-t border-slate-800/80 space-y-3.5">
                        {/* Composition & Routes */}
                        <div className="space-y-1.5">
                          <div className="text-[11px] font-mono uppercase tracking-wider text-slate-400">
                            Состав заказа и технологические маршруты
                          </div>
                          <div className="space-y-1.5">
                            {offer.lines.map((line) => {
                              const info = partTypeInfo.get(line.typeId);
                              return (
                                <div
                                  key={line.typeId}
                                  className="px-3 py-2 border border-slate-800 bg-[#070A11] text-xs font-mono space-y-1"
                                >
                                  <div className="flex flex-wrap items-center justify-between gap-2">
                                    <span className="text-slate-100 font-semibold">
                                      {line.typeId}
                                      {info ? ` — ${info.name}` : ''}
                                    </span>
                                    <span className="text-cyan-300 font-bold tabular-nums">
                                      {line.pieces} шт.
                                    </span>
                                  </div>
                                  {info && info.route.length > 0 && (
                                    <div className="text-[11px] text-slate-400">
                                      Маршрут: {info.route.join(' → ')}
                                    </div>
                                  )}
                                  {info && (info.hasFurnace || info.hasControl) && (
                                    <div className="flex flex-wrap gap-2 pt-0.5 text-[10px]">
                                      {info.hasFurnace && (
                                        <span className="px-1.5 py-0.5 border border-amber-500/40 bg-amber-500/10 text-amber-300">
                                          Печь (садка 8 шт., 1440 мин · {Math.ceil(line.pieces / 8)} сад.)
                                        </span>
                                      )}
                                      {info.hasControl && (
                                        <span className="px-1.5 py-0.5 border border-sky-500/40 bg-sky-500/10 text-sky-300">
                                          Контроль годности (возможен брак)
                                        </span>
                                      )}
                                    </div>
                                  )}
                                </div>
                              );
                            })}
                          </div>
                        </div>

                        {/* Term Selection (Classic) or Fixed Market Condition (Market) */}
                        <div className="space-y-1.5">
                          <div className="text-[11px] font-mono uppercase tracking-wider text-slate-400">
                            {isMarketLot
                              ? 'Условия рынка (срок фиксирован заказчиком)'
                              : 'Выберите срок исполнения (выбор не принимает заказ сразу)'}
                          </div>
                          <div
                            className={`grid grid-cols-1 ${
                              offer.terms.length > 1 ? 'sm:grid-cols-3' : ''
                            } gap-2`}
                          >
                            {offer.terms.map((t) => {
                              const isSelected = t.kind === chosenTermKind;
                              return (
                                <button
                                  key={t.kind}
                                  type="button"
                                  onClick={() => {
                                    if (!isMarketLot) {
                                      setSelectedTermByOffer((prev) => ({
                                        ...prev,
                                        [offer.id]: t.kind,
                                      }));
                                    }
                                  }}
                                  className={`text-left p-2.5 border transition-colors ${
                                    isSelected
                                      ? 'border-cyan-400 bg-cyan-500/12'
                                      : t.risky
                                        ? 'border-purple-500/45 bg-purple-500/8 hover:border-purple-400'
                                        : 'border-slate-800 bg-[#070A11] hover:border-slate-600'
                                  }`}
                                >
                                  <div className="flex items-center justify-between text-xs font-mono">
                                    <span className="font-semibold text-slate-100 uppercase">
                                      {t.label}
                                    </span>
                                    <span className="text-slate-300 tabular-nums">
                                      {t.shifts} см. (до мин. {shown.minute + t.shifts * 720})
                                    </span>
                                  </div>
                                  <div className="mt-1.5 flex items-baseline justify-between font-mono tabular-nums">
                                    <span className="text-sm font-bold text-cyan-300">
                                      {formatRubles(t.payment)}
                                    </span>
                                    <span className="text-[11px] text-slate-400">
                                      маржа {formatRubles(t.profit)}
                                    </span>
                                  </div>
                                  {t.risky && (
                                    <div className="mt-1 text-[10px] font-mono text-purple-300">
                                      ▲ плотный срок (риск срыва)
                                    </div>
                                  )}
                                </button>
                              );
                            })}
                          </div>
                        </div>

                        {/* Economics & Pre-check Warnings */}
                        <div className="grid grid-cols-1 sm:grid-cols-3 gap-2 text-[11px] font-mono tabular-nums">
                          <div className="px-3 py-2 border border-slate-800 bg-[#070A11]">
                            <div className="text-slate-400">Материал на запуск</div>
                            <div className="text-slate-100 font-bold mt-0.5">
                              {formatRubles(offer.material)}
                            </div>
                          </div>
                          <div className="px-3 py-2 border border-slate-800 bg-[#070A11]">
                            <div className="text-slate-400">Штраф при срыве (60%)</div>
                            <div className="text-rose-300 font-bold mt-0.5">
                              −{formatRubles(penalty)}
                            </div>
                          </div>
                          <div className="px-3 py-2 border border-slate-800 bg-[#070A11]">
                            <div className="text-slate-400">
                              {offer.expiresAt !== undefined ? 'Уйдёт с рынка' : 'Остаток после сырья'}
                            </div>
                            <div className="text-slate-100 font-bold mt-0.5">
                              {offer.expiresAt !== undefined
                                ? `мин. ${offer.expiresAt}`
                                : formatRubles(shown.money.balance - offer.material)}
                            </div>
                          </div>
                        </div>

                        {(materialShortfall > 0 || offer.blockedArea) && (
                          <div className="px-3 py-2 border border-amber-500/40 bg-amber-500/10 text-xs font-mono text-amber-200 space-y-0.5">
                            {offer.blockedArea && (
                              <div className="flex items-center gap-1.5">
                                <AlertTriangle className="w-3.5 h-3.5 shrink-0" />
                                <span>
                                  Нет оборудования на участке «{offer.blockedArea}» — запуск будет заблокирован.
                                </span>
                              </div>
                            )}
                            {materialShortfall > 0 && (
                              <div className="flex items-center gap-1.5">
                                <AlertTriangle className="w-3.5 h-3.5 shrink-0" />
                                <span>
                                  На запуск сейчас не хватает {formatRubles(materialShortfall)} (материал{' '}
                                  {formatRubles(offer.material)}, на счёте {formatRubles(shown.money.balance)}).
                                  Заказ можно взять в портфель и запустить после поступлений.
                                </span>
                              </div>
                            )}
                          </div>
                        )}

                        {office.match && (
                          <div className="space-y-2">
                            <MatchTenderNote
                              tender={shown.tenders?.find((row) => row.lotId === offer.id)}
                              minute={shown.minute}
                              timeScale={clock?.timeScale ?? 1}
                            />
                            <MatchBidButtons
                              offer={offer}
                              tender={shown.tenders?.find((row) => row.lotId === offer.id)}
                              busy={apiBusy}
                              finished={matchSummary?.finished === true}
                              onBid={(item, term) => void handleTakeOffer(item, term)}
                              onWithdraw={(item) => {
                                if (!liveSessionId) return;
                                void simApi.postOfficeDecision(liveSessionId, {
                                  type: 'withdraw',
                                  offerId: item.id,
                                  at: shown.minute,
                                }).then((next) => setOffice((prev) => ({ ...next, horizonShifts: prev.horizonShifts })));
                              }}
                            />
                          </div>
                        )}

                        {/* Explicit Confirmation Actions */}
                        {!office.match && (
                        <div className="flex flex-wrap items-center justify-end gap-2 pt-1">
                          <button
                            type="button"
                            disabled={apiBusy}
                            onClick={() => handleRejectOffer(offer)}
                            className="px-3 py-1.5 text-xs font-mono border border-slate-700 text-slate-300 hover:border-rose-400 hover:text-rose-200 inline-flex items-center gap-1.5"
                          >
                            <XCircle className="w-3.5 h-3.5" /> Отклонить
                          </button>
                          <button
                            type="button"
                            disabled={apiBusy || Boolean(offer.blockedArea)}
                            onClick={() => handleTakeOffer(offer, chosenTermKind)}
                            className="px-4 py-1.5 text-xs font-mono font-semibold bg-cyan-500 text-slate-950 hover:bg-cyan-400 disabled:opacity-50 disabled:cursor-not-allowed inline-flex items-center gap-1.5"
                          >
                            <Check className="w-3.5 h-3.5" /> Принять заказ
                            {activeTerm ? ` (${activeTerm.label}, ${activeTerm.shifts} см.)` : ''}
                          </button>
                        </div>
                        )}
                      </div>
                    )}
                  </div>
                );
              })
            )}
          </div>
        </div>

        {/* Right Column: Active Orders, Numeric Area Load, Machine Showcase, Journal */}
        <div className="xl:col-span-5 space-y-5">
          {/* Active Orders & Launch — with explicit material & refusal diagnostics */}
          <div className="border border-slate-800 bg-[#0B101B]">
            <div className="px-4 py-3 border-b border-slate-800 bg-[#101726]">
              <h2 className="text-sm font-semibold text-slate-100">
                Портфель принятых заказов ({shown.orders.length})
              </h2>
            </div>
            <div className="divide-y divide-slate-800/80 max-h-[320px] overflow-y-auto">
              {shown.orders.length === 0 ? (
                <div className="p-5 text-xs font-mono text-slate-500 text-center">
                  Откройте предложение слева, проверьте детали и нажмите «Принять заказ».
                </div>
              ) : (
                shown.orders.map((ord) => {
                  const isTaken = ord.phase === 'taken';
                  const deficit = Math.max(0, ord.material - shown.money.balance);
                  const refusalText = isTaken
                    ? (ord.launchBlocked ??
                      (deficit > 0
                        ? `Запуск отклонён: материал стоит ${ord.material}, на счёте ${shown.money.balance}.`
                        : null))
                    : null;
                  const isDone = ord.phase === 'done' || ord.phase === 'paid';
                  const isFailed =
                    ord.phase === 'failed' || ord.phase === 'penalized' || ord.phase === 'missed';

                  return (
                    <div key={ord.id} className="px-4 py-3 space-y-2 text-xs">
                      <div className="flex items-start justify-between gap-3">
                        <div className="min-w-0">
                          <div className="flex flex-wrap items-center gap-2 font-mono">
                            <span className="font-bold text-slate-100">{ord.id}</span>
                            <span className="text-slate-400">({ord.termLabel})</span>
                            <span
                              className={
                                isDone
                                  ? 'text-emerald-300'
                                  : isFailed
                                    ? 'text-rose-300'
                                    : ord.phase === 'launched'
                                      ? 'text-cyan-300'
                                      : 'text-amber-300'
                              }
                            >
                              · {ord.phaseLabel}
                            </span>
                          </div>
                          <div className="font-mono text-[11px] text-slate-400 tabular-nums mt-0.5">
                            Выручка {formatRubles(ord.payment)} · материал {formatRubles(ord.material)}
                            {ord.due !== null ? ` · Срок мин. ${ord.due}` : ''}
                          </div>
                          {ord.paid > 0 && (
                            <div className="font-mono text-[11px] text-emerald-300 tabular-nums mt-0.5">
                              Оплачено: {formatRubles(ord.paid)} (итог {formatRubles(ord.result)})
                            </div>
                          )}
                        </div>

                        {isTaken && (
                          <button
                            type="button"
                            disabled={apiBusy || Boolean(refusalText)}
                            onClick={() => handleLaunchOrder(ord)}
                            title={refusalText ?? 'Запустить партию в цех'}
                            className={`px-3 py-1.5 text-xs font-mono font-semibold border shrink-0 inline-flex items-center gap-1 transition-colors ${
                              refusalText
                                ? 'border-slate-700 bg-[#07090F] text-slate-500 cursor-not-allowed'
                                : 'bg-cyan-500/20 border-cyan-400 text-cyan-200 hover:bg-cyan-500/30'
                            }`}
                          >
                            <Play className="w-3 h-3" /> Запустить
                          </button>
                        )}
                      </div>

                      {refusalText && (
                        <div className="px-2.5 py-2 border border-rose-500/40 bg-rose-500/10 font-mono text-[11px] text-rose-200 space-y-0.5">
                          <div>материал {ord.material}</div>
                          <div>{refusalText}</div>
                          {deficit > 0 && (
                            <div className="font-semibold text-amber-200">
                              не хватает {deficit}
                            </div>
                          )}
                        </div>
                      )}
                    </div>
                  );
                })
              )}
            </div>
          </div>

          {/* Numeric Area Load ONLY (No shop floor queues!) */}
          <div className="border border-slate-800 bg-[#0B101B]">
            <div className="px-4 py-2.5 border-b border-slate-800 bg-[#101726] flex items-center justify-between">
              <h2 className="text-xs font-mono uppercase tracking-wider text-slate-300">
                Сводная загрузка участков (числом)
              </h2>
              <span className="text-[10px] font-mono text-slate-500">
                {office.officeLevel !== undefined && `кабинет Ур.${office.officeLevel} · `}
                {office.officeUpgradePrice != null && (
                  <button
                    type="button"
                    disabled={shown.money.balance < office.officeUpgradePrice}
                    onClick={() => {
                      if (!liveSessionId) return;
                      void simApi.postOfficeDecision(liveSessionId, {
                        type: 'upgrade-office',
                        at: shown.minute,
                      }).then(() => simApi.getOffice(liveSessionId).then(setOffice));
                    }}
                    className="ml-1 text-[10px] text-cyan-300 hover:text-cyan-100 disabled:opacity-40"
                  >
                    ↑ {office.officeUpgradePrice.toLocaleString('ru-RU')} ₽
                  </button>
                )}
                
                {office.overheadOn
                  ? office.overheadDebt
                    ? `долг накладных: ${Math.round(office.overheadDebt).toLocaleString('ru-RU')} ₽`
                    : 'накладные: списываются за смену'
                  : 'без очередей'}
              </span>
            </div>
            <div className="p-3.5 grid grid-cols-2 gap-2">
              {shown.areas.map((a) => {
                const loadPct = a.loadPct ?? Math.round((a.load ?? 0) * 100);
                return (
                  <div
                    key={a.areaId}
                    className="border border-slate-800 bg-[#070A12] px-3 py-2 font-mono"
                  >
                    <div className="flex items-center justify-between text-[11px]">
                      <span className="text-slate-300 truncate">
                        {a.areaName}
                        {a.level !== undefined && (
                          <span className="text-[10px] text-violet-300 ml-1.5">Ур.{a.level}</span>
                        )}
                        {a.upgradePrice != null && (
                          <button
                            type="button"
                            disabled={shown.money.balance < a.upgradePrice}
                            onClick={() => {
                              if (!liveSessionId) return;
                              void simApi.postOfficeDecision(liveSessionId, {
                                type: 'upgrade-area',
                                areaId: a.areaId,
                                at: shown.minute,
                              }).then(() => simApi.getOffice(liveSessionId).then(setOffice));
                            }}
                            className="ml-1.5 text-[10px] text-cyan-300 hover:text-cyan-100 disabled:opacity-40 disabled:cursor-not-allowed"
                            title={`Улучшить за ${a.upgradePrice.toLocaleString('ru-RU')} ₽`}
                          >
                            ↑ {a.upgradePrice.toLocaleString('ru-RU')}
                          </button>
                        )}
                      </span>
                      <span className="text-cyan-300 font-bold tabular-nums">{loadPct}%</span>
                    </div>
                    <div className="h-1 bg-slate-800 mt-1.5 overflow-hidden">
                      <div
                        className={`h-full ${loadPct >= 100 ? 'bg-amber-400' : 'bg-cyan-400'}`}
                        style={{ width: `${Math.min(100, loadPct)}%` }}
                      />
                    </div>
                    {a.machinesCount !== undefined && (
                      <div className="text-[10px] text-slate-500 mt-1 tabular-nums">
                        единиц: {a.machinesCount}
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          </div>

          {/* Equipment Purchase Showcase */}
          <div className="border border-slate-800 bg-[#0B101B]">
            <div className="px-4 py-2.5 border-b border-slate-800 bg-[#101726] flex items-center gap-2">
              <ShoppingCart className="w-3.5 h-3.5 text-cyan-400" />
              <h2 className="text-xs font-mono uppercase tracking-wider text-slate-300">
                Витрина оборудования
              </h2>
            </div>
            <div className="divide-y divide-slate-800/70">
              {shown.purchases.map((item) => {
                const canAfford = shown.money.balance >= item.price;
                const label = item.name ?? item.typeName ?? item.typeId;
                return (
                  <div
                    key={`${item.areaId}-${item.typeId}`}
                    className="px-4 py-2.5 flex items-center justify-between gap-2 text-xs"
                  >
                    <div>
                      <div className="font-medium text-slate-200">{label}</div>
                      <div className="text-[11px] font-mono text-slate-500 tabular-nums">
                        {item.areaName ?? item.areaId}
                        {item.owned !== undefined ? ` · в парке: ${item.owned}` : ''}
                      </div>
                    </div>
                    <button
                      type="button"
                      disabled={apiBusy || !canAfford}
                      onClick={() => handlePurchaseMachine(item)}
                      className={`px-2.5 py-1.5 text-xs font-mono tabular-nums border transition-colors shrink-0 ${
                        canAfford
                          ? 'border-cyan-500/60 bg-cyan-500/15 text-cyan-200 hover:bg-cyan-500/25'
                          : 'border-slate-800 bg-[#07090F] text-slate-600 cursor-not-allowed'
                      }`}
                    >
                      Купить · {formatRubles(item.price)}
                    </button>
                  </div>
                );
              })}
            </div>
          </div>

          {/* Scenarios & Journal */}
          <div className="border border-slate-800 bg-[#0B101B]">
            <div className="px-4 py-2.5 border-b border-slate-800 bg-[#101726] flex items-center justify-between">
              <span className="text-xs font-mono uppercase tracking-wider text-slate-300 flex items-center gap-1.5">
                <History className="w-3.5 h-3.5 text-slate-400" />
                Журнал решений ({shown.journal.length}) и сценарии ({scenarios.length})
              </span>
            </div>
            <div className="p-3 space-y-2 max-h-[190px] overflow-y-auto text-[11px] font-mono">
              {scenarios.map((sc) => (
                <div
                  key={sc.id}
                  className="flex items-center justify-between px-2.5 py-1.5 border border-purple-500/35 bg-purple-500/8 text-purple-200"
                >
                  <span className="truncate">
                    Сценарий: {sc.name} (баланс {formatRubles(sc.outcome.balance)})
                  </span>
                  <button
                    type="button"
                    onClick={() => setScenarios((prev) => prev.filter((x) => x.id !== sc.id))}
                    className="text-purple-300 hover:text-white ml-2"
                    title="Удалить сценарий"
                  >
                    <Trash2 className="w-3 h-3" />
                  </button>
                </div>
              ))}
              {shown.journal.length === 0 ? (
                <div className="text-slate-500 text-center py-2">Решений пока не зафиксировано</div>
              ) : (
                shown.journal.map((j, idx) => {
                  const text =
                    j.summary ??
                    (j.action ? `${j.action}${j.consequence ? ` — ${j.consequence}` : ''}` : '');
                  return (
                    <div
                      key={`${j.at}-${idx}`}
                      className="flex items-start justify-between gap-2 text-slate-300 border-b border-slate-800/50 pb-1.5"
                    >
                      <span>{text}</span>
                      <span className="text-slate-500 tabular-nums shrink-0">м.{j.at}</span>
                    </div>
                  );
                })
              )}
            </div>
          </div>
        </div>
      </div>
    </div>
  );
};
