import { create } from 'zustand';
import { getThemeMode, isValidThemePreset, type ThemePresetId } from '../lib/themes';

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
  | 'billing-branches'
  | 'billing-packages'
  | 'billing-fiber-odc'
  | 'billing-fiber-map'
  | 'billing-genieacs'
  | 'billing-olt'
  | 'billing-ont-gateway'
  | 'billing-issue-reports'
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
  | 'billing-set-portal'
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

function applyThemeToDom(preset: ThemePresetId): 'light' | 'dark' {
  const mode = getThemeMode(preset);
  if (typeof document !== 'undefined') {
    document.documentElement.classList.toggle('dark', mode === 'dark');
    document.documentElement.setAttribute('data-theme', preset);
  }
  return mode;
}

function loadInitialThemeState(): {
  theme: 'light' | 'dark';
  themePreset: ThemePresetId;
  hasCustomTheme: boolean;
} {
  if (typeof window === 'undefined') {
    return { theme: 'light', themePreset: 'light', hasCustomTheme: false };
  }
  try {
    const saved = window.localStorage.getItem(THEME_STORAGE_KEY);
    if (isValidThemePreset(saved)) {
      const mode = applyThemeToDom(saved);
      return { theme: mode, themePreset: saved, hasCustomTheme: true };
    }
    const mode = applyThemeToDom('light');
    return { theme: mode, themePreset: 'light', hasCustomTheme: false };
  } catch {
    return { theme: 'light', themePreset: 'light', hasCustomTheme: false };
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
  themePreset: ThemePresetId;
  hasCustomTheme: boolean;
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
  setThemePreset: (preset: ThemePresetId, persist?: boolean) => void;
  resetToDefaultTheme: (defaultPreset: ThemePresetId) => void;
  syncServerDefaultTheme: (defaultPreset: ThemePresetId) => void;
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

const initialThemeState = loadInitialThemeState();

export const useAppStore = create<AppState>((set) => ({
  // Session token kept strictly in JS memory (never localStorage/sessionStorage)
  token: null,
  user: null,
  theme: initialThemeState.theme,
  themePreset: initialThemeState.themePreset,
  hasCustomTheme: initialThemeState.hasCustomTheme,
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
      const nextPreset: ThemePresetId =
        state.theme === 'dark'
          ? state.themePreset === 'nordic-night'
            ? 'ocean-calm'
            : 'light'
          : state.themePreset === 'sage-breeze' || state.themePreset === 'ocean-calm'
            ? 'nordic-night'
            : 'dark';
      const nextMode = applyThemeToDom(nextPreset);
      if (typeof window !== 'undefined') {
        try {
          window.localStorage.setItem(THEME_STORAGE_KEY, nextPreset);
        } catch {
          // ignore
        }
      }
      return { theme: nextMode, themePreset: nextPreset, hasCustomTheme: true };
    }),
  setThemePreset: (preset, persist = true) =>
    set(() => {
      const validPreset: ThemePresetId = isValidThemePreset(preset) ? preset : 'light';
      const nextMode = applyThemeToDom(validPreset);
      if (persist && typeof window !== 'undefined') {
        try {
          window.localStorage.setItem(THEME_STORAGE_KEY, validPreset);
        } catch {
          // ignore
        }
      }
      return { theme: nextMode, themePreset: validPreset, hasCustomTheme: persist };
    }),
  resetToDefaultTheme: (defaultPreset) =>
    set(() => {
      const validPreset: ThemePresetId = isValidThemePreset(defaultPreset) ? defaultPreset : 'light';
      const nextMode = applyThemeToDom(validPreset);
      if (typeof window !== 'undefined') {
        try {
          window.localStorage.removeItem(THEME_STORAGE_KEY);
        } catch {
          // ignore
        }
      }
      return { theme: nextMode, themePreset: validPreset, hasCustomTheme: false };
    }),
  syncServerDefaultTheme: (defaultPreset) =>
    set((state) => {
      if (state.hasCustomTheme) return state;
      const validPreset: ThemePresetId = isValidThemePreset(defaultPreset) ? defaultPreset : 'light';
      if (state.themePreset === validPreset && state.theme === getThemeMode(validPreset)) {
        return state;
      }
      const nextMode = applyThemeToDom(validPreset);
      return { theme: nextMode, themePreset: validPreset };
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
