import { ArrClientError, createArrClient, type BaseArrClient } from './arrClient.ts';
import { utcNowIso, type DatabaseStore } from './db.ts';
import type { AppLogger } from './logger.ts';
import { evaluateInstanceSchedule } from './scheduleEvaluator.ts';
import type {
  CycleResult,
  InstanceRecord,
  MediaItem,
  MediaType,
  PassSummary,
  PassType,
} from './types.ts';

function expectedMediaType(instance: InstanceRecord): MediaType | null {
  switch (instance.app_type) {
    case 'radarr':
      return 'movie';
    case 'sonarr':
      if (instance.search_target === 'smart_backfill') return null;
      if (instance.search_target === 'series') return 'series';
      if (instance.search_target === 'season' || instance.sonarr_search_mode === 'season') {
        return 'season';
      }
      return 'episode';
    case 'lidarr':
      return instance.search_target === 'artist' ? 'artist' : 'album';
    case 'chaptarr':
    case 'readarr':
      return instance.search_target === 'author' ? 'author' : 'book';
    case 'whisparr':
      if (instance.whisparr_mode === 'v2') return 'episode';
      if (instance.search_target === 'movies') return 'movie';
      if (instance.search_target === 'scenes') return 'scene';
      return null; // Matches both movies and scenes
  }
}

function plannedCommandName(instance: InstanceRecord, item: MediaItem): string {
  switch (instance.app_type) {
    case 'radarr':
      return 'MoviesSearch';
    case 'sonarr':
      if (item.mediaType === 'series') return 'SeriesSearch';
      return item.mediaType === 'season' ? 'SeasonSearch' : 'EpisodeSearch';
    case 'lidarr':
      return item.mediaType === 'artist' ? 'ArtistSearch' : 'AlbumSearch';
    case 'chaptarr':
    case 'readarr':
      return item.mediaType === 'author' ? 'AuthorSearch' : 'BookSearch';
    case 'whisparr':
      return instance.whisparr_mode === 'v2' ? 'EpisodeSearch' : 'MoviesSearch';
  }
}

function emptyPassSummary(passType: PassType): PassSummary {
  return {
    pass_type: passType,
    candidates_found: 0,
    triggered: 0,
    dry_run_count: 0,
    failed: 0,
    error: null,
    titles: [],
  };
}

export class HuntingEngine {
  private readonly store: DatabaseStore;
  private readonly logger: AppLogger;
  private readonly activeLocks = new Set<number>();

  constructor(store: DatabaseStore, logger: AppLogger) {
    this.store = store;
    this.logger = logger;
  }

  isRunning(instanceId: number): boolean {
    return this.activeLocks.has(instanceId);
  }

  async runInstance(
    instanceId: number,
    options: { forceDryRun?: boolean; manual?: boolean } = {},
  ): Promise<CycleResult> {
    if (this.activeLocks.has(instanceId)) {
      return {
        instance_id: instanceId,
        instance_name: `Instance #${instanceId}`,
        status: 'busy',
        message: 'A hunt cycle is already running for this instance.',
        is_dry_run: Boolean(options.forceDryRun),
        queue_count: null,
        missing: emptyPassSummary('missing'),
        cutoff: emptyPassSummary('cutoff'),
      };
    }

    this.activeLocks.add(instanceId);
    try {
      return await this.executeCycle(instanceId, {
        forceDryRun: Boolean(options.forceDryRun),
        manual: Boolean(options.manual),
      });
    } finally {
      this.activeLocks.delete(instanceId);
    }
  }

  private async executeCycle(
    instanceId: number,
    options: { forceDryRun: boolean; manual: boolean },
  ): Promise<CycleResult> {
    const rawInstance = this.store.getInstance(instanceId);
    if (!rawInstance) {
      return {
        instance_id: instanceId,
        instance_name: `Instance #${instanceId}`,
        status: 'error',
        message: 'Instance not found.',
        is_dry_run: options.forceDryRun,
        queue_count: null,
        missing: emptyPassSummary('missing'),
        cutoff: emptyPassSummary('cutoff'),
      };
    }

    this.logger.registerSecret(rawInstance.api_key);
    const settings = this.store.getSettings();
    const enabledRules = this.store.listScheduleRules({
      enabledOnly: true,
      instanceId: rawInstance.id,
    });
    const evaluatedSchedule = evaluateInstanceSchedule(rawInstance, enabledRules);
    const instance = evaluatedSchedule.effectiveInstance;

    const effectiveDryRun =
      options.forceDryRun || settings.global_dry_run || instance.dry_run;

    if (!options.manual && !instance.enabled) {
      return {
        instance_id: instance.id,
        instance_name: instance.name,
        status: 'skipped_disabled',
        message: 'Instance is paused.',
        is_dry_run: effectiveDryRun,
        queue_count: instance.last_queue_count,
        missing: emptyPassSummary('missing'),
        cutoff: emptyPassSummary('cutoff'),
      };
    }

    if (!options.manual && evaluatedSchedule.paused) {
      return {
        instance_id: instance.id,
        instance_name: instance.name,
        status: 'skipped_schedule',
        message: `Paused by schedule "${evaluatedSchedule.rule?.name ?? 'rule'}"`,
        is_dry_run: effectiveDryRun,
        queue_count: instance.last_queue_count,
        missing: emptyPassSummary('missing'),
        cutoff: emptyPassSummary('cutoff'),
      };
    }

    const modeTag = effectiveDryRun ? '[DRY RUN] ' : '';
    const scheduleTag =
      evaluatedSchedule.rule && evaluatedSchedule.rule.action === 'override'
        ? ` [Schedule: ${evaluatedSchedule.rule.name}]`
        : '';
    this.logger.info(
      'hunter',
      `${modeTag}Starting hunt cycle for ${instance.name} (${instance.app_type}/${instance.api_version})${scheduleTag}`,
      instance.id,
    );

    const client = createArrClient(
      instance,
      settings.request_timeout_seconds,
      this.logger,
    );

    // 1. Queue backpressure gate
    let queueCount: number;
    try {
      const queueStatus = await client.getQueueStatus();
      queueCount = queueStatus.totalCount;
    } catch (err) {
      const detail = err instanceof Error ? err.message : String(err);
      const msg = `Queue check failed: ${detail}`;
      this.logger.error('hunter', `${instance.name}: ${msg}`, instance.id);
      this.store.updateInstanceRunState(instance.id, {
        last_run_status: 'error',
        last_run_message: msg,
      });
      return {
        instance_id: instance.id,
        instance_name: instance.name,
        status: 'error',
        message: msg,
        is_dry_run: effectiveDryRun,
        queue_count: null,
        missing: emptyPassSummary('missing'),
        cutoff: emptyPassSummary('cutoff'),
      };
    }

    if (instance.max_queue_size > 0 && queueCount >= instance.max_queue_size) {
      const msg = `Paused by queue gate (${queueCount} >= ${instance.max_queue_size} active queue items)`;
      this.logger.info('hunter', `${modeTag}${instance.name}: ${msg}`, instance.id);
      this.store.updateInstanceRunState(instance.id, {
        last_run_status: 'skipped_queue',
        last_run_message: msg,
        last_queue_count: queueCount,
      });
      return {
        instance_id: instance.id,
        instance_name: instance.name,
        status: 'skipped_queue',
        message: msg,
        is_dry_run: effectiveDryRun,
        queue_count: queueCount,
        missing: emptyPassSummary('missing'),
        cutoff: emptyPassSummary('cutoff'),
      };
    }

    // 2. Hourly search cap check (per-instance and global)
    let remainingBudget = this.computeRemainingBudget(
      instance,
      settings.global_hourly_cap,
    );
    if (!effectiveDryRun && remainingBudget <= 0) {
      const msg = `Skipped: hourly search cap reached (queue: ${queueCount})`;
      this.logger.info('hunter', `${instance.name}: ${msg}`, instance.id);
      this.store.updateInstanceRunState(instance.id, {
        last_run_status: 'skipped_cap',
        last_run_message: msg,
        last_queue_count: queueCount,
      });
      return {
        instance_id: instance.id,
        instance_name: instance.name,
        status: 'skipped_cap',
        message: msg,
        is_dry_run: false,
        queue_count: queueCount,
        missing: emptyPassSummary('missing'),
        cutoff: emptyPassSummary('cutoff'),
      };
    }

    // 3. Isolated Pass A: Missing
    const missingPass = await this.runSinglePass({
      instance,
      client,
      passType: 'missing',
      batchSize: instance.missing_batch_size,
      remainingBudget,
      isDryRun: effectiveDryRun,
    });
    remainingBudget = missingPass.remainingBudget;

    // 4. Isolated Pass B: Cutoff Unmet
    const cutoffPass = await this.runSinglePass({
      instance,
      client,
      passType: 'cutoff',
      batchSize: instance.cutoff_batch_size,
      remainingBudget,
      isDryRun: effectiveDryRun,
    });

    const { status, message } = this.summarizeCycle({
      missing: missingPass.summary,
      cutoff: cutoffPass.summary,
      queueCount,
      isDryRun: effectiveDryRun,
    });

    this.store.updateInstanceRunState(instance.id, {
      last_run_status: status,
      last_run_message: message,
      last_queue_count: queueCount,
      last_run_at: utcNowIso(),
    });

    this.logger.info(
      'hunter',
      `${modeTag}Completed cycle for ${instance.name} -> ${status} (${message})`,
      instance.id,
    );

    return {
      instance_id: instance.id,
      instance_name: instance.name,
      status,
      message,
      is_dry_run: effectiveDryRun,
      queue_count: queueCount,
      missing: missingPass.summary,
      cutoff: cutoffPass.summary,
    };
  }

  private computeRemainingBudget(
    instance: InstanceRecord,
    globalHourlyCap: number,
  ): number {
    const unlimited = 10_000;
    let instRemaining = unlimited;
    if (instance.hourly_search_cap > 0) {
      const usedInst = this.store.countSearchesLastHour(instance.id);
      instRemaining = Math.max(0, instance.hourly_search_cap - usedInst);
    }

    let globalRemaining = unlimited;
    if (globalHourlyCap > 0) {
      const usedGlobal = this.store.countSearchesLastHour(null);
      globalRemaining = Math.max(0, globalHourlyCap - usedGlobal);
    }

    return Math.min(instRemaining, globalRemaining);
  }

  private async runSinglePass(params: {
    instance: InstanceRecord;
    client: BaseArrClient;
    passType: PassType;
    batchSize: number;
    remainingBudget: number;
    isDryRun: boolean;
  }): Promise<{ summary: PassSummary; remainingBudget: number }> {
    const summary = emptyPassSummary(params.passType);
    let budget = params.remainingBudget;

    if (params.batchSize <= 0) {
      return { summary, remainingBudget: budget };
    }

    const effectiveLimit = params.isDryRun
      ? params.batchSize
      : Math.min(params.batchSize, budget);
    if (effectiveLimit <= 0) {
      return { summary, remainingBudget: budget };
    }

    const mediaType = expectedMediaType(params.instance);
    let candidates: MediaItem[];

    try {
      const cooldownIds = this.store.getActiveCooldownIds({
        instanceId: params.instance.id,
        mediaType,
        passType: params.passType,
        cooldownDays: params.instance.cooldown_days,
      });

      const queryOpts = {
        strategy: params.instance.selection_strategy,
        limit: effectiveLimit,
        excludeIds: cooldownIds,
        monitoredOnly: params.instance.monitored_only,
        skipUnreleased: params.instance.skip_unreleased,
      };

      candidates =
        params.passType === 'missing'
          ? await params.client.getMissing(queryOpts)
          : await params.client.getCutoffUnmet(queryOpts);
    } catch (err) {
      const detail = err instanceof Error ? err.message : String(err);
      summary.error = detail;
      this.logger.error(
        'hunter',
        `${params.instance.name} ${params.passType} pass failed: ${detail}`,
        params.instance.id,
      );
      return { summary, remainingBudget: budget };
    }

    summary.candidates_found = candidates.length;

    for (const item of candidates) {
      const cmdName = plannedCommandName(params.instance, item);
      if (params.isDryRun) {
        this.store.recordSearch({
          instance_id: params.instance.id,
          media_type: item.mediaType,
          external_id: item.externalId,
          parent_id: item.parentId,
          title: item.title,
          pass_type: params.passType,
          command_name: cmdName,
          is_dry_run: true,
          status: 'dry_run',
        });
        summary.dry_run_count += 1;
        summary.titles.push(item.title);
        this.logger.info(
          'hunter',
          `[DRY RUN] ${params.instance.name} (${params.passType}): would send ${cmdName} for "${item.title}"`,
          params.instance.id,
        );
        continue;
      }

      if (budget <= 0) {
        break;
      }

      try {
        const res = await params.client.triggerSearch(item);
        this.store.recordSearch({
          instance_id: params.instance.id,
          media_type: item.mediaType,
          external_id: item.externalId,
          parent_id: item.parentId,
          title: item.title,
          pass_type: params.passType,
          command_name: res.commandName,
          is_dry_run: false,
          status: 'triggered',
        });
        summary.triggered += 1;
        summary.titles.push(item.title);
        budget = Math.max(0, budget - 1);
        this.logger.info(
          'hunter',
          `${params.instance.name} (${params.passType}): triggered ${res.commandName} for "${item.title}"${res.commandId ? ` (command #${res.commandId})` : ''}`,
          params.instance.id,
        );
      } catch (err) {
        const detail =
          err instanceof ArrClientError || err instanceof Error
            ? err.message
            : String(err);
        summary.failed += 1;
        this.store.recordSearch({
          instance_id: params.instance.id,
          media_type: item.mediaType,
          external_id: item.externalId,
          parent_id: item.parentId,
          title: item.title,
          pass_type: params.passType,
          command_name: cmdName,
          is_dry_run: false,
          status: 'failed',
          error_message: detail,
        });
        this.logger.error(
          'hunter',
          `${params.instance.name} (${params.passType}): failed ${cmdName} for "${item.title}": ${detail}`,
          params.instance.id,
        );
      }
    }

    return { summary, remainingBudget: budget };
  }

  private summarizeCycle(params: {
    missing: PassSummary;
    cutoff: PassSummary;
    queueCount: number;
    isDryRun: boolean;
  }): { status: string; message: string } {
    const { missing, cutoff, queueCount, isDryRun } = params;

    if (missing.error && cutoff.error) {
      return {
        status: 'error',
        message: `Both passes failed (missing: ${missing.error}; cutoff: ${cutoff.error})`,
      };
    }

    if (missing.error || cutoff.error) {
      const parts: string[] = [];
      if (missing.error) {
        parts.push(`missing failed (${missing.error})`);
      } else {
        parts.push(`missing: ${isDryRun ? missing.dry_run_count : missing.triggered}`);
      }
      if (cutoff.error) {
        parts.push(`cutoff failed (${cutoff.error})`);
      } else {
        parts.push(`cutoff: ${isDryRun ? cutoff.dry_run_count : cutoff.triggered}`);
      }
      return {
        status: 'partial',
        message: `${parts.join('; ')} (queue: ${queueCount})`,
      };
    }

    if (isDryRun) {
      return {
        status: 'dry_run',
        message: `Dry run: ${missing.dry_run_count} missing, ${cutoff.dry_run_count} cutoff (queue: ${queueCount})`,
      };
    }

    const totalFailed = missing.failed + cutoff.failed;
    const failNote = totalFailed > 0 ? `, ${totalFailed} failed` : '';
    return {
      status: totalFailed === 0 ? 'ok' : 'partial',
      message: `Triggered ${missing.triggered} missing, ${cutoff.triggered} cutoff${failNote} (queue: ${queueCount})`,
    };
  }
}
