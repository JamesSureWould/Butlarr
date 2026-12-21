import type { DatabaseStore } from './db.ts';
import { redactSecrets } from './security.ts';
import type { LogLevel } from './types.ts';

const LEVEL_PRIORITY: Record<LogLevel, number> = {
  DEBUG: 10,
  INFO: 20,
  WARNING: 30,
  ERROR: 40,
};

function parseLogLevel(raw: string | undefined): LogLevel {
  const upper = (raw ?? 'INFO').trim().toUpperCase();
  if (upper === 'DEBUG' || upper === 'INFO' || upper === 'WARNING' || upper === 'ERROR') {
    return upper;
  }
  return 'INFO';
}

export class AppLogger {
  private readonly store: DatabaseStore;
  private readonly minLevel: LogLevel;
  private readonly knownSecrets = new Set<string>();
  private writesSincePrune = 0;

  constructor(store: DatabaseStore, minLevelEnv?: string) {
    this.store = store;
    this.minLevel = parseLogLevel(minLevelEnv);
  }

  registerSecret(secret: string | null | undefined): void {
    if (secret && secret.trim().length >= 6) {
      this.knownSecrets.add(secret.trim());
    }
  }

  private emit(
    level: LogLevel,
    loggerName: string,
    message: string,
    instanceId: number | null = null,
  ): void {
    if (LEVEL_PRIORITY[level] < LEVEL_PRIORITY[this.minLevel]) {
      return;
    }

    const safeMessage = redactSecrets(message, this.knownSecrets);
    const ts = new Date().toISOString();
    const formatted = `${ts} | ${level.padEnd(7)} | ${loggerName} | ${safeMessage}`;

    if (level === 'ERROR') {
      console.error(formatted);
    } else if (level === 'WARNING') {
      console.warn(formatted);
    } else {
      console.log(formatted);
    }

    try {
      this.store.insertLog({
        level,
        loggerName,
        message: safeMessage,
        instanceId,
      });
      this.writesSincePrune += 1;
      if (this.writesSincePrune >= 50) {
        const settings = this.store.getSettings();
        this.store.pruneLogs(settings.log_retention_rows);
        this.writesSincePrune = 0;
      }
    } catch {
      // Never allow log persistence failures to break request or scheduler loops.
    }
  }

  debug(loggerName: string, message: string, instanceId: number | null = null): void {
    this.emit('DEBUG', loggerName, message, instanceId);
  }

  info(loggerName: string, message: string, instanceId: number | null = null): void {
    this.emit('INFO', loggerName, message, instanceId);
  }

  warning(loggerName: string, message: string, instanceId: number | null = null): void {
    this.emit('WARNING', loggerName, message, instanceId);
  }

  error(loggerName: string, message: string, instanceId: number | null = null): void {
    this.emit('ERROR', loggerName, message, instanceId);
  }
}
