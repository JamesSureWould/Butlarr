import { useCallback, useEffect, useState } from 'react';
import { RotateCcw, Search, RefreshCw, Check, X } from 'lucide-react';
import { api } from '../api';
import type { Instance, PassType, SearchHistoryEntry } from '../types';

interface HistoryViewProps {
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

export function HistoryView({ instances }: HistoryViewProps) {
  const [entries, setEntries] = useState<SearchHistoryEntry[]>([]);
  const [total, setTotal] = useState(0);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const [query, setQuery] = useState('');
  const [instanceFilter, setInstanceFilter] = useState('');
  const [passFilter, setPassFilter] = useState<PassType | ''>('');
  const [includeDryRun, setIncludeDryRun] = useState(true);

  const [clearingId, setClearingId] = useState<number | null>(null);
  const [confirmClearInstanceId, setConfirmClearInstanceId] = useState<number | null>(null);
  const [clearingInstanceId, setClearingInstanceId] = useState<number | null>(null);

  const loadHistory = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await api.getHistory({
        instanceId: instanceFilter,
        passType: passFilter,
        q: query,
        includeDryRun,
      });
      setEntries(res.entries);
      setTotal(res.total);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to load search history');
    } finally {
      setLoading(false);
    }
  }, [instanceFilter, passFilter, query, includeDryRun]);

  useEffect(() => {
    const timer = setTimeout(() => {
      void loadHistory();
    }, 150);
    return () => clearTimeout(timer);
  }, [loadHistory]);

  const handleClearSingle = async (historyId: number) => {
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
      setError(err instanceof Error ? err.message : 'Failed to reset cooldown');
    } finally {
      setClearingId(null);
    }
  };

  const handleClearInstance = async (instanceId: number) => {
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
      setError(err instanceof Error ? err.message : 'Failed to clear cooldowns');
    } finally {
      setClearingInstanceId(null);
    }
  };

  return (
    <div className="space-y-5">
      {/* Filter & Bulk Clear Bar */}
      <section className="rounded-lg bg-[#111722] border border-[#1f293b] p-4 space-y-4">
        <div className="flex flex-wrap items-end gap-3">
          <label className="flex-1 min-w-[220px] space-y-1">
            <span className="text-xs font-medium text-slate-400">
              Search title or external ID
            </span>
            <div className="relative">
              <Search className="w-4 h-4 text-slate-500 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
              <input
                type="text"
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                placeholder="Filter media titles..."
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

          <div className="space-y-1">
            <span className="block text-xs font-medium text-slate-400">Pass type</span>
            <div className="inline-flex items-center p-1 rounded-md bg-[#0b1019] border border-[#28354d]">
              {(['', 'missing', 'cutoff'] as const).map((mode) => (
                <button
                  key={mode || 'all'}
                  type="button"
                  onClick={() => setPassFilter(mode)}
                  className={`px-3 py-1 rounded text-xs font-medium transition-colors whitespace-nowrap shrink-0 ${
                    passFilter === mode
                      ? 'bg-[#1c283d] text-sky-300'
                      : 'text-slate-400 hover:text-slate-200'
                  }`}
                >
                  {mode === '' ? 'All' : mode === 'missing' ? 'Missing' : 'Upgrade'}
                </button>
              ))}
            </div>
          </div>

          <label className="inline-flex items-center gap-2 text-xs text-slate-300 py-2 px-1 cursor-pointer whitespace-nowrap">
            <input
              type="checkbox"
              checked={includeDryRun}
              onChange={(e) => setIncludeDryRun(e.target.checked)}
              className="rounded border-slate-600 bg-[#0b1019] text-sky-500"
            />
            Show dry runs
          </label>

          <button
            type="button"
            onClick={() => void loadHistory()}
            className="inline-flex items-center gap-1.5 px-3 py-2 rounded-md bg-[#172030] border border-[#2b3952] text-xs font-medium text-slate-200 hover:bg-[#1e2a3f] whitespace-nowrap shrink-0"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
            Refresh
          </button>
        </div>

        {instances.length > 0 && (
          <div className="pt-3 border-t border-[#1f293b] flex items-center flex-wrap gap-2">
            <span className="text-xs text-slate-400 mr-1">Clear all cooldowns for:</span>
            {instances.map((inst) => {
              const confirming = confirmClearInstanceId === inst.id;
              return confirming ? (
                <span key={inst.id} className="inline-flex items-center gap-1">
                  <button
                    type="button"
                    disabled={clearingInstanceId === inst.id}
                    onClick={() => void handleClearInstance(inst.id)}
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
                  className="px-2.5 py-1 rounded-md bg-[#172030] border border-[#2b3952] text-xs font-medium text-slate-300 hover:text-amber-300 hover:border-amber-500/40 transition-colors whitespace-nowrap shrink-0"
                >
                  {inst.name}
                </button>
              );
            })}
          </div>
        )}
      </section>

      {error && (
        <div className="rounded-md border border-rose-500/30 bg-rose-500/10 px-4 py-2.5 text-sm text-rose-200">
          {error}
        </div>
      )}
      {notice && (
        <div className="rounded-md border border-emerald-500/30 bg-emerald-500/10 px-4 py-2.5 text-sm text-emerald-200">
          {notice}
        </div>
      )}

      {/* History Table */}
      <section className="rounded-lg bg-[#111722] border border-[#1f293b] overflow-hidden">
        {entries.length === 0 ? (
          <div className="px-6 py-12 text-center text-sm text-slate-400">
            {loading
              ? 'Loading search history...'
              : 'No search history entries match your current filters.'}
          </div>
        ) : (
          <>
            <div className="overflow-x-auto">
              <table className="w-full text-left border-collapse text-sm">
                <thead>
                  <tr className="border-b border-[#1f293b] bg-[#0e1420] text-xs font-medium text-slate-400">
                    <th className="py-3 px-4">Timestamp</th>
                    <th className="py-3 px-4">Instance</th>
                    <th className="py-3 px-4">Pass</th>
                    <th className="py-3 px-4">Media Item</th>
                    <th className="py-3 px-4">Command</th>
                    <th className="py-3 px-4">Status</th>
                    <th className="py-3 px-4 text-right">Cooldown</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#1f293b]">
                  {entries.map((entry) => (
                    <tr
                      key={entry.id}
                      className="hover:bg-[#151d2b]/70 transition-colors align-middle"
                    >
                      <td className="py-3 px-4 font-mono tabular-nums text-xs text-slate-400 whitespace-nowrap">
                        {formatUtc(entry.searched_at)}
                      </td>
                      <td className="py-3 px-4 text-slate-200 whitespace-nowrap">
                        {entry.instance_name ?? `#${entry.instance_id}`}
                      </td>
                      <td className="py-3 px-4 text-xs font-medium whitespace-nowrap">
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
                      <td className="py-3 px-4">
                        <div className="font-medium text-slate-100">{entry.title}</div>
                        <div className="text-xs font-mono text-slate-500 mt-0.5">
                          {entry.media_type} · id {entry.external_id}
                        </div>
                        {entry.error_message && (
                          <div className="text-xs text-rose-400 mt-1">
                            {entry.error_message}
                          </div>
                        )}
                      </td>
                      <td className="py-3 px-4 font-mono text-xs text-slate-300 whitespace-nowrap">
                        {entry.command_name}
                      </td>
                      <td className="py-3 px-4 text-xs font-medium whitespace-nowrap">
                        {entry.status === 'triggered' ? (
                          <span className="text-emerald-400">Triggered</span>
                        ) : entry.status === 'dry_run' ? (
                          <span className="text-amber-400">Dry run</span>
                        ) : (
                          <span className="text-rose-400">Failed</span>
                        )}
                      </td>
                      <td className="py-3 px-4 text-right whitespace-nowrap">
                        {entry.is_dry_run ? (
                          <span className="text-xs text-slate-500">None</span>
                        ) : entry.cooldown_active ? (
                          <button
                            type="button"
                            disabled={clearingId === entry.id}
                            onClick={() => void handleClearSingle(entry.id)}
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
                  ))}
                </tbody>
              </table>
            </div>
            <div className="px-4 py-2.5 border-t border-[#1f293b] text-xs text-slate-400 font-mono tabular-nums">
              Showing {entries.length} of {total} matching records
            </div>
          </>
        )}
      </section>
    </div>
  );
}
