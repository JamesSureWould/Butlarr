import {
  ALLOWED_SEARCH_TARGETS_BY_APP,
  type ActiveScheduleSummary,
  type InstanceRecord,
  type ScheduleRule,
  type SearchTarget,
  type SelectionStrategy,
} from './types.ts';

export interface EvaluatedSchedule {
  rule: ScheduleRule | null;
  paused: boolean;
  effectiveInstance: InstanceRecord;
  summary: ActiveScheduleSummary | null;
  endsAtMs: number | null;
}

const STRATEGY_LABELS: Record<SelectionStrategy, string> = {
  random: 'Random',
  newest_first: 'Newest first',
  oldest_first: 'Oldest first',
};

const TARGET_LABELS: Record<SearchTarget, string> = {
  movie: 'Movies',
  episode: 'Episodes',
  season: 'Seasons',
  series: 'Whole Series',
  smart_backfill: 'Smart Backfill',
  album: 'Albums',
  songs: 'Missing songs',
  artist: 'Artists',
  book: 'Books',
  ebooks: 'Ebooks only',
  audiobooks: 'Audiobooks only',
  author: 'Authors',
  both: 'Movies & scenes',
  scenes: 'Scenes only',
  movies: 'Movies only',
};

export function parseTimeToMinutes(hhmm: string): number {
  const [hStr, mStr] = hhmm.split(':');
  const h = Number(hStr);
  const m = Number(mStr);
  if (!Number.isInteger(h) || !Number.isInteger(m)) return 0;
  return h * 60 + m;
}

/**
 * Checks whether a weekly schedule rule is active at the given local timestamp,
 * handling same-day windows, all-day windows (start === end), and overnight
 * windows crossing midnight (start > end).
 */
export function matchRuleAtTime(
  rule: ScheduleRule,
  now: Date,
): { active: boolean; endsAtMs: number | null } {
  if (!rule.enabled || rule.days_of_week.length === 0) {
    return { active: false, endsAtMs: null };
  }

  const day = now.getDay(); // 0=Sun .. 6=Sat
  const prevDay = (day + 6) % 7;
  const nowMinutes = now.getHours() * 60 + now.getMinutes();
  const startMin = parseTimeToMinutes(rule.start_time);
  const endMin = parseTimeToMinutes(rule.end_time);

  // All-day window for selected days
  if (startMin === endMin) {
    if (!rule.days_of_week.includes(day)) {
      return { active: false, endsAtMs: null };
    }
    const endDate = new Date(
      now.getFullYear(),
      now.getMonth(),
      now.getDate() + 1,
      0,
      0,
      0,
      0,
    );
    return { active: true, endsAtMs: endDate.getTime() };
  }

  // Same-day window (e.g. 09:00 -> 17:00)
  if (startMin < endMin) {
    if (
      rule.days_of_week.includes(day) &&
      nowMinutes >= startMin &&
      nowMinutes < endMin
    ) {
      const endDate = new Date(
        now.getFullYear(),
        now.getMonth(),
        now.getDate(),
        Math.floor(endMin / 60),
        endMin % 60,
        0,
        0,
      );
      return { active: true, endsAtMs: endDate.getTime() };
    }
    return { active: false, endsAtMs: null };
  }

  // Overnight window crossing midnight (e.g. 22:00 -> 06:00)
  if (rule.days_of_week.includes(day) && nowMinutes >= startMin) {
    const endDate = new Date(
      now.getFullYear(),
      now.getMonth(),
      now.getDate() + 1,
      Math.floor(endMin / 60),
      endMin % 60,
      0,
      0,
    );
    return { active: true, endsAtMs: endDate.getTime() };
  }

  if (rule.days_of_week.includes(prevDay) && nowMinutes < endMin) {
    const endDate = new Date(
      now.getFullYear(),
      now.getMonth(),
      now.getDate(),
      Math.floor(endMin / 60),
      endMin % 60,
      0,
      0,
    );
    return { active: true, endsAtMs: endDate.getTime() };
  }

  return { active: false, endsAtMs: null };
}

export function formatRuleEffectSummary(rule: ScheduleRule): string {
  if (rule.action === 'pause') {
    return 'Paused by schedule';
  }
  const parts: string[] = [];
  if (rule.interval_minutes !== null) {
    parts.push(`Every ${rule.interval_minutes}m`);
  }
  if (rule.selection_strategy !== null) {
    parts.push(STRATEGY_LABELS[rule.selection_strategy]);
  }
  if (rule.search_target !== null) {
    parts.push(TARGET_LABELS[rule.search_target] ?? rule.search_target);
  }
  if (rule.missing_batch_size !== null || rule.cutoff_batch_size !== null) {
    const m = rule.missing_batch_size !== null ? `${rule.missing_batch_size}m` : 'default m';
    const u = rule.cutoff_batch_size !== null ? `${rule.cutoff_batch_size}u` : 'default u';
    parts.push(`${m}/${u}`);
  }
  if (rule.max_queue_size !== null) {
    parts.push(`Queue <= ${rule.max_queue_size}`);
  }
  if (rule.hourly_search_cap !== null) {
    parts.push(`Cap ${rule.hourly_search_cap}/h`);
  }
  if (rule.dry_run !== null) {
    parts.push(rule.dry_run ? 'Dry-Run' : 'Live search');
  }
  return parts.length > 0 ? parts.join(' · ') : 'Active override';
}

/**
 * Evaluates all enabled schedule rules for an instance at `now`.
 * Precedence:
 *  1. Instance-specific rules beat global ("All instances") rules.
 *  2. Within the same scope, a 'pause' rule takes safety precedence over 'override'.
 *  3. Most recently updated rule wins ties.
 */
export function evaluateInstanceSchedule(
  instance: InstanceRecord,
  rules: ScheduleRule[],
  now: Date = new Date(),
): EvaluatedSchedule {
  const matches: { rule: ScheduleRule; endsAtMs: number | null }[] = [];

  for (const rule of rules) {
    if (!rule.enabled) continue;
    if (rule.instance_id !== null && rule.instance_id !== instance.id) continue;
    const result = matchRuleAtTime(rule, now);
    if (result.active) {
      matches.push({ rule, endsAtMs: result.endsAtMs });
    }
  }

  if (matches.length === 0) {
    return {
      rule: null,
      paused: false,
      effectiveInstance: instance,
      summary: null,
      endsAtMs: null,
    };
  }

  matches.sort((a, b) => {
    const aSpecific = a.rule.instance_id !== null ? 1 : 0;
    const bSpecific = b.rule.instance_id !== null ? 1 : 0;
    if (aSpecific !== bSpecific) return bSpecific - aSpecific;

    const aPause = a.rule.action === 'pause' ? 1 : 0;
    const bPause = b.rule.action === 'pause' ? 1 : 0;
    if (aPause !== bPause) return bPause - aPause;

    return b.rule.id - a.rule.id;
  });

  const winner = matches[0];
  const rule = winner.rule;

  let resolvedSearchTarget = instance.search_target;
  if (
    rule.action === 'override' &&
    rule.search_target !== null &&
    (ALLOWED_SEARCH_TARGETS_BY_APP[instance.app_type] as readonly string[]).includes(
      rule.search_target,
    )
  ) {
    resolvedSearchTarget = rule.search_target;
  }

  const effectiveInstance: InstanceRecord =
    rule.action === 'override'
      ? {
          ...instance,
          interval_minutes: rule.interval_minutes ?? instance.interval_minutes,
          selection_strategy: rule.selection_strategy ?? instance.selection_strategy,
          search_target: resolvedSearchTarget,
          sonarr_search_mode:
            resolvedSearchTarget === 'season'
              ? 'season'
              : resolvedSearchTarget === 'episode'
                ? 'episode'
                : instance.sonarr_search_mode,
          missing_batch_size: rule.missing_batch_size ?? instance.missing_batch_size,
          cutoff_batch_size: rule.cutoff_batch_size ?? instance.cutoff_batch_size,
          max_queue_size: rule.max_queue_size ?? instance.max_queue_size,
          hourly_search_cap: rule.hourly_search_cap ?? instance.hourly_search_cap,
          dry_run: rule.dry_run !== null ? rule.dry_run : instance.dry_run,
        }
      : instance;

  const endsAtIso =
    winner.endsAtMs !== null
      ? new Date(winner.endsAtMs).toISOString().replace(/\.\d{3}Z$/, 'Z')
      : null;

  const summary: ActiveScheduleSummary = {
    rule_id: rule.id,
    rule_name: rule.name,
    action: rule.action,
    ends_at: endsAtIso,
    summary: formatRuleEffectSummary(rule),
    effective_interval_minutes: effectiveInstance.interval_minutes,
    effective_selection_strategy: effectiveInstance.selection_strategy,
    effective_search_target: effectiveInstance.search_target,
    effective_missing_batch_size: effectiveInstance.missing_batch_size,
    effective_cutoff_batch_size: effectiveInstance.cutoff_batch_size,
    effective_max_queue_size: effectiveInstance.max_queue_size,
    effective_hourly_search_cap: effectiveInstance.hourly_search_cap,
    effective_dry_run: effectiveInstance.dry_run,
  };

  return {
    rule,
    paused: rule.action === 'pause',
    effectiveInstance,
    summary,
    endsAtMs: winner.endsAtMs,
  };
}
