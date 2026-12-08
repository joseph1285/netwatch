import React, { useState } from 'react';
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import {
  Plus,
  Search,
  Upload,
  Play,
  Pause,
  Trash2,
  Edit3,
  FolderPlus,
  Activity,
  X,
  CheckCircle2,
  AlertCircle,
} from 'lucide-react';
import { apiFetch } from '../lib/api';
import { useAppStore } from '../store/authStore';
import { formatBps, formatUptime, DEVICE_TYPE_LABELS } from '../lib/utils';
import { Button, Input, Panel, Select, StatusText, EmptyState } from './ui';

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

  const [search, setSearch] = useState('');
  const [typeFilter, setTypeFilter] = useState('all');
  const [statusFilter, setStatusFilter] = useState('all');
  const [groupFilter, setGroupFilter] = useState('');

  const [showModal, setShowModal] = useState(false);
  const [showBulkModal, setShowBulkModal] = useState(false);
  const [showGroupModal, setShowGroupModal] = useState(false);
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

  const { data: devices = [], isLoading } = useQuery({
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
    },
    onError: (err: unknown) => {
      setFormError(err instanceof Error ? err.message : 'Failed to save device');
    },
  });

  const toggleMutation = useMutation({
    mutationFn: (id: number) => apiFetch(`/api/devices/${id}/toggle`, { method: 'POST' }),
    onSuccess: () => void queryClient.invalidateQueries({ queryKey: ['devices'] }),
  });

  const pollMutation = useMutation({
    mutationFn: (id: number) => apiFetch(`/api/devices/${id}/poll`, { method: 'POST' }),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ['devices'] });
      void queryClient.invalidateQueries({ queryKey: ['overview'] });
    },
  });

  const deleteMutation = useMutation({
    mutationFn: (id: number) => apiFetch(`/api/devices/${id}`, { method: 'DELETE' }),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ['devices'] });
      void queryClient.invalidateQueries({ queryKey: ['overview'] });
      void queryClient.invalidateQueries({ queryKey: ['topology'] });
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
            ? ` · PPPoE: ${res.collectorDetails.pppoeActive ?? 0}/${res.collectorDetails.pppoeTotal} active`
            : '';
        const pingNote = res.ping.reachable
          ? `${res.ping.latencyMs ?? 0} ms via ${res.ping.method}`
          : 'ICMP filtered (API reachable)';
        setTestResult({
          ok: true,
          message: `Reachable (${pingNote}) · Protocol verified${pppoeNote}`,
        });
      } else if (form.monitoringProtocol !== 'icmp' && res.collectorError) {
        const pingPrefix = res.ping.reachable
          ? `Reachable (${res.ping.latencyMs ?? 0} ms via ${res.ping.method}), `
          : 'Host/ICMP unreachable, ';
        const ipNote =
          res.serverOutboundIp && !res.collectorError.includes(res.serverOutboundIp)
            ? ` (Server IP: ${res.serverOutboundIp})`
            : '';
        setTestResult({
          ok: false,
          message: `${pingPrefix}collector failed: ${res.collectorError}${ipNote}`,
        });
      } else {
        setTestResult({
          ok: false,
          message: res.ping.errorMessage || res.collectorError || 'Host unreachable',
        });
      }
    } catch (err: unknown) {
      setTestResult({
        ok: false,
        message: err instanceof Error ? err.message : 'Connection test error',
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

  return (
    <div className="space-y-5">
      {/* Header */}
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h2 className="text-xl font-semibold text-slate-900 dark:text-slate-100">
            Centralized Device Inventory
          </h2>
          <p className="text-xs text-slate-500 dark:text-slate-400">
            MikroTik RouterOS, MikroTik Switches, and Linux Servers with encrypted credential vault
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <Button variant="secondary" size="sm" onClick={() => setShowGroupModal(true)}>
            <FolderPlus className="h-3.5 w-3.5" />
            Groups
          </Button>
          <Button variant="secondary" size="sm" onClick={() => setShowBulkModal(true)}>
            <Upload className="h-3.5 w-3.5" />
            Bulk Import
          </Button>
          <Button size="sm" onClick={openAddModal}>
            <Plus className="h-3.5 w-3.5" />
            Add Device
          </Button>
        </div>
      </div>

      {/* Filters */}
      <Panel className="p-3 flex flex-wrap items-center gap-3">
        <div className="relative flex-1 min-w-[220px]">
          <Search className="h-4 w-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
          <Input
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Search hostname, IP, device name, location..."
            className="pl-9"
          />
        </div>
        <div className="w-44">
          <Select value={typeFilter} onChange={(e) => setTypeFilter(e.target.value)}>
            <option value="all">All Device Types</option>
            <option value="mikrotik_router">MikroTik Router</option>
            <option value="mikrotik_switch">MikroTik Switch</option>
            <option value="linux_server">Linux Server</option>
          </Select>
        </div>
        <div className="w-36">
          <Select value={statusFilter} onChange={(e) => setStatusFilter(e.target.value)}>
            <option value="all">All Statuses</option>
            <option value="UP">Online</option>
            <option value="DEGRADED">Warning</option>
            <option value="DOWN">Offline</option>
            <option value="UNKNOWN">Unknown</option>
          </Select>
        </div>
        <div className="w-44">
          <Select value={groupFilter} onChange={(e) => setGroupFilter(e.target.value)}>
            <option value="">All Groups</option>
            {groups.map((g) => (
              <option key={g.id} value={String(g.id)}>
                {g.name}
              </option>
            ))}
          </Select>
        </div>
      </Panel>

      {/* Inventory Table */}
      <Panel className="overflow-hidden">
        {isLoading ? (
          <div className="p-8 text-center text-sm text-slate-500">Loading device inventory...</div>
        ) : devices.length === 0 ? (
          <EmptyState
            title="No monitored devices match filters"
            description="Register a MikroTik Router, Switch, or Linux Server to begin real-time polling."
            action={<Button onClick={openAddModal}>Add First Device</Button>}
          />
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead>
                <tr className="border-b border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-[#0F172A] text-slate-500 dark:text-slate-400">
                  <th className="py-2.5 px-4 font-medium">Device / Hostname</th>
                  <th className="py-2.5 px-3 font-medium">Management IP</th>
                  <th className="py-2.5 px-3 font-medium">Type &amp; Protocol</th>
                  <th className="py-2.5 px-3 font-medium">Status</th>
                  <th className="py-2.5 px-3 font-medium text-right">CPU / RAM</th>
                  <th className="py-2.5 px-3 font-medium text-right">Latency</th>
                  <th className="py-2.5 px-3 font-medium text-right">Bandwidth</th>
                  <th className="py-2.5 px-3 font-medium text-right">Uptime</th>
                  <th className="py-2.5 px-4 font-medium text-right">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-slate-800/70">
                {devices.map((dev) => (
                  <tr
                    key={dev.id}
                    className="hover:bg-slate-50 dark:hover:bg-slate-800/35 transition-colors"
                  >
                    <td
                      className="py-2.5 px-4 cursor-pointer"
                      onClick={() => openDeviceDetail(dev.id)}
                    >
                      <div className="font-semibold text-blue-600 dark:text-blue-400 hover:underline">
                        {dev.device_name}
                      </div>
                      <div className="text-[11px] text-slate-500 dark:text-slate-400">
                        {dev.hostname || 'N/A'} · {dev.group_name || 'Ungrouped'}
                        {dev.location ? ` · ${dev.location}` : ''}
                      </div>
                    </td>
                    <td className="py-2.5 px-3 font-mono tabular-nums text-slate-800 dark:text-slate-200">
                      {dev.management_ip}
                    </td>
                    <td className="py-2.5 px-3">
                      <div className="text-slate-800 dark:text-slate-200">
                        {DEVICE_TYPE_LABELS[dev.device_type] || dev.device_type}
                      </div>
                      <div className="font-mono text-[11px] text-slate-500">
                        {dev.monitoring_protocol}
                        {dev.cred_port && dev.cred_port > 0 ? `:${dev.cred_port}` : ''}
                      </div>
                    </td>
                    <td className="py-2.5 px-3">
                      <StatusText status={dev.monitoring_enabled ? dev.status : 'UNKNOWN'} />
                      {!dev.monitoring_enabled && (
                        <div className="text-[11px] text-slate-400">Paused</div>
                      )}
                    </td>
                    <td className="py-2.5 px-3 text-right font-mono tabular-nums">
                      <span>{dev.cpu_usage !== null ? `${dev.cpu_usage.toFixed(1)}%` : 'N/A'}</span>
                      <span className="text-slate-400"> / </span>
                      <span>{dev.ram_usage !== null ? `${dev.ram_usage.toFixed(1)}%` : 'N/A'}</span>
                    </td>
                    <td className="py-2.5 px-3 text-right font-mono tabular-nums">
                      {dev.latency_ms !== null ? `${dev.latency_ms.toFixed(1)} ms` : 'N/A'}
                    </td>
                    <td className="py-2.5 px-3 text-right font-mono tabular-nums whitespace-nowrap">
                      {formatBps((dev.rx_bps || 0) + (dev.tx_bps || 0))}
                    </td>
                    <td className="py-2.5 px-3 text-right font-mono tabular-nums whitespace-nowrap">
                      {formatUptime(dev.uptime_seconds)}
                    </td>
                    <td className="py-2.5 px-4 text-right">
                      <div className="inline-flex items-center gap-1">
                        <button
                          title="Poll Now"
                          onClick={() => pollMutation.mutate(dev.id)}
                          className="p-1.5 rounded hover:bg-slate-200 dark:hover:bg-slate-700 text-slate-600 dark:text-slate-300 cursor-pointer"
                        >
                          <Activity className="h-3.5 w-3.5" />
                        </button>
                        <button
                          title={dev.monitoring_enabled ? 'Pause Monitoring' : 'Resume Monitoring'}
                          onClick={() => toggleMutation.mutate(dev.id)}
                          className="p-1.5 rounded hover:bg-slate-200 dark:hover:bg-slate-700 text-slate-600 dark:text-slate-300 cursor-pointer"
                        >
                          {dev.monitoring_enabled ? (
                            <Pause className="h-3.5 w-3.5" />
                          ) : (
                            <Play className="h-3.5 w-3.5" />
                          )}
                        </button>
                        <button
                          title="Edit Device"
                          onClick={() => void openEditModal(dev)}
                          className="p-1.5 rounded hover:bg-slate-200 dark:hover:bg-slate-700 text-slate-600 dark:text-slate-300 cursor-pointer"
                        >
                          <Edit3 className="h-3.5 w-3.5" />
                        </button>
                        <button
                          title="Delete Device"
                          onClick={() => deleteMutation.mutate(dev.id)}
                          className="p-1.5 rounded hover:bg-red-100 dark:hover:bg-red-900/40 text-red-600 dark:text-red-400 cursor-pointer"
                        >
                          <Trash2 className="h-3.5 w-3.5" />
                        </button>
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Panel>

      {/* Add / Edit Device Modal */}
      {showModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4 overflow-y-auto">
          <Panel className="w-full max-w-2xl p-6 space-y-4 max-h-[90vh] overflow-y-auto">
            <div className="flex items-center justify-between border-b border-slate-200 dark:border-slate-800 pb-3">
              <h3 className="text-base font-semibold">
                {form.id ? 'Edit Monitored Device' : 'Register New Device'}
              </h3>
              <button
                onClick={() => setShowModal(false)}
                className="p-1 rounded hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            {formError && (
              <div className="rounded border border-red-300 dark:border-red-900 bg-red-50 dark:bg-red-950/40 px-3 py-2 text-xs text-red-700 dark:text-red-300">
                {formError}
              </div>
            )}

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <label className="block text-xs font-medium mb-1">Device Name *</label>
                <Input
                  value={form.deviceName}
                  onChange={(e) => setForm({ ...form, deviceName: e.target.value })}
                  placeholder="Core-CCR2004-HQ"
                />
              </div>
              <div>
                <label className="block text-xs font-medium mb-1">Management IP / Hostname *</label>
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
                  placeholder="10.10.0.1 or public IP"
                />
              </div>
              <div>
                <label className="block text-xs font-medium mb-1">Device Type</label>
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
                <label className="block text-xs font-medium mb-1">Topology Role</label>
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
                <label className="block text-xs font-medium mb-1">Device Group</label>
                <Select
                  value={form.groupId}
                  onChange={(e) => setForm({ ...form, groupId: e.target.value })}
                >
                  <option value="">Ungrouped</option>
                  {groups.map((g) => (
                    <option key={g.id} value={String(g.id)}>
                      {g.name}
                    </option>
                  ))}
                </Select>
              </div>
              <div>
                <label className="block text-xs font-medium mb-1">Location / Rack</label>
                <Input
                  value={form.location}
                  onChange={(e) => setForm({ ...form, location: e.target.value })}
                  placeholder="HQ Server Room · Rack A2"
                />
              </div>
            </div>

            {/* Monitoring Protocol & Encrypted Credentials */}
            <div className="border-t border-slate-200 dark:border-slate-800 pt-3 space-y-3">
              <div className="text-xs font-semibold text-slate-600 dark:text-slate-300">
                Monitoring Collector &amp; Encrypted Credentials (AES-256-GCM)
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-medium mb-1">Collection Protocol</label>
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
                        <option value="routeros_api">MikroTik RouterOS API (Custom / Dynamic Port)</option>
                        <option value="routeros_api_ssl">MikroTik RouterOS API-SSL (Custom / Dynamic Port)</option>
                        <option value="snmp_v2c">SNMP v2c</option>
                        <option value="snmp_v3">SNMP v3 (Encrypted)</option>
                        <option value="icmp">ICMP Ping Only</option>
                      </>
                    )}
                  </Select>
                </div>
                <div>
                  <label className="block text-xs font-medium mb-1">
                    {form.monitoringProtocol === 'routeros_api' || form.monitoringProtocol === 'routeros_api_ssl'
                      ? 'RouterOS API Port (Dynamic)'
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
                        ? 'Default 8728 (e.g. 8585)'
                        : form.monitoringProtocol === 'routeros_api_ssl'
                          ? 'Default 8729 (e.g. 8585)'
                          : 'Auto'
                    }
                  />
                  {(form.monitoringProtocol === 'routeros_api' ||
                    form.monitoringProtocol === 'routeros_api_ssl') && (
                    <p className="mt-1 text-[11px] text-slate-500 dark:text-slate-400">
                      Set any custom RouterOS API port (e.g. 8585), or leave blank for default.
                    </p>
                  )}
                </div>
              </div>

              {(form.monitoringProtocol === 'routeros_api' ||
                form.monitoringProtocol === 'routeros_api_ssl' ||
                form.monitoringProtocol === 'ssh') && (
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div>
                    <label className="block text-xs font-medium mb-1">Username</label>
                    <Input
                      value={form.username}
                      onChange={(e) => setForm({ ...form, username: e.target.value })}
                      placeholder={form.deviceType === 'linux_server' ? 'netwatch_mon' : 'api_monitor'}
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-medium mb-1">
                      Password {form.id ? '(leave blank to keep stored)' : ''}
                    </label>
                    <Input
                      type="password"
                      value={form.password}
                      onChange={(e) => setForm({ ...form, password: e.target.value })}
                    />
                  </div>
                  {form.monitoringProtocol === 'ssh' && (
                    <div className="sm:col-span-2">
                      <label className="block text-xs font-medium mb-1">
                        SSH Private Key (Optional PEM)
                      </label>
                      <textarea
                        rows={2}
                        value={form.privateKey}
                        onChange={(e) => setForm({ ...form, privateKey: e.target.value })}
                        placeholder="-----BEGIN OPENSSH PRIVATE KEY-----"
                        className="w-full rounded-md border border-slate-300 dark:border-slate-700 bg-white dark:bg-[#0B111E] px-3 py-2 text-xs font-mono"
                      />
                    </div>
                  )}
                </div>
              )}

              {form.monitoringProtocol === 'snmp_v2c' && (
                <div>
                  <label className="block text-xs font-medium mb-1">
                    SNMP v2c Community String {form.id ? '(leave blank to keep stored)' : ''}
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
                    <label className="block text-xs font-medium mb-1">SNMPv3 Username</label>
                    <Input
                      value={form.username}
                      onChange={(e) => setForm({ ...form, username: e.target.value })}
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-medium mb-1">Security Level</label>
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
                    <label className="block text-xs font-medium mb-1">Auth Protocol / Passphrase</label>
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
                    <label className="block text-xs font-medium mb-1">Privacy Protocol / Passphrase</label>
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
                  <label className="block text-xs font-medium mb-1">
                    Node Exporter Metrics URL (Optional override)
                  </label>
                  <Input
                    value={form.nodeExporterUrl}
                    onChange={(e) => setForm({ ...form, nodeExporterUrl: e.target.value })}
                    placeholder={`http://${form.managementIp || '10.0.10.20'}:9100/metrics`}
                  />
                </div>
              )}
            </div>

            {/* Intervals & ICMP Config */}
            <div className="border-t border-slate-200 dark:border-slate-800 pt-3 grid grid-cols-2 sm:grid-cols-4 gap-3">
              <div>
                <label className="block text-xs font-medium mb-1">Ping Interval (s)</label>
                <Input
                  type="number"
                  value={form.pingIntervalSec}
                  onChange={(e) => setForm({ ...form, pingIntervalSec: e.target.value })}
                />
              </div>
              <div>
                <label className="block text-xs font-medium mb-1">Poll Interval (s)</label>
                <Input
                  type="number"
                  value={form.pollIntervalSec}
                  onChange={(e) => setForm({ ...form, pollIntervalSec: e.target.value })}
                />
              </div>
              <div>
                <label className="block text-xs font-medium mb-1">Retries</label>
                <Input
                  type="number"
                  value={form.pingRetries}
                  onChange={(e) => setForm({ ...form, pingRetries: e.target.value })}
                />
              </div>
              <div>
                <label className="block text-xs font-medium mb-1">Fail Threshold</label>
                <Input
                  type="number"
                  value={form.failureThreshold}
                  onChange={(e) => setForm({ ...form, failureThreshold: e.target.value })}
                />
              </div>
            </div>

            {testResult && (
              <div
                className={`flex items-center gap-2 rounded-md border px-3 py-2 text-xs ${
                  testResult.ok
                    ? 'border-emerald-300 dark:border-emerald-800 bg-emerald-50 dark:bg-emerald-950/30 text-emerald-700 dark:text-emerald-300'
                    : 'border-amber-300 dark:border-amber-800 bg-amber-50 dark:bg-amber-950/30 text-amber-800 dark:text-amber-300'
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

            <div className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-slate-200 dark:border-slate-800">
              <Button
                type="button"
                variant="secondary"
                onClick={handleTestConnection}
                disabled={testingConn || !form.managementIp}
              >
                {testingConn ? 'Testing...' : 'Test Connection'}
              </Button>
              <div className="flex items-center gap-2">
                <Button type="button" variant="ghost" onClick={() => setShowModal(false)}>
                  Cancel
                </Button>
                <Button
                  type="button"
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
                  {saveDeviceMutation.isPending ? 'Saving...' : 'Save Device'}
                </Button>
              </div>
            </div>
          </Panel>
        </div>
      )}

      {/* Bulk Import Modal */}
      {showBulkModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4">
          <Panel className="w-full max-w-xl p-6 space-y-4">
            <div className="flex items-center justify-between">
              <h3 className="text-base font-semibold">Bulk CSV Device Import</h3>
              <button onClick={() => setShowBulkModal(false)} className="cursor-pointer">
                <X className="h-4 w-4" />
              </button>
            </div>
            <p className="text-xs text-slate-500 dark:text-slate-400">
              Paste CSV rows with columns:{' '}
              <code>deviceName,managementIp,deviceType,monitoringProtocol,port,location</code>
            </p>
            <textarea
              rows={7}
              value={bulkText}
              onChange={(e) => setBulkText(e.target.value)}
              className="w-full rounded-md border border-slate-300 dark:border-slate-700 bg-white dark:bg-[#0B111E] p-3 text-xs font-mono"
            />
            <div className="flex justify-end gap-2">
              <Button variant="ghost" onClick={() => setShowBulkModal(false)}>
                Cancel
              </Button>
              <Button onClick={handleBulkSubmit}>Import Devices</Button>
            </div>
          </Panel>
        </div>
      )}

      {/* Groups Modal */}
      {showGroupModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4">
          <Panel className="w-full max-w-lg p-6 space-y-4">
            <div className="flex items-center justify-between">
              <h3 className="text-base font-semibold">Device Groups</h3>
              <button onClick={() => setShowGroupModal(false)} className="cursor-pointer">
                <X className="h-4 w-4" />
              </button>
            </div>
            <div className="space-y-2 max-h-52 overflow-y-auto divide-y divide-slate-100 dark:divide-slate-800">
              {groups.map((g) => (
                <div key={g.id} className="py-2 flex items-center justify-between text-xs">
                  <div>
                    <div className="font-medium">{g.name}</div>
                    <div className="text-slate-500">{g.description || 'No description'}</div>
                  </div>
                  <span className="font-mono text-slate-400">{g.device_count} devices</span>
                </div>
              ))}
            </div>
            <div className="border-t border-slate-200 dark:border-slate-800 pt-3 space-y-2">
              <Input
                value={newGroupName}
                onChange={(e) => setNewGroupName(e.target.value)}
                placeholder="New group name"
              />
              <Input
                value={newGroupDesc}
                onChange={(e) => setNewGroupDesc(e.target.value)}
                placeholder="Description"
              />
              <Button
                className="w-full"
                disabled={!newGroupName.trim()}
                onClick={() => createGroupMutation.mutate()}
              >
                Create Group
              </Button>
            </div>
          </Panel>
        </div>
      )}
    </div>
  );
}
