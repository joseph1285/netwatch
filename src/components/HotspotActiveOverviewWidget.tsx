import React, { useEffect, useMemo, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  ArrowDownToLine,
  ArrowUpFromLine,
  Clock,
  PowerOff,
  RefreshCw,
  Search,
  Wifi,
} from 'lucide-react';
import { apiFetch } from '../lib/api';
import { useAppStore } from '../store/authStore';
import {
  Button,
  ConfirmDialog,
  Input,
  Panel,
  Select,
  useToast,
} from './ui';
import { formatBytes, useHasPermission, useHotspotRouters } from './billing/hotspot/HotspotShared';

interface ActiveHotspotSession {
  mikrotikId: string;
  username: string;
  address: string;
  macAddress: string;
  server: string;
  profile: string;
  uptime: string;
  sessionTimeLeft: string;
  idleTime: string;
  bytesIn: number;
  bytesOut: number;
  loginBy: string;
}

interface ActiveHotspotResponse {
  routerId: number;
  routerName: string;
  sessions: ActiveHotspotSession[];
  totalBytesIn: number;
  totalBytesOut: number;
}

export interface HotspotActiveWidgetPreference {
  routerId?: number;
}

export function HotspotActiveOverviewWidget({
  savedPreference,
  onSavePreference,
}: {
  savedPreference?: HotspotActiveWidgetPreference;
  onSavePreference?: (settings: HotspotActiveWidgetPreference) => void;
}) {
  const { toast } = useToast();
  const queryClient = useQueryClient();
  const setActiveNav = useAppStore((s) => s.setActiveNav);
  const canReadHotspot = useHasPermission('hotspot:read');
  const canKick = useHasPermission('hotspot:active');

  const { data: routers = [], isLoading: loadingRouters } = useHotspotRouters();
  const [routerId, setRouterId] = useState<number>(0);
  const [search, setSearch] = useState('');
  const [kickTarget, setKickTarget] = useState<ActiveHotspotSession | null>(null);
  const [lastSyncedAt, setLastSyncedAt] = useState<string | null>(null);

  useEffect(() => {
    if (routers.length === 0) return;
    if (routerId && routers.some((r) => r.id === routerId)) return;
    const savedId = savedPreference?.routerId;
    if (savedId && routers.some((r) => r.id === savedId)) {
      setRouterId(savedId);
      return;
    }
    const def = routers.find((r) => r.is_default) || routers[0];
    setRouterId(def.id);
  }, [routers, routerId, savedPreference?.routerId]);

  const { data, isLoading, isFetching, error, refetch } = useQuery({
    queryKey: ['overview-hotspot-active', routerId],
    queryFn: async () => {
      const res = await apiFetch<ActiveHotspotResponse>(`/api/billing/hotspot/active?routerId=${routerId}`);
      setLastSyncedAt(new Date().toISOString());
      return res;
    },
    enabled: Boolean(canReadHotspot && routerId),
    refetchInterval: 10000,
    retry: 1,
  });

  const disconnectMutation = useMutation({
    mutationFn: (session: ActiveHotspotSession) =>
      apiFetch<{ disconnectedCount: number }>('/api/billing/hotspot/active/disconnect', {
        method: 'POST',
        body: JSON.stringify({
          router_id: routerId,
          mikrotik_id: session.mikrotikId,
          username: session.username,
        }),
      }),
    onSuccess: (_res, session) => {
      toast({
        title: `Sesi '${session.username}' diputus`,
        variant: 'success',
      });
      setKickTarget(null);
      void queryClient.invalidateQueries({ queryKey: ['overview-hotspot-active', routerId] });
      void queryClient.invalidateQueries({ queryKey: ['billing', 'hotspot', 'active'] });
    },
    onError: (err) => {
      toast({
        title: 'Gagal memutus sesi Hotspot',
        description: err instanceof Error ? err.message : undefined,
        variant: 'error',
      });
    },
  });

  const sessions = data?.sessions || [];
  const filteredSessions = useMemo(() => {
    const q = search.trim().toLowerCase();
    if (!q) return sessions;
    return sessions.filter(
      (s) =>
        s.username.toLowerCase().includes(q) ||
        s.address.toLowerCase().includes(q) ||
        s.macAddress.toLowerCase().includes(q) ||
        s.profile.toLowerCase().includes(q) ||
        s.server.toLowerCase().includes(q)
    );
  }, [sessions, search]);

  const handleRouterChange = (nextId: number) => {
    setRouterId(nextId);
    if (nextId > 0) {
      onSavePreference?.({ routerId: nextId });
    }
  };

  if (!canReadHotspot) {
    return null;
  }

  return (
    <Panel className="overflow-hidden">
      <div className="px-5 py-4 border-b border-[#E9E2F0] dark:border-[#2B223D] flex flex-wrap items-center justify-between gap-3">
        <div>
          <div className="flex flex-wrap items-center gap-2.5">
            <h3 className="text-sm font-semibold">User Hotspot Aktif (MikroTik)</h3>
            <span className="font-mono tabular-nums text-xs text-[#16A34A] dark:text-emerald-400 font-semibold">
              {sessions.length} Online
            </span>
            <span aria-hidden="true" className="text-[#766B83]">·</span>
            <span className="inline-flex items-center gap-1 font-mono tabular-nums text-xs text-[#766B83] dark:text-[#9D8FB5]">
              <ArrowDownToLine className="h-3 w-3 text-[#2563EB] dark:text-blue-400" />
              {formatBytes(data?.totalBytesIn || 0)}
            </span>
            <span className="inline-flex items-center gap-1 font-mono tabular-nums text-xs text-[#766B83] dark:text-[#9D8FB5]">
              <ArrowUpFromLine className="h-3 w-3 text-[#9333EA] dark:text-[#C084FC]" />
              {formatBytes(data?.totalBytesOut || 0)}
            </span>
          </div>
          <p className="text-xs text-[#766B83] dark:text-[#9D8FB5] mt-0.5 flex flex-wrap items-center gap-x-2 gap-y-0.5">
            <span>Daftar sesi online real-time dari /ip/hotspot/active</span>
            <span aria-hidden="true">·</span>
            <span className="inline-flex items-center gap-1 font-mono text-[11px] text-[#7E22CE] dark:text-[#C084FC]">
              <Clock className="h-3 w-3" />
              Auto-sinkron aktif
              {lastSyncedAt
                ? ` (${new Date(lastSyncedAt).toLocaleTimeString('id-ID', { hour12: false })})`
                : ''}
            </span>
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {routers.length > 0 && (
            <Select
              value={routerId || ''}
              onChange={(e) => handleRouterChange(Number(e.target.value))}
              className="w-auto min-w-[150px] py-1.5 text-xs"
            >
              {routers.map((r) => (
                <option key={r.id} value={r.id}>
                  {r.name}
                </option>
              ))}
            </Select>
          )}
          {sessions.length > 0 && (
            <div className="relative w-44">
              <Search className="h-3.5 w-3.5 text-[#766B83] absolute left-2.5 top-1/2 -translate-y-1/2 pointer-events-none" />
              <Input
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="Cari user / IP..."
                className="pl-7 py-1.5 text-xs"
              />
            </div>
          )}
          <Button
            variant="secondary"
            size="sm"
            onClick={() => void refetch()}
            disabled={isFetching || !routerId}
          >
            <RefreshCw className={`h-3.5 w-3.5 ${isFetching ? 'animate-spin' : ''}`} />
            Refresh
          </Button>
          <Button
            variant="secondary"
            size="sm"
            onClick={() => setActiveNav('billing-hotspot-active')}
          >
            Kelola Hotspot
          </Button>
        </div>
      </div>

      {loadingRouters ? (
        <div className="p-6 text-center text-xs text-[#766B83]">Memuat daftar router MikroTik...</div>
      ) : routers.length === 0 ? (
        <div className="p-6 text-center text-xs text-[#766B83] dark:text-[#9D8FB5]">
          Belum ada router MikroTik aktif untuk dipantau sesi Hotspot-nya.
        </div>
      ) : isLoading ? (
        <div className="p-6 text-center text-xs text-[#766B83]">Memuat sesi Hotspot aktif...</div>
      ) : error ? (
        <div className="p-6 text-center text-xs text-rose-600 dark:text-rose-400">
          Gagal membaca sesi Hotspot dari router:{' '}
          {error instanceof Error ? error.message : 'Koneksi terputus'}
        </div>
      ) : sessions.length === 0 ? (
        <div className="p-6 text-center text-xs text-[#766B83] dark:text-[#9D8FB5] flex flex-col items-center gap-1.5">
          <Wifi className="h-5 w-5 text-[#9333EA]/60" />
          <span>Tidak ada user Hotspot aktif saat ini pada router {data?.routerName || ''}.</span>
        </div>
      ) : filteredSessions.length === 0 ? (
        <div className="p-6 text-center text-xs text-[#766B83] dark:text-[#9D8FB5]">
          Tidak ada user Hotspot yang cocok dengan pencarian &ldquo;{search}&rdquo;.
        </div>
      ) : (
        <>
          <div className="hidden md:block overflow-x-auto max-h-[320px] overflow-y-auto">
            <table className="w-full text-left text-xs">
              <thead className="sticky top-0 z-10">
                <tr className="border-b border-[#E9E2F0] dark:border-[#2B223D] bg-[#F7F5FA] dark:bg-[#140F20] text-[#766B83] dark:text-[#9D8FB5]">
                  <th className="py-2.5 px-4 font-semibold">User</th>
                  <th className="py-2.5 px-3 font-semibold">IP / MAC</th>
                  <th className="py-2.5 px-3 font-semibold">Profil</th>
                  <th className="py-2.5 px-3 font-semibold">Server</th>
                  <th className="py-2.5 px-3 font-semibold">Uptime</th>
                  <th className="py-2.5 px-3 font-semibold text-right">Download / Upload</th>
                  {canKick && <th className="py-2.5 px-4 font-semibold text-right">Aksi</th>}
                </tr>
              </thead>
              <tbody className="divide-y divide-[#F0EBF5] dark:divide-[#241B38]">
                {filteredSessions.map((s) => (
                  <tr
                    key={`${s.mikrotikId || s.username}-${s.address}`}
                    className="transition-colors hover:bg-[#FAF7FD] dark:hover:bg-[#201733]"
                  >
                    <td className="py-2.5 px-4">
                      <div className="font-semibold text-[#241B32] dark:text-[#F4EFFA] font-mono">
                        {s.username}
                      </div>
                      {s.loginBy && (
                        <div className="text-[10px] text-[#766B83] dark:text-[#9D8FB5]">
                          via {s.loginBy}
                        </div>
                      )}
                    </td>
                    <td className="py-2.5 px-3 font-mono tabular-nums">
                      <div>{s.address || '-'}</div>
                      {s.macAddress && (
                        <div className="text-[10px] text-[#766B83] dark:text-[#9D8FB5]">
                          {s.macAddress}
                        </div>
                      )}
                    </td>
                    <td className="py-2.5 px-3 text-[#241B32] dark:text-[#F4EFFA]">
                      {s.profile || '-'}
                    </td>
                    <td className="py-2.5 px-3 text-[#766B83] dark:text-[#9D8FB5]">
                      {s.server || '-'}
                    </td>
                    <td className="py-2.5 px-3 font-mono tabular-nums whitespace-nowrap">
                      <div>{s.uptime || '-'}</div>
                      {s.sessionTimeLeft && (
                        <div className="text-[10px] text-[#766B83] dark:text-[#9D8FB5]">
                          Sisa: {s.sessionTimeLeft}
                        </div>
                      )}
                    </td>
                    <td className="py-2.5 px-3 text-right font-mono tabular-nums whitespace-nowrap">
                      <span className="text-[#2563EB] dark:text-blue-400">
                        {formatBytes(s.bytesIn)}
                      </span>
                      <span className="mx-1 text-[#766B83]">/</span>
                      <span className="text-[#9333EA] dark:text-[#C084FC]">
                        {formatBytes(s.bytesOut)}
                      </span>
                    </td>
                    {canKick && (
                      <td className="py-2.5 px-4 text-right whitespace-nowrap">
                        <button
                          type="button"
                          onClick={() => setKickTarget(s)}
                          className="inline-flex items-center gap-1 rounded-lg px-2 py-1 text-[11px] font-medium text-[#DC2626] dark:text-rose-400 hover:bg-rose-50 dark:hover:bg-rose-950/30 cursor-pointer"
                        >
                          <PowerOff className="h-3 w-3" />
                          Putus
                        </button>
                      </td>
                    )}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>

          <div className="md:hidden divide-y divide-[#F0EBF5] dark:divide-[#241B38] max-h-[360px] overflow-y-auto">
            {filteredSessions.map((s) => (
              <div
                key={`${s.mikrotikId || s.username}-${s.address}-m`}
                className="p-3.5 space-y-1.5 text-xs"
              >
                <div className="flex items-center justify-between gap-2">
                  <div className="min-w-0">
                    <div className="font-semibold font-mono truncate">{s.username}</div>
                    <div className="font-mono text-[11px] text-[#766B83]">
                      {s.address || '-'} · {s.profile || '-'}
                    </div>
                  </div>
                  <span className="font-mono text-[11px] text-[#16A34A] dark:text-emerald-400 whitespace-nowrap">
                    {s.uptime || '-'}
                  </span>
                </div>
                <div className="flex items-center justify-between text-[11px] text-[#766B83] dark:text-[#9D8FB5]">
                  <span className="font-mono">
                    ↓ {formatBytes(s.bytesIn)} · ↑ {formatBytes(s.bytesOut)}
                  </span>
                  {canKick && (
                    <button
                      type="button"
                      onClick={() => setKickTarget(s)}
                      className="text-[#DC2626] dark:text-rose-400 font-medium cursor-pointer"
                    >
                      Putus
                    </button>
                  )}
                </div>
              </div>
            ))}
          </div>
        </>
      )}

      <ConfirmDialog
        open={Boolean(kickTarget)}
        title="Putus Sesi Hotspot"
        message={`Putus sesi aktif untuk user "${kickTarget?.username || ''}" (${kickTarget?.address || ''}) dari MikroTik?`}
        confirmLabel="Ya, Putus"
        loading={disconnectMutation.isPending}
        onConfirm={() => kickTarget && disconnectMutation.mutate(kickTarget)}
        onCancel={() => setKickTarget(null)}
      />
    </Panel>
  );
}
