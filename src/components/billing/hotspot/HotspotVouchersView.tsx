import React, { useEffect, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  Download,
  Edit2,
  Eye,
  EyeOff,
  Printer,
  QrCode,
  RefreshCw,
  RotateCcw,
  ShieldCheck,
  ShieldOff,
  Ticket,
  Trash2,
} from 'lucide-react';
import { apiFetch } from '../../../lib/api';
import { useAppStore } from '../../../store/authStore';
import {
  Button,
  ConfirmDialog,
  EmptyState,
  Input,
  Modal,
  Pagination,
  Panel,
  SearchField,
  Select,
  Tabs,
  useToast,
} from '../../ui';
import {
  buildVoucherQrUrl,
  formatBytes,
  formatDateTimeId,
  formatRp,
  HotspotStatusBadge,
  isSingleCodeVoucher,
  useHasPermission,
  useHotspotRouters,
  VoucherPrintSheetModal,
  VoucherQrCanvas,
  type HotspotProfileItem,
  type HotspotSettingsItem,
  type HotspotVoucherItem,
} from './HotspotShared';

interface VouchersResponse {
  items: HotspotVoucherItem[];
  total: number;
  page: number;
  pageSize: number;
  counts: Record<string, number>;
}

export function HotspotVouchersView() {
  const { toast } = useToast();
  const qc = useQueryClient();
  const token = useAppStore((s) => s.token);
  const setActiveNav = useAppStore((s) => s.setActiveNav);
  const canEdit = useHasPermission('hotspot:vouchers');
  const { data: routers = [] } = useHotspotRouters();

  const [routerId, setRouterId] = useState<string>('all');
  const [statusTab, setStatusTab] = useState<string>('all');
  const [profileFilter, setProfileFilter] = useState<string>('all');
  const [search, setSearch] = useState('');
  const [page, setPage] = useState(1);
  const [showPass, setShowPass] = useState(false);
  const [selectedIds, setSelectedIds] = useState<number[]>([]);

  const { data: profiles = [] } = useQuery({
    queryKey: ['billing', 'hotspot', 'profiles', routerId],
    queryFn: () =>
      apiFetch<HotspotProfileItem[]>(
        `/api/billing/hotspot/profiles${routerId !== 'all' ? `?routerId=${routerId}` : ''}`
      ),
  });

  const { data: settingsData } = useQuery({
    queryKey: ['billing', 'hotspot', 'settings', routerId],
    queryFn: () =>
      apiFetch<{ settings: HotspotSettingsItem | null }>(
        `/api/billing/hotspot/settings${routerId !== 'all' ? `?routerId=${routerId}` : ''}`
      ),
  });

  const { data, isLoading } = useQuery({
    queryKey: ['billing', 'hotspot', 'vouchers', routerId, statusTab, profileFilter, search, page],
    queryFn: () =>
      apiFetch<VouchersResponse>(
        `/api/billing/hotspot/vouchers?routerId=${routerId}&status=${statusTab}&profile=${encodeURIComponent(profileFilter)}&search=${encodeURIComponent(search)}&page=${page}&pageSize=50`
      ),
  });

  const [detailTarget, setDetailTarget] = useState<HotspotVoucherItem | null>(null);
  const [editTarget, setEditTarget] = useState<HotspotVoucherItem | null>(null);
  const [editForm, setEditForm] = useState({ password: '', profile_name: 'default', comment: '', selling_price: 0 });
  const [deleteTarget, setDeleteTarget] = useState<HotspotVoucherItem | null>(null);
  const [bulkDeleteOpen, setBulkDeleteOpen] = useState(false);
  const [printVouchers, setPrintVouchers] = useState<HotspotVoucherItem[] | null>(null);

  useEffect(() => {
    setSelectedIds([]);
  }, [routerId, statusTab, profileFilter, page]);

  const syncMut = useMutation({
    mutationFn: () =>
      apiFetch<{ synced: number }>('/api/billing/hotspot/users/sync', {
        method: 'POST',
        body: JSON.stringify({ router_id: routerId !== 'all' ? Number(routerId) : undefined }),
      }),
    onSuccess: (res) => {
      toast({ tone: 'success', title: 'Sinkron Selesai', message: `${res.synced} user/voucher disinkronkan dari MikroTik.` });
      void qc.invalidateQueries({ queryKey: ['billing', 'hotspot'] });
    },
    onError: (err) => toast({ tone: 'error', title: 'Gagal Sinkron', message: (err as Error).message }),
  });

  const editMut = useMutation({
    mutationFn: () =>
      apiFetch(`/api/billing/hotspot/vouchers/${editTarget?.id}`, {
        method: 'PUT',
        body: JSON.stringify(editForm),
      }),
    onSuccess: () => {
      toast({ tone: 'success', title: 'Voucher Diperbarui' });
      setEditTarget(null);
      void qc.invalidateQueries({ queryKey: ['billing', 'hotspot'] });
    },
    onError: (err) => toast({ tone: 'error', title: 'Gagal Update', message: (err as Error).message }),
  });

  const toggleMut = useMutation({
    mutationFn: ({ id, disabled }: { id: number; disabled: boolean }) =>
      apiFetch(`/api/billing/hotspot/vouchers/${id}/toggle`, {
        method: 'POST',
        body: JSON.stringify({ disabled }),
      }),
    onSuccess: () => {
      toast({ tone: 'success', title: 'Status Voucher Diperbarui' });
      void qc.invalidateQueries({ queryKey: ['billing', 'hotspot'] });
    },
    onError: (err) => toast({ tone: 'error', title: 'Gagal Ubah Status', message: (err as Error).message }),
  });

  const resetMut = useMutation({
    mutationFn: (id: number) =>
      apiFetch(`/api/billing/hotspot/vouchers/${id}/reset`, { method: 'POST', body: JSON.stringify({}) }),
    onSuccess: () => {
      toast({ tone: 'success', title: 'Voucher Direset', message: 'Status & counter voucher kembali tersedia.' });
      void qc.invalidateQueries({ queryKey: ['billing', 'hotspot'] });
    },
    onError: (err) => toast({ tone: 'error', title: 'Gagal Reset', message: (err as Error).message }),
  });

  const deleteMut = useMutation({
    mutationFn: (id: number) => apiFetch(`/api/billing/hotspot/vouchers/${id}`, { method: 'DELETE' }),
    onSuccess: () => {
      toast({ tone: 'success', title: 'Voucher Dihapus' });
      setDeleteTarget(null);
      void qc.invalidateQueries({ queryKey: ['billing', 'hotspot'] });
    },
    onError: (err) => toast({ tone: 'error', title: 'Gagal Menghapus', message: (err as Error).message }),
  });

  const bulkDeleteMut = useMutation({
    mutationFn: (ids: number[]) =>
      apiFetch<{ deleted: number }>('/api/billing/hotspot/vouchers/bulk-delete', {
        method: 'POST',
        body: JSON.stringify({ ids }),
      }),
    onSuccess: (res) => {
      toast({ tone: 'success', title: 'Hapus Massal Selesai', message: `${res.deleted} voucher dihapus.` });
      setBulkDeleteOpen(false);
      setSelectedIds([]);
      void qc.invalidateQueries({ queryKey: ['billing', 'hotspot'] });
    },
    onError: (err) => toast({ tone: 'error', title: 'Gagal Hapus Massal', message: (err as Error).message }),
  });

  const handleExport = async (format: 'csv' | 'xlsx') => {
    const url = `/api/billing/hotspot/vouchers/export?format=${format}&routerId=${routerId}&status=${statusTab}&profile=${encodeURIComponent(profileFilter)}`;
    const res = await fetch(url, { headers: token ? { Authorization: `Bearer ${token}` } : {} });
    if (!res.ok) {
      toast({ tone: 'error', title: 'Gagal Ekspor', message: `HTTP ${res.status}` });
      return;
    }
    const blob = await res.blob();
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = `voucher-hotspot.${format}`;
    a.click();
    URL.revokeObjectURL(a.href);
  };

  const items = data?.items || [];
  const counts = data?.counts || {};
  const allVisibleSelected = items.length > 0 && items.every((v) => selectedIds.includes(v.id));

  const toggleAll = () => {
    if (allVisibleSelected) setSelectedIds([]);
    else setSelectedIds(items.map((v) => v.id));
  };

  const handleBulkPrint = () => {
    const selected = items.filter((v) => selectedIds.includes(v.id));
    if (selected.length > 0) setPrintVouchers(selected);
  };

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-lg font-display font-bold text-[#241B32] dark:text-[#F4EFFA]">
            Daftar Voucher Hotspot
          </h1>
          <p className="text-xs text-[#766B83] dark:text-[#9D8FB5]">
            Monitoring status voucher, QR code login aman, cetak massal, reset, dan ekspor
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <Button variant="secondary" size="sm" onClick={() => setShowPass((s) => !s)}>
            {showPass ? <EyeOff className="h-3.5 w-3.5" /> : <Eye className="h-3.5 w-3.5" />}
            {showPass ? 'Sembunyikan' : 'Tampilkan Sandi'}
          </Button>
          <Button variant="secondary" size="sm" onClick={() => void handleExport('csv')}>
            <Download className="h-3.5 w-3.5" /> CSV
          </Button>
          <Button variant="secondary" size="sm" onClick={() => void handleExport('xlsx')}>
            <Download className="h-3.5 w-3.5" /> Excel
          </Button>
          {canEdit && (
            <>
              <Button variant="secondary" size="sm" onClick={() => syncMut.mutate()} disabled={syncMut.isPending}>
                <RefreshCw className={`h-3.5 w-3.5 ${syncMut.isPending ? 'animate-spin' : ''}`} />
                Sinkron
              </Button>
              <Button variant="primary" size="sm" onClick={() => setActiveNav('billing-hotspot-generator')}>
                + Generate Voucher
              </Button>
            </>
          )}
        </div>
      </div>

      {/* Category Tabs */}
      <Tabs
        value={statusTab}
        onChange={(v) => { setStatusTab(v); setPage(1); }}
        items={[
          { id: 'all', label: 'Semua', count: counts.all ?? 0 },
          { id: 'available', label: 'Tersedia', count: counts.available ?? 0 },
          { id: 'active', label: 'Aktif', count: counts.active ?? 0 },
          { id: 'used', label: 'Digunakan', count: counts.used ?? 0 },
          { id: 'expired', label: 'Kedaluwarsa', count: counts.expired ?? 0 },
          { id: 'disabled', label: 'Dinonaktifkan', count: counts.disabled ?? 0 },
        ]}
      />

      {/* Filters & Bulk Actions */}
      <Panel className="p-3 flex flex-wrap items-center gap-3">
        <SearchField
          value={search}
          onChange={(v) => { setSearch(v); setPage(1); }}
          placeholder="Cari username, batch, atau komentar..."
          className="flex-1 min-w-[200px]"
        />
        <Select value={routerId} onChange={(e) => { setRouterId(e.target.value); setPage(1); }} className="w-44 text-xs py-2">
          <option value="all">Semua Router</option>
          {routers.map((r) => (
            <option key={r.id} value={String(r.id)}>
              {r.name}
            </option>
          ))}
        </Select>
        <Select value={profileFilter} onChange={(e) => { setProfileFilter(e.target.value); setPage(1); }} className="w-44 text-xs py-2">
          <option value="all">Semua Profil</option>
          {Array.from(new Set(profiles.map((p) => p.name))).map((name) => (
            <option key={name} value={name}>
              {name}
            </option>
          ))}
        </Select>

        {selectedIds.length > 0 && (
          <div className="flex items-center gap-2 ml-auto">
            <span className="text-xs font-mono text-[#766B83]">{selectedIds.length} dipilih</span>
            <Button variant="primary" size="sm" onClick={handleBulkPrint}>
              <Printer className="h-3.5 w-3.5" /> Cetak Massal
            </Button>
            {canEdit && (
              <Button variant="danger" size="sm" onClick={() => setBulkDeleteOpen(true)}>
                <Trash2 className="h-3.5 w-3.5" /> Hapus
              </Button>
            )}
          </div>
        )}
      </Panel>

      {/* Table */}
      <Panel className="overflow-hidden">
        {isLoading ? (
          <div className="p-8 text-center text-xs text-[#766B83]">Memuat daftar voucher...</div>
        ) : items.length === 0 ? (
          <EmptyState
            icon={<Ticket className="h-6 w-6 text-[#9333EA]" />}
            title="Tidak ada voucher ditemukan"
            description="Generate voucher baru atau ubah filter pencarian."
          />
        ) : (
          <>
            <div className="overflow-x-auto">
              <table className="w-full text-xs">
                <thead className="bg-[#F7F5FA] dark:bg-[#120D1D] text-[#766B83] dark:text-[#9D8FB5]">
                  <tr>
                    <th className="px-3 py-3 text-center w-9">
                      <input type="checkbox" checked={allVisibleSelected} onChange={toggleAll} className="accent-[#9333EA]" />
                    </th>
                    <th className="text-left px-3 py-3 font-medium">Kode / Username</th>
                    <th className="text-left px-3 py-3 font-medium">Password / Mode</th>
                    <th className="text-left px-3 py-3 font-medium">Profil</th>
                    <th className="text-right px-3 py-3 font-medium">Harga Jual</th>
                    <th className="text-left px-3 py-3 font-medium">Dibuat</th>
                    <th className="text-left px-3 py-3 font-medium">Pertama Dipakai</th>
                    <th className="text-left px-3 py-3 font-medium">Sisa Waktu</th>
                    <th className="text-left px-3 py-3 font-medium">Status</th>
                    <th className="text-left px-3 py-3 font-medium">Router</th>
                    <th className="text-right px-3 py-3 font-medium">Aksi</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#E9E2F0] dark:divide-[#2B223D]">
                  {items.map((v) => {
                    const isSingle = isSingleCodeVoucher(v);
                    return (
                    <tr key={v.id} className="hover:bg-[#F7F5FA]/60 dark:hover:bg-[#241B38]/40">
                      <td className="px-3 py-2.5 text-center">
                        <input
                          type="checkbox"
                          checked={selectedIds.includes(v.id)}
                          onChange={(e) =>
                            setSelectedIds((prev) =>
                              e.target.checked ? [...prev, v.id] : prev.filter((id) => id !== v.id)
                            )
                          }
                          className="accent-[#9333EA]"
                        />
                      </td>
                      <td className="px-3 py-2.5">
                        <div className="font-mono font-semibold">{v.username}</div>
                        {v.batch_code && <div className="text-[10px] text-[#766B83] font-mono">{v.batch_code}</div>}
                      </td>
                      <td className="px-3 py-2.5 font-mono">
                        {v.no_password ? (
                          <span className="text-[11px] text-[#766B83]">Tanpa Sandi</span>
                        ) : isSingle ? (
                          <span className="text-[11px] font-sans text-[#9333EA] dark:text-[#C084FC] font-medium">
                            Kode Tunggal
                          </span>
                        ) : showPass ? (
                          v.password
                        ) : (
                          '••••••'
                        )}
                      </td>
                      <td className="px-3 py-2.5 font-medium">{v.profile_name}</td>
                      <td className="px-3 py-2.5 text-right font-mono tabular-nums">{formatRp(v.selling_price)}</td>
                      <td className="px-3 py-2.5 text-[11px] text-[#766B83]">{formatDateTimeId(v.created_at)}</td>
                      <td className="px-3 py-2.5 text-[11px] text-[#766B83]">{formatDateTimeId(v.first_used_at)}</td>
                      <td className="px-3 py-2.5 font-mono text-[11px]">
                        <div>{v.remaining_time || v.validity_text || 'Unlimited'}</div>
                        <div className="text-[10px] font-sans text-[#766B83]">
                          {v.validity_mode === 'since_created' ? 'Sejak Dibuat' : 'Sejak Login'}
                        </div>
                      </td>
                      <td className="px-3 py-2.5"><HotspotStatusBadge status={v.status} /></td>
                      <td className="px-3 py-2.5 text-[11px]">{v.router_name}</td>
                      <td className="px-3 py-2.5 text-right">
                        <div className="inline-flex items-center gap-0.5">
                          <Button variant="ghost" size="sm" onClick={() => setDetailTarget(v)} title="Detail & QR">
                            <QrCode className="h-3.5 w-3.5" />
                          </Button>
                          <Button variant="ghost" size="sm" onClick={() => setPrintVouchers([v])} title="Cetak Voucher">
                            <Printer className="h-3.5 w-3.5" />
                          </Button>
                          {canEdit && (
                            <>
                              <Button
                                variant="ghost"
                                size="sm"
                                onClick={() => {
                                  setEditTarget(v);
                                  setEditForm({
                                    password: v.password || '',
                                    profile_name: v.profile_name || 'default',
                                    comment: v.comment || '',
                                    selling_price: Number(v.selling_price || 0),
                                  });
                                }}
                                title="Edit Voucher"
                              >
                                <Edit2 className="h-3.5 w-3.5" />
                              </Button>
                              <Button
                                variant="ghost"
                                size="sm"
                                onClick={() => toggleMut.mutate({ id: v.id, disabled: !Boolean(v.is_disabled) })}
                                title={v.is_disabled ? 'Aktifkan' : 'Nonaktifkan'}
                              >
                                {v.is_disabled ? (
                                  <ShieldCheck className="h-3.5 w-3.5 text-[#16A34A]" />
                                ) : (
                                  <ShieldOff className="h-3.5 w-3.5 text-[#D97706]" />
                                )}
                              </Button>
                              <Button variant="ghost" size="sm" onClick={() => resetMut.mutate(v.id)} title="Reset Voucher">
                                <RotateCcw className="h-3.5 w-3.5" />
                              </Button>
                              <Button
                                variant="ghost"
                                size="sm"
                                onClick={() => setDeleteTarget(v)}
                                title="Hapus"
                                className="text-[#DC2626] hover:text-[#DC2626]"
                              >
                                <Trash2 className="h-3.5 w-3.5" />
                              </Button>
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
            <Pagination page={data?.page || 1} pageSize={data?.pageSize || 50} total={data?.total || 0} onPageChange={setPage} />
          </>
        )}
      </Panel>

      {/* Detail & QR Code Modal */}
      <Modal
        open={Boolean(detailTarget)}
        onClose={() => setDetailTarget(null)}
        title={`Detail Voucher: ${detailTarget?.username || ''}`}
        size="md"
      >
        {detailTarget && (
          <div className="space-y-4 text-xs">
            <div className="flex flex-col sm:flex-row gap-4 items-center rounded-xl border border-[#E9E2F0] dark:border-[#2B223D] p-4 bg-[#F7F5FA] dark:bg-[#120D1D]">
              <VoucherQrCanvas
                text={buildVoucherQrUrl(detailTarget, settingsData?.settings)}
                size={128}
                className="border border-[#E9E2F0]"
              />
              <div className="flex-1 space-y-1.5 min-w-0">
                {isSingleCodeVoucher(detailTarget) ? (
                  <div>
                    <span className="text-[#766B83]">Kode Voucher (Tunggal):</span>{' '}
                    <strong className="font-mono text-sm text-[#9333EA]">{detailTarget.username}</strong>
                  </div>
                ) : (
                  <>
                    <div><span className="text-[#766B83]">Username:</span> <strong className="font-mono">{detailTarget.username}</strong></div>
                    <div><span className="text-[#766B83]">Password:</span> <strong className="font-mono">{detailTarget.no_password ? 'Tanpa Password' : detailTarget.password}</strong></div>
                  </>
                )}
                <div><span className="text-[#766B83]">Profil:</span> <strong>{detailTarget.profile_name}</strong></div>
                <div>
                  <span className="text-[#766B83]">Masa Berlaku:</span>{' '}
                  <strong>{detailTarget.validity_text || detailTarget.limit_uptime || 'Unlimited'}</strong>{' '}
                  <span className="text-[#766B83]">
                    ({detailTarget.validity_mode === 'since_created' ? 'Sejak Dibuat' : 'Sejak Login Pertama'})
                  </span>
                </div>
                <div><span className="text-[#766B83]">Harga Jual:</span> <strong className="font-mono">{formatRp(detailTarget.selling_price)}</strong></div>
                <div><span className="text-[#766B83]">Uptime / Trafik:</span> <strong className="font-mono">{detailTarget.uptime_used} · DL {formatBytes(detailTarget.bytes_out)} / UL {formatBytes(detailTarget.bytes_in)}</strong></div>
                <div className="text-[11px] text-[#766B83] break-all">
                  URL QR ({settingsData?.settings?.qr_mode === 'direct_url' ? 'Direct MikroTik' : 'Safe Bridge Tanpa Sandi di URL'}):{' '}
                  <span className="font-mono">{buildVoucherQrUrl(detailTarget, settingsData?.settings)}</span>
                </div>
              </div>
            </div>
            <div className="flex justify-end gap-2">
              <Button variant="primary" size="sm" onClick={() => { setPrintVouchers([detailTarget]); setDetailTarget(null); }}>
                <Printer className="h-3.5 w-3.5" /> Cetak Voucher
              </Button>
              <Button variant="secondary" size="sm" onClick={() => setDetailTarget(null)}>Tutup</Button>
            </div>
          </div>
        )}
      </Modal>

      {/* Edit Modal */}
      <Modal
        open={Boolean(editTarget)}
        onClose={() => setEditTarget(null)}
        title={`Edit Voucher: ${editTarget?.username || ''}`}
        size="sm"
      >
        <div className="space-y-3 text-xs">
          <div>
            <label className="block font-medium mb-1">Password</label>
            <Input value={editForm.password} onChange={(e) => setEditForm({ ...editForm, password: e.target.value })} />
          </div>
          <div>
            <label className="block font-medium mb-1">Profil</label>
            <Select value={editForm.profile_name} onChange={(e) => setEditForm({ ...editForm, profile_name: e.target.value })}>
              <option value="default">default</option>
              {Array.from(new Set(profiles.map((p) => p.name))).map((name) => (
                <option key={name} value={name}>{name}</option>
              ))}
            </Select>
          </div>
          <div>
            <label className="block font-medium mb-1">Harga Jual (Rp)</label>
            <Input
              type="number"
              min={0}
              value={editForm.selling_price}
              onChange={(e) => setEditForm({ ...editForm, selling_price: Math.max(0, Number(e.target.value || 0)) })}
            />
          </div>
          <div>
            <label className="block font-medium mb-1">Komentar</label>
            <Input value={editForm.comment} onChange={(e) => setEditForm({ ...editForm, comment: e.target.value })} />
          </div>
          <div className="flex justify-end gap-2 pt-2">
            <Button variant="secondary" size="sm" onClick={() => setEditTarget(null)}>Batal</Button>
            <Button variant="primary" size="sm" onClick={() => editMut.mutate()} disabled={editMut.isPending}>
              Simpan
            </Button>
          </div>
        </div>
      </Modal>

      <ConfirmDialog
        open={Boolean(deleteTarget)}
        onClose={() => setDeleteTarget(null)}
        onConfirm={() => deleteTarget && deleteMut.mutate(deleteTarget.id)}
        title="Hapus Voucher"
        description={`Yakin menghapus voucher '${deleteTarget?.username}' dari MikroTik dan database?`}
        confirmLabel="Hapus Voucher"
        loading={deleteMut.isPending}
      />

      <ConfirmDialog
        open={bulkDeleteOpen}
        onClose={() => setBulkDeleteOpen(false)}
        onConfirm={() => bulkDeleteMut.mutate(selectedIds)}
        title="Hapus Voucher Terpilih"
        description={`Yakin menghapus ${selectedIds.length} voucher terpilih dari MikroTik dan database?`}
        confirmLabel="Hapus Semua Terpilih"
        loading={bulkDeleteMut.isPending}
      />

      {printVouchers && (
        <VoucherPrintSheetModal
          open={Boolean(printVouchers)}
          onClose={() => setPrintVouchers(null)}
          vouchers={printVouchers}
        />
      )}
    </div>
  );
}
