import React, { useState } from 'react';
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { UserPlus, Trash2, Save, Users, Activity, FileClock } from 'lucide-react';
import { apiFetch } from '../lib/api';
import { formatDateTime } from '../lib/utils';
import { Button, ConfirmDialog, Input, Panel, Select, StatCard, Tabs, useToast } from './ui';

interface UserRecord {
  id: number;
  username: string;
  email: string;
  full_name: string;
  roles: string[];
  last_login_at: string | null;
}

interface SettingRecord {
  key: string;
  value: string;
  description: string;
}

interface AuditRecord {
  id: number;
  username: string;
  action: string;
  resource_type: string;
  resource_id: string;
  details: string;
  created_at: string;
}

interface MonitoringJobRecord {
  id: number;
  device_name: string;
  management_ip: string;
  job_type: string;
  status: string;
  duration_ms: number;
  error_message: string;
  executed_at: string;
}

export function AdminView() {
  const queryClient = useQueryClient();
  const { toast } = useToast();
  const [tab, setTab] = useState<'users' | 'settings' | 'engine' | 'audit'>('users');
  const [deleteUserItem, setDeleteUserItem] = useState<UserRecord | null>(null);

  const [username, setUsername] = useState('');
  const [email, setEmail] = useState('');
  const [fullName, setFullName] = useState('');
  const [password, setPassword] = useState('');
  const [role, setRole] = useState('admin');
  const [userError, setUserError] = useState('');

  const [settingDraft, setSettingDraft] = useState<Record<string, string>>({});

  const { data: users = [] } = useQuery({
    queryKey: ['admin-users'],
    queryFn: () => apiFetch<UserRecord[]>('/api/users'),
    retry: false,
  });

  const { data: settings = [] } = useQuery({
    queryKey: ['system-settings'],
    queryFn: async () => {
      const rows = await apiFetch<SettingRecord[]>('/api/settings');
      const map: Record<string, string> = {};
      rows.forEach((r) => {
        map[r.key] = r.value;
      });
      setSettingDraft(map);
      return rows;
    },
  });

  const { data: auditLogs = [] } = useQuery({
    queryKey: ['audit-logs'],
    queryFn: () => apiFetch<AuditRecord[]>('/api/audit-logs'),
  });

  const { data: engineData } = useQuery({
    queryKey: ['monitoring-engine'],
    queryFn: () =>
      apiFetch<{
        engine: string;
        dbEngine: string;
        redisConnected: boolean;
        jobs: MonitoringJobRecord[];
      }>('/api/monitoring'),
    refetchInterval: 10000,
  });

  const createUser = useMutation({
    mutationFn: () =>
      apiFetch('/api/users', {
        method: 'POST',
        body: JSON.stringify({ username, email, fullName, password, role }),
      }),
    onSuccess: () => {
      setUsername('');
      setEmail('');
      setFullName('');
      setPassword('');
      setUserError('');
      void queryClient.invalidateQueries({ queryKey: ['admin-users'] });
      toast({ title: 'Akun operator berhasil ditambahkan', variant: 'success' });
    },
    onError: (err: unknown) => {
      setUserError(err instanceof Error ? err.message : 'Gagal membuat akun');
    },
  });

  const deleteUser = useMutation({
    mutationFn: (id: number) => apiFetch(`/api/users/${id}`, { method: 'DELETE' }),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ['admin-users'] });
      setDeleteUserItem(null);
      toast({ title: 'Akun operator dihapus', variant: 'success' });
    },
  });

  const saveSettings = useMutation({
    mutationFn: () =>
      apiFetch('/api/settings', {
        method: 'PUT',
        body: JSON.stringify({ settings: settingDraft }),
      }),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ['system-settings'] });
      toast({ title: 'Pengaturan sistem tersimpan', variant: 'success' });
    },
  });

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h2 className="text-xl font-bold text-[#241B32] dark:text-slate-100">
            Administrasi, RBAC &amp; Audit
          </h2>
          <p className="text-xs text-[#766B83] dark:text-slate-400">
            Manajemen akun operator, kebijakan retensi data, antrean worker, dan jejak audit keamanan
          </p>
        </div>

        <Tabs
          value={tab}
          onChange={(v) => setTab(v as 'users' | 'settings' | 'engine' | 'audit')}
          items={[
            { id: 'users', label: 'Users & Roles', count: users.length },
            { id: 'settings', label: 'Pengaturan Sistem' },
            { id: 'engine', label: 'Worker Jobs' },
            { id: 'audit', label: 'Audit Logs' },
          ]}
        />
      </div>

      <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
        <StatCard
          label="Total Operator"
          value={users.length}
          hint="Akun staf & NOC terdaftar"
          icon={<Users className="h-4 w-4" />}
          accent="purple"
        />
        <StatCard
          label="Engine Worker"
          value={engineData?.redisConnected ? 'Redis Queue' : 'In-Memory'}
          hint={`DB: ${engineData?.dbEngine || 'sqlite'}`}
          icon={<Activity className="h-4 w-4" />}
          accent="pink"
        />
        <StatCard
          label="Rekam Audit"
          value={auditLogs.length}
          hint="Aktivitas terakhir tercatat"
          icon={<FileClock className="h-4 w-4" />}
          accent="info"
        />
      </div>

      {tab === 'users' && (
        <div className="grid grid-cols-1 lg:grid-cols-3 gap-4">
          <Panel className="lg:col-span-2 overflow-hidden">
            <div className="p-4 border-b border-[#E9E2F0] dark:border-[#2C2240] text-sm font-semibold text-[#241B32] dark:text-slate-100">
              Daftar Akun Operator &amp; Staf Billing
            </div>
            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead>
                  <tr className="border-b border-[#E9E2F0] dark:border-[#2C2240] bg-[#FAF8FD] dark:bg-[#1E1730] text-[#766B83] dark:text-slate-400">
                    <th className="py-2.5 px-4 font-semibold">Pengguna</th>
                    <th className="py-2.5 px-3 font-semibold">Role</th>
                    <th className="py-2.5 px-3 font-semibold">Login Terakhir</th>
                    <th className="py-2.5 px-4 font-semibold text-right">Aksi</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#F1ECF7] dark:divide-[#2C2240]/70">
                  {users.map((u) => (
                    <tr key={u.id} className="hover:bg-[#FAF8FD] dark:hover:bg-[#1F1833]/60">
                      <td className="py-2.5 px-4">
                        <div className="font-semibold text-[#241B32] dark:text-slate-100">{u.username}</div>
                        <div className="text-[#766B83] dark:text-slate-400">{u.email}</div>
                      </td>
                      <td className="py-2.5 px-3 font-mono text-[#7E22CE] dark:text-[#E9D5FF]">
                        {u.roles.join(', ')}
                      </td>
                      <td className="py-2.5 px-3 font-mono text-[#766B83] dark:text-slate-400">
                        {formatDateTime(u.last_login_at)}
                      </td>
                      <td className="py-2.5 px-4 text-right">
                        <button
                          onClick={() => setDeleteUserItem(u)}
                          className="p-1.5 text-[#DC2626] hover:bg-rose-50 dark:hover:bg-rose-950/30 rounded-lg cursor-pointer"
                        >
                          <Trash2 className="h-3.5 w-3.5" />
                        </button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </Panel>

          <Panel className="p-5 space-y-3 h-fit">
            <div className="flex items-center gap-2 text-sm font-semibold text-[#241B32] dark:text-slate-100">
              <span className="h-7 w-7 rounded-lg bg-[#F3E8FF] dark:bg-[#9333EA]/20 text-[#9333EA] flex items-center justify-center">
                <UserPlus className="h-4 w-4" />
              </span>
              <span>Tambah Akun Baru</span>
            </div>
            {userError && (
              <div className="rounded-lg bg-rose-50 dark:bg-rose-950/30 border border-rose-200 dark:border-rose-900 px-3 py-2 text-xs text-[#DC2626]">
                {userError}
              </div>
            )}
            <Input
              value={username}
              onChange={(e) => setUsername(e.target.value)}
              placeholder="Username"
            />
            <Input
              type="email"
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              placeholder="Email"
            />
            <Input
              value={fullName}
              onChange={(e) => setFullName(e.target.value)}
              placeholder="Nama Lengkap"
            />
            <Input
              type="password"
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              placeholder="Password (min 8 karakter)"
            />
            <Select value={role} onChange={(e) => setRole(e.target.value)}>
              <option value="super_admin">super_admin (Full Control &amp; Hapus Data)</option>
              <option value="admin">admin (Operasional Billing &amp; Pelanggan)</option>
              <option value="keuangan">keuangan (Invoice, Pembayaran &amp; Kas)</option>
              <option value="customer_service">customer_service (Pelanggan, WA &amp; Tagihan)</option>
              <option value="teknisi">teknisi (NOC, MikroTik &amp; RADIUS)</option>
              <option value="operator">operator (NOC Devices &amp; Alerts)</option>
              <option value="viewer">viewer (Read-Only Dashboard)</option>
            </Select>
            <Button
              className="w-full"
              onClick={() => createUser.mutate()}
              disabled={!username || !email || password.length < 8 || createUser.isPending}
            >
              Simpan Akun
            </Button>
          </Panel>
        </div>
      )}

      {tab === 'settings' && (
        <Panel className="p-5 space-y-4 max-w-2xl">
          <div className="flex items-center justify-between">
            <h3 className="text-sm font-semibold text-[#241B32] dark:text-slate-100">
              Konfigurasi Retensi &amp; Polling Global
            </h3>
            <Button size="sm" onClick={() => saveSettings.mutate()} disabled={saveSettings.isPending}>
              <Save className="h-3.5 w-3.5" />
              Simpan Pengaturan
            </Button>
          </div>
          <div className="space-y-3">
            {settings.map((s) => (
              <div key={s.key} className="grid grid-cols-1 sm:grid-cols-2 gap-2 items-center">
                <div>
                  <div className="font-mono text-xs font-semibold text-[#241B32] dark:text-slate-200">{s.key}</div>
                  <div className="text-[11px] text-[#766B83] dark:text-slate-400">{s.description}</div>
                </div>
                <Input
                  value={settingDraft[s.key] ?? s.value}
                  onChange={(e) =>
                    setSettingDraft((prev) => ({ ...prev, [s.key]: e.target.value }))
                  }
                />
              </div>
            ))}
          </div>
        </Panel>
      )}

      {tab === 'engine' && (
        <Panel className="overflow-hidden">
          <div className="p-4 border-b border-[#E9E2F0] dark:border-[#2C2240] flex flex-wrap items-center justify-between gap-2 text-xs">
            <span className="font-semibold text-sm text-[#241B32] dark:text-slate-100">
              Eksekusi Worker Monitoring Terbaru
            </span>
            <span className="font-mono text-[#766B83] dark:text-slate-400">
              DB: {engineData?.dbEngine || 'sqlite'} · Redis:{' '}
              {engineData?.redisConnected ? 'Connected' : 'In-Memory Queue'}
            </span>
          </div>
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead>
                <tr className="border-b border-[#E9E2F0] dark:border-[#2C2240] bg-[#FAF8FD] dark:bg-[#1E1730] text-[#766B83] dark:text-slate-400">
                  <th className="py-2.5 px-4 font-semibold">Perangkat</th>
                  <th className="py-2.5 px-3 font-semibold">Protokol</th>
                  <th className="py-2.5 px-3 font-semibold">Hasil</th>
                  <th className="py-2.5 px-3 font-semibold text-right">Durasi</th>
                  <th className="py-2.5 px-4 font-semibold">Dieksekusi</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#F1ECF7] dark:divide-[#2C2240]/70">
                {(engineData?.jobs || []).map((j) => (
                  <tr key={j.id} className="hover:bg-[#FAF8FD] dark:hover:bg-[#1F1833]/60">
                    <td className="py-2 px-4">
                      {j.device_name}{' '}
                      <span className="font-mono text-[#766B83] dark:text-slate-400">({j.management_ip})</span>
                    </td>
                    <td className="py-2 px-3 font-mono">{j.job_type}</td>
                    <td className="py-2 px-3">
                      <span className={j.status === 'OK' ? 'text-[#16A34A] font-semibold' : 'text-[#F59E0B] font-semibold'}>
                        {j.status}
                      </span>
                      {j.error_message && (
                        <span className="ml-2 text-[#766B83] dark:text-slate-400 truncate">{j.error_message}</span>
                      )}
                    </td>
                    <td className="py-2 px-3 text-right font-mono tabular-nums">
                      {j.duration_ms} ms
                    </td>
                    <td className="py-2 px-4 font-mono text-[#766B83] dark:text-slate-400">
                      {formatDateTime(j.executed_at)}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </Panel>
      )}

      {tab === 'audit' && (
        <Panel className="overflow-hidden">
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead>
                <tr className="border-b border-[#E9E2F0] dark:border-[#2C2240] bg-[#FAF8FD] dark:bg-[#1E1730] text-[#766B83] dark:text-slate-400">
                  <th className="py-3 px-4 font-semibold">Timestamp</th>
                  <th className="py-3 px-3 font-semibold">Aktor</th>
                  <th className="py-3 px-3 font-semibold">Aksi</th>
                  <th className="py-3 px-3 font-semibold">Resource</th>
                  <th className="py-3 px-4 font-semibold">Detail</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#F1ECF7] dark:divide-[#2C2240]/70">
                {auditLogs.map((log) => (
                  <tr key={log.id} className="hover:bg-[#FAF8FD] dark:hover:bg-[#1F1833]/60">
                    <td className="py-2.5 px-4 font-mono text-[#766B83] dark:text-slate-400 whitespace-nowrap">
                      {formatDateTime(log.created_at)}
                    </td>
                    <td className="py-2.5 px-3 font-medium">{log.username}</td>
                    <td className="py-2.5 px-3 font-mono text-[#7E22CE] dark:text-[#E9D5FF]">{log.action}</td>
                    <td className="py-2.5 px-3 font-mono text-[#766B83] dark:text-slate-400">
                      {log.resource_type} #{log.resource_id}
                    </td>
                    <td className="py-2.5 px-4">{log.details}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </Panel>
      )}

      <ConfirmDialog
        open={Boolean(deleteUserItem)}
        onClose={() => setDeleteUserItem(null)}
        onConfirm={() => {
          if (deleteUserItem) deleteUser.mutate(deleteUserItem.id);
        }}
        title="Hapus Akun Operator"
        description={`Yakin ingin menghapus akun "${deleteUserItem?.username || ''}"? Akses login pengguna ini akan langsung dicabut.`}
        confirmLabel="Hapus Akun"
        loading={deleteUser.isPending}
      />
    </div>
  );
}
