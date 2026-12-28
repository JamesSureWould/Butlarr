import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowUpCircle,
  BookOpen,
  Check,
  Film,
  Loader2,
  Plus,
  RefreshCw,
  Save,
  Search,
  SlidersHorizontal,
  Tv,
  X,
} from 'lucide-react';
import { api } from '../api';
import {
  APP_THEME_BY_TYPE,
  type BookLookupItem,
  type ChaptarrMediaFormat,
  type ChaptarrMonitorOption,
  type Instance,
  type InstanceAddDefaults,
  type MetadataProfileOption,
  type MovieLookupItem,
  type QualityProfileOption,
  type RadarrMinimumAvailability,
  type RootFolderOption,
  type SeriesLookupItem,
  type SonarrMonitorOption,
  type SonarrSeriesType,
} from '../types';

interface SearchViewProps {
  instances: Instance[];
  onNavigateToAdd: () => void;
  onChanged: () => Promise<void>;
}

type MediaScope = 'movies' | 'tv' | 'books';

interface CardNotice {
  tone: 'success' | 'error';
  text: string;
}

const MIN_AVAILABILITY_OPTIONS: { value: RadarrMinimumAvailability; label: string }[] = [
  { value: 'released', label: 'Released' },
  { value: 'inCinemas', label: 'In Cinemas' },
  { value: 'announced', label: 'Announced' },
];

const SONARR_MONITOR_CHOICES: { value: SonarrMonitorOption; label: string }[] = [
  { value: 'all', label: 'All Episodes' },
  { value: 'future', label: 'Future Episodes' },
  { value: 'missing', label: 'Missing Episodes' },
  { value: 'existing', label: 'Existing Episodes' },
  { value: 'firstSeason', label: 'First Season' },
  { value: 'lastSeason', label: 'Last Season' },
  { value: 'pilot', label: 'Pilot Episode' },
  { value: 'none', label: 'None' },
];

const SONARR_SERIES_TYPE_CHOICES: { value: SonarrSeriesType; label: string }[] = [
  { value: 'standard', label: 'Standard' },
  { value: 'daily', label: 'Daily' },
  { value: 'anime', label: 'Anime' },
];

const CHAPTARR_MONITOR_CHOICES: { value: ChaptarrMonitorOption; label: string }[] = [
  { value: 'specificBook', label: 'This Book Only' },
  { value: 'all', label: 'All Author Books' },
  { value: 'future', label: 'Future Books' },
  { value: 'missing', label: 'Missing Books' },
  { value: 'existing', label: 'Existing Books' },
  { value: 'none', label: 'None' },
];

const CHAPTARR_MEDIA_FORMAT_CHOICES: { value: ChaptarrMediaFormat; label: string }[] = [
  { value: 'both', label: 'Ebook & Audiobook' },
  { value: 'ebook', label: 'Ebook Only' },
  { value: 'audiobook', label: 'Audiobook Only' },
];

function formatBookMonitorLabel(book: BookLookupItem): string {
  const hasDual =
    typeof book.ebook_monitored === 'boolean' ||
    typeof book.audiobook_monitored === 'boolean';
  if (hasDual) {
    if (book.ebook_monitored && book.audiobook_monitored) {
      return 'Monitored (Ebook & Audio)';
    }
    if (book.ebook_monitored) return 'Monitored (Ebook)';
    if (book.audiobook_monitored) return 'Monitored (Audio)';
    return book.monitored ? 'Monitored' : 'Unmonitored';
  }
  return book.monitored ? 'Monitored' : 'Unmonitored';
}

function formatBytes(bytes: number | null): string {
  if (bytes === null || !Number.isFinite(bytes) || bytes < 0) return '';
  if (bytes === 0) return '0 B';
  const units = ['B', 'KB', 'MB', 'GB', 'TB', 'PB'];
  let val = bytes;
  let idx = 0;
  while (val >= 1024 && idx < units.length - 1) {
    val /= 1024;
    idx += 1;
  }
  return `${val >= 100 ? Math.round(val) : val.toFixed(1)} ${units[idx]}`;
}

function formatRootFolderLabel(folder: RootFolderOption): string {
  const free = formatBytes(folder.free_space_bytes);
  if (folder.name && folder.name !== folder.path) {
    return free
      ? `${folder.name} — ${folder.path} (${free} free)`
      : `${folder.name} — ${folder.path}`;
  }
  return free ? `${folder.path} (${free} free)` : folder.path;
}

function formatRuntime(minutes: number | null): string | null {
  if (!minutes || minutes <= 0) return null;
  if (minutes < 60) return `${minutes}m`;
  const h = Math.floor(minutes / 60);
  const m = minutes % 60;
  return m > 0 ? `${h}h ${m}m` : `${h}h`;
}

function formatMediaStatus(status: string | null): string | null {
  if (!status) return null;
  switch (status.toLowerCase()) {
    case 'released':
      return 'Released';
    case 'incinemas':
      return 'In Cinemas';
    case 'announced':
      return 'Announced';
    case 'continuing':
      return 'Continuing';
    case 'ended':
      return 'Ended';
    case 'upcoming':
      return 'Upcoming';
    case 'tba':
      return 'TBA';
    default:
      return status;
  }
}

function defaultsEqual(
  scope: MediaScope,
  a: InstanceAddDefaults | null,
  b: InstanceAddDefaults | null,
): boolean {
  if (!a || !b) return false;
  if (
    a.root_folder_path !== b.root_folder_path ||
    a.quality_profile_id !== b.quality_profile_id ||
    a.monitored !== b.monitored ||
    a.search_on_add !== b.search_on_add
  ) {
    return false;
  }
  if (scope === 'movies') {
    return a.minimum_availability === b.minimum_availability;
  }
  if (scope === 'tv') {
    return (
      a.sonarr_monitor === b.sonarr_monitor &&
      a.sonarr_series_type === b.sonarr_series_type &&
      a.sonarr_season_folder === b.sonarr_season_folder
    );
  }
  return (
    a.chaptarr_metadata_profile_id === b.chaptarr_metadata_profile_id &&
    a.chaptarr_monitor === b.chaptarr_monitor &&
    a.chaptarr_media_format === b.chaptarr_media_format
  );
}

export function SearchView({ instances, onNavigateToAdd, onChanged }: SearchViewProps) {
  const radarrInstances = useMemo(
    () => instances.filter((inst) => inst.app_type === 'radarr'),
    [instances],
  );
  const sonarrInstances = useMemo(
    () => instances.filter((inst) => inst.app_type === 'sonarr'),
    [instances],
  );
  const bookInstances = useMemo(
    () => instances.filter((inst) => inst.app_type === 'chaptarr' || inst.app_type === 'readarr'),
    [instances],
  );

  const [scope, setScope] = useState<MediaScope>(() => {
    if (radarrInstances.length > 0) return 'movies';
    if (sonarrInstances.length > 0) return 'tv';
    if (bookInstances.length > 0) return 'books';
    return 'movies';
  });

  const scopeInstances =
    scope === 'movies'
      ? radarrInstances
      : scope === 'tv'
        ? sonarrInstances
        : bookInstances;

  const [selectedInstanceId, setSelectedInstanceId] = useState<number | null>(() => {
    if (radarrInstances.length > 0) return radarrInstances[0].id;
    if (sonarrInstances.length > 0) return sonarrInstances[0].id;
    if (bookInstances.length > 0) return bookInstances[0].id;
    return null;
  });

  // Auto-select first available media scope once dashboard instances arrive
  const initializedScopeRef = useRef(false);
  useEffect(() => {
    if (initializedScopeRef.current) return;
    if (radarrInstances.length > 0) {
      initializedScopeRef.current = true;
    } else if (sonarrInstances.length > 0) {
      initializedScopeRef.current = true;
      setScope('tv');
      setSelectedInstanceId(sonarrInstances[0].id);
    } else if (bookInstances.length > 0) {
      initializedScopeRef.current = true;
      setScope('books');
      setSelectedInstanceId(bookInstances[0].id);
    }
  }, [radarrInstances, sonarrInstances, bookInstances]);

  // Keep selected instance valid for the active media scope
  useEffect(() => {
    if (scopeInstances.length === 0) {
      setSelectedInstanceId(null);
      return;
    }
    if (
      selectedInstanceId === null ||
      !scopeInstances.some((inst) => inst.id === selectedInstanceId)
    ) {
      setSelectedInstanceId(scopeInstances[0].id);
    }
  }, [scopeInstances, selectedInstanceId]);

  const selectedInstance = useMemo(
    () => scopeInstances.find((inst) => inst.id === selectedInstanceId) ?? null,
    [scopeInstances, selectedInstanceId],
  );

  // Add options & defaults bar state
  const [rootFolders, setRootFolders] = useState<RootFolderOption[]>([]);
  const [qualityProfiles, setQualityProfiles] = useState<QualityProfileOption[]>([]);
  const [metadataProfiles, setMetadataProfiles] = useState<MetadataProfileOption[]>([]);
  const [savedDefaults, setSavedDefaults] = useState<InstanceAddDefaults | null>(null);
  const [draftDefaults, setDraftDefaults] = useState<InstanceAddDefaults | null>(null);
  const [hasSavedDefaults, setHasSavedDefaults] = useState(false);
  const [optionsLoading, setOptionsLoading] = useState(false);
  const [optionsError, setOptionsError] = useState<string | null>(null);
  const [savingDefaults, setSavingDefaults] = useState(false);
  const [defaultsSavedNotice, setDefaultsSavedNotice] = useState<string | null>(null);

  // Search query & results state
  const [queryInput, setQueryInput] = useState('');
  const [lastSubmittedQuery, setLastSubmittedQuery] = useState('');
  const [movieResults, setMovieResults] = useState<MovieLookupItem[]>([]);
  const [seriesResults, setSeriesResults] = useState<SeriesLookupItem[]>([]);
  const [bookResults, setBookResults] = useState<BookLookupItem[]>([]);
  const [searching, setSearching] = useState(false);
  const [searchError, setSearchError] = useState<string | null>(null);
  const [brokenPosters, setBrokenPosters] = useState<Record<string, true>>({});

  // Per-card actions & inline override state (keyed by string ID)
  const [overrideItemKey, setOverrideItemKey] = useState<string | null>(null);
  const [overrideForm, setOverrideForm] = useState<InstanceAddDefaults | null>(null);
  const [busyAdds, setBusyAdds] = useState<Record<string, true>>({});
  const [busySearches, setBusySearches] = useState<Record<string, true>>({});
  const [cardNotices, setCardNotices] = useState<Record<string, CardNotice>>({});

  // Generation refs to prevent stale async responses after scope/instance switches
  const optionsGenRef = useRef(0);
  const searchGenRef = useRef(0);
  const lastQueryRef = useRef('');
  lastQueryRef.current = lastSubmittedQuery;
  const activeScopeRef = useRef<MediaScope>(scope);
  activeScopeRef.current = scope;

  const loadInstanceOptions = useCallback(async (instanceId: number) => {
    const gen = ++optionsGenRef.current;
    setOptionsLoading(true);
    setOptionsError(null);
    setDefaultsSavedNotice(null);
    try {
      const data = await api.getInstanceAddOptions(instanceId);
      if (gen !== optionsGenRef.current) return;
      setRootFolders(data.root_folders);
      setQualityProfiles(data.quality_profiles);
      setMetadataProfiles(data.metadata_profiles ?? []);
      setSavedDefaults(data.defaults);
      setDraftDefaults(data.defaults);
      setHasSavedDefaults(data.has_saved_defaults);
    } catch (err) {
      if (gen !== optionsGenRef.current) return;
      setRootFolders([]);
      setQualityProfiles([]);
      setMetadataProfiles([]);
      setSavedDefaults(null);
      setDraftDefaults(null);
      setHasSavedDefaults(false);
      setOptionsError(
        err instanceof Error ? err.message : 'Unable to load root folders and quality profiles',
      );
    } finally {
      if (gen === optionsGenRef.current) {
        setOptionsLoading(false);
      }
    }
  }, []);

  const runSearch = useCallback(async (targetScope: MediaScope, instanceId: number, term: string) => {
    const trimmed = term.trim();
    if (!trimmed) return;
    const gen = ++searchGenRef.current;
    setSearching(true);
    setSearchError(null);
    setLastSubmittedQuery(trimmed);
    setOverrideItemKey(null);
    setOverrideForm(null);
    setCardNotices({});
    try {
      if (targetScope === 'movies') {
        const data = await api.lookupMovies(instanceId, trimmed);
        if (gen !== searchGenRef.current) return;
        setMovieResults(data.results);
        setSeriesResults([]);
        setBookResults([]);
      } else if (targetScope === 'tv') {
        const data = await api.lookupSeries(instanceId, trimmed);
        if (gen !== searchGenRef.current) return;
        setSeriesResults(data.results);
        setMovieResults([]);
        setBookResults([]);
      } else {
        const data = await api.lookupBooks(instanceId, trimmed);
        if (gen !== searchGenRef.current) return;
        setBookResults(data.results);
        setMovieResults([]);
        setSeriesResults([]);
      }
      setBrokenPosters({});
    } catch (err) {
      if (gen !== searchGenRef.current) return;
      setMovieResults([]);
      setSeriesResults([]);
      setBookResults([]);
      setSearchError(
        err instanceof Error
          ? err.message
          : targetScope === 'movies'
            ? 'Movie lookup failed'
            : targetScope === 'tv'
              ? 'TV series lookup failed'
              : 'Book lookup failed',
      );
    } finally {
      if (gen === searchGenRef.current) {
        setSearching(false);
      }
    }
  }, []);

  // Load add options whenever selected instance changes; re-run active query if within same scope
  useEffect(() => {
    if (selectedInstanceId === null) {
      setRootFolders([]);
      setQualityProfiles([]);
      setMetadataProfiles([]);
      setSavedDefaults(null);
      setDraftDefaults(null);
      setHasSavedDefaults(false);
      setOptionsError(null);
      return;
    }
    setOverrideItemKey(null);
    setOverrideForm(null);
    setCardNotices({});
    void loadInstanceOptions(selectedInstanceId);
    if (lastQueryRef.current) {
      void runSearch(activeScopeRef.current, selectedInstanceId, lastQueryRef.current);
    }
  }, [selectedInstanceId, loadInstanceOptions, runSearch]);

  const handleSwitchScope = (nextScope: MediaScope) => {
    if (nextScope === scope) return;
    searchGenRef.current += 1;
    optionsGenRef.current += 1;
    setSearching(false);
    setScope(nextScope);
    setLastSubmittedQuery('');
    lastQueryRef.current = '';
    setMovieResults([]);
    setSeriesResults([]);
    setBookResults([]);
    setSearchError(null);
    setOverrideItemKey(null);
    setOverrideForm(null);
    setCardNotices({});
    setBrokenPosters({});
    setDefaultsSavedNotice(null);
    const nextInstances =
      nextScope === 'movies'
        ? radarrInstances
        : nextScope === 'tv'
          ? sonarrInstances
          : bookInstances;
    setSelectedInstanceId(nextInstances[0]?.id ?? null);
  };

  const handleSubmitSearch = (event: React.FormEvent) => {
    event.preventDefault();
    if (selectedInstanceId === null) return;
    const trimmed = queryInput.trim();
    if (!trimmed) return;
    void runSearch(scope, selectedInstanceId, trimmed);
  };

  const handleClearSearch = () => {
    setQueryInput('');
    setLastSubmittedQuery('');
    setMovieResults([]);
    setSeriesResults([]);
    setBookResults([]);
    setSearchError(null);
    setOverrideItemKey(null);
    setOverrideForm(null);
    setCardNotices({});
  };

  const canQuickAdd = Boolean(
    draftDefaults &&
      draftDefaults.root_folder_path.trim() !== '' &&
      draftDefaults.quality_profile_id > 0 &&
      !optionsLoading,
  );

  const isDefaultsDirty = Boolean(
    draftDefaults && (!hasSavedDefaults || !defaultsEqual(scope, draftDefaults, savedDefaults)),
  );

  const handleSaveDefaults = async () => {
    if (selectedInstanceId === null || !draftDefaults) return;
    setSavingDefaults(true);
    setDefaultsSavedNotice(null);
    setOptionsError(null);
    try {
      const response = await api.saveInstanceAddDefaults(selectedInstanceId, draftDefaults);
      setSavedDefaults(response.defaults);
      setDraftDefaults(response.defaults);
      setHasSavedDefaults(true);
      setDefaultsSavedNotice('Defaults saved');
      window.setTimeout(() => {
        setDefaultsSavedNotice((prev) => (prev === 'Defaults saved' ? null : prev));
      }, 3000);
    } catch (err) {
      setOptionsError(err instanceof Error ? err.message : 'Failed to save defaults');
    } finally {
      setSavingDefaults(false);
    }
  };

  const buildBaseDefaults = (): InstanceAddDefaults =>
    draftDefaults ?? {
      root_folder_path: rootFolders[0]?.path ?? '',
      quality_profile_id: qualityProfiles[0]?.id ?? 0,
      minimum_availability: 'released',
      monitored: true,
      search_on_add: true,
      sonarr_monitor: 'all',
      sonarr_series_type: 'standard',
      sonarr_season_folder: true,
      chaptarr_metadata_profile_id: metadataProfiles[0]?.id ?? 1,
      chaptarr_monitor: 'specificBook',
      chaptarr_media_format: 'both',
    };

  const handleOpenMovieOverride = (movie: MovieLookupItem) => {
    const key = String(movie.tmdb_id);
    if (overrideItemKey === key) {
      setOverrideItemKey(null);
      setOverrideForm(null);
      return;
    }
    setOverrideItemKey(key);
    setOverrideForm({ ...buildBaseDefaults() });
  };

  const handleOpenSeriesOverride = (series: SeriesLookupItem) => {
    const key = String(series.tvdb_id);
    if (overrideItemKey === key) {
      setOverrideItemKey(null);
      setOverrideForm(null);
      return;
    }
    const base = buildBaseDefaults();
    setOverrideItemKey(key);
    setOverrideForm({
      ...base,
      sonarr_series_type:
        series.series_type !== 'standard' ? series.series_type : base.sonarr_series_type,
    });
  };

  const handleOpenBookOverride = (book: BookLookupItem) => {
    const key = book.foreign_book_id;
    if (overrideItemKey === key) {
      setOverrideItemKey(null);
      setOverrideForm(null);
      return;
    }
    setOverrideItemKey(key);
    setOverrideForm({ ...buildBaseDefaults() });
  };

  const submitAddMovie = async (movie: MovieLookupItem, config: InstanceAddDefaults) => {
    if (selectedInstanceId === null) return;
    const key = String(movie.tmdb_id);
    if (!config.root_folder_path.trim() || config.quality_profile_id <= 0) {
      setCardNotices((prev) => ({
        ...prev,
        [key]: {
          tone: 'error',
          text: 'Select a root folder and quality profile before adding.',
        },
      }));
      return;
    }

    setBusyAdds((prev) => ({ ...prev, [key]: true }));
    setCardNotices((prev) => {
      const next = { ...prev };
      delete next[key];
      return next;
    });

    try {
      const { movie: added } = await api.addMovie(selectedInstanceId, {
        tmdb_id: movie.tmdb_id,
        root_folder_path: config.root_folder_path,
        quality_profile_id: config.quality_profile_id,
        minimum_availability: config.minimum_availability,
        monitored: config.monitored,
        search_on_add: config.search_on_add,
      });

      setMovieResults((prev) =>
        prev.map((item) =>
          item.tmdb_id === movie.tmdb_id
            ? {
                ...item,
                in_library: true,
                library_movie_id: added.library_movie_id,
                monitored: added.monitored,
                has_file: added.has_file,
                quality_profile_id: config.quality_profile_id,
              }
            : item,
        ),
      );
      if (overrideItemKey === key) {
        setOverrideItemKey(null);
        setOverrideForm(null);
      }
      setCardNotices((prev) => ({
        ...prev,
        [key]: {
          tone: 'success',
          text: added.search_triggered
            ? 'Added to Radarr · Search queued'
            : 'Added to Radarr',
        },
      }));
      void onChanged();
    } catch (err) {
      setCardNotices((prev) => ({
        ...prev,
        [key]: {
          tone: 'error',
          text: err instanceof Error ? err.message : 'Failed to add movie',
        },
      }));
    } finally {
      setBusyAdds((prev) => {
        const next = { ...prev };
        delete next[key];
        return next;
      });
    }
  };

  const submitAddSeries = async (series: SeriesLookupItem, config: InstanceAddDefaults) => {
    if (selectedInstanceId === null) return;
    const key = String(series.tvdb_id);
    if (!config.root_folder_path.trim() || config.quality_profile_id <= 0) {
      setCardNotices((prev) => ({
        ...prev,
        [key]: {
          tone: 'error',
          text: 'Select a root folder and quality profile before adding.',
        },
      }));
      return;
    }

    setBusyAdds((prev) => ({ ...prev, [key]: true }));
    setCardNotices((prev) => {
      const next = { ...prev };
      delete next[key];
      return next;
    });

    try {
      const { series: added } = await api.addSeries(selectedInstanceId, {
        tvdb_id: series.tvdb_id,
        root_folder_path: config.root_folder_path,
        quality_profile_id: config.quality_profile_id,
        monitor: config.sonarr_monitor,
        series_type: config.sonarr_series_type,
        season_folder: config.sonarr_season_folder,
        monitored: config.monitored,
        search_on_add: config.search_on_add,
      });

      setSeriesResults((prev) =>
        prev.map((item) =>
          item.tvdb_id === series.tvdb_id
            ? {
                ...item,
                in_library: true,
                library_series_id: added.library_series_id,
                monitored: added.monitored,
                quality_profile_id: config.quality_profile_id,
                episode_file_count: 0,
              }
            : item,
        ),
      );
      if (overrideItemKey === key) {
        setOverrideItemKey(null);
        setOverrideForm(null);
      }
      setCardNotices((prev) => ({
        ...prev,
        [key]: {
          tone: 'success',
          text: added.search_triggered
            ? 'Added to Sonarr · Missing search queued'
            : 'Added to Sonarr',
        },
      }));
      void onChanged();
    } catch (err) {
      setCardNotices((prev) => ({
        ...prev,
        [key]: {
          tone: 'error',
          text: err instanceof Error ? err.message : 'Failed to add series',
        },
      }));
    } finally {
      setBusyAdds((prev) => {
        const next = { ...prev };
        delete next[key];
        return next;
      });
    }
  };

  const submitAddBook = async (book: BookLookupItem, config: InstanceAddDefaults) => {
    if (selectedInstanceId === null) return;
    const key = book.foreign_book_id;
    if (!config.root_folder_path.trim() || config.quality_profile_id <= 0) {
      setCardNotices((prev) => ({
        ...prev,
        [key]: {
          tone: 'error',
          text: 'Select a root folder and quality profile before adding.',
        },
      }));
      return;
    }

    setBusyAdds((prev) => ({ ...prev, [key]: true }));
    setCardNotices((prev) => {
      const next = { ...prev };
      delete next[key];
      return next;
    });

    const appLabel = selectedInstance?.app_type === 'readarr' ? 'Readarr' : 'Chaptarr';

    try {
      const lookupHint = book.author_name ? `${book.title} ${book.author_name}` : book.title;
      const { book: added } = await api.addBook(selectedInstanceId, {
        foreign_book_id: book.foreign_book_id,
        lookup_hint: lookupHint,
        root_folder_path: config.root_folder_path,
        quality_profile_id: config.quality_profile_id,
        metadata_profile_id:
          config.chaptarr_metadata_profile_id > 0
            ? config.chaptarr_metadata_profile_id
            : (metadataProfiles[0]?.id ?? 1),
        monitor: config.chaptarr_monitor,
        media_format: config.chaptarr_media_format,
        monitored: config.monitored,
        search_on_add: config.search_on_add,
      });

      setBookResults((prev) =>
        prev.map((item) =>
          item.foreign_book_id === book.foreign_book_id
            ? {
                ...item,
                in_library: true,
                library_book_id: added.library_book_id,
                library_author_id: added.library_author_id,
                monitored: added.monitored,
                ebook_monitored: added.ebook_monitored ?? item.ebook_monitored ?? null,
                audiobook_monitored:
                  added.audiobook_monitored ?? item.audiobook_monitored ?? null,
                has_file: false,
                book_file_count: 0,
              }
            : item,
        ),
      );
      if (overrideItemKey === key) {
        setOverrideItemKey(null);
        setOverrideForm(null);
      }
      setCardNotices((prev) => ({
        ...prev,
        [key]: {
          tone: 'success',
          text: added.search_triggered
            ? `Added to ${appLabel} · Search queued`
            : `Added to ${appLabel}`,
        },
      }));
      void onChanged();
    } catch (err) {
      setCardNotices((prev) => ({
        ...prev,
        [key]: {
          tone: 'error',
          text: err instanceof Error ? err.message : `Failed to add book to ${appLabel}`,
        },
      }));
    } finally {
      setBusyAdds((prev) => {
        const next = { ...prev };
        delete next[key];
        return next;
      });
    }
  };

  const handleLibraryMovieSearch = async (movie: MovieLookupItem) => {
    if (selectedInstanceId === null || !movie.library_movie_id) return;
    const key = String(movie.tmdb_id);
    setBusySearches((prev) => ({ ...prev, [key]: true }));
    setCardNotices((prev) => {
      const next = { ...prev };
      delete next[key];
      return next;
    });

    try {
      const label = movie.year ? `${movie.title} (${movie.year})` : movie.title;
      const isUpgrade = movie.has_file;
      await api.triggerLibraryMovieSearch(
        selectedInstanceId,
        movie.library_movie_id,
        label,
        isUpgrade ? 'cutoff' : 'missing',
      );
      setCardNotices((prev) => ({
        ...prev,
        [key]: {
          tone: 'success',
          text: isUpgrade ? 'Upgrade search queued in Radarr' : 'Search queued in Radarr',
        },
      }));
      void onChanged();
    } catch (err) {
      setCardNotices((prev) => ({
        ...prev,
        [key]: {
          tone: 'error',
          text:
            err instanceof Error
              ? err.message
              : movie.has_file
                ? 'Unable to trigger upgrade search'
                : 'Unable to trigger search',
        },
      }));
    } finally {
      setBusySearches((prev) => {
        const next = { ...prev };
        delete next[key];
        return next;
      });
    }
  };

  const handleLibrarySeriesSearch = async (series: SeriesLookupItem, isUpgrade: boolean) => {
    if (selectedInstanceId === null || !series.library_series_id) return;
    const key = String(series.tvdb_id);
    setBusySearches((prev) => ({ ...prev, [key]: true }));
    setCardNotices((prev) => {
      const next = { ...prev };
      delete next[key];
      return next;
    });

    try {
      const label = series.year ? `${series.title} (${series.year})` : series.title;
      await api.triggerLibrarySeriesSearch(
        selectedInstanceId,
        series.library_series_id,
        label,
        isUpgrade ? 'cutoff' : 'missing',
      );
      setCardNotices((prev) => ({
        ...prev,
        [key]: {
          tone: 'success',
          text: isUpgrade
            ? 'Upgrade search queued in Sonarr'
            : 'Series search queued in Sonarr',
        },
      }));
      void onChanged();
    } catch (err) {
      setCardNotices((prev) => ({
        ...prev,
        [key]: {
          tone: 'error',
          text:
            err instanceof Error
              ? err.message
              : isUpgrade
                ? 'Unable to trigger upgrade search'
                : 'Unable to trigger series search',
        },
      }));
    } finally {
      setBusySearches((prev) => {
        const next = { ...prev };
        delete next[key];
        return next;
      });
    }
  };

  const handleLibraryBookSearch = async (book: BookLookupItem, isUpgrade: boolean) => {
    if (selectedInstanceId === null || !book.library_book_id) return;
    const key = book.foreign_book_id;
    setBusySearches((prev) => ({ ...prev, [key]: true }));
    setCardNotices((prev) => {
      const next = { ...prev };
      delete next[key];
      return next;
    });

    const appLabel = selectedInstance?.app_type === 'readarr' ? 'Readarr' : 'Chaptarr';

    try {
      const label = book.author_name ? `${book.author_name} - ${book.title}` : book.title;
      await api.triggerLibraryBookSearch(
        selectedInstanceId,
        book.library_book_id,
        label,
        isUpgrade ? 'cutoff' : 'missing',
      );
      setCardNotices((prev) => ({
        ...prev,
        [key]: {
          tone: 'success',
          text: isUpgrade
            ? `Upgrade search queued in ${appLabel}`
            : `Book search queued in ${appLabel}`,
        },
      }));
      void onChanged();
    } catch (err) {
      setCardNotices((prev) => ({
        ...prev,
        [key]: {
          tone: 'error',
          text:
            err instanceof Error
              ? err.message
              : isUpgrade
                ? 'Unable to trigger upgrade search'
                : 'Unable to trigger book search',
        },
      }));
    } finally {
      setBusySearches((prev) => {
        const next = { ...prev };
        delete next[key];
        return next;
      });
    }
  };

  const activeTheme =
    scope === 'movies'
      ? APP_THEME_BY_TYPE.radarr
      : scope === 'tv'
        ? APP_THEME_BY_TYPE.sonarr
        : APP_THEME_BY_TYPE.chaptarr;

  const activeAppBadge =
    scope === 'movies'
      ? 'RADARR'
      : scope === 'tv'
        ? 'SONARR'
        : selectedInstance?.app_type === 'readarr'
          ? 'READARR'
          : 'CHAPTARR';

  const activeResultsCount =
    scope === 'movies'
      ? movieResults.length
      : scope === 'tv'
        ? seriesResults.length
        : bookResults.length;

  const activeInLibraryCount =
    scope === 'movies'
      ? movieResults.filter((m) => m.in_library).length
      : scope === 'tv'
        ? seriesResults.filter((s) => s.in_library).length
        : bookResults.filter((b) => b.in_library).length;

  return (
    <div className="space-y-6">
      {/* Top Search & Quick-Add Defaults Surface */}
      <section className="rounded-lg bg-[#111722] border border-[#1f293b] p-4 sm:p-5 space-y-4">
        {/* Media Scope Switcher */}
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[#1f293b] pb-3">
          <div className="flex flex-wrap items-center gap-4">
            <div
              className="inline-flex items-center gap-1 p-1 rounded-md bg-[#0b1019] border border-[#1f293b]"
              role="tablist"
              aria-label="Media type"
            >
              <button
                type="button"
                role="tab"
                aria-selected={scope === 'movies'}
                onClick={() => handleSwitchScope('movies')}
                className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded text-xs font-semibold transition-colors whitespace-nowrap shrink-0 ${
                  scope === 'movies'
                    ? 'bg-[#172133] text-orange-400'
                    : 'text-slate-400 hover:text-slate-100'
                }`}
              >
                <Film className="w-3.5 h-3.5 shrink-0" />
                <span>Movies</span>
              </button>
              <button
                type="button"
                role="tab"
                aria-selected={scope === 'tv'}
                onClick={() => handleSwitchScope('tv')}
                className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded text-xs font-semibold transition-colors whitespace-nowrap shrink-0 ${
                  scope === 'tv'
                    ? 'bg-[#172133] text-sky-400'
                    : 'text-slate-400 hover:text-slate-100'
                }`}
              >
                <Tv className="w-3.5 h-3.5 shrink-0" />
                <span>TV Shows</span>
              </button>
              <button
                type="button"
                role="tab"
                aria-selected={scope === 'books'}
                onClick={() => handleSwitchScope('books')}
                className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded text-xs font-semibold transition-colors whitespace-nowrap shrink-0 ${
                  scope === 'books'
                    ? 'bg-[#172133] text-violet-400'
                    : 'text-slate-400 hover:text-slate-100'
                }`}
              >
                <BookOpen className="w-3.5 h-3.5 shrink-0" />
                <span>Books</span>
              </button>
            </div>

            <span className="text-xs text-slate-500 hidden md:inline">
              Music coming later
            </span>
          </div>

          {selectedInstance && (
            <div className="flex items-center gap-2 text-xs text-slate-400">
              <span className={`font-medium ${activeTheme.accentText}`}>{activeAppBadge}</span>
              <span>·</span>
              <span className="font-mono text-slate-300 truncate max-w-[220px]">
                {selectedInstance.name}
              </span>
            </div>
          )}
        </div>

        {/* Empty state if the active scope has no connected instances */}
        {scopeInstances.length === 0 ? (
          <div className="py-6 text-center max-w-lg mx-auto">
            {scope === 'movies' ? (
              <Film className="w-8 h-8 text-orange-400 mx-auto mb-3" />
            ) : scope === 'tv' ? (
              <Tv className="w-8 h-8 text-sky-400 mx-auto mb-3" />
            ) : (
              <BookOpen className="w-8 h-8 text-violet-400 mx-auto mb-3" />
            )}
            <h2 className="text-sm font-semibold text-slate-100 mb-1.5">
              {scope === 'movies'
                ? 'No Radarr instance connected yet'
                : scope === 'tv'
                  ? 'No Sonarr instance connected yet'
                  : 'No Chaptarr instance connected yet'}
            </h2>
            <p className="text-xs text-slate-400 mb-4 leading-relaxed">
              {scope === 'movies'
                ? 'Movie search uses your Radarr instance directly to look up titles, check your library, and add new movies without any extra API keys.'
                : scope === 'tv'
                  ? 'TV show search uses your Sonarr instance directly to look up series, check downloaded episodes, and add new shows without any extra API keys.'
                  : 'Book and audiobook search connects directly to your Chaptarr instance to look up titles, check library files, and add books without any extra API keys.'}
            </p>
            <button
              type="button"
              onClick={onNavigateToAdd}
              className="inline-flex items-center gap-1.5 px-4 py-2 rounded-md bg-sky-500 text-slate-950 text-xs font-semibold hover:bg-sky-400 transition-colors whitespace-nowrap"
            >
              <Plus className="w-4 h-4" />
              {scope === 'movies'
                ? 'Add Radarr Instance'
                : scope === 'tv'
                  ? 'Add Sonarr Instance'
                  : 'Add Chaptarr Instance'}
            </button>
          </div>
        ) : (
          <>
            {/* Search Bar Row */}
            <form onSubmit={handleSubmitSearch} className="flex flex-col md:flex-row gap-3">
              <div className="md:w-56 shrink-0">
                <label htmlFor="search-arr-instance" className="sr-only">
                  {scope === 'movies'
                    ? 'Radarr Instance'
                    : scope === 'tv'
                      ? 'Sonarr Instance'
                      : 'Chaptarr Instance'}
                </label>
                <select
                  id="search-arr-instance"
                  value={selectedInstanceId ?? ''}
                  onChange={(e) => setSelectedInstanceId(Number(e.target.value))}
                  className={`w-full h-10 px-3 rounded-md bg-[#0b1019] border border-[#28354d] text-sm text-slate-100 focus:outline-none ${
                    scope === 'movies'
                      ? 'focus:border-orange-400/70'
                      : scope === 'tv'
                        ? 'focus:border-sky-400/70'
                        : 'focus:border-violet-400/70'
                  }`}
                >
                  {scopeInstances.map((inst) => (
                    <option key={inst.id} value={inst.id}>
                      {inst.name}
                    </option>
                  ))}
                </select>
              </div>

              <div className="relative flex-1 min-w-0">
                <Search className="w-4 h-4 text-slate-500 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
                <input
                  type="text"
                  value={queryInput}
                  onChange={(e) => setQueryInput(e.target.value)}
                  placeholder={
                    scope === 'movies'
                      ? 'Search movies by title, tmdb:603, or imdb:tt0133093...'
                      : scope === 'tv'
                        ? 'Search TV shows by title, tvdb:81189, or imdb:tt0903747...'
                        : 'Search ebooks & audiobooks by title, author, ISBN, or ASIN...'
                  }
                  className="w-full h-10 pl-9 pr-9 rounded-md bg-[#0b1019] border border-[#28354d] text-sm text-slate-100 placeholder:text-slate-500 focus:outline-none focus:border-sky-400/70"
                  autoComplete="off"
                />
                {queryInput && (
                  <button
                    type="button"
                    onClick={handleClearSearch}
                    aria-label="Clear search"
                    className="absolute right-2.5 top-1/2 -translate-y-1/2 p-1 text-slate-400 hover:text-slate-100"
                  >
                    <X className="w-4 h-4" />
                  </button>
                )}
              </div>

              <button
                type="submit"
                disabled={searching || !queryInput.trim() || selectedInstanceId === null}
                className="inline-flex items-center justify-center gap-2 h-10 px-4 rounded-md bg-sky-500 text-slate-950 text-sm font-semibold hover:bg-sky-400 disabled:opacity-50 disabled:cursor-not-allowed transition-colors whitespace-nowrap shrink-0"
              >
                {searching ? (
                  <Loader2 className="w-4 h-4 animate-spin" />
                ) : (
                  <Search className="w-4 h-4" />
                )}
                <span>Search</span>
              </button>
            </form>

            {/* Quick-Add Defaults Strip (hairline divider, no nested card box) */}
            <div className="border-t border-[#1f293b] pt-4 space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-2 text-xs">
                  <span className="font-semibold uppercase tracking-wider text-slate-300">
                    Quick-Add Defaults
                  </span>
                  <span className="text-slate-500">·</span>
                  <span className="text-slate-400">
                    Applied automatically on Quick Add (or override per title)
                  </span>
                </div>

                <div className="flex items-center gap-3">
                  {defaultsSavedNotice && (
                    <span className="inline-flex items-center gap-1 text-xs text-emerald-400">
                      <Check className="w-3.5 h-3.5" />
                      {defaultsSavedNotice}
                    </span>
                  )}
                  {optionsError && (
                    <button
                      type="button"
                      onClick={() =>
                        selectedInstanceId !== null && void loadInstanceOptions(selectedInstanceId)
                      }
                      className="inline-flex items-center gap-1.5 text-xs text-sky-400 hover:text-sky-300 whitespace-nowrap"
                    >
                      <RefreshCw className="w-3.5 h-3.5" />
                      Retry
                    </button>
                  )}
                </div>
              </div>

              {optionsLoading ? (
                <div className="flex items-center gap-2 text-xs text-slate-400 py-1">
                  <Loader2 className="w-3.5 h-3.5 animate-spin text-sky-400" />
                  <span>
                    Loading root folders and profiles from{' '}
                    {scope === 'movies'
                      ? 'Radarr'
                      : scope === 'tv'
                        ? 'Sonarr'
                        : selectedInstance?.app_type === 'readarr'
                          ? 'Readarr'
                          : 'Chaptarr'}
                    …
                  </span>
                </div>
              ) : optionsError && !draftDefaults ? (
                <p className="text-xs text-rose-400">{optionsError}</p>
              ) : draftDefaults ? (
                <div className="space-y-3">
                  {optionsError && <p className="text-xs text-rose-400">{optionsError}</p>}

                  <div
                    className={`grid grid-cols-1 sm:grid-cols-2 gap-3 ${
                      scope === 'movies'
                        ? 'lg:grid-cols-3'
                        : scope === 'tv'
                          ? 'lg:grid-cols-4'
                          : selectedInstance?.app_type === 'chaptarr'
                            ? metadataProfiles.length > 0
                              ? 'lg:grid-cols-5'
                              : 'lg:grid-cols-4'
                            : metadataProfiles.length > 0
                              ? 'lg:grid-cols-4'
                              : 'lg:grid-cols-3'
                    }`}
                  >
                    <div className="space-y-1">
                      <label
                        htmlFor="quick-add-root-folder"
                        className="block text-[11px] font-medium text-slate-400"
                      >
                        Root Folder
                      </label>
                      <select
                        id="quick-add-root-folder"
                        value={draftDefaults.root_folder_path}
                        onChange={(e) =>
                          setDraftDefaults((prev) =>
                            prev ? { ...prev, root_folder_path: e.target.value } : prev,
                          )
                        }
                        className="w-full h-9 px-2.5 rounded-md bg-[#0b1019] border border-[#28354d] text-xs text-slate-100 font-mono focus:outline-none focus:border-sky-400/70"
                      >
                        {rootFolders.length === 0 && (
                          <option value="">No root folders found</option>
                        )}
                        {rootFolders.map((folder) => (
                          <option key={folder.id} value={folder.path}>
                            {formatRootFolderLabel(folder)}
                          </option>
                        ))}
                      </select>
                    </div>

                    <div className="space-y-1">
                      <label
                        htmlFor="quick-add-quality-profile"
                        className="block text-[11px] font-medium text-slate-400"
                      >
                        Quality Profile
                      </label>
                      <select
                        id="quick-add-quality-profile"
                        value={draftDefaults.quality_profile_id}
                        onChange={(e) =>
                          setDraftDefaults((prev) =>
                            prev ? { ...prev, quality_profile_id: Number(e.target.value) } : prev,
                          )
                        }
                        className="w-full h-9 px-2.5 rounded-md bg-[#0b1019] border border-[#28354d] text-xs text-slate-100 focus:outline-none focus:border-sky-400/70"
                      >
                        {qualityProfiles.length === 0 && (
                          <option value={0}>No quality profiles found</option>
                        )}
                        {qualityProfiles.map((profile) => (
                          <option key={profile.id} value={profile.id}>
                            {profile.name}
                          </option>
                        ))}
                      </select>
                    </div>

                    {scope === 'movies' && (
                      <div className="space-y-1">
                        <label
                          htmlFor="quick-add-min-availability"
                          className="block text-[11px] font-medium text-slate-400"
                        >
                          Minimum Availability
                        </label>
                        <select
                          id="quick-add-min-availability"
                          value={draftDefaults.minimum_availability}
                          onChange={(e) =>
                            setDraftDefaults((prev) =>
                              prev
                                ? {
                                    ...prev,
                                    minimum_availability: e.target
                                      .value as RadarrMinimumAvailability,
                                  }
                                : prev,
                            )
                          }
                          className="w-full h-9 px-2.5 rounded-md bg-[#0b1019] border border-[#28354d] text-xs text-slate-100 focus:outline-none focus:border-sky-400/70"
                        >
                          {MIN_AVAILABILITY_OPTIONS.map((opt) => (
                            <option key={opt.value} value={opt.value}>
                              {opt.label}
                            </option>
                          ))}
                        </select>
                      </div>
                    )}

                    {scope === 'tv' && (
                      <>
                        <div className="space-y-1">
                          <label
                            htmlFor="quick-add-sonarr-monitor"
                            className="block text-[11px] font-medium text-slate-400"
                          >
                            Monitor
                          </label>
                          <select
                            id="quick-add-sonarr-monitor"
                            value={draftDefaults.sonarr_monitor}
                            onChange={(e) =>
                              setDraftDefaults((prev) =>
                                prev
                                  ? {
                                      ...prev,
                                      sonarr_monitor: e.target.value as SonarrMonitorOption,
                                    }
                                  : prev,
                              )
                            }
                            className="w-full h-9 px-2.5 rounded-md bg-[#0b1019] border border-[#28354d] text-xs text-slate-100 focus:outline-none focus:border-sky-400/70"
                          >
                            {SONARR_MONITOR_CHOICES.map((opt) => (
                              <option key={opt.value} value={opt.value}>
                                {opt.label}
                              </option>
                            ))}
                          </select>
                        </div>

                        <div className="space-y-1">
                          <label
                            htmlFor="quick-add-sonarr-series-type"
                            className="block text-[11px] font-medium text-slate-400"
                          >
                            Series Type
                          </label>
                          <select
                            id="quick-add-sonarr-series-type"
                            value={draftDefaults.sonarr_series_type}
                            onChange={(e) =>
                              setDraftDefaults((prev) =>
                                prev
                                  ? {
                                      ...prev,
                                      sonarr_series_type: e.target.value as SonarrSeriesType,
                                    }
                                  : prev,
                              )
                            }
                            className="w-full h-9 px-2.5 rounded-md bg-[#0b1019] border border-[#28354d] text-xs text-slate-100 focus:outline-none focus:border-sky-400/70"
                          >
                            {SONARR_SERIES_TYPE_CHOICES.map((opt) => (
                              <option key={opt.value} value={opt.value}>
                                {opt.label}
                              </option>
                            ))}
                          </select>
                        </div>
                      </>
                    )}

                    {scope === 'books' && (
                      <>
                        {metadataProfiles.length > 0 && (
                          <div className="space-y-1">
                            <label
                              htmlFor="quick-add-metadata-profile"
                              className="block text-[11px] font-medium text-slate-400"
                            >
                              Metadata Profile
                            </label>
                            <select
                              id="quick-add-metadata-profile"
                              value={draftDefaults.chaptarr_metadata_profile_id}
                              onChange={(e) =>
                                setDraftDefaults((prev) =>
                                  prev
                                    ? {
                                        ...prev,
                                        chaptarr_metadata_profile_id: Number(e.target.value),
                                      }
                                    : prev,
                                )
                              }
                              className="w-full h-9 px-2.5 rounded-md bg-[#0b1019] border border-[#28354d] text-xs text-slate-100 focus:outline-none focus:border-sky-400/70"
                            >
                              {metadataProfiles.map((profile) => (
                                <option key={profile.id} value={profile.id}>
                                  {profile.name}
                                </option>
                              ))}
                            </select>
                          </div>
                        )}

                        <div className="space-y-1">
                          <label
                            htmlFor="quick-add-chaptarr-monitor"
                            className="block text-[11px] font-medium text-slate-400"
                          >
                            Monitor Scope
                          </label>
                          <select
                            id="quick-add-chaptarr-monitor"
                            value={draftDefaults.chaptarr_monitor}
                            onChange={(e) =>
                              setDraftDefaults((prev) =>
                                prev
                                  ? {
                                      ...prev,
                                      chaptarr_monitor: e.target.value as ChaptarrMonitorOption,
                                    }
                                  : prev,
                              )
                            }
                            className="w-full h-9 px-2.5 rounded-md bg-[#0b1019] border border-[#28354d] text-xs text-slate-100 focus:outline-none focus:border-sky-400/70"
                          >
                            {CHAPTARR_MONITOR_CHOICES.map((opt) => (
                              <option key={opt.value} value={opt.value}>
                                {opt.label}
                              </option>
                            ))}
                          </select>
                        </div>

                        {selectedInstance?.app_type === 'chaptarr' && (
                          <div className="space-y-1">
                            <label
                              htmlFor="quick-add-chaptarr-format"
                              className="block text-[11px] font-medium text-slate-400"
                            >
                              Monitor Format
                            </label>
                            <select
                              id="quick-add-chaptarr-format"
                              value={draftDefaults.chaptarr_media_format}
                              onChange={(e) =>
                                setDraftDefaults((prev) =>
                                  prev
                                    ? {
                                        ...prev,
                                        chaptarr_media_format: e.target
                                          .value as ChaptarrMediaFormat,
                                      }
                                    : prev,
                                )
                              }
                              className="w-full h-9 px-2.5 rounded-md bg-[#0b1019] border border-[#28354d] text-xs text-slate-100 focus:outline-none focus:border-sky-400/70"
                            >
                              {CHAPTARR_MEDIA_FORMAT_CHOICES.map((opt) => (
                                <option key={opt.value} value={opt.value}>
                                  {opt.label}
                                </option>
                              ))}
                            </select>
                          </div>
                        )}
                      </>
                    )}
                  </div>

                  <div className="flex flex-wrap items-center justify-between gap-3 pt-1">
                    <div className="flex flex-wrap items-center gap-5">
                      <label className="inline-flex items-center gap-2 text-xs text-slate-200 cursor-pointer select-none">
                        <input
                          type="checkbox"
                          checked={draftDefaults.monitored}
                          onChange={(e) =>
                            setDraftDefaults((prev) =>
                              prev ? { ...prev, monitored: e.target.checked } : prev,
                            )
                          }
                          className="rounded border-[#28354d] bg-[#0b1019] text-sky-500 focus:ring-sky-500/40"
                        />
                        <span>Monitored</span>
                      </label>

                      {scope === 'tv' && (
                        <label className="inline-flex items-center gap-2 text-xs text-slate-200 cursor-pointer select-none">
                          <input
                            type="checkbox"
                            checked={draftDefaults.sonarr_season_folder}
                            onChange={(e) =>
                              setDraftDefaults((prev) =>
                                prev ? { ...prev, sonarr_season_folder: e.target.checked } : prev,
                              )
                            }
                            className="rounded border-[#28354d] bg-[#0b1019] text-sky-500 focus:ring-sky-500/40"
                          />
                          <span>Season folders</span>
                        </label>
                      )}

                      <label className="inline-flex items-center gap-2 text-xs text-slate-200 cursor-pointer select-none">
                        <input
                          type="checkbox"
                          checked={draftDefaults.search_on_add}
                          onChange={(e) =>
                            setDraftDefaults((prev) =>
                              prev ? { ...prev, search_on_add: e.target.checked } : prev,
                            )
                          }
                          className="rounded border-[#28354d] bg-[#0b1019] text-sky-500 focus:ring-sky-500/40"
                        />
                        <span>Search on add</span>
                      </label>
                    </div>

                    <button
                      type="button"
                      onClick={handleSaveDefaults}
                      disabled={savingDefaults || !isDefaultsDirty || !canQuickAdd}
                      className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-md text-xs font-medium transition-colors whitespace-nowrap shrink-0 ${
                        isDefaultsDirty && canQuickAdd
                          ? 'bg-[#172030] border border-sky-500/50 text-sky-300 hover:bg-[#1e2a3f]'
                          : 'bg-[#131a27] border border-[#1f293b] text-slate-500 cursor-not-allowed'
                      }`}
                    >
                      {savingDefaults ? (
                        <Loader2 className="w-3.5 h-3.5 animate-spin" />
                      ) : (
                        <Save className="w-3.5 h-3.5" />
                      )}
                      <span>{hasSavedDefaults ? 'Save Defaults' : 'Save as Default'}</span>
                    </button>
                  </div>
                </div>
              ) : null}
            </div>
          </>
        )}
      </section>

      {/* Everything below renders only when the selected scope has an instance */}
      {scopeInstances.length > 0 && (
        <>
          {/* Search Error Banner */}
          {searchError && (
            <div className="rounded-lg bg-rose-500/10 border border-rose-500/30 px-4 py-3 text-sm text-rose-300 flex items-center justify-between gap-3">
              <span>{searchError}</span>
              {lastSubmittedQuery && selectedInstanceId !== null && (
                <button
                  type="button"
                  onClick={() => void runSearch(scope, selectedInstanceId, lastSubmittedQuery)}
                  className="text-xs font-medium text-rose-200 hover:text-white underline whitespace-nowrap shrink-0"
                >
                  Retry
                </button>
              )}
            </div>
          )}

          {/* Results Header */}
          {!searching && lastSubmittedQuery && !searchError && (
            <div className="flex items-center justify-between text-xs text-slate-400">
              <span>
                Showing{' '}
                <span className="font-mono tabular-nums text-slate-200">{activeResultsCount}</span>{' '}
                {activeResultsCount === 1 ? 'result' : 'results'} for{' '}
                <span className="text-slate-200">&ldquo;{lastSubmittedQuery}&rdquo;</span>
              </span>
              {activeResultsCount > 0 && (
                <span className="font-mono tabular-nums text-slate-500">
                  {activeInLibraryCount} in library
                </span>
              )}
            </div>
          )}

          {/* Loading Skeletons */}
          {searching && (
            <div className="grid grid-cols-1 xl:grid-cols-2 gap-4">
              {Array.from({ length: 4 }).map((_, idx) => (
                <div
                  key={idx}
                  className="rounded-lg bg-[#111722] border border-[#1f293b] p-4 flex gap-4 animate-pulse"
                >
                  <div className="w-[80px] h-[120px] rounded-md bg-[#192233] shrink-0" />
                  <div className="flex-1 min-w-0 flex flex-col justify-between py-0.5">
                    <div className="space-y-2">
                      <div className="h-4 bg-[#192233] rounded w-3/5" />
                      <div className="h-3 bg-[#192233] rounded w-2/5" />
                      <div className="h-3 bg-[#192233] rounded w-full" />
                      <div className="h-3 bg-[#192233] rounded w-4/5" />
                    </div>
                    <div className="flex justify-end gap-2 pt-2">
                      <div className="h-8 w-20 bg-[#192233] rounded-md" />
                      <div className="h-8 w-24 bg-[#192233] rounded-md" />
                    </div>
                  </div>
                </div>
              ))}
            </div>
          )}

          {/* Zero-Query Prompt */}
          {!searching && !lastSubmittedQuery && !searchError && (
            <div className="rounded-lg bg-[#111722] border border-[#1f293b] p-8 sm:p-10 text-center">
              <Search className="w-8 h-8 text-slate-500 mx-auto mb-3" />
              <h2 className="text-sm font-semibold text-slate-200 mb-1">
                {scope === 'movies'
                  ? 'Search for movies to add to Radarr'
                  : scope === 'tv'
                    ? 'Search for TV shows to add to Sonarr'
                    : 'Search for ebooks & audiobooks to add to Chaptarr'}
              </h2>
              <p className="text-xs text-slate-400 max-w-md mx-auto leading-relaxed">
                {scope === 'movies' ? (
                  <>
                    Enter a movie title, a TMDB ID (
                    <span className="font-mono text-slate-300">tmdb:603</span>), or an IMDb ID (
                    <span className="font-mono text-slate-300">imdb:tt0133093</span>). Movies
                    already in your library show their quality and a quick search or upgrade action.
                  </>
                ) : scope === 'tv' ? (
                  <>
                    Enter a show title, a TVDB ID (
                    <span className="font-mono text-slate-300">tvdb:81189</span>), or an IMDb ID (
                    <span className="font-mono text-slate-300">imdb:tt0903747</span>). Shows
                    already in Sonarr display downloaded episode progress and a quick search or
                    upgrade button.
                  </>
                ) : (
                  <>
                    Enter a book title, author name, ISBN, or ASIN. Pick your Ebook or Audiobook
                    root folder and quality profile above to quick-add in one click, or override per
                    book with Options.
                  </>
                )}
              </p>
            </div>
          )}

          {/* Empty Search Result State */}
          {!searching && lastSubmittedQuery && !searchError && activeResultsCount === 0 && (
            <div className="rounded-lg bg-[#111722] border border-[#1f293b] p-8 text-center">
              <p className="text-sm font-medium text-slate-200 mb-1">
                No{' '}
                {scope === 'movies'
                  ? 'movies'
                  : scope === 'tv'
                    ? 'TV shows'
                    : 'books or audiobooks'}{' '}
                found matching &ldquo;{lastSubmittedQuery}&rdquo;
              </p>
              <p className="text-xs text-slate-400">
                {scope === 'books' ? (
                  'Try searching by book title, author name, or ISBN / ASIN.'
                ) : (
                  <>
                    Try a shorter title, release year, or direct{' '}
                    <span className="font-mono text-slate-300">
                      {scope === 'movies' ? 'tmdb:' : 'tvdb:'}
                    </span>{' '}
                    / <span className="font-mono text-slate-300">imdb:</span> identifier.
                  </>
                )}
              </p>
            </div>
          )}

          {/* Movies Results Grid */}
          {!searching && scope === 'movies' && movieResults.length > 0 && (
            <div className="grid grid-cols-1 xl:grid-cols-2 gap-4">
              {movieResults.map((movie) => {
                const key = String(movie.tmdb_id);
                const posterBroken = Boolean(brokenPosters[key]);
                const showPoster = Boolean(movie.poster_url) && !posterBroken;
                const isAdding = Boolean(busyAdds[key]);
                const isTriggeringSearch = Boolean(busySearches[key]);
                const notice = cardNotices[key];
                const isOverrideOpen = overrideItemKey === key && !movie.in_library;

                const metaParts: string[] = [];
                if (movie.year) metaParts.push(String(movie.year));
                const runtimeStr = formatRuntime(movie.runtime_minutes);
                if (runtimeStr) metaParts.push(runtimeStr);
                if (movie.rating !== null) metaParts.push(`★ ${movie.rating.toFixed(1)}`);
                const statusStr = formatMediaStatus(movie.status);
                if (statusStr) metaParts.push(statusStr);
                if (movie.genres.length > 0) metaParts.push(movie.genres.slice(0, 2).join(', '));

                const showOriginalTitle =
                  movie.original_title &&
                  movie.original_title.trim().toLowerCase() !== movie.title.trim().toLowerCase();

                return (
                  <article
                    key={movie.tmdb_id}
                    className={`rounded-lg bg-[#111722] border p-4 flex flex-col gap-3 transition-colors ${
                      movie.in_library
                        ? 'border-[#253247]'
                        : 'border-[#1f293b] hover:border-[#2c3b55]'
                    }`}
                  >
                    <div className="flex gap-4 min-w-0">
                      {/* Poster */}
                      <div className="w-[80px] h-[120px] shrink-0 rounded-md overflow-hidden bg-[#0b1019] border border-[#1f293b] flex items-center justify-center">
                        {showPoster ? (
                          <img
                            src={movie.poster_url as string}
                            alt={movie.title}
                            referrerPolicy="no-referrer"
                            loading="lazy"
                            onError={() => setBrokenPosters((prev) => ({ ...prev, [key]: true }))}
                            className="w-full h-full object-cover"
                          />
                        ) : (
                          <div className="flex flex-col items-center justify-center text-slate-600 px-2 text-center gap-1">
                            <Film className="w-5 h-5" />
                            {movie.year && (
                              <span className="text-[10px] font-mono tabular-nums text-slate-500">
                                {movie.year}
                              </span>
                            )}
                          </div>
                        )}
                      </div>

                      {/* Metadata & Actions */}
                      <div className="min-w-0 flex-1 flex flex-col justify-between gap-2">
                        <div className="space-y-1 min-w-0">
                          <div className="flex items-baseline gap-2 min-w-0">
                            <h3 className="text-sm font-semibold text-slate-100 leading-snug truncate">
                              {movie.title}
                            </h3>
                            {showOriginalTitle && (
                              <span className="text-[11px] text-slate-500 truncate">
                                {movie.original_title}
                              </span>
                            )}
                          </div>

                          {metaParts.length > 0 && (
                            <p className="text-xs text-slate-400 font-mono tabular-nums truncate">
                              {metaParts.join(' · ')}
                            </p>
                          )}

                          <p className="text-xs text-slate-400 line-clamp-2 leading-relaxed">
                            {movie.overview || 'No synopsis available.'}
                          </p>
                        </div>

                        {/* Footer Action Row */}
                        <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
                          {movie.in_library ? (
                            movie.has_file ? (
                              <>
                                <div className="min-w-0 space-y-0.5">
                                  <div className="text-xs flex flex-wrap items-center gap-x-1.5 gap-y-0.5">
                                    <span className="text-emerald-400 font-medium">
                                      In Library · Downloaded
                                    </span>
                                    {movie.cutoff_met === true && (
                                      <>
                                        <span className="text-slate-600">·</span>
                                        <span className="text-slate-300">Cutoff Met</span>
                                      </>
                                    )}
                                    {movie.cutoff_met === false && (
                                      <>
                                        <span className="text-slate-600">·</span>
                                        <span className="text-amber-400">Below Cutoff</span>
                                      </>
                                    )}
                                    <span className="text-slate-600">·</span>
                                    <span className="text-slate-400">
                                      {movie.monitored ? 'Monitored' : 'Unmonitored'}
                                    </span>
                                  </div>
                                  {(movie.file_quality || movie.size_on_disk_bytes !== null) && (
                                    <p className="text-[11px] font-mono tabular-nums text-slate-400 truncate">
                                      {[
                                        movie.file_quality,
                                        movie.size_on_disk_bytes !== null
                                          ? formatBytes(movie.size_on_disk_bytes)
                                          : null,
                                      ]
                                        .filter(Boolean)
                                        .join(' · ')}
                                    </p>
                                  )}
                                </div>

                                <button
                                  type="button"
                                  onClick={() => void handleLibraryMovieSearch(movie)}
                                  disabled={isTriggeringSearch || !movie.library_movie_id}
                                  className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-md border text-xs font-medium disabled:opacity-50 disabled:cursor-not-allowed transition-colors whitespace-nowrap shrink-0 ${
                                    movie.cutoff_met === false
                                      ? 'bg-[#172030] border-amber-500/40 text-amber-200 hover:bg-[#1e2a3f]'
                                      : 'bg-[#172030] border-[#2b3952] text-slate-200 hover:bg-[#1e2a3f]'
                                  }`}
                                >
                                  {isTriggeringSearch ? (
                                    <Loader2 className="w-3.5 h-3.5 animate-spin" />
                                  ) : (
                                    <ArrowUpCircle
                                      className={`w-3.5 h-3.5 ${
                                        movie.cutoff_met === false
                                          ? 'text-amber-400'
                                          : 'text-slate-400'
                                      }`}
                                    />
                                  )}
                                  <span>Upgrade</span>
                                </button>
                              </>
                            ) : (
                              <>
                                <div className="text-xs flex flex-wrap items-center gap-x-1.5 gap-y-0.5 min-w-0">
                                  <span className="text-amber-400 font-medium">
                                    In Library · Missing
                                  </span>
                                  <span className="text-slate-600">·</span>
                                  <span className="text-slate-400">
                                    {movie.monitored ? 'Monitored' : 'Unmonitored'}
                                  </span>
                                </div>

                                <button
                                  type="button"
                                  onClick={() => void handleLibraryMovieSearch(movie)}
                                  disabled={isTriggeringSearch || !movie.library_movie_id}
                                  className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-md bg-[#172030] border border-[#2b3952] text-xs font-medium text-slate-100 hover:bg-[#1e2a3f] disabled:opacity-50 disabled:cursor-not-allowed transition-colors whitespace-nowrap shrink-0"
                                >
                                  {isTriggeringSearch ? (
                                    <Loader2 className="w-3.5 h-3.5 animate-spin" />
                                  ) : (
                                    <Search className="w-3.5 h-3.5 text-sky-400" />
                                  )}
                                  <span>Search Now</span>
                                </button>
                              </>
                            )
                          ) : (
                            <>
                              <span className="text-[11px] font-mono tabular-nums text-slate-500 truncate">
                                TMDB {movie.tmdb_id}
                                {movie.studio ? ` · ${movie.studio}` : ''}
                              </span>

                              <div className="flex items-center gap-2 shrink-0">
                                <button
                                  type="button"
                                  onClick={() => handleOpenMovieOverride(movie)}
                                  disabled={isAdding || optionsLoading}
                                  className={`inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-md border text-xs font-medium transition-colors whitespace-nowrap shrink-0 ${
                                    isOverrideOpen
                                      ? 'bg-[#1c283d] border-sky-500/50 text-sky-300'
                                      : 'bg-[#172030] border-[#2b3952] text-slate-300 hover:bg-[#1e2a3f] hover:text-slate-100'
                                  }`}
                                >
                                  <SlidersHorizontal className="w-3.5 h-3.5" />
                                  <span>Options</span>
                                </button>

                                <button
                                  type="button"
                                  onClick={() =>
                                    draftDefaults && void submitAddMovie(movie, draftDefaults)
                                  }
                                  disabled={isAdding || !canQuickAdd}
                                  className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-md bg-sky-500 text-slate-950 text-xs font-semibold hover:bg-sky-400 disabled:opacity-50 disabled:cursor-not-allowed transition-colors whitespace-nowrap shrink-0"
                                >
                                  {isAdding ? (
                                    <Loader2 className="w-3.5 h-3.5 animate-spin" />
                                  ) : (
                                    <Plus className="w-3.5 h-3.5" />
                                  )}
                                  <span>Quick Add</span>
                                </button>
                              </div>
                            </>
                          )}
                        </div>
                      </div>
                    </div>

                    {/* Inline Card Feedback */}
                    {notice && (
                      <div
                        className={`border-t border-[#1f293b] pt-2.5 text-xs flex items-center gap-1.5 ${
                          notice.tone === 'success' ? 'text-emerald-400' : 'text-rose-400'
                        }`}
                      >
                        {notice.tone === 'success' && <Check className="w-3.5 h-3.5 shrink-0" />}
                        <span>{notice.text}</span>
                      </div>
                    )}

                    {/* Inline Per-Movie Override Panel */}
                    {isOverrideOpen && overrideForm && (
                      <div className="border-t border-[#1f293b] pt-3 space-y-3">
                        <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
                          <div className="space-y-1">
                            <label
                              htmlFor={`override-folder-${movie.tmdb_id}`}
                              className="block text-[11px] font-medium text-slate-400"
                            >
                              Root Folder
                            </label>
                            <select
                              id={`override-folder-${movie.tmdb_id}`}
                              value={overrideForm.root_folder_path}
                              onChange={(e) =>
                                setOverrideForm((prev) =>
                                  prev ? { ...prev, root_folder_path: e.target.value } : prev,
                                )
                              }
                              className="w-full h-8 px-2 rounded-md bg-[#0b1019] border border-[#28354d] text-xs text-slate-100 font-mono focus:outline-none focus:border-sky-400/70"
                            >
                              {rootFolders.map((folder) => (
                                <option key={folder.id} value={folder.path}>
                                  {folder.path}
                                </option>
                              ))}
                            </select>
                          </div>

                          <div className="space-y-1">
                            <label
                              htmlFor={`override-profile-${movie.tmdb_id}`}
                              className="block text-[11px] font-medium text-slate-400"
                            >
                              Quality Profile
                            </label>
                            <select
                              id={`override-profile-${movie.tmdb_id}`}
                              value={overrideForm.quality_profile_id}
                              onChange={(e) =>
                                setOverrideForm((prev) =>
                                  prev
                                    ? { ...prev, quality_profile_id: Number(e.target.value) }
                                    : prev,
                                )
                              }
                              className="w-full h-8 px-2 rounded-md bg-[#0b1019] border border-[#28354d] text-xs text-slate-100 focus:outline-none focus:border-sky-400/70"
                            >
                              {qualityProfiles.map((profile) => (
                                <option key={profile.id} value={profile.id}>
                                  {profile.name}
                                </option>
                              ))}
                            </select>
                          </div>

                          <div className="space-y-1">
                            <label
                              htmlFor={`override-availability-${movie.tmdb_id}`}
                              className="block text-[11px] font-medium text-slate-400"
                            >
                              Min Availability
                            </label>
                            <select
                              id={`override-availability-${movie.tmdb_id}`}
                              value={overrideForm.minimum_availability}
                              onChange={(e) =>
                                setOverrideForm((prev) =>
                                  prev
                                    ? {
                                        ...prev,
                                        minimum_availability: e.target
                                          .value as RadarrMinimumAvailability,
                                      }
                                    : prev,
                                )
                              }
                              className="w-full h-8 px-2 rounded-md bg-[#0b1019] border border-[#28354d] text-xs text-slate-100 focus:outline-none focus:border-sky-400/70"
                            >
                              {MIN_AVAILABILITY_OPTIONS.map((opt) => (
                                <option key={opt.value} value={opt.value}>
                                  {opt.label}
                                </option>
                              ))}
                            </select>
                          </div>
                        </div>

                        <div className="flex flex-wrap items-center justify-between gap-3">
                          <div className="flex flex-wrap items-center gap-4">
                            <label className="inline-flex items-center gap-2 text-xs text-slate-200 cursor-pointer select-none">
                              <input
                                type="checkbox"
                                checked={overrideForm.monitored}
                                onChange={(e) =>
                                  setOverrideForm((prev) =>
                                    prev ? { ...prev, monitored: e.target.checked } : prev,
                                  )
                                }
                                className="rounded border-[#28354d] bg-[#0b1019] text-sky-500 focus:ring-sky-500/40"
                              />
                              <span>Monitored</span>
                            </label>

                            <label className="inline-flex items-center gap-2 text-xs text-slate-200 cursor-pointer select-none">
                              <input
                                type="checkbox"
                                checked={overrideForm.search_on_add}
                                onChange={(e) =>
                                  setOverrideForm((prev) =>
                                    prev ? { ...prev, search_on_add: e.target.checked } : prev,
                                  )
                                }
                                className="rounded border-[#28354d] bg-[#0b1019] text-sky-500 focus:ring-sky-500/40"
                              />
                              <span>Search on add</span>
                            </label>
                          </div>

                          <div className="flex items-center gap-2 shrink-0">
                            <button
                              type="button"
                              onClick={() => {
                                setOverrideItemKey(null);
                                setOverrideForm(null);
                              }}
                              className="px-2.5 py-1.5 rounded-md text-xs text-slate-400 hover:text-slate-100 whitespace-nowrap"
                            >
                              Cancel
                            </button>
                            <button
                              type="button"
                              disabled={
                                isAdding ||
                                !overrideForm.root_folder_path.trim() ||
                                overrideForm.quality_profile_id <= 0
                              }
                              onClick={() => void submitAddMovie(movie, overrideForm)}
                              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-md bg-sky-500 text-slate-950 text-xs font-semibold hover:bg-sky-400 disabled:opacity-50 disabled:cursor-not-allowed transition-colors whitespace-nowrap"
                            >
                              {isAdding ? (
                                <Loader2 className="w-3.5 h-3.5 animate-spin" />
                              ) : (
                                <Plus className="w-3.5 h-3.5" />
                              )}
                              <span>
                                {overrideForm.search_on_add ? 'Add & Search' : 'Add Movie'}
                              </span>
                            </button>
                          </div>
                        </div>
                      </div>
                    )}
                  </article>
                );
              })}
            </div>
          )}

          {/* TV Shows (Sonarr) Results Grid */}
          {!searching && scope === 'tv' && seriesResults.length > 0 && (
            <div className="grid grid-cols-1 xl:grid-cols-2 gap-4">
              {seriesResults.map((series) => {
                const key = String(series.tvdb_id);
                const posterBroken = Boolean(brokenPosters[key]);
                const showPoster = Boolean(series.poster_url) && !posterBroken;
                const isAdding = Boolean(busyAdds[key]);
                const isTriggeringSearch = Boolean(busySearches[key]);
                const notice = cardNotices[key];
                const isOverrideOpen = overrideItemKey === key && !series.in_library;

                const metaParts: string[] = [];
                if (series.year) metaParts.push(String(series.year));
                if (series.season_count > 0) {
                  metaParts.push(
                    `${series.season_count} ${series.season_count === 1 ? 'season' : 'seasons'}`,
                  );
                }
                const runtimeStr = formatRuntime(series.runtime_minutes);
                if (runtimeStr) metaParts.push(runtimeStr);
                if (series.rating !== null) metaParts.push(`★ ${series.rating.toFixed(1)}`);
                const statusStr = formatMediaStatus(series.status);
                if (statusStr) metaParts.push(statusStr);
                if (series.genres.length > 0) metaParts.push(series.genres.slice(0, 2).join(', '));

                const totalTrackedEps =
                  series.episode_count > 0 ? series.episode_count : series.total_episode_count;
                const isComplete =
                  series.in_library &&
                  series.episode_file_count > 0 &&
                  (totalTrackedEps === 0 || series.episode_file_count >= totalTrackedEps);
                const isPartial =
                  series.in_library &&
                  series.episode_file_count > 0 &&
                  totalTrackedEps > 0 &&
                  series.episode_file_count < totalTrackedEps;

                const episodeSummary =
                  totalTrackedEps > 0
                    ? `${series.episode_file_count}/${totalTrackedEps} eps`
                    : series.episode_file_count > 0
                      ? `${series.episode_file_count} eps`
                      : null;
                const diskSummary =
                  series.size_on_disk_bytes !== null
                    ? formatBytes(series.size_on_disk_bytes)
                    : null;
                const statsLine = [episodeSummary, diskSummary].filter(Boolean).join(' · ');

                return (
                  <article
                    key={series.tvdb_id}
                    className={`rounded-lg bg-[#111722] border p-4 flex flex-col gap-3 transition-colors ${
                      series.in_library
                        ? 'border-[#253247]'
                        : 'border-[#1f293b] hover:border-[#2c3b55]'
                    }`}
                  >
                    <div className="flex gap-4 min-w-0">
                      {/* Poster */}
                      <div className="w-[80px] h-[120px] shrink-0 rounded-md overflow-hidden bg-[#0b1019] border border-[#1f293b] flex items-center justify-center">
                        {showPoster ? (
                          <img
                            src={series.poster_url as string}
                            alt={series.title}
                            referrerPolicy="no-referrer"
                            loading="lazy"
                            onError={() => setBrokenPosters((prev) => ({ ...prev, [key]: true }))}
                            className="w-full h-full object-cover"
                          />
                        ) : (
                          <div className="flex flex-col items-center justify-center text-slate-600 px-2 text-center gap-1">
                            <Tv className="w-5 h-5" />
                            {series.year && (
                              <span className="text-[10px] font-mono tabular-nums text-slate-500">
                                {series.year}
                              </span>
                            )}
                          </div>
                        )}
                      </div>

                      {/* Metadata & Actions */}
                      <div className="min-w-0 flex-1 flex flex-col justify-between gap-2">
                        <div className="space-y-1 min-w-0">
                          <h3 className="text-sm font-semibold text-slate-100 leading-snug truncate">
                            {series.title}
                          </h3>

                          {metaParts.length > 0 && (
                            <p className="text-xs text-slate-400 font-mono tabular-nums truncate">
                              {metaParts.join(' · ')}
                            </p>
                          )}

                          <p className="text-xs text-slate-400 line-clamp-2 leading-relaxed">
                            {series.overview || 'No synopsis available.'}
                          </p>
                        </div>

                        {/* Footer Action Row */}
                        <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
                          {series.in_library ? (
                            isComplete ? (
                              <>
                                <div className="min-w-0 space-y-0.5">
                                  <div className="text-xs flex flex-wrap items-center gap-x-1.5 gap-y-0.5">
                                    <span className="text-emerald-400 font-medium">
                                      In Library · Downloaded
                                    </span>
                                    <span className="text-slate-600">·</span>
                                    <span className="text-slate-400">
                                      {series.monitored ? 'Monitored' : 'Unmonitored'}
                                    </span>
                                  </div>
                                  {statsLine && (
                                    <p className="text-[11px] font-mono tabular-nums text-slate-400 truncate">
                                      {statsLine}
                                    </p>
                                  )}
                                </div>

                                <button
                                  type="button"
                                  onClick={() => void handleLibrarySeriesSearch(series, true)}
                                  disabled={isTriggeringSearch || !series.library_series_id}
                                  className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-md bg-[#172030] border border-[#2b3952] text-xs font-medium text-slate-200 hover:bg-[#1e2a3f] disabled:opacity-50 disabled:cursor-not-allowed transition-colors whitespace-nowrap shrink-0"
                                >
                                  {isTriggeringSearch ? (
                                    <Loader2 className="w-3.5 h-3.5 animate-spin" />
                                  ) : (
                                    <ArrowUpCircle className="w-3.5 h-3.5 text-slate-400" />
                                  )}
                                  <span>Upgrade</span>
                                </button>
                              </>
                            ) : (
                              <>
                                <div className="min-w-0 space-y-0.5">
                                  <div className="text-xs flex flex-wrap items-center gap-x-1.5 gap-y-0.5">
                                    <span className="text-amber-400 font-medium">
                                      {isPartial ? 'In Library · Partial' : 'In Library · Missing'}
                                    </span>
                                    <span className="text-slate-600">·</span>
                                    <span className="text-slate-400">
                                      {series.monitored ? 'Monitored' : 'Unmonitored'}
                                    </span>
                                  </div>
                                  {statsLine && (
                                    <p className="text-[11px] font-mono tabular-nums text-slate-400 truncate">
                                      {statsLine}
                                    </p>
                                  )}
                                </div>

                                <button
                                  type="button"
                                  onClick={() => void handleLibrarySeriesSearch(series, false)}
                                  disabled={isTriggeringSearch || !series.library_series_id}
                                  className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-md bg-[#172030] border border-[#2b3952] text-xs font-medium text-slate-100 hover:bg-[#1e2a3f] disabled:opacity-50 disabled:cursor-not-allowed transition-colors whitespace-nowrap shrink-0"
                                >
                                  {isTriggeringSearch ? (
                                    <Loader2 className="w-3.5 h-3.5 animate-spin" />
                                  ) : (
                                    <Search className="w-3.5 h-3.5 text-sky-400" />
                                  )}
                                  <span>Search Now</span>
                                </button>
                              </>
                            )
                          ) : (
                            <>
                              <span className="text-[11px] font-mono tabular-nums text-slate-500 truncate">
                                TVDB {series.tvdb_id}
                                {series.network ? ` · ${series.network}` : ''}
                              </span>

                              <div className="flex items-center gap-2 shrink-0">
                                <button
                                  type="button"
                                  onClick={() => handleOpenSeriesOverride(series)}
                                  disabled={isAdding || optionsLoading}
                                  className={`inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-md border text-xs font-medium transition-colors whitespace-nowrap shrink-0 ${
                                    isOverrideOpen
                                      ? 'bg-[#1c283d] border-sky-500/50 text-sky-300'
                                      : 'bg-[#172030] border-[#2b3952] text-slate-300 hover:bg-[#1e2a3f] hover:text-slate-100'
                                  }`}
                                >
                                  <SlidersHorizontal className="w-3.5 h-3.5" />
                                  <span>Options</span>
                                </button>

                                <button
                                  type="button"
                                  onClick={() =>
                                    draftDefaults && void submitAddSeries(series, draftDefaults)
                                  }
                                  disabled={isAdding || !canQuickAdd}
                                  className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-md bg-sky-500 text-slate-950 text-xs font-semibold hover:bg-sky-400 disabled:opacity-50 disabled:cursor-not-allowed transition-colors whitespace-nowrap shrink-0"
                                >
                                  {isAdding ? (
                                    <Loader2 className="w-3.5 h-3.5 animate-spin" />
                                  ) : (
                                    <Plus className="w-3.5 h-3.5" />
                                  )}
                                  <span>Quick Add</span>
                                </button>
                              </div>
                            </>
                          )}
                        </div>
                      </div>
                    </div>

                    {/* Inline Card Feedback */}
                    {notice && (
                      <div
                        className={`border-t border-[#1f293b] pt-2.5 text-xs flex items-center gap-1.5 ${
                          notice.tone === 'success' ? 'text-emerald-400' : 'text-rose-400'
                        }`}
                      >
                        {notice.tone === 'success' && <Check className="w-3.5 h-3.5 shrink-0" />}
                        <span>{notice.text}</span>
                      </div>
                    )}

                    {/* Inline Per-Series Override Panel */}
                    {isOverrideOpen && overrideForm && (
                      <div className="border-t border-[#1f293b] pt-3 space-y-3">
                        <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                          <div className="space-y-1">
                            <label
                              htmlFor={`override-tv-folder-${series.tvdb_id}`}
                              className="block text-[11px] font-medium text-slate-400"
                            >
                              Root Folder
                            </label>
                            <select
                              id={`override-tv-folder-${series.tvdb_id}`}
                              value={overrideForm.root_folder_path}
                              onChange={(e) =>
                                setOverrideForm((prev) =>
                                  prev ? { ...prev, root_folder_path: e.target.value } : prev,
                                )
                              }
                              className="w-full h-8 px-2 rounded-md bg-[#0b1019] border border-[#28354d] text-xs text-slate-100 font-mono focus:outline-none focus:border-sky-400/70"
                            >
                              {rootFolders.map((folder) => (
                                <option key={folder.id} value={folder.path}>
                                  {folder.path}
                                </option>
                              ))}
                            </select>
                          </div>

                          <div className="space-y-1">
                            <label
                              htmlFor={`override-tv-profile-${series.tvdb_id}`}
                              className="block text-[11px] font-medium text-slate-400"
                            >
                              Quality Profile
                            </label>
                            <select
                              id={`override-tv-profile-${series.tvdb_id}`}
                              value={overrideForm.quality_profile_id}
                              onChange={(e) =>
                                setOverrideForm((prev) =>
                                  prev
                                    ? { ...prev, quality_profile_id: Number(e.target.value) }
                                    : prev,
                                )
                              }
                              className="w-full h-8 px-2 rounded-md bg-[#0b1019] border border-[#28354d] text-xs text-slate-100 focus:outline-none focus:border-sky-400/70"
                            >
                              {qualityProfiles.map((profile) => (
                                <option key={profile.id} value={profile.id}>
                                  {profile.name}
                                </option>
                              ))}
                            </select>
                          </div>

                          <div className="space-y-1">
                            <label
                              htmlFor={`override-tv-monitor-${series.tvdb_id}`}
                              className="block text-[11px] font-medium text-slate-400"
                            >
                              Monitor
                            </label>
                            <select
                              id={`override-tv-monitor-${series.tvdb_id}`}
                              value={overrideForm.sonarr_monitor}
                              onChange={(e) =>
                                setOverrideForm((prev) =>
                                  prev
                                    ? {
                                        ...prev,
                                        sonarr_monitor: e.target.value as SonarrMonitorOption,
                                      }
                                    : prev,
                                )
                              }
                              className="w-full h-8 px-2 rounded-md bg-[#0b1019] border border-[#28354d] text-xs text-slate-100 focus:outline-none focus:border-sky-400/70"
                            >
                              {SONARR_MONITOR_CHOICES.map((opt) => (
                                <option key={opt.value} value={opt.value}>
                                  {opt.label}
                                </option>
                              ))}
                            </select>
                          </div>

                          <div className="space-y-1">
                            <label
                              htmlFor={`override-tv-type-${series.tvdb_id}`}
                              className="block text-[11px] font-medium text-slate-400"
                            >
                              Series Type
                            </label>
                            <select
                              id={`override-tv-type-${series.tvdb_id}`}
                              value={overrideForm.sonarr_series_type}
                              onChange={(e) =>
                                setOverrideForm((prev) =>
                                  prev
                                    ? {
                                        ...prev,
                                        sonarr_series_type: e.target.value as SonarrSeriesType,
                                      }
                                    : prev,
                                )
                              }
                              className="w-full h-8 px-2 rounded-md bg-[#0b1019] border border-[#28354d] text-xs text-slate-100 focus:outline-none focus:border-sky-400/70"
                            >
                              {SONARR_SERIES_TYPE_CHOICES.map((opt) => (
                                <option key={opt.value} value={opt.value}>
                                  {opt.label}
                                </option>
                              ))}
                            </select>
                          </div>
                        </div>

                        <div className="flex flex-wrap items-center justify-between gap-3">
                          <div className="flex flex-wrap items-center gap-4">
                            <label className="inline-flex items-center gap-2 text-xs text-slate-200 cursor-pointer select-none">
                              <input
                                type="checkbox"
                                checked={overrideForm.monitored}
                                onChange={(e) =>
                                  setOverrideForm((prev) =>
                                    prev ? { ...prev, monitored: e.target.checked } : prev,
                                  )
                                }
                                className="rounded border-[#28354d] bg-[#0b1019] text-sky-500 focus:ring-sky-500/40"
                              />
                              <span>Monitored</span>
                            </label>

                            <label className="inline-flex items-center gap-2 text-xs text-slate-200 cursor-pointer select-none">
                              <input
                                type="checkbox"
                                checked={overrideForm.sonarr_season_folder}
                                onChange={(e) =>
                                  setOverrideForm((prev) =>
                                    prev
                                      ? { ...prev, sonarr_season_folder: e.target.checked }
                                      : prev,
                                  )
                                }
                                className="rounded border-[#28354d] bg-[#0b1019] text-sky-500 focus:ring-sky-500/40"
                              />
                              <span>Season folders</span>
                            </label>

                            <label className="inline-flex items-center gap-2 text-xs text-slate-200 cursor-pointer select-none">
                              <input
                                type="checkbox"
                                checked={overrideForm.search_on_add}
                                onChange={(e) =>
                                  setOverrideForm((prev) =>
                                    prev ? { ...prev, search_on_add: e.target.checked } : prev,
                                  )
                                }
                                className="rounded border-[#28354d] bg-[#0b1019] text-sky-500 focus:ring-sky-500/40"
                              />
                              <span>Search on add</span>
                            </label>
                          </div>

                          <div className="flex items-center gap-2 shrink-0">
                            <button
                              type="button"
                              onClick={() => {
                                setOverrideItemKey(null);
                                setOverrideForm(null);
                              }}
                              className="px-2.5 py-1.5 rounded-md text-xs text-slate-400 hover:text-slate-100 whitespace-nowrap"
                            >
                              Cancel
                            </button>
                            <button
                              type="button"
                              disabled={
                                isAdding ||
                                !overrideForm.root_folder_path.trim() ||
                                overrideForm.quality_profile_id <= 0
                              }
                              onClick={() => void submitAddSeries(series, overrideForm)}
                              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-md bg-sky-500 text-slate-950 text-xs font-semibold hover:bg-sky-400 disabled:opacity-50 disabled:cursor-not-allowed transition-colors whitespace-nowrap"
                            >
                              {isAdding ? (
                                <Loader2 className="w-3.5 h-3.5 animate-spin" />
                              ) : (
                                <Plus className="w-3.5 h-3.5" />
                              )}
                              <span>
                                {overrideForm.search_on_add ? 'Add & Search' : 'Add Series'}
                              </span>
                            </button>
                          </div>
                        </div>
                      </div>
                    )}
                  </article>
                );
              })}
            </div>
          )}

          {/* Books & Audiobooks (Chaptarr / Readarr) Results Grid */}
          {!searching && scope === 'books' && bookResults.length > 0 && (
            <div className="grid grid-cols-1 xl:grid-cols-2 gap-4">
              {bookResults.map((book) => {
                const key = book.foreign_book_id;
                const posterBroken = Boolean(brokenPosters[key]);
                const showPoster = Boolean(book.poster_url) && !posterBroken;
                const isAdding = Boolean(busyAdds[key]);
                const isTriggeringSearch = Boolean(busySearches[key]);
                const notice = cardNotices[key];
                const isOverrideOpen = overrideItemKey === key && !book.in_library;

                const metaParts: string[] = [];
                if (book.year) metaParts.push(String(book.year));
                if (book.series_title) metaParts.push(book.series_title);
                if (book.page_count) metaParts.push(`${book.page_count} pp`);
                if (book.rating !== null) metaParts.push(`★ ${book.rating.toFixed(1)}`);
                if (book.format_hint === 'audiobook') metaParts.push('Audiobook');
                else if (book.format_hint === 'ebook') metaParts.push('eBook');
                if (book.genres.length > 0) metaParts.push(book.genres.slice(0, 2).join(', '));

                const fileCountLabel =
                  book.book_file_count > 0
                    ? `${book.book_file_count} ${book.book_file_count === 1 ? 'file' : 'files'}`
                    : null;
                const sizeLabel =
                  book.size_on_disk_bytes !== null
                    ? formatBytes(book.size_on_disk_bytes)
                    : null;
                const fileStatsLine = [fileCountLabel, sizeLabel].filter(Boolean).join(' · ');

                return (
                  <article
                    key={book.foreign_book_id}
                    className={`rounded-lg bg-[#111722] border p-4 flex flex-col gap-3 transition-colors ${
                      book.in_library
                        ? 'border-[#253247]'
                        : 'border-[#1f293b] hover:border-[#2c3b55]'
                    }`}
                  >
                    <div className="flex gap-4 min-w-0">
                      {/* Cover */}
                      <div className="w-[80px] h-[120px] shrink-0 rounded-md overflow-hidden bg-[#0b1019] border border-[#1f293b] flex items-center justify-center">
                        {showPoster ? (
                          <img
                            src={book.poster_url as string}
                            alt={book.title}
                            referrerPolicy="no-referrer"
                            loading="lazy"
                            onError={() => setBrokenPosters((prev) => ({ ...prev, [key]: true }))}
                            className="w-full h-full object-cover"
                          />
                        ) : (
                          <div className="flex flex-col items-center justify-center text-slate-600 px-2 text-center gap-1">
                            <BookOpen className="w-5 h-5" />
                            {book.year && (
                              <span className="text-[10px] font-mono tabular-nums text-slate-500">
                                {book.year}
                              </span>
                            )}
                          </div>
                        )}
                      </div>

                      {/* Metadata & Actions */}
                      <div className="min-w-0 flex-1 flex flex-col justify-between gap-2">
                        <div className="space-y-1 min-w-0">
                          <h3 className="text-sm font-semibold text-slate-100 leading-snug truncate">
                            {book.title}
                          </h3>

                          {book.author_name && (
                            <p className="text-xs font-medium text-violet-300/90 truncate">
                              {book.author_name}
                            </p>
                          )}

                          {metaParts.length > 0 && (
                            <p className="text-xs text-slate-400 font-mono tabular-nums truncate">
                              {metaParts.join(' · ')}
                            </p>
                          )}

                          <p className="text-xs text-slate-400 line-clamp-2 leading-relaxed">
                            {book.overview || 'No description available.'}
                          </p>
                        </div>

                        {/* Footer Action Row */}
                        <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
                          {book.in_library ? (
                            book.has_file ? (
                              <>
                                <div className="min-w-0 space-y-0.5">
                                  <div className="text-xs flex flex-wrap items-center gap-x-1.5 gap-y-0.5">
                                    <span className="text-emerald-400 font-medium">
                                      In Library · Downloaded
                                    </span>
                                    <span className="text-slate-600">·</span>
                                    <span className="text-slate-400">
                                      {formatBookMonitorLabel(book)}
                                    </span>
                                  </div>
                                  {fileStatsLine && (
                                    <p className="text-[11px] font-mono tabular-nums text-slate-400 truncate">
                                      {fileStatsLine}
                                    </p>
                                  )}
                                </div>

                                <button
                                  type="button"
                                  onClick={() => void handleLibraryBookSearch(book, true)}
                                  disabled={isTriggeringSearch || !book.library_book_id}
                                  className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-md bg-[#172030] border border-[#2b3952] text-xs font-medium text-slate-200 hover:bg-[#1e2a3f] disabled:opacity-50 disabled:cursor-not-allowed transition-colors whitespace-nowrap shrink-0"
                                >
                                  {isTriggeringSearch ? (
                                    <Loader2 className="w-3.5 h-3.5 animate-spin" />
                                  ) : (
                                    <ArrowUpCircle className="w-3.5 h-3.5 text-slate-400" />
                                  )}
                                  <span>Upgrade</span>
                                </button>
                              </>
                            ) : (
                              <>
                                <div className="text-xs flex flex-wrap items-center gap-x-1.5 gap-y-0.5 min-w-0">
                                  <span className="text-amber-400 font-medium">
                                    In Library · Missing
                                  </span>
                                  <span className="text-slate-600">·</span>
                                  <span className="text-slate-400">
                                    {formatBookMonitorLabel(book)}
                                  </span>
                                </div>

                                <button
                                  type="button"
                                  onClick={() => void handleLibraryBookSearch(book, false)}
                                  disabled={isTriggeringSearch || !book.library_book_id}
                                  className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-md bg-[#172030] border border-[#2b3952] text-xs font-medium text-slate-100 hover:bg-[#1e2a3f] disabled:opacity-50 disabled:cursor-not-allowed transition-colors whitespace-nowrap shrink-0"
                                >
                                  {isTriggeringSearch ? (
                                    <Loader2 className="w-3.5 h-3.5 animate-spin" />
                                  ) : (
                                    <Search className="w-3.5 h-3.5 text-sky-400" />
                                  )}
                                  <span>Search Now</span>
                                </button>
                              </>
                            )
                          ) : (
                            <>
                              <span className="text-[11px] font-mono tabular-nums text-slate-500 truncate">
                                ID {book.foreign_book_id}
                              </span>

                              <div className="flex items-center gap-2 shrink-0">
                                <button
                                  type="button"
                                  onClick={() => handleOpenBookOverride(book)}
                                  disabled={isAdding || optionsLoading}
                                  className={`inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-md border text-xs font-medium transition-colors whitespace-nowrap shrink-0 ${
                                    isOverrideOpen
                                      ? 'bg-[#1c283d] border-sky-500/50 text-sky-300'
                                      : 'bg-[#172030] border-[#2b3952] text-slate-300 hover:bg-[#1e2a3f] hover:text-slate-100'
                                  }`}
                                >
                                  <SlidersHorizontal className="w-3.5 h-3.5" />
                                  <span>Options</span>
                                </button>

                                <button
                                  type="button"
                                  onClick={() =>
                                    draftDefaults && void submitAddBook(book, draftDefaults)
                                  }
                                  disabled={isAdding || !canQuickAdd}
                                  className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-md bg-sky-500 text-slate-950 text-xs font-semibold hover:bg-sky-400 disabled:opacity-50 disabled:cursor-not-allowed transition-colors whitespace-nowrap shrink-0"
                                >
                                  {isAdding ? (
                                    <Loader2 className="w-3.5 h-3.5 animate-spin" />
                                  ) : (
                                    <Plus className="w-3.5 h-3.5" />
                                  )}
                                  <span>Quick Add</span>
                                </button>
                              </div>
                            </>
                          )}
                        </div>
                      </div>
                    </div>

                    {/* Inline Card Feedback */}
                    {notice && (
                      <div
                        className={`border-t border-[#1f293b] pt-2.5 text-xs flex items-center gap-1.5 ${
                          notice.tone === 'success' ? 'text-emerald-400' : 'text-rose-400'
                        }`}
                      >
                        {notice.tone === 'success' && <Check className="w-3.5 h-3.5 shrink-0" />}
                        <span>{notice.text}</span>
                      </div>
                    )}

                    {/* Inline Per-Book Override Panel */}
                    {isOverrideOpen && overrideForm && (
                      <div className="border-t border-[#1f293b] pt-3 space-y-3">
                        <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                          <div className="space-y-1">
                            <label
                              htmlFor={`override-book-folder-${key}`}
                              className="block text-[11px] font-medium text-slate-400"
                            >
                              Root Folder
                            </label>
                            <select
                              id={`override-book-folder-${key}`}
                              value={overrideForm.root_folder_path}
                              onChange={(e) =>
                                setOverrideForm((prev) =>
                                  prev ? { ...prev, root_folder_path: e.target.value } : prev,
                                )
                              }
                              className="w-full h-8 px-2 rounded-md bg-[#0b1019] border border-[#28354d] text-xs text-slate-100 font-mono focus:outline-none focus:border-sky-400/70"
                            >
                              {rootFolders.map((folder) => (
                                <option key={folder.id} value={folder.path}>
                                  {folder.name && folder.name !== folder.path
                                    ? `${folder.name} — ${folder.path}`
                                    : folder.path}
                                </option>
                              ))}
                            </select>
                          </div>

                          <div className="space-y-1">
                            <label
                              htmlFor={`override-book-profile-${key}`}
                              className="block text-[11px] font-medium text-slate-400"
                            >
                              Quality Profile
                            </label>
                            <select
                              id={`override-book-profile-${key}`}
                              value={overrideForm.quality_profile_id}
                              onChange={(e) =>
                                setOverrideForm((prev) =>
                                  prev
                                    ? { ...prev, quality_profile_id: Number(e.target.value) }
                                    : prev,
                                )
                              }
                              className="w-full h-8 px-2 rounded-md bg-[#0b1019] border border-[#28354d] text-xs text-slate-100 focus:outline-none focus:border-sky-400/70"
                            >
                              {qualityProfiles.map((profile) => (
                                <option key={profile.id} value={profile.id}>
                                  {profile.name}
                                </option>
                              ))}
                            </select>
                          </div>

                          {metadataProfiles.length > 0 && (
                            <div className="space-y-1">
                              <label
                                htmlFor={`override-book-metadata-${key}`}
                                className="block text-[11px] font-medium text-slate-400"
                              >
                                Metadata Profile
                              </label>
                              <select
                                id={`override-book-metadata-${key}`}
                                value={overrideForm.chaptarr_metadata_profile_id}
                                onChange={(e) =>
                                  setOverrideForm((prev) =>
                                    prev
                                      ? {
                                          ...prev,
                                          chaptarr_metadata_profile_id: Number(e.target.value),
                                        }
                                      : prev,
                                  )
                                }
                                className="w-full h-8 px-2 rounded-md bg-[#0b1019] border border-[#28354d] text-xs text-slate-100 focus:outline-none focus:border-sky-400/70"
                              >
                                {metadataProfiles.map((profile) => (
                                  <option key={profile.id} value={profile.id}>
                                    {profile.name}
                                  </option>
                                ))}
                              </select>
                            </div>
                          )}

                          <div className="space-y-1">
                            <label
                              htmlFor={`override-book-monitor-${key}`}
                              className="block text-[11px] font-medium text-slate-400"
                            >
                              Monitor Scope
                            </label>
                            <select
                              id={`override-book-monitor-${key}`}
                              value={overrideForm.chaptarr_monitor}
                              onChange={(e) =>
                                setOverrideForm((prev) =>
                                  prev
                                    ? {
                                        ...prev,
                                        chaptarr_monitor: e.target.value as ChaptarrMonitorOption,
                                      }
                                    : prev,
                                )
                              }
                              className="w-full h-8 px-2 rounded-md bg-[#0b1019] border border-[#28354d] text-xs text-slate-100 focus:outline-none focus:border-sky-400/70"
                            >
                              {CHAPTARR_MONITOR_CHOICES.map((opt) => (
                                <option key={opt.value} value={opt.value}>
                                  {opt.label}
                                </option>
                              ))}
                            </select>
                          </div>

                          {selectedInstance?.app_type === 'chaptarr' && (
                            <div className="space-y-1">
                              <label
                                htmlFor={`override-book-format-${key}`}
                                className="block text-[11px] font-medium text-slate-400"
                              >
                                Monitor Format
                              </label>
                              <select
                                id={`override-book-format-${key}`}
                                value={overrideForm.chaptarr_media_format}
                                onChange={(e) =>
                                  setOverrideForm((prev) =>
                                    prev
                                      ? {
                                          ...prev,
                                          chaptarr_media_format: e.target
                                            .value as ChaptarrMediaFormat,
                                        }
                                      : prev,
                                  )
                                }
                                className="w-full h-8 px-2 rounded-md bg-[#0b1019] border border-[#28354d] text-xs text-slate-100 focus:outline-none focus:border-sky-400/70"
                              >
                                {CHAPTARR_MEDIA_FORMAT_CHOICES.map((opt) => (
                                  <option key={opt.value} value={opt.value}>
                                    {opt.label}
                                  </option>
                                ))}
                              </select>
                            </div>
                          )}
                        </div>

                        <div className="flex flex-wrap items-center justify-between gap-3">
                          <div className="flex flex-wrap items-center gap-4">
                            <label className="inline-flex items-center gap-2 text-xs text-slate-200 cursor-pointer select-none">
                              <input
                                type="checkbox"
                                checked={overrideForm.monitored}
                                onChange={(e) =>
                                  setOverrideForm((prev) =>
                                    prev ? { ...prev, monitored: e.target.checked } : prev,
                                  )
                                }
                                className="rounded border-[#28354d] bg-[#0b1019] text-sky-500 focus:ring-sky-500/40"
                              />
                              <span>Monitored</span>
                            </label>

                            <label className="inline-flex items-center gap-2 text-xs text-slate-200 cursor-pointer select-none">
                              <input
                                type="checkbox"
                                checked={overrideForm.search_on_add}
                                onChange={(e) =>
                                  setOverrideForm((prev) =>
                                    prev ? { ...prev, search_on_add: e.target.checked } : prev,
                                  )
                                }
                                className="rounded border-[#28354d] bg-[#0b1019] text-sky-500 focus:ring-sky-500/40"
                              />
                              <span>Search on add</span>
                            </label>
                          </div>

                          <div className="flex items-center gap-2 shrink-0">
                            <button
                              type="button"
                              onClick={() => {
                                setOverrideItemKey(null);
                                setOverrideForm(null);
                              }}
                              className="px-2.5 py-1.5 rounded-md text-xs text-slate-400 hover:text-slate-100 whitespace-nowrap"
                            >
                              Cancel
                            </button>
                            <button
                              type="button"
                              disabled={
                                isAdding ||
                                !overrideForm.root_folder_path.trim() ||
                                overrideForm.quality_profile_id <= 0
                              }
                              onClick={() => void submitAddBook(book, overrideForm)}
                              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-md bg-sky-500 text-slate-950 text-xs font-semibold hover:bg-sky-400 disabled:opacity-50 disabled:cursor-not-allowed transition-colors whitespace-nowrap"
                            >
                              {isAdding ? (
                                <Loader2 className="w-3.5 h-3.5 animate-spin" />
                              ) : (
                                <Plus className="w-3.5 h-3.5" />
                              )}
                              <span>
                                {overrideForm.search_on_add ? 'Add & Search' : 'Add Book'}
                              </span>
                            </button>
                          </div>
                        </div>
                      </div>
                    )}
                  </article>
                );
              })}
            </div>
          )}
        </>
      )}
    </div>
  );
}
