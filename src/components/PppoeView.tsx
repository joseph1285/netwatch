import React, { useMemo, useState } from 'react';
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { RefreshCw, ArrowUpRight, Router, Users, Wifi, WifiOff } from 'lucide-react';
import { apiFetch } from '../lib/api';
import { useAppStore } from '../store/authStore';
import { formatDateTime } from '../lib/utils';
import {
  Button,
  DataTable,
  EmptyState,
  Panel,
  SearchField,
  Select,
  StatCard,
  StatusText,
  Tabs,
  useToast,
  type DataColumn,
} from './ui';

interface PppoeRouterRecord {
  id: number;
  device_name: string;
  management_ip: string;
  device_type: string;
  monitoring_protocol: string;
  cred_port?: number | null;
  status: string;
  pppoe_total: number;
  pppoe_active: number;
  pppoe_inactive: number;
  last_seen: string | null;
}

interface PppoeUserRecord {
  id: number;
  device_id: number;
  device_name: string;
  management_ip: string;
  username: string;
  service: string;
  profile: string;
  status: 'active' | 'inactive';
  disabled: number | boolean;
  ip_address: string;
  caller_id: string;
  uptime: string;
  last_logged_out: string;
  comment: string;
  updated_at: string;
}

interface PppoeResponse {
  summary: {
    totalMikrotikDevices: number;
    totalUsers: number;
    activeUsers: number;
    inactiveUsers: number;
  };
  routers: PppoeRouterRecord[];
  users: PppoeUserRecord[];
}

export function PppoeView() {
  const queryClient = useQueryClient();
  const setActiveNav = useAppStore((s) => s.setActiveNav);
  const openDeviceDetail = useAppStore((s) => s.openDeviceDetail);
  const { toast } = useToast();

  const [deviceId, setDeviceId] = useState<string>('all');
  const [statusFilter, setStatusFilter] = useState<'all' | 'active' | 'inactive'>('all');
  const [search, setSearch] = useState('');

  const { data, isLoading, refetch, isFetching } = useQuery({
    queryKey: ['pppoe', deviceId, statusFilter, search],
    queryFn: () => {
      const qs = new URLSearchParams();
      if (deviceId !== 'all') qs.set('deviceId', deviceId);
      if (statusFilter !== 'all') qs.set('status', statusFilter);
      if (search.trim()) qs.set('search', search.trim());
      return apiFetch<PppoeResponse>(`/api/pppoe?${qs.toString()}`);
    },
    refetchInterval: 15000,
  });

  const syncRouter = useMutation({
    mutationFn: (routerId: number) =>
      apiFetch(`/api/pppoe/${routerId}/sync`, { method: 'POST' }),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ['pppoe'] });
      void queryClient.invalidateQueries({ queryKey: ['overview'] });
      void queryClient.invalidateQueries({ queryKey: ['devices'] });
      toast('Data sesi & secret PPPoE berhasil disinkronkan.', 'success');
    },
    onError: (err: unknown) => {
      toast(err instanceof Error ? err.message : 'Gagal sinkronisasi PPPoE', 'error');
    },
  });

  const summary = data?.summary;
  const routers = data?.routers || [];
  const users = data?.users || [];

  const activeRatePct =
    summary && summary.totalUsers > 0
      ? ((summary.activeUsers / summary.totalUsers) * 100).toFixed(1)
      : '0.0';

  const userColumns: DataColumn<PppoeUserRecord>[] = useMemo(
    () => [
      {
        key: 'username',
        header: 'Username',
        sortValue: (u) => u.username,
        render: (u) => <span className="font-mono font-semibold">{u.username}</span>,
      },
      {
        key: 'device_name',
        header: 'Router',
        sortValue: (u) => u.device_name,
        render: (u) => <span>{u.device_name}</span>,
      },
      {
        key: 'status',
        header: 'Status',
        sortValue: (u) => u.status,
        render: (u) => (
          <div className="flex items-center gap-2">
            <StatusText status={u.status === 'active' ? 'UP' : 'DOWN'} />
            {Boolean(u.disabled) && (
              <span className="text-[11px] text-[#D97706]">· Disabled</span>
            )}
          </div>
        ),
      },
      {
        key: 'profile',
        header: 'Profile',
        sortValue: (u) => u.profile,
        render: (u) => <span className="font-mono text-[#766B83]">{u.profile || 'default'}</span>,
      },
      {
        key: 'ip_address',
        header: 'IP Address',
        sortValue: (u) => u.ip_address,
        render: (u) => <span className="font-mono tabular-nums">{u.ip_address || '-'}</span>,
      },
      {
        key: 'caller_id',
        header: 'Caller-ID (MAC)',
        sortValue: (u) => u.caller_id,
        render: (u) => <span className="font-mono text-[#766B83]">{u.caller_id || '-'}</span>,
      },
      {
        key: 'uptime',
        header: 'Uptime',
        sortValue: (u) => u.uptime,
        render: (u) => <span className="font-mono tabular-nums">{u.uptime || '-'}</span>,
      },
      {
        key: 'comment',
        header: 'Last Logout / Catatan',
        render: (u) => (
          <span className="text-[#766B83] truncate max-w-[200px] block">
            {u.last_logged_out || u.comment || '-'}
          </span>
        ),
      },
    ],
    []
  );

  return (
    <div className="space-y-6">
      {/* Header */}
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="text-xl font-display font-bold text-[#241B32] dark:text-[#F4EFFA]">
            Monitor PPPoE MikroTik
          </h1>
          <p className="text-xs text-[#766B83] dark:text-[#9D8FB5] mt-0.5">
            Pantau seluruh secret PPPoE, sesi aktif, IP dinamis/statis, dan status koneksi router MikroTik
          </p>
        </div>

        <div className="flex items-center gap-2">
          <Button variant="secondary" size="sm" onClick={() => setActiveNav('devices')}>
            Konfigurasi Perangkat
          </Button>
          <Button variant="secondary" size="sm" onClick={() => refetch()} disabled={isFetching}>
            <RefreshCw className={`h-3.5 w-3.5 ${isFetching ? 'animate-spin' : ''}`} />
            Refresh
          </Button>
        </div>
      </div>

      {/* KPI Summary Cards */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
        <StatCard
          title="Total User PPPoE"
          value={summary?.totalUsers ?? 0}
          subtitle={`Di ${summary?.totalMikrotikDevices ?? 0} router MikroTik`}
          icon={<Users className="h-5 w-5" />}
          tone="purple"
        />
        <StatCard
          title="PPPoE Aktif (Online)"
          value={summary?.activeUsers ?? 0}
          subtitle={`${activeRatePct}% rasio sesi online`}
          icon={<Wifi className="h-5 w-5" />}
          tone="success"
        />
        <StatCard
          title="PPPoE Offline"
          value={summary?.inactiveUsers ?? 0}
          subtitle="Terputus atau disabled"
          icon={<WifiOff className="h-5 w-5" />}
          tone={(summary?.inactiveUsers ?? 0) > 0 ? 'danger' : 'neutral'}
        />
        <StatCard
          title="Router MikroTik"
          value={routers.length}
          subtitle="RouterOS API / SNMP"
          icon={<Router className="h-5 w-5" />}
          tone="pink"
        />
      </div>

      {/* Per-Router Breakdown */}
      <Panel className="overflow-hidden">
        <div className="px-5 py-4 border-b border-[#E9E2F0] dark:border-[#2B223D]">
          <h3 className="text-sm font-semibold">Ringkasan PPPoE per Router MikroTik</h3>
          <p className="text-xs text-[#766B83] dark:text-[#9D8FB5] mt-0.5">
            Sinkronisasi ini hanya mengambil status &amp; sesi teknis dari MikroTik tanpa membuat atau menimpa data pelanggan.
          </p>
        </div>

        {routers.length === 0 ? (
          <EmptyState
            title="Belum ada router MikroTik terdaftar"
            description="Tambahkan router MikroTik di halaman Monitoring Perangkat untuk memantau pengguna PPPoE."
            action={<Button size="sm" onClick={() => setActiveNav('devices')}>Tambah MikroTik</Button>}
          />
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead>
                <tr className="border-b border-[#E9E2F0] dark:border-[#2B223D] bg-[#F7F5FA] dark:bg-[#140F20] text-[#766B83]">
                  <th className="py-3 px-4 font-semibold">Router</th>
                  <th className="py-3 px-3 font-semibold">Status</th>
                  <th className="py-3 px-3 font-semibold">Protokol</th>
                  <th className="py-3 px-3 font-semibold text-right">Total</th>
                  <th className="py-3 px-3 font-semibold text-right">Aktif</th>
                  <th className="py-3 px-3 font-semibold text-right">Offline</th>
                  <th className="py-3 px-3 font-semibold">Terpantau</th>
                  <th className="py-3 px-4 font-semibold text-right">Aksi</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#F0EBF5] dark:divide-[#241B38]">
                {routers.map((r) => (
                  <tr key={r.id} className="hover:bg-[#FAF7FD] dark:hover:bg-[#201733]">
                    <td className="py-3 px-4">
                      <button
                        type="button"
                        onClick={() => openDeviceDetail(r.id)}
                        className="inline-flex items-center gap-1 font-semibold text-[#9333EA] dark:text-[#C084FC] hover:underline cursor-pointer"
                      >
                        <span>{r.device_name}</span>
                        <ArrowUpRight className="h-3.5 w-3.5" />
                      </button>
                      <div className="font-mono text-[11px] text-[#766B83]">{r.management_ip}</div>
                    </td>
                    <td className="py-3 px-3">
                      <StatusText status={r.status} />
                    </td>
                    <td className="py-3 px-3 font-mono text-[#766B83]">
                      {r.monitoring_protocol}
                      {r.cred_port && r.cred_port > 0 ? `:${r.cred_port}` : ''}
                    </td>
                    <td className="py-3 px-3 text-right font-mono tabular-nums font-semibold">
                      {r.pppoe_total ?? 0}
                    </td>
                    <td className="py-3 px-3 text-right font-mono tabular-nums font-semibold text-[#16A34A]">
                      {r.pppoe_active ?? 0}
                    </td>
                    <td className="py-3 px-3 text-right font-mono tabular-nums font-semibold text-[#DC2626]">
                      {r.pppoe_inactive ?? 0}
                    </td>
                    <td className="py-3 px-3 font-mono text-[#766B83]">
                      {formatDateTime(r.last_seen)}
                    </td>
                    <td className="py-3 px-4 text-right">
                      <Button
                        variant="secondary"
                        size="sm"
                        onClick={() => syncRouter.mutate(r.id)}
                        disabled={syncRouter.isPending}
                      >
                        <RefreshCw className={`h-3 w-3 ${syncRouter.isPending ? 'animate-spin' : ''}`} />
                        Sync PPPoE
                      </Button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Panel>

      {/* Filter Toolbar + Paginated PPPoE Directory */}
      <Panel className="p-3.5 flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-2">
          <Tabs
            value={statusFilter}
            onChange={setStatusFilter}
            items={[
              { id: 'all', label: 'Semua' },
              { id: 'active', label: 'PPPoE Aktif' },
              { id: 'inactive', label: 'PPPoE Offline' },
            ]}
          />
          <div className="w-56">
            <Select value={deviceId} onChange={(e) => setDeviceId(e.target.value)} className="text-xs">
              <option value="all">Semua Router MikroTik</option>
              {routers.map((r) => (
                <option key={r.id} value={String(r.id)}>
                  {r.device_name} ({r.management_ip})
                </option>
              ))}
            </Select>
          </div>
        </div>

        <SearchField
          value={search}
          onChange={setSearch}
          placeholder="Cari username, IP, MAC, profile..."
          className="w-full sm:w-64"
        />
      </Panel>

      <DataTable
        columns={userColumns}
        data={users}
        rowKey={(u) => u.id}
        loading={isLoading}
        pageSize={25}
        emptyTitle="Belum ada pengguna PPPoE yang cocok"
        emptyDescription="Sinkronkan router MikroTik dengan protokol RouterOS API untuk menampilkan daftar PPPoE."
      />
    </div>
  );
}
