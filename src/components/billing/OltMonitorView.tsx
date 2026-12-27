import React, { useMemo, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  AlertTriangle,
  CheckCircle2,
  Link2,
  Plus,
  Radio,
  RefreshCw,
  Save,
  Search,
  Settings2,
  Trash2,
  Unlink,
  X,
  XCircle,
} from 'lucide-react';
import { apiFetch } from '../../lib/api';
import { formatTanggalIndo } from '../../lib/billingFormat';
import { Button, EmptyState, Input, Panel, Select } from '../ui';

interface OltDevice {
  id: number;
  name: string;
  vendor: string;
  host: string;
  auth_mode: 'auto' | 'basic' | 'form' | 'none';
  username: string;
  has_password: boolean;
  pon_ports: string;
  onu_list_path: string;
  pon_list_path: string;
  login_path: string;
  enabled: boolean;
  auto_sync_enabled: boolean;
  sync_interval_minutes: number;
  timeout_ms: number;
  rx_low_threshold: number;
  rx_too_low_threshold: number;
  rx_too_strong_threshold: number;
  last_sync_at: string | null;
  last_sync_status: string;
  last_sync_message: string;
  last_sync_duration_ms: number;
  total_onus: number;
  online_onus: number;
  offline_onus: number;
}

interface OltOnuRow {
  id: number;
  olt_id: number;
  olt_name: string;
  pon_port: string;
  onu_id: string;
  name: string;
  mac_address: string;
  status: string;
  status_raw: string;
  version: string;
  chip_id: string;
  port_number: string;
  distance_m: number | null;
  temperature_c: number | null;
  tx_power_dbm: number | null;
  rx_power_dbm: number | null;
  signal_quality: 'good' | 'low' | 'too_low' | 'too_strong' | 'offline' | 'unknown';
  customer_id: number | null;
  customer_name: string | null;
  customer_code: string | null;
  pppoe_username: string | null;
  last_seen_at: string | null;
  updated_at: string;
}

interface OltTestResult {
  ok: boolean;
  httpStatus: number | null;
  authUsed: string;
  durationMs: number;
  discoveredPonPorts: string[];
  ponResults: Array<{
    ponPort: string;
    ok: boolean;
    httpStatus: number;
    onuCount: number;
    onlineCount: number;
    offlineCount: number;
    error?: string;
    snippet?: string;
  }>;
  totalOnus: number;
  onlineOnus: number;
  offlineOnus: number;
  message: string;
}

interface CustomerOption {
  id: number;
  customer_code: string;
  full_name: string;
  pppoe_username?: string;
}

const EMPTY_FORM = {
  name: 'HISFOCUS EPON Utama',
  host: 'http://10.5.50.254',
  auth_mode: 'auto' as OltDevice['auth_mode'],
  username: 'admin',
  password: '',
  pon_ports: '0/1/1,0/1/2',
  onu_list_path: '/onuConfigOnuList.asp',
  pon_list_path: '/onuConfigPonList.asp',
  login_path: '',
  enabled: true,
  auto_sync_enabled: true,
  sync_interval_minutes: 5,
  timeout_ms: 12000,
  rx_low_threshold: -25,
  rx_too_low_threshold: -27,
  rx_too_strong_threshold: -8,
};

function rxBadgeClass(quality: OltOnuRow['signal_quality']): string {
  switch (quality) {
    case 'good':
      return 'bg-emerald-600 text-white';
    case 'low':
      return 'bg-pink-500 text-white';
    case 'too_low':
      return 'bg-red-600 text-white';
    case 'too_strong':
      return 'bg-amber-500 text-white';
    case 'offline':
      return 'bg-slate-400/30 text-slate-600 dark:text-slate-400';
    default:
      return 'bg-slate-200 dark:bg-slate-800 text-slate-600 dark:text-slate-300';
  }
}

function rxQualityLabel(quality: OltOnuRow['signal_quality']): string {
  switch (quality) {
    case 'good':
      return 'Good';
    case 'low':
      return 'Low';
    case 'too_low':
      return 'Too Low';
    case 'too_strong':
      return 'Too Strong';
    case 'offline':
      return 'Offline';
    default:
      return '-';
  }
}

export function OltMonitorView() {
  const qc = useQueryClient();
  const [selectedOltId, setSelectedOltId] = useState<string>('all');
  const [ponFilter, setPonFilter] = useState<string>('all');
  const [statusFilter, setStatusFilter] = useState<string>('all');
  const [signalFilter, setSignalFilter] = useState<string>('all');
  const [search, setSearch] = useState('');
  const [notice, setNotice] = useState<{ tone: 'ok' | 'err'; text: string } | null>(null);

  // Manage OLT modal state
  const [manageOpen, setManageOpen] = useState(false);
  const [editingId, setEditingId] = useState<number | null>(null);
  const [form, setForm] = useState(EMPTY_FORM);
  const [testResult, setTestResult] = useState<OltTestResult | null>(null);
  const [confirmDeleteId, setConfirmDeleteId] = useState<number | null>(null);

  // Link customer modal state
  const [linkOnu, setLinkOnu] = useState<OltOnuRow | null>(null);
  const [customerSearch, setCustomerSearch] = useState('');

  const { data: olts = [], isLoading: loadingOlts } = useQuery({
    queryKey: ['billing-olts'],
    queryFn: () => apiFetch<OltDevice[]>('/api/billing/olts'),
    refetchInterval: 15000,
  });

  const onuQueryString = useMemo(() => {
    const sp = new URLSearchParams();
    if (selectedOltId !== 'all') sp.set('olt_id', selectedOltId);
    if (ponFilter !== 'all') sp.set('pon_port', ponFilter);
    if (statusFilter !== 'all') sp.set('status', statusFilter);
    if (signalFilter !== 'all') sp.set('signal', signalFilter);
    if (search.trim()) sp.set('q', search.trim());
    return sp.toString();
  }, [selectedOltId, ponFilter, statusFilter, signalFilter, search]);

  const { data: onuData, isLoading: loadingOnus, refetch: refetchOnus } = useQuery({
    queryKey: ['billing-olt-onus', onuQueryString],
    queryFn: () =>
      apiFetch<{
        items: OltOnuRow[];
        ponPorts: string[];
        summary: {
          total: number;
          online: number;
          offline: number;
          good: number;
          low: number;
          too_low: number;
          too_strong: number;
        };
      }>(`/api/billing/olts/onus?${onuQueryString}`),
    refetchInterval: 15000,
  });

  const { data: custSearchData } = useQuery({
    queryKey: ['olt-link-customers', customerSearch],
    queryFn: () =>
      apiFetch<{ items: CustomerOption[] }>(
        `/api/billing/customers?limit=20&q=${encodeURIComponent(customerSearch.trim())}`
      ),
    enabled: Boolean(linkOnu),
  });

  const activeOlt = useMemo(() => {
    if (selectedOltId !== 'all') return olts.find((o) => String(o.id) === selectedOltId) || null;
    return olts[0] || null;
  }, [olts, selectedOltId]);

  const syncMut = useMutation({
    mutationFn: (id: number) =>
      apiFetch<{ ok: boolean; totalOnus: number; onlineOnus: number; offlineOnus: number; message: string }>(
        `/api/billing/olts/${id}/sync`,
        { method: 'POST' }
      ),
    onSuccess: (res) => {
      setNotice({ tone: res.ok ? 'ok' : 'err', text: res.message });
      void qc.invalidateQueries({ queryKey: ['billing-olts'] });
      void qc.invalidateQueries({ queryKey: ['billing-olt-onus'] });
    },
    onError: (err) => setNotice({ tone: 'err', text: err instanceof Error ? err.message : 'Gagal sinkronisasi OLT' }),
  });

  const testMut = useMutation({
    mutationFn: (id: number) =>
      apiFetch<OltTestResult>(`/api/billing/olts/${id}/test`, {
        method: 'POST',
        body: JSON.stringify(form),
      }),
    onSuccess: (res) => {
      setTestResult(res);
      void qc.invalidateQueries({ queryKey: ['billing-olts'] });
    },
    onError: (err) =>
      setTestResult({
        ok: false,
        httpStatus: null,
        authUsed: '-',
        durationMs: 0,
        discoveredPonPorts: [],
        ponResults: [],
        totalOnus: 0,
        onlineOnus: 0,
        offlineOnus: 0,
        message: err instanceof Error ? err.message : 'Gagal menguji koneksi OLT',
      }),
  });

  const saveOltMut = useMutation({
    mutationFn: async () => {
      if (editingId) {
        return apiFetch<OltDevice>(`/api/billing/olts/${editingId}`, {
          method: 'PUT',
          body: JSON.stringify(form),
        });
      }
      return apiFetch<OltDevice>('/api/billing/olts', {
        method: 'POST',
        body: JSON.stringify(form),
      });
    },
    onSuccess: (saved) => {
      setNotice({ tone: 'ok', text: `Perangkat OLT "${saved.name}" berhasil disimpan.` });
      setEditingId(saved.id);
      setForm((prev) => ({ ...prev, password: '' }));
      void qc.invalidateQueries({ queryKey: ['billing-olts'] });
      void qc.invalidateQueries({ queryKey: ['billing-olt-onus'] });
    },
    onError: (err) => setNotice({ tone: 'err', text: err instanceof Error ? err.message : 'Gagal menyimpan OLT' }),
  });

  const deleteOltMut = useMutation({
    mutationFn: (id: number) => apiFetch(`/api/billing/olts/${id}`, { method: 'DELETE' }),
    onSuccess: () => {
      setConfirmDeleteId(null);
      setEditingId(null);
      setForm(EMPTY_FORM);
      setTestResult(null);
      if (selectedOltId !== 'all') setSelectedOltId('all');
      setNotice({ tone: 'ok', text: 'Perangkat OLT berhasil dihapus.' });
      void qc.invalidateQueries({ queryKey: ['billing-olts'] });
      void qc.invalidateQueries({ queryKey: ['billing-olt-onus'] });
    },
    onError: (err) => setNotice({ tone: 'err', text: err instanceof Error ? err.message : 'Gagal menghapus OLT' }),
  });

  const linkCustomerMut = useMutation({
    mutationFn: ({ onuId, customerId }: { onuId: number; customerId: number | null }) =>
      apiFetch(`/api/billing/olts/onus/${onuId}/link-customer`, {
        method: 'POST',
        body: JSON.stringify({ customer_id: customerId }),
      }),
    onSuccess: () => {
      setLinkOnu(null);
      setCustomerSearch('');
      void qc.invalidateQueries({ queryKey: ['billing-olt-onus'] });
    },
  });

  const openManageNew = () => {
    setEditingId(null);
    setForm(EMPTY_FORM);
    setTestResult(null);
    setConfirmDeleteId(null);
    setManageOpen(true);
  };

  const openManageEdit = (olt: OltDevice) => {
    setEditingId(olt.id);
    setForm({
      name: olt.name || 'HISFOCUS EPON Utama',
      host: olt.host || 'http://10.5.50.254',
      auth_mode: olt.auth_mode || 'auto',
      username: olt.username || 'admin',
      password: '',
      pon_ports: olt.pon_ports || '0/1/1,0/1/2',
      onu_list_path: olt.onu_list_path || '/onuConfigOnuList.asp',
      pon_list_path: olt.pon_list_path || '/onuConfigPonList.asp',
      login_path: olt.login_path || '',
      enabled: olt.enabled ?? true,
      auto_sync_enabled: olt.auto_sync_enabled ?? true,
      sync_interval_minutes: olt.sync_interval_minutes || 5,
      timeout_ms: olt.timeout_ms || 12000,
      rx_low_threshold: olt.rx_low_threshold ?? -25,
      rx_too_low_threshold: olt.rx_too_low_threshold ?? -27,
      rx_too_strong_threshold: olt.rx_too_strong_threshold ?? -8,
    });
    setTestResult(null);
    setConfirmDeleteId(null);
    setManageOpen(true);
  };

  const summary = onuData?.summary ?? {
    total: 0,
    online: 0,
    offline: 0,
    good: 0,
    low: 0,
    too_low: 0,
    too_strong: 0,
  };
  const items = onuData?.items ?? [];

  return (
    <div className="space-y-5">
      {/* Header */}
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
        <div>
          <h1 className="text-xl font-bold flex items-center gap-2">
            <Radio className="h-5 w-5 text-sky-500" />
            OLT / PON Monitor
          </h1>
          <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
            Sinkronisasi langsung daftar ONU &amp; redaman optik dari web management OLT HISFOCUS EPON.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {olts.length > 0 && (
            <Select
              value={selectedOltId}
              onChange={(e) => {
                setSelectedOltId(e.target.value);
                setPonFilter('all');
              }}
              className="w-48"
            >
              <option value="all">Semua OLT ({olts.length})</option>
              {olts.map((o) => (
                <option key={o.id} value={String(o.id)}>
                  {o.name}
                </option>
              ))}
            </Select>
          )}
          <Button
            variant="secondary"
            size="sm"
            onClick={() => (activeOlt ? openManageEdit(activeOlt) : openManageNew())}
          >
            <Settings2 className="h-3.5 w-3.5" />
            {olts.length > 0 ? 'Kelola OLT' : 'Tambah OLT'}
          </Button>
          {activeOlt && (
            <Button
              size="sm"
              disabled={syncMut.isPending}
              onClick={() => syncMut.mutate(activeOlt.id)}
            >
              <RefreshCw className={`h-3.5 w-3.5 ${syncMut.isPending ? 'animate-spin' : ''}`} />
              {syncMut.isPending ? 'Menarik Data...' : 'Sinkronkan'}
            </Button>
          )}
        </div>
      </div>

      {/* Notice Banner */}
      {notice && (
        <div
          className={`flex items-center justify-between gap-3 rounded-lg border px-4 py-2.5 text-xs ${
            notice.tone === 'ok'
              ? 'border-emerald-500/40 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300'
              : 'border-red-500/40 bg-red-500/10 text-red-700 dark:text-red-300'
          }`}
        >
          <span>{notice.text}</span>
          <button type="button" onClick={() => setNotice(null)} className="opacity-70 hover:opacity-100">
            <X className="h-3.5 w-3.5" />
          </button>
        </div>
      )}

      {/* Last Sync Info Bar */}
      {activeOlt && (
        <Panel className="px-4 py-2.5 flex flex-wrap items-center justify-between gap-2 text-xs">
          <div className="flex flex-wrap items-center gap-x-4 gap-y-1">
            <span className="font-semibold">{activeOlt.name}</span>
            <span className="font-mono text-slate-500">{activeOlt.host}</span>
            <span
              className={`inline-flex items-center gap-1 font-medium ${
                activeOlt.last_sync_status === 'ok'
                  ? 'text-emerald-600 dark:text-emerald-400'
                  : activeOlt.last_sync_status === 'untested'
                    ? 'text-slate-500'
                    : 'text-red-600 dark:text-red-400'
              }`}
            >
              {activeOlt.last_sync_status === 'ok' ? (
                <CheckCircle2 className="h-3.5 w-3.5" />
              ) : activeOlt.last_sync_status === 'untested' ? (
                <AlertTriangle className="h-3.5 w-3.5" />
              ) : (
                <XCircle className="h-3.5 w-3.5" />
              )}
              {activeOlt.last_sync_message || 'Belum pernah disinkronkan'}
            </span>
          </div>
          <div className="text-[11px] text-slate-500 flex items-center gap-3">
            {activeOlt.last_sync_at && (
              <span>Update: {formatTanggalIndo(activeOlt.last_sync_at)} ({activeOlt.last_sync_duration_ms} ms)</span>
            )}
            <button
              type="button"
              onClick={() => void refetchOnus()}
              className="text-sky-600 dark:text-sky-400 hover:underline cursor-pointer"
            >
              Muat ulang tabel
            </button>
          </div>
        </Panel>
      )}

      {/* KPI Cards */}
      <div className="grid grid-cols-2 sm:grid-cols-4 lg:grid-cols-7 gap-3">
        {[
          { label: 'Total ONU', value: summary.total, cls: '', onClick: () => { setStatusFilter('all'); setSignalFilter('all'); } },
          { label: 'Online', value: summary.online, cls: 'text-emerald-600 dark:text-emerald-400', onClick: () => { setStatusFilter('up'); setSignalFilter('all'); } },
          { label: 'Offline', value: summary.offline, cls: 'text-slate-500', onClick: () => { setStatusFilter('down'); setSignalFilter('all'); } },
          { label: 'Good', value: summary.good, cls: 'text-emerald-600 dark:text-emerald-400', onClick: () => setSignalFilter('good') },
          { label: 'Low', value: summary.low, cls: 'text-pink-500', onClick: () => setSignalFilter('low') },
          { label: 'Too Low', value: summary.too_low, cls: 'text-red-500', onClick: () => setSignalFilter('too_low') },
          { label: 'Too Strong', value: summary.too_strong, cls: 'text-amber-500', onClick: () => setSignalFilter('too_strong') },
        ].map((card) => (
          <button
            key={card.label}
            type="button"
            onClick={card.onClick}
            className="text-left rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0F172A] px-3.5 py-2.5 hover:border-sky-500/50 transition-colors cursor-pointer"
          >
            <div className="text-[11px] text-slate-500">{card.label}</div>
            <div className={`text-lg font-bold font-mono mt-0.5 ${card.cls}`}>{card.value}</div>
          </button>
        ))}
      </div>

      {/* Filter Bar */}
      {olts.length > 0 && (
        <Panel className="p-3 flex flex-wrap items-center gap-2.5 text-xs">
          <div className="relative flex-1 min-w-[200px]">
            <Search className="h-3.5 w-3.5 absolute left-2.5 top-1/2 -translate-y-1/2 text-slate-400" />
            <Input
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Cari ONU ID, nama, MAC, atau pelanggan..."
              className="pl-8"
            />
          </div>
          <Select value={ponFilter} onChange={(e) => setPonFilter(e.target.value)} className="w-36">
            <option value="all">Semua PON</option>
            {(onuData?.ponPorts || []).map((p) => (
              <option key={p} value={p}>
                PON {p}
              </option>
            ))}
          </Select>
          <Select value={statusFilter} onChange={(e) => setStatusFilter(e.target.value)} className="w-32">
            <option value="all">Semua Status</option>
            <option value="up">Online (Up)</option>
            <option value="down">Offline</option>
          </Select>
          <Select value={signalFilter} onChange={(e) => setSignalFilter(e.target.value)} className="w-36">
            <option value="all">Semua Sinyal</option>
            <option value="good">Good</option>
            <option value="low">Low</option>
            <option value="too_low">Too Low</option>
            <option value="too_strong">Too Strong</option>
            <option value="offline">Offline</option>
          </Select>
        </Panel>
      )}

      {/* Empty State or ONU Table */}
      {!loadingOlts && olts.length === 0 ? (
        <Panel className="p-10">
          <EmptyState
            icon={<Radio className="h-6 w-6" />}
            title="Belum Ada OLT yang Ditambahkan"
            description="Tambahkan OLT HISFOCUS EPON (misalnya http://10.5.50.254) untuk menarik daftar ONU, status Online/Offline, jarak, suhu, dan RxPower secara otomatis."
            action={
              <Button size="sm" onClick={openManageNew}>
                <Plus className="h-3.5 w-3.5" />
                Tambah OLT Pertama
              </Button>
            }
          />
        </Panel>
      ) : (
        <Panel className="overflow-hidden">
          <div className="px-4 py-3 border-b border-slate-200 dark:border-slate-800 flex flex-wrap items-center justify-between gap-2 text-xs">
            <span className="font-semibold text-sm">
              Daftar ONU ({items.length})
            </span>
            <div className="flex flex-wrap items-center gap-2 text-[10px]">
              <span className="inline-flex items-center gap-1"><span className="h-2.5 w-2.5 rounded-sm bg-emerald-600" /> Good</span>
              <span className="inline-flex items-center gap-1"><span className="h-2.5 w-2.5 rounded-sm bg-pink-500" /> Low</span>
              <span className="inline-flex items-center gap-1"><span className="h-2.5 w-2.5 rounded-sm bg-red-600" /> Too Low</span>
              <span className="inline-flex items-center gap-1"><span className="h-2.5 w-2.5 rounded-sm bg-amber-500" /> Too Strong</span>
            </div>
          </div>

          <div className="overflow-x-auto">
            <table className="w-full text-xs">
              <thead>
                <tr className="border-b border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-900/50 text-slate-500">
                  <th className="px-3 py-2.5 text-left">ONU ID</th>
                  <th className="px-3 py-2.5 text-left">Nama / Pelanggan</th>
                  <th className="px-3 py-2.5 text-left">MAC Address</th>
                  <th className="px-3 py-2.5 text-center">Status</th>
                  <th className="px-3 py-2.5 text-right">Jarak (m)</th>
                  <th className="px-3 py-2.5 text-right">Suhu (°C)</th>
                  <th className="px-3 py-2.5 text-right">Tx (dBm)</th>
                  <th className="px-3 py-2.5 text-center">Rx (dBm)</th>
                  <th className="px-3 py-2.5 text-right">Aksi</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-slate-800/70">
                {items.map((onu) => (
                  <tr key={onu.id} className="hover:bg-slate-50/80 dark:hover:bg-slate-800/40">
                    <td className="px-3 py-2 font-mono font-semibold whitespace-nowrap">
                      {onu.onu_id}
                    </td>
                    <td className="px-3 py-2">
                      <div className="font-medium">{onu.name || '-'}</div>
                      {onu.customer_name && (
                        <div className="text-[10px] text-sky-600 dark:text-sky-400">
                          {onu.customer_name} {onu.customer_code ? `(${onu.customer_code})` : ''}
                        </div>
                      )}
                    </td>
                    <td className="px-3 py-2 font-mono text-[11px] whitespace-nowrap">{onu.mac_address || '-'}</td>
                    <td className="px-3 py-2 text-center">
                      <span
                        className={`inline-block px-2 py-0.5 rounded text-[10px] font-semibold ${
                          onu.status === 'up'
                            ? 'bg-emerald-500/15 text-emerald-700 dark:text-emerald-300'
                            : 'bg-red-500/15 text-red-700 dark:text-red-300'
                        }`}
                      >
                        {onu.status === 'up' ? 'Up' : onu.status_raw || 'Offline'}
                      </span>
                    </td>
                    <td className="px-3 py-2 text-right font-mono tabular-nums">
                      {onu.distance_m !== null ? onu.distance_m : '-'}
                    </td>
                    <td className="px-3 py-2 text-right font-mono tabular-nums">
                      {onu.temperature_c !== null ? onu.temperature_c.toFixed(1) : '-'}
                    </td>
                    <td className="px-3 py-2 text-right font-mono tabular-nums">
                      {onu.tx_power_dbm !== null ? onu.tx_power_dbm.toFixed(2) : '-'}
                    </td>
                    <td className="px-3 py-2 text-center">
                      <span
                        className={`inline-block min-w-[64px] px-2 py-0.5 rounded font-mono font-bold text-[11px] tabular-nums ${rxBadgeClass(onu.signal_quality)}`}
                        title={rxQualityLabel(onu.signal_quality)}
                      >
                        {onu.rx_power_dbm !== null ? onu.rx_power_dbm.toFixed(2) : rxQualityLabel(onu.signal_quality)}
                      </span>
                    </td>
                    <td className="px-3 py-2 text-right">
                      <button
                        type="button"
                        onClick={() => {
                          setLinkOnu(onu);
                          setCustomerSearch(onu.name || '');
                        }}
                        className="inline-flex items-center gap-1 px-2 py-1 rounded border border-slate-200 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-800 text-[10px] cursor-pointer"
                        title="Kaitkan ke pelanggan"
                      >
                        <Link2 className="h-3 w-3" />
                        {onu.customer_id ? 'Ubah' : 'Kaitkan'}
                      </button>
                    </td>
                  </tr>
                ))}
                {!loadingOnus && items.length === 0 && (
                  <tr>
                    <td colSpan={9} className="py-10 text-center text-slate-500">
                      Belum ada data ONU yang sesuai filter. Klik <strong>Sinkronkan</strong> untuk menarik data terbaru dari OLT.
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>
        </Panel>
      )}

      {/* Modal Kelola OLT */}
      {manageOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4">
          <div className="w-full max-w-2xl max-h-[90vh] overflow-y-auto rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-[#0F172A] shadow-2xl">
            <div className="sticky top-0 flex items-center justify-between px-5 py-3.5 border-b border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0F172A]">
              <h2 className="font-semibold text-sm">
                {editingId ? 'Pengaturan OLT HISFOCUS EPON' : 'Tambah OLT HISFOCUS EPON'}
              </h2>
              <button type="button" onClick={() => setManageOpen(false)} className="text-slate-400 hover:text-slate-600 cursor-pointer">
                <X className="h-4 w-4" />
              </button>
            </div>

            <div className="p-5 space-y-4 text-xs">
              {olts.length > 0 && (
                <div className="flex flex-wrap items-center gap-1.5">
                  {olts.map((o) => (
                    <button
                      key={o.id}
                      type="button"
                      onClick={() => openManageEdit(o)}
                      className={`px-2.5 py-1 rounded-lg border text-[11px] font-medium cursor-pointer ${
                        editingId === o.id
                          ? 'bg-sky-600 text-white border-sky-600'
                          : 'border-slate-200 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-800'
                      }`}
                    >
                      {o.name}
                    </button>
                  ))}
                  <button
                    type="button"
                    onClick={openManageNew}
                    className="px-2.5 py-1 rounded-lg border border-dashed border-sky-500/60 text-sky-600 dark:text-sky-400 text-[11px] inline-flex items-center gap-1 cursor-pointer"
                  >
                    <Plus className="h-3 w-3" /> Baru
                  </button>
                </div>
              )}

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block font-medium mb-1">Nama OLT</label>
                  <Input
                    value={form.name}
                    onChange={(e) => setForm({ ...form, name: e.target.value })}
                    placeholder="HISFOCUS EPON Utama"
                  />
                </div>
                <div>
                  <label className="block font-medium mb-1">Alamat Web OLT</label>
                  <Input
                    value={form.host}
                    onChange={(e) => setForm({ ...form, host: e.target.value })}
                    placeholder="http://10.5.50.254"
                  />
                </div>
                <div>
                  <label className="block font-medium mb-1">Mode Login Web OLT</label>
                  <Select
                    value={form.auth_mode}
                    onChange={(e) => setForm({ ...form, auth_mode: e.target.value as OltDevice['auth_mode'] })}
                  >
                    <option value="auto">Otomatis (Basic lalu Form)</option>
                    <option value="basic">HTTP Basic Auth</option>
                    <option value="form">Form Login Cookie</option>
                    <option value="none">Tanpa Login</option>
                  </Select>
                </div>
                <div>
                  <label className="block font-medium mb-1">Port PON (pisahkan koma)</label>
                  <Input
                    value={form.pon_ports}
                    onChange={(e) => setForm({ ...form, pon_ports: e.target.value })}
                    placeholder="0/1/1,0/1/2"
                  />
                </div>
                <div>
                  <label className="block font-medium mb-1">Username OLT</label>
                  <Input
                    value={form.username}
                    onChange={(e) => setForm({ ...form, username: e.target.value })}
                    placeholder="admin"
                  />
                </div>
                <div>
                  <label className="block font-medium mb-1">
                    Password OLT {editingId ? '(kosongkan jika tidak diganti)' : ''}
                  </label>
                  <Input
                    type="password"
                    value={form.password}
                    onChange={(e) => setForm({ ...form, password: e.target.value })}
                    placeholder={editingId ? '••••••••' : 'Masukkan password OLT'}
                  />
                </div>
                <div>
                  <label className="block font-medium mb-1">Path Daftar ONU</label>
                  <Input
                    value={form.onu_list_path}
                    onChange={(e) => setForm({ ...form, onu_list_path: e.target.value })}
                    placeholder="/onuConfigOnuList.asp"
                  />
                </div>
                <div>
                  <label className="block font-medium mb-1">Path Daftar PON</label>
                  <Input
                    value={form.pon_list_path}
                    onChange={(e) => setForm({ ...form, pon_list_path: e.target.value })}
                    placeholder="/onuConfigPonList.asp"
                  />
                </div>
                <div>
                  <label className="block font-medium mb-1">Path Login Form (Opsional)</label>
                  <Input
                    value={form.login_path}
                    onChange={(e) => setForm({ ...form, login_path: e.target.value })}
                    placeholder="/goform/auth"
                  />
                </div>
                <div>
                  <label className="block font-medium mb-1">Interval Auto-Sync (Menit)</label>
                  <Input
                    type="number"
                    min={1}
                    max={120}
                    value={form.sync_interval_minutes}
                    onChange={(e) => setForm({ ...form, sync_interval_minutes: Number(e.target.value || 5) })}
                  />
                </div>
              </div>

              <div className="grid grid-cols-3 gap-3 pt-1">
                <div>
                  <label className="block font-medium mb-1">Batas Too Strong (&gt; dBm)</label>
                  <Input
                    type="number"
                    step="0.5"
                    value={form.rx_too_strong_threshold}
                    onChange={(e) => setForm({ ...form, rx_too_strong_threshold: Number(e.target.value) })}
                  />
                </div>
                <div>
                  <label className="block font-medium mb-1">Batas Low (≤ dBm)</label>
                  <Input
                    type="number"
                    step="0.5"
                    value={form.rx_low_threshold}
                    onChange={(e) => setForm({ ...form, rx_low_threshold: Number(e.target.value) })}
                  />
                </div>
                <div>
                  <label className="block font-medium mb-1">Batas Too Low (≤ dBm)</label>
                  <Input
                    type="number"
                    step="0.5"
                    value={form.rx_too_low_threshold}
                    onChange={(e) => setForm({ ...form, rx_too_low_threshold: Number(e.target.value) })}
                  />
                </div>
              </div>

              <label className="inline-flex items-center gap-2 cursor-pointer">
                <input
                  type="checkbox"
                  checked={form.auto_sync_enabled}
                  onChange={(e) => setForm({ ...form, auto_sync_enabled: e.target.checked })}
                />
                <span>Aktifkan sinkronisasi otomatis di latar belakang</span>
              </label>

              {/* Test Result Panel */}
              {testResult && (
                <div
                  className={`rounded-lg border p-3 space-y-1.5 text-[11px] ${
                    testResult.ok
                      ? 'border-emerald-500/40 bg-emerald-500/10 text-emerald-800 dark:text-emerald-200'
                      : 'border-red-500/40 bg-red-500/10 text-red-800 dark:text-red-200'
                  }`}
                >
                  <div className="font-semibold">
                    {testResult.message} (Auth: {testResult.authUsed}, {testResult.durationMs} ms)
                  </div>
                  {testResult.ponResults.map((p) => (
                    <div key={p.ponPort} className="font-mono text-[10px]">
                      • PON {p.ponPort}: HTTP {p.httpStatus || '-'} — {p.ok ? `${p.onuCount} ONU (${p.onlineCount} up / ${p.offlineCount} down)` : p.error}
                      {p.snippet && !p.ok && (
                        <div className="mt-1 opacity-80 whitespace-pre-wrap">Cuplikan: {p.snippet}</div>
                      )}
                    </div>
                  ))}
                </div>
              )}

              <div className="flex flex-wrap items-center justify-between gap-2 pt-3 border-t border-slate-200 dark:border-slate-800">
                <div>
                  {editingId && (
                    confirmDeleteId === editingId ? (
                      <div className="flex items-center gap-2">
                        <Button
                          variant="danger"
                          size="sm"
                          disabled={deleteOltMut.isPending}
                          onClick={() => deleteOltMut.mutate(editingId)}
                        >
                          Ya, Hapus
                        </Button>
                        <Button variant="secondary" size="sm" onClick={() => setConfirmDeleteId(null)}>
                          Batal
                        </Button>
                      </div>
                    ) : (
                      <Button variant="danger" size="sm" onClick={() => setConfirmDeleteId(editingId)}>
                        <Trash2 className="h-3.5 w-3.5" /> Hapus OLT
                      </Button>
                    )
                  )}
                </div>

                <div className="flex flex-wrap items-center gap-2">
                  {editingId && (
                    <>
                      <Button
                        variant="secondary"
                        size="sm"
                        disabled={testMut.isPending}
                        onClick={() => testMut.mutate(editingId)}
                      >
                        <RefreshCw className={`h-3.5 w-3.5 ${testMut.isPending ? 'animate-spin' : ''}`} />
                        {testMut.isPending ? 'Menguji...' : 'Test Koneksi'}
                      </Button>
                      <Button
                        variant="secondary"
                        size="sm"
                        disabled={syncMut.isPending}
                        onClick={() => syncMut.mutate(editingId)}
                      >
                        Sinkronkan Sekarang
                      </Button>
                    </>
                  )}
                  <Button
                    size="sm"
                    disabled={saveOltMut.isPending}
                    onClick={() => saveOltMut.mutate()}
                  >
                    <Save className="h-3.5 w-3.5" />
                    {saveOltMut.isPending ? 'Menyimpan...' : 'Simpan OLT'}
                  </Button>
                </div>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Modal Kaitkan Pelanggan */}
      {linkOnu && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4">
          <div className="w-full max-w-md rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-[#0F172A] shadow-2xl">
            <div className="flex items-center justify-between px-4 py-3 border-b border-slate-200 dark:border-slate-800">
              <h3 className="font-semibold text-sm">Kaitkan ONU {linkOnu.onu_id}</h3>
              <button type="button" onClick={() => setLinkOnu(null)} className="text-slate-400 hover:text-slate-600 cursor-pointer">
                <X className="h-4 w-4" />
              </button>
            </div>
            <div className="p-4 space-y-3 text-xs">
              <div className="text-slate-500">
                Nama di OLT: <strong>{linkOnu.name || '-'}</strong> · MAC: <span className="font-mono">{linkOnu.mac_address || '-'}</span>
              </div>
              <Input
                value={customerSearch}
                onChange={(e) => setCustomerSearch(e.target.value)}
                placeholder="Cari nama, kode, atau PPPoE pelanggan..."
              />
              <div className="max-h-56 overflow-y-auto divide-y divide-slate-100 dark:divide-slate-800 rounded-lg border border-slate-200 dark:border-slate-800">
                {(custSearchData?.items || []).map((c) => (
                  <button
                    key={c.id}
                    type="button"
                    onClick={() => linkCustomerMut.mutate({ onuId: linkOnu.id, customerId: c.id })}
                    className="w-full text-left px-3 py-2 hover:bg-sky-500/10 flex items-center justify-between cursor-pointer"
                  >
                    <div>
                      <div className="font-medium">{c.full_name}</div>
                      <div className="text-[10px] text-slate-500 font-mono">
                        {c.customer_code} {c.pppoe_username ? `· ${c.pppoe_username}` : ''}
                      </div>
                    </div>
                    <span className="text-[10px] text-sky-600 dark:text-sky-400">Pilih</span>
                  </button>
                ))}
                {(custSearchData?.items || []).length === 0 && (
                  <div className="py-6 text-center text-slate-500">Tidak ada pelanggan ditemukan.</div>
                )}
              </div>
              {linkOnu.customer_id && (
                <div className="pt-1 flex justify-end">
                  <Button
                    variant="secondary"
                    size="sm"
                    onClick={() => linkCustomerMut.mutate({ onuId: linkOnu.id, customerId: null })}
                  >
                    <Unlink className="h-3.5 w-3.5" /> Lepas Kaitan
                  </Button>
                </div>
              )}
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
