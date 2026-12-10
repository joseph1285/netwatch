import React, { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { ArchiveRestore, Edit3, Eye, MapPin, Network, Plus, Server, Trash2, Cable, CheckCircle2 } from 'lucide-react';
import { apiFetch } from '../../lib/api';
import { useAppStore } from '../../store/authStore';
import { Button, ConfirmDialog, EmptyState, Input, Modal, Panel, Select, StatCard, Tabs, useToast } from '../ui';
import { BillingStatusBadge } from './BillingStatus';
import { isValidCoordinatePair, MapCoordinatePickerModal } from '../MapCoordinatePickerModal';

interface OdcItem {
  id: number;
  code: string;
  name: string;
  address: string;
  area: string;
  latitude: number | null;
  longitude: number | null;
  splitter_capacity: number;
  description: string;
  status: string;
  is_archived: number;
  odp_count: number;
  customer_count: number;
}

interface OdpItem {
  id: number;
  odc_id: number | null;
  odc_code: string | null;
  odc_name: string | null;
  code: string;
  name: string;
  address: string;
  area: string;
  latitude: number | null;
  longitude: number | null;
  port_capacity: number;
  used_ports: number;
  available_ports: number;
  description: string;
  status: string;
  is_archived: number;
}

interface OdpDetail extends OdpItem {
  customers: Array<{
    id: number;
    customer_code: string;
    full_name: string;
    status: string;
    connection_status: string;
    ont_port: string;
    pppoe_username: string;
    package_name: string;
  }>;
}

export function FiberInfraView() {
  const queryClient = useQueryClient();
  const { toast } = useToast();
  const user = useAppStore((s) => s.user);
  const setActiveNav = useAppStore((s) => s.setActiveNav);
  const openCustomerDetail = useAppStore((s) => s.openCustomerDetail);
  const canWrite = user?.roles.includes('super_admin') || user?.permissions.includes('customers:write');

  const [tab, setTab] = useState<'odp' | 'odc'>('odp');
  const [includeArchived, setIncludeArchived] = useState(false);
  const [errorMsg, setErrorMsg] = useState('');
  const [detailOdpId, setDetailOdpId] = useState<number | null>(null);
  const [confirmDelete, setConfirmDelete] = useState<{ kind: 'odp' | 'odc'; id: number; code: string } | null>(null);

  const [odcModal, setOdcModal] = useState(false);
  const [odcForm, setOdcForm] = useState({
    id: 0,
    code: '',
    name: '',
    address: '',
    area: '',
    latitude: '',
    longitude: '',
    splitter_capacity: 8,
    description: '',
    status: 'active',
  });

  const [odpModal, setOdpModal] = useState(false);
  const [odpForm, setOdpForm] = useState({
    id: 0,
    odc_id: '',
    code: '',
    name: '',
    address: '',
    area: '',
    latitude: '',
    longitude: '',
    port_capacity: 8,
    description: '',
    status: 'active',
  });
  const [mapPickerTarget, setMapPickerTarget] = useState<'odc' | 'odp' | null>(null);

  const { data: odcs = [] } = useQuery({
    queryKey: ['fiber-odcs', includeArchived],
    queryFn: () => apiFetch<OdcItem[]>(`/api/billing/fiber/odcs?includeArchived=${includeArchived ? '1' : '0'}`),
  });

  const { data: odps = [] } = useQuery({
    queryKey: ['fiber-odps', includeArchived],
    queryFn: () => apiFetch<OdpItem[]>(`/api/billing/fiber/odps?includeArchived=${includeArchived ? '1' : '0'}`),
  });

  const { data: odpDetail } = useQuery({
    queryKey: ['fiber-odp-detail', detailOdpId],
    queryFn: () => apiFetch<OdpDetail>(`/api/billing/fiber/odps/${detailOdpId}`),
    enabled: detailOdpId !== null,
  });

  const saveOdcMutation = useMutation({
    mutationFn: async () => {
      const hasLat = odcForm.latitude.trim() !== '';
      const hasLng = odcForm.longitude.trim() !== '';
      if (hasLat || hasLng) {
        const check = isValidCoordinatePair(odcForm.latitude, odcForm.longitude);
        if (!check.valid) throw new Error(check.error || 'Koordinat ODC tidak valid');
      }
      return odcForm.id
        ? apiFetch(`/api/billing/fiber/odcs/${odcForm.id}`, { method: 'PUT', body: JSON.stringify(odcForm) })
        : apiFetch('/api/billing/fiber/odcs', { method: 'POST', body: JSON.stringify(odcForm) });
    },
    onSuccess: () => {
      setOdcModal(false);
      setErrorMsg('');
      toast({ title: 'Data ODC berhasil disimpan', variant: 'success' });
      void queryClient.invalidateQueries({ queryKey: ['fiber-odcs'] });
      void queryClient.invalidateQueries({ queryKey: ['fiber-map-data'] });
    },
    onError: (err) => setErrorMsg(err instanceof Error ? err.message : 'Gagal menyimpan ODC'),
  });

  const saveOdpMutation = useMutation({
    mutationFn: async () => {
      const hasLat = odpForm.latitude.trim() !== '';
      const hasLng = odpForm.longitude.trim() !== '';
      if (hasLat || hasLng) {
        const check = isValidCoordinatePair(odpForm.latitude, odpForm.longitude);
        if (!check.valid) throw new Error(check.error || 'Koordinat ODP tidak valid');
      }
      return odpForm.id
        ? apiFetch(`/api/billing/fiber/odps/${odpForm.id}`, { method: 'PUT', body: JSON.stringify(odpForm) })
        : apiFetch('/api/billing/fiber/odps', { method: 'POST', body: JSON.stringify(odpForm) });
    },
    onSuccess: () => {
      setOdpModal(false);
      setErrorMsg('');
      toast({ title: 'Data ODP berhasil disimpan', variant: 'success' });
      void queryClient.invalidateQueries({ queryKey: ['fiber-odps'] });
      void queryClient.invalidateQueries({ queryKey: ['fiber-odcs'] });
      void queryClient.invalidateQueries({ queryKey: ['fiber-map-data'] });
    },
    onError: (err) => setErrorMsg(err instanceof Error ? err.message : 'Gagal menyimpan ODP'),
  });

  const deleteOdcMutation = useMutation({
    mutationFn: (id: number) => apiFetch<{ message: string }>(`/api/billing/fiber/odcs/${id}`, { method: 'DELETE' }),
    onSuccess: (res) => {
      setConfirmDelete(null);
      toast({ title: res.message || 'ODC diperbarui', variant: 'info' });
      void queryClient.invalidateQueries({ queryKey: ['fiber-odcs'] });
    },
    onError: (err) => {
      toast({
        title: 'Gagal menghapus / mengarsipkan ODC',
        description: err instanceof Error ? err.message : 'Terjadi kesalahan server',
        variant: 'error',
      });
    },
  });

  const deleteOdpMutation = useMutation({
    mutationFn: (id: number) => apiFetch<{ message: string }>(`/api/billing/fiber/odps/${id}`, { method: 'DELETE' }),
    onSuccess: (res) => {
      setConfirmDelete(null);
      toast({ title: res.message || 'ODP diperbarui', variant: 'info' });
      void queryClient.invalidateQueries({ queryKey: ['fiber-odps'] });
    },
    onError: (err) => {
      toast({
        title: 'Gagal menghapus / mengarsipkan ODP',
        description: err instanceof Error ? err.message : 'Terjadi kesalahan server',
        variant: 'error',
      });
    },
  });

  const totalPorts = odps.filter((o) => !o.is_archived).reduce((acc, o) => acc + Number(o.port_capacity || 0), 0);
  const usedPorts = odps.filter((o) => !o.is_archived).reduce((acc, o) => acc + Number(o.used_ports || 0), 0);

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4">
        <div>
          <h1 className="text-xl font-bold text-[#241B32] dark:text-slate-100">
            Infrastruktur Fiber Optik (ODC &amp; ODP)
          </h1>
          <p className="text-xs text-[#766B83] dark:text-slate-400 mt-0.5">
            Kelola ODC distribusi, ODP akses, kapasitas port pelanggan, dan koordinat pemetaan jaringan FTTH.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <Button variant="secondary" size="sm" onClick={() => setActiveNav('billing-fiber-map')}>
            <MapPin className="h-3.5 w-3.5" />
            Buka Peta Satelit
          </Button>
          {canWrite && (
            <>
              <Button
                variant="secondary"
                size="sm"
                onClick={() => {
                  setErrorMsg('');
                  setOdcForm({
                    id: 0,
                    code: `ODC-${String(odcs.length + 1).padStart(2, '0')}`,
                    name: '',
                    address: '',
                    area: '',
                    latitude: '-6.348054',
                    longitude: '106.275961',
                    splitter_capacity: 8,
                    description: '',
                    status: 'active',
                  });
                  setOdcModal(true);
                }}
              >
                <Plus className="h-3.5 w-3.5" /> Tambah ODC
              </Button>
              <Button
                size="sm"
                onClick={() => {
                  setErrorMsg('');
                  setOdpForm({
                    id: 0,
                    odc_id: odcs[0] ? String(odcs[0].id) : '',
                    code: `ODP-${String(odps.length + 1).padStart(3, '0')}`,
                    name: '',
                    address: '',
                    area: '',
                    latitude: '-6.348054',
                    longitude: '106.275961',
                    port_capacity: 8,
                    description: '',
                    status: 'active',
                  });
                  setOdpModal(true);
                }}
              >
                <Plus className="h-3.5 w-3.5" /> Tambah ODP
              </Button>
            </>
          )}
        </div>
      </div>

      {errorMsg && (
        <div className="rounded-xl border border-rose-300 dark:border-rose-900 bg-rose-50 dark:bg-rose-950/30 px-4 py-2.5 text-xs text-[#DC2626] dark:text-rose-300">
          {errorMsg}
        </div>
      )}

      {/* Summary KPIs */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
        <StatCard
          label="Total ODC Aktif"
          value={odcs.filter((o) => !o.is_archived).length}
          hint="Optical Distribution Cabinet"
          icon={<Server className="h-4 w-4" />}
          accent="purple"
        />
        <StatCard
          label="Total ODP Aktif"
          value={odps.filter((o) => !o.is_archived).length}
          hint="Optical Distribution Point"
          icon={<Network className="h-4 w-4" />}
          accent="pink"
        />
        <StatCard
          label="Port Terpakai"
          value={`${usedPorts} / ${totalPorts}`}
          hint="Okupansi splitter FTTH"
          icon={<Cable className="h-4 w-4" />}
          accent="info"
        />
        <StatCard
          label="Sisa Port Tersedia"
          value={Math.max(0, totalPorts - usedPorts)}
          hint="Siap untuk instalasi baru"
          icon={<CheckCircle2 className="h-4 w-4" />}
          accent="success"
        />
      </div>

      <div className="flex flex-wrap items-center justify-between gap-3">
        <Tabs
          value={tab}
          onChange={(v) => setTab(v as 'odp' | 'odc')}
          items={[
            { id: 'odp', label: 'Daftar ODP', count: odps.length, icon: <Network className="h-3.5 w-3.5" /> },
            { id: 'odc', label: 'Daftar ODC', count: odcs.length, icon: <Server className="h-3.5 w-3.5" /> },
          ]}
        />

        <label className="inline-flex items-center gap-2 text-xs text-[#766B83] dark:text-slate-400 cursor-pointer">
          <input
            type="checkbox"
            className="accent-[#9333EA]"
            checked={includeArchived}
            onChange={(e) => setIncludeArchived(e.target.checked)}
          />
          <span>Tampilkan yang diarsipkan</span>
        </label>
      </div>

      {tab === 'odp' ? (
        <Panel className="overflow-hidden">
          <div className="overflow-x-auto">
            <table className="w-full text-xs">
              <thead>
                <tr className="border-b border-[#E9E2F0] dark:border-[#2C2240] bg-[#FAF8FD] dark:bg-[#1E1730] text-[#766B83] dark:text-slate-400">
                  <th className="px-4 py-3 text-left font-semibold">Kode &amp; Nama ODP</th>
                  <th className="px-4 py-3 text-left font-semibold">Parent ODC</th>
                  <th className="px-4 py-3 text-left font-semibold">Lokasi &amp; Koordinat</th>
                  <th className="px-4 py-3 text-left font-semibold">Okupansi Port</th>
                  <th className="px-4 py-3 text-left font-semibold">Status</th>
                  <th className="px-4 py-3 text-right font-semibold">Aksi</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#F1ECF7] dark:divide-[#2C2240]/70">
                {odps.map((o) => {
                  const pct = o.port_capacity > 0 ? Math.min(100, Math.round((o.used_ports / o.port_capacity) * 100)) : 0;
                  return (
                    <tr key={o.id} className={`hover:bg-[#FAF8FD] dark:hover:bg-[#1F1833]/60 ${o.is_archived ? 'opacity-60' : ''}`}>
                      <td className="px-4 py-3">
                        <div className="font-mono font-bold text-[#9333EA] dark:text-[#C084FC]">{o.code}</div>
                        <div className="font-medium text-[#241B32] dark:text-slate-100">{o.name}</div>
                      </td>
                      <td className="px-4 py-3 font-mono">{o.odc_code ? `${o.odc_code} · ${o.odc_name}` : '-'}</td>
                      <td className="px-4 py-3">
                        <div>{o.area || '-'} · {o.address || '-'}</div>
                        <div className="text-[11px] font-mono text-[#766B83] dark:text-slate-400">
                          {o.latitude !== null && o.longitude !== null ? `${o.latitude}, ${o.longitude}` : 'Koordinat belum diisi'}
                        </div>
                      </td>
                      <td className="px-4 py-3 min-w-[160px]">
                        <div className="flex justify-between text-[11px] font-mono mb-1">
                          <span>{o.used_ports}/{o.port_capacity} terpakai</span>
                          <span className={o.available_ports === 0 ? 'text-[#DC2626] font-semibold' : 'text-[#16A34A]'}>
                            Sisa {o.available_ports}
                          </span>
                        </div>
                        <div className="h-1.5 rounded-full bg-[#EFEAF6] dark:bg-[#2C2240] overflow-hidden">
                          <div
                            className={`h-full rounded-full ${pct >= 100 ? 'bg-[#DC2626]' : pct >= 75 ? 'bg-[#F59E0B]' : 'bg-[#9333EA]'}`}
                            style={{ width: `${pct}%` }}
                          />
                        </div>
                      </td>
                      <td className="px-4 py-3">
                        <BillingStatusBadge status={o.is_archived ? 'inactive' : o.available_ports === 0 ? 'suspended' : o.status} />
                      </td>
                      <td className="px-4 py-3 text-right">
                        <div className="inline-flex items-center gap-1">
                          <Button variant="ghost" size="sm" onClick={() => setDetailOdpId(o.id)} title="Detail Pelanggan ODP">
                            <Eye className="h-3.5 w-3.5" />
                          </Button>
                          {canWrite && (
                            <>
                              <Button
                                variant="ghost"
                                size="sm"
                                onClick={() => {
                                  setErrorMsg('');
                                  setOdpForm({
                                    id: o.id,
                                    odc_id: o.odc_id ? String(o.odc_id) : '',
                                    code: o.code,
                                    name: o.name,
                                    address: o.address,
                                    area: o.area,
                                    latitude: o.latitude !== null ? String(o.latitude) : '',
                                    longitude: o.longitude !== null ? String(o.longitude) : '',
                                    port_capacity: o.port_capacity,
                                    description: o.description,
                                    status: o.status,
                                  });
                                  setOdpModal(true);
                                }}
                              >
                                <Edit3 className="h-3.5 w-3.5" />
                              </Button>
                              {o.is_archived ? (
                                <Button
                                  variant="ghost"
                                  size="sm"
                                  onClick={async () => {
                                    try {
                                      await apiFetch(`/api/billing/fiber/odps/${o.id}/restore`, { method: 'POST' });
                                      void queryClient.invalidateQueries({ queryKey: ['fiber-odps'] });
                                      toast({ title: 'ODP dipulihkan', variant: 'success' });
                                    } catch (err) {
                                      toast({
                                        title: 'Gagal memulihkan ODP',
                                        description: err instanceof Error ? err.message : 'Terjadi kesalahan server',
                                        variant: 'error',
                                      });
                                    }
                                  }}
                                  title="Pulihkan ODP"
                                >
                                  <ArchiveRestore className="h-3.5 w-3.5 text-[#16A34A]" />
                                </Button>
                              ) : (
                                <Button
                                  variant="ghost"
                                  size="sm"
                                  onClick={() => setConfirmDelete({ kind: 'odp', id: o.id, code: o.code })}
                                >
                                  <Trash2 className="h-3.5 w-3.5 text-[#DC2626]" />
                                </Button>
                              )}
                            </>
                          )}
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
          {odps.length === 0 && (
            <EmptyState
              title="Belum ada data ODP"
              description="Tambahkan ODP untuk memantau kapasitas port splitter dan menghubungkannya dengan pelanggan."
            />
          )}
        </Panel>
      ) : (
        <Panel className="overflow-hidden">
          <div className="overflow-x-auto">
            <table className="w-full text-xs">
              <thead>
                <tr className="border-b border-[#E9E2F0] dark:border-[#2C2240] bg-[#FAF8FD] dark:bg-[#1E1730] text-[#766B83] dark:text-slate-400">
                  <th className="px-4 py-3 text-left font-semibold">Kode &amp; Nama ODC</th>
                  <th className="px-4 py-3 text-left font-semibold">Wilayah &amp; Alamat</th>
                  <th className="px-4 py-3 text-left font-semibold">Koordinat</th>
                  <th className="px-4 py-3 text-right font-semibold">ODP / Pelanggan</th>
                  <th className="px-4 py-3 text-left font-semibold">Status</th>
                  <th className="px-4 py-3 text-right font-semibold">Aksi</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#F1ECF7] dark:divide-[#2C2240]/70">
                {odcs.map((o) => (
                  <tr key={o.id} className={`hover:bg-[#FAF8FD] dark:hover:bg-[#1F1833]/60 ${o.is_archived ? 'opacity-60' : ''}`}>
                    <td className="px-4 py-3">
                      <div className="font-mono font-bold text-[#EC4899] dark:text-[#F472B6]">{o.code}</div>
                      <div className="font-medium text-[#241B32] dark:text-slate-100">{o.name}</div>
                    </td>
                    <td className="px-4 py-3">
                      <div>{o.area || '-'}</div>
                      <div className="text-[11px] text-[#766B83] dark:text-slate-400">{o.address || '-'}</div>
                    </td>
                    <td className="px-4 py-3 font-mono text-[11px]">
                      {o.latitude !== null && o.longitude !== null ? `${o.latitude}, ${o.longitude}` : '-'}
                    </td>
                    <td className="px-4 py-3 text-right font-mono">
                      {o.odp_count} ODP · {o.customer_count} pelanggan
                    </td>
                    <td className="px-4 py-3">
                      <BillingStatusBadge status={o.is_archived ? 'inactive' : o.status} />
                    </td>
                    <td className="px-4 py-3 text-right">
                      {canWrite && (
                        <div className="inline-flex items-center gap-1">
                          <Button
                            variant="ghost"
                            size="sm"
                            onClick={() => {
                              setErrorMsg('');
                              setOdcForm({
                                id: o.id,
                                code: o.code,
                                name: o.name,
                                address: o.address,
                                area: o.area,
                                latitude: o.latitude !== null ? String(o.latitude) : '',
                                longitude: o.longitude !== null ? String(o.longitude) : '',
                                splitter_capacity: o.splitter_capacity,
                                description: o.description,
                                status: o.status,
                              });
                              setOdcModal(true);
                            }}
                          >
                            <Edit3 className="h-3.5 w-3.5" />
                          </Button>
                          {o.is_archived ? (
                            <Button
                              variant="ghost"
                              size="sm"
                              onClick={async () => {
                                try {
                                  await apiFetch(`/api/billing/fiber/odcs/${o.id}/restore`, { method: 'POST' });
                                  void queryClient.invalidateQueries({ queryKey: ['fiber-odcs'] });
                                  toast({ title: 'ODC dipulihkan', variant: 'success' });
                                } catch (err) {
                                  toast({
                                    title: 'Gagal memulihkan ODC',
                                    description: err instanceof Error ? err.message : 'Terjadi kesalahan server',
                                    variant: 'error',
                                  });
                                }
                              }}
                            >
                              <ArchiveRestore className="h-3.5 w-3.5 text-[#16A34A]" />
                            </Button>
                          ) : (
                            <Button
                              variant="ghost"
                              size="sm"
                              onClick={() => setConfirmDelete({ kind: 'odc', id: o.id, code: o.code })}
                            >
                              <Trash2 className="h-3.5 w-3.5 text-[#DC2626]" />
                            </Button>
                          )}
                        </div>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          {odcs.length === 0 && (
            <EmptyState
              title="Belum ada data ODC"
              description="Tambahkan ODC untuk mengelompokkan ODP distribusi jaringan fiber optik Anda."
            />
          )}
        </Panel>
      )}

      {/* ODP Detail Modal */}
      <Modal
        open={detailOdpId !== null && Boolean(odpDetail)}
        onClose={() => setDetailOdpId(null)}
        title={odpDetail ? `${odpDetail.code} — ${odpDetail.name}` : 'Detail ODP'}
        subtitle={
          odpDetail
            ? `Port Terpakai: ${odpDetail.used_ports}/${odpDetail.port_capacity} · Parent ODC: ${odpDetail.odc_code || '-'}`
            : undefined
        }
        size="lg"
      >
        {odpDetail && (
          <div className="max-h-72 overflow-y-auto border border-[#E9E2F0] dark:border-[#2C2240] rounded-xl">
            <table className="w-full text-xs">
              <thead className="bg-[#FAF8FD] dark:bg-[#1E1730] text-[#766B83] dark:text-slate-400">
                <tr>
                  <th className="p-2.5 text-left font-semibold">Pelanggan</th>
                  <th className="p-2.5 text-left font-semibold">Port ONT</th>
                  <th className="p-2.5 text-left font-semibold">PPPoE</th>
                  <th className="p-2.5 text-left font-semibold">Status</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#F1ECF7] dark:divide-[#2C2240]">
                {odpDetail.customers.map((c) => (
                  <tr key={c.id}>
                    <td className="p-2.5">
                      <button
                        onClick={() => {
                          setDetailOdpId(null);
                          openCustomerDetail(c.id);
                        }}
                        className="font-semibold text-[#9333EA] dark:text-[#C084FC] hover:underline cursor-pointer"
                      >
                        {c.full_name}
                      </button>
                      <div className="text-[11px] font-mono text-[#766B83] dark:text-slate-400">{c.customer_code}</div>
                    </td>
                    <td className="p-2.5 font-mono">{c.ont_port || '-'}</td>
                    <td className="p-2.5 font-mono">{c.pppoe_username || '-'}</td>
                    <td className="p-2.5"><BillingStatusBadge status={c.status} /></td>
                  </tr>
                ))}
                {odpDetail.customers.length === 0 && (
                  <tr><td colSpan={4} className="p-6 text-center text-[#766B83] dark:text-slate-400">Belum ada pelanggan terhubung ke ODP ini.</td></tr>
                )}
              </tbody>
            </table>
          </div>
        )}
      </Modal>

      {/* ODC Modal */}
      <Modal
        open={odcModal}
        onClose={() => setOdcModal(false)}
        title={odcForm.id ? 'Edit ODC' : 'Tambah ODC Baru'}
        subtitle="Optical Distribution Cabinet"
      >
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs">
          <div><label className="block mb-1 font-semibold">Kode ODC *</label><Input value={odcForm.code} onChange={(e) => setOdcForm({ ...odcForm, code: e.target.value })} /></div>
          <div><label className="block mb-1 font-semibold">Nama ODC *</label><Input value={odcForm.name} onChange={(e) => setOdcForm({ ...odcForm, name: e.target.value })} placeholder="ODC Pasar Baru" /></div>
          <div><label className="block mb-1 font-semibold">Wilayah / Area</label><Input value={odcForm.area} onChange={(e) => setOdcForm({ ...odcForm, area: e.target.value })} /></div>
          <div><label className="block mb-1 font-semibold">Kapasitas Splitter</label><Input type="number" min={1} value={odcForm.splitter_capacity} onChange={(e) => setOdcForm({ ...odcForm, splitter_capacity: Number(e.target.value) })} /></div>
          <div><label className="block mb-1 font-semibold">Latitude</label><Input value={odcForm.latitude} onChange={(e) => setOdcForm({ ...odcForm, latitude: e.target.value })} placeholder="-6.348054" /></div>
          <div><label className="block mb-1 font-semibold">Longitude</label><Input value={odcForm.longitude} onChange={(e) => setOdcForm({ ...odcForm, longitude: e.target.value })} placeholder="106.275961" /></div>
          <div className="sm:col-span-2 flex items-center justify-between gap-2 rounded-xl border border-[#E9E2F0] dark:border-[#2C2240] bg-[#FAF8FD] dark:bg-[#1E1730] px-3 py-2">
            <span className="text-[11px] text-[#766B83] dark:text-slate-400">Pilih titik ODC di peta interaktif</span>
            <Button type="button" variant="secondary" size="sm" onClick={() => setMapPickerTarget('odc')}>
              <MapPin className="h-3.5 w-3.5 text-[#9333EA]" />
              Cari Lokasi di Maps
            </Button>
          </div>
          <div className="sm:col-span-2"><label className="block mb-1 font-semibold">Alamat Lokasi</label><Input value={odcForm.address} onChange={(e) => setOdcForm({ ...odcForm, address: e.target.value })} /></div>
          <div>
            <label className="block mb-1 font-semibold">Status</label>
            <Select value={odcForm.status} onChange={(e) => setOdcForm({ ...odcForm, status: e.target.value })}>
              <option value="active">Aktif</option>
              <option value="maintenance">Maintenance</option>
              <option value="inactive">Nonaktif</option>
            </Select>
          </div>
          <div><label className="block mb-1 font-semibold">Keterangan</label><Input value={odcForm.description} onChange={(e) => setOdcForm({ ...odcForm, description: e.target.value })} /></div>
        </div>
        <div className="flex justify-end gap-2 pt-4 mt-4 border-t border-[#E9E2F0] dark:border-[#2C2240]">
          <Button variant="ghost" size="sm" onClick={() => setOdcModal(false)}>Batal</Button>
          <Button size="sm" onClick={() => saveOdcMutation.mutate()} disabled={saveOdcMutation.isPending}>
            {saveOdcMutation.isPending ? 'Menyimpan...' : 'Simpan ODC'}
          </Button>
        </div>
      </Modal>

      {/* ODP Modal */}
      <Modal
        open={odpModal}
        onClose={() => setOdpModal(false)}
        title={odpForm.id ? 'Edit ODP' : 'Tambah ODP Baru'}
        subtitle="Optical Distribution Point"
      >
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs">
          <div>
            <label className="block mb-1 font-semibold">Parent ODC</label>
            <Select value={odpForm.odc_id} onChange={(e) => setOdpForm({ ...odpForm, odc_id: e.target.value })}>
              <option value="">-- Tanpa Parent ODC --</option>
              {odcs.filter((o) => !o.is_archived).map((o) => (
                <option key={o.id} value={o.id}>{o.code} — {o.name}</option>
              ))}
            </Select>
          </div>
          <div><label className="block mb-1 font-semibold">Kapasitas Port</label><Input type="number" min={1} value={odpForm.port_capacity} onChange={(e) => setOdpForm({ ...odpForm, port_capacity: Number(e.target.value) })} /></div>
          <div><label className="block mb-1 font-semibold">Kode ODP *</label><Input value={odpForm.code} onChange={(e) => setOdpForm({ ...odpForm, code: e.target.value })} /></div>
          <div><label className="block mb-1 font-semibold">Nama ODP *</label><Input value={odpForm.name} onChange={(e) => setOdpForm({ ...odpForm, name: e.target.value })} placeholder="ODP Tiang 04" /></div>
          <div><label className="block mb-1 font-semibold">Latitude</label><Input value={odpForm.latitude} onChange={(e) => setOdpForm({ ...odpForm, latitude: e.target.value })} /></div>
          <div><label className="block mb-1 font-semibold">Longitude</label><Input value={odpForm.longitude} onChange={(e) => setOdpForm({ ...odpForm, longitude: e.target.value })} /></div>
          <div className="sm:col-span-2 flex items-center justify-between gap-2 rounded-xl border border-[#E9E2F0] dark:border-[#2C2240] bg-[#FAF8FD] dark:bg-[#1E1730] px-3 py-2">
            <span className="text-[11px] text-[#766B83] dark:text-slate-400">Pilih titik ODP di peta interaktif</span>
            <Button type="button" variant="secondary" size="sm" onClick={() => setMapPickerTarget('odp')}>
              <MapPin className="h-3.5 w-3.5 text-[#9333EA]" />
              Cari Lokasi di Maps
            </Button>
          </div>
          <div><label className="block mb-1 font-semibold">Wilayah / Area</label><Input value={odpForm.area} onChange={(e) => setOdpForm({ ...odpForm, area: e.target.value })} /></div>
          <div>
            <label className="block mb-1 font-semibold">Status</label>
            <Select value={odpForm.status} onChange={(e) => setOdpForm({ ...odpForm, status: e.target.value })}>
              <option value="active">Aktif</option>
              <option value="full">Penuh</option>
              <option value="maintenance">Maintenance</option>
              <option value="inactive">Nonaktif</option>
            </Select>
          </div>
          <div className="sm:col-span-2"><label className="block mb-1 font-semibold">Alamat Lokasi</label><Input value={odpForm.address} onChange={(e) => setOdpForm({ ...odpForm, address: e.target.value })} /></div>
          <div className="sm:col-span-2"><label className="block mb-1 font-semibold">Keterangan</label><Input value={odpForm.description} onChange={(e) => setOdpForm({ ...odpForm, description: e.target.value })} /></div>
        </div>
        <div className="flex justify-end gap-2 pt-4 mt-4 border-t border-[#E9E2F0] dark:border-[#2C2240]">
          <Button variant="ghost" size="sm" onClick={() => setOdpModal(false)}>Batal</Button>
          <Button size="sm" onClick={() => saveOdpMutation.mutate()} disabled={saveOdpMutation.isPending}>
            {saveOdpMutation.isPending ? 'Menyimpan...' : 'Simpan ODP'}
          </Button>
        </div>
      </Modal>

      <ConfirmDialog
        open={Boolean(confirmDelete)}
        onClose={() => setConfirmDelete(null)}
        onConfirm={() => {
          if (!confirmDelete) return;
          if (confirmDelete.kind === 'odp') deleteOdpMutation.mutate(confirmDelete.id);
          else deleteOdcMutation.mutate(confirmDelete.id);
        }}
        title={confirmDelete?.kind === 'odp' ? 'Hapus / Arsipkan ODP' : 'Hapus / Arsipkan ODC'}
        description={`Yakin ingin menghapus atau mengarsipkan ${confirmDelete?.code || ''}?`}
        confirmLabel="Ya, Lanjutkan"
        loading={deleteOdpMutation.isPending || deleteOdcMutation.isPending}
      />

      <MapCoordinatePickerModal
        open={mapPickerTarget !== null}
        onClose={() => setMapPickerTarget(null)}
        title={mapPickerTarget === 'odc' ? 'Cari Lokasi ODC di Maps' : 'Cari Lokasi ODP di Maps'}
        initialLat={mapPickerTarget === 'odc' ? odcForm.latitude : odpForm.latitude}
        initialLng={mapPickerTarget === 'odc' ? odcForm.longitude : odpForm.longitude}
        initialQuery={
          mapPickerTarget === 'odc'
            ? odcForm.address || odcForm.area || odcForm.name
            : odpForm.address || odpForm.area || odpForm.name
        }
        onConfirm={({ lat, lng }) => {
          if (mapPickerTarget === 'odc') {
            setOdcForm((prev) => ({ ...prev, latitude: lat, longitude: lng }));
          } else if (mapPickerTarget === 'odp') {
            setOdpForm((prev) => ({ ...prev, latitude: lat, longitude: lng }));
          }
        }}
      />
    </div>
  );
}
