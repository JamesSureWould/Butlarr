import fs from 'node:fs';
import path from 'node:path';
import Database from 'better-sqlite3';
import {
  ALLOWED_API_VERSIONS_BY_APP,
  ALLOWED_SEARCH_TARGETS_BY_APP,
  DEFAULT_API_VERSION_BY_APP,
  DEFAULT_SEARCH_TARGET_BY_APP,
  type ApiVersion,
  type AppSettings,
  type AppType,
  type DashboardTimerStyle,
  type InstanceCreateInput,
  type InstanceRecord,
  type InstanceUpdateInput,
  type LogEntry,
  type LogLevel,
  type MediaType,
  type PassType,
  type SearchHistoryCreateInput,
  type SearchHistoryEntry,
  type SearchTarget,
  type SelectionStrategy,
  type SonarrSearchMode,
  type WhisparrMode,
} from './types.ts';
import { validateArrUrl } from './security.ts';

export function utcNowIso(): string {
  return new Date().toISOString().replace(/\.\d{3}Z$/, 'Z');
}

interface RawSettingsRow {
  global_dry_run: number;
  global_hourly_cap: number;
  request_timeout_seconds: number;
  log_retention_rows: number;
  dashboard_timer_style?: string | null;
  updated_at: string;
}

interface RawInstanceRow {
  id: number;
  name: string;
  app_type: AppType;
  base_url: string;
  api_key: string;
  api_version: ApiVersion;
  enabled: number;
  dry_run: number;
  sonarr_search_mode: SonarrSearchMode;
  whisparr_mode: WhisparrMode;
  search_target?: string | null;
  selection_strategy: SelectionStrategy;
  interval_minutes: number;
  missing_batch_size: number;
  cutoff_batch_size: number;
  cooldown_days: number;
  max_queue_size: number;
  hourly_search_cap: number;
  monitored_only: number;
  skip_unreleased: number;
  detected_version: string | null;
  last_queue_count: number | null;
  last_run_at: string | null;
  last_run_status: string | null;
  last_run_message: string | null;
  created_at: string;
  updated_at: string;
}

interface RawHistoryRow {
  id: number;
  instance_id: number;
  instance_name: string | null;
  media_type: MediaType;
  external_id: string;
  parent_id: string | null;
  title: string;
  pass_type: PassType;
  command_name: string;
  is_dry_run: number;
  status: 'triggered' | 'dry_run' | 'failed';
  error_message: string | null;
  cooldown_active: number;
  searched_at: string;
}

interface RawLogRow {
  id: number;
  level: LogLevel;
  logger_name: string;
  instance_id: number | null;
  instance_name: string | null;
  message: string;
  created_at: string;
}

const SCHEMA_SQL = `
CREATE TABLE IF NOT EXISTS app_settings (
  id                      INTEGER PRIMARY KEY CHECK (id = 1),
  global_dry_run          INTEGER NOT NULL DEFAULT 0,
  global_hourly_cap       INTEGER NOT NULL DEFAULT 60 CHECK (global_hourly_cap >= 0),
  request_timeout_seconds INTEGER NOT NULL DEFAULT 30 CHECK (request_timeout_seconds >= 5),
  log_retention_rows      INTEGER NOT NULL DEFAULT 5000 CHECK (log_retention_rows >= 100),
  dashboard_timer_style   TEXT NOT NULL DEFAULT 'clock' CHECK (dashboard_timer_style IN ('clock', 'timestamp')),
  updated_at              TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%SZ', 'now'))
);

INSERT OR IGNORE INTO app_settings (id) VALUES (1);

CREATE TABLE IF NOT EXISTS instances (
  id                  INTEGER PRIMARY KEY AUTOINCREMENT,
  name                TEXT NOT NULL UNIQUE,
  app_type            TEXT NOT NULL CHECK (app_type IN ('radarr', 'sonarr', 'lidarr', 'chaptarr', 'readarr', 'whisparr')),
  base_url            TEXT NOT NULL,
  api_key             TEXT NOT NULL,
  api_version         TEXT NOT NULL DEFAULT 'v3' CHECK (api_version IN ('v1', 'v3', 'v5')),
  enabled             INTEGER NOT NULL DEFAULT 0,
  dry_run             INTEGER NOT NULL DEFAULT 0,
  sonarr_search_mode  TEXT NOT NULL DEFAULT 'episode' CHECK (sonarr_search_mode IN ('episode', 'season')),
  whisparr_mode       TEXT NOT NULL DEFAULT 'v3' CHECK (whisparr_mode IN ('v2', 'v3')),
  search_target       TEXT NOT NULL DEFAULT 'default',
  selection_strategy  TEXT NOT NULL DEFAULT 'random' CHECK (selection_strategy IN ('random', 'newest_first', 'oldest_first')),
  interval_minutes    INTEGER NOT NULL DEFAULT 30 CHECK (interval_minutes >= 1),
  missing_batch_size  INTEGER NOT NULL DEFAULT 2 CHECK (missing_batch_size >= 0),
  cutoff_batch_size   INTEGER NOT NULL DEFAULT 2 CHECK (cutoff_batch_size >= 0),
  cooldown_days       INTEGER NOT NULL DEFAULT 7 CHECK (cooldown_days >= 0),
  max_queue_size      INTEGER NOT NULL DEFAULT 10 CHECK (max_queue_size >= 0),
  hourly_search_cap   INTEGER NOT NULL DEFAULT 20 CHECK (hourly_search_cap >= 0),
  monitored_only      INTEGER NOT NULL DEFAULT 1,
  skip_unreleased     INTEGER NOT NULL DEFAULT 1,
  detected_version    TEXT,
  last_queue_count    INTEGER,
  last_run_at         TEXT,
  last_run_status     TEXT,
  last_run_message    TEXT,
  created_at          TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%SZ', 'now')),
  updated_at          TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%SZ', 'now'))
);

CREATE TABLE IF NOT EXISTS search_history (
  id                  INTEGER PRIMARY KEY AUTOINCREMENT,
  instance_id         INTEGER NOT NULL REFERENCES instances(id) ON DELETE CASCADE,
  media_type          TEXT NOT NULL CHECK (media_type IN ('movie', 'episode', 'season', 'series', 'album', 'artist', 'book', 'author', 'scene')),
  external_id         TEXT NOT NULL,
  parent_id           TEXT,
  title               TEXT NOT NULL,
  pass_type           TEXT NOT NULL CHECK (pass_type IN ('missing', 'cutoff')),
  command_name        TEXT NOT NULL,
  is_dry_run          INTEGER NOT NULL DEFAULT 0,
  status              TEXT NOT NULL CHECK (status IN ('triggered', 'dry_run', 'failed')),
  error_message       TEXT,
  cooldown_active     INTEGER NOT NULL DEFAULT 1,
  searched_at         TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%SZ', 'now'))
);

CREATE INDEX IF NOT EXISTS idx_history_cooldown
  ON search_history (instance_id, media_type, external_id, pass_type, cooldown_active, is_dry_run, searched_at DESC);

CREATE INDEX IF NOT EXISTS idx_history_hourly_instance
  ON search_history (instance_id, is_dry_run, status, searched_at DESC);

CREATE INDEX IF NOT EXISTS idx_history_hourly_global
  ON search_history (is_dry_run, status, searched_at DESC);

CREATE INDEX IF NOT EXISTS idx_history_recent
  ON search_history (searched_at DESC);

CREATE TABLE IF NOT EXISTS app_logs (
  id                  INTEGER PRIMARY KEY AUTOINCREMENT,
  level               TEXT NOT NULL CHECK (level IN ('DEBUG', 'INFO', 'WARNING', 'ERROR')),
  logger_name         TEXT NOT NULL,
  instance_id         INTEGER REFERENCES instances(id) ON DELETE SET NULL,
  message             TEXT NOT NULL,
  created_at          TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%SZ', 'now'))
);

CREATE INDEX IF NOT EXISTS idx_logs_level_time
  ON app_logs (level, created_at DESC);

CREATE INDEX IF NOT EXISTS idx_logs_time
  ON app_logs (created_at DESC);
`;

function resolveApiVersion(appType: AppType, requested?: ApiVersion): ApiVersion {
  const allowed = ALLOWED_API_VERSIONS_BY_APP[appType];
  if (requested && allowed.includes(requested)) {
    return requested;
  }
  return DEFAULT_API_VERSION_BY_APP[appType];
}

function resolveSearchTarget(
  appType: AppType,
  requested?: string | null,
  legacySonarrMode?: SonarrSearchMode,
): SearchTarget {
  const allowed = ALLOWED_SEARCH_TARGETS_BY_APP[appType];
  if (requested && (allowed as readonly string[]).includes(requested)) {
    return requested as SearchTarget;
  }
  if (appType === 'sonarr' && legacySonarrMode) {
    return legacySonarrMode;
  }
  return DEFAULT_SEARCH_TARGET_BY_APP[appType];
}

function mapInstanceRow(row: RawInstanceRow): InstanceRecord {
  const searchTarget = resolveSearchTarget(
    row.app_type,
    row.search_target,
    row.sonarr_search_mode,
  );
  return {
    id: row.id,
    name: row.name,
    app_type: row.app_type,
    base_url: row.base_url,
    api_key: row.api_key,
    api_version: row.api_version,
    enabled: Boolean(row.enabled),
    dry_run: Boolean(row.dry_run),
    sonarr_search_mode:
      searchTarget === 'season' ? 'season' : row.sonarr_search_mode,
    whisparr_mode: row.whisparr_mode,
    search_target: searchTarget,
    selection_strategy: row.selection_strategy,
    interval_minutes: row.interval_minutes,
    missing_batch_size: row.missing_batch_size,
    cutoff_batch_size: row.cutoff_batch_size,
    cooldown_days: row.cooldown_days,
    max_queue_size: row.max_queue_size,
    hourly_search_cap: row.hourly_search_cap,
    monitored_only: Boolean(row.monitored_only),
    skip_unreleased: Boolean(row.skip_unreleased),
    detected_version: row.detected_version,
    last_queue_count: row.last_queue_count,
    last_run_at: row.last_run_at,
    last_run_status: row.last_run_status,
    last_run_message: row.last_run_message,
    created_at: row.created_at,
    updated_at: row.updated_at,
  };
}

function mapHistoryRow(row: RawHistoryRow): SearchHistoryEntry {
  return {
    id: row.id,
    instance_id: row.instance_id,
    instance_name: row.instance_name,
    media_type: row.media_type,
    external_id: row.external_id,
    parent_id: row.parent_id,
    title: row.title,
    pass_type: row.pass_type,
    command_name: row.command_name,
    is_dry_run: Boolean(row.is_dry_run),
    status: row.status,
    error_message: row.error_message,
    cooldown_active: Boolean(row.cooldown_active),
    searched_at: row.searched_at,
  };
}

export class DatabaseStore {
  readonly dbPath: string;
  private readonly db: Database.Database;

  constructor(dataDir: string) {
    const resolvedDir = path.resolve(dataDir);
    fs.mkdirSync(resolvedDir, { recursive: true });

    try {
      fs.accessSync(resolvedDir, fs.constants.R_OK | fs.constants.W_OK);
    } catch {
      const uid = typeof process.getuid === 'function' ? process.getuid() : 'unknown';
      const gid = typeof process.getgid === 'function' ? process.getgid() : 'unknown';
      throw new Error(
        `SQLite data directory "${resolvedDir}" is not writable by uid=${uid} gid=${gid}. ` +
          `Fix host permissions (e.g., chown -R ${uid}:${gid} <host-config-dir>) or set PUID/PGID.`,
      );
    }

    this.dbPath = path.join(resolvedDir, 'app.db');
    if (fs.existsSync(this.dbPath)) {
      const stat = fs.statSync(this.dbPath);
      if (stat.isDirectory()) {
        throw new Error(`Expected SQLite file at "${this.dbPath}", but found a directory.`);
      }
      try {
        fs.accessSync(this.dbPath, fs.constants.R_OK | fs.constants.W_OK);
      } catch {
        const uid = typeof process.getuid === 'function' ? process.getuid() : 'unknown';
        const gid = typeof process.getgid === 'function' ? process.getgid() : 'unknown';
        throw new Error(
          `SQLite file "${this.dbPath}" is not writable by uid=${uid} gid=${gid}.`,
        );
      }
    }

    this.db = new Database(this.dbPath);

    try {
      this.db.pragma('journal_mode = WAL');
    } catch {
      this.db.pragma('journal_mode = DELETE');
    }
    this.db.pragma('synchronous = NORMAL');
    this.db.pragma('foreign_keys = ON');
    this.db.pragma('busy_timeout = 5000');
    this.db.exec(SCHEMA_SQL);
    this.runMigrations();
  }

  private runMigrations(): void {
    const settingsColumns = this.db
      .prepare('PRAGMA table_info(app_settings)')
      .all() as { name: string }[];
    if (!settingsColumns.some((c) => c.name === 'dashboard_timer_style')) {
      this.db.exec(
        "ALTER TABLE app_settings ADD COLUMN dashboard_timer_style TEXT NOT NULL DEFAULT 'clock'",
      );
    }

    const columns = this.db
      .prepare('PRAGMA table_info(instances)')
      .all() as { name: string }[];
    if (!columns.some((c) => c.name === 'search_target')) {
      this.db.exec(
        "ALTER TABLE instances ADD COLUMN search_target TEXT NOT NULL DEFAULT 'default'",
      );
      this.db.exec(
        `UPDATE instances
         SET search_target = CASE app_type
           WHEN 'sonarr' THEN sonarr_search_mode
           WHEN 'radarr' THEN 'movie'
           WHEN 'lidarr' THEN 'album'
           WHEN 'chaptarr' THEN 'book'
           WHEN 'readarr' THEN 'book'
           WHEN 'whisparr' THEN 'both'
           ELSE 'default'
         END
         WHERE search_target = 'default'`,
      );
    }

    const instTable = this.db
      .prepare(
        "SELECT sql FROM sqlite_master WHERE type = 'table' AND name = 'instances'",
      )
      .get() as { sql?: string } | undefined;
    if (instTable?.sql && !instTable.sql.includes("'chaptarr'")) {
      this.db.pragma('foreign_keys = OFF');
      const migrateInstances = this.db.transaction(() => {
        this.db.exec(`
          CREATE TABLE instances_new (
            id                  INTEGER PRIMARY KEY AUTOINCREMENT,
            name                TEXT NOT NULL UNIQUE,
            app_type            TEXT NOT NULL CHECK (app_type IN ('radarr', 'sonarr', 'lidarr', 'chaptarr', 'readarr', 'whisparr')),
            base_url            TEXT NOT NULL,
            api_key             TEXT NOT NULL,
            api_version         TEXT NOT NULL DEFAULT 'v3' CHECK (api_version IN ('v1', 'v3', 'v5')),
            enabled             INTEGER NOT NULL DEFAULT 0,
            dry_run             INTEGER NOT NULL DEFAULT 0,
            sonarr_search_mode  TEXT NOT NULL DEFAULT 'episode' CHECK (sonarr_search_mode IN ('episode', 'season')),
            whisparr_mode       TEXT NOT NULL DEFAULT 'v3' CHECK (whisparr_mode IN ('v2', 'v3')),
            search_target       TEXT NOT NULL DEFAULT 'default',
            selection_strategy  TEXT NOT NULL DEFAULT 'random' CHECK (selection_strategy IN ('random', 'newest_first', 'oldest_first')),
            interval_minutes    INTEGER NOT NULL DEFAULT 30 CHECK (interval_minutes >= 1),
            missing_batch_size  INTEGER NOT NULL DEFAULT 2 CHECK (missing_batch_size >= 0),
            cutoff_batch_size   INTEGER NOT NULL DEFAULT 2 CHECK (cutoff_batch_size >= 0),
            cooldown_days       INTEGER NOT NULL DEFAULT 7 CHECK (cooldown_days >= 0),
            max_queue_size      INTEGER NOT NULL DEFAULT 10 CHECK (max_queue_size >= 0),
            hourly_search_cap   INTEGER NOT NULL DEFAULT 20 CHECK (hourly_search_cap >= 0),
            monitored_only      INTEGER NOT NULL DEFAULT 1,
            skip_unreleased     INTEGER NOT NULL DEFAULT 1,
            detected_version    TEXT,
            last_queue_count    INTEGER,
            last_run_at         TEXT,
            last_run_status     TEXT,
            last_run_message    TEXT,
            created_at          TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%SZ', 'now')),
            updated_at          TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%SZ', 'now'))
          );
          INSERT INTO instances_new (
            id, name, app_type, base_url, api_key, api_version,
            enabled, dry_run, sonarr_search_mode, whisparr_mode, search_target,
            selection_strategy, interval_minutes, missing_batch_size, cutoff_batch_size,
            cooldown_days, max_queue_size, hourly_search_cap, monitored_only, skip_unreleased,
            detected_version, last_queue_count, last_run_at, last_run_status, last_run_message,
            created_at, updated_at
          )
          SELECT
            id, name, app_type, base_url, api_key, api_version,
            enabled, dry_run, sonarr_search_mode, whisparr_mode, search_target,
            selection_strategy, interval_minutes, missing_batch_size, cutoff_batch_size,
            cooldown_days, max_queue_size, hourly_search_cap, monitored_only, skip_unreleased,
            detected_version, last_queue_count, last_run_at, last_run_status, last_run_message,
            created_at, updated_at
          FROM instances;
          DROP TABLE instances;
          ALTER TABLE instances_new RENAME TO instances;
        `);
      });
      try {
        migrateInstances();
      } finally {
        this.db.pragma('foreign_keys = ON');
      }
    }

    const histTable = this.db
      .prepare(
        "SELECT sql FROM sqlite_master WHERE type = 'table' AND name = 'search_history'",
      )
      .get() as { sql?: string } | undefined;
    if (histTable?.sql && !histTable.sql.includes("'artist'")) {
      this.db.pragma('foreign_keys = OFF');
      const migrateHistory = this.db.transaction(() => {
        this.db.exec(`
          CREATE TABLE search_history_new (
            id                  INTEGER PRIMARY KEY AUTOINCREMENT,
            instance_id         INTEGER NOT NULL REFERENCES instances(id) ON DELETE CASCADE,
            media_type          TEXT NOT NULL CHECK (media_type IN ('movie', 'episode', 'season', 'series', 'album', 'artist', 'book', 'author', 'scene')),
            external_id         TEXT NOT NULL,
            parent_id           TEXT,
            title               TEXT NOT NULL,
            pass_type           TEXT NOT NULL CHECK (pass_type IN ('missing', 'cutoff')),
            command_name        TEXT NOT NULL,
            is_dry_run          INTEGER NOT NULL DEFAULT 0,
            status              TEXT NOT NULL CHECK (status IN ('triggered', 'dry_run', 'failed')),
            error_message       TEXT,
            cooldown_active     INTEGER NOT NULL DEFAULT 1,
            searched_at         TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%SZ', 'now'))
          );
          INSERT INTO search_history_new (
            id, instance_id, media_type, external_id, parent_id, title,
            pass_type, command_name, is_dry_run, status, error_message,
            cooldown_active, searched_at
          )
          SELECT id, instance_id, media_type, external_id, parent_id, title,
                 pass_type, command_name, is_dry_run, status, error_message,
                 cooldown_active, searched_at
          FROM search_history;
          DROP TABLE search_history;
          ALTER TABLE search_history_new RENAME TO search_history;
          CREATE INDEX IF NOT EXISTS idx_history_cooldown
            ON search_history (instance_id, media_type, external_id, pass_type, cooldown_active, is_dry_run, searched_at DESC);
          CREATE INDEX IF NOT EXISTS idx_history_hourly_instance
            ON search_history (instance_id, is_dry_run, status, searched_at DESC);
          CREATE INDEX IF NOT EXISTS idx_history_hourly_global
            ON search_history (is_dry_run, status, searched_at DESC);
          CREATE INDEX IF NOT EXISTS idx_history_recent
            ON search_history (searched_at DESC);
        `);
      });
      try {
        migrateHistory();
      } finally {
        this.db.pragma('foreign_keys = ON');
      }
    }
  }

  ping(): boolean {
    const row = this.db.prepare('SELECT 1 AS ok').get() as { ok: number } | undefined;
    return row?.ok === 1;
  }

  close(): void {
    this.db.close();
  }

  getSettings(): AppSettings {
    const row = this.db
      .prepare(
        `SELECT global_dry_run, global_hourly_cap, request_timeout_seconds,
                log_retention_rows, dashboard_timer_style, updated_at
         FROM app_settings
         WHERE id = 1`,
      )
      .get() as RawSettingsRow | undefined;

    if (!row) {
      return {
        global_dry_run: false,
        global_hourly_cap: 60,
        request_timeout_seconds: 30,
        log_retention_rows: 5000,
        dashboard_timer_style: 'clock',
        updated_at: utcNowIso(),
      };
    }

    const timerStyle: DashboardTimerStyle =
      row.dashboard_timer_style === 'timestamp' ? 'timestamp' : 'clock';

    return {
      global_dry_run: Boolean(row.global_dry_run),
      global_hourly_cap: row.global_hourly_cap,
      request_timeout_seconds: row.request_timeout_seconds,
      log_retention_rows: row.log_retention_rows,
      dashboard_timer_style: timerStyle,
      updated_at: row.updated_at,
    };
  }

  updateSettings(patch: Partial<Omit<AppSettings, 'updated_at'>>): AppSettings {
    const current = this.getSettings();
    const timerStyle: DashboardTimerStyle =
      patch.dashboard_timer_style === 'timestamp' || patch.dashboard_timer_style === 'clock'
        ? patch.dashboard_timer_style
        : current.dashboard_timer_style;

    const next: AppSettings = {
      global_dry_run: patch.global_dry_run ?? current.global_dry_run,
      global_hourly_cap: Math.max(
        0,
        Math.min(10000, Math.floor(patch.global_hourly_cap ?? current.global_hourly_cap)),
      ),
      request_timeout_seconds: Math.max(
        5,
        Math.min(
          300,
          Math.floor(patch.request_timeout_seconds ?? current.request_timeout_seconds),
        ),
      ),
      log_retention_rows: Math.max(
        100,
        Math.min(
          100000,
          Math.floor(patch.log_retention_rows ?? current.log_retention_rows),
        ),
      ),
      dashboard_timer_style: timerStyle,
      updated_at: utcNowIso(),
    };

    this.db
      .prepare(
        `UPDATE app_settings
         SET global_dry_run = ?,
             global_hourly_cap = ?,
             request_timeout_seconds = ?,
             log_retention_rows = ?,
             dashboard_timer_style = ?,
             updated_at = ?
         WHERE id = 1`,
      )
      .run(
        next.global_dry_run ? 1 : 0,
        next.global_hourly_cap,
        next.request_timeout_seconds,
        next.log_retention_rows,
        next.dashboard_timer_style,
        next.updated_at,
      );

    return next;
  }

  listInstances(enabledOnly = false): InstanceRecord[] {
    const sql = enabledOnly
      ? 'SELECT * FROM instances WHERE enabled = 1 ORDER BY name COLLATE NOCASE ASC'
      : 'SELECT * FROM instances ORDER BY name COLLATE NOCASE ASC';
    const rows = this.db.prepare(sql).all() as RawInstanceRow[];
    return rows.map(mapInstanceRow);
  }

  getInstance(id: number): InstanceRecord | null {
    const row = this.db
      .prepare('SELECT * FROM instances WHERE id = ?')
      .get(id) as RawInstanceRow | undefined;
    return row ? mapInstanceRow(row) : null;
  }

  createInstance(input: InstanceCreateInput): InstanceRecord {
    const cleanName = input.name.trim();
    if (!cleanName) {
      throw new Error('Instance name is required');
    }
    const cleanUrl = validateArrUrl(input.base_url);
    const cleanKey = input.api_key.trim();
    if (cleanKey.length < 4) {
      throw new Error('API key must be at least 4 characters');
    }

    const apiVersion = resolveApiVersion(input.app_type, input.api_version);
    const searchTarget = resolveSearchTarget(
      input.app_type,
      input.search_target,
      input.sonarr_search_mode,
    );
    const sonarrMode: SonarrSearchMode =
      searchTarget === 'season' ? 'season' : (input.sonarr_search_mode ?? 'episode');
    const now = utcNowIso();

    const result = this.db
      .prepare(
        `INSERT INTO instances (
          name, app_type, base_url, api_key, api_version,
          enabled, dry_run, sonarr_search_mode, whisparr_mode, search_target,
          selection_strategy, interval_minutes, missing_batch_size,
          cutoff_batch_size, cooldown_days, max_queue_size,
          hourly_search_cap, monitored_only, skip_unreleased,
          created_at, updated_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(
        cleanName,
        input.app_type,
        cleanUrl,
        cleanKey,
        apiVersion,
        0, // Always start paused/disabled for safety
        input.dry_run ? 1 : 0,
        sonarrMode,
        input.whisparr_mode ?? 'v3',
        searchTarget,
        input.selection_strategy ?? 'random',
        Math.max(1, Math.min(10080, Math.floor(input.interval_minutes ?? 30))),
        Math.max(0, Math.min(100, Math.floor(input.missing_batch_size ?? 2))),
        Math.max(0, Math.min(100, Math.floor(input.cutoff_batch_size ?? 2))),
        Math.max(0, Math.min(365, Math.floor(input.cooldown_days ?? 7))),
        Math.max(0, Math.min(1000, Math.floor(input.max_queue_size ?? 10))),
        Math.max(0, Math.min(1000, Math.floor(input.hourly_search_cap ?? 20))),
        input.monitored_only === false ? 0 : 1,
        input.skip_unreleased === false ? 0 : 1,
        now,
        now,
      );

    const created = this.getInstance(Number(result.lastInsertRowid));
    if (!created) {
      throw new Error('Failed to load created instance');
    }
    return created;
  }

  updateInstance(id: number, patch: InstanceUpdateInput): InstanceRecord | null {
    const existing = this.getInstance(id);
    if (!existing) {
      return null;
    }

    const nextName = patch.name !== undefined ? patch.name.trim() : existing.name;
    if (!nextName) {
      throw new Error('Instance name cannot be blank');
    }

    const nextAppType = patch.app_type ?? existing.app_type;
    const nextUrl =
      patch.base_url !== undefined ? validateArrUrl(patch.base_url) : existing.base_url;

    let nextKey = existing.api_key;
    if (patch.api_key !== undefined && patch.api_key.trim().length > 0) {
      const trimmedKey = patch.api_key.trim();
      if (trimmedKey.length < 4) {
        throw new Error('API key must be at least 4 characters');
      }
      nextKey = trimmedKey;
    }

    const nextApiVersion = resolveApiVersion(
      nextAppType,
      patch.api_version ?? existing.api_version,
    );
    const nextSearchTarget = resolveSearchTarget(
      nextAppType,
      patch.search_target ?? (patch.app_type && patch.app_type !== existing.app_type ? undefined : existing.search_target),
      patch.sonarr_search_mode ?? existing.sonarr_search_mode,
    );
    const nextSonarrMode: SonarrSearchMode =
      nextSearchTarget === 'season'
        ? 'season'
        : nextSearchTarget === 'episode'
          ? 'episode'
          : (patch.sonarr_search_mode ?? existing.sonarr_search_mode);

    const now = utcNowIso();
    this.db
      .prepare(
        `UPDATE instances
         SET name = ?,
             app_type = ?,
             base_url = ?,
             api_key = ?,
             api_version = ?,
             enabled = ?,
             dry_run = ?,
             sonarr_search_mode = ?,
             whisparr_mode = ?,
             search_target = ?,
             selection_strategy = ?,
             interval_minutes = ?,
             missing_batch_size = ?,
             cutoff_batch_size = ?,
             cooldown_days = ?,
             max_queue_size = ?,
             hourly_search_cap = ?,
             monitored_only = ?,
             skip_unreleased = ?,
             updated_at = ?
         WHERE id = ?`,
      )
      .run(
        nextName,
        nextAppType,
        nextUrl,
        nextKey,
        nextApiVersion,
        (patch.enabled ?? existing.enabled) ? 1 : 0,
        (patch.dry_run ?? existing.dry_run) ? 1 : 0,
        nextSonarrMode,
        patch.whisparr_mode ?? existing.whisparr_mode,
        nextSearchTarget,
        patch.selection_strategy ?? existing.selection_strategy,
        Math.max(
          1,
          Math.min(10080, Math.floor(patch.interval_minutes ?? existing.interval_minutes)),
        ),
        Math.max(
          0,
          Math.min(100, Math.floor(patch.missing_batch_size ?? existing.missing_batch_size)),
        ),
        Math.max(
          0,
          Math.min(100, Math.floor(patch.cutoff_batch_size ?? existing.cutoff_batch_size)),
        ),
        Math.max(
          0,
          Math.min(365, Math.floor(patch.cooldown_days ?? existing.cooldown_days)),
        ),
        Math.max(
          0,
          Math.min(1000, Math.floor(patch.max_queue_size ?? existing.max_queue_size)),
        ),
        Math.max(
          0,
          Math.min(1000, Math.floor(patch.hourly_search_cap ?? existing.hourly_search_cap)),
        ),
        (patch.monitored_only ?? existing.monitored_only) ? 1 : 0,
        (patch.skip_unreleased ?? existing.skip_unreleased) ? 1 : 0,
        now,
        id,
      );

    return this.getInstance(id);
  }

  deleteInstance(id: number): boolean {
    const res = this.db.prepare('DELETE FROM instances WHERE id = ?').run(id);
    return res.changes > 0;
  }

  updateInstanceRunState(
    id: number,
    state: {
      last_run_status: string;
      last_run_message: string;
      last_queue_count?: number | null;
      detected_version?: string | null;
      last_run_at?: string;
    },
  ): void {
    const now = utcNowIso();
    this.db
      .prepare(
        `UPDATE instances
         SET last_run_at = ?,
             last_run_status = ?,
             last_run_message = ?,
             last_queue_count = COALESCE(?, last_queue_count),
             detected_version = COALESCE(?, detected_version),
             updated_at = ?
         WHERE id = ?`,
      )
      .run(
        state.last_run_at ?? now,
        state.last_run_status,
        state.last_run_message,
        state.last_queue_count ?? null,
        state.detected_version ?? null,
        now,
        id,
      );
  }

  recordSearch(input: SearchHistoryCreateInput): SearchHistoryEntry {
    const searchedAt = utcNowIso();
    const cooldownActive = input.is_dry_run || input.status !== 'triggered' ? 0 : 1;

    const result = this.db
      .prepare(
        `INSERT INTO search_history (
          instance_id, media_type, external_id, parent_id, title,
          pass_type, command_name, is_dry_run, status, error_message,
          cooldown_active, searched_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(
        input.instance_id,
        input.media_type,
        input.external_id,
        input.parent_id ?? null,
        input.title,
        input.pass_type,
        input.command_name,
        input.is_dry_run ? 1 : 0,
        input.status,
        input.error_message ?? null,
        cooldownActive,
        searchedAt,
      );

    const row = this.db
      .prepare(
        `SELECT h.*, i.name AS instance_name
         FROM search_history h
         LEFT JOIN instances i ON i.id = h.instance_id
         WHERE h.id = ?`,
      )
      .get(Number(result.lastInsertRowid)) as RawHistoryRow;

    return mapHistoryRow(row);
  }

  getActiveCooldownIds(params: {
    instanceId: number;
    mediaType: MediaType | null;
    passType: PassType;
    cooldownDays: number;
  }): Set<string> {
    if (params.cooldownDays <= 0) {
      return new Set();
    }

    const cutoffIso = new Date(
      Date.now() - params.cooldownDays * 24 * 60 * 60 * 1000,
    )
      .toISOString()
      .replace(/\.\d{3}Z$/, 'Z');

    const rows =
      params.mediaType === null
        ? (this.db
            .prepare(
              `SELECT DISTINCT external_id
               FROM search_history
               WHERE instance_id = ?
                 AND pass_type = ?
                 AND cooldown_active = 1
                 AND is_dry_run = 0
                 AND status = 'triggered'
                 AND searched_at >= ?`,
            )
            .all(params.instanceId, params.passType, cutoffIso) as {
            external_id: string;
          }[])
        : (this.db
            .prepare(
              `SELECT DISTINCT external_id
               FROM search_history
               WHERE instance_id = ?
                 AND media_type = ?
                 AND pass_type = ?
                 AND cooldown_active = 1
                 AND is_dry_run = 0
                 AND status = 'triggered'
                 AND searched_at >= ?`,
            )
            .all(params.instanceId, params.mediaType, params.passType, cutoffIso) as {
            external_id: string;
          }[]);

    return new Set(rows.map((r) => String(r.external_id)));
  }

  countSearchesLastHour(instanceId: number | null = null): number {
    const cutoffIso = new Date(Date.now() - 60 * 60 * 1000)
      .toISOString()
      .replace(/\.\d{3}Z$/, 'Z');

    if (instanceId !== null) {
      const row = this.db
        .prepare(
          `SELECT COUNT(*) AS cnt
           FROM search_history
           WHERE instance_id = ?
             AND is_dry_run = 0
             AND status = 'triggered'
             AND searched_at >= ?`,
        )
        .get(instanceId, cutoffIso) as { cnt: number } | undefined;
      return row?.cnt ?? 0;
    }

    const row = this.db
      .prepare(
        `SELECT COUNT(*) AS cnt
         FROM search_history
         WHERE is_dry_run = 0
           AND status = 'triggered'
           AND searched_at >= ?`,
      )
      .get(cutoffIso) as { cnt: number } | undefined;
    return row?.cnt ?? 0;
  }

  listHistory(options: {
    instanceId?: number | null;
    passType?: PassType | null;
    searchQuery?: string | null;
    includeDryRun?: boolean;
    limit?: number;
    offset?: number;
  }): { entries: SearchHistoryEntry[]; total: number } {
    const conditions: string[] = [];
    const params: unknown[] = [];

    if (options.instanceId != null) {
      conditions.push('h.instance_id = ?');
      params.push(options.instanceId);
    }
    if (options.passType === 'missing' || options.passType === 'cutoff') {
      conditions.push('h.pass_type = ?');
      params.push(options.passType);
    }
    if (options.includeDryRun === false) {
      conditions.push('h.is_dry_run = 0');
    }
    if (options.searchQuery && options.searchQuery.trim().length > 0) {
      const likeVal = `%${options.searchQuery.trim()}%`;
      conditions.push('(h.title LIKE ? OR h.external_id LIKE ?)');
      params.push(likeVal, likeVal);
    }

    const where = conditions.length > 0 ? `WHERE ${conditions.join(' AND ')}` : '';
    const limit = Math.max(1, Math.min(250, options.limit ?? 100));
    const offset = Math.max(0, options.offset ?? 0);

    const countRow = this.db
      .prepare(`SELECT COUNT(*) AS cnt FROM search_history h ${where}`)
      .get(...params) as { cnt: number } | undefined;

    const rows = this.db
      .prepare(
        `SELECT h.*, i.name AS instance_name
         FROM search_history h
         LEFT JOIN instances i ON i.id = h.instance_id
         ${where}
         ORDER BY h.searched_at DESC, h.id DESC
         LIMIT ? OFFSET ?`,
      )
      .all(...params, limit, offset) as RawHistoryRow[];

    return {
      entries: rows.map(mapHistoryRow),
      total: countRow?.cnt ?? 0,
    };
  }

  clearItemCooldown(historyId: number): boolean {
    const row = this.db
      .prepare(
        `SELECT instance_id, media_type, external_id, pass_type
         FROM search_history
         WHERE id = ?`,
      )
      .get(historyId) as
      | {
          instance_id: number;
          media_type: MediaType;
          external_id: string;
          pass_type: PassType;
        }
      | undefined;

    if (!row) {
      return false;
    }

    const res = this.db
      .prepare(
        `UPDATE search_history
         SET cooldown_active = 0
         WHERE instance_id = ?
           AND media_type = ?
           AND external_id = ?
           AND pass_type = ?
           AND cooldown_active = 1`,
      )
      .run(row.instance_id, row.media_type, row.external_id, row.pass_type);

    return res.changes > 0;
  }

  clearInstanceCooldowns(instanceId: number): number {
    const res = this.db
      .prepare(
        `UPDATE search_history
         SET cooldown_active = 0
         WHERE instance_id = ?
           AND cooldown_active = 1`,
      )
      .run(instanceId);
    return res.changes;
  }

  insertLog(entry: {
    level: LogLevel;
    loggerName: string;
    message: string;
    instanceId?: number | null;
  }): void {
    this.db
      .prepare(
        `INSERT INTO app_logs (level, logger_name, instance_id, message, created_at)
         VALUES (?, ?, ?, ?, ?)`,
      )
      .run(
        entry.level,
        entry.loggerName,
        entry.instanceId ?? null,
        entry.message,
        utcNowIso(),
      );
  }

  pruneLogs(maxRows: number): number {
    const keep = Math.max(100, Math.floor(maxRows));
    const res = this.db
      .prepare(
        `DELETE FROM app_logs
         WHERE id NOT IN (
           SELECT id FROM app_logs
           ORDER BY id DESC
           LIMIT ?
         )`,
      )
      .run(keep);
    return res.changes;
  }

  clearLogs(): number {
    const res = this.db.prepare('DELETE FROM app_logs').run();
    return res.changes;
  }

  listLogs(options: {
    level?: LogLevel | null;
    instanceId?: number | null;
    searchQuery?: string | null;
    limit?: number;
  }): LogEntry[] {
    const conditions: string[] = [];
    const params: unknown[] = [];

    if (
      options.level === 'DEBUG' ||
      options.level === 'INFO' ||
      options.level === 'WARNING' ||
      options.level === 'ERROR'
    ) {
      conditions.push('l.level = ?');
      params.push(options.level);
    }
    if (options.instanceId != null) {
      conditions.push('l.instance_id = ?');
      params.push(options.instanceId);
    }
    if (options.searchQuery && options.searchQuery.trim().length > 0) {
      conditions.push('l.message LIKE ?');
      params.push(`%${options.searchQuery.trim()}%`);
    }

    const where = conditions.length > 0 ? `WHERE ${conditions.join(' AND ')}` : '';
    const limit = Math.max(1, Math.min(500, options.limit ?? 200));

    const rows = this.db
      .prepare(
        `SELECT l.*, i.name AS instance_name
         FROM app_logs l
         LEFT JOIN instances i ON i.id = l.instance_id
         ${where}
         ORDER BY l.id DESC
         LIMIT ?`,
      )
      .all(...params, limit) as RawLogRow[];

    return rows.map((row) => ({
      id: row.id,
      level: row.level,
      logger_name: row.logger_name,
      instance_id: row.instance_id,
      instance_name: row.instance_name,
      message: row.message,
      created_at: row.created_at,
    }));
  }
}
