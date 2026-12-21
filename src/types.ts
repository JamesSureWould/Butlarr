export type AppType = 'radarr' | 'sonarr' | 'lidarr' | 'readarr' | 'whisparr';
export type ApiVersion = 'v1' | 'v3' | 'v5';
export type SonarrSearchMode = 'episode' | 'season';
export type WhisparrMode = 'v2' | 'v3';
export type SelectionStrategy = 'random' | 'newest_first' | 'oldest_first';
export type PassType = 'missing' | 'cutoff';
export type MediaType = 'movie' | 'episode' | 'season' | 'album' | 'book' | 'scene';
export type SearchStatus = 'triggered' | 'dry_run' | 'failed';
export type LogLevel = 'DEBUG' | 'INFO' | 'WARNING' | 'ERROR';

export interface AppSettings {
  global_dry_run: boolean;
  global_hourly_cap: number;
  request_timeout_seconds: number;
  log_retention_rows: number;
  updated_at: string;
}

export interface Instance {
  id: number;
  name: string;
  app_type: AppType;
  base_url: string;
  masked_api_key: string;
  api_version: ApiVersion;
  enabled: boolean;
  dry_run: boolean;
  sonarr_search_mode: SonarrSearchMode;
  whisparr_mode: WhisparrMode;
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
  searches_last_hour: number;
  next_run_at: string | null;
  is_running: boolean;
}

export interface InstanceFormPayload {
  name: string;
  app_type: AppType;
  base_url: string;
  api_key: string;
  api_version: ApiVersion;
  dry_run: boolean;
  sonarr_search_mode: SonarrSearchMode;
  whisparr_mode: WhisparrMode;
  selection_strategy: SelectionStrategy;
  interval_minutes: number;
  missing_batch_size: number;
  cutoff_batch_size: number;
  cooldown_days: number;
  max_queue_size: number;
  hourly_search_cap: number;
  monitored_only: boolean;
  skip_unreleased: boolean;
}

export interface DashboardData {
  settings: AppSettings;
  instances: Instance[];
  global_searches_last_hour: number;
  enabled_count: number;
  total_count: number;
}

export interface TestConnectionResponse {
  ok: boolean;
  app_name?: string;
  version?: string;
  api_version?: string;
  queue_count?: number | null;
  message?: string;
  error?: string;
  instance?: Instance | null;
}

export interface CycleResult {
  instance_id: number;
  instance_name: string;
  status: string;
  message: string;
  is_dry_run: boolean;
  queue_count: number | null;
}

export interface RunInstanceResponse {
  result: CycleResult;
  instance: Instance | null;
  global_searches_last_hour: number;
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
