import React, { useState } from 'react';
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { RefreshCw, Search, ArrowUpRight } from 'lucide-react';
import { apiFetch } from '../lib/api';
import { useAppStore } from '../store/authStore';
import { formatDateTime } from '../lib/utils';
import { Button, Input, Panel, Select, StatusText, EmptyState } from './ui';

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
    },
  });

  const summary = data?.summary;
  const routers = data?.routers || [];
  const users = data?.users || [];

  const activeRatePct =
    summary && summary.totalUsers > 0
      ? ((summary.activeUsers / summary.totalUsers) * 100).toFixed(1)
      : '0.0';

  return (
    <div className="space-y-6">
      {/* Header */}
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h2 className="text-xl font-semibold text-slate-900 dark:text-slate-100">
            MikroTik PPPoE User Monitoring
          </h2>
          <p className="text-xs text-slate-500 dark:text-slate-400">
            Total configured PPPoE secrets, active PPPoE sessions, and inactive subscribers across MikroTik routers
          </p>
        </div>

        <div className="flex items-center gap-2">
          <Button variant="secondary" size="sm" onClick={() => setActiveNav('devices')}>
            Configure MikroTik Devices
          </Button>
          <Button variant="secondary" size="sm" onClick={() => refetch()} disabled={isFetching}>
            <RefreshCw className={`h-3.5 w-3.5 ${isFetching ? 'animate-spin' : ''}`} />
            Refresh
          </Button>
        </div>
      </div>

      {/* KPI Summary Cards */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
        <Panel className="p-4">
          <div className="text-xs font-medium text-slate-500 dark:text-slate-400">
            Total User PPPoE
          </div>
          <div className="mt-1 font-mono tabular-nums text-2xl font-semibold text-slate-900 dark:text-slate-100">
            {summary?.totalUsers ?? 0}
          </div>
          <div className="mt-1 text-xs text-slate-500 dark:text-slate-400">
            Across {summary?.totalMikrotikDevices ?? 0} MikroTik device(s)
          </div>
        </Panel>

        <Panel className="p-4">
          <div className="text-xs font-medium text-slate-500 dark:text-slate-400">
            PPPoE Aktif (Online)
          </div>
          <div className="mt-1 font-mono tabular-nums text-2xl font-semibold text-emerald-600 dark:text-emerald-400">
            {summary?.activeUsers ?? 0}
          </div>
          <div className="mt-1 font-mono tabular-nums text-xs text-slate-500 dark:text-slate-400">
            {activeRatePct}% active session rate
          </div>
        </Panel>

        <Panel className="p-4">
          <div className="text-xs font-medium text-slate-500 dark:text-slate-400">
            PPPoE Tidak Aktif (Offline)
          </div>
          <div className="mt-1 font-mono tabular-nums text-2xl font-semibold text-red-600 dark:text-red-400">
            {summary?.inactiveUsers ?? 0}
          </div>
          <div className="mt-1 text-xs text-slate-500 dark:text-slate-400">
            Disconnected or disabled secrets
          </div>
        </Panel>

        <Panel className="p-4">
          <div className="text-xs font-medium text-slate-500 dark:text-slate-400">
            MikroTik Routers
          </div>
          <div className="mt-1 font-mono tabular-nums text-2xl font-semibold text-slate-900 dark:text-slate-100">
            {routers.length}
          </div>
          <div className="mt-1 text-xs text-slate-500 dark:text-slate-400">
            RouterOS API / SNMP monitored
          </div>
        </Panel>
      </div>

      {/* Per-Router PPPoE Breakdown */}
      <Panel className="overflow-hidden">
        <div className="p-4 border-b border-slate-200 dark:border-slate-800 flex flex-wrap items-center justify-between gap-3">
          <div>
            <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
              PPPoE Summary per MikroTik Router
            </h3>
            <p className="text-xs text-slate-500 dark:text-slate-400">
              Use RouterOS API or API-SSL protocol on MikroTik devices to collect complete active and inactive PPPoE secrets
            </p>
          </div>
        </div>

        {routers.length === 0 ? (
          <EmptyState
            title="No MikroTik routers registered"
            description="Add a MikroTik Router with RouterOS API or API-SSL credentials in Devices to monitor PPPoE users."
            action={<Button onClick={() => setActiveNav('devices')}>Add MikroTik Device</Button>}
          />
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead>
                <tr className="border-b border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-[#0F172A] text-slate-500 dark:text-slate-400">
                  <th className="py-2.5 px-4 font-medium">Router</th>
                  <th className="py-2.5 px-3 font-medium">Status</th>
                  <th className="py-2.5 px-3 font-medium">Protocol</th>
                  <th className="py-2.5 px-3 font-medium text-right">Total PPPoE</th>
                  <th className="py-2.5 px-3 font-medium text-right">PPPoE Aktif</th>
                  <th className="py-2.5 px-3 font-medium text-right">PPPoE Tidak Aktif</th>
                  <th className="py-2.5 px-3 font-medium">Last Seen</th>
                  <th className="py-2.5 px-4 font-medium text-right">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-slate-800/70">
                {routers.map((r) => (
                  <tr
                    key={r.id}
                    className="hover:bg-slate-50 dark:hover:bg-slate-800/40 transition-colors"
                  >
                    <td className="py-2.5 px-4">
                      <button
                        type="button"
                        onClick={() => openDeviceDetail(r.id)}
                        className="inline-flex items-center gap-1 font-medium text-slate-900 dark:text-slate-100 hover:text-blue-600 dark:hover:text-blue-400 cursor-pointer"
                      >
                        <span>{r.device_name}</span>
                        <ArrowUpRight className="h-3 w-3 text-slate-400" />
                      </button>
                      <div className="font-mono text-[11px] text-slate-500">{r.management_ip}</div>
                    </td>
                    <td className="py-2.5 px-3">
                      <StatusText status={r.status} />
                    </td>
                    <td className="py-2.5 px-3 font-mono text-slate-600 dark:text-slate-300">
                      {r.monitoring_protocol}
                      {r.cred_port && r.cred_port > 0 ? `:${r.cred_port}` : ''}
                    </td>
                    <td className="py-2.5 px-3 text-right font-mono tabular-nums font-semibold">
                      {r.pppoe_total ?? 0}
                    </td>
                    <td className="py-2.5 px-3 text-right font-mono tabular-nums font-semibold text-emerald-600 dark:text-emerald-400">
                      {r.pppoe_active ?? 0}
                    </td>
                    <td className="py-2.5 px-3 text-right font-mono tabular-nums font-semibold text-red-600 dark:text-red-400">
                      {r.pppoe_inactive ?? 0}
                    </td>
                    <td className="py-2.5 px-3 font-mono text-slate-500">
                      {formatDateTime(r.last_seen)}
                    </td>
                    <td className="py-2.5 px-4 text-right">
                      <Button
                        variant="secondary"
                        size="sm"
                        onClick={() => syncRouter.mutate(r.id)}
                        disabled={syncRouter.isPending}
                      >
                        <RefreshCw
                          className={`h-3 w-3 ${syncRouter.isPending ? 'animate-spin' : ''}`}
                        />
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

      {/* PPPoE Users Directory & Session Table */}
      <Panel className="overflow-hidden">
        <div className="p-4 border-b border-slate-200 dark:border-slate-800 flex flex-wrap items-center justify-between gap-3">
          <div className="flex flex-wrap items-center gap-2">
            <div className="flex items-center gap-1 rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-100 dark:bg-[#0F172A] p-1">
              {[
                { key: 'all', label: 'Semua' },
                { key: 'active', label: 'PPPoE Aktif' },
                { key: 'inactive', label: 'PPPoE Tidak Aktif' },
              ].map((tab) => (
                <button
                  key={tab.key}
                  onClick={() => setStatusFilter(tab.key as 'all' | 'active' | 'inactive')}
                  className={`px-3 py-1 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                    statusFilter === tab.key
                      ? 'bg-white dark:bg-[#1E293B] text-slate-900 dark:text-slate-100'
                      : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200'
                  }`}
                >
                  {tab.label}
                </button>
              ))}
            </div>

            <div className="w-52">
              <Select
                value={deviceId}
                onChange={(e) => setDeviceId(e.target.value)}
                className="py-1.5 text-xs"
              >
                <option value="all">All MikroTik Routers</option>
                {routers.map((r) => (
                  <option key={r.id} value={String(r.id)}>
                    {r.device_name} ({r.management_ip})
                  </option>
                ))}
              </Select>
            </div>
          </div>

          <div className="relative w-64">
            <Search className="h-3.5 w-3.5 text-slate-400 absolute left-2.5 top-1/2 -translate-y-1/2" />
            <Input
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Search username, IP, MAC, profile..."
              className="pl-8 py-1.5 text-xs"
            />
          </div>
        </div>

        {isLoading ? (
          <div className="py-12 text-center text-xs text-slate-500">Loading PPPoE users...</div>
        ) : users.length === 0 ? (
          <EmptyState
            title="No PPPoE users matched"
            description="Once a MikroTik router is polled via RouterOS API or API-SSL, configured PPPoE secrets and active sessions appear here."
          />
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead>
                <tr className="border-b border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-[#0F172A] text-slate-500 dark:text-slate-400">
                  <th className="py-2.5 px-4 font-medium">Username</th>
                  <th className="py-2.5 px-3 font-medium">Router</th>
                  <th className="py-2.5 px-3 font-medium">Status</th>
                  <th className="py-2.5 px-3 font-medium">Profile</th>
                  <th className="py-2.5 px-3 font-medium">IP Address</th>
                  <th className="py-2.5 px-3 font-medium">Caller-ID (MAC)</th>
                  <th className="py-2.5 px-3 font-medium">Uptime</th>
                  <th className="py-2.5 px-4 font-medium">Last Logout / Note</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-slate-800/70">
                {users.map((u) => (
                  <tr
                    key={u.id}
                    className="hover:bg-slate-50 dark:hover:bg-slate-800/40 transition-colors"
                  >
                    <td className="py-2.5 px-4 font-mono font-medium text-slate-900 dark:text-slate-100">
                      {u.username}
                    </td>
                    <td className="py-2.5 px-3">
                      <span className="text-slate-700 dark:text-slate-300">{u.device_name}</span>
                    </td>
                    <td className="py-2.5 px-3">
                      <div className="flex items-center gap-2">
                        <StatusText status={u.status === 'active' ? 'UP' : 'DOWN'} />
                        {Boolean(u.disabled) && (
                          <span className="text-[11px] text-amber-600 dark:text-amber-400">
                            · Disabled
                          </span>
                        )}
                      </div>
                    </td>
                    <td className="py-2.5 px-3 font-mono text-slate-600 dark:text-slate-300">
                      {u.profile || 'default'}
                    </td>
                    <td className="py-2.5 px-3 font-mono tabular-nums text-slate-700 dark:text-slate-300">
                      {u.ip_address || '-'}
                    </td>
                    <td className="py-2.5 px-3 font-mono text-slate-500">
                      {u.caller_id || '-'}
                    </td>
                    <td className="py-2.5 px-3 font-mono tabular-nums text-slate-700 dark:text-slate-300">
                      {u.uptime || '-'}
                    </td>
                    <td className="py-2.5 px-4 text-slate-500 dark:text-slate-400 truncate max-w-[220px]">
                      {u.last_logged_out || u.comment || '-'}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Panel>
    </div>
  );
}
