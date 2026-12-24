import React, { useEffect, useMemo, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  Activity,
  AlertTriangle,
  Cable,
  CheckCircle2,
  ClipboardPaste,
  ExternalLink,
  Globe,
  History,
  Link2,
  Maximize2,
  Minimize2,
  Plus,
  Radio,
  RefreshCw,
  Search,
  Settings2,
  Trash2,
  Unlink2,
  Wifi,
  WifiOff,
} from 'lucide-react';
import { apiFetch } from '../../lib/api';
import { formatDateTime } from '../../lib/utils';
import { useAppStore } from '../../store/authStore';
import {
  Button,
  ConfirmDialog,
  EmptyState,
  Input,
  Modal,
  Panel,
  Select,
  StatCard,
  useToast,
} from '../ui';

interface OltDevice {
  id: number;
  name: string;
  vendor: string;
  model: string;
  base_url: string;
  login_url: string;
  pon_list_url: string;
  auth_mode: 'form_cookie' | 'basic' | 'none';
  username: string;
  has_password: boolean;
  username_field: string;
  password_field: string;
  extra_login_fields: string;
  enabled: boolean;
  auto_sync_enabled: boolean;
  sync_interval_minutes: number;
  timeout_ms: number;
  rx_warn_threshold_dbm: number;
  rx_critical_threshold_dbm: number;
  rx_strong_threshold_dbm: number;
  total_onus: number;
  online_onus: number;
  offline_onus: number;
  last_test_at: string | null;
  last_test_status: string;
  last_test_message: string;
  last_sync_at: string | null;
  last_sync_status: string;
  last_sync_duration_ms: number;
  last_error: string;
}

interface OltOnu {
  id: number;
  olt_id: number;
  onu_id: string;
  pon_port: string;
  onu_name: string;
  mac_address: string;
  status: 'online' | 'offline' | 'unknown';
  status_raw: string;
  version: string;
  chip_id: string;
  port_number: number | null;
  distance_m: number | null;
  temperature_c: number | null;
  tx_power_dbm: number | null;
  rx_power_dbm: number | null;
  rx_quality: 'good' | 'low' | 'too_low' | 'too_strong' | 'offline' | 'unknown';
  customer_id: number | null;
  customer_code: string | null;
  customer_name: string | null;
  customer_status: string | null;
  match_method: string;
  last_seen_at: string | null;
  updated_at: string;
}

interface OltOnusResponse {
  olt: OltDevice;
  summary: {
    total: number;
    online: number;
    offline: number;
    good: number;
    low: number;
    tooLow: number;
    tooStrong: number;
    matched: number;
  };
  ponPorts: string[];
  items: OltOnu[];
}

interface OltSyncLog {
  id: number;
  trigger_source: string;
  status: 'success' | 'failed';
  total_parsed: number;
  online_count: number;
  offline_count: number;
  matched_count: number;
  duration_ms: number;
  message: string;
  created_at: string;
}

interface CustomerOption {
  id: number;
  customer_code: string;
  full_name: string;
  pppoe_username?: string;
}

interface OltFormState {
  name: string;
  model: string;
  base_url: string;
  login_url: string;
  pon_list_url: string;
  auth_mode: 'form_cookie' | 'basic' | 'none';
  username: string;
  password: string;
  username_field: string;
  password_field: string;
  extra_login_fields: string;
  enabled: boolean;
  auto_sync_enabled: boolean;
  sync_interval_minutes: string;
  timeout_ms: string;
  rx_warn_threshold_dbm: string;
  rx_critical_threshold_dbm: string;
  rx_strong_threshold_dbm: string;
}

const DEFAULT_FORM: OltFormState = {
  name: 'OLT HiSFocus Utama',
  model: '2P1G DC Turbo Cooler',
  base_url: 'http://10.5.50.254',
  login_url: '',
  pon_list_url: '',
  auth_mode: 'form_cookie',
  username: 'admin',
  password: '',
  username_field: 'username',
  password_field: 'password',
  extra_login_fields: '',
  enabled: true,
  auto_sync_enabled: true,
  sync_interval_minutes: '10',
  timeout_ms: '15000',
  rx_warn_threshold_dbm: '-25.0',
  rx_critical_threshold_dbm: '-26.5',
  rx_strong_threshold_dbm: '-8.0',
};

function getRxQualityStyle(q: OltOnu['rx_quality']): { label: string; badgeClass: string; cellClass: string } {
  switch (q) {
    case 'good':
      return {
        label: 'Good',
        badgeClass: 'bg-emerald-600 text-white',
        cellClass: 'bg-emerald-600 text-white font-semibold',
      };
    case 'low':
      return {
        label: 'Low',
        badgeClass: 'bg-pink-500 text-white',
        cellClass: 'bg-pink-500 text-white font-semibold',
      };
    case 'too_low':
      return {
        label: 'Too Low',
        badgeClass: 'bg-rose-600 text-white',
        cellClass: 'bg-rose-600 text-white font-semibold',
      };
    case 'too_strong':
      return {
        label: 'Too strong',
        badgeClass: 'bg-amber-500 text-white',
        cellClass: 'bg-amber-500 text-white font-semibold',
      };
    case 'offline':
      return {
        label: 'Offline',
        badgeClass: 'bg-[#E9E2F0] dark:bg-[#2B223D] text-[#766B83] dark:text-[#9D8FB5]',
        cellClass: 'bg-[#F7F5FA] dark:bg-[#241B38] text-[#766B83] dark:text-[#9D8FB5]',
      };
    default:
      return {
        label: '-',
        badgeClass: 'bg-[#F7F5FA] dark:bg-[#241B38] text-[#766B83]',
        cellClass: 'text-[#766B83]',
      };
  }
}

function getSafeHttpUrl(raw: string, base?: string): string | null {
  const trimmed = String(raw || '').trim();
  if (!trimmed) return null;
  try {
    const parsed = /^https?:\/\//i.test(trimmed)
      ? new URL(trimmed)
      : base
        ? new URL(trimmed, base.endsWith('/') ? base : `${base}/`)
        : new URL(trimmed);
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return null;
    return parsed.toString();
  } catch {
    return null;
  }
}

export function OltHisfocusView() {
  const { toast } = useToast();
  const queryClient = useQueryClient();
  const user = useAppStore((s) => s.user);
  const canManage = useMemo(() => {
    const perms = user?.permissions || [];
    const roles = user?.roles || [];
    return roles.includes('super_admin') || perms.includes('settings:manage');
  }, [user]);

  const [selectedOltId, setSelectedOltId] = useState<number | null>(null);
  const [search, setSearch] = useState('');
  const [ponFilter, setPonFilter] = useState('all');
  const [statusFilter, setStatusFilter] = useState('all');
  const [qualityFilter, setQualityFilter] = useState('all');
  const [matchFilter, setMatchFilter] = useState('all');

  const [showConfigModal, setShowConfigModal] = useState(false);
  const [editingOltId, setEditingOltId] = useState<number | null>(null);
  const [form, setForm] = useState<OltFormState>(DEFAULT_FORM);
  const [deleteTarget, setDeleteTarget] = useState<OltDevice | null>(null);

  const [showImportModal, setShowImportModal] = useState(false);
  const [importHtml, setImportHtml] = useState('');

  const [showLogsModal, setShowLogsModal] = useState(false);

  const [activeTab, setActiveTab] = useState<'data' | 'webview'>('webview');
  const [webViewTarget, setWebViewTarget] = useState<string>('base');
  const [webViewKey, setWebViewKey] = useState(0);
  const [webViewExpanded, setWebViewExpanded] = useState(false);

  const [matchTarget, setMatchTarget] = useState<OltOnu | null>(null);
  const [customerSearch, setCustomerSearch] = useState('');
  const [selectedCustomerId, setSelectedCustomerId] = useState<string>('');

  const { data: oltsData, isLoading: loadingOlts } = useQuery({
    queryKey: ['billing-olts'],
    queryFn: () => apiFetch<{ items: OltDevice[] }>('/api/billing/olts'),
  });

  const olts = oltsData?.items || [];

  useEffect(() => {
    if (olts.length === 0) {
      setSelectedOltId(null);
      return;
    }
    if (!selectedOltId || !olts.some((o) => o.id === selectedOltId)) {
      setSelectedOltId(olts[0].id);
    }
  }, [olts, selectedOltId]);

  const activeOlt = useMemo(
    () => olts.find((o) => o.id === selectedOltId) || null,
    [olts, selectedOltId]
  );

  useEffect(() => {
    if (!activeOlt) return;
    setActiveTab(activeOlt.total_onus > 0 ? 'data' : 'webview');
  }, [activeOlt?.id]);

  const { data: onusData, isLoading: loadingOnus, refetch: refetchOnus, isFetching: fetchingOnus } = useQuery({
    queryKey: ['billing-olt-onus', selectedOltId, ponFilter, statusFilter, qualityFilter, matchFilter, search],
    queryFn: () => {
      const params = new URLSearchParams();
      if (ponFilter !== 'all') params.set('pon', ponFilter);
      if (statusFilter !== 'all') params.set('status', statusFilter);
      if (qualityFilter !== 'all') params.set('quality', qualityFilter);
      if (matchFilter !== 'all') params.set('matched', matchFilter);
      if (search.trim()) params.set('q', search.trim());
      return apiFetch<OltOnusResponse>(`/api/billing/olts/${selectedOltId}/onus?${params.toString()}`);
    },
    enabled: Boolean(selectedOltId),
    refetchInterval: 30000,
  });

  const { data: logsData } = useQuery({
    queryKey: ['billing-olt-logs', selectedOltId],
    queryFn: () => apiFetch<{ items: OltSyncLog[] }>(`/api/billing/olts/${selectedOltId}/logs`),
    enabled: Boolean(selectedOltId && showLogsModal),
  });

  const { data: customersData } = useQuery({
    queryKey: ['billing-customers-match', customerSearch],
    queryFn: async () => {
      const params = new URLSearchParams({ limit: '50' });
      if (customerSearch.trim()) params.set('search', customerSearch.trim());
      const res = await apiFetch<{ items?: CustomerOption[]; data?: CustomerOption[] }>(
        `/api/billing/customers?${params.toString()}`
      );
      return res.items || res.data || [];
    },
    enabled: Boolean(matchTarget),
  });

  const openCreateModal = () => {
    setEditingOltId(null);
    setForm(DEFAULT_FORM);
    setShowConfigModal(true);
  };

  const openEditModal = (olt: OltDevice) => {
    setEditingOltId(olt.id);
    setForm({
      name: olt.name,
      model: olt.model || '2P1G DC Turbo Cooler',
      base_url: olt.base_url,
      login_url: olt.login_url,
      pon_list_url: olt.pon_list_url,
      auth_mode: olt.auth_mode,
      username: olt.username,
      password: '',
      username_field: olt.username_field || 'username',
      password_field: olt.password_field || 'password',
      extra_login_fields: olt.extra_login_fields || '',
      enabled: olt.enabled,
      auto_sync_enabled: olt.auto_sync_enabled,
      sync_interval_minutes: String(olt.sync_interval_minutes || 10),
      timeout_ms: String(olt.timeout_ms || 15000),
      rx_warn_threshold_dbm: String(olt.rx_warn_threshold_dbm ?? -25.0),
      rx_critical_threshold_dbm: String(olt.rx_critical_threshold_dbm ?? -26.5),
      rx_strong_threshold_dbm: String(olt.rx_strong_threshold_dbm ?? -8.0),
    });
    setShowConfigModal(true);
  };

  const saveOltMutation = useMutation({
    mutationFn: () => {
      const payload = {
        name: form.name.trim(),
        model: form.model.trim(),
        base_url: form.base_url.trim(),
        login_url: form.login_url.trim(),
        pon_list_url: form.pon_list_url.trim(),
        auth_mode: form.auth_mode,
        username: form.username.trim(),
        password: form.password,
        username_field: form.username_field.trim() || 'username',
        password_field: form.password_field.trim() || 'password',
        extra_login_fields: form.extra_login_fields.trim(),
        enabled: form.enabled,
        auto_sync_enabled: form.auto_sync_enabled,
        sync_interval_minutes: Number(form.sync_interval_minutes || 10),
        timeout_ms: Number(form.timeout_ms || 15000),
        rx_warn_threshold_dbm: Number(form.rx_warn_threshold_dbm),
        rx_critical_threshold_dbm: Number(form.rx_critical_threshold_dbm),
        rx_strong_threshold_dbm: Number(form.rx_strong_threshold_dbm),
      };
      if (editingOltId) {
        return apiFetch<{ item: OltDevice }>(`/api/billing/olts/${editingOltId}`, {
          method: 'PUT',
          body: JSON.stringify(payload),
        });
      }
      return apiFetch<{ item: OltDevice }>('/api/billing/olts', {
        method: 'POST',
        body: JSON.stringify(payload),
      });
    },
    onSuccess: (res) => {
      toast({
        title: editingOltId ? 'Konfigurasi OLT disimpan' : 'OLT HiSFocus ditambahkan',
        variant: 'success',
      });
      setShowConfigModal(false);
      void queryClient.invalidateQueries({ queryKey: ['billing-olts'] });
      void queryClient.invalidateQueries({ queryKey: ['billing-olt-onus'] });
      if (res.item?.id) setSelectedOltId(res.item.id);
    },
    onError: (err) => {
      toast({
        title: 'Gagal menyimpan konfigurasi OLT',
        description: err instanceof Error ? err.message : undefined,
        variant: 'error',
      });
    },
  });

  const deleteOltMutation = useMutation({
    mutationFn: (id: number) =>
      apiFetch(`/api/billing/olts/${id}`, { method: 'DELETE' }),
    onSuccess: () => {
      toast({ title: 'OLT dihapus', variant: 'info' });
      setDeleteTarget(null);
      setShowConfigModal(false);
      void queryClient.invalidateQueries({ queryKey: ['billing-olts'] });
    },
    onError: (err) => {
      toast({
        title: 'Gagal menghapus OLT',
        description: err instanceof Error ? err.message : undefined,
        variant: 'error',
      });
    },
  });

  const testMutation = useMutation({
    mutationFn: (id: number) =>
      apiFetch<{ ok: boolean; message: string; parsedCount: number }>(
        `/api/billing/olts/${id}/test`,
        { method: 'POST', body: JSON.stringify({}) }
      ),
    onSuccess: (res) => {
      toast({ title: 'Tes koneksi berhasil', description: res.message, variant: 'success' });
      void queryClient.invalidateQueries({ queryKey: ['billing-olts'] });
    },
    onError: (err) => {
      toast({
        title: 'Tes koneksi gagal',
        description: err instanceof Error ? err.message : undefined,
        variant: 'error',
      });
      void queryClient.invalidateQueries({ queryKey: ['billing-olts'] });
    },
  });

  const syncMutation = useMutation({
    mutationFn: (id: number) =>
      apiFetch<{ ok: boolean; message: string; totalParsed: number }>(
        `/api/billing/olts/${id}/sync`,
        { method: 'POST', body: JSON.stringify({}) }
      ),
    onSuccess: (res) => {
      toast({ title: 'Sinkronisasi OLT selesai', description: res.message, variant: 'success' });
      void queryClient.invalidateQueries({ queryKey: ['billing-olts'] });
      void queryClient.invalidateQueries({ queryKey: ['billing-olt-onus'] });
      void queryClient.invalidateQueries({ queryKey: ['billing-olt-logs'] });
    },
    onError: (err) => {
      toast({
        title: 'Sinkronisasi OLT gagal',
        description: err instanceof Error ? err.message : undefined,
        variant: 'error',
      });
      void queryClient.invalidateQueries({ queryKey: ['billing-olts'] });
    },
  });

  const importMutation = useMutation({
    mutationFn: ({ id, html }: { id: number; html: string }) =>
      apiFetch<{ ok: boolean; message: string; totalParsed: number }>(
        `/api/billing/olts/${id}/import-html`,
        { method: 'POST', body: JSON.stringify({ html }) }
      ),
    onSuccess: (res) => {
      toast({ title: 'Data ONU berhasil diimpor', description: res.message, variant: 'success' });
      setShowImportModal(false);
      setImportHtml('');
      void queryClient.invalidateQueries({ queryKey: ['billing-olts'] });
      void queryClient.invalidateQueries({ queryKey: ['billing-olt-onus'] });
      void queryClient.invalidateQueries({ queryKey: ['billing-olt-logs'] });
    },
    onError: (err) => {
      toast({
        title: 'Gagal mem-parsing HTML / JSON',
        description: err instanceof Error ? err.message : undefined,
        variant: 'error',
      });
    },
  });

  const matchMutation = useMutation({
    mutationFn: ({ onuDbId, customerId }: { onuDbId: number; customerId: number | null }) =>
      apiFetch(`/api/billing/olts/onus/${onuDbId}/match`, {
        method: 'PUT',
        body: JSON.stringify({ customer_id: customerId }),
      }),
    onSuccess: () => {
      toast({ title: 'Tautan pelanggan diperbarui', variant: 'success' });
      setMatchTarget(null);
      void queryClient.invalidateQueries({ queryKey: ['billing-olt-onus'] });
    },
    onError: (err) => {
      toast({
        title: 'Gagal menautkan pelanggan',
        description: err instanceof Error ? err.message : undefined,
        variant: 'error',
      });
    },
  });

  const summary = onusData?.summary || {
    total: activeOlt?.total_onus || 0,
    online: activeOlt?.online_onus || 0,
    offline: activeOlt?.offline_onus || 0,
    good: 0,
    low: 0,
    tooLow: 0,
    tooStrong: 0,
    matched: 0,
  };
  const ponPorts = onusData?.ponPorts || [];
  const items = onusData?.items || [];

  const webViewOptions = useMemo(() => {
    if (!activeOlt) return [] as Array<{ value: string; label: string; url: string }>;
    const opts: Array<{ value: string; label: string; url: string }> = [];
    const baseSafe = getSafeHttpUrl(activeOlt.base_url);
    if (baseSafe) {
      opts.push({ value: 'base', label: `Halaman Utama (${baseSafe})`, url: baseSafe });
    }
    const extraLines = String(activeOlt.pon_list_url || '')
      .split(/[\n,]+/)
      .map((s) => s.trim())
      .filter(Boolean);
    extraLines.forEach((line, idx) => {
      const resolved = getSafeHttpUrl(line, activeOlt.base_url);
      if (resolved && !opts.some((o) => o.url === resolved)) {
        opts.push({ value: `pon-${idx}`, label: `PON / List #${idx + 1} (${line})`, url: resolved });
      }
    });
    return opts;
  }, [activeOlt]);

  const activeWebViewUrl = useMemo(() => {
    const found = webViewOptions.find((o) => o.value === webViewTarget);
    return found?.url || webViewOptions[0]?.url || null;
  }, [webViewOptions, webViewTarget]);

  const isMixedContentBlocked =
    typeof window !== 'undefined' &&
    window.location.protocol === 'https:' &&
    Boolean(activeWebViewUrl?.startsWith('http://'));

  return (
    <div className="space-y-5">
      {/* Header Toolbar */}
      <Panel className="p-4 sm:p-5">
        <div className="flex flex-col lg:flex-row lg:items-center lg:justify-between gap-4">
          <div className="flex items-start gap-3">
            <div className="h-11 w-11 rounded-2xl bg-[#F3E8FF] dark:bg-[#9333EA]/20 text-[#9333EA] dark:text-[#C084FC] flex items-center justify-center shrink-0">
              <Radio className="h-5 w-5" />
            </div>
            <div>
              <h2 className="text-base sm:text-lg font-bold text-[#241B32] dark:text-[#F4EFFA]">
                Monitoring OLT HiSFocus EPON
              </h2>
              <p className="text-xs text-[#766B83] dark:text-[#9D8FB5] mt-0.5">
                Pantau redaman RX/TX, suhu, jarak, dan status modem ONU pelanggan langsung dari web remote OLT
                {activeOlt?.last_sync_at ? ` · Sync terakhir: ${formatDateTime(activeOlt.last_sync_at)}` : ''}
              </p>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {olts.length > 0 && (
              <Select
                value={selectedOltId ?? ''}
                onChange={(e) => {
                  setSelectedOltId(Number(e.target.value));
                  setPonFilter('all');
                }}
                className="w-auto min-w-[180px]"
              >
                {olts.map((o) => (
                  <option key={o.id} value={o.id}>
                    {o.name} ({o.total_onus} ONU)
                  </option>
                ))}
              </Select>
            )}

            {canManage && (
              <Button variant="secondary" size="sm" onClick={openCreateModal}>
                <Plus className="h-3.5 w-3.5" />
                Tambah OLT
              </Button>
            )}

            {activeOlt && (
              <>
                {canManage && (
                  <>
                    <Button variant="secondary" size="sm" onClick={() => openEditModal(activeOlt)}>
                      <Settings2 className="h-3.5 w-3.5" />
                      Konfigurasi
                    </Button>
                    <Button variant="secondary" size="sm" onClick={() => setShowImportModal(true)}>
                      <ClipboardPaste className="h-3.5 w-3.5" />
                      Import HTML
                    </Button>
                  </>
                )}
                <Button variant="secondary" size="sm" onClick={() => setShowLogsModal(true)}>
                  <History className="h-3.5 w-3.5" />
                  Riwayat Sync
                </Button>
                {canManage && (
                  <>
                    <Button
                      variant="secondary"
                      size="sm"
                      onClick={() => testMutation.mutate(activeOlt.id)}
                      disabled={testMutation.isPending}
                    >
                      <Activity className={`h-3.5 w-3.5 ${testMutation.isPending ? 'animate-spin' : ''}`} />
                      {testMutation.isPending ? 'Menguji...' : 'Tes Koneksi'}
                    </Button>
                    <Button
                      variant="primary"
                      size="sm"
                      onClick={() => syncMutation.mutate(activeOlt.id)}
                      disabled={syncMutation.isPending}
                    >
                      <RefreshCw className={`h-3.5 w-3.5 ${syncMutation.isPending ? 'animate-spin' : ''}`} />
                      {syncMutation.isPending ? 'Menyinkronkan...' : 'Sinkron Sekarang'}
                    </Button>
                  </>
                )}
              </>
            )}
          </div>
        </div>

        {activeOlt?.last_error && (
          <div className="mt-3 rounded-xl border border-rose-200 dark:border-rose-900/50 bg-rose-50 dark:bg-rose-950/30 px-3.5 py-2.5 text-xs text-rose-700 dark:text-rose-300 flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-start gap-2 min-w-0 flex-1">
              <AlertTriangle className="h-4 w-4 shrink-0 mt-0.5" />
              <div className="min-w-0 break-words">
                <span className="font-semibold">Error sinkronisasi terakhir:</span> {activeOlt.last_error}
              </div>
            </div>
            <Button
              variant="secondary"
              size="sm"
              onClick={() => setActiveTab('webview')}
            >
              <Globe className="h-3.5 w-3.5" />
              Buka Web Remote
            </Button>
          </div>
        )}
      </Panel>

      {loadingOlts ? (
        <Panel className="p-8 text-center text-sm text-[#766B83]">Memuat daftar OLT...</Panel>
      ) : !activeOlt ? (
        <Panel className="p-8">
          <EmptyState
            icon={<Cable className="h-6 w-6" />}
            title="Belum ada OLT HiSFocus dikonfigurasi"
            description="Tambahkan alamat web remote OLT (misalnya http://10.5.50.254) untuk mulai memantau redaman RX/TX dan status modem pelanggan. Anda juga bisa mengimpor tabel HTML langsung dari web remote OLT."
            action={
              canManage ? (
                <Button variant="primary" size="sm" onClick={openCreateModal}>
                  <Plus className="h-4 w-4" />
                  Tambah OLT Pertama
                </Button>
              ) : undefined
            }
          />
        </Panel>
      ) : (
        <>
          {/* Hybrid Mode Switcher */}
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="inline-flex items-center gap-1 rounded-xl border border-[#E9E2F0] dark:border-[#2B223D] bg-white dark:bg-[#181226] p-1">
              <button
                type="button"
                onClick={() => setActiveTab('data')}
                className={`inline-flex items-center gap-1.5 px-3.5 py-1.5 text-xs font-semibold rounded-lg transition-all cursor-pointer ${
                  activeTab === 'data'
                    ? 'bg-[#9333EA] text-white shadow-sm'
                    : 'text-[#766B83] dark:text-[#9D8FB5] hover:text-[#241B32] dark:hover:text-white'
                }`}
              >
                <Radio className="h-3.5 w-3.5" />
                Data ONU &amp; Redaman
              </button>
              <button
                type="button"
                onClick={() => setActiveTab('webview')}
                className={`inline-flex items-center gap-1.5 px-3.5 py-1.5 text-xs font-semibold rounded-lg transition-all cursor-pointer ${
                  activeTab === 'webview'
                    ? 'bg-[#9333EA] text-white shadow-sm'
                    : 'text-[#766B83] dark:text-[#9D8FB5] hover:text-[#241B32] dark:hover:text-white'
                }`}
              >
                <Globe className="h-3.5 w-3.5" />
                Web Remote (WebView)
              </button>
            </div>
            {activeWebViewUrl && (
              <a
                href={activeWebViewUrl}
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex items-center gap-1.5 text-xs font-medium text-[#7E22CE] dark:text-[#C084FC] hover:underline"
              >
                <ExternalLink className="h-3.5 w-3.5" />
                Buka {activeOlt.base_url} di Tab Baru
              </a>
            )}
          </div>

          {activeTab === 'webview' ? (
            <Panel className="overflow-hidden">
              <div className="px-4 py-3 border-b border-[#E9E2F0] dark:border-[#2B223D] bg-[#FAF8FC] dark:bg-[#140F20] flex flex-wrap items-center justify-between gap-2.5">
                <div className="flex flex-wrap items-center gap-2 min-w-0 flex-1">
                  <Select
                    value={webViewOptions.some((o) => o.value === webViewTarget) ? webViewTarget : 'base'}
                    onChange={(e) => {
                      setWebViewTarget(e.target.value);
                      setWebViewKey((k) => k + 1);
                    }}
                    className="w-auto max-w-full min-w-[220px] py-1.5 text-xs font-mono"
                  >
                    {webViewOptions.map((opt) => (
                      <option key={opt.value} value={opt.value}>
                        {opt.label}
                      </option>
                    ))}
                  </Select>
                </div>

                <div className="flex flex-wrap items-center gap-2">
                  <Button
                    variant="secondary"
                    size="sm"
                    onClick={() => setWebViewKey((k) => k + 1)}
                    disabled={!activeWebViewUrl}
                  >
                    <RefreshCw className="h-3.5 w-3.5" />
                    Muat Ulang
                  </Button>
                  <Button
                    variant="secondary"
                    size="sm"
                    onClick={() => setWebViewExpanded((prev) => !prev)}
                  >
                    {webViewExpanded ? (
                      <>
                        <Minimize2 className="h-3.5 w-3.5" />
                        Tinggi Normal
                      </>
                    ) : (
                      <>
                        <Maximize2 className="h-3.5 w-3.5" />
                        Perluas Layar
                      </>
                    )}
                  </Button>
                  {activeWebViewUrl && (
                    <a
                      href={activeWebViewUrl}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="inline-flex items-center justify-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-xl bg-[#9333EA] text-white hover:bg-[#7E22CE] transition-colors whitespace-nowrap"
                    >
                      <ExternalLink className="h-3.5 w-3.5" />
                      Tab Baru
                    </a>
                  )}
                </div>
              </div>

              {isMixedContentBlocked && (
                <div className="px-4 py-2.5 border-b border-amber-200 dark:border-amber-900/50 bg-amber-50 dark:bg-amber-950/30 text-xs text-amber-800 dark:text-amber-300 flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-start gap-2 min-w-0 flex-1">
                    <AlertTriangle className="h-4 w-4 shrink-0 mt-0.5" />
                    <span>
                      Browser memblokir tampilan <strong>HTTP</strong> di dalam halaman <strong>HTTPS</strong>. Gunakan
                      NetWatch lewat alamat HTTP jaringan lokal (mis. <code>http://192.168.x.x:2999</code>) atau klik{' '}
                      <strong>Tab Baru</strong>.
                    </span>
                  </div>
                </div>
              )}

              <div className="px-4 py-2 border-b border-[#E9E2F0] dark:border-[#2B223D] bg-white dark:bg-[#181226] text-[11px] text-[#766B83] dark:text-[#9D8FB5]">
                Mode Web Remote langsung terhubung dari browser Anda ke jaringan lokal OLT. Jika tampilan kosong atau
                login ditolak oleh firmware OLT (<code>X-Frame-Options</code>), klik <strong>Tab Baru</strong> di kanan
                atas.
              </div>

              {activeWebViewUrl ? (
                <iframe
                  key={`${activeOlt.id}-${webViewKey}-${activeWebViewUrl}`}
                  src={activeWebViewUrl}
                  title={`Web Remote ${activeOlt.name}`}
                  referrerPolicy="strict-origin-when-cross-origin"
                  sandbox="allow-forms allow-scripts allow-same-origin allow-popups allow-modals allow-downloads"
                  className={`w-full bg-white border-0 transition-all ${
                    webViewExpanded ? 'h-[85vh] min-h-[720px]' : 'h-[68vh] min-h-[540px]'
                  }`}
                />
              ) : (
                <div className="p-8 text-center text-xs text-[#766B83]">
                  URL web remote OLT tidak valid. Periksa kembali di menu <strong>Konfigurasi</strong>.
                </div>
              )}
            </Panel>
          ) : (
          <>
          {/* KPI Summary */}
          <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-3">
            <StatCard
              title="Total ONU"
              value={summary.total}
              subtitle={`${summary.matched} terhubung`}
              icon={<Radio className="h-4 w-4" />}
              tone="purple"
            />
            <StatCard
              title="Online"
              value={summary.online}
              subtitle="Status Up"
              icon={<Wifi className="h-4 w-4" />}
              tone="success"
              onClick={() => setStatusFilter(statusFilter === 'online' ? 'all' : 'online')}
            />
            <StatCard
              title="Offline"
              value={summary.offline}
              subtitle="LOS / Down"
              icon={<WifiOff className="h-4 w-4" />}
              tone={summary.offline > 0 ? 'danger' : 'neutral'}
              onClick={() => setStatusFilter(statusFilter === 'offline' ? 'all' : 'offline')}
            />
            <StatCard
              title="Good"
              value={summary.good}
              subtitle="Normal"
              icon={<CheckCircle2 className="h-4 w-4" />}
              tone="success"
              onClick={() => setQualityFilter(qualityFilter === 'good' ? 'all' : 'good')}
            />
            <StatCard
              title="Low"
              value={summary.low}
              subtitle={`< ${activeOlt.rx_warn_threshold_dbm} dBm`}
              icon={<AlertTriangle className="h-4 w-4" />}
              tone="pink"
              onClick={() => setQualityFilter(qualityFilter === 'low' ? 'all' : 'low')}
            />
            <StatCard
              title="Too Low"
              value={summary.tooLow}
              subtitle={`< ${activeOlt.rx_critical_threshold_dbm} dBm`}
              icon={<AlertTriangle className="h-4 w-4" />}
              tone={summary.tooLow > 0 ? 'danger' : 'neutral'}
              onClick={() => setQualityFilter(qualityFilter === 'too_low' ? 'all' : 'too_low')}
            />
          </div>

          {/* Filter Bar + Legend */}
          <Panel className="overflow-hidden">
            <div className="p-4 border-b border-[#E9E2F0] dark:border-[#2B223D] space-y-3">
              <div className="flex flex-wrap items-center gap-2.5">
                <div className="relative flex-1 min-w-[200px]">
                  <Search className="h-3.5 w-3.5 text-[#766B83] absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
                  <Input
                    value={search}
                    onChange={(e) => setSearch(e.target.value)}
                    placeholder="Cari OnuId, nama modem, MAC, atau pelanggan..."
                    className="pl-8 py-1.5 text-xs"
                  />
                </div>
                <Select
                  value={ponFilter}
                  onChange={(e) => setPonFilter(e.target.value)}
                  className="w-auto min-w-[120px] py-1.5 text-xs"
                >
                  <option value="all">Semua PON</option>
                  {ponPorts.map((p) => (
                    <option key={p} value={p}>
                      PON {p}
                    </option>
                  ))}
                </Select>
                <Select
                  value={statusFilter}
                  onChange={(e) => setStatusFilter(e.target.value)}
                  className="w-auto min-w-[120px] py-1.5 text-xs"
                >
                  <option value="all">Semua Status</option>
                  <option value="online">Online (Up)</option>
                  <option value="offline">Offline (Down)</option>
                </Select>
                <Select
                  value={qualityFilter}
                  onChange={(e) => setQualityFilter(e.target.value)}
                  className="w-auto min-w-[140px] py-1.5 text-xs"
                >
                  <option value="all">Semua Redaman</option>
                  <option value="good">Good</option>
                  <option value="low">Low</option>
                  <option value="too_low">Too Low</option>
                  <option value="too_strong">Too strong</option>
                  <option value="offline">Offline</option>
                </Select>
                <Select
                  value={matchFilter}
                  onChange={(e) => setMatchFilter(e.target.value)}
                  className="w-auto min-w-[140px] py-1.5 text-xs"
                >
                  <option value="all">Semua Tautan</option>
                  <option value="matched">Sudah Tertaut</option>
                  <option value="unmatched">Belum Tertaut</option>
                </Select>
                <Button variant="ghost" size="sm" onClick={() => void refetchOnus()} disabled={fetchingOnus}>
                  <RefreshCw className={`h-3.5 w-3.5 ${fetchingOnus ? 'animate-spin' : ''}`} />
                </Button>
              </div>

              <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] text-[#766B83] dark:text-[#9D8FB5]">
                <div className="flex flex-wrap items-center gap-3">
                  <span className="inline-flex items-center gap-1.5">
                    <span className="h-2.5 w-2.5 rounded-sm bg-amber-500" /> Too strong (&gt; {activeOlt.rx_strong_threshold_dbm})
                  </span>
                  <span className="inline-flex items-center gap-1.5">
                    <span className="h-2.5 w-2.5 rounded-sm bg-pink-500" /> Low (&lt; {activeOlt.rx_warn_threshold_dbm})
                  </span>
                  <span className="inline-flex items-center gap-1.5">
                    <span className="h-2.5 w-2.5 rounded-sm bg-rose-600" /> Too Low (&lt; {activeOlt.rx_critical_threshold_dbm})
                  </span>
                  <span className="inline-flex items-center gap-1.5">
                    <span className="h-2.5 w-2.5 rounded-sm bg-emerald-600" /> Good
                  </span>
                </div>
                <span className="font-mono">
                  {items.length} / {summary.total} ONU · {activeOlt.base_url}
                </span>
              </div>
            </div>

            {loadingOnus ? (
              <div className="p-8 text-center text-xs text-[#766B83]">Memuat data ONU...</div>
            ) : items.length === 0 ? (
              <div className="p-8">
                <EmptyState
                  icon={<Radio className="h-5 w-5" />}
                  title={summary.total === 0 ? 'Belum ada data ONU tersimpan' : 'Tidak ada ONU sesuai filter'}
                  description={
                    summary.total === 0
                      ? 'Tekan "Sinkron Sekarang" untuk menarik data langsung dari web remote OLT, atau gunakan "Import HTML" untuk menempelkan tabel ONU dari browser Anda.'
                      : 'Coba ubah filter PON, status, atau kata kunci pencarian.'
                  }
                  action={
                    summary.total === 0 ? (
                      <div className="flex flex-wrap items-center justify-center gap-2">
                        <Button variant="primary" size="sm" onClick={() => setActiveTab('webview')}>
                          <Globe className="h-3.5 w-3.5" />
                          Buka Web Remote (WebView)
                        </Button>
                        {canManage && (
                          <Button variant="secondary" size="sm" onClick={() => setShowImportModal(true)}>
                            <ClipboardPaste className="h-3.5 w-3.5" />
                            Import Tabel HTML HiSFocus
                          </Button>
                        )}
                      </div>
                    ) : undefined
                  }
                />
              </div>
            ) : (
              <>
                {/* Desktop Table */}
                <div className="hidden md:block overflow-x-auto">
                  <table className="w-full text-left text-xs">
                    <thead>
                      <tr className="border-b border-[#E9E2F0] dark:border-[#2B223D] bg-[#F7F5FA] dark:bg-[#140F20] text-[#766B83] dark:text-[#9D8FB5]">
                        <th className="py-2.5 px-3 font-semibold">OnuId</th>
                        <th className="py-2.5 px-3 font-semibold">Name</th>
                        <th className="py-2.5 px-3 font-semibold">MacAddress</th>
                        <th className="py-2.5 px-3 font-semibold">Pelanggan</th>
                        <th className="py-2.5 px-2 font-semibold text-center">Status</th>
                        <th className="py-2.5 px-2 font-semibold text-right">Distance</th>
                        <th className="py-2.5 px-2 font-semibold text-right">Temp</th>
                        <th className="py-2.5 px-2 font-semibold text-right">TxPower</th>
                        <th className="py-2.5 px-3 font-semibold text-center">RxPower</th>
                        <th className="py-2.5 px-2 font-semibold text-center">Ver / Chip</th>
                        {canManage && <th className="py-2.5 px-3 font-semibold text-right">Tautan</th>}
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-[#F0EBF5] dark:divide-[#241B38]">
                      {items.map((onu) => {
                        const rxStyle = getRxQualityStyle(onu.rx_quality);
                        return (
                          <tr
                            key={onu.id}
                            className="transition-colors hover:bg-[#FAF7FD] dark:hover:bg-[#201733]"
                          >
                            <td className="py-2 px-3 font-mono font-medium whitespace-nowrap">
                              {onu.onu_id}
                            </td>
                            <td className="py-2 px-3 font-medium text-[#241B32] dark:text-[#F4EFFA]">
                              {onu.onu_name || '-'}
                            </td>
                            <td className="py-2 px-3 font-mono text-[11px] text-[#766B83] dark:text-[#9D8FB5] whitespace-nowrap">
                              {onu.mac_address || '-'}
                            </td>
                            <td className="py-2 px-3">
                              {onu.customer_id ? (
                                <div>
                                  <div className="font-medium text-[#241B32] dark:text-[#F4EFFA]">
                                    {onu.customer_name}
                                  </div>
                                  <div className="font-mono text-[10px] text-[#766B83] dark:text-[#9D8FB5]">
                                    {onu.customer_code} · via {onu.match_method || 'auto'}
                                  </div>
                                </div>
                              ) : (
                                <span className="text-[11px] text-[#766B83]/70">Belum tertaut</span>
                              )}
                            </td>
                            <td className="py-2 px-2 text-center">
                              <span
                                className={
                                  onu.status === 'online'
                                    ? 'text-[#16A34A] dark:text-emerald-400 font-semibold'
                                    : onu.status === 'offline'
                                      ? 'text-[#DC2626] dark:text-rose-400 font-semibold'
                                      : 'text-[#766B83]'
                                }
                              >
                                {onu.status === 'online' ? 'Up' : onu.status === 'offline' ? 'Down' : onu.status_raw || '-'}
                              </span>
                            </td>
                            <td className="py-2 px-2 text-right font-mono tabular-nums whitespace-nowrap">
                              {onu.distance_m !== null ? `${onu.distance_m} m` : '-'}
                            </td>
                            <td className="py-2 px-2 text-right font-mono tabular-nums whitespace-nowrap">
                              {onu.temperature_c !== null ? `${onu.temperature_c.toFixed(1)}°C` : '-'}
                            </td>
                            <td className="py-2 px-2 text-right font-mono tabular-nums whitespace-nowrap">
                              {onu.tx_power_dbm !== null ? onu.tx_power_dbm.toFixed(2) : '-'}
                            </td>
                            <td className={`py-2 px-3 text-center font-mono tabular-nums whitespace-nowrap ${rxStyle.cellClass}`}>
                              {onu.rx_power_dbm !== null ? onu.rx_power_dbm.toFixed(2) : '-'}
                            </td>
                            <td className="py-2 px-2 text-center font-mono text-[11px] text-[#766B83] dark:text-[#9D8FB5] whitespace-nowrap">
                              {onu.version || '-'} / {onu.chip_id || '-'}
                            </td>
                            {canManage && (
                              <td className="py-2 px-3 text-right whitespace-nowrap">
                                <button
                                  type="button"
                                  onClick={() => {
                                    setMatchTarget(onu);
                                    setCustomerSearch(onu.onu_name || '');
                                    setSelectedCustomerId(onu.customer_id ? String(onu.customer_id) : '');
                                  }}
                                  className="inline-flex items-center gap-1 rounded-lg px-2 py-1 text-[11px] font-medium text-[#7E22CE] dark:text-[#C084FC] hover:bg-[#F3E8FF] dark:hover:bg-[#9333EA]/20 cursor-pointer"
                                >
                                  <Link2 className="h-3 w-3" />
                                  {onu.customer_id ? 'Ubah' : 'Tautkan'}
                                </button>
                              </td>
                            )}
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>

                {/* Mobile Cards */}
                <div className="md:hidden divide-y divide-[#F0EBF5] dark:divide-[#241B38]">
                  {items.map((onu) => {
                    const rxStyle = getRxQualityStyle(onu.rx_quality);
                    return (
                      <div key={onu.id} className="p-3.5 space-y-2 text-xs">
                        <div className="flex items-start justify-between gap-2">
                          <div className="min-w-0">
                            <div className="font-semibold text-[#241B32] dark:text-[#F4EFFA] truncate">
                              {onu.onu_name || onu.onu_id}
                            </div>
                            <div className="font-mono text-[11px] text-[#766B83]">
                              {onu.onu_id} · {onu.mac_address || '-'}
                            </div>
                          </div>
                          <span className={`px-2 py-0.5 rounded-lg font-mono text-[11px] shrink-0 ${rxStyle.badgeClass}`}>
                            {onu.rx_power_dbm !== null ? `${onu.rx_power_dbm.toFixed(2)} dBm` : rxStyle.label}
                          </span>
                        </div>
                        <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] text-[#766B83] dark:text-[#9D8FB5]">
                          <span>
                            {onu.status === 'online' ? 'Up' : 'Down'} · {onu.distance_m ?? '-'}m ·{' '}
                            {onu.temperature_c !== null ? `${onu.temperature_c.toFixed(1)}°C` : '-'} · Tx{' '}
                            {onu.tx_power_dbm !== null ? onu.tx_power_dbm.toFixed(2) : '-'}
                          </span>
                          {canManage && (
                            <button
                              type="button"
                              onClick={() => {
                                setMatchTarget(onu);
                                setCustomerSearch(onu.onu_name || '');
                                setSelectedCustomerId(onu.customer_id ? String(onu.customer_id) : '');
                              }}
                              className="text-[#7E22CE] dark:text-[#C084FC] font-medium cursor-pointer"
                            >
                              {onu.customer_name || 'Tautkan Pelanggan'}
                            </button>
                          )}
                        </div>
                      </div>
                    );
                  })}
                </div>
              </>
            )}
          </Panel>
          </>
          )}
        </>
      )}

      {/* Config Modal */}
      <Modal
        open={showConfigModal}
        onClose={() => setShowConfigModal(false)}
        title={editingOltId ? 'Konfigurasi OLT HiSFocus' : 'Tambah OLT HiSFocus'}
        subtitle="Hubungkan web remote EPON (contoh: http://10.5.50.254)"
        size="lg"
        footer={
          <div className="w-full flex items-center justify-between gap-2">
            <div>
              {editingOltId && activeOlt && (
                <Button
                  variant="danger"
                  size="sm"
                  onClick={() => setDeleteTarget(activeOlt)}
                >
                  <Trash2 className="h-3.5 w-3.5" />
                  Hapus OLT
                </Button>
              )}
            </div>
            <div className="flex items-center gap-2">
              <Button variant="secondary" size="sm" onClick={() => setShowConfigModal(false)}>
                Batal
              </Button>
              <Button
                variant="primary"
                size="sm"
                onClick={() => saveOltMutation.mutate()}
                disabled={saveOltMutation.isPending || !form.name.trim() || !form.base_url.trim()}
              >
                {saveOltMutation.isPending ? 'Menyimpan...' : 'Simpan Konfigurasi'}
              </Button>
            </div>
          </div>
        }
      >
        <div className="space-y-4 text-xs">
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label className="block font-medium mb-1">Nama OLT *</label>
              <Input
                value={form.name}
                onChange={(e) => setForm((f) => ({ ...f, name: e.target.value }))}
                placeholder="OLT HiSFocus Utama"
              />
            </div>
            <div>
              <label className="block font-medium mb-1">Model / Tipe</label>
              <Input
                value={form.model}
                onChange={(e) => setForm((f) => ({ ...f, model: e.target.value }))}
                placeholder="2P1G DC Turbo Cooler"
              />
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label className="block font-medium mb-1">URL Dasar Web Remote *</label>
              <Input
                value={form.base_url}
                onChange={(e) => setForm((f) => ({ ...f, base_url: e.target.value }))}
                placeholder="http://10.5.50.254"
              />
            </div>
            <div>
              <label className="block font-medium mb-1">Mode Autentikasi</label>
              <Select
                value={form.auth_mode}
                onChange={(e) =>
                  setForm((f) => ({ ...f, auth_mode: e.target.value as OltFormState['auth_mode'] }))
                }
              >
                <option value="form_cookie">Form Login + Cookie</option>
                <option value="basic">HTTP Basic Auth</option>
                <option value="none">Tanpa Login</option>
              </Select>
            </div>
          </div>

          {form.auth_mode !== 'none' && (
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <label className="block font-medium mb-1">Username Login</label>
                <Input
                  value={form.username}
                  onChange={(e) => setForm((f) => ({ ...f, username: e.target.value }))}
                  placeholder="admin"
                />
              </div>
              <div>
                <label className="block font-medium mb-1">
                  Password Login {editingOltId && activeOlt?.has_password ? '(kosongkan jika tetap)' : ''}
                </label>
                <Input
                  type="password"
                  value={form.password}
                  onChange={(e) => setForm((f) => ({ ...f, password: e.target.value }))}
                  placeholder="••••••••"
                />
              </div>
            </div>
          )}

          {form.auth_mode === 'form_cookie' && (
            <div className="space-y-3 rounded-xl border border-[#E9E2F0] dark:border-[#2B223D] bg-[#FAF8FC] dark:bg-[#140F20] p-3">
              <div className="font-semibold text-[#241B32] dark:text-[#F4EFFA]">
                Endpoint Form Login (opsional — sesuaikan dengan form web HiSFocus)
              </div>
              <div>
                <label className="block font-medium mb-1">URL Login (path relatif atau penuh)</label>
                <Input
                  value={form.login_url}
                  onChange={(e) => setForm((f) => ({ ...f, login_url: e.target.value }))}
                  placeholder="/login.cgi atau /action/login.html"
                />
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                <div>
                  <label className="block font-medium mb-1">Field Username</label>
                  <Input
                    value={form.username_field}
                    onChange={(e) => setForm((f) => ({ ...f, username_field: e.target.value }))}
                    placeholder="username"
                  />
                </div>
                <div>
                  <label className="block font-medium mb-1">Field Password</label>
                  <Input
                    value={form.password_field}
                    onChange={(e) => setForm((f) => ({ ...f, password_field: e.target.value }))}
                    placeholder="password"
                  />
                </div>
                <div>
                  <label className="block font-medium mb-1">Extra Fields (query string)</label>
                  <Input
                    value={form.extra_login_fields}
                    onChange={(e) => setForm((f) => ({ ...f, extra_login_fields: e.target.value }))}
                    placeholder="lang=en"
                  />
                </div>
              </div>
            </div>
          )}

          <div>
            <label className="block font-medium mb-1">
              URL Halaman Daftar ONU / PON (pisahkan dengan baris baru atau koma untuk lebih dari 1 PON)
            </label>
            <textarea
              rows={3}
              value={form.pon_list_url}
              onChange={(e) => setForm((f) => ({ ...f, pon_list_url: e.target.value }))}
              placeholder={'/onu_list.cgi?pon=0/1/1\n/onu_list.cgi?pon=0/1/2'}
              className="w-full rounded-xl border border-[#E9E2F0] dark:border-[#34294B] bg-white dark:bg-[#120D1D] px-3 py-2 font-mono text-xs focus:border-[#9333EA] focus:outline-none focus:ring-2 focus:ring-[#9333EA]/20"
            />
            <p className="text-[11px] text-[#766B83] mt-1">
              Cara cepat mencari URL: buka tabel <span className="font-semibold">All ONU List</span> atau{' '}
              <span className="font-semibold">PON 0/1/1 ONU List</span> di browser, klik kanan pada tabel →{' '}
              <em>This Frame → Open Frame in New Tab</em>, lalu salin URL-nya ke sini.
            </p>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
            <div>
              <label className="block font-medium mb-1">Batas Low (dBm)</label>
              <Input
                type="number"
                step="0.1"
                value={form.rx_warn_threshold_dbm}
                onChange={(e) => setForm((f) => ({ ...f, rx_warn_threshold_dbm: e.target.value }))}
              />
            </div>
            <div>
              <label className="block font-medium mb-1">Batas Too Low (dBm)</label>
              <Input
                type="number"
                step="0.1"
                value={form.rx_critical_threshold_dbm}
                onChange={(e) => setForm((f) => ({ ...f, rx_critical_threshold_dbm: e.target.value }))}
              />
            </div>
            <div>
              <label className="block font-medium mb-1">Batas Too Strong (dBm)</label>
              <Input
                type="number"
                step="0.1"
                value={form.rx_strong_threshold_dbm}
                onChange={(e) => setForm((f) => ({ ...f, rx_strong_threshold_dbm: e.target.value }))}
              />
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 items-end">
            <label className="flex items-center gap-2 cursor-pointer pb-2">
              <input
                type="checkbox"
                checked={form.auto_sync_enabled}
                onChange={(e) => setForm((f) => ({ ...f, auto_sync_enabled: e.target.checked }))}
                className="rounded border-[#E9E2F0] text-[#9333EA]"
              />
              <span className="font-medium">Aktifkan Auto-Sinkron</span>
            </label>
            <div>
              <label className="block font-medium mb-1">Interval Auto-Sync (menit)</label>
              <Input
                type="number"
                min={2}
                max={1440}
                value={form.sync_interval_minutes}
                onChange={(e) => setForm((f) => ({ ...f, sync_interval_minutes: e.target.value }))}
              />
            </div>
            <div>
              <label className="block font-medium mb-1">Timeout HTTP (ms)</label>
              <Input
                type="number"
                min={3000}
                max={30000}
                step={1000}
                value={form.timeout_ms}
                onChange={(e) => setForm((f) => ({ ...f, timeout_ms: e.target.value }))}
              />
            </div>
          </div>
        </div>
      </Modal>

      {/* Import HTML / JSON Modal */}
      <Modal
        open={showImportModal}
        onClose={() => setShowImportModal(false)}
        title="Import HTML / JSON Tabel ONU HiSFocus"
        subtitle="Tempelkan kode sumber HTML tabel PON ONU List (Ctrl+U / Inspect) atau JSON untuk langsung disimpan & dicocokkan dengan pelanggan."
        size="lg"
        footer={
          <>
            <Button variant="secondary" size="sm" onClick={() => setShowImportModal(false)}>
              Batal
            </Button>
            <Button
              variant="primary"
              size="sm"
              disabled={!activeOlt || !importHtml.trim() || importMutation.isPending}
              onClick={() => activeOlt && importMutation.mutate({ id: activeOlt.id, html: importHtml })}
            >
              {importMutation.isPending ? 'Memproses...' : 'Parse & Simpan Data ONU'}
            </Button>
          </>
        }
      >
        <div className="space-y-3 text-xs">
          <textarea
            rows={12}
            value={importHtml}
            onChange={(e) => setImportHtml(e.target.value)}
            placeholder="<table><tr><th>OnuId</th><th>Name</th><th>MacAddress</th><th>Status</th>...</tr><tr><td>0/1/1:1</td><td>Relay Adel</td><td>1c:ae:cb:a1:66:b0</td><td>Up</td>...</tr></table>"
            className="w-full rounded-xl border border-[#E9E2F0] dark:border-[#34294B] bg-white dark:bg-[#120D1D] px-3 py-2 font-mono text-[11px] focus:border-[#9333EA] focus:outline-none focus:ring-2 focus:ring-[#9333EA]/20"
          />
          <p className="text-[11px] text-[#766B83]">
            Parser otomatis mengenali 11 kolom standar HiSFocus EPON (OnuId, Name, MacAddress, Status, Version, ChipId, PortNumber, Distance, Temperature, TxPower, RxPower) dan menautkan MAC/Nama ke data pelanggan.
          </p>
        </div>
      </Modal>

      {/* Sync Logs Modal */}
      <Modal
        open={showLogsModal}
        onClose={() => setShowLogsModal(false)}
        title="Riwayat Sinkronisasi OLT"
        subtitle={activeOlt?.name}
        size="lg"
        footer={
          <Button variant="secondary" size="sm" onClick={() => setShowLogsModal(false)}>
            Tutup
          </Button>
        }
      >
        <div className="space-y-2 text-xs">
          {(logsData?.items || []).length === 0 ? (
            <div className="text-center py-6 text-[#766B83]">Belum ada riwayat sinkronisasi.</div>
          ) : (
            <div className="divide-y divide-[#F0EBF5] dark:divide-[#241B38]">
              {(logsData?.items || []).map((log) => (
                <div key={log.id} className="py-2.5 flex items-start justify-between gap-3">
                  <div className="min-w-0">
                    <div className="flex items-center gap-2">
                      <span
                        className={
                          log.status === 'success'
                            ? 'text-[#16A34A] font-semibold'
                            : 'text-[#DC2626] font-semibold'
                        }
                      >
                        {log.status === 'success' ? 'Sukses' : 'Gagal'}
                      </span>
                      <span className="font-mono text-[11px] text-[#766B83]">{log.trigger_source}</span>
                      <span className="font-mono text-[11px] text-[#766B83]">{log.duration_ms} ms</span>
                    </div>
                    <p className="text-[#241B32] dark:text-[#F4EFFA] mt-0.5 break-words">{log.message}</p>
                  </div>
                  <div className="font-mono text-[10px] text-[#766B83] whitespace-nowrap shrink-0">
                    {formatDateTime(log.created_at)}
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      </Modal>

      {/* Match Customer Modal */}
      <Modal
        open={Boolean(matchTarget)}
        onClose={() => setMatchTarget(null)}
        title="Tautkan ONU ke Pelanggan"
        subtitle={matchTarget ? `${matchTarget.onu_id} · ${matchTarget.onu_name} (${matchTarget.mac_address})` : ''}
        size="md"
        footer={
          <div className="w-full flex items-center justify-between gap-2">
            <div>
              {matchTarget?.customer_id && (
                <Button
                  variant="ghost"
                  size="sm"
                  onClick={() =>
                    matchTarget && matchMutation.mutate({ onuDbId: matchTarget.id, customerId: null })
                  }
                  disabled={matchMutation.isPending}
                >
                  <Unlink2 className="h-3.5 w-3.5" />
                  Lepas Tautan
                </Button>
              )}
            </div>
            <div className="flex items-center gap-2">
              <Button variant="secondary" size="sm" onClick={() => setMatchTarget(null)}>
                Batal
              </Button>
              <Button
                variant="primary"
                size="sm"
                disabled={!matchTarget || !selectedCustomerId || matchMutation.isPending}
                onClick={() =>
                  matchTarget &&
                  matchMutation.mutate({ onuDbId: matchTarget.id, customerId: Number(selectedCustomerId) })
                }
              >
                Simpan Tautan
              </Button>
            </div>
          </div>
        }
      >
        <div className="space-y-3 text-xs">
          <div>
            <label className="block font-medium mb-1">Cari Pelanggan</label>
            <Input
              value={customerSearch}
              onChange={(e) => setCustomerSearch(e.target.value)}
              placeholder="Ketik nama atau kode pelanggan..."
            />
          </div>
          <div>
            <label className="block font-medium mb-1">Pilih Pelanggan</label>
            <Select
              value={selectedCustomerId}
              onChange={(e) => setSelectedCustomerId(e.target.value)}
            >
              <option value="">-- Pilih Pelanggan --</option>
              {(customersData || []).map((c) => (
                <option key={c.id} value={c.id}>
                  {c.full_name} ({c.customer_code})
                </option>
              ))}
            </Select>
          </div>
        </div>
      </Modal>

      <ConfirmDialog
        open={Boolean(deleteTarget)}
        title="Hapus Konfigurasi OLT"
        message={`Yakin ingin menghapus "${deleteTarget?.name || ''}" beserta seluruh data ONU dan riwayat sinkronisasinya?`}
        confirmLabel="Ya, Hapus"
        loading={deleteOltMutation.isPending}
        onConfirm={() => deleteTarget && deleteOltMutation.mutate(deleteTarget.id)}
        onCancel={() => setDeleteTarget(null)}
      />
    </div>
  );
}
