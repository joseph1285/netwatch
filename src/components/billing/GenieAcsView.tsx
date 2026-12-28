import React, { useEffect, useMemo, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  Activity,
  AlertTriangle,
  ArrowUpDown,
  CheckCircle2,
  Eye,
  EyeOff,
  Globe,
  Info,
  Link2,
  MapPin,
  MoreVertical,
  Plus,
  Power,
  Radio,
  RefreshCw,
  RotateCcw,
  Save,
  Search,
  Settings2,
  Sliders,
  Trash2,
  Wifi,
  X,
  XCircle,
} from 'lucide-react';
import { apiFetch } from '../../lib/api';
import { formatTanggalIndo } from '../../lib/billingFormat';
import { useAppStore } from '../../store/authStore';
import { Button, EmptyState, Input, Panel, Select } from '../ui';
import { BillingStatusBadge } from './BillingStatus';
import { OntRemoteModal } from './OntRemoteModal';

interface GenieConfig {
  id: number;
  enabled: boolean;
  acs_url: string;
  nbi_url: string;
  connection_request_url: string;
  auth_method: 'none' | 'basic' | 'bearer';
  username: string;
  has_password: boolean;
  has_api_token: boolean;
  connection_req_username: string;
  has_connection_req_password: boolean;
  auto_sync_enabled: boolean;
  sync_interval_minutes: number;
  sync_batch_limit: number;
  sync_schedule: string;
  timeout_ms: number;
  max_retries: number;
  param_ssid: string;
  param_wifi_password: string;
  param_pppoe_username: string;
  last_test_at: string | null;
  last_test_status: string;
  last_test_http_status: number | null;
  last_test_message: string;
  last_sync_at: string | null;
  last_sync_duration_ms: number;
  last_sync_updated_count: number;
  last_sync_new_count: number;
  last_sync_failed_count: number;
  last_sync_not_found_count: number;
  last_error: string;
  rx_warn_threshold_dbm: number;
  rx_critical_threshold_dbm: number;
  rx_stale_minutes: number;
}

interface GenieDevice {
  id: number;
  device_id: string;
  customer_id: number | null;
  customer_code: string | null;
  customer_name: string | null;
  whatsapp_number: string | null;
  serial_number: string;
  oui: string;
  product_class: string;
  manufacturer: string;
  model_name: string;
  hardware_version: string;
  software_version: string;
  firmware_version: string;
  ip_address: string;
  mac_address: string;
  pppoe_username: string;
  wan_status: string;
  wifi_ssid: string;
  wifi_security_mode: string;
  wifi_channel: string;
  wifi_band: string;
  wifi_enabled: number | null;
  wifi_clients_count: number | null;
  rx_power: string;
  rx_power_dbm: number | null;
  tx_power_dbm: number | null;
  rx_power_updated_at: string | null;
  rx_quality: 'good' | 'warn' | 'critical' | 'unknown';
  is_rx_stale: boolean;
  status: 'online' | 'offline' | 'unknown';
  last_inform_at: string | null;
  device_tag: string;
  location_note: string;
  odc_id: number | null;
  odp_id: number | null;
  odp_port: string;
  resolved_odp_id: number | null;
  resolved_odp_code: string | null;
  resolved_odp_name: string | null;
  resolved_odc_id: number | null;
  resolved_odc_code: string | null;
  resolved_odc_name: string | null;
  resolved_odp_port: string;
  last_reboot_at: string | null;
  last_reboot_status: string;
  has_issue: boolean;
  issue_summary: string;
  updated_at: string;
}

interface DevicesListResponse {
  items: GenieDevice[];
  total: number;
  page: number;
  limit: number;
  totalPages: number;
  summary: {
    total: number;
    online: number;
    offline: number;
    unknown: number;
    matched: number;
    unmatched: number;
    issues: number;
  };
  filterOptions: {
    vendors: string[];
    models: string[];
    odcs: Array<{ id: number; code: string; name: string }>;
    odps: Array<{ id: number; code: string; name: string; odc_id: number | null }>;
  };
}

interface WifiInterfaceDetail {
  interfaceIndex: number;
  model: 'tr069' | 'tr181';
  ssid: string;
  enabled: boolean | null;
  channel: string;
  band: string;
  standard: string;
  securityMode: string;
  connectedClientsCount: number | null;
  clients: Array<{ mac: string; ip: string; hostName: string; rssi: string }>;
  ssidPath: string;
  passwordPath: string;
  securityPath: string;
  supportedSecurityModes: string[];
}

interface GenieDeviceDetailResponse {
  device: GenieDevice & {
    customer_address?: string;
    customer_status?: string;
    payment_status?: string;
    customer_latitude?: number | null;
    customer_longitude?: number | null;
  };
  telemetry: {
    wanInterfaces?: Array<{ name: string; type: string; status: string; ip: string; mac: string; username: string }>;
    lanHosts?: Array<{ hostName: string; ip: string; mac: string; active: boolean; interfaceType: string }>;
    wifiInterfaces?: WifiInterfaceDetail[];
    supportedParams?: {
      pppoe: boolean;
      rxPower: boolean;
      txPower: boolean;
      wifi: boolean;
      wifiClients: boolean;
      wanIp: boolean;
    };
  };
  liveFetched: boolean;
  liveError: string;
  parameters: Array<{ path: string; value: string; type: string }>;
  activities: GenieActivityLog[];
}

interface GenieActivityLog {
  id: number;
  genieacs_device_id: string;
  customer_id: number | null;
  customer_code: string | null;
  customer_name: string | null;
  action_type: string;
  summary: string;
  details_json: string;
  status: string;
  http_status: number | null;
  error_message: string;
  actor_username: string;
  created_at: string;
}

interface TestConnectionResult {
  ok: boolean;
  httpStatus: number;
  latencyMs: number;
  checkedAt: string;
  message: string;
  sampleCount?: number;
}

function formatDateTimeShort(iso: string | null | undefined): string {
  if (!iso) return '-';
  const d = new Date(iso.includes('T') || iso.includes('Z') ? iso : `${iso.replace(' ', 'T')}Z`);
  if (Number.isNaN(d.getTime())) return iso;
  return d.toLocaleString('id-ID', {
    day: '2-digit',
    month: 'short',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  });
}

function formatRxDisplay(d: Pick<GenieDevice, 'rx_power' | 'rx_power_dbm' | 'rx_quality' | 'is_rx_stale'>) {
  if (d.rx_power_dbm !== null && d.rx_power_dbm !== undefined && Number.isFinite(d.rx_power_dbm)) {
    const colorClass =
      d.rx_quality === 'critical'
        ? 'text-red-600 dark:text-red-400'
        : d.rx_quality === 'warn'
          ? 'text-amber-600 dark:text-amber-400'
          : 'text-emerald-600 dark:text-emerald-400';
    const qualityLabel =
      d.rx_quality === 'critical' ? 'Kritis' : d.rx_quality === 'warn' ? 'Lemah' : 'Normal';
    return (
      <div>
        <div className={`font-mono tabular-nums font-semibold ${colorClass}`}>
          {d.rx_power_dbm.toFixed(2)} dBm
        </div>
        <div className="text-[10px] text-slate-500 flex items-center gap-1">
          <span>{qualityLabel}</span>
          {d.is_rx_stale && <span className="text-amber-500">· Data lama</span>}
        </div>
      </div>
    );
  }
  if (d.rx_power) {
    return <span className="font-mono text-slate-500">{d.rx_power}</span>;
  }
  return <span className="text-slate-400">-</span>;
}

const ACTION_LABELS: Record<string, string> = {
  wifi_change: 'Ubah WiFi',
  reboot: 'Restart ONT',
  tag_link: 'Tag & Pelanggan',
  config_set: 'Set Parameter',
  refresh_params: 'Refresh Parameter',
  sync: 'Sinkronisasi',
  test_connection: 'Tes Koneksi',
};

export function GenieAcsView() {
  const queryClient = useQueryClient();
  const user = useAppStore((s) => s.user);
  const openCustomerOnMap = useAppStore((s) => s.openCustomerOnMap);

  const canManageSettings = user?.roles.includes('super_admin') || user?.permissions.includes('settings:manage');
  const canWriteCustomers = user?.roles.includes('super_admin') || user?.permissions.includes('customers:write');
  const canWriteDevices = user?.roles.includes('super_admin') || user?.permissions.includes('devices:write');

  const [tab, setTab] = useState<'devices' | 'config' | 'logs'>('devices');
  const [notice, setNotice] = useState('');
  const [errorMsg, setErrorMsg] = useState('');

  // Device table filters, sorting & pagination
  const [search, setSearch] = useState('');
  const [statusFilter, setStatusFilter] = useState('all');
  const [matchedFilter, setMatchedFilter] = useState('all');
  const [vendorFilter, setVendorFilter] = useState('all');
  const [modelFilter, setModelFilter] = useState('all');
  const [odcFilter, setOdcFilter] = useState('0');
  const [odpFilter, setOdpFilter] = useState('0');
  const [sortBy, setSortBy] = useState('updated_at');
  const [sortDir, setSortDir] = useState<'asc' | 'desc'>('desc');
  const [page, setPage] = useState(1);
  const [limit, setLimit] = useState(25);

  // Modals state
  const [detailDeviceId, setDetailDeviceId] = useState<number | null>(null);
  const [detailLivePull, setDetailLivePull] = useState(false);
  const [remoteTarget, setRemoteTarget] = useState<{ open: boolean; ip: string; label: string }>({
    open: false,
    ip: '',
    label: '',
  });
  const [mobileActionDevice, setMobileActionDevice] = useState<GenieDevice | null>(null);

  const [configModalDevice, setConfigModalDevice] = useState<GenieDevice | null>(null);
  const [refreshObjectName, setRefreshObjectName] = useState('InternetGatewayDevice.');
  const [paramSearch, setParamSearch] = useState('');
  const [paramRows, setParamRows] = useState<Array<{ path: string; value: string; type: string }>>([
    { path: '', value: '', type: 'xsd:string' },
  ]);

  const [wifiModalDevice, setWifiModalDevice] = useState<GenieDevice | null>(null);
  const [wifiInterfacesForModal, setWifiInterfacesForModal] = useState<WifiInterfaceDetail[]>([]);
  const [wifiForm, setWifiForm] = useState({
    interfaceIndex: 1,
    ssid: '',
    wifiPassword: '',
    securityMode: '',
  });
  const [showWifiPass, setShowWifiPass] = useState(false);

  const [tagModalDevice, setTagModalDevice] = useState<GenieDevice | null>(null);
  const [tagForm, setTagForm] = useState({
    customerId: '',
    deviceTag: '',
    locationNote: '',
    odcId: '',
    odpId: '',
    odpPort: '',
    syncTagToGenieAcs: true,
    syncToCustomer: true,
  });

  const [rebootModalDevice, setRebootModalDevice] = useState<GenieDevice | null>(null);
  const [forceReboot, setForceReboot] = useState(false);

  // Logs filter
  const [logTabMode, setLogTabMode] = useState<'activity' | 'wifi'>('activity');
  const [logActionFilter, setLogActionFilter] = useState('all');
  const [logSearch, setLogSearch] = useState('');

  // Settings form state
  const [lastTestResult, setLastTestResult] = useState<TestConnectionResult | null>(null);
  const [showNbiPass, setShowNbiPass] = useState(false);
  const [cfgForm, setCfgForm] = useState({
    enabled: false,
    nbi_url: '',
    acs_url: '',
    connection_request_url: '',
    auth_method: 'none' as 'none' | 'basic' | 'bearer',
    username: '',
    password: '',
    clear_password: false,
    api_token: '',
    clear_api_token: false,
    connection_req_username: '',
    connection_req_password: '',
    clear_connection_req_password: false,
    auto_sync_enabled: false,
    sync_interval_minutes: 30,
    sync_batch_limit: 0,
    sync_schedule: '',
    timeout_ms: 10000,
    max_retries: 2,
    rx_warn_threshold_dbm: -25,
    rx_critical_threshold_dbm: -28,
    rx_stale_minutes: 60,
    param_ssid: 'InternetGatewayDevice.LANDevice.1.WLANConfiguration.1.SSID',
    param_wifi_password: 'InternetGatewayDevice.LANDevice.1.WLANConfiguration.1.KeyPassphrase',
    param_pppoe_username: 'InternetGatewayDevice.WANDevice.1.WANConnectionDevice.1.WANPPPConnection.1.Username',
  });

  const { data: configData } = useQuery({
    queryKey: ['genieacs-config'],
    queryFn: () => apiFetch<GenieConfig>('/api/billing/genieacs/config'),
  });

  useEffect(() => {
    if (configData) {
      setCfgForm((prev) => ({
        ...prev,
        enabled: configData.enabled,
        nbi_url: configData.nbi_url,
        acs_url: configData.acs_url,
        connection_request_url: configData.connection_request_url,
        auth_method: configData.auth_method || 'none',
        username: configData.username,
        password: '',
        clear_password: false,
        api_token: '',
        clear_api_token: false,
        connection_req_username: configData.connection_req_username,
        connection_req_password: '',
        clear_connection_req_password: false,
        auto_sync_enabled: configData.auto_sync_enabled,
        sync_interval_minutes: configData.sync_interval_minutes,
        sync_batch_limit: configData.sync_batch_limit,
        sync_schedule: configData.sync_schedule || '',
        timeout_ms: configData.timeout_ms,
        max_retries: configData.max_retries,
        rx_warn_threshold_dbm: configData.rx_warn_threshold_dbm ?? -25,
        rx_critical_threshold_dbm: configData.rx_critical_threshold_dbm ?? -28,
        rx_stale_minutes: configData.rx_stale_minutes ?? 60,
        param_ssid: configData.param_ssid,
        param_wifi_password: configData.param_wifi_password,
        param_pppoe_username: configData.param_pppoe_username,
      }));
    }
  }, [configData]);

  // Reset page when filter changes
  useEffect(() => {
    setPage(1);
  }, [search, statusFilter, matchedFilter, vendorFilter, modelFilter, odcFilter, odpFilter, limit]);

  const {
    data: devicesData,
    isLoading: devicesLoading,
    isFetching: devicesFetching,
    refetch: refetchDevices,
  } = useQuery({
    queryKey: [
      'genieacs-devices',
      search,
      statusFilter,
      matchedFilter,
      vendorFilter,
      modelFilter,
      odcFilter,
      odpFilter,
      sortBy,
      sortDir,
      page,
      limit,
    ],
    queryFn: () => {
      const qs = new URLSearchParams({
        search,
        status: statusFilter,
        matched: matchedFilter,
        vendor: vendorFilter,
        model: modelFilter,
        odcId: odcFilter,
        odpId: odpFilter,
        sortBy,
        sortDir,
        page: String(page),
        limit: String(limit),
      });
      return apiFetch<DevicesListResponse>(`/api/billing/genieacs/devices?${qs.toString()}`);
    },
  });

  const activeDeviceModalId = detailDeviceId ?? configModalDevice?.id ?? wifiModalDevice?.id ?? null;

  const {
    data: deviceDetailData,
    isFetching: detailLoading,
    refetch: refetchDetail,
  } = useQuery({
    queryKey: ['genieacs-device-detail', activeDeviceModalId, detailLivePull],
    queryFn: () =>
      apiFetch<GenieDeviceDetailResponse>(
        `/api/billing/genieacs/devices/${activeDeviceModalId}/detail${detailLivePull ? '?live=1' : ''}`
      ),
    enabled: activeDeviceModalId !== null,
  });

  useEffect(() => {
    if (wifiModalDevice && deviceDetailData?.device?.id === wifiModalDevice.id) {
      const list = deviceDetailData.telemetry?.wifiInterfaces || [];
      setWifiInterfacesForModal(list);
      const selected = list.find((w) => w.interfaceIndex === wifiForm.interfaceIndex) || list[0];
      if (selected && !wifiForm.ssid) {
        setWifiForm((prev) => ({
          ...prev,
          interfaceIndex: selected.interfaceIndex,
          ssid: selected.ssid || wifiModalDevice.wifi_ssid || '',
        }));
      }
    }
  }, [wifiModalDevice, deviceDetailData]);

  const { data: custList } = useQuery({
    queryKey: ['billing-customers-genielink'],
    queryFn: () =>
      apiFetch<{ items: Array<{ id: number; customer_code: string; full_name: string; pppoe_username: string; odp_id: number | null; ont_port: string }> }>(
        '/api/billing/customers?limit=400'
      ),
    enabled: tagModalDevice !== null,
  });

  const { data: activityLogs = [], isFetching: activityLoading, refetch: refetchActivities } = useQuery({
    queryKey: ['genieacs-activity-logs', logActionFilter, logSearch],
    queryFn: () => {
      const qs = new URLSearchParams({ actionType: logActionFilter, search: logSearch, limit: '150' });
      return apiFetch<GenieActivityLog[]>(`/api/billing/genieacs/activity-logs?${qs.toString()}`);
    },
    enabled: tab === 'logs' && logTabMode === 'activity',
  });

  const { data: wifiLogs = [] } = useQuery({
    queryKey: ['genieacs-wifi-logs'],
    queryFn: () =>
      apiFetch<
        Array<{
          id: number;
          genieacs_device_id: string;
          customer_name: string | null;
          new_ssid: string;
          status: string;
          error_message: string;
          requested_by: string;
          created_at: string;
        }>
      >('/api/billing/genieacs/wifi-logs'),
    enabled: tab === 'logs' && logTabMode === 'wifi',
  });

  const saveCfgMutation = useMutation({
    mutationFn: () =>
      apiFetch('/api/billing/genieacs/config', {
        method: 'PUT',
        body: JSON.stringify(cfgForm),
      }),
    onSuccess: () => {
      setErrorMsg('');
      setNotice('Pengaturan GenieACS berhasil disimpan di backend.');
      void queryClient.invalidateQueries({ queryKey: ['genieacs-config'] });
    },
    onError: (err) => setErrorMsg(err instanceof Error ? err.message : 'Gagal menyimpan pengaturan GenieACS'),
  });

  const testConnMutation = useMutation({
    mutationFn: () =>
      apiFetch<TestConnectionResult>('/api/billing/genieacs/test', {
        method: 'POST',
      }),
    onSuccess: (res) => {
      setLastTestResult(res);
      void queryClient.invalidateQueries({ queryKey: ['genieacs-config'] });
      void queryClient.invalidateQueries({ queryKey: ['genieacs-activity-logs'] });
      if (res.ok) {
        setErrorMsg('');
        setNotice(res.message);
      } else {
        setErrorMsg(res.message);
      }
    },
    onError: (err) => setErrorMsg(err instanceof Error ? err.message : 'Tes koneksi GenieACS gagal'),
  });

  const syncMutation = useMutation({
    mutationFn: () =>
      apiFetch<{
        ok: boolean;
        totalDevices: number;
        updatedCount: number;
        newCount: number;
        failedCount: number;
        matchedCustomers: number;
        unmatchedDevices: number;
        durationMs: number;
      }>('/api/billing/genieacs/sync', { method: 'POST' }),
    onSuccess: (res) => {
      setErrorMsg('');
      setNotice(
        `Sinkronisasi selesai (${res.durationMs} ms): ${res.totalDevices} ONT terbaca — ${res.updatedCount} diperbarui, ${res.newCount} baru, ${res.matchedCustomers} tertaut pelanggan, ${res.unmatchedDevices} belum tertaut.`
      );
      void refetchDevices();
      void queryClient.invalidateQueries({ queryKey: ['genieacs-config'] });
      void queryClient.invalidateQueries({ queryKey: ['genieacs-activity-logs'] });
    },
    onError: (err) => setErrorMsg(err instanceof Error ? err.message : 'Sync perangkat GenieACS gagal'),
  });

  const tagMappingMutation = useMutation({
    mutationFn: () =>
      apiFetch<{ ok: boolean; message: string }>(`/api/billing/genieacs/devices/${tagModalDevice!.id}/tag-mapping`, {
        method: 'POST',
        body: JSON.stringify({
          customerId: tagForm.customerId ? Number(tagForm.customerId) : null,
          deviceTag: tagForm.deviceTag,
          locationNote: tagForm.locationNote,
          odcId: tagForm.odcId ? Number(tagForm.odcId) : null,
          odpId: tagForm.odpId ? Number(tagForm.odpId) : null,
          odpPort: tagForm.odpPort,
          syncTagToGenieAcs: tagForm.syncTagToGenieAcs,
          syncToCustomer: tagForm.syncToCustomer,
        }),
      }),
    onSuccess: (res) => {
      setTagModalDevice(null);
      setErrorMsg('');
      setNotice(res.message);
      void refetchDevices();
      void queryClient.invalidateQueries({ queryKey: ['genieacs-device-detail'] });
      void queryClient.invalidateQueries({ queryKey: ['genieacs-activity-logs'] });
    },
    onError: (err) => setErrorMsg(err instanceof Error ? err.message : 'Gagal menyimpan tag & pemetaan ONT'),
  });

  const adminWifiMutation = useMutation({
    mutationFn: () =>
      apiFetch<{ ok: boolean; status: string; message: string }>(`/api/billing/genieacs/devices/${wifiModalDevice!.id}/wifi`, {
        method: 'POST',
        body: JSON.stringify(wifiForm),
      }),
    onSuccess: (res) => {
      setWifiModalDevice(null);
      setWifiForm({ interfaceIndex: 1, ssid: '', wifiPassword: '', securityMode: '' });
      setShowWifiPass(false);
      setErrorMsg('');
      setNotice(res.message);
      void refetchDevices();
      void queryClient.invalidateQueries({ queryKey: ['genieacs-device-detail'] });
      void queryClient.invalidateQueries({ queryKey: ['genieacs-wifi-logs'] });
      void queryClient.invalidateQueries({ queryKey: ['genieacs-activity-logs'] });
    },
    onError: (err) => setErrorMsg(err instanceof Error ? err.message : 'Gagal mengirim perubahan WiFi'),
  });

  const rebootMutation = useMutation({
    mutationFn: () =>
      apiFetch<{ ok: boolean; status: string; sentAt: string; message: string }>(
        `/api/billing/genieacs/devices/${rebootModalDevice!.id}/reboot`,
        {
          method: 'POST',
          body: JSON.stringify({ force: forceReboot }),
        }
      ),
    onSuccess: (res) => {
      setRebootModalDevice(null);
      setForceReboot(false);
      setErrorMsg('');
      setNotice(`${res.message} (Dikirim: ${formatDateTimeShort(res.sentAt)})`);
      void refetchDevices();
      void queryClient.invalidateQueries({ queryKey: ['genieacs-device-detail'] });
      void queryClient.invalidateQueries({ queryKey: ['genieacs-activity-logs'] });
    },
    onError: (err) => setErrorMsg(err instanceof Error ? err.message : 'Gagal mengirim perintah restart ONT'),
  });

  const refreshParamsMutation = useMutation({
    mutationFn: () =>
      apiFetch<{ ok: boolean; message: string }>(`/api/billing/genieacs/devices/${configModalDevice!.id}/refresh`, {
        method: 'POST',
        body: JSON.stringify({ objectName: refreshObjectName }),
      }),
    onSuccess: (res) => {
      setErrorMsg('');
      setNotice(res.message);
      setDetailLivePull(true);
      void refetchDetail();
      void refetchDevices();
      void queryClient.invalidateQueries({ queryKey: ['genieacs-activity-logs'] });
    },
    onError: (err) => setErrorMsg(err instanceof Error ? err.message : 'Gagal refresh parameter TR-069'),
  });

  const setParamsMutation = useMutation({
    mutationFn: () => {
      const validRows = paramRows.filter((r) => r.path.trim());
      return apiFetch<{ ok: boolean; message: string }>(
        `/api/billing/genieacs/devices/${configModalDevice!.id}/parameters`,
        {
          method: 'POST',
          body: JSON.stringify({ parameters: validRows }),
        }
      );
    },
    onSuccess: (res) => {
      setErrorMsg('');
      setNotice(res.message);
      setParamRows([{ path: '', value: '', type: 'xsd:string' }]);
      void refetchDetail();
      void queryClient.invalidateQueries({ queryKey: ['genieacs-activity-logs'] });
    },
    onError: (err) => setErrorMsg(err instanceof Error ? err.message : 'Gagal menerapkan parameter TR-069'),
  });

  const handleSort = (col: string) => {
    if (sortBy === col) {
      setSortDir((prev) => (prev === 'asc' ? 'desc' : 'asc'));
    } else {
      setSortBy(col);
      setSortDir('asc');
    }
  };

  const resetFilters = () => {
    setSearch('');
    setStatusFilter('all');
    setMatchedFilter('all');
    setVendorFilter('all');
    setModelFilter('all');
    setOdcFilter('0');
    setOdpFilter('0');
  };

  const hasActiveFilter =
    Boolean(search) ||
    statusFilter !== 'all' ||
    matchedFilter !== 'all' ||
    vendorFilter !== 'all' ||
    modelFilter !== 'all' ||
    odcFilter !== '0' ||
    odpFilter !== '0';

  const summary = devicesData?.summary ?? {
    total: 0,
    online: 0,
    offline: 0,
    unknown: 0,
    matched: 0,
    unmatched: 0,
    issues: 0,
  };
  const filterOptions = devicesData?.filterOptions ?? { vendors: [], models: [], odcs: [], odps: [] };

  const filteredModalOdps = useMemo(() => {
    if (!tagForm.odcId) return filterOptions.odps;
    return filterOptions.odps.filter((o) => String(o.odc_id || '') === tagForm.odcId);
  }, [filterOptions.odps, tagForm.odcId]);

  const filteredConfigParams = useMemo(() => {
    const list = deviceDetailData?.parameters || [];
    const q = paramSearch.trim().toLowerCase();
    if (!q) return list;
    return list.filter((p) => p.path.toLowerCase().includes(q) || p.value.toLowerCase().includes(q));
  }, [deviceDetailData?.parameters, paramSearch]);

  const effectiveTestDisplay = lastTestResult || (configData?.last_test_at
    ? {
        ok: configData.last_test_status === 'success',
        httpStatus: configData.last_test_http_status || 0,
        latencyMs: 0,
        checkedAt: configData.last_test_at,
        message: configData.last_test_message,
      }
    : null);

  return (
    <div className="space-y-5">
      {/* Header Bar */}
      <div className="flex flex-col lg:flex-row lg:items-center lg:justify-between gap-4">
        <div>
          <h1 className="text-xl font-bold tracking-tight">GenieACS &amp; Manajemen Perangkat ONT</h1>
          <div className="mt-1 flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-slate-500">
            <span>
              ACS Status:{' '}
              <strong className={configData?.enabled ? 'text-emerald-600 dark:text-emerald-400' : 'text-slate-400'}>
                {configData?.enabled ? 'Aktif' : 'Nonaktif'}
              </strong>
            </span>
            <span>·</span>
            <span>
              Koneksi:{' '}
              <strong
                className={
                  configData?.last_test_status === 'success'
                    ? 'text-emerald-600 dark:text-emerald-400'
                    : configData?.last_test_status === 'failed'
                      ? 'text-red-500'
                      : 'text-slate-400'
                }
              >
                {configData?.last_test_status === 'success'
                  ? 'Terhubung'
                  : configData?.last_test_status === 'failed'
                    ? 'Gagal'
                    : 'Belum Diuji'}
              </strong>
            </span>
            <span>·</span>
            <span className="font-mono">Sync Terakhir: {formatDateTimeShort(configData?.last_sync_at)}</span>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {canManageSettings && (
            <Button
              variant="secondary"
              size="sm"
              onClick={() => testConnMutation.mutate()}
              disabled={testConnMutation.isPending}
            >
              <Radio className="h-3.5 w-3.5" />
              {testConnMutation.isPending ? 'Menguji Koneksi...' : 'Test Connection'}
            </Button>
          )}
          {canWriteCustomers && (
            <Button size="sm" onClick={() => syncMutation.mutate()} disabled={syncMutation.isPending}>
              <RefreshCw className={`h-3.5 w-3.5 ${syncMutation.isPending ? 'animate-spin' : ''}`} />
              {syncMutation.isPending ? 'Menyinkronkan...' : 'Sinkronisasi Sekarang'}
            </Button>
          )}
        </div>
      </div>

      {/* Feedback banners */}
      {notice && (
        <div className="rounded-lg border border-emerald-300 dark:border-emerald-800 bg-emerald-50 dark:bg-emerald-950/30 px-4 py-2.5 text-xs flex items-center justify-between gap-4">
          <span className="flex items-center gap-2">
            <CheckCircle2 className="h-4 w-4 text-emerald-600 shrink-0" />
            {notice}
          </span>
          <button onClick={() => setNotice('')} className="underline cursor-pointer shrink-0">
            Tutup
          </button>
        </div>
      )}
      {errorMsg && (
        <div className="rounded-lg border border-red-300 dark:border-red-900 bg-red-50 dark:bg-red-950/30 px-4 py-2.5 text-xs flex items-center justify-between gap-4 text-red-700 dark:text-red-300">
          <span className="flex items-center gap-2">
            <XCircle className="h-4 w-4 shrink-0" />
            {errorMsg}
          </span>
          <button onClick={() => setErrorMsg('')} className="underline cursor-pointer shrink-0">
            Tutup
          </button>
        </div>
      )}

      {/* 5 Summary Stat Cards */}
      <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-5 gap-3.5">
        <Panel className="p-4">
          <div className="text-xs text-slate-500">Total Perangkat</div>
          <div className="mt-1 text-2xl font-bold font-mono tabular-nums">{summary.total}</div>
          <div className="mt-0.5 text-[11px] text-slate-400">{summary.matched} tertaut pelanggan</div>
        </Panel>
        <Panel className="p-4">
          <div className="text-xs text-slate-500">ONT Online</div>
          <div className="mt-1 text-2xl font-bold font-mono tabular-nums text-emerald-600 dark:text-emerald-400">
            {summary.online}
          </div>
          <div className="mt-0.5 text-[11px] text-slate-400">Inform &lt; 15 menit</div>
        </Panel>
        <Panel className="p-4">
          <div className="text-xs text-slate-500">ONT Offline</div>
          <div className="mt-1 text-2xl font-bold font-mono tabular-nums text-red-600 dark:text-red-400">
            {summary.offline}
          </div>
          <div className="mt-0.5 text-[11px] text-slate-400">
            {summary.unknown > 0 ? `${summary.unknown} status unknown` : 'Tidak ada Inform >15m'}
          </div>
        </Panel>
        <Panel className="p-4">
          <div className="text-xs text-slate-500">Belum Tertaut</div>
          <div className="mt-1 text-2xl font-bold font-mono tabular-nums text-amber-600 dark:text-amber-400">
            {summary.unmatched}
          </div>
          <div className="mt-0.5 text-[11px] text-slate-400">Perlu pemetaan manual</div>
        </Panel>
        <Panel className="p-4 col-span-2 sm:col-span-1">
          <div className="text-xs text-slate-500">Bermasalah</div>
          <div className="mt-1 text-2xl font-bold font-mono tabular-nums text-rose-600 dark:text-rose-400">
            {summary.issues}
          </div>
          <div className="mt-0.5 text-[11px] text-slate-400">Offline / RX lemah / reboot gagal</div>
        </Panel>
      </div>

      {/* Main Sub-Navigation Tabs */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="inline-flex rounded-md border border-slate-200 dark:border-slate-800 p-0.5 bg-white dark:bg-[#0F172A] text-xs">
          <button
            type="button"
            onClick={() => setTab('devices')}
            className={`px-3.5 py-1.5 rounded font-medium cursor-pointer transition-colors ${
              tab === 'devices' ? 'bg-sky-600 text-white' : 'text-slate-600 dark:text-slate-300 hover:text-slate-900 dark:hover:text-white'
            }`}
          >
            Dashboard Perangkat
          </button>
          <button
            type="button"
            onClick={() => setTab('config')}
            className={`px-3.5 py-1.5 rounded font-medium cursor-pointer transition-colors ${
              tab === 'config' ? 'bg-sky-600 text-white' : 'text-slate-600 dark:text-slate-300 hover:text-slate-900 dark:hover:text-white'
            }`}
          >
            Pengaturan GenieACS
          </button>
          <button
            type="button"
            onClick={() => setTab('logs')}
            className={`px-3.5 py-1.5 rounded font-medium cursor-pointer transition-colors ${
              tab === 'logs' ? 'bg-sky-600 text-white' : 'text-slate-600 dark:text-slate-300 hover:text-slate-900 dark:hover:text-white'
            }`}
          >
            Histori Aktivitas
          </button>
        </div>

        {tab === 'devices' && (
          <Button variant="secondary" size="sm" onClick={() => void refetchDevices()} disabled={devicesFetching}>
            <RefreshCw className={`h-3.5 w-3.5 ${devicesFetching ? 'animate-spin' : ''}`} /> Refresh Tabel
          </Button>
        )}
      </div>

      {/* TAB 1: DEVICES DASHBOARD */}
      {tab === 'devices' && (
        <div className="space-y-4">
          <Panel className="p-4 space-y-3">
            <div className="grid grid-cols-1 md:grid-cols-12 gap-2.5 text-xs">
              <div className="md:col-span-4 relative">
                <Search className="h-3.5 w-3.5 text-slate-400 absolute left-3 top-2.5" />
                <Input
                  value={search}
                  onChange={(e) => setSearch(e.target.value)}
                  placeholder="Cari PPPoE, nama/kode pelanggan, SN, SSID, model, IP..."
                  className="pl-8"
                />
              </div>
              <div className="md:col-span-2">
                <Select value={statusFilter} onChange={(e) => setStatusFilter(e.target.value)}>
                  <option value="all">Semua Status</option>
                  <option value="online">Online</option>
                  <option value="offline">Offline</option>
                  <option value="unknown">Unknown</option>
                  <option value="issue">Bermasalah</option>
                </Select>
              </div>
              <div className="md:col-span-2">
                <Select value={matchedFilter} onChange={(e) => setMatchedFilter(e.target.value)}>
                  <option value="all">Semua Relasi</option>
                  <option value="matched">Sudah Tertaut</option>
                  <option value="unmatched">Belum Tertaut</option>
                </Select>
              </div>
              <div className="md:col-span-2">
                <Select value={vendorFilter} onChange={(e) => setVendorFilter(e.target.value)}>
                  <option value="all">Semua Vendor</option>
                  {filterOptions.vendors.map((v) => (
                    <option key={v} value={v}>
                      {v}
                    </option>
                  ))}
                </Select>
              </div>
              <div className="md:col-span-2">
                <Select value={modelFilter} onChange={(e) => setModelFilter(e.target.value)}>
                  <option value="all">Semua Model</option>
                  {filterOptions.models.map((m) => (
                    <option key={m} value={m}>
                      {m}
                    </option>
                  ))}
                </Select>
              </div>
            </div>

            <div className="flex flex-wrap items-center justify-between gap-2.5 text-xs">
              <div className="flex flex-wrap items-center gap-2">
                <Select
                  value={odcFilter}
                  onChange={(e) => {
                    setOdcFilter(e.target.value);
                    setOdpFilter('0');
                  }}
                  className="w-44"
                >
                  <option value="0">Semua ODC</option>
                  {filterOptions.odcs.map((o) => (
                    <option key={o.id} value={String(o.id)}>
                      {o.code} · {o.name}
                    </option>
                  ))}
                </Select>
                <Select value={odpFilter} onChange={(e) => setOdpFilter(e.target.value)} className="w-48">
                  <option value="0">Semua ODP</option>
                  {filterOptions.odps
                    .filter((o) => odcFilter === '0' || String(o.odc_id || '') === odcFilter)
                    .map((o) => (
                      <option key={o.id} value={String(o.id)}>
                        {o.code} · {o.name}
                      </option>
                    ))}
                </Select>
                {hasActiveFilter && (
                  <Button variant="ghost" size="sm" onClick={resetFilters}>
                    <RotateCcw className="h-3.5 w-3.5" /> Reset Filter
                  </Button>
                )}
              </div>

              <div className="flex items-center gap-2 text-slate-500">
                <span>Tampilkan:</span>
                <Select value={String(limit)} onChange={(e) => setLimit(Number(e.target.value))} className="w-24">
                  <option value="10">10</option>
                  <option value="25">25</option>
                  <option value="50">50</option>
                  <option value="100">100</option>
                </Select>
              </div>
            </div>
          </Panel>

          <Panel className="overflow-hidden">
            <div className="overflow-x-auto">
              <table className="w-full text-xs whitespace-nowrap">
                <thead>
                  <tr className="border-b border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-900/50 text-slate-500">
                    <th className="px-3 py-3 text-left font-medium">
                      <button type="button" onClick={() => handleSort('status')} className="inline-flex items-center gap-1 cursor-pointer hover:text-slate-900 dark:hover:text-white">
                        Status <ArrowUpDown className="h-3 w-3" />
                      </button>
                    </th>
                    <th className="px-3 py-3 text-left font-medium">
                      <button type="button" onClick={() => handleSort('pppoe_username')} className="inline-flex items-center gap-1 cursor-pointer hover:text-slate-900 dark:hover:text-white">
                        PPPoE Username <ArrowUpDown className="h-3 w-3" />
                      </button>
                    </th>
                    <th className="px-3 py-3 text-left font-medium">
                      <button type="button" onClick={() => handleSort('customer_name')} className="inline-flex items-center gap-1 cursor-pointer hover:text-slate-900 dark:hover:text-white">
                        Nama Pelanggan <ArrowUpDown className="h-3 w-3" />
                      </button>
                    </th>
                    <th className="px-3 py-3 text-left font-medium">IP Address</th>
                    <th className="px-3 py-3 text-left font-medium">
                      <button type="button" onClick={() => handleSort('wifi_ssid')} className="inline-flex items-center gap-1 cursor-pointer hover:text-slate-900 dark:hover:text-white">
                        SSID WiFi <ArrowUpDown className="h-3 w-3" />
                      </button>
                    </th>
                    <th className="px-3 py-3 text-right font-medium">
                      <button type="button" onClick={() => handleSort('rx_power_dbm')} className="inline-flex items-center gap-1 cursor-pointer hover:text-slate-900 dark:hover:text-white">
                        RX Power <ArrowUpDown className="h-3 w-3" />
                      </button>
                    </th>
                    <th className="px-3 py-3 text-left font-medium">
                      <button type="button" onClick={() => handleSort('model_name')} className="inline-flex items-center gap-1 cursor-pointer hover:text-slate-900 dark:hover:text-white">
                        Model ONT <ArrowUpDown className="h-3 w-3" />
                      </button>
                    </th>
                    <th className="px-3 py-3 text-right font-medium">
                      <button type="button" onClick={() => handleSort('wifi_clients_count')} className="inline-flex items-center gap-1 cursor-pointer hover:text-slate-900 dark:hover:text-white">
                        User Konek <ArrowUpDown className="h-3 w-3" />
                      </button>
                    </th>
                    <th className="px-2 md:px-3 py-3 text-right font-medium sticky right-0 bg-slate-50 dark:bg-slate-900/95">Aksi</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 dark:divide-slate-800/70">
                  {devicesLoading && (
                    <tr>
                      <td colSpan={9} className="px-4 py-10 text-center text-slate-500">
                        Memuat daftar perangkat GenieACS...
                      </td>
                    </tr>
                  )}
                  {!devicesLoading &&
                    (devicesData?.items || []).map((d) => (
                      <tr key={d.id} className="hover:bg-slate-50/70 dark:hover:bg-slate-800/30">
                        <td className="px-3 py-2.5">
                          <div className="flex items-center gap-1.5">
                            <BillingStatusBadge status={d.status} />
                            {d.has_issue && (
                              <span title={d.issue_summary || 'Perangkat bermasalah'}>
                                <AlertTriangle className="h-3.5 w-3.5 text-amber-500" />
                              </span>
                            )}
                          </div>
                        </td>
                        <td className="px-3 py-2.5 font-mono">{d.pppoe_username || '-'}</td>
                        <td className="px-3 py-2.5">
                          {d.customer_name ? (
                            <span className="font-medium text-sky-600 dark:text-sky-400">{d.customer_name}</span>
                          ) : (
                            <span className="text-amber-600 dark:text-amber-400">Belum terhubung</span>
                          )}
                          {d.device_tag && (
                            <div className="text-[10px] font-mono text-slate-500">Tag: {d.device_tag}</div>
                          )}
                        </td>
                        <td className="px-3 py-2.5 font-mono">{d.ip_address || '-'}</td>
                        <td className="px-3 py-2.5 font-mono">{d.wifi_ssid || '-'}</td>
                        <td className="px-3 py-2.5 text-right">{formatRxDisplay(d)}</td>
                        <td className="px-3 py-2.5 font-mono">{d.model_name || '-'}</td>
                        <td className="px-3 py-2.5 text-right font-mono tabular-nums">
                          {d.wifi_clients_count !== null && d.wifi_clients_count !== undefined
                            ? d.wifi_clients_count
                            : <span className="text-slate-400">-</span>}
                        </td>
                        <td className="px-2 md:px-3 py-2.5 text-right sticky right-0 bg-white dark:bg-[#0F172A]">
                          <div className="md:hidden inline-flex items-center">
                            <Button
                              variant="ghost"
                              size="sm"
                              onClick={() => setMobileActionDevice(d)}
                              title="Menu Aksi ONT"
                              aria-label="Menu Aksi ONT"
                            >
                              <MoreVertical className="h-4 w-4 text-slate-600 dark:text-slate-300" />
                            </Button>
                          </div>
                          <div className="hidden md:inline-flex items-center gap-0.5">
                            <Button
                              variant="ghost"
                              size="sm"
                              onClick={() => {
                                setDetailLivePull(false);
                                setDetailDeviceId(d.id);
                              }}
                              title="Detail Perangkat ONT"
                            >
                              <Info className="h-3.5 w-3.5 text-slate-600 dark:text-slate-300" />
                            </Button>
                            {d.ip_address && (
                              <Button
                                variant="ghost"
                                size="sm"
                                onClick={() =>
                                  setRemoteTarget({
                                    open: true,
                                    ip: d.ip_address || '',
                                    label: d.customer_name || d.pppoe_username || d.ip_address || '',
                                  })
                                }
                                title={`Remote Web ONT (${d.ip_address})`}
                              >
                                <Globe className="h-3.5 w-3.5 text-[#9333EA] dark:text-[#C084FC]" />
                              </Button>
                            )}
                            {canWriteDevices && (
                              <Button
                                variant="ghost"
                                size="sm"
                                onClick={() => {
                                  setDetailLivePull(false);
                                  setConfigModalDevice(d);
                                }}
                                title="Konfigurasi Parameter TR-069"
                              >
                                <Sliders className="h-3.5 w-3.5 text-indigo-500" />
                              </Button>
                            )}
                            {canWriteCustomers && (
                              <>
                                <Button
                                  variant="ghost"
                                  size="sm"
                                  onClick={() => {
                                    setDetailLivePull(false);
                                    setWifiModalDevice(d);
                                    setWifiForm({
                                      interfaceIndex: 1,
                                      ssid: d.wifi_ssid || '',
                                      wifiPassword: '',
                                      securityMode: '',
                                    });
                                    setShowWifiPass(false);
                                  }}
                                  title="Edit SSID & Password WiFi"
                                >
                                  <Wifi className="h-3.5 w-3.5 text-sky-500" />
                                </Button>
                                <Button
                                  variant="ghost"
                                  size="sm"
                                  onClick={() => {
                                    setTagModalDevice(d);
                                    setTagForm({
                                      customerId: d.customer_id ? String(d.customer_id) : '',
                                      deviceTag: d.device_tag || '',
                                      locationNote: d.location_note || '',
                                      odcId: d.resolved_odc_id ? String(d.resolved_odc_id) : '',
                                      odpId: d.resolved_odp_id ? String(d.resolved_odp_id) : '',
                                      odpPort: d.resolved_odp_port || '',
                                      syncTagToGenieAcs: true,
                                      syncToCustomer: true,
                                    });
                                  }}
                                  title="Edit Tag, ODP & Pelanggan"
                                >
                                  <Link2 className="h-3.5 w-3.5 text-emerald-500" />
                                </Button>
                              </>
                            )}
                            {canWriteDevices && (
                              <Button
                                variant="ghost"
                                size="sm"
                                onClick={() => {
                                  setRebootModalDevice(d);
                                  setForceReboot(false);
                                }}
                                title="Restart ONT"
                              >
                                <Power className="h-3.5 w-3.5 text-rose-500" />
                              </Button>
                            )}
                          </div>
                        </td>
                      </tr>
                    ))}
                </tbody>
              </table>
            </div>

            {!devicesLoading && (devicesData?.items || []).length === 0 && (
              <EmptyState
                title={hasActiveFilter ? 'Tidak ada perangkat sesuai filter' : 'Belum ada data ONT GenieACS'}
                description={
                  hasActiveFilter
                    ? 'Coba ubah kata kunci pencarian atau reset filter di atas.'
                    : 'Konfigurasikan URL GenieACS NBI pada tab Pengaturan GenieACS lalu klik Sinkronisasi Sekarang.'
                }
              />
            )}

            {/* Pagination Footer */}
            {(devicesData?.total || 0) > 0 && (
              <div className="px-4 py-3 border-t border-slate-200 dark:border-slate-800 flex flex-wrap items-center justify-between gap-3 text-xs text-slate-500">
                <div className="font-mono tabular-nums">
                  Menampilkan {(page - 1) * limit + 1}–{Math.min(page * limit, devicesData?.total || 0)} dari{' '}
                  {devicesData?.total || 0} perangkat
                </div>
                <div className="flex items-center gap-2">
                  <Button
                    variant="secondary"
                    size="sm"
                    disabled={page <= 1}
                    onClick={() => setPage((p) => Math.max(1, p - 1))}
                  >
                    Sebelumnya
                  </Button>
                  <span className="font-mono tabular-nums">
                    Hal {page} / {devicesData?.totalPages || 1}
                  </span>
                  <Button
                    variant="secondary"
                    size="sm"
                    disabled={page >= (devicesData?.totalPages || 1)}
                    onClick={() => setPage((p) => p + 1)}
                  >
                    Berikutnya
                  </Button>
                </div>
              </div>
            )}
          </Panel>
        </div>
      )}

      {/* TAB 2: GENIEACS SETTINGS */}
      {tab === 'config' && (
        <div className="space-y-4">
          {/* Diagnostic Card for Test Connection */}
          {effectiveTestDisplay && (
            <Panel
              className={`p-4 border-l-4 ${
                effectiveTestDisplay.ok
                  ? 'border-l-emerald-500'
                  : 'border-l-red-500'
              }`}
            >
              <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                <div className="flex items-center gap-2 font-semibold">
                  {effectiveTestDisplay.ok ? (
                    <CheckCircle2 className="h-4 w-4 text-emerald-500" />
                  ) : (
                    <XCircle className="h-4 w-4 text-red-500" />
                  )}
                  <span>
                    Hasil Tes Koneksi GenieACS:{' '}
                    {effectiveTestDisplay.ok ? 'Berhasil Terhubung' : 'Gagal Terhubung'}
                  </span>
                </div>
                <div className="font-mono text-[11px] text-slate-500">
                  HTTP: {effectiveTestDisplay.httpStatus || '-'}
                  {effectiveTestDisplay.latencyMs ? ` · ${effectiveTestDisplay.latencyMs} ms` : ''} ·{' '}
                  {formatDateTimeShort(effectiveTestDisplay.checkedAt)}
                </div>
              </div>
              <p className="mt-1.5 text-xs text-slate-600 dark:text-slate-300">{effectiveTestDisplay.message}</p>
            </Panel>
          )}

          {/* Section A: Connection & Security */}
          <Panel className="p-5 space-y-4">
            <div className="flex items-center justify-between border-b border-slate-200 dark:border-slate-800 pb-3">
              <div>
                <h2 className="text-sm font-bold">A. Koneksi &amp; Keamanan API GenieACS</h2>
                <p className="text-xs text-slate-500">
                  Credential disimpan terenkripsi di backend dan tidak pernah dikirim ulang ke browser atau disimpan di localStorage.
                </p>
              </div>
              <BillingStatusBadge status={cfgForm.enabled ? 'active' : 'inactive'} />
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4 text-xs">
              <div>
                <label className="block mb-1 font-medium">Status Integrasi</label>
                <Select
                  value={cfgForm.enabled ? '1' : '0'}
                  onChange={(e) => setCfgForm({ ...cfgForm, enabled: e.target.value === '1' })}
                  disabled={!canManageSettings}
                >
                  <option value="1">Aktif</option>
                  <option value="0">Nonaktif</option>
                </Select>
              </div>

              <div>
                <label className="block mb-1 font-medium">URL GenieACS NBI (Port 7557) *</label>
                <Input
                  value={cfgForm.nbi_url}
                  onChange={(e) => setCfgForm({ ...cfgForm, nbi_url: e.target.value })}
                  placeholder="http://10.10.10.2:7557"
                  disabled={!canManageSettings}
                />
              </div>

              <div>
                <label className="block mb-1 font-medium">URL ACS CWMP (Port 7547)</label>
                <Input
                  value={cfgForm.acs_url}
                  onChange={(e) => setCfgForm({ ...cfgForm, acs_url: e.target.value })}
                  placeholder="http://acs.ispanda.id:7547"
                  disabled={!canManageSettings}
                />
              </div>

              <div>
                <label className="block mb-1 font-medium">URL Connection Request (Opsional)</label>
                <Input
                  value={cfgForm.connection_request_url}
                  onChange={(e) => setCfgForm({ ...cfgForm, connection_request_url: e.target.value })}
                  placeholder="http://10.10.10.2:7557"
                  disabled={!canManageSettings}
                />
              </div>

              <div>
                <label className="block mb-1 font-medium">Metode Autentikasi NBI</label>
                <Select
                  value={cfgForm.auth_method}
                  onChange={(e) => setCfgForm({ ...cfgForm, auth_method: e.target.value as 'none' | 'basic' | 'bearer' })}
                  disabled={!canManageSettings}
                >
                  <option value="none">Tanpa Autentikasi (LAN Privat)</option>
                  <option value="basic">HTTP Basic Auth (Username &amp; Password)</option>
                  <option value="bearer">API Bearer Token</option>
                </Select>
              </div>

              <div>
                <label className="block mb-1 font-medium">Username NBI</label>
                <Input
                  value={cfgForm.username}
                  onChange={(e) => setCfgForm({ ...cfgForm, username: e.target.value })}
                  placeholder="admin"
                  disabled={!canManageSettings}
                />
              </div>

              <div>
                <div className="flex items-center justify-between mb-1">
                  <label className="font-medium">
                    Password NBI {configData?.has_password ? '(Tersimpan)' : ''}
                  </label>
                  {configData?.has_password && canManageSettings && (
                    <label className="inline-flex items-center gap-1 text-[11px] text-rose-500 cursor-pointer">
                      <input
                        type="checkbox"
                        checked={cfgForm.clear_password}
                        onChange={(e) => setCfgForm({ ...cfgForm, clear_password: e.target.checked, password: '' })}
                      />
                      Hapus
                    </label>
                  )}
                </div>
                <div className="relative">
                  <Input
                    type={showNbiPass ? 'text' : 'password'}
                    value={cfgForm.password}
                    onChange={(e) => setCfgForm({ ...cfgForm, password: e.target.value, clear_password: false })}
                    placeholder={configData?.has_password ? 'Kosongkan jika tidak ganti password' : 'Masukkan password NBI'}
                    disabled={!canManageSettings || cfgForm.clear_password}
                    className="pr-9"
                  />
                  <button
                    type="button"
                    onClick={() => setShowNbiPass((v) => !v)}
                    className="absolute right-2.5 top-2 text-slate-400 hover:text-slate-600 cursor-pointer"
                    title="Tampilkan / Sembunyikan Password"
                  >
                    {showNbiPass ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
                  </button>
                </div>
              </div>

              <div>
                <div className="flex items-center justify-between mb-1">
                  <label className="font-medium">
                    Bearer API Token {configData?.has_api_token ? '(Tersimpan)' : ''}
                  </label>
                  {configData?.has_api_token && canManageSettings && (
                    <label className="inline-flex items-center gap-1 text-[11px] text-rose-500 cursor-pointer">
                      <input
                        type="checkbox"
                        checked={cfgForm.clear_api_token}
                        onChange={(e) => setCfgForm({ ...cfgForm, clear_api_token: e.target.checked, api_token: '' })}
                      />
                      Hapus
                    </label>
                  )}
                </div>
                <Input
                  type="password"
                  value={cfgForm.api_token}
                  onChange={(e) => setCfgForm({ ...cfgForm, api_token: e.target.value, clear_api_token: false })}
                  placeholder={configData?.has_api_token ? 'Kosongkan jika tidak ganti token' : 'Masukkan API token'}
                  disabled={!canManageSettings || cfgForm.clear_api_token}
                />
              </div>

              <div className="grid grid-cols-2 gap-2">
                <div>
                  <label className="block mb-1 font-medium">Timeout (ms)</label>
                  <Input
                    type="number"
                    value={cfgForm.timeout_ms}
                    onChange={(e) => setCfgForm({ ...cfgForm, timeout_ms: Number(e.target.value) })}
                    disabled={!canManageSettings}
                  />
                </div>
                <div>
                  <label className="block mb-1 font-medium">Retry Gagal</label>
                  <Input
                    type="number"
                    value={cfgForm.max_retries}
                    onChange={(e) => setCfgForm({ ...cfgForm, max_retries: Number(e.target.value) })}
                    disabled={!canManageSettings}
                  />
                </div>
              </div>

              <div>
                <label className="block mb-1 font-medium">Connection Request Username</label>
                <Input
                  value={cfgForm.connection_req_username}
                  onChange={(e) => setCfgForm({ ...cfgForm, connection_req_username: e.target.value })}
                  disabled={!canManageSettings}
                />
              </div>

              <div>
                <div className="flex items-center justify-between mb-1">
                  <label className="font-medium">
                    Conn. Request Password {configData?.has_connection_req_password ? '(Tersimpan)' : ''}
                  </label>
                  {configData?.has_connection_req_password && canManageSettings && (
                    <label className="inline-flex items-center gap-1 text-[11px] text-rose-500 cursor-pointer">
                      <input
                        type="checkbox"
                        checked={cfgForm.clear_connection_req_password}
                        onChange={(e) =>
                          setCfgForm({ ...cfgForm, clear_connection_req_password: e.target.checked, connection_req_password: '' })
                        }
                      />
                      Hapus
                    </label>
                  )}
                </div>
                <Input
                  type="password"
                  value={cfgForm.connection_req_password}
                  onChange={(e) =>
                    setCfgForm({ ...cfgForm, connection_req_password: e.target.value, clear_connection_req_password: false })
                  }
                  placeholder="Kosongkan jika tetap"
                  disabled={!canManageSettings || cfgForm.clear_connection_req_password}
                />
              </div>
            </div>
          </Panel>

          {/* Section B: Auto Sync & Last Sync Statistics */}
          <Panel className="p-5 space-y-4">
            <div className="border-b border-slate-200 dark:border-slate-800 pb-3">
              <h2 className="text-sm font-bold">B. Sinkronisasi Perangkat &amp; Statistik Terakhir</h2>
              <p className="text-xs text-slate-500">
                Sinkronisasi memperbarui status ONT, PPPoE, SSID, dan RX Power tanpa pernah membuat atau menimpa data pelanggan secara otomatis.
              </p>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4 text-xs">
              <div>
                <label className="block mb-1 font-medium">Auto-Sync Terjadwal</label>
                <Select
                  value={cfgForm.auto_sync_enabled ? '1' : '0'}
                  onChange={(e) => setCfgForm({ ...cfgForm, auto_sync_enabled: e.target.value === '1' })}
                  disabled={!canManageSettings}
                >
                  <option value="1">Aktif</option>
                  <option value="0">Manual Saja</option>
                </Select>
              </div>
              <div>
                <label className="block mb-1 font-medium">Interval Sync (Menit)</label>
                <Input
                  type="number"
                  value={cfgForm.sync_interval_minutes}
                  onChange={(e) => setCfgForm({ ...cfgForm, sync_interval_minutes: Number(e.target.value) })}
                  disabled={!canManageSettings}
                />
              </div>
              <div>
                <label className="block mb-1 font-medium">Batas Batch Sync (0 = Semua)</label>
                <Input
                  type="number"
                  value={cfgForm.sync_batch_limit}
                  onChange={(e) => setCfgForm({ ...cfgForm, sync_batch_limit: Number(e.target.value) })}
                  disabled={!canManageSettings}
                />
              </div>
              <div>
                <label className="block mb-1 font-medium">Catatan Jadwal / Window</label>
                <Input
                  value={cfgForm.sync_schedule}
                  onChange={(e) => setCfgForm({ ...cfgForm, sync_schedule: e.target.value })}
                  placeholder="cth: Tiap 30 menit"
                  disabled={!canManageSettings}
                />
              </div>
            </div>

            <div className="grid grid-cols-2 sm:grid-cols-5 gap-3 pt-2 text-xs">
              <div className="p-3 rounded-md bg-slate-50 dark:bg-slate-900/50 border border-slate-200 dark:border-slate-800">
                <div className="text-slate-500">Sync Terakhir</div>
                <div className="mt-0.5 font-mono font-semibold">{formatDateTimeShort(configData?.last_sync_at)}</div>
              </div>
              <div className="p-3 rounded-md bg-slate-50 dark:bg-slate-900/50 border border-slate-200 dark:border-slate-800">
                <div className="text-slate-500">Diperbarui / Baru</div>
                <div className="mt-0.5 font-mono font-semibold tabular-nums">
                  {configData?.last_sync_updated_count || 0} / {configData?.last_sync_new_count || 0}
                </div>
              </div>
              <div className="p-3 rounded-md bg-slate-50 dark:bg-slate-900/50 border border-slate-200 dark:border-slate-800">
                <div className="text-slate-500">Gagal Parse</div>
                <div className="mt-0.5 font-mono font-semibold tabular-nums text-red-500">
                  {configData?.last_sync_failed_count || 0}
                </div>
              </div>
              <div className="p-3 rounded-md bg-slate-50 dark:bg-slate-900/50 border border-slate-200 dark:border-slate-800">
                <div className="text-slate-500">Tidak Ada di ACS</div>
                <div className="mt-0.5 font-mono font-semibold tabular-nums text-amber-500">
                  {configData?.last_sync_not_found_count || 0}
                </div>
              </div>
              <div className="p-3 rounded-md bg-slate-50 dark:bg-slate-900/50 border border-slate-200 dark:border-slate-800">
                <div className="text-slate-500">Durasi Sync</div>
                <div className="mt-0.5 font-mono font-semibold tabular-nums">
                  {configData?.last_sync_duration_ms || 0} ms
                </div>
              </div>
            </div>
            {configData?.last_error && (
              <div className="text-xs text-red-500 font-mono">Error Terakhir: {configData.last_error}</div>
            )}
          </Panel>

          {/* Section C: RX Thresholds & Default TR-069 Paths */}
          <Panel className="p-5 space-y-4">
            <div className="border-b border-slate-200 dark:border-slate-800 pb-3">
              <h2 className="text-sm font-bold">C. Ambang Batas Optik (RX Power) &amp; Path TR-069 Default</h2>
              <p className="text-xs text-slate-500">
                Digunakan untuk menandai status kualitas sinyal optik ONT (Normal / Lemah / Kritis) dan deteksi data lama.
              </p>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-3 gap-4 text-xs">
              <div>
                <label className="block mb-1 font-medium">Batas Warning RX (dBm)</label>
                <Input
                  type="number"
                  step="0.5"
                  value={cfgForm.rx_warn_threshold_dbm}
                  onChange={(e) => setCfgForm({ ...cfgForm, rx_warn_threshold_dbm: Number(e.target.value) })}
                  disabled={!canManageSettings}
                />
              </div>
              <div>
                <label className="block mb-1 font-medium">Batas Kritis RX (dBm)</label>
                <Input
                  type="number"
                  step="0.5"
                  value={cfgForm.rx_critical_threshold_dbm}
                  onChange={(e) => setCfgForm({ ...cfgForm, rx_critical_threshold_dbm: Number(e.target.value) })}
                  disabled={!canManageSettings}
                />
              </div>
              <div>
                <label className="block mb-1 font-medium">Batas Data RX Lama (Menit)</label>
                <Input
                  type="number"
                  value={cfgForm.rx_stale_minutes}
                  onChange={(e) => setCfgForm({ ...cfgForm, rx_stale_minutes: Number(e.target.value) })}
                  disabled={!canManageSettings}
                />
              </div>

              <div className="sm:col-span-3">
                <label className="block mb-1 font-medium">Default Path WiFi SSID</label>
                <Input
                  value={cfgForm.param_ssid}
                  onChange={(e) => setCfgForm({ ...cfgForm, param_ssid: e.target.value })}
                  className="font-mono"
                  disabled={!canManageSettings}
                />
              </div>
              <div className="sm:col-span-3">
                <label className="block mb-1 font-medium">Default Path WiFi Password</label>
                <Input
                  value={cfgForm.param_wifi_password}
                  onChange={(e) => setCfgForm({ ...cfgForm, param_wifi_password: e.target.value })}
                  className="font-mono"
                  disabled={!canManageSettings}
                />
              </div>
              <div className="sm:col-span-3">
                <label className="block mb-1 font-medium">Default Path PPPoE Username</label>
                <Input
                  value={cfgForm.param_pppoe_username}
                  onChange={(e) => setCfgForm({ ...cfgForm, param_pppoe_username: e.target.value })}
                  className="font-mono"
                  disabled={!canManageSettings}
                />
              </div>
            </div>

            {canManageSettings && (
              <div className="flex flex-wrap justify-end gap-2 pt-3 border-t border-slate-200 dark:border-slate-800">
                <Button
                  variant="secondary"
                  size="sm"
                  onClick={() => testConnMutation.mutate()}
                  disabled={testConnMutation.isPending}
                >
                  <Radio className="h-3.5 w-3.5" /> Test Connection
                </Button>
                <Button size="sm" onClick={() => saveCfgMutation.mutate()} disabled={saveCfgMutation.isPending}>
                  <Save className="h-3.5 w-3.5" /> {saveCfgMutation.isPending ? 'Menyimpan...' : 'Simpan Pengaturan'}
                </Button>
              </div>
            )}
          </Panel>
        </div>
      )}

      {/* TAB 3: ACTIVITY HISTORY & AUDIT LOGS */}
      {tab === 'logs' && (
        <div className="space-y-4">
          <Panel className="p-4 flex flex-wrap items-center justify-between gap-3 text-xs">
            <div className="flex flex-wrap items-center gap-2">
              <div className="inline-flex rounded-md border border-slate-200 dark:border-slate-800 p-0.5">
                <button
                  type="button"
                  onClick={() => setLogTabMode('activity')}
                  className={`px-3 py-1 rounded font-medium cursor-pointer ${
                    logTabMode === 'activity' ? 'bg-sky-600 text-white' : 'text-slate-600 dark:text-slate-300'
                  }`}
                >
                  Semua Aktivitas GenieACS
                </button>
                <button
                  type="button"
                  onClick={() => setLogTabMode('wifi')}
                  className={`px-3 py-1 rounded font-medium cursor-pointer ${
                    logTabMode === 'wifi' ? 'bg-sky-600 text-white' : 'text-slate-600 dark:text-slate-300'
                  }`}
                >
                  Log Ubah WiFi (Portal &amp; Admin)
                </button>
              </div>

              {logTabMode === 'activity' && (
                <>
                  <Select value={logActionFilter} onChange={(e) => setLogActionFilter(e.target.value)} className="w-44">
                    <option value="all">Semua Tipe Aksi</option>
                    <option value="wifi_change">Ubah WiFi</option>
                    <option value="reboot">Restart ONT</option>
                    <option value="tag_link">Edit Tag &amp; Pelanggan</option>
                    <option value="config_set">Ubah Parameter TR-069</option>
                    <option value="refresh_params">Refresh Parameter</option>
                    <option value="sync">Sinkronisasi</option>
                    <option value="test_connection">Tes Koneksi</option>
                  </Select>
                  <div className="relative w-64">
                    <Search className="h-3.5 w-3.5 text-slate-400 absolute left-3 top-2.5" />
                    <Input
                      value={logSearch}
                      onChange={(e) => setLogSearch(e.target.value)}
                      placeholder="Cari device, pelanggan, aktor..."
                      className="pl-8"
                    />
                  </div>
                </>
              )}
            </div>

            <Button variant="secondary" size="sm" onClick={() => void refetchActivities()} disabled={activityLoading}>
              <RefreshCw className={`h-3.5 w-3.5 ${activityLoading ? 'animate-spin' : ''}`} /> Muat Ulang
            </Button>
          </Panel>

          {logTabMode === 'activity' ? (
            <Panel className="overflow-hidden">
              <div className="overflow-x-auto">
                <table className="w-full text-xs">
                  <thead>
                    <tr className="border-b border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-900/50 text-slate-500">
                      <th className="px-4 py-3 text-left">Waktu</th>
                      <th className="px-4 py-3 text-left">Aksi</th>
                      <th className="px-4 py-3 text-left">Device ID / Pelanggan</th>
                      <th className="px-4 py-3 text-left">Ringkasan</th>
                      <th className="px-4 py-3 text-left">Aktor</th>
                      <th className="px-4 py-3 text-left">Status</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100 dark:divide-slate-800/70">
                    {activityLogs.map((l) => (
                      <tr key={l.id}>
                        <td className="px-4 py-2.5 font-mono whitespace-nowrap">{formatDateTimeShort(l.created_at)}</td>
                        <td className="px-4 py-2.5 font-medium whitespace-nowrap">
                          {ACTION_LABELS[l.action_type] || l.action_type}
                        </td>
                        <td className="px-4 py-2.5">
                          <div className="font-mono text-[11px]">{l.genieacs_device_id || '-'}</div>
                          {l.customer_name && <div className="text-sky-600 dark:text-sky-400">{l.customer_name}</div>}
                        </td>
                        <td className="px-4 py-2.5 max-w-md">
                          <div>{l.summary}</div>
                          {l.error_message && <div className="text-[11px] text-red-500 mt-0.5">{l.error_message}</div>}
                        </td>
                        <td className="px-4 py-2.5 font-mono">{l.actor_username}</td>
                        <td className="px-4 py-2.5 whitespace-nowrap">
                          <BillingStatusBadge status={l.status} />
                          {l.http_status ? (
                            <span className="ml-1.5 font-mono text-[10px] text-slate-400">HTTP {l.http_status}</span>
                          ) : null}
                        </td>
                      </tr>
                    ))}
                    {activityLogs.length === 0 && (
                      <tr>
                        <td colSpan={6} className="py-10 text-center text-slate-500">
                          Belum ada catatan aktivitas GenieACS.
                        </td>
                      </tr>
                    )}
                  </tbody>
                </table>
              </div>
            </Panel>
          ) : (
            <Panel className="overflow-hidden">
              <table className="w-full text-xs">
                <thead>
                  <tr className="border-b border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-900/50 text-slate-500">
                    <th className="px-4 py-3 text-left">Waktu</th>
                    <th className="px-4 py-3 text-left">Device ID</th>
                    <th className="px-4 py-3 text-left">Pelanggan</th>
                    <th className="px-4 py-3 text-left">SSID Baru</th>
                    <th className="px-4 py-3 text-left">Oleh</th>
                    <th className="px-4 py-3 text-left">Status</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 dark:divide-slate-800/70">
                  {wifiLogs.map((l) => (
                    <tr key={l.id}>
                      <td className="px-4 py-2.5 font-mono">{formatDateTimeShort(l.created_at)}</td>
                      <td className="px-4 py-2.5 font-mono">{l.genieacs_device_id}</td>
                      <td className="px-4 py-2.5">{l.customer_name || '-'}</td>
                      <td className="px-4 py-2.5 font-mono font-semibold">{l.new_ssid}</td>
                      <td className="px-4 py-2.5 font-mono">{l.requested_by}</td>
                      <td className="px-4 py-2.5">
                        <BillingStatusBadge status={l.status} />
                        {l.error_message && <div className="text-[11px] text-red-500">{l.error_message}</div>}
                      </td>
                    </tr>
                  ))}
                  {wifiLogs.length === 0 && (
                    <tr>
                      <td colSpan={6} className="py-8 text-center text-slate-500">
                        Belum ada log perubahan WiFi.
                      </td>
                    </tr>
                  )}
                </tbody>
              </table>
            </Panel>
          )}
        </div>
      )}

      {/* MODAL 1: DEVICE DETAIL VIEW */}
      {detailDeviceId !== null && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4">
          <Panel className="w-full max-w-5xl max-h-[90vh] flex flex-col overflow-hidden">
            <div className="px-5 py-4 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between gap-3">
              <div>
                <h3 className="text-base font-bold flex items-center gap-2">
                  <span>Detail Perangkat ONT</span>
                  {deviceDetailData?.device && <BillingStatusBadge status={deviceDetailData.device.status} />}
                </h3>
                <div className="text-xs font-mono text-slate-500 mt-0.5">
                  {deviceDetailData?.device?.device_id || 'Memuat...'}
                </div>
              </div>
              <div className="flex items-center gap-2">
                <Button
                  variant="secondary"
                  size="sm"
                  onClick={() => {
                    setDetailLivePull(true);
                    void refetchDetail();
                  }}
                  disabled={detailLoading}
                >
                  <RefreshCw className={`h-3.5 w-3.5 ${detailLoading ? 'animate-spin' : ''}`} /> Tarik Data Live ACS
                </Button>
                <button
                  onClick={() => setDetailDeviceId(null)}
                  className="p-1.5 rounded-md hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
                >
                  <X className="h-4 w-4" />
                </button>
              </div>
            </div>

            <div className="p-5 overflow-y-auto space-y-5 text-xs">
              {detailLoading && !deviceDetailData && (
                <div className="py-12 text-center text-slate-500">Memuat detail perangkat ONT...</div>
              )}

              {deviceDetailData?.liveError && (
                <div className="rounded-md border border-amber-300 dark:border-amber-800 bg-amber-50 dark:bg-amber-950/30 px-3 py-2 text-amber-700 dark:text-amber-300">
                  Gagal menarik live telemetry dari ACS ({deviceDetailData.liveError}). Menampilkan data cache sinkronisasi terakhir.
                </div>
              )}

              {deviceDetailData && (
                <>
                  {/* Top Info Grid */}
                  <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
                    {/* General Device Info */}
                    <div className="rounded-lg border border-slate-200 dark:border-slate-800 p-3.5 space-y-1.5">
                      <div className="font-bold text-slate-800 dark:text-slate-100 mb-2">Informasi Perangkat</div>
                      <div className="flex justify-between gap-2">
                        <span className="text-slate-500">Vendor / Model</span>
                        <span className="font-medium text-right">
                          {deviceDetailData.device.manufacturer || '-'} {deviceDetailData.device.model_name || '-'}
                        </span>
                      </div>
                      <div className="flex justify-between gap-2">
                        <span className="text-slate-500">Serial Number</span>
                        <span className="font-mono">{deviceDetailData.device.serial_number || '-'}</span>
                      </div>
                      <div className="flex justify-between gap-2">
                        <span className="text-slate-500">OUI / Product Class</span>
                        <span className="font-mono">
                          {deviceDetailData.device.oui || '-'} / {deviceDetailData.device.product_class || '-'}
                        </span>
                      </div>
                      <div className="flex justify-between gap-2">
                        <span className="text-slate-500">Hardware Ver</span>
                        <span className="font-mono">{deviceDetailData.device.hardware_version || '-'}</span>
                      </div>
                      <div className="flex justify-between gap-2">
                        <span className="text-slate-500">Software / Firmware</span>
                        <span className="font-mono text-right">
                          {deviceDetailData.device.firmware_version || deviceDetailData.device.software_version || '-'}
                        </span>
                      </div>
                      <div className="flex justify-between gap-2">
                        <span className="text-slate-500">Last Inform</span>
                        <span className="font-mono">{formatDateTimeShort(deviceDetailData.device.last_inform_at)}</span>
                      </div>
                      <div className="flex justify-between gap-2">
                        <span className="text-slate-500">Reboot Terakhir</span>
                        <span className="font-mono">
                          {deviceDetailData.device.last_reboot_at
                            ? `${deviceDetailData.device.last_reboot_status || '-'} (${formatDateTimeShort(deviceDetailData.device.last_reboot_at)})`
                            : '-'}
                        </span>
                      </div>
                    </div>

                    {/* WAN & Optical Info */}
                    <div className="rounded-lg border border-slate-200 dark:border-slate-800 p-3.5 space-y-1.5">
                      <div className="font-bold text-slate-800 dark:text-slate-100 mb-2">Koneksi &amp; Optik</div>
                      <div className="flex justify-between gap-2">
                        <span className="text-slate-500">PPPoE Username</span>
                        <span className="font-mono font-semibold">{deviceDetailData.device.pppoe_username || '-'}</span>
                      </div>
                      <div className="flex justify-between gap-2">
                        <span className="text-slate-500">WAN Status</span>
                        <span className="font-mono">{deviceDetailData.device.wan_status || 'Tidak tersedia'}</span>
                      </div>
                      <div className="flex justify-between gap-2">
                        <span className="text-slate-500">IP Address WAN</span>
                        <span className="font-mono">{deviceDetailData.device.ip_address || '-'}</span>
                      </div>
                      <div className="flex justify-between gap-2">
                        <span className="text-slate-500">MAC Address</span>
                        <span className="font-mono">{deviceDetailData.device.mac_address || '-'}</span>
                      </div>
                      <div className="flex justify-between gap-2 items-start">
                        <span className="text-slate-500">RX Power</span>
                        <div className="text-right">{formatRxDisplay(deviceDetailData.device)}</div>
                      </div>
                      <div className="flex justify-between gap-2">
                        <span className="text-slate-500">TX Power</span>
                        <span className="font-mono">
                          {deviceDetailData.device.tx_power_dbm !== null &&
                          deviceDetailData.device.tx_power_dbm !== undefined
                            ? `${Number(deviceDetailData.device.tx_power_dbm).toFixed(2)} dBm`
                            : 'Tidak tersedia'}
                        </span>
                      </div>
                      {deviceDetailData.device.issue_summary && (
                        <div className="mt-2 p-2 rounded bg-amber-50 dark:bg-amber-950/30 text-amber-700 dark:text-amber-300">
                          Indikasi Masalah: {deviceDetailData.device.issue_summary}
                        </div>
                      )}
                    </div>

                    {/* Customer & Fiber ODC/ODP Info */}
                    <div className="rounded-lg border border-slate-200 dark:border-slate-800 p-3.5 space-y-1.5 flex flex-col justify-between">
                      <div className="space-y-1.5">
                        <div className="font-bold text-slate-800 dark:text-slate-100 mb-2">Pelanggan &amp; Infrastruktur Fiber</div>
                        <div className="flex justify-between gap-2">
                          <span className="text-slate-500">Pelanggan</span>
                          <span className="font-semibold text-sky-600 dark:text-sky-400 text-right">
                            {deviceDetailData.device.customer_name || 'Belum tertaut'}
                          </span>
                        </div>
                        <div className="flex justify-between gap-2">
                          <span className="text-slate-500">No. Pelanggan</span>
                          <span className="font-mono">{deviceDetailData.device.customer_code || '-'}</span>
                        </div>
                        <div className="flex justify-between gap-2">
                          <span className="text-slate-500">ODC / ODP</span>
                          <span className="font-mono text-right">
                            {deviceDetailData.device.resolved_odc_code || '-'} /{' '}
                            {deviceDetailData.device.resolved_odp_code || '-'}
                            {deviceDetailData.device.resolved_odp_port
                              ? ` (Port ${deviceDetailData.device.resolved_odp_port})`
                              : ''}
                          </span>
                        </div>
                        <div className="flex justify-between gap-2">
                          <span className="text-slate-500">Tag ONT</span>
                          <span className="font-mono">{deviceDetailData.device.device_tag || '-'}</span>
                        </div>
                        <div className="flex justify-between gap-2">
                          <span className="text-slate-500">Catatan Lokasi</span>
                          <span className="text-right">
                            {deviceDetailData.device.location_note || deviceDetailData.device.customer_address || '-'}
                          </span>
                        </div>
                      </div>

                      {deviceDetailData.device.customer_id && (
                        <div className="pt-2">
                          <Button
                            variant="secondary"
                            size="sm"
                            className="w-full"
                            onClick={() => {
                              const custId = deviceDetailData.device.customer_id!;
                              setDetailDeviceId(null);
                              openCustomerOnMap(custId);
                            }}
                          >
                            <MapPin className="h-3.5 w-3.5" /> Lihat Lokasi di Peta
                          </Button>
                        </div>
                      )}
                    </div>
                  </div>

                  {/* Compatibility & Supported TR-069 Params */}
                  {deviceDetailData.telemetry.supportedParams && (
                    <div className="rounded-lg border border-slate-200 dark:border-slate-800 p-3.5">
                      <div className="font-bold mb-2">Kompatibilitas Parameter TR-069 / TR-181</div>
                      <div className="grid grid-cols-2 sm:grid-cols-6 gap-2">
                        {[
                          ['PPPoE', deviceDetailData.telemetry.supportedParams.pppoe],
                          ['WAN IP', deviceDetailData.telemetry.supportedParams.wanIp],
                          ['RX Optik', deviceDetailData.telemetry.supportedParams.rxPower],
                          ['TX Optik', deviceDetailData.telemetry.supportedParams.txPower],
                          ['WiFi SSID', deviceDetailData.telemetry.supportedParams.wifi],
                          ['Daftar Client WiFi', deviceDetailData.telemetry.supportedParams.wifiClients],
                        ].map(([label, ok]) => (
                          <div key={String(label)} className="flex items-center justify-between p-2 rounded bg-slate-50 dark:bg-slate-900/50">
                            <span>{label}</span>
                            <span className={ok ? 'text-emerald-600 font-semibold' : 'text-slate-400'}>
                              {ok ? 'Didukung' : 'Tidak tersedia'}
                            </span>
                          </div>
                        ))}
                      </div>
                    </div>
                  )}

                  {/* WiFi Interfaces */}
                  <div className="rounded-lg border border-slate-200 dark:border-slate-800 p-3.5 space-y-2.5">
                    <div className="flex items-center justify-between">
                      <div className="font-bold">Interface WiFi &amp; Perangkat Terhubung</div>
                      {canWriteCustomers && (
                        <Button
                          variant="secondary"
                          size="sm"
                          onClick={() => {
                            const d = deviceDetailData.device;
                            setWifiModalDevice(d);
                            setWifiForm({
                              interfaceIndex: 1,
                              ssid: d.wifi_ssid || '',
                              wifiPassword: '',
                              securityMode: '',
                            });
                          }}
                        >
                          <Wifi className="h-3.5 w-3.5" /> Edit SSID / Password
                        </Button>
                      )}
                    </div>

                    {(deviceDetailData.telemetry.wifiInterfaces || []).length > 0 ? (
                      <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                        {deviceDetailData.telemetry.wifiInterfaces!.map((w) => (
                          <div key={w.interfaceIndex} className="p-3 rounded border border-slate-200 dark:border-slate-800 space-y-1.5">
                            <div className="flex items-center justify-between">
                              <span className="font-semibold">
                                WLAN {w.interfaceIndex} ({w.band})
                              </span>
                              <span className="font-mono text-[11px] text-slate-500">
                                {w.enabled === null ? 'Status -' : w.enabled ? 'Aktif' : 'Nonaktif'}
                                {w.channel ? ` · Ch ${w.channel}` : ''}
                              </span>
                            </div>
                            <div className="font-mono font-bold text-sm">{w.ssid || '(SSID kosong)'}</div>
                            <div className="text-[11px] text-slate-500">
                              Keamanan: {w.securityMode} · Client Konek:{' '}
                              <span className="font-mono">
                                {w.connectedClientsCount !== null ? w.connectedClientsCount : 'Tidak tersedia'}
                              </span>
                            </div>
                            {w.clients.length > 0 && (
                              <div className="mt-2 pt-2 border-t border-slate-100 dark:border-slate-800 space-y-1">
                                <div className="text-[11px] font-medium text-slate-500">Daftar Client WiFi:</div>
                                {w.clients.slice(0, 8).map((c, ci) => (
                                  <div key={ci} className="flex justify-between font-mono text-[11px]">
                                    <span>{c.hostName || c.mac || '-'}</span>
                                    <span className="text-slate-500">
                                      {c.ip || c.mac} {c.rssi ? `(${c.rssi})` : ''}
                                    </span>
                                  </div>
                                ))}
                              </div>
                            )}
                          </div>
                        ))}
                      </div>
                    ) : (
                      <div className="text-slate-500">Data multi-interface WiFi tidak tersedia dari dokumen perangkat ini.</div>
                    )}
                  </div>

                  {/* WAN & LAN Hosts */}
                  <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                    <div className="rounded-lg border border-slate-200 dark:border-slate-800 p-3.5">
                      <div className="font-bold mb-2">Interface WAN</div>
                      {(deviceDetailData.telemetry.wanInterfaces || []).length > 0 ? (
                        <div className="space-y-1.5">
                          {deviceDetailData.telemetry.wanInterfaces!.map((wan, wi) => (
                            <div key={wi} className="p-2 rounded bg-slate-50 dark:bg-slate-900/50 font-mono text-[11px] flex justify-between gap-2">
                              <div>
                                <div className="font-semibold">{wan.name} ({wan.type})</div>
                                <div className="text-slate-500">{wan.username || wan.mac || '-'}</div>
                              </div>
                              <div className="text-right">
                                <div>{wan.ip || '-'}</div>
                                <div className="text-slate-500">{wan.status || '-'}</div>
                              </div>
                            </div>
                          ))}
                        </div>
                      ) : (
                        <div className="text-slate-500">Tidak tersedia</div>
                      )}
                    </div>

                    <div className="rounded-lg border border-slate-200 dark:border-slate-800 p-3.5">
                      <div className="font-bold mb-2">LAN Hosts Terdeteksi</div>
                      {(deviceDetailData.telemetry.lanHosts || []).length > 0 ? (
                        <div className="space-y-1.5 max-h-44 overflow-y-auto">
                          {deviceDetailData.telemetry.lanHosts!.slice(0, 15).map((h, hi) => (
                            <div key={hi} className="p-2 rounded bg-slate-50 dark:bg-slate-900/50 font-mono text-[11px] flex justify-between gap-2">
                              <span className="truncate">{h.hostName || h.mac || '-'}</span>
                              <span className="text-slate-500 shrink-0">
                                {h.ip} · {h.active ? 'Aktif' : 'Idle'}
                              </span>
                            </div>
                          ))}
                        </div>
                      ) : (
                        <div className="text-slate-500">Tidak tersedia</div>
                      )}
                    </div>
                  </div>

                  {/* Per-device Recent Activity */}
                  <div className="rounded-lg border border-slate-200 dark:border-slate-800 p-3.5">
                    <div className="font-bold mb-2 flex items-center gap-1.5">
                      <Activity className="h-3.5 w-3.5" /> Histori Aktivitas Perangkat Ini
                    </div>
                    {deviceDetailData.activities.length > 0 ? (
                      <div className="space-y-1.5 max-h-48 overflow-y-auto">
                        {deviceDetailData.activities.map((a) => (
                          <div key={a.id} className="flex items-start justify-between gap-3 py-1.5 border-b border-slate-100 dark:border-slate-800/70">
                            <div>
                              <span className="font-semibold">{ACTION_LABELS[a.action_type] || a.action_type}:</span>{' '}
                              <span>{a.summary}</span>
                              {a.error_message && <div className="text-red-500">{a.error_message}</div>}
                            </div>
                            <div className="text-right shrink-0 font-mono text-[11px] text-slate-500">
                              <BillingStatusBadge status={a.status} />
                              <div>{formatDateTimeShort(a.created_at)}</div>
                            </div>
                          </div>
                        ))}
                      </div>
                    ) : (
                      <div className="text-slate-500">Belum ada aktivitas tercatat untuk perangkat ini.</div>
                    )}
                  </div>
                </>
              )}
            </div>
          </Panel>
        </div>
      )}

      {/* MODAL 2: DEVICE TR-069 CONFIGURATION & PARAMETER INSPECTOR */}
      {configModalDevice && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4">
          <Panel className="w-full max-w-4xl max-h-[90vh] flex flex-col overflow-hidden">
            <div className="px-5 py-4 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between gap-3">
              <div>
                <h3 className="text-base font-bold flex items-center gap-2">
                  <Settings2 className="h-4 w-4 text-indigo-500" />
                  <span>Konfigurasi &amp; Refresh Parameter TR-069</span>
                </h3>
                <div className="text-xs font-mono text-slate-500 mt-0.5">
                  SN: {configModalDevice.serial_number || configModalDevice.device_id} ·{' '}
                  {configModalDevice.customer_name || 'Tanpa Pelanggan'}
                </div>
              </div>
              <button
                onClick={() => setConfigModalDevice(null)}
                className="p-1.5 rounded-md hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <div className="p-5 overflow-y-auto space-y-5 text-xs">
              {/* Refresh Object */}
              <div className="rounded-lg border border-slate-200 dark:border-slate-800 p-3.5 space-y-2.5">
                <div className="font-bold">1. Refresh Parameter dari Perangkat (refreshObject)</div>
                <div className="flex flex-wrap gap-2">
                  <Input
                    value={refreshObjectName}
                    onChange={(e) => setRefreshObjectName(e.target.value)}
                    className="flex-1 font-mono"
                    placeholder="InternetGatewayDevice."
                  />
                  <Button
                    size="sm"
                    onClick={() => refreshParamsMutation.mutate()}
                    disabled={refreshParamsMutation.isPending || !refreshObjectName.trim()}
                  >
                    <RefreshCw className={`h-3.5 w-3.5 ${refreshParamsMutation.isPending ? 'animate-spin' : ''}`} />
                    Refresh Parameter
                  </Button>
                </div>
                <div className="flex flex-wrap gap-2 text-[11px]">
                  {[
                    'InternetGatewayDevice.',
                    'InternetGatewayDevice.LANDevice.1.WLANConfiguration.1.',
                    'InternetGatewayDevice.WANDevice.1.',
                    'Device.',
                  ].map((preset) => (
                    <button
                      key={preset}
                      type="button"
                      onClick={() => setRefreshObjectName(preset)}
                      className="px-2 py-1 rounded border border-slate-200 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-800 font-mono cursor-pointer"
                    >
                      {preset}
                    </button>
                  ))}
                </div>
              </div>

              {/* Set Parameter Values */}
              <div className="rounded-lg border border-slate-200 dark:border-slate-800 p-3.5 space-y-3">
                <div className="flex items-center justify-between">
                  <div>
                    <div className="font-bold">2. Ubah Nilai Parameter TR-069 (setParameterValues)</div>
                    <div className="text-[11px] text-slate-500">
                      Hanya admin/teknisi berwenang. Nilai sensitif otomatis disensor pada log audit.
                    </div>
                  </div>
                  <Button
                    variant="secondary"
                    size="sm"
                    onClick={() => setParamRows((prev) => [...prev, { path: '', value: '', type: 'xsd:string' }])}
                  >
                    <Plus className="h-3.5 w-3.5" /> Tambah Baris
                  </Button>
                </div>

                <div className="space-y-2">
                  {paramRows.map((row, idx) => (
                    <div key={idx} className="grid grid-cols-1 sm:grid-cols-12 gap-2 items-center">
                      <div className="sm:col-span-6">
                        <Input
                          value={row.path}
                          onChange={(e) =>
                            setParamRows((prev) => prev.map((r, i) => (i === idx ? { ...r, path: e.target.value } : r)))
                          }
                          placeholder="Path TR-069 (cth: InternetGatewayDevice.LANDevice.1.WLANConfiguration.1.Channel)"
                          className="font-mono"
                        />
                      </div>
                      <div className="sm:col-span-3">
                        <Input
                          value={row.value}
                          onChange={(e) =>
                            setParamRows((prev) => prev.map((r, i) => (i === idx ? { ...r, value: e.target.value } : r)))
                          }
                          placeholder="Nilai baru"
                          className="font-mono"
                        />
                      </div>
                      <div className="sm:col-span-2">
                        <Select
                          value={row.type}
                          onChange={(e) =>
                            setParamRows((prev) => prev.map((r, i) => (i === idx ? { ...r, type: e.target.value } : r)))
                          }
                        >
                          <option value="xsd:string">xsd:string</option>
                          <option value="xsd:int">xsd:int</option>
                          <option value="xsd:unsignedInt">xsd:unsignedInt</option>
                          <option value="xsd:boolean">xsd:boolean</option>
                        </Select>
                      </div>
                      <div className="sm:col-span-1 text-right">
                        {paramRows.length > 1 && (
                          <button
                            type="button"
                            onClick={() => setParamRows((prev) => prev.filter((_, i) => i !== idx))}
                            className="p-1.5 text-rose-500 hover:bg-rose-50 dark:hover:bg-rose-950/30 rounded cursor-pointer"
                          >
                            <Trash2 className="h-3.5 w-3.5" />
                          </button>
                        )}
                      </div>
                    </div>
                  ))}
                </div>

                <div className="flex justify-end">
                  <Button
                    size="sm"
                    onClick={() => setParamsMutation.mutate()}
                    disabled={setParamsMutation.isPending || !paramRows.some((r) => r.path.trim())}
                  >
                    <Save className="h-3.5 w-3.5" />
                    {setParamsMutation.isPending ? 'Mengirim...' : 'Terapkan Perubahan ke ONT'}
                  </Button>
                </div>
              </div>

              {/* Parameter Tree Table */}
              <div className="rounded-lg border border-slate-200 dark:border-slate-800 overflow-hidden">
                <div className="px-3.5 py-2.5 bg-slate-50 dark:bg-slate-900/50 border-b border-slate-200 dark:border-slate-800 flex flex-wrap items-center justify-between gap-2">
                  <span className="font-bold">Daftar Parameter Perangkat ({filteredConfigParams.length})</span>
                  <Input
                    value={paramSearch}
                    onChange={(e) => setParamSearch(e.target.value)}
                    placeholder="Filter path parameter..."
                    className="w-64"
                  />
                </div>
                <div className="max-h-60 overflow-y-auto divide-y divide-slate-100 dark:divide-slate-800/70">
                  {filteredConfigParams.map((p, idx) => (
                    <div
                      key={idx}
                      className="px-3.5 py-2 flex items-center justify-between gap-3 hover:bg-slate-50 dark:hover:bg-slate-800/40"
                    >
                      <div className="min-w-0">
                        <div className="font-mono text-[11px] truncate">{p.path}</div>
                        <div className="font-mono text-[11px] text-slate-500 truncate">{p.value || '-'}</div>
                      </div>
                      <button
                        type="button"
                        onClick={() =>
                          setParamRows([{ path: p.path, value: p.value === '***' ? '' : p.value, type: p.type }])
                        }
                        className="text-[11px] text-sky-600 hover:underline shrink-0 cursor-pointer"
                      >
                        Pilih Edit
                      </button>
                    </div>
                  ))}
                </div>
              </div>
            </div>
          </Panel>
        </div>
      )}

      {/* MODAL 3: EDIT SSID & WIFI PASSWORD */}
      {wifiModalDevice && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4">
          <Panel className="w-full max-w-md p-6 space-y-4">
            <div className="flex items-center justify-between">
              <h3 className="text-base font-bold">Edit SSID &amp; Password WiFi ONT</h3>
              <button onClick={() => setWifiModalDevice(null)} className="text-xs text-slate-500 cursor-pointer">
                Tutup
              </button>
            </div>

            {wifiModalDevice.status === 'offline' && (
              <div className="rounded-md border border-amber-300 dark:border-amber-800 bg-amber-50 dark:bg-amber-950/30 px-3 py-2 text-xs text-amber-700 dark:text-amber-300">
                Perangkat sedang offline. Perintah perubahan WiFi akan masuk antrean GenieACS dan diterapkan saat ONT kembali melakukan Inform.
              </div>
            )}

            <div className="text-xs space-y-3">
              <div className="p-2.5 rounded bg-slate-50 dark:bg-slate-900/50 border border-slate-200 dark:border-slate-800 font-mono">
                <div>SN: {wifiModalDevice.serial_number || wifiModalDevice.device_id}</div>
                <div className="text-slate-500">
                  Pelanggan: {wifiModalDevice.customer_name || 'Belum tertaut'}
                </div>
              </div>

              <div>
                <label className="block mb-1 font-medium">Pilih Interface WiFi</label>
                <Select
                  value={String(wifiForm.interfaceIndex)}
                  onChange={(e) => {
                    const idx = Number(e.target.value);
                    const found = wifiInterfacesForModal.find((w) => w.interfaceIndex === idx);
                    setWifiForm((prev) => ({
                      ...prev,
                      interfaceIndex: idx,
                      ssid: found?.ssid || prev.ssid,
                    }));
                  }}
                >
                  {wifiInterfacesForModal.length > 0
                    ? wifiInterfacesForModal.map((w) => (
                        <option key={w.interfaceIndex} value={w.interfaceIndex}>
                          WLAN {w.interfaceIndex} ({w.band}) — {w.ssid || 'Kosong'}
                        </option>
                      ))
                    : [1, 2, 5].map((i) => (
                        <option key={i} value={i}>
                          WLAN {i} ({i >= 5 ? '5 GHz' : '2.4 GHz'})
                        </option>
                      ))}
                </Select>
              </div>

              <div>
                <label className="block mb-1 font-medium">SSID Saat Ini</label>
                <Input value={wifiModalDevice.wifi_ssid || '-'} disabled className="font-mono opacity-75" />
              </div>

              <div>
                <label className="block mb-1 font-medium">SSID Baru (1–32 karakter) *</label>
                <Input
                  value={wifiForm.ssid}
                  onChange={(e) => setWifiForm({ ...wifiForm, ssid: e.target.value })}
                  maxLength={32}
                />
              </div>

              <div>
                <label className="block mb-1 font-medium">Password WiFi Baru (8–63 karakter, kosongkan jika tetap)</label>
                <div className="relative">
                  <Input
                    type={showWifiPass ? 'text' : 'password'}
                    value={wifiForm.wifiPassword}
                    onChange={(e) => setWifiForm({ ...wifiForm, wifiPassword: e.target.value })}
                    maxLength={63}
                    className="pr-9"
                  />
                  <button
                    type="button"
                    onClick={() => setShowWifiPass((v) => !v)}
                    className="absolute right-2.5 top-2 text-slate-400 hover:text-slate-600 cursor-pointer"
                  >
                    {showWifiPass ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
                  </button>
                </div>
              </div>

              <div>
                <label className="block mb-1 font-medium">Mode Keamanan WiFi (Opsional)</label>
                <Select
                  value={wifiForm.securityMode}
                  onChange={(e) => setWifiForm({ ...wifiForm, securityMode: e.target.value })}
                >
                  <option value="">Pertahankan Pengaturan Saat Ini</option>
                  <option value="WPAand11i">WPA / WPA2 Mixed (WPAand11i)</option>
                  <option value="11i">WPA2-PSK (11i)</option>
                  <option value="WPA2-Personal">WPA2-Personal (TR-181)</option>
                  <option value="WPA3-Personal">WPA3-Personal (TR-181)</option>
                </Select>
              </div>
            </div>

            <div className="flex justify-end gap-2 pt-2">
              <Button variant="secondary" size="sm" onClick={() => setWifiModalDevice(null)}>
                Batal
              </Button>
              <Button
                size="sm"
                onClick={() => adminWifiMutation.mutate()}
                disabled={adminWifiMutation.isPending || !wifiForm.ssid.trim()}
              >
                {adminWifiMutation.isPending ? 'Mengirim...' : 'Terapkan ke ONT'}
              </Button>
            </div>
          </Panel>
        </div>
      )}

      {/* MODAL 4: EDIT TAG, ODC/ODP & CUSTOMER MAPPING */}
      {tagModalDevice && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4">
          <Panel className="w-full max-w-lg p-6 space-y-4">
            <div className="flex items-center justify-between">
              <h3 className="text-base font-bold">Edit Tag, Pelanggan &amp; Lokasi ODP ONT</h3>
              <button onClick={() => setTagModalDevice(null)} className="text-xs text-slate-500 cursor-pointer">
                Tutup
              </button>
            </div>

            <div className="text-xs space-y-3">
              <div className="font-mono text-slate-500">
                ONT SN: {tagModalDevice.serial_number || tagModalDevice.device_id} · PPPoE: {tagModalDevice.pppoe_username || '-'}
              </div>

              <div>
                <label className="block mb-1 font-medium">Tautkan ke Pelanggan NetWatch</label>
                <Select
                  value={tagForm.customerId}
                  onChange={(e) => setTagForm({ ...tagForm, customerId: e.target.value })}
                >
                  <option value="">-- Belum Tertaut / Lepas Tautan --</option>
                  {(custList?.items || []).map((c) => (
                    <option key={c.id} value={String(c.id)}>
                      {c.full_name} ({c.customer_code}){c.pppoe_username ? ` · ${c.pppoe_username}` : ''}
                    </option>
                  ))}
                </Select>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
                <div>
                  <label className="block mb-1 font-medium">ODC</label>
                  <Select
                    value={tagForm.odcId}
                    onChange={(e) => setTagForm({ ...tagForm, odcId: e.target.value, odpId: '' })}
                  >
                    <option value="">-- Pilih ODC --</option>
                    {filterOptions.odcs.map((o) => (
                      <option key={o.id} value={String(o.id)}>
                        {o.code}
                      </option>
                    ))}
                  </Select>
                </div>
                <div>
                  <label className="block mb-1 font-medium">ODP</label>
                  <Select
                    value={tagForm.odpId}
                    onChange={(e) => setTagForm({ ...tagForm, odpId: e.target.value })}
                  >
                    <option value="">-- Pilih ODP --</option>
                    {filteredModalOdps.map((o) => (
                      <option key={o.id} value={String(o.id)}>
                        {o.code}
                      </option>
                    ))}
                  </Select>
                </div>
                <div>
                  <label className="block mb-1 font-medium">Port ODP</label>
                  <Input
                    value={tagForm.odpPort}
                    onChange={(e) => setTagForm({ ...tagForm, odpPort: e.target.value })}
                    placeholder="cth: 3"
                  />
                </div>
              </div>

              <div>
                <label className="block mb-1 font-medium">Tag Perangkat (Custom Label / GenieACS Tag)</label>
                <Input
                  value={tagForm.deviceTag}
                  onChange={(e) => setTagForm({ ...tagForm, deviceTag: e.target.value })}
                  placeholder="cth: VIP-BLOK-A, ODP-01-P3"
                />
              </div>

              <div>
                <label className="block mb-1 font-medium">Catatan Lokasi Pemasangan</label>
                <Input
                  value={tagForm.locationNote}
                  onChange={(e) => setTagForm({ ...tagForm, locationNote: e.target.value })}
                  placeholder="cth: Ruang tamu lantai 1 dekat jendela"
                />
              </div>

              <div className="space-y-1.5 pt-1">
                <label className="flex items-center gap-2 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={tagForm.syncTagToGenieAcs}
                    onChange={(e) => setTagForm({ ...tagForm, syncTagToGenieAcs: e.target.checked })}
                  />
                  <span>Kirim Tag Perangkat ke GenieACS (_tags) jika ACS aktif</span>
                </label>
                <label className="flex items-center gap-2 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={tagForm.syncToCustomer}
                    onChange={(e) => setTagForm({ ...tagForm, syncToCustomer: e.target.checked })}
                  />
                  <span>Perbarui serial ONT &amp; ODP pada data teknis pelanggan tertaut</span>
                </label>
              </div>
            </div>

            <div className="flex justify-end gap-2 pt-2">
              <Button variant="secondary" size="sm" onClick={() => setTagModalDevice(null)}>
                Batal
              </Button>
              <Button size="sm" onClick={() => tagMappingMutation.mutate()} disabled={tagMappingMutation.isPending}>
                {tagMappingMutation.isPending ? 'Menyimpan...' : 'Simpan Pemetaan & Tag'}
              </Button>
            </div>
          </Panel>
        </div>
      )}

      {/* MODAL 5: RESTART ONT CONFIRMATION */}
      {rebootModalDevice && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4">
          <Panel className="w-full max-w-md p-6 space-y-4">
            <div className="flex items-center justify-between">
              <h3 className="text-base font-bold text-rose-600 dark:text-rose-400 flex items-center gap-2">
                <Power className="h-4 w-4" /> Konfirmasi Restart ONT
              </h3>
              <button onClick={() => setRebootModalDevice(null)} className="text-xs text-slate-500 cursor-pointer">
                Tutup
              </button>
            </div>

            <div className="text-xs space-y-3">
              <div className="p-3 rounded-md bg-slate-50 dark:bg-slate-900/50 border border-slate-200 dark:border-slate-800 space-y-1">
                <div>
                  Pelanggan: <strong>{rebootModalDevice.customer_name || 'Belum tertaut pelanggan'}</strong>
                  {rebootModalDevice.customer_code ? ` (${rebootModalDevice.customer_code})` : ''}
                </div>
                <div className="font-mono">SN: {rebootModalDevice.serial_number || rebootModalDevice.device_id}</div>
                <div className="font-mono text-slate-500">
                  PPPoE: {rebootModalDevice.pppoe_username || '-'} · Status: {rebootModalDevice.status}
                </div>
              </div>

              <div className="rounded-md border border-amber-300 dark:border-amber-800 bg-amber-50 dark:bg-amber-950/30 p-3 text-amber-800 dark:text-amber-200">
                Peringatan: Perangkat ONT pelanggan akan melakukan reboot dan koneksi internet/WiFi akan terputus sementara selama 1–3 menit.
              </div>

              {rebootModalDevice.last_reboot_at && (
                <div className="text-[11px] text-slate-500">
                  Reboot terakhir: <span className="font-mono">{formatDateTimeShort(rebootModalDevice.last_reboot_at)}</span> ({rebootModalDevice.last_reboot_status || '-'})
                </div>
              )}

              <label className="flex items-center gap-2 cursor-pointer text-[11px]">
                <input
                  type="checkbox"
                  checked={forceReboot}
                  onChange={(e) => setForceReboot(e.target.checked)}
                />
                <span>Abaikan proteksi jeda 60 detik (paksa kirim perintah reboot)</span>
              </label>
            </div>

            <div className="flex justify-end gap-2 pt-2">
              <Button variant="secondary" size="sm" onClick={() => setRebootModalDevice(null)}>
                Batal
              </Button>
              <Button
                variant="danger"
                size="sm"
                onClick={() => rebootMutation.mutate()}
                disabled={rebootMutation.isPending}
              >
                <Power className="h-3.5 w-3.5" />
                {rebootMutation.isPending ? 'Mengirim Perintah...' : 'Ya, Restart ONT Sekarang'}
              </Button>
            </div>
          </Panel>
        </div>
      )}

      {mobileActionDevice && (
        <div
          className="fixed inset-0 z-50 md:hidden flex items-end sm:items-center justify-center bg-slate-950/60 backdrop-blur-[1px] p-2 sm:p-4"
          role="dialog"
          aria-modal="true"
          aria-label="Menu Aksi ONT"
          onClick={() => setMobileActionDevice(null)}
        >
          <div
            className="w-full max-w-sm rounded-2xl border border-[#E9E2F0] dark:border-[#2B223D] bg-white dark:bg-[#181226] shadow-2xl overflow-hidden"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="px-4 py-3 border-b border-[#E9E2F0] dark:border-[#2B223D] bg-[#FAF8FD] dark:bg-[#1E1730] flex items-center justify-between gap-2">
              <div className="min-w-0">
                <div className="text-sm font-semibold text-[#241B32] dark:text-[#F4EFFA] truncate">
                  {mobileActionDevice.customer_name ||
                    mobileActionDevice.pppoe_username ||
                    mobileActionDevice.serial_number ||
                    'Perangkat ONT'}
                </div>
                <div className="text-[11px] font-mono text-[#766B83] dark:text-[#9D8FB5] truncate">
                  {mobileActionDevice.ip_address || mobileActionDevice.serial_number || '-'}
                </div>
              </div>
              <button
                type="button"
                onClick={() => setMobileActionDevice(null)}
                className="p-1.5 rounded-xl border border-[#E9E2F0] dark:border-[#2B223D] bg-white dark:bg-[#140F20] text-[#766B83] dark:text-[#9D8FB5] cursor-pointer"
                aria-label="Tutup"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <div className="p-2 divide-y divide-[#F1ECF7] dark:divide-[#241B38]">
              <button
                type="button"
                onClick={() => {
                  const dev = mobileActionDevice;
                  setMobileActionDevice(null);
                  setDetailLivePull(false);
                  setDetailDeviceId(dev.id);
                }}
                className="w-full px-3 py-2.5 flex items-center gap-3 text-left text-xs font-medium text-[#241B32] dark:text-[#F4EFFA] hover:bg-[#FAF8FD] dark:hover:bg-[#201733] rounded-xl cursor-pointer"
              >
                <Info className="h-4 w-4 text-slate-500 dark:text-slate-300 shrink-0" />
                <span>Detail Perangkat ONT</span>
              </button>

              {mobileActionDevice.ip_address && (
                <button
                  type="button"
                  onClick={() => {
                    const dev = mobileActionDevice;
                    setMobileActionDevice(null);
                    setRemoteTarget({
                      open: true,
                      ip: dev.ip_address || '',
                      label: dev.customer_name || dev.pppoe_username || dev.ip_address || '',
                    });
                  }}
                  className="w-full px-3 py-2.5 flex items-center gap-3 text-left text-xs font-medium text-[#7E22CE] dark:text-[#D8B4FE] hover:bg-[#F3E8FF]/60 dark:hover:bg-[#9333EA]/15 rounded-xl cursor-pointer"
                >
                  <Globe className="h-4 w-4 text-[#9333EA] dark:text-[#C084FC] shrink-0" />
                  <span>Remote Web ONT ({mobileActionDevice.ip_address})</span>
                </button>
              )}

              {canWriteDevices && (
                <button
                  type="button"
                  onClick={() => {
                    const dev = mobileActionDevice;
                    setMobileActionDevice(null);
                    setDetailLivePull(false);
                    setConfigModalDevice(dev);
                  }}
                  className="w-full px-3 py-2.5 flex items-center gap-3 text-left text-xs font-medium text-[#241B32] dark:text-[#F4EFFA] hover:bg-[#FAF8FD] dark:hover:bg-[#201733] rounded-xl cursor-pointer"
                >
                  <Sliders className="h-4 w-4 text-indigo-500 shrink-0" />
                  <span>Konfigurasi Parameter TR-069</span>
                </button>
              )}

              {canWriteCustomers && (
                <>
                  <button
                    type="button"
                    onClick={() => {
                      const dev = mobileActionDevice;
                      setMobileActionDevice(null);
                      setDetailLivePull(false);
                      setWifiModalDevice(dev);
                      setWifiForm({
                        interfaceIndex: 1,
                        ssid: dev.wifi_ssid || '',
                        wifiPassword: '',
                        securityMode: '',
                      });
                      setShowWifiPass(false);
                    }}
                    className="w-full px-3 py-2.5 flex items-center gap-3 text-left text-xs font-medium text-[#241B32] dark:text-[#F4EFFA] hover:bg-[#FAF8FD] dark:hover:bg-[#201733] rounded-xl cursor-pointer"
                  >
                    <Wifi className="h-4 w-4 text-sky-500 shrink-0" />
                    <span>Edit SSID &amp; Password WiFi</span>
                  </button>

                  <button
                    type="button"
                    onClick={() => {
                      const dev = mobileActionDevice;
                      setMobileActionDevice(null);
                      setTagModalDevice(dev);
                      setTagForm({
                        customerId: dev.customer_id ? String(dev.customer_id) : '',
                        deviceTag: dev.device_tag || '',
                        locationNote: dev.location_note || '',
                        odcId: dev.resolved_odc_id ? String(dev.resolved_odc_id) : '',
                        odpId: dev.resolved_odp_id ? String(dev.resolved_odp_id) : '',
                        odpPort: dev.resolved_odp_port || '',
                        syncTagToGenieAcs: true,
                        syncToCustomer: true,
                      });
                    }}
                    className="w-full px-3 py-2.5 flex items-center gap-3 text-left text-xs font-medium text-[#241B32] dark:text-[#F4EFFA] hover:bg-[#FAF8FD] dark:hover:bg-[#201733] rounded-xl cursor-pointer"
                  >
                    <Link2 className="h-4 w-4 text-emerald-500 shrink-0" />
                    <span>Edit Tag, ODP &amp; Pelanggan</span>
                  </button>
                </>
              )}

              {canWriteDevices && (
                <button
                  type="button"
                  onClick={() => {
                    const dev = mobileActionDevice;
                    setMobileActionDevice(null);
                    setRebootModalDevice(dev);
                    setForceReboot(false);
                  }}
                  className="w-full px-3 py-2.5 flex items-center gap-3 text-left text-xs font-medium text-rose-600 dark:text-rose-400 hover:bg-rose-50 dark:hover:bg-rose-950/30 rounded-xl cursor-pointer"
                >
                  <Power className="h-4 w-4 text-rose-500 shrink-0" />
                  <span>Restart ONT</span>
                </button>
              )}
            </div>
          </div>
        </div>
      )}

      <OntRemoteModal
        open={remoteTarget.open}
        ip={remoteTarget.ip}
        label={remoteTarget.label}
        onClose={() => setRemoteTarget((prev) => ({ ...prev, open: false }))}
      />
    </div>
  );
}
