import { useCallback, useEffect, useRef, useState, type FormEvent } from 'react';
import {
  Play,
  Pause,
  RefreshCw,
  Plus,
  AlertTriangle,
  Pencil,
  Activity,
  ChevronDown,
  Clock,
} from 'lucide-react';
import { api } from '../api';
import { InfoTip } from './InfoTip';
import {
  APP_THEME_BY_TYPE,
  defaultSearchTargetForApp,
  formatSearchTargetLabel,
  type ActivityQueueItem,
  type AppSettings,
  type AppTheme,
  type DashboardData,
  type Instance,
  type InstanceActivityResponse,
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

interface ActivityState {
  open: boolean;
  loading: boolean;
  data: InstanceActivityResponse | null;
  error: string | null;
}

interface ModeToggleProps {
  isDryRun: boolean;
  disabled?: boolean;
  overriddenByGlobal?: boolean;
  onChange: (nextDryRun: boolean) => void;
  ariaLabel: string;
}

function ModeToggle({
  isDryRun,
  disabled,
  overriddenByGlobal,
  onChange,
  ariaLabel,
}: ModeToggleProps) {
  return (
    <div
      role="group"
      aria-label={ariaLabel}
      className="inline-flex items-center rounded-md bg-[#0b1019] border border-[#28354d] p-0.5 shrink-0"
    >
      <button
        type="button"
        disabled={disabled}
        aria-pressed={!isDryRun}
        onClick={() => {
          if (isDryRun) onChange(false);
        }}
        className={`px-2.5 py-1 rounded text-xs font-medium transition-colors whitespace-nowrap disabled:opacity-50 ${
          !isDryRun
            ? overriddenByGlobal
              ? 'bg-slate-700/60 text-slate-300'
              : 'bg-emerald-500/20 text-emerald-300'
            : 'text-slate-400 hover:text-slate-200'
        }`}
      >
        Live
      </button>
      <button
        type="button"
        disabled={disabled}
        aria-pressed={isDryRun}
        onClick={() => {
          if (!isDryRun) onChange(true);
        }}
        className={`px-2.5 py-1 rounded text-xs font-medium transition-colors whitespace-nowrap disabled:opacity-50 ${
          isDryRun
            ? 'bg-amber-500/20 text-amber-300'
            : 'text-slate-400 hover:text-slate-200'
        }`}
      >
        Dry-Run
      </button>
    </div>
  );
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

function formatShortClock(iso: string | null): string {
  if (!iso) return '';
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return '';
  return date.toLocaleTimeString(undefined, {
    hour: '2-digit',
    minute: '2-digit',
  });
}

function formatBytes(bytes: number | null): string | null {
  if (bytes === null || !Number.isFinite(bytes) || bytes < 0) return null;
  if (bytes === 0) return '0 B';
  const units = ['B', 'KB', 'MB', 'GB', 'TB'];
  let idx = 0;
  let value = bytes;
  while (value >= 1024 && idx < units.length - 1) {
    value /= 1024;
    idx += 1;
  }
  return `${value >= 100 || idx === 0 ? Math.round(value) : value.toFixed(1)} ${units[idx]}`;
}

interface CountdownClockProps {
  enabled: boolean;
  isBusy: boolean;
  isBlocked: boolean;
  holdReason?: string;
  nextRunAt: string | null;
  intervalMinutes: number;
  nowMs: number;
  theme: AppTheme;
}

function CountdownClock({
  enabled,
  isBusy,
  isBlocked,
  holdReason,
  nextRunAt,
  intervalMinutes,
  nowMs,
  theme,
}: CountdownClockProps) {
  const radius = 36;
  const circumference = 2 * Math.PI * radius;

  let primaryText = 'PAUSED';
  let subText = `${intervalMinutes}m int`;
  let progress = 0;
  let strokeColor = '#334155';
  let primaryClass = 'text-slate-400 text-[11px]';
  let tooltip = `Paused — runs every ${intervalMinutes} minutes when enabled`;

  if (isBusy) {
    primaryText = 'RUN';
    subText = 'active';
    progress = 1;
    strokeColor = '#fbbf24';
    primaryClass = 'text-amber-300 text-xs';
    tooltip = 'Hunt cycle is currently running';
  } else if (enabled) {
    const targetMs = nextRunAt ? Date.parse(nextRunAt) : Number.NaN;
    if (Number.isNaN(targetMs)) {
      primaryText = '...';
      subText = 'sched';
      progress = 0.25;
      strokeColor = isBlocked ? '#f59e0b' : theme.clockStroke;
      primaryClass = 'text-slate-300 text-xs';
      tooltip = 'Scheduling next run';
    } else {
      const remainingMs = targetMs - nowMs;
      const diffSec = Math.ceil(remainingMs / 1000);
      const totalMs = Math.max(60_000, intervalMinutes * 60 * 1000);
      const shortAt = formatShortClock(nextRunAt);
      tooltip = isBlocked
        ? `Search held${holdReason ? `: ${holdReason}` : ''} — next check at ${formatTimestamp(nextRunAt)}`
        : `Next scheduled run at ${formatTimestamp(nextRunAt)}`;

      if (diffSec <= 0) {
        primaryText = 'DUE';
        subText = isBlocked ? 'held' : 'soon';
        progress = 0.04;
        strokeColor = '#fbbf24';
        primaryClass = 'text-amber-300 text-xs';
      } else {
        progress = Math.max(0.03, Math.min(1, remainingMs / totalMs));
        strokeColor = isBlocked ? '#f59e0b' : theme.clockStroke;
        primaryClass = isBlocked ? 'text-amber-300 text-[13px]' : 'text-slate-100 text-[13px]';
        subText = isBlocked ? 'held' : shortAt || 'next';

        const days = Math.floor(diffSec / 86400);
        const hours = Math.floor((diffSec % 86400) / 3600);
        const minutes = Math.floor((diffSec % 3600) / 60);
        const seconds = diffSec % 60;
        const pad2 = (n: number) => String(n).padStart(2, '0');

        if (days > 0) {
          primaryText = `${days}d ${pad2(hours)}h`;
          primaryClass = isBlocked ? 'text-amber-300 text-xs' : 'text-slate-100 text-xs';
        } else if (hours > 0) {
          primaryText = `${hours}h ${pad2(minutes)}m`;
          primaryClass = isBlocked ? 'text-amber-300 text-xs' : 'text-slate-100 text-xs';
        } else {
          primaryText = `${pad2(minutes)}:${pad2(seconds)}`;
          primaryClass = isBlocked ? 'text-amber-300 text-sm' : 'text-slate-100 text-sm';
        }
      }
    }
  }

  const dashOffset = circumference * (1 - progress);

  return (
    <div
      title={tooltip}
      className="relative w-[84px] h-[84px] shrink-0 flex items-center justify-center select-none"
    >
      <svg
        viewBox="0 0 84 84"
        className="w-full h-full"
        aria-hidden="true"
      >
        <circle
          cx="42"
          cy="42"
          r={radius}
          fill="#0b1019"
          stroke="#1f293b"
          strokeWidth="4.5"
        />
        {/* Subtle cardinal clock ticks */}
        <line x1="42" y1="10.5" x2="42" y2="13.5" stroke="#28354d" strokeWidth="1.2" />
        <line x1="73.5" y1="42" x2="70.5" y2="42" stroke="#28354d" strokeWidth="1.2" />
        <line x1="42" y1="73.5" x2="42" y2="70.5" stroke="#28354d" strokeWidth="1.2" />
        <line x1="10.5" y1="42" x2="13.5" y2="42" stroke="#28354d" strokeWidth="1.2" />
        <circle
          cx="42"
          cy="42"
          r={radius}
          fill="none"
          stroke={strokeColor}
          strokeWidth="4.5"
          strokeLinecap="round"
          strokeDasharray={circumference}
          strokeDashoffset={dashOffset}
          transform="rotate(-90 42 42)"
          className="transition-[stroke-dashoffset] duration-700 ease-linear"
        />
      </svg>
      <div className="absolute inset-0 flex flex-col items-center justify-center text-center leading-tight px-2">
        <span className={`font-mono tabular-nums font-semibold tracking-tight ${primaryClass}`}>
          {primaryText}
        </span>
        <span
          className={`mt-0.5 text-[10px] font-mono tabular-nums truncate max-w-[60px] ${
            isBlocked && enabled && !isBusy ? 'text-amber-400/90' : 'text-slate-400'
          }`}
        >
          {subText}
        </span>
      </div>
    </div>
  );
}

function CompactNextRun({
  enabled,
  isBusy,
  isBlocked,
  holdReason,
  nextRunAt,
  theme,
}: {
  enabled: boolean;
  isBusy: boolean;
  isBlocked: boolean;
  holdReason?: string;
  nextRunAt: string | null;
  theme: AppTheme;
}) {
  const fullTip =
    enabled && nextRunAt
      ? isBlocked
        ? `Search held${holdReason ? `: ${holdReason}` : ''} — next check at ${formatTimestamp(nextRunAt)}`
        : `Next run: ${formatTimestamp(nextRunAt)}`
      : undefined;
  const clockLabel = enabled ? formatShortClock(nextRunAt) : '';

  return (
    <div title={fullTip} className="text-right shrink-0 space-y-0.5">
      <div className="inline-flex items-center justify-end gap-1 text-[11px] text-slate-500">
        {isBlocked && enabled && !isBusy ? (
          <AlertTriangle className="w-3 h-3 text-amber-400" aria-hidden="true" />
        ) : (
          <Clock className="w-3 h-3" aria-hidden="true" />
        )}
        <span className={isBlocked && enabled && !isBusy ? 'text-amber-400 font-medium' : ''}>
          {isBlocked && enabled && !isBusy ? 'Held · Next' : 'Next run'}
        </span>
      </div>
      <div
        className={`text-sm font-mono tabular-nums font-semibold ${
          isBusy
            ? 'text-amber-300'
            : !enabled
              ? 'text-slate-400'
              : isBlocked
                ? 'text-amber-400'
                : theme.accentText
        }`}
      >
        {isBusy ? 'Running...' : !enabled ? 'Paused' : clockLabel || 'Scheduling...'}
      </div>
    </div>
  );
}

interface InstanceBlockState {
  schedulePaused: boolean;
  queueFull: boolean;
  instanceCapHit: boolean;
  globalCapHit: boolean;
  zeroBatch: boolean;
  lastError: boolean;
  reasons: string[];
  hasHold: boolean;
}

function getInstanceBlockState(
  inst: Instance,
  settings: AppSettings | undefined,
  globalSearchesLastHour: number,
  effectiveDryRun: boolean,
): InstanceBlockState {
  const sched = inst.active_schedule;
  const schedulePaused = Boolean(sched && sched.action === 'pause');
  const effectiveMaxQueue =
    sched && sched.action === 'override'
      ? sched.effective_max_queue_size
      : inst.max_queue_size;
  const effectiveHourlyCap =
    sched && sched.action === 'override'
      ? sched.effective_hourly_search_cap
      : inst.hourly_search_cap;
  const effectiveMissing =
    sched && sched.action === 'override'
      ? sched.effective_missing_batch_size
      : inst.missing_batch_size;
  const effectiveCutoff =
    sched && sched.action === 'override'
      ? sched.effective_cutoff_batch_size
      : inst.cutoff_batch_size;

  const queueFull =
    (effectiveMaxQueue > 0 &&
      inst.last_queue_count !== null &&
      inst.last_queue_count >= effectiveMaxQueue) ||
    inst.last_run_status === 'skipped_queue';

  const instanceCapHit =
    !effectiveDryRun &&
    ((effectiveHourlyCap > 0 && inst.searches_last_hour >= effectiveHourlyCap) ||
      (inst.last_run_status === 'skipped_cap' &&
        effectiveHourlyCap > 0 &&
        inst.searches_last_hour >= effectiveHourlyCap));

  const globalCapHit =
    !effectiveDryRun &&
    Boolean(
      settings &&
        settings.global_hourly_cap > 0 &&
        globalSearchesLastHour >= settings.global_hourly_cap,
    );

  const zeroBatch = effectiveMissing === 0 && effectiveCutoff === 0;
  const lastError = inst.last_run_status === 'error';

  const reasons: string[] = [];
  if (schedulePaused && sched) {
    const until = sched.ends_at ? ` until ${formatShortClock(sched.ends_at)}` : '';
    reasons.push(`Schedule "${sched.rule_name}"${until}`);
  }
  if (queueFull) {
    reasons.push(
      inst.last_queue_count !== null
        ? `Queue is full (${inst.last_queue_count}/${effectiveMaxQueue})`
        : `Queue gate reached (max ${effectiveMaxQueue})`,
    );
  }
  if (instanceCapHit) {
    reasons.push(
      `Hourly search limit reached (${inst.searches_last_hour}/${effectiveHourlyCap})`,
    );
  }
  if (globalCapHit && settings) {
    reasons.push(
      `Global hourly limit reached (${globalSearchesLastHour}/${settings.global_hourly_cap})`,
    );
  }
  if (zeroBatch) {
    reasons.push('Missing & upgrade batch sizes are both set to 0');
  }

  return {
    schedulePaused,
    queueFull,
    instanceCapHit,
    globalCapHit,
    zeroBatch,
    lastError,
    reasons,
    hasHold: reasons.length > 0,
  };
}

function formatStatusLabel(status: string | null): { text: string; className: string } {
  switch (status) {
    case 'ok':
      return { text: 'Completed', className: 'text-emerald-400' };
    case 'dry_run':
      return { text: 'Dry run', className: 'text-amber-400' };
    case 'skipped_schedule':
      return { text: 'Schedule paused', className: 'text-amber-400' };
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

function formatQueueItemStatus(item: ActivityQueueItem): {
  label: string;
  textClass: string;
  barClass: string;
} {
  const trackedStatus = item.tracked_download_status?.toLowerCase() ?? '';
  const trackedState = item.tracked_download_state?.toLowerCase() ?? '';
  const status = item.status.toLowerCase();

  if (trackedStatus === 'error' || status === 'failed' || trackedState === 'failedpending') {
    return {
      label: trackedState === 'failedpending' ? 'Failed pending' : 'Failed',
      textClass: 'text-rose-400',
      barClass: 'bg-rose-500',
    };
  }
  if (trackedStatus === 'warning' || status === 'warning') {
    return {
      label: trackedState === 'importpending' ? 'Import warning' : 'Warning',
      textClass: 'text-amber-400',
      barClass: 'bg-amber-400',
    };
  }
  if (trackedState === 'importing') {
    return {
      label: 'Importing',
      textClass: 'text-sky-400',
      barClass: 'bg-sky-400',
    };
  }
  if (trackedState === 'importpending') {
    return {
      label: 'Import pending',
      textClass: 'text-amber-300',
      barClass: 'bg-amber-400',
    };
  }
  if (status === 'downloading' || trackedState === 'downloading') {
    return {
      label: 'Downloading',
      textClass: 'text-emerald-400',
      barClass: 'bg-emerald-400',
    };
  }
  if (status === 'completed' || trackedState === 'imported') {
    return {
      label: 'Completed',
      textClass: 'text-emerald-400',
      barClass: 'bg-emerald-400',
    };
  }
  if (status === 'paused') {
    return {
      label: 'Paused',
      textClass: 'text-slate-400',
      barClass: 'bg-slate-500',
    };
  }
  if (status === 'delay') {
    return {
      label: 'Delayed',
      textClass: 'text-amber-300',
      barClass: 'bg-amber-400',
    };
  }
  if (status === 'queued') {
    return {
      label: 'Queued',
      textClass: 'text-slate-300',
      barClass: 'bg-sky-400',
    };
  }
  const cleanLabel = item.status
    .replace(/([a-z])([A-Z])/g, '$1 $2')
    .replace(/^./, (c) => c.toUpperCase());
  return {
    label: cleanLabel || 'Active',
    textClass: 'text-slate-300',
    barClass: 'bg-sky-400',
  };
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
  const [activityById, setActivityById] = useState<Record<number, ActivityState>>({});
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

  const replaceInstance = useCallback(
    (updated: Instance, globalSearches?: number) => {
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
    },
    [onUpdateData],
  );

  const fetchActivity = useCallback(
    async (instanceId: number) => {
      setActivityById((prev) => ({
        ...prev,
        [instanceId]: {
          open: true,
          loading: true,
          data: prev[instanceId]?.data ?? null,
          error: null,
        },
      }));

      try {
        const res = await api.getInstanceActivity(instanceId);
        setActivityById((prev) => ({
          ...prev,
          [instanceId]: {
            open: prev[instanceId]?.open ?? true,
            loading: false,
            data: res,
            error: null,
          },
        }));
        onUpdateData((prev) => {
          if (!prev) return prev;
          return {
            ...prev,
            instances: prev.instances.map((item) =>
              item.id === instanceId
                ? { ...item, last_queue_count: res.total_queue_records }
                : item,
            ),
          };
        });
      } catch (err) {
        setActivityById((prev) => ({
          ...prev,
          [instanceId]: {
            open: prev[instanceId]?.open ?? true,
            loading: false,
            data: prev[instanceId]?.data ?? null,
            error: err instanceof Error ? err.message : 'Unable to fetch activity',
          },
        }));
      }
    },
    [onUpdateData],
  );

  const handleToggleActivity = (instanceId: number) => {
    const current = activityById[instanceId];
    if (current?.open) {
      setActivityById((prev) => ({
        ...prev,
        [instanceId]: { ...prev[instanceId], open: false },
      }));
      return;
    }
    void fetchActivity(instanceId);
  };

  const handleSetGlobalDryRun = async (nextDryRun: boolean) => {
    if (!settings || settings.global_dry_run === nextDryRun) return;
    setSavingSettings(true);
    setSettingsNotice(null);
    try {
      const updated = await api.updateSettings({
        global_dry_run: nextDryRun,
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
    action: 'toggle' | 'dry_run_mode' | 'run',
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
        if (activityById[inst.id]?.open) {
          void fetchActivity(inst.id);
        }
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
            Global Dry-Run is active. All scheduled and manual runs simulate candidate selection and log results without sending search commands to your *arr servers.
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

        <div
          className={`rounded-lg bg-[#111722] border p-5 flex flex-col justify-between ${
            settings &&
            settings.global_hourly_cap > 0 &&
            (data?.global_searches_last_hour ?? 0) >= settings.global_hourly_cap &&
            !settings.global_dry_run
              ? 'border-amber-500/45 bg-amber-500/[0.04]'
              : 'border-[#1f293b]'
          }`}
        >
          <div className="flex items-center justify-between gap-2">
            <span className="inline-flex items-center gap-1 text-xs font-medium text-slate-400">
              <span>Global searches (1h)</span>
              <InfoTip
                label="Global searches in last hour"
                text="Total live search commands sent across all your *arr instances over the past 60 minutes, compared against your global hourly safety cap."
              />
            </span>
            <span className="inline-flex items-center gap-1 text-xs font-medium text-slate-400">
              <span>Global mode</span>
              <InfoTip
                label="Global mode"
                text="Live lets each instance follow its own Live/Dry-Run switch. Switching Global mode to Dry-Run forces every instance into simulation mode at once."
              />
            </span>
          </div>
          <div className="mt-2 flex items-center justify-between gap-4">
            <div>
              <div
                className={`text-2xl font-semibold font-mono tabular-nums ${
                  settings &&
                  settings.global_hourly_cap > 0 &&
                  (data?.global_searches_last_hour ?? 0) >= settings.global_hourly_cap &&
                  !settings.global_dry_run
                    ? 'text-amber-400'
                    : 'text-slate-100'
                }`}
              >
                {data?.global_searches_last_hour ?? 0}
                <span className="text-slate-500 text-lg">
                  {' '}
                  / {settings && settings.global_hourly_cap > 0 ? settings.global_hourly_cap : '∞'}
                </span>
              </div>
              {settings &&
                settings.global_hourly_cap > 0 &&
                (data?.global_searches_last_hour ?? 0) >= settings.global_hourly_cap &&
                !settings.global_dry_run && (
                  <div className="text-[11px] font-medium text-amber-400 mt-0.5">
                    Global hourly limit reached
                  </div>
                )}
            </div>
            <ModeToggle
              isDryRun={Boolean(settings?.global_dry_run)}
              disabled={savingSettings || !settings}
              onChange={(nextDryRun) => void handleSetGlobalDryRun(nextDryRun)}
              ariaLabel="Global search mode"
            />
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
            Connect Radarr, Sonarr, Lidarr, Chaptarr, or Whisparr to start scheduling gentle missing and upgrade media hunts. New instances always start paused.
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
        <section className="grid grid-cols-1 xl:grid-cols-2 gap-4 items-start">
          {instances.map((inst) => {
            const busyAction = busyIds[inst.id];
            const isBusy = Boolean(busyAction) || inst.is_running;
            const statusInfo = formatStatusLabel(inst.last_run_status);
            const notice = cardNotice[inst.id];
            const activity = activityById[inst.id];
            const isActivityOpen = Boolean(activity?.open);
            const activeSched = inst.active_schedule;
            const schedOverride =
              activeSched && activeSched.action === 'override' ? activeSched : null;
            const effectiveInterval =
              schedOverride?.effective_interval_minutes ?? inst.interval_minutes;
            const effectiveMaxQueue =
              schedOverride?.effective_max_queue_size ?? inst.max_queue_size;
            const effectiveHourlyCap =
              schedOverride?.effective_hourly_search_cap ?? inst.hourly_search_cap;
            const effectiveMissing =
              schedOverride?.effective_missing_batch_size ?? inst.missing_batch_size;
            const effectiveCutoff =
              schedOverride?.effective_cutoff_batch_size ?? inst.cutoff_batch_size;
            const instanceDryRun = schedOverride
              ? schedOverride.effective_dry_run
              : inst.dry_run;
            const effectiveDryRun = Boolean(settings?.global_dry_run || instanceDryRun);
            const theme = APP_THEME_BY_TYPE[inst.app_type];
            const timerStyle = settings?.dashboard_timer_style ?? 'clock';
            const blockState = getInstanceBlockState(
              inst,
              settings,
              data?.global_searches_last_hour ?? 0,
              effectiveDryRun,
            );
            const baseTarget =
              inst.search_target ?? defaultSearchTargetForApp(inst.app_type);
            const effectiveTarget = schedOverride?.effective_search_target ?? baseTarget;
            const isTargetOverridden = Boolean(
              schedOverride && effectiveTarget !== baseTarget,
            );
            const targetLabel = formatSearchTargetLabel(inst.app_type, effectiveTarget);
            const activityCount =
              activity?.data?.total_queue_records ?? inst.last_queue_count;

            return (
              <article
                key={inst.id}
                className={`rounded-lg bg-[#111722] ${theme.subtleBg} border ${theme.cardBorder} p-5 flex flex-col gap-4 transition-colors`}
              >
                <div className="flex items-start justify-between gap-4">
                  <div className="min-w-0 space-y-1.5">
                    <h2 className={`text-base font-semibold truncate ${theme.accentText}`}>
                      {inst.name}
                    </h2>
                    <div className="flex items-center flex-wrap gap-x-2 gap-y-0.5 text-xs text-slate-400 font-mono">
                      <span className={`uppercase font-medium ${theme.accentText}`}>
                        {inst.app_type}
                      </span>
                      <span aria-hidden="true">·</span>
                      <span>API {inst.api_version}</span>
                      {inst.detected_version && (
                        <>
                          <span aria-hidden="true">·</span>
                          <span>v{inst.detected_version}</span>
                        </>
                      )}
                      <span aria-hidden="true">·</span>
                      <span
                        title={
                          isTargetOverridden && schedOverride
                            ? `Overridden by schedule "${schedOverride.rule_name}" (default: ${formatSearchTargetLabel(inst.app_type, baseTarget)})`
                            : inst.app_type === 'sonarr' &&
                                effectiveTarget === 'smart_backfill'
                              ? `Smart Backfill: escalates to SeasonSearch at ≥${inst.smart_season_min_episodes} eps or ≥${inst.smart_season_min_percent}% of season`
                              : undefined
                        }
                        className={isTargetOverridden ? 'text-sky-300' : 'text-slate-300'}
                      >
                        {targetLabel}
                      </span>
                      {inst.app_type === 'whisparr' && (
                        <>
                          <span aria-hidden="true">·</span>
                          <span>mode {inst.whisparr_mode}</span>
                        </>
                      )}
                    </div>
                    <div className="flex items-center gap-x-2 text-xs font-medium whitespace-nowrap overflow-hidden">
                      <span className={inst.enabled ? 'text-emerald-400 shrink-0' : 'text-slate-400 shrink-0'}>
                        {inst.enabled ? 'Enabled' : 'Paused'}
                      </span>
                      <span aria-hidden="true" className="text-slate-600 shrink-0">
                        ·
                      </span>
                      <span className={`shrink-0 ${effectiveDryRun ? 'text-amber-400' : 'text-slate-400'}`}>
                        {settings?.global_dry_run && !instanceDryRun
                          ? 'Global Dry-Run'
                          : instanceDryRun
                            ? 'Dry-Run'
                            : 'Live search'}
                      </span>
                      <span aria-hidden="true" className="text-slate-600 shrink-0">
                        ·
                      </span>
                      <span
                        title={
                          schedOverride
                            ? `Schedule override "${schedOverride.rule_name}": ${schedOverride.summary} (default: every ${inst.interval_minutes}m)`
                            : undefined
                        }
                        className={`font-mono tabular-nums font-normal shrink-0 ${
                          schedOverride ? 'text-sky-300' : 'text-slate-500'
                        }`}
                      >
                        Every {effectiveInterval}m
                      </span>
                      {activeSched && (
                        <>
                          <span aria-hidden="true" className="text-slate-600 shrink-0">
                            ·
                          </span>
                          <span
                            title={`Active schedule "${activeSched.rule_name}": ${activeSched.summary}${
                              activeSched.ends_at
                                ? ` (until ${formatShortClock(activeSched.ends_at)})`
                                : ''
                            }`}
                            className={`truncate ${
                              activeSched.action === 'pause'
                                ? 'text-amber-400'
                                : 'text-sky-400'
                            }`}
                          >
                            {activeSched.rule_name}
                          </span>
                        </>
                      )}
                    </div>
                  </div>

                  {timerStyle === 'timestamp' ? (
                    <CompactNextRun
                      enabled={inst.enabled}
                      isBusy={isBusy}
                      isBlocked={blockState.hasHold}
                      holdReason={blockState.reasons.join(' · ')}
                      nextRunAt={inst.next_run_at}
                      theme={theme}
                    />
                  ) : (
                    <CountdownClock
                      enabled={inst.enabled}
                      isBusy={isBusy}
                      isBlocked={blockState.hasHold}
                      holdReason={blockState.reasons.join(' · ')}
                      nextRunAt={inst.next_run_at}
                      intervalMinutes={effectiveInterval}
                      nowMs={nowMs}
                      theme={theme}
                    />
                  )}
                </div>

                {/* Hairline Metrics Row */}
                <div className="grid grid-cols-3 gap-3 py-3 border-y border-[#1f293b]">
                  <div
                    title={
                      blockState.queueFull
                        ? `Search held: ${
                            inst.last_queue_count !== null
                              ? `Queue is full (${inst.last_queue_count}/${effectiveMaxQueue})`
                              : `Queue gate reached (max ${effectiveMaxQueue})`
                          }`
                        : undefined
                    }
                    className={
                      blockState.queueFull
                        ? 'rounded-md bg-amber-500/10 border border-amber-500/35 px-2.5 py-1.5 -my-1.5 -ml-2 min-w-0'
                        : 'min-w-0'
                    }
                  >
                    <div
                      className={`inline-flex items-center gap-1 text-xs whitespace-nowrap ${
                        blockState.queueFull ? 'text-amber-300 font-medium' : 'text-slate-400'
                      }`}
                    >
                      {blockState.queueFull && (
                        <AlertTriangle
                          className="w-3.5 h-3.5 text-amber-400 shrink-0"
                          aria-hidden="true"
                        />
                      )}
                      <span>Queue gate</span>
                      <InfoTip
                        label="Queue gate"
                        text="Active download queue items / max allowed. If the queue reaches the limit, Butlarr holds searching until downloads clear."
                      />
                    </div>
                    <div
                      className={`mt-1 text-sm font-mono tabular-nums font-medium flex items-baseline gap-1.5 whitespace-nowrap ${
                        blockState.queueFull ? 'text-amber-400' : 'text-slate-100'
                      }`}
                    >
                      <span>
                        {inst.last_queue_count !== null ? inst.last_queue_count : '—'} /{' '}
                        {effectiveMaxQueue}
                      </span>
                      {blockState.queueFull && (
                        <span className="text-[10px] font-sans font-semibold uppercase tracking-wider text-amber-300">
                          Full · Held
                        </span>
                      )}
                    </div>
                  </div>

                  <div
                    title={
                      blockState.instanceCapHit
                        ? `Search held: Hourly search limit reached (${inst.searches_last_hour}/${effectiveHourlyCap})`
                        : blockState.globalCapHit && settings
                          ? `Search held: Global hourly limit reached (${data?.global_searches_last_hour ?? 0}/${settings.global_hourly_cap})`
                          : undefined
                    }
                    className={
                      blockState.instanceCapHit || blockState.globalCapHit
                        ? 'rounded-md bg-amber-500/10 border border-amber-500/35 px-2.5 py-1.5 -my-1.5 min-w-0'
                        : 'min-w-0'
                    }
                  >
                    <div
                      className={`inline-flex items-center gap-1 text-xs whitespace-nowrap ${
                        blockState.instanceCapHit || blockState.globalCapHit
                          ? 'text-amber-300 font-medium'
                          : 'text-slate-400'
                      }`}
                    >
                      {(blockState.instanceCapHit || blockState.globalCapHit) && (
                        <AlertTriangle
                          className="w-3.5 h-3.5 text-amber-400 shrink-0"
                          aria-hidden="true"
                        />
                      )}
                      <span>Searches (1h)</span>
                      <InfoTip
                        label="Searches in last hour"
                        text="Live searches triggered for this instance in the last 60 minutes out of its per-instance hourly cap."
                      />
                    </div>
                    <div
                      className={`mt-1 text-sm font-mono tabular-nums font-medium flex items-baseline gap-1.5 whitespace-nowrap ${
                        blockState.instanceCapHit || blockState.globalCapHit
                          ? 'text-amber-400'
                          : 'text-slate-100'
                      }`}
                    >
                      <span>
                        {inst.searches_last_hour} /{' '}
                        {effectiveHourlyCap > 0 ? effectiveHourlyCap : '∞'}
                      </span>
                      {(blockState.instanceCapHit || blockState.globalCapHit) && (
                        <span className="text-[10px] font-sans font-semibold uppercase tracking-wider text-amber-300">
                          {blockState.instanceCapHit ? 'Limit · Held' : 'Global · Held'}
                        </span>
                      )}
                    </div>
                  </div>

                  <div
                    title={
                      blockState.zeroBatch
                        ? 'Search held: Missing & upgrade batch sizes are both set to 0'
                        : schedOverride
                          ? `Schedule override active: ${schedOverride.summary}`
                          : undefined
                    }
                    className={
                      blockState.zeroBatch
                        ? 'rounded-md bg-amber-500/10 border border-amber-500/35 px-2.5 py-1.5 -my-1.5 -mr-2 min-w-0'
                        : 'min-w-0'
                    }
                  >
                    <div
                      className={`inline-flex items-center gap-1 text-xs whitespace-nowrap ${
                        blockState.zeroBatch ? 'text-amber-300 font-medium' : 'text-slate-400'
                      }`}
                    >
                      {blockState.zeroBatch && (
                        <AlertTriangle
                          className="w-3.5 h-3.5 text-amber-400 shrink-0"
                          aria-hidden="true"
                        />
                      )}
                      <span>Batch · Cooldown</span>
                      <InfoTip
                        label="Batch and cooldown"
                        text="Items searched per cycle for missing (m) and upgrade (u) batches, followed by the cooldown wait in days (d) before re-searching the same item."
                      />
                    </div>
                    <div
                      className={`mt-1 text-sm font-mono tabular-nums font-medium flex items-baseline gap-1.5 whitespace-nowrap ${
                        blockState.zeroBatch ? 'text-amber-400' : 'text-slate-100'
                      }`}
                    >
                      <span>
                        {effectiveMissing}m/{effectiveCutoff}u · {inst.cooldown_days}d
                      </span>
                      {blockState.zeroBatch && (
                        <span className="text-[10px] font-sans font-semibold uppercase tracking-wider text-amber-300">
                          Off · Held
                        </span>
                      )}
                    </div>
                  </div>
                </div>

                {/* Last Run Summary */}
                <div className="space-y-1 text-xs min-w-0">
                  <div className="flex items-center justify-between gap-2 text-slate-400">
                    <span className="font-medium text-slate-400 shrink-0">Last cycle</span>
                    {blockState.hasHold ? (
                      <span
                        title={`Search held: ${blockState.reasons.join(' · ')}`}
                        className="inline-flex items-center gap-1 font-medium text-amber-400 min-w-0"
                      >
                        <AlertTriangle className="w-3 h-3 shrink-0" aria-hidden="true" />
                        <span className="truncate">Search held · {blockState.reasons[0]}</span>
                      </span>
                    ) : blockState.lastError ? (
                      <span
                        title={inst.last_run_message ?? 'Last cycle failed'}
                        className="inline-flex items-center gap-1 font-medium text-rose-400 shrink-0"
                      >
                        <AlertTriangle className="w-3 h-3 shrink-0" aria-hidden="true" />
                        <span>{statusInfo.text}</span>
                      </span>
                    ) : (
                      <span className={`font-medium shrink-0 ${statusInfo.className}`}>
                        {statusInfo.text}
                      </span>
                    )}
                  </div>
                  <p
                    title={`${inst.last_run_message ?? 'No hunt cycles recorded yet.'}${
                      inst.last_run_at ? ` (${formatTimestamp(inst.last_run_at)})` : ''
                    }`}
                    className="text-slate-300 leading-relaxed truncate"
                  >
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
                <div className="pt-1 flex items-center flex-wrap gap-2">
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
                    className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-md text-xs font-semibold transition-colors whitespace-nowrap shrink-0 disabled:opacity-50 ${
                      effectiveDryRun
                        ? 'bg-amber-400 text-slate-950 hover:bg-amber-300'
                        : 'bg-sky-500 text-slate-950 hover:bg-sky-400'
                    }`}
                  >
                    <Play className="w-3.5 h-3.5" />
                    {busyAction === 'run'
                      ? 'Running...'
                      : effectiveDryRun
                        ? 'Run Dry-Run'
                        : 'Run Now'}
                  </button>

                  <button
                    type="button"
                    aria-expanded={isActivityOpen}
                    onClick={() => handleToggleActivity(inst.id)}
                    className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-md border text-xs font-medium transition-colors whitespace-nowrap shrink-0 ${
                      isActivityOpen
                        ? 'bg-[#1c283d] border-sky-500/40 text-sky-300'
                        : 'bg-[#172030] border-[#2b3952] text-slate-200 hover:bg-[#1e2a3f]'
                    }`}
                  >
                    <Activity className="w-3.5 h-3.5" />
                    <span>
                      Activity
                      {activityCount !== null && activityCount !== undefined
                        ? ` (${activityCount})`
                        : ''}
                    </span>
                    <ChevronDown
                      className={`w-3.5 h-3.5 transition-transform ${
                        isActivityOpen ? 'rotate-180' : ''
                      }`}
                    />
                  </button>

                  <button
                    type="button"
                    onClick={() => onEditInstance(inst)}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-md bg-[#172030] border border-[#2b3952] text-slate-200 text-xs font-medium hover:bg-[#1e2a3f] transition-colors whitespace-nowrap shrink-0"
                  >
                    <Pencil className="w-3.5 h-3.5" />
                    Edit
                  </button>

                  <div className="ml-auto flex items-center gap-1.5">
                    <ModeToggle
                      isDryRun={inst.dry_run}
                      disabled={isBusy}
                      overriddenByGlobal={Boolean(settings?.global_dry_run)}
                      onChange={() => void handleInstanceAction(inst, 'dry_run_mode')}
                      ariaLabel={`${inst.name} search mode`}
                    />
                  </div>
                </div>

                {/* Expandable Live Activity Drawer */}
                {isActivityOpen && (
                  <div className="pt-4 border-t border-[#1f293b] space-y-3">
                    <div className="flex items-center justify-between gap-2 text-xs">
                      <div className="flex items-center gap-2 text-slate-300 font-medium">
                        <span>Activity Queue</span>
                        {activity?.data && (
                          <span className="font-mono tabular-nums text-slate-400 font-normal">
                            {activity.data.total_queue_records} queued
                            {activity.data.active_tasks.length > 0
                              ? ` · ${activity.data.active_tasks.length} running task${activity.data.active_tasks.length === 1 ? '' : 's'}`
                              : ''}
                          </span>
                        )}
                      </div>
                      <div className="flex items-center gap-3">
                        {activity?.data?.fetched_at && (
                          <span className="font-mono tabular-nums text-[11px] text-slate-500">
                            Updated {formatTimeOnly(activity.data.fetched_at)}
                          </span>
                        )}
                        <button
                          type="button"
                          disabled={activity?.loading}
                          onClick={() => void fetchActivity(inst.id)}
                          className="inline-flex items-center gap-1 text-xs font-medium text-slate-400 hover:text-slate-100 transition-colors disabled:opacity-50"
                        >
                          <RefreshCw
                            className={`w-3 h-3 ${activity?.loading ? 'animate-spin' : ''}`}
                          />
                          Refresh
                        </button>
                      </div>
                    </div>

                    {activity?.error && (
                      <div className="rounded-md border border-rose-500/30 bg-rose-500/10 px-3 py-2 text-xs text-rose-200 flex items-center justify-between gap-3">
                        <span>{activity.error}</span>
                        <button
                          type="button"
                          onClick={() => void fetchActivity(inst.id)}
                          className="underline text-rose-100 hover:text-white shrink-0"
                        >
                          Retry
                        </button>
                      </div>
                    )}

                    {activity?.loading && !activity.data ? (
                      <div className="space-y-2 py-1">
                        <div className="h-9 rounded bg-[#0d1320] animate-pulse" />
                        <div className="h-9 rounded bg-[#0d1320] animate-pulse" />
                      </div>
                    ) : activity?.data ? (
                      <div className="space-y-3">
                        {activity.data.active_tasks.length > 0 && (
                          <div className="space-y-1.5">
                            <div className="text-[11px] font-medium uppercase tracking-wider text-slate-500">
                              Active Tasks
                            </div>
                            <div className="divide-y divide-[#1a2334]">
                              {activity.data.active_tasks.map((task) => (
                                <div
                                  key={task.id}
                                  className="py-1.5 flex items-center justify-between gap-3 text-xs"
                                >
                                  <div className="min-w-0">
                                    <span className="font-mono text-slate-200">{task.name}</span>
                                    {task.message && (
                                      <span className="ml-2 text-slate-400">{task.message}</span>
                                    )}
                                  </div>
                                  <span className="font-mono text-[11px] text-sky-400 capitalize shrink-0">
                                    {task.status}
                                  </span>
                                </div>
                              ))}
                            </div>
                          </div>
                        )}

                        {activity.data.queue_items.length === 0 ? (
                          <p className="text-xs text-slate-400 py-1">
                            Queue is empty — no active downloads or pending imports.
                          </p>
                        ) : (
                          <div className="max-h-72 overflow-y-auto divide-y divide-[#1a2334] pr-1">
                            {activity.data.queue_items.map((item) => {
                              const qStatus = formatQueueItemStatus(item);
                              const totalSize = formatBytes(item.size_bytes);
                              const leftSize = formatBytes(item.size_left_bytes);
                              const metaParts = [
                                item.quality,
                                leftSize && totalSize && item.size_left_bytes && item.size_left_bytes > 0
                                  ? `${leftSize} left / ${totalSize}`
                                  : totalSize,
                                item.time_left && item.time_left !== '00:00:00'
                                  ? `ETA ${item.time_left}`
                                  : null,
                                item.protocol,
                                item.download_client,
                              ].filter((part): part is string => Boolean(part));

                              return (
                                <div key={item.id} className="py-2.5 first:pt-0 last:pb-0 space-y-1.5">
                                  <div className="flex items-start justify-between gap-3 text-xs">
                                    <div
                                      className="font-medium text-slate-200 truncate"
                                      title={item.title}
                                    >
                                      {item.title}
                                    </div>
                                    <div className="flex items-center gap-2 shrink-0 font-mono tabular-nums">
                                      {item.progress_percent !== null && (
                                        <span className="text-slate-400">
                                          {item.progress_percent.toFixed(0)}%
                                        </span>
                                      )}
                                      <span className={`font-medium ${qStatus.textClass}`}>
                                        {qStatus.label}
                                      </span>
                                    </div>
                                  </div>

                                  {item.progress_percent !== null && (
                                    <div className="h-1.5 w-full rounded-full bg-[#0b1019] overflow-hidden">
                                      <div
                                        className={`h-full transition-all ${qStatus.barClass}`}
                                        style={{ width: `${item.progress_percent}%` }}
                                      />
                                    </div>
                                  )}

                                  {metaParts.length > 0 && (
                                    <div className="flex items-center flex-wrap gap-x-2 gap-y-0.5 text-[11px] font-mono text-slate-400">
                                      {metaParts.map((part, idx) => (
                                        <span key={`${item.id}-meta-${idx}`} className="inline-flex items-center gap-2">
                                          {idx > 0 && <span aria-hidden="true">·</span>}
                                          <span>{part}</span>
                                        </span>
                                      ))}
                                    </div>
                                  )}

                                  {item.messages.length > 0 && (
                                    <div className="space-y-0.5 text-[11px] text-amber-300/90">
                                      {item.messages.map((msg, idx) => (
                                        <p key={`${item.id}-msg-${idx}`} className="leading-snug">
                                          {msg}
                                        </p>
                                      ))}
                                    </div>
                                  )}
                                </div>
                              );
                            })}
                          </div>
                        )}

                        {activity.data.total_queue_records > activity.data.queue_items.length && (
                          <div className="text-[11px] font-mono text-slate-500">
                            Showing first {activity.data.queue_items.length} of{' '}
                            {activity.data.total_queue_records} queued items.
                          </div>
                        )}
                      </div>
                    ) : null}
                  </div>
                )}
              </article>
            );
          })}
        </section>
      )}
    </div>
  );
}
