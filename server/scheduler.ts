import type { DatabaseStore } from './db.ts';
import type { HuntingEngine } from './hunter.ts';
import type { AppLogger } from './logger.ts';
import { evaluateInstanceSchedule } from './scheduleEvaluator.ts';
import type { InstanceRecord, ScheduleRule } from './types.ts';

const TICK_INTERVAL_MS = 15_000;

export class HuntScheduler {
  private readonly store: DatabaseStore;
  private readonly engine: HuntingEngine;
  private readonly logger: AppLogger;
  private readonly nextRunByInstance = new Map<number, number>();
  private readonly activeRuleByInstance = new Map<number, number | null>();
  private timer: NodeJS.Timeout | null = null;

  constructor(store: DatabaseStore, engine: HuntingEngine, logger: AppLogger) {
    this.store = store;
    this.engine = engine;
    this.logger = logger;
  }

  get isRunning(): boolean {
    return this.timer !== null;
  }

  start(): void {
    if (this.timer !== null) {
      return;
    }

    const instances = this.store.listInstances();
    const rules = this.store.listScheduleRules({ enabledOnly: true });
    const nowDate = new Date();
    const now = nowDate.getTime();
    let enabledCount = 0;

    for (const inst of instances) {
      this.logger.registerSecret(inst.api_key);
      if (inst.enabled) {
        enabledCount += 1;
        this.scheduleFromInstance(inst, rules, nowDate, now);
      }
    }

    this.timer = setInterval(() => {
      void this.tick();
    }, TICK_INTERVAL_MS);
    this.timer.unref?.();

    this.logger.info(
      'scheduler',
      `Background scheduler started (${instances.length} instances configured, ${enabledCount} enabled, ${rules.length} active schedule rule(s))`,
    );
  }

  stop(): void {
    if (this.timer !== null) {
      clearInterval(this.timer);
      this.timer = null;
      this.logger.info('scheduler', 'Background scheduler stopped');
    }
  }

  syncInstance(instance: InstanceRecord): void {
    if (!instance.enabled) {
      this.nextRunByInstance.delete(instance.id);
      this.activeRuleByInstance.delete(instance.id);
      return;
    }
    const rules = this.store.listScheduleRules({ enabledOnly: true });
    const nowDate = new Date();
    const now = nowDate.getTime();
    const evaluated = evaluateInstanceSchedule(instance, rules, nowDate);
    this.activeRuleByInstance.set(instance.id, evaluated.rule?.id ?? null);

    if (evaluated.paused && evaluated.endsAtMs !== null) {
      this.nextRunByInstance.set(instance.id, evaluated.endsAtMs);
      this.logger.info(
        'scheduler',
        `"${instance.name}" is currently paused by schedule "${evaluated.rule?.name}" until ${new Date(evaluated.endsAtMs).toLocaleTimeString()}`,
        instance.id,
      );
      return;
    }

    const effectiveInterval = evaluated.effectiveInstance.interval_minutes;
    const nextMs = now + effectiveInterval * 60_000;
    this.nextRunByInstance.set(instance.id, nextMs);
    this.logger.info(
      'scheduler',
      `Scheduled "${instance.name}" every ${effectiveInterval}m${evaluated.rule ? ` (schedule: ${evaluated.rule.name})` : ''}`,
      instance.id,
    );
  }

  /**
   * Re-evaluates next run times across all enabled instances immediately after
   * a weekly schedule rule is created, updated, toggled, or deleted.
   */
  syncAllSchedules(): void {
    const enabledInstances = this.store.listInstances(true);
    const rules = this.store.listScheduleRules({ enabledOnly: true });
    const nowDate = new Date();
    const now = nowDate.getTime();

    for (const inst of enabledInstances) {
      const evaluated = evaluateInstanceSchedule(inst, rules, nowDate);
      const prevRuleId = this.activeRuleByInstance.get(inst.id) ?? null;
      const nextRuleId = evaluated.rule?.id ?? null;
      this.activeRuleByInstance.set(inst.id, nextRuleId);

      if (evaluated.paused && evaluated.endsAtMs !== null) {
        this.nextRunByInstance.set(inst.id, evaluated.endsAtMs);
        if (prevRuleId !== nextRuleId) {
          this.logger.info(
            'scheduler',
            `Schedule "${evaluated.rule?.name}" paused "${inst.name}"`,
            inst.id,
          );
        }
        continue;
      }

      const effectiveIntervalMs = evaluated.effectiveInstance.interval_minutes * 60_000;
      const existingDue = this.nextRunByInstance.get(inst.id);
      if (existingDue === undefined || existingDue > now + effectiveIntervalMs) {
        this.nextRunByInstance.set(inst.id, now + effectiveIntervalMs);
      } else if (prevRuleId !== null && prevRuleId !== nextRuleId && existingDue <= now) {
        // Just left a pause window or rule changed — run shortly
        this.nextRunByInstance.set(inst.id, now + 10_000);
      }
    }
  }

  removeInstance(instanceId: number): void {
    this.nextRunByInstance.delete(instanceId);
    this.activeRuleByInstance.delete(instanceId);
  }

  getNextRunIso(instanceId: number): string | null {
    const ms = this.nextRunByInstance.get(instanceId);
    if (ms === undefined) {
      return null;
    }
    return new Date(ms).toISOString().replace(/\.\d{3}Z$/, 'Z');
  }

  private scheduleFromInstance(
    instance: InstanceRecord,
    rules: ScheduleRule[],
    nowDate: Date,
    nowMs: number,
  ): void {
    const evaluated = evaluateInstanceSchedule(instance, rules, nowDate);
    this.activeRuleByInstance.set(instance.id, evaluated.rule?.id ?? null);

    if (evaluated.paused && evaluated.endsAtMs !== null) {
      this.nextRunByInstance.set(instance.id, evaluated.endsAtMs);
      return;
    }

    const intervalMs = evaluated.effectiveInstance.interval_minutes * 60_000;
    if (instance.last_run_at) {
      const lastRunMs = Date.parse(instance.last_run_at);
      if (!Number.isNaN(lastRunMs)) {
        const candidate = lastRunMs + intervalMs;
        this.nextRunByInstance.set(
          instance.id,
          candidate > nowMs ? candidate : nowMs + 15_000,
        );
        return;
      }
    }
    this.nextRunByInstance.set(instance.id, nowMs + intervalMs);
  }

  private async tick(): Promise<void> {
    const nowDate = new Date();
    const now = nowDate.getTime();
    const enabledInstances = this.store.listInstances(true);
    const rules = this.store.listScheduleRules({ enabledOnly: true });

    for (const inst of enabledInstances) {
      const evaluated = evaluateInstanceSchedule(inst, rules, nowDate);
      const prevRuleId = this.activeRuleByInstance.get(inst.id) ?? null;
      const nextRuleId = evaluated.rule?.id ?? null;

      if (prevRuleId !== nextRuleId) {
        this.activeRuleByInstance.set(inst.id, nextRuleId);
        if (evaluated.rule) {
          this.logger.info(
            'scheduler',
            `Schedule "${evaluated.rule.name}" activated for "${inst.name}" (${evaluated.summary?.summary ?? evaluated.rule.action})`,
            inst.id,
          );
        } else if (prevRuleId !== null) {
          this.logger.info(
            'scheduler',
            `Schedule window ended for "${inst.name}" — returning to default settings`,
            inst.id,
          );
        }
      }

      if (evaluated.paused) {
        if (evaluated.endsAtMs !== null) {
          this.nextRunByInstance.set(inst.id, evaluated.endsAtMs);
        }
        continue;
      }

      const effectiveIntervalMs = evaluated.effectiveInstance.interval_minutes * 60_000;
      let dueAt = this.nextRunByInstance.get(inst.id);
      if (dueAt === undefined) {
        this.scheduleFromInstance(inst, rules, nowDate, now);
        continue;
      }

      // If an active override just shortened the interval, pull the next run closer immediately.
      if (dueAt > now + effectiveIntervalMs) {
        dueAt = now + effectiveIntervalMs;
        this.nextRunByInstance.set(inst.id, dueAt);
      }

      if (now < dueAt) {
        continue;
      }

      // Advance next run immediately so a slow cycle does not double-trigger on the next tick.
      this.nextRunByInstance.set(inst.id, now + effectiveIntervalMs);

      if (this.engine.isRunning(inst.id)) {
        continue;
      }

      void this.engine.runInstance(inst.id, { manual: false }).catch((err) => {
        const msg = err instanceof Error ? err.message : String(err);
        this.logger.error(
          'scheduler',
          `Unhandled error in scheduled run for "${inst.name}": ${msg}`,
          inst.id,
        );
      });
    }
  }
}
