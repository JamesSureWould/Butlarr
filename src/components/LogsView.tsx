import { useCallback, useEffect, useState } from 'react';
import { RefreshCw, Search, Trash2, Check, X } from 'lucide-react';
import { api } from '../api';
import type { Instance, LogEntry, LogLevel } from '../types';

interface LogsViewProps {
  instances: Instance[];
}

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

export function LogsView({ instances }: LogsViewProps) {
  const [logs, setLogs] = useState<LogEntry[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const [levelFilter, setLevelFilter] = useState<LogLevel | ''>('');
  const [instanceFilter, setInstanceFilter] = useState('');
  const [query, setQuery] = useState('');
  const [autoRefresh, setAutoRefresh] = useState(true);
  const [confirmClear, setConfirmClear] = useState(false);

  const loadLogs = useCallback(async () => {
    setError(null);
    try {
      const res = await api.getLogs({
        level: levelFilter,
        instanceId: instanceFilter,
        q: query,
      });
      setLogs(res.logs);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to load logs');
    } finally {
      setLoading(false);
    }
  }, [levelFilter, instanceFilter, query]);

  useEffect(() => {
    setLoading(true);
    const timer = setTimeout(() => {
      void loadLogs();
    }, 120);
    return () => clearTimeout(timer);
  }, [loadLogs]);

  useEffect(() => {
    if (!autoRefresh) return;
    const interval = setInterval(() => {
      void loadLogs();
    }, 5000);
    return () => clearInterval(interval);
  }, [autoRefresh, loadLogs]);

  const handleClearLogs = async () => {
    try {
      await api.clearLogs();
      setConfirmClear(false);
      await loadLogs();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to clear logs');
    }
  };

  return (
    <div className="space-y-5">
      <section className="rounded-lg bg-[#111722] border border-[#1f293b] p-4 flex flex-wrap items-end gap-3">
        <div className="space-y-1">
          <span className="block text-xs font-medium text-slate-400">Level</span>
          <div className="inline-flex items-center p-1 rounded-md bg-[#0b1019] border border-[#28354d]">
            {(['', 'INFO', 'WARNING', 'ERROR', 'DEBUG'] as const).map((lvl) => (
              <button
                key={lvl || 'ALL'}
                type="button"
                onClick={() => setLevelFilter(lvl)}
                className={`px-2.5 py-1 rounded text-xs font-medium transition-colors whitespace-nowrap shrink-0 ${
                  levelFilter === lvl
                    ? 'bg-[#1c283d] text-sky-300'
                    : 'text-slate-400 hover:text-slate-200'
                }`}
              >
                {lvl || 'All'}
              </button>
            ))}
          </div>
        </div>

        <label className="min-w-[170px] space-y-1">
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

        <label className="flex-1 min-w-[200px] space-y-1">
          <span className="text-xs font-medium text-slate-400">Filter message</span>
          <div className="relative">
            <Search className="w-4 h-4 text-slate-500 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
            <input
              type="text"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="Search log output..."
              className="w-full rounded-md bg-[#0b1019] border border-[#28354d] pl-9 pr-3 py-2 text-sm text-slate-100 placeholder:text-slate-500 focus:outline-none focus:border-sky-400"
            />
          </div>
        </label>

        <label className="inline-flex items-center gap-2 text-xs text-slate-300 py-2 px-1 cursor-pointer whitespace-nowrap">
          <input
            type="checkbox"
            checked={autoRefresh}
            onChange={(e) => setAutoRefresh(e.target.checked)}
            className="rounded border-slate-600 bg-[#0b1019] text-sky-500"
          />
          Auto-refresh (5s)
        </label>

        <button
          type="button"
          onClick={() => void loadLogs()}
          className="inline-flex items-center gap-1.5 px-3 py-2 rounded-md bg-[#172030] border border-[#2b3952] text-xs font-medium text-slate-200 hover:bg-[#1e2a3f] whitespace-nowrap shrink-0"
        >
          <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
          Refresh
        </button>

        {confirmClear ? (
          <div className="inline-flex items-center gap-1">
            <button
              type="button"
              onClick={() => void handleClearLogs()}
              className="inline-flex items-center gap-1 px-2.5 py-2 rounded-md bg-rose-500/20 border border-rose-500/40 text-xs font-medium text-rose-200 hover:bg-rose-500/30 whitespace-nowrap shrink-0"
            >
              <Check className="w-3.5 h-3.5" />
              Confirm Clear
            </button>
            <button
              type="button"
              onClick={() => setConfirmClear(false)}
              className="p-2 rounded-md bg-[#172030] border border-[#2b3952] text-slate-400 hover:text-white"
              aria-label="Cancel clear logs"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          </div>
        ) : (
          <button
            type="button"
            onClick={() => setConfirmClear(true)}
            className="inline-flex items-center gap-1.5 px-3 py-2 rounded-md bg-rose-500/10 border border-rose-500/30 text-xs font-medium text-rose-300 hover:bg-rose-500/20 whitespace-nowrap shrink-0"
          >
            <Trash2 className="w-3.5 h-3.5" />
            Clear
          </button>
        )}
      </section>

      {error && (
        <div className="rounded-md border border-rose-500/30 bg-rose-500/10 px-4 py-2.5 text-sm text-rose-200">
          {error}
        </div>
      )}

      <section className="rounded-lg bg-[#111722] border border-[#1f293b] overflow-hidden">
        {logs.length === 0 ? (
          <div className="px-6 py-12 text-center text-sm text-slate-400">
            {loading ? 'Loading logs...' : 'No structured log entries match your filter.'}
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse text-xs">
              <thead>
                <tr className="border-b border-[#1f293b] bg-[#0e1420] font-medium text-slate-400">
                  <th className="py-3 px-4 w-44">Time</th>
                  <th className="py-3 px-4 w-24">Level</th>
                  <th className="py-3 px-4 w-36">Source</th>
                  <th className="py-3 px-4">Message</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#1f293b] font-mono">
                {logs.map((entry) => (
                  <tr key={entry.id} className="hover:bg-[#151d2b]/70 align-top">
                    <td className="py-2.5 px-4 tabular-nums text-slate-400 whitespace-nowrap">
                      {formatUtc(entry.created_at)}
                    </td>
                    <td className={`py-2.5 px-4 font-semibold whitespace-nowrap ${levelColor(entry.level)}`}>
                      {entry.level}
                    </td>
                    <td className="py-2.5 px-4 text-slate-400 whitespace-nowrap">
                      {entry.instance_name ?? entry.logger_name}
                    </td>
                    <td className="py-2.5 px-4 text-slate-200 break-words whitespace-pre-wrap">
                      {entry.message}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>
    </div>
  );
}
