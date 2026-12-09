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
  LayoutDashboard,
  Receipt,
  Wallet,
  MessageSquare,
  Settings,
  Trash2,
  Sliders,
  ChevronDown,
  ChevronRight,
  ChevronLeft,
  FileSpreadsheet,
  UserPlus,
  Package,
  BarChart3,
  Router,
  Radio,
  ShieldAlert,
  DatabaseBackup,
  UserCog,
  Building2,
  ArrowUpCircle,
  MapPin,
  Wifi,
  ExternalLink,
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
import { KhalifaLogo } from './components/billing/BillingStatus';
import { BillingDashboardsView } from './components/billing/BillingDashboardsView';
import { CustomersPackagesView } from './components/billing/CustomersPackagesView';
import { InvoicesView } from './components/billing/InvoicesView';
import { PaymentsFinanceView } from './components/billing/PaymentsFinanceView';
import { WhatsappBulkView } from './components/billing/WhatsappBulkView';
import { BillingSettingsSuiteView } from './components/billing/BillingSettingsSuiteView';
import { FiberInfraView } from './components/billing/FiberInfraView';
import { FiberMapView } from './components/billing/FiberMapView';
import { GenieAcsView } from './components/billing/GenieAcsView';
import { CustomerPortalView } from './components/portal/CustomerPortalView';
import { useBranding } from './lib/useBranding';

const queryClient = new QueryClient({
  defaultOptions: {
    queries: {
      staleTime: 4000,
      refetchOnWindowFocus: false,
    },
  },
});

interface SubNavItem {
  id: NavSection;
  label: string;
  icon: React.ComponentType<{ className?: string }>;
}

interface BillingMenuItem {
  key: string;
  id?: NavSection;
  label: string;
  icon: React.ComponentType<{ className?: string }>;
  superAdminOnly?: boolean;
  children?: SubNavItem[];
}

const KHALIFA_BILLING_MENUS: BillingMenuItem[] = [
  {
    key: 'dashboard-utama',
    id: 'billing-dashboard-utama',
    label: 'Dashboard Utama',
    icon: LayoutDashboard,
  },
  {
    key: 'dashboard-billing',
    id: 'billing-dashboard-billing',
    label: 'Dashboard Billing',
    icon: BarChart3,
  },
  {
    key: 'pelanggan-paket',
    label: 'Pelanggan & Paket',
    icon: Users,
    children: [
      { id: 'billing-customers', label: 'Daftar Pelanggan', icon: Users },
      { id: 'billing-customer-add', label: 'Tambah Pelanggan', icon: UserPlus },
      { id: 'billing-packages', label: 'Manajemen Paket', icon: Package },
      { id: 'billing-fiber-odc', label: 'ODC & ODP Fiber', icon: Network },
      { id: 'billing-fiber-map', label: 'Peta Jaringan Satelit', icon: MapPin },
      { id: 'billing-genieacs', label: 'GenieACS / ONT', icon: Wifi },
    ],
  },
  {
    key: 'invoice',
    id: 'billing-invoices',
    label: 'Invoice',
    icon: Receipt,
  },
  {
    key: 'pembayaran-keuangan',
    label: 'Pembayaran & Keuangan',
    icon: Wallet,
    children: [
      { id: 'billing-payments', label: 'Pembayaran', icon: FileSpreadsheet },
      { id: 'billing-finance', label: 'Keuangan & Laporan', icon: Wallet },
    ],
  },
  {
    key: 'kirim-wa',
    id: 'billing-wa-bulk',
    label: 'Kirim WA Tagihan',
    icon: MessageSquare,
  },
  {
    key: 'pengaturan',
    label: 'Pengaturan',
    icon: Settings,
    children: [
      { id: 'billing-set-branding', label: 'Profil Bisnis & Logo', icon: Building2 },
      { id: 'billing-set-whatsapp', label: 'Pengaturan WhatsApp', icon: MessageSquare },
      { id: 'billing-set-mikrotik', label: 'Pengaturan MikroTik', icon: Router },
      { id: 'billing-set-radius', label: 'Pengaturan RADIUS', icon: Radio },
      { id: 'billing-set-isolir', label: 'Pengaturan Isolir', icon: ShieldAlert },
      { id: 'billing-set-system', label: 'Sistem & RBAC', icon: UserCog },
      { id: 'billing-set-backup', label: 'Backup & Restore', icon: DatabaseBackup },
      { id: 'billing-set-update', label: 'Update Aplikasi', icon: ArrowUpCircle },
    ],
  },
  {
    key: 'hapus-data',
    id: 'billing-hapus-data',
    label: 'Hapus Data',
    icon: Trash2,
    superAdminOnly: true,
  },
  {
    key: 'setting-bill',
    id: 'billing-setting-bill',
    label: 'Setting Bill',
    icon: Sliders,
  },
];

const NOC_NAV_ITEMS: Array<{
  id: NavSection;
  label: string;
  icon: React.ComponentType<{ className?: string }>;
}> = [
  { id: 'dashboard', label: 'NOC Dashboard', icon: Activity },
  { id: 'devices', label: 'Perangkat & Server', icon: Server },
  { id: 'pppoe', label: 'Monitor PPPoE', icon: Users },
  { id: 'latency', label: 'Latensi DNS & Sosmed', icon: Globe },
  { id: 'topology', label: 'Topologi Jaringan', icon: Network },
  { id: 'alerts', label: 'Alert & Aturan', icon: Bell },
  { id: 'admin', label: 'Admin NOC & Audit', icon: Shield },
];

const NAV_BREADCRUMBS: Record<NavSection, { group: string; label: string }> = {
  'billing-dashboard-utama': { group: 'Khalifa Billing', label: 'Dashboard Utama' },
  'billing-dashboard-billing': { group: 'Khalifa Billing', label: 'Dashboard Billing' },
  'billing-customers': { group: 'Pelanggan & Paket', label: 'Daftar Pelanggan' },
  'billing-customer-add': { group: 'Pelanggan & Paket', label: 'Tambah Pelanggan' },
  'billing-packages': { group: 'Pelanggan & Paket', label: 'Manajemen Paket' },
  'billing-fiber-odc': { group: 'Pelanggan & Paket', label: 'ODC & ODP Fiber' },
  'billing-fiber-map': { group: 'Pelanggan & Paket', label: 'Peta Jaringan Satelit' },
  'billing-genieacs': { group: 'Pelanggan & Paket', label: 'GenieACS / ONT' },
  'billing-invoices': { group: 'Khalifa Billing', label: 'Invoice' },
  'billing-payments': { group: 'Pembayaran & Keuangan', label: 'Pembayaran' },
  'billing-finance': { group: 'Pembayaran & Keuangan', label: 'Keuangan & Laporan' },
  'billing-wa-bulk': { group: 'Khalifa Billing', label: 'Kirim WA Tagihan' },
  'billing-set-branding': { group: 'Pengaturan', label: 'Profil Bisnis & Logo' },
  'billing-set-whatsapp': { group: 'Pengaturan', label: 'Pengaturan WhatsApp' },
  'billing-set-mikrotik': { group: 'Pengaturan', label: 'Pengaturan MikroTik' },
  'billing-set-radius': { group: 'Pengaturan', label: 'Pengaturan RADIUS' },
  'billing-set-isolir': { group: 'Pengaturan', label: 'Pengaturan Isolir' },
  'billing-set-system': { group: 'Pengaturan', label: 'Sistem & RBAC' },
  'billing-set-backup': { group: 'Pengaturan', label: 'Backup & Restore' },
  'billing-set-update': { group: 'Pengaturan', label: 'Update Aplikasi' },
  'billing-hapus-data': { group: 'Khalifa Billing', label: 'Hapus Data' },
  'billing-setting-bill': { group: 'Khalifa Billing', label: 'Setting Bill' },
  dashboard: { group: 'NetWatch NOC', label: 'NOC Dashboard' },
  devices: { group: 'NetWatch NOC', label: 'Perangkat & Server' },
  pppoe: { group: 'NetWatch NOC', label: 'Monitor PPPoE' },
  latency: { group: 'NetWatch NOC', label: 'Latensi DNS & Sosmed' },
  topology: { group: 'NetWatch NOC', label: 'Topologi Jaringan' },
  alerts: { group: 'NetWatch NOC', label: 'Alert & Aturan' },
  admin: { group: 'NetWatch NOC', label: 'Admin NOC & Audit' },
};

function NetWatchWorkspace() {
  const token = useAppStore((s) => s.token);
  const user = useAppStore((s) => s.user);
  const clearAuth = useAppStore((s) => s.clearAuth);
  const theme = useAppStore((s) => s.theme);
  const toggleTheme = useAppStore((s) => s.toggleTheme);
  const activeNav = useAppStore((s) => s.activeNav);
  const setActiveNav = useAppStore((s) => s.setActiveNav);
  const sidebarCollapsed = useAppStore((s) => s.sidebarCollapsed);
  const toggleSidebar = useAppStore((s) => s.toggleSidebar);
  const selectedDeviceId = useAppStore((s) => s.selectedDeviceId);
  const selectedCustomerId = useAppStore((s) => s.selectedCustomerId);
  const selectedInvoiceId = useAppStore((s) => s.selectedInvoiceId);
  const wsConnected = useAppStore((s) => s.wsConnected);
  const branding = useBranding();

  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const [openGroups, setOpenGroups] = useState<Record<string, boolean>>({
    noc: true,
    billingRoot: false,
    'pelanggan-paket': false,
    'pembayaran-keuangan': false,
    pengaturan: false,
  });

  const { data: activeAlerts = [] } = useQuery({
    queryKey: ['alerts', 'ACTIVE', 'all'],
    queryFn: () => apiFetch<Array<{ id: number }>>('/api/alerts?status=ACTIVE&severity=all'),
    enabled: Boolean(token),
    refetchInterval: 15000,
  });

  if (!token || !user) {
    return <AuthScreen />;
  }

  const isSuperAdmin = user.roles.includes('super_admin');
  const isBillingRoute = activeNav.startsWith('billing-');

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

  const toggleGroup = (key: string) => {
    setOpenGroups((prev) => ({ ...prev, [key]: !prev[key] }));
  };

  const selectRoute = (nav: NavSection) => {
    setActiveNav(nav);
    if (nav.startsWith('billing-')) {
      setOpenGroups((prev) => ({ ...prev, billingRoot: true }));
    }
    setMobileMenuOpen(false);
  };

  const breadcrumb = (() => {
    if (activeNav === 'devices' && selectedDeviceId !== null) {
      return { group: 'NetWatch NOC', label: 'Detail Perangkat' };
    }
    if (activeNav === 'billing-customers' && selectedCustomerId !== null) {
      return { group: 'Pelanggan & Paket', label: 'Detail Pelanggan' };
    }
    if (activeNav === 'billing-invoices' && selectedInvoiceId !== null) {
      return { group: 'Invoice', label: 'Detail Invoice' };
    }
    const base = NAV_BREADCRUMBS[activeNav] || { group: 'NetWatch NOC', label: 'NOC Dashboard' };
    if (base.group === 'Khalifa Billing') {
      return { group: branding.billing_title, label: base.label };
    }
    return base;
  })();

  const renderSidebarNav = (collapsed: boolean) => (
    <div className="flex-1 overflow-y-auto px-2.5 py-3 space-y-1">
      {/* Primary Section: NetWatch NOC Monitoring */}
      {!collapsed && (
        <div className="px-2.5 pb-1 text-[10px] font-semibold uppercase tracking-wider text-sky-300/70">
          NetWatch NOC (Utama)
        </div>
      )}

      {NOC_NAV_ITEMS.map((item) => {
        const Icon = item.icon;
        const active = activeNav === item.id;
        return (
          <button
            key={item.id}
            type="button"
            title={item.label}
            onClick={() => selectRoute(item.id)}
            className={`w-full flex items-center ${
              collapsed ? 'justify-center px-2' : 'justify-between px-3'
            } py-2 rounded-md text-[13px] font-medium transition-colors cursor-pointer ${
              active
                ? 'bg-sky-500/20 text-white border border-sky-400/30'
                : 'text-slate-300 hover:bg-[#142343] hover:text-white'
            }`}
          >
            <span className="flex items-center gap-2.5 min-w-0">
              <Icon className="h-4 w-4 shrink-0" />
              {!collapsed && <span className="truncate">{item.label}</span>}
            </span>
            {!collapsed && item.id === 'alerts' && activeAlerts.length > 0 && (
              <span className="font-mono tabular-nums text-[11px] font-semibold text-rose-400">
                {activeAlerts.length}
              </span>
            )}
          </button>
        );
      })}

      {/* Second Page / Section: Editable Billing System */}
      <div className="pt-3 mt-3 border-t border-[#172542] space-y-1">
        <button
          type="button"
          title={branding.billing_title}
          onClick={() => {
            if (collapsed) {
              selectRoute('billing-dashboard-utama');
            } else {
              toggleGroup('billingRoot');
            }
          }}
          className={`w-full flex items-center ${
            collapsed ? 'justify-center px-2' : 'justify-between px-3'
          } py-2 rounded-md text-[13px] font-medium transition-colors cursor-pointer ${
            isBillingRoute
              ? 'bg-sky-500/15 text-sky-200'
              : 'text-slate-300 hover:bg-[#142343] hover:text-white'
          }`}
        >
          <span className="flex items-center gap-2.5 min-w-0">
            <Receipt className="h-4 w-4 shrink-0 text-sky-400" />
            {!collapsed && <span className="truncate">{branding.billing_title}</span>}
          </span>
          {!collapsed &&
            (openGroups.billingRoot || isBillingRoute ? (
              <ChevronDown className="h-3.5 w-3.5 text-slate-400" />
            ) : (
              <ChevronRight className="h-3.5 w-3.5 text-slate-400" />
            ))}
        </button>

        {!collapsed && (openGroups.billingRoot || isBillingRoute) && (
          <div className="space-y-0.5 pt-0.5">
            {KHALIFA_BILLING_MENUS.filter((item) => !item.superAdminOnly || isSuperAdmin).map(
              (item) => {
                const Icon = item.icon;
                const hasChildren = Boolean(item.children?.length);
                const childActive = Boolean(item.children?.some((c) => c.id === activeNav));
                const directActive = item.id === activeNav;
                const isOpen = openGroups[item.key] || childActive;

                if (!hasChildren && item.id) {
                  return (
                    <button
                      key={item.key}
                      type="button"
                      onClick={() => selectRoute(item.id!)}
                      className={`w-full flex items-center justify-between px-3 py-1.5 rounded-md text-xs font-medium transition-colors cursor-pointer ${
                        directActive
                          ? 'bg-sky-500/20 text-white border border-sky-400/30'
                          : item.key === 'hapus-data'
                            ? 'text-rose-300/90 hover:bg-rose-950/50 hover:text-rose-200'
                            : 'text-slate-300/90 hover:bg-[#142343] hover:text-white'
                      }`}
                    >
                      <span className="flex items-center gap-2.5 min-w-0">
                        <Icon className="h-3.5 w-3.5 shrink-0" />
                        <span className="truncate">{item.label}</span>
                      </span>
                    </button>
                  );
                }

                return (
                  <div key={item.key} className="space-y-0.5">
                    <button
                      type="button"
                      onClick={() => toggleGroup(item.key)}
                      className={`w-full flex items-center justify-between px-3 py-1.5 rounded-md text-xs font-medium transition-colors cursor-pointer ${
                        childActive
                          ? 'bg-sky-500/15 text-sky-200'
                          : 'text-slate-300/90 hover:bg-[#142343] hover:text-white'
                      }`}
                    >
                      <span className="flex items-center gap-2.5 min-w-0">
                        <Icon className="h-3.5 w-3.5 shrink-0" />
                        <span className="truncate">{item.label}</span>
                      </span>
                      {isOpen ? (
                        <ChevronDown className="h-3.5 w-3.5 shrink-0 text-slate-400" />
                      ) : (
                        <ChevronRight className="h-3.5 w-3.5 shrink-0 text-slate-400" />
                      )}
                    </button>

                    {isOpen && item.children && (
                      <div className="ml-4 pl-2.5 border-l border-[#1E325C] space-y-0.5 py-0.5">
                        {item.children.map((sub) => {
                          const SubIcon = sub.icon;
                          const subActive = activeNav === sub.id;
                          return (
                            <button
                              key={sub.id}
                              type="button"
                              onClick={() => selectRoute(sub.id)}
                              className={`w-full flex items-center gap-2 px-2.5 py-1.5 rounded-md text-xs font-medium transition-colors cursor-pointer ${
                                subActive
                                  ? 'bg-sky-500/20 text-white'
                                  : 'text-slate-300/80 hover:bg-[#142343] hover:text-white'
                              }`}
                            >
                              <SubIcon className="h-3.5 w-3.5 shrink-0" />
                              <span className="truncate">{sub.label}</span>
                            </button>
                          );
                        })}
                      </div>
                    )}
                  </div>
                );
              }
            )}
          </div>
        )}
      </div>
    </div>
  );

  return (
    <div className="min-h-screen flex bg-slate-50 dark:bg-[#0B111E] text-slate-900 dark:text-slate-100">
      {/* Desktop Dark-Navy Sidebar */}
      <aside
        className={`hidden lg:flex lg:flex-col shrink-0 bg-[#0B152A] text-slate-200 border-r border-[#172542] transition-all duration-200 ${
          sidebarCollapsed ? 'lg:w-[72px]' : 'lg:w-64'
        }`}
      >
        <div className="h-14 px-3.5 flex items-center justify-between border-b border-[#172542]">
          {isBillingRoute ? (
            <KhalifaLogo
              collapsed={sidebarCollapsed}
              businessName={branding.isp_name}
              subtitle={branding.billing_title}
              logoUrl={branding.isp_logo_data_url}
            />
          ) : (
            <div className="flex items-center gap-2.5 min-w-0">
              <div className="h-9 w-9 rounded-lg bg-gradient-to-br from-sky-400 to-blue-600 flex items-center justify-center shrink-0 shadow-sm overflow-hidden">
                {branding.isp_logo_data_url ? (
                  <img src={branding.isp_logo_data_url} alt={branding.isp_name} className="h-full w-full object-cover bg-white" />
                ) : (
                  <Activity className="h-5 w-5 text-white" />
                )}
              </div>
              {!sidebarCollapsed && (
                <div className="min-w-0 leading-tight">
                  <div className="font-display text-sm font-bold tracking-tight text-white truncate">
                    NetWatch NOC
                  </div>
                  <div className="text-[11px] text-sky-300/80 truncate">
                    {branding.isp_name}
                  </div>
                </div>
              )}
            </div>
          )}
          <button
            type="button"
            onClick={toggleSidebar}
            className="p-1.5 rounded-md text-slate-400 hover:text-white hover:bg-[#142343] cursor-pointer shrink-0"
            title={sidebarCollapsed ? 'Perluas Sidebar' : 'Kecilkan Sidebar'}
            aria-label={sidebarCollapsed ? 'Perluas Sidebar' : 'Kecilkan Sidebar'}
          >
            {sidebarCollapsed ? (
              <ChevronRight className="h-4 w-4" />
            ) : (
              <ChevronLeft className="h-4 w-4" />
            )}
          </button>
        </div>

        {renderSidebarNav(sidebarCollapsed)}

        <div className="p-3.5 border-t border-[#172542] space-y-2 text-xs">
          <a
            href="/portal"
            target="_blank"
            rel="noreferrer"
            title="Buka Portal Pelanggan (/portal)"
            className={`flex items-center ${sidebarCollapsed ? 'justify-center' : 'justify-between'} px-2 py-1.5 rounded-md bg-[#142343] hover:bg-[#1B2F59] text-sky-300 transition-colors`}
          >
            {sidebarCollapsed ? (
              <ExternalLink className="h-3.5 w-3.5 shrink-0" />
            ) : (
              <>
                <span className="truncate font-medium">Portal Pelanggan</span>
                <ExternalLink className="h-3.5 w-3.5 shrink-0" />
              </>
            )}
          </a>
          <div
            className={`flex items-center ${sidebarCollapsed ? 'justify-center' : 'gap-2'}`}
            title={wsConnected ? 'WebSocket Real-time Aktif' : 'Menghubungkan ulang WebSocket...'}
          >
            <span
              className={`h-2 w-2 rounded-full shrink-0 ${
                wsConnected ? 'bg-emerald-400' : 'bg-amber-400'
              }`}
            />
            {!sidebarCollapsed && (
              <span className="text-slate-300 truncate">
                {wsConnected ? 'Real-time Terhubung' : 'Menghubungkan...'}
              </span>
            )}
          </div>
          {!sidebarCollapsed && (
            <div className="text-slate-400 truncate">
              {user.username} · {user.roles[0] || 'admin'}
            </div>
          )}
        </div>
      </aside>

      {/* Mobile / Tablet Drawer */}
      {mobileMenuOpen && (
        <div className="fixed inset-0 z-50 lg:hidden flex">
          <div className="fixed inset-0 bg-black/60" onClick={() => setMobileMenuOpen(false)} />
          <aside className="relative w-72 bg-[#0B152A] text-slate-200 border-r border-[#172542] h-full flex flex-col justify-between z-10">
            <div className="h-14 px-4 flex items-center justify-between border-b border-[#172542]">
              <KhalifaLogo
                businessName={branding.isp_name}
                subtitle={branding.billing_title}
                logoUrl={branding.isp_logo_data_url}
              />
              <button
                type="button"
                onClick={() => setMobileMenuOpen(false)}
                className="p-1.5 rounded-md text-slate-300 hover:bg-[#142343]"
                aria-label="Tutup Menu"
              >
                <X className="h-5 w-5" />
              </button>
            </div>
            {renderSidebarNav(false)}
            <div className="p-4 border-t border-[#172542] text-xs text-slate-400">
              {user.username} · {user.roles[0] || 'admin'}
            </div>
          </aside>
        </div>
      )}

      {/* Main Content */}
      <div className="flex-1 flex flex-col min-w-0">
        <header className="h-14 px-4 sm:px-6 border-b border-slate-200 dark:border-slate-800/90 bg-white dark:bg-[#0F172A] flex items-center justify-between gap-4 shrink-0">
          <div className="flex items-center gap-3 min-w-0">
            <button
              type="button"
              onClick={() => setMobileMenuOpen(true)}
              className="lg:hidden p-1.5 rounded-md hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
              aria-label="Buka Navigasi"
            >
              <Menu className="h-5 w-5" />
            </button>
            <div className="flex items-center gap-2 text-sm min-w-0 truncate">
              <span className="text-slate-400 dark:text-slate-500 whitespace-nowrap">
                {breadcrumb.group}
              </span>
              <span className="text-slate-400 dark:text-slate-600">/</span>
              <span className="font-semibold text-slate-800 dark:text-slate-100 truncate">
                {breadcrumb.label}
              </span>
            </div>
          </div>

          <div className="flex items-center gap-2 shrink-0">
            <div className="hidden sm:inline-flex items-center rounded-md border border-slate-200 dark:border-slate-700 bg-slate-100 dark:bg-[#0B152A] p-0.5 text-xs">
              <button
                type="button"
                onClick={() => selectRoute('dashboard')}
                className={`px-2.5 py-1 rounded font-medium whitespace-nowrap transition-colors cursor-pointer ${
                  !isBillingRoute
                    ? 'bg-white dark:bg-sky-600 text-slate-900 dark:text-white shadow-xs'
                    : 'text-slate-600 dark:text-slate-300 hover:text-slate-900 dark:hover:text-white'
                }`}
              >
                NetWatch NOC
              </button>
              <button
                type="button"
                onClick={() => selectRoute('billing-dashboard-utama')}
                className={`px-2.5 py-1 rounded font-medium whitespace-nowrap transition-colors cursor-pointer ${
                  isBillingRoute
                    ? 'bg-white dark:bg-sky-600 text-slate-900 dark:text-white shadow-xs'
                    : 'text-slate-600 dark:text-slate-300 hover:text-slate-900 dark:hover:text-white'
                }`}
              >
                {branding.billing_title}
              </button>
            </div>
            <button
              type="button"
              onClick={toggleTheme}
              className="p-2 rounded-md border border-slate-200 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-800 text-slate-600 dark:text-slate-300 cursor-pointer"
              title="Ganti Tema Terang / Gelap"
            >
              {theme === 'dark' ? <Sun className="h-4 w-4" /> : <Moon className="h-4 w-4" />}
            </button>
            <button
              type="button"
              onClick={handleLogout}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-md border border-slate-200 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-800 text-xs font-medium text-slate-700 dark:text-slate-200 whitespace-nowrap cursor-pointer"
            >
              <LogOut className="h-3.5 w-3.5" />
              Keluar
            </button>
          </div>
        </header>

        <main className="flex-1 p-4 sm:p-6 max-w-[1600px] w-full mx-auto">
          {/* Khalifa Billing Pages */}
          {activeNav === 'billing-dashboard-utama' && <BillingDashboardsView mode="utama" />}
          {activeNav === 'billing-dashboard-billing' && <BillingDashboardsView mode="billing" />}
          {activeNav === 'billing-customers' && <CustomersPackagesView mode="customers" />}
          {activeNav === 'billing-customer-add' && <CustomersPackagesView mode="add-customer" />}
          {activeNav === 'billing-packages' && <CustomersPackagesView mode="packages" />}
          {activeNav === 'billing-fiber-odc' && <FiberInfraView />}
          {activeNav === 'billing-fiber-map' && <FiberMapView />}
          {activeNav === 'billing-genieacs' && <GenieAcsView />}
          {activeNav === 'billing-invoices' && <InvoicesView />}
          {activeNav === 'billing-payments' && <PaymentsFinanceView mode="payments" />}
          {activeNav === 'billing-finance' && <PaymentsFinanceView mode="finance" />}
          {activeNav === 'billing-wa-bulk' && <WhatsappBulkView />}
          {activeNav === 'billing-set-branding' && <BillingSettingsSuiteView section="branding" />}
          {activeNav === 'billing-set-whatsapp' && <BillingSettingsSuiteView section="whatsapp" />}
          {activeNav === 'billing-set-mikrotik' && <BillingSettingsSuiteView section="mikrotik" />}
          {activeNav === 'billing-set-radius' && <BillingSettingsSuiteView section="radius" />}
          {activeNav === 'billing-set-isolir' && <BillingSettingsSuiteView section="isolir" />}
          {activeNav === 'billing-set-system' && <BillingSettingsSuiteView section="system" />}
          {activeNav === 'billing-set-backup' && <BillingSettingsSuiteView section="backup" />}
          {activeNav === 'billing-set-update' && <BillingSettingsSuiteView section="update" />}
          {activeNav === 'billing-hapus-data' && <BillingSettingsSuiteView section="hapus-data" />}
          {activeNav === 'billing-setting-bill' && <BillingSettingsSuiteView section="setting-bill" />}

          {/* NetWatch NOC Monitoring Pages */}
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

        <footer className="px-4 sm:px-6 py-3 border-t border-slate-200 dark:border-slate-800/80 bg-white/70 dark:bg-[#0F172A]/80 text-xs text-slate-500 dark:text-slate-400 flex flex-wrap items-center justify-between gap-2">
          <span>{branding.footer_text || `${branding.isp_name} · ${branding.billing_title}`}</span>
          <span className="flex flex-wrap items-center gap-3 text-[11px]">
            {branding.isp_phone && <span>WA: {branding.isp_phone}</span>}
            {branding.isp_email && <span>{branding.isp_email}</span>}
            {branding.isp_address && <span className="hidden md:inline truncate max-w-xs">{branding.isp_address}</span>}
          </span>
        </footer>
      </div>
    </div>
  );
}

export default function App() {
  const isPortalPath =
    typeof window !== 'undefined' &&
    (window.location.pathname === '/portal' || window.location.pathname.startsWith('/portal/'));

  if (isPortalPath) {
    return <CustomerPortalView />;
  }

  return (
    <QueryClientProvider client={queryClient}>
      <NetWatchWorkspace />
    </QueryClientProvider>
  );
}
