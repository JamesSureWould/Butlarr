import { useEffect, useRef, useState, type FormEvent } from 'react';
import {
  Play,
  Pause,
  FlaskConical,
  RefreshCw,
  Plus,
  AlertTriangle,
  Pencil,
  Clock,
} from 'lucide-react';
import { api } from '../api';
import { InfoTip } from './InfoTip';
import {
  defaultSearchTargetForApp,
  formatSearchTargetLabel,
  type DashboardData,
  type Instance,
} from '../types';

interface DashboardViewProps {
  data: DashboardData | null;
  loading: boolean;
  error: string | null;
  onRefresh: () => Promise<void>;
  onUpdateData: (updater: (prev: DashboardData | null) => DashboardData | null) => void;
  onNavigateToAdd: () => void;
  onEditInstance: (inst: Instance) => void;
}

function formatTimestamp(iso: string | null): string {
  if (!iso) return '—';
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return iso;
  return date.toLocaleString(undefined, {
    month: 'short',
    day: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
  });
}

function formatTimeOnly(iso: string | null): string {
  if (!iso) return '';
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return '';
  return date.toLocaleTimeString(undefined, {
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
  });
}

function formatCountdown(
  nextRunAt: string | null,
  nowMs: number,
  isRunning: boolean,
): { text: string; isDue: boolean } {
  if (isRunning) {
    return { text: 'Running now...', isDue: false };
  }
  if (!nextRunAt) {
    return { text: 'Scheduling...', isDue: false };
  }
  const targetMs = Date.parse(nextRunAt);
  if (Number.isNaN(targetMs)) {
    return { text: '—', isDue: false };
  }
  const diffSec = Math.ceil((targetMs - nowMs) / 1000);
  if (diffSec <= 0) {
    return { text: 'Due now...', isDue: true };
  }
  const days = Math.floor(diffSec / 86400);
  const hours = Math.floor((diffSec % 86400) / 3600);
  const minutes = Math.floor((diffSec % 3600) / 60);
  const seconds = diffSec % 60;

  const pad2 = (n: number) => String(n).padStart(2, '0');
  if (days > 0) {
    return { text: `${days}d ${pad2(hours)}h ${pad2(minutes)}m`, isDue: false };
  }
  if (hours > 0) {
    return { text: `${hours}h ${pad2(minutes)}m ${pad2(seconds)}s`, isDue: false };
  }
  if (minutes > 0) {
    return { text: `${minutes}m ${pad2(seconds)}s`, isDue: false };
  }
  return { text: `${seconds}s`, isDue: false };
}

function formatStatusLabel(status: string | null): { text: string; className: string } {
  switch (status) {
    case 'ok':
      return { text: 'Completed', className: 'text-emerald-400' };
    case 'dry_run':
      return { text: 'Dry run', className: 'text-amber-400' };
    case 'skipped_queue':
      return { text: 'Queue gate paused', className: 'text-amber-400' };
    case 'skipped_cap':
      return { text: 'Hourly cap reached', className: 'text-amber-400' };
    case 'partial':
      return { text: 'Partial warning', className: 'text-amber-400' };
    case 'error':
      return { text: 'Failed', className: 'text-rose-400' };
    default:
      return { text: 'Idle', className: 'text-slate-400' };
  }
}

export function DashboardView({
  data,
  loading,
  error,
  onRefresh,
  onUpdateData,
  onNavigateToAdd,
  onEditInstance,
}: DashboardViewProps) {
  const [busyIds, setBusyIds] = useState<Record<number, string>>({});
  const [cardNotice, setCardNotice] = useState<Record<number, { ok: boolean; text: string }>>({});
  const [savingSettings, setSavingSettings] = useState(false);
  const [settingsNotice, setSettingsNotice] = useState<string | null>(null);
  const [hourlyCapDraft, setHourlyCapDraft] = useState<string | null>(null);
  const [timeoutDraft, setTimeoutDraft] = useState<string | null>(null);
  const [nowMs, setNowMs] = useState(() => Date.now());
  const lastDueRefreshRef = useRef(0);

  const settings = data?.settings;
  const instances = data?.instances ?? [];
  const hasEnabledInstance = instances.some((inst) => inst.enabled);

  // Live 1-second tick for countdown timers
  useEffect(() => {
    if (!hasEnabledInstance) return;
    setNowMs(Date.now());
    const timer = window.setInterval(() => {
      setNowMs(Date.now());
    }, 1000);
    return () => window.clearInterval(timer);
  }, [hasEnabledInstance]);

  // Refresh dashboard promptly when a scheduled timer crosses zero
  useEffect(() => {
    if (!hasEnabledInstance) return;
    const anyDue = instances.some((inst) => {
      if (!inst.enabled || inst.is_running || !inst.next_run_at) return false;
      const target = Date.parse(inst.next_run_at);
      return !Number.isNaN(target) && target <= nowMs - 1500;
    });
    if (anyDue && nowMs - lastDueRefreshRef.current > 6000) {
      lastDueRefreshRef.current = nowMs;
      void onRefresh();
    }
  }, [hasEnabledInstance, instances, nowMs, onRefresh]);

  const effectiveHourlyCap =
    hourlyCapDraft ?? String(settings?.global_hourly_cap ?? 60);
  const effectiveTimeout =
    timeoutDraft ?? String(settings?.request_timeout_seconds ?? 30);

  const replaceInstance = (updated: Instance, globalSearches?: number) => {
    onUpdateData((prev) => {
      if (!prev) return prev;
      const nextInstances = prev.instances.map((item) =>
        item.id === updated.id ? updated : item,
      );
      return {
        ...prev,
        instances: nextInstances,
        enabled_count: nextInstances.filter((i) => i.enabled).length,
        total_count: nextInstances.length,
        global_searches_last_hour:
          globalSearches !== undefined ? globalSearches : prev.global_searches_last_hour,
      };
    });
  };

  const handleToggleGlobalDryRun = async () => {
    if (!settings) return;
    setSavingSettings(true);
    setSettingsNotice(null);
    try {
      const updated = await api.updateSettings({
        global_dry_run: !settings.global_dry_run,
      });
      onUpdateData((prev) => (prev ? { ...prev, settings: updated } : prev));
    } catch (err) {
      setSettingsNotice(err instanceof Error ? err.message : 'Failed to update settings');
    } finally {
      setSavingSettings(false);
    }
  };

  const handleSaveGlobalCaps = async (e: FormEvent) => {
    e.preventDefault();
    setSavingSettings(true);
    setSettingsNotice(null);
    try {
      const updated = await api.updateSettings({
        global_hourly_cap: Math.max(0, Number(effectiveHourlyCap) || 0),
        request_timeout_seconds: Math.max(5, Math.min(300, Number(effectiveTimeout) || 30)),
      });
      onUpdateData((prev) => (prev ? { ...prev, settings: updated } : prev));
      setHourlyCapDraft(null);
      setTimeoutDraft(null);
      setSettingsNotice('Global limits saved.');
    } catch (err) {
      setSettingsNotice(err instanceof Error ? err.message : 'Failed to save settings');
    } finally {
      setSavingSettings(false);
    }
  };

  const handleInstanceAction = async (
    inst: Instance,
    action: 'toggle' | 'dry_run_mode' | 'run' | 'dry_run',
  ) => {
    setBusyIds((prev) => ({ ...prev, [inst.id]: action }));
    setCardNotice((prev) => {
      const copy = { ...prev };
      delete copy[inst.id];
      return copy;
    });

    try {
      if (action === 'toggle') {
        const res = await api.toggleInstance(inst.id);
        replaceInstance(res.instance);
      } else if (action === 'dry_run_mode') {
        const res = await api.toggleInstanceDryRun(inst.id);
        replaceInstance(res.instance);
      } else if (action === 'run') {
        const res = await api.runInstanceNow(inst.id);
        if (res.instance) {
          replaceInstance(res.instance, res.global_searches_last_hour);
        }
        setCardNotice((prev) => ({
          ...prev,
          [inst.id]: {
            ok: res.result.status !== 'error',
            text: res.result.message,
          },
        }));
      } else if (action === 'dry_run') {
        const res = await api.dryRunInstanceNow(inst.id);
        if (res.instance) {
          replaceInstance(res.instance, res.global_searches_last_hour);
        }
        setCardNotice((prev) => ({
          ...prev,
          [inst.id]: {
            ok: res.result.status !== 'error',
            text: res.result.message,
          },
        }));
      }
    } catch (err) {
      setCardNotice((prev) => ({
        ...prev,
        [inst.id]: {
          ok: false,
          text: err instanceof Error ? err.message : 'Action failed',
        },
      }));
    } finally {
      setBusyIds((prev) => {
        const copy = { ...prev };
        delete copy[inst.id];
        return copy;
      });
    }
  };

  if (loading && !data) {
    return (
      <div className="space-y-6">
        <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
          {[1, 2, 3].map((slot) => (
            <div
              key={slot}
              className="h-24 rounded-lg bg-[#111722] border border-[#1f293b] animate-pulse"
            />
          ))}
        </div>
        <div className="grid grid-cols-1 xl:grid-cols-2 gap-4">
          {[1, 2].map((slot) => (
            <div
              key={slot}
              className="h-56 rounded-lg bg-[#111722] border border-[#1f293b] animate-pulse"
            />
          ))}
        </div>
      </div>
    );
  }

  return (
    <div className="space-y-6">
      {error && (
        <div className="rounded-lg border border-rose-500/30 bg-rose-500/10 px-4 py-3 text-sm text-rose-200 flex items-center justify-between gap-4">
          <span>{error}</span>
          <button
            type="button"
            onClick={() => void onRefresh()}
            className="text-xs font-medium text-rose-100 underline hover:text-white whitespace-nowrap shrink-0"
          >
            Retry
          </button>
        </div>
      )}

      {settings?.global_dry_run && (
        <div className="rounded-lg border border-amber-500/30 bg-amber-500/10 px-4 py-3 text-sm text-amber-200 flex items-center gap-3">
          <AlertTriangle className="w-4 h-4 shrink-0 text-amber-400" />
          <span>
            Global Dry-Run is enabled. All scheduled and manual cycles evaluate candidates and log actions without sending search commands to your *arr servers.
          </span>
        </div>
      )}

      {/* Summary & Global Controls Strip */}
      <section className="grid grid-cols-1 lg:grid-cols-3 gap-4">
        <div className="rounded-lg bg-[#111722] border border-[#1f293b] p-5 flex flex-col justify-between">
          <div className="text-xs font-medium text-slate-400">Active instances</div>
          <div className="mt-2 flex items-baseline justify-between">
            <div className="text-2xl font-semibold font-mono tabular-nums text-slate-100">
              {data?.enabled_count ?? 0}
              <span className="text-slate-500 text-lg"> / {data?.total_count ?? 0}</span>
            </div>
            <button
              type="button"
              onClick={() => void onRefresh()}
              className="inline-flex items-center gap-1.5 text-xs font-medium text-slate-400 hover:text-slate-200 transition-colors whitespace-nowrap shrink-0"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
              Refresh
            </button>
          </div>
        </div>

        <div className="rounded-lg bg-[#111722] border border-[#1f293b] p-5 flex flex-col justify-between">
          <div className="inline-flex items-center gap-1 text-xs font-medium text-slate-400">
            <span>Global searches in last 60 minutes</span>
            <InfoTip
              label="Global searches in last 60 minutes"
              text="Total live search commands sent across all your *arr instances over the past 60 minutes, compared against your global hourly safety cap."
            />
          </div>
          <div className="mt-2 flex items-baseline justify-between gap-4">
            <div className="text-2xl font-semibold font-mono tabular-nums text-slate-100">
              {data?.global_searches_last_hour ?? 0}
              <span className="text-slate-500 text-lg">
                {' '}
                / {settings && settings.global_hourly_cap > 0 ? settings.global_hourly_cap : '∞'}
              </span>
            </div>
            <button
              type="button"
              disabled={savingSettings || !settings}
              onClick={() => void handleToggleGlobalDryRun()}
              className={`px-3 py-1.5 rounded-md text-xs font-medium transition-colors whitespace-nowrap shrink-0 border ${
                settings?.global_dry_run
                  ? 'bg-amber-500/15 text-amber-300 border-amber-500/40 hover:bg-amber-500/25'
                  : 'bg-[#172030] text-slate-200 border-[#2b3952] hover:bg-[#1e2a3f]'
              }`}
            >
              {settings?.global_dry_run ? 'Disable Global Dry-Run' : 'Enable Global Dry-Run'}
            </button>
          </div>
        </div>

        <form
          onSubmit={(e) => void handleSaveGlobalCaps(e)}
          className="rounded-lg bg-[#111722] border border-[#1f293b] p-5 flex flex-col justify-between gap-2"
        >
          <div className="flex items-center justify-between gap-2">
            <span className="inline-flex items-center gap-1 text-xs font-medium text-slate-400">
              <span>Global cap &amp; HTTP timeout</span>
              <InfoTip
                label="Global cap and HTTP timeout"
                text="Left box: max total searches per hour across all instances combined (0 = unlimited). Right box: how many seconds to wait for an *arr server response before timing out."
              />
            </span>
            {settingsNotice && (
              <span className="text-xs text-sky-400">{settingsNotice}</span>
            )}
          </div>
          <div className="flex items-end gap-2">
            <label className="flex-1 space-y-1">
              <span className="block text-[11px] text-slate-500">Max / hr</span>
              <input
                type="number"
                min={0}
                max={10000}
                value={effectiveHourlyCap}
                onChange={(e) => setHourlyCapDraft(e.target.value)}
                className="w-full rounded-md bg-[#0b1019] border border-[#28354d] px-2.5 py-1.5 text-sm font-mono tabular-nums text-slate-100 focus:outline-none focus:border-sky-400"
              />
            </label>
            <label className="w-24 space-y-1">
              <span className="block text-[11px] text-slate-500">Timeout (s)</span>
              <input
                type="number"
                min={5}
                max={300}
                value={effectiveTimeout}
                onChange={(e) => setTimeoutDraft(e.target.value)}
                className="w-full rounded-md bg-[#0b1019] border border-[#28354d] px-2.5 py-1.5 text-sm font-mono tabular-nums text-slate-100 focus:outline-none focus:border-sky-400"
              />
            </label>
            <button
              type="submit"
              disabled={savingSettings}
              className="px-3.5 py-1.5 rounded-md bg-[#172030] border border-[#2b3952] text-xs font-medium text-slate-200 hover:bg-[#1e2a3f] transition-colors whitespace-nowrap shrink-0 disabled:opacity-50"
            >
              Save
            </button>
          </div>
        </form>
      </section>

      {/* Instance Cards */}
      {instances.length === 0 ? (
        <section className="rounded-lg bg-[#111722] border border-[#1f293b] px-6 py-14 text-center">
          <h2 className="text-base font-semibold text-slate-100">
            No *arr instances configured yet
          </h2>
          <p className="mt-2 text-sm text-slate-400 max-w-md mx-auto">
            Connect Radarr, Sonarr, Lidarr, Readarr, or Whisparr to start scheduling gentle missing and cutoff-unmet media hunts. New instances always start paused.
          </p>
          <button
            type="button"
            onClick={onNavigateToAdd}
            className="mt-5 inline-flex items-center gap-2 px-4 py-2 rounded-md bg-sky-500 text-slate-950 text-sm font-semibold hover:bg-sky-400 transition-colors whitespace-nowrap shrink-0"
          >
            <Plus className="w-4 h-4" />
            Add First Instance
          </button>
        </section>
      ) : (
        <section className="grid grid-cols-1 xl:grid-cols-2 gap-4">
          {instances.map((inst) => {
            const busyAction = busyIds[inst.id];
            const isBusy = Boolean(busyAction) || inst.is_running;
            const statusInfo = formatStatusLabel(inst.last_run_status);
            const notice = cardNotice[inst.id];
            const targetLabel = formatSearchTargetLabel(
              inst.app_type,
              inst.search_target ?? defaultSearchTargetForApp(inst.app_type),
            );
            const countdown = inst.enabled
              ? formatCountdown(inst.next_run_at, nowMs, isBusy)
              : null;
            const nextClock = inst.enabled ? formatTimeOnly(inst.next_run_at) : '';

            return (
              <article
                key={inst.id}
                className="rounded-lg bg-[#111722] border border-[#1f293b] p-5 flex flex-col gap-4"
              >
                <div className="flex items-start justify-between gap-4">
                  <div className="min-w-0">
                    <h2 className="text-base font-semibold text-slate-100 truncate">
                      {inst.name}
                    </h2>
                    <div className="mt-1 flex items-center flex-wrap gap-x-2 gap-y-0.5 text-xs text-slate-400 font-mono">
                      <span className="text-slate-300 uppercase">{inst.app_type}</span>
                      <span aria-hidden="true">·</span>
                      <span>API {inst.api_version}</span>
                      {inst.detected_version && (
                        <>
                          <span aria-hidden="true">·</span>
                          <span>v{inst.detected_version}</span>
                        </>
                      )}
                      <span aria-hidden="true">·</span>
                      <span className="text-slate-300">{targetLabel}</span>
                      {inst.app_type === 'whisparr' && (
                        <>
                          <span aria-hidden="true">·</span>
                          <span>mode {inst.whisparr_mode}</span>
                        </>
                      )}
                    </div>
                  </div>

                  <div className="text-right shrink-0 text-xs font-medium">
                    <div className={inst.enabled ? 'text-emerald-400' : 'text-slate-400'}>
                      {inst.enabled ? 'Enabled' : 'Paused'}
                    </div>
                    {inst.dry_run && (
                      <div className="text-amber-400 mt-0.5">Dry-run active</div>
                    )}
                  </div>
                </div>

                {/* Hairline Metrics Row */}
                <div className="grid grid-cols-3 gap-4 py-3 border-y border-[#1f293b]">
                  <div>
                    <div className="inline-flex items-center gap-1 text-xs text-slate-400">
                      <span>Queue gate</span>
                      <InfoTip
                        label="Queue gate"
                        text="Active download queue items / max allowed. If the queue reaches the limit, Butlarr skips searching until downloads clear."
                      />
                    </div>
                    <div className="mt-1 text-sm font-mono tabular-nums font-medium text-slate-100">
                      {inst.last_queue_count !== null ? inst.last_queue_count : '—'} /{' '}
                      {inst.max_queue_size}
                    </div>
                  </div>
                  <div>
                    <div className="inline-flex items-center gap-1 text-xs text-slate-400">
                      <span>Searches (1h)</span>
                      <InfoTip
                        label="Searches in last hour"
                        text="Live searches triggered for this instance in the last 60 minutes out of its per-instance hourly cap."
                      />
                    </div>
                    <div className="mt-1 text-sm font-mono tabular-nums font-medium text-slate-100">
                      {inst.searches_last_hour} /{' '}
                      {inst.hourly_search_cap > 0 ? inst.hourly_search_cap : '∞'}
                    </div>
                  </div>
                  <div>
                    <div className="inline-flex items-center gap-1 text-xs text-slate-400">
                      <span>Batch · Cooldown</span>
                      <InfoTip
                        label="Batch and cooldown"
                        text="Items searched per cycle for missing (m) and cutoff upgrades (c), followed by the cooldown wait in days (d) before re-searching the same item."
                      />
                    </div>
                    <div className="mt-1 text-sm font-mono tabular-nums font-medium text-slate-100">
                      {inst.missing_batch_size}m/{inst.cutoff_batch_size}c · {inst.cooldown_days}d
                    </div>
                  </div>
                </div>

                {/* Schedule Countdown & Last Run */}
                <div className="space-y-1.5 text-xs">
                  <div className="flex items-center justify-between gap-2 text-slate-400 flex-wrap">
                    <span className="inline-flex items-center gap-1.5">
                      <Clock className="w-3.5 h-3.5 text-slate-500 shrink-0" />
                      {inst.enabled && countdown ? (
                        <>
                          <span>Next run in</span>
                          <span
                            className={`font-mono tabular-nums font-medium ${
                              countdown.isDue || isBusy ? 'text-amber-300' : 'text-sky-400'
                            }`}
                          >
                            {countdown.text}
                          </span>
                          {nextClock && !isBusy && !countdown.isDue && (
                            <span className="font-mono tabular-nums text-slate-500">
                              ({nextClock})
                            </span>
                          )}
                        </>
                      ) : (
                        <span>
                          Schedule:{' '}
                          <span className="font-mono tabular-nums text-slate-300">
                            Paused (every {inst.interval_minutes}m)
                          </span>
                        </span>
                      )}
                    </span>
                    <span className={`font-medium ${statusInfo.className}`}>
                      {statusInfo.text}
                    </span>
                  </div>
                  <p className="text-slate-300 leading-relaxed">
                    {inst.last_run_message ?? 'No hunt cycles recorded yet.'}
                    {inst.last_run_at && (
                      <span className="ml-2 font-mono tabular-nums text-slate-500">
                        ({formatTimestamp(inst.last_run_at)})
                      </span>
                    )}
                  </p>
                </div>

                {notice && (
                  <div
                    className={`rounded-md px-3 py-2 text-xs border ${
                      notice.ok
                        ? 'bg-sky-500/10 border-sky-500/30 text-sky-200'
                        : 'bg-rose-500/10 border-rose-500/30 text-rose-200'
                    }`}
                  >
                    {notice.text}
                  </div>
                )}

                {/* Actions */}
                <div className="pt-1 flex items-center flex-wrap gap-2 mt-auto">
                  <button
                    type="button"
                    disabled={isBusy}
                    onClick={() => void handleInstanceAction(inst, 'toggle')}
                    className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-md text-xs font-medium border transition-colors whitespace-nowrap shrink-0 disabled:opacity-50 ${
                      inst.enabled
                        ? 'bg-amber-500/10 border-amber-500/30 text-amber-300 hover:bg-amber-500/20'
                        : 'bg-emerald-500/10 border-emerald-500/30 text-emerald-300 hover:bg-emerald-500/20'
                    }`}
                  >
                    {inst.enabled ? (
                      <>
                        <Pause className="w-3.5 h-3.5" />
                        Pause
                      </>
                    ) : (
                      <>
                        <Play className="w-3.5 h-3.5" />
                        Enable
                      </>
                    )}
                  </button>

                  <button
                    type="button"
                    disabled={isBusy}
                    onClick={() => void handleInstanceAction(inst, 'run')}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-md bg-sky-500 text-slate-950 text-xs font-semibold hover:bg-sky-400 transition-colors whitespace-nowrap shrink-0 disabled:opacity-50"
                  >
                    <Play className="w-3.5 h-3.5" />
                    {busyAction === 'run' ? 'Running...' : 'Run Now'}
                  </button>

                  <button
                    type="button"
                    disabled={isBusy}
                    onClick={() => void handleInstanceAction(inst, 'dry_run')}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-md bg-[#172030] border border-[#2b3952] text-slate-200 text-xs font-medium hover:bg-[#1e2a3f] transition-colors whitespace-nowrap shrink-0 disabled:opacity-50"
                  >
                    <FlaskConical className="w-3.5 h-3.5" />
                    {busyAction === 'dry_run' ? 'Testing...' : 'Dry Run'}
                  </button>

                  <button
                    type="button"
                    onClick={() => onEditInstance(inst)}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-md bg-[#172030] border border-[#2b3952] text-slate-200 text-xs font-medium hover:bg-[#1e2a3f] transition-colors whitespace-nowrap shrink-0"
                  >
                    <Pencil className="w-3.5 h-3.5" />
                    Edit
                  </button>

                  <button
                    type="button"
                    disabled={isBusy}
                    onClick={() => void handleInstanceAction(inst, 'dry_run_mode')}
                    className="ml-auto px-2.5 py-1.5 rounded-md text-xs font-medium text-slate-400 hover:text-slate-200 hover:bg-[#172030] transition-colors whitespace-nowrap shrink-0 disabled:opacity-50"
                  >
                    {inst.dry_run ? 'Switch to Live' : 'Set Dry-Run'}
                  </button>
                </div>
              </article>
            );
          })}
        </section>
      )}
    </div>
  );
}
