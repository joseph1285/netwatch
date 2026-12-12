import React, { useEffect, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Edit2, Eye, EyeOff, Plus, RefreshCw, RotateCcw, ShieldOff, ShieldCheck, Trash2, Users } from 'lucide-react';
import { apiFetch } from '../../../lib/api';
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
  useToast,
} from '../../ui';
import {
  formatBytes,
  HotspotStatusBadge,
  useHasPermission,
  useHotspotRouters,
  type HotspotProfileItem,
  type HotspotVoucherItem,
} from './HotspotShared';

interface UsersPageResponse {
  items: HotspotVoucherItem[];
  total: number;
  page: number;
  pageSize: number;
}

export function HotspotUsersView() {
  const { toast } = useToast();
  const qc = useQueryClient();
  const canEdit = useHasPermission('hotspot:vouchers');
  const { data: routers = [] } = useHotspotRouters();
  const [routerId, setRouterId] = useState<number>(0);

  useEffect(() => {
    if (!routerId && routers.length > 0) {
      const def = routers.find((r) => r.is_default) || routers[0];
      setRouterId(def.id);
    }
  }, [routers, routerId]);

  const [profileFilter, setProfileFilter] = useState('all');
  const [statusFilter, setStatusFilter] = useState('all');
  const [search, setSearch] = useState('');
  const [page, setPage] = useState(1);
  const [showPasswords, setShowPasswords] = useState(false);

  const { data: profiles = [] } = useQuery({
    queryKey: ['billing', 'hotspot', 'profiles', routerId],
    queryFn: () => apiFetch<HotspotProfileItem[]>(`/api/billing/hotspot/profiles?routerId=${routerId}`),
    enabled: Boolean(routerId),
  });

  const { data: resources } = useQuery({
    queryKey: ['billing', 'hotspot', 'resources', routerId],
    queryFn: () =>
      apiFetch<{ servers: Array<{ name: string }> }>(`/api/billing/hotspot/router-resources?routerId=${routerId}`),
    enabled: Boolean(routerId),
    retry: false,
  });

  const { data, isLoading } = useQuery({
    queryKey: ['billing', 'hotspot', 'users', routerId, profileFilter, statusFilter, search, page],
    queryFn: () =>
      apiFetch<UsersPageResponse>(
        `/api/billing/hotspot/users?routerId=${routerId}&profile=${encodeURIComponent(profileFilter)}&status=${statusFilter}&search=${encodeURIComponent(search)}&page=${page}&pageSize=50`
      ),
    enabled: Boolean(routerId),
  });

  const [addOpen, setAddOpen] = useState(false);
  const [editTarget, setEditTarget] = useState<HotspotVoucherItem | null>(null);
  const [deleteTarget, setDeleteTarget] = useState<HotspotVoucherItem | null>(null);
  const [form, setForm] = useState({
    username: '',
    password: '',
    no_password: false,
    profile_name: 'default',
    server: 'all',
    limit_uptime: '',
    limit_bytes_mb: 0,
    comment: '',
  });

  const syncMut = useMutation({
    mutationFn: () =>
      apiFetch<{ synced: number; created: number; updated: number }>('/api/billing/hotspot/users/sync', {
        method: 'POST',
        body: JSON.stringify({ router_id: routerId }),
      }),
    onSuccess: (res) => {
      toast({
        tone: 'success',
        title: 'Sinkronisasi User MikroTik',
        message: `${res.synced} user disinkronkan (${res.created} baru, ${res.updated} diperbarui).`,
      });
      void qc.invalidateQueries({ queryKey: ['billing', 'hotspot'] });
    },
    onError: (err) => toast({ tone: 'error', title: 'Gagal Sinkron', message: (err as Error).message }),
  });

  const createMut = useMutation({
    mutationFn: () =>
      apiFetch('/api/billing/hotspot/users', {
        method: 'POST',
        body: JSON.stringify({ ...form, router_id: routerId }),
      }),
    onSuccess: () => {
      toast({ tone: 'success', title: 'User Ditambahkan', message: `User '${form.username}' berhasil dibuat di MikroTik.` });
      setAddOpen(false);
      void qc.invalidateQueries({ queryKey: ['billing', 'hotspot'] });
    },
    onError: (err) => toast({ tone: 'error', title: 'Gagal Tambah User', message: (err as Error).message }),
  });

  const editMut = useMutation({
    mutationFn: () =>
      apiFetch(`/api/billing/hotspot/users/${editTarget?.id}`, {
        method: 'PUT',
        body: JSON.stringify({
          password: form.password,
          no_password: form.no_password,
          profile_name: form.profile_name,
          server: form.server,
          limit_uptime: form.limit_uptime,
          limit_bytes_total: form.limit_bytes_mb > 0 ? form.limit_bytes_mb * 1024 * 1024 : 0,
          comment: form.comment,
        }),
      }),
    onSuccess: () => {
      toast({ tone: 'success', title: 'User Diperbarui', message: `User '${editTarget?.username}' berhasil diperbarui di MikroTik.` });
      setEditTarget(null);
      void qc.invalidateQueries({ queryKey: ['billing', 'hotspot'] });
    },
    onError: (err) => toast({ tone: 'error', title: 'Gagal Edit User', message: (err as Error).message }),
  });

  const toggleMut = useMutation({
    mutationFn: ({ id, disabled }: { id: number; disabled: boolean }) =>
      apiFetch(`/api/billing/hotspot/users/${id}/toggle`, {
        method: 'POST',
        body: JSON.stringify({ disabled }),
      }),
    onSuccess: () => {
      toast({ tone: 'success', title: 'Status User Diperbarui' });
      void qc.invalidateQueries({ queryKey: ['billing', 'hotspot'] });
    },
    onError: (err) => toast({ tone: 'error', title: 'Gagal Ubah Status', message: (err as Error).message }),
  });

  const resetMut = useMutation({
    mutationFn: (id: number) =>
      apiFetch(`/api/billing/hotspot/users/${id}/reset-counters`, { method: 'POST', body: JSON.stringify({}) }),
    onSuccess: () => {
      toast({ tone: 'success', title: 'Counter Direset', message: 'Counter pemakaian user berhasil direset di MikroTik.' });
      void qc.invalidateQueries({ queryKey: ['billing', 'hotspot'] });
    },
    onError: (err) => toast({ tone: 'error', title: 'Gagal Reset Counter', message: (err as Error).message }),
  });

  const deleteMut = useMutation({
    mutationFn: (id: number) => apiFetch(`/api/billing/hotspot/users/${id}`, { method: 'DELETE' }),
    onSuccess: () => {
      toast({ tone: 'success', title: 'User Dihapus', message: 'User Hotspot berhasil dihapus dari MikroTik.' });
      setDeleteTarget(null);
      void qc.invalidateQueries({ queryKey: ['billing', 'hotspot'] });
    },
    onError: (err) => toast({ tone: 'error', title: 'Gagal Menghapus', message: (err as Error).message }),
  });

  const openAddModal = () => {
    setForm({
      username: '',
      password: '',
      no_password: false,
      profile_name: profiles[0]?.name || 'default',
      server: 'all',
      limit_uptime: '',
      limit_bytes_mb: 0,
      comment: '',
    });
    setAddOpen(true);
  };

  const openEditModal = (u: HotspotVoucherItem) => {
    setForm({
      username: u.username,
      password: u.password || '',
      no_password: Boolean(u.no_password),
      profile_name: u.profile_name || 'default',
      server: u.server || 'all',
      limit_uptime: u.limit_uptime || '',
      limit_bytes_mb: u.limit_bytes_total ? Math.round(Number(u.limit_bytes_total) / (1024 * 1024)) : 0,
      comment: u.comment || '',
    });
    setEditTarget(u);
  };

  const items = data?.items || [];

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-lg font-display font-bold text-[#241B32] dark:text-[#F4EFFA]">
            User Hotspot MikroTik
          </h1>
          <p className="text-xs text-[#766B83] dark:text-[#9D8FB5]">
            Kelola akun /ip/hotspot/user, password, profil, kuota, dan counter pemakaian
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <Select value={routerId || ''} onChange={(e) => { setRouterId(Number(e.target.value)); setPage(1); }} className="w-48 text-xs py-1.5">
            {routers.map((r) => (
              <option key={r.id} value={r.id}>
                {r.name} ({r.host})
              </option>
            ))}
          </Select>

          <Button variant="secondary" size="sm" onClick={() => setShowPasswords((v) => !v)}>
            {showPasswords ? <EyeOff className="h-3.5 w-3.5" /> : <Eye className="h-3.5 w-3.5" />}
            {showPasswords ? 'Sembunyikan Sandi' : 'Lihat Sandi'}
          </Button>

          {canEdit && (
            <>
              <Button variant="secondary" size="sm" onClick={() => syncMut.mutate()} disabled={!routerId || syncMut.isPending}>
                <RefreshCw className={`h-3.5 w-3.5 ${syncMut.isPending ? 'animate-spin' : ''}`} />
                Sinkron MikroTik
              </Button>
              <Button variant="primary" size="sm" onClick={openAddModal} disabled={!routerId}>
                <Plus className="h-3.5 w-3.5" />
                Tambah User
              </Button>
            </>
          )}
        </div>
      </div>

      {/* Filters */}
      <Panel className="p-3 flex flex-wrap items-center gap-3">
        <SearchField
          value={search}
          onChange={(v) => { setSearch(v); setPage(1); }}
          placeholder="Cari username, MAC, atau komentar..."
          className="flex-1 min-w-[220px]"
        />
        <Select value={profileFilter} onChange={(e) => { setProfileFilter(e.target.value); setPage(1); }} className="w-44 text-xs py-2">
          <option value="all">Semua Profil</option>
          {profiles.map((p) => (
            <option key={p.id} value={p.name}>
              {p.name}
            </option>
          ))}
        </Select>
        <Select value={statusFilter} onChange={(e) => { setStatusFilter(e.target.value); setPage(1); }} className="w-40 text-xs py-2">
          <option value="all">Semua Status</option>
          <option value="available">Tersedia</option>
          <option value="active">Aktif Online</option>
          <option value="used">Digunakan</option>
          <option value="expired">Kedaluwarsa</option>
          <option value="disabled">Dinonaktifkan</option>
        </Select>
      </Panel>

      <Panel className="overflow-hidden">
        {isLoading ? (
          <div className="p-8 text-center text-xs text-[#766B83]">Memuat user Hotspot...</div>
        ) : items.length === 0 ? (
          <EmptyState
            icon={<Users className="h-6 w-6 text-[#9333EA]" />}
            title="Belum ada user Hotspot"
            description="Sinkronkan user dari MikroTik atau tambahkan user Hotspot secara manual."
          />
        ) : (
          <>
            <div className="overflow-x-auto">
              <table className="w-full text-xs">
                <thead className="bg-[#F7F5FA] dark:bg-[#120D1D] text-[#766B83] dark:text-[#9D8FB5]">
                  <tr>
                    <th className="text-left px-4 py-3 font-medium">Username</th>
                    <th className="text-left px-4 py-3 font-medium">Password</th>
                    <th className="text-left px-4 py-3 font-medium">Profil / Server</th>
                    <th className="text-left px-4 py-3 font-medium">Uptime / Limit</th>
                    <th className="text-right px-4 py-3 font-medium">Download / Upload</th>
                    <th className="text-left px-4 py-3 font-medium">MAC / IP</th>
                    <th className="text-left px-4 py-3 font-medium">Status</th>
                    {canEdit && <th className="text-right px-4 py-3 font-medium">Aksi</th>}
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#E9E2F0] dark:divide-[#2B223D]">
                  {items.map((u) => (
                    <tr key={u.id} className="hover:bg-[#F7F5FA]/60 dark:hover:bg-[#241B38]/40">
                      <td className="px-4 py-2.5">
                        <div className="font-mono font-semibold">{u.username}</div>
                        {u.comment && <div className="text-[11px] text-[#766B83] truncate max-w-[180px]">{u.comment}</div>}
                      </td>
                      <td className="px-4 py-2.5 font-mono">
                        {u.no_password ? (
                          <span className="text-[#766B83]">Tanpa Password</span>
                        ) : showPasswords ? (
                          u.password || '-'
                        ) : (
                          '••••••'
                        )}
                      </td>
                      <td className="px-4 py-2.5">
                        <div className="font-medium">{u.profile_name}</div>
                        <div className="text-[11px] text-[#766B83]">Server: {u.server || 'all'}</div>
                      </td>
                      <td className="px-4 py-2.5 font-mono text-[11px] tabular-nums">
                        <div>Dipakai: {u.uptime_used || '0s'}</div>
                        <div className="text-[#766B83]">Limit: {u.limit_uptime || '∞'}</div>
                      </td>
                      <td className="px-4 py-2.5 text-right font-mono text-[11px] tabular-nums">
                        <div>DL: {formatBytes(u.bytes_out)}</div>
                        <div className="text-[#766B83]">UL: {formatBytes(u.bytes_in)}</div>
                      </td>
                      <td className="px-4 py-2.5 font-mono text-[11px]">
                        <div>{u.mac_address || '-'}</div>
                        <div className="text-[#766B83]">{u.last_ip || ''}</div>
                      </td>
                      <td className="px-4 py-2.5">
                        <HotspotStatusBadge status={u.status} />
                      </td>
                      {canEdit && (
                        <td className="px-4 py-2.5 text-right">
                          <div className="inline-flex items-center gap-1">
                            <Button variant="ghost" size="sm" onClick={() => openEditModal(u)} title="Edit User">
                              <Edit2 className="h-3.5 w-3.5" />
                            </Button>
                            <Button
                              variant="ghost"
                              size="sm"
                              onClick={() => toggleMut.mutate({ id: u.id, disabled: !Boolean(u.is_disabled) })}
                              title={u.is_disabled ? 'Aktifkan User' : 'Nonaktifkan User'}
                            >
                              {u.is_disabled ? (
                                <ShieldCheck className="h-3.5 w-3.5 text-[#16A34A]" />
                              ) : (
                                <ShieldOff className="h-3.5 w-3.5 text-[#D97706]" />
                              )}
                            </Button>
                            <Button
                              variant="ghost"
                              size="sm"
                              onClick={() => resetMut.mutate(u.id)}
                              title="Reset Counter Pemakaian"
                            >
                              <RotateCcw className="h-3.5 w-3.5" />
                            </Button>
                            <Button
                              variant="ghost"
                              size="sm"
                              onClick={() => setDeleteTarget(u)}
                              title="Hapus User"
                              className="text-[#DC2626] hover:text-[#DC2626]"
                            >
                              <Trash2 className="h-3.5 w-3.5" />
                            </Button>
                          </div>
                        </td>
                      )}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <Pagination
              page={data?.page || 1}
              pageSize={data?.pageSize || 50}
              total={data?.total || 0}
              onPageChange={setPage}
            />
          </>
        )}
      </Panel>

      {/* Add or Edit Modal */}
      <Modal
        open={addOpen || Boolean(editTarget)}
        onClose={() => { setAddOpen(false); setEditTarget(null); }}
        title={editTarget ? `Edit User Hotspot: ${editTarget.username}` : 'Tambah User Hotspot MikroTik'}
        size="md"
      >
        <div className="space-y-3 text-xs">
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label className="block font-medium mb-1">Username *</label>
              <Input
                value={form.username}
                disabled={Boolean(editTarget)}
                onChange={(e) => setForm({ ...form, username: e.target.value })}
                placeholder="Username login"
              />
            </div>
            <div>
              <label className="block font-medium mb-1">Password</label>
              <Input
                value={form.password}
                disabled={form.no_password}
                onChange={(e) => setForm({ ...form, password: e.target.value })}
                placeholder={form.no_password ? 'Tanpa password' : 'Password user'}
              />
            </div>

            <div>
              <label className="block font-medium mb-1">Profil Hotspot</label>
              <Select
                value={form.profile_name}
                onChange={(e) => setForm({ ...form, profile_name: e.target.value })}
              >
                <option value="default">default</option>
                {profiles.map((p) => (
                  <option key={p.id} value={p.name}>
                    {p.name}
                  </option>
                ))}
              </Select>
            </div>
            <div>
              <label className="block font-medium mb-1">Hotspot Server</label>
              <Select value={form.server} onChange={(e) => setForm({ ...form, server: e.target.value })}>
                <option value="all">all</option>
                {(resources?.servers || []).map((s) => (
                  <option key={s.name} value={s.name}>
                    {s.name}
                  </option>
                ))}
              </Select>
            </div>

            <div>
              <label className="block font-medium mb-1">Limit Uptime (Opsional)</label>
              <Input
                value={form.limit_uptime}
                onChange={(e) => setForm({ ...form, limit_uptime: e.target.value })}
                placeholder="Contoh: 2h, 1d"
              />
            </div>
            <div>
              <label className="block font-medium mb-1">Limit Kuota Data (MB)</label>
              <Input
                type="number"
                min={0}
                value={form.limit_bytes_mb}
                onChange={(e) => setForm({ ...form, limit_bytes_mb: Math.max(0, Number(e.target.value || 0)) })}
                placeholder="0 = Unlimited"
              />
            </div>
          </div>

          <div>
            <label className="block font-medium mb-1">Komentar / Catatan</label>
            <Input
              value={form.comment}
              onChange={(e) => setForm({ ...form, comment: e.target.value })}
              placeholder="Catatan tambahan"
            />
          </div>

          <label className="inline-flex items-center gap-2 cursor-pointer">
            <input
              type="checkbox"
              checked={form.no_password}
              onChange={(e) => setForm({ ...form, no_password: e.target.checked })}
              className="accent-[#9333EA]"
            />
            <span>Login hanya dengan Username (tanpa password)</span>
          </label>

          <div className="flex justify-end gap-2 pt-3 border-t border-[#E9E2F0] dark:border-[#2B223D]">
            <Button variant="secondary" onClick={() => { setAddOpen(false); setEditTarget(null); }}>
              Batal
            </Button>
            <Button
              variant="primary"
              onClick={() => (editTarget ? editMut.mutate() : createMut.mutate())}
              disabled={(!editTarget && !form.username.trim()) || createMut.isPending || editMut.isPending}
            >
              {createMut.isPending || editMut.isPending ? 'Menyimpan...' : 'Simpan User'}
            </Button>
          </div>
        </div>
      </Modal>

      <ConfirmDialog
        open={Boolean(deleteTarget)}
        onClose={() => setDeleteTarget(null)}
        onConfirm={() => deleteTarget && deleteMut.mutate(deleteTarget.id)}
        title="Hapus User Hotspot"
        description={`Yakin ingin menghapus user '${deleteTarget?.username}' dari MikroTik dan database?`}
        confirmLabel="Hapus User"
        loading={deleteMut.isPending}
      />
    </div>
  );
}
