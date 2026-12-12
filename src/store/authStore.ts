import { create } from 'zustand';

export interface AuthUser {
  id: number;
  username: string;
  email: string;
  fullName: string;
  roles: string[];
  permissions: string[];
}

export type TimeRange = '15m' | '1h' | '6h' | '24h' | '7d' | '30d';
export type NavSection =
  | 'billing-dashboard-utama'
  | 'billing-dashboard-billing'
  | 'billing-customers'
  | 'billing-customer-add'
  | 'billing-packages'
  | 'billing-fiber-odc'
  | 'billing-fiber-map'
  | 'billing-genieacs'
  | 'billing-invoices'
  | 'billing-payments'
  | 'billing-finance'
  | 'billing-wa-bulk'
  | 'billing-set-whatsapp'
  | 'billing-set-mikrotik'
  | 'billing-set-radius'
  | 'billing-set-isolir'
  | 'billing-set-system'
  | 'billing-set-branding'
  | 'billing-set-backup'
  | 'billing-set-update'
  | 'billing-hapus-data'
  | 'billing-setting-bill'
  | 'billing-hotspot-dashboard'
  | 'billing-hotspot-users'
  | 'billing-hotspot-active'
  | 'billing-hotspot-profiles'
  | 'billing-hotspot-generator'
  | 'billing-hotspot-vouchers'
  | 'billing-hotspot-designer'
  | 'billing-hotspot-sales'
  | 'billing-hotspot-reports'
  | 'billing-hotspot-settings'
  | 'dashboard'
  | 'devices'
  | 'latency'
  | 'pppoe'
  | 'topology'
  | 'alerts'
  | 'admin';

export type DashboardWidgetKey =
  | 'externalLatency'
  | 'deviceSummary'
  | 'networkPerformance'
  | 'serverPerformance'
  | 'alertSummary'
  | 'pppoeSummary'
  | 'bandwidthTraffic'
  | 'uploadDownload'
  | 'networkLatencyChart'
  | 'packetLoss'
  | 'cpuUtilization'
  | 'ramUtilization'
  | 'deviceAvailability'
  | 'networkHealthOverview';

export type DashboardWidgetVisibility = Record<DashboardWidgetKey, boolean>;

export const DEFAULT_DASHBOARD_WIDGETS: DashboardWidgetVisibility = {
  externalLatency: true,
  deviceSummary: true,
  networkPerformance: true,
  serverPerformance: true,
  alertSummary: true,
  pppoeSummary: true,
  bandwidthTraffic: true,
  uploadDownload: true,
  networkLatencyChart: true,
  packetLoss: true,
  cpuUtilization: true,
  ramUtilization: true,
  deviceAvailability: true,
  networkHealthOverview: true,
};

const DASHBOARD_WIDGETS_STORAGE_KEY = 'netwatch_dashboard_widgets';
const THEME_STORAGE_KEY = 'netwatch_theme_mode';

function loadInitialTheme(): 'light' | 'dark' {
  if (typeof window === 'undefined') return 'light';
  try {
    const saved = window.localStorage.getItem(THEME_STORAGE_KEY);
    const mode = saved === 'dark' ? 'dark' : 'light';
    document.documentElement.classList.toggle('dark', mode === 'dark');
    return mode;
  } catch {
    return 'light';
  }
}

function loadDashboardWidgets(): DashboardWidgetVisibility {
  if (typeof window === 'undefined') return { ...DEFAULT_DASHBOARD_WIDGETS };
  try {
    const raw = window.localStorage.getItem(DASHBOARD_WIDGETS_STORAGE_KEY);
    if (!raw) return { ...DEFAULT_DASHBOARD_WIDGETS };
    const parsed = JSON.parse(raw) as Partial<DashboardWidgetVisibility>;
    const merged = { ...DEFAULT_DASHBOARD_WIDGETS };
    (Object.keys(DEFAULT_DASHBOARD_WIDGETS) as DashboardWidgetKey[]).forEach((key) => {
      if (typeof parsed[key] === 'boolean') {
        merged[key] = parsed[key];
      }
    });
    return merged;
  } catch {
    return { ...DEFAULT_DASHBOARD_WIDGETS };
  }
}

function saveDashboardWidgets(widgets: DashboardWidgetVisibility): void {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.setItem(DASHBOARD_WIDGETS_STORAGE_KEY, JSON.stringify(widgets));
  } catch {
    // ignore storage failures
  }
}

interface AppState {
  token: string | null;
  user: AuthUser | null;
  theme: 'dark' | 'light';
  timeRange: TimeRange;
  activeNav: NavSection;
  sidebarCollapsed: boolean;
  selectedDeviceId: number | null;
  selectedCustomerId: number | null;
  selectedInvoiceId: number | null;
  mapFocusCustomerId: number | null;
  wsConnected: boolean;
  dashboardWidgets: DashboardWidgetVisibility;
  setAuth: (token: string, user: AuthUser) => void;
  clearAuth: () => void;
  toggleTheme: () => void;
  toggleSidebar: () => void;
  setTimeRange: (range: TimeRange) => void;
  setActiveNav: (nav: NavSection) => void;
  openDeviceDetail: (id: number) => void;
  closeDeviceDetail: () => void;
  openCustomerDetail: (id: number) => void;
  closeCustomerDetail: () => void;
  openInvoiceDetail: (id: number) => void;
  closeInvoiceDetail: () => void;
  openCustomerOnMap: (customerId: number) => void;
  clearMapFocus: () => void;
  setWsConnected: (connected: boolean) => void;
  toggleDashboardWidget: (key: DashboardWidgetKey) => void;
  setAllDashboardWidgets: (visible: boolean) => void;
  resetDashboardWidgets: () => void;
}

export const useAppStore = create<AppState>((set) => ({
  // Session token kept strictly in JS memory (never localStorage/sessionStorage)
  token: null,
  user: null,
  theme: loadInitialTheme(),
  timeRange: '1h',
  activeNav: 'dashboard',
  sidebarCollapsed: false,
  selectedDeviceId: null,
  selectedCustomerId: null,
  selectedInvoiceId: null,
  mapFocusCustomerId: null,
  wsConnected: false,
  dashboardWidgets: loadDashboardWidgets(),
  setAuth: (token, user) => set({ token, user }),
  clearAuth: () =>
    set({
      token: null,
      user: null,
      wsConnected: false,
      selectedDeviceId: null,
      selectedCustomerId: null,
      selectedInvoiceId: null,
      mapFocusCustomerId: null,
    }),
  toggleTheme: () =>
    set((state) => {
      const next = state.theme === 'dark' ? 'light' : 'dark';
      if (typeof document !== 'undefined') {
        document.documentElement.classList.toggle('dark', next === 'dark');
      }
      if (typeof window !== 'undefined') {
        try {
          window.localStorage.setItem(THEME_STORAGE_KEY, next);
        } catch {
          // ignore
        }
      }
      return { theme: next };
    }),
  toggleSidebar: () => set((state) => ({ sidebarCollapsed: !state.sidebarCollapsed })),
  setTimeRange: (timeRange) => set({ timeRange }),
  setActiveNav: (activeNav) =>
    set({
      activeNav,
      selectedDeviceId: null,
      selectedCustomerId: null,
      selectedInvoiceId: null,
      mapFocusCustomerId: null,
    }),
  openDeviceDetail: (selectedDeviceId) => set({ activeNav: 'devices', selectedDeviceId }),
  closeDeviceDetail: () => set({ selectedDeviceId: null }),
  openCustomerDetail: (selectedCustomerId) => set({ activeNav: 'billing-customers', selectedCustomerId }),
  closeCustomerDetail: () => set({ selectedCustomerId: null }),
  openInvoiceDetail: (selectedInvoiceId) => set({ activeNav: 'billing-invoices', selectedInvoiceId }),
  closeInvoiceDetail: () => set({ selectedInvoiceId: null }),
  openCustomerOnMap: (mapFocusCustomerId) =>
    set({
      activeNav: 'billing-fiber-map',
      selectedDeviceId: null,
      selectedCustomerId: null,
      selectedInvoiceId: null,
      mapFocusCustomerId,
    }),
  clearMapFocus: () => set({ mapFocusCustomerId: null }),
  setWsConnected: (wsConnected) => set({ wsConnected }),
  toggleDashboardWidget: (key) =>
    set((state) => {
      const next = { ...state.dashboardWidgets, [key]: !state.dashboardWidgets[key] };
      saveDashboardWidgets(next);
      return { dashboardWidgets: next };
    }),
  setAllDashboardWidgets: (visible) =>
    set(() => {
      const next = { ...DEFAULT_DASHBOARD_WIDGETS };
      (Object.keys(next) as DashboardWidgetKey[]).forEach((k) => {
        next[k] = visible;
      });
      saveDashboardWidgets(next);
      return { dashboardWidgets: next };
    }),
  resetDashboardWidgets: () =>
    set(() => {
      const next = { ...DEFAULT_DASHBOARD_WIDGETS };
      saveDashboardWidgets(next);
      return { dashboardWidgets: next };
    }),
}));
