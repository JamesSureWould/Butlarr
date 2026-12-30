import { useCallback, useEffect, useState } from 'react';
import {
  LayoutDashboard,
  Search,
  Server,
  CalendarClock,
  History,
  Settings,
  Plus,
  Menu,
  X,
} from 'lucide-react';
import { api } from './api';
import { DashboardView } from './components/DashboardView';
import { SearchView } from './components/SearchView';
import { InstancesView } from './components/InstancesView';
import { ScheduleView } from './components/ScheduleView';
import { HistoryLogsView } from './components/HistoryLogsView';
import { SettingsView } from './components/SettingsView';
import type { DashboardData, Instance } from './types';

type TabId = 'dashboard' | 'search' | 'instances' | 'schedule' | 'history' | 'settings';

const NAV_ITEMS: { id: TabId; label: string; subtitle: string; icon: typeof LayoutDashboard }[] = [
  {
    id: 'dashboard',
    label: 'Dashboard',
    subtitle: 'Active schedules, queue backpressure gates, hourly caps, and manual triggers.',
    icon: LayoutDashboard,
  },
  {
    id: 'search',
    label: 'Search',
    subtitle: 'Look up movies in Radarr, TV shows in Sonarr, music in Lidarr, books in Chaptarr, or scenes and movies in Whisparr with quick-add defaults and manual search triggers.',
    icon: Search,
  },
  {
    id: 'instances',
    label: 'Instances',
    subtitle: 'Configure Radarr, Sonarr, Lidarr, Chaptarr, and Whisparr connections.',
    icon: Server,
  },
  {
    id: 'schedule',
    label: 'Schedule',
    subtitle: 'Set weekly quiet hours or temporary speed and search-order overrides while keeping your normal defaults.',
    icon: CalendarClock,
  },
  {
    id: 'history',
    label: 'History & Logs',
    subtitle: 'Inspect triggered searches, reset cooldowns, and monitor live application logs in one place.',
    icon: History,
  },
  {
    id: 'settings',
    label: 'Settings',
    subtitle: 'Customize dashboard display preferences, global safety caps, and log retention.',
    icon: Settings,
  },
];

export default function App() {
  const [activeTab, setActiveTab] = useState<TabId>('dashboard');
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const [dashboardData, setDashboardData] = useState<DashboardData | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [editingInstance, setEditingInstance] = useState<Instance | null>(null);

  const loadDashboard = useCallback(async () => {
    setError(null);
    try {
      const data = await api.getDashboard();
      setDashboardData(data);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to reach Butlarr server');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadDashboard();
    const interval = setInterval(() => {
      void loadDashboard();
    }, 15_000);
    return () => clearInterval(interval);
  }, [loadDashboard]);

  const currentNav = NAV_ITEMS.find((n) => n.id === activeTab) ?? NAV_ITEMS[0];
  const instances = dashboardData?.instances ?? [];

  const handleSelectTab = (tab: TabId) => {
    setActiveTab(tab);
    setMobileMenuOpen(false);
  };

  const handleNavigateToAdd = () => {
    setEditingInstance(null);
    handleSelectTab('instances');
  };

  const handleEditInstance = (inst: Instance) => {
    setEditingInstance(inst);
    handleSelectTab('instances');
  };

  const handleClearInitialEdit = useCallback(() => {
    setEditingInstance(null);
  }, []);

  return (
    <div className="min-h-screen bg-[#090d14] text-slate-100 flex">
      {/* Desktop Sidebar */}
      <aside className="hidden lg:flex lg:flex-col w-60 shrink-0 bg-[#0d121c] border-r border-[#1f293b] sticky top-0 h-screen">
        <div className="h-16 px-5 flex items-center border-b border-[#1f293b]">
          <span className="text-lg font-bold tracking-tight text-slate-100 whitespace-nowrap">
            Butlarr
          </span>
        </div>

        <nav className="flex-1 px-3 py-4 space-y-1" aria-label="Main navigation">
          {NAV_ITEMS.map((item) => {
            const Icon = item.icon;
            const isActive = activeTab === item.id;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => handleSelectTab(item.id)}
                className={`w-full flex items-center gap-3 px-3 py-2.5 rounded-md text-sm font-medium transition-colors whitespace-nowrap ${
                  isActive
                    ? 'bg-[#172133] text-sky-400'
                    : 'text-slate-400 hover:text-slate-100 hover:bg-[#131b29]'
                }`}
              >
                <Icon className="w-4 h-4 shrink-0" />
                <span>{item.label}</span>
              </button>
            );
          })}
        </nav>

        <div className="p-4 border-t border-[#1f293b] text-xs text-slate-400 space-y-1.5">
          <div className="flex items-center justify-between">
            <span>Mode</span>
            <span
              className={
                dashboardData?.settings.global_dry_run
                  ? 'text-amber-400 font-medium'
                  : 'text-emerald-400 font-medium'
              }
            >
              {dashboardData?.settings.global_dry_run ? 'Global Dry-Run' : 'Live'}
            </span>
          </div>
          <div className="flex items-center justify-between font-mono tabular-nums">
            <span>Enabled</span>
            <span className="text-slate-200">
              {dashboardData?.enabled_count ?? 0} / {dashboardData?.total_count ?? 0}
            </span>
          </div>
        </div>
      </aside>

      {/* Mobile Drawer */}
      {mobileMenuOpen && (
        <div className="fixed inset-0 z-40 lg:hidden flex">
          <div
            className="fixed inset-0 bg-black/60"
            onClick={() => setMobileMenuOpen(false)}
          />
          <aside className="relative z-50 w-64 max-w-[80vw] bg-[#0d121c] border-r border-[#1f293b] flex flex-col h-full">
            <div className="h-14 px-4 flex items-center justify-between border-b border-[#1f293b]">
              <span className="text-base font-bold text-slate-100">Butlarr</span>
              <button
                type="button"
                onClick={() => setMobileMenuOpen(false)}
                className="p-1.5 rounded-md text-slate-400 hover:text-white"
                aria-label="Close navigation"
              >
                <X className="w-5 h-5" />
              </button>
            </div>
            <nav className="p-3 space-y-1">
              {NAV_ITEMS.map((item) => {
                const Icon = item.icon;
                const isActive = activeTab === item.id;
                return (
                  <button
                    key={item.id}
                    type="button"
                    onClick={() => handleSelectTab(item.id)}
                    className={`w-full flex items-center gap-3 px-3 py-2.5 rounded-md text-sm font-medium transition-colors whitespace-nowrap ${
                      isActive
                        ? 'bg-[#172133] text-sky-400'
                        : 'text-slate-400 hover:text-slate-100 hover:bg-[#131b29]'
                    }`}
                  >
                    <Icon className="w-4 h-4 shrink-0" />
                    <span>{item.label}</span>
                  </button>
                );
              })}
            </nav>
          </aside>
        </div>
      )}

      {/* Main Content Column */}
      <div className="flex-1 min-w-0 flex flex-col">
        <header className="h-16 px-4 sm:px-6 lg:px-8 border-b border-[#1f293b] bg-[#0d121c]/90 backdrop-blur-sm sticky top-0 z-20 flex items-center justify-between gap-4">
          <div className="flex items-center gap-3 min-w-0">
            <button
              type="button"
              onClick={() => setMobileMenuOpen(true)}
              className="lg:hidden p-2 -ml-2 rounded-md text-slate-400 hover:text-slate-100"
              aria-label="Open navigation"
            >
              <Menu className="w-5 h-5" />
            </button>
            <h1 className="text-base sm:text-lg font-semibold text-slate-100 truncate">
              {currentNav.label}
            </h1>
          </div>

          <button
            type="button"
            onClick={handleNavigateToAdd}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-md bg-sky-500 text-slate-950 text-xs sm:text-sm font-semibold hover:bg-sky-400 transition-colors whitespace-nowrap shrink-0"
          >
            <Plus className="w-4 h-4" />
            Add Instance
          </button>
        </header>

        <main className="flex-1 px-4 sm:px-6 lg:px-8 py-6 max-w-7xl w-full mx-auto">
          <p className="text-sm text-slate-400 mb-6">{currentNav.subtitle}</p>

          {activeTab === 'dashboard' && (
            <DashboardView
              data={dashboardData}
              loading={loading}
              error={error}
              onRefresh={loadDashboard}
              onUpdateData={setDashboardData}
              onNavigateToAdd={handleNavigateToAdd}
              onEditInstance={handleEditInstance}
            />
          )}

          {activeTab === 'search' && (
            <SearchView
              instances={instances}
              onNavigateToAdd={handleNavigateToAdd}
              onChanged={loadDashboard}
            />
          )}

          {activeTab === 'instances' && (
            <InstancesView
              instances={instances}
              loading={loading}
              onChanged={loadDashboard}
              initialEditingInstance={editingInstance}
              onClearInitialEdit={handleClearInitialEdit}
              onBackToDashboard={() => handleSelectTab('dashboard')}
            />
          )}

          {activeTab === 'schedule' && (
            <ScheduleView instances={instances} onChanged={loadDashboard} />
          )}

          {activeTab === 'history' && <HistoryLogsView instances={instances} />}

          {activeTab === 'settings' && (
            <SettingsView
              settings={dashboardData?.settings ?? null}
              onSettingsUpdated={(updated) =>
                setDashboardData((prev) => (prev ? { ...prev, settings: updated } : prev))
              }
            />
          )}
        </main>
      </div>
    </div>
  );
}
