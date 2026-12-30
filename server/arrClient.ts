import type { AppLogger } from './logger.ts';
import { maskApiKey } from './security.ts';
import type {
  ActivityQueueItem,
  ActivityTaskItem,
  AddBookRequestInput,
  AddedBookResult,
  AddedMovieResult,
  AddedMusicResult,
  AddedSeriesResult,
  AddedWhisparrResult,
  AddMovieRequestInput,
  AddMusicRequestInput,
  AddSeriesRequestInput,
  AddWhisparrRequestInput,
  ApiVersion,
  AppType,
  BookLookupItem,
  ChaptarrMediaFormat,
  CommandResult,
  InstanceRecord,
  LidarrItemType,
  LidarrLookupTypeFilter,
  MediaItem,
  MediaType,
  MetadataProfileOption,
  MovieLookupItem,
  MusicLookupItem,
  QualityProfileOption,
  QueueStatus,
  RootFolderOption,
  SearchTarget,
  SelectionStrategy,
  SeriesLookupItem,
  SonarrSearchMode,
  SonarrSeriesType,
  SystemInfo,
  WhisparrItemType,
  WhisparrLookupItem,
  WhisparrLookupTypeFilter,
  WhisparrMode,
} from './types.ts';

export class ArrClientError extends Error {
  readonly statusCode: number | null;
  readonly endpoint: string | null;

  constructor(
    message: string,
    options?: { statusCode?: number | null; endpoint?: string | null },
  ) {
    super(message);
    this.name = 'ArrClientError';
    this.statusCode = options?.statusCode ?? null;
    this.endpoint = options?.endpoint ?? null;
  }
}

export class ArrAuthError extends ArrClientError {
  constructor(message: string, statusCode: number, endpoint: string) {
    super(message, { statusCode, endpoint });
    this.name = 'ArrAuthError';
  }
}

export class ArrConnectionError extends ArrClientError {
  constructor(message: string, endpoint: string) {
    super(message, { statusCode: null, endpoint });
    this.name = 'ArrConnectionError';
  }
}

export class ArrApiError extends ArrClientError {
  constructor(message: string, statusCode: number | null, endpoint: string) {
    super(message, { statusCode, endpoint });
    this.name = 'ArrApiError';
  }
}

function parseIsoTimestamp(value: unknown): number | null {
  if (typeof value !== 'string' || !value.trim()) {
    return null;
  }
  const ms = Date.parse(value);
  return Number.isNaN(ms) ? null : ms;
}

function shuffleInPlace<T>(items: T[]): T[] {
  for (let i = items.length - 1; i > 0; i -= 1) {
    const j = Math.floor(Math.random() * (i + 1));
    const tmp = items[i];
    items[i] = items[j];
    items[j] = tmp;
  }
  return items;
}

export function sortMediaItems(
  items: MediaItem[],
  strategy: SelectionStrategy,
): MediaItem[] {
  const copy = [...items];
  if (strategy === 'random') {
    return shuffleInPlace(copy);
  }
  if (strategy === 'newest_first') {
    return copy.sort((a, b) => {
      if (a.sortDate === null && b.sortDate === null) return 0;
      if (a.sortDate === null) return 1;
      if (b.sortDate === null) return -1;
      return b.sortDate - a.sortDate;
    });
  }
  return copy.sort((a, b) => {
    if (a.sortDate === null && b.sortDate === null) return 0;
    if (a.sortDate === null) return 1;
    if (b.sortDate === null) return -1;
    return a.sortDate - b.sortDate;
  });
}

export interface WantedQueryOptions {
  strategy: SelectionStrategy;
  limit: number;
  excludeIds: Set<string>;
  monitoredOnly: boolean;
  skipUnreleased: boolean;
}

export interface BaseClientConfig {
  baseUrl: string;
  apiKey: string;
  apiVersion?: ApiVersion;
  timeoutSeconds?: number;
  instanceId?: number | null;
  logger?: AppLogger;
}

export abstract class BaseArrClient {
  abstract readonly appType: AppType;
  abstract readonly defaultApiVersion: ApiVersion;
  readonly defaultSortKey: string | null = null;

  protected readonly baseUrl: string;
  protected readonly apiKey: string;
  protected readonly apiVersion: ApiVersion;
  protected readonly timeoutMs: number;
  protected readonly instanceId: number | null;
  protected readonly logger?: AppLogger;

  constructor(config: BaseClientConfig, fallbackVersion: ApiVersion) {
    this.baseUrl = config.baseUrl.trim().replace(/\/+$/, '');
    this.apiKey = config.apiKey.trim();
    this.apiVersion = config.apiVersion ?? fallbackVersion;
    this.timeoutMs = Math.max(5000, Math.floor((config.timeoutSeconds ?? 30) * 1000));
    this.instanceId = config.instanceId ?? null;
    this.logger = config.logger;
  }

  protected buildUrl(endpoint: string, params?: Record<string, string | number>): string {
    const cleanEndpoint = endpoint.startsWith('/') ? endpoint : `/${endpoint}`;
    const url = new URL(`${this.baseUrl}/api/${this.apiVersion}${cleanEndpoint}`);
    if (params) {
      for (const [key, value] of Object.entries(params)) {
        url.searchParams.set(key, String(value));
      }
    }
    return url.toString();
  }

  protected async requestJson(
    method: 'GET' | 'POST' | 'PUT',
    endpoint: string,
    options?: {
      params?: Record<string, string | number>;
      body?: Record<string, unknown>;
    },
  ): Promise<unknown> {
    const targetUrl = this.buildUrl(endpoint, options?.params);
    const headers: Record<string, string> = {
      'X-Api-Key': this.apiKey,
      Accept: 'application/json',
      'User-Agent': 'Butlarr/1.0',
    };

    let bodyText: string | undefined;
    if (options?.body !== undefined) {
      headers['Content-Type'] = 'application/json';
      bodyText = JSON.stringify(options.body);
    }

    let response: Response;
    try {
      response = await fetch(targetUrl, {
        method,
        headers,
        body: bodyText,
        signal: AbortSignal.timeout(this.timeoutMs),
      });
    } catch (err) {
      const errorName = err instanceof Error ? err.name : 'Error';
      if (errorName === 'TimeoutError' || errorName === 'AbortError') {
        throw new ArrConnectionError(
          `Timed out after ${Math.round(this.timeoutMs / 1000)}s calling ${this.appType} ${endpoint}`,
          endpoint,
        );
      }
      const detail = err instanceof Error ? err.message : String(err);
      throw new ArrConnectionError(
        `Network error calling ${this.appType} ${endpoint}: ${detail}`,
        endpoint,
      );
    }

    if (response.status === 401 || response.status === 403) {
      throw new ArrAuthError(
        `Authentication rejected (${response.status}) for ${this.appType} using key ${maskApiKey(this.apiKey)}`,
        response.status,
        endpoint,
      );
    }

    const rawText = await response.text();
    if (!response.ok) {
      const snippet = rawText
        .trim()
        .replace(/\s+/g, ' ')
        .slice(0, 200)
        .split(this.apiKey)
        .join(maskApiKey(this.apiKey));
      throw new ArrApiError(
        `${this.appType} returned HTTP ${response.status} on ${endpoint}${snippet ? `: ${snippet}` : ''}`,
        response.status,
        endpoint,
      );
    }

    if (response.status === 204 || !rawText.trim()) {
      return null;
    }

    try {
      return JSON.parse(rawText);
    } catch {
      throw new ArrApiError(
        `${this.appType} returned invalid JSON on ${endpoint}`,
        response.status,
        endpoint,
      );
    }
  }

  async testConnection(): Promise<SystemInfo> {
    const data = await this.requestJson('GET', '/system/status');
    if (!data || typeof data !== 'object' || Array.isArray(data)) {
      throw new ArrApiError(
        `Unexpected /system/status response from ${this.appType}`,
        null,
        '/system/status',
      );
    }
    const obj = data as Record<string, unknown>;
    return {
      appName:
        typeof obj.appName === 'string' && obj.appName.trim()
          ? obj.appName
          : this.appType.charAt(0).toUpperCase() + this.appType.slice(1),
      version: typeof obj.version === 'string' ? obj.version : 'unknown',
      branch: typeof obj.branch === 'string' ? obj.branch : null,
      instanceName: typeof obj.instanceName === 'string' ? obj.instanceName : null,
    };
  }

  async getQueueStatus(): Promise<QueueStatus> {
    try {
      const data = await this.requestJson('GET', '/queue/status');
      if (data && typeof data === 'object' && !Array.isArray(data)) {
        const obj = data as Record<string, unknown>;
        if (typeof obj.totalCount === 'number' || typeof obj.count === 'number') {
          const total =
            typeof obj.totalCount === 'number'
              ? obj.totalCount
              : Number(obj.count ?? 0);
          const count = typeof obj.count === 'number' ? obj.count : total;
          return { totalCount: total, count };
        }
      }
    } catch (err) {
      if (
        !(err instanceof ArrApiError) ||
        (err.statusCode !== 404 && err.statusCode !== 405 && err.statusCode !== 500)
      ) {
        throw err;
      }
      this.logger?.warning(
        'arrClient',
        `Falling back from /queue/status to /queue on ${this.appType} (HTTP ${err.statusCode})`,
        this.instanceId,
      );
    }

    const fallback = await this.requestJson('GET', '/queue', {
      params: { page: 1, pageSize: 1 },
    });
    if (!fallback || typeof fallback !== 'object' || Array.isArray(fallback)) {
      throw new ArrApiError(
        `Unexpected /queue response from ${this.appType}`,
        null,
        '/queue',
      );
    }
    const totalRecords = Number(
      (fallback as Record<string, unknown>).totalRecords ?? 0,
    );
    return { totalCount: totalRecords, count: totalRecords };
  }

  async getQueueItems(
    pageSize = 25,
  ): Promise<{ totalRecords: number; items: ActivityQueueItem[] }> {
    const data = await this.requestJson('GET', '/queue', {
      params: { page: 1, pageSize },
    });

    let rawRecords: unknown[] = [];
    let totalRecords = 0;

    if (Array.isArray(data)) {
      rawRecords = data;
      totalRecords = data.length;
    } else if (data && typeof data === 'object') {
      const obj = data as Record<string, unknown>;
      rawRecords = Array.isArray(obj.records) ? obj.records : [];
      totalRecords =
        typeof obj.totalRecords === 'number' ? obj.totalRecords : rawRecords.length;
    } else {
      throw new ArrApiError(
        `Unexpected /queue response from ${this.appType}`,
        null,
        '/queue',
      );
    }

    const items: ActivityQueueItem[] = [];
    for (const raw of rawRecords) {
      if (!raw || typeof raw !== 'object' || Array.isArray(raw)) continue;
      const rec = raw as Record<string, unknown>;
      const id = typeof rec.id === 'number' ? rec.id : items.length + 1;

      const fallbackTitle = this.extractQueueFallbackTitle(rec);
      const title =
        typeof rec.title === 'string' && rec.title.trim()
          ? rec.title.trim()
          : fallbackTitle;

      const sizeBytes =
        typeof rec.size === 'number' && Number.isFinite(rec.size) ? rec.size : null;
      const sizeLeftBytes =
        typeof rec.sizeleft === 'number' && Number.isFinite(rec.sizeleft)
          ? rec.sizeleft
          : null;

      let progressPercent: number | null = null;
      if (sizeBytes !== null && sizeBytes > 0 && sizeLeftBytes !== null) {
        const pct = ((sizeBytes - sizeLeftBytes) / sizeBytes) * 100;
        progressPercent = Math.max(0, Math.min(100, Math.round(pct * 10) / 10));
      }

      let quality: string | null = null;
      if (rec.quality && typeof rec.quality === 'object' && !Array.isArray(rec.quality)) {
        const qOuter = rec.quality as Record<string, unknown>;
        if (
          qOuter.quality &&
          typeof qOuter.quality === 'object' &&
          !Array.isArray(qOuter.quality)
        ) {
          const qName = (qOuter.quality as Record<string, unknown>).name;
          if (typeof qName === 'string' && qName.trim()) {
            quality = qName.trim();
          }
        }
      }

      const messages: string[] = [];
      if (typeof rec.errorMessage === 'string' && rec.errorMessage.trim()) {
        messages.push(rec.errorMessage.trim());
      }
      if (Array.isArray(rec.statusMessages)) {
        for (const sm of rec.statusMessages) {
          if (!sm || typeof sm !== 'object' || Array.isArray(sm)) continue;
          const smObj = sm as Record<string, unknown>;
          const smMsgs = Array.isArray(smObj.messages)
            ? smObj.messages.filter(
                (m): m is string => typeof m === 'string' && m.trim().length > 0,
              )
            : [];
          if (smMsgs.length > 0) {
            for (const m of smMsgs) {
              if (!messages.includes(m.trim())) messages.push(m.trim());
            }
          } else if (typeof smObj.title === 'string' && smObj.title.trim()) {
            const t = smObj.title.trim();
            if (!messages.includes(t)) messages.push(t);
          }
        }
      }

      items.push({
        id,
        title,
        status:
          typeof rec.status === 'string' && rec.status.trim()
            ? rec.status.trim()
            : 'unknown',
        tracked_download_status:
          typeof rec.trackedDownloadStatus === 'string' &&
          rec.trackedDownloadStatus.trim()
            ? rec.trackedDownloadStatus.trim()
            : null,
        tracked_download_state:
          typeof rec.trackedDownloadState === 'string' &&
          rec.trackedDownloadState.trim()
            ? rec.trackedDownloadState.trim()
            : null,
        progress_percent: progressPercent,
        size_bytes: sizeBytes,
        size_left_bytes: sizeLeftBytes,
        time_left:
          typeof rec.timeleft === 'string' && rec.timeleft.trim()
            ? rec.timeleft.trim()
            : null,
        protocol:
          typeof rec.protocol === 'string' && rec.protocol.trim()
            ? rec.protocol.trim()
            : null,
        download_client:
          typeof rec.downloadClient === 'string' && rec.downloadClient.trim()
            ? rec.downloadClient.trim()
            : null,
        quality,
        messages: messages.slice(0, 4),
      });
    }

    return { totalRecords, items };
  }

  private extractQueueFallbackTitle(rec: Record<string, unknown>): string {
    const nestedKeys = ['movie', 'album', 'book', 'series', 'episode', 'artist', 'author'];
    for (const key of nestedKeys) {
      const nested = rec[key];
      if (nested && typeof nested === 'object' && !Array.isArray(nested)) {
        const title = (nested as Record<string, unknown>).title;
        if (typeof title === 'string' && title.trim()) {
          return title.trim();
        }
      }
    }
    return `Queue item #${String(rec.id ?? '?')}`;
  }

  async getActiveCommands(): Promise<ActivityTaskItem[]> {
    try {
      const data = await this.requestJson('GET', '/command');
      if (!Array.isArray(data)) return [];
      const active: ActivityTaskItem[] = [];
      for (const raw of data) {
        if (!raw || typeof raw !== 'object' || Array.isArray(raw)) continue;
        const cmd = raw as Record<string, unknown>;
        const status =
          typeof cmd.status === 'string' ? cmd.status.trim().toLowerCase() : '';
        if (status !== 'queued' && status !== 'started') continue;
        active.push({
          id: typeof cmd.id === 'number' ? cmd.id : active.length + 1,
          name:
            typeof cmd.name === 'string' && cmd.name.trim()
              ? cmd.name.trim()
              : typeof cmd.commandName === 'string' && cmd.commandName.trim()
                ? cmd.commandName.trim()
                : 'Task',
          status,
          started_at:
            typeof cmd.started === 'string' && cmd.started.trim()
              ? cmd.started.trim()
              : typeof cmd.queued === 'string' && cmd.queued.trim()
                ? cmd.queued.trim()
                : null,
          message:
            typeof cmd.message === 'string' && cmd.message.trim()
              ? cmd.message.trim()
              : null,
        });
      }
      return active.slice(0, 10);
    } catch {
      return [];
    }
  }

  async postCommand(payload: Record<string, unknown>): Promise<CommandResult> {
    const data = await this.requestJson('POST', '/command', { body: payload });
    const fallbackName = String(payload.name ?? 'Search');
    if (data && typeof data === 'object' && !Array.isArray(data)) {
      const obj = data as Record<string, unknown>;
      return {
        commandName: typeof obj.name === 'string' ? obj.name : fallbackName,
        commandId: typeof obj.id === 'number' ? obj.id : null,
        status: typeof obj.status === 'string' ? obj.status : 'queued',
      };
    }
    return { commandName: fallbackName, commandId: null, status: 'queued' };
  }

  protected async fetchWantedPage(
    endpoint: string,
    options: {
      page: number;
      pageSize: number;
      sortKey?: string | null;
      sortDirection?: 'ascending' | 'descending' | null;
      extraParams?: Record<string, string | number>;
    },
  ): Promise<{ records: Record<string, unknown>[]; totalRecords: number; usedSort: boolean }> {
    const baseParams: Record<string, string | number> = {
      page: options.page,
      pageSize: options.pageSize,
      ...(options.extraParams ?? {}),
    };

    const sortedParams: Record<string, string | number> = { ...baseParams };
    let usedSort = false;
    if (options.sortKey && options.sortDirection) {
      sortedParams.sortKey = options.sortKey;
      sortedParams.sortDirection = options.sortDirection;
      usedSort = true;
    }

    let data: unknown;
    try {
      data = await this.requestJson('GET', endpoint, { params: sortedParams });
    } catch (err) {
      if (
        usedSort &&
        err instanceof ArrApiError &&
        (err.statusCode === 400 || err.statusCode === 500)
      ) {
        this.logger?.warning(
          'arrClient',
          `${this.appType} ${endpoint} rejected sortKey=${options.sortKey} (HTTP ${err.statusCode}); retrying unsorted`,
          this.instanceId,
        );
        data = await this.requestJson('GET', endpoint, { params: baseParams });
        usedSort = false;
      } else {
        throw err;
      }
    }

    if (!data || typeof data !== 'object' || Array.isArray(data)) {
      throw new ArrApiError(
        `Expected paginated object from ${this.appType} ${endpoint}`,
        null,
        endpoint,
      );
    }

    const obj = data as Record<string, unknown>;
    const rawRecords = Array.isArray(obj.records) ? obj.records : [];
    const records = rawRecords.filter(
      (r): r is Record<string, unknown> => Boolean(r) && typeof r === 'object',
    );
    const totalRecords =
      typeof obj.totalRecords === 'number' ? obj.totalRecords : records.length;

    return { records, totalRecords, usedSort };
  }

  protected async collectPaginatedWanted(
    endpoint: string,
    options: WantedQueryOptions,
    parseRecords: (records: Record<string, unknown>[]) => MediaItem[],
    extraParams?: Record<string, string | number>,
  ): Promise<MediaItem[]> {
    if (options.limit <= 0) {
      return [];
    }

    const pageSize = 50;
    const maxPages = 8;

    if (options.strategy === 'random') {
      const probe = await this.fetchWantedPage(endpoint, {
        page: 1,
        pageSize: 1,
        extraParams,
      });
      if (probe.totalRecords <= 0) {
        return [];
      }
      const totalPages = Math.max(1, Math.ceil(probe.totalRecords / pageSize));
      const candidatePages = shuffleInPlace(
        Array.from({ length: totalPages }, (_, idx) => idx + 1),
      );
      const collected: MediaItem[] = [];
      const seen = new Set<string>();

      for (const page of candidatePages.slice(0, maxPages)) {
        const res = await this.fetchWantedPage(endpoint, {
          page,
          pageSize,
          extraParams,
        });
        const parsed = shuffleInPlace(parseRecords(res.records));
        for (const item of parsed) {
          if (options.excludeIds.has(item.externalId) || seen.has(item.externalId)) {
            continue;
          }
          seen.add(item.externalId);
          collected.push(item);
          if (collected.length >= options.limit) {
            return collected;
          }
        }
      }
      return collected;
    }

    const sortDirection =
      options.strategy === 'newest_first' ? 'descending' : 'ascending';
    let usedServerSort = true;
    const collected: MediaItem[] = [];
    const seen = new Set<string>();

    for (let page = 1; page <= maxPages; page += 1) {
      const res = await this.fetchWantedPage(endpoint, {
        page,
        pageSize,
        sortKey: usedServerSort ? this.defaultSortKey : null,
        sortDirection: usedServerSort ? sortDirection : null,
        extraParams,
      });
      if (!res.usedSort) {
        usedServerSort = false;
      }
      if (res.records.length === 0) {
        break;
      }

      for (const item of parseRecords(res.records)) {
        if (options.excludeIds.has(item.externalId) || seen.has(item.externalId)) {
          continue;
        }
        seen.add(item.externalId);
        collected.push(item);
      }

      if (usedServerSort && collected.length >= options.limit) {
        break;
      }
      if (page * pageSize >= res.totalRecords) {
        break;
      }
    }

    const finalItems = usedServerSort
      ? collected
      : sortMediaItems(collected, options.strategy);
    return finalItems.slice(0, options.limit);
  }

  abstract getMissing(options: WantedQueryOptions): Promise<MediaItem[]>;
  abstract getCutoffUnmet(options: WantedQueryOptions): Promise<MediaItem[]>;
  abstract triggerSearch(item: MediaItem): Promise<CommandResult>;
}

function buildQualityRankMap(profile: Record<string, unknown>): Map<number, number> {
  const rankMap = new Map<number, number>();
  const items = Array.isArray(profile.items) ? profile.items : [];
  items.forEach((rawEntry, rank) => {
    if (!rawEntry || typeof rawEntry !== 'object') return;
    const entry = rawEntry as Record<string, unknown>;
    if (typeof entry.id === 'number') {
      rankMap.set(entry.id, rank);
    }
    if (entry.quality && typeof entry.quality === 'object') {
      const qid = (entry.quality as Record<string, unknown>).id;
      if (typeof qid === 'number') {
        rankMap.set(qid, rank);
      }
    }
    if (Array.isArray(entry.items)) {
      for (const sub of entry.items) {
        if (!sub || typeof sub !== 'object') continue;
        const subQuality = (sub as Record<string, unknown>).quality;
        if (subQuality && typeof subQuality === 'object') {
          const subId = (subQuality as Record<string, unknown>).id;
          if (typeof subId === 'number') {
            rankMap.set(subId, rank);
          }
        }
      }
    }
  });
  return rankMap;
}

function isMovieCutoffUnmet(
  movie: Record<string, unknown>,
  profilesById: Map<number, Record<string, unknown>>,
): boolean {
  if (!movie.hasFile) return false;
  const movieFile = movie.movieFile;
  if (!movieFile || typeof movieFile !== 'object') return false;
  const fileObj = movieFile as Record<string, unknown>;

  if (fileObj.qualityCutoffNotMet === true) {
    return true;
  }

  const profileId = movie.qualityProfileId;
  if (typeof profileId !== 'number') return false;
  const profile = profilesById.get(profileId);
  if (!profile || profile.upgradeAllowed !== true) return false;

  const rankMap = buildQualityRankMap(profile);
  const cutoffId = profile.cutoff;
  const outerQuality = fileObj.quality;
  const innerQuality =
    outerQuality && typeof outerQuality === 'object'
      ? (outerQuality as Record<string, unknown>).quality
      : null;
  const currentQualityId =
    innerQuality && typeof innerQuality === 'object'
      ? (innerQuality as Record<string, unknown>).id
      : null;

  if (
    typeof cutoffId === 'number' &&
    typeof currentQualityId === 'number' &&
    rankMap.has(cutoffId) &&
    rankMap.has(currentQualityId)
  ) {
    if ((rankMap.get(currentQualityId) ?? 0) < (rankMap.get(cutoffId) ?? 0)) {
      return true;
    }
  }

  if (
    typeof profile.cutoffFormatScore === 'number' &&
    typeof fileObj.customFormatScore === 'number' &&
    fileObj.customFormatScore < profile.cutoffFormatScore
  ) {
    return true;
  }

  return false;
}

function extractMovieSortDate(movie: Record<string, unknown>): number | null {
  for (const field of [
    'digitalRelease',
    'physicalRelease',
    'inCinemas',
    'releaseDate',
    'added',
  ]) {
    const parsed = parseIsoTimestamp(movie[field]);
    if (parsed !== null) return parsed;
  }
  if (typeof movie.year === 'number' && movie.year >= 1880 && movie.year <= 2200) {
    return Date.UTC(movie.year, 0, 1);
  }
  return null;
}

export class RadarrClient extends BaseArrClient {
  readonly appType: AppType = 'radarr';
  readonly defaultApiVersion: ApiVersion = 'v3';
  protected readonly itemMediaType: MediaType = 'movie';

  constructor(config: BaseClientConfig) {
    super(config, 'v3');
  }

  protected async getAllMovies(): Promise<Record<string, unknown>[]> {
    const data = await this.requestJson('GET', '/movie');
    if (!Array.isArray(data)) {
      throw new ArrApiError(
        `Expected movie list from ${this.appType} /movie`,
        null,
        '/movie',
      );
    }
    return data.filter(
      (item): item is Record<string, unknown> => Boolean(item) && typeof item === 'object',
    );
  }

  protected async getQualityProfiles(): Promise<Map<number, Record<string, unknown>>> {
    const data = await this.requestJson('GET', '/qualityprofile');
    if (!Array.isArray(data)) {
      throw new ArrApiError(
        `Expected profile list from ${this.appType} /qualityprofile`,
        null,
        '/qualityprofile',
      );
    }
    const map = new Map<number, Record<string, unknown>>();
    for (const item of data) {
      if (item && typeof item === 'object' && typeof (item as Record<string, unknown>).id === 'number') {
        map.set((item as Record<string, unknown>).id as number, item as Record<string, unknown>);
      }
    }
    return map;
  }

  protected toMovieMediaItem(movie: Record<string, unknown>): MediaItem | null {
    const rawId = movie.id;
    if (typeof rawId !== 'number') return null;
    const baseTitle =
      typeof movie.title === 'string' && movie.title.trim()
        ? movie.title.trim()
        : `Movie #${rawId}`;
    const year = typeof movie.year === 'number' && movie.year > 0 ? ` (${movie.year})` : '';
    return {
      externalId: String(rawId),
      mediaType: this.itemMediaType,
      title: `${baseTitle}${year}`,
      sortDate: extractMovieSortDate(movie),
      rawId,
      parentId: null,
      seasonNumber: null,
    };
  }

  async getMissing(options: WantedQueryOptions): Promise<MediaItem[]> {
    if (options.limit <= 0) return [];
    const movies = await this.getAllMovies();
    const candidates: MediaItem[] = [];

    for (const movie of movies) {
      if (options.monitoredOnly && movie.monitored !== true) continue;
      if (movie.hasFile === true) continue;
      if (options.skipUnreleased && movie.isAvailable === false) continue;

      const item = this.toMovieMediaItem(movie);
      if (!item || options.excludeIds.has(item.externalId)) continue;
      candidates.push(item);
    }

    return sortMediaItems(candidates, options.strategy).slice(0, options.limit);
  }

  async getCutoffUnmet(options: WantedQueryOptions): Promise<MediaItem[]> {
    if (options.limit <= 0) return [];
    const [movies, profiles] = await Promise.all([
      this.getAllMovies(),
      this.getQualityProfiles(),
    ]);
    const candidates: MediaItem[] = [];

    for (const movie of movies) {
      if (options.monitoredOnly && movie.monitored !== true) continue;
      if (!isMovieCutoffUnmet(movie, profiles)) continue;

      const item = this.toMovieMediaItem(movie);
      if (!item || options.excludeIds.has(item.externalId)) continue;
      candidates.push(item);
    }

    return sortMediaItems(candidates, options.strategy).slice(0, options.limit);
  }

  async triggerSearch(item: MediaItem): Promise<CommandResult> {
    if (item.rawId === null) {
      throw new ArrApiError(
        `Cannot trigger MoviesSearch without numeric ID for ${item.title}`,
        null,
        '/command',
      );
    }
    return this.postCommand({ name: 'MoviesSearch', movieIds: [item.rawId] });
  }

  async triggerMovieSearchById(movieId: number): Promise<CommandResult> {
    if (!Number.isSafeInteger(movieId) || movieId <= 0) {
      throw new ArrApiError('Invalid Radarr movie ID for MoviesSearch', 400, '/command');
    }
    return this.postCommand({ name: 'MoviesSearch', movieIds: [movieId] });
  }

  async getRootFolders(): Promise<RootFolderOption[]> {
    const data = await this.requestJson('GET', '/rootfolder');
    if (!Array.isArray(data)) {
      throw new ArrApiError(
        `Expected root folder list from ${this.appType} /rootfolder`,
        null,
        '/rootfolder',
      );
    }
    const folders: RootFolderOption[] = [];
    for (const raw of data) {
      if (!raw || typeof raw !== 'object' || Array.isArray(raw)) continue;
      const obj = raw as Record<string, unknown>;
      const id = typeof obj.id === 'number' ? obj.id : folders.length + 1;
      const folderPath = typeof obj.path === 'string' ? obj.path.trim() : '';
      if (!folderPath) continue;
      folders.push({
        id,
        path: folderPath,
        free_space_bytes:
          typeof obj.freeSpace === 'number' && Number.isFinite(obj.freeSpace)
            ? obj.freeSpace
            : null,
        accessible: obj.accessible !== false,
      });
    }
    return folders;
  }

  async getQualityProfileOptions(): Promise<QualityProfileOption[]> {
    const data = await this.requestJson('GET', '/qualityprofile');
    if (!Array.isArray(data)) {
      throw new ArrApiError(
        `Expected profile list from ${this.appType} /qualityprofile`,
        null,
        '/qualityprofile',
      );
    }
    const profiles: QualityProfileOption[] = [];
    for (const raw of data) {
      if (!raw || typeof raw !== 'object' || Array.isArray(raw)) continue;
      const obj = raw as Record<string, unknown>;
      if (typeof obj.id !== 'number') continue;
      const name =
        typeof obj.name === 'string' && obj.name.trim()
          ? obj.name.trim()
          : `Profile #${obj.id}`;
      profiles.push({ id: obj.id, name });
    }
    return profiles;
  }

  protected sanitizeHttpUrl(raw: unknown): string | null {
    if (typeof raw !== 'string') return null;
    const trimmed = raw.trim();
    if (!trimmed) return null;
    try {
      const parsed = new URL(trimmed);
      if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
        return null;
      }
      return parsed.toString();
    } catch {
      return null;
    }
  }

  private extractPosterUrl(movie: Record<string, unknown>): string | null {
    const direct = this.sanitizeHttpUrl(movie.remotePoster);
    if (direct) return direct;
    if (Array.isArray(movie.images)) {
      for (const rawImg of movie.images) {
        if (!rawImg || typeof rawImg !== 'object' || Array.isArray(rawImg)) continue;
        const img = rawImg as Record<string, unknown>;
        const coverType =
          typeof img.coverType === 'string' ? img.coverType.toLowerCase() : '';
        if (coverType === 'poster') {
          const remote = this.sanitizeHttpUrl(img.remoteUrl);
          if (remote) return remote;
        }
      }
    }
    return null;
  }

  private extractRating(movie: Record<string, unknown>): number | null {
    const ratings = movie.ratings;
    if (!ratings || typeof ratings !== 'object' || Array.isArray(ratings)) return null;
    const r = ratings as Record<string, unknown>;
    const candidates: unknown[] = [
      r.imdb && typeof r.imdb === 'object' ? (r.imdb as Record<string, unknown>).value : null,
      r.tmdb && typeof r.tmdb === 'object' ? (r.tmdb as Record<string, unknown>).value : null,
      r.value,
    ];
    for (const val of candidates) {
      if (typeof val === 'number' && Number.isFinite(val) && val > 0) {
        return Math.round(val * 10) / 10;
      }
    }
    return null;
  }

  protected extractMovieFileInfo(movie: Record<string, unknown>): {
    hasFile: boolean;
    fileQuality: string | null;
    sizeOnDiskBytes: number | null;
    hasMovieFileObject: boolean;
  } {
    const movieFileObj =
      movie.movieFile && typeof movie.movieFile === 'object' && !Array.isArray(movie.movieFile)
        ? (movie.movieFile as Record<string, unknown>)
        : null;

    let fileQuality: string | null = null;
    if (movieFileObj && movieFileObj.quality && typeof movieFileObj.quality === 'object') {
      const outerQuality = movieFileObj.quality as Record<string, unknown>;
      if (outerQuality.quality && typeof outerQuality.quality === 'object') {
        const innerName = (outerQuality.quality as Record<string, unknown>).name;
        if (typeof innerName === 'string' && innerName.trim()) {
          fileQuality = innerName.trim();
        }
      } else if (typeof outerQuality.name === 'string' && outerQuality.name.trim()) {
        fileQuality = outerQuality.name.trim();
      }
    }

    const fileSize =
      movieFileObj &&
      typeof movieFileObj.size === 'number' &&
      Number.isFinite(movieFileObj.size) &&
      movieFileObj.size > 0
        ? movieFileObj.size
        : null;
    const diskSize =
      typeof movie.sizeOnDisk === 'number' &&
      Number.isFinite(movie.sizeOnDisk) &&
      movie.sizeOnDisk > 0
        ? movie.sizeOnDisk
        : null;
    const sizeOnDiskBytes = fileSize ?? diskSize;

    const hasFile =
      movie.hasFile === true ||
      movieFileObj !== null ||
      (sizeOnDiskBytes !== null && sizeOnDiskBytes > 0);

    return {
      hasFile,
      fileQuality,
      sizeOnDiskBytes,
      hasMovieFileObject: movieFileObj !== null,
    };
  }

  protected async getMovieById(movieId: number): Promise<Record<string, unknown> | null> {
    const data = await this.requestJson('GET', `/movie/${movieId}`);
    if (!data || typeof data !== 'object' || Array.isArray(data)) {
      return null;
    }
    return data as Record<string, unknown>;
  }

  async lookupMovies(term: string): Promise<MovieLookupItem[]> {
    const trimmed = term.trim();
    if (!trimmed) return [];

    const data = await this.requestJson('GET', '/movie/lookup', {
      params: { term: trimmed },
    });
    if (!Array.isArray(data)) {
      throw new ArrApiError(
        `Expected movie lookup array from ${this.appType} /movie/lookup`,
        null,
        '/movie/lookup',
      );
    }

    const results: MovieLookupItem[] = [];
    const seenTmdb = new Set<number>();

    for (const raw of data) {
      if (!raw || typeof raw !== 'object' || Array.isArray(raw)) continue;
      const movie = raw as Record<string, unknown>;
      const tmdbId = movie.tmdbId;
      if (typeof tmdbId !== 'number' || !Number.isSafeInteger(tmdbId) || tmdbId <= 0) {
        continue;
      }
      if (seenTmdb.has(tmdbId)) continue;
      seenTmdb.add(tmdbId);

      const title =
        typeof movie.title === 'string' && movie.title.trim()
          ? movie.title.trim()
          : `TMDB #${tmdbId}`;
      const originalTitle =
        typeof movie.originalTitle === 'string' &&
        movie.originalTitle.trim() &&
        movie.originalTitle.trim().toLowerCase() !== title.toLowerCase()
          ? movie.originalTitle.trim()
          : null;
      const year =
        typeof movie.year === 'number' && movie.year >= 1880 && movie.year <= 2200
          ? movie.year
          : null;
      const overview =
        typeof movie.overview === 'string' && movie.overview.trim()
          ? movie.overview.trim()
          : null;
      const runtime =
        typeof movie.runtime === 'number' && Number.isFinite(movie.runtime) && movie.runtime > 0
          ? Math.round(movie.runtime)
          : null;
      const studio =
        typeof movie.studio === 'string' && movie.studio.trim() ? movie.studio.trim() : null;
      const genres = Array.isArray(movie.genres)
        ? movie.genres
            .filter((g): g is string => typeof g === 'string' && g.trim().length > 0)
            .map((g) => g.trim())
            .slice(0, 4)
        : [];
      const status =
        typeof movie.status === 'string' && movie.status.trim() ? movie.status.trim() : null;
      const imdbId =
        typeof movie.imdbId === 'string' && movie.imdbId.trim() ? movie.imdbId.trim() : null;

      const libraryId =
        typeof movie.id === 'number' && Number.isSafeInteger(movie.id) && movie.id > 0
          ? movie.id
          : null;
      const inLibrary = libraryId !== null;
      const qualityProfileId =
        typeof movie.qualityProfileId === 'number' && movie.qualityProfileId > 0
          ? movie.qualityProfileId
          : null;
      const moviePath =
        typeof movie.path === 'string' && movie.path.trim() ? movie.path.trim() : null;
      const fileInfo = inLibrary ? this.extractMovieFileInfo(movie) : null;

      results.push({
        tmdb_id: tmdbId,
        imdb_id: imdbId,
        title,
        original_title: originalTitle,
        year,
        overview,
        runtime_minutes: runtime,
        studio,
        genres,
        status,
        rating: this.extractRating(movie),
        poster_url: this.extractPosterUrl(movie),
        in_library: inLibrary,
        library_movie_id: libraryId,
        has_file: Boolean(fileInfo?.hasFile),
        monitored: inLibrary && movie.monitored === true,
        quality_profile_id: qualityProfileId,
        path: moviePath,
        file_quality: fileInfo?.fileQuality ?? null,
        size_on_disk_bytes: fileInfo?.sizeOnDiskBytes ?? null,
        cutoff_met: null,
      });

      if (results.length >= 30) break;
    }

    // Radarr's /movie/lookup omits movieFile & hasFile for existing library movies.
    // Hydrate only the matched library IDs in small parallel batches and check quality profiles.
    const matchedIds = Array.from(
      new Set(
        results
          .map((item) => item.library_movie_id)
          .filter((id): id is number => id !== null && id > 0),
      ),
    );

    if (matchedIds.length > 0) {
      const profilesPromise = this.getQualityProfiles().catch(() => null);
      const hydratedById = new Map<number, Record<string, unknown>>();

      const batchSize = 6;
      for (let idx = 0; idx < matchedIds.length; idx += batchSize) {
        const chunk = matchedIds.slice(idx, idx + batchSize);
        const settled = await Promise.allSettled(
          chunk.map(async (movieId) => ({
            movieId,
            record: await this.getMovieById(movieId),
          })),
        );
        for (const outcome of settled) {
          if (outcome.status === 'fulfilled' && outcome.value.record) {
            hydratedById.set(outcome.value.movieId, outcome.value.record);
          }
        }
      }

      const profilesById = await profilesPromise;

      for (const item of results) {
        if (item.library_movie_id === null) continue;
        const fullMovie = hydratedById.get(item.library_movie_id);
        if (!fullMovie) continue;

        const fileInfo = this.extractMovieFileInfo(fullMovie);
        item.has_file = fileInfo.hasFile;
        item.file_quality = fileInfo.fileQuality;
        item.size_on_disk_bytes = fileInfo.sizeOnDiskBytes;

        if (typeof fullMovie.monitored === 'boolean') {
          item.monitored = fullMovie.monitored;
        }
        if (typeof fullMovie.qualityProfileId === 'number' && fullMovie.qualityProfileId > 0) {
          item.quality_profile_id = fullMovie.qualityProfileId;
        }
        if (typeof fullMovie.path === 'string' && fullMovie.path.trim()) {
          item.path = fullMovie.path.trim();
        }

        if (fileInfo.hasFile && fileInfo.hasMovieFileObject) {
          const movieFileObj = fullMovie.movieFile as Record<string, unknown>;
          if (profilesById) {
            item.cutoff_met = !isMovieCutoffUnmet(fullMovie, profilesById);
          } else if (typeof movieFileObj.qualityCutoffNotMet === 'boolean') {
            item.cutoff_met = !movieFileObj.qualityCutoffNotMet;
          } else {
            item.cutoff_met = null;
          }
        } else {
          item.cutoff_met = null;
        }
      }
    }

    return results;
  }

  async addMovie(input: AddMovieRequestInput): Promise<AddedMovieResult> {
    if (!Number.isSafeInteger(input.tmdb_id) || input.tmdb_id <= 0) {
      throw new ArrApiError('A valid numeric TMDB ID is required.', 400, '/movie');
    }

    // Look up canonical metadata from Radarr so we never trust arbitrary client payloads
    const lookupRaw = await this.requestJson('GET', '/movie/lookup/tmdb', {
      params: { tmdbId: input.tmdb_id },
    });
    if (!lookupRaw || typeof lookupRaw !== 'object' || Array.isArray(lookupRaw)) {
      throw new ArrApiError(
        `Could not find movie TMDB #${input.tmdb_id} via Radarr lookup.`,
        404,
        '/movie/lookup/tmdb',
      );
    }

    const lookedUp = lookupRaw as Record<string, unknown>;
    if (typeof lookedUp.id === 'number' && lookedUp.id > 0) {
      throw new ArrApiError(
        `"${String(lookedUp.title ?? `TMDB #${input.tmdb_id}`)}" is already in your Radarr library.`,
        409,
        '/movie',
      );
    }

    const title =
      typeof lookedUp.title === 'string' && lookedUp.title.trim()
        ? lookedUp.title.trim()
        : `TMDB #${input.tmdb_id}`;

    const payload: Record<string, unknown> = {
      title,
      tmdbId: input.tmdb_id,
      qualityProfileId: input.quality_profile_id,
      rootFolderPath: input.root_folder_path.trim(),
      monitored: input.monitored,
      minimumAvailability: input.minimum_availability,
      addOptions: {
        searchForMovie: input.search_on_add,
      },
    };

    if (typeof lookedUp.titleSlug === 'string' && lookedUp.titleSlug.trim()) {
      payload.titleSlug = lookedUp.titleSlug.trim();
    }
    if (typeof lookedUp.year === 'number' && lookedUp.year > 0) {
      payload.year = lookedUp.year;
    }
    if (typeof lookedUp.imdbId === 'string' && lookedUp.imdbId.trim()) {
      payload.imdbId = lookedUp.imdbId.trim();
    }
    if (Array.isArray(lookedUp.images)) {
      payload.images = lookedUp.images;
    }

    const createdRaw = await this.requestJson('POST', '/movie', { body: payload });
    if (!createdRaw || typeof createdRaw !== 'object' || Array.isArray(createdRaw)) {
      throw new ArrApiError(
        `Unexpected response from ${this.appType} when adding "${title}"`,
        null,
        '/movie',
      );
    }

    const created = createdRaw as Record<string, unknown>;
    const createdId = typeof created.id === 'number' ? created.id : 0;
    const createdYear =
      typeof created.year === 'number' && created.year >= 1880 && created.year <= 2200
        ? created.year
        : typeof lookedUp.year === 'number'
          ? lookedUp.year
          : null;

    return {
      library_movie_id: createdId,
      tmdb_id: input.tmdb_id,
      title:
        typeof created.title === 'string' && created.title.trim()
          ? created.title.trim()
          : title,
      year: createdYear,
      monitored: created.monitored === true,
      has_file: created.hasFile === true,
      search_triggered: input.search_on_add,
    };
  }
}

export class SonarrClient extends BaseArrClient {
  readonly appType: AppType = 'sonarr';
  readonly defaultApiVersion: ApiVersion = 'v3';
  readonly defaultSortKey = 'airDateUtc';
  private readonly searchTarget: 'smart_backfill' | 'episode' | 'season' | 'series';
  private readonly smartSeasonMinEpisodes: number;
  private readonly smartSeasonMinPercent: number;
  private readonly seriesEpisodesCache = new Map<number, Record<string, unknown>[]>();

  constructor(
    config: BaseClientConfig & {
      searchMode?: SonarrSearchMode;
      searchTarget?: SearchTarget;
      smartSeasonMinEpisodes?: number;
      smartSeasonMinPercent?: number;
    },
  ) {
    super(config, 'v3');
    if (
      config.searchTarget === 'smart_backfill' ||
      config.searchTarget === 'episode' ||
      config.searchTarget === 'season' ||
      config.searchTarget === 'series'
    ) {
      this.searchTarget = config.searchTarget;
    } else {
      this.searchTarget = config.searchMode ?? 'episode';
    }
    this.smartSeasonMinEpisodes = Math.max(
      0,
      Math.min(50, Math.floor(config.smartSeasonMinEpisodes ?? 3)),
    );
    this.smartSeasonMinPercent = Math.max(
      0,
      Math.min(100, Math.floor(config.smartSeasonMinPercent ?? 50)),
    );
  }

  private buildEpisodeItem(
    ep: Record<string, unknown>,
    fallbackSeriesTitle?: string,
  ): MediaItem | null {
    const epId = ep.id;
    if (typeof epId !== 'number') return null;
    const series =
      ep.series && typeof ep.series === 'object'
        ? (ep.series as Record<string, unknown>)
        : {};
    const seriesTitle =
      typeof series.title === 'string' && series.title.trim()
        ? series.title.trim()
        : fallbackSeriesTitle && fallbackSeriesTitle.trim()
          ? fallbackSeriesTitle.trim()
          : `Series #${String(ep.seriesId ?? '?')}`;
    const seasonNum = typeof ep.seasonNumber === 'number' ? ep.seasonNumber : 0;
    const epNum = typeof ep.episodeNumber === 'number' ? ep.episodeNumber : 0;
    const epTitle = typeof ep.title === 'string' ? ep.title.trim() : '';

    const code = `S${String(seasonNum).padStart(2, '0')}E${String(epNum).padStart(2, '0')}`;
    const label = epTitle ? `${seriesTitle} - ${code} - ${epTitle}` : `${seriesTitle} - ${code}`;

    return {
      externalId: String(epId),
      mediaType: 'episode',
      title: label,
      sortDate: parseIsoTimestamp(ep.airDateUtc ?? ep.airDate),
      rawId: epId,
      parentId: typeof ep.seriesId === 'number' ? String(ep.seriesId) : null,
      seasonNumber: seasonNum,
    };
  }

  private parseRecords(records: Record<string, unknown>[]): MediaItem[] {
    if (this.searchTarget === 'series') {
      const grouped = new Map<string, MediaItem>();
      for (const ep of records) {
        const seriesId = ep.seriesId;
        if (typeof seriesId !== 'number') continue;
        const key = `series:${seriesId}`;
        const airMs = parseIsoTimestamp(ep.airDateUtc ?? ep.airDate);
        const existing = grouped.get(key);
        if (existing) {
          if (airMs !== null && (existing.sortDate === null || airMs > existing.sortDate)) {
            existing.sortDate = airMs;
          }
          continue;
        }
        const series =
          ep.series && typeof ep.series === 'object'
            ? (ep.series as Record<string, unknown>)
            : {};
        const seriesTitle =
          typeof series.title === 'string' && series.title.trim()
            ? series.title.trim()
            : `Series #${seriesId}`;

        grouped.set(key, {
          externalId: key,
          mediaType: 'series',
          title: seriesTitle,
          sortDate: airMs,
          rawId: seriesId,
          parentId: String(seriesId),
          seasonNumber: null,
        });
      }
      return Array.from(grouped.values());
    }

    if (this.searchTarget === 'season') {
      const grouped = new Map<string, MediaItem>();
      for (const ep of records) {
        const seriesId = ep.seriesId;
        const seasonNum = ep.seasonNumber;
        if (typeof seriesId !== 'number' || typeof seasonNum !== 'number') continue;
        if (seasonNum === 0) continue; // Skip Specials in SeasonSearch mode

        const key = `series:${seriesId}:season:${seasonNum}`;
        const airMs = parseIsoTimestamp(ep.airDateUtc ?? ep.airDate);
        const existing = grouped.get(key);
        if (existing) {
          if (airMs !== null && (existing.sortDate === null || airMs > existing.sortDate)) {
            existing.sortDate = airMs;
          }
          continue;
        }

        const series =
          ep.series && typeof ep.series === 'object'
            ? (ep.series as Record<string, unknown>)
            : {};
        const seriesTitle =
          typeof series.title === 'string' && series.title.trim()
            ? series.title.trim()
            : `Series #${seriesId}`;

        grouped.set(key, {
          externalId: key,
          mediaType: 'season',
          title: `${seriesTitle} - Season ${String(seasonNum).padStart(2, '0')}`,
          sortDate: airMs,
          rawId: null,
          parentId: String(seriesId),
          seasonNumber: seasonNum,
        });
      }
      return Array.from(grouped.values());
    }

    const items: MediaItem[] = [];
    for (const ep of records) {
      const item = this.buildEpisodeItem(ep);
      if (item) items.push(item);
    }
    return items;
  }

  private wantedParams(monitoredOnly: boolean): Record<string, string> {
    const params: Record<string, string> = { includeSeries: 'true' };
    if (monitoredOnly) params.monitored = 'true';
    return params;
  }

  private async getSeriesEpisodes(seriesId: number): Promise<Record<string, unknown>[]> {
    const cached = this.seriesEpisodesCache.get(seriesId);
    if (cached) return cached;

    const data = await this.requestJson('GET', '/episode', {
      params: { seriesId, includeEpisodeFile: 'true' },
    });
    if (!Array.isArray(data)) {
      throw new ArrApiError(
        `Expected episode array from sonarr /episode?seriesId=${seriesId}`,
        null,
        '/episode',
      );
    }
    const episodes = data.filter(
      (item): item is Record<string, unknown> =>
        Boolean(item) && typeof item === 'object' && !Array.isArray(item),
    );
    this.seriesEpisodesCache.set(seriesId, episodes);
    return episodes;
  }

  private async collectRawWantedSeedRecords(
    endpoint: string,
    options: WantedQueryOptions,
    desiredRecords: number,
  ): Promise<Record<string, unknown>[]> {
    const pageSize = 50;
    const maxPages = 8;
    const extraParams = this.wantedParams(options.monitoredOnly);

    if (options.strategy === 'random') {
      const probe = await this.fetchWantedPage(endpoint, {
        page: 1,
        pageSize: 1,
        extraParams,
      });
      if (probe.totalRecords <= 0) return [];
      const totalPages = Math.max(1, Math.ceil(probe.totalRecords / pageSize));
      const candidatePages = shuffleInPlace(
        Array.from({ length: totalPages }, (_, idx) => idx + 1),
      );
      const collected: Record<string, unknown>[] = [];
      for (const page of candidatePages.slice(0, maxPages)) {
        const res = await this.fetchWantedPage(endpoint, {
          page,
          pageSize,
          extraParams,
        });
        collected.push(...shuffleInPlace([...res.records]));
        if (collected.length >= desiredRecords) break;
      }
      return collected;
    }

    const sortDirection =
      options.strategy === 'newest_first' ? 'descending' : 'ascending';
    let usedServerSort = true;
    const collected: Record<string, unknown>[] = [];

    for (let page = 1; page <= maxPages; page += 1) {
      const res = await this.fetchWantedPage(endpoint, {
        page,
        pageSize,
        sortKey: usedServerSort ? this.defaultSortKey : null,
        sortDirection: usedServerSort ? sortDirection : null,
        extraParams,
      });
      if (!res.usedSort) {
        usedServerSort = false;
      }
      if (res.records.length === 0) break;
      collected.push(...res.records);
      if (usedServerSort && collected.length >= desiredRecords) break;
      if (page * pageSize >= res.totalRecords) break;
    }

    if (!usedServerSort) {
      collected.sort((a, b) => {
        const aMs = parseIsoTimestamp(a.airDateUtc ?? a.airDate);
        const bMs = parseIsoTimestamp(b.airDateUtc ?? b.airDate);
        if (aMs === null && bMs === null) return 0;
        if (aMs === null) return 1;
        if (bMs === null) return -1;
        return options.strategy === 'newest_first' ? bMs - aMs : aMs - bMs;
      });
    }

    return collected;
  }

  private async resolveSmartCandidateForSeries(params: {
    seriesId: number;
    seriesTitle: string;
    seedEp: Record<string, unknown>;
    cutoffSeedIds: Set<number>;
    passType: 'missing' | 'cutoff';
    options: WantedQueryOptions;
    pickedKeys: Set<string>;
  }): Promise<MediaItem | null> {
    const {
      seriesId,
      seriesTitle,
      seedEp,
      cutoffSeedIds,
      passType,
      options,
      pickedKeys,
    } = params;

    let allEpisodes: Record<string, unknown>[];
    try {
      allEpisodes = await this.getSeriesEpisodes(seriesId);
    } catch (err) {
      const detail = err instanceof Error ? err.message : String(err);
      this.logger?.warning(
        'hunter',
        `Smart Backfill: failed to load episodes for "${seriesTitle}" (seriesId=${seriesId}): ${detail}; falling back to seed episode`,
        this.instanceId,
      );
      const fallback = this.buildEpisodeItem(seedEp, seriesTitle);
      if (
        fallback &&
        !options.excludeIds.has(fallback.externalId) &&
        !pickedKeys.has(fallback.externalId)
      ) {
        pickedKeys.add(fallback.externalId);
        return fallback;
      }
      return null;
    }

    const nowMs = Date.now();
    const seasonsMap = new Map<
      number,
      { eligibleTotal: number; neededEps: Record<string, unknown>[] }
    >();

    for (const ep of allEpisodes) {
      const seasonNum = ep.seasonNumber;
      if (typeof seasonNum !== 'number' || seasonNum < 1) continue; // Skip Season 0 (Specials)
      if (options.monitoredOnly && ep.monitored !== true) continue;

      const hasFile = ep.hasFile === true;
      if (passType === 'missing' && options.skipUnreleased && !hasFile) {
        const airMs = parseIsoTimestamp(ep.airDateUtc ?? ep.airDate);
        if (airMs === null || airMs > nowMs) continue;
      }

      let bucket = seasonsMap.get(seasonNum);
      if (!bucket) {
        bucket = { eligibleTotal: 0, neededEps: [] };
        seasonsMap.set(seasonNum, bucket);
      }
      bucket.eligibleTotal += 1;

      if (passType === 'missing') {
        if (!hasFile) {
          bucket.neededEps.push(ep);
        }
      } else {
        const epFile =
          ep.episodeFile && typeof ep.episodeFile === 'object'
            ? (ep.episodeFile as Record<string, unknown>)
            : null;
        const epId = typeof ep.id === 'number' ? ep.id : -1;
        const cutoffNotMet =
          hasFile &&
          (epFile?.qualityCutoffNotMet === true || cutoffSeedIds.has(epId));
        if (cutoffNotMet) {
          bucket.neededEps.push(ep);
        }
      }
    }

    const sortedSeasons = Array.from(seasonsMap.keys()).sort((a, b) => a - b);
    const seedSeason =
      typeof seedEp.seasonNumber === 'number' ? seedEp.seasonNumber : null;
    const seedEpNum =
      typeof seedEp.episodeNumber === 'number' ? seedEp.episodeNumber : null;
    const seedCode =
      seedSeason !== null && seedEpNum !== null
        ? `S${String(seedSeason).padStart(2, '0')}E${String(seedEpNum).padStart(2, '0')}`
        : null;
    const passNoun = passType === 'missing' ? 'missing' : 'below cutoff';

    for (const seasonNum of sortedSeasons) {
      const bucket = seasonsMap.get(seasonNum);
      if (!bucket || bucket.neededEps.length === 0) continue;

      const seasonKey = `series:${seriesId}:season:${seasonNum}`;
      if (options.excludeIds.has(seasonKey) || pickedKeys.has(seasonKey)) {
        continue;
      }

      const neededCount = bucket.neededEps.length;
      const eligibleTotal = Math.max(1, bucket.eligibleTotal);
      const neededPct = Math.round((neededCount / eligibleTotal) * 100);
      const meetsCount =
        this.smartSeasonMinEpisodes > 0 && neededCount >= this.smartSeasonMinEpisodes;
      const meetsPct =
        this.smartSeasonMinPercent > 0 && neededPct >= this.smartSeasonMinPercent;

      const seasonLabel = `S${String(seasonNum).padStart(2, '0')}`;
      const pivotNote =
        seedSeason !== null && seedSeason !== seasonNum && seedCode
          ? `pivoted from ${seedCode} -> earliest incomplete ${seasonLabel}`
          : `checked ${seasonLabel}`;

      if (meetsCount || meetsPct) {
        let sortDate: number | null = null;
        for (const ep of bucket.neededEps) {
          const airMs = parseIsoTimestamp(ep.airDateUtc ?? ep.airDate);
          if (airMs !== null && (sortDate === null || airMs < sortDate)) {
            sortDate = airMs;
          }
        }
        const item: MediaItem = {
          externalId: seasonKey,
          mediaType: 'season',
          title: `${seriesTitle} - Season ${String(seasonNum).padStart(2, '0')}`,
          sortDate,
          rawId: null,
          parentId: String(seriesId),
          seasonNumber: seasonNum,
        };
        pickedKeys.add(seasonKey);
        this.logger?.info(
          'hunter',
          `Smart Backfill (${passType}): "${seriesTitle}" ${pivotNote} (${neededCount}/${eligibleTotal} eps, ${neededPct}% ${passNoun}) -> escalated to SeasonSearch`,
          this.instanceId,
        );
        return item;
      }

      // Below SeasonSearch threshold: pick the earliest non-cooldown episode in this season
      const orderedEps = [...bucket.neededEps].sort((a, b) => {
        const aNum = typeof a.episodeNumber === 'number' ? a.episodeNumber : 0;
        const bNum = typeof b.episodeNumber === 'number' ? b.episodeNumber : 0;
        return aNum - bNum;
      });

      for (const ep of orderedEps) {
        const item = this.buildEpisodeItem(ep, seriesTitle);
        if (!item) continue;
        if (options.excludeIds.has(item.externalId) || pickedKeys.has(item.externalId)) {
          continue;
        }
        pickedKeys.add(item.externalId);
        const epNum = typeof ep.episodeNumber === 'number' ? ep.episodeNumber : 0;
        const targetCode = `${seasonLabel}E${String(epNum).padStart(2, '0')}`;
        const epPivotNote =
          seedCode && seedCode !== targetCode
            ? `pivoted from ${seedCode} -> ${targetCode}`
            : `selected ${targetCode}`;
        this.logger?.info(
          'hunter',
          `Smart Backfill (${passType}): "${seriesTitle}" ${epPivotNote} (${neededCount}/${eligibleTotal} eps, ${neededPct}% ${passNoun}) -> EpisodeSearch`,
          this.instanceId,
        );
        return item;
      }
    }

    // Fallback: if all regular seasons are complete/cooled down and seed is a Special (S00), allow it
    if (seedSeason === 0) {
      const fallback = this.buildEpisodeItem(seedEp, seriesTitle);
      if (
        fallback &&
        !options.excludeIds.has(fallback.externalId) &&
        !pickedKeys.has(fallback.externalId)
      ) {
        pickedKeys.add(fallback.externalId);
        return fallback;
      }
    }

    return null;
  }

  private async collectSmartBackfill(
    endpoint: string,
    passType: 'missing' | 'cutoff',
    options: WantedQueryOptions,
  ): Promise<MediaItem[]> {
    if (options.limit <= 0) return [];

    const desiredSeeds = Math.max(options.limit * 10, 50);
    const seedRecords = await this.collectRawWantedSeedRecords(
      endpoint,
      options,
      desiredSeeds,
    );
    if (seedRecords.length === 0) return [];

    // Group seed records by seriesId in strategy order, while tracking cutoff seed episode IDs
    const seriesOrder: {
      seriesId: number;
      seriesTitle: string;
      seedEp: Record<string, unknown>;
    }[] = [];
    const seenSeries = new Set<number>();
    const cutoffSeedIdsBySeries = new Map<number, Set<number>>();

    for (const ep of seedRecords) {
      const seriesId = ep.seriesId;
      if (typeof seriesId !== 'number') continue;
      if (typeof ep.id === 'number') {
        let idSet = cutoffSeedIdsBySeries.get(seriesId);
        if (!idSet) {
          idSet = new Set<number>();
          cutoffSeedIdsBySeries.set(seriesId, idSet);
        }
        idSet.add(ep.id);
      }
      if (!seenSeries.has(seriesId)) {
        seenSeries.add(seriesId);
        const series =
          ep.series && typeof ep.series === 'object'
            ? (ep.series as Record<string, unknown>)
            : {};
        const seriesTitle =
          typeof series.title === 'string' && series.title.trim()
            ? series.title.trim()
            : `Series #${seriesId}`;
        seriesOrder.push({ seriesId, seriesTitle, seedEp: ep });
      }
    }

    const picked: MediaItem[] = [];
    const pickedKeys = new Set<string>();
    const exhaustedSeries = new Set<number>();

    // Round-robin over candidate series so batches spread across shows first,
    // while still filling remaining batch slots if a single show has multiple incomplete seasons.
    while (picked.length < options.limit && exhaustedSeries.size < seriesOrder.length) {
      let progress = false;
      for (const entry of seriesOrder) {
        if (picked.length >= options.limit) break;
        if (exhaustedSeries.has(entry.seriesId)) continue;

        const candidate = await this.resolveSmartCandidateForSeries({
          seriesId: entry.seriesId,
          seriesTitle: entry.seriesTitle,
          seedEp: entry.seedEp,
          cutoffSeedIds: cutoffSeedIdsBySeries.get(entry.seriesId) ?? new Set<number>(),
          passType,
          options,
          pickedKeys,
        });

        if (candidate) {
          picked.push(candidate);
          progress = true;
        } else {
          exhaustedSeries.add(entry.seriesId);
        }
      }
      if (!progress) break;
    }

    return picked;
  }

  async getMissing(options: WantedQueryOptions): Promise<MediaItem[]> {
    if (this.searchTarget === 'smart_backfill') {
      return this.collectSmartBackfill('/wanted/missing', 'missing', options);
    }
    return this.collectPaginatedWanted(
      '/wanted/missing',
      options,
      (records) => this.parseRecords(records),
      this.wantedParams(options.monitoredOnly),
    );
  }

  async getCutoffUnmet(options: WantedQueryOptions): Promise<MediaItem[]> {
    if (this.searchTarget === 'smart_backfill') {
      return this.collectSmartBackfill('/wanted/cutoff', 'cutoff', options);
    }
    return this.collectPaginatedWanted(
      '/wanted/cutoff',
      options,
      (records) => this.parseRecords(records),
      this.wantedParams(options.monitoredOnly),
    );
  }

  async triggerSearch(item: MediaItem): Promise<CommandResult> {
    if (item.mediaType === 'series') {
      const seriesId = item.rawId ?? (item.parentId ? Number(item.parentId) : null);
      if (seriesId === null || Number.isNaN(seriesId)) {
        throw new ArrApiError(
          `Cannot trigger SeriesSearch without seriesId for ${item.title}`,
          null,
          '/command',
        );
      }
      return this.postCommand({ name: 'SeriesSearch', seriesId });
    }
    if (item.mediaType === 'season') {
      if (!item.parentId || item.seasonNumber === null) {
        throw new ArrApiError(
          `Cannot trigger SeasonSearch without seriesId/seasonNumber for ${item.title}`,
          null,
          '/command',
        );
      }
      return this.postCommand({
        name: 'SeasonSearch',
        seriesId: Number(item.parentId),
        seasonNumber: item.seasonNumber,
      });
    }
    if (item.rawId === null) {
      throw new ArrApiError(
        `Cannot trigger EpisodeSearch without episode ID for ${item.title}`,
        null,
        '/command',
      );
    }
    return this.postCommand({ name: 'EpisodeSearch', episodeIds: [item.rawId] });
  }

  async triggerSeriesSearchById(seriesId: number): Promise<CommandResult> {
    if (!Number.isSafeInteger(seriesId) || seriesId <= 0) {
      throw new ArrApiError('Invalid Sonarr series ID for SeriesSearch', 400, '/command');
    }
    return this.postCommand({ name: 'SeriesSearch', seriesId });
  }

  async getRootFolders(): Promise<RootFolderOption[]> {
    const data = await this.requestJson('GET', '/rootfolder');
    if (!Array.isArray(data)) {
      throw new ArrApiError(
        `Expected root folder list from ${this.appType} /rootfolder`,
        null,
        '/rootfolder',
      );
    }
    const folders: RootFolderOption[] = [];
    for (const raw of data) {
      if (!raw || typeof raw !== 'object' || Array.isArray(raw)) continue;
      const obj = raw as Record<string, unknown>;
      const id = typeof obj.id === 'number' ? obj.id : folders.length + 1;
      const folderPath = typeof obj.path === 'string' ? obj.path.trim() : '';
      if (!folderPath) continue;
      folders.push({
        id,
        path: folderPath,
        free_space_bytes:
          typeof obj.freeSpace === 'number' && Number.isFinite(obj.freeSpace)
            ? obj.freeSpace
            : null,
        accessible: obj.accessible !== false,
      });
    }
    return folders;
  }

  async getQualityProfileOptions(): Promise<QualityProfileOption[]> {
    const data = await this.requestJson('GET', '/qualityprofile');
    if (!Array.isArray(data)) {
      throw new ArrApiError(
        `Expected profile list from ${this.appType} /qualityprofile`,
        null,
        '/qualityprofile',
      );
    }
    const profiles: QualityProfileOption[] = [];
    for (const raw of data) {
      if (!raw || typeof raw !== 'object' || Array.isArray(raw)) continue;
      const obj = raw as Record<string, unknown>;
      if (typeof obj.id !== 'number') continue;
      const name =
        typeof obj.name === 'string' && obj.name.trim()
          ? obj.name.trim()
          : `Profile #${obj.id}`;
      profiles.push({ id: obj.id, name });
    }
    return profiles;
  }

  private sanitizeHttpUrl(raw: unknown): string | null {
    if (typeof raw !== 'string') return null;
    const trimmed = raw.trim();
    if (!trimmed) return null;
    try {
      const parsed = new URL(trimmed);
      if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
        return null;
      }
      return parsed.toString();
    } catch {
      return null;
    }
  }

  private extractPosterUrl(series: Record<string, unknown>): string | null {
    const direct = this.sanitizeHttpUrl(series.remotePoster);
    if (direct) return direct;
    if (Array.isArray(series.images)) {
      for (const rawImg of series.images) {
        if (!rawImg || typeof rawImg !== 'object' || Array.isArray(rawImg)) continue;
        const img = rawImg as Record<string, unknown>;
        const coverType =
          typeof img.coverType === 'string' ? img.coverType.toLowerCase() : '';
        if (coverType === 'poster') {
          const remote =
            this.sanitizeHttpUrl(img.remoteUrl) ?? this.sanitizeHttpUrl(img.url);
          if (remote) return remote;
        }
      }
    }
    return null;
  }

  private extractRating(series: Record<string, unknown>): number | null {
    const ratings = series.ratings;
    if (!ratings || typeof ratings !== 'object' || Array.isArray(ratings)) return null;
    const val = (ratings as Record<string, unknown>).value;
    if (typeof val === 'number' && Number.isFinite(val) && val > 0) {
      return Math.round(val * 10) / 10;
    }
    return null;
  }

  private extractSeasonCount(series: Record<string, unknown>): number {
    const stats =
      series.statistics && typeof series.statistics === 'object' && !Array.isArray(series.statistics)
        ? (series.statistics as Record<string, unknown>)
        : null;
    if (
      stats &&
      typeof stats.seasonCount === 'number' &&
      Number.isFinite(stats.seasonCount) &&
      stats.seasonCount >= 0
    ) {
      return Math.round(stats.seasonCount);
    }
    if (typeof series.seasonCount === 'number' && Number.isFinite(series.seasonCount)) {
      return Math.max(0, Math.round(series.seasonCount));
    }
    if (Array.isArray(series.seasons)) {
      let count = 0;
      for (const rawSeason of series.seasons) {
        if (!rawSeason || typeof rawSeason !== 'object' || Array.isArray(rawSeason)) continue;
        const sNum = (rawSeason as Record<string, unknown>).seasonNumber;
        if (typeof sNum === 'number' && sNum > 0) count += 1;
      }
      return count;
    }
    return 0;
  }

  private extractSeriesStats(series: Record<string, unknown>): {
    episodeFileCount: number;
    episodeCount: number;
    totalEpisodeCount: number;
    sizeOnDiskBytes: number | null;
    seasonCount: number;
  } {
    const stats =
      series.statistics && typeof series.statistics === 'object' && !Array.isArray(series.statistics)
        ? (series.statistics as Record<string, unknown>)
        : null;

    const toCount = (val: unknown): number =>
      typeof val === 'number' && Number.isFinite(val) && val >= 0 ? Math.round(val) : 0;

    const episodeFileCount = toCount(stats?.episodeFileCount ?? series.episodeFileCount);
    const episodeCount = toCount(stats?.episodeCount ?? series.episodeCount);
    const totalEpisodeCount = toCount(stats?.totalEpisodeCount ?? series.totalEpisodeCount);
    const rawSize = stats?.sizeOnDisk ?? series.sizeOnDisk;
    const sizeOnDiskBytes =
      typeof rawSize === 'number' && Number.isFinite(rawSize) && rawSize > 0 ? rawSize : null;

    return {
      episodeFileCount,
      episodeCount,
      totalEpisodeCount,
      sizeOnDiskBytes,
      seasonCount: this.extractSeasonCount(series),
    };
  }

  private normalizeSeriesType(raw: unknown): SonarrSeriesType {
    if (typeof raw === 'string') {
      const lower = raw.trim().toLowerCase();
      if (lower === 'daily') return 'daily';
      if (lower === 'anime') return 'anime';
    }
    return 'standard';
  }

  private async getSeriesById(seriesId: number): Promise<Record<string, unknown> | null> {
    const data = await this.requestJson('GET', `/series/${seriesId}`);
    if (!data || typeof data !== 'object' || Array.isArray(data)) {
      return null;
    }
    return data as Record<string, unknown>;
  }

  async lookupSeries(term: string): Promise<SeriesLookupItem[]> {
    const trimmed = term.trim();
    if (!trimmed) return [];

    const data = await this.requestJson('GET', '/series/lookup', {
      params: { term: trimmed },
    });
    if (!Array.isArray(data)) {
      throw new ArrApiError(
        `Expected series lookup array from ${this.appType} /series/lookup`,
        null,
        '/series/lookup',
      );
    }

    const results: SeriesLookupItem[] = [];
    const seenTvdb = new Set<number>();

    for (const raw of data) {
      if (!raw || typeof raw !== 'object' || Array.isArray(raw)) continue;
      const series = raw as Record<string, unknown>;
      const tvdbId = series.tvdbId;
      if (typeof tvdbId !== 'number' || !Number.isSafeInteger(tvdbId) || tvdbId <= 0) {
        continue;
      }
      if (seenTvdb.has(tvdbId)) continue;
      seenTvdb.add(tvdbId);

      const title =
        typeof series.title === 'string' && series.title.trim()
          ? series.title.trim()
          : `TVDB #${tvdbId}`;
      const year =
        typeof series.year === 'number' && series.year >= 1900 && series.year <= 2200
          ? series.year
          : null;
      const overview =
        typeof series.overview === 'string' && series.overview.trim()
          ? series.overview.trim()
          : null;
      const runtime =
        typeof series.runtime === 'number' && Number.isFinite(series.runtime) && series.runtime > 0
          ? Math.round(series.runtime)
          : null;
      const network =
        typeof series.network === 'string' && series.network.trim()
          ? series.network.trim()
          : null;
      const genres = Array.isArray(series.genres)
        ? series.genres
            .filter((g): g is string => typeof g === 'string' && g.trim().length > 0)
            .map((g) => g.trim())
            .slice(0, 4)
        : [];
      const status =
        typeof series.status === 'string' && series.status.trim() ? series.status.trim() : null;
      const imdbId =
        typeof series.imdbId === 'string' && series.imdbId.trim() ? series.imdbId.trim() : null;

      const libraryId =
        typeof series.id === 'number' && Number.isSafeInteger(series.id) && series.id > 0
          ? series.id
          : null;
      const inLibrary = libraryId !== null;
      const qualityProfileId =
        typeof series.qualityProfileId === 'number' && series.qualityProfileId > 0
          ? series.qualityProfileId
          : null;
      const seriesPath =
        typeof series.path === 'string' && series.path.trim() ? series.path.trim() : null;
      const stats = this.extractSeriesStats(series);

      results.push({
        tvdb_id: tvdbId,
        imdb_id: imdbId,
        title,
        year,
        overview,
        runtime_minutes: runtime,
        network,
        genres,
        status,
        series_type: this.normalizeSeriesType(series.seriesType),
        season_count: stats.seasonCount,
        rating: this.extractRating(series),
        poster_url: this.extractPosterUrl(series),
        in_library: inLibrary,
        library_series_id: libraryId,
        monitored: inLibrary && series.monitored === true,
        quality_profile_id: qualityProfileId,
        path: seriesPath,
        episode_file_count: inLibrary ? stats.episodeFileCount : 0,
        episode_count: inLibrary ? stats.episodeCount : 0,
        total_episode_count: inLibrary ? stats.totalEpisodeCount : 0,
        size_on_disk_bytes: inLibrary ? stats.sizeOnDiskBytes : null,
      });

      if (results.length >= 30) break;
    }

    // Hydrate matched library series via GET /series/{id} in small parallel batches
    // so episode counts, file counts, and disk size are authoritative.
    const matchedIds = Array.from(
      new Set(
        results
          .map((item) => item.library_series_id)
          .filter((id): id is number => id !== null && id > 0),
      ),
    );

    if (matchedIds.length > 0) {
      const hydratedById = new Map<number, Record<string, unknown>>();
      const batchSize = 6;
      for (let idx = 0; idx < matchedIds.length; idx += batchSize) {
        const chunk = matchedIds.slice(idx, idx + batchSize);
        const settled = await Promise.allSettled(
          chunk.map(async (seriesId) => ({
            seriesId,
            record: await this.getSeriesById(seriesId),
          })),
        );
        for (const outcome of settled) {
          if (outcome.status === 'fulfilled' && outcome.value.record) {
            hydratedById.set(outcome.value.seriesId, outcome.value.record);
          }
        }
      }

      for (const item of results) {
        if (item.library_series_id === null) continue;
        const fullSeries = hydratedById.get(item.library_series_id);
        if (!fullSeries) continue;

        const stats = this.extractSeriesStats(fullSeries);
        item.episode_file_count = stats.episodeFileCount;
        item.episode_count = stats.episodeCount;
        item.total_episode_count = stats.totalEpisodeCount;
        item.size_on_disk_bytes = stats.sizeOnDiskBytes;
        if (stats.seasonCount > 0) {
          item.season_count = stats.seasonCount;
        }
        if (typeof fullSeries.monitored === 'boolean') {
          item.monitored = fullSeries.monitored;
        }
        if (typeof fullSeries.qualityProfileId === 'number' && fullSeries.qualityProfileId > 0) {
          item.quality_profile_id = fullSeries.qualityProfileId;
        }
        if (typeof fullSeries.path === 'string' && fullSeries.path.trim()) {
          item.path = fullSeries.path.trim();
        }
        item.series_type = this.normalizeSeriesType(fullSeries.seriesType);
      }
    }

    return results;
  }

  async addSeries(input: AddSeriesRequestInput): Promise<AddedSeriesResult> {
    if (!Number.isSafeInteger(input.tvdb_id) || input.tvdb_id <= 0) {
      throw new ArrApiError('A valid numeric TVDB ID is required.', 400, '/series');
    }

    // Look up canonical series metadata from Sonarr by TVDB ID
    const lookupRaw = await this.requestJson('GET', '/series/lookup', {
      params: { term: `tvdb:${input.tvdb_id}` },
    });
    const lookupList = Array.isArray(lookupRaw)
      ? lookupRaw.filter(
          (entry): entry is Record<string, unknown> =>
            Boolean(entry) && typeof entry === 'object' && !Array.isArray(entry),
        )
      : [];

    const lookedUp =
      lookupList.find((entry) => entry.tvdbId === input.tvdb_id) ?? lookupList[0] ?? null;

    if (!lookedUp) {
      throw new ArrApiError(
        `Could not find series TVDB #${input.tvdb_id} via Sonarr lookup.`,
        404,
        '/series/lookup',
      );
    }

    if (typeof lookedUp.id === 'number' && lookedUp.id > 0) {
      throw new ArrApiError(
        `"${String(lookedUp.title ?? `TVDB #${input.tvdb_id}`)}" is already in your Sonarr library.`,
        409,
        '/series',
      );
    }

    const title =
      typeof lookedUp.title === 'string' && lookedUp.title.trim()
        ? lookedUp.title.trim()
        : `TVDB #${input.tvdb_id}`;

    const effectiveMonitored = input.monitored && input.monitor !== 'none';

    const payload: Record<string, unknown> = {
      title,
      tvdbId: input.tvdb_id,
      qualityProfileId: input.quality_profile_id,
      rootFolderPath: input.root_folder_path.trim(),
      monitored: effectiveMonitored,
      seasonFolder: input.season_folder,
      seriesType: input.series_type,
      addOptions: {
        monitor: effectiveMonitored ? input.monitor : 'none',
        searchForMissingEpisodes: input.search_on_add,
        searchForCutoffUnmetEpisodes: false,
      },
    };

    if (typeof lookedUp.titleSlug === 'string' && lookedUp.titleSlug.trim()) {
      payload.titleSlug = lookedUp.titleSlug.trim();
    }
    if (typeof lookedUp.year === 'number' && lookedUp.year > 0) {
      payload.year = lookedUp.year;
    }
    if (Array.isArray(lookedUp.seasons)) {
      payload.seasons = lookedUp.seasons;
    }
    if (Array.isArray(lookedUp.images)) {
      payload.images = lookedUp.images;
    }

    const createdRaw = await this.requestJson('POST', '/series', { body: payload });
    if (!createdRaw || typeof createdRaw !== 'object' || Array.isArray(createdRaw)) {
      throw new ArrApiError(
        `Unexpected response from ${this.appType} when adding "${title}"`,
        null,
        '/series',
      );
    }

    const created = createdRaw as Record<string, unknown>;
    const createdId = typeof created.id === 'number' ? created.id : 0;
    const createdYear =
      typeof created.year === 'number' && created.year >= 1900 && created.year <= 2200
        ? created.year
        : typeof lookedUp.year === 'number'
          ? lookedUp.year
          : null;

    return {
      library_series_id: createdId,
      tvdb_id: input.tvdb_id,
      title:
        typeof created.title === 'string' && created.title.trim()
          ? created.title.trim()
          : title,
      year: createdYear,
      monitored: created.monitored === true,
      season_count: this.extractSeasonCount(created) || this.extractSeasonCount(lookedUp),
      search_triggered: input.search_on_add,
    };
  }
}

export class LidarrClient extends BaseArrClient {
  readonly appType: AppType = 'lidarr';
  readonly defaultApiVersion: ApiVersion = 'v1';
  readonly defaultSortKey = 'releaseDate';
  private readonly searchTarget: 'album' | 'songs' | 'artist';

  constructor(config: BaseClientConfig & { searchTarget?: SearchTarget }) {
    super(config, 'v1');
    this.searchTarget =
      config.searchTarget === 'songs' || config.searchTarget === 'artist'
        ? config.searchTarget
        : 'album';
  }

  private parseAlbums(
    records: Record<string, unknown>[],
    missingPass: boolean,
  ): MediaItem[] {
    if (this.searchTarget === 'artist') {
      const grouped = new Map<string, MediaItem>();
      for (const album of records) {
        const artistId = album.artistId;
        if (typeof artistId !== 'number') continue;
        const key = `artist:${artistId}`;
        const relMs = parseIsoTimestamp(album.releaseDate);
        const existing = grouped.get(key);
        if (existing) {
          if (relMs !== null && (existing.sortDate === null || relMs > existing.sortDate)) {
            existing.sortDate = relMs;
          }
          continue;
        }
        const artist =
          album.artist && typeof album.artist === 'object'
            ? (album.artist as Record<string, unknown>)
            : {};
        const artistName =
          typeof artist.artistName === 'string' && artist.artistName.trim()
            ? artist.artistName.trim()
            : `Artist #${artistId}`;

        grouped.set(key, {
          externalId: key,
          mediaType: 'artist',
          title: artistName,
          sortDate: relMs,
          rawId: artistId,
          parentId: String(artistId),
          seasonNumber: null,
        });
      }
      return Array.from(grouped.values());
    }

    const items: MediaItem[] = [];
    for (const album of records) {
      const albumId = album.id;
      if (typeof albumId !== 'number') continue;

      // In "songs" mode on the missing pass, prioritize albums that have some tracks
      // downloaded but are still missing individual songs (partial albums).
      if (this.searchTarget === 'songs' && missingPass) {
        const stats =
          album.statistics && typeof album.statistics === 'object'
            ? (album.statistics as Record<string, unknown>)
            : null;
        if (
          stats &&
          typeof stats.trackFileCount === 'number' &&
          typeof stats.trackCount === 'number'
        ) {
          if (stats.trackFileCount <= 0 || stats.trackFileCount >= stats.trackCount) {
            continue;
          }
        }
      }

      const artist =
        album.artist && typeof album.artist === 'object'
          ? (album.artist as Record<string, unknown>)
          : {};
      const artistName = typeof artist.artistName === 'string' ? artist.artistName.trim() : '';
      const albumTitle =
        typeof album.title === 'string' && album.title.trim()
          ? album.title.trim()
          : `Album #${albumId}`;
      const suffix = this.searchTarget === 'songs' && missingPass ? ' (missing songs)' : '';

      items.push({
        externalId: String(albumId),
        mediaType: 'album',
        title: `${artistName ? `${artistName} - ${albumTitle}` : albumTitle}${suffix}`,
        sortDate: parseIsoTimestamp(album.releaseDate),
        rawId: albumId,
        parentId: typeof album.artistId === 'number' ? String(album.artistId) : null,
        seasonNumber: null,
      });
    }
    return items;
  }

  private wantedParams(monitoredOnly: boolean): Record<string, string> {
    const params: Record<string, string> = { includeArtist: 'true' };
    if (monitoredOnly) params.monitored = 'true';
    return params;
  }

  async getMissing(options: WantedQueryOptions): Promise<MediaItem[]> {
    return this.collectPaginatedWanted(
      '/wanted/missing',
      options,
      (records) => this.parseAlbums(records, true),
      this.wantedParams(options.monitoredOnly),
    );
  }

  async getCutoffUnmet(options: WantedQueryOptions): Promise<MediaItem[]> {
    return this.collectPaginatedWanted(
      '/wanted/cutoff',
      options,
      (records) => this.parseAlbums(records, false),
      this.wantedParams(options.monitoredOnly),
    );
  }

  async triggerSearch(item: MediaItem): Promise<CommandResult> {
    if (item.mediaType === 'artist') {
      if (item.rawId === null) {
        throw new ArrApiError(
          `Cannot trigger ArtistSearch without artist ID for ${item.title}`,
          null,
          '/command',
        );
      }
      return this.postCommand({ name: 'ArtistSearch', artistId: item.rawId });
    }
    if (item.rawId === null) {
      throw new ArrApiError(
        `Cannot trigger AlbumSearch without album ID for ${item.title}`,
        null,
        '/command',
      );
    }
    return this.postCommand({ name: 'AlbumSearch', albumIds: [item.rawId] });
  }

  async triggerMusicSearchById(
    itemId: number,
    itemType: LidarrItemType,
  ): Promise<CommandResult> {
    if (!Number.isSafeInteger(itemId) || itemId <= 0) {
      throw new ArrApiError('Invalid ID for Lidarr search command', 400, '/command');
    }
    if (itemType === 'artist') {
      return this.postCommand({ name: 'ArtistSearch', artistId: itemId });
    }
    return this.postCommand({ name: 'AlbumSearch', albumIds: [itemId] });
  }

  async getRootFolders(): Promise<RootFolderOption[]> {
    const data = await this.requestJson('GET', '/rootfolder');
    if (!Array.isArray(data)) {
      throw new ArrApiError(
        'Expected root folder list from Lidarr /rootfolder',
        null,
        '/rootfolder',
      );
    }
    const folders: RootFolderOption[] = [];
    for (const raw of data) {
      if (!raw || typeof raw !== 'object' || Array.isArray(raw)) continue;
      const obj = raw as Record<string, unknown>;
      const id = typeof obj.id === 'number' ? obj.id : folders.length + 1;
      const folderPath = typeof obj.path === 'string' ? obj.path.trim() : '';
      if (!folderPath) continue;
      const name = typeof obj.name === 'string' && obj.name.trim() ? obj.name.trim() : null;
      folders.push({
        id,
        name,
        path: folderPath,
        free_space_bytes:
          typeof obj.freeSpace === 'number' && Number.isFinite(obj.freeSpace)
            ? obj.freeSpace
            : null,
        accessible: obj.accessible !== false,
      });
    }
    return folders;
  }

  async getQualityProfileOptions(): Promise<QualityProfileOption[]> {
    const data = await this.requestJson('GET', '/qualityprofile');
    if (!Array.isArray(data)) {
      throw new ArrApiError(
        'Expected profile list from Lidarr /qualityprofile',
        null,
        '/qualityprofile',
      );
    }
    const profiles: QualityProfileOption[] = [];
    for (const raw of data) {
      if (!raw || typeof raw !== 'object' || Array.isArray(raw)) continue;
      const obj = raw as Record<string, unknown>;
      if (typeof obj.id !== 'number') continue;
      const name =
        typeof obj.name === 'string' && obj.name.trim()
          ? obj.name.trim()
          : `Profile #${obj.id}`;
      profiles.push({ id: obj.id, name });
    }
    return profiles;
  }

  async getMetadataProfileOptions(): Promise<MetadataProfileOption[]> {
    const data = await this.requestJson('GET', '/metadataprofile');
    if (!Array.isArray(data)) {
      return [];
    }
    const profiles: MetadataProfileOption[] = [];
    for (const raw of data) {
      if (!raw || typeof raw !== 'object' || Array.isArray(raw)) continue;
      const obj = raw as Record<string, unknown>;
      if (typeof obj.id !== 'number') continue;
      const name =
        typeof obj.name === 'string' && obj.name.trim()
          ? obj.name.trim()
          : `Metadata #${obj.id}`;
      profiles.push({ id: obj.id, name });
    }
    return profiles;
  }

  private sanitizeHttpUrl(raw: unknown): string | null {
    if (typeof raw !== 'string') return null;
    const trimmed = raw.trim();
    if (!trimmed) return null;
    try {
      const parsed = new URL(trimmed);
      if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
        return null;
      }
      return parsed.toString();
    } catch {
      return null;
    }
  }

  private cleanOverviewText(raw: unknown): string | null {
    if (typeof raw !== 'string') return null;
    const cleaned = raw
      .replace(/<[^>]*>/g, ' ')
      .replace(/\s+/g, ' ')
      .trim();
    return cleaned || null;
  }

  private extractCoverUrl(record: Record<string, unknown>): string | null {
    const direct =
      this.sanitizeHttpUrl(record.remoteCover) ?? this.sanitizeHttpUrl(record.remotePoster);
    if (direct) return direct;

    const images = record.images;
    if (!Array.isArray(images)) return null;

    const preferredTypes = ['cover', 'poster', 'fanart', 'banner'];
    for (const targetType of preferredTypes) {
      for (const rawImg of images) {
        if (!rawImg || typeof rawImg !== 'object' || Array.isArray(rawImg)) continue;
        const img = rawImg as Record<string, unknown>;
        const coverType =
          typeof img.coverType === 'string' ? img.coverType.toLowerCase() : '';
        if (coverType === targetType) {
          const url = this.sanitizeHttpUrl(img.remoteUrl) ?? this.sanitizeHttpUrl(img.url);
          if (url) return url;
        }
      }
    }

    for (const rawImg of images) {
      if (!rawImg || typeof rawImg !== 'object' || Array.isArray(rawImg)) continue;
      const img = rawImg as Record<string, unknown>;
      const url = this.sanitizeHttpUrl(img.remoteUrl) ?? this.sanitizeHttpUrl(img.url);
      if (url) return url;
    }
    return null;
  }

  private extractRating(record: Record<string, unknown>): number | null {
    const ratings = record.ratings;
    if (!ratings || typeof ratings !== 'object' || Array.isArray(ratings)) return null;
    const val = (ratings as Record<string, unknown>).value;
    if (typeof val === 'number' && Number.isFinite(val) && val > 0) {
      return Math.round(val * 10) / 10;
    }
    return null;
  }

  private extractMusicStats(record: Record<string, unknown>): {
    albumCount: number;
    trackFileCount: number;
    trackCount: number;
    totalTrackCount: number;
    sizeOnDiskBytes: number | null;
    hasFile: boolean;
  } {
    const stats =
      record.statistics && typeof record.statistics === 'object' && !Array.isArray(record.statistics)
        ? (record.statistics as Record<string, unknown>)
        : null;

    const toCount = (val: unknown): number =>
      typeof val === 'number' && Number.isFinite(val) && val >= 0 ? Math.round(val) : 0;

    const albumCount = toCount(stats?.albumCount ?? record.albumCount);
    const trackFileCount = toCount(stats?.trackFileCount ?? record.trackFileCount);
    const trackCount = toCount(stats?.trackCount ?? record.trackCount);
    const totalTrackCount = Math.max(
      trackCount,
      toCount(stats?.totalTrackCount ?? record.totalTrackCount),
    );
    const rawSize = stats?.sizeOnDisk ?? record.sizeOnDisk;
    const sizeOnDiskBytes =
      typeof rawSize === 'number' && Number.isFinite(rawSize) && rawSize > 0 ? rawSize : null;
    const hasFile = trackFileCount > 0 || (sizeOnDiskBytes !== null && sizeOnDiskBytes > 0);

    return {
      albumCount,
      trackFileCount,
      trackCount,
      totalTrackCount,
      sizeOnDiskBytes,
      hasFile,
    };
  }

  private async getArtistById(artistId: number): Promise<Record<string, unknown> | null> {
    const data = await this.requestJson('GET', `/artist/${artistId}`);
    if (!data || typeof data !== 'object' || Array.isArray(data)) {
      return null;
    }
    return data as Record<string, unknown>;
  }

  private async getAlbumById(albumId: number): Promise<Record<string, unknown> | null> {
    const data = await this.requestJson('GET', `/album/${albumId}`);
    if (!data || typeof data !== 'object' || Array.isArray(data)) {
      return null;
    }
    return data as Record<string, unknown>;
  }

  private mapArtistLookupItem(artist: Record<string, unknown>): MusicLookupItem | null {
    const rawForeignId = artist.foreignArtistId;
    const foreignId =
      typeof rawForeignId === 'string' && rawForeignId.trim() ? rawForeignId.trim() : '';
    if (!foreignId) return null;

    const title =
      typeof artist.artistName === 'string' && artist.artistName.trim()
        ? artist.artistName.trim()
        : `Artist ${foreignId}`;
    const disambiguation =
      typeof artist.disambiguation === 'string' && artist.disambiguation.trim()
        ? artist.disambiguation.trim()
        : null;
    const artistType =
      typeof artist.artistType === 'string' && artist.artistType.trim()
        ? artist.artistType.trim()
        : null;
    const status =
      typeof artist.status === 'string' && artist.status.trim() ? artist.status.trim() : null;
    const genres = Array.isArray(artist.genres)
      ? artist.genres
          .filter((g): g is string => typeof g === 'string' && g.trim().length > 0)
          .map((g) => g.trim())
          .slice(0, 4)
      : [];

    const libraryId = typeof artist.id === 'number' && artist.id > 0 ? artist.id : null;
    const stats = this.extractMusicStats(artist);

    return {
      foreign_id: foreignId,
      item_type: 'artist',
      title,
      artist_name: null,
      foreign_artist_id: foreignId,
      album_type: artistType,
      disambiguation,
      year: null,
      release_date: null,
      overview: this.cleanOverviewText(artist.overview),
      genres,
      status,
      rating: this.extractRating(artist),
      poster_url: this.extractCoverUrl(artist),
      in_library: libraryId !== null,
      library_id: libraryId,
      library_artist_id: libraryId,
      monitored: artist.monitored === true,
      quality_profile_id:
        typeof artist.qualityProfileId === 'number' && artist.qualityProfileId > 0
          ? artist.qualityProfileId
          : null,
      metadata_profile_id:
        typeof artist.metadataProfileId === 'number' && artist.metadataProfileId > 0
          ? artist.metadataProfileId
          : null,
      has_file: stats.hasFile,
      album_count: stats.albumCount,
      track_file_count: stats.trackFileCount,
      track_count: stats.trackCount,
      total_track_count: stats.totalTrackCount,
      size_on_disk_bytes: stats.sizeOnDiskBytes,
    };
  }

  private mapAlbumLookupItem(album: Record<string, unknown>): MusicLookupItem | null {
    const rawForeignId = album.foreignAlbumId;
    const foreignId =
      typeof rawForeignId === 'string' && rawForeignId.trim() ? rawForeignId.trim() : '';
    if (!foreignId) return null;

    const title =
      typeof album.title === 'string' && album.title.trim()
        ? album.title.trim()
        : `Album ${foreignId}`;
    const disambiguation =
      typeof album.disambiguation === 'string' && album.disambiguation.trim()
        ? album.disambiguation.trim()
        : null;
    const albumType =
      typeof album.albumType === 'string' && album.albumType.trim()
        ? album.albumType.trim()
        : null;

    const artistObj =
      album.artist && typeof album.artist === 'object' && !Array.isArray(album.artist)
        ? (album.artist as Record<string, unknown>)
        : null;
    const artistName =
      typeof artistObj?.artistName === 'string' && artistObj.artistName.trim()
        ? artistObj.artistName.trim()
        : null;
    const foreignArtistId =
      typeof artistObj?.foreignArtistId === 'string' && artistObj.foreignArtistId.trim()
        ? artistObj.foreignArtistId.trim()
        : null;
    const libraryArtistId =
      typeof artistObj?.id === 'number' && artistObj.id > 0
        ? artistObj.id
        : typeof album.artistId === 'number' && album.artistId > 0
          ? album.artistId
          : null;

    const releaseDate =
      typeof album.releaseDate === 'string' && album.releaseDate.trim()
        ? album.releaseDate.trim()
        : null;
    let year: number | null = null;
    if (releaseDate) {
      const parsedMs = Date.parse(releaseDate);
      if (!Number.isNaN(parsedMs)) {
        const y = new Date(parsedMs).getUTCFullYear();
        if (y >= 1000 && y <= 2200) year = y;
      }
    }

    const genres = Array.isArray(album.genres)
      ? album.genres
          .filter((g): g is string => typeof g === 'string' && g.trim().length > 0)
          .map((g) => g.trim())
          .slice(0, 4)
      : [];

    const libraryId = typeof album.id === 'number' && album.id > 0 ? album.id : null;
    const stats = this.extractMusicStats(album);

    return {
      foreign_id: foreignId,
      item_type: 'album',
      title,
      artist_name: artistName,
      foreign_artist_id: foreignArtistId,
      album_type: albumType,
      disambiguation,
      year,
      release_date: releaseDate,
      overview: this.cleanOverviewText(album.overview),
      genres,
      status: null,
      rating: this.extractRating(album),
      poster_url: this.extractCoverUrl(album) ?? (artistObj ? this.extractCoverUrl(artistObj) : null),
      in_library: libraryId !== null,
      library_id: libraryId,
      library_artist_id: libraryArtistId,
      monitored: album.monitored === true,
      quality_profile_id:
        typeof artistObj?.qualityProfileId === 'number' && artistObj.qualityProfileId > 0
          ? artistObj.qualityProfileId
          : null,
      metadata_profile_id:
        typeof artistObj?.metadataProfileId === 'number' && artistObj.metadataProfileId > 0
          ? artistObj.metadataProfileId
          : null,
      has_file: stats.hasFile,
      album_count: 0,
      track_file_count: stats.trackFileCount,
      track_count: stats.trackCount,
      total_track_count: stats.totalTrackCount,
      size_on_disk_bytes: stats.sizeOnDiskBytes,
    };
  }

  async lookupMusic(
    term: string,
    typeFilter: LidarrLookupTypeFilter = 'all',
  ): Promise<MusicLookupItem[]> {
    const trimmed = term.trim();
    if (!trimmed) return [];

    const fetchArtists = async (): Promise<MusicLookupItem[]> => {
      const data = await this.requestJson('GET', '/artist/lookup', {
        params: { term: trimmed },
      });
      if (!Array.isArray(data)) return [];
      const seen = new Set<string>();
      const out: MusicLookupItem[] = [];
      for (const raw of data) {
        if (!raw || typeof raw !== 'object' || Array.isArray(raw)) continue;
        const mapped = this.mapArtistLookupItem(raw as Record<string, unknown>);
        if (!mapped || seen.has(mapped.foreign_id)) continue;
        seen.add(mapped.foreign_id);
        out.push(mapped);
      }
      return out;
    };

    const fetchAlbums = async (): Promise<MusicLookupItem[]> => {
      const data = await this.requestJson('GET', '/album/lookup', {
        params: { term: trimmed },
      });
      if (!Array.isArray(data)) return [];
      const seen = new Set<string>();
      const out: MusicLookupItem[] = [];
      for (const raw of data) {
        if (!raw || typeof raw !== 'object' || Array.isArray(raw)) continue;
        const mapped = this.mapAlbumLookupItem(raw as Record<string, unknown>);
        if (!mapped || seen.has(mapped.foreign_id)) continue;
        seen.add(mapped.foreign_id);
        out.push(mapped);
      }
      return out;
    };

    let results: MusicLookupItem[] = [];
    if (typeFilter === 'artist') {
      results = (await fetchArtists()).slice(0, 25);
    } else if (typeFilter === 'album') {
      results = (await fetchAlbums()).slice(0, 25);
    } else {
      const [artistOutcome, albumOutcome] = await Promise.allSettled([
        fetchArtists(),
        fetchAlbums(),
      ]);
      if (artistOutcome.status === 'rejected' && albumOutcome.status === 'rejected') {
        throw artistOutcome.reason;
      }
      const artists = artistOutcome.status === 'fulfilled' ? artistOutcome.value : [];
      const albums = albumOutcome.status === 'fulfilled' ? albumOutcome.value : [];

      // Interleave artists and albums so both appear prominently near the top
      const maxLen = Math.max(artists.length, albums.length);
      for (let i = 0; i < maxLen && results.length < 30; i += 1) {
        if (i < artists.length) results.push(artists[i]);
        if (i < albums.length && results.length < 30) results.push(albums[i]);
      }
    }

    // Hydrate in-library items with fresh statistics from /artist/{id} and /album/{id}
    const inLibraryItems = results.filter(
      (item) => item.in_library && item.library_id !== null && item.library_id > 0,
    );
    if (inLibraryItems.length > 0) {
      const batchSize = 6;
      for (let i = 0; i < inLibraryItems.length; i += batchSize) {
        const batch = inLibraryItems.slice(i, i + batchSize);
        await Promise.all(
          batch.map(async (item) => {
            if (!item.library_id) return;
            try {
              const live =
                item.item_type === 'artist'
                  ? await this.getArtistById(item.library_id)
                  : await this.getAlbumById(item.library_id);
              if (!live) return;
              const stats = this.extractMusicStats(live);
              item.monitored = live.monitored === true;
              item.has_file = stats.hasFile;
              item.album_count = item.item_type === 'artist' ? stats.albumCount : item.album_count;
              item.track_file_count = stats.trackFileCount;
              item.track_count = stats.trackCount;
              item.total_track_count = stats.totalTrackCount;
              item.size_on_disk_bytes = stats.sizeOnDiskBytes;
              if (typeof live.qualityProfileId === 'number' && live.qualityProfileId > 0) {
                item.quality_profile_id = live.qualityProfileId;
              }
              if (typeof live.metadataProfileId === 'number' && live.metadataProfileId > 0) {
                item.metadata_profile_id = live.metadataProfileId;
              }
            } catch {
              // Keep lookup-provided values if hydration fails for one item
            }
          }),
        );
      }
    }

    return results;
  }

  private async findCanonicalArtist(
    foreignArtistId: string,
    lookupHint?: string,
  ): Promise<Record<string, unknown> | null> {
    const terms = [`lidarr:${foreignArtistId}`, foreignArtistId];
    if (lookupHint && lookupHint.trim()) {
      terms.push(lookupHint.trim());
    }
    for (const term of terms) {
      try {
        const data = await this.requestJson('GET', '/artist/lookup', {
          params: { term },
        });
        if (!Array.isArray(data)) continue;
        for (const raw of data) {
          if (!raw || typeof raw !== 'object' || Array.isArray(raw)) continue;
          const obj = raw as Record<string, unknown>;
          if (
            typeof obj.foreignArtistId === 'string' &&
            obj.foreignArtistId.trim().toLowerCase() === foreignArtistId.toLowerCase()
          ) {
            return obj;
          }
        }
      } catch {
        // Try next lookup term
      }
    }
    return null;
  }

  private async findCanonicalAlbum(
    foreignAlbumId: string,
    lookupHint?: string,
  ): Promise<Record<string, unknown> | null> {
    const terms = [`lidarr:${foreignAlbumId}`, foreignAlbumId];
    if (lookupHint && lookupHint.trim()) {
      terms.push(lookupHint.trim());
    }
    for (const term of terms) {
      try {
        const data = await this.requestJson('GET', '/album/lookup', {
          params: { term },
        });
        if (!Array.isArray(data)) continue;
        for (const raw of data) {
          if (!raw || typeof raw !== 'object' || Array.isArray(raw)) continue;
          const obj = raw as Record<string, unknown>;
          if (
            typeof obj.foreignAlbumId === 'string' &&
            obj.foreignAlbumId.trim().toLowerCase() === foreignAlbumId.toLowerCase()
          ) {
            return obj;
          }
        }
      } catch {
        // Try next lookup term
      }
    }
    return null;
  }

  async addMusicItem(input: AddMusicRequestInput): Promise<AddedMusicResult> {
    const foreignId = input.foreign_id.trim();
    if (!foreignId || foreignId.length > 128) {
      throw new ArrApiError('A valid MusicBrainz foreign ID is required.', 400, '/artist');
    }

    const rootFolderClean = input.root_folder_path.trim();

    if (input.item_type === 'artist') {
      const lookedUp = await this.findCanonicalArtist(foreignId, input.lookup_hint);
      if (!lookedUp) {
        throw new ArrApiError(
          `Could not find artist "${foreignId}" via Lidarr lookup.`,
          404,
          '/artist/lookup',
        );
      }
      if (typeof lookedUp.id === 'number' && lookedUp.id > 0) {
        throw new ArrApiError(
          `"${String(lookedUp.artistName ?? foreignId)}" is already in your Lidarr library.`,
          409,
          '/artist',
        );
      }

      const artistName =
        typeof lookedUp.artistName === 'string' && lookedUp.artistName.trim()
          ? lookedUp.artistName.trim()
          : `Artist ${foreignId}`;

      const payload: Record<string, unknown> = {
        ...lookedUp,
        artistName,
        foreignArtistId: foreignId,
        qualityProfileId: input.quality_profile_id,
        metadataProfileId: input.metadata_profile_id,
        rootFolderPath: rootFolderClean,
        monitored: input.monitored,
        monitorNewItems:
          input.monitor === 'all' || input.monitor === 'future' ? 'all' : 'none',
        addOptions: {
          monitor: input.monitored ? input.monitor : 'none',
          monitored: input.monitored,
          searchForMissingAlbums: input.search_on_add,
        },
      };
      delete payload.id;

      const createdRaw = await this.requestJson('POST', '/artist', { body: payload });
      if (!createdRaw || typeof createdRaw !== 'object' || Array.isArray(createdRaw)) {
        throw new ArrApiError('Unexpected response when adding artist to Lidarr', null, '/artist');
      }
      const created = createdRaw as Record<string, unknown>;
      const libraryId = typeof created.id === 'number' ? created.id : 0;
      let finalMonitored = created.monitored === true;

      if (input.monitored && libraryId > 0 && !finalMonitored) {
        try {
          const live = await this.getArtistById(libraryId);
          if (live && live.monitored !== true) {
            const updated = await this.requestJson('PUT', `/artist/${libraryId}`, {
              body: { ...live, monitored: true },
            });
            if (updated && typeof updated === 'object' && !Array.isArray(updated)) {
              finalMonitored = (updated as Record<string, unknown>).monitored === true;
            }
          } else if (live) {
            finalMonitored = live.monitored === true;
          }
        } catch {
          // Best-effort monitoring repair
        }
      }

      return {
        library_id: libraryId,
        library_artist_id: libraryId > 0 ? libraryId : null,
        foreign_id: foreignId,
        item_type: 'artist',
        title:
          typeof created.artistName === 'string' && created.artistName.trim()
            ? created.artistName.trim()
            : artistName,
        artist_name: null,
        year: null,
        monitored: finalMonitored,
        search_triggered: input.search_on_add,
      };
    }

    // Add specific Album via POST /album
    const lookedUp = await this.findCanonicalAlbum(foreignId, input.lookup_hint);
    if (!lookedUp) {
      throw new ArrApiError(
        `Could not find album "${foreignId}" via Lidarr lookup.`,
        404,
        '/album/lookup',
      );
    }
    if (typeof lookedUp.id === 'number' && lookedUp.id > 0) {
      throw new ArrApiError(
        `"${String(lookedUp.title ?? foreignId)}" is already in your Lidarr library.`,
        409,
        '/album',
      );
    }

    const albumTitle =
      typeof lookedUp.title === 'string' && lookedUp.title.trim()
        ? lookedUp.title.trim()
        : `Album ${foreignId}`;

    const existingArtistObj =
      lookedUp.artist && typeof lookedUp.artist === 'object' && !Array.isArray(lookedUp.artist)
        ? ({ ...(lookedUp.artist as Record<string, unknown>) } as Record<string, unknown>)
        : {};
    const artistAlreadyInLibrary =
      typeof existingArtistObj.id === 'number' && existingArtistObj.id > 0;
    const artistMonitored =
      input.monitored || (artistAlreadyInLibrary && existingArtistObj.monitored === true);

    const artistPayload: Record<string, unknown> = {
      ...existingArtistObj,
      qualityProfileId: input.quality_profile_id,
      metadataProfileId: input.metadata_profile_id,
      rootFolderPath: rootFolderClean,
      monitored: artistMonitored,
      monitorNewItems:
        typeof existingArtistObj.monitorNewItems === 'string' && artistAlreadyInLibrary
          ? existingArtistObj.monitorNewItems
          : 'none',
      addOptions: {
        monitor: 'none',
        albumsToMonitor: input.monitored ? [foreignId] : [],
        monitored: artistMonitored,
        searchForMissingAlbums: false,
      },
    };

    const payload: Record<string, unknown> = {
      ...lookedUp,
      title: albumTitle,
      foreignAlbumId: foreignId,
      monitored: input.monitored,
      anyReleaseOk: true,
      artist: artistPayload,
      addOptions: {
        searchForNewAlbum: input.search_on_add,
      },
    };
    delete payload.id;

    const createdRaw = await this.requestJson('POST', '/album', { body: payload });
    if (!createdRaw || typeof createdRaw !== 'object' || Array.isArray(createdRaw)) {
      throw new ArrApiError('Unexpected response when adding album to Lidarr', null, '/album');
    }
    const created = createdRaw as Record<string, unknown>;
    const libraryId = typeof created.id === 'number' ? created.id : 0;
    let finalMonitored = created.monitored === true;
    let repairedMonitoring = false;

    if (input.monitored && libraryId > 0) {
      try {
        const live = (await this.getAlbumById(libraryId)) ?? created;
        if (live.monitored !== true) {
          repairedMonitoring = true;
          try {
            await this.requestJson('PUT', '/album/monitor', {
              body: { albumIds: [libraryId], monitored: true },
            });
          } catch {
            // Fall through to direct PUT /album/{id}
          }
          const afterMonitor = await this.getAlbumById(libraryId);
          if (afterMonitor && afterMonitor.monitored === true) {
            finalMonitored = true;
          } else {
            const putTarget = afterMonitor ?? live;
            const updated = await this.requestJson('PUT', `/album/${libraryId}`, {
              body: { ...putTarget, monitored: true },
            });
            if (updated && typeof updated === 'object' && !Array.isArray(updated)) {
              finalMonitored = (updated as Record<string, unknown>).monitored === true;
            }
          }
        } else {
          finalMonitored = true;
        }
      } catch {
        // Best-effort verification
      }
    }

    let searchTriggered = input.search_on_add;
    if (repairedMonitoring && input.search_on_add && libraryId > 0) {
      try {
        await this.triggerMusicSearchById(libraryId, 'album');
        searchTriggered = true;
      } catch {
        // Initial POST /album addOptions already requested searchForNewAlbum
      }
    }

    const createdArtist =
      created.artist && typeof created.artist === 'object' && !Array.isArray(created.artist)
        ? (created.artist as Record<string, unknown>)
        : existingArtistObj;
    const artistName =
      typeof createdArtist.artistName === 'string' && createdArtist.artistName.trim()
        ? createdArtist.artistName.trim()
        : null;
    const libraryArtistId =
      typeof createdArtist.id === 'number' && createdArtist.id > 0
        ? createdArtist.id
        : typeof created.artistId === 'number' && created.artistId > 0
          ? created.artistId
          : null;

    let year: number | null = null;
    const rel = created.releaseDate ?? lookedUp.releaseDate;
    if (typeof rel === 'string' && rel.trim()) {
      const parsedMs = Date.parse(rel);
      if (!Number.isNaN(parsedMs)) {
        const y = new Date(parsedMs).getUTCFullYear();
        if (y >= 1000 && y <= 2200) year = y;
      }
    }

    return {
      library_id: libraryId,
      library_artist_id: libraryArtistId,
      foreign_id: foreignId,
      item_type: 'album',
      title:
        typeof created.title === 'string' && created.title.trim()
          ? created.title.trim()
          : albumTitle,
      artist_name: artistName,
      year,
      monitored: finalMonitored,
      search_triggered: searchTriggered,
    };
  }
}

export class ReadarrClient extends BaseArrClient {
  readonly appType: AppType = 'readarr';
  readonly defaultApiVersion: ApiVersion = 'v1';
  readonly defaultSortKey = 'releaseDate';
  private readonly searchTarget: 'book' | 'author';

  constructor(config: BaseClientConfig & { searchTarget?: SearchTarget }) {
    super(config, 'v1');
    this.searchTarget = config.searchTarget === 'author' ? 'author' : 'book';
  }

  private parseBooks(records: Record<string, unknown>[]): MediaItem[] {
    if (this.searchTarget === 'author') {
      const grouped = new Map<string, MediaItem>();
      for (const book of records) {
        const authorId = book.authorId;
        if (typeof authorId !== 'number') continue;
        const key = `author:${authorId}`;
        const relMs = parseIsoTimestamp(book.releaseDate);
        const existing = grouped.get(key);
        if (existing) {
          if (relMs !== null && (existing.sortDate === null || relMs > existing.sortDate)) {
            existing.sortDate = relMs;
          }
          continue;
        }
        const author =
          book.author && typeof book.author === 'object'
            ? (book.author as Record<string, unknown>)
            : {};
        const authorName =
          typeof author.authorName === 'string' && author.authorName.trim()
            ? author.authorName.trim()
            : `Author #${authorId}`;

        grouped.set(key, {
          externalId: key,
          mediaType: 'author',
          title: authorName,
          sortDate: relMs,
          rawId: authorId,
          parentId: String(authorId),
          seasonNumber: null,
        });
      }
      return Array.from(grouped.values());
    }

    const items: MediaItem[] = [];
    for (const book of records) {
      const bookId = book.id;
      if (typeof bookId !== 'number') continue;
      const author =
        book.author && typeof book.author === 'object'
          ? (book.author as Record<string, unknown>)
          : {};
      const authorName =
        typeof author.authorName === 'string' && author.authorName.trim()
          ? author.authorName.trim()
          : typeof book.authorTitle === 'string'
            ? book.authorTitle.trim()
            : '';
      const bookTitle =
        typeof book.title === 'string' && book.title.trim()
          ? book.title.trim()
          : `Book #${bookId}`;
      const title =
        authorName && !authorName.toLowerCase().endsWith(bookTitle.toLowerCase())
          ? `${authorName} - ${bookTitle}`
          : bookTitle;

      items.push({
        externalId: String(bookId),
        mediaType: 'book',
        title,
        sortDate: parseIsoTimestamp(book.releaseDate),
        rawId: bookId,
        parentId: typeof book.authorId === 'number' ? String(book.authorId) : null,
        seasonNumber: null,
      });
    }
    return items;
  }

  private wantedParams(monitoredOnly: boolean): Record<string, string> {
    const params: Record<string, string> = { includeAuthor: 'true' };
    if (monitoredOnly) params.monitored = 'true';
    return params;
  }

  async getMissing(options: WantedQueryOptions): Promise<MediaItem[]> {
    return this.collectPaginatedWanted(
      '/wanted/missing',
      options,
      (records) => this.parseBooks(records),
      this.wantedParams(options.monitoredOnly),
    );
  }

  async getCutoffUnmet(options: WantedQueryOptions): Promise<MediaItem[]> {
    return this.collectPaginatedWanted(
      '/wanted/cutoff',
      options,
      (records) => this.parseBooks(records),
      this.wantedParams(options.monitoredOnly),
    );
  }

  async triggerSearch(item: MediaItem): Promise<CommandResult> {
    if (item.mediaType === 'author') {
      if (item.rawId === null) {
        throw new ArrApiError(
          `Cannot trigger AuthorSearch without author ID for ${item.title}`,
          null,
          '/command',
        );
      }
      return this.postCommand({ name: 'AuthorSearch', authorId: item.rawId });
    }
    if (item.rawId === null) {
      throw new ArrApiError(
        `Cannot trigger BookSearch without book ID for ${item.title}`,
        null,
        '/command',
      );
    }
    return this.postCommand({ name: 'BookSearch', bookIds: [item.rawId] });
  }

  async triggerBookSearchById(bookId: number): Promise<CommandResult> {
    if (!Number.isSafeInteger(bookId) || bookId <= 0) {
      throw new ArrApiError('Invalid book ID for BookSearch', 400, '/command');
    }
    return this.postCommand({ name: 'BookSearch', bookIds: [bookId] });
  }

  async getRootFolders(): Promise<RootFolderOption[]> {
    const data = await this.requestJson('GET', '/rootfolder');
    if (!Array.isArray(data)) {
      throw new ArrApiError(
        `Expected root folder list from ${this.appType} /rootfolder`,
        null,
        '/rootfolder',
      );
    }
    const folders: RootFolderOption[] = [];
    for (const raw of data) {
      if (!raw || typeof raw !== 'object' || Array.isArray(raw)) continue;
      const obj = raw as Record<string, unknown>;
      const id = typeof obj.id === 'number' ? obj.id : folders.length + 1;
      const folderPath = typeof obj.path === 'string' ? obj.path.trim() : '';
      if (!folderPath) continue;
      const name = typeof obj.name === 'string' && obj.name.trim() ? obj.name.trim() : null;
      folders.push({
        id,
        name,
        path: folderPath,
        free_space_bytes:
          typeof obj.freeSpace === 'number' && Number.isFinite(obj.freeSpace)
            ? obj.freeSpace
            : null,
        accessible: obj.accessible !== false,
      });
    }
    return folders;
  }

  async getQualityProfileOptions(): Promise<QualityProfileOption[]> {
    const data = await this.requestJson('GET', '/qualityprofile');
    if (!Array.isArray(data)) {
      throw new ArrApiError(
        `Expected profile list from ${this.appType} /qualityprofile`,
        null,
        '/qualityprofile',
      );
    }
    const profiles: QualityProfileOption[] = [];
    for (const raw of data) {
      if (!raw || typeof raw !== 'object' || Array.isArray(raw)) continue;
      const obj = raw as Record<string, unknown>;
      if (typeof obj.id !== 'number') continue;
      const name =
        typeof obj.name === 'string' && obj.name.trim()
          ? obj.name.trim()
          : `Profile #${obj.id}`;
      profiles.push({ id: obj.id, name });
    }
    return profiles;
  }

  async getMetadataProfileOptions(): Promise<MetadataProfileOption[]> {
    const data = await this.requestJson('GET', '/metadataprofile');
    if (!Array.isArray(data)) {
      return [];
    }
    const profiles: MetadataProfileOption[] = [];
    for (const raw of data) {
      if (!raw || typeof raw !== 'object' || Array.isArray(raw)) continue;
      const obj = raw as Record<string, unknown>;
      if (typeof obj.id !== 'number') continue;
      const name =
        typeof obj.name === 'string' && obj.name.trim()
          ? obj.name.trim()
          : `Metadata #${obj.id}`;
      profiles.push({ id: obj.id, name });
    }
    return profiles;
  }

  private sanitizeHttpUrl(raw: unknown): string | null {
    if (typeof raw !== 'string') return null;
    const trimmed = raw.trim();
    if (!trimmed) return null;
    try {
      const parsed = new URL(trimmed);
      if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
        return null;
      }
      return parsed.toString();
    } catch {
      return null;
    }
  }

  private cleanOverviewText(raw: unknown): string | null {
    if (typeof raw !== 'string') return null;
    const cleaned = raw
      .replace(/<[^>]*>/g, ' ')
      .replace(/\s+/g, ' ')
      .trim();
    return cleaned || null;
  }

  private extractBookCoverUrl(book: Record<string, unknown>): string | null {
    const direct =
      this.sanitizeHttpUrl(book.remoteCover) ?? this.sanitizeHttpUrl(book.remotePoster);
    if (direct) return direct;

    const inspectImages = (images: unknown): string | null => {
      if (!Array.isArray(images)) return null;
      for (const rawImg of images) {
        if (!rawImg || typeof rawImg !== 'object' || Array.isArray(rawImg)) continue;
        const img = rawImg as Record<string, unknown>;
        const coverType =
          typeof img.coverType === 'string' ? img.coverType.toLowerCase() : '';
        if (coverType === 'cover' || coverType === 'poster' || coverType === '') {
          const url = this.sanitizeHttpUrl(img.remoteUrl) ?? this.sanitizeHttpUrl(img.url);
          if (url) return url;
        }
      }
      return null;
    };

    const fromBook = inspectImages(book.images);
    if (fromBook) return fromBook;

    if (Array.isArray(book.editions)) {
      for (const rawEd of book.editions) {
        if (!rawEd || typeof rawEd !== 'object' || Array.isArray(rawEd)) continue;
        const ed = rawEd as Record<string, unknown>;
        const fromEd =
          this.sanitizeHttpUrl(ed.remoteCover) ?? inspectImages(ed.images);
        if (fromEd) return fromEd;
      }
    }
    return null;
  }

  private extractBookRating(book: Record<string, unknown>): number | null {
    const ratings = book.ratings;
    if (!ratings || typeof ratings !== 'object' || Array.isArray(ratings)) return null;
    const val = (ratings as Record<string, unknown>).value;
    if (typeof val === 'number' && Number.isFinite(val) && val > 0) {
      return Math.round(val * 10) / 10;
    }
    return null;
  }

  private extractBookStats(book: Record<string, unknown>): {
    hasFile: boolean;
    bookFileCount: number;
    sizeOnDiskBytes: number | null;
  } {
    const stats =
      book.statistics && typeof book.statistics === 'object' && !Array.isArray(book.statistics)
        ? (book.statistics as Record<string, unknown>)
        : null;

    const rawFileCount = stats?.bookFileCount ?? book.bookFileCount;
    const bookFileCount =
      typeof rawFileCount === 'number' && Number.isFinite(rawFileCount) && rawFileCount >= 0
        ? Math.round(rawFileCount)
        : 0;

    const rawSize = stats?.sizeOnDisk ?? book.sizeOnDisk;
    const sizeOnDiskBytes =
      typeof rawSize === 'number' && Number.isFinite(rawSize) && rawSize > 0 ? rawSize : null;

    const hasFile = bookFileCount > 0 || (sizeOnDiskBytes !== null && sizeOnDiskBytes > 0);
    return { hasFile, bookFileCount, sizeOnDiskBytes };
  }

  private extractBookAuthorInfo(book: Record<string, unknown>): {
    authorName: string | null;
    foreignAuthorId: string | null;
    libraryAuthorId: number | null;
  } {
    const authorObj =
      book.author && typeof book.author === 'object' && !Array.isArray(book.author)
        ? (book.author as Record<string, unknown>)
        : null;

    let authorName: string | null = null;
    if (authorObj) {
      if (typeof authorObj.authorName === 'string' && authorObj.authorName.trim()) {
        authorName = authorObj.authorName.trim();
      } else if (typeof authorObj.name === 'string' && authorObj.name.trim()) {
        authorName = authorObj.name.trim();
      }
    }

    const rawForeignAuthorId = authorObj?.foreignAuthorId ?? book.foreignAuthorId;
    const foreignAuthorId =
      typeof rawForeignAuthorId === 'string' && rawForeignAuthorId.trim()
        ? rawForeignAuthorId.trim()
        : typeof rawForeignAuthorId === 'number' && Number.isSafeInteger(rawForeignAuthorId)
          ? String(rawForeignAuthorId)
          : null;

    const rawAuthorId =
      typeof authorObj?.id === 'number' && authorObj.id > 0
        ? authorObj.id
        : typeof book.authorId === 'number' && book.authorId > 0
          ? book.authorId
          : null;

    return {
      authorName,
      foreignAuthorId,
      libraryAuthorId: rawAuthorId,
    };
  }

  private extractBookMonitoringState(book: Record<string, unknown>): {
    monitored: boolean;
    ebookMonitored: boolean | null;
    audiobookMonitored: boolean | null;
  } {
    const hasEbookFlag = typeof book.ebookMonitored === 'boolean';
    const hasAudioFlag = typeof book.audiobookMonitored === 'boolean';
    const ebookMonitored = hasEbookFlag ? (book.ebookMonitored as boolean) : null;
    const audiobookMonitored = hasAudioFlag ? (book.audiobookMonitored as boolean) : null;
    const monitored =
      hasEbookFlag || hasAudioFlag
        ? ebookMonitored === true || audiobookMonitored === true || book.monitored === true
        : book.monitored === true;
    return { monitored, ebookMonitored, audiobookMonitored };
  }

  private isBookMonitoredAsRequested(
    book: Record<string, unknown>,
    wantMonitored: boolean,
    wantEbook: boolean,
    wantAudiobook: boolean,
  ): boolean {
    if (!wantMonitored) return true;
    const hasEbookFlag = typeof book.ebookMonitored === 'boolean';
    const hasAudioFlag = typeof book.audiobookMonitored === 'boolean';
    if (hasEbookFlag || hasAudioFlag) {
      const ebookOk = !wantEbook || !hasEbookFlag || book.ebookMonitored === true;
      const audioOk = !wantAudiobook || !hasAudioFlag || book.audiobookMonitored === true;
      return ebookOk && audioOk && (book.ebookMonitored === true || book.audiobookMonitored === true);
    }
    return book.monitored === true;
  }

  private async getBookById(bookId: number): Promise<Record<string, unknown> | null> {
    const data = await this.requestJson('GET', `/book/${bookId}`);
    if (!data || typeof data !== 'object' || Array.isArray(data)) {
      return null;
    }
    return data as Record<string, unknown>;
  }

  private async getAuthorById(authorId: number): Promise<Record<string, unknown> | null> {
    const data = await this.requestJson('GET', `/author/${authorId}`);
    if (!data || typeof data !== 'object' || Array.isArray(data)) {
      return null;
    }
    return data as Record<string, unknown>;
  }

  async lookupBooks(term: string): Promise<BookLookupItem[]> {
    const trimmed = term.trim();
    if (!trimmed) return [];

    const data = await this.requestJson('GET', '/book/lookup', {
      params: { term: trimmed },
    });
    if (!Array.isArray(data)) {
      throw new ArrApiError(
        `Expected book lookup array from ${this.appType} /book/lookup`,
        null,
        '/book/lookup',
      );
    }

    const results: BookLookupItem[] = [];
    const seenIds = new Set<string>();

    for (const raw of data) {
      if (!raw || typeof raw !== 'object' || Array.isArray(raw)) continue;
      const book = raw as Record<string, unknown>;

      const rawForeignId = book.foreignBookId;
      const foreignBookId =
        typeof rawForeignId === 'string' && rawForeignId.trim()
          ? rawForeignId.trim()
          : typeof rawForeignId === 'number' && Number.isSafeInteger(rawForeignId)
            ? String(rawForeignId)
            : '';
      if (!foreignBookId || seenIds.has(foreignBookId)) continue;
      seenIds.add(foreignBookId);

      const title =
        typeof book.title === 'string' && book.title.trim()
          ? book.title.trim()
          : `Book #${foreignBookId}`;

      const editions = Array.isArray(book.editions)
        ? book.editions.filter(
            (e): e is Record<string, unknown> =>
              Boolean(e) && typeof e === 'object' && !Array.isArray(e),
          )
        : [];
      const primaryEdition =
        editions.find((e) => e.monitored === true) ?? editions[0] ?? null;

      const rawEdId = primaryEdition?.foreignEditionId ?? book.foreignEditionId;
      const foreignEditionId =
        typeof rawEdId === 'string' && rawEdId.trim()
          ? rawEdId.trim()
          : typeof rawEdId === 'number' && Number.isSafeInteger(rawEdId)
            ? String(rawEdId)
            : null;

      const releaseDate =
        typeof book.releaseDate === 'string' && book.releaseDate.trim()
          ? book.releaseDate.trim()
          : null;
      let year: number | null = null;
      if (releaseDate) {
        const parsedMs = Date.parse(releaseDate);
        if (!Number.isNaN(parsedMs)) {
          const y = new Date(parsedMs).getUTCFullYear();
          if (y >= 1000 && y <= 2200) year = y;
        }
      }

      const rawPages = book.pageCount ?? primaryEdition?.pageCount;
      const pageCount =
        typeof rawPages === 'number' && Number.isFinite(rawPages) && rawPages > 0
          ? Math.round(rawPages)
          : null;

      const genres = Array.isArray(book.genres)
        ? book.genres
            .filter((g): g is string => typeof g === 'string' && g.trim().length > 0)
            .map((g) => g.trim())
            .slice(0, 4)
        : [];

      const seriesTitle =
        typeof book.seriesTitle === 'string' && book.seriesTitle.trim()
          ? book.seriesTitle.trim()
          : null;

      const overview =
        this.cleanOverviewText(book.overview) ??
        this.cleanOverviewText(primaryEdition?.overview);

      const authorInfo = this.extractBookAuthorInfo(book);

      const libraryId =
        typeof book.id === 'number' && Number.isSafeInteger(book.id) && book.id > 0
          ? book.id
          : null;
      const inLibrary = libraryId !== null;
      const stats = inLibrary
        ? this.extractBookStats(book)
        : { hasFile: false, bookFileCount: 0, sizeOnDiskBytes: null };

      const monState = inLibrary
        ? this.extractBookMonitoringState(book)
        : { monitored: false, ebookMonitored: null, audiobookMonitored: null };

      results.push({
        foreign_book_id: foreignBookId,
        foreign_edition_id: foreignEditionId,
        title,
        author_name: authorInfo.authorName,
        foreign_author_id: authorInfo.foreignAuthorId,
        year,
        release_date: releaseDate,
        overview,
        page_count: pageCount,
        genres,
        rating: this.extractBookRating(book),
        format_hint: detectChaptarrFormat(book),
        series_title: seriesTitle,
        poster_url: this.extractBookCoverUrl(book),
        in_library: inLibrary,
        library_book_id: libraryId,
        library_author_id: authorInfo.libraryAuthorId,
        has_file: stats.hasFile,
        book_file_count: stats.bookFileCount,
        size_on_disk_bytes: stats.sizeOnDiskBytes,
        monitored: monState.monitored,
        ebook_monitored: monState.ebookMonitored,
        audiobook_monitored: monState.audiobookMonitored,
      });

      if (results.length >= 30) break;
    }

    // Hydrate matched library books via GET /book/{id} in small parallel batches
    // so bookFileCount and sizeOnDisk reflect actual downloaded files.
    const matchedIds = Array.from(
      new Set(
        results
          .map((item) => item.library_book_id)
          .filter((id): id is number => id !== null && id > 0),
      ),
    );

    if (matchedIds.length > 0) {
      const hydratedById = new Map<number, Record<string, unknown>>();
      const batchSize = 6;
      for (let idx = 0; idx < matchedIds.length; idx += batchSize) {
        const chunk = matchedIds.slice(idx, idx + batchSize);
        const settled = await Promise.allSettled(
          chunk.map(async (bookId) => ({
            bookId,
            record: await this.getBookById(bookId),
          })),
        );
        for (const outcome of settled) {
          if (outcome.status === 'fulfilled' && outcome.value.record) {
            hydratedById.set(outcome.value.bookId, outcome.value.record);
          }
        }
      }

      for (const item of results) {
        if (item.library_book_id === null) continue;
        const fullBook = hydratedById.get(item.library_book_id);
        if (!fullBook) continue;

        const stats = this.extractBookStats(fullBook);
        item.has_file = stats.hasFile;
        item.book_file_count = stats.bookFileCount;
        item.size_on_disk_bytes = stats.sizeOnDiskBytes;

        const monState = this.extractBookMonitoringState(fullBook);
        item.monitored = monState.monitored;
        item.ebook_monitored = monState.ebookMonitored;
        item.audiobook_monitored = monState.audiobookMonitored;
        const authorInfo = this.extractBookAuthorInfo(fullBook);
        if (authorInfo.libraryAuthorId !== null) {
          item.library_author_id = authorInfo.libraryAuthorId;
        }
        if (!item.author_name && authorInfo.authorName) {
          item.author_name = authorInfo.authorName;
        }
      }
    }

    return results;
  }

  private async findCanonicalBook(
    foreignBookId: string,
    lookupHint?: string,
  ): Promise<Record<string, unknown> | null> {
    const terms: string[] = [foreignBookId];
    if (lookupHint && lookupHint.trim() && lookupHint.trim() !== foreignBookId) {
      terms.push(lookupHint.trim());
    }

    for (const term of terms) {
      try {
        const raw = await this.requestJson('GET', '/book/lookup', {
          params: { term },
        });
        if (!Array.isArray(raw)) continue;
        const list = raw.filter(
          (entry): entry is Record<string, unknown> =>
            Boolean(entry) && typeof entry === 'object' && !Array.isArray(entry),
        );
        const exact = list.find((entry) => String(entry.foreignBookId ?? '') === foreignBookId);
        if (exact) return exact;
      } catch {
        // Try next lookup term if this query fails
      }
    }
    return null;
  }

  async addBook(input: AddBookRequestInput): Promise<AddedBookResult> {
    const foreignBookId = input.foreign_book_id.trim();
    if (!foreignBookId || foreignBookId.length > 128) {
      throw new ArrApiError('A valid foreignBookId is required.', 400, '/book');
    }

    const lookedUp = await this.findCanonicalBook(foreignBookId, input.lookup_hint);
    if (!lookedUp) {
      throw new ArrApiError(
        `Could not find book "${foreignBookId}" via ${this.appType} lookup.`,
        404,
        '/book/lookup',
      );
    }

    if (typeof lookedUp.id === 'number' && lookedUp.id > 0) {
      throw new ArrApiError(
        `"${String(lookedUp.title ?? foreignBookId)}" is already in your ${this.appType} library.`,
        409,
        '/book',
      );
    }

    const title =
      typeof lookedUp.title === 'string' && lookedUp.title.trim()
        ? lookedUp.title.trim()
        : `Book #${foreignBookId}`;

    const format: ChaptarrMediaFormat = input.media_format ?? 'both';
    const wantEbook = input.monitored && (format === 'both' || format === 'ebook');
    const wantAudiobook = input.monitored && (format === 'both' || format === 'audiobook');
    const isChaptarrDualMedia =
      this.appType === 'chaptarr' ||
      'ebookMonitored' in lookedUp ||
      'audiobookMonitored' in lookedUp;

    const rawEditions = Array.isArray(lookedUp.editions)
      ? lookedUp.editions.filter(
          (e): e is Record<string, unknown> =>
            Boolean(e) && typeof e === 'object' && !Array.isArray(e),
        )
      : [];
    const hasMonitoredEdition = rawEditions.some((ed) => ed.monitored === true);
    let preferredEditionIdx = 0;
    if (!hasMonitoredEdition && rawEditions.length > 1) {
      if (wantAudiobook && !wantEbook) {
        const audioIdx = rawEditions.findIndex((ed) => detectChaptarrFormat(ed) === 'audiobook');
        if (audioIdx >= 0) preferredEditionIdx = audioIdx;
      } else if (wantEbook && !wantAudiobook) {
        const ebookIdx = rawEditions.findIndex((ed) => detectChaptarrFormat(ed) === 'ebook');
        if (ebookIdx >= 0) preferredEditionIdx = ebookIdx;
      }
    }
    const editions = rawEditions.map((ed, idx) => ({
      ...ed,
      monitored: hasMonitoredEdition ? ed.monitored === true : idx === preferredEditionIdx,
    }));

    const existingAuthorObj =
      lookedUp.author && typeof lookedUp.author === 'object' && !Array.isArray(lookedUp.author)
        ? ({ ...(lookedUp.author as Record<string, unknown>) } as Record<string, unknown>)
        : {};
    const authorAlreadyInLibrary =
      typeof existingAuthorObj.id === 'number' && existingAuthorObj.id > 0;

    const authorMonitorMode =
      input.monitor === 'specificBook' ? 'none' : input.monitor;
    const authorMonitored =
      input.monitored || (authorAlreadyInLibrary && existingAuthorObj.monitored === true);
    const rootFolderClean = input.root_folder_path.trim();

    const authorPayload: Record<string, unknown> = {
      ...existingAuthorObj,
      qualityProfileId: input.quality_profile_id,
      metadataProfileId: input.metadata_profile_id,
      rootFolderPath: rootFolderClean,
      monitored: authorMonitored,
      monitorNewItems:
        typeof existingAuthorObj.monitorNewItems === 'string' && authorAlreadyInLibrary
          ? existingAuthorObj.monitorNewItems
          : input.monitor === 'all' || input.monitor === 'future'
            ? 'all'
            : 'none',
      addOptions: {
        monitor: authorMonitorMode,
        booksToMonitor: input.monitored ? [foreignBookId] : [],
        monitored: authorMonitored,
        searchForMissingBooks: false,
      },
    };

    if (isChaptarrDualMedia) {
      if ('ebookMonitored' in existingAuthorObj) {
        authorPayload.ebookMonitored =
          wantEbook || (authorAlreadyInLibrary && existingAuthorObj.ebookMonitored === true);
      }
      if ('audiobookMonitored' in existingAuthorObj) {
        authorPayload.audiobookMonitored =
          wantAudiobook || (authorAlreadyInLibrary && existingAuthorObj.audiobookMonitored === true);
      }
      if (
        'ebookQualityProfileId' in existingAuthorObj &&
        (!authorAlreadyInLibrary || !existingAuthorObj.ebookQualityProfileId)
      ) {
        authorPayload.ebookQualityProfileId = input.quality_profile_id;
      }
      if (
        'audiobookQualityProfileId' in existingAuthorObj &&
        (!authorAlreadyInLibrary || !existingAuthorObj.audiobookQualityProfileId)
      ) {
        authorPayload.audiobookQualityProfileId = input.quality_profile_id;
      }
      if (
        'ebookRootFolderPath' in existingAuthorObj &&
        (!authorAlreadyInLibrary || !existingAuthorObj.ebookRootFolderPath)
      ) {
        authorPayload.ebookRootFolderPath = rootFolderClean;
      }
      if (
        'audiobookRootFolderPath' in existingAuthorObj &&
        (!authorAlreadyInLibrary || !existingAuthorObj.audiobookRootFolderPath)
      ) {
        authorPayload.audiobookRootFolderPath = rootFolderClean;
      }
    }

    const payload: Record<string, unknown> = {
      ...lookedUp,
      title,
      foreignBookId,
      monitored: input.monitored,
      anyEditionOk: true,
      editions,
      author: authorPayload,
      addOptions: {
        searchForNewBook: input.search_on_add,
      },
    };

    if (isChaptarrDualMedia) {
      payload.ebookMonitored = wantEbook;
      payload.audiobookMonitored = wantAudiobook;
    }

    // Strip any zero/stale ID fields so Chaptarr/Readarr treats this as a fresh create
    delete payload.id;

    const createdRaw = await this.requestJson('POST', '/book', { body: payload });
    if (!createdRaw || typeof createdRaw !== 'object' || Array.isArray(createdRaw)) {
      throw new ArrApiError(
        `Unexpected response from ${this.appType} when adding "${title}"`,
        null,
        '/book',
      );
    }

    let created = createdRaw as Record<string, unknown>;
    const createdId = typeof created.id === 'number' ? created.id : 0;
    let repairedMonitoring = false;
    let searchTriggered = input.search_on_add;

    // Post-add monitoring verification & enforcement:
    // Chaptarr (dual ebook/audiobook monitoring) and Readarr (when author already exists
    // or monitor='none') can create the book with monitored/ebookMonitored/audiobookMonitored
    // reset to false. Enforce the requested monitoring state explicitly so the book is tracked.
    if (input.monitored && createdId > 0) {
      let liveBook = created;
      if (!this.isBookMonitoredAsRequested(liveBook, true, wantEbook, wantAudiobook)) {
        try {
          const fetched = await this.getBookById(createdId);
          if (fetched) liveBook = fetched;
        } catch {
          // Proceed with the response returned by POST /book
        }
      }

      const needsBookMonitorFix = !this.isBookMonitoredAsRequested(
        liveBook,
        true,
        wantEbook,
        wantAudiobook,
      );

      if (needsBookMonitorFix) {
        const hasDualOnLive =
          isChaptarrDualMedia ||
          typeof liveBook.ebookMonitored === 'boolean' ||
          typeof liveBook.audiobookMonitored === 'boolean';

        // Step 1: PUT /book/{id} with the full resource and updated monitoring flags
        const liveEditions = Array.isArray(liveBook.editions)
          ? liveBook.editions.filter(
              (e): e is Record<string, unknown> =>
                Boolean(e) && typeof e === 'object' && !Array.isArray(e),
            )
          : [];
        const liveHasMonEdition = liveEditions.some((ed) => ed.monitored === true);
        const patchedBookBody: Record<string, unknown> = {
          ...liveBook,
          id: createdId,
          monitored: true,
          ...(liveEditions.length > 0 && !liveHasMonEdition
            ? {
                editions: liveEditions.map((ed, idx) => ({
                  ...ed,
                  monitored: idx === 0,
                })),
              }
            : {}),
          ...(hasDualOnLive
            ? {
                ebookMonitored: wantEbook,
                audiobookMonitored: wantAudiobook,
              }
            : {}),
        };

        try {
          const updatedRaw = await this.requestJson('PUT', `/book/${createdId}`, {
            body: patchedBookBody,
          });
          if (updatedRaw && typeof updatedRaw === 'object' && !Array.isArray(updatedRaw)) {
            created = updatedRaw as Record<string, unknown>;
            repairedMonitoring = true;
          }
        } catch (err) {
          this.logger?.warning(
            'search',
            `Post-add PUT /book/${createdId} failed for "${title}": ${err instanceof Error ? err.message : String(err)}`,
            this.instanceId,
          );
        }

        // Step 2: If still not monitored as requested, call PUT /book/monitor
        if (!this.isBookMonitoredAsRequested(created, true, wantEbook, wantAudiobook)) {
          const monitorBodies: Record<string, unknown>[] = hasDualOnLive
            ? [
                {
                  bookIds: [createdId],
                  monitored: true,
                  ebookMonitored: wantEbook,
                  audiobookMonitored: wantAudiobook,
                },
                { bookIds: [createdId], monitored: true },
              ]
            : [{ bookIds: [createdId], monitored: true }];

          for (const monBody of monitorBodies) {
            try {
              await this.requestJson('PUT', '/book/monitor', { body: monBody });
              repairedMonitoring = true;
              const refreshed = await this.getBookById(createdId).catch(() => null);
              if (refreshed) {
                created = refreshed;
              }
              if (this.isBookMonitoredAsRequested(created, true, wantEbook, wantAudiobook)) {
                break;
              }
            } catch {
              // Try next fallback payload shape
            }
          }
        }

        if (repairedMonitoring) {
          const finalState = this.extractBookMonitoringState(created);
          this.logger?.info(
            'search',
            `Enforced monitoring on added book "${title}" (#${createdId}): monitored=${finalState.monitored}${
              finalState.ebookMonitored !== null ? `, ebook=${finalState.ebookMonitored}` : ''
            }${
              finalState.audiobookMonitored !== null
                ? `, audiobook=${finalState.audiobookMonitored}`
                : ''
            }`,
            this.instanceId,
          );
        }
      }

      // Ensure parent author is monitored when adding a monitored book
      // (Chaptarr skips searches/downloads for books under an unmonitored author).
      const createdAuthorInfo = this.extractBookAuthorInfo(created);
      const createdAuthorObj =
        created.author && typeof created.author === 'object' && !Array.isArray(created.author)
          ? (created.author as Record<string, unknown>)
          : null;
      if (
        createdAuthorInfo.libraryAuthorId !== null &&
        createdAuthorObj?.monitored === false
      ) {
        try {
          const liveAuthor = await this.getAuthorById(createdAuthorInfo.libraryAuthorId);
          if (liveAuthor && liveAuthor.monitored === false) {
            const authorUpdate: Record<string, unknown> = {
              ...liveAuthor,
              monitored: true,
            };
            // Remove addOptions/monitoringOptions so PUT /author never bulk-monitors other books
            delete authorUpdate.addOptions;
            delete authorUpdate.monitoringOptions;
            await this.requestJson('PUT', `/author/${createdAuthorInfo.libraryAuthorId}`, {
              body: authorUpdate,
            });
          }
        } catch {
          // Non-fatal: book itself is already added and monitored
        }
      }

      // If monitoring had to be enforced post-add and search_on_add was requested,
      // trigger BookSearch now that the book is confirmed monitored.
      if (repairedMonitoring && input.search_on_add) {
        try {
          await this.triggerBookSearchById(createdId);
          searchTriggered = true;
        } catch (err) {
          this.logger?.warning(
            'search',
            `Post-monitor BookSearch failed for "${title}" (#${createdId}): ${err instanceof Error ? err.message : String(err)}`,
            this.instanceId,
          );
        }
      }
    }

    const authorInfo = this.extractBookAuthorInfo(created);
    const fallbackAuthor = this.extractBookAuthorInfo(lookedUp);
    const finalMonState = this.extractBookMonitoringState(created);

    let createdYear: number | null = null;
    const rel =
      typeof created.releaseDate === 'string'
        ? created.releaseDate
        : typeof lookedUp.releaseDate === 'string'
          ? lookedUp.releaseDate
          : null;
    if (rel) {
      const ms = Date.parse(rel);
      if (!Number.isNaN(ms)) {
        const y = new Date(ms).getUTCFullYear();
        if (y >= 1000 && y <= 2200) createdYear = y;
      }
    }

    return {
      library_book_id: createdId,
      library_author_id: authorInfo.libraryAuthorId ?? fallbackAuthor.libraryAuthorId,
      foreign_book_id: foreignBookId,
      title:
        typeof created.title === 'string' && created.title.trim()
          ? created.title.trim()
          : title,
      author_name: authorInfo.authorName ?? fallbackAuthor.authorName,
      year: createdYear,
      monitored: finalMonState.monitored,
      ebook_monitored: finalMonState.ebookMonitored,
      audiobook_monitored: finalMonState.audiobookMonitored,
      search_triggered: searchTriggered,
    };
  }
}

function detectChaptarrFormat(
  record: Record<string, unknown>,
): 'audiobook' | 'ebook' | 'unknown' {
  const stringHints = [
    record.mediaType,
    record.bookType,
    record.format,
    record.mediaFormat,
  ]
    .filter((v): v is string => typeof v === 'string' && v.trim().length > 0)
    .map((v) => v.toLowerCase());

  for (const hint of stringHints) {
    if (hint.includes('audio')) return 'audiobook';
    if (hint.includes('ebook') || hint.includes('epub') || hint.includes('text')) {
      return 'ebook';
    }
  }

  if (typeof record.isEbook === 'boolean') {
    return record.isEbook ? 'ebook' : 'audiobook';
  }
  if (typeof record.isAudiobook === 'boolean') {
    return record.isAudiobook ? 'audiobook' : 'ebook';
  }

  if (Array.isArray(record.editions) && record.editions.length > 0) {
    let sawAudio = false;
    let sawEbook = false;
    for (const rawEd of record.editions) {
      if (!rawEd || typeof rawEd !== 'object' || Array.isArray(rawEd)) continue;
      const ed = rawEd as Record<string, unknown>;
      const fmt = typeof ed.format === 'string' ? ed.format.toLowerCase() : '';
      const mt = typeof ed.mediaType === 'string' ? ed.mediaType.toLowerCase() : '';
      if (fmt.includes('audio') || mt.includes('audio') || ed.isEbook === false) {
        sawAudio = true;
      } else if (fmt.includes('ebook') || fmt.includes('epub') || ed.isEbook === true) {
        sawEbook = true;
      }
    }
    if (sawAudio && !sawEbook) return 'audiobook';
    if (sawEbook && !sawAudio) return 'ebook';
  }

  if (
    (typeof record.narrator === 'string' && record.narrator.trim().length > 0) ||
    (typeof record.duration === 'number' && record.duration > 0)
  ) {
    return 'audiobook';
  }

  return 'unknown';
}

export class ChaptarrClient extends ReadarrClient {
  override readonly appType: AppType = 'chaptarr';
  private readonly chaptarrTarget: 'book' | 'ebooks' | 'audiobooks' | 'author';

  constructor(config: BaseClientConfig & { searchTarget?: SearchTarget }) {
    super(config);
    this.chaptarrTarget =
      config.searchTarget === 'ebooks' ||
      config.searchTarget === 'audiobooks' ||
      config.searchTarget === 'author'
        ? config.searchTarget
        : 'book';
  }

  private filterByFormat(records: Record<string, unknown>[]): Record<string, unknown>[] {
    if (this.chaptarrTarget !== 'ebooks' && this.chaptarrTarget !== 'audiobooks') {
      return records;
    }
    const desired = this.chaptarrTarget === 'audiobooks' ? 'audiobook' : 'ebook';
    const opposite = desired === 'audiobook' ? 'ebook' : 'audiobook';
    const explicitMatches = records.filter((rec) => detectChaptarrFormat(rec) === desired);
    if (explicitMatches.length > 0) {
      return explicitMatches;
    }
    return records.filter((rec) => detectChaptarrFormat(rec) !== opposite);
  }

  override async getMissing(options: WantedQueryOptions): Promise<MediaItem[]> {
    return this.collectPaginatedWanted(
      '/wanted/missing',
      options,
      (records) => this.parseBooksFiltered(records),
      this.chaptarrWantedParams(options.monitoredOnly),
    );
  }

  override async getCutoffUnmet(options: WantedQueryOptions): Promise<MediaItem[]> {
    return this.collectPaginatedWanted(
      '/wanted/cutoff',
      options,
      (records) => this.parseBooksFiltered(records),
      this.chaptarrWantedParams(options.monitoredOnly),
    );
  }

  private chaptarrWantedParams(monitoredOnly: boolean): Record<string, string> {
    const params: Record<string, string> = { includeAuthor: 'true' };
    if (monitoredOnly) params.monitored = 'true';
    return params;
  }

  private parseBooksFiltered(records: Record<string, unknown>[]): MediaItem[] {
    const filtered = this.filterByFormat(records);
    if (this.chaptarrTarget === 'author') {
      const grouped = new Map<string, MediaItem>();
      for (const book of filtered) {
        const authorId = book.authorId;
        if (typeof authorId !== 'number') continue;
        const key = `author:${authorId}`;
        const relMs = parseIsoTimestamp(book.releaseDate);
        const existing = grouped.get(key);
        if (existing) {
          if (relMs !== null && (existing.sortDate === null || relMs > existing.sortDate)) {
            existing.sortDate = relMs;
          }
          continue;
        }
        const author =
          book.author && typeof book.author === 'object'
            ? (book.author as Record<string, unknown>)
            : {};
        const authorName =
          typeof author.authorName === 'string' && author.authorName.trim()
            ? author.authorName.trim()
            : `Author #${authorId}`;

        grouped.set(key, {
          externalId: key,
          mediaType: 'author',
          title: authorName,
          sortDate: relMs,
          rawId: authorId,
          parentId: String(authorId),
          seasonNumber: null,
        });
      }
      return Array.from(grouped.values());
    }

    const items: MediaItem[] = [];
    for (const book of filtered) {
      const bookId = book.id;
      if (typeof bookId !== 'number') continue;
      const author =
        book.author && typeof book.author === 'object'
          ? (book.author as Record<string, unknown>)
          : {};
      const authorName =
        typeof author.authorName === 'string' && author.authorName.trim()
          ? author.authorName.trim()
          : typeof book.authorTitle === 'string'
            ? book.authorTitle.trim()
            : '';
      const bookTitle =
        typeof book.title === 'string' && book.title.trim()
          ? book.title.trim()
          : `Book #${bookId}`;
      const title =
        authorName && !authorName.toLowerCase().endsWith(bookTitle.toLowerCase())
          ? `${authorName} - ${bookTitle}`
          : bookTitle;

      items.push({
        externalId: String(bookId),
        mediaType: 'book',
        title,
        sortDate: parseIsoTimestamp(book.releaseDate),
        rawId: bookId,
        parentId: typeof book.authorId === 'number' ? String(book.authorId) : null,
        seasonNumber: null,
      });
    }
    return items;
  }
}

function detectWhisparrItemType(record: Record<string, unknown>): 'movie' | 'scene' {
  const rawType = typeof record.itemType === 'string' ? record.itemType.toLowerCase() : '';
  if (rawType === 'movie') return 'movie';
  if (rawType === 'scene') return 'scene';
  if (typeof record.stashId === 'string' && record.stashId.trim().length > 0) return 'scene';
  if (typeof record.tmdbId === 'number' && record.tmdbId > 0) return 'movie';
  return 'scene';
}

export class WhisparrClient extends RadarrClient {
  override readonly appType: AppType = 'whisparr';
  override readonly defaultApiVersion: ApiVersion = 'v3';
  override readonly defaultSortKey = 'airDateUtc';
  protected override readonly itemMediaType: MediaType = 'scene';
  private readonly whisparrMode: WhisparrMode;
  private readonly searchTarget: 'both' | 'scenes' | 'movies';

  constructor(
    config: BaseClientConfig & {
      whisparrMode?: WhisparrMode;
      searchTarget?: SearchTarget;
    },
  ) {
    super(config);
    this.whisparrMode = config.whisparrMode ?? 'v3';
    this.searchTarget =
      config.searchTarget === 'scenes' || config.searchTarget === 'movies'
        ? config.searchTarget
        : 'both';
  }

  private matchesWhisparrTarget(record: Record<string, unknown>): boolean {
    if (this.searchTarget === 'both') return true;
    const itemType = detectWhisparrItemType(record);
    return this.searchTarget === 'movies' ? itemType === 'movie' : itemType === 'scene';
  }

  protected override toMovieMediaItem(movie: Record<string, unknown>): MediaItem | null {
    const item = super.toMovieMediaItem(movie);
    if (!item) return null;
    return {
      ...item,
      mediaType: detectWhisparrItemType(movie),
    };
  }

  private parseV2Episodes(records: Record<string, unknown>[]): MediaItem[] {
    const items: MediaItem[] = [];
    for (const ep of records) {
      const epId = ep.id;
      if (typeof epId !== 'number') continue;
      const series =
        ep.series && typeof ep.series === 'object'
          ? (ep.series as Record<string, unknown>)
          : {};
      const studio = typeof series.title === 'string' ? series.title.trim() : '';
      const epTitle =
        typeof ep.title === 'string' && ep.title.trim()
          ? ep.title.trim()
          : `Scene #${epId}`;
      items.push({
        externalId: String(epId),
        mediaType: 'episode',
        title: studio ? `${studio} - ${epTitle}` : epTitle,
        sortDate: parseIsoTimestamp(ep.airDateUtc ?? ep.airDate),
        rawId: epId,
        parentId: typeof ep.seriesId === 'number' ? String(ep.seriesId) : null,
        seasonNumber: null,
      });
    }
    return items;
  }

  override async getMissing(options: WantedQueryOptions): Promise<MediaItem[]> {
    if (this.whisparrMode === 'v2') {
      const params: Record<string, string> = { includeSeries: 'true' };
      if (options.monitoredOnly) params.monitored = 'true';
      return this.collectPaginatedWanted(
        '/wanted/missing',
        options,
        (records) => this.parseV2Episodes(records),
        params,
      );
    }

    if (options.limit <= 0) return [];
    const movies = await this.getAllMovies();
    const candidates: MediaItem[] = [];
    for (const movie of movies) {
      if (!this.matchesWhisparrTarget(movie)) continue;
      if (options.monitoredOnly && movie.monitored !== true) continue;
      if (movie.hasFile === true) continue;
      if (options.skipUnreleased && movie.isAvailable === false) continue;

      const item = this.toMovieMediaItem(movie);
      if (!item || options.excludeIds.has(item.externalId)) continue;
      candidates.push(item);
    }
    return sortMediaItems(candidates, options.strategy).slice(0, options.limit);
  }

  override async getCutoffUnmet(options: WantedQueryOptions): Promise<MediaItem[]> {
    if (this.whisparrMode === 'v2') {
      const params: Record<string, string> = { includeSeries: 'true' };
      if (options.monitoredOnly) params.monitored = 'true';
      return this.collectPaginatedWanted(
        '/wanted/cutoff',
        options,
        (records) => this.parseV2Episodes(records),
        params,
      );
    }

    if (options.limit <= 0) return [];
    const [movies, profiles] = await Promise.all([
      this.getAllMovies(),
      this.getQualityProfiles(),
    ]);
    const candidates: MediaItem[] = [];
    for (const movie of movies) {
      if (!this.matchesWhisparrTarget(movie)) continue;
      if (options.monitoredOnly && movie.monitored !== true) continue;
      if (!isMovieCutoffUnmet(movie, profiles)) continue;

      const item = this.toMovieMediaItem(movie);
      if (!item || options.excludeIds.has(item.externalId)) continue;
      candidates.push(item);
    }
    return sortMediaItems(candidates, options.strategy).slice(0, options.limit);
  }

  override async triggerSearch(item: MediaItem): Promise<CommandResult> {
    if (this.whisparrMode === 'v2') {
      if (item.rawId === null) {
        throw new ArrApiError(
          `Cannot trigger EpisodeSearch without ID for ${item.title}`,
          null,
          '/command',
        );
      }
      return this.postCommand({ name: 'EpisodeSearch', episodeIds: [item.rawId] });
    }
    return super.triggerSearch(item);
  }

  async triggerWhisparrSearchById(itemId: number): Promise<CommandResult> {
    if (!Number.isSafeInteger(itemId) || itemId <= 0) {
      throw new ArrApiError('Invalid Whisparr item ID for search', 400, '/command');
    }
    if (this.whisparrMode === 'v2') {
      return this.postCommand({ name: 'SeriesSearch', seriesId: itemId });
    }
    return this.postCommand({ name: 'MoviesSearch', movieIds: [itemId] });
  }

  private cleanWhisparrOverview(raw: unknown): string | null {
    if (typeof raw !== 'string') return null;
    const cleaned = raw
      .replace(/<[^>]*>/g, ' ')
      .replace(/\s+/g, ' ')
      .trim();
    return cleaned || null;
  }

  private unwrapWhisparrLookupEntry(raw: Record<string, unknown>): Record<string, unknown> {
    const nested =
      raw.movie && typeof raw.movie === 'object' && !Array.isArray(raw.movie)
        ? (raw.movie as Record<string, unknown>)
        : raw.scene && typeof raw.scene === 'object' && !Array.isArray(raw.scene)
          ? (raw.scene as Record<string, unknown>)
          : null;
    if (!nested) return raw;
    // IMPORTANT: Never copy raw.id from the outer LookupResource wrapper onto nested.
    // Whisparr v3 assigns sequential result indices (1, 2, 3, ...) to raw.id on /lookup/*
    // wrappers, whereas only nested.id (> 0) represents a real library database ID.
    return {
      ...nested,
      ...(typeof nested.foreignId !== 'string' && typeof raw.foreignId === 'string'
        ? { foreignId: raw.foreignId }
        : {}),
      ...(typeof nested.stashId !== 'string' && typeof raw.stashId === 'string'
        ? { stashId: raw.stashId }
        : {}),
      ...(typeof nested.itemType !== 'string' && typeof raw.itemType === 'string'
        ? { itemType: raw.itemType }
        : {}),
    };
  }

  private whisparrRecordMatchesIds(
    record: Record<string, unknown>,
    target: { foreignId: string; stashId: string | null; tmdbId: number | null },
  ): boolean {
    const recIds = this.extractWhisparrForeignIds(record);
    const norm = (val: string | null | undefined): string =>
      typeof val === 'string' ? val.trim().toLowerCase() : '';

    const targetForeign = norm(target.foreignId);
    const targetStash = norm(target.stashId);
    const recForeign = norm(recIds.foreignId);
    const recStash = norm(recIds.stashId);

    if (targetForeign && recForeign && targetForeign === recForeign) return true;
    if (targetStash && recStash && targetStash === recStash) return true;
    if (targetForeign && recStash && targetForeign === recStash) return true;
    if (targetStash && recForeign && targetStash === recForeign) return true;
    if (target.tmdbId !== null && recIds.tmdbId !== null && target.tmdbId === recIds.tmdbId) {
      return true;
    }
    return false;
  }

  private extractWhisparrForeignIds(rec: Record<string, unknown>): {
    foreignId: string;
    stashId: string | null;
    tmdbId: number | null;
  } {
    const stashId =
      typeof rec.stashId === 'string' && rec.stashId.trim() ? rec.stashId.trim() : null;
    const tmdbId =
      typeof rec.tmdbId === 'number' && Number.isSafeInteger(rec.tmdbId) && rec.tmdbId > 0
        ? rec.tmdbId
        : null;
    const rawForeign = rec.foreignId;
    const directForeign =
      typeof rawForeign === 'string' && rawForeign.trim()
        ? rawForeign.trim()
        : typeof rawForeign === 'number' && Number.isSafeInteger(rawForeign) && rawForeign > 0
          ? String(rawForeign)
          : '';

    const foreignId =
      directForeign ||
      stashId ||
      (tmdbId !== null ? String(tmdbId) : '') ||
      (typeof rec.tvdbId === 'number' && rec.tvdbId > 0 ? String(rec.tvdbId) : '') ||
      (typeof rec.tpdbId === 'string' && rec.tpdbId.trim() ? rec.tpdbId.trim() : '');

    return { foreignId, stashId, tmdbId };
  }

  private extractWhisparrPosterUrl(rec: Record<string, unknown>): string | null {
    const direct =
      this.sanitizeHttpUrl(rec.remotePoster) ?? this.sanitizeHttpUrl(rec.remoteCover);
    if (direct) return direct;

    if (Array.isArray(rec.images)) {
      const preferredOrder = ['screenshot', 'poster', 'cover', 'fanart', 'banner', ''];
      for (const wanted of preferredOrder) {
        for (const rawImg of rec.images) {
          if (!rawImg || typeof rawImg !== 'object' || Array.isArray(rawImg)) continue;
          const img = rawImg as Record<string, unknown>;
          const coverType =
            typeof img.coverType === 'string' ? img.coverType.toLowerCase() : '';
          if (wanted !== '' && coverType !== wanted) continue;
          const url = this.sanitizeHttpUrl(img.remoteUrl) ?? this.sanitizeHttpUrl(img.url);
          if (url) return url;
        }
      }
    }
    return null;
  }

  private extractWhisparrStudio(rec: Record<string, unknown>): string | null {
    if (typeof rec.studioTitle === 'string' && rec.studioTitle.trim()) {
      return rec.studioTitle.trim();
    }
    if (typeof rec.studio === 'string' && rec.studio.trim()) {
      return rec.studio.trim();
    }
    if (rec.studio && typeof rec.studio === 'object' && !Array.isArray(rec.studio)) {
      const s = rec.studio as Record<string, unknown>;
      if (typeof s.title === 'string' && s.title.trim()) return s.title.trim();
      if (typeof s.name === 'string' && s.name.trim()) return s.name.trim();
    }
    if (typeof rec.network === 'string' && rec.network.trim()) {
      return rec.network.trim();
    }
    return null;
  }

  private extractWhisparrPerformers(rec: Record<string, unknown>): string[] {
    if (!Array.isArray(rec.credits)) return [];
    const seen = new Set<string>();
    const names: string[] = [];
    for (const rawCredit of rec.credits) {
      if (!rawCredit || typeof rawCredit !== 'object' || Array.isArray(rawCredit)) continue;
      const credit = rawCredit as Record<string, unknown>;
      const performerObj =
        credit.performer && typeof credit.performer === 'object' && !Array.isArray(credit.performer)
          ? (credit.performer as Record<string, unknown>)
          : null;
      const candidate =
        (typeof performerObj?.name === 'string' && performerObj.name.trim()) ||
        (typeof credit.personName === 'string' && credit.personName.trim()) ||
        (typeof credit.name === 'string' && credit.name.trim()) ||
        '';
      if (!candidate) continue;
      const norm = candidate.toLowerCase();
      if (seen.has(norm)) continue;
      seen.add(norm);
      names.push(candidate);
      if (names.length >= 5) break;
    }
    return names;
  }

  private async fetchWhisparrV3LookupEndpoint(
    endpoint: string,
    params: Record<string, string>,
  ): Promise<Record<string, unknown>[]> {
    const data = await this.requestJson('GET', endpoint, { params });
    if (!Array.isArray(data)) {
      return [];
    }
    return data
      .filter(
        (entry): entry is Record<string, unknown> =>
          Boolean(entry) && typeof entry === 'object' && !Array.isArray(entry),
      )
      .map((entry) => this.unwrapWhisparrLookupEntry(entry));
  }

  private async fetchWhisparrV3LookupRaw(
    term: string,
    typeFilter: WhisparrLookupTypeFilter,
  ): Promise<{ record: Record<string, unknown>; hintType: 'scene' | 'movie' | null }[]> {
    const fetchType = async (
      kind: 'scene' | 'movie',
    ): Promise<{ record: Record<string, unknown>; hintType: 'scene' | 'movie' }[]> => {
      try {
        const list = await this.fetchWhisparrV3LookupEndpoint(`/lookup/${kind}`, { term });
        return list.map((record) => ({ record, hintType: kind }));
      } catch (err) {
        if (err instanceof ArrApiError && (err.statusCode === 404 || err.statusCode === 405)) {
          const fallback = await this.fetchWhisparrV3LookupEndpoint('/movie/lookup', {
            term,
            itemType: kind,
          });
          return fallback.map((record) => ({ record, hintType: kind }));
        }
        throw err;
      }
    };

    if (typeFilter === 'scene') {
      return fetchType('scene');
    }
    if (typeFilter === 'movie') {
      return fetchType('movie');
    }

    const [sceneOutcome, movieOutcome] = await Promise.allSettled([
      fetchType('scene'),
      fetchType('movie'),
    ]);

    const combined: { record: Record<string, unknown>; hintType: 'scene' | 'movie' | null }[] = [];
    if (sceneOutcome.status === 'fulfilled') {
      combined.push(...sceneOutcome.value);
    }
    if (movieOutcome.status === 'fulfilled') {
      combined.push(...movieOutcome.value);
    }

    if (combined.length > 0) {
      return combined;
    }

    // If both dedicated endpoints failed, fall back to unified /movie/lookup
    if (sceneOutcome.status === 'rejected' && movieOutcome.status === 'rejected') {
      try {
        const unified = await this.fetchWhisparrV3LookupEndpoint('/movie/lookup', { term });
        return unified.map((record) => ({ record, hintType: null }));
      } catch {
        throw sceneOutcome.reason;
      }
    }

    return [];
  }

  private async lookupWhisparrV2Sites(term: string): Promise<WhisparrLookupItem[]> {
    const data = await this.requestJson('GET', '/series/lookup', { params: { term } });
    if (!Array.isArray(data)) {
      throw new ArrApiError(
        `Expected series lookup array from whisparr /series/lookup`,
        null,
        '/series/lookup',
      );
    }

    const results: WhisparrLookupItem[] = [];
    const seen = new Set<string>();

    for (const raw of data) {
      if (!raw || typeof raw !== 'object' || Array.isArray(raw)) continue;
      const site = raw as Record<string, unknown>;
      const ids = this.extractWhisparrForeignIds(site);
      if (!ids.foreignId || seen.has(ids.foreignId)) continue;
      seen.add(ids.foreignId);

      const title =
        typeof site.title === 'string' && site.title.trim()
          ? site.title.trim()
          : `Site #${ids.foreignId}`;
      const libraryId =
        typeof site.id === 'number' && Number.isSafeInteger(site.id) && site.id > 0
          ? site.id
          : null;
      const inLibrary = libraryId !== null;
      const stats =
        site.statistics && typeof site.statistics === 'object' && !Array.isArray(site.statistics)
          ? (site.statistics as Record<string, unknown>)
          : null;
      const epFileCount =
        typeof stats?.episodeFileCount === 'number' ? Math.round(stats.episodeFileCount) : 0;
      const epCount =
        typeof stats?.episodeCount === 'number' ? Math.round(stats.episodeCount) : 0;
      const sizeBytes =
        typeof stats?.sizeOnDisk === 'number' && stats.sizeOnDisk > 0 ? stats.sizeOnDisk : null;

      results.push({
        foreign_id: ids.foreignId,
        stash_id: ids.stashId,
        tmdb_id: ids.tmdbId,
        item_type: 'site',
        title,
        studio: this.extractWhisparrStudio(site),
        performers: [],
        year: typeof site.year === 'number' && site.year > 0 ? site.year : null,
        release_date: null,
        runtime_minutes:
          typeof site.runtime === 'number' && site.runtime > 0 ? Math.round(site.runtime) : null,
        overview: this.cleanWhisparrOverview(site.overview),
        genres: Array.isArray(site.genres)
          ? site.genres
              .filter((g): g is string => typeof g === 'string' && g.trim().length > 0)
              .map((g) => g.trim())
              .slice(0, 4)
          : [],
        poster_url: this.extractWhisparrPosterUrl(site),
        in_library: inLibrary,
        library_id: libraryId,
        has_file: epFileCount > 0 || (sizeBytes !== null && sizeBytes > 0),
        monitored: inLibrary && site.monitored === true,
        quality_profile_id:
          typeof site.qualityProfileId === 'number' && site.qualityProfileId > 0
            ? site.qualityProfileId
            : null,
        file_quality: null,
        size_on_disk_bytes: sizeBytes,
        cutoff_met: null,
        episode_file_count: epFileCount,
        episode_count: epCount,
      });

      if (results.length >= 30) break;
    }

    // Hydrate matched v2 sites via GET /series/{id}
    const matchedIds = Array.from(
      new Set(
        results
          .map((item) => item.library_id)
          .filter((id): id is number => id !== null && id > 0),
      ),
    );
    if (matchedIds.length > 0) {
      const hydrated = new Map<number, Record<string, unknown>>();
      const notFoundIds = new Set<number>();
      const batchSize = 6;
      for (let i = 0; i < matchedIds.length; i += batchSize) {
        const chunk = matchedIds.slice(i, i + batchSize);
        const settled = await Promise.allSettled(
          chunk.map(async (seriesId) => {
            try {
              const rec = await this.requestJson('GET', `/series/${seriesId}`);
              return {
                seriesId,
                notFound: false,
                rec:
                  rec && typeof rec === 'object' && !Array.isArray(rec)
                    ? (rec as Record<string, unknown>)
                    : null,
              };
            } catch (err) {
              if (err instanceof ArrApiError && err.statusCode === 404) {
                return { seriesId, notFound: true, rec: null };
              }
              throw err;
            }
          }),
        );
        for (const outcome of settled) {
          if (outcome.status === 'fulfilled') {
            if (outcome.value.notFound) {
              notFoundIds.add(outcome.value.seriesId);
            } else if (outcome.value.rec) {
              hydrated.set(outcome.value.seriesId, outcome.value.rec);
            }
          }
        }
      }

      for (const item of results) {
        if (item.library_id === null) continue;
        if (notFoundIds.has(item.library_id)) {
          item.in_library = false;
          item.library_id = null;
          item.has_file = false;
          item.monitored = false;
          item.quality_profile_id = null;
          item.size_on_disk_bytes = null;
          item.episode_file_count = 0;
          item.episode_count = 0;
          continue;
        }
        const full = hydrated.get(item.library_id);
        if (!full) continue;
        if (
          !this.whisparrRecordMatchesIds(full, {
            foreignId: item.foreign_id,
            stashId: item.stash_id,
            tmdbId: item.tmdb_id,
          })
        ) {
          item.in_library = false;
          item.library_id = null;
          item.has_file = false;
          item.monitored = false;
          item.quality_profile_id = null;
          item.size_on_disk_bytes = null;
          item.episode_file_count = 0;
          item.episode_count = 0;
          continue;
        }
        const stats =
          full.statistics && typeof full.statistics === 'object' && !Array.isArray(full.statistics)
            ? (full.statistics as Record<string, unknown>)
            : null;
        if (typeof stats?.episodeFileCount === 'number') {
          item.episode_file_count = Math.round(stats.episodeFileCount);
        }
        if (typeof stats?.episodeCount === 'number') {
          item.episode_count = Math.round(stats.episodeCount);
        }
        if (typeof stats?.sizeOnDisk === 'number' && stats.sizeOnDisk > 0) {
          item.size_on_disk_bytes = stats.sizeOnDisk;
        }
        item.has_file =
          (item.episode_file_count ?? 0) > 0 ||
          (item.size_on_disk_bytes !== null && item.size_on_disk_bytes > 0);
        if (typeof full.monitored === 'boolean') {
          item.monitored = full.monitored;
        }
      }
    }

    return results;
  }

  async lookupWhisparr(
    term: string,
    typeFilter: WhisparrLookupTypeFilter = 'all',
  ): Promise<WhisparrLookupItem[]> {
    const trimmed = term.trim();
    if (!trimmed) return [];

    if (this.whisparrMode === 'v2') {
      return this.lookupWhisparrV2Sites(trimmed);
    }

    const rawEntries = await this.fetchWhisparrV3LookupRaw(trimmed, typeFilter);
    const results: WhisparrLookupItem[] = [];
    const seenKeys = new Set<string>();

    for (const { record, hintType } of rawEntries) {
      const ids = this.extractWhisparrForeignIds(record);
      if (!ids.foreignId) continue;

      const itemType: 'scene' | 'movie' =
        hintType ?? detectWhisparrItemType(record);
      const dedupeKey = `${itemType}:${ids.foreignId}`;
      if (seenKeys.has(dedupeKey)) continue;
      seenKeys.add(dedupeKey);

      const title =
        typeof record.title === 'string' && record.title.trim()
          ? record.title.trim()
          : `${itemType === 'movie' ? 'Movie' : 'Scene'} #${ids.foreignId}`;

      const releaseDate =
        typeof record.releaseDate === 'string' && record.releaseDate.trim()
          ? record.releaseDate.trim()
          : null;
      let year: number | null =
        typeof record.year === 'number' && record.year >= 1900 && record.year <= 2200
          ? record.year
          : null;
      if (year === null && releaseDate) {
        const ms = Date.parse(releaseDate);
        if (!Number.isNaN(ms)) {
          const parsedYear = new Date(ms).getUTCFullYear();
          if (parsedYear >= 1900 && parsedYear <= 2200) year = parsedYear;
        }
      }

      const libraryId =
        typeof record.id === 'number' && Number.isSafeInteger(record.id) && record.id > 0
          ? record.id
          : null;
      const inLibrary = libraryId !== null;
      const fileInfo = inLibrary
        ? this.extractMovieFileInfo(record)
        : {
            hasFile: false,
            fileQuality: null,
            sizeOnDiskBytes: null,
            hasMovieFileObject: false,
          };

      results.push({
        foreign_id: ids.foreignId,
        stash_id: ids.stashId,
        tmdb_id: ids.tmdbId,
        item_type: itemType,
        title,
        studio: this.extractWhisparrStudio(record),
        performers: this.extractWhisparrPerformers(record),
        year,
        release_date: releaseDate,
        runtime_minutes:
          typeof record.runtime === 'number' && record.runtime > 0
            ? Math.round(record.runtime)
            : null,
        overview: this.cleanWhisparrOverview(record.overview),
        genres: Array.isArray(record.genres)
          ? record.genres
              .filter((g): g is string => typeof g === 'string' && g.trim().length > 0)
              .map((g) => g.trim())
              .slice(0, 4)
          : [],
        poster_url: this.extractWhisparrPosterUrl(record),
        in_library: inLibrary,
        library_id: libraryId,
        has_file: fileInfo.hasFile,
        monitored: inLibrary && record.monitored === true,
        quality_profile_id:
          typeof record.qualityProfileId === 'number' && record.qualityProfileId > 0
            ? record.qualityProfileId
            : null,
        file_quality: fileInfo.fileQuality,
        size_on_disk_bytes: fileInfo.sizeOnDiskBytes,
        cutoff_met: null,
      });

      if (results.length >= 30) break;
    }

    // Hydrate matched library items via GET /movie/{id} and evaluate cutoff against quality profiles
    const matchedIds = Array.from(
      new Set(
        results
          .map((item) => item.library_id)
          .filter((id): id is number => id !== null && id > 0),
      ),
    );

    if (matchedIds.length > 0) {
      const profilesPromise = this.getQualityProfiles().catch(
        () => new Map<number, Record<string, unknown>>(),
      );
      const hydratedById = new Map<number, Record<string, unknown>>();
      const notFoundIds = new Set<number>();
      const batchSize = 6;
      for (let i = 0; i < matchedIds.length; i += batchSize) {
        const chunk = matchedIds.slice(i, i + batchSize);
        const settled = await Promise.allSettled(
          chunk.map(async (movieId) => {
            try {
              const record = await this.getMovieById(movieId);
              return { movieId, notFound: false, record };
            } catch (err) {
              if (err instanceof ArrApiError && err.statusCode === 404) {
                return { movieId, notFound: true, record: null };
              }
              throw err;
            }
          }),
        );
        for (const outcome of settled) {
          if (outcome.status === 'fulfilled') {
            if (outcome.value.notFound) {
              notFoundIds.add(outcome.value.movieId);
            } else if (outcome.value.record) {
              hydratedById.set(outcome.value.movieId, outcome.value.record);
            }
          }
        }
      }

      const profiles = await profilesPromise;

      for (const item of results) {
        if (item.library_id === null) continue;
        if (notFoundIds.has(item.library_id)) {
          item.in_library = false;
          item.library_id = null;
          item.has_file = false;
          item.monitored = false;
          item.quality_profile_id = null;
          item.file_quality = null;
          item.size_on_disk_bytes = null;
          item.cutoff_met = null;
          continue;
        }
        const full = hydratedById.get(item.library_id);
        if (!full) continue;

        // Defense-in-depth: confirm the hydrated library record actually matches this
        // search item's external ID (foreignId / stashId / tmdbId) so an unrelated DB row
        // can never be misattributed to a non-library lookup result.
        if (
          !this.whisparrRecordMatchesIds(full, {
            foreignId: item.foreign_id,
            stashId: item.stash_id,
            tmdbId: item.tmdb_id,
          })
        ) {
          item.in_library = false;
          item.library_id = null;
          item.has_file = false;
          item.monitored = false;
          item.quality_profile_id = null;
          item.file_quality = null;
          item.size_on_disk_bytes = null;
          item.cutoff_met = null;
          continue;
        }

        const fileInfo = this.extractMovieFileInfo(full);
        item.has_file = fileInfo.hasFile;
        item.file_quality = fileInfo.fileQuality;
        item.size_on_disk_bytes = fileInfo.sizeOnDiskBytes;

        if (typeof full.monitored === 'boolean') {
          item.monitored = full.monitored;
        }
        if (typeof full.qualityProfileId === 'number' && full.qualityProfileId > 0) {
          item.quality_profile_id = full.qualityProfileId;
        }
        if (fileInfo.hasFile && fileInfo.hasMovieFileObject && profiles.size > 0) {
          item.cutoff_met = !isMovieCutoffUnmet(full, profiles);
        } else {
          item.cutoff_met = null;
        }
      }
    }

    return results;
  }

  private async findCanonicalWhisparrV3Item(
    foreignId: string,
    itemType: 'scene' | 'movie',
    lookupHint?: string,
  ): Promise<Record<string, unknown> | null> {
    const terms: string[] = [];
    const looksUuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(
      foreignId,
    );
    const looksNumeric = /^\d+$/.test(foreignId);

    if (looksUuid) {
      terms.push(`stash:${foreignId}`, foreignId);
    } else if (looksNumeric && itemType === 'movie') {
      terms.push(`tmdb:${foreignId}`, foreignId);
    } else {
      terms.push(foreignId);
    }

    if (lookupHint && lookupHint.trim() && !terms.includes(lookupHint.trim())) {
      terms.push(lookupHint.trim());
    }

    for (const term of terms) {
      try {
        const entries = await this.fetchWhisparrV3LookupRaw(term, itemType);
        const match = entries.find(({ record }) => {
          const ids = this.extractWhisparrForeignIds(record);
          return (
            ids.foreignId === foreignId ||
            ids.stashId === foreignId ||
            (ids.tmdbId !== null && String(ids.tmdbId) === foreignId)
          );
        });
        if (match) return match.record;
      } catch {
        // Try next lookup term
      }
    }

    return null;
  }

  async addWhisparrItem(input: AddWhisparrRequestInput): Promise<AddedWhisparrResult> {
    const foreignId = input.foreign_id.trim();
    if (!foreignId || foreignId.length > 128) {
      throw new ArrApiError('A valid foreign_id is required.', 400, '/movie');
    }

    if (this.whisparrMode === 'v2') {
      const searchTerms = [foreignId];
      if (input.lookup_hint && input.lookup_hint.trim() !== foreignId) {
        searchTerms.push(input.lookup_hint.trim());
      }
      let lookedUp: Record<string, unknown> | null = null;
      for (const term of searchTerms) {
        try {
          const raw = await this.requestJson('GET', '/series/lookup', { params: { term } });
          if (!Array.isArray(raw)) continue;
          const found = raw.find((entry) => {
            if (!entry || typeof entry !== 'object' || Array.isArray(entry)) return false;
            const ids = this.extractWhisparrForeignIds(entry as Record<string, unknown>);
            return ids.foreignId === foreignId;
          });
          if (found && typeof found === 'object') {
            lookedUp = found as Record<string, unknown>;
            break;
          }
        } catch {
          // Try next term
        }
      }

      if (!lookedUp) {
        throw new ArrApiError(
          `Could not find site "${foreignId}" via Whisparr lookup.`,
          404,
          '/series/lookup',
        );
      }
      if (typeof lookedUp.id === 'number' && lookedUp.id > 0) {
        throw new ArrApiError(
          `"${String(lookedUp.title ?? foreignId)}" is already in your Whisparr library.`,
          409,
          '/series',
        );
      }

      const title =
        typeof lookedUp.title === 'string' && lookedUp.title.trim()
          ? lookedUp.title.trim()
          : `Site #${foreignId}`;

      const payload: Record<string, unknown> = {
        ...lookedUp,
        title,
        qualityProfileId: input.quality_profile_id,
        rootFolderPath: input.root_folder_path.trim(),
        monitored: input.monitored,
        seasonFolder: true,
        addOptions: {
          monitor: 'all',
          searchForMissingEpisodes: input.search_on_add,
        },
      };
      delete payload.id;

      const createdRaw = await this.requestJson('POST', '/series', { body: payload });
      if (!createdRaw || typeof createdRaw !== 'object' || Array.isArray(createdRaw)) {
        throw new ArrApiError(`Unexpected response from Whisparr when adding "${title}"`, null, '/series');
      }
      const created = createdRaw as Record<string, unknown>;
      return {
        library_id: typeof created.id === 'number' ? created.id : 0,
        foreign_id: foreignId,
        item_type: 'site',
        title: typeof created.title === 'string' && created.title.trim() ? created.title.trim() : title,
        studio: this.extractWhisparrStudio(created) ?? this.extractWhisparrStudio(lookedUp),
        year: typeof created.year === 'number' && created.year > 0 ? created.year : null,
        monitored: created.monitored === true,
        has_file: false,
        search_triggered: input.search_on_add,
      };
    }

    // Whisparr v3 (Eros)
    const itemType: 'scene' | 'movie' = input.item_type === 'movie' ? 'movie' : 'scene';
    const lookedUp = await this.findCanonicalWhisparrV3Item(
      foreignId,
      itemType,
      input.lookup_hint,
    );
    if (!lookedUp) {
      throw new ArrApiError(
        `Could not find ${itemType} "${foreignId}" via Whisparr lookup.`,
        404,
        `/lookup/${itemType}`,
      );
    }

    const ids = this.extractWhisparrForeignIds(lookedUp);

    if (typeof lookedUp.id === 'number' && lookedUp.id > 0) {
      let confirmedInLibrary = false;
      try {
        const existing = await this.getMovieById(lookedUp.id);
        if (
          existing &&
          this.whisparrRecordMatchesIds(existing, {
            foreignId: ids.foreignId || foreignId,
            stashId: ids.stashId,
            tmdbId: ids.tmdbId,
          })
        ) {
          confirmedInLibrary = true;
        }
      } catch (err) {
        if (!(err instanceof ArrApiError && err.statusCode === 404)) {
          confirmedInLibrary = true;
        }
      }
      if (confirmedInLibrary) {
        throw new ArrApiError(
          `"${String(lookedUp.title ?? foreignId)}" is already in your Whisparr library.`,
          409,
          '/movie',
        );
      }
    }
    const title =
      typeof lookedUp.title === 'string' && lookedUp.title.trim()
        ? lookedUp.title.trim()
        : `${itemType === 'movie' ? 'Movie' : 'Scene'} #${foreignId}`;

    const payload: Record<string, unknown> = {
      ...lookedUp,
      title,
      foreignId: ids.foreignId || foreignId,
      ...(ids.stashId ? { stashId: ids.stashId } : {}),
      ...(ids.tmdbId !== null ? { tmdbId: ids.tmdbId } : {}),
      itemType,
      qualityProfileId: input.quality_profile_id,
      rootFolderPath: input.root_folder_path.trim(),
      monitored: input.monitored,
      addOptions: {
        monitor: 'movieOnly',
        searchForMovie: input.search_on_add,
        addMethod: 'manual',
      },
    };
    delete payload.id;

    const createdRaw = await this.requestJson('POST', '/movie', { body: payload });
    if (!createdRaw || typeof createdRaw !== 'object' || Array.isArray(createdRaw)) {
      throw new ArrApiError(
        `Unexpected response from Whisparr when adding "${title}"`,
        null,
        '/movie',
      );
    }

    let created = createdRaw as Record<string, unknown>;
    const createdId = typeof created.id === 'number' ? created.id : 0;
    let searchTriggered = input.search_on_add;

    // Post-add monitoring verification in case Whisparr defaulted monitored=false
    if (input.monitored && createdId > 0 && created.monitored !== true) {
      try {
        const updatedRaw = await this.requestJson('PUT', `/movie/${createdId}`, {
          body: { ...created, id: createdId, monitored: true },
        });
        if (updatedRaw && typeof updatedRaw === 'object' && !Array.isArray(updatedRaw)) {
          created = updatedRaw as Record<string, unknown>;
        }
        if (input.search_on_add) {
          await this.triggerWhisparrSearchById(createdId);
          searchTriggered = true;
        }
      } catch (err) {
        this.logger?.warning(
          'search',
          `Post-add monitoring enforcement failed for Whisparr "${title}" (#${createdId}): ${err instanceof Error ? err.message : String(err)}`,
          this.instanceId,
        );
      }
    }

    const fileInfo = this.extractMovieFileInfo(created);
    return {
      library_id: createdId,
      foreign_id: ids.foreignId || foreignId,
      item_type: detectWhisparrItemType(created),
      title:
        typeof created.title === 'string' && created.title.trim() ? created.title.trim() : title,
      studio: this.extractWhisparrStudio(created) ?? this.extractWhisparrStudio(lookedUp),
      year:
        typeof created.year === 'number' && created.year > 0
          ? created.year
          : typeof lookedUp.year === 'number' && lookedUp.year > 0
            ? lookedUp.year
            : null,
      monitored: created.monitored === true,
      has_file: fileInfo.hasFile,
      search_triggered: searchTriggered,
    };
  }
}

export function createArrClient(
  instance: Pick<
    InstanceRecord,
    | 'id'
    | 'app_type'
    | 'base_url'
    | 'api_key'
    | 'api_version'
    | 'sonarr_search_mode'
    | 'whisparr_mode'
    | 'search_target'
  > & {
    smart_season_min_episodes?: number;
    smart_season_min_percent?: number;
  },
  timeoutSeconds: number,
  logger?: AppLogger,
): BaseArrClient {
  const common: BaseClientConfig = {
    baseUrl: instance.base_url,
    apiKey: instance.api_key,
    apiVersion: instance.api_version,
    timeoutSeconds,
    instanceId: instance.id || null,
    logger,
  };

  switch (instance.app_type) {
    case 'radarr':
      return new RadarrClient(common);
    case 'sonarr':
      return new SonarrClient({
        ...common,
        searchMode: instance.sonarr_search_mode,
        searchTarget: instance.search_target,
        smartSeasonMinEpisodes: instance.smart_season_min_episodes,
        smartSeasonMinPercent: instance.smart_season_min_percent,
      });
    case 'lidarr':
      return new LidarrClient({
        ...common,
        searchTarget: instance.search_target,
      });
    case 'chaptarr':
      return new ChaptarrClient({
        ...common,
        searchTarget: instance.search_target,
      });
    case 'readarr':
      return new ReadarrClient({
        ...common,
        searchTarget: instance.search_target,
      });
    case 'whisparr':
      return new WhisparrClient({
        ...common,
        whisparrMode: instance.whisparr_mode,
        searchTarget: instance.search_target,
      });
  }
}
