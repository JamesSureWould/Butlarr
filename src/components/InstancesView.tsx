import { useEffect, useState, type FormEvent } from 'react';
import { Plug, Trash2, Pencil, Check, X, ArrowLeft } from 'lucide-react';
import { api } from '../api';
import { InfoTip } from './InfoTip';
import {
  APP_THEME_BY_TYPE,
  SEARCH_TARGET_OPTIONS_BY_APP,
  defaultSearchTargetForApp,
  formatSearchTargetLabel,
  type ApiVersion,
  type AppType,
  type Instance,
  type InstanceFormPayload,
  type SearchTarget,
  type SelectionStrategy,
  type SonarrSearchMode,
  type TestConnectionResponse,
  type WhisparrMode,
} from '../types';

interface InstancesViewProps {
  instances: Instance[];
  loading: boolean;
  onChanged: () => Promise<void>;
  initialEditingInstance: Instance | null;
  onClearInitialEdit: () => void;
  onBackToDashboard: () => void;
}

const DEFAULT_FORM: InstanceFormPayload = {
  name: '',
  app_type: 'radarr',
  base_url: '',
  api_key: '',
  api_version: 'v3',
  dry_run: false,
  sonarr_search_mode: 'episode',
  whisparr_mode: 'v3',
  search_target: 'movie',
  selection_strategy: 'random',
  interval_minutes: 30,
  missing_batch_size: 2,
  cutoff_batch_size: 2,
  cooldown_days: 7,
  max_queue_size: 10,
  hourly_search_cap: 20,
  monitored_only: true,
  skip_unreleased: true,
  smart_season_min_episodes: 3,
  smart_season_min_percent: 50,
};

function defaultVersionForApp(appType: AppType): ApiVersion {
  if (appType === 'lidarr' || appType === 'chaptarr' || appType === 'readarr') return 'v1';
  return 'v3';
}

function buildFormFromInstance(inst: Instance): InstanceFormPayload {
  return {
    name: inst.name,
    app_type: inst.app_type,
    base_url: inst.base_url,
    api_key: '',
    api_version: inst.api_version,
    dry_run: inst.dry_run,
    sonarr_search_mode: inst.sonarr_search_mode,
    whisparr_mode: inst.whisparr_mode,
    search_target: inst.search_target ?? defaultSearchTargetForApp(inst.app_type),
    selection_strategy: inst.selection_strategy,
    interval_minutes: inst.interval_minutes,
    missing_batch_size: inst.missing_batch_size,
    cutoff_batch_size: inst.cutoff_batch_size,
    cooldown_days: inst.cooldown_days,
    max_queue_size: inst.max_queue_size,
    hourly_search_cap: inst.hourly_search_cap,
    monitored_only: inst.monitored_only,
    skip_unreleased: inst.skip_unreleased,
    smart_season_min_episodes: inst.smart_season_min_episodes ?? 3,
    smart_season_min_percent: inst.smart_season_min_percent ?? 50,
  };
}

export function InstancesView({
  instances,
  loading,
  onChanged,
  initialEditingInstance,
  onClearInitialEdit,
  onBackToDashboard,
}: InstancesViewProps) {
  const [editing, setEditing] = useState<Instance | null>(null);
  const [openedFromDashboard, setOpenedFromDashboard] = useState(false);
  const [form, setForm] = useState<InstanceFormPayload>(DEFAULT_FORM);
  const [submitting, setSubmitting] = useState(false);
  const [testingForm, setTestingForm] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);
  const [formSuccess, setFormSuccess] = useState<string | null>(null);
  const [testResult, setTestResult] = useState<TestConnectionResponse | null>(null);

  const [rowTestResults, setRowTestResults] = useState<
    Record<number, { loading: boolean; result?: TestConnectionResponse }>
  >({});
  const [confirmDeleteId, setConfirmDeleteId] = useState<number | null>(null);
  const [deletingId, setDeletingId] = useState<number | null>(null);

  useEffect(() => {
    if (!initialEditingInstance) return;
    setEditing(initialEditingInstance);
    setOpenedFromDashboard(true);
    setForm(buildFormFromInstance(initialEditingInstance));
    setFormError(null);
    setFormSuccess(null);
    setTestResult(null);
    onClearInitialEdit();
    window.scrollTo({ top: 0, behavior: 'smooth' });
  }, [initialEditingInstance, onClearInitialEdit]);

  const targetOptions = SEARCH_TARGET_OPTIONS_BY_APP[form.app_type];
  const selectedTargetOption =
    targetOptions.find((opt) => opt.value === form.search_target) ?? targetOptions[0];

  const handleAppTypeChange = (nextType: AppType) => {
    const nextTarget = defaultSearchTargetForApp(nextType);
    setForm((prev) => ({
      ...prev,
      app_type: nextType,
      api_version:
        nextType === 'sonarr' && prev.api_version === 'v5'
          ? 'v5'
          : defaultVersionForApp(nextType),
      search_target: nextTarget,
      sonarr_search_mode:
        nextType === 'sonarr' && nextTarget === 'season' ? 'season' : 'episode',
    }));
  };

  const handleSearchTargetChange = (nextTarget: SearchTarget) => {
    setForm((prev) => ({
      ...prev,
      search_target: nextTarget,
      sonarr_search_mode:
        prev.app_type === 'sonarr' && (nextTarget === 'episode' || nextTarget === 'season')
          ? (nextTarget as SonarrSearchMode)
          : prev.sonarr_search_mode,
    }));
  };

  const startEdit = (inst: Instance) => {
    setEditing(inst);
    setOpenedFromDashboard(false);
    setForm(buildFormFromInstance(inst));
    setFormError(null);
    setFormSuccess(null);
    setTestResult(null);
    window.scrollTo({ top: 0, behavior: 'smooth' });
  };

  const resetForm = () => {
    setEditing(null);
    setOpenedFromDashboard(false);
    setForm(DEFAULT_FORM);
    setFormError(null);
    setFormSuccess(null);
    setTestResult(null);
  };

  const handleTestFormConnection = async () => {
    setTestingForm(true);
    setTestResult(null);
    setFormError(null);
    try {
      const res = await api.testUnsavedInstance({
        app_type: form.app_type,
        base_url: form.base_url,
        api_key: form.api_key,
        api_version: form.api_version,
        sonarr_search_mode: form.sonarr_search_mode,
        whisparr_mode: form.whisparr_mode,
        search_target: form.search_target,
        editing_id: editing?.id ?? null,
      });
      setTestResult(res);
    } catch (err) {
      setTestResult({
        ok: false,
        error: err instanceof Error ? err.message : 'Connection test failed',
      });
    } finally {
      setTestingForm(false);
    }
  };

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    setSubmitting(true);
    setFormError(null);
    setFormSuccess(null);

    try {
      if (editing) {
        await api.updateInstance(editing.id, form);
        setFormSuccess(`Saved changes to "${form.name}".`);
        setEditing(null);
        setForm(DEFAULT_FORM);
      } else {
        await api.createInstance(form);
        setFormSuccess(`Added "${form.name}" in paused state.`);
        setForm(DEFAULT_FORM);
      }
      setTestResult(null);
      await onChanged();
    } catch (err) {
      setFormError(err instanceof Error ? err.message : 'Failed to save instance');
    } finally {
      setSubmitting(false);
    }
  };

  const handleTestSaved = async (inst: Instance) => {
    setRowTestResults((prev) => ({ ...prev, [inst.id]: { loading: true } }));
    try {
      const res = await api.testSavedInstance(inst.id);
      setRowTestResults((prev) => ({
        ...prev,
        [inst.id]: { loading: false, result: res },
      }));
      if (res.ok) {
        await onChanged();
      }
    } catch (err) {
      setRowTestResults((prev) => ({
        ...prev,
        [inst.id]: {
          loading: false,
          result: {
            ok: false,
            error: err instanceof Error ? err.message : 'Connection failed',
          },
        },
      }));
    }
  };

  const handleDelete = async (id: number) => {
    setDeletingId(id);
    try {
      await api.deleteInstance(id);
      if (editing?.id === id) {
        resetForm();
      }
      setConfirmDeleteId(null);
      await onChanged();
    } catch (err) {
      setFormError(err instanceof Error ? err.message : 'Failed to delete instance');
    } finally {
      setDeletingId(null);
    }
  };

  return (
    <div className="space-y-6">
      {/* Add / Edit Instance Form */}
      <section className="rounded-lg bg-[#111722] border border-[#1f293b] p-5">
        <div className="flex items-start sm:items-center justify-between gap-4 mb-5 flex-wrap">
          <div>
            <h2 className="text-base font-semibold text-slate-100">
              {editing ? `Edit Instance — ${editing.name}` : 'Add New *arr Instance'}
            </h2>
            <p className="text-xs text-slate-400 mt-0.5">
              {editing
                ? 'Adjust connection details, search targets, batch limits, or cooldowns. Hover any ? icon for a quick definition.'
                : 'Newly added instances always start paused so you can test and dry-run safely before enabling scheduled hunts.'}
            </p>
          </div>
          <div className="flex items-center gap-2">
            {openedFromDashboard && (
              <button
                type="button"
                onClick={onBackToDashboard}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-md bg-[#172030] border border-[#2b3952] text-xs font-medium text-slate-200 hover:bg-[#1e2a3f] whitespace-nowrap shrink-0"
              >
                <ArrowLeft className="w-3.5 h-3.5" />
                Back to Dashboard
              </button>
            )}
            {editing && (
              <button
                type="button"
                onClick={resetForm}
                className="px-3 py-1.5 rounded-md bg-[#172030] border border-[#2b3952] text-xs font-medium text-slate-300 hover:text-white whitespace-nowrap shrink-0"
              >
                Cancel Edit
              </button>
            )}
          </div>
        </div>

        {formError && (
          <div className="mb-4 rounded-md border border-rose-500/30 bg-rose-500/10 px-3.5 py-2.5 text-sm text-rose-200">
            {formError}
          </div>
        )}
        {formSuccess && (
          <div className="mb-4 rounded-md border border-emerald-500/30 bg-emerald-500/10 px-3.5 py-2.5 text-sm text-emerald-200 flex items-center justify-between gap-4">
            <span>{formSuccess}</span>
            {openedFromDashboard && (
              <button
                type="button"
                onClick={onBackToDashboard}
                className="text-xs font-medium text-emerald-100 underline hover:text-white whitespace-nowrap shrink-0"
              >
                Return to Dashboard
              </button>
            )}
          </div>
        )}

        <form onSubmit={(e) => void handleSubmit(e)} className="space-y-5">
          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
            <label className="block space-y-1.5">
              <span className="inline-flex items-center gap-1 text-xs font-medium text-slate-300">
                Instance name
                <InfoTip
                  label="Instance name"
                  text="A friendly label to identify this server in Butlarr (for example: Radarr 4K, Sonarr Anime, or Lidarr FLAC)."
                />
              </span>
              <input
                type="text"
                required
                placeholder="e.g. Radarr 4K"
                value={form.name}
                onChange={(e) => setForm((p) => ({ ...p, name: e.target.value }))}
                className="w-full rounded-md bg-[#0b1019] border border-[#28354d] px-3 py-2 text-sm text-slate-100 placeholder:text-slate-500 focus:outline-none focus:border-sky-400"
              />
            </label>

            <label className="block space-y-1.5">
              <span className="inline-flex items-center gap-1 text-xs font-medium text-slate-300">
                App type
                <InfoTip
                  label="App type"
                  text="Select which *arr application this instance runs. This configures the REST API endpoints and available search targets."
                />
              </span>
              <select
                value={form.app_type}
                onChange={(e) => handleAppTypeChange(e.target.value as AppType)}
                className="w-full rounded-md bg-[#0b1019] border border-[#28354d] px-3 py-2 text-sm text-slate-100 focus:outline-none focus:border-sky-400"
              >
                <option value="radarr">Radarr (/api/v3 · Movies)</option>
                <option value="sonarr">Sonarr (/api/v3 or /api/v5)</option>
                <option value="lidarr">Lidarr (/api/v1 · Music)</option>
                <option value="chaptarr">Chaptarr (/api/v1 · Ebooks &amp; Audiobooks)</option>
                <option value="whisparr">Whisparr (/api/v3 · Movies &amp; Scenes)</option>
                {form.app_type === 'readarr' && (
                  <option value="readarr">Readarr (Legacy /api/v1)</option>
                )}
              </select>
            </label>

            <label className="block space-y-1.5">
              <span className="inline-flex items-center gap-1 text-xs font-medium text-slate-300">
                API version
                <InfoTip
                  label="API version"
                  text="API path prefix used by this app. Lidarr and Chaptarr use v1; Radarr and Whisparr use v3; Sonarr supports v3 (Sonarr v4) and v5."
                />
              </span>
              <select
                value={form.api_version}
                onChange={(e) =>
                  setForm((p) => ({ ...p, api_version: e.target.value as ApiVersion }))
                }
                disabled={form.app_type !== 'sonarr'}
                className="w-full rounded-md bg-[#0b1019] border border-[#28354d] px-3 py-2 text-sm font-mono text-slate-100 focus:outline-none focus:border-sky-400 disabled:opacity-60"
              >
                {form.app_type === 'lidarr' ||
                form.app_type === 'chaptarr' ||
                form.app_type === 'readarr' ? (
                  <option value="v1">v1</option>
                ) : form.app_type === 'sonarr' ? (
                  <>
                    <option value="v3">v3 (Sonarr v4)</option>
                    <option value="v5">v5 (Sonarr v5)</option>
                  </>
                ) : (
                  <option value="v3">v3</option>
                )}
              </select>
            </label>

            <label className="block space-y-1.5">
              <span className="inline-flex items-center gap-1 text-xs font-medium text-slate-300">
                Base URL
                <InfoTip
                  label="Base URL"
                  text="The full internal URL Butlarr should use to reach this *arr server, including port and any URL base (e.g. http://192.168.1.10:7878)."
                />
              </span>
              <input
                type="url"
                required
                placeholder="http://radarr:7878"
                value={form.base_url}
                onChange={(e) => setForm((p) => ({ ...p, base_url: e.target.value }))}
                className="w-full rounded-md bg-[#0b1019] border border-[#28354d] px-3 py-2 text-sm font-mono text-slate-100 placeholder:text-slate-500 focus:outline-none focus:border-sky-400"
              />
            </label>

            <label className="block space-y-1.5">
              <span className="inline-flex items-center gap-1 text-xs font-medium text-slate-300">
                API key
                <InfoTip
                  label="API key"
                  text="Found inside your *arr app under Settings → General → Security. Stored in SQLite and automatically masked in all logs and UI responses."
                />
                {editing && (
                  <span className="text-slate-500 font-mono ml-1">
                    (blank keeps {editing.masked_api_key})
                  </span>
                )}
              </span>
              <input
                type="password"
                required={!editing}
                autoComplete="off"
                placeholder={editing ? 'Leave blank to keep stored key' : 'Paste X-Api-Key'}
                value={form.api_key}
                onChange={(e) => setForm((p) => ({ ...p, api_key: e.target.value }))}
                className="w-full rounded-md bg-[#0b1019] border border-[#28354d] px-3 py-2 text-sm font-mono text-slate-100 placeholder:text-slate-500 focus:outline-none focus:border-sky-400"
              />
            </label>

            <label className="block space-y-1.5">
              <span className="inline-flex items-center gap-1 text-xs font-medium text-slate-300">
                Selection strategy
                <InfoTip
                  label="Selection strategy"
                  text="Controls which eligible items are picked first for each batch: Random spreads searches across your backlog, Newest first prioritizes recent releases, and Oldest first works through your oldest missing items."
                />
              </span>
              <select
                value={form.selection_strategy}
                onChange={(e) =>
                  setForm((p) => ({
                    ...p,
                    selection_strategy: e.target.value as SelectionStrategy,
                  }))
                }
                className="w-full rounded-md bg-[#0b1019] border border-[#28354d] px-3 py-2 text-sm text-slate-100 focus:outline-none focus:border-sky-400"
              >
                <option value="random">Random</option>
                <option value="newest_first">Newest first</option>
                <option value="oldest_first">Oldest first</option>
              </select>
            </label>

            <label className="block space-y-1.5">
              <span className="inline-flex items-center gap-1 text-xs font-medium text-slate-300">
                What to search for
                <InfoTip
                  label="What to search for"
                  text={selectedTargetOption.hint}
                />
              </span>
              <select
                value={form.search_target}
                onChange={(e) => handleSearchTargetChange(e.target.value as SearchTarget)}
                disabled={
                  targetOptions.length <= 1 ||
                  (form.app_type === 'whisparr' && form.whisparr_mode === 'v2')
                }
                className="w-full rounded-md bg-[#0b1019] border border-[#28354d] px-3 py-2 text-sm text-slate-100 focus:outline-none focus:border-sky-400 disabled:opacity-60"
              >
                {targetOptions.map((opt) => (
                  <option key={opt.value} value={opt.value}>
                    {opt.label}
                  </option>
                ))}
              </select>
            </label>

            {form.app_type === 'whisparr' && (
              <label className="block space-y-1.5">
                <span className="inline-flex items-center gap-1 text-xs font-medium text-slate-300">
                  Whisparr API mode
                  <InfoTip
                    label="Whisparr API mode"
                    text="Whisparr v3 uses the Radarr-style /movie API and supports filtering Movies vs Scenes. Legacy Whisparr v2 uses the Sonarr-style /episode API."
                  />
                </span>
                <select
                  value={form.whisparr_mode}
                  onChange={(e) =>
                    setForm((p) => ({
                      ...p,
                      whisparr_mode: e.target.value as WhisparrMode,
                    }))
                  }
                  className="w-full rounded-md bg-[#0b1019] border border-[#28354d] px-3 py-2 text-sm text-slate-100 focus:outline-none focus:border-sky-400"
                >
                  <option value="v3">v3 (Radarr-based · Movies &amp; Scenes)</option>
                  <option value="v2">v2 (Legacy Sonarr-based · Episodes)</option>
                </select>
              </label>
            )}

            <label className="block space-y-1.5">
              <span className="inline-flex items-center gap-1 text-xs font-medium text-slate-300">
                Interval (minutes)
                <InfoTip
                  label="Interval"
                  text="How often the background scheduler wakes up to run a hunt cycle for this instance when enabled (e.g. 30 means once every 30 minutes)."
                />
              </span>
              <input
                type="number"
                min={1}
                max={10080}
                value={form.interval_minutes}
                onChange={(e) =>
                  setForm((p) => ({ ...p, interval_minutes: Number(e.target.value) || 1 }))
                }
                className="w-full rounded-md bg-[#0b1019] border border-[#28354d] px-3 py-2 text-sm font-mono tabular-nums text-slate-100 focus:outline-none focus:border-sky-400"
              />
            </label>

            <label className="block space-y-1.5">
              <span className="inline-flex items-center gap-1 text-xs font-medium text-slate-300">
                Missing batch size
                <InfoTip
                  label="Missing batch size"
                  text="Maximum number of completely missing items to search during each cycle. Set to 0 to disable missing searches for this instance."
                />
              </span>
              <input
                type="number"
                min={0}
                max={100}
                value={form.missing_batch_size}
                onChange={(e) =>
                  setForm((p) => ({
                    ...p,
                    missing_batch_size: Math.max(0, Number(e.target.value) || 0),
                  }))
                }
                className="w-full rounded-md bg-[#0b1019] border border-[#28354d] px-3 py-2 text-sm font-mono tabular-nums text-slate-100 focus:outline-none focus:border-sky-400"
              />
            </label>

            <label className="block space-y-1.5">
              <span className="inline-flex items-center gap-1 text-xs font-medium text-slate-300">
                Upgrade batch size
                <InfoTip
                  label="Upgrade batch size"
                  text="Maximum number of already-downloaded items below your quality profile cutoff to search for upgrades each cycle. Set to 0 to skip upgrade searches."
                />
              </span>
              <input
                type="number"
                min={0}
                max={100}
                value={form.cutoff_batch_size}
                onChange={(e) =>
                  setForm((p) => ({
                    ...p,
                    cutoff_batch_size: Math.max(0, Number(e.target.value) || 0),
                  }))
                }
                className="w-full rounded-md bg-[#0b1019] border border-[#28354d] px-3 py-2 text-sm font-mono tabular-nums text-slate-100 focus:outline-none focus:border-sky-400"
              />
            </label>

            <label className="block space-y-1.5">
              <span className="inline-flex items-center gap-1 text-xs font-medium text-slate-300">
                Cooldown window (days)
                <InfoTip
                  label="Cooldown window"
                  text="After an item is searched, Butlarr waits this many days before searching it again so you don't hammer indexers for unavailable releases. Set to 0 to disable cooldowns."
                />
              </span>
              <input
                type="number"
                min={0}
                max={365}
                value={form.cooldown_days}
                onChange={(e) =>
                  setForm((p) => ({
                    ...p,
                    cooldown_days: Math.max(0, Number(e.target.value) || 0),
                  }))
                }
                className="w-full rounded-md bg-[#0b1019] border border-[#28354d] px-3 py-2 text-sm font-mono tabular-nums text-slate-100 focus:outline-none focus:border-sky-400"
              />
            </label>

            <label className="block space-y-1.5">
              <span className="inline-flex items-center gap-1 text-xs font-medium text-slate-300">
                Max queue size gate
                <InfoTip
                  label="Max queue size gate"
                  text="Backpressure safety check: if this *arr instance's active download queue reaches or exceeds this number, Butlarr skips the cycle until downloads finish. Set to 0 to bypass."
                />
              </span>
              <input
                type="number"
                min={0}
                max={1000}
                value={form.max_queue_size}
                onChange={(e) =>
                  setForm((p) => ({
                    ...p,
                    max_queue_size: Math.max(0, Number(e.target.value) || 0),
                  }))
                }
                className="w-full rounded-md bg-[#0b1019] border border-[#28354d] px-3 py-2 text-sm font-mono tabular-nums text-slate-100 focus:outline-none focus:border-sky-400"
              />
            </label>

            <label className="block space-y-1.5">
              <span className="inline-flex items-center gap-1 text-xs font-medium text-slate-300">
                Hourly search cap
                <InfoTip
                  label="Hourly search cap"
                  text="Hard limit on how many live search commands Butlarr can send to this specific instance within a rolling 60-minute window. Set to 0 for no per-instance cap."
                />
              </span>
              <input
                type="number"
                min={0}
                max={1000}
                value={form.hourly_search_cap}
                onChange={(e) =>
                  setForm((p) => ({
                    ...p,
                    hourly_search_cap: Math.max(0, Number(e.target.value) || 0),
                  }))
                }
                className="w-full rounded-md bg-[#0b1019] border border-[#28354d] px-3 py-2 text-sm font-mono tabular-nums text-slate-100 focus:outline-none focus:border-sky-400"
              />
            </label>
          </div>

          {form.app_type === 'sonarr' && form.search_target === 'smart_backfill' && (
            <div className="pt-4 border-t border-[#1f293b] space-y-3">
              <div className="flex flex-wrap items-baseline justify-between gap-2">
                <h3 className="text-xs font-semibold text-sky-300">
                  Smart Backfill Season Escalation
                </h3>
                <span className="text-xs text-slate-400">
                  Applies to both Missing and Upgrade passes · Always starts at the earliest incomplete season (S01 → S02…)
                </span>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
                <label className="block space-y-1.5">
                  <span className="inline-flex items-center gap-1 text-xs font-medium text-slate-300">
                    Min episodes for SeasonSearch
                    <InfoTip
                      label="Minimum episodes for SeasonSearch"
                      text="Escalate to a full SeasonSearch when the earliest incomplete season has at least this many missing or upgrade-eligible episodes. Set to 0 to disable the episode-count check."
                    />
                  </span>
                  <input
                    type="number"
                    min={0}
                    max={50}
                    value={form.smart_season_min_episodes}
                    onChange={(e) =>
                      setForm((p) => ({
                        ...p,
                        smart_season_min_episodes: Math.max(
                          0,
                          Math.min(50, Number(e.target.value) || 0),
                        ),
                      }))
                    }
                    className="w-full rounded-md bg-[#0b1019] border border-[#28354d] px-3 py-2 text-sm font-mono tabular-nums text-slate-100 focus:outline-none focus:border-sky-400"
                  />
                </label>

                <label className="block space-y-1.5">
                  <span className="inline-flex items-center gap-1 text-xs font-medium text-slate-300">
                    Min season % for SeasonSearch
                    <InfoTip
                      label="Minimum season percentage for SeasonSearch"
                      text="Escalate to a full SeasonSearch when at least this percentage of aired monitored episodes in the season are missing or upgrade-eligible. Set to 0 to disable the percentage check."
                    />
                  </span>
                  <input
                    type="number"
                    min={0}
                    max={100}
                    value={form.smart_season_min_percent}
                    onChange={(e) =>
                      setForm((p) => ({
                        ...p,
                        smart_season_min_percent: Math.max(
                          0,
                          Math.min(100, Number(e.target.value) || 0),
                        ),
                      }))
                    }
                    className="w-full rounded-md bg-[#0b1019] border border-[#28354d] px-3 py-2 text-sm font-mono tabular-nums text-slate-100 focus:outline-none focus:border-sky-400"
                  />
                </label>

                <div className="flex items-end pb-2 text-xs text-slate-400 leading-relaxed">
                  {form.smart_season_min_episodes > 0 && form.smart_season_min_percent > 0 ? (
                    <span>
                      Escalates to <span className="font-mono text-slate-200">SeasonSearch</span> at{' '}
                      <span className="font-mono tabular-nums text-sky-300">
                        ≥{form.smart_season_min_episodes} eps
                      </span>{' '}
                      or{' '}
                      <span className="font-mono tabular-nums text-sky-300">
                        ≥{form.smart_season_min_percent}%
                      </span>{' '}
                      of season; otherwise runs <span className="font-mono text-slate-200">EpisodeSearch</span>.
                    </span>
                  ) : form.smart_season_min_episodes > 0 ? (
                    <span>
                      Escalates to <span className="font-mono text-slate-200">SeasonSearch</span> at{' '}
                      <span className="font-mono tabular-nums text-sky-300">
                        ≥{form.smart_season_min_episodes} eps
                      </span>
                      ; percentage check disabled.
                    </span>
                  ) : form.smart_season_min_percent > 0 ? (
                    <span>
                      Escalates to <span className="font-mono text-slate-200">SeasonSearch</span> at{' '}
                      <span className="font-mono tabular-nums text-sky-300">
                        ≥{form.smart_season_min_percent}%
                      </span>{' '}
                      of season; episode count check disabled.
                    </span>
                  ) : (
                    <span>
                      SeasonSearch escalation off — pivots to earliest incomplete season and searches episodes in order.
                    </span>
                  )}
                </div>
              </div>
            </div>
          )}

          <div className="flex items-center flex-wrap gap-6 pt-1">
            <label className="inline-flex items-center gap-2 text-sm text-slate-300 cursor-pointer">
              <input
                type="checkbox"
                checked={form.monitored_only}
                onChange={(e) =>
                  setForm((p) => ({ ...p, monitored_only: e.target.checked }))
                }
                className="rounded border-slate-600 bg-[#0b1019] text-sky-500 focus:ring-sky-500"
              />
              <span>Monitored items only</span>
              <InfoTip
                label="Monitored items only"
                text="When checked, Butlarr ignores unmonitored movies, episodes, albums, or books even if they appear in wanted lists."
              />
            </label>

            <label className="inline-flex items-center gap-2 text-sm text-slate-300 cursor-pointer">
              <input
                type="checkbox"
                checked={form.skip_unreleased}
                onChange={(e) =>
                  setForm((p) => ({ ...p, skip_unreleased: e.target.checked }))
                }
                className="rounded border-slate-600 bg-[#0b1019] text-sky-500 focus:ring-sky-500"
              />
              <span>Skip unreleased movies/scenes</span>
              <InfoTip
                label="Skip unreleased movies/scenes"
                text="Skips items that are not yet marked as available or have a future air/release date so searches aren't wasted before release."
              />
            </label>

            <label className="inline-flex items-center gap-2 text-sm text-slate-300 cursor-pointer">
              <input
                type="checkbox"
                checked={form.dry_run}
                onChange={(e) => setForm((p) => ({ ...p, dry_run: e.target.checked }))}
                className="rounded border-slate-600 bg-[#0b1019] text-sky-500 focus:ring-sky-500"
              />
              <span>Per-instance Dry-Run mode</span>
              <InfoTip
                label="Per-instance Dry-Run mode"
                text="Simulates every cycle for this instance: checks the queue, selects candidates, and writes logs without posting any search commands to your *arr server."
              />
            </label>
          </div>

          <div className="flex items-center flex-wrap gap-3 pt-1">
            <button
              type="submit"
              disabled={submitting}
              className="px-4 py-2 rounded-md bg-sky-500 text-slate-950 text-sm font-semibold hover:bg-sky-400 transition-colors whitespace-nowrap shrink-0 disabled:opacity-50"
            >
              {submitting
                ? 'Saving...'
                : editing
                  ? 'Save Changes'
                  : 'Add Instance (Starts Paused)'}
            </button>

            <button
              type="button"
              disabled={testingForm}
              onClick={() => void handleTestFormConnection()}
              className="inline-flex items-center gap-1.5 px-4 py-2 rounded-md bg-[#172030] border border-[#2b3952] text-sm font-medium text-slate-200 hover:bg-[#1e2a3f] transition-colors whitespace-nowrap shrink-0 disabled:opacity-50"
            >
              <Plug className="w-4 h-4" />
              {testingForm ? 'Testing...' : 'Test Connection'}
            </button>
          </div>

          {testResult && (
            <div
              className={`rounded-md px-3.5 py-2.5 text-sm border ${
                testResult.ok
                  ? 'bg-emerald-500/10 border-emerald-500/30 text-emerald-200'
                  : 'bg-rose-500/10 border-rose-500/30 text-rose-200'
              }`}
            >
              <strong className="font-semibold">
                {testResult.ok ? 'Connected: ' : 'Connection failed: '}
              </strong>
              {testResult.ok ? testResult.message : testResult.error}
            </div>
          )}
        </form>
      </section>

      {/* Configured Instances Table */}
      <section className="rounded-lg bg-[#111722] border border-[#1f293b] overflow-hidden">
        <div className="px-5 py-3.5 border-b border-[#1f293b] flex items-center justify-between">
          <h2 className="text-sm font-semibold text-slate-100">
            Configured Instances ({instances.length})
          </h2>
          {loading && <span className="text-xs text-slate-400">Syncing...</span>}
        </div>

        {instances.length === 0 ? (
          <div className="px-6 py-10 text-center text-sm text-slate-400">
            No instances configured yet. Use the form above to connect your first *arr server.
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse text-sm">
              <thead>
                <tr className="border-b border-[#1f293b] bg-[#0e1420] text-xs font-medium text-slate-400">
                  <th className="py-3 px-4">Instance</th>
                  <th className="py-3 px-4">Target URL</th>
                  <th className="py-3 px-4">API Key</th>
                  <th className="py-3 px-4">Schedule &amp; Limits</th>
                  <th className="py-3 px-4">State</th>
                  <th className="py-3 px-4 text-right">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#1f293b]">
                {instances.map((inst) => {
                  const rowTest = rowTestResults[inst.id];
                  const isConfirmingDelete = confirmDeleteId === inst.id;
                  const theme = APP_THEME_BY_TYPE[inst.app_type];
                  const targetLabel = formatSearchTargetLabel(
                    inst.app_type,
                    inst.search_target ?? defaultSearchTargetForApp(inst.app_type),
                  );

                  return (
                    <tr
                      key={inst.id}
                      className="hover:bg-[#151d2b]/70 transition-colors align-top"
                    >
                      <td className="py-3.5 px-4">
                        <div className={`font-semibold ${theme.accentText}`}>{inst.name}</div>
                        <div className="mt-0.5 text-xs font-mono text-slate-400">
                          <span className={theme.accentText}>{inst.app_type.toUpperCase()}</span>
                          {' · '}
                          {inst.api_version}
                          {inst.detected_version ? ` · v${inst.detected_version}` : ''}
                          {' · '}
                          <span className="text-slate-300">{targetLabel}</span>
                        </div>
                      </td>

                      <td className="py-3.5 px-4 font-mono text-xs text-slate-300">
                        {inst.base_url}
                      </td>

                      <td className="py-3.5 px-4 font-mono text-xs text-slate-400">
                        {inst.masked_api_key}
                      </td>

                      <td className="py-3.5 px-4 font-mono tabular-nums text-xs text-slate-300">
                        <div>
                          Every {inst.interval_minutes}m · {inst.selection_strategy}
                        </div>
                        <div className="text-slate-400 mt-0.5">
                          Batch {inst.missing_batch_size}m/{inst.cutoff_batch_size}u · Queue &lt;{' '}
                          {inst.max_queue_size} · Cap {inst.hourly_search_cap}/h
                        </div>
                      </td>

                      <td className="py-3.5 px-4 text-xs">
                        <div
                          className={
                            inst.enabled ? 'text-emerald-400 font-medium' : 'text-slate-400'
                          }
                        >
                          {inst.enabled ? 'Enabled' : 'Paused'}
                        </div>
                        {inst.dry_run && (
                          <div className="text-amber-400 mt-0.5">Dry-run</div>
                        )}
                      </td>

                      <td className="py-3.5 px-4">
                        <div className="flex items-center justify-end gap-2">
                          <button
                            type="button"
                            disabled={rowTest?.loading}
                            onClick={() => void handleTestSaved(inst)}
                            className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-md bg-[#172030] border border-[#2b3952] text-xs font-medium text-slate-200 hover:bg-[#1e2a3f] whitespace-nowrap shrink-0 disabled:opacity-50"
                          >
                            <Plug className="w-3.5 h-3.5" />
                            {rowTest?.loading ? 'Testing...' : 'Test'}
                          </button>

                          <button
                            type="button"
                            onClick={() => startEdit(inst)}
                            className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-md bg-[#172030] border border-[#2b3952] text-xs font-medium text-slate-200 hover:bg-[#1e2a3f] whitespace-nowrap shrink-0"
                          >
                            <Pencil className="w-3.5 h-3.5" />
                            Edit
                          </button>

                          {isConfirmingDelete ? (
                            <div className="inline-flex items-center gap-1">
                              <button
                                type="button"
                                disabled={deletingId === inst.id}
                                onClick={() => void handleDelete(inst.id)}
                                className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-md bg-rose-500/20 border border-rose-500/40 text-xs font-medium text-rose-200 hover:bg-rose-500/30 whitespace-nowrap shrink-0"
                              >
                                <Check className="w-3.5 h-3.5" />
                                Confirm
                              </button>
                              <button
                                type="button"
                                onClick={() => setConfirmDeleteId(null)}
                                className="inline-flex items-center p-1.5 rounded-md bg-[#172030] border border-[#2b3952] text-slate-400 hover:text-white"
                                aria-label="Cancel delete"
                              >
                                <X className="w-3.5 h-3.5" />
                              </button>
                            </div>
                          ) : (
                            <button
                              type="button"
                              onClick={() => setConfirmDeleteId(inst.id)}
                              className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-md bg-rose-500/10 border border-rose-500/30 text-xs font-medium text-rose-300 hover:bg-rose-500/20 whitespace-nowrap shrink-0"
                            >
                              <Trash2 className="w-3.5 h-3.5" />
                              Delete
                            </button>
                          )}
                        </div>

                        {rowTest?.result && (
                          <div
                            className={`mt-2 text-right text-xs ${
                              rowTest.result.ok ? 'text-emerald-400' : 'text-rose-400'
                            }`}
                          >
                            {rowTest.result.ok
                              ? rowTest.result.message
                              : rowTest.result.error}
                          </div>
                        )}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </section>
    </div>
  );
}
