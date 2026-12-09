import React, { useMemo, useState } from 'react';
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import {
  Plus,
  Upload,
  Play,
  Pause,
  Trash2,
  Edit3,
  FolderPlus,
  Activity,
  CheckCircle2,
  AlertCircle,
  RefreshCw,
  Download,
} from 'lucide-react';
import { apiFetch } from '../lib/api';
import { useAppStore } from '../store/authStore';
import { formatBps, formatUptime, DEVICE_TYPE_LABELS } from '../lib/utils';
import {
  Button,
  ConfirmDialog,
  DataTable,
  Input,
  Modal,
  Panel,
  SearchField,
  Select,
  StatusText,
  useToast,
  type DataColumn,
} from './ui';

interface DeviceGroup {
  id: number;
  name: string;
  description: string;
  color: string;
  device_count: number;
}

interface DeviceRecord {
  id: number;
  group_id: number | null;
  group_name: string | null;
  device_name: string;
  hostname: string;
  management_ip: string;
  mac_address: string;
  vendor: string;
  model: string;
  operating_system: string;
  device_type: 'mikrotik_router' | 'mikrotik_switch' | 'linux_server';
  topology_role: string;
  location: string;
  description: string;
  monitoring_enabled: number | boolean;
  monitoring_protocol: string;
  ping_interval_sec: number;
  poll_interval_sec: number;
  ping_timeout_ms: number;
  ping_retries: number;
  failure_threshold: number;
  status: string;
  last_seen: string | null;
  uptime_seconds: number;
  cpu_usage: number | null;
  ram_usage: number | null;
  latency_ms: number | null;
  rx_bps: number;
  tx_bps: number;
  cred_port?: number;
  node_exporter_url?: string;
}

interface DeviceFormState {
  id?: number;
  deviceName: string;
  hostname: string;
  managementIp: string;
  macAddress: string;
  deviceType: 'mikrotik_router' | 'mikrotik_switch' | 'linux_server';
  topologyRole: string;
  groupId: string;
  location: string;
  description: string;
  monitoringProtocol: string;
  port: string;
  username: string;
  password: string;
  privateKey: string;
  snmpCommunity: string;
  snmpV3SecurityLevel: string;
  snmpV3AuthProto: string;
  snmpV3AuthPass: string;
  snmpV3PrivProto: string;
  snmpV3PrivPass: string;
  nodeExporterUrl: string;
  pingIntervalSec: string;
  pollIntervalSec: string;
  pingTimeoutMs: string;
  pingRetries: string;
  failureThreshold: string;
}

const EMPTY_FORM: DeviceFormState = {
  deviceName: '',
  hostname: '',
  managementIp: '',
  macAddress: '',
  deviceType: 'mikrotik_router',
  topologyRole: 'core_router',
  groupId: '',
  location: '',
  description: '',
  monitoringProtocol: 'routeros_api',
  port: '8728',
  username: 'netwatch',
  password: '',
  privateKey: '',
  snmpCommunity: '',
  snmpV3SecurityLevel: 'authPriv',
  snmpV3AuthProto: 'SHA',
  snmpV3AuthPass: '',
  snmpV3PrivProto: 'AES',
  snmpV3PrivPass: '',
  nodeExporterUrl: '',
  pingIntervalSec: '15',
  pollIntervalSec: '30',
  pingTimeoutMs: '2000',
  pingRetries: '2',
  failureThreshold: '3',
};

export function DevicesView() {
  const queryClient = useQueryClient();
  const openDeviceDetail = useAppStore((s) => s.openDeviceDetail);
  const { toast } = useToast();

  const [search, setSearch] = useState('');
  const [typeFilter, setTypeFilter] = useState('all');
  const [statusFilter, setStatusFilter] = useState('all');
  const [groupFilter, setGroupFilter] = useState('');

  const [showModal, setShowModal] = useState(false);
  const [showBulkModal, setShowBulkModal] = useState(false);
  const [showGroupModal, setShowGroupModal] = useState(false);
  const [deleteTarget, setDeleteTarget] = useState<DeviceRecord | null>(null);

  const [form, setForm] = useState<DeviceFormState>(EMPTY_FORM);
  const [formError, setFormError] = useState('');
  const [testResult, setTestResult] = useState<{
    ok: boolean;
    message: string;
  } | null>(null);
  const [testingConn, setTestingConn] = useState(false);

  const [bulkText, setBulkText] = useState(
    'deviceName,managementIp,deviceType,monitoringProtocol,port,location\nCore-MikroTik-01,10.0.0.1,mikrotik_router,routeros_api,8585,DC-Rack-A1\nApp-Linux-01,10.0.10.20,linux_server,node_exporter,9100,DC-Rack-B2'
  );
  const [newGroupName, setNewGroupName] = useState('');
  const [newGroupDesc, setNewGroupDesc] = useState('');

  const { data: groups = [] } = useQuery({
    queryKey: ['groups'],
    queryFn: () => apiFetch<DeviceGroup[]>('/api/groups'),
  });

  const {
    data: devices = [],
    isLoading,
    refetch,
    isFetching,
  } = useQuery({
    queryKey: ['devices', search, typeFilter, statusFilter, groupFilter],
    queryFn: () => {
      const qs = new URLSearchParams();
      if (search) qs.set('search', search);
      if (typeFilter !== 'all') qs.set('deviceType', typeFilter);
      if (statusFilter !== 'all') qs.set('status', statusFilter);
      if (groupFilter) qs.set('groupId', groupFilter);
      return apiFetch<DeviceRecord[]>(`/api/devices?${qs.toString()}`);
    },
    refetchInterval: 15000,
  });

  const saveDeviceMutation = useMutation({
    mutationFn: (payload: Record<string, unknown>) =>
      form.id
        ? apiFetch(`/api/devices/${form.id}`, { method: 'PUT', body: JSON.stringify(payload) })
        : apiFetch('/api/devices', { method: 'POST', body: JSON.stringify(payload) }),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ['devices'] });
      void queryClient.invalidateQueries({ queryKey: ['overview'] });
      void queryClient.invalidateQueries({ queryKey: ['topology'] });
      setShowModal(false);
      toast(form.id ? 'Perangkat diperbarui.' : 'Perangkat baru ditambahkan.', 'success');
    },
    onError: (err: unknown) => {
      setFormError(err instanceof Error ? err.message : 'Gagal menyimpan perangkat');
    },
  });

  const toggleMutation = useMutation({
    mutationFn: (id: number) => apiFetch(`/api/devices/${id}/toggle`, { method: 'POST' }),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ['devices'] });
      toast('Status monitoring perangkat diperbarui.', 'info');
    },
  });

  const pollMutation = useMutation({
    mutationFn: (id: number) => apiFetch(`/api/devices/${id}/poll`, { method: 'POST' }),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ['devices'] });
      void queryClient.invalidateQueries({ queryKey: ['overview'] });
      toast('Polling perangkat selesai dijalankan.', 'success');
    },
  });

  const deleteMutation = useMutation({
    mutationFn: (id: number) => apiFetch(`/api/devices/${id}`, { method: 'DELETE' }),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ['devices'] });
      void queryClient.invalidateQueries({ queryKey: ['overview'] });
      void queryClient.invalidateQueries({ queryKey: ['topology'] });
      setDeleteTarget(null);
      toast('Perangkat berhasil dihapus.', 'success');
    },
    onError: (err: unknown) => {
      toast(err instanceof Error ? err.message : 'Gagal menghapus perangkat', 'error');
    },
  });

  const createGroupMutation = useMutation({
    mutationFn: () =>
      apiFetch('/api/groups', {
        method: 'POST',
        body: JSON.stringify({ name: newGroupName, description: newGroupDesc }),
      }),
    onSuccess: () => {
      setNewGroupName('');
      setNewGroupDesc('');
      void queryClient.invalidateQueries({ queryKey: ['groups'] });
      toast('Grup perangkat dibuat.', 'success');
    },
  });

  const openAddModal = () => {
    setForm(EMPTY_FORM);
    setFormError('');
    setTestResult(null);
    setShowModal(true);
  };

  const openEditModal = async (dev: DeviceRecord) => {
    setFormError('');
    setTestResult(null);
    const detail = await apiFetch<{
      device: DeviceRecord;
      credentials: {
        protocol: string;
        port: number;
        username: string;
        snmpV3SecurityLevel: string;
        snmpV3AuthProto: string;
        snmpV3PrivProto: string;
        nodeExporterUrl: string;
      } | null;
    }>(`/api/devices/${dev.id}`);

    setForm({
      id: dev.id,
      deviceName: dev.device_name,
      hostname: dev.hostname,
      managementIp: dev.management_ip,
      macAddress: dev.mac_address,
      deviceType: dev.device_type,
      topologyRole: dev.topology_role,
      groupId: dev.group_id ? String(dev.group_id) : '',
      location: dev.location,
      description: dev.description,
      monitoringProtocol: detail.credentials?.protocol || dev.monitoring_protocol,
      port: detail.credentials?.port ? String(detail.credentials.port) : '',
      username: detail.credentials?.username || '',
      password: '',
      privateKey: '',
      snmpCommunity: '',
      snmpV3SecurityLevel: detail.credentials?.snmpV3SecurityLevel || 'authPriv',
      snmpV3AuthProto: detail.credentials?.snmpV3AuthProto || 'SHA',
      snmpV3AuthPass: '',
      snmpV3PrivProto: detail.credentials?.snmpV3PrivProto || 'AES',
      snmpV3PrivPass: '',
      nodeExporterUrl: detail.credentials?.nodeExporterUrl || '',
      pingIntervalSec: String(dev.ping_interval_sec),
      pollIntervalSec: String(dev.poll_interval_sec),
      pingTimeoutMs: String(dev.ping_timeout_ms),
      pingRetries: String(dev.ping_retries),
      failureThreshold: String(dev.failure_threshold),
    });
    setShowModal(true);
  };

  const handleTestConnection = async () => {
    setTestingConn(true);
    setTestResult(null);
    try {
      const res = await apiFetch<{
        ping: { reachable: boolean; latencyMs: number | null; packetLoss: number; method: string; errorMessage?: string };
        collectorOk: boolean;
        collectorDetails: Record<string, unknown>;
        collectorError: string;
        serverOutboundIp?: string | null;
      }>('/api/devices/test-connection', {
        method: 'POST',
        body: JSON.stringify({
          id: form.id,
          managementIp: form.managementIp,
          deviceType: form.deviceType,
          monitoringProtocol: form.monitoringProtocol,
          port: Number(form.port || 0),
          username: form.username,
          password: form.password,
          privateKey: form.privateKey,
          snmpCommunity: form.snmpCommunity,
          snmpV3SecurityLevel: form.snmpV3SecurityLevel,
          snmpV3AuthProto: form.snmpV3AuthProto,
          snmpV3AuthPass: form.snmpV3AuthPass,
          snmpV3PrivProto: form.snmpV3PrivProto,
          snmpV3PrivPass: form.snmpV3PrivPass,
          nodeExporterUrl: form.nodeExporterUrl,
          pingTimeoutMs: Number(form.pingTimeoutMs || 2500),
        }),
      });

      if (res.collectorOk) {
        const pppoeNote =
          typeof res.collectorDetails?.pppoeTotal === 'number'
            ? ` · PPPoE: ${res.collectorDetails.pppoeActive ?? 0}/${res.collectorDetails.pppoeTotal} aktif`
            : '';
        const pingNote = res.ping.reachable
          ? `${res.ping.latencyMs ?? 0} ms via ${res.ping.method}`
          : 'ICMP terfilter (API terhubung)';
        setTestResult({
          ok: true,
          message: `Terhubung (${pingNote}) · Protokol terverifikasi${pppoeNote}`,
        });
      } else if (form.monitoringProtocol !== 'icmp' && res.collectorError) {
        const pingPrefix = res.ping.reachable
          ? `Ping OK (${res.ping.latencyMs ?? 0} ms via ${res.ping.method}), `
          : 'Host/ICMP tidak terjangkau, ';
        const ipNote =
          res.serverOutboundIp && !res.collectorError.includes(res.serverOutboundIp)
            ? ` (IP Server: ${res.serverOutboundIp})`
            : '';
        setTestResult({
          ok: false,
          message: `${pingPrefix}collector gagal: ${res.collectorError}${ipNote}`,
        });
      } else {
        setTestResult({
          ok: false,
          message: res.ping.errorMessage || res.collectorError || 'Host tidak terjangkau',
        });
      }
    } catch (err: unknown) {
      setTestResult({
        ok: false,
        message: err instanceof Error ? err.message : 'Gagal tes koneksi',
      });
    } finally {
      setTestingConn(false);
    }
  };

  const handleBulkSubmit = async () => {
    const lines = bulkText
      .split('\n')
      .map((l) => l.trim())
      .filter(Boolean);
    if (lines.length < 2) return;
    const headers = lines[0].split(',').map((h) => h.trim());
    const parsed = lines.slice(1).map((line) => {
      const cols = line.split(',').map((c) => c.trim());
      const obj: Record<string, string> = {};
      headers.forEach((h, i) => {
        obj[h] = cols[i] || '';
      });
      return obj;
    });

    await apiFetch('/api/devices/bulk', {
      method: 'POST',
      body: JSON.stringify({ devices: parsed }),
    });
    void queryClient.invalidateQueries({ queryKey: ['devices'] });
    void queryClient.invalidateQueries({ queryKey: ['topology'] });
    setShowBulkModal(false);
    toast(`${parsed.length} perangkat berhasil diimpor.`, 'success');
  };

  const handleExportCsv = () => {
    const headers = ['Nama', 'Hostname', 'IP', 'Tipe', 'Protokol', 'Status', 'CPU%', 'RAM%', 'Latency(ms)', 'Bandwidth(bps)', 'Uptime(s)'];
    const rows = devices.map((d) => [
      d.device_name,
      d.hostname || '',
      d.management_ip,
      d.device_type,
      d.monitoring_protocol,
      d.status,
      d.cpu_usage ?? '',
      d.ram_usage ?? '',
      d.latency_ms ?? '',
      (d.rx_bps || 0) + (d.tx_bps || 0),
      d.uptime_seconds || 0,
    ]);
    const csv = [headers, ...rows]
      .map((r) => r.map((v) => `"${String(v).replace(/"/g, '""')}"`).join(','))
      .join('\n');
    const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `netwatch-devices-${new Date().toISOString().slice(0, 10)}.csv`;
    a.click();
    URL.revokeObjectURL(url);
  };

  const DEFAULT_PROTOCOL_PORTS: Record<string, string> = {
    routeros_api: '8728',
    routeros_api_ssl: '8729',
    snmp_v2c: '161',
    snmp_v3: '161',
    node_exporter: '9100',
    ssh: '22',
    local_host: '',
    icmp: '',
  };

  const handleProtocolChange = (nextProto: string) => {
    setForm((prev) => {
      const currentPort = prev.port.trim();
      const isStandardDefault =
        currentPort === '' ||
        currentPort === '0' ||
        Object.values(DEFAULT_PROTOCOL_PORTS).includes(currentPort);
      return {
        ...prev,
        monitoringProtocol: nextProto,
        port: isStandardDefault ? (DEFAULT_PROTOCOL_PORTS[nextProto] ?? '') : prev.port,
      };
    });
  };

  const handleDeviceTypeChange = (nextType: DeviceFormState['deviceType']) => {
    const defaultProto =
      nextType === 'linux_server'
        ? 'node_exporter'
        : nextType === 'mikrotik_router'
          ? 'routeros_api'
          : 'snmp_v2c';
    const defaultRole = nextType === 'linux_server' ? 'linux_server' : 'access_router';
    setForm((prev) => {
      const currentPort = prev.port.trim();
      const isStandardDefault =
        currentPort === '' ||
        currentPort === '0' ||
        Object.values(DEFAULT_PROTOCOL_PORTS).includes(currentPort);
      return {
        ...prev,
        deviceType: nextType,
        monitoringProtocol: defaultProto,
        port: isStandardDefault ? (DEFAULT_PROTOCOL_PORTS[defaultProto] ?? '') : prev.port,
        topologyRole: defaultRole,
      };
    });
  };

  const columns: DataColumn<DeviceRecord>[] = useMemo(
    () => [
      {
        key: 'device_name',
        header: 'Perangkat / Hostname',
        sortValue: (d) => d.device_name,
        render: (dev) => (
          <button
            type="button"
            onClick={() => openDeviceDetail(dev.id)}
            className="text-left group cursor-pointer"
          >
            <div className="font-semibold text-[#9333EA] dark:text-[#C084FC] group-hover:underline">
              {dev.device_name}
            </div>
            <div className="text-[11px] text-[#766B83] dark:text-[#9D8FB5]">
              {dev.hostname || 'N/A'} · {dev.group_name || 'Tanpa Grup'}
              {dev.location ? ` · ${dev.location}` : ''}
            </div>
          </button>
        ),
      },
      {
        key: 'management_ip',
        header: 'IP Manajemen',
        sortValue: (d) => d.management_ip,
        render: (dev) => <span className="font-mono tabular-nums">{dev.management_ip}</span>,
      },
      {
        key: 'device_type',
        header: 'Tipe & Protokol',
        sortValue: (d) => d.device_type,
        render: (dev) => (
          <div>
            <div>{DEVICE_TYPE_LABELS[dev.device_type] || dev.device_type}</div>
            <div className="font-mono text-[11px] text-[#766B83] dark:text-[#9D8FB5]">
              {dev.monitoring_protocol}
              {dev.cred_port && dev.cred_port > 0 ? `:${dev.cred_port}` : ''}
            </div>
          </div>
        ),
      },
      {
        key: 'status',
        header: 'Status',
        sortValue: (d) => (d.monitoring_enabled ? d.status : 'ZZZ'),
        render: (dev) => (
          <div>
            <StatusText status={dev.monitoring_enabled ? dev.status : 'UNKNOWN'} />
            {!dev.monitoring_enabled && (
              <div className="text-[11px] text-[#766B83]">Dijeda</div>
            )}
          </div>
        ),
      },
      {
        key: 'cpu_usage',
        header: 'CPU / RAM',
        align: 'right',
        sortValue: (d) => d.cpu_usage ?? -1,
        render: (dev) => (
          <span className="font-mono tabular-nums">
            {dev.cpu_usage !== null ? `${dev.cpu_usage.toFixed(1)}%` : 'N/A'}
            <span className="text-[#766B83]"> / </span>
            {dev.ram_usage !== null ? `${dev.ram_usage.toFixed(1)}%` : 'N/A'}
          </span>
        ),
      },
      {
        key: 'latency_ms',
        header: 'Latensi',
        align: 'right',
        sortValue: (d) => d.latency_ms ?? 999999,
        render: (dev) => (
          <span className="font-mono tabular-nums">
            {dev.latency_ms !== null ? `${dev.latency_ms.toFixed(1)} ms` : 'N/A'}
          </span>
        ),
      },
      {
        key: 'bandwidth',
        header: 'Bandwidth',
        align: 'right',
        sortValue: (d) => (d.rx_bps || 0) + (d.tx_bps || 0),
        render: (dev) => (
          <span className="font-mono tabular-nums whitespace-nowrap">
            {formatBps((dev.rx_bps || 0) + (dev.tx_bps || 0))}
          </span>
        ),
      },
      {
        key: 'uptime',
        header: 'Uptime',
        align: 'right',
        sortValue: (d) => d.uptime_seconds || 0,
        render: (dev) => (
          <span className="font-mono tabular-nums whitespace-nowrap">
            {formatUptime(dev.uptime_seconds)}
          </span>
        ),
      },
      {
        key: 'actions',
        header: 'Aksi',
        align: 'right',
        render: (dev) => (
          <div className="inline-flex items-center gap-1" onClick={(e) => e.stopPropagation()}>
            <button
              type="button"
              title="Polling Sekarang"
              onClick={() => pollMutation.mutate(dev.id)}
              className="p-1.5 rounded-lg hover:bg-[#F3E8FF] dark:hover:bg-[#2A1F40] text-[#766B83] hover:text-[#9333EA] cursor-pointer"
            >
              <Activity className="h-3.5 w-3.5" />
            </button>
            <button
              type="button"
              title={dev.monitoring_enabled ? 'Jeda Monitoring' : 'Lanjutkan Monitoring'}
              onClick={() => toggleMutation.mutate(dev.id)}
              className="p-1.5 rounded-lg hover:bg-[#F3E8FF] dark:hover:bg-[#2A1F40] text-[#766B83] hover:text-[#9333EA] cursor-pointer"
            >
              {dev.monitoring_enabled ? (
                <Pause className="h-3.5 w-3.5" />
              ) : (
                <Play className="h-3.5 w-3.5" />
              )}
            </button>
            <button
              type="button"
              title="Edit Perangkat"
              onClick={() => void openEditModal(dev)}
              className="p-1.5 rounded-lg hover:bg-[#F3E8FF] dark:hover:bg-[#2A1F40] text-[#766B83] hover:text-[#9333EA] cursor-pointer"
            >
              <Edit3 className="h-3.5 w-3.5" />
            </button>
            <button
              type="button"
              title="Hapus Perangkat"
              onClick={() => setDeleteTarget(dev)}
              className="p-1.5 rounded-lg hover:bg-rose-50 dark:hover:bg-rose-950/40 text-[#DC2626] dark:text-rose-400 cursor-pointer"
            >
              <Trash2 className="h-3.5 w-3.5" />
            </button>
          </div>
        ),
      },
    ],
    [openDeviceDetail, pollMutation, toggleMutation]
  );

  return (
    <div className="space-y-5">
      {/* Header */}
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="text-xl font-display font-bold text-[#241B32] dark:text-[#F4EFFA]">
            Monitoring Perangkat &amp; Server
          </h1>
          <p className="text-xs text-[#766B83] dark:text-[#9D8FB5] mt-0.5">
            Inventaris MikroTik RouterOS, Switch, dan Linux Server dengan brankas kredensial terenkripsi AES-256-GCM
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <Button variant="secondary" size="sm" onClick={() => void refetch()} disabled={isFetching}>
            <RefreshCw className={`h-3.5 w-3.5 ${isFetching ? 'animate-spin' : ''}`} />
            Refresh
          </Button>
          <Button variant="secondary" size="sm" onClick={handleExportCsv} disabled={devices.length === 0}>
            <Download className="h-3.5 w-3.5" />
            Export CSV
          </Button>
          <Button variant="secondary" size="sm" onClick={() => setShowGroupModal(true)}>
            <FolderPlus className="h-3.5 w-3.5" />
            Grup
          </Button>
          <Button variant="secondary" size="sm" onClick={() => setShowBulkModal(true)}>
            <Upload className="h-3.5 w-3.5" />
            Import CSV
          </Button>
          <Button size="sm" onClick={openAddModal}>
            <Plus className="h-3.5 w-3.5" />
            Tambah Perangkat
          </Button>
        </div>
      </div>

      {/* Filters */}
      <Panel className="p-3.5 flex flex-wrap items-center gap-3">
        <SearchField
          value={search}
          onChange={setSearch}
          placeholder="Cari nama perangkat, hostname, IP, lokasi..."
          className="flex-1 min-w-[220px]"
        />
        <div className="w-44">
          <Select value={typeFilter} onChange={(e) => setTypeFilter(e.target.value)} className="text-xs">
            <option value="all">Semua Tipe Perangkat</option>
            <option value="mikrotik_router">MikroTik Router</option>
            <option value="mikrotik_switch">MikroTik Switch</option>
            <option value="linux_server">Linux Server</option>
          </Select>
        </div>
        <div className="w-36">
          <Select value={statusFilter} onChange={(e) => setStatusFilter(e.target.value)} className="text-xs">
            <option value="all">Semua Status</option>
            <option value="UP">Online</option>
            <option value="DEGRADED">Warning</option>
            <option value="DOWN">Offline</option>
            <option value="UNKNOWN">Unknown</option>
          </Select>
        </div>
        <div className="w-44">
          <Select value={groupFilter} onChange={(e) => setGroupFilter(e.target.value)} className="text-xs">
            <option value="">Semua Grup</option>
            {groups.map((g) => (
              <option key={g.id} value={String(g.id)}>
                {g.name}
              </option>
            ))}
          </Select>
        </div>
      </Panel>

      {/* Sortable & Paginated Inventory Table */}
      <DataTable
        columns={columns}
        data={devices}
        rowKey={(d) => d.id}
        loading={isLoading}
        pageSize={15}
        emptyTitle="Belum ada perangkat yang cocok"
        emptyDescription="Tambahkan MikroTik Router, Switch, atau Linux Server untuk memulai polling real-time."
        emptyAction={
          <Button size="sm" onClick={openAddModal}>
            <Plus className="h-4 w-4" /> Tambah Perangkat Pertama
          </Button>
        }
      />

      {/* Add / Edit Device Modal */}
      <Modal
        open={showModal}
        onClose={() => setShowModal(false)}
        title={form.id ? 'Edit Perangkat Terpantau' : 'Tambah Perangkat Baru'}
        maxWidth="max-w-2xl"
        footer={
          <div className="w-full flex flex-wrap items-center justify-between gap-2">
            <Button
              type="button"
              variant="secondary"
              size="sm"
              onClick={handleTestConnection}
              disabled={testingConn || !form.managementIp}
            >
              {testingConn ? 'Menguji Koneksi...' : 'Tes Koneksi'}
            </Button>
            <div className="flex items-center gap-2">
              <Button type="button" variant="ghost" size="sm" onClick={() => setShowModal(false)}>
                Batal
              </Button>
              <Button
                type="button"
                size="sm"
                disabled={saveDeviceMutation.isPending}
                onClick={() =>
                  saveDeviceMutation.mutate({
                    ...form,
                    groupId: form.groupId ? Number(form.groupId) : null,
                    port: Number(form.port || 0),
                    pingIntervalSec: Number(form.pingIntervalSec || 15),
                    pollIntervalSec: Number(form.pollIntervalSec || 30),
                    pingTimeoutMs: Number(form.pingTimeoutMs || 2000),
                    pingRetries: Number(form.pingRetries || 2),
                    failureThreshold: Number(form.failureThreshold || 3),
                  })
                }
              >
                {saveDeviceMutation.isPending ? 'Menyimpan...' : 'Simpan Perangkat'}
              </Button>
            </div>
          </div>
        }
      >
        <div className="space-y-4">
          {formError && (
            <div className="rounded-xl border border-rose-200 dark:border-rose-900 bg-rose-50 dark:bg-rose-950/40 px-3.5 py-2 text-xs text-[#DC2626] dark:text-rose-300">
              {formError}
            </div>
          )}

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs">
            <div>
              <label className="block font-medium mb-1">Nama Perangkat *</label>
              <Input
                value={form.deviceName}
                onChange={(e) => setForm({ ...form, deviceName: e.target.value })}
                placeholder="Core-CCR2004-HQ"
              />
            </div>
            <div>
              <label className="block font-medium mb-1">IP Manajemen / Hostname *</label>
              <Input
                value={form.managementIp}
                onChange={(e) => setForm({ ...form, managementIp: e.target.value })}
                onBlur={() => {
                  const cleaned = form.managementIp.trim().replace(/^https?:\/\//i, '').replace(/\/.*$/, '');
                  const m = cleaned.match(/^([^:\[\]]+):(\d{1,5})$/);
                  if (m && !cleaned.includes('::')) {
                    setForm((prev) => ({ ...prev, managementIp: m[1].trim(), port: m[2] }));
                  } else if (cleaned !== form.managementIp) {
                    setForm((prev) => ({ ...prev, managementIp: cleaned }));
                  }
                }}
                placeholder="10.10.0.1 atau IP Publik"
              />
            </div>
            <div>
              <label className="block font-medium mb-1">Tipe Perangkat</label>
              <Select
                value={form.deviceType}
                onChange={(e) =>
                  handleDeviceTypeChange(e.target.value as DeviceFormState['deviceType'])
                }
              >
                <option value="mikrotik_router">MikroTik Router</option>
                <option value="mikrotik_switch">MikroTik Switch</option>
                <option value="linux_server">Linux Server</option>
              </Select>
            </div>
            <div>
              <label className="block font-medium mb-1">Peran Topologi</label>
              <Select
                value={form.topologyRole}
                onChange={(e) => setForm({ ...form, topologyRole: e.target.value })}
              >
                <option value="core_router">Core Router</option>
                <option value="distribution_router">Distribution Router</option>
                <option value="access_router">Access Router</option>
                <option value="linux_server">Linux Server</option>
              </Select>
            </div>
            <div>
              <label className="block font-medium mb-1">Grup Perangkat</label>
              <Select
                value={form.groupId}
                onChange={(e) => setForm({ ...form, groupId: e.target.value })}
              >
                <option value="">Tanpa Grup</option>
                {groups.map((g) => (
                  <option key={g.id} value={String(g.id)}>
                    {g.name}
                  </option>
                ))}
              </Select>
            </div>
            <div>
              <label className="block font-medium mb-1">Lokasi / Rack</label>
              <Input
                value={form.location}
                onChange={(e) => setForm({ ...form, location: e.target.value })}
                placeholder="Server Room · Rack A2"
              />
            </div>
          </div>

          <div className="border-t border-[#E9E2F0] dark:border-[#2B223D] pt-3 space-y-3 text-xs">
            <div className="font-semibold text-[#766B83] dark:text-[#9D8FB5]">
              Collector &amp; Kredensial Terenkripsi (AES-256-GCM)
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <label className="block font-medium mb-1">Protokol Monitoring</label>
                <Select
                  value={form.monitoringProtocol}
                  onChange={(e) => handleProtocolChange(e.target.value)}
                >
                  {form.deviceType === 'linux_server' ? (
                    <>
                      <option value="node_exporter">Prometheus Node Exporter</option>
                      <option value="ssh">Linux SSH (Non-Root)</option>
                      <option value="local_host">Local Host (/proc)</option>
                      <option value="icmp">ICMP Ping Only</option>
                    </>
                  ) : (
                    <>
                      <option value="routeros_api">MikroTik RouterOS API (Port Dinamis)</option>
                      <option value="routeros_api_ssl">MikroTik RouterOS API-SSL (TLS)</option>
                      <option value="snmp_v2c">SNMP v2c</option>
                      <option value="snmp_v3">SNMP v3 (Encrypted)</option>
                      <option value="icmp">ICMP Ping Only</option>
                    </>
                  )}
                </Select>
              </div>
              <div>
                <label className="block font-medium mb-1">
                  {form.monitoringProtocol === 'routeros_api' || form.monitoringProtocol === 'routeros_api_ssl'
                    ? 'Port API RouterOS (Dinamis)'
                    : 'Port'}
                </label>
                <Input
                  type="number"
                  min={1}
                  max={65535}
                  value={form.port}
                  onChange={(e) => setForm({ ...form, port: e.target.value })}
                  placeholder={
                    form.monitoringProtocol === 'routeros_api'
                      ? 'Default 8728 (cth: 8585)'
                      : form.monitoringProtocol === 'routeros_api_ssl'
                        ? 'Default 8729 (cth: 8585)'
                        : 'Auto'
                  }
                />
              </div>
            </div>

            {(form.monitoringProtocol === 'routeros_api' ||
              form.monitoringProtocol === 'routeros_api_ssl' ||
              form.monitoringProtocol === 'ssh') && (
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block font-medium mb-1">Username</label>
                  <Input
                    value={form.username}
                    onChange={(e) => setForm({ ...form, username: e.target.value })}
                    placeholder={form.deviceType === 'linux_server' ? 'netwatch_mon' : 'api_monitor'}
                  />
                </div>
                <div>
                  <label className="block font-medium mb-1">
                    Password {form.id ? '(kosongkan jika tidak ganti)' : ''}
                  </label>
                  <Input
                    type="password"
                    value={form.password}
                    onChange={(e) => setForm({ ...form, password: e.target.value })}
                  />
                </div>
                {form.monitoringProtocol === 'ssh' && (
                  <div className="sm:col-span-2">
                    <label className="block font-medium mb-1">SSH Private Key (Opsional PEM)</label>
                    <textarea
                      rows={2}
                      value={form.privateKey}
                      onChange={(e) => setForm({ ...form, privateKey: e.target.value })}
                      placeholder="-----BEGIN OPENSSH PRIVATE KEY-----"
                      className="w-full rounded-xl border border-[#E9E2F0] dark:border-[#34294B] bg-white dark:bg-[#120D1D] px-3 py-2 text-xs font-mono"
                    />
                  </div>
                )}
              </div>
            )}

            {form.monitoringProtocol === 'snmp_v2c' && (
              <div>
                <label className="block font-medium mb-1">
                  SNMP v2c Community String {form.id ? '(kosongkan jika tetap)' : ''}
                </label>
                <Input
                  type="password"
                  value={form.snmpCommunity}
                  onChange={(e) => setForm({ ...form, snmpCommunity: e.target.value })}
                  placeholder="public"
                />
              </div>
            )}

            {form.monitoringProtocol === 'snmp_v3' && (
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block font-medium mb-1">SNMPv3 Username</label>
                  <Input
                    value={form.username}
                    onChange={(e) => setForm({ ...form, username: e.target.value })}
                  />
                </div>
                <div>
                  <label className="block font-medium mb-1">Security Level</label>
                  <Select
                    value={form.snmpV3SecurityLevel}
                    onChange={(e) => setForm({ ...form, snmpV3SecurityLevel: e.target.value })}
                  >
                    <option value="authPriv">authPriv (Auth + Encryption)</option>
                    <option value="authNoPriv">authNoPriv</option>
                    <option value="noAuthNoPriv">noAuthNoPriv</option>
                  </Select>
                </div>
                <div>
                  <label className="block font-medium mb-1">Auth Protocol / Passphrase</label>
                  <div className="flex gap-2">
                    <Select
                      className="w-28"
                      value={form.snmpV3AuthProto}
                      onChange={(e) => setForm({ ...form, snmpV3AuthProto: e.target.value })}
                    >
                      <option value="SHA">SHA</option>
                      <option value="MD5">MD5</option>
                    </Select>
                    <Input
                      type="password"
                      value={form.snmpV3AuthPass}
                      onChange={(e) => setForm({ ...form, snmpV3AuthPass: e.target.value })}
                      placeholder="Auth passphrase"
                    />
                  </div>
                </div>
                <div>
                  <label className="block font-medium mb-1">Privacy Protocol / Passphrase</label>
                  <div className="flex gap-2">
                    <Select
                      className="w-28"
                      value={form.snmpV3PrivProto}
                      onChange={(e) => setForm({ ...form, snmpV3PrivProto: e.target.value })}
                    >
                      <option value="AES">AES</option>
                      <option value="DES">DES</option>
                    </Select>
                    <Input
                      type="password"
                      value={form.snmpV3PrivPass}
                      onChange={(e) => setForm({ ...form, snmpV3PrivPass: e.target.value })}
                      placeholder="Priv passphrase"
                    />
                  </div>
                </div>
              </div>
            )}

            {form.monitoringProtocol === 'node_exporter' && (
              <div>
                <label className="block font-medium mb-1">
                  URL Node Exporter Metrics (Opsional override)
                </label>
                <Input
                  value={form.nodeExporterUrl}
                  onChange={(e) => setForm({ ...form, nodeExporterUrl: e.target.value })}
                  placeholder={`http://${form.managementIp || '10.0.10.20'}:9100/metrics`}
                />
              </div>
            )}
          </div>

          <div className="border-t border-[#E9E2F0] dark:border-[#2B223D] pt-3 grid grid-cols-2 sm:grid-cols-4 gap-3 text-xs">
            <div>
              <label className="block font-medium mb-1">Ping Interval (dtk)</label>
              <Input
                type="number"
                value={form.pingIntervalSec}
                onChange={(e) => setForm({ ...form, pingIntervalSec: e.target.value })}
              />
            </div>
            <div>
              <label className="block font-medium mb-1">Poll Interval (dtk)</label>
              <Input
                type="number"
                value={form.pollIntervalSec}
                onChange={(e) => setForm({ ...form, pollIntervalSec: e.target.value })}
              />
            </div>
            <div>
              <label className="block font-medium mb-1">Retries</label>
              <Input
                type="number"
                value={form.pingRetries}
                onChange={(e) => setForm({ ...form, pingRetries: e.target.value })}
              />
            </div>
            <div>
              <label className="block font-medium mb-1">Ambang Gagal</label>
              <Input
                type="number"
                value={form.failureThreshold}
                onChange={(e) => setForm({ ...form, failureThreshold: e.target.value })}
              />
            </div>
          </div>

          {testResult && (
            <div
              className={`flex items-center gap-2 rounded-xl border px-3.5 py-2.5 text-xs ${
                testResult.ok
                  ? 'border-emerald-200 dark:border-emerald-800 bg-emerald-50 dark:bg-emerald-950/30 text-[#16A34A] dark:text-emerald-300'
                  : 'border-amber-200 dark:border-amber-800 bg-amber-50 dark:bg-amber-950/30 text-amber-800 dark:text-amber-300'
              }`}
            >
              {testResult.ok ? (
                <CheckCircle2 className="h-4 w-4 shrink-0" />
              ) : (
                <AlertCircle className="h-4 w-4 shrink-0" />
              )}
              <span className="whitespace-pre-wrap break-words">{testResult.message}</span>
            </div>
          )}
        </div>
      </Modal>

      {/* Bulk Import Modal */}
      <Modal
        open={showBulkModal}
        onClose={() => setShowBulkModal(false)}
        title="Bulk CSV Import Perangkat"
        maxWidth="max-w-xl"
        footer={
          <>
            <Button variant="ghost" size="sm" onClick={() => setShowBulkModal(false)}>
              Batal
            </Button>
            <Button size="sm" onClick={handleBulkSubmit}>
              Import Perangkat
            </Button>
          </>
        }
      >
        <div className="space-y-3 text-xs">
          <p className="text-[#766B83] dark:text-[#9D8FB5]">
            Tempel baris CSV dengan kolom:{' '}
            <code className="font-mono">deviceName,managementIp,deviceType,monitoringProtocol,port,location</code>
          </p>
          <textarea
            rows={7}
            value={bulkText}
            onChange={(e) => setBulkText(e.target.value)}
            className="w-full rounded-xl border border-[#E9E2F0] dark:border-[#34294B] bg-white dark:bg-[#120D1D] p-3 text-xs font-mono"
          />
        </div>
      </Modal>

      {/* Groups Modal */}
      <Modal
        open={showGroupModal}
        onClose={() => setShowGroupModal(false)}
        title="Grup Perangkat"
        maxWidth="max-w-lg"
      >
        <div className="space-y-4">
          <div className="space-y-2 max-h-52 overflow-y-auto divide-y divide-[#F0EBF5] dark:divide-[#241B38]">
            {groups.map((g) => (
              <div key={g.id} className="py-2 flex items-center justify-between text-xs">
                <div>
                  <div className="font-semibold">{g.name}</div>
                  <div className="text-[#766B83]">{g.description || 'Tanpa deskripsi'}</div>
                </div>
                <span className="font-mono text-[#766B83]">{g.device_count} perangkat</span>
              </div>
            ))}
          </div>
          <div className="border-t border-[#E9E2F0] dark:border-[#2B223D] pt-3 space-y-2">
            <Input
              value={newGroupName}
              onChange={(e) => setNewGroupName(e.target.value)}
              placeholder="Nama grup baru"
            />
            <Input
              value={newGroupDesc}
              onChange={(e) => setNewGroupDesc(e.target.value)}
              placeholder="Deskripsi singkat"
            />
            <Button
              className="w-full"
              size="sm"
              disabled={!newGroupName.trim() || createGroupMutation.isPending}
              onClick={() => createGroupMutation.mutate()}
            >
              Buat Grup Baru
            </Button>
          </div>
        </div>
      </Modal>

      {/* Confirm Delete Device Dialog */}
      <ConfirmDialog
        open={Boolean(deleteTarget)}
        title="Hapus Perangkat"
        message={
          <span>
            Yakin ingin menghapus perangkat <strong>{deleteTarget?.device_name}</strong> ({deleteTarget?.management_ip})? Histori telemetry terkait juga akan dihapus.
          </span>
        }
        confirmLabel="Ya, Hapus"
        loading={deleteMutation.isPending}
        onConfirm={() => {
          if (deleteTarget) deleteMutation.mutate(deleteTarget.id);
        }}
        onCancel={() => setDeleteTarget(null)}
      />
    </div>
  );
}
