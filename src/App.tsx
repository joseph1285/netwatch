import React, { useState } from 'react';
import { QueryClient, QueryClientProvider, useQuery } from '@tanstack/react-query';
import {
  Activity,
  Server,
  Network,
  Bell,
  Shield,
  Sun,
  Moon,
  LogOut,
  Menu,
  X,
  Globe,
  Users,
} from 'lucide-react';
import { useAppStore, type NavSection } from './store/authStore';
import { apiFetch } from './lib/api';
import { disconnectRealtimeSocket } from './lib/socket';
import { AuthScreen } from './components/AuthScreen';
import { DashboardView } from './components/DashboardView';
import { DevicesView } from './components/DevicesView';
import { DeviceDetailView } from './components/DeviceDetailView';
import { TopologyView } from './components/TopologyView';
import { AlertsView } from './components/AlertsView';
import { AdminView } from './components/AdminView';
import { LatencyMonitorView } from './components/LatencyMonitorView';
import { PppoeView } from './components/PppoeView';

const queryClient = new QueryClient({
  defaultOptions: {
    queries: {
      staleTime: 4000,
      refetchOnWindowFocus: false,
    },
  },
});

const NAV_ITEMS: Array<{ id: NavSection; label: string; icon: React.ComponentType<{ className?: string }> }> = [
  { id: 'dashboard', label: 'NOC Dashboard', icon: Activity },
  { id: 'devices', label: 'Devices', icon: Server },
  { id: 'pppoe', label: 'PPPoE Users', icon: Users },
  { id: 'latency', label: 'DNS & Social Latency', icon: Globe },
  { id: 'topology', label: 'Network Topology', icon: Network },
  { id: 'alerts', label: 'Alerts & Rules', icon: Bell },
  { id: 'admin', label: 'Admin & Audit', icon: Shield },
];

function NetWatchWorkspace() {
  const token = useAppStore((s) => s.token);
  const user = useAppStore((s) => s.user);
  const clearAuth = useAppStore((s) => s.clearAuth);
  const theme = useAppStore((s) => s.theme);
  const toggleTheme = useAppStore((s) => s.toggleTheme);
  const activeNav = useAppStore((s) => s.activeNav);
  const setActiveNav = useAppStore((s) => s.setActiveNav);
  const selectedDeviceId = useAppStore((s) => s.selectedDeviceId);
  const wsConnected = useAppStore((s) => s.wsConnected);
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);

  const { data: activeAlerts = [] } = useQuery({
    queryKey: ['alerts', 'ACTIVE', 'all'],
    queryFn: () => apiFetch<Array<{ id: number }>>('/api/alerts?status=ACTIVE&severity=all'),
    enabled: Boolean(token),
    refetchInterval: 15000,
  });

  if (!token || !user) {
    return <AuthScreen />;
  }

  const handleLogout = async () => {
    try {
      await apiFetch('/api/auth/logout', { method: 'POST' });
    } catch {
      // ignore
    }
    disconnectRealtimeSocket();
    clearAuth();
    queryClient.clear();
  };

  const navLabel =
    selectedDeviceId !== null
      ? 'Devices / Device Telemetry'
      : NAV_ITEMS.find((i) => i.id === activeNav)?.label || 'NOC Dashboard';

  return (
    <div className="min-h-screen flex bg-slate-50 dark:bg-[#0B111E] text-slate-900 dark:text-slate-100">
      {/* Desktop Sidebar */}
      <aside className="hidden lg:flex lg:w-60 lg:flex-col border-r border-slate-200 dark:border-slate-800/90 bg-white dark:bg-[#0F172A] shrink-0">
        <div className="h-14 px-5 flex items-center justify-between border-b border-slate-200 dark:border-slate-800/90">
          <span className="font-display text-lg font-bold tracking-tight whitespace-nowrap">
            NetWatch
          </span>
        </div>

        <nav className="flex-1 p-3 space-y-1">
          {NAV_ITEMS.map((item) => {
            const Icon = item.icon;
            const active = activeNav === item.id;
            return (
              <button
                key={item.id}
                onClick={() => setActiveNav(item.id)}
                className={`w-full flex items-center justify-between px-3 py-2 rounded-md text-sm font-medium transition-colors cursor-pointer ${
                  active
                    ? 'bg-blue-600/10 text-blue-600 dark:text-blue-400'
                    : 'text-slate-600 dark:text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-800/60 hover:text-slate-900 dark:hover:text-slate-100'
                }`}
              >
                <span className="flex items-center gap-2.5 whitespace-nowrap">
                  <Icon className="h-4 w-4 shrink-0" />
                  {item.label}
                </span>
                {item.id === 'alerts' && activeAlerts.length > 0 && (
                  <span className="font-mono tabular-nums text-xs font-semibold text-red-600 dark:text-red-400">
                    {activeAlerts.length}
                  </span>
                )}
              </button>
            );
          })}
        </nav>

        <div className="p-4 border-t border-slate-200 dark:border-slate-800/90 space-y-2 text-xs">
          <div className="flex items-center gap-2">
            <span
              className={`h-2 w-2 rounded-full ${
                wsConnected ? 'bg-emerald-500' : 'bg-amber-500'
              }`}
            />
            <span className="text-slate-600 dark:text-slate-300">
              {wsConnected ? 'WebSocket Live' : 'Reconnecting WS...'}
            </span>
          </div>
          <div className="text-slate-500 dark:text-slate-400 truncate">
            {user.username} · {user.roles[0] || 'operator'}
          </div>
        </div>
      </aside>

      {/* Mobile Drawer */}
      {mobileMenuOpen && (
        <div className="fixed inset-0 z-50 lg:hidden flex">
          <div className="fixed inset-0 bg-black/50" onClick={() => setMobileMenuOpen(false)} />
          <aside className="relative w-64 bg-white dark:bg-[#0F172A] h-full p-4 flex flex-col justify-between z-10">
            <div>
              <div className="flex items-center justify-between pb-4 border-b border-slate-200 dark:border-slate-800">
                <span className="font-display text-lg font-bold">NetWatch</span>
                <button onClick={() => setMobileMenuOpen(false)}>
                  <X className="h-5 w-5" />
                </button>
              </div>
              <nav className="mt-4 space-y-1">
                {NAV_ITEMS.map((item) => {
                  const Icon = item.icon;
                  return (
                    <button
                      key={item.id}
                      onClick={() => {
                        setActiveNav(item.id);
                        setMobileMenuOpen(false);
                      }}
                      className={`w-full flex items-center gap-2.5 px-3 py-2 rounded-md text-sm font-medium ${
                        activeNav === item.id
                          ? 'bg-blue-600/10 text-blue-600 dark:text-blue-400'
                          : 'text-slate-600 dark:text-slate-400'
                      }`}
                    >
                      <Icon className="h-4 w-4" />
                      {item.label}
                    </button>
                  );
                })}
              </nav>
            </div>
          </aside>
        </div>
      )}

      {/* Main Content */}
      <div className="flex-1 flex flex-col min-w-0">
        <header className="h-14 px-4 sm:px-6 border-b border-slate-200 dark:border-slate-800/90 bg-white dark:bg-[#0F172A] flex items-center justify-between gap-4 shrink-0">
          <div className="flex items-center gap-3 min-w-0">
            <button
              onClick={() => setMobileMenuOpen(true)}
              className="lg:hidden p-1.5 rounded-md hover:bg-slate-100 dark:hover:bg-slate-800"
              aria-label="Open Navigation"
            >
              <Menu className="h-5 w-5" />
            </button>
            <span className="text-sm font-medium text-slate-600 dark:text-slate-300 truncate">
              NetWatch / {navLabel}
            </span>
          </div>

          <div className="flex items-center gap-2 shrink-0">
            <button
              onClick={toggleTheme}
              className="p-2 rounded-md border border-slate-200 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-800 text-slate-600 dark:text-slate-300 cursor-pointer"
              title="Toggle Light / Dark Theme"
            >
              {theme === 'dark' ? <Sun className="h-4 w-4" /> : <Moon className="h-4 w-4" />}
            </button>
            <button
              onClick={handleLogout}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-md border border-slate-200 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-800 text-xs font-medium text-slate-700 dark:text-slate-200 whitespace-nowrap cursor-pointer"
            >
              <LogOut className="h-3.5 w-3.5" />
              Sign Out
            </button>
          </div>
        </header>

        <main className="flex-1 p-4 sm:p-6 max-w-[1600px] w-full mx-auto">
          {activeNav === 'dashboard' && <DashboardView />}
          {activeNav === 'devices' &&
            (selectedDeviceId !== null ? (
              <DeviceDetailView deviceId={selectedDeviceId} />
            ) : (
              <DevicesView />
            ))}
          {activeNav === 'latency' && <LatencyMonitorView />}
          {activeNav === 'pppoe' && <PppoeView />}
          {activeNav === 'topology' && <TopologyView />}
          {activeNav === 'alerts' && <AlertsView />}
          {activeNav === 'admin' && <AdminView />}
        </main>
      </div>
    </div>
  );
}

export default function App() {
  return (
    <QueryClientProvider client={queryClient}>
      <NetWatchWorkspace />
    </QueryClientProvider>
  );
}
