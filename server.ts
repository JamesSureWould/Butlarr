import 'dotenv/config';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import express, { type Request, type Response } from 'express';
import {
  ArrApiError,
  ArrClientError,
  LidarrClient,
  RadarrClient,
  ReadarrClient,
  SonarrClient,
  WhisparrClient,
  createArrClient,
} from './server/arrClient.ts';
import { DatabaseStore } from './server/db.ts';
import { HuntingEngine } from './server/hunter.ts';
import { AppLogger } from './server/logger.ts';
import { HuntScheduler } from './server/scheduler.ts';
import { evaluateInstanceSchedule } from './server/scheduleEvaluator.ts';
import { maskApiKey, validateArrUrl } from './server/security.ts';
import {
  ALLOWED_SEARCH_TARGETS_BY_APP,
  APP_TYPES,
  CHAPTARR_MEDIA_FORMATS,
  CHAPTARR_MONITOR_OPTIONS,
  DEFAULT_API_VERSION_BY_APP,
  DEFAULT_SEARCH_TARGET_BY_APP,
  LIDARR_MONITOR_OPTIONS,
  RADARR_MINIMUM_AVAILABILITIES,
  SONARR_MONITOR_OPTIONS,
  SONARR_SERIES_TYPES,
  type ApiVersion,
  type AppType,
  type ChaptarrMediaFormat,
  type ChaptarrMonitorOption,
  type DashboardTimerStyle,
  type InstanceCreateInput,
  type InstanceRecord,
  type InstanceUpdateInput,
  type LidarrItemType,
  type LidarrLookupTypeFilter,
  type LidarrMonitorOption,
  type LogLevel,
  type MetadataProfileOption,
  type PassType,
  type PublicInstance,
  type RadarrMinimumAvailability,
  type ScheduleAction,
  type ScheduleRule,
  type ScheduleRuleCreateInput,
  type ScheduleRuleUpdateInput,
  type SearchTarget,
  type SelectionStrategy,
  type SonarrMonitorOption,
  type SonarrSearchMode,
  type SonarrSeriesType,
  type WhisparrItemType,
  type WhisparrLookupTypeFilter,
  type WhisparrMode,
} from './server/types.ts';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const parsedPort = Number(process.env.PORT);
const PORT =
  Number.isInteger(parsedPort) && parsedPort >= 1 && parsedPort <= 65535
    ? parsedPort
    : 3000;
const HOST = '0.0.0.0';
const DATA_DIR = process.env.DATA_DIR || './data';
const IS_PRODUCTION = process.env.NODE_ENV === 'production';

const store = new DatabaseStore(DATA_DIR);
const logger = new AppLogger(store, process.env.LOG_LEVEL);
const engine = new HuntingEngine(store, logger);
const scheduler = new HuntScheduler(store, engine, logger);

function toPublicInstance(
  inst: InstanceRecord,
  enabledRules?: ScheduleRule[],
): PublicInstance {
  const { api_key, ...rest } = inst;
  const rules = enabledRules ?? store.listScheduleRules({ enabledOnly: true });
  const evaluated = evaluateInstanceSchedule(inst, rules);
  return {
    ...rest,
    masked_api_key: maskApiKey(api_key),
    searches_last_hour: store.countSearchesLastHour(inst.id),
    next_run_at: scheduler.getNextRunIso(inst.id),
    is_running: engine.isRunning(inst.id),
    active_schedule: evaluated.summary,
  };
}

function isScheduleAction(val: unknown): val is ScheduleAction {
  return val === 'pause' || val === 'override';
}

function parseNullableNumber(val: unknown): number | null | undefined {
  if (val === undefined) return undefined;
  if (val === null || val === '') return null;
  const num = Number(val);
  return Number.isFinite(num) ? num : undefined;
}

function parseNullableBoolean(val: unknown): boolean | null | undefined {
  if (val === undefined) return undefined;
  if (val === null || val === '') return null;
  if (typeof val === 'boolean') return val;
  return undefined;
}

function parseDaysArray(val: unknown): number[] | null {
  if (!Array.isArray(val)) return null;
  const nums: number[] = [];
  for (const item of val) {
    const n = Number(item);
    if (Number.isInteger(n) && n >= 0 && n <= 6) {
      nums.push(n);
    }
  }
  return nums;
}

function parseIdParam(raw: string): number | null {
  if (!/^\d+$/.test(raw)) return null;
  const num = Number(raw);
  return Number.isSafeInteger(num) && num > 0 ? num : null;
}

function isAppType(val: unknown): val is AppType {
  return typeof val === 'string' && (APP_TYPES as readonly string[]).includes(val);
}

function isApiVersion(val: unknown): val is ApiVersion {
  return val === 'v1' || val === 'v3' || val === 'v5';
}

function isSelectionStrategy(val: unknown): val is SelectionStrategy {
  return val === 'random' || val === 'newest_first' || val === 'oldest_first';
}

function isSonarrMode(val: unknown): val is SonarrSearchMode {
  return val === 'episode' || val === 'season';
}

function isWhisparrMode(val: unknown): val is WhisparrMode {
  return val === 'v2' || val === 'v3';
}

function isRadarrAvailability(val: unknown): val is RadarrMinimumAvailability {
  return (
    typeof val === 'string' &&
    (RADARR_MINIMUM_AVAILABILITIES as readonly string[]).includes(val)
  );
}

function isSonarrMonitorOption(val: unknown): val is SonarrMonitorOption {
  return (
    typeof val === 'string' &&
    (SONARR_MONITOR_OPTIONS as readonly string[]).includes(val)
  );
}

function isSonarrSeriesType(val: unknown): val is SonarrSeriesType {
  return (
    typeof val === 'string' &&
    (SONARR_SERIES_TYPES as readonly string[]).includes(val)
  );
}

function isChaptarrMonitorOption(val: unknown): val is ChaptarrMonitorOption {
  return (
    typeof val === 'string' &&
    (CHAPTARR_MONITOR_OPTIONS as readonly string[]).includes(val)
  );
}

function isChaptarrMediaFormat(val: unknown): val is ChaptarrMediaFormat {
  return (
    typeof val === 'string' &&
    (CHAPTARR_MEDIA_FORMATS as readonly string[]).includes(val)
  );
}

function isLidarrMonitorOption(val: unknown): val is LidarrMonitorOption {
  return (
    typeof val === 'string' &&
    (LIDARR_MONITOR_OPTIONS as readonly string[]).includes(val)
  );
}

function isSearchTargetForApp(appType: AppType, val: unknown): val is SearchTarget {
  return (
    typeof val === 'string' &&
    (ALLOWED_SEARCH_TARGETS_BY_APP[appType] as readonly string[]).includes(val)
  );
}

function isAnySearchTarget(val: unknown): val is SearchTarget {
  if (typeof val !== 'string') return false;
  return Object.values(ALLOWED_SEARCH_TARGETS_BY_APP).some((list) =>
    (list as readonly string[]).includes(val),
  );
}

function parseOptionalNumber(val: unknown): number | undefined {
  if (val === undefined || val === null || val === '') return undefined;
  const num = Number(val);
  return Number.isFinite(num) ? num : undefined;
}

function parseOptionalBoolean(val: unknown): boolean | undefined {
  if (typeof val === 'boolean') return val;
  return undefined;
}

function formatSqliteError(err: unknown): { status: number; message: string } {
  const message = err instanceof Error ? err.message : 'Unexpected server error';
  if (message.includes('UNIQUE constraint failed: instances.name')) {
    return { status: 409, message: 'An instance with that name already exists.' };
  }
  return { status: 400, message };
}

async function startServer(): Promise<void> {
  const app = express();
  app.disable('x-powered-by');
  app.use(express.json({ limit: '1mb' }));

  // Healthcheck
  app.get('/api/health', (_req: Request, res: Response) => {
    const dbOk = store.ping();
    res.status(dbOk ? 200 : 503).json({
      status: dbOk ? 'ok' : 'degraded',
      database: dbOk ? 'ok' : 'error',
      scheduler_running: scheduler.isRunning,
      version: '1.0.0',
    });
  });

  // Dashboard snapshot
  app.get('/api/dashboard', (_req: Request, res: Response) => {
    const settings = store.getSettings();
    const enabledRules = store.listScheduleRules({ enabledOnly: true });
    const instances = store.listInstances().map((inst) => toPublicInstance(inst, enabledRules));
    const globalSearchesLastHour = store.countSearchesLastHour(null);
    res.json({
      settings,
      instances,
      global_searches_last_hour: globalSearchesLastHour,
      enabled_count: instances.filter((i) => i.enabled).length,
      total_count: instances.length,
    });
  });

  // Global settings
  app.get('/api/settings', (_req: Request, res: Response) => {
    res.json(store.getSettings());
  });

  app.patch('/api/settings', (req: Request, res: Response) => {
    const body = (req.body ?? {}) as Record<string, unknown>;
    const patch: {
      global_dry_run?: boolean;
      global_hourly_cap?: number;
      request_timeout_seconds?: number;
      log_retention_rows?: number;
      dashboard_timer_style?: DashboardTimerStyle;
    } = {};

    const dryRun = parseOptionalBoolean(body.global_dry_run);
    if (dryRun !== undefined) patch.global_dry_run = dryRun;

    const hourlyCap = parseOptionalNumber(body.global_hourly_cap);
    if (hourlyCap !== undefined) patch.global_hourly_cap = hourlyCap;

    const timeout = parseOptionalNumber(body.request_timeout_seconds);
    if (timeout !== undefined) patch.request_timeout_seconds = timeout;

    const retention = parseOptionalNumber(body.log_retention_rows);
    if (retention !== undefined) patch.log_retention_rows = retention;

    if (body.dashboard_timer_style === 'clock' || body.dashboard_timer_style === 'timestamp') {
      patch.dashboard_timer_style = body.dashboard_timer_style;
    }

    const updated = store.updateSettings(patch);
    logger.info(
      'settings',
      `Updated global settings (dry_run=${updated.global_dry_run}, hourly_cap=${updated.global_hourly_cap}, timeout=${updated.request_timeout_seconds}s, timer=${updated.dashboard_timer_style})`,
    );
    res.json(updated);
  });

  // Instances CRUD
  app.get('/api/instances', (_req: Request, res: Response) => {
    const enabledRules = store.listScheduleRules({ enabledOnly: true });
    const instances = store.listInstances().map((inst) => toPublicInstance(inst, enabledRules));
    res.json({ instances });
  });

  app.post('/api/instances', (req: Request, res: Response) => {
    const body = (req.body ?? {}) as Record<string, unknown>;
    if (!isAppType(body.app_type)) {
      res.status(400).json({
        error:
          'Valid app_type is required (radarr, sonarr, lidarr, chaptarr, readarr, whisparr).',
      });
      return;
    }
    if (typeof body.name !== 'string' || !body.name.trim()) {
      res.status(400).json({ error: 'Instance name is required.' });
      return;
    }
    if (typeof body.base_url !== 'string' || !body.base_url.trim()) {
      res.status(400).json({ error: 'Base URL is required.' });
      return;
    }
    if (typeof body.api_key !== 'string' || body.api_key.trim().length < 4) {
      res.status(400).json({ error: 'API key must be at least 4 characters.' });
      return;
    }

    const input: InstanceCreateInput = {
      name: body.name,
      app_type: body.app_type,
      base_url: body.base_url,
      api_key: body.api_key,
      api_version: isApiVersion(body.api_version) ? body.api_version : undefined,
      enabled: false,
      dry_run: parseOptionalBoolean(body.dry_run) ?? false,
      sonarr_search_mode: isSonarrMode(body.sonarr_search_mode)
        ? body.sonarr_search_mode
        : 'episode',
      whisparr_mode: isWhisparrMode(body.whisparr_mode) ? body.whisparr_mode : 'v3',
      search_target: isSearchTargetForApp(body.app_type, body.search_target)
        ? body.search_target
        : undefined,
      selection_strategy: isSelectionStrategy(body.selection_strategy)
        ? body.selection_strategy
        : 'random',
      interval_minutes: parseOptionalNumber(body.interval_minutes),
      missing_batch_size: parseOptionalNumber(body.missing_batch_size),
      cutoff_batch_size: parseOptionalNumber(body.cutoff_batch_size),
      cooldown_days: parseOptionalNumber(body.cooldown_days),
      max_queue_size: parseOptionalNumber(body.max_queue_size),
      hourly_search_cap: parseOptionalNumber(body.hourly_search_cap),
      monitored_only: parseOptionalBoolean(body.monitored_only) ?? true,
      skip_unreleased: parseOptionalBoolean(body.skip_unreleased) ?? true,
      smart_season_min_episodes: parseOptionalNumber(body.smart_season_min_episodes),
      smart_season_min_percent: parseOptionalNumber(body.smart_season_min_percent),
    };

    try {
      const created = store.createInstance(input);
      logger.registerSecret(created.api_key);
      scheduler.syncInstance(created);
      logger.info(
        'instances',
        `Added instance "${created.name}" (${created.app_type}/${created.api_version}) in paused state`,
        created.id,
      );
      res.status(201).json({ instance: toPublicInstance(created) });
    } catch (err) {
      const { status, message } = formatSqliteError(err);
      res.status(status).json({ error: message });
    }
  });

  app.put('/api/instances/:id', (req: Request, res: Response) => {
    const id = parseIdParam(String(req.params.id));
    if (id === null) {
      res.status(400).json({ error: 'Invalid instance ID.' });
      return;
    }

    const body = (req.body ?? {}) as Record<string, unknown>;
    const patch: InstanceUpdateInput = {};

    if (typeof body.name === 'string') patch.name = body.name;
    if (isAppType(body.app_type)) patch.app_type = body.app_type;
    if (typeof body.base_url === 'string') patch.base_url = body.base_url;
    if (typeof body.api_key === 'string') patch.api_key = body.api_key;
    if (isApiVersion(body.api_version)) patch.api_version = body.api_version;

    const enabled = parseOptionalBoolean(body.enabled);
    if (enabled !== undefined) patch.enabled = enabled;
    const dryRun = parseOptionalBoolean(body.dry_run);
    if (dryRun !== undefined) patch.dry_run = dryRun;
    if (isSonarrMode(body.sonarr_search_mode)) {
      patch.sonarr_search_mode = body.sonarr_search_mode;
    }
    if (isWhisparrMode(body.whisparr_mode)) {
      patch.whisparr_mode = body.whisparr_mode;
    }
    if (isAnySearchTarget(body.search_target)) {
      patch.search_target = body.search_target;
    }
    if (isSelectionStrategy(body.selection_strategy)) {
      patch.selection_strategy = body.selection_strategy;
    }

    patch.interval_minutes = parseOptionalNumber(body.interval_minutes);
    patch.missing_batch_size = parseOptionalNumber(body.missing_batch_size);
    patch.cutoff_batch_size = parseOptionalNumber(body.cutoff_batch_size);
    patch.cooldown_days = parseOptionalNumber(body.cooldown_days);
    patch.max_queue_size = parseOptionalNumber(body.max_queue_size);
    patch.hourly_search_cap = parseOptionalNumber(body.hourly_search_cap);

    const monitoredOnly = parseOptionalBoolean(body.monitored_only);
    if (monitoredOnly !== undefined) patch.monitored_only = monitoredOnly;
    const skipUnreleased = parseOptionalBoolean(body.skip_unreleased);
    if (skipUnreleased !== undefined) patch.skip_unreleased = skipUnreleased;
    patch.smart_season_min_episodes = parseOptionalNumber(body.smart_season_min_episodes);
    patch.smart_season_min_percent = parseOptionalNumber(body.smart_season_min_percent);

    try {
      const updated = store.updateInstance(id, patch);
      if (!updated) {
        res.status(404).json({ error: 'Instance not found.' });
        return;
      }
      logger.registerSecret(updated.api_key);
      scheduler.syncInstance(updated);
      logger.info(
        'instances',
        `Updated instance "${updated.name}" (${updated.app_type}/${updated.api_version})`,
        updated.id,
      );
      res.json({ instance: toPublicInstance(updated) });
    } catch (err) {
      const { status, message } = formatSqliteError(err);
      res.status(status).json({ error: message });
    }
  });

  app.delete('/api/instances/:id', (req: Request, res: Response) => {
    const id = parseIdParam(String(req.params.id));
    if (id === null) {
      res.status(400).json({ error: 'Invalid instance ID.' });
      return;
    }

    const existing = store.getInstance(id);
    if (!existing) {
      res.status(404).json({ error: 'Instance not found.' });
      return;
    }

    scheduler.removeInstance(id);
    store.deleteInstance(id);
    logger.info('instances', `Deleted instance "${existing.name}"`);
    res.json({ deleted: true, id });
  });

  // Live Test Connection (unsaved form values or editing existing instance)
  app.post('/api/instances/test', async (req: Request, res: Response) => {
    const body = (req.body ?? {}) as Record<string, unknown>;
    if (!isAppType(body.app_type)) {
      res.status(400).json({ ok: false, error: 'Valid app_type is required.' });
      return;
    }
    if (typeof body.base_url !== 'string' || !body.base_url.trim()) {
      res.status(400).json({ ok: false, error: 'Base URL is required.' });
      return;
    }

    let resolvedUrl: string;
    try {
      resolvedUrl = validateArrUrl(body.base_url);
    } catch (err) {
      res.status(400).json({
        ok: false,
        error: err instanceof Error ? err.message : 'Invalid Base URL.',
      });
      return;
    }

    let resolvedKey = typeof body.api_key === 'string' ? body.api_key.trim() : '';
    const editingId = parseOptionalNumber(body.editing_id);
    if (!resolvedKey && editingId && Number.isInteger(editingId)) {
      const existing = store.getInstance(editingId);
      if (existing) {
        resolvedKey = existing.api_key;
      }
    }

    if (resolvedKey.length < 4) {
      res.status(400).json({ ok: false, error: 'Enter a valid API key to test.' });
      return;
    }

    logger.registerSecret(resolvedKey);
    const settings = store.getSettings();
    const apiVersion = isApiVersion(body.api_version)
      ? body.api_version
      : DEFAULT_API_VERSION_BY_APP[body.app_type];

    const client = createArrClient(
      {
        id: 0,
        app_type: body.app_type,
        base_url: resolvedUrl,
        api_key: resolvedKey,
        api_version: apiVersion,
        sonarr_search_mode: isSonarrMode(body.sonarr_search_mode)
          ? body.sonarr_search_mode
          : 'episode',
        whisparr_mode: isWhisparrMode(body.whisparr_mode) ? body.whisparr_mode : 'v3',
        search_target: isSearchTargetForApp(body.app_type, body.search_target)
          ? body.search_target
          : DEFAULT_SEARCH_TARGET_BY_APP[body.app_type],
      },
      settings.request_timeout_seconds,
      logger,
    );

    try {
      const info = await client.testConnection();
      let queueCount: number | null = null;
      try {
        const q = await client.getQueueStatus();
        queueCount = q.totalCount;
      } catch {
        queueCount = null;
      }

      res.json({
        ok: true,
        app_name: info.appName,
        version: info.version,
        api_version: apiVersion,
        queue_count: queueCount,
        message: `Connected to ${info.appName} v${info.version} (API ${apiVersion}${queueCount !== null ? `, queue: ${queueCount}` : ''})`,
      });
    } catch (err) {
      const message =
        err instanceof ArrClientError || err instanceof Error
          ? err.message
          : 'Connection test failed';
      res.status(200).json({ ok: false, error: message });
    }
  });

  // Live Test Connection for a saved instance
  app.post('/api/instances/:id/test', async (req: Request, res: Response) => {
    const id = parseIdParam(String(req.params.id));
    if (id === null) {
      res.status(400).json({ ok: false, error: 'Invalid instance ID.' });
      return;
    }

    const inst = store.getInstance(id);
    if (!inst) {
      res.status(404).json({ ok: false, error: 'Instance not found.' });
      return;
    }

    logger.registerSecret(inst.api_key);
    const settings = store.getSettings();
    const client = createArrClient(inst, settings.request_timeout_seconds, logger);

    try {
      const info = await client.testConnection();
      let queueCount: number | null = null;
      try {
        const q = await client.getQueueStatus();
        queueCount = q.totalCount;
      } catch {
        queueCount = null;
      }

      store.updateInstanceRunState(inst.id, {
        last_run_status: inst.last_run_status ?? 'ok',
        last_run_message: inst.last_run_message ?? 'Connection verified',
        last_queue_count: queueCount,
        detected_version: info.version,
      });

      const refreshed = store.getInstance(inst.id);
      logger.info(
        'instances',
        `Connection test succeeded for "${inst.name}": ${info.appName} v${info.version}${queueCount !== null ? ` (queue=${queueCount})` : ''}`,
        inst.id,
      );

      res.json({
        ok: true,
        app_name: info.appName,
        version: info.version,
        queue_count: queueCount,
        message: `${info.appName} v${info.version} reachable${queueCount !== null ? ` (queue: ${queueCount})` : ''}`,
        instance: refreshed ? toPublicInstance(refreshed) : null,
      });
    } catch (err) {
      const message =
        err instanceof ArrClientError || err instanceof Error
          ? err.message
          : 'Connection test failed';
      logger.warning(
        'instances',
        `Connection test failed for "${inst.name}": ${message}`,
        inst.id,
      );
      res.status(200).json({ ok: false, error: message });
    }
  });

  // Live Activity (Queue items & active commands) for a saved instance
  app.get('/api/instances/:id/activity', async (req: Request, res: Response) => {
    const id = parseIdParam(String(req.params.id));
    if (id === null) {
      res.status(400).json({ error: 'Invalid instance ID.' });
      return;
    }

    const inst = store.getInstance(id);
    if (!inst) {
      res.status(404).json({ error: 'Instance not found.' });
      return;
    }

    logger.registerSecret(inst.api_key);
    const settings = store.getSettings();
    const client = createArrClient(inst, settings.request_timeout_seconds, logger);

    try {
      const [queueResult, activeTasks] = await Promise.all([
        client.getQueueItems(25),
        client.getActiveCommands(),
      ]);

      res.json({
        instance_id: inst.id,
        total_queue_records: queueResult.totalRecords,
        queue_items: queueResult.items,
        active_tasks: activeTasks,
        fetched_at: new Date().toISOString().replace(/\.\d{3}Z$/, 'Z'),
      });
    } catch (err) {
      const message =
        err instanceof ArrClientError || err instanceof Error
          ? err.message
          : 'Failed to load activity from *arr server';
      logger.warning(
        'instances',
        `Activity fetch failed for "${inst.name}": ${message}`,
        inst.id,
      );
      res.status(502).json({ error: message });
    }
  });

  // Toggle enabled / paused
  app.post('/api/instances/:id/toggle', (req: Request, res: Response) => {
    const id = parseIdParam(String(req.params.id));
    if (id === null) {
      res.status(400).json({ error: 'Invalid instance ID.' });
      return;
    }

    const existing = store.getInstance(id);
    if (!existing) {
      res.status(404).json({ error: 'Instance not found.' });
      return;
    }

    const updated = store.updateInstance(id, { enabled: !existing.enabled });
    if (!updated) {
      res.status(404).json({ error: 'Instance not found.' });
      return;
    }

    scheduler.syncInstance(updated);
    logger.info(
      'instances',
      `Instance "${updated.name}" ${updated.enabled ? 'ENABLED' : 'PAUSED'}`,
      updated.id,
    );
    res.json({ instance: toPublicInstance(updated) });
  });

  // Toggle per-instance dry-run mode
  app.post('/api/instances/:id/toggle-dry-run', (req: Request, res: Response) => {
    const id = parseIdParam(String(req.params.id));
    if (id === null) {
      res.status(400).json({ error: 'Invalid instance ID.' });
      return;
    }

    const existing = store.getInstance(id);
    if (!existing) {
      res.status(404).json({ error: 'Instance not found.' });
      return;
    }

    const updated = store.updateInstance(id, { dry_run: !existing.dry_run });
    if (!updated) {
      res.status(404).json({ error: 'Instance not found.' });
      return;
    }

    logger.info(
      'instances',
      `Instance "${updated.name}" dry-run ${updated.dry_run ? 'ENABLED' : 'DISABLED'}`,
      updated.id,
    );
    res.json({ instance: toPublicInstance(updated) });
  });

  // Manual Run Now & Dry Run
  app.post('/api/instances/:id/run', async (req: Request, res: Response) => {
    const id = parseIdParam(String(req.params.id));
    if (id === null) {
      res.status(400).json({ error: 'Invalid instance ID.' });
      return;
    }

    const result = await engine.runInstance(id, { forceDryRun: false, manual: true });
    const refreshed = store.getInstance(id);
    res.json({
      result,
      instance: refreshed ? toPublicInstance(refreshed) : null,
      global_searches_last_hour: store.countSearchesLastHour(null),
    });
  });

  app.post('/api/instances/:id/dry-run', async (req: Request, res: Response) => {
    const id = parseIdParam(String(req.params.id));
    if (id === null) {
      res.status(400).json({ error: 'Invalid instance ID.' });
      return;
    }

    const result = await engine.runInstance(id, { forceDryRun: true, manual: true });
    const refreshed = store.getInstance(id);
    res.json({
      result,
      instance: refreshed ? toPublicInstance(refreshed) : null,
      global_searches_last_hour: store.countSearchesLastHour(null),
    });
  });

  // History & Cooldowns
  app.get('/api/history', (req: Request, res: Response) => {
    const rawInstId = typeof req.query.instance_id === 'string' ? req.query.instance_id : '';
    const instanceId = rawInstId ? parseIdParam(rawInstId) : null;
    const rawPass = typeof req.query.pass_type === 'string' ? req.query.pass_type : '';
    const passType: PassType | null =
      rawPass === 'missing' || rawPass === 'cutoff' ? rawPass : null;
    const searchQuery = typeof req.query.q === 'string' ? req.query.q : null;
    const includeDryRun = req.query.include_dry_run !== '0';
    const limit = parseOptionalNumber(req.query.limit) ?? 100;
    const offset = parseOptionalNumber(req.query.offset) ?? 0;

    const result = store.listHistory({
      instanceId,
      passType,
      searchQuery,
      includeDryRun,
      limit,
      offset,
    });
    res.json(result);
  });

  app.post('/api/history/:id/clear-cooldown', (req: Request, res: Response) => {
    const id = parseIdParam(String(req.params.id));
    if (id === null) {
      res.status(400).json({ error: 'Invalid history ID.' });
      return;
    }

    const cleared = store.clearItemCooldown(id);
    if (cleared) {
      logger.info('cooldowns', `Manually cleared cooldown for history entry #${id}`);
    }
    res.json({ cleared });
  });

  app.post('/api/instances/:id/clear-cooldowns', (req: Request, res: Response) => {
    const id = parseIdParam(String(req.params.id));
    if (id === null) {
      res.status(400).json({ error: 'Invalid instance ID.' });
      return;
    }

    const inst = store.getInstance(id);
    if (!inst) {
      res.status(404).json({ error: 'Instance not found.' });
      return;
    }

    const count = store.clearInstanceCooldowns(id);
    logger.info(
      'cooldowns',
      `Cleared ${count} active cooldown(s) for "${inst.name}"`,
      inst.id,
    );
    res.json({ cleared_count: count, instance_name: inst.name });
  });

  // Logs
  app.get('/api/logs', (req: Request, res: Response) => {
    const rawLevel =
      typeof req.query.level === 'string' ? req.query.level.toUpperCase() : '';
    const level: LogLevel | null =
      rawLevel === 'DEBUG' ||
      rawLevel === 'INFO' ||
      rawLevel === 'WARNING' ||
      rawLevel === 'ERROR'
        ? rawLevel
        : null;
    const rawInstId = typeof req.query.instance_id === 'string' ? req.query.instance_id : '';
    const instanceId = rawInstId ? parseIdParam(rawInstId) : null;
    const searchQuery = typeof req.query.q === 'string' ? req.query.q : null;
    const limit = parseOptionalNumber(req.query.limit) ?? 250;

    const logs = store.listLogs({ level, instanceId, searchQuery, limit });
    res.json({ logs });
  });

  app.delete('/api/logs', (_req: Request, res: Response) => {
    const deleted = store.clearLogs();
    logger.info('logs', `Cleared ${deleted} stored log entries`);
    res.json({ deleted });
  });

  // Weekly Schedule Rules
  app.get('/api/schedules', (_req: Request, res: Response) => {
    const rules = store.listScheduleRules();
    const now = new Date();
    const pad2 = (n: number) => String(n).padStart(2, '0');
    const serverTimezone =
      Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC';
    res.json({
      rules,
      server_time_iso: now.toISOString(),
      server_timezone: serverTimezone,
      server_day_of_week: now.getDay(),
      server_time_hhmm: `${pad2(now.getHours())}:${pad2(now.getMinutes())}`,
    });
  });

  app.post('/api/schedules', (req: Request, res: Response) => {
    const body = (req.body ?? {}) as Record<string, unknown>;
    if (typeof body.name !== 'string' || !body.name.trim()) {
      res.status(400).json({ error: 'Schedule rule name is required.' });
      return;
    }
    if (!isScheduleAction(body.action)) {
      res.status(400).json({ error: 'Action must be "pause" or "override".' });
      return;
    }
    const days = parseDaysArray(body.days_of_week);
    if (!days || days.length === 0) {
      res.status(400).json({ error: 'Select at least one day of the week.' });
      return;
    }
    if (typeof body.start_time !== 'string' || typeof body.end_time !== 'string') {
      res.status(400).json({ error: 'Start time and end time are required.' });
      return;
    }

    let instanceId: number | null = null;
    if (body.instance_id !== undefined && body.instance_id !== null && body.instance_id !== '') {
      const parsedInst = parseIdParam(String(body.instance_id));
      if (parsedInst === null) {
        res.status(400).json({ error: 'Invalid instance ID.' });
        return;
      }
      instanceId = parsedInst;
    }

    let searchTarget: SearchTarget | null = null;
    if (
      body.search_target !== undefined &&
      body.search_target !== null &&
      body.search_target !== ''
    ) {
      if (!isAnySearchTarget(body.search_target)) {
        res.status(400).json({ error: 'Invalid search_target value.' });
        return;
      }
      searchTarget = body.search_target;
    }

    const input: ScheduleRuleCreateInput = {
      name: body.name,
      instance_id: instanceId,
      enabled: parseOptionalBoolean(body.enabled) ?? true,
      days_of_week: days,
      start_time: body.start_time,
      end_time: body.end_time,
      action: body.action,
      interval_minutes: parseNullableNumber(body.interval_minutes) ?? null,
      selection_strategy: isSelectionStrategy(body.selection_strategy)
        ? body.selection_strategy
        : null,
      search_target: searchTarget,
      missing_batch_size: parseNullableNumber(body.missing_batch_size) ?? null,
      cutoff_batch_size: parseNullableNumber(body.cutoff_batch_size) ?? null,
      max_queue_size: parseNullableNumber(body.max_queue_size) ?? null,
      hourly_search_cap: parseNullableNumber(body.hourly_search_cap) ?? null,
      dry_run: parseNullableBoolean(body.dry_run) ?? null,
    };

    try {
      const created = store.createScheduleRule(input);
      scheduler.syncAllSchedules();
      logger.info(
        'scheduler',
        `Created weekly schedule rule "${created.name}" (${created.action}, ${created.start_time}-${created.end_time})`,
        created.instance_id,
      );
      res.status(201).json({ rule: created });
    } catch (err) {
      const { status, message } = formatSqliteError(err);
      res.status(status).json({ error: message });
    }
  });

  app.put('/api/schedules/:id', (req: Request, res: Response) => {
    const id = parseIdParam(String(req.params.id));
    if (id === null) {
      res.status(400).json({ error: 'Invalid schedule rule ID.' });
      return;
    }

    const body = (req.body ?? {}) as Record<string, unknown>;
    const patch: ScheduleRuleUpdateInput = {};

    if (typeof body.name === 'string') patch.name = body.name;
    if (body.instance_id !== undefined) {
      if (body.instance_id === null || body.instance_id === '') {
        patch.instance_id = null;
      } else {
        const parsedInst = parseIdParam(String(body.instance_id));
        if (parsedInst === null) {
          res.status(400).json({ error: 'Invalid instance ID.' });
          return;
        }
        patch.instance_id = parsedInst;
      }
    }

    const enabled = parseOptionalBoolean(body.enabled);
    if (enabled !== undefined) patch.enabled = enabled;
    if (body.days_of_week !== undefined) {
      const days = parseDaysArray(body.days_of_week);
      if (!days || days.length === 0) {
        res.status(400).json({ error: 'Select at least one day of the week.' });
        return;
      }
      patch.days_of_week = days;
    }
    if (typeof body.start_time === 'string') patch.start_time = body.start_time;
    if (typeof body.end_time === 'string') patch.end_time = body.end_time;
    if (isScheduleAction(body.action)) patch.action = body.action;

    const interval = parseNullableNumber(body.interval_minutes);
    if (interval !== undefined) patch.interval_minutes = interval;
    if (body.selection_strategy !== undefined) {
      patch.selection_strategy = isSelectionStrategy(body.selection_strategy)
        ? body.selection_strategy
        : null;
    }
    if (body.search_target !== undefined) {
      if (body.search_target === null || body.search_target === '') {
        patch.search_target = null;
      } else if (isAnySearchTarget(body.search_target)) {
        patch.search_target = body.search_target;
      } else {
        res.status(400).json({ error: 'Invalid search_target value.' });
        return;
      }
    }
    const missingBatch = parseNullableNumber(body.missing_batch_size);
    if (missingBatch !== undefined) patch.missing_batch_size = missingBatch;
    const cutoffBatch = parseNullableNumber(body.cutoff_batch_size);
    if (cutoffBatch !== undefined) patch.cutoff_batch_size = cutoffBatch;
    const maxQueue = parseNullableNumber(body.max_queue_size);
    if (maxQueue !== undefined) patch.max_queue_size = maxQueue;
    const hourlyCap = parseNullableNumber(body.hourly_search_cap);
    if (hourlyCap !== undefined) patch.hourly_search_cap = hourlyCap;
    const dryRun = parseNullableBoolean(body.dry_run);
    if (dryRun !== undefined) patch.dry_run = dryRun;

    try {
      const updated = store.updateScheduleRule(id, patch);
      if (!updated) {
        res.status(404).json({ error: 'Schedule rule not found.' });
        return;
      }
      scheduler.syncAllSchedules();
      logger.info(
        'scheduler',
        `Updated weekly schedule rule "${updated.name}" (${updated.action}, ${updated.start_time}-${updated.end_time})`,
        updated.instance_id,
      );
      res.json({ rule: updated });
    } catch (err) {
      const { status, message } = formatSqliteError(err);
      res.status(status).json({ error: message });
    }
  });

  app.post('/api/schedules/:id/toggle', (req: Request, res: Response) => {
    const id = parseIdParam(String(req.params.id));
    if (id === null) {
      res.status(400).json({ error: 'Invalid schedule rule ID.' });
      return;
    }

    const existing = store.getScheduleRule(id);
    if (!existing) {
      res.status(404).json({ error: 'Schedule rule not found.' });
      return;
    }

    const updated = store.updateScheduleRule(id, { enabled: !existing.enabled });
    if (!updated) {
      res.status(404).json({ error: 'Schedule rule not found.' });
      return;
    }
    scheduler.syncAllSchedules();
    logger.info(
      'scheduler',
      `Weekly schedule rule "${updated.name}" ${updated.enabled ? 'ENABLED' : 'DISABLED'}`,
      updated.instance_id,
    );
    res.json({ rule: updated });
  });

  app.delete('/api/schedules/:id', (req: Request, res: Response) => {
    const id = parseIdParam(String(req.params.id));
    if (id === null) {
      res.status(400).json({ error: 'Invalid schedule rule ID.' });
      return;
    }

    const existing = store.getScheduleRule(id);
    if (!existing) {
      res.status(404).json({ error: 'Schedule rule not found.' });
      return;
    }

    store.deleteScheduleRule(id);
    scheduler.syncAllSchedules();
    logger.info('scheduler', `Deleted weekly schedule rule "${existing.name}"`, existing.instance_id);
    res.json({ deleted: true, id });
  });

  // Search & Quick-Add (Radarr, Sonarr, Lidarr, Chaptarr/Readarr, Whisparr)
  app.get('/api/instances/:id/add-options', async (req: Request, res: Response) => {
    const id = parseIdParam(String(req.params.id));
    if (id === null) {
      res.status(400).json({ error: 'Invalid instance ID.' });
      return;
    }

    const inst = store.getInstance(id);
    if (!inst) {
      res.status(404).json({ error: 'Instance not found.' });
      return;
    }
    if (
      inst.app_type !== 'radarr' &&
      inst.app_type !== 'sonarr' &&
      inst.app_type !== 'lidarr' &&
      inst.app_type !== 'chaptarr' &&
      inst.app_type !== 'readarr' &&
      inst.app_type !== 'whisparr'
    ) {
      res.status(400).json({
        error:
          'Quick-add options are supported for Radarr, Sonarr, Lidarr, Chaptarr, Readarr, and Whisparr instances.',
      });
      return;
    }

    logger.registerSecret(inst.api_key);
    const settings = store.getSettings();
    const client = createArrClient(inst, settings.request_timeout_seconds, logger);
    if (
      !(client instanceof RadarrClient) &&
      !(client instanceof SonarrClient) &&
      !(client instanceof LidarrClient) &&
      !(client instanceof ReadarrClient)
    ) {
      res.status(400).json({ error: 'Instance does not support quick-add options.' });
      return;
    }

    try {
      const [rootFolders, qualityProfiles, metadataProfiles] = await Promise.all([
        client.getRootFolders(),
        client.getQualityProfileOptions(),
        client instanceof ReadarrClient || client instanceof LidarrClient
          ? client.getMetadataProfileOptions().catch((): MetadataProfileOption[] => [])
          : Promise.resolve<MetadataProfileOption[]>([]),
      ]);

      const saved = store.getInstanceAddDefaults(inst.id);
      const savedFolderValid =
        saved && rootFolders.some((f) => f.path === saved.root_folder_path);
      const savedProfileValid =
        saved && qualityProfiles.some((p) => p.id === saved.quality_profile_id);
      const savedMetadataValid =
        saved &&
        saved.chaptarr_metadata_profile_id > 0 &&
        metadataProfiles.some((m) => m.id === saved.chaptarr_metadata_profile_id);
      const savedLidarrMetadataValid =
        saved &&
        saved.lidarr_metadata_profile_id > 0 &&
        metadataProfiles.some((m) => m.id === saved.lidarr_metadata_profile_id);

      const inferredMediaFormat: ChaptarrMediaFormat =
        inst.search_target === 'ebooks'
          ? 'ebook'
          : inst.search_target === 'audiobooks'
            ? 'audiobook'
            : 'both';

      const effectiveDefaults = {
        root_folder_path: savedFolderValid
          ? saved.root_folder_path
          : (rootFolders[0]?.path ?? saved?.root_folder_path ?? ''),
        quality_profile_id: savedProfileValid
          ? saved.quality_profile_id
          : (qualityProfiles[0]?.id ?? saved?.quality_profile_id ?? 0),
        minimum_availability: saved?.minimum_availability ?? ('released' as const),
        monitored: saved ? saved.monitored : true,
        search_on_add: saved ? saved.search_on_add : true,
        sonarr_monitor: saved?.sonarr_monitor ?? ('all' as const),
        sonarr_series_type: saved?.sonarr_series_type ?? ('standard' as const),
        sonarr_season_folder: saved ? saved.sonarr_season_folder : true,
        chaptarr_metadata_profile_id: savedMetadataValid
          ? saved.chaptarr_metadata_profile_id
          : (metadataProfiles[0]?.id ?? saved?.chaptarr_metadata_profile_id ?? 0),
        chaptarr_monitor: saved?.chaptarr_monitor ?? ('specificBook' as const),
        chaptarr_media_format: saved?.chaptarr_media_format ?? inferredMediaFormat,
        lidarr_metadata_profile_id: savedLidarrMetadataValid
          ? saved.lidarr_metadata_profile_id
          : (metadataProfiles[0]?.id ?? saved?.lidarr_metadata_profile_id ?? 0),
        lidarr_monitor: saved?.lidarr_monitor ?? ('all' as const),
      };

      res.json({
        instance_id: inst.id,
        app_type: inst.app_type,
        root_folders: rootFolders,
        quality_profiles: qualityProfiles,
        metadata_profiles: metadataProfiles,
        defaults: effectiveDefaults,
        has_saved_defaults: Boolean(saved),
      });
    } catch (err) {
      const message =
        err instanceof ArrClientError || err instanceof Error
          ? err.message
          : `Failed to load ${inst.app_type} root folders and quality profiles.`;
      logger.warning(
        'search',
        `Failed to load add options for "${inst.name}": ${message}`,
        inst.id,
      );
      res.status(502).json({ error: message });
    }
  });

  app.put('/api/instances/:id/add-defaults', (req: Request, res: Response) => {
    const id = parseIdParam(String(req.params.id));
    if (id === null) {
      res.status(400).json({ error: 'Invalid instance ID.' });
      return;
    }

    const inst = store.getInstance(id);
    if (!inst) {
      res.status(404).json({ error: 'Instance not found.' });
      return;
    }
    if (
      inst.app_type !== 'radarr' &&
      inst.app_type !== 'sonarr' &&
      inst.app_type !== 'lidarr' &&
      inst.app_type !== 'chaptarr' &&
      inst.app_type !== 'readarr' &&
      inst.app_type !== 'whisparr'
    ) {
      res.status(400).json({
        error:
          'Quick-add defaults are supported for Radarr, Sonarr, Lidarr, Chaptarr, Readarr, and Whisparr instances.',
      });
      return;
    }

    const body = (req.body ?? {}) as Record<string, unknown>;
    const rootFolderPath =
      typeof body.root_folder_path === 'string' ? body.root_folder_path.trim() : '';
    if (!rootFolderPath || rootFolderPath.length > 512) {
      res.status(400).json({ error: 'A valid root folder path is required.' });
      return;
    }

    const profileId = parseOptionalNumber(body.quality_profile_id);
    if (profileId === undefined || !Number.isSafeInteger(profileId) || profileId <= 0) {
      res.status(400).json({ error: 'A valid quality profile is required.' });
      return;
    }

    const availability: RadarrMinimumAvailability | undefined = isRadarrAvailability(
      body.minimum_availability,
    )
      ? body.minimum_availability
      : undefined;
    const monitored = parseOptionalBoolean(body.monitored) ?? true;
    const searchOnAdd = parseOptionalBoolean(body.search_on_add) ?? true;
    const sonarrMonitor = isSonarrMonitorOption(body.sonarr_monitor)
      ? body.sonarr_monitor
      : undefined;
    const sonarrSeriesType = isSonarrSeriesType(body.sonarr_series_type)
      ? body.sonarr_series_type
      : undefined;
    const sonarrSeasonFolder = parseOptionalBoolean(body.sonarr_season_folder);

    const rawMetadataProfileId = parseOptionalNumber(body.chaptarr_metadata_profile_id);
    const chaptarrMetadataProfileId =
      rawMetadataProfileId !== undefined &&
      Number.isSafeInteger(rawMetadataProfileId) &&
      rawMetadataProfileId > 0
        ? rawMetadataProfileId
        : undefined;
    const chaptarrMonitor = isChaptarrMonitorOption(body.chaptarr_monitor)
      ? body.chaptarr_monitor
      : undefined;
    const chaptarrMediaFormat = isChaptarrMediaFormat(body.chaptarr_media_format)
      ? body.chaptarr_media_format
      : undefined;

    const rawLidarrMetadataProfileId = parseOptionalNumber(body.lidarr_metadata_profile_id);
    const lidarrMetadataProfileId =
      rawLidarrMetadataProfileId !== undefined &&
      Number.isSafeInteger(rawLidarrMetadataProfileId) &&
      rawLidarrMetadataProfileId > 0
        ? rawLidarrMetadataProfileId
        : undefined;
    const lidarrMonitor = isLidarrMonitorOption(body.lidarr_monitor)
      ? body.lidarr_monitor
      : undefined;

    try {
      const saved = store.upsertInstanceAddDefaults(inst.id, {
        root_folder_path: rootFolderPath,
        quality_profile_id: profileId,
        minimum_availability: availability,
        monitored,
        search_on_add: searchOnAdd,
        sonarr_monitor: sonarrMonitor,
        sonarr_series_type: sonarrSeriesType,
        sonarr_season_folder: sonarrSeasonFolder,
        chaptarr_metadata_profile_id: chaptarrMetadataProfileId,
        chaptarr_monitor: chaptarrMonitor,
        chaptarr_media_format: chaptarrMediaFormat,
        lidarr_metadata_profile_id: lidarrMetadataProfileId,
        lidarr_monitor: lidarrMonitor,
      });
      logger.info(
        'search',
        `Saved quick-add defaults for "${inst.name}" (folder=${saved.root_folder_path}, profile=${saved.quality_profile_id}, search_on_add=${saved.search_on_add})`,
        inst.id,
      );
      res.json({ defaults: saved });
    } catch (err) {
      const { status, message } = formatSqliteError(err);
      res.status(status).json({ error: message });
    }
  });

  app.get('/api/instances/:id/lookup/movies', async (req: Request, res: Response) => {
    const id = parseIdParam(String(req.params.id));
    if (id === null) {
      res.status(400).json({ error: 'Invalid instance ID.' });
      return;
    }

    const inst = store.getInstance(id);
    if (!inst) {
      res.status(404).json({ error: 'Instance not found.' });
      return;
    }
    if (inst.app_type !== 'radarr') {
      res.status(400).json({ error: 'Movie lookup requires a Radarr instance.' });
      return;
    }

    const query = typeof req.query.q === 'string' ? req.query.q.trim() : '';
    if (!query) {
      res.status(400).json({ error: 'Enter a movie title, TMDB ID, or IMDb ID to search.' });
      return;
    }
    if (query.length > 200) {
      res.status(400).json({ error: 'Search query must be 200 characters or fewer.' });
      return;
    }

    logger.registerSecret(inst.api_key);
    const settings = store.getSettings();
    const client = createArrClient(inst, settings.request_timeout_seconds, logger);
    if (!(client instanceof RadarrClient)) {
      res.status(400).json({ error: 'Instance is not a Radarr client.' });
      return;
    }

    try {
      const results = await client.lookupMovies(query);
      res.json({
        instance_id: inst.id,
        query,
        results,
      });
    } catch (err) {
      const message =
        err instanceof ArrClientError || err instanceof Error
          ? err.message
          : 'Movie lookup failed on Radarr.';
      logger.warning(
        'search',
        `Movie lookup "${query}" failed on "${inst.name}": ${message}`,
        inst.id,
      );
      res.status(502).json({ error: message });
    }
  });

  app.post('/api/instances/:id/movies', async (req: Request, res: Response) => {
    const id = parseIdParam(String(req.params.id));
    if (id === null) {
      res.status(400).json({ error: 'Invalid instance ID.' });
      return;
    }

    const inst = store.getInstance(id);
    if (!inst) {
      res.status(404).json({ error: 'Instance not found.' });
      return;
    }
    if (inst.app_type !== 'radarr') {
      res.status(400).json({ error: 'Adding movies requires a Radarr instance.' });
      return;
    }

    const body = (req.body ?? {}) as Record<string, unknown>;
    const tmdbId = parseOptionalNumber(body.tmdb_id);
    if (tmdbId === undefined || !Number.isSafeInteger(tmdbId) || tmdbId <= 0) {
      res.status(400).json({ error: 'A valid numeric tmdb_id is required.' });
      return;
    }

    const rootFolderPath =
      typeof body.root_folder_path === 'string' ? body.root_folder_path.trim() : '';
    if (!rootFolderPath || rootFolderPath.length > 512) {
      res.status(400).json({ error: 'A valid root_folder_path is required.' });
      return;
    }

    const qualityProfileId = parseOptionalNumber(body.quality_profile_id);
    if (
      qualityProfileId === undefined ||
      !Number.isSafeInteger(qualityProfileId) ||
      qualityProfileId <= 0
    ) {
      res.status(400).json({ error: 'A valid quality_profile_id is required.' });
      return;
    }

    const minimumAvailability: RadarrMinimumAvailability = isRadarrAvailability(
      body.minimum_availability,
    )
      ? body.minimum_availability
      : 'released';
    const monitored = parseOptionalBoolean(body.monitored) ?? true;
    const searchOnAdd = parseOptionalBoolean(body.search_on_add) ?? true;

    logger.registerSecret(inst.api_key);
    const settings = store.getSettings();
    const client = createArrClient(inst, settings.request_timeout_seconds, logger);
    if (!(client instanceof RadarrClient)) {
      res.status(400).json({ error: 'Instance is not a Radarr client.' });
      return;
    }

    try {
      const added = await client.addMovie({
        tmdb_id: tmdbId,
        root_folder_path: rootFolderPath,
        quality_profile_id: qualityProfileId,
        minimum_availability: minimumAvailability,
        monitored,
        search_on_add: searchOnAdd,
      });

      const titleLabel = added.year ? `${added.title} (${added.year})` : added.title;
      logger.info(
        'search',
        `Added movie "${titleLabel}" (TMDB #${added.tmdb_id}) to "${inst.name}"${added.search_triggered ? ' and triggered immediate search' : ''}`,
        inst.id,
      );

      if (added.search_triggered && added.library_movie_id > 0) {
        store.recordSearch({
          instance_id: inst.id,
          media_type: 'movie',
          external_id: String(added.library_movie_id),
          title: titleLabel,
          pass_type: 'missing',
          command_name: 'MoviesSearch',
          is_dry_run: false,
          status: 'triggered',
        });
      }

      res.status(201).json({ movie: added });
    } catch (err) {
      const message =
        err instanceof ArrClientError || err instanceof Error
          ? err.message
          : 'Failed to add movie to Radarr.';
      logger.warning(
        'search',
        `Failed to add TMDB #${tmdbId} to "${inst.name}": ${message}`,
        inst.id,
      );
      if (err instanceof ArrApiError && (err.statusCode === 400 || err.statusCode === 409)) {
        res.status(err.statusCode).json({ error: message });
        return;
      }
      res.status(502).json({ error: message });
    }
  });

  app.post('/api/instances/:id/movies/:movieId/search', async (req: Request, res: Response) => {
    const id = parseIdParam(String(req.params.id));
    const movieId = parseIdParam(String(req.params.movieId));
    if (id === null || movieId === null) {
      res.status(400).json({ error: 'Invalid instance or movie ID.' });
      return;
    }

    const inst = store.getInstance(id);
    if (!inst) {
      res.status(404).json({ error: 'Instance not found.' });
      return;
    }
    if (inst.app_type !== 'radarr') {
      res.status(400).json({ error: 'Movie search requires a Radarr instance.' });
      return;
    }

    const body = (req.body ?? {}) as Record<string, unknown>;
    const rawTitle = typeof body.title === 'string' ? body.title.trim().slice(0, 200) : '';
    const titleLabel = rawTitle || `Movie #${movieId}`;
    const passType: PassType = body.pass_type === 'cutoff' ? 'cutoff' : 'missing';
    const actionLabel = passType === 'cutoff' ? 'Manual Upgrade Search' : 'Manual Search Now';

    logger.registerSecret(inst.api_key);
    const settings = store.getSettings();
    const client = createArrClient(inst, settings.request_timeout_seconds, logger);
    if (!(client instanceof RadarrClient)) {
      res.status(400).json({ error: 'Instance is not a Radarr client.' });
      return;
    }

    try {
      const cmd = await client.triggerMovieSearchById(movieId);
      store.recordSearch({
        instance_id: inst.id,
        media_type: 'movie',
        external_id: String(movieId),
        title: titleLabel,
        pass_type: passType,
        command_name: cmd.commandName,
        is_dry_run: false,
        status: 'triggered',
      });
      logger.info(
        'search',
        `${actionLabel}: triggered ${cmd.commandName} for "${titleLabel}" on "${inst.name}"${cmd.commandId ? ` (command #${cmd.commandId})` : ''}`,
        inst.id,
      );
      res.json({
        ok: true,
        command_name: cmd.commandName,
        command_id: cmd.commandId,
        status: cmd.status,
        pass_type: passType,
      });
    } catch (err) {
      const message =
        err instanceof ArrClientError || err instanceof Error
          ? err.message
          : 'Failed to trigger MoviesSearch on Radarr.';
      logger.warning(
        'search',
        `${actionLabel} failed for "${titleLabel}" on "${inst.name}": ${message}`,
        inst.id,
      );
      res.status(502).json({ error: message });
    }
  });

  // Search & Quick-Add: Sonarr TV Series
  app.get('/api/instances/:id/lookup/series', async (req: Request, res: Response) => {
    const id = parseIdParam(String(req.params.id));
    if (id === null) {
      res.status(400).json({ error: 'Invalid instance ID.' });
      return;
    }

    const inst = store.getInstance(id);
    if (!inst) {
      res.status(404).json({ error: 'Instance not found.' });
      return;
    }
    if (inst.app_type !== 'sonarr') {
      res.status(400).json({ error: 'TV series lookup requires a Sonarr instance.' });
      return;
    }

    const query = typeof req.query.q === 'string' ? req.query.q.trim() : '';
    if (!query) {
      res.status(400).json({ error: 'Enter a show title, TVDB ID, or IMDb ID to search.' });
      return;
    }
    if (query.length > 200) {
      res.status(400).json({ error: 'Search query must be 200 characters or fewer.' });
      return;
    }

    logger.registerSecret(inst.api_key);
    const settings = store.getSettings();
    const client = createArrClient(inst, settings.request_timeout_seconds, logger);
    if (!(client instanceof SonarrClient)) {
      res.status(400).json({ error: 'Instance is not a Sonarr client.' });
      return;
    }

    try {
      const results = await client.lookupSeries(query);
      res.json({
        instance_id: inst.id,
        query,
        results,
      });
    } catch (err) {
      const message =
        err instanceof ArrClientError || err instanceof Error
          ? err.message
          : 'Series lookup failed on Sonarr.';
      logger.warning(
        'search',
        `Series lookup "${query}" failed on "${inst.name}": ${message}`,
        inst.id,
      );
      res.status(502).json({ error: message });
    }
  });

  app.post('/api/instances/:id/series', async (req: Request, res: Response) => {
    const id = parseIdParam(String(req.params.id));
    if (id === null) {
      res.status(400).json({ error: 'Invalid instance ID.' });
      return;
    }

    const inst = store.getInstance(id);
    if (!inst) {
      res.status(404).json({ error: 'Instance not found.' });
      return;
    }
    if (inst.app_type !== 'sonarr') {
      res.status(400).json({ error: 'Adding TV series requires a Sonarr instance.' });
      return;
    }

    const body = (req.body ?? {}) as Record<string, unknown>;
    const tvdbId = parseOptionalNumber(body.tvdb_id);
    if (tvdbId === undefined || !Number.isSafeInteger(tvdbId) || tvdbId <= 0) {
      res.status(400).json({ error: 'A valid numeric tvdb_id is required.' });
      return;
    }

    const rootFolderPath =
      typeof body.root_folder_path === 'string' ? body.root_folder_path.trim() : '';
    if (!rootFolderPath || rootFolderPath.length > 512) {
      res.status(400).json({ error: 'A valid root_folder_path is required.' });
      return;
    }

    const qualityProfileId = parseOptionalNumber(body.quality_profile_id);
    if (
      qualityProfileId === undefined ||
      !Number.isSafeInteger(qualityProfileId) ||
      qualityProfileId <= 0
    ) {
      res.status(400).json({ error: 'A valid quality_profile_id is required.' });
      return;
    }

    const monitor: SonarrMonitorOption = isSonarrMonitorOption(body.monitor)
      ? body.monitor
      : 'all';
    const seriesType: SonarrSeriesType = isSonarrSeriesType(body.series_type)
      ? body.series_type
      : 'standard';
    const seasonFolder = parseOptionalBoolean(body.season_folder) ?? true;
    const monitored = parseOptionalBoolean(body.monitored) ?? true;
    const searchOnAdd = parseOptionalBoolean(body.search_on_add) ?? true;

    logger.registerSecret(inst.api_key);
    const settings = store.getSettings();
    const client = createArrClient(inst, settings.request_timeout_seconds, logger);
    if (!(client instanceof SonarrClient)) {
      res.status(400).json({ error: 'Instance is not a Sonarr client.' });
      return;
    }

    try {
      const added = await client.addSeries({
        tvdb_id: tvdbId,
        root_folder_path: rootFolderPath,
        quality_profile_id: qualityProfileId,
        monitor,
        series_type: seriesType,
        season_folder: seasonFolder,
        monitored,
        search_on_add: searchOnAdd,
      });

      const titleLabel = added.year ? `${added.title} (${added.year})` : added.title;
      logger.info(
        'search',
        `Added series "${titleLabel}" (TVDB #${added.tvdb_id}) to "${inst.name}"${added.search_triggered ? ' and triggered missing episode search' : ''}`,
        inst.id,
      );

      if (added.search_triggered && added.library_series_id > 0) {
        store.recordSearch({
          instance_id: inst.id,
          media_type: 'series',
          external_id: `series:${added.library_series_id}`,
          parent_id: String(added.library_series_id),
          title: titleLabel,
          pass_type: 'missing',
          command_name: 'SeriesSearch',
          is_dry_run: false,
          status: 'triggered',
        });
      }

      res.status(201).json({ series: added });
    } catch (err) {
      const message =
        err instanceof ArrClientError || err instanceof Error
          ? err.message
          : 'Failed to add series to Sonarr.';
      logger.warning(
        'search',
        `Failed to add TVDB #${tvdbId} to "${inst.name}": ${message}`,
        inst.id,
      );
      if (err instanceof ArrApiError && (err.statusCode === 400 || err.statusCode === 409)) {
        res.status(err.statusCode).json({ error: message });
        return;
      }
      res.status(502).json({ error: message });
    }
  });

  app.post('/api/instances/:id/series/:seriesId/search', async (req: Request, res: Response) => {
    const id = parseIdParam(String(req.params.id));
    const seriesId = parseIdParam(String(req.params.seriesId));
    if (id === null || seriesId === null) {
      res.status(400).json({ error: 'Invalid instance or series ID.' });
      return;
    }

    const inst = store.getInstance(id);
    if (!inst) {
      res.status(404).json({ error: 'Instance not found.' });
      return;
    }
    if (inst.app_type !== 'sonarr') {
      res.status(400).json({ error: 'Series search requires a Sonarr instance.' });
      return;
    }

    const body = (req.body ?? {}) as Record<string, unknown>;
    const rawTitle = typeof body.title === 'string' ? body.title.trim().slice(0, 200) : '';
    const titleLabel = rawTitle || `Series #${seriesId}`;
    const passType: PassType = body.pass_type === 'cutoff' ? 'cutoff' : 'missing';
    const actionLabel = passType === 'cutoff' ? 'Manual Series Upgrade' : 'Manual Series Search';

    logger.registerSecret(inst.api_key);
    const settings = store.getSettings();
    const client = createArrClient(inst, settings.request_timeout_seconds, logger);
    if (!(client instanceof SonarrClient)) {
      res.status(400).json({ error: 'Instance is not a Sonarr client.' });
      return;
    }

    try {
      const cmd = await client.triggerSeriesSearchById(seriesId);
      store.recordSearch({
        instance_id: inst.id,
        media_type: 'series',
        external_id: `series:${seriesId}`,
        parent_id: String(seriesId),
        title: titleLabel,
        pass_type: passType,
        command_name: cmd.commandName,
        is_dry_run: false,
        status: 'triggered',
      });
      logger.info(
        'search',
        `${actionLabel}: triggered ${cmd.commandName} for "${titleLabel}" on "${inst.name}"${cmd.commandId ? ` (command #${cmd.commandId})` : ''}`,
        inst.id,
      );
      res.json({
        ok: true,
        command_name: cmd.commandName,
        command_id: cmd.commandId,
        status: cmd.status,
        pass_type: passType,
      });
    } catch (err) {
      const message =
        err instanceof ArrClientError || err instanceof Error
          ? err.message
          : 'Failed to trigger SeriesSearch on Sonarr.';
      logger.warning(
        'search',
        `${actionLabel} failed for "${titleLabel}" on "${inst.name}": ${message}`,
        inst.id,
      );
      res.status(502).json({ error: message });
    }
  });

  // Search & Quick-Add: Chaptarr / Readarr Books & Audiobooks
  app.get('/api/instances/:id/lookup/books', async (req: Request, res: Response) => {
    const id = parseIdParam(String(req.params.id));
    if (id === null) {
      res.status(400).json({ error: 'Invalid instance ID.' });
      return;
    }

    const inst = store.getInstance(id);
    if (!inst) {
      res.status(404).json({ error: 'Instance not found.' });
      return;
    }
    if (inst.app_type !== 'chaptarr' && inst.app_type !== 'readarr') {
      res.status(400).json({ error: 'Book lookup requires a Chaptarr or Readarr instance.' });
      return;
    }

    const query = typeof req.query.q === 'string' ? req.query.q.trim() : '';
    if (!query) {
      res.status(400).json({ error: 'Enter a book title, author, ISBN, or ASIN to search.' });
      return;
    }
    if (query.length > 200) {
      res.status(400).json({ error: 'Search query must be 200 characters or fewer.' });
      return;
    }

    logger.registerSecret(inst.api_key);
    const settings = store.getSettings();
    const client = createArrClient(inst, settings.request_timeout_seconds, logger);
    if (!(client instanceof ReadarrClient)) {
      res.status(400).json({ error: 'Instance is not a Chaptarr/Readarr client.' });
      return;
    }

    try {
      const results = await client.lookupBooks(query);
      res.json({
        instance_id: inst.id,
        query,
        results,
      });
    } catch (err) {
      const message =
        err instanceof ArrClientError || err instanceof Error
          ? err.message
          : `Book lookup failed on ${inst.app_type}.`;
      logger.warning(
        'search',
        `Book lookup "${query}" failed on "${inst.name}": ${message}`,
        inst.id,
      );
      res.status(502).json({ error: message });
    }
  });

  app.post('/api/instances/:id/books', async (req: Request, res: Response) => {
    const id = parseIdParam(String(req.params.id));
    if (id === null) {
      res.status(400).json({ error: 'Invalid instance ID.' });
      return;
    }

    const inst = store.getInstance(id);
    if (!inst) {
      res.status(404).json({ error: 'Instance not found.' });
      return;
    }
    if (inst.app_type !== 'chaptarr' && inst.app_type !== 'readarr') {
      res.status(400).json({ error: 'Adding books requires a Chaptarr or Readarr instance.' });
      return;
    }

    const body = (req.body ?? {}) as Record<string, unknown>;
    const foreignBookId =
      typeof body.foreign_book_id === 'string' ? body.foreign_book_id.trim() : '';
    if (!foreignBookId || foreignBookId.length > 128) {
      res.status(400).json({ error: 'A valid foreign_book_id is required.' });
      return;
    }

    const lookupHint =
      typeof body.lookup_hint === 'string' && body.lookup_hint.trim()
        ? body.lookup_hint.trim().slice(0, 200)
        : undefined;

    const rootFolderPath =
      typeof body.root_folder_path === 'string' ? body.root_folder_path.trim() : '';
    if (!rootFolderPath || rootFolderPath.length > 512) {
      res.status(400).json({ error: 'A valid root_folder_path is required.' });
      return;
    }

    const qualityProfileId = parseOptionalNumber(body.quality_profile_id);
    if (
      qualityProfileId === undefined ||
      !Number.isSafeInteger(qualityProfileId) ||
      qualityProfileId <= 0
    ) {
      res.status(400).json({ error: 'A valid quality_profile_id is required.' });
      return;
    }

    const rawMetadataProfileId = parseOptionalNumber(body.metadata_profile_id);
    const metadataProfileId =
      rawMetadataProfileId !== undefined &&
      Number.isSafeInteger(rawMetadataProfileId) &&
      rawMetadataProfileId > 0
        ? rawMetadataProfileId
        : 1;

    const monitor: ChaptarrMonitorOption = isChaptarrMonitorOption(body.monitor)
      ? body.monitor
      : 'specificBook';
    const defaultFormat: ChaptarrMediaFormat =
      inst.search_target === 'ebooks'
        ? 'ebook'
        : inst.search_target === 'audiobooks'
          ? 'audiobook'
          : 'both';
    const mediaFormat: ChaptarrMediaFormat = isChaptarrMediaFormat(body.media_format)
      ? body.media_format
      : defaultFormat;
    const monitored = parseOptionalBoolean(body.monitored) ?? true;
    const searchOnAdd = parseOptionalBoolean(body.search_on_add) ?? true;

    logger.registerSecret(inst.api_key);
    const settings = store.getSettings();
    const client = createArrClient(inst, settings.request_timeout_seconds, logger);
    if (!(client instanceof ReadarrClient)) {
      res.status(400).json({ error: 'Instance is not a Chaptarr/Readarr client.' });
      return;
    }

    try {
      const added = await client.addBook({
        foreign_book_id: foreignBookId,
        lookup_hint: lookupHint,
        root_folder_path: rootFolderPath,
        quality_profile_id: qualityProfileId,
        metadata_profile_id: metadataProfileId,
        monitor,
        media_format: mediaFormat,
        monitored,
        search_on_add: searchOnAdd,
      });

      const titleLabel = added.author_name
        ? `${added.author_name} - ${added.title}`
        : added.title;
      logger.info(
        'search',
        `Added book "${titleLabel}" (${added.foreign_book_id}) to "${inst.name}"${added.search_triggered ? ' and triggered immediate search' : ''}`,
        inst.id,
      );

      if (added.search_triggered && added.library_book_id > 0) {
        store.recordSearch({
          instance_id: inst.id,
          media_type: 'book',
          external_id: String(added.library_book_id),
          parent_id: added.library_author_id !== null ? String(added.library_author_id) : null,
          title: titleLabel,
          pass_type: 'missing',
          command_name: 'BookSearch',
          is_dry_run: false,
          status: 'triggered',
        });
      }

      res.status(201).json({ book: added });
    } catch (err) {
      const message =
        err instanceof ArrClientError || err instanceof Error
          ? err.message
          : `Failed to add book to ${inst.app_type}.`;
      logger.warning(
        'search',
        `Failed to add book ${foreignBookId} to "${inst.name}": ${message}`,
        inst.id,
      );
      if (err instanceof ArrApiError && (err.statusCode === 400 || err.statusCode === 409)) {
        res.status(err.statusCode).json({ error: message });
        return;
      }
      res.status(502).json({ error: message });
    }
  });

  app.post('/api/instances/:id/books/:bookId/search', async (req: Request, res: Response) => {
    const id = parseIdParam(String(req.params.id));
    const bookId = parseIdParam(String(req.params.bookId));
    if (id === null || bookId === null) {
      res.status(400).json({ error: 'Invalid instance or book ID.' });
      return;
    }

    const inst = store.getInstance(id);
    if (!inst) {
      res.status(404).json({ error: 'Instance not found.' });
      return;
    }
    if (inst.app_type !== 'chaptarr' && inst.app_type !== 'readarr') {
      res.status(400).json({ error: 'Book search requires a Chaptarr or Readarr instance.' });
      return;
    }

    const body = (req.body ?? {}) as Record<string, unknown>;
    const rawTitle = typeof body.title === 'string' ? body.title.trim().slice(0, 200) : '';
    const titleLabel = rawTitle || `Book #${bookId}`;
    const passType: PassType = body.pass_type === 'cutoff' ? 'cutoff' : 'missing';
    const actionLabel = passType === 'cutoff' ? 'Manual Book Upgrade' : 'Manual Book Search';

    logger.registerSecret(inst.api_key);
    const settings = store.getSettings();
    const client = createArrClient(inst, settings.request_timeout_seconds, logger);
    if (!(client instanceof ReadarrClient)) {
      res.status(400).json({ error: 'Instance is not a Chaptarr/Readarr client.' });
      return;
    }

    try {
      const cmd = await client.triggerBookSearchById(bookId);
      store.recordSearch({
        instance_id: inst.id,
        media_type: 'book',
        external_id: String(bookId),
        title: titleLabel,
        pass_type: passType,
        command_name: cmd.commandName,
        is_dry_run: false,
        status: 'triggered',
      });
      logger.info(
        'search',
        `${actionLabel}: triggered ${cmd.commandName} for "${titleLabel}" on "${inst.name}"${cmd.commandId ? ` (command #${cmd.commandId})` : ''}`,
        inst.id,
      );
      res.json({
        ok: true,
        command_name: cmd.commandName,
        command_id: cmd.commandId,
        status: cmd.status,
        pass_type: passType,
      });
    } catch (err) {
      const message =
        err instanceof ArrClientError || err instanceof Error
          ? err.message
          : `Failed to trigger BookSearch on ${inst.app_type}.`;
      logger.warning(
        'search',
        `${actionLabel} failed for "${titleLabel}" on "${inst.name}": ${message}`,
        inst.id,
      );
      res.status(502).json({ error: message });
    }
  });

  // Search & Quick-Add: Whisparr (v3 Scenes/Movies & v2 Sites)
  app.get('/api/instances/:id/lookup/whisparr', async (req: Request, res: Response) => {
    const id = parseIdParam(String(req.params.id));
    if (id === null) {
      res.status(400).json({ error: 'Invalid instance ID.' });
      return;
    }

    const inst = store.getInstance(id);
    if (!inst) {
      res.status(404).json({ error: 'Instance not found.' });
      return;
    }
    if (inst.app_type !== 'whisparr') {
      res.status(400).json({ error: 'This lookup requires a Whisparr instance.' });
      return;
    }

    const query = typeof req.query.q === 'string' ? req.query.q.trim() : '';
    if (!query) {
      res.status(400).json({ error: 'Enter a scene title, studio, performer, or Stash ID to search.' });
      return;
    }
    if (query.length > 200) {
      res.status(400).json({ error: 'Search query must be 200 characters or fewer.' });
      return;
    }

    const rawType = typeof req.query.type === 'string' ? req.query.type.trim().toLowerCase() : 'all';
    const typeFilter: WhisparrLookupTypeFilter =
      rawType === 'scene' || rawType === 'movie' ? rawType : 'all';

    logger.registerSecret(inst.api_key);
    const settings = store.getSettings();
    const client = createArrClient(inst, settings.request_timeout_seconds, logger);
    if (!(client instanceof WhisparrClient)) {
      res.status(400).json({ error: 'Instance is not a Whisparr client.' });
      return;
    }

    try {
      const results = await client.lookupWhisparr(query, typeFilter);
      res.json({
        instance_id: inst.id,
        query,
        whisparr_mode: inst.whisparr_mode,
        results,
      });
    } catch (err) {
      const message =
        err instanceof ArrClientError || err instanceof Error
          ? err.message
          : 'Lookup failed on Whisparr.';
      logger.warning(
        'search',
        `Whisparr lookup "${query}" failed on "${inst.name}": ${message}`,
        inst.id,
      );
      res.status(502).json({ error: message });
    }
  });

  app.post('/api/instances/:id/whisparr', async (req: Request, res: Response) => {
    const id = parseIdParam(String(req.params.id));
    if (id === null) {
      res.status(400).json({ error: 'Invalid instance ID.' });
      return;
    }

    const inst = store.getInstance(id);
    if (!inst) {
      res.status(404).json({ error: 'Instance not found.' });
      return;
    }
    if (inst.app_type !== 'whisparr') {
      res.status(400).json({ error: 'Adding scenes or movies requires a Whisparr instance.' });
      return;
    }

    const body = (req.body ?? {}) as Record<string, unknown>;
    const foreignId =
      typeof body.foreign_id === 'string' ? body.foreign_id.trim() : '';
    if (!foreignId || foreignId.length > 128) {
      res.status(400).json({ error: 'A valid foreign_id is required.' });
      return;
    }

    const rawItemType = typeof body.item_type === 'string' ? body.item_type.trim().toLowerCase() : '';
    const itemType: WhisparrItemType =
      rawItemType === 'movie' || rawItemType === 'scene' || rawItemType === 'site'
        ? rawItemType
        : inst.whisparr_mode === 'v2'
          ? 'site'
          : 'scene';

    const lookupHint =
      typeof body.lookup_hint === 'string' && body.lookup_hint.trim()
        ? body.lookup_hint.trim().slice(0, 200)
        : undefined;

    const rootFolderPath =
      typeof body.root_folder_path === 'string' ? body.root_folder_path.trim() : '';
    if (!rootFolderPath || rootFolderPath.length > 512) {
      res.status(400).json({ error: 'A valid root_folder_path is required.' });
      return;
    }

    const qualityProfileId = parseOptionalNumber(body.quality_profile_id);
    if (
      qualityProfileId === undefined ||
      !Number.isSafeInteger(qualityProfileId) ||
      qualityProfileId <= 0
    ) {
      res.status(400).json({ error: 'A valid quality_profile_id is required.' });
      return;
    }

    const monitored = parseOptionalBoolean(body.monitored) ?? true;
    const searchOnAdd = parseOptionalBoolean(body.search_on_add) ?? true;

    logger.registerSecret(inst.api_key);
    const settings = store.getSettings();
    const client = createArrClient(inst, settings.request_timeout_seconds, logger);
    if (!(client instanceof WhisparrClient)) {
      res.status(400).json({ error: 'Instance is not a Whisparr client.' });
      return;
    }

    try {
      const added = await client.addWhisparrItem({
        foreign_id: foreignId,
        item_type: itemType,
        lookup_hint: lookupHint,
        root_folder_path: rootFolderPath,
        quality_profile_id: qualityProfileId,
        monitored,
        search_on_add: searchOnAdd,
      });

      const titleLabel = added.studio ? `${added.studio} - ${added.title}` : added.title;
      logger.info(
        'search',
        `Added Whisparr ${added.item_type} "${titleLabel}" (${added.foreign_id}) to "${inst.name}"${added.search_triggered ? ' and triggered immediate search' : ''}`,
        inst.id,
      );

      if (added.search_triggered && added.library_id > 0) {
        store.recordSearch({
          instance_id: inst.id,
          media_type:
            added.item_type === 'movie'
              ? 'movie'
              : added.item_type === 'site'
                ? 'episode'
                : 'scene',
          external_id: String(added.library_id),
          title: titleLabel,
          pass_type: 'missing',
          command_name: inst.whisparr_mode === 'v2' ? 'SeriesSearch' : 'MoviesSearch',
          is_dry_run: false,
          status: 'triggered',
        });
      }

      res.status(201).json({ item: added });
    } catch (err) {
      const message =
        err instanceof ArrClientError || err instanceof Error
          ? err.message
          : 'Failed to add item to Whisparr.';
      logger.warning(
        'search',
        `Failed to add Whisparr item ${foreignId} to "${inst.name}": ${message}`,
        inst.id,
      );
      if (err instanceof ArrApiError && (err.statusCode === 400 || err.statusCode === 409)) {
        res.status(err.statusCode).json({ error: message });
        return;
      }
      res.status(502).json({ error: message });
    }
  });

  app.post('/api/instances/:id/whisparr/:itemId/search', async (req: Request, res: Response) => {
    const id = parseIdParam(String(req.params.id));
    const itemId = parseIdParam(String(req.params.itemId));
    if (id === null || itemId === null) {
      res.status(400).json({ error: 'Invalid instance or item ID.' });
      return;
    }

    const inst = store.getInstance(id);
    if (!inst) {
      res.status(404).json({ error: 'Instance not found.' });
      return;
    }
    if (inst.app_type !== 'whisparr') {
      res.status(400).json({ error: 'This search action requires a Whisparr instance.' });
      return;
    }

    const body = (req.body ?? {}) as Record<string, unknown>;
    const rawTitle = typeof body.title === 'string' ? body.title.trim().slice(0, 200) : '';
    const titleLabel = rawTitle || `Item #${itemId}`;
    const passType: PassType = body.pass_type === 'cutoff' ? 'cutoff' : 'missing';
    const actionLabel = passType === 'cutoff' ? 'Manual Whisparr Upgrade' : 'Manual Whisparr Search';

    logger.registerSecret(inst.api_key);
    const settings = store.getSettings();
    const client = createArrClient(inst, settings.request_timeout_seconds, logger);
    if (!(client instanceof WhisparrClient)) {
      res.status(400).json({ error: 'Instance is not a Whisparr client.' });
      return;
    }

    try {
      const cmd = await client.triggerWhisparrSearchById(itemId);
      store.recordSearch({
        instance_id: inst.id,
        media_type: inst.whisparr_mode === 'v2' ? 'episode' : 'scene',
        external_id: String(itemId),
        title: titleLabel,
        pass_type: passType,
        command_name: cmd.commandName,
        is_dry_run: false,
        status: 'triggered',
      });
      logger.info(
        'search',
        `${actionLabel}: triggered ${cmd.commandName} for "${titleLabel}" on "${inst.name}"${cmd.commandId ? ` (command #${cmd.commandId})` : ''}`,
        inst.id,
      );
      res.json({
        ok: true,
        command_name: cmd.commandName,
        command_id: cmd.commandId,
        status: cmd.status,
        pass_type: passType,
      });
    } catch (err) {
      const message =
        err instanceof ArrClientError || err instanceof Error
          ? err.message
          : 'Failed to trigger search on Whisparr.';
      logger.warning(
        'search',
        `${actionLabel} failed for "${titleLabel}" on "${inst.name}": ${message}`,
        inst.id,
      );
      res.status(502).json({ error: message });
    }
  });

  app.get('/api/instances/:id/lookup/music', async (req: Request, res: Response) => {
    const id = parseIdParam(String(req.params.id));
    if (id === null) {
      res.status(400).json({ error: 'Invalid instance ID.' });
      return;
    }

    const inst = store.getInstance(id);
    if (!inst) {
      res.status(404).json({ error: 'Instance not found.' });
      return;
    }
    if (inst.app_type !== 'lidarr') {
      res.status(400).json({ error: 'Music lookup requires a Lidarr instance.' });
      return;
    }

    const query = typeof req.query.q === 'string' ? req.query.q.trim() : '';
    if (!query) {
      res.status(400).json({ error: 'Enter an artist name, album title, or MusicBrainz ID.' });
      return;
    }
    if (query.length > 200) {
      res.status(400).json({ error: 'Search query must be 200 characters or fewer.' });
      return;
    }

    const rawType = typeof req.query.type === 'string' ? req.query.type.trim().toLowerCase() : 'all';
    const typeFilter: LidarrLookupTypeFilter =
      rawType === 'artist' || rawType === 'album' ? rawType : 'all';

    logger.registerSecret(inst.api_key);
    const settings = store.getSettings();
    const client = createArrClient(inst, settings.request_timeout_seconds, logger);
    if (!(client instanceof LidarrClient)) {
      res.status(400).json({ error: 'Instance is not a Lidarr client.' });
      return;
    }

    try {
      const results = await client.lookupMusic(query, typeFilter);
      res.json({
        instance_id: inst.id,
        query,
        results,
      });
    } catch (err) {
      const message =
        err instanceof ArrClientError || err instanceof Error
          ? err.message
          : 'Music lookup failed on Lidarr.';
      logger.warning(
        'search',
        `Lidarr lookup "${query}" failed on "${inst.name}": ${message}`,
        inst.id,
      );
      res.status(502).json({ error: message });
    }
  });

  app.post('/api/instances/:id/music', async (req: Request, res: Response) => {
    const id = parseIdParam(String(req.params.id));
    if (id === null) {
      res.status(400).json({ error: 'Invalid instance ID.' });
      return;
    }

    const inst = store.getInstance(id);
    if (!inst) {
      res.status(404).json({ error: 'Instance not found.' });
      return;
    }
    if (inst.app_type !== 'lidarr') {
      res.status(400).json({ error: 'Adding artists or albums requires a Lidarr instance.' });
      return;
    }

    const body = (req.body ?? {}) as Record<string, unknown>;
    const foreignId =
      typeof body.foreign_id === 'string' ? body.foreign_id.trim() : '';
    if (!foreignId || foreignId.length > 128) {
      res.status(400).json({ error: 'A valid foreign_id is required.' });
      return;
    }

    const rawItemType =
      typeof body.item_type === 'string' ? body.item_type.trim().toLowerCase() : '';
    if (rawItemType !== 'artist' && rawItemType !== 'album') {
      res.status(400).json({ error: 'item_type must be "artist" or "album".' });
      return;
    }
    const itemType: LidarrItemType = rawItemType;

    const lookupHint =
      typeof body.lookup_hint === 'string' && body.lookup_hint.trim()
        ? body.lookup_hint.trim().slice(0, 200)
        : undefined;

    const rootFolderPath =
      typeof body.root_folder_path === 'string' ? body.root_folder_path.trim() : '';
    if (!rootFolderPath || rootFolderPath.length > 512) {
      res.status(400).json({ error: 'A valid root_folder_path is required.' });
      return;
    }

    const qualityProfileId = parseOptionalNumber(body.quality_profile_id);
    if (
      qualityProfileId === undefined ||
      !Number.isSafeInteger(qualityProfileId) ||
      qualityProfileId <= 0
    ) {
      res.status(400).json({ error: 'A valid quality_profile_id is required.' });
      return;
    }

    const metadataProfileId = parseOptionalNumber(body.metadata_profile_id);
    if (
      metadataProfileId === undefined ||
      !Number.isSafeInteger(metadataProfileId) ||
      metadataProfileId <= 0
    ) {
      res.status(400).json({ error: 'A valid metadata_profile_id is required.' });
      return;
    }

    const monitor: LidarrMonitorOption = isLidarrMonitorOption(body.monitor)
      ? body.monitor
      : 'all';
    const monitored = parseOptionalBoolean(body.monitored) ?? true;
    const searchOnAdd = parseOptionalBoolean(body.search_on_add) ?? true;

    logger.registerSecret(inst.api_key);
    const settings = store.getSettings();
    const client = createArrClient(inst, settings.request_timeout_seconds, logger);
    if (!(client instanceof LidarrClient)) {
      res.status(400).json({ error: 'Instance is not a Lidarr client.' });
      return;
    }

    try {
      const added = await client.addMusicItem({
        foreign_id: foreignId,
        item_type: itemType,
        lookup_hint: lookupHint,
        root_folder_path: rootFolderPath,
        quality_profile_id: qualityProfileId,
        metadata_profile_id: metadataProfileId,
        monitor,
        monitored,
        search_on_add: searchOnAdd,
      });

      const titleLabel = added.artist_name
        ? `${added.artist_name} - ${added.title}`
        : added.title;
      logger.info(
        'search',
        `Added Lidarr ${added.item_type} "${titleLabel}" (${added.foreign_id}) to "${inst.name}"${added.search_triggered ? ' and triggered immediate search' : ''}`,
        inst.id,
      );

      if (added.search_triggered && added.library_id > 0) {
        store.recordSearch({
          instance_id: inst.id,
          media_type: added.item_type === 'artist' ? 'artist' : 'album',
          external_id:
            added.item_type === 'artist'
              ? `artist:${added.library_id}`
              : String(added.library_id),
          parent_id: added.library_artist_id ? String(added.library_artist_id) : null,
          title: titleLabel,
          pass_type: 'missing',
          command_name: added.item_type === 'artist' ? 'ArtistSearch' : 'AlbumSearch',
          is_dry_run: false,
          status: 'triggered',
        });
      }

      res.status(201).json({ item: added });
    } catch (err) {
      const message =
        err instanceof ArrClientError || err instanceof Error
          ? err.message
          : 'Failed to add item to Lidarr.';
      logger.warning(
        'search',
        `Failed to add Lidarr ${itemType} ${foreignId} to "${inst.name}": ${message}`,
        inst.id,
      );
      if (err instanceof ArrApiError && (err.statusCode === 400 || err.statusCode === 409)) {
        res.status(err.statusCode).json({ error: message });
        return;
      }
      res.status(502).json({ error: message });
    }
  });

  app.post('/api/instances/:id/music/:itemId/search', async (req: Request, res: Response) => {
    const id = parseIdParam(String(req.params.id));
    const itemId = parseIdParam(String(req.params.itemId));
    if (id === null || itemId === null) {
      res.status(400).json({ error: 'Invalid instance or item ID.' });
      return;
    }

    const inst = store.getInstance(id);
    if (!inst) {
      res.status(404).json({ error: 'Instance not found.' });
      return;
    }
    if (inst.app_type !== 'lidarr') {
      res.status(400).json({ error: 'This search action requires a Lidarr instance.' });
      return;
    }

    const body = (req.body ?? {}) as Record<string, unknown>;
    const rawItemType =
      typeof body.item_type === 'string' ? body.item_type.trim().toLowerCase() : '';
    if (rawItemType !== 'artist' && rawItemType !== 'album') {
      res.status(400).json({ error: 'item_type must be "artist" or "album".' });
      return;
    }
    const itemType: LidarrItemType = rawItemType;
    const rawTitle = typeof body.title === 'string' ? body.title.trim().slice(0, 200) : '';
    const titleLabel =
      rawTitle || `${itemType === 'artist' ? 'Artist' : 'Album'} #${itemId}`;
    const passType: PassType = body.pass_type === 'cutoff' ? 'cutoff' : 'missing';
    const actionLabel = passType === 'cutoff' ? 'Manual Lidarr Upgrade' : 'Manual Lidarr Search';

    logger.registerSecret(inst.api_key);
    const settings = store.getSettings();
    const client = createArrClient(inst, settings.request_timeout_seconds, logger);
    if (!(client instanceof LidarrClient)) {
      res.status(400).json({ error: 'Instance is not a Lidarr client.' });
      return;
    }

    try {
      const cmd = await client.triggerMusicSearchById(itemId, itemType);
      store.recordSearch({
        instance_id: inst.id,
        media_type: itemType,
        external_id: itemType === 'artist' ? `artist:${itemId}` : String(itemId),
        title: titleLabel,
        pass_type: passType,
        command_name: cmd.commandName,
        is_dry_run: false,
        status: 'triggered',
      });
      logger.info(
        'search',
        `${actionLabel}: triggered ${cmd.commandName} for "${titleLabel}" on "${inst.name}"${cmd.commandId ? ` (command #${cmd.commandId})` : ''}`,
        inst.id,
      );
      res.json({
        ok: true,
        command_name: cmd.commandName,
        command_id: cmd.commandId,
        status: cmd.status,
        pass_type: passType,
      });
    } catch (err) {
      const message =
        err instanceof ArrClientError || err instanceof Error
          ? err.message
          : 'Failed to trigger search on Lidarr.';
      logger.warning(
        'search',
        `${actionLabel} failed for "${titleLabel}" on "${inst.name}": ${message}`,
        inst.id,
      );
      res.status(502).json({ error: message });
    }
  });

  // API 404 handler (prevent HTML fallback on unknown /api routes)
  app.use('/api', (_req: Request, res: Response) => {
    res.status(404).json({ error: 'API endpoint not found' });
  });

  // Frontend serving: Vite middleware in development, compiled dist/ in production
  if (!IS_PRODUCTION) {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(__dirname, 'dist');
    app.use(express.static(distDir, { index: false }));
    app.get('*', (_req: Request, res: Response) => {
      res.sendFile(path.join(distDir, 'index.html'));
    });
  }

  scheduler.start();

  const server = app.listen(PORT, HOST, () => {
    logger.info(
      'server',
      `Butlarr listening on http://${HOST}:${PORT} (mode=${IS_PRODUCTION ? 'production' : 'development'}, db=${store.dbPath})`,
    );
  });

  let shuttingDown = false;
  const shutdown = (signal: string) => {
    if (shuttingDown) return;
    shuttingDown = true;
    logger.info('server', `Received ${signal}, shutting down gracefully...`);
    scheduler.stop();

    const forceTimer = setTimeout(() => {
      try {
        store.close();
      } catch {
        // Ignore close errors during forced exit.
      }
      process.exit(0);
    }, 5000);
    forceTimer.unref();

    server.close(() => {
      clearTimeout(forceTimer);
      try {
        store.close();
      } catch {
        // Ignore close errors during shutdown.
      }
      process.exit(0);
    });
  };

  process.on('SIGINT', () => shutdown('SIGINT'));
  process.on('SIGTERM', () => shutdown('SIGTERM'));
  process.on('unhandledRejection', (reason) => {
    const msg = reason instanceof Error ? reason.stack ?? reason.message : String(reason);
    logger.error('server', `Unhandled promise rejection: ${msg}`);
  });
  process.on('uncaughtException', (err) => {
    logger.error('server', `Uncaught exception: ${err.stack ?? err.message}`);
    process.exit(1);
  });
}

void startServer().catch((err) => {
  console.error('Fatal startup error:', err);
  process.exit(1);
});
