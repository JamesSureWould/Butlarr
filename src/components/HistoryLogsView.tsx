import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  RotateCcw,
  Search,
  RefreshCw,
  Trash2,
  Check,
  X,
  History,
  Terminal,
  Columns2,
} from 'lucide-react';
import { api } from '../api';
import {
  APP_THEME_BY_TYPE,
  type Instance,
  type LogEntry,
  type LogLevel,
  type PassType,
  type SearchHistoryEntry,
} from '../types';

interface HistoryLogsViewProps {
  instances: Instance[];
}

type ViewMode = 'combined' | 'history' | 'logs';

function formatUtc(iso: string): string {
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

function levelColor(level: LogLevel): string {
  switch (level) {
    case 'ERROR':
      return 'text-rose-400';
    case 'WARNING':
      return 'text-amber-400';
    case 'DEBUG':
      return 'text-slate-400';
    default:
      return 'text-sky-400';
  }
}

export function HistoryLogsView({ instances }: HistoryLogsViewProps) {
  const [viewMode, setViewMode] = useState<ViewMode>('combined');

  // Shared filters across both Search History and Live Logs
  const [query, setQuery] = useState('');
  const [instanceFilter, setInstanceFilter] = useState('');

  // History state
  const [entries, setEntries] = useState<SearchHistoryEntry[]>([]);
  const [totalHistory, setTotalHistory] = useState(0);
  const [loadingHistory, setLoadingHistory] = useState(true);
  const [historyError, setHistoryError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [passFilter, setPassFilter] = useState<PassType | ''>('');
  const [includeDryRun, setIncludeDryRun] = useState(true);
  const [clearingId, setClearingId] = useState<number | null>(null);
  const [confirmClearInstanceId, setConfirmClearInstanceId] = useState<number | null>(null);
  const [clearingInstanceId, setClearingInstanceId] = useState<number | null>(null);

  // Logs state
  const [logs, setLogs] = useState<LogEntry[]>([]);
  const [loadingLogs, setLoadingLogs] = useState(true);
  const [logsError, setLogsError] = useState<string | null>(null);
  const [levelFilter, setLevelFilter] = useState<LogLevel | ''>('');
  const [autoRefreshLogs, setAutoRefreshLogs] = useState(true);
  const [confirmClearLogs, setConfirmClearLogs] = useState(false);

  const instanceById = useMemo(() => {
    const map = new Map<number, Instance>();
    for (const inst of instances) {
      map.set(inst.id, inst);
    }
    return map;
  }, [instances]);

  const showHistory = viewMode === 'combined' || viewMode === 'history';
  const showLogs = viewMode === 'combined' || viewMode === 'logs';

  const loadHistory = useCallback(async () => {
    setLoadingHistory(true);
    setHistoryError(null);
    try {
      const res = await api.getHistory({
        instanceId: instanceFilter,
        passType: passFilter,
        q: query,
        includeDryRun,
      });
      setEntries(res.entries);
      setTotalHistory(res.total);
    } catch (err) {
      setHistoryError(err instanceof Error ? err.message : 'Failed to load search history');
    } finally {
      setLoadingHistory(false);
    }
  }, [instanceFilter, passFilter, query, includeDryRun]);

  const loadLogs = useCallback(async () => {
    setLogsError(null);
    try {
      const res = await api.getLogs({
        level: levelFilter,
        instanceId: instanceFilter,
        q: query,
      });
      setLogs(res.logs);
    } catch (err) {
      setLogsError(err instanceof Error ? err.message : 'Failed to load logs');
    } finally {
      setLoadingLogs(false);
    }
  }, [levelFilter, instanceFilter, query]);

  useEffect(() => {
    const timer = setTimeout(() => {
      void loadHistory();
    }, 140);
    return () => clearTimeout(timer);
  }, [loadHistory]);

  useEffect(() => {
    setLoadingLogs(true);
    const timer = setTimeout(() => {
      void loadLogs();
    }, 120);
    return () => clearTimeout(timer);
  }, [loadLogs]);

  useEffect(() => {
    if (!autoRefreshLogs || !showLogs) return;
    const interval = setInterval(() => {
      void loadLogs();
    }, 5000);
    return () => clearInterval(interval);
  }, [autoRefreshLogs, showLogs, loadLogs]);

  const handleRefreshAll = () => {
    if (showHistory) void loadHistory();
    if (showLogs) {
      setLoadingLogs(true);
      void loadLogs();
    }
  };

  const handleClearSingleCooldown = async (historyId: number) => {
    setClearingId(historyId);
    setNotice(null);
    try {
      const res = await api.clearItemCooldown(historyId);
      setNotice(
        res.cleared
          ? 'Cooldown reset. Item is eligible on the next cycle.'
          : 'No active cooldown remained for this item.',
      );
      await loadHistory();
    } catch (err) {
      setHistoryError(err instanceof Error ? err.message : 'Failed to reset cooldown');
    } finally {
      setClearingId(null);
    }
  };

  const handleClearInstanceCooldowns = async (instanceId: number) => {
    setClearingInstanceId(instanceId);
    setNotice(null);
    try {
      const res = await api.clearInstanceCooldowns(instanceId);
      setNotice(
        `Cleared ${res.cleared_count} active cooldown(s) for ${res.instance_name}.`,
      );
      setConfirmClearInstanceId(null);
      await loadHistory();
    } catch (err) {
      setHistoryError(err instanceof Error ? err.message : 'Failed to clear cooldowns');
    } finally {
      setClearingInstanceId(null);
    }
  };

  const handleClearLogs = async () => {
    try {
      await api.clearLogs();
      setConfirmClearLogs(false);
      await loadLogs();
    } catch (err) {
      setLogsError(err instanceof Error ? err.message : 'Failed to clear logs');
    }
  };

  const isRefreshing = (showHistory && loadingHistory) || (showLogs && loadingLogs);

  return (
    <div className="space-y-5">
      {/* Unified Filter & Mode Bar */}
      <section className="rounded-lg bg-[#111722] border border-[#1f293b] p-4 space-y-3.5">
        <div className="flex flex-wrap items-end gap-3">
          <div className="space-y-1">
            <span className="block text-xs font-medium text-slate-400">View</span>
            <div
              role="group"
              aria-label="History and logs view mode"
              className="inline-flex items-center p-1 rounded-md bg-[#0b1019] border border-[#28354d]"
            >
              <button
                type="button"
                onClick={() => setViewMode('combined')}
                className={`inline-flex items-center gap-1.5 px-3 py-1 rounded text-xs font-medium transition-colors whitespace-nowrap shrink-0 ${
                  viewMode === 'combined'
                    ? 'bg-[#1c283d] text-sky-300'
                    : 'text-slate-400 hover:text-slate-200'
                }`}
              >
                <Columns2 className="w-3.5 h-3.5" aria-hidden="true" />
                Combined
              </button>
              <button
                type="button"
                onClick={() => setViewMode('history')}
                className={`inline-flex items-center gap-1.5 px-3 py-1 rounded text-xs font-medium transition-colors whitespace-nowrap shrink-0 ${
                  viewMode === 'history'
                    ? 'bg-[#1c283d] text-sky-300'
                    : 'text-slate-400 hover:text-slate-200'
                }`}
              >
                <History className="w-3.5 h-3.5" aria-hidden="true" />
                <span>History</span>
                <span className="font-mono tabular-nums text-[11px] text-slate-400">
                  ({totalHistory})
                </span>
              </button>
              <button
                type="button"
                onClick={() => setViewMode('logs')}
                className={`inline-flex items-center gap-1.5 px-3 py-1 rounded text-xs font-medium transition-colors whitespace-nowrap shrink-0 ${
                  viewMode === 'logs'
                    ? 'bg-[#1c283d] text-sky-300'
                    : 'text-slate-400 hover:text-slate-200'
                }`}
              >
                <Terminal className="w-3.5 h-3.5" aria-hidden="true" />
                <span>Logs</span>
                <span className="font-mono tabular-nums text-[11px] text-slate-400">
                  ({logs.length})
                </span>
              </button>
            </div>
          </div>

          <label className="flex-1 min-w-[220px] space-y-1">
            <span className="text-xs font-medium text-slate-400">
              Search titles, IDs, or log messages
            </span>
            <div className="relative">
              <Search className="w-4 h-4 text-slate-500 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
              <input
                type="text"
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                placeholder="Filter across history and logs..."
                className="w-full rounded-md bg-[#0b1019] border border-[#28354d] pl-9 pr-3 py-2 text-sm text-slate-100 placeholder:text-slate-500 focus:outline-none focus:border-sky-400"
              />
            </div>
          </label>

          <label className="min-w-[180px] space-y-1">
            <span className="text-xs font-medium text-slate-400">Instance</span>
            <select
              value={instanceFilter}
              onChange={(e) => setInstanceFilter(e.target.value)}
              className="w-full rounded-md bg-[#0b1019] border border-[#28354d] px-3 py-2 text-sm text-slate-100 focus:outline-none focus:border-sky-400"
            >
              <option value="">All instances</option>
              {instances.map((inst) => (
                <option key={inst.id} value={String(inst.id)}>
                  {inst.name}
                </option>
              ))}
            </select>
          </label>

          <button
            type="button"
            onClick={handleRefreshAll}
            className="inline-flex items-center gap-1.5 px-3 py-2 rounded-md bg-[#172030] border border-[#2b3952] text-xs font-medium text-slate-200 hover:bg-[#1e2a3f] whitespace-nowrap shrink-0"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${isRefreshing ? 'animate-spin' : ''}`} />
            Refresh
          </button>
        </div>

        {showHistory && instances.length > 0 && (
          <div className="pt-3 border-t border-[#1f293b] flex items-center flex-wrap gap-2">
            <span className="text-xs text-slate-400 mr-1">Clear all cooldowns for:</span>
            {instances.map((inst) => {
              const confirming = confirmClearInstanceId === inst.id;
              const theme = APP_THEME_BY_TYPE[inst.app_type];
              return confirming ? (
                <span key={inst.id} className="inline-flex items-center gap-1">
                  <button
                    type="button"
                    disabled={clearingInstanceId === inst.id}
                    onClick={() => void handleClearInstanceCooldowns(inst.id)}
                    className="inline-flex items-center gap-1 px-2.5 py-1 rounded-md bg-amber-500/20 border border-amber-500/40 text-xs font-medium text-amber-200 hover:bg-amber-500/30 whitespace-nowrap shrink-0"
                  >
                    <Check className="w-3.5 h-3.5" />
                    Reset {inst.name}
                  </button>
                  <button
                    type="button"
                    onClick={() => setConfirmClearInstanceId(null)}
                    className="p-1 rounded-md bg-[#172030] border border-[#2b3952] text-slate-400 hover:text-white"
                    aria-label="Cancel clear cooldowns"
                  >
                    <X className="w-3.5 h-3.5" />
                  </button>
                </span>
              ) : (
                <button
                  key={inst.id}
                  type="button"
                  onClick={() => setConfirmClearInstanceId(inst.id)}
                  className="px-2.5 py-1 rounded-md bg-[#172030] border border-[#2b3952] text-xs font-medium hover:border-amber-500/40 transition-colors whitespace-nowrap shrink-0"
                >
                  <span className={theme.accentText}>{inst.name}</span>
                </button>
              );
            })}
          </div>
        )}
      </section>

      {notice && (
        <div className="rounded-md border border-emerald-500/30 bg-emerald-500/10 px-4 py-2.5 text-sm text-emerald-200">
          {notice}
        </div>
      )}

      {/* Search History & Cooldowns Section */}
      {showHistory && (
        <section className="rounded-lg bg-[#111722] border border-[#1f293b] overflow-hidden">
          <div className="px-4 py-3 border-b border-[#1f293b] bg-[#0e1420] flex flex-wrap items-center justify-between gap-3">
            <div className="flex items-baseline gap-2.5 min-w-0">
              <h2 className="text-sm font-semibold text-slate-100">
                Search History &amp; Cooldowns
              </h2>
              <span className="text-xs font-mono tabular-nums text-slate-400 whitespace-nowrap">
                {entries.length} of {totalHistory}
              </span>
            </div>

            <div className="flex flex-wrap items-center gap-3">
              <div
                role="group"
                aria-label="Filter by pass type"
                className="inline-flex items-center p-0.5 rounded-md bg-[#0b1019] border border-[#28354d]"
              >
                {(['', 'missing', 'cutoff'] as const).map((mode) => (
                  <button
                    key={mode || 'all'}
                    type="button"
                    onClick={() => setPassFilter(mode)}
                    className={`px-2.5 py-1 rounded text-xs font-medium transition-colors whitespace-nowrap shrink-0 ${
                      passFilter === mode
                        ? 'bg-[#1c283d] text-sky-300'
                        : 'text-slate-400 hover:text-slate-200'
                    }`}
                  >
                    {mode === '' ? 'All passes' : mode === 'missing' ? 'Missing' : 'Upgrade'}
                  </button>
                ))}
              </div>

              <label className="inline-flex items-center gap-2 text-xs text-slate-300 cursor-pointer whitespace-nowrap">
                <input
                  type="checkbox"
                  checked={includeDryRun}
                  onChange={(e) => setIncludeDryRun(e.target.checked)}
                  className="rounded border-slate-600 bg-[#0b1019] text-sky-500"
                />
                Dry runs
              </label>
            </div>
          </div>

          {historyError && (
            <div className="px-4 py-2.5 border-b border-rose-500/30 bg-rose-500/10 text-xs text-rose-200">
              {historyError}
            </div>
          )}

          {entries.length === 0 ? (
            <div className="px-6 py-10 text-center text-sm text-slate-400">
              {loadingHistory
                ? 'Loading search history...'
                : 'No search history entries match your current filters.'}
            </div>
          ) : (
            <div
              className={
                viewMode === 'combined'
                  ? 'overflow-auto max-h-[380px]'
                  : 'overflow-x-auto'
              }
            >
              <table className="w-full text-left border-collapse text-sm">
                <thead className="sticky top-0 z-10 bg-[#0e1420]">
                  <tr className="border-b border-[#1f293b] text-xs font-medium text-slate-400">
                    <th className="py-2.5 px-4">Timestamp</th>
                    <th className="py-2.5 px-4">Instance</th>
                    <th className="py-2.5 px-4">Pass</th>
                    <th className="py-2.5 px-4">Media Item</th>
                    <th className="py-2.5 px-4">Command</th>
                    <th className="py-2.5 px-4">Status</th>
                    <th className="py-2.5 px-4 text-right">Cooldown</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#1f293b]">
                  {entries.map((entry) => {
                    const inst = instanceById.get(entry.instance_id);
                    const accentClass = inst
                      ? APP_THEME_BY_TYPE[inst.app_type].accentText
                      : 'text-slate-200';
                    return (
                      <tr
                        key={entry.id}
                        className="hover:bg-[#151d2b]/70 transition-colors align-middle"
                      >
                        <td className="py-2.5 px-4 font-mono tabular-nums text-xs text-slate-400 whitespace-nowrap">
                          {formatUtc(entry.searched_at)}
                        </td>
                        <td className={`py-2.5 px-4 text-xs font-medium whitespace-nowrap ${accentClass}`}>
                          {entry.instance_name ?? `#${entry.instance_id}`}
                        </td>
                        <td className="py-2.5 px-4 text-xs font-medium whitespace-nowrap">
                          <span
                            className={
                              entry.pass_type === 'missing'
                                ? 'text-sky-400'
                                : 'text-amber-400'
                            }
                          >
                            {entry.pass_type === 'missing' ? 'Missing' : 'Upgrade'}
                          </span>
                        </td>
                        <td className="py-2.5 px-4">
                          <div className="font-medium text-slate-100 text-xs sm:text-sm">
                            {entry.title}
                          </div>
                          <div className="text-xs font-mono text-slate-500 mt-0.5">
                            {entry.media_type} · id {entry.external_id}
                          </div>
                          {entry.error_message && (
                            <div className="text-xs text-rose-400 mt-1">
                              {entry.error_message}
                            </div>
                          )}
                        </td>
                        <td className="py-2.5 px-4 font-mono text-xs text-slate-300 whitespace-nowrap">
                          {entry.command_name}
                        </td>
                        <td className="py-2.5 px-4 text-xs font-medium whitespace-nowrap">
                          {entry.status === 'triggered' ? (
                            <span className="text-emerald-400">Triggered</span>
                          ) : entry.status === 'dry_run' ? (
                            <span className="text-amber-400">Dry run</span>
                          ) : (
                            <span className="text-rose-400">Failed</span>
                          )}
                        </td>
                        <td className="py-2.5 px-4 text-right whitespace-nowrap">
                          {entry.is_dry_run ? (
                            <span className="text-xs text-slate-500">None</span>
                          ) : entry.cooldown_active ? (
                            <button
                              type="button"
                              disabled={clearingId === entry.id}
                              onClick={() => void handleClearSingleCooldown(entry.id)}
                              className="inline-flex items-center gap-1 px-2.5 py-1 rounded-md bg-[#172030] border border-[#2b3952] text-xs font-medium text-slate-200 hover:bg-[#1e2a3f] whitespace-nowrap shrink-0 disabled:opacity-50"
                            >
                              <RotateCcw className="w-3 h-3" />
                              Reset Cooldown
                            </button>
                          ) : (
                            <span className="text-xs text-slate-500">Cleared</span>
                          )}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
        </section>
      )}

      {/* Live Logs Section */}
      {showLogs && (
        <section className="rounded-lg bg-[#111722] border border-[#1f293b] overflow-hidden">
          <div className="px-4 py-3 border-b border-[#1f293b] bg-[#0e1420] flex flex-wrap items-center justify-between gap-3">
            <div className="flex items-baseline gap-2.5 min-w-0">
              <h2 className="text-sm font-semibold text-slate-100">Live Logs</h2>
              <span className="text-xs font-mono tabular-nums text-slate-400 whitespace-nowrap">
                {logs.length} entries
              </span>
            </div>

            <div className="flex flex-wrap items-center gap-3">
              <div
                role="group"
                aria-label="Filter by log level"
                className="inline-flex items-center p-0.5 rounded-md bg-[#0b1019] border border-[#28354d]"
              >
                {(['', 'INFO', 'WARNING', 'ERROR', 'DEBUG'] as const).map((lvl) => (
                  <button
                    key={lvl || 'ALL'}
                    type="button"
                    onClick={() => setLevelFilter(lvl)}
                    className={`px-2 py-1 rounded text-xs font-medium transition-colors whitespace-nowrap shrink-0 ${
                      levelFilter === lvl
                        ? 'bg-[#1c283d] text-sky-300'
                        : 'text-slate-400 hover:text-slate-200'
                    }`}
                  >
                    {lvl || 'All'}
                  </button>
                ))}
              </div>

              <label className="inline-flex items-center gap-2 text-xs text-slate-300 cursor-pointer whitespace-nowrap">
                <input
                  type="checkbox"
                  checked={autoRefreshLogs}
                  onChange={(e) => setAutoRefreshLogs(e.target.checked)}
                  className="rounded border-slate-600 bg-[#0b1019] text-sky-500"
                />
                Auto-refresh (5s)
              </label>

              {confirmClearLogs ? (
                <div className="inline-flex items-center gap-1">
                  <button
                    type="button"
                    onClick={() => void handleClearLogs()}
                    className="inline-flex items-center gap-1 px-2.5 py-1 rounded-md bg-rose-500/20 border border-rose-500/40 text-xs font-medium text-rose-200 hover:bg-rose-500/30 whitespace-nowrap shrink-0"
                  >
                    <Check className="w-3.5 h-3.5" />
                    Confirm Clear
                  </button>
                  <button
                    type="button"
                    onClick={() => setConfirmClearLogs(false)}
                    className="p-1 rounded-md bg-[#172030] border border-[#2b3952] text-slate-400 hover:text-white"
                    aria-label="Cancel clear logs"
                  >
                    <X className="w-3.5 h-3.5" />
                  </button>
                </div>
              ) : (
                <button
                  type="button"
                  onClick={() => setConfirmClearLogs(true)}
                  className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md bg-rose-500/10 border border-rose-500/30 text-xs font-medium text-rose-300 hover:bg-rose-500/20 whitespace-nowrap shrink-0"
                >
                  <Trash2 className="w-3.5 h-3.5" />
                  Clear
                </button>
              )}
            </div>
          </div>

          {logsError && (
            <div className="px-4 py-2.5 border-b border-rose-500/30 bg-rose-500/10 text-xs text-rose-200">
              {logsError}
            </div>
          )}

          {logs.length === 0 ? (
            <div className="px-6 py-10 text-center text-sm text-slate-400">
              {loadingLogs
                ? 'Loading logs...'
                : 'No structured log entries match your current filter.'}
            </div>
          ) : (
            <div
              className={
                viewMode === 'combined'
                  ? 'overflow-auto max-h-[380px]'
                  : 'overflow-x-auto'
              }
            >
              <table className="w-full text-left border-collapse text-xs">
                <thead className="sticky top-0 z-10 bg-[#0e1420]">
                  <tr className="border-b border-[#1f293b] font-medium text-slate-400">
                    <th className="py-2.5 px-4 w-44">Time</th>
                    <th className="py-2.5 px-4 w-24">Level</th>
                    <th className="py-2.5 px-4 w-36">Source</th>
                    <th className="py-2.5 px-4">Message</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#1f293b] font-mono">
                  {logs.map((entry) => {
                    const inst =
                      entry.instance_id !== null
                        ? instanceById.get(entry.instance_id)
                        : undefined;
                    const sourceColor = inst
                      ? APP_THEME_BY_TYPE[inst.app_type].accentText
                      : 'text-slate-400';
                    return (
                      <tr key={entry.id} className="hover:bg-[#151d2b]/70 align-top">
                        <td className="py-2 px-4 tabular-nums text-slate-400 whitespace-nowrap">
                          {formatUtc(entry.created_at)}
                        </td>
                        <td
                          className={`py-2 px-4 font-semibold whitespace-nowrap ${levelColor(entry.level)}`}
                        >
                          {entry.level}
                        </td>
                        <td className={`py-2 px-4 whitespace-nowrap ${sourceColor}`}>
                          {entry.instance_name ?? entry.logger_name}
                        </td>
                        <td className="py-2 px-4 text-slate-200 break-words whitespace-pre-wrap">
                          {entry.message}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
        </section>
      )}
    </div>
  );
}
