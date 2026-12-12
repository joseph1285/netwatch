import React, { useEffect, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  Activity,
  ArrowDownToLine,
  ArrowUpFromLine,
  Eye,
  PowerOff,
  RefreshCw,
  Users,
  ZapOff,
} from 'lucide-react';
import { apiFetch } from '../../../lib/api';
import {
  Button,
  ConfirmDialog,
  EmptyState,
  ErrorState,
  Modal,
  Panel,
  SearchField,
  Select,
  StatCard,
  useToast,
} from '../../ui';
import { formatBytes, useHasPermission, useHotspotRouters } from './HotspotShared';

interface ActiveSessionItem {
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
  packetsIn: number;
  packetsOut: number;
  loginBy: string;
}

interface ActiveResponse {
  routerId: number;
  routerName: string;
  sessions: ActiveSessionItem[];
  totalBytesIn: number;
  totalBytesOut: number;
}

export function HotspotActiveView() {
  const { toast } = useToast();
  const qc = useQueryClient();
  const canKick = useHasPermission('hotspot:active');
  const { data: routers = [] } = useHotspotRouters();
  const [routerId, setRouterId] = useState<number>(0);
  const [pollSec, setPollSec] = useState<number>(5);
  const [search, setSearch] = useState('');
  const [detailSession, setDetailSession] = useState<ActiveSessionItem | null>(null);
  const [kickTarget, setKickTarget] = useState<ActiveSessionItem | null>(null);
  const [kickAllOpen, setKickAllOpen] = useState(false);

  useEffect(() => {
    if (!routerId && routers.length > 0) {
      const def = routers.find((r) => r.is_default) || routers[0];
      setRouterId(def.id);
    }
  }, [routers, routerId]);

  const { data, isLoading, isFetching, error, refetch } = useQuery({
    queryKey: ['billing', 'hotspot', 'active', routerId],
    queryFn: () => apiFetch<ActiveResponse>(`/api/billing/hotspot/active?routerId=${routerId}`),
    enabled: Boolean(routerId),
    refetchInterval: pollSec > 0 ? pollSec * 1000 : false,
  });

  const kickOneMut = useMutation({
    mutationFn: (s: ActiveSessionItem) =>
      apiFetch<{ disconnectedCount: number }>('/api/billing/hotspot/active/disconnect', {
        method: 'POST',
        body: JSON.stringify({ router_id: routerId, mikrotik_id: s.mikrotikId, username: s.username }),
      }),
    onSuccess: (_res, s) => {
      toast({ tone: 'success', title: 'Sesi Diputus', message: `Sesi user '${s.username}' telah diputus dari MikroTik.` });
      setKickTarget(null);
      setDetailSession(null);
      void qc.invalidateQueries({ queryKey: ['billing', 'hotspot', 'active'] });
    },
    onError: (err) => toast({ tone: 'error', title: 'Gagal Memutus Sesi', message: (err as Error).message }),
  });

  const kickAllMut = useMutation({
    mutationFn: () =>
      apiFetch<{ disconnectedCount: number }>('/api/billing/hotspot/active/disconnect-all', {
        method: 'POST',
        body: JSON.stringify({ router_id: routerId }),
      }),
    onSuccess: (res) => {
      toast({ tone: 'success', title: 'Semua Sesi Diputus', message: `${res.disconnectedCount} sesi Hotspot aktif diputus.` });
      setKickAllOpen(false);
      void qc.invalidateQueries({ queryKey: ['billing', 'hotspot', 'active'] });
    },
    onError: (err) => toast({ tone: 'error', title: 'Gagal Memutus Semua', message: (err as Error).message }),
  });

  const sessions = (data?.sessions || []).filter((s) => {
    if (!search.trim()) return true;
    const q = search.toLowerCase();
    return (
      s.username.toLowerCase().includes(q) ||
      s.address.toLowerCase().includes(q) ||
      s.macAddress.toLowerCase().includes(q) ||
      s.profile.toLowerCase().includes(q)
    );
  });

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-lg font-display font-bold text-[#241B32] dark:text-[#F4EFFA]">
            Pengguna Hotspot Aktif
          </h1>
          <p className="text-xs text-[#766B83] dark:text-[#9D8FB5]">
            Pemantauan sesi online real-time dari /ip/hotspot/active RouterOS API
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <Select value={routerId || ''} onChange={(e) => setRouterId(Number(e.target.value))} className="w-48 text-xs py-1.5">
            {routers.map((r) => (
              <option key={r.id} value={r.id}>
                {r.name} ({r.host})
              </option>
            ))}
          </Select>

          <Select value={pollSec} onChange={(e) => setPollSec(Number(e.target.value))} className="w-36 text-xs py-1.5">
            <option value={3}>Polling 3 detik</option>
            <option value={5}>Polling 5 detik</option>
            <option value={10}>Polling 10 detik</option>
            <option value={30}>Polling 30 detik</option>
            <option value={0}>Manual Saja</option>
          </Select>

          <Button variant="secondary" size="sm" onClick={() => void refetch()} disabled={isFetching}>
            <RefreshCw className={`h-3.5 w-3.5 ${isFetching ? 'animate-spin' : ''}`} />
            Refresh
          </Button>

          {canKick && (data?.sessions.length || 0) > 0 && (
            <Button variant="danger" size="sm" onClick={() => setKickAllOpen(true)}>
              <ZapOff className="h-3.5 w-3.5" />
              Putus Semua
            </Button>
          )}
        </div>
      </div>

      {/* Live Stats */}
      <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
        <StatCard
          title="Pengguna Online"
          value={(data?.sessions.length ?? 0).toLocaleString('id-ID')}
          subtitle={data?.routerName || 'Router'}
          tone="info"
          icon={<Users className="h-5 w-5" />}
        />
        <StatCard
          title="Total Download Sesi Aktif"
          value={formatBytes(data?.totalBytesOut)}
          subtitle="Trafik keluar ke klien"
          tone="success"
          icon={<ArrowDownToLine className="h-5 w-5" />}
        />
        <StatCard
          title="Total Upload Sesi Aktif"
          value={formatBytes(data?.totalBytesIn)}
          subtitle="Trafik masuk dari klien"
          tone="purple"
          icon={<ArrowUpFromLine className="h-5 w-5" />}
        />
      </div>

      <Panel className="p-3">
        <SearchField
          value={search}
          onChange={setSearch}
          placeholder="Cari username, IP address, MAC address, atau profil..."
        />
      </Panel>

      {error && <ErrorState message={(error as Error).message} onRetry={() => void refetch()} />}

      <Panel className="overflow-hidden">
        {isLoading ? (
          <div className="p-8 text-center text-xs text-[#766B83]">Menghubungi MikroTik...</div>
        ) : sessions.length === 0 ? (
          <EmptyState
            icon={<Activity className="h-6 w-6 text-[#9333EA]" />}
            title="Tidak ada user Hotspot yang sedang aktif"
            description="Sesi akan muncul otomatis begitu perangkat pelanggan login ke Hotspot."
          />
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-xs">
              <thead className="bg-[#F7F5FA] dark:bg-[#120D1D] text-[#766B83] dark:text-[#9D8FB5]">
                <tr>
                  <th className="text-left px-4 py-3 font-medium">Username</th>
                  <th className="text-left px-4 py-3 font-medium">IP Address</th>
                  <th className="text-left px-4 py-3 font-medium">MAC Address</th>
                  <th className="text-left px-4 py-3 font-medium">Server / Profil</th>
                  <th className="text-right px-4 py-3 font-medium">Uptime</th>
                  <th className="text-right px-4 py-3 font-medium">Sisa Sesi</th>
                  <th className="text-right px-4 py-3 font-medium">Download</th>
                  <th className="text-right px-4 py-3 font-medium">Upload</th>
                  <th className="text-right px-4 py-3 font-medium">Aksi</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#E9E2F0] dark:divide-[#2B223D]">
                {sessions.map((s) => (
                  <tr key={s.mikrotikId || `${s.username}-${s.macAddress}`} className="hover:bg-[#F7F5FA]/60 dark:hover:bg-[#241B38]/40">
                    <td className="px-4 py-2.5 font-mono font-semibold">{s.username}</td>
                    <td className="px-4 py-2.5 font-mono">{s.address || '-'}</td>
                    <td className="px-4 py-2.5 font-mono text-[11px]">{s.macAddress || '-'}</td>
                    <td className="px-4 py-2.5">
                      <div className="font-medium">{s.profile}</div>
                      <div className="text-[11px] text-[#766B83]">{s.server}</div>
                    </td>
                    <td className="px-4 py-2.5 text-right font-mono tabular-nums">{s.uptime}</td>
                    <td className="px-4 py-2.5 text-right font-mono tabular-nums text-[#766B83]">
                      {s.sessionTimeLeft || '∞'}
                    </td>
                    <td className="px-4 py-2.5 text-right font-mono tabular-nums text-[#16A34A]">
                      {formatBytes(s.bytesOut)}
                    </td>
                    <td className="px-4 py-2.5 text-right font-mono tabular-nums text-[#9333EA]">
                      {formatBytes(s.bytesIn)}
                    </td>
                    <td className="px-4 py-2.5 text-right">
                      <div className="inline-flex items-center gap-1">
                        <Button variant="ghost" size="sm" onClick={() => setDetailSession(s)} title="Detail Sesi">
                          <Eye className="h-3.5 w-3.5" />
                        </Button>
                        {canKick && (
                          <Button
                            variant="ghost"
                            size="sm"
                            onClick={() => setKickTarget(s)}
                            title="Putus Sesi"
                            className="text-[#DC2626] hover:text-[#DC2626]"
                          >
                            <PowerOff className="h-3.5 w-3.5" />
                          </Button>
                        )}
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Panel>

      {/* Session Detail Modal */}
      <Modal
        open={Boolean(detailSession)}
        onClose={() => setDetailSession(null)}
        title={`Detail Sesi Aktif: ${detailSession?.username || ''}`}
        size="md"
      >
        {detailSession && (
          <div className="space-y-3 text-xs">
            <div className="grid grid-cols-2 gap-2.5 rounded-xl border border-[#E9E2F0] dark:border-[#2B223D] p-3 bg-[#F7F5FA] dark:bg-[#120D1D]">
              <div><span className="text-[#766B83]">Username:</span> <strong className="font-mono">{detailSession.username}</strong></div>
              <div><span className="text-[#766B83]">Profil:</span> <strong>{detailSession.profile}</strong></div>
              <div><span className="text-[#766B83]">IP Address:</span> <strong className="font-mono">{detailSession.address}</strong></div>
              <div><span className="text-[#766B83]">MAC Address:</span> <strong className="font-mono">{detailSession.macAddress}</strong></div>
              <div><span className="text-[#766B83]">Server:</span> <strong>{detailSession.server}</strong></div>
              <div><span className="text-[#766B83]">Metode Login:</span> <strong>{detailSession.loginBy || '-'}</strong></div>
              <div><span className="text-[#766B83]">Uptime:</span> <strong className="font-mono">{detailSession.uptime}</strong></div>
              <div><span className="text-[#766B83]">Idle Time:</span> <strong className="font-mono">{detailSession.idleTime || '0s'}</strong></div>
              <div><span className="text-[#766B83]">Download:</span> <strong className="font-mono">{formatBytes(detailSession.bytesOut)}</strong></div>
              <div><span className="text-[#766B83]">Upload:</span> <strong className="font-mono">{formatBytes(detailSession.bytesIn)}</strong></div>
            </div>
            <div className="flex justify-end gap-2">
              {canKick && (
                <Button variant="danger" size="sm" onClick={() => kickOneMut.mutate(detailSession)} disabled={kickOneMut.isPending}>
                  <PowerOff className="h-3.5 w-3.5" />
                  Putus / Reset Sesi
                </Button>
              )}
              <Button variant="secondary" size="sm" onClick={() => setDetailSession(null)}>
                Tutup
              </Button>
            </div>
          </div>
        )}
      </Modal>

      <ConfirmDialog
        open={Boolean(kickTarget)}
        onClose={() => setKickTarget(null)}
        onConfirm={() => kickTarget && kickOneMut.mutate(kickTarget)}
        title="Putus Sesi Hotspot"
        description={`Putuskan koneksi aktif '${kickTarget?.username}' (${kickTarget?.address}) dari router sekarang?`}
        confirmLabel="Putus Sesi"
        loading={kickOneMut.isPending}
      />

      <ConfirmDialog
        open={kickAllOpen}
        onClose={() => setKickAllOpen(false)}
        onConfirm={() => kickAllMut.mutate()}
        title="Putus Semua Sesi Aktif"
        description={`Yakin ingin memutus seluruh (${data?.sessions.length || 0}) user Hotspot yang sedang online pada router ini?`}
        confirmLabel="Putus Semua"
        loading={kickAllMut.isPending}
      />
    </div>
  );
}
