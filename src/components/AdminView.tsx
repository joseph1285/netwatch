import React, { useState } from 'react';
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { UserPlus, Trash2, Save } from 'lucide-react';
import { apiFetch } from '../lib/api';
import { formatDateTime } from '../lib/utils';
import { Button, Input, Panel, Select } from './ui';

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
  const [tab, setTab] = useState<'users' | 'settings' | 'engine' | 'audit'>('users');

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
    },
    onError: (err: unknown) => {
      setUserError(err instanceof Error ? err.message : 'Failed to create user');
    },
  });

  const deleteUser = useMutation({
    mutationFn: (id: number) => apiFetch(`/api/users/${id}`, { method: 'DELETE' }),
    onSuccess: () => void queryClient.invalidateQueries({ queryKey: ['admin-users'] }),
  });

  const saveSettings = useMutation({
    mutationFn: () =>
      apiFetch('/api/settings', {
        method: 'PUT',
        body: JSON.stringify({ settings: settingDraft }),
      }),
    onSuccess: () => void queryClient.invalidateQueries({ queryKey: ['system-settings'] }),
  });

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h2 className="text-xl font-semibold text-slate-900 dark:text-slate-100">
            Administration, RBAC &amp; Audit
          </h2>
          <p className="text-xs text-slate-500 dark:text-slate-400">
            Role-based access control, retention policies, background worker queue, and security audit trail
          </p>
        </div>

        <div className="flex items-center gap-1 rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-100 dark:bg-[#0F172A] p-1">
          {[
            { id: 'users', label: 'Users & Roles' },
            { id: 'settings', label: 'System Settings' },
            { id: 'engine', label: 'Worker Jobs' },
            { id: 'audit', label: 'Audit Logs' },
          ].map((t) => (
            <button
              key={t.id}
              onClick={() => setTab(t.id as 'users' | 'settings' | 'engine' | 'audit')}
              className={`px-3 py-1.5 text-xs font-medium rounded-md cursor-pointer ${
                tab === t.id
                  ? 'bg-white dark:bg-[#1E293B] text-slate-900 dark:text-slate-100'
                  : 'text-slate-500'
              }`}
            >
              {t.label}
            </button>
          ))}
        </div>
      </div>

      {tab === 'users' && (
        <div className="grid grid-cols-1 lg:grid-cols-3 gap-4">
          <Panel className="lg:col-span-2 overflow-hidden">
            <div className="p-4 border-b border-slate-200 dark:border-slate-800 text-sm font-semibold">
              Operator &amp; Billing Staff Accounts
            </div>
            <table className="w-full text-left text-xs">
              <thead>
                <tr className="border-b border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-[#0F172A] text-slate-500">
                  <th className="py-2 px-4 font-medium">User</th>
                  <th className="py-2 px-3 font-medium">Role</th>
                  <th className="py-2 px-3 font-medium">Last Login</th>
                  <th className="py-2 px-4 font-medium text-right">Action</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-slate-800/70">
                {users.map((u) => (
                  <tr key={u.id}>
                    <td className="py-2.5 px-4">
                      <div className="font-medium">{u.username}</div>
                      <div className="text-slate-500">{u.email}</div>
                    </td>
                    <td className="py-2.5 px-3 font-mono">{u.roles.join(', ')}</td>
                    <td className="py-2.5 px-3 font-mono text-slate-500">
                      {formatDateTime(u.last_login_at)}
                    </td>
                    <td className="py-2.5 px-4 text-right">
                      <button
                        onClick={() => deleteUser.mutate(u.id)}
                        className="p-1.5 text-red-500 hover:bg-red-50 dark:hover:bg-red-950/30 rounded cursor-pointer"
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </Panel>

          <Panel className="p-4 space-y-3">
            <div className="flex items-center gap-2 text-sm font-semibold">
              <UserPlus className="h-4 w-4 text-blue-500" />
              <span>Create Account</span>
            </div>
            {userError && (
              <div className="text-xs text-red-500">{userError}</div>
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
              placeholder="Full Name"
            />
            <Input
              type="password"
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              placeholder="Password (min 8 chars)"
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
              disabled={!username || !email || password.length < 8}
            >
              Add User
            </Button>
          </Panel>
        </div>
      )}

      {tab === 'settings' && (
        <Panel className="p-5 space-y-4 max-w-2xl">
          <div className="flex items-center justify-between">
            <h3 className="text-sm font-semibold">Global Retention &amp; Polling Configuration</h3>
            <Button size="sm" onClick={() => saveSettings.mutate()} disabled={saveSettings.isPending}>
              <Save className="h-3.5 w-3.5" />
              Save Settings
            </Button>
          </div>
          <div className="space-y-3">
            {settings.map((s) => (
              <div key={s.key} className="grid grid-cols-1 sm:grid-cols-2 gap-2 items-center">
                <div>
                  <div className="font-mono text-xs font-medium">{s.key}</div>
                  <div className="text-[11px] text-slate-500">{s.description}</div>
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
          <div className="p-4 border-b border-slate-200 dark:border-slate-800 flex flex-wrap items-center justify-between gap-2 text-xs">
            <span className="font-semibold text-sm">Recent Monitoring Worker Executions</span>
            <span className="font-mono text-slate-500">
              DB: {engineData?.dbEngine || 'sqlite'} · Redis:{' '}
              {engineData?.redisConnected ? 'Connected' : 'In-Memory Queue'}
            </span>
          </div>
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead>
                <tr className="border-b border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-[#0F172A] text-slate-500">
                  <th className="py-2 px-4 font-medium">Device</th>
                  <th className="py-2 px-3 font-medium">Protocol</th>
                  <th className="py-2 px-3 font-medium">Result</th>
                  <th className="py-2 px-3 font-medium text-right">Duration</th>
                  <th className="py-2 px-4 font-medium">Executed</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-slate-800/70">
                {(engineData?.jobs || []).map((j) => (
                  <tr key={j.id}>
                    <td className="py-2 px-4">
                      {j.device_name}{' '}
                      <span className="font-mono text-slate-400">({j.management_ip})</span>
                    </td>
                    <td className="py-2 px-3 font-mono">{j.job_type}</td>
                    <td className="py-2 px-3">
                      <span className={j.status === 'OK' ? 'text-emerald-500' : 'text-amber-500'}>
                        {j.status}
                      </span>
                      {j.error_message && (
                        <span className="ml-2 text-slate-400 truncate">{j.error_message}</span>
                      )}
                    </td>
                    <td className="py-2 px-3 text-right font-mono tabular-nums">
                      {j.duration_ms} ms
                    </td>
                    <td className="py-2 px-4 font-mono text-slate-500">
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
                <tr className="border-b border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-[#0F172A] text-slate-500">
                  <th className="py-2.5 px-4 font-medium">Timestamp</th>
                  <th className="py-2.5 px-3 font-medium">Actor</th>
                  <th className="py-2.5 px-3 font-medium">Action</th>
                  <th className="py-2.5 px-3 font-medium">Resource</th>
                  <th className="py-2.5 px-4 font-medium">Details</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-slate-800/70">
                {auditLogs.map((log) => (
                  <tr key={log.id}>
                    <td className="py-2 px-4 font-mono text-slate-500 whitespace-nowrap">
                      {formatDateTime(log.created_at)}
                    </td>
                    <td className="py-2 px-3 font-medium">{log.username}</td>
                    <td className="py-2 px-3 font-mono">{log.action}</td>
                    <td className="py-2 px-3 font-mono text-slate-500">
                      {log.resource_type} #{log.resource_id}
                    </td>
                    <td className="py-2 px-4">{log.details}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </Panel>
      )}
    </div>
  );
}
