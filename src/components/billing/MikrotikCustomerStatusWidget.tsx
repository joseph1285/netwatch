import React, { useEffect, useMemo, useState } from 'react';
import { Globe, Search, Users, Wifi, WifiOff, X } from 'lucide-react';
import { useAppStore } from '../../store/authStore';
import { Panel } from '../ui';
import { OntRemoteModal } from './OntRemoteModal';

export interface MikrotikLinkedCustomerItem {
  id: number;
  customer_code: string;
  full_name: string;
  status: string;
  connection_status: string;
  service_type: string;
  pppoe_username: string;
  ip_address: string;
  router_name: string;
  last_online_at: string | null;
}

export interface MikrotikLinkedCustomerData {
  totalLinked: number;
  onlineCount: number;
  offlineCount: number;
  unknownCount: number;
  pppoe: { total: number; online: number; offline: number };
  staticIp: { total: number; online: number; offline: number };
  hotspot: { total: number; online: number; offline: number };
  lastUpdatedAt?: string | null;
  customers: MikrotikLinkedCustomerItem[];
}

type StatusFilter = 'all' | 'online' | 'offline';

export const MikrotikCustomerStatusWidget: React.FC<{
  data?: MikrotikLinkedCustomerData | null;
  loading?: boolean;
}> = ({ data, loading }) => {
  const openCustomerDetail = useAppStore((s) => s.openCustomerDetail);
  const setActiveNav = useAppStore((s) => s.setActiveNav);

  const [listModalOpen, setListModalOpen] = useState(false);
  const [filter, setFilter] = useState<StatusFilter>('offline');
  const [search, setSearch] = useState('');
  const [remoteTarget, setRemoteTarget] = useState<{ open: boolean; ip: string; label: string }>({
    open: false,
    ip: '',
    label: '',
  });

  const total = data?.totalLinked ?? 0;
  const online = data?.onlineCount ?? 0;
  const offline = data?.offlineCount ?? 0;
  const onlinePct = total > 0 ? Math.round((online / total) * 100) : 0;
  const offlinePct = total > 0 ? Math.round((offline / total) * 100) : 0;

  const openListWithFilter = (nextFilter: StatusFilter) => {
    setFilter(nextFilter);
    setSearch('');
    setListModalOpen(true);
  };

  useEffect(() => {
    if (!listModalOpen) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !remoteTarget.open) {
        setListModalOpen(false);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [listModalOpen, remoteTarget.open]);

  const filteredCustomers = useMemo(() => {
    const items = data?.customers || [];
    const q = search.trim().toLowerCase();
    return items.filter((c) => {
      if (filter === 'online' && c.connection_status !== 'online') return false;
      if (filter === 'offline' && c.connection_status === 'online') return false;
      if (!q) return true;
      return (
        c.full_name.toLowerCase().includes(q) ||
        c.customer_code.toLowerCase().includes(q) ||
        c.pppoe_username.toLowerCase().includes(q) ||
        c.ip_address.toLowerCase().includes(q) ||
        c.router_name.toLowerCase().includes(q)
      );
    });
  }, [data?.customers, filter, search]);

  const serviceBreakdown = [
    { label: 'PPPoE', stat: data?.pppoe },
    { label: 'IP Static', stat: data?.staticIp },
    { label: 'Hotspot', stat: data?.hotspot },
  ].filter((entry) => (entry.stat?.total ?? 0) > 0);

  const modalTitle =
    filter === 'online'
      ? `Pelanggan Online (${online})`
      : filter === 'offline'
        ? `Pelanggan Offline (${offline})`
        : `Semua Pelanggan Aktif (${total})`;

  return (
    <>
      <Panel className="overflow-hidden flex flex-col">
        {/* Header */}
        <div className="px-5 py-4 border-b border-[#E9E2F0] dark:border-[#2B223D] flex flex-wrap items-start justify-between gap-3">
          <div>
            <div className="flex flex-wrap items-center gap-2">
              <Users className="h-4 w-4 text-[#9333EA]" />
              <h3 className="text-sm font-semibold text-[#241B32] dark:text-[#F4EFFA]">
                Status Pelanggan
              </h3>
            </div>
            <p className="text-xs text-[#766B83] dark:text-[#9D8FB5] mt-0.5">
              Total {total} pelanggan tertaut router/PPPoE ·{' '}
              <span className="font-semibold text-[#16A34A] dark:text-emerald-400">
                {online} Online
              </span>{' '}
              ·{' '}
              <span className="font-semibold text-[#DC2626] dark:text-rose-400">
                {offline} Offline
              </span>
              {data?.lastUpdatedAt && (
                <>
                  {' '}·{' '}
                  <span className="font-mono text-[11px] opacity-80">
                    Update{' '}
                    {(() => {
                      const raw = String(data.lastUpdatedAt);
                      const d = new Date(raw.includes('T') ? raw : `${raw.replace(' ', 'T')}Z`);
                      return Number.isFinite(d.getTime())
                        ? d.toLocaleTimeString('id-ID', { hour12: false })
                        : raw;
                    })()}
                  </span>
                </>
              )}
            </p>
          </div>

          <button
            type="button"
            onClick={() => setActiveNav('billing-customers')}
            className="px-3 py-1.5 rounded-xl border border-[#E9E2F0] dark:border-[#2B223D] bg-[#FAF8FD] dark:bg-[#1E1730] hover:bg-[#F3E8FF] dark:hover:bg-[#9333EA]/20 text-xs font-medium text-[#241B32] dark:text-[#F4EFFA] cursor-pointer"
          >
            Daftar Pelanggan
          </button>
        </div>

        {/* Summary KPI + Progress Bar */}
        <div className="px-5 py-4 space-y-3 bg-[#FAF8FD]/60 dark:bg-[#140F20]/40">
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
            <button
              type="button"
              onClick={() => openListWithFilter('all')}
              className="text-left rounded-xl border border-[#E9E2F0] dark:border-[#2B223D] bg-white dark:bg-[#181226] px-4 py-3 flex items-center justify-between hover:border-[#9333EA]/60 transition-colors cursor-pointer"
              title="Klik untuk melihat semua pelanggan aktif"
            >
              <div>
                <div className="text-[11px] font-medium text-[#766B83] dark:text-[#9D8FB5]">
                  Total Pelanggan Aktif
                </div>
                <div className="text-xl font-bold font-mono tabular-nums text-[#241B32] dark:text-[#F4EFFA] mt-0.5">
                  {loading ? '...' : total}
                </div>
              </div>
              <div className="h-9 w-9 rounded-xl bg-[#F3E8FF] dark:bg-[#9333EA]/20 text-[#9333EA] dark:text-[#D8B4FE] flex items-center justify-center shrink-0">
                <Users className="h-4 w-4" />
              </div>
            </button>

            <button
              type="button"
              onClick={() => openListWithFilter('online')}
              className="text-left rounded-xl border border-emerald-200/80 dark:border-emerald-900/50 bg-emerald-50/70 dark:bg-emerald-950/20 px-4 py-3 flex items-center justify-between hover:border-emerald-400 transition-colors cursor-pointer"
              title="Klik untuk melihat daftar pelanggan online"
            >
              <div>
                <div className="text-[11px] font-medium text-emerald-700 dark:text-emerald-300">
                  Pelanggan Online
                </div>
                <div className="flex items-baseline gap-2 mt-0.5">
                  <span className="text-xl font-bold font-mono tabular-nums text-emerald-700 dark:text-emerald-300">
                    {loading ? '...' : online}
                  </span>
                  <span className="text-[11px] font-mono text-emerald-600/80 dark:text-emerald-400">
                    {onlinePct}%
                  </span>
                </div>
              </div>
              <div className="h-9 w-9 rounded-xl bg-emerald-100 dark:bg-emerald-900/40 text-emerald-600 dark:text-emerald-300 flex items-center justify-center shrink-0">
                <Wifi className="h-4 w-4" />
              </div>
            </button>

            <button
              type="button"
              onClick={() => openListWithFilter('offline')}
              className="text-left rounded-xl border border-rose-200/80 dark:border-rose-900/50 bg-rose-50/70 dark:bg-rose-950/20 px-4 py-3 flex items-center justify-between hover:border-rose-400 transition-colors cursor-pointer"
              title="Klik untuk melihat daftar pelanggan offline"
            >
              <div>
                <div className="text-[11px] font-medium text-rose-700 dark:text-rose-300">
                  Pelanggan Offline
                </div>
                <div className="flex items-baseline gap-2 mt-0.5">
                  <span className="text-xl font-bold font-mono tabular-nums text-rose-700 dark:text-rose-300">
                    {loading ? '...' : offline}
                  </span>
                  <span className="text-[11px] font-mono text-rose-600/80 dark:text-rose-400">
                    {offlinePct}%
                  </span>
                </div>
              </div>
              <div className="h-9 w-9 rounded-xl bg-rose-100 dark:bg-rose-900/40 text-rose-600 dark:text-rose-300 flex items-center justify-center shrink-0">
                <WifiOff className="h-4 w-4" />
              </div>
            </button>
          </div>

          {/* Proportion bar + service breakdown */}
          <div className="space-y-2">
            <div className="h-2.5 w-full rounded-full bg-rose-200/70 dark:bg-rose-950/60 overflow-hidden flex">
              {total > 0 && (
                <div
                  className="h-full bg-emerald-500 transition-all duration-300"
                  style={{ width: `${Math.min(100, Math.max(0, onlinePct))}%` }}
                  title={`Online: ${online} (${onlinePct}%)`}
                />
              )}
            </div>

            <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] text-[#766B83] dark:text-[#9D8FB5]">
              <div className="flex flex-wrap items-center gap-3">
                {serviceBreakdown.map((item) => (
                  <span key={item.label} className="font-mono tabular-nums">
                    <strong className="text-[#241B32] dark:text-[#F4EFFA] font-sans">
                      {item.label}:
                    </strong>{' '}
                    <span className="text-emerald-600 dark:text-emerald-400">
                      {item.stat?.online ?? 0} on
                    </span>{' '}
                    /{' '}
                    <span className="text-rose-600 dark:text-rose-400">
                      {item.stat?.offline ?? 0} off
                    </span>{' '}
                    (total {item.stat?.total ?? 0})
                  </span>
                ))}
              </div>
              {(data?.unknownCount ?? 0) > 0 && (
                <span className="text-[11px] opacity-80">
                  ({data?.unknownCount} belum tersinkron, dihitung offline)
                </span>
              )}
            </div>
          </div>
        </div>
      </Panel>

      {/* Customer List Modal */}
      {listModalOpen && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-[#0F0A1A]/70 backdrop-blur-[2px] p-2 sm:p-4"
          role="dialog"
          aria-modal="true"
          aria-label={modalTitle}
          onClick={() => setListModalOpen(false)}
        >
          <div
            className="w-full max-w-5xl max-h-[85vh] flex flex-col rounded-2xl border border-[#E9E2F0] dark:border-[#2B223D] bg-white dark:bg-[#181226] shadow-2xl overflow-hidden"
            onClick={(e) => e.stopPropagation()}
          >
            {/* Modal Header */}
            <div className="px-4 sm:px-5 py-3.5 border-b border-[#E9E2F0] dark:border-[#2B223D] bg-[#FAF8FD] dark:bg-[#1E1730] flex items-center justify-between gap-3 shrink-0">
              <div className="min-w-0">
                <div className="flex items-center gap-2">
                  <Users className="h-4 w-4 text-[#9333EA] shrink-0" />
                  <h3 className="text-sm font-semibold text-[#241B32] dark:text-[#F4EFFA] truncate">
                    {modalTitle}
                  </h3>
                </div>
                <p className="text-[11px] text-[#766B83] dark:text-[#9D8FB5] mt-0.5">
                  Klik nama pelanggan untuk melihat detail, atau klik Remote untuk membuka web ONT.
                </p>
              </div>
              <button
                type="button"
                onClick={() => setListModalOpen(false)}
                className="p-1.5 rounded-xl border border-[#E9E2F0] dark:border-[#2B223D] bg-white dark:bg-[#140F20] text-[#766B83] dark:text-[#9D8FB5] hover:text-[#241B32] dark:hover:text-white cursor-pointer shrink-0"
                title="Tutup daftar pelanggan"
                aria-label="Tutup"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            {/* Filter & Search Bar */}
            <div className="px-4 sm:px-5 py-3 border-b border-[#E9E2F0] dark:border-[#2B223D] flex flex-wrap items-center justify-between gap-2 shrink-0">
              <div className="inline-flex items-center gap-1 rounded-xl border border-[#E9E2F0] dark:border-[#2B223D] bg-[#FAF8FD] dark:bg-[#140F20] p-1 text-xs">
                {(
                  [
                    { id: 'all', label: `Semua (${total})` },
                    { id: 'online', label: `Online (${online})` },
                    { id: 'offline', label: `Offline (${offline})` },
                  ] as const
                ).map((tab) => (
                  <button
                    key={tab.id}
                    type="button"
                    onClick={() => setFilter(tab.id)}
                    className={`px-2.5 py-1 rounded-lg font-medium transition-colors cursor-pointer ${
                      filter === tab.id
                        ? 'bg-[#F3E8FF] dark:bg-[#9333EA]/25 text-[#7E22CE] dark:text-[#E9D5FF]'
                        : 'text-[#766B83] dark:text-[#9D8FB5] hover:text-[#241B32] dark:hover:text-white'
                    }`}
                  >
                    {tab.label}
                  </button>
                ))}
              </div>

              <div className="relative w-full sm:w-64">
                <Search className="h-3.5 w-3.5 text-[#766B83] dark:text-[#9D8FB5] absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
                <input
                  type="text"
                  value={search}
                  onChange={(e) => setSearch(e.target.value)}
                  placeholder="Cari nama, PPPoE, IP..."
                  className="w-full pl-8 pr-3 py-1.5 rounded-xl border border-[#E9E2F0] dark:border-[#2B223D] bg-[#FAF8FD] dark:bg-[#140F20] text-xs text-[#241B32] dark:text-[#F4EFFA] focus:outline-none focus:ring-2 focus:ring-[#9333EA]/40"
                  autoFocus
                />
              </div>
            </div>

            {/* Table Body */}
            <div className="overflow-x-auto overflow-y-auto flex-1 min-h-0">
              {loading ? (
                <div className="p-8 text-center text-xs text-[#766B83] dark:text-[#9D8FB5]">
                  Memuat status pelanggan...
                </div>
              ) : total === 0 ? (
                <div className="p-8 text-center text-xs text-[#766B83] dark:text-[#9D8FB5]">
                  Belum ada pelanggan yang tertaut dengan router / PPPoE MikroTik.
                </div>
              ) : filteredCustomers.length === 0 ? (
                <div className="p-8 text-center text-xs text-[#766B83] dark:text-[#9D8FB5]">
                  Tidak ada pelanggan yang sesuai filter ini.
                </div>
              ) : (
                <table className="w-full text-left text-xs">
                  <thead className="sticky top-0 z-10 bg-[#F7F5FA] dark:bg-[#140F20] text-[#766B83] dark:text-[#9D8FB5] border-b border-[#E9E2F0] dark:border-[#2B223D]">
                    <tr>
                      <th className="py-2.5 px-4 font-semibold">Pelanggan</th>
                      <th className="py-2.5 px-3 font-semibold">Layanan / Username</th>
                      <th className="py-2.5 px-3 font-semibold">Router</th>
                      <th className="py-2.5 px-3 font-semibold">IP</th>
                      <th className="py-2.5 px-3 font-semibold">Status</th>
                      <th className="py-2.5 px-4 font-semibold text-right">Aksi</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[#F1ECF7] dark:divide-[#241B38]">
                    {filteredCustomers.slice(0, 100).map((c) => {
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
                                setListModalOpen(false);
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
                          <td className="py-2.5 px-3 font-mono text-[#241B32] dark:text-[#E9D5FF]">
                            <div>{c.pppoe_username || '-'}</div>
                            <div className="text-[10px] font-sans text-[#766B83] dark:text-[#9D8FB5] uppercase">
                              {c.service_type === 'static_ip' ? 'IP Static' : c.service_type}
                            </div>
                          </td>
                          <td className="py-2.5 px-3 text-[#766B83] dark:text-[#9D8FB5]">
                            {c.router_name || '-'}
                          </td>
                          <td className="py-2.5 px-3 font-mono text-[#7E22CE] dark:text-[#D8B4FE]">
                            {c.ip_address || '-'}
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
                              {isOnline
                                ? 'Online'
                                : c.connection_status === 'offline'
                                  ? 'Offline'
                                  : 'Belum Sinkron'}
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
              {filteredCustomers.length > 100 && (
                <div className="px-4 py-2 text-center text-[11px] text-[#766B83] dark:text-[#9D8FB5] border-t border-[#E9E2F0] dark:border-[#2B223D]">
                  Menampilkan 100 dari {filteredCustomers.length} pelanggan. Gunakan kolom pencarian
                  untuk mempersempit hasil.
                </div>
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
    </>
  );
};
