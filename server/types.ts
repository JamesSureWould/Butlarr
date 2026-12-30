export type AppType = 'radarr' | 'sonarr' | 'lidarr' | 'chaptarr' | 'readarr' | 'whisparr';
export type ApiVersion = 'v1' | 'v3' | 'v5';
export type SonarrSearchMode = 'episode' | 'season';
export type WhisparrMode = 'v2' | 'v3';
export type SearchTarget =
  | 'movie'
  | 'episode'
  | 'season'
  | 'series'
  | 'smart_backfill'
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
  sonarr: ['smart_backfill', 'episode', 'season', 'series'],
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
  smart_season_min_episodes: number;
  smart_season_min_percent: number;
  detected_version: string | null;
  last_queue_count: number | null;
  last_run_at: string | null;
  last_run_status: string | null;
  last_run_message: string | null;
  created_at: string;
  updated_at: string;
}

export type ScheduleAction = 'pause' | 'override';

export interface ScheduleRule {
  id: number;
  name: string;
  instance_id: number | null;
  instance_name: string | null;
  enabled: boolean;
  days_of_week: number[]; // 0=Sun .. 6=Sat
  start_time: string; // HH:MM (24h)
  end_time: string; // HH:MM (24h)
  action: ScheduleAction;
  interval_minutes: number | null;
  selection_strategy: SelectionStrategy | null;
  search_target: SearchTarget | null;
  missing_batch_size: number | null;
  cutoff_batch_size: number | null;
  max_queue_size: number | null;
  hourly_search_cap: number | null;
  dry_run: boolean | null;
  created_at: string;
  updated_at: string;
}

export interface ScheduleRuleCreateInput {
  name: string;
  instance_id?: number | null;
  enabled?: boolean;
  days_of_week: number[];
  start_time: string;
  end_time: string;
  action: ScheduleAction;
  interval_minutes?: number | null;
  selection_strategy?: SelectionStrategy | null;
  search_target?: SearchTarget | null;
  missing_batch_size?: number | null;
  cutoff_batch_size?: number | null;
  max_queue_size?: number | null;
  hourly_search_cap?: number | null;
  dry_run?: boolean | null;
}

export type ScheduleRuleUpdateInput = Partial<ScheduleRuleCreateInput>;

export interface ActiveScheduleSummary {
  rule_id: number;
  rule_name: string;
  action: ScheduleAction;
  ends_at: string | null;
  summary: string;
  effective_interval_minutes: number;
  effective_selection_strategy: SelectionStrategy;
  effective_search_target: SearchTarget;
  effective_missing_batch_size: number;
  effective_cutoff_batch_size: number;
  effective_max_queue_size: number;
  effective_hourly_search_cap: number;
  effective_dry_run: boolean;
}

export interface PublicInstance extends Omit<InstanceRecord, 'api_key'> {
  masked_api_key: string;
  searches_last_hour: number;
  next_run_at: string | null;
  is_running: boolean;
  active_schedule: ActiveScheduleSummary | null;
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
  smart_season_min_episodes?: number;
  smart_season_min_percent?: number;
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
  smart_season_min_episodes?: number;
  smart_season_min_percent?: number;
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

export type RadarrMinimumAvailability = 'announced' | 'inCinemas' | 'released';

export const RADARR_MINIMUM_AVAILABILITIES: readonly RadarrMinimumAvailability[] = [
  'announced',
  'inCinemas',
  'released',
];

export type SonarrMonitorOption =
  | 'all'
  | 'future'
  | 'missing'
  | 'existing'
  | 'firstSeason'
  | 'lastSeason'
  | 'pilot'
  | 'none';

export const SONARR_MONITOR_OPTIONS: readonly SonarrMonitorOption[] = [
  'all',
  'future',
  'missing',
  'existing',
  'firstSeason',
  'lastSeason',
  'pilot',
  'none',
];

export type SonarrSeriesType = 'standard' | 'daily' | 'anime';

export const SONARR_SERIES_TYPES: readonly SonarrSeriesType[] = [
  'standard',
  'daily',
  'anime',
];

export type ChaptarrMonitorOption =
  | 'specificBook'
  | 'all'
  | 'future'
  | 'missing'
  | 'existing'
  | 'none';

export const CHAPTARR_MONITOR_OPTIONS: readonly ChaptarrMonitorOption[] = [
  'specificBook',
  'all',
  'future',
  'missing',
  'existing',
  'none',
];

export type ChaptarrMediaFormat = 'both' | 'ebook' | 'audiobook';

export const CHAPTARR_MEDIA_FORMATS: readonly ChaptarrMediaFormat[] = [
  'both',
  'ebook',
  'audiobook',
];

export type LidarrMonitorOption =
  | 'all'
  | 'future'
  | 'missing'
  | 'existing'
  | 'latest'
  | 'first'
  | 'none';

export const LIDARR_MONITOR_OPTIONS: readonly LidarrMonitorOption[] = [
  'all',
  'future',
  'missing',
  'existing',
  'latest',
  'first',
  'none',
];

export interface RootFolderOption {
  id: number;
  name?: string | null;
  path: string;
  free_space_bytes: number | null;
  accessible: boolean;
}

export interface QualityProfileOption {
  id: number;
  name: string;
}

export interface MetadataProfileOption {
  id: number;
  name: string;
}

export interface InstanceAddDefaults {
  instance_id: number;
  root_folder_path: string;
  quality_profile_id: number;
  minimum_availability: RadarrMinimumAvailability;
  monitored: boolean;
  search_on_add: boolean;
  sonarr_monitor: SonarrMonitorOption;
  sonarr_series_type: SonarrSeriesType;
  sonarr_season_folder: boolean;
  chaptarr_metadata_profile_id: number;
  chaptarr_monitor: ChaptarrMonitorOption;
  chaptarr_media_format: ChaptarrMediaFormat;
  lidarr_metadata_profile_id: number;
  lidarr_monitor: LidarrMonitorOption;
  updated_at: string;
}

export interface InstanceAddDefaultsInput {
  root_folder_path: string;
  quality_profile_id: number;
  minimum_availability?: RadarrMinimumAvailability;
  monitored?: boolean;
  search_on_add?: boolean;
  sonarr_monitor?: SonarrMonitorOption;
  sonarr_series_type?: SonarrSeriesType;
  sonarr_season_folder?: boolean;
  chaptarr_metadata_profile_id?: number;
  chaptarr_monitor?: ChaptarrMonitorOption;
  chaptarr_media_format?: ChaptarrMediaFormat;
  lidarr_metadata_profile_id?: number;
  lidarr_monitor?: LidarrMonitorOption;
}

export interface MovieLookupItem {
  tmdb_id: number;
  imdb_id: string | null;
  title: string;
  original_title: string | null;
  year: number | null;
  overview: string | null;
  runtime_minutes: number | null;
  studio: string | null;
  genres: string[];
  status: string | null;
  rating: number | null;
  poster_url: string | null;
  in_library: boolean;
  library_movie_id: number | null;
  has_file: boolean;
  monitored: boolean;
  quality_profile_id: number | null;
  path: string | null;
  file_quality: string | null;
  size_on_disk_bytes: number | null;
  cutoff_met: boolean | null;
}

export interface AddMovieRequestInput {
  tmdb_id: number;
  root_folder_path: string;
  quality_profile_id: number;
  minimum_availability: RadarrMinimumAvailability;
  monitored: boolean;
  search_on_add: boolean;
}

export interface AddedMovieResult {
  library_movie_id: number;
  tmdb_id: number;
  title: string;
  year: number | null;
  monitored: boolean;
  has_file: boolean;
  search_triggered: boolean;
}

export interface SeriesLookupItem {
  tvdb_id: number;
  imdb_id: string | null;
  title: string;
  year: number | null;
  overview: string | null;
  runtime_minutes: number | null;
  network: string | null;
  genres: string[];
  status: string | null;
  series_type: SonarrSeriesType;
  season_count: number;
  rating: number | null;
  poster_url: string | null;
  in_library: boolean;
  library_series_id: number | null;
  monitored: boolean;
  quality_profile_id: number | null;
  path: string | null;
  episode_file_count: number;
  episode_count: number;
  total_episode_count: number;
  size_on_disk_bytes: number | null;
}

export interface AddSeriesRequestInput {
  tvdb_id: number;
  root_folder_path: string;
  quality_profile_id: number;
  monitor: SonarrMonitorOption;
  series_type: SonarrSeriesType;
  season_folder: boolean;
  monitored: boolean;
  search_on_add: boolean;
}

export interface AddedSeriesResult {
  library_series_id: number;
  tvdb_id: number;
  title: string;
  year: number | null;
  monitored: boolean;
  season_count: number;
  search_triggered: boolean;
}

export interface BookLookupItem {
  foreign_book_id: string;
  foreign_edition_id: string | null;
  title: string;
  author_name: string | null;
  foreign_author_id: string | null;
  year: number | null;
  release_date: string | null;
  overview: string | null;
  page_count: number | null;
  genres: string[];
  rating: number | null;
  format_hint: 'ebook' | 'audiobook' | 'unknown';
  series_title: string | null;
  poster_url: string | null;
  in_library: boolean;
  library_book_id: number | null;
  library_author_id: number | null;
  has_file: boolean;
  book_file_count: number;
  size_on_disk_bytes: number | null;
  monitored: boolean;
  ebook_monitored?: boolean | null;
  audiobook_monitored?: boolean | null;
}

export interface AddBookRequestInput {
  foreign_book_id: string;
  lookup_hint?: string;
  root_folder_path: string;
  quality_profile_id: number;
  metadata_profile_id: number;
  monitor: ChaptarrMonitorOption;
  media_format?: ChaptarrMediaFormat;
  monitored: boolean;
  search_on_add: boolean;
}

export interface AddedBookResult {
  library_book_id: number;
  library_author_id: number | null;
  foreign_book_id: string;
  title: string;
  author_name: string | null;
  year: number | null;
  monitored: boolean;
  ebook_monitored?: boolean | null;
  audiobook_monitored?: boolean | null;
  search_triggered: boolean;
}

export type WhisparrItemType = 'scene' | 'movie' | 'site';
export type WhisparrLookupTypeFilter = 'all' | 'scene' | 'movie';

export interface WhisparrLookupItem {
  foreign_id: string;
  stash_id: string | null;
  tmdb_id: number | null;
  item_type: WhisparrItemType;
  title: string;
  studio: string | null;
  performers: string[];
  year: number | null;
  release_date: string | null;
  runtime_minutes: number | null;
  overview: string | null;
  genres: string[];
  poster_url: string | null;
  in_library: boolean;
  library_id: number | null;
  has_file: boolean;
  monitored: boolean;
  quality_profile_id: number | null;
  file_quality: string | null;
  size_on_disk_bytes: number | null;
  cutoff_met: boolean | null;
  episode_file_count?: number;
  episode_count?: number;
}

export interface AddWhisparrRequestInput {
  foreign_id: string;
  item_type: WhisparrItemType;
  lookup_hint?: string;
  root_folder_path: string;
  quality_profile_id: number;
  monitored: boolean;
  search_on_add: boolean;
}

export interface AddedWhisparrResult {
  library_id: number;
  foreign_id: string;
  item_type: WhisparrItemType;
  title: string;
  studio: string | null;
  year: number | null;
  monitored: boolean;
  has_file: boolean;
  search_triggered: boolean;
}

export type LidarrItemType = 'artist' | 'album';
export type LidarrLookupTypeFilter = 'all' | 'artist' | 'album';

export interface MusicLookupItem {
  foreign_id: string;
  item_type: LidarrItemType;
  title: string;
  artist_name: string | null;
  foreign_artist_id: string | null;
  album_type: string | null;
  disambiguation: string | null;
  year: number | null;
  release_date: string | null;
  overview: string | null;
  genres: string[];
  status: string | null;
  rating: number | null;
  poster_url: string | null;
  in_library: boolean;
  library_id: number | null;
  library_artist_id: number | null;
  monitored: boolean;
  quality_profile_id: number | null;
  metadata_profile_id: number | null;
  has_file: boolean;
  album_count: number;
  track_file_count: number;
  track_count: number;
  total_track_count: number;
  size_on_disk_bytes: number | null;
}

export interface AddMusicRequestInput {
  foreign_id: string;
  item_type: LidarrItemType;
  lookup_hint?: string;
  root_folder_path: string;
  quality_profile_id: number;
  metadata_profile_id: number;
  monitor: LidarrMonitorOption;
  monitored: boolean;
  search_on_add: boolean;
}

export interface AddedMusicResult {
  library_id: number;
  library_artist_id: number | null;
  foreign_id: string;
  item_type: LidarrItemType;
  title: string;
  artist_name: string | null;
  year: number | null;
  monitored: boolean;
  search_triggered: boolean;
}



