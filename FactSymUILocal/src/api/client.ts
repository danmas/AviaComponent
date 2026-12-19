import type {
  Area,
  ClockState,
  FilmData,
  LoadedDataset,
  MachineType,
  OfficeState,
  PartType,
  Resource,
  ScenarioSummary,
  TraceData,
  MatchSummary,
} from '../types/sim';

const SUPPORTED_API_VERSION = 'v1';
const SUPPORTED_FILM_VERSIONS = [1, 2];

export class ApiVersionError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'ApiVersionError';
  }
}

export class SimHttpError extends Error {
  status: number;
  constructor(status: number, message: string) {
    super(message);
    this.name = 'SimHttpError';
    this.status = status;
  }
}

function assertApiVersion(payload: unknown): void {
  if (!payload || typeof payload !== 'object') {
    throw new ApiVersionError('Некорректный ответ сервера: ожидался JSON-объект.');
  }
  const version = (payload as { apiVersion?: unknown }).apiVersion;
  if (version !== SUPPORTED_API_VERSION) {
    throw new ApiVersionError(
      `Неподдерживаемая версия протокола apiVersion="${String(version)}". Ожидается "${SUPPORTED_API_VERSION}".`
    );
  }
}

export function validateAndBuildDatasetFromJson(
  raw: unknown,
  label: string,
  fallbackCatalog?: {
    areas: Area[];
    resources: Resource[];
    machineTypes: MachineType[];
    partTypes: PartType[];
    prices: FilmData['prices'];
  }
): LoadedDataset {
  if (!raw || typeof raw !== 'object') {
    throw new Error('Файл не содержит корректного JSON-объекта.');
  }

  const obj = raw as Record<string, unknown>;
  if (obj.apiVersion !== SUPPORTED_API_VERSION) {
    throw new ApiVersionError(
      `Файл имеет неподдерживаемый apiVersion="${String(obj.apiVersion)}". Требуется "v1".`
    );
  }

  const isFilm = 'filmVersion' in obj;
  if (isFilm) {
    if (!SUPPORTED_FILM_VERSIONS.includes(obj.filmVersion as number)) {
      throw new ApiVersionError(
        `Неподдерживаемая версия слепка filmVersion="${String(obj.filmVersion)}". Требуется одна из: ${SUPPORTED_FILM_VERSIONS.join(', ')}.`
      );
    }
    const film = raw as FilmData;
    return {
      sourceKind: label.includes('FILM-EXAMPLE') ? 'bundled-film' : 'uploaded-file',
      label,
      areas: film.areas ?? [],
      resources: film.resources ?? [],
      machineTypes: film.machineTypes ?? [],
      partTypes: film.partTypes ?? [],
      prices: film.prices ?? [],
      orders: film.orders ?? [],
      commands: film.commands ?? [],
      events: Array.isArray(film.events) ? film.events : [],
      // frames[] из film.json годные: сдвиг нумерации смены и дубль кадра
      // устранены в двигателе (снимок берётся после финального выбора минуты,
      // метка — now / SHIFT_MINUTES - 1). Проверено: 14 кадров на 14 смен,
      // at = shift * 720, повторов нет.
      traceFrames: Array.isArray(film.frames) ? film.frames : [],
      hasValidTraceFrames: Array.isArray(film.frames) && film.frames.length > 0,
      shiftMinutes: film.meta?.shiftMinutes ?? 720,
      horizonShifts: film.meta?.horizonShifts ?? 12,
      outcome: film.outcome,
      finance: film.finance,
    };
  }

  // Otherwise treat as TraceData (events + valid frames[], paired with catalog)
  const trace = raw as TraceData;
  if (!Array.isArray(trace.events)) {
    throw new Error('В загруженном JSON отсутствует массив events[].');
  }
  if (!fallbackCatalog) {
    throw new Error(
      'Файл следа не содержит справочников (areas/resources/partTypes). Сначала загрузите каталог или film.json.'
    );
  }

  return {
    sourceKind: label.includes('TRACE-EXAMPLE') ? 'bundled-trace' : 'uploaded-file',
    label,
    areas: fallbackCatalog.areas,
    resources: fallbackCatalog.resources,
    machineTypes: fallbackCatalog.machineTypes,
    partTypes: fallbackCatalog.partTypes,
    prices: fallbackCatalog.prices,
    orders: [],
    commands: [],
    events: trace.events,
    traceFrames: Array.isArray(trace.frames) ? trace.frames : [],
    hasValidTraceFrames: Array.isArray(trace.frames) && trace.frames.length > 0,
    shiftMinutes: trace.meta?.shiftMinutes ?? 720,
    horizonShifts: trace.meta?.horizonShifts ?? 12,
    finance: trace.finance,
  };
}

/**
 * Loads bundled real model datasets from public/assets/aistudio/ using relative paths
 * so both AI Studio preview and Variant A static deployment work seamlessly.
 */
export async function loadBundledDatasets(): Promise<{
  film: LoadedDataset;
  trace: LoadedDataset;
  catalog: {
    areas: Area[];
    resources: Resource[];
    machineTypes: MachineType[];
    partTypes: PartType[];
    prices: FilmData['prices'];
  };
  /**
   * Загрузчик партии игрока.
   *
   * Отдельной функцией, а не в общем `Promise.all`: файл на 6.6 МБ, и тянуть его
   * при каждом старте экрана нельзя — загрузка записи ждала бы его впустую.
   * Каталог берётся уже приложенный к фильму, поэтому `catalog` не нужен.
   */
  loadPlayerFilm: () => Promise<LoadedDataset>;
}> {
  const [filmRes, traceRes] = await Promise.all([
    fetch('./assets/aistudio/FILM-EXAMPLE.json'),
    fetch('./assets/aistudio/TRACE-EXAMPLE.json'),
  ]);

  if (!filmRes.ok) {
    throw new Error(`Не удалось загрузить FILM-EXAMPLE (${filmRes.status})`);
  }
  if (!traceRes.ok) {
    throw new Error(`Не удалось загрузить TRACE-EXAMPLE (${traceRes.status})`);
  }

  const filmJson = (await filmRes.json()) as FilmData;
  const traceJson = (await traceRes.json()) as TraceData;

  const catalog = {
    areas: filmJson.areas,
    resources: filmJson.resources,
    machineTypes: filmJson.machineTypes,
    partTypes: filmJson.partTypes,
    prices: filmJson.prices,
  };

  const film = validateAndBuildDatasetFromJson(
    filmJson,
    'FILM-EXAMPLE (игровая партия, 86 событий)',
    catalog
  );
  film.sourceKind = 'bundled-film';

  const trace = validateAndBuildDatasetFromJson(
    traceJson,
    'TRACE-EXAMPLE (стенд 12 смен, 877 событий)',
    catalog
  );
  trace.sourceKind = 'bundled-trace';

  /**
   * Партия игрока грузится по требованию: 6.6 МБ в стартовом `Promise.all`
   * задержали бы экран на пустом месте. Каталог берём из самого фильма — он
   * пишется вместе с партией, поэтому расхождение с FILM-EXAMPLE невозможно.
   */
  const loadPlayerFilm = async (): Promise<LoadedDataset> => {
    const res = await fetch('./assets/aistudio/FILM-PLAYER.json');
    if (!res.ok) {
      throw new Error(`Не удалось загрузить FILM-PLAYER (${res.status})`);
    }
    const json = (await res.json()) as FilmData;
    const playerCatalog = {
      areas: json.areas,
      resources: json.resources,
      machineTypes: json.machineTypes,
      partTypes: json.partTypes,
      prices: json.prices,
    };
    const player = validateAndBuildDatasetFromJson(
      json,
      `FILM-PLAYER (партия игрока, ${json.frames?.length ?? 0} смен, ${json.events.length} событий)`,
      playerCatalog
    );
    player.sourceKind = 'bundled-film';
    return player;
  };

  return { film, trace, catalog, loadPlayerFilm };
}

/**
 * Centralized Variant A HTTP + WebSocket client.
 * All requests go to relative `/v1/...` (same host/port as SIM/ui/dist on :3477, zero CORS).
 */
export class SimApiClient {
  private baseUrl: string;

  constructor(baseUrl = './v1') {
    this.baseUrl = baseUrl.replace(/\/+$/, '');
  }

  private async requestJson<T>(path: string, init?: RequestInit): Promise<T> {
    const res = await fetch(`${this.baseUrl}${path}`, {
      headers: {
        'Content-Type': 'application/json',
        ...(init?.headers ?? {}),
      },
      ...init,
    });

    const text = await res.text();
    let parsed: unknown = null;
    try {
      parsed = text ? JSON.parse(text) : null;
    } catch {
      if (!res.ok) {
        throw new SimHttpError(res.status, `HTTP ${res.status}: ${text.slice(0, 180)}`);
      }
      throw new Error('Ответ сервера не является корректным JSON.');
    }

    if (!res.ok) {
      const serverMsg =
        parsed && typeof parsed === 'object' && 'error' in parsed
          ? String((parsed as { error: unknown }).error)
          : `HTTP ${res.status}`;
      throw new SimHttpError(res.status, serverMsg);
    }

    if (path !== '/openapi.json') {
      assertApiVersion(parsed);
    }

    return parsed as T;
  }

  async getOpenApiSchema(): Promise<{
    openapi: string;
    info?: { title?: string; version?: string };
    paths: Record<string, unknown>;
  }> {
    return this.requestJson('/openapi.json');
  }

  async getCatalog(sessionId?: string): Promise<{
    areas: Area[];
    resources: Resource[];
    machineTypes: MachineType[];
    partTypes: PartType[];
  }> {
    const typesPath = sessionId && !this.isMatch(sessionId)
      ? `/part-types?session=${encodeURIComponent(sessionId)}`
      : '/part-types';
    const [areasRes, resourcesRes, typesRes] = await Promise.all([
      this.requestJson<{ apiVersion: string; areas: Area[]; resources: Resource[] }>('/areas'),
      this.requestJson<{
        apiVersion: string;
        resources: Resource[];
        machineTypes: MachineType[];
      }>('/resources'),
      this.requestJson<{ apiVersion: string; types: PartType[] }>(typesPath),
    ]);

    return {
      areas: areasRes.areas,
      resources: resourcesRes.resources ?? areasRes.resources,
      machineTypes: resourcesRes.machineTypes ?? [],
      partTypes: typesRes.types ?? [],
    };
  }

  /** Срез цеха живой партии, включая купленные станки. */
  async getGameShop(sessionId: string, minute: number): Promise<{ resources: Resource[] }> {
    const body = await this.requestJson<{
      reality?: { resources?: Resource[] };
    }>(this.isMatch(sessionId)
      ? `/matches/${encodeURIComponent(sessionId)}/players/player-1/game-shop?minute=${minute}`
      : `/sessions/${encodeURIComponent(sessionId)}/game-shop?minute=${minute}`);
    return { resources: body.reality?.resources ?? [] };
  }

  async createSession(params: {
    seed?: number;
    level?: string;
    overlay?: string;
    endless?: boolean;
    market?: boolean;
    /** Ритм витрины: `steady` или `uneven`. Не передан — `steady`. */
    marketRhythm?: 'steady' | 'uneven';
    /** Прогрессия: уровни участков, накладные, цена от уровня кабинета. */
    progressionMode?: boolean;
    /** Стартовый капитал. По умолчанию 45 000. */
    openingBalance?: number;
    horizonShifts?: number;
  }): Promise<{
    apiVersion: string;
    id: string;
    currentShift: number;
    horizonShifts: number;
    minutesPerSecond: number;
  }> {
    return this.requestJson('/sessions', {
      method: 'POST',
      body: JSON.stringify({
        seed: params.seed ?? 42,
        level: params.level ?? 'clean',
        overlay: params.overlay ?? 'incoming',
        endless: params.endless ?? false,
        ...(params.market === undefined ? {} : { market: params.market }),
        ...(params.marketRhythm === undefined ? {} : { marketRhythm: params.marketRhythm }),
        ...(params.progressionMode === undefined ? {} : { progressionMode: params.progressionMode }),
        ...(params.openingBalance === undefined ? {} : { openingBalance: params.openingBalance }),
        ...(params.horizonShifts === undefined ? {} : { horizonShifts: params.horizonShifts }),
      }),
    });
  }

  async deleteSession(sessionId: string): Promise<void> {
    await this.requestJson(`/sessions/${encodeURIComponent(sessionId)}`, { method: 'DELETE' });
  }

  async getOffice(sessionId: string): Promise<OfficeState> {
    if (this.isMatch(sessionId)) {
      return this.requestJson(`/matches/${encodeURIComponent(sessionId)}/players/player-1/office`);
    }
    return this.requestJson(`/sessions/${encodeURIComponent(sessionId)}/office`);
  }

  async postOfficeDecision(
    sessionId: string,
    body:
      | { type: 'take'; offerId: string; term?: 'short' | 'mid' | 'long'; at: number }
      | { type: 'reject'; offerId: string; at: number }
      | { type: 'buy'; areaId: string; typeId: string; at: number }
      | { type: 'launch'; orderId: string; at: number }
      | { type: 'upgrade-area'; areaId: string; at: number }
      | { type: 'upgrade-office'; at: number }
      | { type: 'bid'; offerId: string; term: 'short' | 'mid' | 'long'; at: number }
      | { type: 'withdraw'; offerId: string; at: number }
  ): Promise<OfficeState> {
    const path = this.isMatch(sessionId)
      ? `/matches/${encodeURIComponent(sessionId)}/players/player-1/office`
      : `/sessions/${encodeURIComponent(sessionId)}/office`;
    return this.requestJson(path, {
      method: 'POST',
      body: JSON.stringify(body),
    });
  }

  async postPriorityDecision(
    sessionId: string,
    body: { type: 'priority'; batchId: string; rank: number | null; at: number }
  ): Promise<unknown> {
    return this.requestJson(`/sessions/${encodeURIComponent(sessionId)}/decisions`, {
      method: 'POST',
      body: JSON.stringify(body),
    });
  }

  async advanceShift(sessionId: string): Promise<unknown> {
    return this.requestJson(`/sessions/${encodeURIComponent(sessionId)}/advance`, {
      method: 'POST',
      body: JSON.stringify({}),
    });
  }

  /**
   * Часы партии: пуск, пауза, состояние.
   *
   * Время ведёт сервер, чтобы «сейчас» было одно на кабинет и цех. Свой таймер
   * у экрана есть только в режиме записи: там минуту крутит проигрыватель, и
   * часы не опрашиваются вовсе. В режиме партии минуту пишет только `getClock`,
   * иначе две каденции дают расхождение картины.
   */
  async startClock(sessionId: string): Promise<ClockState> {
    const root = this.isMatch(sessionId) ? 'matches' : 'sessions';
    return this.requestJson(`/${root}/${encodeURIComponent(sessionId)}/start`, {
      method: 'POST',
      body: JSON.stringify({}),
    });
  }

  async pauseClock(sessionId: string): Promise<ClockState> {
    const root = this.isMatch(sessionId) ? 'matches' : 'sessions';
    return this.requestJson(`/${root}/${encodeURIComponent(sessionId)}/pause`, {
      method: 'POST',
      body: JSON.stringify({}),
    });
  }

  async getClock(sessionId: string): Promise<ClockState> {
    const root = this.isMatch(sessionId) ? 'matches' : 'sessions';
    return this.requestJson(`/${root}/${encodeURIComponent(sessionId)}/clock`);
  }

  /**
   * Сменить темп живой партии, не останавливая её.
   *
   * Прожитые минуты сохраняются: темп меняет скорость будущего времени, а не
   * пересчитывает прошлое. Иначе переключение на 60× откатывало бы партию.
   */
  async getOverhead(sessionId: string): Promise<{ from: number; costs: number[] }> {
    return this.requestJson(`/sessions/${encodeURIComponent(sessionId)}/overhead`);
  }

  async saveOverhead(sessionId: string, costs: number[]): Promise<{ from: number; costs: number[] }> {
    return this.requestJson(`/sessions/${encodeURIComponent(sessionId)}/overhead`, {
      method: 'PUT',
      body: JSON.stringify({ costs }),
    });
  }

  async setPace(sessionId: string, timeScale: number): Promise<ClockState> {
    const root = this.isMatch(sessionId) ? 'matches' : 'sessions';
    return this.requestJson(`/${root}/${encodeURIComponent(sessionId)}/pace`, {
      method: 'POST',
      body: JSON.stringify({ timeScale }),
    });
  }
  async rewindSession(
    sessionId: string,
    toMinute: number
  ): Promise<{
    apiVersion: string;
    shift: number;
    cutoff: number;
    kept: number;
    dropped: number;
    scenario: ScenarioSummary | null;
    scenarios: ScenarioSummary[];
    office: OfficeState;
  }> {
    if (this.isMatch(sessionId)) {
      const rewound = await this.rewindMatch(sessionId, toMinute);
      const office = await this.getOffice(sessionId);
      return {
        apiVersion: office.apiVersion,
        shift: office.shift,
        cutoff: rewound.cutoff,
        kept: 0,
        dropped: rewound.dropped,
        scenario: null,
        scenarios: [],
        office,
      };
    }
    return this.requestJson(`/sessions/${encodeURIComponent(sessionId)}/rewind`, {
      method: 'POST',
      body: JSON.stringify({ to: toMinute }),
    });
  }

  async getScenarios(sessionId: string): Promise<{ scenarios: ScenarioSummary[] }> {
    return this.requestJson(`/sessions/${encodeURIComponent(sessionId)}/scenarios`);
  }

  async deleteScenario(sessionId: string, scenarioId: string): Promise<void> {
    await this.requestJson(
      `/sessions/${encodeURIComponent(sessionId)}/scenarios/${encodeURIComponent(scenarioId)}`,
      { method: 'DELETE' }
    );
  }

  async getTrace(sessionId: string): Promise<TraceData> {
    if (this.isMatch(sessionId)) {
      return this.requestJson(`/matches/${encodeURIComponent(sessionId)}/players/player-1/trace`);
    }
    return this.requestJson(`/sessions/${encodeURIComponent(sessionId)}/trace`);
  }

  async getFilm(sessionId: string): Promise<FilmData> {
    return this.requestJson(`/sessions/${encodeURIComponent(sessionId)}/film`);
  }

  connectEventStream(
    sessionId: string,
    lastSeq: number,
    onEvent: (data: unknown) => void,
    onStatusChange?: (connected: boolean) => void
  ): () => void {
    const protocol = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
    const wsUrl = this.isMatch(sessionId)
      ? `${protocol}//${window.location.host}/v1/matches/${encodeURIComponent(sessionId)}/stream`
      : `${protocol}//${window.location.host}/v1/sessions/${encodeURIComponent(sessionId)}/stream?lastSeq=${encodeURIComponent(String(lastSeq))}`;
    let ws: WebSocket | null = null;
    try {
      ws = new WebSocket(wsUrl);
      ws.onopen = () => onStatusChange?.(true);
      ws.onclose = () => onStatusChange?.(false);
      ws.onerror = () => onStatusChange?.(false);
      ws.onmessage = (evt) => {
        try {
          onEvent(JSON.parse(evt.data));
        } catch {
          // Ignore malformed frames
        }
      };
    } catch {
      onStatusChange?.(false);
    }
    return () => {
      try {
        ws?.close();
      } catch {
        // Ignore close errors
      }
    };
  }

  /** Матч, если открыт. Пока он задан, кабинет, часы и след идут в `/v1/matches`. */
  private matchId: string | null = null;

  bindMatch(matchId: string | null): void {
    this.matchId = matchId;
  }

  isMatch(id?: string | null): boolean {
    return this.matchId !== null && (id === undefined || id === null || id === this.matchId);
  }

  async createMatch(params: {
    seed?: number;
    marketRhythm?: 'steady' | 'uneven';
    progressionMode?: boolean;
    openingBalance?: number;
    horizonShifts?: number;
    timeScale?: number;
  }): Promise<{ id: string; seed: number; horizonShifts: number; clock: ClockState }> {
    return this.requestJson('/matches', {
      method: 'POST',
      body: JSON.stringify({
        seed: params.seed ?? 42,
        ...(params.marketRhythm === undefined ? {} : { marketRhythm: params.marketRhythm }),
        ...(params.progressionMode === undefined ? {} : { progressionMode: params.progressionMode }),
        ...(params.openingBalance === undefined ? {} : { openingBalance: params.openingBalance }),
        ...(params.horizonShifts === undefined ? {} : { horizonShifts: params.horizonShifts }),
        ...(params.timeScale === undefined ? {} : { timeScale: params.timeScale }),
      }),
    });
  }

  async getMatchSummary(matchId: string): Promise<MatchSummary> {
    return this.requestJson(`/matches/${encodeURIComponent(matchId)}`);
  }

  async rewindMatch(matchId: string, toMinute: number): Promise<{ cutoff: number; dropped: number }> {
    return this.requestJson(`/matches/${encodeURIComponent(matchId)}/rewind`, {
      method: 'POST',
      body: JSON.stringify({ to: toMinute }),
    });
  }
}

export const simApi = new SimApiClient('./v1');
