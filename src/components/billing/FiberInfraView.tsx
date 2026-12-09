import React, { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { ArchiveRestore, Edit3, Eye, MapPin, Network, Plus, Server, Trash2 } from 'lucide-react';
import { apiFetch } from '../../lib/api';
import { useAppStore } from '../../store/authStore';
import { Button, EmptyState, Input, Panel, Select } from '../ui';
import { BillingStatusBadge } from './BillingStatus';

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
  const user = useAppStore((s) => s.user);
  const setActiveNav = useAppStore((s) => s.setActiveNav);
  const openCustomerDetail = useAppStore((s) => s.openCustomerDetail);
  const canWrite = user?.roles.includes('super_admin') || user?.permissions.includes('customers:write');

  const [tab, setTab] = useState<'odp' | 'odc'>('odp');
  const [includeArchived, setIncludeArchived] = useState(false);
  const [notice, setNotice] = useState('');
  const [errorMsg, setErrorMsg] = useState('');
  const [detailOdpId, setDetailOdpId] = useState<number | null>(null);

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
    mutationFn: () =>
      odcForm.id
        ? apiFetch(`/api/billing/fiber/odcs/${odcForm.id}`, { method: 'PUT', body: JSON.stringify(odcForm) })
        : apiFetch('/api/billing/fiber/odcs', { method: 'POST', body: JSON.stringify(odcForm) }),
    onSuccess: () => {
      setOdcModal(false);
      setErrorMsg('');
      setNotice('Data ODC berhasil disimpan.');
      void queryClient.invalidateQueries({ queryKey: ['fiber-odcs'] });
      void queryClient.invalidateQueries({ queryKey: ['fiber-map-data'] });
    },
    onError: (err) => setErrorMsg(err instanceof Error ? err.message : 'Gagal menyimpan ODC'),
  });

  const saveOdpMutation = useMutation({
    mutationFn: () =>
      odpForm.id
        ? apiFetch(`/api/billing/fiber/odps/${odpForm.id}`, { method: 'PUT', body: JSON.stringify(odpForm) })
        : apiFetch('/api/billing/fiber/odps', { method: 'POST', body: JSON.stringify(odpForm) }),
    onSuccess: () => {
      setOdpModal(false);
      setErrorMsg('');
      setNotice('Data ODP berhasil disimpan.');
      void queryClient.invalidateQueries({ queryKey: ['fiber-odps'] });
      void queryClient.invalidateQueries({ queryKey: ['fiber-odcs'] });
      void queryClient.invalidateQueries({ queryKey: ['fiber-map-data'] });
    },
    onError: (err) => setErrorMsg(err instanceof Error ? err.message : 'Gagal menyimpan ODP'),
  });

  const deleteOdcMutation = useMutation({
    mutationFn: (id: number) => apiFetch<{ message: string }>(`/api/billing/fiber/odcs/${id}`, { method: 'DELETE' }),
    onSuccess: (res) => {
      setNotice(res.message || 'ODC diperbarui.');
      void queryClient.invalidateQueries({ queryKey: ['fiber-odcs'] });
    },
  });

  const deleteOdpMutation = useMutation({
    mutationFn: (id: number) => apiFetch<{ message: string }>(`/api/billing/fiber/odps/${id}`, { method: 'DELETE' }),
    onSuccess: (res) => {
      setNotice(res.message || 'ODP diperbarui.');
      void queryClient.invalidateQueries({ queryKey: ['fiber-odps'] });
    },
  });

  const totalPorts = odps.filter((o) => !o.is_archived).reduce((acc, o) => acc + Number(o.port_capacity || 0), 0);
  const usedPorts = odps.filter((o) => !o.is_archived).reduce((acc, o) => acc + Number(o.used_ports || 0), 0);

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4">
        <div>
          <h1 className="text-xl font-bold">Infrastruktur Fiber Optik (ODC &amp; ODP)</h1>
          <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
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

      {notice && (
        <div className="rounded-lg border border-emerald-300 dark:border-emerald-800 bg-emerald-50 dark:bg-emerald-950/30 px-4 py-2.5 text-xs flex justify-between">
          <span>{notice}</span>
          <button onClick={() => setNotice('')} className="underline cursor-pointer">Tutup</button>
        </div>
      )}
      {errorMsg && (
        <div className="rounded-lg border border-red-300 dark:border-red-900 bg-red-50 dark:bg-red-950/30 px-4 py-2.5 text-xs">
          {errorMsg}
        </div>
      )}

      {/* Summary KPIs */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
        <Panel className="p-4">
          <div className="text-xs text-slate-500">Total ODC Aktif</div>
          <div className="mt-1 text-2xl font-bold font-mono tabular-nums">{odcs.filter((o) => !o.is_archived).length}</div>
        </Panel>
        <Panel className="p-4">
          <div className="text-xs text-slate-500">Total ODP Aktif</div>
          <div className="mt-1 text-2xl font-bold font-mono tabular-nums">{odps.filter((o) => !o.is_archived).length}</div>
        </Panel>
        <Panel className="p-4">
          <div className="text-xs text-slate-500">Port Terpakai / Kapasitas</div>
          <div className="mt-1 text-2xl font-bold font-mono tabular-nums text-sky-600 dark:text-sky-400">
            {usedPorts} / {totalPorts}
          </div>
        </Panel>
        <Panel className="p-4">
          <div className="text-xs text-slate-500">Sisa Port Tersedia</div>
          <div className="mt-1 text-2xl font-bold font-mono tabular-nums text-emerald-600 dark:text-emerald-400">
            {Math.max(0, totalPorts - usedPorts)}
          </div>
        </Panel>
      </div>

      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="inline-flex rounded-md border border-slate-200 dark:border-slate-800 p-0.5 bg-white dark:bg-[#0F172A] text-xs">
          <button
            onClick={() => setTab('odp')}
            className={`px-3 py-1.5 rounded font-medium cursor-pointer ${
              tab === 'odp' ? 'bg-sky-600 text-white' : 'text-slate-600 dark:text-slate-300'
            }`}
          >
            <Network className="h-3.5 w-3.5 inline mr-1.5" />
            Daftar ODP ({odps.length})
          </button>
          <button
            onClick={() => setTab('odc')}
            className={`px-3 py-1.5 rounded font-medium cursor-pointer ${
              tab === 'odc' ? 'bg-sky-600 text-white' : 'text-slate-600 dark:text-slate-300'
            }`}
          >
            <Server className="h-3.5 w-3.5 inline mr-1.5" />
            Daftar ODC ({odcs.length})
          </button>
        </div>

        <label className="inline-flex items-center gap-2 text-xs cursor-pointer">
          <input
            type="checkbox"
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
                <tr className="border-b border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-900/50 text-slate-500">
                  <th className="px-4 py-3 text-left font-medium">Kode &amp; Nama ODP</th>
                  <th className="px-4 py-3 text-left font-medium">Parent ODC</th>
                  <th className="px-4 py-3 text-left font-medium">Lokasi &amp; Koordinat</th>
                  <th className="px-4 py-3 text-left font-medium">Okupansi Port</th>
                  <th className="px-4 py-3 text-left font-medium">Status</th>
                  <th className="px-4 py-3 text-right font-medium">Aksi</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-slate-800/70">
                {odps.map((o) => {
                  const pct = o.port_capacity > 0 ? Math.min(100, Math.round((o.used_ports / o.port_capacity) * 100)) : 0;
                  return (
                    <tr key={o.id} className={o.is_archived ? 'opacity-60' : ''}>
                      <td className="px-4 py-3">
                        <div className="font-mono font-bold text-sky-600 dark:text-sky-400">{o.code}</div>
                        <div className="font-medium">{o.name}</div>
                      </td>
                      <td className="px-4 py-3 font-mono">{o.odc_code ? `${o.odc_code} · ${o.odc_name}` : '-'}</td>
                      <td className="px-4 py-3">
                        <div>{o.area || '-'} · {o.address || '-'}</div>
                        <div className="text-[11px] font-mono text-slate-500">
                          {o.latitude !== null && o.longitude !== null ? `${o.latitude}, ${o.longitude}` : 'Koordinat belum diisi'}
                        </div>
                      </td>
                      <td className="px-4 py-3 min-w-[160px]">
                        <div className="flex justify-between text-[11px] font-mono mb-1">
                          <span>{o.used_ports}/{o.port_capacity} terpakai</span>
                          <span className={o.available_ports === 0 ? 'text-red-500 font-semibold' : 'text-emerald-600'}>
                            Sisa {o.available_ports}
                          </span>
                        </div>
                        <div className="h-1.5 rounded-full bg-slate-200 dark:bg-slate-800 overflow-hidden">
                          <div
                            className={`h-full ${pct >= 100 ? 'bg-red-500' : pct >= 75 ? 'bg-amber-500' : 'bg-emerald-500'}`}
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
                                    await apiFetch(`/api/billing/fiber/odps/${o.id}/restore`, { method: 'POST' });
                                    void queryClient.invalidateQueries({ queryKey: ['fiber-odps'] });
                                  }}
                                  title="Pulihkan ODP"
                                >
                                  <ArchiveRestore className="h-3.5 w-3.5 text-emerald-500" />
                                </Button>
                              ) : (
                                <Button
                                  variant="ghost"
                                  size="sm"
                                  onClick={() => {
                                    if (window.confirm(`Hapus / arsipkan ODP ${o.code}?`)) {
                                      deleteOdpMutation.mutate(o.id);
                                    }
                                  }}
                                >
                                  <Trash2 className="h-3.5 w-3.5 text-red-500" />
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
                <tr className="border-b border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-900/50 text-slate-500">
                  <th className="px-4 py-3 text-left font-medium">Kode &amp; Nama ODC</th>
                  <th className="px-4 py-3 text-left font-medium">Wilayah &amp; Alamat</th>
                  <th className="px-4 py-3 text-left font-medium">Koordinat</th>
                  <th className="px-4 py-3 text-right font-medium">ODP / Pelanggan</th>
                  <th className="px-4 py-3 text-left font-medium">Status</th>
                  <th className="px-4 py-3 text-right font-medium">Aksi</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-slate-800/70">
                {odcs.map((o) => (
                  <tr key={o.id} className={o.is_archived ? 'opacity-60' : ''}>
                    <td className="px-4 py-3">
                      <div className="font-mono font-bold text-indigo-600 dark:text-indigo-400">{o.code}</div>
                      <div className="font-medium">{o.name}</div>
                    </td>
                    <td className="px-4 py-3">
                      <div>{o.area || '-'}</div>
                      <div className="text-[11px] text-slate-500">{o.address || '-'}</div>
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
                                await apiFetch(`/api/billing/fiber/odcs/${o.id}/restore`, { method: 'POST' });
                                void queryClient.invalidateQueries({ queryKey: ['fiber-odcs'] });
                              }}
                            >
                              <ArchiveRestore className="h-3.5 w-3.5 text-emerald-500" />
                            </Button>
                          ) : (
                            <Button
                              variant="ghost"
                              size="sm"
                              onClick={() => {
                                if (window.confirm(`Hapus / arsipkan ODC ${o.code}?`)) {
                                  deleteOdcMutation.mutate(o.id);
                                }
                              }}
                            >
                              <Trash2 className="h-3.5 w-3.5 text-red-500" />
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
      {detailOdpId !== null && odpDetail && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4 overflow-y-auto">
          <Panel className="w-full max-w-2xl p-6 space-y-4">
            <div className="flex items-center justify-between">
              <div>
                <h3 className="text-base font-bold">{odpDetail.code} — {odpDetail.name}</h3>
                <div className="text-xs text-slate-500 font-mono">
                  Port Terpakai: {odpDetail.used_ports}/{odpDetail.port_capacity} · Parent ODC: {odpDetail.odc_code || '-'}
                </div>
              </div>
              <button onClick={() => setDetailOdpId(null)} className="text-xs text-slate-500 cursor-pointer">Tutup</button>
            </div>
            <div className="max-h-72 overflow-y-auto border border-slate-200 dark:border-slate-800 rounded">
              <table className="w-full text-xs">
                <thead className="bg-slate-50 dark:bg-slate-900 text-slate-500">
                  <tr>
                    <th className="p-2.5 text-left">Pelanggan</th>
                    <th className="p-2.5 text-left">Port ONT</th>
                    <th className="p-2.5 text-left">PPPoE</th>
                    <th className="p-2.5 text-left">Status</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                  {odpDetail.customers.map((c) => (
                    <tr key={c.id}>
                      <td className="p-2.5">
                        <button
                          onClick={() => {
                            setDetailOdpId(null);
                            openCustomerDetail(c.id);
                          }}
                          className="font-semibold text-sky-600 dark:text-sky-400 hover:underline cursor-pointer"
                        >
                          {c.full_name}
                        </button>
                        <div className="text-[11px] font-mono text-slate-500">{c.customer_code}</div>
                      </td>
                      <td className="p-2.5 font-mono">{c.ont_port || '-'}</td>
                      <td className="p-2.5 font-mono">{c.pppoe_username || '-'}</td>
                      <td className="p-2.5"><BillingStatusBadge status={c.status} /></td>
                    </tr>
                  ))}
                  {odpDetail.customers.length === 0 && (
                    <tr><td colSpan={4} className="p-6 text-center text-slate-500">Belum ada pelanggan terhubung ke ODP ini.</td></tr>
                  )}
                </tbody>
              </table>
            </div>
          </Panel>
        </div>
      )}

      {/* ODC Modal */}
      {odcModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4 overflow-y-auto">
          <Panel className="w-full max-w-lg p-6 space-y-4">
            <div className="flex items-center justify-between">
              <h3 className="text-base font-bold">{odcForm.id ? 'Edit ODC' : 'Tambah ODC Baru'}</h3>
              <button onClick={() => setOdcModal(false)} className="text-xs text-slate-500 cursor-pointer">Tutup</button>
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs">
              <div><label className="block mb-1 font-medium">Kode ODC *</label><Input value={odcForm.code} onChange={(e) => setOdcForm({ ...odcForm, code: e.target.value })} /></div>
              <div><label className="block mb-1 font-medium">Nama ODC *</label><Input value={odcForm.name} onChange={(e) => setOdcForm({ ...odcForm, name: e.target.value })} placeholder="ODC Pasar Baru" /></div>
              <div><label className="block mb-1 font-medium">Wilayah / Area</label><Input value={odcForm.area} onChange={(e) => setOdcForm({ ...odcForm, area: e.target.value })} /></div>
              <div><label className="block mb-1 font-medium">Kapasitas Splitter</label><Input type="number" min={1} value={odcForm.splitter_capacity} onChange={(e) => setOdcForm({ ...odcForm, splitter_capacity: Number(e.target.value) })} /></div>
              <div><label className="block mb-1 font-medium">Latitude</label><Input value={odcForm.latitude} onChange={(e) => setOdcForm({ ...odcForm, latitude: e.target.value })} placeholder="-6.348054" /></div>
              <div><label className="block mb-1 font-medium">Longitude</label><Input value={odcForm.longitude} onChange={(e) => setOdcForm({ ...odcForm, longitude: e.target.value })} placeholder="106.275961" /></div>
              <div className="sm:col-span-2"><label className="block mb-1 font-medium">Alamat Lokasi</label><Input value={odcForm.address} onChange={(e) => setOdcForm({ ...odcForm, address: e.target.value })} /></div>
              <div>
                <label className="block mb-1 font-medium">Status</label>
                <Select value={odcForm.status} onChange={(e) => setOdcForm({ ...odcForm, status: e.target.value })}>
                  <option value="active">Aktif</option>
                  <option value="maintenance">Maintenance</option>
                  <option value="inactive">Nonaktif</option>
                </Select>
              </div>
              <div><label className="block mb-1 font-medium">Keterangan</label><Input value={odcForm.description} onChange={(e) => setOdcForm({ ...odcForm, description: e.target.value })} /></div>
            </div>
            <div className="flex justify-end gap-2 pt-2">
              <Button variant="secondary" size="sm" onClick={() => setOdcModal(false)}>Batal</Button>
              <Button size="sm" onClick={() => saveOdcMutation.mutate()} disabled={saveOdcMutation.isPending}>
                {saveOdcMutation.isPending ? 'Menyimpan...' : 'Simpan ODC'}
              </Button>
            </div>
          </Panel>
        </div>
      )}

      {/* ODP Modal */}
      {odpModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4 overflow-y-auto">
          <Panel className="w-full max-w-lg p-6 space-y-4">
            <div className="flex items-center justify-between">
              <h3 className="text-base font-bold">{odpForm.id ? 'Edit ODP' : 'Tambah ODP Baru'}</h3>
              <button onClick={() => setOdpModal(false)} className="text-xs text-slate-500 cursor-pointer">Tutup</button>
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs">
              <div>
                <label className="block mb-1 font-medium">Parent ODC</label>
                <Select value={odpForm.odc_id} onChange={(e) => setOdpForm({ ...odpForm, odc_id: e.target.value })}>
                  <option value="">-- Tanpa Parent ODC --</option>
                  {odcs.filter((o) => !o.is_archived).map((o) => (
                    <option key={o.id} value={o.id}>{o.code} — {o.name}</option>
                  ))}
                </Select>
              </div>
              <div><label className="block mb-1 font-medium">Kapasitas Port</label><Input type="number" min={1} value={odpForm.port_capacity} onChange={(e) => setOdpForm({ ...odpForm, port_capacity: Number(e.target.value) })} /></div>
              <div><label className="block mb-1 font-medium">Kode ODP *</label><Input value={odpForm.code} onChange={(e) => setOdpForm({ ...odpForm, code: e.target.value })} /></div>
              <div><label className="block mb-1 font-medium">Nama ODP *</label><Input value={odpForm.name} onChange={(e) => setOdpForm({ ...odpForm, name: e.target.value })} placeholder="ODP Tiang 04" /></div>
              <div><label className="block mb-1 font-medium">Latitude</label><Input value={odpForm.latitude} onChange={(e) => setOdpForm({ ...odpForm, latitude: e.target.value })} /></div>
              <div><label className="block mb-1 font-medium">Longitude</label><Input value={odpForm.longitude} onChange={(e) => setOdpForm({ ...odpForm, longitude: e.target.value })} /></div>
              <div><label className="block mb-1 font-medium">Wilayah / Area</label><Input value={odpForm.area} onChange={(e) => setOdpForm({ ...odpForm, area: e.target.value })} /></div>
              <div>
                <label className="block mb-1 font-medium">Status</label>
                <Select value={odpForm.status} onChange={(e) => setOdpForm({ ...odpForm, status: e.target.value })}>
                  <option value="active">Aktif</option>
                  <option value="full">Penuh</option>
                  <option value="maintenance">Maintenance</option>
                  <option value="inactive">Nonaktif</option>
                </Select>
              </div>
              <div className="sm:col-span-2"><label className="block mb-1 font-medium">Alamat Lokasi</label><Input value={odpForm.address} onChange={(e) => setOdpForm({ ...odpForm, address: e.target.value })} /></div>
              <div className="sm:col-span-2"><label className="block mb-1 font-medium">Keterangan</label><Input value={odpForm.description} onChange={(e) => setOdpForm({ ...odpForm, description: e.target.value })} /></div>
            </div>
            <div className="flex justify-end gap-2 pt-2">
              <Button variant="secondary" size="sm" onClick={() => setOdpModal(false)}>Batal</Button>
              <Button size="sm" onClick={() => saveOdpMutation.mutate()} disabled={saveOdpMutation.isPending}>
                {saveOdpMutation.isPending ? 'Menyimpan...' : 'Simpan ODP'}
              </Button>
            </div>
          </Panel>
        </div>
      )}
    </div>
  );
}
