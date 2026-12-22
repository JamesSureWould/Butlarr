import 'dotenv/config';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import express, { type Request, type Response } from 'express';
import { ArrClientError, createArrClient } from './server/arrClient.ts';
import { DatabaseStore } from './server/db.ts';
import { HuntingEngine } from './server/hunter.ts';
import { AppLogger } from './server/logger.ts';
import { HuntScheduler } from './server/scheduler.ts';
import { maskApiKey, validateArrUrl } from './server/security.ts';
import {
  ALLOWED_SEARCH_TARGETS_BY_APP,
  APP_TYPES,
  DEFAULT_API_VERSION_BY_APP,
  DEFAULT_SEARCH_TARGET_BY_APP,
  type ApiVersion,
  type AppType,
  type DashboardTimerStyle,
  type InstanceCreateInput,
  type InstanceRecord,
  type InstanceUpdateInput,
  type LogLevel,
  type PassType,
  type PublicInstance,
  type SearchTarget,
  type SelectionStrategy,
  type SonarrSearchMode,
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

function toPublicInstance(inst: InstanceRecord): PublicInstance {
  const { api_key, ...rest } = inst;
  return {
    ...rest,
    masked_api_key: maskApiKey(api_key),
    searches_last_hour: store.countSearchesLastHour(inst.id),
    next_run_at: scheduler.getNextRunIso(inst.id),
    is_running: engine.isRunning(inst.id),
  };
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
    const instances = store.listInstances().map(toPublicInstance);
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
    const instances = store.listInstances().map(toPublicInstance);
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
