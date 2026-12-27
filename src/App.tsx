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
  MoreHorizontal,
  UserCircle2,
  Ticket,
  Palette,
  ShoppingCart,
  Sparkles,
  ActivitySquare,
  Check,
  RotateCcw,
  AlertCircle,
} from 'lucide-react';
import { useAppStore, type NavSection } from './store/authStore';
import { THEME_CATALOG, getThemeMeta, type ThemePresetId } from './lib/themes';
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
import { BranchesAdminView } from './components/billing/BranchesAdminView';
import { InvoicesView } from './components/billing/InvoicesView';
import { PaymentsFinanceView } from './components/billing/PaymentsFinanceView';
import { WhatsappBulkView } from './components/billing/WhatsappBulkView';
import { BillingSettingsSuiteView } from './components/billing/BillingSettingsSuiteView';
import { FiberInfraView } from './components/billing/FiberInfraView';
import { FiberMapView } from './components/billing/FiberMapView';
import { GenieAcsView } from './components/billing/GenieAcsView';
import { OltMonitorView } from './components/billing/OltMonitorView';
import { OntGatewayView } from './components/billing/OntGatewayView';
import { IssueReportsView } from './components/billing/IssueReportsView';
import { HotspotDashboardView } from './components/billing/hotspot/HotspotDashboardView';
import { HotspotProfilesView } from './components/billing/hotspot/HotspotProfilesView';
import { HotspotUsersView } from './components/billing/hotspot/HotspotUsersView';
import { HotspotActiveView } from './components/billing/hotspot/HotspotActiveView';
import { HotspotVoucherGeneratorView } from './components/billing/hotspot/HotspotVoucherGeneratorView';
import { HotspotVouchersView } from './components/billing/hotspot/HotspotVouchersView';
import { HotspotDesignerView } from './components/billing/hotspot/HotspotDesignerView';
import { HotspotSalesView } from './components/billing/hotspot/HotspotSalesView';
import { HotspotReportsView } from './components/billing/hotspot/HotspotReportsView';
import { HotspotSettingsView } from './components/billing/hotspot/HotspotSettingsView';
import { CustomerPortalView } from './components/portal/CustomerPortalView';
import { BranchPortalView } from './components/branch/BranchPortalView';
import { useBranding } from './lib/useBranding';
import { Dropdown, ErrorBoundary, ToastProvider } from './components/ui';
import { OfflineIndicator, PWAInstallButton } from './components/PWAInstallButton';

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
    label: 'Ringkasan Billing',
    icon: LayoutDashboard,
  },
  {
    key: 'dashboard-billing',
    id: 'billing-dashboard-billing',
    label: 'Statistik Tagihan',
    icon: BarChart3,
  },
  {
    key: 'pelanggan-paket',
    label: 'Pelanggan & Paket',
    icon: Users,
    children: [
      { id: 'billing-customers', label: 'Daftar Pelanggan', icon: Users },
      { id: 'billing-customer-add', label: 'Tambah Pelanggan', icon: UserPlus },
      { id: 'billing-branches', label: 'Manajemen Cabang', icon: Building2 },
      { id: 'billing-packages', label: 'Manajemen Paket', icon: Package },
      { id: 'billing-fiber-odc', label: 'ODC & ODP Fiber', icon: Network },
      { id: 'billing-fiber-map', label: 'Peta Jaringan Satelit', icon: MapPin },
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
    key: 'hotspot',
    label: 'Hotspot MikroTik',
    icon: Wifi,
    children: [
      { id: 'billing-hotspot-dashboard', label: 'Dashboard Hotspot', icon: LayoutDashboard },
      { id: 'billing-hotspot-users', label: 'User Hotspot', icon: Users },
      { id: 'billing-hotspot-active', label: 'User Aktif', icon: ActivitySquare },
      { id: 'billing-hotspot-profiles', label: 'Profil Hotspot', icon: Sliders },
      { id: 'billing-hotspot-generator', label: 'Generator Voucher', icon: Sparkles },
      { id: 'billing-hotspot-vouchers', label: 'Daftar Voucher', icon: Ticket },
      { id: 'billing-hotspot-designer', label: 'Desain Voucher', icon: Palette },
      { id: 'billing-hotspot-sales', label: 'Penjualan Voucher', icon: ShoppingCart },
      { id: 'billing-hotspot-reports', label: 'Laporan Hotspot', icon: BarChart3 },
      { id: 'billing-hotspot-settings', label: 'Pengaturan Hotspot', icon: Settings },
    ],
  },
  {
    key: 'kirim-wa',
    id: 'billing-wa-bulk',
    label: 'WhatsApp & Tagihan',
    icon: MessageSquare,
  },
  {
    key: 'pengaturan',
    label: 'Pengaturan',
    icon: Settings,
    children: [
      { id: 'billing-set-branding', label: 'Profil Bisnis & Logo', icon: Building2 },
      { id: 'billing-set-portal', label: 'Edit Portal Pelanggan', icon: UserCircle2 },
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

const NOC_MENU_ITEMS: BillingMenuItem[] = [
  { key: 'noc-dashboard', id: 'dashboard', label: 'Network Overview', icon: Activity },
  {
    key: 'monitoring-jaringan',
    label: 'Monitoring Jaringan',
    icon: Server,
    children: [
      { id: 'devices', label: 'Monitoring Perangkat', icon: Server },
      { id: 'pppoe', label: 'Monitor PPPoE', icon: Users },
      { id: 'latency', label: 'Latensi DNS & Sosmed', icon: Globe },
      { id: 'topology', label: 'Topologi Jaringan', icon: Network },
      { id: 'alerts', label: 'Alert & Aturan', icon: Bell },
      { id: 'admin', label: 'Admin NOC & Audit', icon: Shield },
    ],
  },
  { key: 'noc-genieacs', id: 'billing-genieacs', label: 'GenieACS / ONT', icon: Wifi },
  { key: 'noc-olt', id: 'billing-olt', label: 'OLT / PON Monitor', icon: Radio },
  { key: 'noc-ont-gateway', id: 'billing-ont-gateway', label: 'Remote ONT Gateway', icon: Globe },
  { key: 'noc-issue-reports', id: 'billing-issue-reports', label: 'Laporan Gangguan', icon: AlertCircle },
];

const NOC_MOVED_BILLING_ROUTES = new Set<NavSection>([
  'billing-genieacs',
  'billing-olt',
  'billing-ont-gateway',
  'billing-issue-reports',
]);

const NAV_BREADCRUMBS: Record<NavSection, { group: string; label: string }> = {
  'billing-dashboard-utama': { group: 'Billing & ISP', label: 'Ringkasan Billing' },
  'billing-dashboard-billing': { group: 'Billing & ISP', label: 'Statistik Tagihan' },
  'billing-customers': { group: 'Pelanggan & Paket', label: 'Daftar Pelanggan' },
  'billing-customer-add': { group: 'Pelanggan & Paket', label: 'Tambah Pelanggan' },
  'billing-branches': { group: 'Pelanggan & Paket', label: 'Manajemen Cabang' },
  'billing-packages': { group: 'Pelanggan & Paket', label: 'Manajemen Paket' },
  'billing-fiber-odc': { group: 'Pelanggan & Paket', label: 'ODC & ODP Fiber' },
  'billing-fiber-map': { group: 'Pelanggan & Paket', label: 'Peta Jaringan Satelit' },
  'billing-genieacs': { group: 'Monitoring NOC', label: 'GenieACS / ONT' },
  'billing-olt': { group: 'Monitoring NOC', label: 'OLT / PON Monitor' },
  'billing-ont-gateway': { group: 'Monitoring NOC', label: 'Remote ONT Gateway' },
  'billing-issue-reports': { group: 'Monitoring NOC', label: 'Laporan Gangguan' },
  'billing-invoices': { group: 'Billing & ISP', label: 'Invoice' },
  'billing-payments': { group: 'Pembayaran & Keuangan', label: 'Pembayaran' },
  'billing-finance': { group: 'Pembayaran & Keuangan', label: 'Keuangan & Laporan' },
  'billing-wa-bulk': { group: 'Billing & ISP', label: 'WhatsApp & Tagihan' },
  'billing-set-branding': { group: 'Pengaturan', label: 'Profil Bisnis & Logo' },
  'billing-set-portal': { group: 'Pengaturan', label: 'Edit Portal Pelanggan' },
  'billing-set-whatsapp': { group: 'Pengaturan', label: 'Pengaturan WhatsApp' },
  'billing-set-mikrotik': { group: 'Pengaturan', label: 'Pengaturan MikroTik' },
  'billing-set-radius': { group: 'Pengaturan', label: 'Pengaturan RADIUS' },
  'billing-set-isolir': { group: 'Pengaturan', label: 'Pengaturan Isolir' },
  'billing-set-system': { group: 'Pengaturan', label: 'Sistem & RBAC' },
  'billing-set-backup': { group: 'Pengaturan', label: 'Backup & Restore' },
  'billing-set-update': { group: 'Pengaturan', label: 'Update Aplikasi' },
  'billing-hapus-data': { group: 'Billing & ISP', label: 'Hapus Data' },
  'billing-setting-bill': { group: 'Billing & ISP', label: 'Setting Bill' },
  'billing-hotspot-dashboard': { group: 'Hotspot MikroTik', label: 'Dashboard Hotspot' },
  'billing-hotspot-users': { group: 'Hotspot MikroTik', label: 'User Hotspot' },
  'billing-hotspot-active': { group: 'Hotspot MikroTik', label: 'User Aktif' },
  'billing-hotspot-profiles': { group: 'Hotspot MikroTik', label: 'Profil Hotspot' },
  'billing-hotspot-generator': { group: 'Hotspot MikroTik', label: 'Generator Voucher' },
  'billing-hotspot-vouchers': { group: 'Hotspot MikroTik', label: 'Daftar Voucher' },
  'billing-hotspot-designer': { group: 'Hotspot MikroTik', label: 'Desain Voucher' },
  'billing-hotspot-sales': { group: 'Hotspot MikroTik', label: 'Penjualan Voucher' },
  'billing-hotspot-reports': { group: 'Hotspot MikroTik', label: 'Laporan Hotspot' },
  'billing-hotspot-settings': { group: 'Hotspot MikroTik', label: 'Pengaturan Hotspot' },
  dashboard: { group: 'NetWatch NOC', label: 'Network Overview' },
  devices: { group: 'NetWatch NOC', label: 'Monitoring Perangkat' },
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
  const themePreset = useAppStore((s) => s.themePreset);
  const hasCustomTheme = useAppStore((s) => s.hasCustomTheme);
  const setThemePreset = useAppStore((s) => s.setThemePreset);
  const resetToDefaultTheme = useAppStore((s) => s.resetToDefaultTheme);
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
    'monitoring-jaringan': false,
    billingRoot: true,
    'pelanggan-paket': false,
    'pembayaran-keuangan': false,
    hotspot: false,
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
  const isBillingRoute = activeNav.startsWith('billing-') && !NOC_MOVED_BILLING_ROUTES.has(activeNav);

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
    if (nav.startsWith('billing-') && !NOC_MOVED_BILLING_ROUTES.has(nav)) {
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
    const base = NAV_BREADCRUMBS[activeNav] || { group: 'NetWatch NOC', label: 'Network Overview' };
    if (base.group === 'Billing & ISP') {
      return { group: branding.billing_title, label: base.label };
    }
    return base;
  })();

  const renderSidebarNav = (collapsed: boolean) => (
    <div className="flex-1 overflow-y-auto px-3 py-3 space-y-1">
      {!collapsed && (
        <div className="px-2.5 pb-1 text-[10px] font-semibold uppercase tracking-wider text-[#766B83] dark:text-[#9D8FB5]">
          Monitoring NOC
        </div>
      )}

      {NOC_MENU_ITEMS.map((item) => {
        const Icon = item.icon;
        const hasChildren = Boolean(item.children?.length);

        if (!hasChildren && item.id) {
          const active = activeNav === item.id;
          return (
            <button
              key={item.key}
              type="button"
              title={item.label}
              onClick={() => selectRoute(item.id!)}
              className={`w-full flex items-center ${
                collapsed ? 'justify-center px-2' : 'justify-between px-3'
              } py-2 rounded-xl text-[13px] font-medium transition-colors cursor-pointer ${
                active
                  ? 'bg-[#F3E8FF] dark:bg-[#9333EA]/20 text-[#7E22CE] dark:text-[#E9D5FF]'
                  : 'text-[#766B83] dark:text-[#B5A8C9] hover:bg-[#F7F5FA] dark:hover:bg-[#241B38] hover:text-[#241B32] dark:hover:text-white'
              }`}
            >
              <span className="flex items-center gap-2.5 min-w-0">
                <Icon
                  className={`h-4 w-4 shrink-0 ${
                    active ? 'text-[#9333EA] dark:text-[#C084FC]' : 'text-[#766B83] dark:text-[#9D8FB5]'
                  }`}
                />
                {!collapsed && <span className="truncate">{item.label}</span>}
              </span>
            </button>
          );
        }

        const childActive = Boolean(item.children?.some((c) => c.id === activeNav));
        const isOpen = openGroups[item.key] || childActive;
        const showGroupAlertBadge = item.key === 'monitoring-jaringan' && activeAlerts.length > 0 && !isOpen;

        return (
          <div key={item.key} className="space-y-0.5">
            <button
              type="button"
              title={item.label}
              onClick={() => {
                if (collapsed) {
                  selectRoute(item.children?.[0]?.id || 'devices');
                } else {
                  toggleGroup(item.key);
                }
              }}
              className={`w-full flex items-center ${
                collapsed ? 'justify-center px-2' : 'justify-between px-3'
              } py-2 rounded-xl text-[13px] font-medium transition-colors cursor-pointer ${
                childActive
                  ? 'bg-[#F3E8FF]/60 dark:bg-[#9333EA]/10 text-[#7E22CE] dark:text-[#E9D5FF]'
                  : 'text-[#766B83] dark:text-[#B5A8C9] hover:bg-[#F7F5FA] dark:hover:bg-[#241B38] hover:text-[#241B32] dark:hover:text-white'
              }`}
            >
              <span className="flex items-center gap-2.5 min-w-0">
                <Icon
                  className={`h-4 w-4 shrink-0 ${
                    childActive ? 'text-[#9333EA] dark:text-[#C084FC]' : 'text-[#766B83] dark:text-[#9D8FB5]'
                  }`}
                />
                {!collapsed && <span className="truncate">{item.label}</span>}
              </span>
              {!collapsed && (
                <span className="flex items-center gap-1.5 shrink-0">
                  {showGroupAlertBadge && (
                    <span className="font-mono tabular-nums text-[10px] font-semibold px-1.5 py-0.5 rounded-full bg-rose-100 text-[#DC2626] dark:bg-rose-500/20 dark:text-rose-300">
                      {activeAlerts.length}
                    </span>
                  )}
                  {isOpen ? (
                    <ChevronDown className="h-3.5 w-3.5 text-[#766B83]" />
                  ) : (
                    <ChevronRight className="h-3.5 w-3.5 text-[#766B83]" />
                  )}
                </span>
              )}
            </button>

            {!collapsed && isOpen && item.children && (
              <div className="ml-4 pl-2.5 border-l border-[#E9E2F0] dark:border-[#2B223D] space-y-0.5 py-0.5">
                {item.children.map((sub) => {
                  const SubIcon = sub.icon;
                  const subActive = activeNav === sub.id;
                  return (
                    <button
                      key={sub.id}
                      type="button"
                      onClick={() => selectRoute(sub.id)}
                      className={`w-full flex items-center justify-between gap-2 px-2.5 py-1.5 rounded-xl text-xs font-medium transition-colors cursor-pointer ${
                        subActive
                          ? 'bg-[#F3E8FF] dark:bg-[#9333EA]/20 text-[#7E22CE] dark:text-[#E9D5FF]'
                          : 'text-[#766B83] dark:text-[#B5A8C9] hover:bg-[#F7F5FA] dark:hover:bg-[#241B38] hover:text-[#241B32] dark:hover:text-white'
                      }`}
                    >
                      <span className="flex items-center gap-2 min-w-0">
                        <SubIcon
                          className={`h-3.5 w-3.5 shrink-0 ${
                            subActive ? 'text-[#9333EA] dark:text-[#C084FC]' : ''
                          }`}
                        />
                        <span className="truncate">{sub.label}</span>
                      </span>
                      {sub.id === 'alerts' && activeAlerts.length > 0 && (
                        <span className="font-mono tabular-nums text-[10px] font-semibold px-1.5 py-0.5 rounded-full bg-rose-100 text-[#DC2626] dark:bg-rose-500/20 dark:text-rose-300 shrink-0">
                          {activeAlerts.length}
                        </span>
                      )}
                    </button>
                  );
                })}
              </div>
            )}
          </div>
        );
      })}

      {/* ISP Billing & Customer Management */}
      <div className="pt-3 mt-3 border-t border-[#E9E2F0] dark:border-[#2B223D] space-y-1">
        <button
          type="button"
          title={branding.billing_title}
          onClick={() => {
            if (collapsed) {
              selectRoute('billing-customers');
            } else {
              toggleGroup('billingRoot');
            }
          }}
          className={`w-full flex items-center ${
            collapsed ? 'justify-center px-2' : 'justify-between px-3'
          } py-2 rounded-xl text-[13px] font-medium transition-colors cursor-pointer ${
            isBillingRoute
              ? 'bg-[#FCE7F3]/70 dark:bg-[#EC4899]/15 text-[#7E22CE] dark:text-[#F9A8D4]'
              : 'text-[#766B83] dark:text-[#B5A8C9] hover:bg-[#F7F5FA] dark:hover:bg-[#241B38] hover:text-[#241B32] dark:hover:text-white'
          }`}
        >
          <span className="flex items-center gap-2.5 min-w-0">
            <Receipt className="h-4 w-4 shrink-0 text-[#EC4899]" />
            {!collapsed && <span className="truncate font-semibold">{branding.billing_title}</span>}
          </span>
          {!collapsed &&
            (openGroups.billingRoot || isBillingRoute ? (
              <ChevronDown className="h-3.5 w-3.5 text-[#766B83]" />
            ) : (
              <ChevronRight className="h-3.5 w-3.5 text-[#766B83]" />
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
                      className={`w-full flex items-center justify-between px-3 py-1.5 rounded-xl text-xs font-medium transition-colors cursor-pointer ${
                        directActive
                          ? 'bg-[#F3E8FF] dark:bg-[#9333EA]/20 text-[#7E22CE] dark:text-[#E9D5FF]'
                          : item.key === 'hapus-data'
                            ? 'text-[#DC2626] dark:text-rose-400 hover:bg-rose-50 dark:hover:bg-rose-950/40'
                            : 'text-[#766B83] dark:text-[#B5A8C9] hover:bg-[#F7F5FA] dark:hover:bg-[#241B38] hover:text-[#241B32] dark:hover:text-white'
                      }`}
                    >
                      <span className="flex items-center gap-2.5 min-w-0">
                        <Icon
                          className={`h-3.5 w-3.5 shrink-0 ${
                            directActive ? 'text-[#9333EA] dark:text-[#C084FC]' : ''
                          }`}
                        />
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
                      className={`w-full flex items-center justify-between px-3 py-1.5 rounded-xl text-xs font-medium transition-colors cursor-pointer ${
                        childActive
                          ? 'text-[#7E22CE] dark:text-[#E9D5FF] bg-[#F3E8FF]/60 dark:bg-[#9333EA]/10'
                          : 'text-[#766B83] dark:text-[#B5A8C9] hover:bg-[#F7F5FA] dark:hover:bg-[#241B38] hover:text-[#241B32] dark:hover:text-white'
                      }`}
                    >
                      <span className="flex items-center gap-2.5 min-w-0">
                        <Icon className="h-3.5 w-3.5 shrink-0" />
                        <span className="truncate">{item.label}</span>
                      </span>
                      {isOpen ? (
                        <ChevronDown className="h-3.5 w-3.5 shrink-0 text-[#766B83]" />
                      ) : (
                        <ChevronRight className="h-3.5 w-3.5 shrink-0 text-[#766B83]" />
                      )}
                    </button>

                    {isOpen && item.children && (
                      <div className="ml-4 pl-2.5 border-l border-[#E9E2F0] dark:border-[#2B223D] space-y-0.5 py-0.5">
                        {item.children.map((sub) => {
                          const SubIcon = sub.icon;
                          const subActive = activeNav === sub.id;
                          return (
                            <button
                              key={sub.id}
                              type="button"
                              onClick={() => selectRoute(sub.id)}
                              className={`w-full flex items-center gap-2 px-2.5 py-1.5 rounded-xl text-xs font-medium transition-colors cursor-pointer ${
                                subActive
                                  ? 'bg-[#F3E8FF] dark:bg-[#9333EA]/20 text-[#7E22CE] dark:text-[#E9D5FF]'
                                  : 'text-[#766B83] dark:text-[#B5A8C9] hover:bg-[#F7F5FA] dark:hover:bg-[#241B38] hover:text-[#241B32] dark:hover:text-white'
                              }`}
                            >
                              <SubIcon
                                className={`h-3.5 w-3.5 shrink-0 ${
                                  subActive ? 'text-[#9333EA] dark:text-[#C084FC]' : ''
                                }`}
                              />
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
    <div className="min-h-screen flex bg-[#F7F5FA] dark:bg-[#100C18] text-[#241B32] dark:text-[#F4EFFA]">
      {/* Desktop Soft Sidebar */}
      <aside
        className={`hidden lg:flex lg:flex-col lg:sticky lg:top-0 lg:h-screen shrink-0 bg-white dark:bg-[#181226] border-r border-[#E9E2F0] dark:border-[#2B223D] transition-all duration-200 ${
          sidebarCollapsed ? 'lg:w-[76px]' : 'lg:w-64'
        }`}
      >
        <div className="h-14 px-3.5 shrink-0 flex items-center justify-between border-b border-[#E9E2F0] dark:border-[#2B223D]">
          {isBillingRoute ? (
            <KhalifaLogo
              collapsed={sidebarCollapsed}
              businessName={branding.isp_name}
              subtitle={branding.billing_title}
              logoUrl={branding.isp_logo_data_url}
            />
          ) : (
            <div className="flex items-center gap-2.5 min-w-0">
              <div className="h-9 w-9 rounded-xl bg-gradient-to-br from-[#9333EA] to-[#EC4899] flex items-center justify-center shrink-0 shadow-[0_4px_12px_rgba(147,51,234,0.28)] overflow-hidden">
                {branding.isp_logo_data_url ? (
                  <img src={branding.isp_logo_data_url} alt={branding.isp_name} className="h-full w-full object-cover bg-white" />
                ) : (
                  <Activity className="h-5 w-5 text-white" />
                )}
              </div>
              {!sidebarCollapsed && (
                <div className="min-w-0 leading-tight">
                  <div className="font-display text-sm font-bold tracking-tight text-[#241B32] dark:text-white truncate">
                    NetWatch NOC
                  </div>
                  <div className="text-[11px] text-[#766B83] dark:text-[#A99BC2] truncate">
                    {branding.isp_name}
                  </div>
                </div>
              )}
            </div>
          )}
          <button
            type="button"
            onClick={toggleSidebar}
            className="p-1.5 rounded-xl text-[#766B83] hover:text-[#7E22CE] hover:bg-[#F3E8FF] dark:hover:bg-[#241B38] dark:hover:text-white cursor-pointer shrink-0 transition-colors"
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

        <div className="p-3 border-t border-[#E9E2F0] dark:border-[#2B223D] space-y-2 text-xs">
          <a
            href="/portal"
            target="_blank"
            rel="noreferrer"
            title="Buka Portal Pelanggan (/portal)"
            className={`flex items-center ${sidebarCollapsed ? 'justify-center' : 'justify-between'} px-3 py-2 rounded-xl bg-[#F3E8FF]/80 hover:bg-[#F3E8FF] dark:bg-[#9333EA]/15 dark:hover:bg-[#9333EA]/25 text-[#7E22CE] dark:text-[#D8B4FE] transition-colors font-medium`}
          >
            {sidebarCollapsed ? (
              <ExternalLink className="h-3.5 w-3.5 shrink-0" />
            ) : (
              <>
                <span className="truncate">Portal Pelanggan</span>
                <ExternalLink className="h-3.5 w-3.5 shrink-0" />
              </>
            )}
          </a>
          <a
            href="/cabang"
            target="_blank"
            rel="noreferrer"
            title="Buka Portal Cabang (/cabang)"
            className={`flex items-center ${sidebarCollapsed ? 'justify-center' : 'justify-between'} px-3 py-2 rounded-xl bg-[#F7F5FA] hover:bg-[#EFEAF6] dark:bg-[#241B38] dark:hover:bg-[#31254A] text-[#241B32] dark:text-[#F4EFFA] border border-[#E9E2F0] dark:border-[#34294B] transition-colors font-medium`}
          >
            {sidebarCollapsed ? (
              <Building2 className="h-3.5 w-3.5 shrink-0 text-[#9333EA]" />
            ) : (
              <>
                <span className="truncate">Portal Cabang</span>
                <ExternalLink className="h-3.5 w-3.5 shrink-0 text-[#9333EA]" />
              </>
            )}
          </a>
          <div
            className={`flex items-center ${sidebarCollapsed ? 'justify-center' : 'gap-2 px-1'}`}
            title={wsConnected ? 'Real-time WebSocket Terhubung' : 'Menghubungkan ulang WebSocket...'}
          >
            <span
              className={`h-2 w-2 rounded-full shrink-0 ${
                wsConnected ? 'bg-[#16A34A]' : 'bg-[#F59E0B]'
              }`}
            />
            {!sidebarCollapsed && (
              <span className="text-[#766B83] dark:text-[#B5A8C9] truncate">
                {wsConnected ? 'Sistem Terhubung' : 'Menghubungkan...'}
              </span>
            )}
          </div>
        </div>
      </aside>

      {/* Mobile / Tablet Slide-over Drawer */}
      {mobileMenuOpen && (
        <div className="fixed inset-0 z-50 lg:hidden flex">
          <div className="fixed inset-0 bg-[#181226]/55 backdrop-blur-[2px]" onClick={() => setMobileMenuOpen(false)} />
          <aside className="relative w-72 max-w-[85vw] bg-white dark:bg-[#181226] text-[#241B32] dark:text-[#F4EFFA] border-r border-[#E9E2F0] dark:border-[#2B223D] h-full flex flex-col justify-between z-10 shadow-2xl">
            <div className="h-14 px-4 flex items-center justify-between border-b border-[#E9E2F0] dark:border-[#2B223D]">
              <KhalifaLogo
                businessName={branding.isp_name}
                subtitle={branding.billing_title}
                logoUrl={branding.isp_logo_data_url}
              />
              <button
                type="button"
                onClick={() => setMobileMenuOpen(false)}
                className="p-1.5 rounded-xl text-[#766B83] hover:bg-[#F7F5FA] dark:hover:bg-[#241B38] cursor-pointer"
                aria-label="Tutup Menu"
              >
                <X className="h-5 w-5" />
              </button>
            </div>
            {renderSidebarNav(false)}
            <div className="p-4 border-t border-[#E9E2F0] dark:border-[#2B223D] flex items-center justify-between text-xs text-[#766B83]">
              <span className="truncate">{user.fullName || user.username}</span>
              <button
                type="button"
                onClick={handleLogout}
                className="inline-flex items-center gap-1 text-[#DC2626] font-medium cursor-pointer"
              >
                <LogOut className="h-3.5 w-3.5" /> Keluar
              </button>
            </div>
          </aside>
        </div>
      )}

      {/* Main Content */}
      <div className="flex-1 flex flex-col min-w-0">
        <header className="nw-topbar h-14 px-4 sm:px-6 border-b border-[#E9E2F0] dark:border-[#2B223D] bg-white/90 dark:bg-[#181226]/90 backdrop-blur-md flex items-center justify-between gap-3 shrink-0 sticky top-0 z-30">
          <div className="flex items-center gap-3 min-w-0">
            <button
              type="button"
              onClick={() => setMobileMenuOpen(true)}
              className="nw-topbar-btn lg:hidden p-1.5 rounded-xl hover:bg-[#F7F5FA] dark:hover:bg-[#241B38] text-[#241B32] dark:text-white cursor-pointer"
              aria-label="Buka Navigasi"
            >
              <Menu className="h-5 w-5" />
            </button>
            <div className="flex items-center gap-2 text-sm min-w-0 truncate">
              <span className="nw-topbar-muted text-[#766B83] dark:text-[#9D8FB5] whitespace-nowrap hidden sm:inline">
                {breadcrumb.group}
              </span>
              <span className="nw-topbar-muted text-[#E9E2F0] dark:text-[#34294B] hidden sm:inline">/</span>
              <span className="nw-topbar-title font-semibold text-[#241B32] dark:text-[#F4EFFA] truncate">
                {breadcrumb.label}
              </span>
            </div>
          </div>

          <div className="flex items-center gap-2 shrink-0">
            <div className="nw-topbar-switcher hidden md:inline-flex items-center rounded-xl border border-[#E9E2F0] dark:border-[#2B223D] bg-[#F7F5FA] dark:bg-[#120D1D] p-1 text-xs">
              <button
                type="button"
                onClick={() => selectRoute('dashboard')}
                className={`px-3 py-1 rounded-lg font-medium whitespace-nowrap transition-all cursor-pointer ${
                  !isBillingRoute
                    ? 'nw-topbar-pill-active bg-white dark:bg-[#9333EA] text-[#7E22CE] dark:text-white shadow-xs'
                    : 'nw-topbar-pill text-[#766B83] dark:text-[#B5A8C9] hover:text-[#241B32] dark:hover:text-white'
                }`}
              >
                NetWatch NOC
              </button>
              <button
                type="button"
                onClick={() => selectRoute('billing-dashboard-utama')}
                className={`px-3 py-1 rounded-lg font-medium whitespace-nowrap transition-all cursor-pointer ${
                  isBillingRoute
                    ? 'nw-topbar-pill-active bg-white dark:bg-[#9333EA] text-[#7E22CE] dark:text-white shadow-xs'
                    : 'nw-topbar-pill text-[#766B83] dark:text-[#B5A8C9] hover:text-[#241B32] dark:hover:text-white'
                }`}
              >
                {branding.billing_title}
              </button>
            </div>

            <PWAInstallButton compact />

            <button
              type="button"
              onClick={() => selectRoute('alerts')}
              className="nw-topbar-btn relative p-2 rounded-xl border border-[#E9E2F0] dark:border-[#2B223D] bg-white dark:bg-[#181226] hover:bg-[#F7F5FA] dark:hover:bg-[#241B38] text-[#766B83] dark:text-[#B5A8C9] cursor-pointer transition-colors"
              title="Notifikasi & Alert Jaringan"
            >
              <Bell className="h-4 w-4" />
              {activeAlerts.length > 0 && (
                <span className="absolute -top-1 -right-1 min-w-[18px] h-[18px] px-1 rounded-full bg-[#EC4899] text-white text-[10px] font-mono font-bold flex items-center justify-center shadow-xs">
                  {activeAlerts.length > 99 ? '99+' : activeAlerts.length}
                </span>
              )}
            </button>

            <Dropdown
              trigger={
                <span
                  className="nw-topbar-btn inline-flex items-center gap-1.5 px-2.5 py-2 rounded-xl border border-[#E9E2F0] dark:border-[#2B223D] bg-white dark:bg-[#181226] hover:bg-[#F7F5FA] dark:hover:bg-[#241B38] text-xs font-medium text-[#766B83] dark:text-[#B5A8C9] cursor-pointer transition-colors"
                  title={`Tema Tampilan: ${getThemeMeta(themePreset).name}`}
                >
                  {theme === 'dark' ? (
                    <Moon className="h-4 w-4 text-amber-400 shrink-0" />
                  ) : (
                    <Sun className="h-4 w-4 shrink-0" />
                  )}
                  <span className="hidden xl:inline max-w-[100px] truncate">
                    {getThemeMeta(themePreset).name}
                  </span>
                </span>
              }
            >
              {(close) => (
                <div className="p-1.5 w-64 text-xs space-y-1">
                  <div className="px-2.5 py-1.5 border-b border-[#E9E2F0] dark:border-[#2B223D] flex items-center justify-between">
                    <span className="font-semibold text-[#241B32] dark:text-white flex items-center gap-1.5">
                      <Palette className="h-3.5 w-3.5 text-[#9333EA]" />
                      Pilih Tema Tampilan
                    </span>
                    <span className="text-[10px] text-[#766B83] dark:text-[#9D8FB5]">
                      {hasCustomTheme ? 'Kustom' : 'Default'}
                    </span>
                  </div>
                  <div className="space-y-0.5 py-0.5">
                    {THEME_CATALOG.map((preset) => {
                      const active = themePreset === preset.id;
                      const isServerDefault = branding.default_theme === preset.id;
                      return (
                        <button
                          key={preset.id}
                          type="button"
                          onClick={() => {
                            setThemePreset(preset.id as ThemePresetId, true);
                            close();
                          }}
                          className={`w-full flex items-center justify-between gap-2 px-2.5 py-2 rounded-xl text-left transition-colors cursor-pointer ${
                            active
                              ? 'bg-[#F3E8FF] dark:bg-[#9333EA]/20 text-[#7E22CE] dark:text-white font-semibold'
                              : 'hover:bg-[#F7F5FA] dark:hover:bg-[#241B38] text-[#241B32] dark:text-[#F4EFFA]'
                          }`}
                        >
                          <span className="flex items-center gap-2.5 min-w-0">
                            <span
                              className="h-5 w-5 rounded-md border border-black/10 dark:border-white/15 shrink-0 flex items-center justify-center"
                              style={{ backgroundColor: preset.swatches.canvas }}
                            >
                              <span
                                className="h-2.5 w-2.5 rounded-full"
                                style={{ backgroundColor: preset.swatches.primary }}
                              />
                            </span>
                            <span className="min-w-0">
                              <span className="block truncate">{preset.name}</span>
                              <span className="block text-[10px] font-normal text-[#766B83] dark:text-[#9D8FB5]">
                                {preset.mode === 'dark' ? 'Gelap' : 'Terang'}
                                {isServerDefault ? ' · Default Sistem' : ''}
                              </span>
                            </span>
                          </span>
                          {active && <Check className="h-3.5 w-3.5 shrink-0 text-[#9333EA]" />}
                        </button>
                      );
                    })}
                  </div>
                  <div className="pt-1 border-t border-[#E9E2F0] dark:border-[#2B223D] space-y-0.5">
                    {hasCustomTheme && (
                      <button
                        type="button"
                        onClick={() => {
                          resetToDefaultTheme(branding.default_theme);
                          close();
                        }}
                        className="w-full flex items-center gap-2 px-2.5 py-1.5 rounded-xl hover:bg-[#F7F5FA] dark:hover:bg-[#241B38] text-[#766B83] dark:text-[#B5A8C9] text-left cursor-pointer"
                      >
                        <RotateCcw className="h-3.5 w-3.5 shrink-0" />
                        <span className="truncate">
                          Ikuti Default ({getThemeMeta(branding.default_theme).name})
                        </span>
                      </button>
                    )}
                    <button
                      type="button"
                      onClick={() => {
                        close();
                        selectRoute('billing-set-system');
                      }}
                      className="w-full flex items-center gap-2 px-2.5 py-1.5 rounded-xl hover:bg-[#F7F5FA] dark:hover:bg-[#241B38] text-[#7E22CE] dark:text-[#D8B4FE] text-left font-medium cursor-pointer"
                    >
                      <Sliders className="h-3.5 w-3.5 shrink-0" />
                      <span>Atur Tema Default di Pengaturan</span>
                    </button>
                  </div>
                </div>
              )}
            </Dropdown>

            <Dropdown
              trigger={
                <span className="inline-flex items-center gap-2 px-2.5 py-1.5 rounded-xl border border-[#E9E2F0] dark:border-[#2B223D] bg-white dark:bg-[#181226] hover:bg-[#F7F5FA] dark:hover:bg-[#241B38] text-xs font-medium text-[#241B32] dark:text-[#F4EFFA]">
                  <span className="h-5 w-5 rounded-lg bg-gradient-to-br from-[#9333EA] to-[#EC4899] text-white flex items-center justify-center text-[10px] font-bold shrink-0">
                    {(user.fullName || user.username || 'A').slice(0, 1).toUpperCase()}
                  </span>
                  <span className="hidden sm:inline max-w-[110px] truncate">
                    {user.fullName || user.username}
                  </span>
                </span>
              }
            >
              {(close) => (
                <div className="p-1 text-xs space-y-1">
                  <div className="px-2.5 py-2 border-b border-[#E9E2F0] dark:border-[#2B223D]">
                    <div className="font-semibold text-[#241B32] dark:text-white truncate">
                      {user.fullName || user.username}
                    </div>
                    <div className="text-[11px] text-[#766B83] dark:text-[#9D8FB5] truncate">
                      {user.username} · {user.roles[0] || 'admin'}
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={() => {
                      close();
                      selectRoute('billing-set-branding');
                    }}
                    className="w-full flex items-center gap-2 px-2.5 py-2 rounded-xl hover:bg-[#F7F5FA] dark:hover:bg-[#241B38] text-left cursor-pointer"
                  >
                    <UserCircle2 className="h-3.5 w-3.5 text-[#9333EA]" />
                    <span>Profil Bisnis &amp; Pengaturan</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      close();
                      void handleLogout();
                    }}
                    className="w-full flex items-center gap-2 px-2.5 py-2 rounded-xl hover:bg-rose-50 dark:hover:bg-rose-950/30 text-[#DC2626] dark:text-rose-400 text-left font-medium cursor-pointer"
                  >
                    <LogOut className="h-3.5 w-3.5" />
                    <span>Keluar</span>
                  </button>
                </div>
              )}
            </Dropdown>
          </div>
        </header>

        <main className="flex-1 p-4 sm:p-6 pb-24 lg:pb-6 max-w-[1600px] w-full mx-auto">
          <ErrorBoundary resetKey={`${activeNav}:${selectedDeviceId ?? ''}:${selectedCustomerId ?? ''}:${selectedInvoiceId ?? ''}`}>
            {/* Khalifa Billing Pages */}
            {activeNav === 'billing-dashboard-utama' && <BillingDashboardsView mode="utama" />}
            {activeNav === 'billing-dashboard-billing' && <BillingDashboardsView mode="billing" />}
            {activeNav === 'billing-customers' && <CustomersPackagesView mode="customers" />}
            {activeNav === 'billing-customer-add' && <CustomersPackagesView mode="add-customer" />}
            {activeNav === 'billing-branches' && <BranchesAdminView />}
            {activeNav === 'billing-packages' && <CustomersPackagesView mode="packages" />}
            {activeNav === 'billing-fiber-odc' && <FiberInfraView />}
            {activeNav === 'billing-fiber-map' && <FiberMapView />}
            {activeNav === 'billing-genieacs' && <GenieAcsView />}
            {activeNav === 'billing-olt' && <OltMonitorView />}
            {activeNav === 'billing-ont-gateway' && <OntGatewayView />}
            {activeNav === 'billing-issue-reports' && <IssueReportsView />}
            {activeNav === 'billing-invoices' && <InvoicesView />}
            {activeNav === 'billing-payments' && <PaymentsFinanceView mode="payments" />}
            {activeNav === 'billing-finance' && <PaymentsFinanceView mode="finance" />}
            {activeNav === 'billing-wa-bulk' && <WhatsappBulkView />}
            {activeNav === 'billing-set-branding' && <BillingSettingsSuiteView section="branding" />}
            {activeNav === 'billing-set-portal' && <BillingSettingsSuiteView section="portal" />}
            {activeNav === 'billing-set-whatsapp' && <BillingSettingsSuiteView section="whatsapp" />}
            {activeNav === 'billing-set-mikrotik' && <BillingSettingsSuiteView section="mikrotik" />}
            {activeNav === 'billing-set-radius' && <BillingSettingsSuiteView section="radius" />}
            {activeNav === 'billing-set-isolir' && <BillingSettingsSuiteView section="isolir" />}
            {activeNav === 'billing-set-system' && <BillingSettingsSuiteView section="system" />}
            {activeNav === 'billing-set-backup' && <BillingSettingsSuiteView section="backup" />}
            {activeNav === 'billing-set-update' && <BillingSettingsSuiteView section="update" />}
            {activeNav === 'billing-hapus-data' && <BillingSettingsSuiteView section="hapus-data" />}
            {activeNav === 'billing-setting-bill' && <BillingSettingsSuiteView section="setting-bill" />}
            {activeNav === 'billing-hotspot-dashboard' && <HotspotDashboardView />}
            {activeNav === 'billing-hotspot-users' && <HotspotUsersView />}
            {activeNav === 'billing-hotspot-active' && <HotspotActiveView />}
            {activeNav === 'billing-hotspot-profiles' && <HotspotProfilesView />}
            {activeNav === 'billing-hotspot-generator' && <HotspotVoucherGeneratorView />}
            {activeNav === 'billing-hotspot-vouchers' && <HotspotVouchersView />}
            {activeNav === 'billing-hotspot-designer' && <HotspotDesignerView />}
            {activeNav === 'billing-hotspot-sales' && <HotspotSalesView />}
            {activeNav === 'billing-hotspot-reports' && <HotspotReportsView />}
            {activeNav === 'billing-hotspot-settings' && <HotspotSettingsView />}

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
          </ErrorBoundary>
        </main>

        <footer className="hidden lg:flex px-6 py-3 border-t border-[#E9E2F0] dark:border-[#2B223D] bg-white/75 dark:bg-[#181226]/75 text-xs text-[#766B83] dark:text-[#9D8FB5] flex-wrap items-center justify-between gap-2">
          <span>{branding.footer_text || `${branding.isp_name} · ${branding.billing_title}`}</span>
          <span className="flex flex-wrap items-center gap-3 text-[11px]">
            {branding.isp_phone && <span>WA: {branding.isp_phone}</span>}
            {branding.isp_email && <span>{branding.isp_email}</span>}
            {branding.isp_address && <span className="hidden md:inline truncate max-w-xs">{branding.isp_address}</span>}
          </span>
        </footer>
      </div>

      {/* Mobile Bottom Navigation Bar */}
      <nav
        aria-label="Navigasi Mobile"
        className="lg:hidden fixed bottom-0 inset-x-0 z-40 h-16 bg-white/95 dark:bg-[#181226]/95 backdrop-blur-md border-t border-[#E9E2F0] dark:border-[#2B223D] grid grid-cols-5 px-1"
      >
        {[
          { id: 'dashboard' as NavSection, label: 'Overview', icon: Activity },
          { id: 'billing-dashboard-utama' as NavSection, label: 'Billing', icon: LayoutDashboard },
          { id: 'billing-customers' as NavSection, label: 'Pelanggan', icon: Users },
          { id: 'billing-finance' as NavSection, label: 'Keuangan', icon: Wallet },
        ].map((item) => {
          const Icon = item.icon;
          const active = activeNav === item.id;
          return (
            <button
              key={item.id}
              type="button"
              onClick={() => selectRoute(item.id)}
              className={`flex flex-col items-center justify-center gap-1 text-[10px] font-medium cursor-pointer transition-colors ${
                active
                  ? 'text-[#9333EA] dark:text-[#D8B4FE]'
                  : 'text-[#766B83] dark:text-[#9D8FB5]'
              }`}
            >
              <div
                className={`px-3 py-1 rounded-full ${
                  active ? 'bg-[#F3E8FF] dark:bg-[#9333EA]/20' : ''
                }`}
              >
                <Icon className="h-4 w-4" />
              </div>
              <span className="truncate max-w-[64px]">{item.label}</span>
            </button>
          );
        })}
        <button
          type="button"
          onClick={() => setMobileMenuOpen(true)}
          className={`flex flex-col items-center justify-center gap-1 text-[10px] font-medium cursor-pointer transition-colors ${
            mobileMenuOpen ? 'text-[#9333EA]' : 'text-[#766B83] dark:text-[#9D8FB5]'
          }`}
        >
          <div className="px-3 py-1 rounded-full">
            <MoreHorizontal className="h-4 w-4" />
          </div>
          <span>Lainnya</span>
        </button>
      </nav>
    </div>
  );
}

export default function App() {
  const pathname = typeof window !== 'undefined' ? window.location.pathname : '';
  const isPortalPath = pathname === '/portal' || pathname.startsWith('/portal/');
  const isBranchPath = pathname === '/cabang' || pathname.startsWith('/cabang/');

  if (isPortalPath) {
    return (
      <ToastProvider>
        <OfflineIndicator />
        <ErrorBoundary title="Terjadi Kesalahan di Portal Pelanggan">
          <CustomerPortalView />
        </ErrorBoundary>
      </ToastProvider>
    );
  }

  if (isBranchPath) {
    return (
      <ToastProvider>
        <OfflineIndicator />
        <ErrorBoundary title="Terjadi Kesalahan di Portal Cabang">
          <BranchPortalView />
        </ErrorBoundary>
      </ToastProvider>
    );
  }

  return (
    <QueryClientProvider client={queryClient}>
      <ToastProvider>
        <OfflineIndicator />
        <ErrorBoundary title="Terjadi Kesalahan Aplikasi">
          <NetWatchWorkspace />
        </ErrorBoundary>
      </ToastProvider>
    </QueryClientProvider>
  );
}
