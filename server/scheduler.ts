import type { DatabaseStore } from './db.ts';
import type { HuntingEngine } from './hunter.ts';
import type { AppLogger } from './logger.ts';
import type { InstanceRecord } from './types.ts';

const TICK_INTERVAL_MS = 15_000;

export class HuntScheduler {
  private readonly store: DatabaseStore;
  private readonly engine: HuntingEngine;
  private readonly logger: AppLogger;
  private readonly nextRunByInstance = new Map<number, number>();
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
    const now = Date.now();
    let enabledCount = 0;

    for (const inst of instances) {
      this.logger.registerSecret(inst.api_key);
      if (inst.enabled) {
        enabledCount += 1;
        this.scheduleFromInstance(inst, now);
      }
    }

    this.timer = setInterval(() => {
      void this.tick();
    }, TICK_INTERVAL_MS);
    this.timer.unref?.();

    this.logger.info(
      'scheduler',
      `Background scheduler started (${instances.length} instances configured, ${enabledCount} enabled)`,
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
      return;
    }
    const nextMs = Date.now() + instance.interval_minutes * 60_000;
    this.nextRunByInstance.set(instance.id, nextMs);
    this.logger.info(
      'scheduler',
      `Scheduled "${instance.name}" every ${instance.interval_minutes}m`,
      instance.id,
    );
  }

  removeInstance(instanceId: number): void {
    this.nextRunByInstance.delete(instanceId);
  }

  getNextRunIso(instanceId: number): string | null {
    const ms = this.nextRunByInstance.get(instanceId);
    if (ms === undefined) {
      return null;
    }
    return new Date(ms).toISOString().replace(/\.\d{3}Z$/, 'Z');
  }

  private scheduleFromInstance(instance: InstanceRecord, nowMs: number): void {
    const intervalMs = instance.interval_minutes * 60_000;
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
    const now = Date.now();
    const enabledInstances = this.store.listInstances(true);

    for (const inst of enabledInstances) {
      const dueAt = this.nextRunByInstance.get(inst.id);
      if (dueAt === undefined) {
        this.scheduleFromInstance(inst, now);
        continue;
      }

      if (now < dueAt) {
        continue;
      }

      // Advance next run immediately so a slow cycle does not double-trigger on the next tick.
      this.nextRunByInstance.set(inst.id, now + inst.interval_minutes * 60_000);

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
