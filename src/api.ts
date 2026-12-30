import type {
  AddBookPayload,
  AddedBookResult,
  AddedMovieResult,
  AddedMusicResult,
  AddedSeriesResult,
  AddedWhisparrResult,
  AddMoviePayload,
  AddMusicPayload,
  AddSeriesPayload,
  AddWhisparrPayload,
  AppSettings,
  BookLookupResponse,
  DashboardData,
  Instance,
  InstanceActivityResponse,
  InstanceAddDefaults,
  InstanceAddOptionsResponse,
  InstanceFormPayload,
  LidarrItemType,
  LidarrLookupTypeFilter,
  LogEntry,
  LogLevel,
  MovieLookupResponse,
  MusicLookupResponse,
  PassType,
  RunInstanceResponse,
  ScheduleRule,
  ScheduleRulePayload,
  SchedulesResponse,
  SearchHistoryEntry,
  SeriesLookupResponse,
  TestConnectionResponse,
  TriggerMovieSearchResponse,
  WhisparrLookupResponse,
  WhisparrLookupTypeFilter,
} from './types';

async function apiRequest<T>(path: string, init?: RequestInit): Promise<T> {
  const response = await fetch(path, {
    ...init,
    headers: {
      'Content-Type': 'application/json',
      Accept: 'application/json',
      ...(init?.headers ?? {}),
    },
  });

  const data = (await response.json().catch(() => ({}))) as Record<string, unknown>;
  if (!response.ok) {
    const msg =
      typeof data.error === 'string'
        ? data.error
        : `Request failed with HTTP ${response.status}`;
    throw new Error(msg);
  }
  return data as T;
}

export const api = {
  getDashboard: () => apiRequest<DashboardData>('/api/dashboard'),

  updateSettings: (
    patch: Partial<
      Pick<
        AppSettings,
        | 'global_dry_run'
        | 'global_hourly_cap'
        | 'request_timeout_seconds'
        | 'log_retention_rows'
        | 'dashboard_timer_style'
      >
    >,
  ) =>
    apiRequest<AppSettings>('/api/settings', {
      method: 'PATCH',
      body: JSON.stringify(patch),
    }),

  getInstances: () => apiRequest<{ instances: Instance[] }>('/api/instances'),

  createInstance: (payload: InstanceFormPayload) =>
    apiRequest<{ instance: Instance }>('/api/instances', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),

  updateInstance: (id: number, payload: Partial<InstanceFormPayload>) =>
    apiRequest<{ instance: Instance }>(`/api/instances/${id}`, {
      method: 'PUT',
      body: JSON.stringify(payload),
    }),

  deleteInstance: (id: number) =>
    apiRequest<{ deleted: boolean; id: number }>(`/api/instances/${id}`, {
      method: 'DELETE',
    }),

  testUnsavedInstance: (
    payload: Pick<
      InstanceFormPayload,
      | 'app_type'
      | 'base_url'
      | 'api_key'
      | 'api_version'
      | 'sonarr_search_mode'
      | 'whisparr_mode'
      | 'search_target'
    > & { editing_id?: number | null },
  ) =>
    apiRequest<TestConnectionResponse>('/api/instances/test', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),

  testSavedInstance: (id: number) =>
    apiRequest<TestConnectionResponse>(`/api/instances/${id}/test`, {
      method: 'POST',
    }),

  toggleInstance: (id: number) =>
    apiRequest<{ instance: Instance }>(`/api/instances/${id}/toggle`, {
      method: 'POST',
    }),

  toggleInstanceDryRun: (id: number) =>
    apiRequest<{ instance: Instance }>(`/api/instances/${id}/toggle-dry-run`, {
      method: 'POST',
    }),

  runInstanceNow: (id: number) =>
    apiRequest<RunInstanceResponse>(`/api/instances/${id}/run`, {
      method: 'POST',
    }),

  dryRunInstanceNow: (id: number) =>
    apiRequest<RunInstanceResponse>(`/api/instances/${id}/dry-run`, {
      method: 'POST',
    }),

  getInstanceActivity: (id: number) =>
    apiRequest<InstanceActivityResponse>(`/api/instances/${id}/activity`),

  getHistory: (params: {
    instanceId?: string;
    passType?: PassType | '';
    q?: string;
    includeDryRun?: boolean;
  }) => {
    const qs = new URLSearchParams();
    if (params.instanceId) qs.set('instance_id', params.instanceId);
    if (params.passType) qs.set('pass_type', params.passType);
    if (params.q && params.q.trim()) qs.set('q', params.q.trim());
    if (params.includeDryRun === false) qs.set('include_dry_run', '0');
    const suffix = qs.toString() ? `?${qs.toString()}` : '';
    return apiRequest<{ entries: SearchHistoryEntry[]; total: number }>(
      `/api/history${suffix}`,
    );
  },

  clearItemCooldown: (historyId: number) =>
    apiRequest<{ cleared: boolean }>(`/api/history/${historyId}/clear-cooldown`, {
      method: 'POST',
    }),

  clearInstanceCooldowns: (instanceId: number) =>
    apiRequest<{ cleared_count: number; instance_name: string }>(
      `/api/instances/${instanceId}/clear-cooldowns`,
      { method: 'POST' },
    ),

  getLogs: (params: { level?: LogLevel | ''; instanceId?: string; q?: string }) => {
    const qs = new URLSearchParams();
    if (params.level) qs.set('level', params.level);
    if (params.instanceId) qs.set('instance_id', params.instanceId);
    if (params.q && params.q.trim()) qs.set('q', params.q.trim());
    const suffix = qs.toString() ? `?${qs.toString()}` : '';
    return apiRequest<{ logs: LogEntry[] }>(`/api/logs${suffix}`);
  },

  clearLogs: () =>
    apiRequest<{ deleted: number }>('/api/logs', {
      method: 'DELETE',
    }),

  getSchedules: () => apiRequest<SchedulesResponse>('/api/schedules'),

  createSchedule: (payload: ScheduleRulePayload) =>
    apiRequest<{ rule: ScheduleRule }>('/api/schedules', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),

  updateSchedule: (id: number, payload: Partial<ScheduleRulePayload>) =>
    apiRequest<{ rule: ScheduleRule }>(`/api/schedules/${id}`, {
      method: 'PUT',
      body: JSON.stringify(payload),
    }),

  toggleSchedule: (id: number) =>
    apiRequest<{ rule: ScheduleRule }>(`/api/schedules/${id}/toggle`, {
      method: 'POST',
    }),

  deleteSchedule: (id: number) =>
    apiRequest<{ deleted: boolean; id: number }>(`/api/schedules/${id}`, {
      method: 'DELETE',
    }),

  getInstanceAddOptions: (instanceId: number) =>
    apiRequest<InstanceAddOptionsResponse>(`/api/instances/${instanceId}/add-options`),

  saveInstanceAddDefaults: (instanceId: number, defaults: InstanceAddDefaults) =>
    apiRequest<{ defaults: InstanceAddDefaults }>(
      `/api/instances/${instanceId}/add-defaults`,
      {
        method: 'PUT',
        body: JSON.stringify(defaults),
      },
    ),

  lookupMovies: (instanceId: number, query: string) =>
    apiRequest<MovieLookupResponse>(
      `/api/instances/${instanceId}/lookup/movies?q=${encodeURIComponent(query)}`,
    ),

  addMovie: (instanceId: number, payload: AddMoviePayload) =>
    apiRequest<{ movie: AddedMovieResult }>(`/api/instances/${instanceId}/movies`, {
      method: 'POST',
      body: JSON.stringify(payload),
    }),

  triggerLibraryMovieSearch: (
    instanceId: number,
    movieId: number,
    title?: string,
    passType: PassType = 'missing',
  ) =>
    apiRequest<TriggerMovieSearchResponse>(
      `/api/instances/${instanceId}/movies/${movieId}/search`,
      {
        method: 'POST',
        body: JSON.stringify({ title, pass_type: passType }),
      },
    ),

  lookupSeries: (instanceId: number, query: string) =>
    apiRequest<SeriesLookupResponse>(
      `/api/instances/${instanceId}/lookup/series?q=${encodeURIComponent(query)}`,
    ),

  addSeries: (instanceId: number, payload: AddSeriesPayload) =>
    apiRequest<{ series: AddedSeriesResult }>(`/api/instances/${instanceId}/series`, {
      method: 'POST',
      body: JSON.stringify(payload),
    }),

  triggerLibrarySeriesSearch: (
    instanceId: number,
    seriesId: number,
    title?: string,
    passType: PassType = 'missing',
  ) =>
    apiRequest<TriggerMovieSearchResponse>(
      `/api/instances/${instanceId}/series/${seriesId}/search`,
      {
        method: 'POST',
        body: JSON.stringify({ title, pass_type: passType }),
      },
    ),

  lookupBooks: (instanceId: number, query: string) =>
    apiRequest<BookLookupResponse>(
      `/api/instances/${instanceId}/lookup/books?q=${encodeURIComponent(query)}`,
    ),

  addBook: (instanceId: number, payload: AddBookPayload) =>
    apiRequest<{ book: AddedBookResult }>(`/api/instances/${instanceId}/books`, {
      method: 'POST',
      body: JSON.stringify(payload),
    }),

  triggerLibraryBookSearch: (
    instanceId: number,
    bookId: number,
    title?: string,
    passType: PassType = 'missing',
  ) =>
    apiRequest<TriggerMovieSearchResponse>(
      `/api/instances/${instanceId}/books/${bookId}/search`,
      {
        method: 'POST',
        body: JSON.stringify({ title, pass_type: passType }),
      },
    ),

  lookupWhisparr: (
    instanceId: number,
    query: string,
    typeFilter: WhisparrLookupTypeFilter = 'all',
  ) => {
    const qs = new URLSearchParams({ q: query });
    if (typeFilter !== 'all') qs.set('type', typeFilter);
    return apiRequest<WhisparrLookupResponse>(
      `/api/instances/${instanceId}/lookup/whisparr?${qs.toString()}`,
    );
  },

  addWhisparrItem: (instanceId: number, payload: AddWhisparrPayload) =>
    apiRequest<{ item: AddedWhisparrResult }>(`/api/instances/${instanceId}/whisparr`, {
      method: 'POST',
      body: JSON.stringify(payload),
    }),

  triggerLibraryWhisparrSearch: (
    instanceId: number,
    itemId: number,
    title?: string,
    passType: PassType = 'missing',
  ) =>
    apiRequest<TriggerMovieSearchResponse>(
      `/api/instances/${instanceId}/whisparr/${itemId}/search`,
      {
        method: 'POST',
        body: JSON.stringify({ title, pass_type: passType }),
      },
    ),

  lookupMusic: (
    instanceId: number,
    query: string,
    typeFilter: LidarrLookupTypeFilter = 'all',
  ) => {
    const qs = new URLSearchParams({ q: query });
    if (typeFilter !== 'all') qs.set('type', typeFilter);
    return apiRequest<MusicLookupResponse>(
      `/api/instances/${instanceId}/lookup/music?${qs.toString()}`,
    );
  },

  addMusicItem: (instanceId: number, payload: AddMusicPayload) =>
    apiRequest<{ item: AddedMusicResult }>(`/api/instances/${instanceId}/music`, {
      method: 'POST',
      body: JSON.stringify(payload),
    }),

  triggerLibraryMusicSearch: (
    instanceId: number,
    itemId: number,
    itemType: LidarrItemType,
    title?: string,
    passType: PassType = 'missing',
  ) =>
    apiRequest<TriggerMovieSearchResponse>(
      `/api/instances/${instanceId}/music/${itemId}/search`,
      {
        method: 'POST',
        body: JSON.stringify({ item_type: itemType, title, pass_type: passType }),
      },
    ),
};
