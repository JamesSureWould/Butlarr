import { useEffect, useState, type FormEvent } from 'react';
import { Check, Clock } from 'lucide-react';
import { api } from '../api';
import { InfoTip } from './InfoTip';
import type { AppSettings, DashboardTimerStyle } from '../types';

interface SettingsViewProps {
  settings: AppSettings | null;
  onSettingsUpdated: (updated: AppSettings) => void;
}

export function SettingsView({ settings, onSettingsUpdated }: SettingsViewProps) {
  const [savingStyle, setSavingStyle] = useState(false);
  const [savingLimits, setSavingLimits] = useState(false);
  const [styleNotice, setStyleNotice] = useState<string | null>(null);
  const [limitsNotice, setLimitsNotice] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const [hourlyCap, setHourlyCap] = useState(String(settings?.global_hourly_cap ?? 60));
  const [timeoutSec, setTimeoutSec] = useState(
    String(settings?.request_timeout_seconds ?? 30),
  );
  const [logRetention, setLogRetention] = useState(
    String(settings?.log_retention_rows ?? 5000),
  );

  useEffect(() => {
    if (!settings) return;
    setHourlyCap(String(settings.global_hourly_cap));
    setTimeoutSec(String(settings.request_timeout_seconds));
    setLogRetention(String(settings.log_retention_rows));
  }, [settings]);

  const currentTimerStyle: DashboardTimerStyle =
    settings?.dashboard_timer_style ?? 'clock';

  const handleSelectTimerStyle = async (style: DashboardTimerStyle) => {
    if (!settings || style === currentTimerStyle) return;
    setSavingStyle(true);
    setError(null);
    setStyleNotice(null);
    try {
      const updated = await api.updateSettings({ dashboard_timer_style: style });
      onSettingsUpdated(updated);
      setStyleNotice('Display preference saved.');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to save display preference');
    } finally {
      setSavingStyle(false);
    }
  };

  const handleSetGlobalDryRun = async (nextDryRun: boolean) => {
    if (!settings || settings.global_dry_run === nextDryRun) return;
    setSavingLimits(true);
    setError(null);
    setLimitsNotice(null);
    try {
      const updated = await api.updateSettings({ global_dry_run: nextDryRun });
      onSettingsUpdated(updated);
      setLimitsNotice(
        nextDryRun ? 'Global Dry-Run enabled.' : 'Global mode switched to Live.',
      );
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to update global mode');
    } finally {
      setSavingLimits(false);
    }
  };

  const handleSaveLimits = async (e: FormEvent) => {
    e.preventDefault();
    setSavingLimits(true);
    setError(null);
    setLimitsNotice(null);
    try {
      const updated = await api.updateSettings({
        global_hourly_cap: Math.max(0, Number(hourlyCap) || 0),
        request_timeout_seconds: Math.max(5, Math.min(300, Number(timeoutSec) || 30)),
        log_retention_rows: Math.max(100, Math.min(100000, Number(logRetention) || 5000)),
      });
      onSettingsUpdated(updated);
      setLimitsNotice('Global limits saved.');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to save settings');
    } finally {
      setSavingLimits(false);
    }
  };

  if (!settings) {
    return (
      <div className="space-y-4">
        <div className="h-44 rounded-lg bg-[#111722] border border-[#1f293b] animate-pulse" />
        <div className="h-48 rounded-lg bg-[#111722] border border-[#1f293b] animate-pulse" />
      </div>
    );
  }

  return (
    <div className="space-y-6 max-w-4xl">
      {error && (
        <div className="rounded-lg border border-rose-500/30 bg-rose-500/10 px-4 py-3 text-sm text-rose-200">
          {error}
        </div>
      )}

      {/* Dashboard Display Preferences */}
      <section className="rounded-lg bg-[#111722] border border-[#1f293b] p-5 space-y-4">
        <div className="flex items-start justify-between gap-4">
          <div>
            <h2 className="text-base font-semibold text-slate-100">
              Dashboard Display
            </h2>
            <p className="text-xs text-slate-400 mt-0.5">
              Choose how each instance card shows when its next scheduled search will run.
            </p>
          </div>
          {styleNotice && (
            <span className="text-xs font-medium text-emerald-400 shrink-0">
              {styleNotice}
            </span>
          )}
        </div>

        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          {/* Option 1: Round Countdown Clock */}
          <button
            type="button"
            disabled={savingStyle}
            onClick={() => void handleSelectTimerStyle('clock')}
            className={`text-left rounded-lg p-4 border transition-colors flex items-center justify-between gap-4 disabled:opacity-60 ${
              currentTimerStyle === 'clock'
                ? 'bg-[#151f30] border-sky-500/50'
                : 'bg-[#0c111b] border-[#1f293b] hover:border-[#2e3d57]'
            }`}
          >
            <div className="space-y-1 min-w-0">
              <div className="flex items-center gap-2">
                <span className="text-sm font-semibold text-slate-100">
                  Round Countdown Clock
                </span>
                {currentTimerStyle === 'clock' && (
                  <Check className="w-4 h-4 text-sky-400 shrink-0" />
                )}
              </div>
              <p className="text-xs text-slate-400 leading-relaxed">
                Circular radial timer in the corner of each card that sweeps down second-by-second.
              </p>
            </div>

            {/* Mini preview of round clock */}
            <div className="relative w-14 h-14 shrink-0 flex items-center justify-center">
              <svg viewBox="0 0 64 64" className="w-full h-full" aria-hidden="true">
                <circle
                  cx="32"
                  cy="32"
                  r="26"
                  fill="#0b1019"
                  stroke="#1f293b"
                  strokeWidth="4"
                />
                <circle
                  cx="32"
                  cy="32"
                  r="26"
                  fill="none"
                  stroke="#38bdf8"
                  strokeWidth="4"
                  strokeLinecap="round"
                  strokeDasharray={2 * Math.PI * 26}
                  strokeDashoffset={2 * Math.PI * 26 * 0.32}
                  transform="rotate(-90 32 32)"
                />
              </svg>
              <span className="absolute font-mono tabular-nums text-[11px] font-semibold text-slate-100">
                18:42
              </span>
            </div>
          </button>

          {/* Option 2: Compact Timestamp */}
          <button
            type="button"
            disabled={savingStyle}
            onClick={() => void handleSelectTimerStyle('timestamp')}
            className={`text-left rounded-lg p-4 border transition-colors flex items-center justify-between gap-4 disabled:opacity-60 ${
              currentTimerStyle === 'timestamp'
                ? 'bg-[#151f30] border-sky-500/50'
                : 'bg-[#0c111b] border-[#1f293b] hover:border-[#2e3d57]'
            }`}
          >
            <div className="space-y-1 min-w-0">
              <div className="flex items-center gap-2">
                <span className="text-sm font-semibold text-slate-100">
                  Compact Timestamp
                </span>
                {currentTimerStyle === 'timestamp' && (
                  <Check className="w-4 h-4 text-sky-400 shrink-0" />
                )}
              </div>
              <p className="text-xs text-slate-400 leading-relaxed">
                Minimalist text readout showing the exact clock time of the next scheduled run.
              </p>
            </div>

            {/* Mini preview of compact timestamp */}
            <div className="shrink-0 text-right font-mono tabular-nums">
              <div className="text-[10px] uppercase tracking-wider text-slate-500 flex items-center justify-end gap-1">
                <Clock className="w-3 h-3" />
                Next run
              </div>
              <div className="text-xs font-semibold text-sky-400 mt-0.5">
                03:45 PM
              </div>
            </div>
          </button>
        </div>
      </section>

      {/* Global Safety Limits & Retention */}
      <section className="rounded-lg bg-[#111722] border border-[#1f293b] p-5 space-y-5">
        <div className="flex items-start justify-between gap-4 flex-wrap">
          <div>
            <h2 className="text-base font-semibold text-slate-100">
              Global Safety &amp; Retention
            </h2>
            <p className="text-xs text-slate-400 mt-0.5">
              Server-wide guardrails applied across all configured *arr instances.
            </p>
          </div>
          {limitsNotice && (
            <span className="text-xs font-medium text-emerald-400 shrink-0">
              {limitsNotice}
            </span>
          )}
        </div>

        <div className="flex items-center justify-between gap-4 py-3 border-y border-[#1f293b] flex-wrap">
          <div className="space-y-0.5">
            <div className="inline-flex items-center gap-1 text-sm font-medium text-slate-200">
              <span>Global Search Mode</span>
              <InfoTip
                label="Global Search Mode"
                text="Live lets each instance follow its own Live/Dry-Run toggle. Dry-Run forces every instance into simulation mode without posting search commands."
              />
            </div>
            <p className="text-xs text-slate-400">
              Override every instance at once when testing or auditing schedules.
            </p>
          </div>

          <div
            role="group"
            aria-label="Global search mode"
            className="inline-flex items-center rounded-md bg-[#0b1019] border border-[#28354d] p-0.5 shrink-0"
          >
            <button
              type="button"
              disabled={savingLimits}
              aria-pressed={!settings.global_dry_run}
              onClick={() => void handleSetGlobalDryRun(false)}
              className={`px-3 py-1.5 rounded text-xs font-medium transition-colors whitespace-nowrap disabled:opacity-50 ${
                !settings.global_dry_run
                  ? 'bg-emerald-500/20 text-emerald-300'
                  : 'text-slate-400 hover:text-slate-200'
              }`}
            >
              Live
            </button>
            <button
              type="button"
              disabled={savingLimits}
              aria-pressed={settings.global_dry_run}
              onClick={() => void handleSetGlobalDryRun(true)}
              className={`px-3 py-1.5 rounded text-xs font-medium transition-colors whitespace-nowrap disabled:opacity-50 ${
                settings.global_dry_run
                  ? 'bg-amber-500/20 text-amber-300'
                  : 'text-slate-400 hover:text-slate-200'
              }`}
            >
              Dry-Run
            </button>
          </div>
        </div>

        <form onSubmit={(e) => void handleSaveLimits(e)} className="space-y-4">
          <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
            <label className="block space-y-1.5">
              <span className="inline-flex items-center gap-1 text-xs font-medium text-slate-300">
                Global hourly search cap
                <InfoTip
                  label="Global hourly search cap"
                  text="Maximum total live search commands across all *arr instances combined within any rolling 60-minute window. Set to 0 for unlimited."
                />
              </span>
              <input
                type="number"
                min={0}
                max={10000}
                value={hourlyCap}
                onChange={(e) => setHourlyCap(e.target.value)}
                className="w-full rounded-md bg-[#0b1019] border border-[#28354d] px-3 py-2 text-sm font-mono tabular-nums text-slate-100 focus:outline-none focus:border-sky-400"
              />
            </label>

            <label className="block space-y-1.5">
              <span className="inline-flex items-center gap-1 text-xs font-medium text-slate-300">
                HTTP timeout (seconds)
                <InfoTip
                  label="HTTP timeout"
                  text="How long Butlarr waits for a single *arr API request before timing out and moving on cleanly (5 to 300 seconds)."
                />
              </span>
              <input
                type="number"
                min={5}
                max={300}
                value={timeoutSec}
                onChange={(e) => setTimeoutSec(e.target.value)}
                className="w-full rounded-md bg-[#0b1019] border border-[#28354d] px-3 py-2 text-sm font-mono tabular-nums text-slate-100 focus:outline-none focus:border-sky-400"
              />
            </label>

            <label className="block space-y-1.5">
              <span className="inline-flex items-center gap-1 text-xs font-medium text-slate-300">
                Log retention (rows)
                <InfoTip
                  label="Log retention"
                  text="Maximum number of recent log lines retained in SQLite before older entries are automatically pruned (100 to 100,000)."
                />
              </span>
              <input
                type="number"
                min={100}
                max={100000}
                value={logRetention}
                onChange={(e) => setLogRetention(e.target.value)}
                className="w-full rounded-md bg-[#0b1019] border border-[#28354d] px-3 py-2 text-sm font-mono tabular-nums text-slate-100 focus:outline-none focus:border-sky-400"
              />
            </label>
          </div>

          <div className="pt-1">
            <button
              type="submit"
              disabled={savingLimits}
              className="px-4 py-2 rounded-md bg-sky-500 text-slate-950 text-sm font-semibold hover:bg-sky-400 transition-colors whitespace-nowrap shrink-0 disabled:opacity-50"
            >
              {savingLimits ? 'Saving...' : 'Save Global Settings'}
            </button>
          </div>
        </form>
      </section>
    </div>
  );
}
