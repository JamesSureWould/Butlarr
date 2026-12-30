export type AppType = 'radarr' | 'sonarr' | 'lidarr' | 'chaptarr' | 'readarr' | 'whisparr';
export type ApiVersion = 'v1' | 'v3' | 'v5';
export type SonarrSearchMode = 'episode' | 'season';
export type WhisparrMode = 'v2' | 'v3';
export type SearchTarget =
  | 'movie'
  | 'smart_backfill'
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

export interface AppTheme {
  accentText: string;
  cardBorder: string;
  clockStroke: string;
  subtleBg: string;
}

export const APP_THEME_BY_TYPE: Record<AppType, AppTheme> = {
  radarr: {
    accentText: 'text-orange-400',
    cardBorder: 'border-orange-500/30',
    clockStroke: '#fb923c',
    subtleBg: 'bg-orange-500/[0.03]',
  },
  sonarr: {
    accentText: 'text-sky-400',
    cardBorder: 'border-sky-500/30',
    clockStroke: '#38bdf8',
    subtleBg: 'bg-sky-500/[0.03]',
  },
  lidarr: {
    accentText: 'text-emerald-400',
    cardBorder: 'border-emerald-500/30',
    clockStroke: '#34d399',
    subtleBg: 'bg-emerald-500/[0.03]',
  },
  chaptarr: {
    accentText: 'text-violet-400',
    cardBorder: 'border-violet-500/30',
    clockStroke: '#a78bfa',
    subtleBg: 'bg-violet-500/[0.03]',
  },
  readarr: {
    accentText: 'text-violet-400',
    cardBorder: 'border-violet-500/30',
    clockStroke: '#a78bfa',
    subtleBg: 'bg-violet-500/[0.03]',
  },
  whisparr: {
    accentText: 'text-pink-400',
    cardBorder: 'border-pink-500/30',
    clockStroke: '#f472b6',
    subtleBg: 'bg-pink-500/[0.03]',
  },
};

export interface SearchTargetOption {
  value: SearchTarget;
  label: string;
  shortLabel: string;
  hint: string;
}

export const SEARCH_TARGET_OPTIONS_BY_APP: Record<AppType, SearchTargetOption[]> = {
  radarr: [
    {
      value: 'movie',
      label: 'Movies (MoviesSearch)',
      shortLabel: 'Movies',
      hint: 'Searches for individual missing or upgrade-eligible movies.',
    },
  ],
  sonarr: [
    {
      value: 'episode',
      label: 'Episodes (EpisodeSearch)',
      shortLabel: 'Episodes',
      hint: 'Triggers a targeted search for each individual missing or upgrade-eligible episode.',
    },
    {
      value: 'smart_backfill',
      label: 'Smart Backfill (Auto Episode / Season)',
      shortLabel: 'Smart Backfill',
      hint: 'Checks the full series, pivots to the earliest incomplete season (S01, S02…), and escalates to SeasonSearch when missing or upgrade-eligible episodes meet your threshold.',
    },
    {
      value: 'season',
      label: 'Seasons (SeasonSearch)',
      shortLabel: 'Seasons',
      hint: 'Deduplicates episodes by season and searches for full season packs.',
    },
    {
      value: 'series',
      label: 'Whole Series (SeriesSearch)',
      shortLabel: 'Series',
      hint: 'Deduplicates by show and triggers a full SeriesSearch per series.',
    },
  ],
  lidarr: [
    {
      value: 'album',
      label: 'Missing Albums (AlbumSearch)',
      shortLabel: 'Albums',
      hint: 'Searches for any wanted album that is missing tracks or eligible for a quality upgrade.',
    },
    {
      value: 'songs',
      label: 'Missing Songs / Partial Albums',
      shortLabel: 'Missing songs',
      hint: 'Targets albums that already have some tracks downloaded but are still missing individual songs, then triggers AlbumSearch to fill gaps.',
    },
    {
      value: 'artist',
      label: 'Whole Artists (ArtistSearch)',
      shortLabel: 'Artists',
      hint: 'Deduplicates wanted albums by artist and runs a full ArtistSearch.',
    },
  ],
  chaptarr: [
    {
      value: 'book',
      label: 'Ebooks & Audiobooks (BookSearch)',
      shortLabel: 'Ebooks & audiobooks',
      hint: 'Searches for all missing or upgrade-eligible ebooks and audiobooks in Chaptarr.',
    },
    {
      value: 'ebooks',
      label: 'Ebooks only (BookSearch)',
      shortLabel: 'Ebooks only',
      hint: 'Targets missing or upgrade-eligible ebooks only (skips audiobooks when format metadata is present).',
    },
    {
      value: 'audiobooks',
      label: 'Audiobooks only (BookSearch)',
      shortLabel: 'Audiobooks only',
      hint: 'Targets missing or upgrade-eligible audiobooks only (skips ebooks when format metadata is present).',
    },
    {
      value: 'author',
      label: 'Whole Authors (AuthorSearch)',
      shortLabel: 'Authors',
      hint: 'Deduplicates wanted books by author and triggers an AuthorSearch.',
    },
  ],
  readarr: [
    {
      value: 'book',
      label: 'Books (BookSearch)',
      shortLabel: 'Books',
      hint: 'Searches for individual missing or upgrade-eligible books.',
    },
    {
      value: 'author',
      label: 'Whole Authors (AuthorSearch)',
      shortLabel: 'Authors',
      hint: 'Deduplicates wanted books by author and runs an AuthorSearch.',
    },
  ],
  whisparr: [
    {
      value: 'both',
      label: 'Movies & Scenes (Both)',
      shortLabel: 'Movies & scenes',
      hint: 'Searches all missing or upgrade-eligible movies and scenes in your Whisparr library.',
    },
    {
      value: 'scenes',
      label: 'Scenes only',
      shortLabel: 'Scenes only',
      hint: 'Filters wanted items to scenes only (skips full-length movies).',
    },
    {
      value: 'movies',
      label: 'Movies only',
      shortLabel: 'Movies only',
      hint: 'Filters wanted items to full-length movies only (skips scenes).',
    },
  ],
};

export function defaultSearchTargetForApp(appType: AppType): SearchTarget {
  return SEARCH_TARGET_OPTIONS_BY_APP[appType][0].value;
}

export function formatSearchTargetLabel(appType: AppType, target: SearchTarget): string {
  const options = SEARCH_TARGET_OPTIONS_BY_APP[appType] ?? [];
  const found = options.find((opt) => opt.value === target);
  return found ? found.shortLabel : target;
}

export type DashboardTimerStyle = 'clock' | 'timestamp';

export interface AppSettings {
  global_dry_run: boolean;
  global_hourly_cap: number;
  request_timeout_seconds: number;
  log_retention_rows: number;
  dashboard_timer_style: DashboardTimerStyle;
  updated_at: string;
}

export type ScheduleAction = 'pause' | 'override';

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

export interface ScheduleRule {
  id: number;
  name: string;
  instance_id: number | null;
  instance_name: string | null;
  enabled: boolean;
  days_of_week: number[];
  start_time: string;
  end_time: string;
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

export interface ScheduleRulePayload {
  name: string;
  instance_id: number | null;
  enabled: boolean;
  days_of_week: number[];
  start_time: string;
  end_time: string;
  action: ScheduleAction;
  interval_minutes: number | null;
  selection_strategy: SelectionStrategy | null;
  search_target: SearchTarget | null;
  missing_batch_size: number | null;
  cutoff_batch_size: number | null;
  max_queue_size: number | null;
  hourly_search_cap: number | null;
  dry_run: boolean | null;
}

export interface SchedulesResponse {
  rules: ScheduleRule[];
  server_time_iso: string;
  server_timezone: string;
  server_day_of_week: number;
  server_time_hhmm: string;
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
  searches_last_hour: number;
  next_run_at: string | null;
  is_running: boolean;
  active_schedule: ActiveScheduleSummary | null;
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
export type SonarrMonitorOption =
  | 'all'
  | 'future'
  | 'missing'
  | 'existing'
  | 'firstSeason'
  | 'lastSeason'
  | 'pilot'
  | 'none';
export type SonarrSeriesType = 'standard' | 'daily' | 'anime';
export type ChaptarrMonitorOption =
  | 'specificBook'
  | 'all'
  | 'future'
  | 'missing'
  | 'existing'
  | 'none';
export type ChaptarrMediaFormat = 'both' | 'ebook' | 'audiobook';
export type LidarrMonitorOption =
  | 'all'
  | 'future'
  | 'missing'
  | 'existing'
  | 'latest'
  | 'first'
  | 'none';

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
  updated_at?: string;
}

export interface InstanceAddOptionsResponse {
  instance_id: number;
  app_type?: AppType;
  root_folders: RootFolderOption[];
  quality_profiles: QualityProfileOption[];
  metadata_profiles?: MetadataProfileOption[];
  defaults: InstanceAddDefaults;
  has_saved_defaults: boolean;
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

export interface MovieLookupResponse {
  instance_id: number;
  query: string;
  results: MovieLookupItem[];
}

export interface AddMoviePayload {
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

export interface SeriesLookupResponse {
  instance_id: number;
  query: string;
  results: SeriesLookupItem[];
}

export interface AddSeriesPayload {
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

export interface BookLookupResponse {
  instance_id: number;
  query: string;
  results: BookLookupItem[];
}

export interface AddBookPayload {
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

export interface TriggerMovieSearchResponse {
  ok: boolean;
  command_name: string;
  command_id: number | null;
  status: string;
  pass_type?: PassType;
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

export interface WhisparrLookupResponse {
  instance_id: number;
  query: string;
  whisparr_mode: WhisparrMode;
  results: WhisparrLookupItem[];
}

export interface AddWhisparrPayload {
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

export interface MusicLookupResponse {
  instance_id: number;
  query: string;
  results: MusicLookupItem[];
}

export interface AddMusicPayload {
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



