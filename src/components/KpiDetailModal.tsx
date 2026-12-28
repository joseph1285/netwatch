import React, { useEffect, useMemo, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import {
  Activity,
  ExternalLink,
  Globe,
  RefreshCw,
  Search,
  Wifi,
  WifiOff,
  X,
} from 'lucide-react';
import { apiFetch } from '../lib/api';
import { useAppStore } from '../store/authStore';
import { OntRemoteModal } from './billing/OntRemoteModal';

export type KpiModalType =
  | 'pppoe-active'
  | 'pppoe-offline'
  | 'static-ip'
  | 'hotspot-active';

export interface StaticIpCustomerItem {
  id: number;
  customer_code: string;
  full_name: string;
  status: string;
  connection_status: string;
  ip_address: string;
  mac_address: string;
  last_online_at: string | null;
  router_name: string;
}

export interface HotspotSessionItem {
  mikrotikId?: string;
  username: string;
  address?: string;
  macAddress?: string;
  server?: string;
  profile?: string;
  uptime?: string;
  bytesIn?: number;
  bytesOut?: number;
  loginBy?: string;
}

interface PppoeUserRow {
  id: number;
  device_id: number;
  device_name: string;
  management_ip: string;
  username: string;
  service: string;
  profile: string;
  status: 'active' | 'inactive' | string;
  disabled: number | boolean;
  ip_address: string;
  caller_id: string;
  uptime: string;
  last_logged_out: string;
  comment: string;
}

interface PppoeApiResponse {
  summary: {
    totalMikrotikDevices: number;
    totalUsers: number;
    activeUsers: number;
    inactiveUsers: number;
  };
  routers: Array<{ id: number; device_name: string }>;
  users: PppoeUserRow[];
}

function formatCompactBytes(bytes?: number): string {
  const n = Number(bytes || 0);
  if (!Number.isFinite(n) || n <= 0) return '0 B';
  const units = ['B', 'KB', 'MB', 'GB', 'TB'];
  let val = n;
  let idx = 0;
  while (val >= 1024 && idx < units.length - 1) {
    val /= 1024;
    idx += 1;
  }
  return `${val.toFixed(val >= 10 || idx === 0 ? 0 : 1)} ${units[idx]}`;
}

export interface KpiDetailModalProps {
  type: KpiModalType | null;
  onClose: () => void;
  staticIpCustomers?: StaticIpCustomerItem[];
  hotspotSessions?: HotspotSessionItem[];
  hotspotRouterName?: string;
}

export const KpiDetailModal: React.FC<KpiDetailModalProps> = ({
  type,
  onClose,
  staticIpCustomers = [],
  hotspotSessions = [],
  hotspotRouterName = '',
}) => {
  const setActiveNav = useAppStore((s) => s.setActiveNav);
  const openDeviceDetail = useAppStore((s) => s.openDeviceDetail);
  const openCustomerDetail = useAppStore((s) => s.openCustomerDetail);

  const [pppoeFilter, setPppoeFilter] = useState<'all' | 'active' | 'inactive'>('active');
  const [pppoeRouterId, setPppoeRouterId] = useState<string>('all');
  const [staticFilter, setStaticFilter] = useState<'all' | 'online' | 'offline'>('online');
  const [hotspotFilter, setHotspotFilter] = useState<'all' | 'with-ip'>('all');
  const [search, setSearch] = useState('');
  const [remoteTarget, setRemoteTarget] = useState<{ open: boolean; ip: string; label: string }>({
    open: false,
    ip: '',
    label: '',
  });

  const isPppoe = type === 'pppoe-active' || type === 'pppoe-offline';

  useEffect(() => {
    if (!type) return;
    setSearch('');
    setPppoeRouterId('all');
    if (type === 'pppoe-active') setPppoeFilter('active');
    if (type === 'pppoe-offline') setPppoeFilter('inactive');
    if (type === 'static-ip') setStaticFilter('online');
    if (type === 'hotspot-active') setHotspotFilter('all');
  }, [type]);

  useEffect(() => {
    if (!type) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !remoteTarget.open) {
        onClose();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [type, remoteTarget.open, onClose]);

  const pppoeQuery = useQuery({
    queryKey: ['kpi-modal-pppoe'],
    enabled: Boolean(type && isPppoe),
    queryFn: () => apiFetch<PppoeApiResponse>('/api/pppoe'),
    refetchInterval: type && isPppoe ? 15000 : false,
  });

  const pppoeUsers = pppoeQuery.data?.users || [];
  const pppoeRouters = pppoeQuery.data?.routers || [];
  const pppoeCounts = useMemo(() => {
    const scoped =
      pppoeRouterId === 'all'
        ? pppoeUsers
        : pppoeUsers.filter((u) => String(u.device_id) === pppoeRouterId);
    const active = scoped.filter((u) => u.status === 'active').length;
    const inactive = scoped.filter((u) => u.status !== 'active').length;
    return { all: scoped.length, active, inactive };
  }, [pppoeUsers, pppoeRouterId]);

  const filteredPppoe = useMemo(() => {
    const q = search.trim().toLowerCase();
    return pppoeUsers.filter((u) => {
      if (pppoeRouterId !== 'all' && String(u.device_id) !== pppoeRouterId) return false;
      if (pppoeFilter === 'active' && u.status !== 'active') return false;
      if (pppoeFilter === 'inactive' && u.status === 'active') return false;
      if (!q) return true;
      return (
        String(u.username || '').toLowerCase().includes(q) ||
        String(u.ip_address || '').toLowerCase().includes(q) ||
        String(u.caller_id || '').toLowerCase().includes(q) ||
        String(u.profile || '').toLowerCase().includes(q) ||
        String(u.comment || '').toLowerCase().includes(q) ||
        String(u.device_name || '').toLowerCase().includes(q)
      );
    });
  }, [pppoeUsers, pppoeRouterId, pppoeFilter, search]);

  const staticCounts = useMemo(() => {
    const online = staticIpCustomers.filter((c) => c.connection_status === 'online').length;
    return {
      all: staticIpCustomers.length,
      online,
      offline: staticIpCustomers.length - online,
    };
  }, [staticIpCustomers]);

  const filteredStatic = useMemo(() => {
    const q = search.trim().toLowerCase();
    return staticIpCustomers.filter((c) => {
      if (staticFilter === 'online' && c.connection_status !== 'online') return false;
      if (staticFilter === 'offline' && c.connection_status === 'online') return false;
      if (!q) return true;
      return (
        String(c.full_name || '').toLowerCase().includes(q) ||
        String(c.customer_code || '').toLowerCase().includes(q) ||
        String(c.ip_address || '').toLowerCase().includes(q) ||
        String(c.mac_address || '').toLowerCase().includes(q) ||
        String(c.router_name || '').toLowerCase().includes(q)
      );
    });
  }, [staticIpCustomers, staticFilter, search]);

  const filteredHotspot = useMemo(() => {
    const q = search.trim().toLowerCase();
    return hotspotSessions.filter((s) => {
      if (hotspotFilter === 'with-ip' && !String(s.address || '').trim()) return false;
      if (!q) return true;
      return (
        String(s.username || '').toLowerCase().includes(q) ||
        String(s.address || '').toLowerCase().includes(q) ||
        String(s.macAddress || '').toLowerCase().includes(q) ||
        String(s.server || '').toLowerCase().includes(q) ||
        String(s.profile || '').toLowerCase().includes(q)
      );
    });
  }, [hotspotSessions, hotspotFilter, search]);

  if (!type) return null;

  const headerMeta = (() => {
    if (isPppoe) {
      const activeCount = pppoeFilter === 'active'
        ? pppoeCounts.active
        : pppoeFilter === 'inactive'
          ? pppoeCounts.inactive
          : pppoeCounts.all;
      return {
        icon: pppoeFilter === 'inactive' ? WifiOff : Wifi,
        iconClass:
          pppoeFilter === 'inactive'
            ? 'text-amber-600 dark:text-amber-400'
            : 'text-emerald-600 dark:text-emerald-400',
        title:
          pppoeFilter === 'active'
            ? `PPPoE Aktif (${activeCount})`
            : pppoeFilter === 'inactive'
              ? `PPPoE Offline (${activeCount})`
              : `Semua PPPoE (${activeCount})`,
        subtitle:
          'Klik nama router untuk detail perangkat, atau klik Remote untuk membuka web ONT.',
        fullNav: 'pppoe' as const,
        fullLabel: 'Monitor PPPoE',
      };
    }
    if (type === 'static-ip') {
      return {
        icon: Wifi,
        iconClass: 'text-emerald-600 dark:text-emerald-400',
        title:
          staticFilter === 'online'
            ? `IP Static Online (${staticCounts.online})`
            : staticFilter === 'offline'
              ? `IP Static Offline (${staticCounts.offline})`
              : `Semua IP Static (${staticCounts.all})`,
        subtitle:
          'Klik nama pelanggan untuk detail, atau klik Remote untuk membuka web ONT.',
        fullNav: 'billing-customers' as const,
        fullLabel: 'Daftar Pelanggan',
      };
    }
    return {
      icon: Activity,
      iconClass: 'text-sky-600 dark:text-sky-400',
      title: `Hotspot Aktif (${hotspotSessions.length})`,
      subtitle: hotspotRouterName
        ? `Router: ${hotspotRouterName} · Klik Remote jika IP perangkat dapat diakses.`
        : 'Sesi user Hotspot yang sedang aktif di MikroTik.',
      fullNav: 'billing-hotspot-active' as const,
      fullLabel: 'Halaman Hotspot',
    };
  })();

  const HeaderIcon = headerMeta.icon;

  return (
    <>
      <div
        className="fixed inset-0 z-50 flex items-center justify-center bg-[#0F0A1A]/70 backdrop-blur-[2px] p-2 sm:p-4"
        role="dialog"
        aria-modal="true"
        aria-label={headerMeta.title}
        onClick={onClose}
      >
        <div
          className="w-full max-w-5xl max-h-[85vh] flex flex-col rounded-2xl border border-[#E9E2F0] dark:border-[#2B223D] bg-white dark:bg-[#181226] shadow-2xl overflow-hidden"
          onClick={(e) => e.stopPropagation()}
        >
          {/* Header */}
          <div className="px-4 sm:px-5 py-3.5 border-b border-[#E9E2F0] dark:border-[#2B223D] bg-[#FAF8FD] dark:bg-[#1E1730] flex flex-wrap items-center justify-between gap-3 shrink-0">
            <div className="min-w-0">
              <div className="flex items-center gap-2">
                <HeaderIcon className={`h-4 w-4 shrink-0 ${headerMeta.iconClass}`} />
                <h3 className="text-sm font-semibold text-[#241B32] dark:text-[#F4EFFA] truncate">
                  {headerMeta.title}
                </h3>
              </div>
              <p className="text-[11px] text-[#766B83] dark:text-[#9D8FB5] mt-0.5">
                {headerMeta.subtitle}
              </p>
            </div>

            <div className="flex items-center gap-2 shrink-0">
              {isPppoe && (
                <button
                  type="button"
                  onClick={() => void pppoeQuery.refetch()}
                  disabled={pppoeQuery.isFetching}
                  className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-xl border border-[#E9E2F0] dark:border-[#2B223D] bg-white dark:bg-[#140F20] text-xs font-medium text-[#241B32] dark:text-[#F4EFFA] hover:bg-[#F3E8FF] dark:hover:bg-[#9333EA]/15 cursor-pointer disabled:opacity-50"
                  title="Segarkan data PPPoE"
                >
                  <RefreshCw className={`h-3.5 w-3.5 ${pppoeQuery.isFetching ? 'animate-spin' : ''}`} />
                </button>
              )}
              <button
                type="button"
                onClick={() => {
                  onClose();
                  setActiveNav(headerMeta.fullNav);
                }}
                className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-xl border border-[#E9E2F0] dark:border-[#2B223D] bg-white dark:bg-[#140F20] hover:bg-[#F3E8FF] dark:hover:bg-[#9333EA]/20 text-xs font-medium text-[#241B32] dark:text-[#F4EFFA] cursor-pointer"
              >
                <ExternalLink className="h-3.5 w-3.5" />
                <span className="hidden sm:inline">{headerMeta.fullLabel}</span>
              </button>
              <button
                type="button"
                onClick={onClose}
                className="p-1.5 rounded-xl border border-[#E9E2F0] dark:border-[#2B223D] bg-white dark:bg-[#140F20] text-[#766B83] dark:text-[#9D8FB5] hover:text-[#241B32] dark:hover:text-white cursor-pointer"
                aria-label="Tutup"
              >
                <X className="h-4 w-4" />
              </button>
            </div>
          </div>

          {/* Filter & Search Bar */}
          <div className="px-4 sm:px-5 py-3 border-b border-[#E9E2F0] dark:border-[#2B223D] flex flex-wrap items-center justify-between gap-2 shrink-0">
            <div className="flex flex-wrap items-center gap-2">
              {isPppoe && (
                <>
                  <div className="inline-flex items-center gap-1 rounded-xl border border-[#E9E2F0] dark:border-[#2B223D] bg-[#FAF8FD] dark:bg-[#140F20] p-1 text-xs">
                    {(
                      [
                        { id: 'all', label: `Semua (${pppoeCounts.all})` },
                        { id: 'active', label: `Aktif (${pppoeCounts.active})` },
                        { id: 'inactive', label: `Offline (${pppoeCounts.inactive})` },
                      ] as const
                    ).map((tab) => (
                      <button
                        key={tab.id}
                        type="button"
                        onClick={() => setPppoeFilter(tab.id)}
                        className={`px-2.5 py-1 rounded-lg font-medium transition-colors cursor-pointer ${
                          pppoeFilter === tab.id
                            ? 'bg-[#F3E8FF] dark:bg-[#9333EA]/25 text-[#7E22CE] dark:text-[#E9D5FF]'
                            : 'text-[#766B83] dark:text-[#9D8FB5] hover:text-[#241B32] dark:hover:text-white'
                        }`}
                      >
                        {tab.label}
                      </button>
                    ))}
                  </div>
                  {pppoeRouters.length > 1 && (
                    <select
                      value={pppoeRouterId}
                      onChange={(e) => setPppoeRouterId(e.target.value)}
                      aria-label="Filter router PPPoE"
                      className="px-2.5 py-1.5 rounded-xl border border-[#E9E2F0] dark:border-[#2B223D] bg-[#FAF8FD] dark:bg-[#140F20] text-xs text-[#241B32] dark:text-[#F4EFFA] focus:outline-none focus:ring-2 focus:ring-[#9333EA]/40"
                    >
                      <option value="all">Semua Router</option>
                      {pppoeRouters.map((r) => (
                        <option key={r.id} value={String(r.id)}>
                          {r.device_name}
                        </option>
                      ))}
                    </select>
                  )}
                </>
              )}

              {type === 'static-ip' && (
                <div className="inline-flex items-center gap-1 rounded-xl border border-[#E9E2F0] dark:border-[#2B223D] bg-[#FAF8FD] dark:bg-[#140F20] p-1 text-xs">
                  {(
                    [
                      { id: 'all', label: `Semua (${staticCounts.all})` },
                      { id: 'online', label: `Online (${staticCounts.online})` },
                      { id: 'offline', label: `Offline (${staticCounts.offline})` },
                    ] as const
                  ).map((tab) => (
                    <button
                      key={tab.id}
                      type="button"
                      onClick={() => setStaticFilter(tab.id)}
                      className={`px-2.5 py-1 rounded-lg font-medium transition-colors cursor-pointer ${
                        staticFilter === tab.id
                          ? 'bg-[#F3E8FF] dark:bg-[#9333EA]/25 text-[#7E22CE] dark:text-[#E9D5FF]'
                          : 'text-[#766B83] dark:text-[#9D8FB5] hover:text-[#241B32] dark:hover:text-white'
                      }`}
                    >
                      {tab.label}
                    </button>
                  ))}
                </div>
              )}

              {type === 'hotspot-active' && (
                <div className="inline-flex items-center gap-1 rounded-xl border border-[#E9E2F0] dark:border-[#2B223D] bg-[#FAF8FD] dark:bg-[#140F20] p-1 text-xs">
                  {(
                    [
                      { id: 'all', label: `Semua (${hotspotSessions.length})` },
                      {
                        id: 'with-ip',
                        label: `Punya IP (${hotspotSessions.filter((s) => Boolean(s.address)).length})`,
                      },
                    ] as const
                  ).map((tab) => (
                    <button
                      key={tab.id}
                      type="button"
                      onClick={() => setHotspotFilter(tab.id)}
                      className={`px-2.5 py-1 rounded-lg font-medium transition-colors cursor-pointer ${
                        hotspotFilter === tab.id
                          ? 'bg-[#F3E8FF] dark:bg-[#9333EA]/25 text-[#7E22CE] dark:text-[#E9D5FF]'
                          : 'text-[#766B83] dark:text-[#9D8FB5] hover:text-[#241B32] dark:hover:text-white'
                      }`}
                    >
                      {tab.label}
                    </button>
                  ))}
                </div>
              )}
            </div>

            <div className="relative w-full sm:w-64">
              <Search className="h-3.5 w-3.5 text-[#766B83] dark:text-[#9D8FB5] absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
              <input
                type="text"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder={
                  isPppoe
                    ? 'Cari username, IP, profile...'
                    : type === 'static-ip'
                      ? 'Cari nama, IP, MAC...'
                      : 'Cari username, IP, MAC...'
                }
                className="w-full pl-8 pr-3 py-1.5 rounded-xl border border-[#E9E2F0] dark:border-[#2B223D] bg-[#FAF8FD] dark:bg-[#140F20] text-xs text-[#241B32] dark:text-[#F4EFFA] focus:outline-none focus:ring-2 focus:ring-[#9333EA]/40"
                autoFocus
              />
            </div>
          </div>

          {/* Table Body */}
          <div className="overflow-x-auto overflow-y-auto flex-1 min-h-0">
            {isPppoe && (
              <>
                {pppoeQuery.isLoading ? (
                  <div className="p-8 text-center text-xs text-[#766B83] dark:text-[#9D8FB5]">
                    Memuat data PPPoE...
                  </div>
                ) : filteredPppoe.length === 0 ? (
                  <div className="p-8 text-center text-xs text-[#766B83] dark:text-[#9D8FB5]">
                    Tidak ada user PPPoE yang sesuai filter ini.
                  </div>
                ) : (
                  <table className="w-full text-left text-xs">
                    <thead className="sticky top-0 z-10 bg-[#F7F5FA] dark:bg-[#140F20] text-[#766B83] dark:text-[#9D8FB5] border-b border-[#E9E2F0] dark:border-[#2B223D]">
                      <tr>
                        <th className="py-2.5 px-4 font-semibold">Username</th>
                        <th className="py-2.5 px-3 font-semibold">Router</th>
                        <th className="py-2.5 px-3 font-semibold">IP Address</th>
                        <th className="py-2.5 px-3 font-semibold">Uptime / Logout</th>
                        <th className="py-2.5 px-3 font-semibold">Status</th>
                        <th className="py-2.5 px-4 font-semibold text-right">Aksi</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-[#F1ECF7] dark:divide-[#241B38]">
                      {filteredPppoe.slice(0, 150).map((u) => {
                        const isActive = u.status === 'active';
                        return (
                          <tr
                            key={u.id}
                            className="hover:bg-[#FAF8FD] dark:hover:bg-[#201733]/60 transition-colors"
                          >
                            <td className="py-2.5 px-4">
                              <div className="font-mono font-semibold text-[#241B32] dark:text-[#F4EFFA]">
                                {u.username}
                              </div>
                              <div className="text-[10px] text-[#766B83] dark:text-[#9D8FB5]">
                                {u.profile || '-'}
                                {u.comment ? ` · ${u.comment}` : ''}
                              </div>
                            </td>
                            <td className="py-2.5 px-3">
                              <button
                                type="button"
                                onClick={() => {
                                  onClose();
                                  openDeviceDetail(u.device_id);
                                }}
                                className="text-[#241B32] dark:text-[#E9D5FF] hover:text-[#9333EA] dark:hover:text-[#D8B4FE] text-left cursor-pointer"
                              >
                                {u.device_name}
                              </button>
                            </td>
                            <td className="py-2.5 px-3 font-mono text-[#7E22CE] dark:text-[#D8B4FE]">
                              <div>{u.ip_address || '-'}</div>
                              {u.caller_id && (
                                <div className="text-[10px] text-[#766B83] dark:text-[#9D8FB5]">
                                  {u.caller_id}
                                </div>
                              )}
                            </td>
                            <td className="py-2.5 px-3 font-mono text-[11px] text-[#766B83] dark:text-[#9D8FB5]">
                              {isActive ? u.uptime || '-' : u.last_logged_out || '-'}
                            </td>
                            <td className="py-2.5 px-3">
                              <span
                                className={`inline-flex items-center gap-1.5 font-medium whitespace-nowrap ${
                                  isActive
                                    ? 'text-emerald-600 dark:text-emerald-400'
                                    : 'text-amber-600 dark:text-amber-400'
                                }`}
                              >
                                <span
                                  className={`h-1.5 w-1.5 rounded-full ${
                                    isActive ? 'bg-emerald-500' : 'bg-amber-500'
                                  }`}
                                />
                                {isActive ? 'Aktif' : u.disabled ? 'Disabled' : 'Offline'}
                              </span>
                            </td>
                            <td className="py-2.5 px-4 text-right">
                              {u.ip_address ? (
                                <button
                                  type="button"
                                  onClick={() =>
                                    setRemoteTarget({
                                      open: true,
                                      ip: u.ip_address,
                                      label: u.username,
                                    })
                                  }
                                  className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-[#F3E8FF] dark:bg-[#9333EA]/20 text-[#7E22CE] dark:text-[#D8B4FE] hover:bg-[#E9D5FF] dark:hover:bg-[#9333EA]/30 text-[11px] font-medium cursor-pointer"
                                  title={`Remote ONT ${u.ip_address}`}
                                >
                                  <Globe className="h-3 w-3" />
                                  Remote
                                </button>
                              ) : (
                                <span className="text-[11px] text-[#766B83]/60 dark:text-[#9D8FB5]/60">
                                  -
                                </span>
                              )}
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                )}
              </>
            )}

            {type === 'static-ip' && (
              <>
                {filteredStatic.length === 0 ? (
                  <div className="p-8 text-center text-xs text-[#766B83] dark:text-[#9D8FB5]">
                    Tidak ada pelanggan IP Static yang sesuai filter ini.
                  </div>
                ) : (
                  <table className="w-full text-left text-xs">
                    <thead className="sticky top-0 z-10 bg-[#F7F5FA] dark:bg-[#140F20] text-[#766B83] dark:text-[#9D8FB5] border-b border-[#E9E2F0] dark:border-[#2B223D]">
                      <tr>
                        <th className="py-2.5 px-4 font-semibold">Pelanggan</th>
                        <th className="py-2.5 px-3 font-semibold">Router</th>
                        <th className="py-2.5 px-3 font-semibold">IP / MAC</th>
                        <th className="py-2.5 px-3 font-semibold">Status</th>
                        <th className="py-2.5 px-4 font-semibold text-right">Aksi</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-[#F1ECF7] dark:divide-[#241B38]">
                      {filteredStatic.slice(0, 150).map((c) => {
                        const isOnline = c.connection_status === 'online';
                        return (
                          <tr
                            key={c.id}
                            className="hover:bg-[#FAF8FD] dark:hover:bg-[#201733]/60 transition-colors"
                          >
                            <td className="py-2.5 px-4">
                              <button
                                type="button"
                                onClick={() => {
                                  onClose();
                                  openCustomerDetail(c.id);
                                }}
                                className="font-semibold text-[#241B32] dark:text-[#F4EFFA] hover:text-[#9333EA] dark:hover:text-[#D8B4FE] text-left cursor-pointer"
                              >
                                {c.full_name}
                              </button>
                              <div className="text-[10px] font-mono text-[#766B83] dark:text-[#9D8FB5]">
                                {c.customer_code}
                                {c.status === 'isolated' ? ' · Isolir' : ''}
                              </div>
                            </td>
                            <td className="py-2.5 px-3 text-[#766B83] dark:text-[#9D8FB5]">
                              {c.router_name || '-'}
                            </td>
                            <td className="py-2.5 px-3 font-mono">
                              <div className="text-[#7E22CE] dark:text-[#D8B4FE]">
                                {c.ip_address || '-'}
                              </div>
                              {c.mac_address && (
                                <div className="text-[10px] text-[#766B83] dark:text-[#9D8FB5]">
                                  {c.mac_address}
                                </div>
                              )}
                            </td>
                            <td className="py-2.5 px-3">
                              <span
                                className={`inline-flex items-center gap-1.5 font-medium whitespace-nowrap ${
                                  isOnline
                                    ? 'text-emerald-600 dark:text-emerald-400'
                                    : 'text-rose-600 dark:text-rose-400'
                                }`}
                              >
                                <span
                                  className={`h-1.5 w-1.5 rounded-full ${
                                    isOnline ? 'bg-emerald-500' : 'bg-rose-500'
                                  }`}
                                />
                                {isOnline ? 'Online' : 'Offline'}
                              </span>
                            </td>
                            <td className="py-2.5 px-4 text-right">
                              {c.ip_address ? (
                                <button
                                  type="button"
                                  onClick={() =>
                                    setRemoteTarget({
                                      open: true,
                                      ip: c.ip_address,
                                      label: c.full_name,
                                    })
                                  }
                                  className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-[#F3E8FF] dark:bg-[#9333EA]/20 text-[#7E22CE] dark:text-[#D8B4FE] hover:bg-[#E9D5FF] dark:hover:bg-[#9333EA]/30 text-[11px] font-medium cursor-pointer"
                                  title={`Remote ONT ${c.ip_address}`}
                                >
                                  <Globe className="h-3 w-3" />
                                  Remote
                                </button>
                              ) : (
                                <span className="text-[11px] text-[#766B83]/60 dark:text-[#9D8FB5]/60">
                                  -
                                </span>
                              )}
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                )}
              </>
            )}

            {type === 'hotspot-active' && (
              <>
                {filteredHotspot.length === 0 ? (
                  <div className="p-8 text-center text-xs text-[#766B83] dark:text-[#9D8FB5]">
                    Tidak ada sesi Hotspot aktif yang sesuai filter ini.
                  </div>
                ) : (
                  <table className="w-full text-left text-xs">
                    <thead className="sticky top-0 z-10 bg-[#F7F5FA] dark:bg-[#140F20] text-[#766B83] dark:text-[#9D8FB5] border-b border-[#E9E2F0] dark:border-[#2B223D]">
                      <tr>
                        <th className="py-2.5 px-4 font-semibold">User</th>
                        <th className="py-2.5 px-3 font-semibold">IP / MAC</th>
                        <th className="py-2.5 px-3 font-semibold">Uptime</th>
                        <th className="py-2.5 px-3 font-semibold">Trafik</th>
                        <th className="py-2.5 px-4 font-semibold text-right">Aksi</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-[#F1ECF7] dark:divide-[#241B38]">
                      {filteredHotspot.slice(0, 150).map((s, idx) => (
                        <tr
                          key={s.mikrotikId || `${s.username}-${idx}`}
                          className="hover:bg-[#FAF8FD] dark:hover:bg-[#201733]/60 transition-colors"
                        >
                          <td className="py-2.5 px-4">
                            <div className="font-mono font-semibold text-[#241B32] dark:text-[#F4EFFA]">
                              {s.username}
                            </div>
                            <div className="text-[10px] text-[#766B83] dark:text-[#9D8FB5]">
                              {s.profile || s.server || '-'}
                              {s.loginBy ? ` · ${s.loginBy}` : ''}
                            </div>
                          </td>
                          <td className="py-2.5 px-3 font-mono">
                            <div className="text-[#7E22CE] dark:text-[#D8B4FE]">
                              {s.address || '-'}
                            </div>
                            {s.macAddress && (
                              <div className="text-[10px] text-[#766B83] dark:text-[#9D8FB5]">
                                {s.macAddress}
                              </div>
                            )}
                          </td>
                          <td className="py-2.5 px-3 font-mono text-[11px] text-[#766B83] dark:text-[#9D8FB5]">
                            {s.uptime || '-'}
                          </td>
                          <td className="py-2.5 px-3 font-mono text-[11px] text-[#766B83] dark:text-[#9D8FB5] whitespace-nowrap">
                            ↓ {formatCompactBytes(s.bytesIn)} · ↑ {formatCompactBytes(s.bytesOut)}
                          </td>
                          <td className="py-2.5 px-4 text-right">
                            {s.address ? (
                              <button
                                type="button"
                                onClick={() =>
                                  setRemoteTarget({
                                    open: true,
                                    ip: s.address || '',
                                    label: s.username,
                                  })
                                }
                                className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-[#F3E8FF] dark:bg-[#9333EA]/20 text-[#7E22CE] dark:text-[#D8B4FE] hover:bg-[#E9D5FF] dark:hover:bg-[#9333EA]/30 text-[11px] font-medium cursor-pointer"
                                title={`Remote ${s.address}`}
                              >
                                <Globe className="h-3 w-3" />
                                Remote
                              </button>
                            ) : (
                              <span className="text-[11px] text-[#766B83]/60 dark:text-[#9D8FB5]/60">
                                -
                              </span>
                            )}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                )}
              </>
            )}
          </div>
        </div>
      </div>

      <OntRemoteModal
        open={remoteTarget.open}
        ip={remoteTarget.ip}
        label={remoteTarget.label}
        onClose={() => setRemoteTarget((prev) => ({ ...prev, open: false }))}
      />
    </>
  );
};
