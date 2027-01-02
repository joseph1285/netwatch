import React, { useEffect, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  AlertTriangle,
  Check,
  CheckCircle2,
  Database,
  Download,
  Palette,
  Play,
  Plus,
  QrCode,
  Radio,
  RefreshCw,
  RotateCcw,
  Router,
  Save,
  Trash2,
  Upload,
} from 'lucide-react';
import { apiFetch } from '../../lib/api';
import { formatRupiah, getLocalPeriod } from '../../lib/billingFormat';
import { THEME_CATALOG, getThemeMeta, isValidThemePreset, type ThemePresetId } from '../../lib/themes';
import { useAppStore } from '../../store/authStore';
import { Button, Input, Panel, Select, useToast } from '../ui';
import { BillingStatusBadge } from './BillingStatus';
import { PortalEditorSettingsPanel } from './PortalEditorSettingsPanel';
import { WaAutoReplyCard } from './WaAutoReplyCard';
import { WaStatusBotCard } from './WaStatusBotCard';
import { IsolirQueuePanel } from './IsolirQueuePanel';
import { TelegramBackupScheduleCard } from './TelegramBackupScheduleCard';

export type SettingsSection =
  | 'whatsapp'
  | 'mikrotik'
  | 'radius'
  | 'isolir'
  | 'system'
  | 'branding'
  | 'portal'
  | 'backup'
  | 'update'
  | 'setting-bill'
  | 'hapus-data';

interface BillingSettings {
  auto_generate_enabled: number | boolean;
  generate_day: number;
  due_day: number;
  billing_mode: 'start_of_month' | 'installation_date';
  grace_period_days: number;
  auto_isolir_enabled: number | boolean;
  isolir_hour: string;
  auto_unisolir_enabled: number | boolean;
  unisolir_schedule: string;
  holidays_json: string;
  prorata_enabled: number | boolean;
  installation_fee_default: number;
  late_fee_enabled: number | boolean;
  late_fee_amount: number;
  tax_percent: number;
  rounding_unit: number;
  notify_before_isolir_days: number;
  isp_name: string;
  isp_address: string;
  isp_phone: string;
  isp_email: string;
  isp_logo_data_url: string;
  billing_title: string;
  footer_text: string;
}

interface RouterRow {
  id: number;
  name: string;
  host: string;
  api_port: number;
  use_tls: number | boolean;
  normal_pppoe_profile: string;
  isolir_pppoe_profile: string;
  isolir_hotspot_profile: string;
  isolir_address_list: string;
  bypass_address_list?: string;
  isolir_method: string;
  static_isolir_method?: string;
  isolir_billing_hosts?: string;
  is_default: number | boolean;
  status: string;
  identity: string;
  ros_version: string;
  last_error: string;
  username: string;
  has_password: number;
}

export function BillingSettingsSuiteView({ section }: { section: SettingsSection }) {
  const queryClient = useQueryClient();
  const user = useAppStore((s) => s.user);
  const setActiveNav = useAppStore((s) => s.setActiveNav);
  const isSuperAdmin = Boolean(user?.roles.includes('super_admin'));
  const { toast } = useToast();

  const [notice, setNotice] = useState('');
  const [errorMsg, setErrorMsg] = useState('');

  // --- BILLING SETTINGS STATE ---
  const { data: settingsData } = useQuery({
    queryKey: ['billing-settings'],
    queryFn: () => apiFetch<BillingSettings>('/api/billing/settings'),
    enabled: section !== 'branding',
  });
  const [billForm, setBillForm] = useState<BillingSettings | null>(null);
  useEffect(() => {
    if (settingsData && !billForm) {
      setBillForm(settingsData);
    }
  }, [settingsData, billForm]);

  const saveBillSettingsMutation = useMutation({
    mutationFn: (payload: BillingSettings) =>
      apiFetch<BillingSettings>('/api/billing/settings', {
        method: 'PUT',
        body: JSON.stringify(payload),
      }),
    onSuccess: (updated) => {
      setBillForm(updated);
      setNotice('Pengaturan berhasil disimpan.');
      void queryClient.invalidateQueries({ queryKey: ['billing-settings'] });
      void queryClient.invalidateQueries({ queryKey: ['billing-branding'] });
      void queryClient.invalidateQueries({ queryKey: ['auth-branding'] });
    },
    onError: (err) => setErrorMsg(err instanceof Error ? err.message : 'Gagal menyimpan pengaturan'),
  });

  // --- BRANDING STATE ---
  const { data: brandingData } = useQuery({
    queryKey: ['billing-branding'],
    queryFn: () =>
      apiFetch<{
        billing_title: string;
        isp_name: string;
        isp_address: string;
        isp_phone: string;
        isp_email: string;
        isp_logo_data_url: string;
        footer_text: string;
        default_theme?: string;
      }>('/api/billing/branding'),
  });
  const [brandingForm, setBrandingForm] = useState({
    billing_title: 'Khalifa Billing',
    isp_name: 'Khalifa Network',
    isp_address: '',
    isp_phone: '',
    isp_email: '',
    isp_logo_data_url: '',
    footer_text: '',
  });
  useEffect(() => {
    if (brandingData) {
      setBrandingForm({
        billing_title: brandingData.billing_title || 'Khalifa Billing',
        isp_name: brandingData.isp_name || 'Khalifa Network',
        isp_address: brandingData.isp_address || '',
        isp_phone: brandingData.isp_phone || '',
        isp_email: brandingData.isp_email || '',
        isp_logo_data_url: brandingData.isp_logo_data_url || '',
        footer_text: brandingData.footer_text || '',
      });
    }
  }, [brandingData]);

  const saveBrandingMutation = useMutation({
    mutationFn: () =>
      apiFetch('/api/billing/branding', {
        method: 'PUT',
        body: JSON.stringify(brandingForm),
      }),
    onSuccess: () => {
      setErrorMsg('');
      setNotice('Profil bisnis, nama billing, logo, dan footer berhasil disimpan.');
      void queryClient.invalidateQueries({ queryKey: ['billing-branding'] });
      void queryClient.invalidateQueries({ queryKey: ['auth-branding'] });
      void queryClient.invalidateQueries({ queryKey: ['billing-settings'] });
    },
    onError: (err) => setErrorMsg(err instanceof Error ? err.message : 'Gagal menyimpan profil bisnis'),
  });

  // Manual run billing from Setting Bill
  const [isolirTab, setIsolirTab] = useState<'settings' | 'queue'>('settings');
  const [runPeriod, setRunPeriod] = useState(() => getLocalPeriod());
  const [runSendWa, setRunSendWa] = useState(true);
  const [runWithIsolir, setRunWithIsolir] = useState(false);
  const [runResult, setRunResult] = useState<{
    invoiceResult: { createdCount: number; skippedDuplicate: number; skippedFreeOrInactive: number; skippedCurrentMonthInstall?: number; skippedUnpaidPrevious?: number; totalBilled: number };
    isolirResult: { checked: number; isolatedCount: number; details: string[] } | null;
  } | null>(null);

  const runBillingNowMutation = useMutation({
    mutationFn: () =>
      apiFetch<NonNullable<typeof runResult>>('/api/billing/run-billing-now', {
        method: 'POST',
        body: JSON.stringify({ period: runPeriod, sendWhatsapp: runSendWa, runIsolir: runWithIsolir }),
      }),
    onSuccess: (res) => {
      setRunResult(res);
      void queryClient.invalidateQueries({ queryKey: ['billing-dashboard'] });
      void queryClient.invalidateQueries({ queryKey: ['billing-invoices'] });
    },
  });

  // --- WHATSAPP SETTINGS ---
  const { data: waData, refetch: refetchWa } = useQuery({
    queryKey: ['billing-wa-session'],
    queryFn: () =>
      apiFetch<{
        session: {
          id: number;
          session_name: string;
          provider: 'baileys' | 'cloud_api';
          status: string;
          phone_number: string;
          display_name: string;
          qr_data_url: string;
          auto_reconnect: boolean;
          last_error: string;
          baileys_installed: boolean;
          has_saved_creds?: boolean;
        };
        config: {
          wa_cloud_phone_id: string;
          wa_baileys_bridge_url: string;
          has_cloud_token: boolean;
          wa_cloud_payment_template_name?: string;
          wa_cloud_template_language?: string;
        };
      }>('/api/billing/whatsapp/session'),
    enabled: section === 'whatsapp',
    refetchInterval: section === 'whatsapp' ? 3500 : false,
  });

  const { data: waTemplates = [] } = useQuery({
    queryKey: ['billing-wa-templates'],
    queryFn: () =>
      apiFetch<
        Array<{
          id: number;
          template_key: string;
          title: string;
          content: string;
          is_enabled?: boolean;
        }>
      >('/api/billing/whatsapp/templates'),
    enabled: section === 'whatsapp',
  });

  const [waForm, setWaForm] = useState({
    provider: 'baileys' as 'baileys' | 'cloud_api',
    display_name: 'Khalifa Network Official',
    phone_number: '',
    auto_reconnect: true,
    wa_cloud_phone_id: '',
    wa_cloud_token: '',
    wa_cloud_payment_template_name: '',
    wa_cloud_template_language: 'id',
    wa_baileys_bridge_url: '',
  });
  useEffect(() => {
    if (waData) {
      setWaForm((prev) => ({
        ...prev,
        provider: waData.session.provider,
        display_name: waData.session.display_name,
        phone_number: waData.session.phone_number,
        auto_reconnect: waData.session.auto_reconnect,
        wa_cloud_phone_id: waData.config.wa_cloud_phone_id,
        wa_cloud_payment_template_name: waData.config.wa_cloud_payment_template_name || '',
        wa_cloud_template_language: waData.config.wa_cloud_template_language || 'id',
        wa_baileys_bridge_url: waData.config.wa_baileys_bridge_url,
      }));
    }
  }, [waData]);

  const [editingTplKey, setEditingTplKey] = useState('invoice');
  const [editingTplBody, setEditingTplBody] = useState('');
  const [editingTplEnabled, setEditingTplEnabled] = useState(true);
  useEffect(() => {
    const found = waTemplates.find((t) => t.template_key === editingTplKey);
    if (found) {
      setEditingTplBody(found.content);
      setEditingTplEnabled(found.is_enabled !== false);
    }
  }, [editingTplKey, waTemplates]);

  const toggleWaCategoryMutation = useMutation({
    mutationFn: ({ key, is_enabled }: { key: string; is_enabled: boolean }) =>
      apiFetch<{ ok: boolean; template_key: string; title: string; is_enabled: boolean }>(
        `/api/billing/whatsapp/templates/${key}/toggle`,
        {
          method: 'PATCH',
          body: JSON.stringify({ is_enabled }),
        }
      ),
    onSuccess: (res) => {
      setErrorMsg('');
      setEditingTplEnabled(res.is_enabled);
      queryClient.setQueryData<
        Array<{ id: number; template_key: string; title: string; content: string; is_enabled?: boolean }>
      >(['billing-wa-templates'], (prev) =>
        (prev || []).map((item) =>
          item.template_key === res.template_key ? { ...item, is_enabled: res.is_enabled } : item
        )
      );
      toast({
        title: 'Pengaturan notifikasi disimpan',
        description: `${res.title}: ${res.is_enabled ? 'ON — Notifikasi Aktif' : 'OFF — Notifikasi Nonaktif'}`,
        variant: res.is_enabled ? 'success' : 'info',
      });
      void queryClient.invalidateQueries({ queryKey: ['billing-wa-templates'] });
    },
    onError: (err, vars) => {
      setEditingTplEnabled(!vars.is_enabled);
      const msg = err instanceof Error ? err.message : 'Gagal menyimpan pengaturan kategori WhatsApp';
      setErrorMsg(msg);
      toast({ title: 'Gagal menyimpan pengaturan', description: msg, variant: 'error' });
    },
  });

  const saveWaTemplateMutation = useMutation({
    mutationFn: ({ key, content, is_enabled }: { key: string; content: string; is_enabled: boolean }) =>
      apiFetch<{ ok: boolean; template_key: string; is_enabled: boolean }>(
        `/api/billing/whatsapp/templates/${key}`,
        {
          method: 'PUT',
          body: JSON.stringify({ content, is_enabled }),
        }
      ),
    onSuccess: (res) => {
      setErrorMsg('');
      setNotice(`Template '${res.template_key}' berhasil disimpan.`);
      toast({
        title: 'Pengaturan template disimpan',
        description: `${res.is_enabled ? 'ON: Notifikasi Aktif' : 'OFF: Notifikasi Nonaktif'}`,
        variant: 'success',
      });
      void queryClient.invalidateQueries({ queryKey: ['billing-wa-templates'] });
    },
    onError: (err) => {
      const msg = err instanceof Error ? err.message : 'Gagal menyimpan template WhatsApp';
      setErrorMsg(msg);
      toast({ title: 'Gagal menyimpan template', description: msg, variant: 'error' });
    },
  });

  // --- MIKROTIK SETTINGS ---
  const { data: routers = [], refetch: refetchRouters } = useQuery({
    queryKey: ['billing-routers'],
    queryFn: () => apiFetch<RouterRow[]>('/api/billing/routers'),
    enabled: section === 'mikrotik' || section === 'isolir',
  });
  const { data: routerServerInfo } = useQuery({
    queryKey: ['billing-router-server-info'],
    queryFn: () => apiFetch<{ outboundIp: string | null; appPort: number }>('/api/billing/routers/server-info'),
    enabled: section === 'mikrotik',
  });

  const [routerModal, setRouterModal] = useState(false);
  const [routerForm, setRouterForm] = useState({
    id: 0,
    name: '',
    host: '',
    api_port: 8728,
    use_tls: false,
    username: 'admin',
    password: '',
    normal_pppoe_profile: 'default',
    isolir_pppoe_profile: 'ISOLIR',
    isolir_hotspot_profile: 'ISOLIR-HOTSPOT',
    isolir_address_list: 'ISOLIR-STATIC',
    bypass_address_list: 'BYPASS-ISOLIR',
    isolir_method: 'pppoe_profile',
    static_isolir_method: 'firewall_address_list',
    isolir_billing_hosts: '',
    is_default: true,
  });
  const [routerTestRes, setRouterTestRes] = useState<string>('');
  const [routerModalErr, setRouterModalErr] = useState<string>('');
  const [inspectRouterId, setInspectRouterId] = useState<number | null>(null);
  const [syncRouterId, setSyncRouterId] = useState<number | null>(null);
  const [pppoeLinkSelections, setPppoeLinkSelections] = useState<Record<number, string>>({});

  useEffect(() => {
    if (section === 'mikrotik' && routers.length > 0 && syncRouterId === null) {
      setSyncRouterId(routers[0].id);
    }
  }, [section, routers, syncRouterId]);

  const { data: pppoeSyncState, refetch: refetchSyncState } = useQuery({
    queryKey: ['billing-router-pppoe-sync-state', syncRouterId],
    queryFn: () =>
      apiFetch<{
        runs: Array<{
          id: number;
          status: string;
          total_secrets: number;
          matched_count: number;
          unmatched_count: number;
          online_count: number;
          error_message: string;
          synced_by: string;
          created_at: string;
        }>;
        items: Array<{
          id: number;
          router_id: number;
          pppoe_username: string;
          connection_status: string;
          ip_address: string;
          mac_address: string;
          uptime: string;
          profile_name: string;
          matched_customer_id: number | null;
          customer_name: string | null;
          customer_code: string | null;
          last_seen_at: string;
        }>;
      }>(`/api/billing/routers/${syncRouterId}/pppoe-sync-state`),
    enabled: section === 'mikrotik' && syncRouterId !== null,
  });

  const { data: customersForPppoeMap } = useQuery({
    queryKey: ['billing-customers-pppoe-map'],
    queryFn: () =>
      apiFetch<{ items: Array<{ id: number; customer_code: string; full_name: string; pppoe_username: string }> }>(
        '/api/billing/customers?limit=200'
      ),
    enabled: section === 'mikrotik',
  });

  const { data: liveSessions, isFetching: loadingSessions, refetch: refetchSessions } = useQuery({
    queryKey: ['billing-router-sessions', inspectRouterId],
    queryFn: () =>
      apiFetch<{
        online: boolean;
        identity: string;
        rosVersion: string;
        pppoeSecretsCount: number;
        pppoeActive: Array<{ username: string; ipAddress: string; callerId: string; uptime: string; profile: string }>;
        hotspotActive: Array<{ username: string; ipAddress: string; callerId: string; uptime: string; profile: string }>;
        error?: string;
      }>(`/api/billing/routers/${inspectRouterId}/sessions`),
    enabled: section === 'mikrotik' && inspectRouterId !== null,
  });

  const saveRouterMutation = useMutation({
    mutationFn: () =>
      routerForm.id
        ? apiFetch(`/api/billing/routers/${routerForm.id}`, { method: 'PUT', body: JSON.stringify(routerForm) })
        : apiFetch('/api/billing/routers', { method: 'POST', body: JSON.stringify(routerForm) }),
    onSuccess: () => {
      setRouterModalErr('');
      setErrorMsg('');
      setRouterModal(false);
      setNotice('Router MikroTik berhasil disimpan.');
      void refetchRouters();
    },
    onError: (err) => setRouterModalErr(err instanceof Error ? err.message : 'Gagal menyimpan router'),
  });

  const testRouterInline = async () => {
    setRouterTestRes('Menguji koneksi RouterOS API...');
    try {
      const res = await apiFetch<{
        ok: boolean;
        identity: string;
        rosVersion: string;
        activePppoeCount: number;
        latencyMs: number;
        resolvedUseTls?: boolean;
        usedFallback?: boolean;
        serverOutboundIp?: string | null;
        error?: string;
      }>('/api/billing/routers/test', {
        method: 'POST',
        body: JSON.stringify({
          routerId: routerForm.id || undefined,
          host: routerForm.host,
          api_port: routerForm.api_port,
          use_tls: routerForm.use_tls,
          username: routerForm.username,
          password: routerForm.password,
        }),
      });
      if (res.ok) {
        if (res.usedFallback && typeof res.resolvedUseTls === 'boolean') {
          setRouterForm((prev) => ({ ...prev, use_tls: res.resolvedUseTls! }));
        }
        const tlsNote = res.usedFallback
          ? ` · Mode otomatis disesuaikan ke ${res.resolvedUseTls ? 'API-SSL (TLS)' : 'API (Plain)'}`
          : '';
        setRouterTestRes(
          `Terhubung ke ${res.identity} (RouterOS ${res.rosVersion || '-'}) · PPPoE Aktif: ${res.activePppoeCount} · ${res.latencyMs}ms${tlsNote}`
        );
      } else {
        setRouterTestRes(`Gagal: ${res.error}`);
      }
    } catch (err) {
      setRouterTestRes(err instanceof Error ? err.message : 'Test koneksi gagal');
    }
  };

  // --- RADIUS ---
  const { data: radiusData, refetch: refetchRadius } = useQuery({
    queryKey: ['billing-radius'],
    queryFn: () =>
      apiFetch<{
        status: { enabled: boolean; host: string; authPort: number; acctPort: number; nasIdentifier: string; reachable: boolean; totalAccounts: number; onlineAccounts: number };
        accounts: Array<{ id: number; username: string; customer_name: string; group_name: string; framed_ip: string; session_status: string }>;
      }>('/api/billing/radius'),
    enabled: section === 'radius',
  });
  const [radiusForm, setRadiusForm] = useState({ enabled: false, host: '127.0.0.1', authPort: 1812, acctPort: 1813, nasIdentifier: 'khalifa-nas' });
  useEffect(() => {
    if (radiusData?.status) {
      setRadiusForm({
        enabled: radiusData.status.enabled,
        host: radiusData.status.host,
        authPort: radiusData.status.authPort,
        acctPort: radiusData.status.acctPort,
        nasIdentifier: radiusData.status.nasIdentifier,
      });
    }
  }, [radiusData]);

  // --- ISOLIR PROFILES & LOGS ---
  const [selectedIsolirRouterId, setSelectedIsolirRouterId] = useState<number | null>(null);
  const [isolirProfileForm, setIsolirProfileForm] = useState({
    normal_pppoe_profile: 'default',
    isolir_pppoe_profile: 'ISOLIR',
    isolir_address_list: 'ISOLIR-STATIC',
    bypass_address_list: 'BYPASS-ISOLIR',
    static_isolir_method: 'firewall_address_list',
    isolir_billing_hosts: '',
  });
  const [firewallEnsureStatus, setFirewallEnsureStatus] = useState<string>('');

  useEffect(() => {
    if (section === 'isolir' && routers.length > 0) {
      const hasCurrent = selectedIsolirRouterId !== null && routers.some((r) => r.id === selectedIsolirRouterId);
      if (!hasCurrent) {
        const defRouter = routers.find((r) => Boolean(r.is_default)) || routers[0];
        setSelectedIsolirRouterId(defRouter.id);
      }
    }
  }, [section, routers, selectedIsolirRouterId]);

  const activeIsolirRouter = routers.find((r) => r.id === selectedIsolirRouterId) || null;

  useEffect(() => {
    if (activeIsolirRouter) {
      setIsolirProfileForm({
        normal_pppoe_profile: activeIsolirRouter.normal_pppoe_profile || 'default',
        isolir_pppoe_profile: activeIsolirRouter.isolir_pppoe_profile || '',
        isolir_address_list: activeIsolirRouter.isolir_address_list || 'ISOLIR-STATIC',
        bypass_address_list: activeIsolirRouter.bypass_address_list || 'BYPASS-ISOLIR',
        static_isolir_method: activeIsolirRouter.static_isolir_method || 'firewall_address_list',
        isolir_billing_hosts: activeIsolirRouter.isolir_billing_hosts || '',
      });
      setFirewallEnsureStatus('');
    }
  }, [
    activeIsolirRouter?.id,
    activeIsolirRouter?.normal_pppoe_profile,
    activeIsolirRouter?.isolir_pppoe_profile,
    activeIsolirRouter?.isolir_address_list,
    activeIsolirRouter?.bypass_address_list,
    activeIsolirRouter?.static_isolir_method,
    activeIsolirRouter?.isolir_billing_hosts,
  ]);

  const {
    data: pppProfilesData,
    isFetching: loadingPppProfiles,
    refetch: refetchPppProfiles,
  } = useQuery({
    queryKey: ['billing-router-ppp-profiles', selectedIsolirRouterId],
    queryFn: () =>
      apiFetch<{
        ok: boolean;
        routerId: number;
        routerName: string;
        host: string;
        identity: string;
        profiles: Array<{ name: string; localAddress: string; remoteAddress: string; rateLimit: string; onlyOne: string }>;
        error?: string;
      }>(`/api/billing/routers/${selectedIsolirRouterId}/ppp-profiles`),
    enabled: section === 'isolir' && selectedIsolirRouterId !== null,
    staleTime: 60_000,
  });

  const saveIsolirProfilesMutation = useMutation({
    mutationFn: (payload: {
      router_id: number;
      normal_pppoe_profile: string;
      isolir_pppoe_profile: string;
      isolir_address_list: string;
      bypass_address_list: string;
      static_isolir_method: string;
      isolir_billing_hosts: string;
    }) =>
      apiFetch<{
        ok: boolean;
        router_id: number;
        normal_pppoe_profile: string;
        isolir_pppoe_profile: string;
        isolir_address_list: string;
        bypass_address_list: string;
        static_isolir_method: string;
        isolir_billing_hosts: string;
      }>('/api/billing/isolir/profiles', {
        method: 'PUT',
        body: JSON.stringify(payload),
      }),
    onSuccess: (res) => {
      setErrorMsg('');
      toast({
        title: 'Konfigurasi metode & profil isolir tersimpan',
        description: `PPPoE Isolir: ${res.isolir_pppoe_profile} · Address-List Static: ${res.isolir_address_list} (Bypass: ${res.bypass_address_list})`,
        variant: 'success',
      });
      void refetchRouters();
    },
    onError: (err) => {
      const msg = err instanceof Error ? err.message : 'Gagal menyimpan konfigurasi profil isolir';
      setErrorMsg(msg);
      toast({ title: 'Gagal menyimpan konfigurasi isolir', description: msg, variant: 'error' });
    },
  });

  const ensureStaticFirewallMutation = useMutation({
    mutationFn: async (routerId: number) => {
      const res = await apiFetch<{
        ok: boolean;
        routerId?: number;
        routerName?: string;
        summary?: {
          isolirList: string;
          bypassList: string;
          ipv4RulesCreated: number;
          ipv4RulesVerified: number;
          ipv6Enabled: boolean;
          ipv6RulesVerified: number;
          ipv6ActiveAddresses: number;
          billingHostsSynced: number;
        };
        error?: string;
      }>(`/api/billing/routers/${routerId}/ensure-static-firewall`, {
        method: 'POST',
        body: JSON.stringify({}),
      });
      if (!res.ok || !res.summary) {
        throw new Error(res.error || 'Gagal menerapkan rule firewall IP Static di MikroTik');
      }
      return res;
    },
    onSuccess: (res) => {
      const s = res.summary!;
      const note = `Rule firewall IP Static aktif di ${res.routerName || 'MikroTik'}: IPv4 ${s.ipv4RulesVerified} rule terverifikasi (${s.isolirList} / bypass ${s.bypassList})${s.ipv6Enabled ? `, IPv6 ${s.ipv6RulesVerified} rule terverifikasi` : ', IPv6 tidak aktif di router'}${s.billingHostsSynced > 0 ? `, ${s.billingHostsSynced} host pembayaran diizinkan` : ''}.`;
      setErrorMsg('');
      setFirewallEnsureStatus(note);
      toast({
        title: 'Rule firewall IP Static siap di MikroTik',
        description: note,
        variant: 'success',
      });
    },
    onError: (err) => {
      const msg = err instanceof Error ? err.message : 'Gagal menerapkan rule firewall ke MikroTik';
      setFirewallEnsureStatus('');
      setErrorMsg(msg);
      toast({ title: 'Gagal menerapkan firewall IP Static', description: msg, variant: 'error' });
    },
  });

  const { data: isolirLogs = [], refetch: refetchIsolirLogs } = useQuery({
    queryKey: ['billing-isolir-logs'],
    queryFn: () =>
      apiFetch<
        Array<{
          id: number;
          customer_name: string;
          customer_code: string;
          service_type?: string;
          ip_address?: string;
          pppoe_username?: string;
          previous_profile?: string;
          target_profile?: string;
          router_name?: string | null;
          action: string;
          method: string;
          trigger_type: string;
          status: string;
          reason: string;
          details: string;
          executed_by: string;
          executed_at: string;
        }>
      >('/api/billing/isolir/logs'),
    enabled: section === 'isolir',
  });

  // --- RBAC ROLES & PORTAL AUTH MODE ---
  const { data: rbacData, refetch: refetchRbac } = useQuery({
    queryKey: ['billing-rbac'],
    queryFn: () =>
      apiFetch<{
        roles: Array<{ id: number; name: string; description: string; permissionIds: number[] }>;
        permissions: Array<{ id: number; code: string; description: string }>;
      }>('/api/billing/rbac/roles'),
    enabled: section === 'system',
  });

  const { data: portalSettings, refetch: refetchPortalSettings } = useQuery({
    queryKey: ['billing-portal-settings'],
    queryFn: () => apiFetch<{ auth_mode: 'pin_or_otp' | 'pin_only' | 'otp_only' }>('/api/billing/portal-settings'),
    enabled: section === 'system',
  });

  // --- BACKUPS ---
  const { data: backups = [], refetch: refetchBackups } = useQuery({
    queryKey: ['billing-backups'],
    queryFn: () =>
      apiFetch<Array<{ id: number; backup_name: string; backup_type: string; size_bytes: number; created_by: string; created_at: string }>>(
        '/api/billing/backups'
      ),
    enabled: section === 'backup',
  });

  // --- APP UPDATE ---
  const { data: updateStatus, refetch: refetchUpdateStatus } = useQuery({
    queryKey: ['system-update-status'],
    queryFn: () =>
      apiFetch<{
        appName: string;
        appVersion: string;
        nodeVersion: string;
        platform: string;
        hostname: string;
        uptimeSec: number;
        dbEngine: string;
        activePort: number;
        isCloudPreview: boolean;
        isGitRepo: boolean;
        updateInProgress: boolean;
        git: {
          branch: string;
          remoteUrl: string;
          currentCommit: string;
          currentCommitShort: string;
          currentCommitDate: string;
          currentCommitMessage: string;
          dirtyTrackedCount: number;
        } | null;
        config: { repoUrl: string; branch: string };
        lastUpdate: { at: string; status: string; log: string } | null;
      }>('/api/system/update/status'),
    enabled: section === 'update',
  });
  const [updateRepoUrl, setUpdateRepoUrl] = useState('');
  const [updateBranch, setUpdateBranch] = useState('main');
  useEffect(() => {
    if (updateStatus?.config) {
      setUpdateRepoUrl(updateStatus.config.repoUrl || '');
      setUpdateBranch(updateStatus.config.branch || 'main');
    }
  }, [updateStatus]);
  const [updateBackupFirst, setUpdateBackupFirst] = useState(true);
  const [updateForceReset, setUpdateForceReset] = useState(false);
  const [updateCheckRes, setUpdateCheckRes] = useState<{
    checkedAt: string;
    isGitRepo: boolean;
    branch: string;
    currentCommit: string;
    remoteCommit: string;
    behindCount: number;
    aheadCount: number;
    hasUpdates: boolean;
    commits: Array<{ hash: string; message: string }>;
    error?: string;
  } | null>(null);
  const [checkingUpdates, setCheckingUpdates] = useState(false);
  const [applyingUpdate, setApplyingUpdate] = useState(false);
  const [applyLogs, setApplyLogs] = useState<string[]>([]);
  const [restartingServer, setRestartingServer] = useState(false);

  // --- HAPUS DATA ---
  const [delTarget, setDelTarget] = useState<'invoices_by_period' | 'customer_single' | 'payments_by_period' | 'payment_single' | 'whatsapp_history'>('invoices_by_period');
  const [delPeriod, setDelPeriod] = useState(() => getLocalPeriod());
  const [delSpecificId, setDelSpecificId] = useState('');
  const [delPreview, setDelPreview] = useState<{ affectedCount: number; impactNote: string } | null>(null);
  const [delConfirmText, setDelConfirmText] = useState('');

  // ================= SECTION RENDERS =================

  if (section === 'whatsapp') {
    const sess = waData?.session;
    return (
      <div className="space-y-6">
        <div>
          <h1 className="text-xl font-bold">Pengaturan WhatsApp Gateway</h1>
          <p className="text-xs text-slate-500 mt-0.5">
            Mendukung sesi WhatsApp Web (Baileys) melalui QR Code maupun WhatsApp Business Cloud API melalui adapter.
          </p>
        </div>
        {notice && <div className="rounded border border-emerald-300 bg-emerald-50 dark:bg-emerald-950/30 px-4 py-2 text-xs">{notice}</div>}
        {errorMsg && <div className="rounded border border-red-300 bg-red-50 dark:bg-red-950/30 px-4 py-2 text-xs">{errorMsg}</div>}

        <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
          <Panel className="p-5 space-y-4">
            <div className="flex items-center justify-between">
              <h3 className="text-sm font-semibold">Koneksi &amp; Adapter Session</h3>
              <BillingStatusBadge status={sess?.status || 'disconnected'} />
            </div>

            <div className="space-y-3 text-xs">
              <div>
                <label className="block mb-1 font-medium">Adapter Gateway</label>
                <Select
                  value={waForm.provider}
                  onChange={(e) => setWaForm({ ...waForm, provider: e.target.value as 'baileys' | 'cloud_api' })}
                >
                  <option value="baileys">WhatsApp Web (Baileys Multi-Device Bawaan / Bridge)</option>
                  <option value="cloud_api">WhatsApp Business Cloud API (Meta)</option>
                </Select>
              </div>
              <div>
                <label className="block mb-1 font-medium">Nama Tampilan Pengirim</label>
                <Input value={waForm.display_name} onChange={(e) => setWaForm({ ...waForm, display_name: e.target.value })} />
              </div>
              <div>
                <label className="block mb-1 font-medium">Nomor WhatsApp Terhubung</label>
                <Input value={waForm.phone_number} onChange={(e) => setWaForm({ ...waForm, phone_number: e.target.value })} placeholder="62812xxxxxxxx" />
              </div>

              {waForm.provider === 'baileys' ? (
                <div className="space-y-1.5">
                  <label className="block mb-1 font-medium">Opsional URL Baileys HTTP Bridge</label>
                  <Input
                    value={waForm.wa_baileys_bridge_url}
                    onChange={(e) => setWaForm({ ...waForm, wa_baileys_bridge_url: e.target.value })}
                    placeholder="Kosongkan untuk memakai Baileys bawaan aplikasi"
                  />
                  <div className="text-[11px] text-slate-500">
                    Baileys bawaan: {sess?.baileys_installed ? 'Siap (@whiskeysockets/baileys terpasang)' : 'Belum terpasang'} · Sesi tersimpan:{' '}
                    {sess?.has_saved_creds ? 'Ya (otomatis pulih saat restart)' : 'Belum ada (perlu scan QR)'}
                  </div>
                </div>
              ) : (
                <>
                  <div>
                    <label className="block mb-1 font-medium">Phone Number ID (Meta)</label>
                    <Input value={waForm.wa_cloud_phone_id} onChange={(e) => setWaForm({ ...waForm, wa_cloud_phone_id: e.target.value })} />
                  </div>
                  <div>
                    <label className="block mb-1 font-medium">Access Token Cloud API {waData?.config.has_cloud_token ? '(Sudah tersimpan terenkripsi)' : ''}</label>
                    <Input type="password" value={waForm.wa_cloud_token} onChange={(e) => setWaForm({ ...waForm, wa_cloud_token: e.target.value })} placeholder="Bearer token..." />
                  </div>
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                    <div>
                      <label className="block mb-1 font-medium">Nama Template Pembayaran Meta Cloud API (Opsional)</label>
                      <Input
                        value={waForm.wa_cloud_payment_template_name}
                        onChange={(e) => setWaForm({ ...waForm, wa_cloud_payment_template_name: e.target.value })}
                        placeholder="misal: konfirmasi_pembayaran_isp"
                      />
                    </div>
                    <div>
                      <label className="block mb-1 font-medium">Kode Bahasa Template</label>
                      <Input
                        value={waForm.wa_cloud_template_language}
                        onChange={(e) => setWaForm({ ...waForm, wa_cloud_template_language: e.target.value })}
                        placeholder="id"
                      />
                    </div>
                  </div>
                  <div className="text-[11px] text-[#766B83] dark:text-slate-400">
                    Jika nama template Meta diisi, sistem mengirim konfirmasi pembayaran via <span className="font-mono">type: template</span> (Utility) dengan 6 parameter: nama pelanggan, no. invoice, paket, nominal, tanggal, metode bayar.
                  </div>
                </>
              )}

              <label className="flex items-center gap-2 cursor-pointer">
                <input type="checkbox" checked={waForm.auto_reconnect} onChange={(e) => setWaForm({ ...waForm, auto_reconnect: e.target.checked })} />
                <span>Reconnect otomatis jika session terputus</span>
              </label>
            </div>

            <div className="flex flex-wrap gap-2 pt-2">
              <Button
                size="sm"
                onClick={async () => {
                  setErrorMsg('');
                  try {
                    await apiFetch('/api/billing/whatsapp/session', { method: 'PUT', body: JSON.stringify(waForm) });
                    setNotice('Konfigurasi WhatsApp disimpan.');
                    void refetchWa();
                  } catch (err) {
                    setErrorMsg(err instanceof Error ? err.message : 'Gagal menyimpan konfigurasi WA');
                  }
                }}
              >
                <Save className="h-3.5 w-3.5" /> Simpan Konfigurasi
              </Button>
              <Button
                variant="secondary"
                size="sm"
                onClick={async () => {
                  setErrorMsg('');
                  try {
                    await apiFetch('/api/billing/whatsapp/qr', { method: 'POST' });
                    setNotice('Memulai koneksi WhatsApp Baileys dan menunggu QR code...');
                    void refetchWa();
                  } catch (err) {
                    setErrorMsg(err instanceof Error ? err.message : 'Gagal membuat QR login');
                  }
                }}
              >
                <QrCode className="h-3.5 w-3.5" /> Tampilkan QR Login
              </Button>
              <Button
                variant="secondary"
                size="sm"
                onClick={async () => {
                  setErrorMsg('');
                  try {
                    await apiFetch('/api/billing/whatsapp/qr/regenerate', { method: 'POST' });
                    setNotice('Sesi lama dibersihkan. Membuat QR Code WhatsApp baru...');
                    void refetchWa();
                  } catch (err) {
                    setErrorMsg(err instanceof Error ? err.message : 'Gagal regenerasi QR');
                  }
                }}
              >
                <RefreshCw className="h-3.5 w-3.5" /> Buat QR Baru
              </Button>
              {(sess?.status === 'connected' || sess?.has_saved_creds) && (
                <Button
                  variant="danger"
                  size="sm"
                  onClick={async () => {
                    await apiFetch('/api/billing/whatsapp/disconnect', { method: 'POST' });
                    setNotice('Sesi WhatsApp diputus dan kredensial dibersihkan.');
                    void refetchWa();
                  }}
                >
                  Putuskan Sesi
                </Button>
              )}
            </div>
          </Panel>

          <Panel className="p-5 flex flex-col items-center justify-center text-center space-y-4">
            {sess?.status === 'connected' ? (
              <div className="space-y-2 max-w-sm">
                <CheckCircle2 className="h-10 w-10 text-emerald-500 mx-auto" />
                <div className="text-sm font-semibold text-emerald-700 dark:text-emerald-300">
                  WhatsApp Terhubung ({sess.phone_number || sess.display_name})
                </div>
                <p className="text-xs text-slate-500">
                  Sesi Multi-Device aktif dan tersimpan permanen. Pengiriman tagihan, kwitansi, dan OTP Portal Pelanggan siap digunakan.
                </p>
              </div>
            ) : sess?.qr_data_url ? (
              <>
                <div className="text-sm font-semibold">Scan QR Code WhatsApp Multi-Device</div>
                <img src={sess.qr_data_url} alt="QR WhatsApp" className="w-60 h-60 rounded-lg border border-slate-200 p-2 bg-white" />
                <div className="text-xs text-slate-500 max-w-sm">
                  Buka WhatsApp di HP → Perangkat Tertaut → Tautkan Perangkat. QR diperbarui otomatis tiap beberapa detik jika kedaluwarsa.
                </div>
                {Boolean(waForm.wa_baileys_bridge_url.trim()) && (
                  <Button
                    size="sm"
                    onClick={async () => {
                      await apiFetch('/api/billing/whatsapp/confirm-paired', {
                        method: 'POST',
                        body: JSON.stringify({ phone_number: waForm.phone_number }),
                      });
                      setNotice('Status WhatsApp HTTP Bridge ditandai terhubung.');
                      void refetchWa();
                    }}
                  >
                    <CheckCircle2 className="h-3.5 w-3.5" /> Tandai Sesi Bridge Terhubung
                  </Button>
                )}
              </>
            ) : (
              <div className="space-y-2 max-w-sm">
                <QrCode className="h-10 w-10 text-slate-400 mx-auto" />
                <div className="text-sm font-semibold">Status: {sess?.status?.toUpperCase() || 'DISCONNECTED'}</div>
                <p className="text-xs text-slate-500">
                  Klik &ldquo;Tampilkan QR Login&rdquo; atau &ldquo;Buat QR Baru&rdquo; untuk menghasilkan QR Baileys Multi-Device asli.
                </p>
                {sess?.last_error && <p className="text-xs text-red-500">{sess.last_error}</p>}
              </div>
            )}
          </Panel>
        </div>

        <WaAutoReplyCard />
        <WaStatusBotCard />

        {/* Editable Templates */}
        <Panel className="p-5 space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <h3 className="text-sm font-semibold">Editor Template Pesan WhatsApp</h3>
              <p className="text-[11px] text-[#766B83] dark:text-slate-400">
                Aktifkan atau nonaktifkan pengiriman per kategori. Menonaktifkan kategori tidak menghapus template pesan.
              </p>
            </div>
          </div>

          <div className="flex flex-wrap gap-2">
            {waTemplates.map((t) => {
              const isTabOn = t.is_enabled !== false;
              const isSelected = editingTplKey === t.template_key;
              return (
                <button
                  key={t.template_key}
                  type="button"
                  onClick={() => setEditingTplKey(t.template_key)}
                  className={`inline-flex items-center gap-2 px-3 py-1.5 rounded-lg text-xs font-medium cursor-pointer transition-colors ${
                    isSelected
                      ? 'bg-sky-600 text-white'
                      : 'bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-300 hover:bg-slate-200 dark:hover:bg-slate-700'
                  }`}
                >
                  <span
                    className={`h-2 w-2 rounded-full shrink-0 ${
                      isTabOn ? 'bg-emerald-400' : isSelected ? 'bg-slate-300' : 'bg-slate-400'
                    }`}
                  />
                  <span>{t.title}</span>
                  <span
                    className={`text-[10px] font-semibold uppercase ${
                      isSelected
                        ? 'text-white/90'
                        : isTabOn
                          ? 'text-emerald-600 dark:text-emerald-400'
                          : 'text-slate-400 dark:text-slate-500'
                    }`}
                  >
                    {isTabOn ? 'ON' : 'OFF'}
                  </span>
                </button>
              );
            })}
          </div>

          {(() => {
            const activeTpl = waTemplates.find((t) => t.template_key === editingTplKey);
            return (
              <div
                className={`rounded-lg border px-4 py-3 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3 transition-colors ${
                  editingTplEnabled
                    ? 'border-emerald-200 dark:border-emerald-900/60 bg-emerald-50/50 dark:bg-emerald-950/20'
                    : 'border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900/40'
                }`}
              >
                <label className="inline-flex items-start sm:items-center gap-2.5 cursor-pointer select-none">
                  <input
                    type="checkbox"
                    className="mt-0.5 sm:mt-0 h-4 w-4 accent-[#9333EA] rounded cursor-pointer"
                    checked={editingTplEnabled}
                    disabled={toggleWaCategoryMutation.isPending}
                    onChange={(e) => {
                      const nextVal = e.target.checked;
                      setEditingTplEnabled(nextVal);
                      toggleWaCategoryMutation.mutate({
                        key: editingTplKey,
                        is_enabled: nextVal,
                      });
                    }}
                  />
                  <div>
                    <div className="text-xs font-semibold text-[#241B32] dark:text-slate-100">
                      Kirim {activeTpl?.title || editingTplKey}
                    </div>
                    <div className="text-[11px] text-[#766B83] dark:text-slate-400">
                      {editingTplEnabled
                        ? 'Pesan WhatsApp untuk kategori ini akan dikirim otomatis dan manual sesuai pemicunya.'
                        : 'Pengiriman WhatsApp untuk kategori ini dihentikan sementara; isi template tetap tersimpan aman.'}
                    </div>
                  </div>
                </label>

                <div className="inline-flex items-center gap-2 shrink-0 text-xs font-semibold">
                  <span
                    className={`h-2 w-2 rounded-full ${
                      editingTplEnabled ? 'bg-[#16A34A]' : 'bg-slate-400'
                    }`}
                  />
                  <span
                    className={
                      editingTplEnabled
                        ? 'text-[#15803D] dark:text-emerald-400'
                        : 'text-slate-600 dark:text-slate-400'
                    }
                  >
                    {editingTplEnabled ? 'ON: Notifikasi Aktif' : 'OFF: Notifikasi Nonaktif'}
                  </span>
                </div>
              </div>
            );
          })()}

          <textarea
            rows={7}
            value={editingTplBody}
            onChange={(e) => setEditingTplBody(e.target.value)}
            className="w-full rounded-md border border-slate-300 dark:border-slate-700 bg-white dark:bg-[#0B111E] p-3 text-xs"
          />
          <div className="flex justify-end">
            <Button
              size="sm"
              disabled={saveWaTemplateMutation.isPending}
              onClick={() =>
                saveWaTemplateMutation.mutate({
                  key: editingTplKey,
                  content: editingTplBody,
                  is_enabled: editingTplEnabled,
                })
              }
            >
              <Save className="h-3.5 w-3.5" />
              {saveWaTemplateMutation.isPending ? 'Menyimpan...' : 'Simpan Pengaturan & Template'}
            </Button>
          </div>
        </Panel>
      </div>
    );
  }

  if (section === 'mikrotik') {
    return (
      <div className="space-y-6">
        <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4">
          <div>
            <h1 className="text-xl font-bold">Pengaturan Router MikroTik RouterOS v7</h1>
            <p className="text-xs text-slate-500 mt-0.5">
              Konfigurasi multi-router API, profil isolir PPPoE/Hotspot/Address-List, pantau sesi aktif, dan sinkronisasi pelanggan.
            </p>
          </div>
          <Button
            size="sm"
            onClick={() => {
              setRouterForm({
                id: 0,
                name: '',
                host: '',
                api_port: 8728,
                use_tls: false,
                username: 'admin',
                password: '',
                normal_pppoe_profile: 'default',
                isolir_pppoe_profile: 'ISOLIR',
                isolir_hotspot_profile: 'ISOLIR-HOTSPOT',
                isolir_address_list: 'ISOLIR-STATIC',
                bypass_address_list: 'BYPASS-ISOLIR',
                isolir_method: 'pppoe_profile',
                static_isolir_method: 'firewall_address_list',
                isolir_billing_hosts: '',
                is_default: routers.length === 0,
              });
              setRouterTestRes('');
              setRouterModalErr('');
              setErrorMsg('');
              setRouterModal(true);
            }}
          >
            <Plus className="h-3.5 w-3.5" /> Tambah Router MikroTik
          </Button>
        </div>

        {notice && <div className="rounded border border-emerald-300 bg-emerald-50 dark:bg-emerald-950/30 px-4 py-2 text-xs">{notice}</div>}
        {errorMsg && <div className="rounded border border-red-300 bg-red-50 dark:bg-red-950/30 px-4 py-2 text-xs">{errorMsg}</div>}

        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          {routers.map((r) => (
            <Panel key={r.id} className="p-5 space-y-3">
              <div className="flex items-start justify-between">
                <div>
                  <div className="font-bold text-sm flex items-center gap-2">
                    <Router className="h-4 w-4 text-sky-500" />
                    {r.name} {r.is_default ? '· Default' : ''}
                  </div>
                  <div className="text-xs font-mono text-slate-500 mt-0.5">
                    {r.host}:{r.api_port} ({r.use_tls ? 'API-SSL' : 'API'}) · ROS {r.ros_version || '-'}
                  </div>
                </div>
                <BillingStatusBadge status={r.status} />
              </div>

              <div className="text-xs grid grid-cols-2 gap-2 border-t border-slate-100 dark:border-slate-800 pt-2">
                <div>Profil Normal: <span className="font-mono">{r.normal_pppoe_profile}</span></div>
                <div>Profil Isolir: <span className="font-mono">{r.isolir_pppoe_profile}</span></div>
                <div>Address-List Static: <span className="font-mono">{r.isolir_address_list || 'ISOLIR-STATIC'}</span></div>
                <div>Bypass Isolir: <span className="font-mono">{r.bypass_address_list || 'BYPASS-ISOLIR'}</span></div>
              </div>
              {r.last_error && <div className="text-[11px] text-red-500">{r.last_error}</div>}

              <div className="flex flex-wrap gap-2 pt-2 border-t border-slate-100 dark:border-slate-800">
                <Button size="sm" variant="secondary" onClick={() => setInspectRouterId(r.id)}>
                  Lihat PPPoE &amp; Hotspot Aktif
                </Button>
                <Button
                  size="sm"
                  variant="secondary"
                  onClick={async () => {
                    setErrorMsg('');
                    setNotice('');
                    setSyncRouterId(r.id);
                    try {
                      const res = await apiFetch<{
                        synced: number;
                        matchedCount: number;
                        unmatchedCount: number;
                        updatedOnline: number;
                      }>(`/api/billing/routers/${r.id}/sync-pppoe`, { method: 'POST', body: JSON.stringify({}) });
                      setNotice(
                        `Sinkronisasi teknis ${r.name}: ${res.synced ?? 0} secret (${res.matchedCount ?? 0} terhubung pelanggan, ${res.unmatchedCount ?? 0} belum terhubung, ${res.updatedOnline ?? 0} online). Data nama/alamat/paket pelanggan tetap aman.`
                      );
                      void queryClient.invalidateQueries({ queryKey: ['billing-customers'] });
                      void refetchSyncState();
                    } catch (err) {
                      setErrorMsg(err instanceof Error ? err.message : 'Gagal sinkronisasi PPPoE');
                    }
                  }}
                >
                  <RefreshCw className="h-3.5 w-3.5" /> Sinkronisasi PPPoE
                </Button>
                <Button size="sm" variant="secondary" onClick={() => setSyncRouterId(r.id)}>
                  Pemetaan PPPoE
                </Button>
                <Button
                  size="sm"
                  variant="ghost"
                  onClick={() => {
                    setRouterForm({
                      id: r.id,
                      name: r.name,
                      host: r.host,
                      api_port: r.api_port,
                      use_tls: Boolean(r.use_tls),
                      username: r.username,
                      password: '',
                      normal_pppoe_profile: r.normal_pppoe_profile,
                      isolir_pppoe_profile: r.isolir_pppoe_profile,
                      isolir_hotspot_profile: r.isolir_hotspot_profile,
                      isolir_address_list: r.isolir_address_list || 'ISOLIR-STATIC',
                      bypass_address_list: r.bypass_address_list || 'BYPASS-ISOLIR',
                      isolir_method: r.isolir_method,
                      static_isolir_method: r.static_isolir_method || 'firewall_address_list',
                      isolir_billing_hosts: r.isolir_billing_hosts || '',
                      is_default: Boolean(r.is_default),
                    });
                    setRouterTestRes('');
                    setRouterModalErr('');
                    setErrorMsg('');
                    setRouterModal(true);
                  }}
                >
                  Edit
                </Button>
              </div>
            </Panel>
          ))}
        </div>

        {/* Non-Destructive PPPoE Sync Staging & Manual Linking */}
        {syncRouterId !== null && (
          <Panel className="p-5 space-y-4">
            <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
              <div>
                <h3 className="text-sm font-semibold">
                  Pemetaan PPPoE &amp; Riwayat Sinkronisasi ({routers.find((x) => x.id === syncRouterId)?.name || `Router #${syncRouterId}`})
                </h3>
                <p className="text-xs text-slate-500 mt-0.5">
                  Sinkronisasi tidak pernah membuat/menimpa data administrasi pelanggan. Kaitkan username PPPoE yang belum terhubung ke pelanggan terdaftar di bawah ini.
                </p>
              </div>
              <Button size="sm" variant="secondary" onClick={() => void refetchSyncState()}>
                <RefreshCw className="h-3.5 w-3.5" /> Muat Ulang
              </Button>
            </div>

            {pppoeSyncState?.runs && pppoeSyncState.runs.length > 0 && (
              <div className="rounded-md border border-slate-200 dark:border-slate-800 p-3 text-xs space-y-1.5 bg-slate-50/70 dark:bg-[#0B111E]">
                <div className="font-semibold">
                  Sinkronisasi Terakhir: {new Date(pppoeSyncState.runs[0].created_at).toLocaleString('id-ID')} ({pppoeSyncState.runs[0].status.toUpperCase()})
                </div>
                <div className="font-mono text-[11px] text-slate-600 dark:text-slate-300">
                  Total Secret: {pppoeSyncState.runs[0].total_secrets} · Cocok Pelanggan: {pppoeSyncState.runs[0].matched_count} · Belum Terhubung: {pppoeSyncState.runs[0].unmatched_count} · Online: {pppoeSyncState.runs[0].online_count}
                </div>
                {pppoeSyncState.runs[0].error_message && (
                  <div className="text-rose-500">{pppoeSyncState.runs[0].error_message}</div>
                )}
              </div>
            )}

            <div className="overflow-x-auto border border-slate-200 dark:border-slate-800 rounded">
              <table className="w-full text-xs">
                <thead className="bg-slate-50 dark:bg-slate-900 text-slate-500">
                  <tr>
                    <th className="p-2.5 text-left">Username PPPoE</th>
                    <th className="p-2.5 text-left">Koneksi / IP / MAC</th>
                    <th className="p-2.5 text-left">Profil &amp; Uptime</th>
                    <th className="p-2.5 text-left">Pelanggan Terkait</th>
                    <th className="p-2.5 text-right">Kaitkan Manual</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                  {(pppoeSyncState?.items || []).map((item) => (
                    <tr key={item.id}>
                      <td className="p-2.5 font-mono font-semibold">{item.pppoe_username}</td>
                      <td className="p-2.5">
                        <BillingStatusBadge status={item.connection_status} />
                        <div className="font-mono text-[11px] text-slate-500 mt-0.5">
                          {item.ip_address || '-'} · {item.mac_address || '-'}
                        </div>
                      </td>
                      <td className="p-2.5 font-mono text-[11px]">
                        <div>{item.profile_name || '-'}</div>
                        <div className="text-slate-500">{item.uptime || '-'}</div>
                      </td>
                      <td className="p-2.5">
                        {item.matched_customer_id ? (
                          <div>
                            <div className="font-medium text-emerald-700 dark:text-emerald-300">{item.customer_name}</div>
                            <div className="font-mono text-[11px] text-slate-500">{item.customer_code}</div>
                          </div>
                        ) : (
                          <span className="text-amber-600 dark:text-amber-400 font-medium">Belum terhubung</span>
                        )}
                      </td>
                      <td className="p-2.5 text-right">
                        <div className="inline-flex items-center gap-1.5">
                          <Select
                            value={pppoeLinkSelections[item.id] ?? (item.matched_customer_id ? String(item.matched_customer_id) : '')}
                            onChange={(e) =>
                              setPppoeLinkSelections((prev) => ({ ...prev, [item.id]: e.target.value }))
                            }
                            className="w-48 text-xs py-1"
                          >
                            <option value="">-- Pilih Pelanggan --</option>
                            {(customersForPppoeMap?.items || []).map((c) => (
                              <option key={c.id} value={c.id}>
                                {c.full_name} ({c.customer_code})
                              </option>
                            ))}
                          </Select>
                          <Button
                            size="sm"
                            variant="secondary"
                            onClick={async () => {
                              const picked = pppoeLinkSelections[item.id] ?? (item.matched_customer_id ? String(item.matched_customer_id) : '');
                              await apiFetch(`/api/billing/routers/pppoe-sync-items/${item.id}/link`, {
                                method: 'POST',
                                body: JSON.stringify({ customerId: picked ? Number(picked) : null }),
                              });
                              setNotice(`Pemetaan PPPoE ${item.pppoe_username} diperbarui.`);
                              void refetchSyncState();
                              void queryClient.invalidateQueries({ queryKey: ['billing-customers'] });
                            }}
                          >
                            Simpan
                          </Button>
                        </div>
                      </td>
                    </tr>
                  ))}
                  {(pppoeSyncState?.items || []).length === 0 && (
                    <tr>
                      <td colSpan={5} className="p-6 text-center text-slate-500">
                        Belum ada data sinkronisasi PPPoE untuk router ini. Klik &ldquo;Sinkronisasi PPPoE&rdquo; terlebih dahulu.
                      </td>
                    </tr>
                  )}
                </tbody>
              </table>
            </div>
          </Panel>
        )}

        {inspectRouterId !== null && (
          <Panel className="p-5 space-y-4">
            <div className="flex items-center justify-between">
              <h3 className="text-sm font-semibold">
                Sesi Live Router: {liveSessions?.identity || `#${inspectRouterId}`} (Total Secrets: {liveSessions?.pppoeSecretsCount || 0})
              </h3>
              <Button size="sm" variant="secondary" onClick={() => void refetchSessions()} disabled={loadingSessions}>
                <RefreshCw className={`h-3.5 w-3.5 ${loadingSessions ? 'animate-spin' : ''}`} /> Refresh
              </Button>
            </div>
            {liveSessions?.error && <div className="text-xs text-red-500">{liveSessions.error}</div>}
            <div className="grid grid-cols-1 lg:grid-cols-2 gap-4 text-xs">
              <div>
                <h4 className="font-semibold mb-2">PPPoE Aktif ({liveSessions?.pppoeActive.length || 0})</h4>
                <div className="max-h-64 overflow-y-auto border border-slate-200 dark:border-slate-800 rounded">
                  <table className="w-full">
                    <thead className="bg-slate-50 dark:bg-slate-900">
                      <tr><th className="p-2 text-left">User</th><th className="p-2 text-left">IP</th><th className="p-2 text-left">Uptime</th><th className="p-2 text-left">Profil</th></tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                      {(liveSessions?.pppoeActive || []).map((s, idx) => (
                        <tr key={idx}><td className="p-2 font-mono">{s.username}</td><td className="p-2 font-mono">{s.ipAddress}</td><td className="p-2 font-mono">{s.uptime}</td><td className="p-2">{s.profile}</td></tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </div>
              <div>
                <h4 className="font-semibold mb-2">Hotspot Aktif ({liveSessions?.hotspotActive.length || 0})</h4>
                <div className="max-h-64 overflow-y-auto border border-slate-200 dark:border-slate-800 rounded">
                  <table className="w-full">
                    <thead className="bg-slate-50 dark:bg-slate-900">
                      <tr><th className="p-2 text-left">User</th><th className="p-2 text-left">IP</th><th className="p-2 text-left">MAC</th><th className="p-2 text-left">Uptime</th></tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                      {(liveSessions?.hotspotActive || []).map((s, idx) => (
                        <tr key={idx}><td className="p-2 font-mono">{s.username}</td><td className="p-2 font-mono">{s.ipAddress}</td><td className="p-2 font-mono">{s.callerId}</td><td className="p-2 font-mono">{s.uptime}</td></tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </div>
            </div>
          </Panel>
        )}

        {routerModal && (
          <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4 overflow-y-auto">
            <Panel className="w-full max-w-xl p-6 space-y-4">
              <div className="flex items-center justify-between">
                <h3 className="text-base font-bold">{routerForm.id ? 'Edit Router MikroTik' : 'Tambah Router MikroTik'}</h3>
                <button onClick={() => setRouterModal(false)} className="text-xs text-slate-500 cursor-pointer">Tutup</button>
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs">
                <div><label className="block mb-1 font-medium">Nama Router</label><Input value={routerForm.name} onChange={(e) => setRouterForm({ ...routerForm, name: e.target.value })} placeholder="CCR-KHALIFA-CORE" /></div>
                <div><label className="block mb-1 font-medium">IP / Hostname Router</label><Input value={routerForm.host} onChange={(e) => setRouterForm({ ...routerForm, host: e.target.value })} placeholder="103.x.x.x" /></div>
                <div><label className="block mb-1 font-medium">Port API (Dinamis)</label><Input type="number" value={routerForm.api_port} onChange={(e) => setRouterForm({ ...routerForm, api_port: Number(e.target.value) })} /></div>
                <div><label className="block mb-1 font-medium">Koneksi TLS</label><Select value={routerForm.use_tls ? '1' : '0'} onChange={(e) => setRouterForm({ ...routerForm, use_tls: e.target.value === '1' })}><option value="0">RouterOS API (Plain)</option><option value="1">RouterOS API-SSL (TLS)</option></Select></div>
                <div><label className="block mb-1 font-medium">Username API</label><Input value={routerForm.username} onChange={(e) => setRouterForm({ ...routerForm, username: e.target.value })} /></div>
                <div><label className="block mb-1 font-medium">Password API</label><Input type="password" value={routerForm.password} onChange={(e) => setRouterForm({ ...routerForm, password: e.target.value })} placeholder={routerForm.id ? '(Kosongkan jika tetap)' : ''} /></div>
                <div><label className="block mb-1 font-medium">Profil PPPoE Normal</label><Input value={routerForm.normal_pppoe_profile} onChange={(e) => setRouterForm({ ...routerForm, normal_pppoe_profile: e.target.value })} /></div>
                <div><label className="block mb-1 font-medium">Profil PPPoE Isolir</label><Input value={routerForm.isolir_pppoe_profile} onChange={(e) => setRouterForm({ ...routerForm, isolir_pppoe_profile: e.target.value })} /></div>
                <div><label className="block mb-1 font-medium">Profil Hotspot Isolir</label><Input value={routerForm.isolir_hotspot_profile} onChange={(e) => setRouterForm({ ...routerForm, isolir_hotspot_profile: e.target.value })} /></div>
                <div><label className="block mb-1 font-medium">Address-List Isolir Static</label><Input value={routerForm.isolir_address_list} onChange={(e) => setRouterForm({ ...routerForm, isolir_address_list: e.target.value })} placeholder="ISOLIR-STATIC" /></div>
                <div><label className="block mb-1 font-medium">Address-List Pengecualian (Bypass)</label><Input value={routerForm.bypass_address_list} onChange={(e) => setRouterForm({ ...routerForm, bypass_address_list: e.target.value })} placeholder="BYPASS-ISOLIR" /></div>
                <div><label className="block mb-1 font-medium">IP/Host Pembayaran Diizinkan (Opsional)</label><Input value={routerForm.isolir_billing_hosts} onChange={(e) => setRouterForm({ ...routerForm, isolir_billing_hosts: e.target.value })} placeholder="103.x.x.10, 192.168.10.2" /></div>
              </div>
              {routerServerInfo?.outboundIp && (
                <div className="rounded border border-sky-200 dark:border-sky-900 bg-sky-50/70 dark:bg-sky-950/30 p-2.5 text-[11px] text-slate-700 dark:text-slate-300 space-y-1">
                  <div className="font-semibold text-sky-700 dark:text-sky-300">
                    Tips Koneksi IP Publik (IP Outbound Server: <span className="font-mono">{routerServerInfo.outboundIp}</span>)
                  </div>
                  <p>
                    Jika muncul error <span className="font-mono">Connection closed</span>, pastikan di MikroTik <span className="font-mono">/ip service</span> kolom <strong>Available From</strong> kosong atau menyertakan <span className="font-mono">{routerServerInfo.outboundIp}</span>, serta cek firewall/NAT untuk port <span className="font-mono">{routerForm.api_port || 8728}</span>.
                  </p>
                </div>
              )}
              {routerModalErr && (
                <div className="rounded border border-red-300 bg-red-50 dark:bg-red-950/30 px-3 py-2 text-xs text-red-700 dark:text-red-300">
                  {routerModalErr}
                </div>
              )}
              {routerTestRes && <div className="rounded bg-slate-100 dark:bg-slate-800 p-2.5 text-xs font-mono whitespace-pre-wrap break-words">{routerTestRes}</div>}
              <div className="flex justify-between pt-2">
                <Button variant="secondary" size="sm" onClick={() => void testRouterInline()}>Tes Koneksi MikroTik</Button>
                <div className="flex gap-2">
                  <Button variant="secondary" size="sm" onClick={() => setRouterModal(false)}>Batal</Button>
                  <Button
                    size="sm"
                    disabled={saveRouterMutation.isPending}
                    onClick={() => {
                      if (!routerForm.name.trim() || !routerForm.host.trim()) {
                        setRouterModalErr('Nama router dan IP / hostname valid wajib diisi.');
                        return;
                      }
                      setRouterModalErr('');
                      saveRouterMutation.mutate();
                    }}
                  >
                    {saveRouterMutation.isPending ? 'Menyimpan...' : 'Simpan Router'}
                  </Button>
                </div>
              </div>
            </Panel>
          </div>
        )}
      </div>
    );
  }

  if (section === 'radius') {
    return (
      <div className="space-y-6">
        <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4">
          <div>
            <h1 className="text-xl font-bold">Pengaturan &amp; Sinkronisasi FreeRADIUS</h1>
            <p className="text-xs text-slate-500 mt-0.5">Sinkronisasi profil paket, status isolir, dan autentikasi pelanggan melalui adapter RADIUS.</p>
          </div>
          <Button
            size="sm"
            onClick={async () => {
              const res = await apiFetch<{ synced: number }>('/api/billing/radius/sync', { method: 'POST' });
              setNotice(`Berhasil menyinkronkan ${res.synced} akun pelanggan ke tabel RADIUS.`);
              void refetchRadius();
            }}
          >
            <Radio className="h-3.5 w-3.5" /> Sinkronisasi Semua Akun RADIUS
          </Button>
        </div>

        {notice && <div className="rounded border border-emerald-300 bg-emerald-50 dark:bg-emerald-950/30 px-4 py-2 text-xs">{notice}</div>}

        <Panel className="p-5 space-y-4">
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3 text-xs">
            <div><label className="block mb-1 font-medium">Status FreeRADIUS</label><Select value={radiusForm.enabled ? '1' : '0'} onChange={(e) => setRadiusForm({ ...radiusForm, enabled: e.target.value === '1' })}><option value="1">Aktif</option><option value="0">Nonaktif</option></Select></div>
            <div><label className="block mb-1 font-medium">Host FreeRADIUS</label><Input value={radiusForm.host} onChange={(e) => setRadiusForm({ ...radiusForm, host: e.target.value })} /></div>
            <div><label className="block mb-1 font-medium">Auth Port (1812)</label><Input type="number" value={radiusForm.authPort} onChange={(e) => setRadiusForm({ ...radiusForm, authPort: Number(e.target.value) })} /></div>
            <div><label className="block mb-1 font-medium">NAS Identifier</label><Input value={radiusForm.nasIdentifier} onChange={(e) => setRadiusForm({ ...radiusForm, nasIdentifier: e.target.value })} /></div>
          </div>
          <Button
            size="sm"
            onClick={async () => {
              await apiFetch('/api/billing/radius', { method: 'PUT', body: JSON.stringify(radiusForm) });
              setNotice('Pengaturan FreeRADIUS disimpan.');
              void refetchRadius();
            }}
          >
            <Save className="h-3.5 w-3.5" /> Simpan Pengaturan RADIUS
          </Button>
        </Panel>

        <Panel className="overflow-hidden">
          <div className="px-4 py-3 border-b border-slate-200 dark:border-slate-800 text-sm font-semibold">Daftar Akun RADIUS Tersinkron</div>
          <table className="w-full text-xs">
            <thead><tr className="border-b border-slate-200 dark:border-slate-800 text-slate-500"><th className="p-3 text-left">Username</th><th className="p-3 text-left">Pelanggan</th><th className="p-3 text-left">Group</th><th className="p-3 text-left">Framed IP</th><th className="p-3 text-left">Sesi</th></tr></thead>
            <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
              {(radiusData?.accounts || []).map((a) => (
                <tr key={a.id}><td className="p-3 font-mono">{a.username}</td><td className="p-3">{a.customer_name || '-'}</td><td className="p-3 font-mono">{a.group_name}</td><td className="p-3 font-mono">{a.framed_ip || '-'}</td><td className="p-3"><BillingStatusBadge status={a.session_status} /></td></tr>
              ))}
            </tbody>
          </table>
        </Panel>
      </div>
    );
  }

  if (section === 'isolir') {
    const fetchedProfiles = pppProfilesData?.profiles || [];
    const profileNamesSet = new Set(fetchedProfiles.map((p) => p.name));
    const normalProfileMissingFromRouter =
      pppProfilesData?.ok &&
      Boolean(isolirProfileForm.normal_pppoe_profile) &&
      !profileNamesSet.has(isolirProfileForm.normal_pppoe_profile);
    const isolirProfileMissingFromRouter =
      pppProfilesData?.ok &&
      Boolean(isolirProfileForm.isolir_pppoe_profile) &&
      !profileNamesSet.has(isolirProfileForm.isolir_pppoe_profile);

    const handleRefreshProfiles = async () => {
      const res = await refetchPppProfiles();
      if (res.data?.ok) {
        toast({
          title: 'Daftar profil MikroTik diperbarui',
          description: `${res.data.profiles.length} profil PPPoE dimuat dari ${res.data.identity || res.data.routerName}.`,
          variant: 'success',
        });
      } else if (res.data?.error || res.error) {
        toast({
          title: 'Gagal memuat profil dari MikroTik',
          description: res.data?.error || (res.error instanceof Error ? res.error.message : 'Router tidak dapat dijangkau'),
          variant: 'error',
        });
      }
    };

    const handleSaveAllIsolirSettings = async () => {
      try {
        if (billForm) {
          await saveBillSettingsMutation.mutateAsync(billForm);
        }
        if (selectedIsolirRouterId) {
          await saveIsolirProfilesMutation.mutateAsync({
            router_id: selectedIsolirRouterId,
            normal_pppoe_profile: isolirProfileForm.normal_pppoe_profile.trim() || 'default',
            isolir_pppoe_profile: isolirProfileForm.isolir_pppoe_profile.trim() || 'ISOLIR',
            isolir_address_list: isolirProfileForm.isolir_address_list.trim() || 'ISOLIR-STATIC',
            bypass_address_list: isolirProfileForm.bypass_address_list.trim() || 'BYPASS-ISOLIR',
            static_isolir_method: isolirProfileForm.static_isolir_method || 'firewall_address_list',
            isolir_billing_hosts: isolirProfileForm.isolir_billing_hosts.trim(),
          });
        }
      } catch {
        // Error handled by mutations
      }
    };

    return (
      <div className="space-y-6">
        <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4">
          <div>
            <h1 className="text-xl font-bold">Pengaturan &amp; Riwayat Isolir Otomatis</h1>
            <p className="text-xs text-slate-500 mt-0.5">
              Kelola metode isolir PPPoE (PPP Profile) dan IP Static (MikroTik Firewall Address List), masa tenggang, jam auto-isolir, dan log eksekusi.
            </p>
          </div>
          <Button
            variant="danger"
            size="sm"
            onClick={async () => {
              try {
                const res = await apiFetch<{ checked: number; isolatedCount: number; details?: string[] }>('/api/billing/isolir/run', {
                  method: 'POST',
                });
                setErrorMsg('');
                setNotice(`Auto-isolir dijalankan: ${res.checked} diperiksa, ${res.isolatedCount} diisolir.`);
                toast({
                  title: 'Eksekusi isolir selesai',
                  description: `${res.checked} pelanggan diperiksa, ${res.isolatedCount} berhasil diisolir.`,
                  variant: res.isolatedCount > 0 ? 'warning' : 'info',
                });
                void refetchIsolirLogs();
              } catch (err) {
                const msg = err instanceof Error ? err.message : 'Gagal menjalankan auto-isolir';
                setErrorMsg(msg);
                toast({ title: 'Gagal menjalankan isolir', description: msg, variant: 'error' });
              }
            }}
          >
            <Play className="h-3.5 w-3.5" /> Jalankan Isolir Sekarang
          </Button>
        </div>

        {notice && <div className="rounded border border-emerald-300 bg-emerald-50 dark:bg-emerald-950/30 px-4 py-2 text-xs">{notice}</div>}
        {errorMsg && <div className="rounded border border-red-300 bg-red-50 dark:bg-red-950/30 px-4 py-2 text-xs text-red-700 dark:text-red-300">{errorMsg}</div>}

        {/* Horizontal Underline Tabs */}
        <div className="border-b border-[#E9E2F0] dark:border-[#2B223D] flex items-center gap-6 overflow-x-auto">
          {[
            { id: 'settings' as const, label: 'Pengaturan & Log Isolir' },
            { id: 'queue' as const, label: 'Antrean & Janji Bayar' },
          ].map((tab) => {
            const isActive = isolirTab === tab.id;
            return (
              <button
                key={tab.id}
                type="button"
                onClick={() => setIsolirTab(tab.id)}
                className={`relative pb-3 text-xs sm:text-sm font-semibold whitespace-nowrap transition-colors cursor-pointer ${
                  isActive
                    ? 'text-[#7E22CE] dark:text-[#E9D5FF]'
                    : 'text-[#766B83] dark:text-[#9D8FB5] hover:text-[#241B32] dark:hover:text-white'
                }`}
              >
                {tab.label}
                {isActive && (
                  <span className="absolute inset-x-0 bottom-0 h-0.5 rounded-full bg-[#9333EA]" />
                )}
              </button>
            );
          })}
        </div>

        {isolirTab === 'queue' ? (
          <IsolirQueuePanel />
        ) : (
        <>
        <Panel className="p-5 space-y-4">
          <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3 border-b border-slate-200 dark:border-slate-800 pb-3">
            <div>
              <h2 className="text-sm font-semibold flex items-center gap-2">
                <Router className="h-4 w-4 text-[#9333EA]" />
                Konfigurasi Metode Isolir MikroTik (PPPoE &amp; IP Static)
              </h2>
              <p className="text-xs text-slate-500 mt-0.5">
                Pelanggan PPPoE menggunakan pergantian PPP Profile, sedangkan pelanggan IP Static menggunakan Firewall Address List (<span className="font-mono">ISOLIR-STATIC</span>) tanpa mengubah IP/gateway pelanggan.
              </p>
            </div>
            <div className="flex items-center gap-2">
              <Button
                variant="secondary"
                size="sm"
                disabled={!selectedIsolirRouterId || loadingPppProfiles}
                onClick={() => void handleRefreshProfiles()}
              >
                <RefreshCw className={`h-3.5 w-3.5 ${loadingPppProfiles ? 'animate-spin' : ''}`} />
                {loadingPppProfiles ? 'Memuat Profil...' : 'Refresh Profil MikroTik'}
              </Button>
            </div>
          </div>

          {routers.length === 0 ? (
            <div className="rounded-lg border border-amber-300 bg-amber-50 dark:bg-amber-950/30 p-3 text-xs text-amber-800 dark:text-amber-300">
              Belum ada router MikroTik yang terdaftar. Tambahkan router di menu <strong>Integrasi MikroTik</strong> terlebih dahulu.
            </div>
          ) : (
            <>
              <div className="grid grid-cols-1 lg:grid-cols-3 gap-3 text-xs">
                <div>
                  <label className="block mb-1 font-medium">Router MikroTik Aktif</label>
                  <Select
                    value={selectedIsolirRouterId ? String(selectedIsolirRouterId) : ''}
                    onChange={(e) => setSelectedIsolirRouterId(Number(e.target.value))}
                  >
                    {routers.map((r) => (
                      <option key={r.id} value={r.id}>
                        {r.name} ({r.host}:{r.api_port}) {r.is_default ? '· Default' : ''}
                      </option>
                    ))}
                  </Select>
                  {activeIsolirRouter && (
                    <div className="mt-1.5 flex flex-wrap items-center gap-2 text-[11px] text-slate-500">
                      <BillingStatusBadge status={activeIsolirRouter.status || 'OFFLINE'} />
                      <span>Identity: <strong className="text-slate-700 dark:text-slate-300">{pppProfilesData?.identity || activeIsolirRouter.identity || activeIsolirRouter.name}</strong></span>
                      <span className="font-mono">{activeIsolirRouter.host}:{activeIsolirRouter.api_port}</span>
                    </div>
                  )}
                </div>

                <div>
                  <label className="block mb-1 font-medium">Profil PPPoE Normal (Fallback)</label>
                  <Select
                    value={isolirProfileForm.normal_pppoe_profile}
                    onChange={(e) => setIsolirProfileForm((prev) => ({ ...prev, normal_pppoe_profile: e.target.value }))}
                  >
                    {!profileNamesSet.has(isolirProfileForm.normal_pppoe_profile) && isolirProfileForm.normal_pppoe_profile && (
                      <option value={isolirProfileForm.normal_pppoe_profile}>
                        {isolirProfileForm.normal_pppoe_profile} {pppProfilesData?.ok ? '(Tidak ditemukan di router!)' : '(Tersimpan)'}
                      </option>
                    )}
                    {!profileNamesSet.has('default') && isolirProfileForm.normal_pppoe_profile !== 'default' && (
                      <option value="default">default</option>
                    )}
                    {fetchedProfiles.map((p) => (
                      <option key={p.name} value={p.name}>
                        {p.name}
                        {p.rateLimit ? ` (${p.rateLimit})` : ''}
                      </option>
                    ))}
                  </Select>
                  <p className="mt-1 text-[11px] text-slate-500">
                    Digunakan jika profil asli pelanggan belum tercatat sebelum isolir.
                  </p>
                  {normalProfileMissingFromRouter && (
                    <p className="mt-1 text-[11px] text-amber-600 dark:text-amber-400">
                      Profil '{isolirProfileForm.normal_pppoe_profile}' tidak ada di /ppp/profile router ini.
                    </p>
                  )}
                </div>

                <div>
                  <label className="block mb-1 font-medium">Profil PPPoE Isolir</label>
                  <Select
                    value={isolirProfileForm.isolir_pppoe_profile}
                    onChange={(e) => setIsolirProfileForm((prev) => ({ ...prev, isolir_pppoe_profile: e.target.value }))}
                  >
                    {!isolirProfileForm.isolir_pppoe_profile && <option value="">-- Pilih Profil PPPoE Isolir --</option>}
                    {!profileNamesSet.has(isolirProfileForm.isolir_pppoe_profile) && isolirProfileForm.isolir_pppoe_profile && (
                      <option value={isolirProfileForm.isolir_pppoe_profile}>
                        {isolirProfileForm.isolir_pppoe_profile} {pppProfilesData?.ok ? '(Tidak ditemukan di router!)' : '(Tersimpan)'}
                      </option>
                    )}
                    {fetchedProfiles.map((p) => (
                      <option key={p.name} value={p.name}>
                        {p.name}
                        {p.rateLimit ? ` (${p.rateLimit})` : ''}
                      </option>
                    ))}
                  </Select>
                  <p className="mt-1 text-[11px] text-slate-500">
                    Profil ini akan dipasang ke secret PPPoE pelanggan saat status berubah menjadi terisolir.
                  </p>
                  {isolirProfileMissingFromRouter && (
                    <p className="mt-1 text-[11px] text-red-600 dark:text-red-400 font-medium">
                      Profil '{isolirProfileForm.isolir_pppoe_profile}' tidak ditemukan di MikroTik. Pilih profil yang tersedia dari dropdown.
                    </p>
                  )}
                </div>
              </div>

              {pppProfilesData && !pppProfilesData.ok && pppProfilesData.error && (
                <div className="rounded-lg border border-amber-300 bg-amber-50 dark:bg-amber-950/30 px-3 py-2 text-xs text-amber-800 dark:text-amber-300">
                  Tidak dapat membaca daftar profil live dari MikroTik ({pppProfilesData.error}). Menampilkan pilihan tersimpan; klik <strong>Refresh Profil MikroTik</strong> saat router terhubung.
                </div>
              )}

              {pppProfilesData?.ok && (
                <div className="text-[11px] text-emerald-700 dark:text-emerald-400">
                  Terhubung ke <strong>{pppProfilesData.identity || pppProfilesData.routerName}</strong> · {fetchedProfiles.length} profil PPPoE tersedia:{' '}
                  <span className="font-mono">{fetchedProfiles.map((p) => p.name).join(', ') || '-'}</span>
                </div>
              )}

              <div className="pt-4 mt-2 border-t border-slate-200 dark:border-slate-800 space-y-3">
                <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2">
                  <div>
                    <div className="text-xs font-semibold">Metode Isolir Pelanggan IP Static (MikroTik Firewall Address List)</div>
                    <p className="text-[11px] text-slate-500">
                      Hanya memblokir trafik forward dari <span className="font-mono">{isolirProfileForm.isolir_address_list || 'ISOLIR-STATIC'}</span> sambil tetap mengizinkan DNS, Address List pengecualian, dan host pembayaran. Rule administrator tidak tersentuh.
                    </p>
                  </div>
                  <div className="text-[11px] font-mono px-2.5 py-1 rounded bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-300 shrink-0">
                    PPPoE: PPP Profile · IP Static: Firewall Address List
                  </div>
                </div>

                <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-4 gap-3 text-xs">
                  <div>
                    <label className="block mb-1 font-medium">Metode Isolir IP Static</label>
                    <Select
                      value={isolirProfileForm.static_isolir_method}
                      onChange={(e) => setIsolirProfileForm((prev) => ({ ...prev, static_isolir_method: e.target.value }))}
                    >
                      <option value="firewall_address_list">MikroTik Firewall Address List</option>
                    </Select>
                  </div>
                  <div>
                    <label className="block mb-1 font-medium">Nama Address List Isolir</label>
                    <Input
                      value={isolirProfileForm.isolir_address_list}
                      onChange={(e) => setIsolirProfileForm((prev) => ({ ...prev, isolir_address_list: e.target.value }))}
                      placeholder="ISOLIR-STATIC"
                    />
                  </div>
                  <div>
                    <label className="block mb-1 font-medium">Nama Address List Pengecualian</label>
                    <Input
                      value={isolirProfileForm.bypass_address_list}
                      onChange={(e) => setIsolirProfileForm((prev) => ({ ...prev, bypass_address_list: e.target.value }))}
                      placeholder="BYPASS-ISOLIR"
                    />
                  </div>
                  <div>
                    <label className="block mb-1 font-medium">IP/CIDR Pembayaran &amp; Info Isolir Diizinkan</label>
                    <Input
                      value={isolirProfileForm.isolir_billing_hosts}
                      onChange={(e) => setIsolirProfileForm((prev) => ({ ...prev, isolir_billing_hosts: e.target.value }))}
                      placeholder="103.x.x.10, 192.168.10.2"
                    />
                  </div>
                </div>

                {firewallEnsureStatus && (
                  <div className="rounded-lg border border-emerald-300 bg-emerald-50 dark:bg-emerald-950/30 px-3 py-2 text-xs text-emerald-800 dark:text-emerald-300">
                    {firewallEnsureStatus}
                  </div>
                )}
              </div>

              <div className="flex flex-wrap items-center gap-2 pt-1">
                <Button
                  size="sm"
                  variant="secondary"
                  disabled={!selectedIsolirRouterId || saveIsolirProfilesMutation.isPending}
                  onClick={() => {
                    if (!selectedIsolirRouterId) return;
                    saveIsolirProfilesMutation.mutate({
                      router_id: selectedIsolirRouterId,
                      normal_pppoe_profile: isolirProfileForm.normal_pppoe_profile.trim() || 'default',
                      isolir_pppoe_profile: isolirProfileForm.isolir_pppoe_profile.trim() || 'ISOLIR',
                      isolir_address_list: isolirProfileForm.isolir_address_list.trim() || 'ISOLIR-STATIC',
                      bypass_address_list: isolirProfileForm.bypass_address_list.trim() || 'BYPASS-ISOLIR',
                      static_isolir_method: isolirProfileForm.static_isolir_method || 'firewall_address_list',
                      isolir_billing_hosts: isolirProfileForm.isolir_billing_hosts.trim(),
                    });
                  }}
                >
                  <Save className="h-3.5 w-3.5" />
                  {saveIsolirProfilesMutation.isPending ? 'Menyimpan...' : 'Simpan Konfigurasi Router & Isolir'}
                </Button>
                <Button
                  size="sm"
                  variant="secondary"
                  disabled={!selectedIsolirRouterId || ensureStaticFirewallMutation.isPending}
                  onClick={() => {
                    if (!selectedIsolirRouterId) return;
                    ensureStaticFirewallMutation.mutate(selectedIsolirRouterId);
                  }}
                >
                  <RefreshCw className={`h-3.5 w-3.5 ${ensureStaticFirewallMutation.isPending ? 'animate-spin' : ''}`} />
                  {ensureStaticFirewallMutation.isPending ? 'Menyiapkan Rule...' : 'Terapkan / Verifikasi Rule Firewall MikroTik'}
                </Button>
              </div>
            </>
          )}
        </Panel>

        {billForm && (
          <Panel className="p-5 space-y-4">
            <div className="text-sm font-semibold">Aturan &amp; Jadwal Auto-Isolir</div>
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3 text-xs">
              <div><label className="block mb-1 font-medium">Auto-Isolir Aktif</label><Select value={billForm.auto_isolir_enabled ? '1' : '0'} onChange={(e) => setBillForm({ ...billForm, auto_isolir_enabled: e.target.value === '1' })}><option value="1">Aktif</option><option value="0">Nonaktif</option></Select></div>
              <div><label className="block mb-1 font-medium">Masa Tenggang (Hari)</label><Input type="number" value={billForm.grace_period_days} onChange={(e) => setBillForm({ ...billForm, grace_period_days: Number(e.target.value) })} /></div>
              <div><label className="block mb-1 font-medium">Jam Eksekusi Isolir</label><Input type="time" value={billForm.isolir_hour} onChange={(e) => setBillForm({ ...billForm, isolir_hour: e.target.value })} /></div>
              <div><label className="block mb-1 font-medium">Auto Buka Isolir Setelah Lunas</label><Select value={billForm.auto_unisolir_enabled ? '1' : '0'} onChange={(e) => setBillForm({ ...billForm, auto_unisolir_enabled: e.target.value === '1' })}><option value="1">Otomatis Realtime</option><option value="0">Manual</option></Select></div>
              <div><label className="block mb-1 font-medium">Notifikasi Sebelum Isolir (Hari)</label><Input type="number" value={billForm.notify_before_isolir_days} onChange={(e) => setBillForm({ ...billForm, notify_before_isolir_days: Number(e.target.value) })} /></div>
              <div className="sm:col-span-3"><label className="block mb-1 font-medium">Daftar Hari Libur (JSON Array YYYY-MM-DD, cth: [&quot;2026-12-25&quot;])</label><Input value={billForm.holidays_json} onChange={(e) => setBillForm({ ...billForm, holidays_json: e.target.value })} /></div>
            </div>
            <Button
              size="sm"
              disabled={saveBillSettingsMutation.isPending || saveIsolirProfilesMutation.isPending}
              onClick={() => void handleSaveAllIsolirSettings()}
            >
              <Save className="h-3.5 w-3.5" /> Simpan Pengaturan Isolir
            </Button>
          </Panel>
        )}

        <Panel className="overflow-hidden">
          <div className="px-4 py-3 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between">
            <span className="text-sm font-semibold">Riwayat Eksekusi Isolir &amp; Pembukaan Isolir</span>
            <Button variant="ghost" size="sm" onClick={() => void refetchIsolirLogs()}>
              <RefreshCw className="h-3.5 w-3.5" /> Muat Ulang
            </Button>
          </div>
          <div className="overflow-x-auto">
            <table className="w-full text-xs">
              <thead>
                <tr className="border-b border-slate-200 dark:border-slate-800 text-slate-500">
                  <th className="p-3 text-left">Waktu</th>
                  <th className="p-3 text-left">Pelanggan, Tipe &amp; Target</th>
                  <th className="p-3 text-left">Router</th>
                  <th className="p-3 text-left">Tindakan &amp; Metode</th>
                  <th className="p-3 text-left">Perubahan</th>
                  <th className="p-3 text-left">Status</th>
                  <th className="p-3 text-left">Detail / Respon MikroTik</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                {isolirLogs.map((l) => {
                  const svcLabel =
                    l.service_type === 'static_ip'
                      ? 'IP Static'
                      : l.service_type === 'hotspot'
                        ? 'Hotspot'
                        : l.service_type === 'pppoe'
                          ? 'PPPoE'
                          : l.method === 'firewall_address_list' || l.method === 'static_address_list'
                            ? 'IP Static'
                            : 'PPPoE';
                  const methodLabel =
                    l.method === 'firewall_address_list' || l.method === 'static_address_list'
                      ? 'Firewall Address List'
                      : l.method === 'pppoe_profile'
                        ? 'PPP Profile'
                        : l.method;
                  return (
                    <tr key={l.id}>
                      <td className="p-3 font-mono whitespace-nowrap text-slate-500">{l.executed_at}</td>
                      <td className="p-3">
                        <div className="flex items-center gap-1.5 flex-wrap">
                          <span className="font-medium">{l.customer_name}</span>
                          <span className="font-mono text-slate-500">({l.customer_code})</span>
                          <span className="px-1.5 py-0.5 rounded bg-slate-100 dark:bg-slate-800 font-mono text-[10px]">
                            {svcLabel}
                          </span>
                        </div>
                        {l.ip_address && <div className="font-mono text-[11px] text-slate-500">IP: {l.ip_address}</div>}
                        {l.pppoe_username && <div className="font-mono text-[11px] text-slate-500">PPPoE: {l.pppoe_username}</div>}
                      </td>
                      <td className="p-3 whitespace-nowrap">{l.router_name || '-'}</td>
                      <td className="p-3 whitespace-nowrap">
                        <div className="font-mono">
                          {l.action === 'isolate' ? 'ISOLIR' : 'BUKA ISOLIR'} ({l.trigger_type === 'auto' ? 'otomatis' : 'manual'})
                        </div>
                        <div className="text-[11px] text-slate-500">{methodLabel}</div>
                      </td>
                      <td className="p-3 font-mono whitespace-nowrap">
                        {l.previous_profile || l.target_profile ? (
                          <span>{l.previous_profile || '-'} → {l.target_profile || '-'}</span>
                        ) : (
                          <span className="text-slate-400">{l.method}</span>
                        )}
                      </td>
                      <td className="p-3"><BillingStatusBadge status={l.status} /></td>
                      <td className="p-3 max-w-md">
                        <div>{l.reason}</div>
                        <div className={`text-[11px] mt-0.5 ${l.status === 'success' ? 'text-slate-500' : 'text-red-600 dark:text-red-400'}`}>
                          {l.details}
                        </div>
                      </td>
                    </tr>
                  );
                })}
                {isolirLogs.length === 0 && (
                  <tr>
                    <td colSpan={7} className="p-6 text-center text-slate-500">
                      Belum ada riwayat eksekusi isolir.
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>
        </Panel>
        </>
        )}
      </div>
    );
  }

  if (section === 'branding') {
    return (
      <div className="space-y-6 max-w-5xl">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h1 className="text-xl font-bold">Profil Bisnis, Logo, Nama Billing &amp; Footer</h1>
            <p className="text-xs text-slate-500 mt-0.5">
              Atur nama sistem billing, logo perusahaan, kontak WhatsApp/email, alamat kantor, serta teks footer aplikasi dan invoice PDF.
            </p>
          </div>
          <Button
            size="sm"
            onClick={() => saveBrandingMutation.mutate()}
            disabled={saveBrandingMutation.isPending}
          >
            <Save className="h-3.5 w-3.5" />
            {saveBrandingMutation.isPending ? 'Menyimpan...' : 'Simpan Profil & Footer'}
          </Button>
        </div>

        {notice && <div className="rounded border border-emerald-300 bg-emerald-50 dark:bg-emerald-950/30 px-4 py-2 text-xs">{notice}</div>}
        {errorMsg && <div className="rounded border border-red-300 bg-red-50 dark:bg-red-950/30 px-4 py-2 text-xs">{errorMsg}</div>}

        <div className="grid grid-cols-1 lg:grid-cols-3 gap-5">
          <Panel className="lg:col-span-2 p-5 space-y-4">
            <h3 className="text-sm font-semibold">Identitas Bisnis &amp; Kontak</h3>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs">
              <div>
                <label className="block mb-1 font-medium">Nama Billing (Menu &amp; Header)</label>
                <Input
                  value={brandingForm.billing_title}
                  onChange={(e) => setBrandingForm({ ...brandingForm, billing_title: e.target.value })}
                  placeholder="Contoh: Khalifa Billing"
                />
              </div>
              <div>
                <label className="block mb-1 font-medium">Nama Bisnis / ISP *</label>
                <Input
                  value={brandingForm.isp_name}
                  onChange={(e) => setBrandingForm({ ...brandingForm, isp_name: e.target.value })}
                  placeholder="Contoh: Khalifa Network"
                />
              </div>
              <div>
                <label className="block mb-1 font-medium">No. WhatsApp / Telepon Bisnis</label>
                <Input
                  value={brandingForm.isp_phone}
                  onChange={(e) => setBrandingForm({ ...brandingForm, isp_phone: e.target.value })}
                  placeholder="Contoh: 0812-3456-7890"
                />
              </div>
              <div>
                <label className="block mb-1 font-medium">Email Bisnis</label>
                <Input
                  type="email"
                  value={brandingForm.isp_email}
                  onChange={(e) => setBrandingForm({ ...brandingForm, isp_email: e.target.value })}
                  placeholder="Contoh: billing@bisnisanda.id"
                />
              </div>
              <div className="sm:col-span-2">
                <label className="block mb-1 font-medium">Alamat Lengkap Bisnis</label>
                <textarea
                  rows={2}
                  value={brandingForm.isp_address}
                  onChange={(e) => setBrandingForm({ ...brandingForm, isp_address: e.target.value })}
                  placeholder="Jl. Raya Telekomunikasi No. 10, Kota..."
                  className="w-full rounded-md border border-slate-300 dark:border-slate-700 bg-white dark:bg-[#0B111E] px-3 py-2 text-xs"
                />
              </div>
              <div className="sm:col-span-2">
                <label className="block mb-1 font-medium">Teks Footer (Aplikasi, Halaman Login &amp; Invoice/Kwitansi PDF)</label>
                <Input
                  value={brandingForm.footer_text}
                  onChange={(e) => setBrandingForm({ ...brandingForm, footer_text: e.target.value })}
                  placeholder="Contoh: PT Khalifa Network Indonesia · Layanan Bantuan WA 0812-0000-0000"
                />
              </div>
            </div>

            <div className="pt-3 border-t border-slate-200 dark:border-slate-800 space-y-3 text-xs">
              <div className="font-semibold">Logo Bisnis (PNG / JPG / WebP / SVG, maks 2 MB)</div>
              <div className="flex flex-wrap items-center gap-4">
                <div className="h-16 w-16 rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-100 dark:bg-[#0B152A] flex items-center justify-center overflow-hidden shrink-0">
                  {brandingForm.isp_logo_data_url ? (
                    <img
                      src={brandingForm.isp_logo_data_url}
                      alt="Logo Bisnis"
                      className="h-full w-full object-contain bg-white"
                    />
                  ) : (
                    <span className="text-[11px] text-slate-400">Belum ada</span>
                  )}
                </div>
                <div className="space-y-2">
                  <div className="flex flex-wrap items-center gap-2">
                    <label className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-md border border-slate-300 dark:border-slate-700 bg-white dark:bg-[#0B111E] hover:bg-slate-50 dark:hover:bg-slate-800 cursor-pointer font-medium">
                      <Upload className="h-3.5 w-3.5" />
                      <span>Upload Logo Bisnis</span>
                      <input
                        type="file"
                        accept="image/png,image/jpeg,image/webp,image/svg+xml"
                        className="hidden"
                        onChange={(e) => {
                          const file = e.target.files?.[0];
                          if (!file) return;
                          if (file.size > 2 * 1024 * 1024) {
                            setErrorMsg('Ukuran file logo maksimal 2 MB.');
                            return;
                          }
                          setErrorMsg('');
                          const reader = new FileReader();
                          reader.onload = () => {
                            if (typeof reader.result === 'string') {
                              setBrandingForm((prev) => ({ ...prev, isp_logo_data_url: reader.result as string }));
                            }
                          };
                          reader.readAsDataURL(file);
                        }}
                      />
                    </label>
                    {brandingForm.isp_logo_data_url && (
                      <Button
                        variant="ghost"
                        size="sm"
                        onClick={() => setBrandingForm((prev) => ({ ...prev, isp_logo_data_url: '' }))}
                      >
                        <Trash2 className="h-3.5 w-3.5 text-red-500" /> Hapus Logo
                      </Button>
                    )}
                  </div>
                  <p className="text-[11px] text-slate-500">
                    Logo tampil otomatis di sidebar, halaman login, header invoice PDF, dan kwitansi pembayaran.
                  </p>
                </div>
              </div>
            </div>
          </Panel>

          {/* Live Preview */}
          <Panel className="p-5 space-y-4">
            <h3 className="text-sm font-semibold">Pratinjau Tampilan</h3>

            <div className="space-y-1.5 text-xs">
              <div className="text-[11px] text-slate-500">Header Sidebar</div>
              <div className="rounded-lg bg-[#0B152A] p-3 border border-[#172542] flex items-center gap-2.5">
                <div className="h-9 w-9 rounded-lg bg-gradient-to-br from-sky-400 to-blue-600 flex items-center justify-center shrink-0 overflow-hidden">
                  {brandingForm.isp_logo_data_url ? (
                    <img src={brandingForm.isp_logo_data_url} alt="Preview" className="h-full w-full object-cover bg-white" />
                  ) : (
                    <span className="text-white font-bold text-sm">{(brandingForm.isp_name || 'K').charAt(0).toUpperCase()}</span>
                  )}
                </div>
                <div className="min-w-0 leading-tight">
                  <div className="text-sm font-bold text-white truncate">{brandingForm.isp_name || 'Khalifa Network'}</div>
                  <div className="text-[11px] text-sky-300/80 truncate">{brandingForm.billing_title || 'Khalifa Billing'}</div>
                </div>
              </div>
            </div>

            <div className="space-y-1.5 text-xs">
              <div className="text-[11px] text-slate-500">Header Invoice PDF</div>
              <div className="rounded-lg bg-[#0B152A] text-white p-3.5 space-y-1">
                <div className="font-bold text-sm truncate">{brandingForm.isp_name || 'Khalifa Network'}</div>
                <div className="text-[11px] text-slate-300 line-clamp-2">{brandingForm.isp_address || 'Alamat belum diisi'}</div>
                <div className="text-[11px] text-sky-300">
                  WA: {brandingForm.isp_phone || '-'} · {brandingForm.isp_email || '-'}
                </div>
              </div>
            </div>

            <div className="space-y-1.5 text-xs">
              <div className="text-[11px] text-slate-500">Footer Aplikasi &amp; PDF</div>
              <div className="rounded-md border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-[#0B111E] px-3 py-2 text-[11px] text-slate-600 dark:text-slate-400">
                {brandingForm.footer_text || 'Footer belum diisi'}
              </div>
            </div>
          </Panel>
        </div>

        <DefaultThemeSettingsPanel
          serverDefaultTheme={
            isValidThemePreset(brandingData?.default_theme) ? brandingData.default_theme : 'light'
          }
        />
      </div>
    );
  }

  if (section === 'system') {
    return (
      <div className="space-y-6">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h1 className="text-xl font-bold">Pengaturan Sistem, Tema Default &amp; Hak Akses (RBAC)</h1>
            <p className="text-xs text-slate-500 mt-0.5">Kelola tema default tampilan, identitas bisnis, nama billing, footer, serta hak akses role pengguna.</p>
          </div>
          <Button variant="secondary" size="sm" onClick={() => setActiveNav('billing-set-branding')}>
            Buka Halaman Khusus Profil Bisnis &amp; Logo
          </Button>
        </div>

        {notice && <div className="rounded border border-emerald-300 bg-emerald-50 dark:bg-emerald-950/30 px-4 py-2 text-xs">{notice}</div>}

        <DefaultThemeSettingsPanel
          serverDefaultTheme={
            isValidThemePreset(brandingData?.default_theme) ? brandingData.default_theme : 'light'
          }
        />

        {billForm && (
          <Panel className="p-5 space-y-4">
            <h3 className="text-sm font-semibold">Profil Bisnis, Nama Billing &amp; Footer</h3>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs">
              <div><label className="block mb-1 font-medium">Nama Billing</label><Input value={billForm.billing_title || ''} onChange={(e) => setBillForm({ ...billForm, billing_title: e.target.value })} /></div>
              <div><label className="block mb-1 font-medium">Nama Bisnis / ISP</label><Input value={billForm.isp_name} onChange={(e) => setBillForm({ ...billForm, isp_name: e.target.value })} /></div>
              <div><label className="block mb-1 font-medium">No. WhatsApp / Telepon</label><Input value={billForm.isp_phone} onChange={(e) => setBillForm({ ...billForm, isp_phone: e.target.value })} /></div>
              <div><label className="block mb-1 font-medium">Email Bisnis</label><Input value={billForm.isp_email} onChange={(e) => setBillForm({ ...billForm, isp_email: e.target.value })} /></div>
              <div className="sm:col-span-2"><label className="block mb-1 font-medium">Alamat Kantor</label><Input value={billForm.isp_address} onChange={(e) => setBillForm({ ...billForm, isp_address: e.target.value })} /></div>
              <div className="sm:col-span-2"><label className="block mb-1 font-medium">Teks Footer</label><Input value={billForm.footer_text || ''} onChange={(e) => setBillForm({ ...billForm, footer_text: e.target.value })} /></div>
              <div className="sm:col-span-2">
                <label className="block mb-1 font-medium">Logo Bisnis (PNG/JPG untuk Sidebar &amp; Invoice PDF)</label>
                <input
                  type="file"
                  accept="image/*"
                  onChange={(e) => {
                    const file = e.target.files?.[0];
                    if (!file) return;
                    const reader = new FileReader();
                    reader.onload = () => {
                      if (typeof reader.result === 'string') setBillForm({ ...billForm, isp_logo_data_url: reader.result });
                    };
                    reader.readAsDataURL(file);
                  }}
                  className="text-xs"
                />
              </div>
            </div>
            <Button size="sm" onClick={() => saveBillSettingsMutation.mutate(billForm)}>
              <Save className="h-3.5 w-3.5" /> Simpan Profil Perusahaan
            </Button>
          </Panel>
        )}

        {portalSettings && (
          <Panel className="p-5 space-y-3">
            <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
              <div>
                <h3 className="text-sm font-semibold">Mode Autentikasi Portal Pelanggan (/portal)</h3>
                <p className="text-xs text-slate-500 mt-0.5">
                  Tentukan metode login pelanggan pada halaman mandiri <span className="font-mono">/portal</span> atau kelola tampilan, pengumuman &amp; fitur di Editor Portal Pelanggan.
                </p>
              </div>
              <div className="flex flex-wrap items-center gap-2">
                <Select
                  value={portalSettings.auth_mode}
                  onChange={async (e) => {
                    const nextMode = e.target.value;
                    await apiFetch('/api/billing/portal-settings', {
                      method: 'PUT',
                      body: JSON.stringify({ auth_mode: nextMode }),
                    });
                    setNotice(`Mode login Portal Pelanggan diubah ke: ${nextMode}`);
                    void refetchPortalSettings();
                  }}
                  className="w-56 text-xs"
                >
                  <option value="pin_or_otp">PIN atau OTP WhatsApp (Fleksibel)</option>
                  <option value="pin_only">Hanya PIN</option>
                  <option value="otp_only">Hanya OTP WhatsApp</option>
                </Select>
                <Button variant="secondary" size="sm" onClick={() => setActiveNav('billing-set-portal')}>
                  Edit Portal Pelanggan
                </Button>
              </div>
            </div>
          </Panel>
        )}

        {rbacData && (
          <Panel className="p-5 space-y-4">
            <div className="flex items-center justify-between">
              <h3 className="text-sm font-semibold">Matriks Hak Akses Role (RBAC)</h3>
              <Button variant="secondary" size="sm" onClick={() => setActiveNav('admin')}>Kelola User &amp; Audit Log</Button>
            </div>
            <div className="overflow-x-auto">
              <table className="w-full text-xs">
                <thead>
                  <tr className="border-b border-slate-200 dark:border-slate-800 text-slate-500">
                    <th className="p-2 text-left">Permission</th>
                    {rbacData.roles.map((r) => (
                      <th key={r.id} className="p-2 text-center font-mono">{r.name}</th>
                    ))}
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                  {rbacData.permissions.map((perm) => (
                    <tr key={perm.id}>
                      <td className="p-2">
                        <div className="font-mono font-medium">{perm.code}</div>
                        <div className="text-[11px] text-slate-500">{perm.description}</div>
                      </td>
                      {rbacData.roles.map((r) => {
                        const checked = r.permissionIds.includes(perm.id);
                        return (
                          <td key={r.id} className="p-2 text-center">
                            <input
                              type="checkbox"
                              checked={checked}
                              disabled={r.name === 'super_admin'}
                              onChange={async () => {
                                const nextIds = checked
                                  ? r.permissionIds.filter((id) => id !== perm.id)
                                  : [...r.permissionIds, perm.id];
                                await apiFetch(`/api/billing/rbac/roles/${r.id}/permissions`, {
                                  method: 'PUT',
                                  body: JSON.stringify({ permissionIds: nextIds }),
                                });
                                void refetchRbac();
                              }}
                            />
                          </td>
                        );
                      })}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </Panel>
        )}
      </div>
    );
  }

  if (section === 'backup') {
    return (
      <div className="space-y-6">
        <div className="flex items-center justify-between">
          <div>
            <h1 className="text-xl font-bold">Backup &amp; Restore Database</h1>
            <p className="text-xs text-slate-500 mt-0.5">Buat cadangan snapshot penuh data operasional ISP dan pulihkan kapan saja.</p>
          </div>
          <Button
            size="sm"
            onClick={async () => {
              await apiFetch('/api/billing/backups', { method: 'POST' });
              setNotice('Backup manual berhasil dibuat.');
              void refetchBackups();
            }}
          >
            <Database className="h-3.5 w-3.5" /> Buat Backup Sekarang
          </Button>
        </div>

        {notice && <div className="rounded border border-emerald-300 bg-emerald-50 dark:bg-emerald-950/30 px-4 py-2 text-xs">{notice}</div>}

        <TelegramBackupScheduleCard />

        <Panel className="p-5 space-y-3">
          <h3 className="text-sm font-semibold">Restore dari File Backup (.json)</h3>
          <input
            type="file"
            accept=".json"
            onChange={async (e) => {
              const file = e.target.files?.[0];
              if (!file) return;
              const text = await file.text();
              const parsed = JSON.parse(text) as { tables?: Record<string, unknown> };
              const res = await apiFetch<{ restoredPackages: number; restoredCustomers: number }>('/api/billing/backups/restore', {
                method: 'POST',
                body: JSON.stringify({ tables: parsed.tables }),
              });
              setNotice(`Restore berhasil: ${res.restoredPackages} paket, ${res.restoredCustomers} pelanggan dipulihkan.`);
            }}
            className="text-xs"
          />
        </Panel>

        <Panel className="overflow-hidden">
          <table className="w-full text-xs">
            <thead><tr className="border-b border-slate-200 dark:border-slate-800 text-slate-500"><th className="p-3 text-left">Nama File</th><th className="p-3 text-left">Tipe</th><th className="p-3 text-right">Ukuran</th><th className="p-3 text-left">Dibuat Oleh</th><th className="p-3 text-right">Aksi</th></tr></thead>
            <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
              {backups.map((b) => (
                <tr key={b.id}>
                  <td className="p-3 font-mono">{b.backup_name}</td>
                  <td className="p-3 font-mono">{b.backup_type}</td>
                  <td className="p-3 text-right font-mono">{Math.round(b.size_bytes / 1024)} KB</td>
                  <td className="p-3">{b.created_by} · {b.created_at}</td>
                  <td className="p-3 text-right">
                    <Button
                      variant="secondary"
                      size="sm"
                      onClick={async () => {
                        const token = useAppStore.getState().token;
                        const resp = await fetch(`/api/billing/backups/${b.id}/download`, {
                          headers: token ? { Authorization: `Bearer ${token}` } : {},
                        });
                        const blob = await resp.blob();
                        const url = URL.createObjectURL(blob);
                        const a = document.createElement('a');
                        a.href = url;
                        a.download = b.backup_name;
                        a.click();
                        URL.revokeObjectURL(url);
                      }}
                    >
                      <Download className="h-3.5 w-3.5" /> Unduh
                    </Button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </Panel>
      </div>
    );
  }

  if (section === 'update') {
    const handleCheckUpdates = async () => {
      setCheckingUpdates(true);
      setErrorMsg('');
      setNotice('');
      try {
        const res = await apiFetch<NonNullable<typeof updateCheckRes>>('/api/system/update/check', {
          method: 'POST',
        });
        setUpdateCheckRes(res);
      } catch (err) {
        setErrorMsg(err instanceof Error ? err.message : 'Gagal mengecek pembaruan');
      } finally {
        setCheckingUpdates(false);
      }
    };

    const handleApplyUpdate = async () => {
      setApplyingUpdate(true);
      setErrorMsg('');
      setNotice('');
      setApplyLogs(['Memulai proses backup & pembaruan aplikasi...']);
      try {
        const res = await apiFetch<{
          ok: boolean;
          steps: string[];
          backupFile: string | null;
          previousCommit: string;
          newCommit: string;
          restartRecommended: boolean;
          error?: string;
        }>('/api/system/update/apply', {
          method: 'POST',
          body: JSON.stringify({
            createBackup: updateBackupFirst,
            forceResetLocal: updateForceReset,
          }),
        });
        setApplyLogs(res.steps || []);
        if (res.ok) {
          setNotice(
            `Update selesai (${res.previousCommit} -> ${res.newCommit}). Silakan klik Restart Layanan Server untuk menerapkan perubahan.`
          );
          void refetchUpdateStatus();
        } else {
          setErrorMsg(res.error || 'Proses update gagal');
        }
      } catch (err) {
        const msg = err instanceof Error ? err.message : 'Gagal menjalankan update';
        setErrorMsg(msg);
        setApplyLogs((prev) => [...prev, `ERROR: ${msg}`]);
      } finally {
        setApplyingUpdate(false);
      }
    };

    const handleRestartService = async () => {
      setRestartingServer(true);
      setErrorMsg('');
      try {
        const res = await apiFetch<{ ok: boolean; restarting: boolean; message: string }>('/api/system/update/restart', {
          method: 'POST',
        });
        setNotice(res.message);
        if (res.restarting) {
          let attempts = 0;
          const timer = setInterval(async () => {
            attempts++;
            try {
              const health = await fetch('/api/health');
              if (health.ok) {
                clearInterval(timer);
                setRestartingServer(false);
                setNotice('Layanan server kembali online!');
                void refetchUpdateStatus();
              }
            } catch {
              if (attempts > 30) {
                clearInterval(timer);
                setRestartingServer(false);
              }
            }
          }, 1500);
        } else {
          setRestartingServer(false);
        }
      } catch (err) {
        setRestartingServer(false);
        setErrorMsg(err instanceof Error ? err.message : 'Gagal merestart server');
      }
    };

    return (
      <div className="space-y-6 max-w-5xl">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h1 className="text-xl font-bold">Pembaruan Aplikasi (App Updater)</h1>
            <p className="text-xs text-slate-500 mt-0.5">
              Cek pembaruan dari Git repository, buat backup otomatis sebelum update, build ulang aplikasi, dan restart layanan Ubuntu.
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <Button variant="secondary" size="sm" onClick={() => void handleCheckUpdates()} disabled={checkingUpdates}>
              <RefreshCw className={`h-3.5 w-3.5 ${checkingUpdates ? 'animate-spin' : ''}`} />
              {checkingUpdates ? 'Mengecek...' : 'Cek Pembaruan'}
            </Button>
            {isSuperAdmin && (
              <Button
                variant="secondary"
                size="sm"
                onClick={() => void handleRestartService()}
                disabled={restartingServer}
              >
                <Play className="h-3.5 w-3.5" />
                {restartingServer ? 'Merestart...' : 'Restart Layanan'}
              </Button>
            )}
          </div>
        </div>

        {notice && <div className="rounded border border-emerald-300 bg-emerald-50 dark:bg-emerald-950/30 px-4 py-2 text-xs">{notice}</div>}
        {errorMsg && <div className="rounded border border-red-300 bg-red-50 dark:bg-red-950/30 px-4 py-2 text-xs">{errorMsg}</div>}

        {/* Current Runtime & Version Info */}
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
          <Panel className="p-4 space-y-1">
            <div className="text-[11px] text-slate-500">Versi Aplikasi</div>
            <div className="text-base font-bold font-mono">v{updateStatus?.appVersion || '1.0.0'}</div>
            <div className="text-[11px] text-slate-400 truncate">{updateStatus?.appName || 'khalifa-netwatch-billing'}</div>
          </Panel>
          <Panel className="p-4 space-y-1">
            <div className="text-[11px] text-slate-500">Git Commit / Branch</div>
            <div className="text-base font-bold font-mono">
              {updateStatus?.isGitRepo ? `${updateStatus.git?.branch} (${updateStatus.git?.currentCommitShort})` : 'Non-Git Mode'}
            </div>
            <div className="text-[11px] text-slate-400 truncate">
              {updateStatus?.git?.currentCommitMessage || 'Gunakan repository Git atau scripts/update.sh'}
            </div>
          </Panel>
          <Panel className="p-4 space-y-1">
            <div className="text-[11px] text-slate-500">Runtime Server</div>
            <div className="text-base font-bold font-mono">Node {updateStatus?.nodeVersion || '-'}</div>
            <div className="text-[11px] text-slate-400 truncate">
              Port {updateStatus?.activePort || 2999} · DB {updateStatus?.dbEngine?.toUpperCase() || 'SQLITE'}
            </div>
          </Panel>
          <Panel className="p-4 space-y-1">
            <div className="text-[11px] text-slate-500">Status Update Terakhir</div>
            <div className="text-base font-bold font-mono">
              {updateStatus?.lastUpdate ? updateStatus.lastUpdate.status.toUpperCase() : 'BELUM ADA'}
            </div>
            <div className="text-[11px] text-slate-400 truncate">
              {updateStatus?.lastUpdate?.at ? new Date(updateStatus.lastUpdate.at).toLocaleString('id-ID') : 'Belum pernah dijalankan'}
            </div>
          </Panel>
        </div>

        {/* Git Source Config */}
        <Panel className="p-5 space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <h3 className="text-sm font-semibold">Sumber Repository Pembaruan (Git)</h3>
              <p className="text-xs text-slate-500">
                Hubungkan folder aplikasi di server Ubuntu dengan URL repository Git Anda agar dapat cek &amp; tarik pembaruan langsung dari web.
              </p>
            </div>
            <BillingStatusBadge status={updateStatus?.isGitRepo ? 'active' : 'inactive'} />
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 text-xs">
            <div className="sm:col-span-2">
              <label className="block mb-1 font-medium">URL Repository Git (HTTPS / SSH)</label>
              <Input
                value={updateRepoUrl}
                onChange={(e) => setUpdateRepoUrl(e.target.value)}
                placeholder="https://github.com/organisasi/khalifa-netwatch-billing.git"
                disabled={!isSuperAdmin}
              />
            </div>
            <div>
              <label className="block mb-1 font-medium">Branch Target</label>
              <Input
                value={updateBranch}
                onChange={(e) => setUpdateBranch(e.target.value)}
                placeholder="main"
                disabled={!isSuperAdmin}
              />
            </div>
          </div>

          {isSuperAdmin && (
            <div className="flex flex-wrap gap-2">
              <Button
                size="sm"
                variant="secondary"
                onClick={async () => {
                  setErrorMsg('');
                  try {
                    await apiFetch('/api/system/update/config', {
                      method: 'PUT',
                      body: JSON.stringify({ repoUrl: updateRepoUrl, branch: updateBranch }),
                    });
                    setNotice('Konfigurasi repository update disimpan.');
                    void refetchUpdateStatus();
                  } catch (err) {
                    setErrorMsg(err instanceof Error ? err.message : 'Gagal menyimpan konfigurasi');
                  }
                }}
              >
                <Save className="h-3.5 w-3.5" /> Simpan Konfigurasi
              </Button>
              {!updateStatus?.isGitRepo && (
                <Button
                  size="sm"
                  onClick={async () => {
                    setErrorMsg('');
                    try {
                      await apiFetch('/api/system/update/init-git', {
                        method: 'POST',
                        body: JSON.stringify({ repoUrl: updateRepoUrl, branch: updateBranch }),
                      });
                      setNotice('Repository Git berhasil dihubungkan ke server.');
                      void refetchUpdateStatus();
                    } catch (err) {
                      setErrorMsg(err instanceof Error ? err.message : 'Gagal inisialisasi Git');
                    }
                  }}
                >
                  Hubungkan Folder ke Git Origin
                </Button>
              )}
            </div>
          )}
        </Panel>

        {/* Check Results & Execute Update */}
        <Panel className="p-5 space-y-4">
          <h3 className="text-sm font-semibold">Eksekusi Pembaruan Aplikasi</h3>

          {updateCheckRes && (
            <div
              className={`rounded-md border p-3.5 text-xs space-y-2 ${
                updateCheckRes.error
                  ? 'border-amber-300 bg-amber-50 dark:bg-amber-950/30'
                  : updateCheckRes.hasUpdates
                    ? 'border-sky-300 bg-sky-50 dark:bg-sky-950/30'
                    : 'border-emerald-300 bg-emerald-50 dark:bg-emerald-950/30'
              }`}
            >
              {updateCheckRes.error ? (
                <div className="text-amber-800 dark:text-amber-300">{updateCheckRes.error}</div>
              ) : updateCheckRes.hasUpdates ? (
                <>
                  <div className="font-bold text-sky-700 dark:text-sky-300">
                    Tersedia {updateCheckRes.behindCount} pembaruan baru ({updateCheckRes.currentCommit} → {updateCheckRes.remoteCommit})
                  </div>
                  <ul className="space-y-1 font-mono text-[11px] max-h-40 overflow-y-auto">
                    {updateCheckRes.commits.map((c) => (
                      <li key={c.hash}>
                        <span className="text-sky-600 dark:text-sky-400">{c.hash}</span> — {c.message}
                      </li>
                    ))}
                  </ul>
                </>
              ) : (
                <div className="font-semibold text-emerald-700 dark:text-emerald-300">
                  Aplikasi sudah menggunakan versi terbaru pada branch {updateCheckRes.branch} ({updateCheckRes.currentCommit}).
                </div>
              )}
            </div>
          )}

          <div className="flex flex-wrap items-center gap-5 text-xs">
            <label className="flex items-center gap-2 cursor-pointer">
              <input
                type="checkbox"
                checked={updateBackupFirst}
                onChange={(e) => setUpdateBackupFirst(e.target.checked)}
                disabled={!isSuperAdmin}
              />
              <span>Buat backup otomatis database sebelum update (disarankan)</span>
            </label>
            <label className="flex items-center gap-2 cursor-pointer">
              <input
                type="checkbox"
                checked={updateForceReset}
                onChange={(e) => setUpdateForceReset(e.target.checked)}
                disabled={!isSuperAdmin}
              />
              <span>Reset perubahan file tracked lokal jika ada konflik</span>
            </label>
          </div>

          {isSuperAdmin && (
            <div className="flex flex-wrap items-center gap-3">
              <Button
                size="sm"
                onClick={() => void handleApplyUpdate()}
                disabled={applyingUpdate || !updateStatus?.isGitRepo}
              >
                <RefreshCw className={`h-3.5 w-3.5 ${applyingUpdate ? 'animate-spin' : ''}`} />
                {applyingUpdate ? 'Sedang Memperbarui...' : 'Backup & Update Aplikasi Sekarang'}
              </Button>
              {!updateStatus?.isGitRepo && (
                <span className="text-[11px] text-slate-500">
                  Tombol aktif setelah folder dihubungkan ke Git repository atau gunakan CLI <code className="font-mono">bash scripts/update.sh</code>.
                </span>
              )}
            </div>
          )}

          {(applyLogs.length > 0 || updateStatus?.lastUpdate?.log) && (
            <div className="space-y-1">
              <div className="text-[11px] font-semibold text-slate-500">Log Eksekusi Update</div>
              <pre className="rounded-md bg-slate-950 text-slate-100 p-3 text-[11px] font-mono overflow-x-auto max-h-60 whitespace-pre-wrap">
                {applyLogs.length > 0 ? applyLogs.join('\n') : updateStatus?.lastUpdate?.log}
              </pre>
            </div>
          )}
        </Panel>

        {/* Ubuntu CLI Update Reference */}
        <Panel className="p-5 space-y-3 text-xs">
          <h3 className="text-sm font-semibold">Update Manual via Terminal Ubuntu (CLI / Offline Archive)</h3>
          <p className="text-slate-500">
            Jika server lokal Ubuntu menggunakan arsip <code className="font-mono">.tar.gz</code> / <code className="font-mono">.zip</code> atau ingin memperbarui via SSH tanpa antarmuka web, jalankan perintah berikut di direktori instalasi:
          </p>
          <pre className="rounded-md bg-slate-950 text-emerald-300 p-3 text-[11px] font-mono overflow-x-auto">
{`# Update otomatis via Git + Backup DB + Build + Restart Service
sudo bash scripts/update.sh

# Atau update dari file rilis offline (.tar.gz) tanpa internet/Git
sudo bash scripts/update.sh /tmp/khalifa-release-baru.tar.gz`}
          </pre>
        </Panel>
      </div>
    );
  }

  if (section === 'hapus-data') {
    if (!isSuperAdmin) {
      return (
        <Panel className="p-8 text-center space-y-2">
          <AlertTriangle className="h-8 w-8 text-red-500 mx-auto" />
          <h2 className="text-base font-bold">Akses Terbatas — Khusus Super Admin</h2>
          <p className="text-xs text-slate-500">Modul penghapusan data hanya tersedia bagi akun dengan role Super Admin.</p>
        </Panel>
      );
    }

    return (
      <div className="space-y-6 max-w-3xl">
        <div>
          <h1 className="text-xl font-bold text-red-600 dark:text-red-400">Hapus Data Operasional (Super Admin)</h1>
          <p className="text-xs text-slate-500 mt-0.5">
            Sistem otomatis membuat backup snapshot sebelum eksekusi &amp; menggunakan soft-delete untuk menjaga integritas audit keuangan.
          </p>
        </div>

        {notice && <div className="rounded border border-emerald-300 bg-emerald-50 dark:bg-emerald-950/30 px-4 py-2 text-xs">{notice}</div>}
        {errorMsg && <div className="rounded border border-red-300 bg-red-50 dark:bg-red-950/30 px-4 py-2 text-xs">{errorMsg}</div>}

        <Panel className="p-5 space-y-4">
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs">
            <div>
              <label className="block mb-1 font-medium">Target Data yang Dihapus</label>
              <Select
                value={delTarget}
                onChange={(e) => {
                  setDelTarget(e.target.value as typeof delTarget);
                  setDelPreview(null);
                }}
              >
                <option value="invoices_by_period">Hapus Invoice Berdasarkan Periode</option>
                <option value="payments_by_period">Batalkan/Hapus Pembayaran Berdasarkan Periode</option>
                <option value="customer_single">Hapus Data Pelanggan (by ID)</option>
                <option value="payment_single">Batalkan/Hapus Transaksi Pembayaran (by ID)</option>
                <option value="whatsapp_history">Hapus Seluruh Riwayat Pesan WhatsApp</option>
              </Select>
            </div>

            {(delTarget === 'invoices_by_period' || delTarget === 'payments_by_period') && (
              <div>
                <label className="block mb-1 font-medium">Periode (YYYY-MM)</label>
                <Input type="month" value={delPeriod} onChange={(e) => setDelPeriod(e.target.value)} />
              </div>
            )}

            {(delTarget === 'customer_single' || delTarget === 'payment_single') && (
              <div>
                <label className="block mb-1 font-medium">ID Record</label>
                <Input type="number" value={delSpecificId} onChange={(e) => setDelSpecificId(e.target.value)} placeholder="Contoh: 12" />
              </div>
            )}
          </div>

          <Button
            variant="secondary"
            size="sm"
            onClick={async () => {
              setErrorMsg('');
              try {
                const res = await apiFetch<{ affectedCount: number; impactNote: string }>('/api/billing/hapus-data/preview', {
                  method: 'POST',
                  body: JSON.stringify({ target: delTarget, period: delPeriod, specificId: delSpecificId ? Number(delSpecificId) : null }),
                });
                setDelPreview(res);
              } catch (err) {
                setErrorMsg(err instanceof Error ? err.message : 'Gagal memeriksa dampak');
              }
            }}
          >
            Periksa Jumlah &amp; Dampak Penghapusan
          </Button>

          {delPreview && (
            <div className="rounded-md border border-red-300 dark:border-red-900 bg-red-50 dark:bg-red-950/30 p-4 space-y-3 text-xs">
              <div className="font-bold text-red-700 dark:text-red-300">
                Dampak: {delPreview.affectedCount} record akan diproses
              </div>
              <div>{delPreview.impactNote}</div>
              <div>
                <label className="block mb-1 font-medium">Ketik <span className="font-mono font-bold">HAPUS</span> untuk konfirmasi:</label>
                <Input value={delConfirmText} onChange={(e) => setDelConfirmText(e.target.value)} placeholder="HAPUS" />
              </div>
              <Button
                variant="danger"
                size="sm"
                disabled={delConfirmText !== 'HAPUS' || delPreview.affectedCount === 0}
                onClick={async () => {
                  const res = await apiFetch<{ affected: number; backup: { backup_name: string } }>('/api/billing/hapus-data/execute', {
                    method: 'POST',
                    body: JSON.stringify({
                      target: delTarget,
                      period: delPeriod,
                      specificId: delSpecificId ? Number(delSpecificId) : null,
                      confirmText: delConfirmText,
                    }),
                  });
                  setNotice(`Berhasil memproses ${res.affected} record. Backup otomatis dibuat: ${res.backup.backup_name}`);
                  setDelPreview(null);
                  setDelConfirmText('');
                  void queryClient.invalidateQueries();
                }}
              >
                <Trash2 className="h-3.5 w-3.5" /> Eksekusi Penghapusan Data
              </Button>
            </div>
          )}
        </Panel>
      </div>
    );
  }

  if (section === 'portal') {
    return <PortalEditorSettingsPanel />;
  }

  // --- DEFAULT: SETTING BILL ---
  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-xl font-bold">Setting Bill &amp; Otomatisasi Penagihan</h1>
        <p className="text-xs text-slate-500 mt-0.5">
          Atur jadwal generate invoice otomatis, jatuh tempo, prorata, denda keterlambatan, pajak, pembulatan, serta eksekusi billing manual.
        </p>
      </div>

      {notice && <div className="rounded border border-emerald-300 bg-emerald-50 dark:bg-emerald-950/30 px-4 py-2 text-xs">{notice}</div>}

      {billForm && (
        <Panel className="p-5 space-y-5">
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4 text-xs">
            <div><label className="block mb-1 font-medium">Generate Invoice Otomatis</label><Select value={billForm.auto_generate_enabled ? '1' : '0'} onChange={(e) => setBillForm({ ...billForm, auto_generate_enabled: e.target.value === '1' })}><option value="1">Aktif</option><option value="0">Nonaktif</option></Select></div>
            <div><label className="block mb-1 font-medium">Mode Penagihan</label><Select value={billForm.billing_mode} onChange={(e) => setBillForm({ ...billForm, billing_mode: e.target.value as 'start_of_month' | 'installation_date' })}><option value="start_of_month">Awal Bulan (Serentak)</option><option value="installation_date">Berdasarkan Tanggal Pemasangan</option></Select></div>
            <div><label className="block mb-1 font-medium">Tanggal Generate (1–28)</label><Input type="number" min={1} max={28} value={billForm.generate_day} onChange={(e) => setBillForm({ ...billForm, generate_day: Number(e.target.value) })} /></div>
            <div><label className="block mb-1 font-medium">Tanggal Jatuh Tempo Default (1–28)</label><Input type="number" min={1} max={28} value={billForm.due_day} onChange={(e) => setBillForm({ ...billForm, due_day: Number(e.target.value) })} /></div>
            <div><label className="block mb-1 font-medium">Tagihan Prorata Bulan Pertama</label><Select value={billForm.prorata_enabled ? '1' : '0'} onChange={(e) => setBillForm({ ...billForm, prorata_enabled: e.target.value === '1' })}><option value="1">Aktif (Hitung Prorata)</option><option value="0">Tagih Penuh</option></Select></div>
            <div><label className="block mb-1 font-medium">Biaya Pemasangan Default (IDR)</label><Input type="number" value={billForm.installation_fee_default} onChange={(e) => setBillForm({ ...billForm, installation_fee_default: Number(e.target.value) })} /></div>
            <div><label className="block mb-1 font-medium">Denda Keterlambatan</label><Select value={billForm.late_fee_enabled ? '1' : '0'} onChange={(e) => setBillForm({ ...billForm, late_fee_enabled: e.target.value === '1' })}><option value="1">Aktif</option><option value="0">Nonaktif</option></Select></div>
            <div><label className="block mb-1 font-medium">Nominal Denda (IDR)</label><Input type="number" value={billForm.late_fee_amount} onChange={(e) => setBillForm({ ...billForm, late_fee_amount: Number(e.target.value) })} /></div>
            <div><label className="block mb-1 font-medium">Pajak / PPN (%)</label><Input type="number" step="0.1" value={billForm.tax_percent} onChange={(e) => setBillForm({ ...billForm, tax_percent: Number(e.target.value) })} /></div>
            <div><label className="block mb-1 font-medium">Pembulatan Tagihan (Kelipatan Rp)</label><Select value={String(billForm.rounding_unit)} onChange={(e) => setBillForm({ ...billForm, rounding_unit: Number(e.target.value) })}><option value="1">Tanpa Pembulatan</option><option value="100">Rp 100</option><option value="500">Rp 500</option><option value="1000">Rp 1.000</option></Select></div>
          </div>

          <div className="flex flex-wrap gap-2 pt-2 border-t border-slate-200 dark:border-slate-800">
            <Button size="sm" onClick={() => saveBillSettingsMutation.mutate(billForm)} disabled={saveBillSettingsMutation.isPending}>
              <Save className="h-3.5 w-3.5" /> Simpan Setting Bill
            </Button>
            <Button variant="secondary" size="sm" onClick={() => setActiveNav('billing-packages')}>Kelola Paket Internet</Button>
            <Button variant="secondary" size="sm" onClick={() => setActiveNav('billing-customers')}>Atur Pelanggan Gratis / Pengecualian Isolir</Button>
          </div>
        </Panel>
      )}

      {/* Jalankan Billing Manual */}
      <Panel className="p-5 space-y-4">
        <h3 className="text-sm font-semibold">Jalankan Proses Billing Secara Manual</h3>
        <div className="flex flex-wrap items-center gap-4 text-xs">
          <div>
            <label className="block mb-1 font-medium">Periode Billing</label>
            <Input type="month" value={runPeriod} onChange={(e) => setRunPeriod(e.target.value)} className="w-40" />
          </div>
          <label className="flex items-center gap-2 pt-4 cursor-pointer">
            <input type="checkbox" checked={runSendWa} onChange={(e) => setRunSendWa(e.target.checked)} />
            <span>Kirim notifikasi WA invoice otomatis</span>
          </label>
          <label className="flex items-center gap-2 pt-4 cursor-pointer">
            <input type="checkbox" checked={runWithIsolir} onChange={(e) => setRunWithIsolir(e.target.checked)} />
            <span>Sekaligus jalankan cek auto-isolir</span>
          </label>
          <div className="pt-4">
            <Button size="sm" onClick={() => runBillingNowMutation.mutate()} disabled={runBillingNowMutation.isPending}>
              <Play className="h-3.5 w-3.5" /> {runBillingNowMutation.isPending ? 'Memproses...' : 'Jalankan Billing Sekarang'}
            </Button>
          </div>
        </div>

        {runResult && (
          <div className="rounded-md border border-sky-200 dark:border-sky-800 bg-sky-50 dark:bg-sky-950/30 p-4 text-xs space-y-1">
            <div className="font-bold">Hasil Proses Billing Periode {runPeriod}:</div>
            <div>Invoice baru diterbitkan: <span className="font-mono font-semibold">{runResult.invoiceResult.createdCount}</span> (Total {formatRupiah(runResult.invoiceResult.totalBilled)})</div>
            <div>Duplikat dicegah / dilewati: <span className="font-mono">{runResult.invoiceResult.skippedDuplicate}</span></div>
            <div>Pelanggan gratis / nonaktif dilewati: <span className="font-mono">{runResult.invoiceResult.skippedFreeOrInactive}</span></div>
            <div>Pelanggan pasang bulan ini (ditunda ke tgl 1 bulan depan): <span className="font-mono">{runResult.invoiceResult.skippedCurrentMonthInstall || 0}</span></div>
            <div>Pelanggan menunggak bulan sebelumnya (dilewati): <span className="font-mono">{runResult.invoiceResult.skippedUnpaidPrevious || 0}</span></div>
            {runResult.isolirResult && (
              <div>Hasil Auto-Isolir: {runResult.isolirResult.checked} diperiksa, {runResult.isolirResult.isolatedCount} diisolir</div>
            )}
          </div>
        )}
      </Panel>
    </div>
  );
}

function DefaultThemeSettingsPanel({ serverDefaultTheme }: { serverDefaultTheme: ThemePresetId }) {
  const queryClient = useQueryClient();
  const { toast } = useToast();
  const activePreset = useAppStore((s) => s.themePreset);
  const hasCustomTheme = useAppStore((s) => s.hasCustomTheme);
  const setThemePreset = useAppStore((s) => s.setThemePreset);
  const resetToDefaultTheme = useAppStore((s) => s.resetToDefaultTheme);

  const [selectedTheme, setSelectedTheme] = useState<ThemePresetId>(serverDefaultTheme);
  const [applyToCurrentBrowser, setApplyToCurrentBrowser] = useState(true);

  useEffect(() => {
    setSelectedTheme(serverDefaultTheme);
  }, [serverDefaultTheme]);

  const saveDefaultThemeMutation = useMutation({
    mutationFn: (default_theme: ThemePresetId) =>
      apiFetch<{ ok: boolean; default_theme: ThemePresetId }>('/api/billing/theme-default', {
        method: 'PUT',
        body: JSON.stringify({ default_theme }),
      }),
    onSuccess: (res) => {
      if (applyToCurrentBrowser) {
        resetToDefaultTheme(res.default_theme);
      }
      void queryClient.invalidateQueries({ queryKey: ['billing-branding'] });
      void queryClient.invalidateQueries({ queryKey: ['auth-branding'] });
      toast({
        title: `Tema default diubah ke ${getThemeMeta(res.default_theme).name}`,
        description: applyToCurrentBrowser
          ? 'Tema baru langsung diterapkan ke tampilan browser Anda.'
          : 'Pengguna baru atau sesi tanpa preferensi khusus akan menggunakan tema ini.',
        variant: 'success',
      });
    },
    onError: (err) => {
      toast({
        title: 'Gagal menyimpan tema default',
        description: err instanceof Error ? err.message : undefined,
        variant: 'error',
      });
    },
  });

  const serverMeta = getThemeMeta(serverDefaultTheme);

  return (
    <Panel className="p-5 space-y-4">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h3 className="text-sm font-semibold flex items-center gap-2">
            <Palette className="h-4 w-4 text-[#9333EA]" />
            <span>Tema Tampilan Default Aplikasi</span>
          </h3>
          <p className="text-xs text-slate-500 mt-0.5">
            Pilih tema standar untuk seluruh browser &amp; halaman login. Tersedia pilihan tema bernuansa lembut yang sejuk di mata untuk pemantauan jangka panjang.
          </p>
        </div>
        <div className="text-xs text-slate-500">
          Default tersimpan: <span className="font-semibold text-slate-800 dark:text-slate-100">{serverMeta.name}</span>
        </div>
      </div>

      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
        {THEME_CATALOG.map((preset) => {
          const isSelected = selectedTheme === preset.id;
          const isSavedDefault = serverDefaultTheme === preset.id;
          const isBrowserActive = activePreset === preset.id;

          return (
            <button
              key={preset.id}
              type="button"
              onClick={() => setSelectedTheme(preset.id)}
              className={`text-left rounded-xl border p-3.5 transition-all cursor-pointer space-y-2.5 ${
                isSelected
                  ? 'border-[#9333EA] ring-2 ring-[#9333EA]/20 bg-[#F3E8FF]/35 dark:bg-[#9333EA]/10'
                  : 'border-slate-200 dark:border-slate-800 hover:border-slate-300 dark:hover:border-slate-700'
              }`}
            >
              {/* Miniature color preview */}
              <div
                className="h-14 rounded-lg border border-black/10 dark:border-white/10 overflow-hidden flex flex-col justify-between"
                style={{ backgroundColor: preset.swatches.canvas }}
              >
                <div
                  className="px-2 py-1 flex items-center justify-between gap-2"
                  style={
                    preset.swatches.header
                      ? { backgroundColor: preset.swatches.header }
                      : undefined
                  }
                >
                  <div className="flex items-center gap-1.5">
                    <span
                      className="h-2.5 w-2.5 rounded-full"
                      style={{
                        backgroundColor: preset.swatches.header
                          ? '#FFFFFF'
                          : preset.swatches.primary,
                      }}
                    />
                    <span
                      className="h-2 w-12 rounded-sm opacity-75"
                      style={{
                        backgroundColor: preset.swatches.header
                          ? '#FFFFFF'
                          : preset.swatches.ink,
                      }}
                    />
                  </div>
                  <span
                    className="h-2 w-6 rounded-sm"
                    style={{
                      backgroundColor: preset.swatches.header
                        ? 'rgba(255,255,255,0.75)'
                        : preset.swatches.primary,
                    }}
                  />
                </div>
                <div className="px-2 pb-1.5">
                  <div
                    className="h-5 rounded border border-black/5 px-2 flex items-center justify-between"
                    style={{ backgroundColor: preset.swatches.surface }}
                  >
                    <span
                      className="h-1.5 w-16 rounded-sm opacity-50"
                      style={{ backgroundColor: preset.swatches.ink }}
                    />
                    <span
                      className="h-2 w-2 rounded-full"
                      style={{ backgroundColor: preset.swatches.primary }}
                    />
                  </div>
                </div>
              </div>

              <div className="space-y-1">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-xs font-semibold">{preset.name}</span>
                  <span className="text-[11px] text-slate-500">
                    {preset.mode === 'dark' ? 'Gelap' : 'Sejuk / Terang'}
                  </span>
                </div>
                <p className="text-[11px] text-slate-500 leading-relaxed line-clamp-2">
                  {preset.description}
                </p>
                <div className="pt-1 flex items-center justify-between text-[11px]">
                  <span className="text-slate-500">
                    {isSavedDefault ? 'Default Sistem' : isBrowserActive ? 'Aktif di browser ini' : '\u00A0'}
                  </span>
                  {isSelected && (
                    <span className="inline-flex items-center gap-1 font-semibold text-[#7E22CE] dark:text-[#D8B4FE]">
                      <Check className="h-3 w-3" /> Dipilih
                    </span>
                  )}
                </div>
              </div>
            </button>
          );
        })}
      </div>

      <div className="pt-2 border-t border-slate-200 dark:border-slate-800 flex flex-wrap items-center justify-between gap-3 text-xs">
        <label className="inline-flex items-center gap-2 cursor-pointer select-none">
          <input
            type="checkbox"
            checked={applyToCurrentBrowser}
            onChange={(e) => setApplyToCurrentBrowser(e.target.checked)}
          />
          <span>Terapkan langsung ke browser saya saat menyimpan</span>
        </label>

        <div className="flex flex-wrap items-center gap-2">
          {hasCustomTheme && (
            <Button
              type="button"
              variant="ghost"
              size="sm"
              onClick={() => {
                resetToDefaultTheme(serverDefaultTheme);
                setSelectedTheme(serverDefaultTheme);
                toast({
                  title: `Browser dikembalikan ke tema default (${serverMeta.name})`,
                  variant: 'info',
                });
              }}
            >
              <RotateCcw className="h-3.5 w-3.5" />
              Ikuti Default Sistem
            </Button>
          )}
          <Button
            type="button"
            variant="secondary"
            size="sm"
            onClick={() => setThemePreset(selectedTheme, true)}
          >
            Pratinjau Sekarang
          </Button>
          <Button
            type="button"
            size="sm"
            onClick={() => saveDefaultThemeMutation.mutate(selectedTheme)}
            disabled={saveDefaultThemeMutation.isPending}
          >
            <Save className="h-3.5 w-3.5" />
            {saveDefaultThemeMutation.isPending ? 'Menyimpan...' : 'Simpan Tema Default'}
          </Button>
        </div>
      </div>
    </Panel>
  );
}
