export type AppType = 'radarr' | 'sonarr' | 'lidarr' | 'chaptarr' | 'readarr' | 'whisparr';
export type ApiVersion = 'v1' | 'v3' | 'v5';
export type SonarrSearchMode = 'episode' | 'season';
export type WhisparrMode = 'v2' | 'v3';
export type SearchTarget =
  | 'movie'
  | 'episode'
  | 'season'
  | 'series'
  | 'album'
  | 'songs'
  | 'artist'
  | 'book'
  | 'ebooks'
  | 'audiobooks'
  | 'author'
  | 'both'
  | 'scenes'
  | 'movies';
export type SelectionStrategy = 'random' | 'newest_first' | 'oldest_first';
export type PassType = 'missing' | 'cutoff';
export type MediaType =
  | 'movie'
  | 'episode'
  | 'season'
  | 'series'
  | 'album'
  | 'artist'
  | 'book'
  | 'author'
  | 'scene';
export type SearchStatus = 'triggered' | 'dry_run' | 'failed';
export type LogLevel = 'DEBUG' | 'INFO' | 'WARNING' | 'ERROR';

export const APP_TYPES: readonly AppType[] = [
  'radarr',
  'sonarr',
  'lidarr',
  'chaptarr',
  'readarr',
  'whisparr',
];

export const DEFAULT_API_VERSION_BY_APP: Record<AppType, ApiVersion> = {
  radarr: 'v3',
  sonarr: 'v3',
  lidarr: 'v1',
  chaptarr: 'v1',
  readarr: 'v1',
  whisparr: 'v3',
};

export const ALLOWED_API_VERSIONS_BY_APP: Record<AppType, readonly ApiVersion[]> = {
  radarr: ['v3'],
  sonarr: ['v3', 'v5'],
  lidarr: ['v1'],
  chaptarr: ['v1'],
  readarr: ['v1'],
  whisparr: ['v3'],
};

export const DEFAULT_SEARCH_TARGET_BY_APP: Record<AppType, SearchTarget> = {
  radarr: 'movie',
  sonarr: 'episode',
  lidarr: 'album',
  chaptarr: 'book',
  readarr: 'book',
  whisparr: 'both',
};

export const ALLOWED_SEARCH_TARGETS_BY_APP: Record<AppType, readonly SearchTarget[]> = {
  radarr: ['movie'],
  sonarr: ['episode', 'season', 'series'],
  lidarr: ['album', 'songs', 'artist'],
  chaptarr: ['book', 'ebooks', 'audiobooks', 'author'],
  readarr: ['book', 'author'],
  whisparr: ['both', 'scenes', 'movies'],
};

export type DashboardTimerStyle = 'clock' | 'timestamp';

export interface AppSettings {
  global_dry_run: boolean;
  global_hourly_cap: number;
  request_timeout_seconds: number;
  log_retention_rows: number;
  dashboard_timer_style: DashboardTimerStyle;
  updated_at: string;
}

export interface InstanceRecord {
  id: number;
  name: string;
  app_type: AppType;
  base_url: string;
  api_key: string;
  api_version: ApiVersion;
  enabled: boolean;
  dry_run: boolean;
  sonarr_search_mode: SonarrSearchMode;
  whisparr_mode: WhisparrMode;
  search_target: SearchTarget;
  selection_strategy: SelectionStrategy;
  interval_minutes: number;
  missing_batch_size: number;
  cutoff_batch_size: number;
  cooldown_days: number;
  max_queue_size: number;
  hourly_search_cap: number;
  monitored_only: boolean;
  skip_unreleased: boolean;
  detected_version: string | null;
  last_queue_count: number | null;
  last_run_at: string | null;
  last_run_status: string | null;
  last_run_message: string | null;
  created_at: string;
  updated_at: string;
}

export interface PublicInstance extends Omit<InstanceRecord, 'api_key'> {
  masked_api_key: string;
  searches_last_hour: number;
  next_run_at: string | null;
  is_running: boolean;
}

export interface InstanceCreateInput {
  name: string;
  app_type: AppType;
  base_url: string;
  api_key: string;
  api_version?: ApiVersion;
  enabled?: boolean;
  dry_run?: boolean;
  sonarr_search_mode?: SonarrSearchMode;
  whisparr_mode?: WhisparrMode;
  search_target?: SearchTarget;
  selection_strategy?: SelectionStrategy;
  interval_minutes?: number;
  missing_batch_size?: number;
  cutoff_batch_size?: number;
  cooldown_days?: number;
  max_queue_size?: number;
  hourly_search_cap?: number;
  monitored_only?: boolean;
  skip_unreleased?: boolean;
}

export interface InstanceUpdateInput {
  name?: string;
  app_type?: AppType;
  base_url?: string;
  api_key?: string;
  api_version?: ApiVersion;
  enabled?: boolean;
  dry_run?: boolean;
  sonarr_search_mode?: SonarrSearchMode;
  whisparr_mode?: WhisparrMode;
  search_target?: SearchTarget;
  selection_strategy?: SelectionStrategy;
  interval_minutes?: number;
  missing_batch_size?: number;
  cutoff_batch_size?: number;
  cooldown_days?: number;
  max_queue_size?: number;
  hourly_search_cap?: number;
  monitored_only?: boolean;
  skip_unreleased?: boolean;
}

export interface SearchHistoryCreateInput {
  instance_id: number;
  media_type: MediaType;
  external_id: string;
  parent_id?: string | null;
  title: string;
  pass_type: PassType;
  command_name: string;
  is_dry_run: boolean;
  status: SearchStatus;
  error_message?: string | null;
}

export interface SearchHistoryEntry {
  id: number;
  instance_id: number;
  instance_name: string | null;
  media_type: MediaType;
  external_id: string;
  parent_id: string | null;
  title: string;
  pass_type: PassType;
  command_name: string;
  is_dry_run: boolean;
  status: SearchStatus;
  error_message: string | null;
  cooldown_active: boolean;
  searched_at: string;
}

export interface LogEntry {
  id: number;
  level: LogLevel;
  logger_name: string;
  instance_id: number | null;
  instance_name: string | null;
  message: string;
  created_at: string;
}

export interface SystemInfo {
  appName: string;
  version: string;
  branch: string | null;
  instanceName: string | null;
}

export interface QueueStatus {
  totalCount: number;
  count: number;
}

export interface MediaItem {
  externalId: string;
  mediaType: MediaType;
  title: string;
  sortDate: number | null;
  rawId: number | null;
  parentId: string | null;
  seasonNumber: number | null;
}

export interface CommandResult {
  commandName: string;
  commandId: number | null;
  status: string;
}

export interface PassSummary {
  pass_type: PassType;
  candidates_found: number;
  triggered: number;
  dry_run_count: number;
  failed: number;
  error: string | null;
  titles: string[];
}

export interface CycleResult {
  instance_id: number;
  instance_name: string;
  status: string;
  message: string;
  is_dry_run: boolean;
  queue_count: number | null;
  missing: PassSummary;
  cutoff: PassSummary;
}

export interface ActivityQueueItem {
  id: number;
  title: string;
  status: string;
  tracked_download_status: string | null;
  tracked_download_state: string | null;
  progress_percent: number | null;
  size_bytes: number | null;
  size_left_bytes: number | null;
  time_left: string | null;
  protocol: string | null;
  download_client: string | null;
  quality: string | null;
  messages: string[];
}

export interface ActivityTaskItem {
  id: number;
  name: string;
  status: string;
  started_at: string | null;
  message: string | null;
}

export interface InstanceActivityResponse {
  instance_id: number;
  total_queue_records: number;
  queue_items: ActivityQueueItem[];
  active_tasks: ActivityTaskItem[];
  fetched_at: string;
}
