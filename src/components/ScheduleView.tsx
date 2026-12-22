import { useCallback, useEffect, useMemo, useState, type FormEvent } from 'react';
import {
  Plus,
  Clock,
  Pause,
  Sliders,
  Pencil,
  Trash2,
  Check,
  X,
  RefreshCw,
  Moon,
  Zap,
} from 'lucide-react';
import { api } from '../api';
import { InfoTip } from './InfoTip';
import {
  APP_THEME_BY_TYPE,
  SEARCH_TARGET_OPTIONS_BY_APP,
  formatSearchTargetLabel,
  type AppType,
  type Instance,
  type ScheduleAction,
  type ScheduleRule,
  type ScheduleRulePayload,
  type SearchTarget,
  type SelectionStrategy,
} from '../types';

interface ScheduleViewProps {
  instances: Instance[];
  onChanged: () => Promise<void>;
}

const DAY_LABELS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'] as const;
const HOUR_TICKS = [0, 4, 8, 12, 16, 20, 24] as const;

const STRATEGY_LABELS: Record<SelectionStrategy, string> = {
  random: 'Random',
  newest_first: 'Newest first',
  oldest_first: 'Oldest first',
};

interface FormState {
  name: string;
  instance_id: string; // '' = all instances
  enabled: boolean;
  days_of_week: number[];
  start_time: string;
  end_time: string;
  action: ScheduleAction;
  interval_minutes: string;
  selection_strategy: '' | SelectionStrategy;
  search_target: '' | SearchTarget;
  missing_batch_size: string;
  cutoff_batch_size: string;
  max_queue_size: string;
  hourly_search_cap: string;
  dry_run: '' | 'true' | 'false';
}

function defaultForm(): FormState {
  return {
    name: '',
    instance_id: '',
    enabled: true,
    days_of_week: [0, 1, 2, 3, 4, 5, 6],
    start_time: '23:00',
    end_time: '07:00',
    action: 'pause',
    interval_minutes: '',
    selection_strategy: '',
    search_target: '',
    missing_batch_size: '',
    cutoff_batch_size: '',
    max_queue_size: '',
    hourly_search_cap: '',
    dry_run: '',
  };
}

function formFromRule(rule: ScheduleRule): FormState {
  return {
    name: rule.name,
    instance_id: rule.instance_id !== null ? String(rule.instance_id) : '',
    enabled: rule.enabled,
    days_of_week: [...rule.days_of_week],
    start_time: rule.start_time,
    end_time: rule.end_time,
    action: rule.action,
    interval_minutes: rule.interval_minutes !== null ? String(rule.interval_minutes) : '',
    selection_strategy: rule.selection_strategy ?? '',
    search_target: rule.search_target ?? '',
    missing_batch_size: rule.missing_batch_size !== null ? String(rule.missing_batch_size) : '',
    cutoff_batch_size: rule.cutoff_batch_size !== null ? String(rule.cutoff_batch_size) : '',
    max_queue_size: rule.max_queue_size !== null ? String(rule.max_queue_size) : '',
    hourly_search_cap: rule.hourly_search_cap !== null ? String(rule.hourly_search_cap) : '',
    dry_run: rule.dry_run === null ? '' : rule.dry_run ? 'true' : 'false',
  };
}

function parseMinutes(hhmm: string): number {
  const [h, m] = hhmm.split(':').map(Number);
  if (!Number.isFinite(h) || !Number.isFinite(m)) return 0;
  return h * 60 + m;
}

function format12h(hhmm: string): string {
  const [h, m] = hhmm.split(':').map(Number);
  if (!Number.isFinite(h) || !Number.isFinite(m)) return hhmm;
  const suffix = h >= 12 ? 'PM' : 'AM';
  const hour12 = h % 12 === 0 ? 12 : h % 12;
  return `${hour12}:${String(m).padStart(2, '0')} ${suffix}`;
}

function formatDaysShort(days: number[]): string {
  const sorted = [...days].sort((a, b) => a - b);
  if (sorted.length === 7) return 'Every day';
  if (sorted.length === 5 && sorted.join(',') === '1,2,3,4,5') return 'Weekdays';
  if (sorted.length === 2 && sorted.join(',') === '0,6') return 'Weekends';
  return sorted.map((d) => DAY_LABELS[d]).join(', ');
}

function formatRuleEffect(rule: ScheduleRule, appType?: AppType): string {
  if (rule.action === 'pause') return 'Pause searching';
  const parts: string[] = [];
  if (rule.interval_minutes !== null) parts.push(`Every ${rule.interval_minutes}m`);
  if (rule.search_target !== null) {
    parts.push(
      appType
        ? formatSearchTargetLabel(appType, rule.search_target)
        : rule.search_target === 'smart_backfill'
          ? 'Smart Backfill'
          : rule.search_target,
    );
  }
  if (rule.selection_strategy !== null) parts.push(STRATEGY_LABELS[rule.selection_strategy]);
  if (rule.missing_batch_size !== null || rule.cutoff_batch_size !== null) {
    const m = rule.missing_batch_size !== null ? `${rule.missing_batch_size}m` : 'def m';
    const u = rule.cutoff_batch_size !== null ? `${rule.cutoff_batch_size}u` : 'def u';
    parts.push(`${m}/${u}`);
  }
  if (rule.max_queue_size !== null) parts.push(`Queue <= ${rule.max_queue_size}`);
  if (rule.hourly_search_cap !== null) parts.push(`Cap ${rule.hourly_search_cap}/h`);
  if (rule.dry_run !== null) parts.push(rule.dry_run ? 'Dry-Run' : 'Live search');
  return parts.length > 0 ? parts.join(' · ') : 'Override active';
}

function isRuleActiveAt(rule: ScheduleRule, dayOfWeek: number, hhmm: string): boolean {
  if (!rule.enabled || rule.days_of_week.length === 0) return false;
  const nowMin = parseMinutes(hhmm);
  const startMin = parseMinutes(rule.start_time);
  const endMin = parseMinutes(rule.end_time);
  const prevDay = (dayOfWeek + 6) % 7;

  if (startMin === endMin) {
    return rule.days_of_week.includes(dayOfWeek);
  }
  if (startMin < endMin) {
    return rule.days_of_week.includes(dayOfWeek) && nowMin >= startMin && nowMin < endMin;
  }
  return (
    (rule.days_of_week.includes(dayOfWeek) && nowMin >= startMin) ||
    (rule.days_of_week.includes(prevDay) && nowMin < endMin)
  );
}

interface TimelineSegment {
  key: string;
  rule: ScheduleRule;
  day: number;
  startMin: number;
  endMin: number;
  track: number;
}

function barClassesForRule(
  rule: ScheduleRule,
  appType: AppType | undefined,
  isSelected: boolean,
): string {
  const ring = isSelected ? 'ring-1 ring-white/70' : '';
  if (rule.action === 'pause') {
    return `bg-amber-500/20 border-amber-500/45 text-amber-200 hover:bg-amber-500/30 ${ring}`;
  }
  switch (appType) {
    case 'radarr':
      return `bg-orange-500/20 border-orange-500/45 text-orange-200 hover:bg-orange-500/30 ${ring}`;
    case 'sonarr':
      return `bg-sky-500/20 border-sky-500/45 text-sky-200 hover:bg-sky-500/30 ${ring}`;
    case 'lidarr':
      return `bg-emerald-500/20 border-emerald-500/45 text-emerald-200 hover:bg-emerald-500/30 ${ring}`;
    case 'chaptarr':
    case 'readarr':
      return `bg-violet-500/20 border-violet-500/45 text-violet-200 hover:bg-violet-500/30 ${ring}`;
    case 'whisparr':
      return `bg-pink-500/20 border-pink-500/45 text-pink-200 hover:bg-pink-500/30 ${ring}`;
    default:
      return `bg-sky-500/15 border-sky-400/40 text-sky-200 hover:bg-sky-500/25 ${ring}`;
  }
}

export function ScheduleView({ instances, onChanged }: ScheduleViewProps) {
  const [rules, setRules] = useState<ScheduleRule[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const [serverTimezone, setServerTimezone] = useState('Local');
  const [serverDay, setServerDay] = useState<number>(new Date().getDay());
  const [serverHhmm, setServerHhmm] = useState<string>(() => {
    const d = new Date();
    return `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
  });

  const [scopeFilter, setScopeFilter] = useState<string>('all'); // 'all' | 'global' | instanceId
  const [editorOpen, setEditorOpen] = useState(false);
  const [editingId, setEditingId] = useState<number | null>(null);
  const [form, setForm] = useState<FormState>(defaultForm);
  const [saving, setSaving] = useState(false);
  const [busyRuleId, setBusyRuleId] = useState<number | null>(null);
  const [confirmDeleteId, setConfirmDeleteId] = useState<number | null>(null);

  const instanceById = useMemo(() => {
    const map = new Map<number, Instance>();
    for (const inst of instances) {
      map.set(inst.id, inst);
    }
    return map;
  }, [instances]);

  const loadSchedules = useCallback(async () => {
    setError(null);
    try {
      const res = await api.getSchedules();
      setRules(res.rules);
      setServerTimezone(res.server_timezone);
      setServerDay(res.server_day_of_week);
      setServerHhmm(res.server_time_hhmm);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to load weekly schedules');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadSchedules();
    const interval = setInterval(() => {
      void loadSchedules();
    }, 30_000);
    return () => clearInterval(interval);
  }, [loadSchedules]);

  const filteredRules = useMemo(() => {
    if (scopeFilter === 'all') return rules;
    if (scopeFilter === 'global') return rules.filter((r) => r.instance_id === null);
    const idNum = Number(scopeFilter);
    return rules.filter((r) => r.instance_id === null || r.instance_id === idNum);
  }, [rules, scopeFilter]);

  // Compute timeline segments grouped by day (0..6) with non-overlapping tracks
  const segmentsByDay = useMemo(() => {
    const rawByDay: Record<number, Omit<TimelineSegment, 'track'>[]> = {
      0: [],
      1: [],
      2: [],
      3: [],
      4: [],
      5: [],
      6: [],
    };

    for (const rule of filteredRules) {
      if (!rule.enabled) continue;
      const startMin = parseMinutes(rule.start_time);
      const endMin = parseMinutes(rule.end_time);

      for (const day of rule.days_of_week) {
        if (startMin === endMin) {
          rawByDay[day].push({
            key: `${rule.id}-${day}-all`,
            rule,
            day,
            startMin: 0,
            endMin: 1440,
          });
        } else if (startMin < endMin) {
          rawByDay[day].push({
            key: `${rule.id}-${day}`,
            rule,
            day,
            startMin,
            endMin,
          });
        } else {
          // Overnight window splits across evening of `day` and morning of `(day + 1) % 7`
          rawByDay[day].push({
            key: `${rule.id}-${day}-pm`,
            rule,
            day,
            startMin,
            endMin: 1440,
          });
          const nextDay = (day + 1) % 7;
          rawByDay[nextDay].push({
            key: `${rule.id}-${day}-am`,
            rule,
            day: nextDay,
            startMin: 0,
            endMin,
          });
        }
      }
    }

    const result: Record<number, { segments: TimelineSegment[]; trackCount: number }> = {};
    for (let day = 0; day < 7; day++) {
      const sorted = rawByDay[day].sort((a, b) => a.startMin - b.startMin || b.endMin - a.endMin);
      const trackEnds: number[] = [];
      const placed: TimelineSegment[] = [];

      for (const seg of sorted) {
        let assigned = -1;
        for (let t = 0; t < trackEnds.length; t++) {
          if (seg.startMin >= trackEnds[t]) {
            assigned = t;
            trackEnds[t] = seg.endMin;
            break;
          }
        }
        if (assigned === -1) {
          assigned = trackEnds.length;
          trackEnds.push(seg.endMin);
        }
        placed.push({ ...seg, track: assigned });
      }
      result[day] = {
        segments: placed,
        trackCount: Math.max(1, trackEnds.length),
      };
    }

    return result;
  }, [filteredRules]);

  const nowPercent = (parseMinutes(serverHhmm) / 1440) * 100;

  const openCreateForm = () => {
    setEditingId(null);
    const fresh = defaultForm();
    if (scopeFilter !== 'all' && scopeFilter !== 'global') {
      fresh.instance_id = scopeFilter;
    }
    setForm(fresh);
    setEditorOpen(true);
    setError(null);
    setNotice(null);
  };

  const openEditForm = (rule: ScheduleRule) => {
    setEditingId(rule.id);
    setForm(formFromRule(rule));
    setEditorOpen(true);
    setError(null);
    setNotice(null);
  };

  const applyPresetQuietHours = () => {
    setForm({
      ...defaultForm(),
      name: 'Quiet hours',
      instance_id: '',
      days_of_week: [0, 1, 2, 3, 4, 5, 6],
      start_time: '23:00',
      end_time: '07:00',
      action: 'pause',
    });
  };

  const applyPresetShowDropNight = () => {
    const sonarrInst = instances.find((i) => i.app_type === 'sonarr');
    setForm({
      ...defaultForm(),
      name: sonarrInst ? `${sonarrInst.name} release nights` : 'Release night boost',
      instance_id: sonarrInst ? String(sonarrInst.id) : '',
      days_of_week: [0, 3],
      start_time: '20:00',
      end_time: '23:30',
      action: 'override',
      interval_minutes: '10',
      selection_strategy: 'newest_first',
      search_target: sonarrInst ? 'episode' : '',
      missing_batch_size: '4',
      cutoff_batch_size: '0',
    });
  };

  const toggleDay = (day: number) => {
    setForm((prev) => {
      const exists = prev.days_of_week.includes(day);
      const next = exists
        ? prev.days_of_week.filter((d) => d !== day)
        : [...prev.days_of_week, day].sort((a, b) => a - b);
      return { ...prev, days_of_week: next };
    });
  };

  const selectedFormInstance = form.instance_id
    ? instanceById.get(Number(form.instance_id))
    : undefined;
  const availableTargetOptions =
    selectedFormInstance &&
    !(selectedFormInstance.app_type === 'whisparr' && selectedFormInstance.whisparr_mode === 'v2')
      ? SEARCH_TARGET_OPTIONS_BY_APP[selectedFormInstance.app_type]
      : [];

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    setSaving(true);
    setError(null);
    setNotice(null);

    const parseOptNum = (raw: string): number | null => {
      const trimmed = raw.trim();
      if (!trimmed) return null;
      const n = Number(trimmed);
      return Number.isFinite(n) ? n : null;
    };

    const payload: ScheduleRulePayload = {
      name: form.name.trim(),
      instance_id: form.instance_id ? Number(form.instance_id) : null,
      enabled: form.enabled,
      days_of_week: form.days_of_week,
      start_time: form.start_time,
      end_time: form.end_time,
      action: form.action,
      interval_minutes: form.action === 'override' ? parseOptNum(form.interval_minutes) : null,
      selection_strategy:
        form.action === 'override' && form.selection_strategy ? form.selection_strategy : null,
      search_target:
        form.action === 'override' &&
        form.instance_id &&
        form.search_target &&
        availableTargetOptions.some((opt) => opt.value === form.search_target)
          ? form.search_target
          : null,
      missing_batch_size:
        form.action === 'override' ? parseOptNum(form.missing_batch_size) : null,
      cutoff_batch_size:
        form.action === 'override' ? parseOptNum(form.cutoff_batch_size) : null,
      max_queue_size: form.action === 'override' ? parseOptNum(form.max_queue_size) : null,
      hourly_search_cap:
        form.action === 'override' ? parseOptNum(form.hourly_search_cap) : null,
      dry_run:
        form.action === 'override' && form.dry_run !== ''
          ? form.dry_run === 'true'
          : null,
    };

    try {
      if (editingId !== null) {
        await api.updateSchedule(editingId, payload);
        setNotice(`Updated schedule rule "${payload.name}".`);
      } else {
        await api.createSchedule(payload);
        setNotice(`Created schedule rule "${payload.name}".`);
      }
      setEditorOpen(false);
      setEditingId(null);
      await Promise.all([loadSchedules(), onChanged()]);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to save schedule rule');
    } finally {
      setSaving(false);
    }
  };

  const handleToggleRule = async (rule: ScheduleRule) => {
    setBusyRuleId(rule.id);
    setError(null);
    try {
      await api.toggleSchedule(rule.id);
      await Promise.all([loadSchedules(), onChanged()]);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to toggle rule');
    } finally {
      setBusyRuleId(null);
    }
  };

  const handleDeleteRule = async (rule: ScheduleRule) => {
    setBusyRuleId(rule.id);
    setError(null);
    try {
      await api.deleteSchedule(rule.id);
      if (editingId === rule.id) {
        setEditorOpen(false);
        setEditingId(null);
      }
      setConfirmDeleteId(null);
      setNotice(`Deleted schedule rule "${rule.name}".`);
      await Promise.all([loadSchedules(), onChanged()]);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to delete rule');
    } finally {
      setBusyRuleId(null);
    }
  };

  const isOvernightForm =
    form.start_time &&
    form.end_time &&
    parseMinutes(form.start_time) > parseMinutes(form.end_time);
  const isAllDayForm =
    form.start_time &&
    form.end_time &&
    parseMinutes(form.start_time) === parseMinutes(form.end_time);

  return (
    <div className="space-y-5">
      {/* Top Toolbar */}
      <section className="rounded-lg bg-[#111722] border border-[#1f293b] p-4 flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-3 text-xs text-slate-300">
          <div className="inline-flex items-center gap-1.5 font-mono tabular-nums">
            <Clock className="w-3.5 h-3.5 text-sky-400" aria-hidden="true" />
            <span className="text-slate-100 font-medium">
              {DAY_LABELS[serverDay]} · {format12h(serverHhmm)}
            </span>
            <span className="text-slate-500">({serverTimezone})</span>
            <InfoTip
              label="Server schedule clock"
              text="Weekly rules run using your container's local timezone (set via the TZ environment variable in Docker/Unraid)."
            />
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2.5">
          <select
            aria-label="Filter schedule rules by instance"
            value={scopeFilter}
            onChange={(e) => setScopeFilter(e.target.value)}
            className="rounded-md bg-[#0b1019] border border-[#28354d] px-3 py-1.5 text-xs text-slate-100 focus:outline-none focus:border-sky-400"
          >
            <option value="all">All rules ({rules.length})</option>
            <option value="global">Global rules only</option>
            {instances.map((inst) => (
              <option key={inst.id} value={String(inst.id)}>
                {inst.name} (+ global)
              </option>
            ))}
          </select>

          <button
            type="button"
            onClick={() => void loadSchedules()}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-md bg-[#172030] border border-[#2b3952] text-xs font-medium text-slate-200 hover:bg-[#1e2a3f] whitespace-nowrap shrink-0"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
            Refresh
          </button>

          <button
            type="button"
            onClick={openCreateForm}
            className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-md bg-sky-500 text-slate-950 text-xs font-semibold hover:bg-sky-400 transition-colors whitespace-nowrap shrink-0"
          >
            <Plus className="w-3.5 h-3.5" />
            New Rule
          </button>
        </div>
      </section>

      {error && (
        <div className="rounded-md border border-rose-500/30 bg-rose-500/10 px-4 py-2.5 text-sm text-rose-200">
          {error}
        </div>
      )}
      {notice && (
        <div className="rounded-md border border-emerald-500/30 bg-emerald-500/10 px-4 py-2.5 text-sm text-emerald-200">
          {notice}
        </div>
      )}

      {/* Rule Editor Panel */}
      {editorOpen && (
        <section className="rounded-lg bg-[#111722] border border-sky-500/35 p-5 space-y-5">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <h2 className="text-sm font-semibold text-slate-100">
                {editingId !== null ? 'Edit Schedule Rule' : 'New Weekly Schedule Rule'}
              </h2>
              <p className="text-xs text-slate-400 mt-0.5">
                Outside scheduled windows, every instance automatically uses its normal default settings.
              </p>
            </div>

            {editingId === null && (
              <div className="flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  onClick={applyPresetQuietHours}
                  className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-md bg-[#172030] border border-[#2b3952] text-xs font-medium text-amber-300 hover:bg-[#1e2a3f] whitespace-nowrap shrink-0"
                >
                  <Moon className="w-3.5 h-3.5" />
                  Preset: Quiet hours
                </button>
                <button
                  type="button"
                  onClick={applyPresetShowDropNight}
                  className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-md bg-[#172030] border border-[#2b3952] text-xs font-medium text-sky-300 hover:bg-[#1e2a3f] whitespace-nowrap shrink-0"
                >
                  <Zap className="w-3.5 h-3.5" />
                  Preset: Release night boost
                </button>
              </div>
            )}
          </div>

          <form onSubmit={handleSubmit} className="space-y-5">
            <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
              <label className="space-y-1.5">
                <span className="text-xs font-medium text-slate-300">Rule name</span>
                <input
                  type="text"
                  required
                  value={form.name}
                  onChange={(e) => setForm((f) => ({ ...f, name: e.target.value }))}
                  placeholder="e.g. Quiet hours or Sonarr drop nights"
                  className="w-full rounded-md bg-[#0b1019] border border-[#28354d] px-3 py-2 text-sm text-slate-100 placeholder:text-slate-500 focus:outline-none focus:border-sky-400"
                />
              </label>

              <label className="space-y-1.5">
                <span className="inline-flex items-center gap-1 text-xs font-medium text-slate-300">
                  Applies to
                  <InfoTip
                    label="Rule scope"
                    text="Instance-specific rules override All-instances rules if their time windows overlap."
                  />
                </span>
                <select
                  value={form.instance_id}
                  onChange={(e) => {
                    const nextId = e.target.value;
                    const nextInst = nextId ? instanceById.get(Number(nextId)) : undefined;
                    const nextOpts = nextInst
                      ? SEARCH_TARGET_OPTIONS_BY_APP[nextInst.app_type]
                      : [];
                    setForm((f) => ({
                      ...f,
                      instance_id: nextId,
                      search_target:
                        nextInst &&
                        f.search_target &&
                        nextOpts.some((opt) => opt.value === f.search_target)
                          ? f.search_target
                          : '',
                    }));
                  }}
                  className="w-full rounded-md bg-[#0b1019] border border-[#28354d] px-3 py-2 text-sm text-slate-100 focus:outline-none focus:border-sky-400"
                >
                  <option value="">All instances</option>
                  {instances.map((inst) => (
                    <option key={inst.id} value={String(inst.id)}>
                      {inst.name} ({inst.app_type})
                    </option>
                  ))}
                </select>
              </label>

              <div className="space-y-1.5">
                <span className="block text-xs font-medium text-slate-300">Action</span>
                <div className="grid grid-cols-2 p-1 rounded-md bg-[#0b1019] border border-[#28354d]">
                  <button
                    type="button"
                    onClick={() => setForm((f) => ({ ...f, action: 'pause' }))}
                    className={`inline-flex items-center justify-center gap-1.5 px-2.5 py-1.5 rounded text-xs font-medium transition-colors whitespace-nowrap ${
                      form.action === 'pause'
                        ? 'bg-amber-500/20 text-amber-300'
                        : 'text-slate-400 hover:text-slate-200'
                    }`}
                  >
                    <Pause className="w-3.5 h-3.5" />
                    Pause searching
                  </button>
                  <button
                    type="button"
                    onClick={() => setForm((f) => ({ ...f, action: 'override' }))}
                    className={`inline-flex items-center justify-center gap-1.5 px-2.5 py-1.5 rounded text-xs font-medium transition-colors whitespace-nowrap ${
                      form.action === 'override'
                        ? 'bg-sky-500/20 text-sky-300'
                        : 'text-slate-400 hover:text-slate-200'
                    }`}
                  >
                    <Sliders className="w-3.5 h-3.5" />
                    Override settings
                  </button>
                </div>
              </div>
            </div>

            {/* Days + Time Window */}
            <div className="grid grid-cols-1 lg:grid-cols-12 gap-4 items-end">
              <div className="lg:col-span-6 space-y-1.5">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-xs font-medium text-slate-300">Days of week</span>
                  <div className="flex items-center gap-2 text-[11px] text-slate-400">
                    <button
                      type="button"
                      onClick={() => setForm((f) => ({ ...f, days_of_week: [1, 2, 3, 4, 5] }))}
                      className="hover:text-sky-300 transition-colors"
                    >
                      Weekdays
                    </button>
                    <span aria-hidden="true">·</span>
                    <button
                      type="button"
                      onClick={() => setForm((f) => ({ ...f, days_of_week: [0, 6] }))}
                      className="hover:text-sky-300 transition-colors"
                    >
                      Weekends
                    </button>
                    <span aria-hidden="true">·</span>
                    <button
                      type="button"
                      onClick={() =>
                        setForm((f) => ({ ...f, days_of_week: [0, 1, 2, 3, 4, 5, 6] }))
                      }
                      className="hover:text-sky-300 transition-colors"
                    >
                      Every day
                    </button>
                  </div>
                </div>
                <div className="grid grid-cols-7 gap-1.5">
                  {DAY_LABELS.map((label, idx) => {
                    const active = form.days_of_week.includes(idx);
                    return (
                      <button
                        key={label}
                        type="button"
                        onClick={() => toggleDay(idx)}
                        className={`py-2 rounded-md border text-xs font-medium transition-colors whitespace-nowrap ${
                          active
                            ? 'bg-sky-500/20 border-sky-400/50 text-sky-200'
                            : 'bg-[#0b1019] border-[#28354d] text-slate-400 hover:text-slate-200'
                        }`}
                      >
                        {label}
                      </button>
                    );
                  })}
                </div>
              </div>

              <label className="lg:col-span-3 space-y-1.5">
                <span className="text-xs font-medium text-slate-300">Start time</span>
                <input
                  type="time"
                  required
                  value={form.start_time}
                  onChange={(e) => setForm((f) => ({ ...f, start_time: e.target.value }))}
                  className="w-full rounded-md bg-[#0b1019] border border-[#28354d] px-3 py-2 text-sm font-mono text-slate-100 focus:outline-none focus:border-sky-400"
                />
              </label>

              <label className="lg:col-span-3 space-y-1.5">
                <span className="inline-flex items-center gap-1 text-xs font-medium text-slate-300">
                  End time
                  <InfoTip
                    label="Overnight & all-day windows"
                    text="If End time is earlier than Start time (e.g. 23:00 to 07:00), the window crosses midnight into the next morning. Setting both equal covers the entire 24-hour day."
                  />
                </span>
                <input
                  type="time"
                  required
                  value={form.end_time}
                  onChange={(e) => setForm((f) => ({ ...f, end_time: e.target.value }))}
                  className="w-full rounded-md bg-[#0b1019] border border-[#28354d] px-3 py-2 text-sm font-mono text-slate-100 focus:outline-none focus:border-sky-400"
                />
              </label>
            </div>

            {(isOvernightForm || isAllDayForm) && (
              <p className="text-xs text-slate-400">
                {isOvernightForm
                  ? `Overnight window: starts at ${format12h(form.start_time)} on selected days and continues until ${format12h(form.end_time)} the following morning.`
                  : 'All-day window: active for the full 24 hours on selected days.'}
              </p>
            )}

            {/* Override Fields */}
            {form.action === 'override' && (
              <div className="pt-4 border-t border-[#1f293b] space-y-3">
                <div className="flex items-center gap-1.5">
                  <h3 className="text-xs font-semibold text-slate-200">
                    Temporary Setting Overrides
                  </h3>
                  <span className="text-xs text-slate-500">
                    (leave any field blank to keep the instance&apos;s normal default)
                  </span>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3.5">
                  <label className="space-y-1">
                    <span className="text-xs font-medium text-slate-400">Interval (min)</span>
                    <input
                      type="number"
                      min={1}
                      max={10080}
                      value={form.interval_minutes}
                      onChange={(e) =>
                        setForm((f) => ({ ...f, interval_minutes: e.target.value }))
                      }
                      placeholder="Keep default"
                      className="w-full rounded-md bg-[#0b1019] border border-[#28354d] px-3 py-2 text-sm font-mono text-slate-100 placeholder:text-slate-600 focus:outline-none focus:border-sky-400"
                    />
                  </label>

                  <label className="space-y-1">
                    <span className="text-xs font-medium text-slate-400">Selection strategy</span>
                    <select
                      value={form.selection_strategy}
                      onChange={(e) =>
                        setForm((f) => ({
                          ...f,
                          selection_strategy: e.target.value as '' | SelectionStrategy,
                        }))
                      }
                      className="w-full rounded-md bg-[#0b1019] border border-[#28354d] px-3 py-2 text-sm text-slate-100 focus:outline-none focus:border-sky-400"
                    >
                      <option value="">Keep default</option>
                      <option value="newest_first">Newest first</option>
                      <option value="oldest_first">Oldest first</option>
                      <option value="random">Random</option>
                    </select>
                  </label>

                  <label className="space-y-1">
                    <span className="inline-flex items-center gap-1 text-xs font-medium text-slate-400">
                      Search target
                      <InfoTip
                        label="Search target override"
                        text="Temporarily switch what this instance searches during this window — for example, run Sonarr in Episodes mode on show drop nights and Smart Backfill the rest of the week. Choose a specific instance above to enable."
                      />
                    </span>
                    <select
                      value={form.search_target}
                      disabled={!selectedFormInstance || availableTargetOptions.length <= 1}
                      onChange={(e) =>
                        setForm((f) => ({
                          ...f,
                          search_target: e.target.value as '' | SearchTarget,
                        }))
                      }
                      className="w-full rounded-md bg-[#0b1019] border border-[#28354d] px-3 py-2 text-sm text-slate-100 focus:outline-none focus:border-sky-400 disabled:opacity-55"
                    >
                      {!selectedFormInstance ? (
                        <option value="">Pick an instance first</option>
                      ) : availableTargetOptions.length <= 1 ? (
                        <option value="">Default only</option>
                      ) : (
                        <>
                          <option value="">Keep default</option>
                          {availableTargetOptions.map((opt) => (
                            <option key={opt.value} value={opt.value}>
                              {opt.shortLabel}
                            </option>
                          ))}
                        </>
                      )}
                    </select>
                  </label>

                  <label className="space-y-1">
                    <span className="text-xs font-medium text-slate-400">Missing batch size</span>
                    <input
                      type="number"
                      min={0}
                      max={100}
                      value={form.missing_batch_size}
                      onChange={(e) =>
                        setForm((f) => ({ ...f, missing_batch_size: e.target.value }))
                      }
                      placeholder="Keep default"
                      className="w-full rounded-md bg-[#0b1019] border border-[#28354d] px-3 py-2 text-sm font-mono text-slate-100 placeholder:text-slate-600 focus:outline-none focus:border-sky-400"
                    />
                  </label>

                  <label className="space-y-1">
                    <span className="text-xs font-medium text-slate-400">Upgrade batch size</span>
                    <input
                      type="number"
                      min={0}
                      max={100}
                      value={form.cutoff_batch_size}
                      onChange={(e) =>
                        setForm((f) => ({ ...f, cutoff_batch_size: e.target.value }))
                      }
                      placeholder="Keep default"
                      className="w-full rounded-md bg-[#0b1019] border border-[#28354d] px-3 py-2 text-sm font-mono text-slate-100 placeholder:text-slate-600 focus:outline-none focus:border-sky-400"
                    />
                  </label>

                  <label className="space-y-1">
                    <span className="text-xs font-medium text-slate-400">Max queue size</span>
                    <input
                      type="number"
                      min={0}
                      max={1000}
                      value={form.max_queue_size}
                      onChange={(e) =>
                        setForm((f) => ({ ...f, max_queue_size: e.target.value }))
                      }
                      placeholder="Keep default"
                      className="w-full rounded-md bg-[#0b1019] border border-[#28354d] px-3 py-2 text-sm font-mono text-slate-100 placeholder:text-slate-600 focus:outline-none focus:border-sky-400"
                    />
                  </label>

                  <label className="space-y-1">
                    <span className="text-xs font-medium text-slate-400">Hourly search cap</span>
                    <input
                      type="number"
                      min={0}
                      max={1000}
                      value={form.hourly_search_cap}
                      onChange={(e) =>
                        setForm((f) => ({ ...f, hourly_search_cap: e.target.value }))
                      }
                      placeholder="Keep default"
                      className="w-full rounded-md bg-[#0b1019] border border-[#28354d] px-3 py-2 text-sm font-mono text-slate-100 placeholder:text-slate-600 focus:outline-none focus:border-sky-400"
                    />
                  </label>

                  <label className="space-y-1">
                    <span className="text-xs font-medium text-slate-400">Search mode</span>
                    <select
                      value={form.dry_run}
                      onChange={(e) =>
                        setForm((f) => ({
                          ...f,
                          dry_run: e.target.value as '' | 'true' | 'false',
                        }))
                      }
                      className="w-full rounded-md bg-[#0b1019] border border-[#28354d] px-3 py-2 text-sm text-slate-100 focus:outline-none focus:border-sky-400"
                    >
                      <option value="">Keep default</option>
                      <option value="false">Live search</option>
                      <option value="true">Dry-Run</option>
                    </select>
                  </label>
                </div>
              </div>
            )}

            <div className="flex items-center justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={() => {
                  setEditorOpen(false);
                  setEditingId(null);
                }}
                className="px-3.5 py-2 rounded-md bg-[#172030] border border-[#2b3952] text-xs font-medium text-slate-300 hover:bg-[#1e2a3f] whitespace-nowrap shrink-0"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={saving}
                className="inline-flex items-center gap-1.5 px-4 py-2 rounded-md bg-sky-500 text-slate-950 text-xs font-semibold hover:bg-sky-400 transition-colors whitespace-nowrap shrink-0 disabled:opacity-50"
              >
                <Check className="w-3.5 h-3.5" />
                {saving
                  ? 'Saving...'
                  : editingId !== null
                    ? 'Save Changes'
                    : 'Create Rule'}
              </button>
            </div>
          </form>
        </section>
      )}

      {/* Visual Weekly Timeline */}
      <section className="rounded-lg bg-[#111722] border border-[#1f293b] overflow-hidden">
        <div className="px-4 py-3 border-b border-[#1f293b] bg-[#0e1420] flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-baseline gap-2">
            <h2 className="text-sm font-semibold text-slate-100">Weekly Timeline</h2>
            <span className="text-xs text-slate-400">
              Unshaded hours run normal instance defaults
            </span>
          </div>
          <div className="flex items-center gap-4 text-xs text-slate-400">
            <span className="inline-flex items-center gap-1.5">
              <span className="w-2.5 h-2.5 rounded-sm bg-amber-500/35 border border-amber-500/60" />
              Pause window
            </span>
            <span className="inline-flex items-center gap-1.5">
              <span className="w-2.5 h-2.5 rounded-sm bg-sky-500/30 border border-sky-400/60" />
              Override window
            </span>
          </div>
        </div>

        <div className="p-4 overflow-x-auto">
          <div className="min-w-[680px]">
            {/* Hour Header */}
            <div className="flex items-center mb-2">
              <div className="w-14 shrink-0" />
              <div className="relative flex-1 h-4 text-[11px] font-mono tabular-nums text-slate-500">
                {HOUR_TICKS.map((hour) => {
                  const pct = (hour / 24) * 100;
                  const label =
                    hour === 0 || hour === 24
                      ? '12a'
                      : hour === 12
                        ? '12p'
                        : hour < 12
                          ? `${hour}a`
                          : `${hour - 12}p`;
                  return (
                    <span
                      key={hour}
                      style={{ left: `${pct}%` }}
                      className={`absolute top-0 ${
                        hour === 0
                          ? 'translate-x-0'
                          : hour === 24
                            ? '-translate-x-full'
                            : '-translate-x-1/2'
                      }`}
                    >
                      {label}
                    </span>
                  );
                })}
              </div>
            </div>

            {/* 7 Day Rows */}
            <div className="divide-y divide-[#1a2232] border-y border-[#1f293b]">
              {DAY_LABELS.map((dayLabel, dayIdx) => {
                const { segments, trackCount } = segmentsByDay[dayIdx];
                const isToday = dayIdx === serverDay;
                const rowHeightPx = Math.max(36, trackCount * 26 + 10);

                return (
                  <div
                    key={dayLabel}
                    className={`flex items-stretch ${isToday ? 'bg-sky-500/[0.04]' : ''}`}
                  >
                    <div
                      className={`w-14 shrink-0 pr-3 flex items-center text-xs font-medium ${
                        isToday ? 'text-sky-300' : 'text-slate-400'
                      }`}
                    >
                      {dayLabel}
                    </div>

                    <div
                      className="relative flex-1 bg-[#0b1019]/70"
                      style={{ height: `${rowHeightPx}px` }}
                    >
                      {/* Vertical 4-hour guides */}
                      {HOUR_TICKS.slice(1, -1).map((hour) => (
                        <div
                          key={hour}
                          style={{ left: `${(hour / 24) * 100}%` }}
                          className="absolute inset-y-0 w-px bg-[#1a2335] pointer-events-none"
                        />
                      ))}

                      {/* Current time marker on today's row */}
                      {isToday && (
                        <div
                          style={{ left: `${nowPercent}%` }}
                          title={`Current server time: ${format12h(serverHhmm)}`}
                          className="absolute inset-y-0 w-0.5 bg-sky-400 z-20 pointer-events-none"
                        />
                      )}

                      {/* Rule segments */}
                      {segments.map((seg) => {
                        const leftPct = (seg.startMin / 1440) * 100;
                        const widthPct = Math.max(1.2, ((seg.endMin - seg.startMin) / 1440) * 100);
                        const inst =
                          seg.rule.instance_id !== null
                            ? instanceById.get(seg.rule.instance_id)
                            : undefined;
                        const barStyle = barClassesForRule(
                          seg.rule,
                          inst?.app_type,
                          editingId === seg.rule.id && editorOpen,
                        );
                        const topPx = 5 + seg.track * 26;

                        return (
                          <button
                            key={seg.key}
                            type="button"
                            onClick={() => openEditForm(seg.rule)}
                            title={`${seg.rule.name} (${seg.rule.instance_name ?? 'All instances'}) · ${format12h(seg.rule.start_time)} – ${format12h(seg.rule.end_time)} · ${formatRuleEffect(seg.rule, inst?.app_type)}`}
                            style={{
                              left: `${leftPct}%`,
                              width: `${widthPct}%`,
                              top: `${topPx}px`,
                            }}
                            className={`absolute h-[22px] rounded border px-1.5 text-[11px] font-medium truncate text-left transition-colors z-10 ${barStyle}`}
                          >
                            {seg.rule.instance_name ? `${seg.rule.instance_name}: ` : ''}
                            {seg.rule.name}
                          </button>
                        );
                      })}
                    </div>
                  </div>
                );
              })}
            </div>
          </div>
        </div>
      </section>

      {/* Configured Rules Table */}
      <section className="rounded-lg bg-[#111722] border border-[#1f293b] overflow-hidden">
        <div className="px-4 py-3 border-b border-[#1f293b] bg-[#0e1420] flex items-center justify-between gap-2">
          <h2 className="text-sm font-semibold text-slate-100">Schedule Rules</h2>
          <span className="text-xs font-mono tabular-nums text-slate-400">
            {filteredRules.length} {filteredRules.length === 1 ? 'rule' : 'rules'}
          </span>
        </div>

        {filteredRules.length === 0 ? (
          <div className="px-6 py-12 text-center space-y-3">
            <p className="text-sm text-slate-300">No weekly schedule rules configured yet.</p>
            <p className="text-xs text-slate-500 max-w-md mx-auto">
              All enabled instances currently run 24/7 using their default intervals and strategies. Create a rule to add quiet hours or boost searches on release nights.
            </p>
            <div className="pt-1 flex items-center justify-center gap-2">
              <button
                type="button"
                onClick={() => {
                  openCreateForm();
                  applyPresetQuietHours();
                }}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-md bg-[#172030] border border-[#2b3952] text-xs font-medium text-amber-300 hover:bg-[#1e2a3f]"
              >
                <Moon className="w-3.5 h-3.5" />
                Add Quiet Hours
              </button>
              <button
                type="button"
                onClick={() => {
                  openCreateForm();
                  applyPresetShowDropNight();
                }}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-md bg-[#172030] border border-[#2b3952] text-xs font-medium text-sky-300 hover:bg-[#1e2a3f]"
              >
                <Zap className="w-3.5 h-3.5" />
                Add Release Night Boost
              </button>
            </div>
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse text-sm">
              <thead>
                <tr className="border-b border-[#1f293b] bg-[#0e1420]/60 text-xs font-medium text-slate-400">
                  <th className="py-2.5 px-4">Rule</th>
                  <th className="py-2.5 px-4">Applies To</th>
                  <th className="py-2.5 px-4">Window</th>
                  <th className="py-2.5 px-4">Behavior</th>
                  <th className="py-2.5 px-4 text-right">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#1f293b]">
                {filteredRules.map((rule) => {
                  const inst =
                    rule.instance_id !== null ? instanceById.get(rule.instance_id) : undefined;
                  const scopeColor = inst
                    ? APP_THEME_BY_TYPE[inst.app_type].accentText
                    : 'text-slate-300';
                  const activeNow = isRuleActiveAt(rule, serverDay, serverHhmm);
                  const isBusy = busyRuleId === rule.id;
                  const confirmingDelete = confirmDeleteId === rule.id;

                  return (
                    <tr
                      key={rule.id}
                      className={`hover:bg-[#151d2b]/70 transition-colors align-middle ${
                        !rule.enabled ? 'opacity-55' : ''
                      }`}
                    >
                      <td className="py-3 px-4">
                        <div className="font-medium text-slate-100">{rule.name}</div>
                        <div className="text-xs mt-0.5 flex items-center gap-1.5">
                          <span className={rule.enabled ? 'text-emerald-400' : 'text-slate-500'}>
                            {rule.enabled ? 'Enabled' : 'Disabled'}
                          </span>
                          {activeNow && (
                            <>
                              <span className="text-slate-600" aria-hidden="true">
                                ·
                              </span>
                              <span
                                className={
                                  rule.action === 'pause'
                                    ? 'text-amber-400 font-medium'
                                    : 'text-sky-400 font-medium'
                                }
                              >
                                Active now
                              </span>
                            </>
                          )}
                        </div>
                      </td>

                      <td className={`py-3 px-4 text-xs font-medium whitespace-nowrap ${scopeColor}`}>
                        {rule.instance_name ?? 'All instances'}
                      </td>

                      <td className="py-3 px-4 text-xs whitespace-nowrap">
                        <div className="text-slate-200">{formatDaysShort(rule.days_of_week)}</div>
                        <div className="font-mono tabular-nums text-slate-400 mt-0.5">
                          {parseMinutes(rule.start_time) === parseMinutes(rule.end_time)
                            ? 'All day (24h)'
                            : `${format12h(rule.start_time)} – ${format12h(rule.end_time)}`}
                        </div>
                      </td>

                      <td className="py-3 px-4 text-xs">
                        <span
                          className={
                            rule.action === 'pause'
                              ? 'text-amber-300 font-medium'
                              : 'text-slate-200'
                          }
                        >
                          {formatRuleEffect(rule, inst?.app_type)}
                        </span>
                      </td>

                      <td className="py-3 px-4 text-right whitespace-nowrap">
                        <div className="inline-flex items-center gap-1.5">
                          <button
                            type="button"
                            disabled={isBusy}
                            onClick={() => void handleToggleRule(rule)}
                            className="px-2.5 py-1 rounded-md bg-[#172030] border border-[#2b3952] text-xs font-medium text-slate-300 hover:bg-[#1e2a3f] whitespace-nowrap shrink-0 disabled:opacity-50"
                          >
                            {rule.enabled ? 'Disable' : 'Enable'}
                          </button>

                          <button
                            type="button"
                            disabled={isBusy}
                            onClick={() => openEditForm(rule)}
                            className="inline-flex items-center gap-1 px-2.5 py-1 rounded-md bg-[#172030] border border-[#2b3952] text-xs font-medium text-slate-200 hover:bg-[#1e2a3f] whitespace-nowrap shrink-0"
                          >
                            <Pencil className="w-3 h-3" />
                            Edit
                          </button>

                          {confirmingDelete ? (
                            <span className="inline-flex items-center gap-1">
                              <button
                                type="button"
                                disabled={isBusy}
                                onClick={() => void handleDeleteRule(rule)}
                                className="inline-flex items-center gap-1 px-2 py-1 rounded-md bg-rose-500/20 border border-rose-500/40 text-xs font-medium text-rose-200 hover:bg-rose-500/30 whitespace-nowrap shrink-0"
                              >
                                <Check className="w-3 h-3" />
                                Delete
                              </button>
                              <button
                                type="button"
                                onClick={() => setConfirmDeleteId(null)}
                                className="p-1 rounded-md bg-[#172030] border border-[#2b3952] text-slate-400 hover:text-white"
                                aria-label="Cancel delete"
                              >
                                <X className="w-3 h-3" />
                              </button>
                            </span>
                          ) : (
                            <button
                              type="button"
                              disabled={isBusy}
                              onClick={() => setConfirmDeleteId(rule.id)}
                              className="p-1.5 rounded-md bg-rose-500/10 border border-rose-500/30 text-rose-300 hover:bg-rose-500/20"
                              aria-label={`Delete ${rule.name}`}
                            >
                              <Trash2 className="w-3.5 h-3.5" />
                            </button>
                          )}
                        </div>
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
