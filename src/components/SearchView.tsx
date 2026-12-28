import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowUpCircle,
  Check,
  Film,
  Loader2,
  Plus,
  RefreshCw,
  Save,
  Search,
  SlidersHorizontal,
  X,
} from 'lucide-react';
import { api } from '../api';
import {
  APP_THEME_BY_TYPE,
  type Instance,
  type InstanceAddDefaults,
  type MovieLookupItem,
  type QualityProfileOption,
  type RadarrMinimumAvailability,
  type RootFolderOption,
} from '../types';

interface SearchViewProps {
  instances: Instance[];
  onNavigateToAdd: () => void;
  onChanged: () => Promise<void>;
}

interface CardNotice {
  tone: 'success' | 'error';
  text: string;
}

const MIN_AVAILABILITY_OPTIONS: { value: RadarrMinimumAvailability; label: string }[] = [
  { value: 'released', label: 'Released' },
  { value: 'inCinemas', label: 'In Cinemas' },
  { value: 'announced', label: 'Announced' },
];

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

function formatRuntime(minutes: number | null): string | null {
  if (!minutes || minutes <= 0) return null;
  if (minutes < 60) return `${minutes}m`;
  const h = Math.floor(minutes / 60);
  const m = minutes % 60;
  return m > 0 ? `${h}h ${m}m` : `${h}h`;
}

function formatMovieStatus(status: string | null): string | null {
  if (!status) return null;
  switch (status.toLowerCase()) {
    case 'released':
      return 'Released';
    case 'incinemas':
      return 'In Cinemas';
    case 'announced':
      return 'Announced';
    case 'tba':
      return 'TBA';
    default:
      return status;
  }
}

function defaultsEqual(a: InstanceAddDefaults | null, b: InstanceAddDefaults | null): boolean {
  if (!a || !b) return false;
  return (
    a.root_folder_path === b.root_folder_path &&
    a.quality_profile_id === b.quality_profile_id &&
    a.minimum_availability === b.minimum_availability &&
    a.monitored === b.monitored &&
    a.search_on_add === b.search_on_add
  );
}

export function SearchView({ instances, onNavigateToAdd, onChanged }: SearchViewProps) {
  const radarrInstances = useMemo(
    () => instances.filter((inst) => inst.app_type === 'radarr'),
    [instances],
  );

  const [selectedInstanceId, setSelectedInstanceId] = useState<number | null>(() =>
    radarrInstances[0]?.id ?? null,
  );

  // Keep selected instance valid if instances change
  useEffect(() => {
    if (radarrInstances.length === 0) {
      setSelectedInstanceId(null);
      return;
    }
    if (
      selectedInstanceId === null ||
      !radarrInstances.some((inst) => inst.id === selectedInstanceId)
    ) {
      setSelectedInstanceId(radarrInstances[0].id);
    }
  }, [radarrInstances, selectedInstanceId]);

  const selectedInstance = useMemo(
    () => radarrInstances.find((inst) => inst.id === selectedInstanceId) ?? null,
    [radarrInstances, selectedInstanceId],
  );

  // Add options & defaults bar state
  const [rootFolders, setRootFolders] = useState<RootFolderOption[]>([]);
  const [qualityProfiles, setQualityProfiles] = useState<QualityProfileOption[]>([]);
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
  const [results, setResults] = useState<MovieLookupItem[]>([]);
  const [searching, setSearching] = useState(false);
  const [searchError, setSearchError] = useState<string | null>(null);
  const [brokenPosters, setBrokenPosters] = useState<Record<number, true>>({});

  // Per-card actions & inline override state
  const [overrideTmdbId, setOverrideTmdbId] = useState<number | null>(null);
  const [overrideForm, setOverrideForm] = useState<InstanceAddDefaults | null>(null);
  const [busyAdds, setBusyAdds] = useState<Record<number, true>>({});
  const [busySearches, setBusySearches] = useState<Record<number, true>>({});
  const [cardNotices, setCardNotices] = useState<Record<number, CardNotice>>({});

  // Generation refs to prevent stale async responses after instance switches
  const optionsGenRef = useRef(0);
  const searchGenRef = useRef(0);
  const lastQueryRef = useRef('');
  lastQueryRef.current = lastSubmittedQuery;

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
      setSavedDefaults(data.defaults);
      setDraftDefaults(data.defaults);
      setHasSavedDefaults(data.has_saved_defaults);
    } catch (err) {
      if (gen !== optionsGenRef.current) return;
      setRootFolders([]);
      setQualityProfiles([]);
      setSavedDefaults(null);
      setDraftDefaults(null);
      setHasSavedDefaults(false);
      setOptionsError(
        err instanceof Error ? err.message : 'Unable to load Radarr root folders and profiles',
      );
    } finally {
      if (gen === optionsGenRef.current) {
        setOptionsLoading(false);
      }
    }
  }, []);

  const runMovieSearch = useCallback(async (instanceId: number, term: string) => {
    const trimmed = term.trim();
    if (!trimmed) return;
    const gen = ++searchGenRef.current;
    setSearching(true);
    setSearchError(null);
    setLastSubmittedQuery(trimmed);
    setOverrideTmdbId(null);
    setOverrideForm(null);
    setCardNotices({});
    try {
      const data = await api.lookupMovies(instanceId, trimmed);
      if (gen !== searchGenRef.current) return;
      setResults(data.results);
      setBrokenPosters({});
    } catch (err) {
      if (gen !== searchGenRef.current) return;
      setResults([]);
      setSearchError(err instanceof Error ? err.message : 'Movie lookup failed');
    } finally {
      if (gen === searchGenRef.current) {
        setSearching(false);
      }
    }
  }, []);

  // Load add options whenever the selected Radarr instance changes, and re-run active search
  useEffect(() => {
    if (selectedInstanceId === null) return;
    setOverrideTmdbId(null);
    setOverrideForm(null);
    setCardNotices({});
    void loadInstanceOptions(selectedInstanceId);
    if (lastQueryRef.current) {
      void runMovieSearch(selectedInstanceId, lastQueryRef.current);
    }
  }, [selectedInstanceId, loadInstanceOptions, runMovieSearch]);

  const handleSubmitSearch = (event: React.FormEvent) => {
    event.preventDefault();
    if (selectedInstanceId === null) return;
    const trimmed = queryInput.trim();
    if (!trimmed) return;
    void runMovieSearch(selectedInstanceId, trimmed);
  };

  const handleClearSearch = () => {
    setQueryInput('');
    setLastSubmittedQuery('');
    setResults([]);
    setSearchError(null);
    setOverrideTmdbId(null);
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
    draftDefaults && (!hasSavedDefaults || !defaultsEqual(draftDefaults, savedDefaults)),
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

  const handleOpenOverride = (movie: MovieLookupItem) => {
    if (overrideTmdbId === movie.tmdb_id) {
      setOverrideTmdbId(null);
      setOverrideForm(null);
      return;
    }
    const base: InstanceAddDefaults = draftDefaults ?? {
      root_folder_path: rootFolders[0]?.path ?? '',
      quality_profile_id: qualityProfiles[0]?.id ?? 0,
      minimum_availability: 'released',
      monitored: true,
      search_on_add: true,
    };
    setOverrideTmdbId(movie.tmdb_id);
    setOverrideForm({ ...base });
  };

  const submitAddMovie = async (movie: MovieLookupItem, config: InstanceAddDefaults) => {
    if (selectedInstanceId === null) return;
    if (!config.root_folder_path.trim() || config.quality_profile_id <= 0) {
      setCardNotices((prev) => ({
        ...prev,
        [movie.tmdb_id]: {
          tone: 'error',
          text: 'Select a root folder and quality profile before adding.',
        },
      }));
      return;
    }

    setBusyAdds((prev) => ({ ...prev, [movie.tmdb_id]: true }));
    setCardNotices((prev) => {
      const next = { ...prev };
      delete next[movie.tmdb_id];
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

      setResults((prev) =>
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
      if (overrideTmdbId === movie.tmdb_id) {
        setOverrideTmdbId(null);
        setOverrideForm(null);
      }
      setCardNotices((prev) => ({
        ...prev,
        [movie.tmdb_id]: {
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
        [movie.tmdb_id]: {
          tone: 'error',
          text: err instanceof Error ? err.message : 'Failed to add movie',
        },
      }));
    } finally {
      setBusyAdds((prev) => {
        const next = { ...prev };
        delete next[movie.tmdb_id];
        return next;
      });
    }
  };

  const handleLibrarySearchNow = async (movie: MovieLookupItem) => {
    if (selectedInstanceId === null || !movie.library_movie_id) return;
    setBusySearches((prev) => ({ ...prev, [movie.tmdb_id]: true }));
    setCardNotices((prev) => {
      const next = { ...prev };
      delete next[movie.tmdb_id];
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
        [movie.tmdb_id]: {
          tone: 'success',
          text: isUpgrade ? 'Upgrade search queued in Radarr' : 'Search queued in Radarr',
        },
      }));
      void onChanged();
    } catch (err) {
      setCardNotices((prev) => ({
        ...prev,
        [movie.tmdb_id]: {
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
        delete next[movie.tmdb_id];
        return next;
      });
    }
  };

  // Empty state when no Radarr instances exist
  if (radarrInstances.length === 0) {
    return (
      <div className="rounded-lg bg-[#111722] border border-[#1f293b] p-8 sm:p-10 text-center max-w-xl mx-auto">
        <Film className="w-9 h-9 text-orange-400 mx-auto mb-3" />
        <h2 className="text-base font-semibold text-slate-100 mb-1.5">
          No Radarr instance connected yet
        </h2>
        <p className="text-sm text-slate-400 mb-5">
          Movie search uses your Radarr instance directly to look up titles, check your library, and
          add new movies without any extra API keys.
        </p>
        <button
          type="button"
          onClick={onNavigateToAdd}
          className="inline-flex items-center gap-1.5 px-4 py-2 rounded-md bg-sky-500 text-slate-950 text-sm font-semibold hover:bg-sky-400 transition-colors whitespace-nowrap"
        >
          <Plus className="w-4 h-4" />
          Add Radarr Instance
        </button>
      </div>
    );
  }

  const radarrTheme = APP_THEME_BY_TYPE.radarr;

  return (
    <div className="space-y-6">
      {/* Top Search & Quick-Add Defaults Surface */}
      <section className="rounded-lg bg-[#111722] border border-[#1f293b] p-4 sm:p-5 space-y-4">
        {/* Media Scope Header (structured for future Sonarr/Lidarr/Chaptarr tabs) */}
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[#1f293b] pb-3">
          <div className="flex items-center gap-5">
            <div className="inline-flex items-center gap-2 text-sm font-semibold text-orange-400">
              <Film className="w-4 h-4 shrink-0" />
              <span>Movies</span>
            </div>
            <span className="text-xs text-slate-500">
              Radarr · TV, Music &amp; Books coming later
            </span>
          </div>

          {selectedInstance && (
            <div className="flex items-center gap-2 text-xs text-slate-400">
              <span className={`font-medium ${radarrTheme.accentText}`}>RADARR</span>
              <span>·</span>
              <span className="font-mono text-slate-300 truncate max-w-[220px]">
                {selectedInstance.name}
              </span>
            </div>
          )}
        </div>

        {/* Search Bar Row */}
        <form onSubmit={handleSubmitSearch} className="flex flex-col md:flex-row gap-3">
          <div className="md:w-56 shrink-0">
            <label htmlFor="search-radarr-instance" className="sr-only">
              Radarr Instance
            </label>
            <select
              id="search-radarr-instance"
              value={selectedInstanceId ?? ''}
              onChange={(e) => setSelectedInstanceId(Number(e.target.value))}
              className="w-full h-10 px-3 rounded-md bg-[#0b1019] border border-[#28354d] text-sm text-slate-100 focus:outline-none focus:border-orange-400/70"
            >
              {radarrInstances.map((inst) => (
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
              placeholder="Search movies by title, tmdb:603, or imdb:tt0133093..."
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
              <span>Loading root folders and quality profiles from Radarr…</span>
            </div>
          ) : optionsError && !draftDefaults ? (
            <p className="text-xs text-rose-400">{optionsError}</p>
          ) : draftDefaults ? (
            <div className="space-y-3">
              {optionsError && <p className="text-xs text-rose-400">{optionsError}</p>}

              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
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
                    {rootFolders.length === 0 && <option value="">No root folders found</option>}
                    {rootFolders.map((folder) => {
                      const free = formatBytes(folder.free_space_bytes);
                      return (
                        <option key={folder.id} value={folder.path}>
                          {free ? `${folder.path} (${free} free)` : folder.path}
                        </option>
                      );
                    })}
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
                              minimum_availability: e.target.value as RadarrMinimumAvailability,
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
      </section>

      {/* Search Error Banner */}
      {searchError && (
        <div className="rounded-lg bg-rose-500/10 border border-rose-500/30 px-4 py-3 text-sm text-rose-300 flex items-center justify-between gap-3">
          <span>{searchError}</span>
          {lastSubmittedQuery && selectedInstanceId !== null && (
            <button
              type="button"
              onClick={() => void runMovieSearch(selectedInstanceId, lastSubmittedQuery)}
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
            <span className="font-mono tabular-nums text-slate-200">{results.length}</span>{' '}
            {results.length === 1 ? 'result' : 'results'} for{' '}
            <span className="text-slate-200">&ldquo;{lastSubmittedQuery}&rdquo;</span>
          </span>
          {results.length > 0 && (
            <span className="font-mono tabular-nums text-slate-500">
              {results.filter((r) => r.in_library).length} in library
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
            Search for movies to add to Radarr
          </h2>
          <p className="text-xs text-slate-400 max-w-md mx-auto leading-relaxed">
            Enter a movie title, a TMDB ID (<span className="font-mono text-slate-300">tmdb:603</span>),
            or an IMDb ID (<span className="font-mono text-slate-300">imdb:tt0133093</span>).
            Movies already in your library will show their status with a quick search button.
          </p>
        </div>
      )}

      {/* Empty Search Result State */}
      {!searching && lastSubmittedQuery && !searchError && results.length === 0 && (
        <div className="rounded-lg bg-[#111722] border border-[#1f293b] p-8 text-center">
          <p className="text-sm font-medium text-slate-200 mb-1">
            No movies found matching &ldquo;{lastSubmittedQuery}&rdquo;
          </p>
          <p className="text-xs text-slate-400">
            Try a shorter title, release year, or direct{' '}
            <span className="font-mono text-slate-300">tmdb:</span> /{' '}
            <span className="font-mono text-slate-300">imdb:</span> identifier.
          </p>
        </div>
      )}

      {/* Results Grid */}
      {!searching && results.length > 0 && (
        <div className="grid grid-cols-1 xl:grid-cols-2 gap-4">
          {results.map((movie) => {
            const posterBroken = Boolean(brokenPosters[movie.tmdb_id]);
            const showPoster = Boolean(movie.poster_url) && !posterBroken;
            const isAdding = Boolean(busyAdds[movie.tmdb_id]);
            const isTriggeringSearch = Boolean(busySearches[movie.tmdb_id]);
            const notice = cardNotices[movie.tmdb_id];
            const isOverrideOpen = overrideTmdbId === movie.tmdb_id && !movie.in_library;

            const metaParts: string[] = [];
            if (movie.year) metaParts.push(String(movie.year));
            const runtimeStr = formatRuntime(movie.runtime_minutes);
            if (runtimeStr) metaParts.push(runtimeStr);
            if (movie.rating !== null) metaParts.push(`★ ${movie.rating.toFixed(1)}`);
            const statusStr = formatMovieStatus(movie.status);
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
                        onError={() =>
                          setBrokenPosters((prev) => ({ ...prev, [movie.tmdb_id]: true }))
                        }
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
                              onClick={() => void handleLibrarySearchNow(movie)}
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
                              onClick={() => void handleLibrarySearchNow(movie)}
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
                              onClick={() => handleOpenOverride(movie)}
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

                {/* Inline Per-Title Override Panel (hairline divider, no nested card box) */}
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
                              prev ? { ...prev, quality_profile_id: Number(e.target.value) } : prev,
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
                            setOverrideTmdbId(null);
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
                          <span>{overrideForm.search_on_add ? 'Add & Search' : 'Add Movie'}</span>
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
    </div>
  );
}
