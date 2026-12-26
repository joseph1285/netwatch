import React, { useEffect, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Edit2, Plus, RefreshCw, Sliders, Trash2 } from 'lucide-react';
import { apiFetch } from '../../../lib/api';
import {
  Button,
  ConfirmDialog,
  EmptyState,
  Input,
  Modal,
  Panel,
  Select,
  useToast,
} from '../../ui';
import {
  formatRp,
  useHasPermission,
  useHotspotRouters,
  type HotspotProfileItem,
} from './HotspotShared';

interface RouterResourcesResponse {
  pools: Array<{ name: string; ranges: string }>;
  servers: Array<{ name: string; interface: string; addressPool: string; profile: string }>;
  parentQueues: string[];
}

const EMPTY_FORM = {
  id: undefined as number | undefined,
  name: '',
  rate_limit: '2M/2M',
  bandwidth_method: 'rate_limit',
  parent_queue: 'none',
  shared_users: 1,
  session_timeout: '1d',
  idle_timeout: 'none',
  keepalive_timeout: '2m',
  status_autorefresh: '1m',
  transparent_proxy: false,
  mac_cookie_timeout: '3d',
  address_pool: 'none',
  validity: '1d',
  validity_mode: 'first_login' as 'first_login' | 'since_created',
  expired_mode: 'rem',
  selling_price: 5000,
  cost_price: 0,
  on_login_script: '',
  on_logout_script: '',
};

export function HotspotProfilesView() {
  const { toast } = useToast();
  const qc = useQueryClient();
  const canEdit = useHasPermission('hotspot:profiles');
  const { data: routers = [] } = useHotspotRouters();
  const [routerId, setRouterId] = useState<number>(0);

  useEffect(() => {
    if (!routerId && routers.length > 0) {
      const def = routers.find((r) => r.is_default) || routers[0];
      setRouterId(def.id);
    }
  }, [routers, routerId]);

  const { data: profiles = [], isLoading } = useQuery({
    queryKey: ['billing', 'hotspot', 'profiles', routerId],
    queryFn: () =>
      apiFetch<HotspotProfileItem[]>(`/api/billing/hotspot/profiles${routerId ? `?routerId=${routerId}` : ''}`),
    enabled: Boolean(routerId),
  });

  const { data: resources } = useQuery({
    queryKey: ['billing', 'hotspot', 'resources', routerId],
    queryFn: () => apiFetch<RouterResourcesResponse>(`/api/billing/hotspot/router-resources?routerId=${routerId}`),
    enabled: Boolean(routerId),
    retry: false,
  });

  const [modalOpen, setModalOpen] = useState(false);
  const [form, setForm] = useState({ ...EMPTY_FORM });
  const [showScripts, setShowScripts] = useState(false);
  const [deleteTarget, setDeleteTarget] = useState<HotspotProfileItem | null>(null);

  const syncMut = useMutation({
    mutationFn: () =>
      apiFetch<{ synced: number }>('/api/billing/hotspot/profiles/sync', {
        method: 'POST',
        body: JSON.stringify({ router_id: routerId }),
      }),
    onSuccess: (res) => {
      toast({ tone: 'success', title: 'Sinkronisasi Profil Berhasil', message: `${res.synced} profil disinkronkan dari MikroTik.` });
      void qc.invalidateQueries({ queryKey: ['billing', 'hotspot', 'profiles'] });
      void qc.invalidateQueries({ queryKey: ['billing', 'hotspot', 'resources'] });
    },
    onError: (err) => {
      toast({ tone: 'error', title: 'Gagal Sinkronisasi', message: (err as Error).message });
    },
  });

  const saveMut = useMutation({
    mutationFn: () => {
      const payload = { ...form, router_id: routerId };
      if (form.id) {
        return apiFetch(`/api/billing/hotspot/profiles/${form.id}`, {
          method: 'PUT',
          body: JSON.stringify(payload),
        });
      }
      return apiFetch('/api/billing/hotspot/profiles', {
        method: 'POST',
        body: JSON.stringify(payload),
      });
    },
    onSuccess: () => {
      toast({ tone: 'success', title: 'Profil Disimpan', message: `Profil '${form.name}' berhasil disimpan ke MikroTik & database.` });
      setModalOpen(false);
      void qc.invalidateQueries({ queryKey: ['billing', 'hotspot', 'profiles'] });
    },
    onError: (err) => {
      toast({ tone: 'error', title: 'Gagal Menyimpan Profil', message: (err as Error).message });
    },
  });

  const deleteMut = useMutation({
    mutationFn: (id: number) => apiFetch(`/api/billing/hotspot/profiles/${id}`, { method: 'DELETE' }),
    onSuccess: () => {
      toast({ tone: 'success', title: 'Profil Dihapus', message: 'Profil Hotspot berhasil dihapus dari MikroTik.' });
      setDeleteTarget(null);
      void qc.invalidateQueries({ queryKey: ['billing', 'hotspot', 'profiles'] });
    },
    onError: (err) => {
      toast({ tone: 'error', title: 'Gagal Menghapus Profil', message: (err as Error).message });
    },
  });

  const previewScriptMut = useMutation({
    mutationFn: () =>
      apiFetch<{ onLoginScript: string; cleanerScript: string; schedulerName: string; supported: boolean }>(
        '/api/billing/hotspot/profiles/preview-expired-script',
        {
          method: 'POST',
          body: JSON.stringify({
            name: form.name || 'default',
            expired_mode: form.expired_mode,
            validity: form.validity,
            selling_price: form.selling_price,
          }),
        }
      ),
    onSuccess: (res) => {
      if (res.onLoginScript) {
        setForm((prev) => ({ ...prev, on_login_script: res.onLoginScript }));
        setShowScripts(true);
        toast({
          tone: 'success',
          title: 'Script Otomatis Dibuat',
          message: `Script On-Login (${form.expired_mode.toUpperCase()}) & scheduler '${res.schedulerName}' siap diterapkan saat Simpan Profil.`,
        });
      }
    },
    onError: (err) => {
      toast({ tone: 'error', title: 'Gagal Membuat Script', message: (err as Error).message });
    },
  });

  const openAdd = () => {
    setForm({ ...EMPTY_FORM });
    setShowScripts(false);
    setModalOpen(true);
  };

  const openEdit = (p: HotspotProfileItem) => {
    setForm({
      id: p.id,
      name: p.name,
      rate_limit: p.rate_limit || '',
      bandwidth_method: p.bandwidth_method || 'rate_limit',
      parent_queue: p.parent_queue || 'none',
      shared_users: Number(p.shared_users || 1),
      session_timeout: p.session_timeout || '',
      idle_timeout: p.idle_timeout || '',
      keepalive_timeout: p.keepalive_timeout || '',
      status_autorefresh: p.status_autorefresh || '1m',
      transparent_proxy: Boolean(p.transparent_proxy),
      mac_cookie_timeout: p.mac_cookie_timeout || '',
      address_pool: p.address_pool || 'none',
      validity: p.validity || '',
      validity_mode: (p.validity_mode === 'since_created' ? 'since_created' : 'first_login') as 'first_login' | 'since_created',
      expired_mode: p.expired_mode || 'rem',
      selling_price: Number(p.selling_price || 0),
      cost_price: Number(p.cost_price || 0),
      on_login_script: p.on_login_script || '',
      on_logout_script: p.on_logout_script || '',
    });
    setShowScripts(Boolean(p.on_login_script || p.on_logout_script));
    setModalOpen(true);
  };

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-lg font-display font-bold text-[#241B32] dark:text-[#F4EFFA]">
            Manajemen Profil Hotspot
          </h1>
          <p className="text-xs text-[#766B83] dark:text-[#9D8FB5]">
            Terhubung langsung dengan /ip/hotspot/user/profile pada Router MikroTik
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <Select
            value={routerId || ''}
            onChange={(e) => setRouterId(Number(e.target.value))}
            className="w-52 text-xs py-1.5"
          >
            {routers.map((r) => (
              <option key={r.id} value={r.id}>
                {r.name} ({r.host})
              </option>
            ))}
          </Select>

          {canEdit && (
            <>
              <Button variant="secondary" size="sm" onClick={() => syncMut.mutate()} disabled={!routerId || syncMut.isPending}>
                <RefreshCw className={`h-3.5 w-3.5 ${syncMut.isPending ? 'animate-spin' : ''}`} />
                Sinkron MikroTik
              </Button>
              <Button variant="primary" size="sm" onClick={openAdd} disabled={!routerId}>
                <Plus className="h-3.5 w-3.5" />
                Tambah Profil
              </Button>
            </>
          )}
        </div>
      </div>

      <Panel className="overflow-hidden">
        {isLoading ? (
          <div className="p-8 text-center text-xs text-[#766B83]">Memuat profil Hotspot...</div>
        ) : profiles.length === 0 ? (
          <EmptyState
            icon={<Sliders className="h-6 w-6 text-[#9333EA]" />}
            title="Belum ada profil Hotspot tersinkron"
            description="Klik Sinkron MikroTik untuk menarik profil dari router, atau Tambah Profil baru."
            action={
              canEdit && routerId ? (
                <Button size="sm" onClick={() => syncMut.mutate()}>
                  Sinkron dari MikroTik
                </Button>
              ) : undefined
            }
          />
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-xs">
              <thead className="bg-[#F7F5FA] dark:bg-[#120D1D] text-[#766B83] dark:text-[#9D8FB5]">
                <tr>
                  <th className="text-left px-4 py-3 font-medium">Nama Profil</th>
                  <th className="text-left px-4 py-3 font-medium">Rate Limit</th>
                  <th className="text-left px-4 py-3 font-medium">Address Pool</th>
                  <th className="text-center px-4 py-3 font-medium">Shared</th>
                  <th className="text-left px-4 py-3 font-medium">Session / Validity</th>
                  <th className="text-left px-4 py-3 font-medium">Proxy / MAC Cookie</th>
                  <th className="text-right px-4 py-3 font-medium">Harga Jual</th>
                  <th className="text-right px-4 py-3 font-medium">Stok Voucher</th>
                  {canEdit && <th className="text-right px-4 py-3 font-medium">Aksi</th>}
                </tr>
              </thead>
              <tbody className="divide-y divide-[#E9E2F0] dark:divide-[#2B223D]">
                {profiles.map((p) => (
                  <tr key={p.id} className="hover:bg-[#F7F5FA]/60 dark:hover:bg-[#241B38]/40">
                    <td className="px-4 py-3">
                      <div className="font-semibold text-[#241B32] dark:text-[#F4EFFA]">{p.name}</div>
                      <div className="text-[11px] text-[#766B83]">
                        {p.parent_queue && p.parent_queue !== 'none' ? `Parent: ${p.parent_queue}` : 'Direct Rate Limit'}
                      </div>
                    </td>
                    <td className="px-4 py-3 font-mono">{p.rate_limit || 'Unlimited'}</td>
                    <td className="px-4 py-3 font-mono">{p.address_pool || 'none'}</td>
                    <td className="px-4 py-3 text-center font-mono tabular-nums">{p.shared_users}</td>
                    <td className="px-4 py-3 font-mono text-[11px]">
                      <div>Sess: {p.session_timeout || '-'}</div>
                      <div className="text-[#766B83]">
                        Valid: {p.validity || '-'} · {p.validity_mode === 'since_created' ? 'Sejak Dibuat' : 'Sejak Login'}
                      </div>
                    </td>
                    <td className="px-4 py-3 text-[11px]">
                      <div>Proxy: {p.transparent_proxy ? 'Ya' : 'Tidak'}</div>
                      <div className="text-[#766B83]">MAC: {p.mac_cookie_timeout || '-'}</div>
                    </td>
                    <td className="px-4 py-3 text-right font-mono font-semibold tabular-nums">
                      {formatRp(p.selling_price)}
                    </td>
                    <td className="px-4 py-3 text-right font-mono tabular-nums">
                      <span className="text-[#16A34A] font-semibold">{p.available_vouchers ?? 0}</span>
                      <span className="text-[#766B83]"> / {p.total_vouchers ?? 0}</span>
                    </td>
                    {canEdit && (
                      <td className="px-4 py-3 text-right">
                        <div className="inline-flex items-center gap-1">
                          <Button variant="ghost" size="sm" onClick={() => openEdit(p)} title="Edit Profil">
                            <Edit2 className="h-3.5 w-3.5" />
                          </Button>
                          {p.name.toLowerCase() !== 'default' && (
                            <Button
                              variant="ghost"
                              size="sm"
                              onClick={() => setDeleteTarget(p)}
                              title="Hapus Profil"
                              className="text-[#DC2626] hover:text-[#DC2626]"
                            >
                              <Trash2 className="h-3.5 w-3.5" />
                            </Button>
                          )}
                        </div>
                      </td>
                    )}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Panel>

      {/* Add / Edit Modal */}
      <Modal
        open={modalOpen}
        onClose={() => setModalOpen(false)}
        title={form.id ? `Edit Profil Hotspot: ${form.name}` : 'Tambah Profil Hotspot MikroTik'}
        size="lg"
      >
        <div className="space-y-4 text-xs">
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label className="block font-medium mb-1">Nama Profil *</label>
              <Input
                value={form.name}
                onChange={(e) => setForm({ ...form, name: e.target.value })}
                placeholder="Contoh: 1Hari-5Mbps"
              />
            </div>
            <div>
              <label className="block font-medium mb-1">Address Pool (MikroTik /ip/pool)</label>
              <Select
                value={form.address_pool}
                onChange={(e) => setForm({ ...form, address_pool: e.target.value })}
              >
                <option value="none">none (Ikuti Server Hotspot)</option>
                {(resources?.pools || []).map((pool) => (
                  <option key={pool.name} value={pool.name}>
                    {pool.name} ({pool.ranges})
                  </option>
                ))}
              </Select>
            </div>

            <div>
              <label className="block font-medium mb-1">Metode Pembatasan Bandwidth</label>
              <Select
                value={form.bandwidth_method}
                onChange={(e) => setForm({ ...form, bandwidth_method: e.target.value })}
              >
                <option value="rate_limit">Rate Limit RouterOS (rx/tx)</option>
                <option value="parent_queue">Parent Queue + Rate Limit</option>
                <option value="script">Custom Script</option>
              </Select>
            </div>
            <div>
              <label className="block font-medium mb-1">Rate Limit (rx/tx)</label>
              <Input
                value={form.rate_limit}
                onChange={(e) => setForm({ ...form, rate_limit: e.target.value })}
                placeholder="Contoh: 2M/5M atau 512k/2M"
              />
            </div>

            {form.bandwidth_method === 'parent_queue' && (
              <div>
                <label className="block font-medium mb-1">Parent Queue</label>
                <Select
                  value={form.parent_queue}
                  onChange={(e) => setForm({ ...form, parent_queue: e.target.value })}
                >
                  <option value="none">none</option>
                  {(resources?.parentQueues || []).map((q) => (
                    <option key={q} value={q}>
                      {q}
                    </option>
                  ))}
                </Select>
              </div>
            )}

            <div>
              <label className="block font-medium mb-1">Shared Users</label>
              <Input
                type="number"
                min={1}
                value={form.shared_users}
                onChange={(e) => setForm({ ...form, shared_users: Math.max(1, Number(e.target.value || 1)) })}
              />
            </div>

            <div>
              <label className="block font-medium mb-1">Session Timeout</label>
              <Input
                value={form.session_timeout}
                onChange={(e) => setForm({ ...form, session_timeout: e.target.value })}
                placeholder="Contoh: 2h, 1d, 7d, 30d"
              />
            </div>
            <div>
              <label className="block font-medium mb-1">Idle Timeout</label>
              <Input
                value={form.idle_timeout}
                onChange={(e) => setForm({ ...form, idle_timeout: e.target.value })}
                placeholder="Contoh: 10m atau none"
              />
            </div>

            <div>
              <label className="block font-medium mb-1">Keepalive Timeout</label>
              <Input
                value={form.keepalive_timeout}
                onChange={(e) => setForm({ ...form, keepalive_timeout: e.target.value })}
                placeholder="Contoh: 2m"
              />
            </div>
            <div>
              <label className="block font-medium mb-1">MAC Cookie Timeout</label>
              <Input
                value={form.mac_cookie_timeout}
                onChange={(e) => setForm({ ...form, mac_cookie_timeout: e.target.value })}
                placeholder="Contoh: 3d"
              />
            </div>

            <div>
              <label className="block font-medium mb-1">Masa Berlaku (Validity)</label>
              <Input
                value={form.validity}
                onChange={(e) => setForm({ ...form, validity: e.target.value })}
                placeholder="Contoh: 1d, 6h, 30d"
              />
            </div>
            <div>
              <label className="block font-medium mb-1">Mode Hitung Masa Berlaku</label>
              <Select
                value={form.validity_mode}
                onChange={(e) => setForm({ ...form, validity_mode: e.target.value as 'first_login' | 'since_created' })}
              >
                <option value="first_login">Sejak Login Pertama</option>
                <option value="since_created">Sejak Voucher Dibuat</option>
              </Select>
            </div>
            <div>
              <label className="block font-medium mb-1">Mode Kedaluwarsa</label>
              <Select
                value={form.expired_mode}
                onChange={(e) => setForm({ ...form, expired_mode: e.target.value })}
              >
                <option value="rem">Remove (Hapus otomatis)</option>
                <option value="remc">Remove &amp; Record (Simpan laporan)</option>
                <option value="ntf">Notice (Tandai expired)</option>
                <option value="ntfc">Notice &amp; Record</option>
              </Select>
            </div>

            <div>
              <label className="block font-medium mb-1">Harga Jual Voucher (Rp)</label>
              <Input
                type="number"
                min={0}
                value={form.selling_price}
                onChange={(e) => setForm({ ...form, selling_price: Math.max(0, Number(e.target.value || 0)) })}
              />
            </div>
            <div>
              <label className="block font-medium mb-1">Harga Modal / Reseller (Rp)</label>
              <Input
                type="number"
                min={0}
                value={form.cost_price}
                onChange={(e) => setForm({ ...form, cost_price: Math.max(0, Number(e.target.value || 0)) })}
              />
            </div>
          </div>

          <div className="rounded-xl border border-purple-200/70 dark:border-purple-800/60 bg-purple-50/60 dark:bg-purple-950/25 px-3.5 py-2.5 flex flex-wrap items-center justify-between gap-2 text-xs">
            <div className="text-[#4B3A63] dark:text-[#D9CFF0]">
              <strong>Auto Remove &amp; Record aktif:</strong> Saat profil disimpan dengan kolom On-Login kosong (atau berawalan <code className="font-mono"># NetWatch Auto Expired</code>), NetWatch otomatis memasang script <strong>on-login</strong> (countdown validity ROS v6/v7) &amp; scheduler pembersih <code className="font-mono">limit-uptime</code> di MikroTik sesuai mode kedaluwarsa.
            </div>
            <Button
              type="button"
              size="sm"
              variant="secondary"
              onClick={() => previewScriptMut.mutate()}
              disabled={previewScriptMut.isPending}
            >
              {previewScriptMut.isPending ? 'Membuat...' : 'Generate Script Otomatis'}
            </Button>
          </div>

          <div className="flex flex-wrap items-center justify-between gap-3 pt-1">
            <label className="inline-flex items-center gap-2 cursor-pointer">
              <input
                type="checkbox"
                checked={form.transparent_proxy}
                onChange={(e) => setForm({ ...form, transparent_proxy: e.target.checked })}
                className="accent-[#9333EA]"
              />
              <span>Aktifkan Transparent Proxy (MikroTik Web Proxy)</span>
            </label>
            <button
              type="button"
              onClick={() => setShowScripts((s) => !s)}
              className="text-xs text-[#9333EA] hover:underline cursor-pointer"
            >
              {showScripts ? 'Sembunyikan Script On-Login/Logout' : 'Tampilkan Script On-Login/Logout (Opsional)'}
            </button>
          </div>

          {showScripts && (
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 pt-1">
              <div>
                <label className="block font-medium mb-1">Script On-Login</label>
                <textarea
                  rows={3}
                  value={form.on_login_script}
                  onChange={(e) => setForm({ ...form, on_login_script: e.target.value })}
                  className="w-full rounded-xl border border-[#E9E2F0] dark:border-[#34294B] bg-white dark:bg-[#120D1D] p-2.5 font-mono text-xs"
                />
              </div>
              <div>
                <label className="block font-medium mb-1">Script On-Logout</label>
                <textarea
                  rows={3}
                  value={form.on_logout_script}
                  onChange={(e) => setForm({ ...form, on_logout_script: e.target.value })}
                  className="w-full rounded-xl border border-[#E9E2F0] dark:border-[#34294B] bg-white dark:bg-[#120D1D] p-2.5 font-mono text-xs"
                />
              </div>
            </div>
          )}

          <div className="flex justify-end gap-2 pt-3 border-t border-[#E9E2F0] dark:border-[#2B223D]">
            <Button variant="secondary" onClick={() => setModalOpen(false)}>
              Batal
            </Button>
            <Button variant="primary" onClick={() => saveMut.mutate()} disabled={!form.name.trim() || saveMut.isPending}>
              {saveMut.isPending ? 'Menyimpan ke MikroTik...' : 'Simpan Profil'}
            </Button>
          </div>
        </div>
      </Modal>

      <ConfirmDialog
        open={Boolean(deleteTarget)}
        onClose={() => setDeleteTarget(null)}
        onConfirm={() => deleteTarget && deleteMut.mutate(deleteTarget.id)}
        title="Hapus Profil Hotspot"
        description={`Yakin ingin menghapus profil '${deleteTarget?.name}' dari MikroTik dan database?`}
        confirmLabel="Hapus Profil"
        loading={deleteMut.isPending}
      />
    </div>
  );
}
