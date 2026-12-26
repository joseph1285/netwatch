import React, { useMemo, useState } from 'react';
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { Check, CheckCheck, Plus, Send, Trash2, BellRing, AlertTriangle, ShieldCheck } from 'lucide-react';
import { apiFetch } from '../lib/api';
import { formatDateTime } from '../lib/utils';
import {
  Button,
  ConfirmDialog,
  EmptyState,
  Input,
  Modal,
  Panel,
  SearchField,
  Select,
  StatCard,
  StatusText,
  Tabs,
  useToast,
} from './ui';
import { CustomerOfflineAlertTab } from './CustomerOfflineAlertTab';
import { TrafficAnomalySettingsPanel } from './TrafficAnomalySettingsPanel';

interface AlertRecord {
  id: number;
  device_id: number;
  device_name: string;
  management_ip: string;
  alert_type: string;
  severity: string;
  status: string;
  title: string;
  message: string;
  occurrence_count: number;
  escalated: number | boolean;
  acknowledged_by_username: string | null;
  triggered_at: string;
  resolved_at: string | null;
}

interface AlertRuleRecord {
  id: number;
  name: string;
  metric_type: string;
  device_type: string;
  warning_threshold: number | null;
  critical_threshold: number | null;
  consecutive_breaches: number;
  cooldown_seconds: number;
  escalation_minutes: number;
  enabled: number | boolean;
  notify_recovery: number | boolean;
}

interface NotificationChannelRecord {
  id: number;
  name: string;
  channel_type: 'telegram' | 'smtp';
  enabled: number | boolean;
  min_severity: string;
}

interface NotificationLogRecord {
  id: number;
  channel_type: string;
  recipient: string;
  status: string;
  error_message: string;
  sent_at: string;
}

export function AlertsView() {
  const queryClient = useQueryClient();
  const { toast } = useToast();
  const [tab, setTab] = useState<'alerts' | 'rules' | 'channels' | 'offline'>('alerts');
  const [statusFilter, setStatusFilter] = useState('all');
  const [severityFilter, setSeverityFilter] = useState('all');
  const [search, setSearch] = useState('');

  const [showChannelModal, setShowChannelModal] = useState(false);
  const [deleteChannelItem, setDeleteChannelItem] = useState<NotificationChannelRecord | null>(null);
  const [chType, setChType] = useState<'telegram' | 'smtp'>('telegram');
  const [chName, setChName] = useState('');
  const [chMinSev, setChMinSev] = useState('MEDIUM');
  const [tgToken, setTgToken] = useState('');
  const [tgChatId, setTgChatId] = useState('');
  const [smtpHost, setSmtpHost] = useState('');
  const [smtpPort, setSmtpPort] = useState('587');
  const [smtpUser, setSmtpUser] = useState('');
  const [smtpPass, setSmtpPass] = useState('');
  const [smtpFrom, setSmtpFrom] = useState('');
  const [smtpTo, setSmtpTo] = useState('');

  const { data: alerts = [] } = useQuery({
    queryKey: ['alerts', statusFilter, severityFilter],
    queryFn: () =>
      apiFetch<AlertRecord[]>(`/api/alerts?status=${statusFilter}&severity=${severityFilter}`),
    refetchInterval: 10000,
  });

  const { data: rules = [] } = useQuery({
    queryKey: ['alert-rules'],
    queryFn: () => apiFetch<AlertRuleRecord[]>('/api/alert-rules'),
  });

  const { data: channels = [] } = useQuery({
    queryKey: ['notification-channels'],
    queryFn: () => apiFetch<NotificationChannelRecord[]>('/api/notifications/channels'),
  });

  const { data: notifLogs = [] } = useQuery({
    queryKey: ['notification-logs'],
    queryFn: () => apiFetch<NotificationLogRecord[]>('/api/notifications/logs'),
  });

  const ackAlert = useMutation({
    mutationFn: (id: number) => apiFetch(`/api/alerts/${id}/ack`, { method: 'POST' }),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ['alerts'] });
      void queryClient.invalidateQueries({ queryKey: ['overview'] });
      toast({ title: 'Alert dikonfirmasi (Acknowledged)', variant: 'info' });
    },
  });

  const resolveAlert = useMutation({
    mutationFn: (id: number) => apiFetch(`/api/alerts/${id}/resolve`, { method: 'POST' }),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ['alerts'] });
      void queryClient.invalidateQueries({ queryKey: ['overview'] });
      toast({ title: 'Alert ditandai selesai (Resolved)', variant: 'success' });
    },
  });

  const ackAll = useMutation({
    mutationFn: () => apiFetch('/api/alerts/ack-all', { method: 'POST' }),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ['alerts'] });
      void queryClient.invalidateQueries({ queryKey: ['overview'] });
      toast({ title: 'Semua alert aktif telah di-acknowledge', variant: 'success' });
    },
  });

  const updateRule = useMutation({
    mutationFn: (rule: {
      id: number;
      warningThreshold: number | null;
      criticalThreshold: number | null;
      enabled: boolean;
    }) =>
      apiFetch(`/api/alert-rules/${rule.id}`, {
        method: 'PUT',
        body: JSON.stringify(rule),
      }),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ['alert-rules'] });
      toast({ title: 'Aturan threshold disimpan', variant: 'success' });
    },
  });

  const createChannel = useMutation({
    mutationFn: () =>
      apiFetch('/api/notifications/channels', {
        method: 'POST',
        body: JSON.stringify({
          name: chName,
          channelType: chType,
          minSeverity: chMinSev,
          config:
            chType === 'telegram'
              ? { botToken: tgToken, chatId: tgChatId }
              : {
                  host: smtpHost,
                  port: Number(smtpPort),
                  secure: Number(smtpPort) === 465,
                  username: smtpUser,
                  password: smtpPass,
                  from: smtpFrom,
                  to: smtpTo,
                },
        }),
      }),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ['notification-channels'] });
      setShowChannelModal(false);
      setChName('');
      setTgToken('');
      setTgChatId('');
      setSmtpPass('');
      toast({ title: 'Channel notifikasi berhasil disimpan', variant: 'success' });
    },
  });

  const testChannel = useMutation({
    mutationFn: (id: number) => apiFetch(`/api/notifications/channels/${id}/test`, { method: 'POST' }),
    onSuccess: () => {
      toast({ title: 'Pesan uji coba dikirim ke antrean', variant: 'info' });
      setTimeout(() => void queryClient.invalidateQueries({ queryKey: ['notification-logs'] }), 1200);
    },
  });

  const deleteChannel = useMutation({
    mutationFn: (id: number) => apiFetch(`/api/notifications/channels/${id}`, { method: 'DELETE' }),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ['notification-channels'] });
      setDeleteChannelItem(null);
      toast({ title: 'Channel notifikasi dihapus', variant: 'success' });
    },
  });

  const filteredAlerts = useMemo(() => {
    const q = search.trim().toLowerCase();
    if (!q) return alerts;
    return alerts.filter((a) =>
      `${a.device_name} ${a.management_ip} ${a.title} ${a.message}`.toLowerCase().includes(q)
    );
  }, [alerts, search]);

  const activeCount = alerts.filter((a) => a.status === 'ACTIVE').length;
  const criticalCount = alerts.filter((a) => a.severity === 'CRITICAL' && a.status !== 'RESOLVED').length;
  const resolvedCount = alerts.filter((a) => a.status === 'RESOLVED').length;

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h2 className="text-xl font-bold text-[#241B32] dark:text-slate-100">
            Alert Engine &amp; Notifikasi
          </h2>
          <p className="text-xs text-[#766B83] dark:text-slate-400">
            Deduplikasi insiden, threshold otomatis, eskalasi, dan pengiriman via Telegram / SMTP
          </p>
        </div>
        <Tabs
          value={tab}
          onChange={(v) => setTab(v as 'alerts' | 'rules' | 'channels' | 'offline')}
          items={[
            { id: 'alerts', label: 'Alerts & Riwayat', count: activeCount },
            { id: 'rules', label: 'Aturan Threshold', count: rules.length },
            { id: 'channels', label: 'Telegram & SMTP', count: channels.length },
            { id: 'offline', label: 'Pelanggan Offline' },
          ]}
        />
      </div>

      {/* KPI Strip */}
      <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
        <StatCard
          label="Alert Aktif"
          value={activeCount}
          hint="Menunggu penanganan NOC"
          icon={<BellRing className="h-4 w-4" />}
          accent={activeCount > 0 ? 'warning' : 'success'}
        />
        <StatCard
          label="Insiden Kritikal"
          value={criticalCount}
          hint="Prioritas penanganan tinggi"
          icon={<AlertTriangle className="h-4 w-4" />}
          accent={criticalCount > 0 ? 'danger' : 'purple'}
        />
        <StatCard
          label="Terselesaikan"
          value={resolvedCount}
          hint="Recovery & resolved events"
          icon={<ShieldCheck className="h-4 w-4" />}
          accent="success"
        />
      </div>

      {tab === 'alerts' && (
        <>
          <Panel className="p-3.5 flex flex-wrap items-center justify-between gap-3">
            <div className="flex flex-wrap items-center gap-2.5 flex-1 min-w-[240px]">
              <div className="w-full sm:w-64">
                <SearchField value={search} onChange={setSearch} placeholder="Cari device, IP, atau pesan alert..." />
              </div>
              <div className="w-36">
                <Select value={statusFilter} onChange={(e) => setStatusFilter(e.target.value)}>
                  <option value="all">Semua Status</option>
                  <option value="ACTIVE">Active</option>
                  <option value="ACKNOWLEDGED">Acknowledged</option>
                  <option value="RESOLVED">Resolved</option>
                </Select>
              </div>
              <div className="w-40">
                <Select value={severityFilter} onChange={(e) => setSeverityFilter(e.target.value)}>
                  <option value="all">Semua Severity</option>
                  <option value="CRITICAL">Critical</option>
                  <option value="HIGH">High</option>
                  <option value="MEDIUM">Medium</option>
                  <option value="INFO">Info</option>
                </Select>
              </div>
            </div>
            <Button variant="secondary" size="sm" onClick={() => ackAll.mutate()}>
              <CheckCheck className="h-3.5 w-3.5" />
              Acknowledge Semua Aktif
            </Button>
          </Panel>

          <Panel className="overflow-hidden">
            {filteredAlerts.length === 0 ? (
              <EmptyState
                title="Tidak ada alert yang cocok"
                description="Insiden aktif, pelanggaran threshold, dan event pemulihan akan muncul otomatis di sini."
              />
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-left text-xs">
                  <thead>
                    <tr className="border-b border-[#E9E2F0] dark:border-[#2C2240] bg-[#FAF8FD] dark:bg-[#1E1730] text-[#766B83] dark:text-slate-400">
                      <th className="py-3 px-4 font-semibold">Severity</th>
                      <th className="py-3 px-3 font-semibold">Status</th>
                      <th className="py-3 px-3 font-semibold">Perangkat</th>
                      <th className="py-3 px-3 font-semibold">Judul &amp; Detail</th>
                      <th className="py-3 px-3 font-semibold text-right">Hitungan</th>
                      <th className="py-3 px-3 font-semibold">Waktu Pemicu</th>
                      <th className="py-3 px-4 font-semibold text-right">Aksi</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[#F1ECF7] dark:divide-[#2C2240]/70">
                    {filteredAlerts.map((a) => (
                      <tr key={a.id} className="hover:bg-[#FAF8FD] dark:hover:bg-[#1F1833]/60 transition-colors">
                        <td className="py-2.5 px-4">
                          <StatusText status={a.severity} />
                        </td>
                        <td className="py-2.5 px-3">
                          <StatusText status={a.status} />
                        </td>
                        <td className="py-2.5 px-3">
                          <div className="font-semibold text-[#241B32] dark:text-slate-100">{a.device_name}</div>
                          <div className="font-mono text-[11px] text-[#766B83] dark:text-slate-400">{a.management_ip}</div>
                        </td>
                        <td className="py-2.5 px-3">
                          <div className="font-medium text-[#241B32] dark:text-slate-100">{a.title}</div>
                          <div className="text-[#766B83] dark:text-slate-400">{a.message}</div>
                        </td>
                        <td className="py-2.5 px-3 text-right font-mono tabular-nums">
                          {a.occurrence_count}x
                        </td>
                        <td className="py-2.5 px-3 font-mono text-[11px] text-[#766B83] dark:text-slate-400">
                          {formatDateTime(a.triggered_at)}
                        </td>
                        <td className="py-2.5 px-4 text-right">
                          <div className="inline-flex items-center gap-1">
                            {a.status === 'ACTIVE' && (
                              <Button
                                size="sm"
                                variant="secondary"
                                onClick={() => ackAlert.mutate(a.id)}
                              >
                                <Check className="h-3 w-3" />
                                Ack
                              </Button>
                            )}
                            {a.status !== 'RESOLVED' && (
                              <Button
                                size="sm"
                                variant="ghost"
                                onClick={() => resolveAlert.mutate(a.id)}
                              >
                                Resolve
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
        </>
      )}

      {tab === 'rules' && (
        <div className="space-y-4">
          <TrafficAnomalySettingsPanel />
          <Panel className="overflow-hidden">
            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead>
                  <tr className="border-b border-[#E9E2F0] dark:border-[#2C2240] bg-[#FAF8FD] dark:bg-[#1E1730] text-[#766B83] dark:text-slate-400">
                    <th className="py-3 px-4 font-semibold">Nama Aturan</th>
                    <th className="py-3 px-3 font-semibold">Metrik</th>
                    <th className="py-3 px-3 font-semibold">Warning</th>
                    <th className="py-3 px-3 font-semibold">Critical</th>
                    <th className="py-3 px-3 font-semibold text-right">Breaches / Cooldown</th>
                    <th className="py-3 px-4 font-semibold text-right">Aktif</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#F1ECF7] dark:divide-[#2C2240]/70">
                  {rules.map((r) => (
                    <RuleRow key={r.id} rule={r} onSave={(u) => updateRule.mutate(u)} />
                  ))}
                </tbody>
              </table>
            </div>
          </Panel>
        </div>
      )}

      {tab === 'channels' && (
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
          <Panel className="p-5 space-y-4">
            <div className="flex items-center justify-between">
              <div>
                <h3 className="text-sm font-semibold text-[#241B32] dark:text-slate-100">
                  Channel Notifikasi
                </h3>
                <p className="text-xs text-[#766B83] dark:text-slate-400">
                  Token bot dan password SMTP terenkripsi AES-256-GCM
                </p>
              </div>
              <Button size="sm" onClick={() => setShowChannelModal(true)}>
                <Plus className="h-3.5 w-3.5" />
                Tambah Channel
              </Button>
            </div>
            {channels.length === 0 ? (
              <EmptyState
                title="Belum ada channel notifikasi"
                description="Tambahkan Telegram Bot atau SMTP Email untuk menerima peringatan NOC otomatis."
              />
            ) : (
              <div className="divide-y divide-[#F1ECF7] dark:divide-[#2C2240]">
                {channels.map((c) => (
                  <div key={c.id} className="py-3 flex items-center justify-between gap-3 text-xs">
                    <div>
                      <div className="font-semibold text-[#241B32] dark:text-slate-100">{c.name}</div>
                      <div className="text-[#766B83] dark:text-slate-400 uppercase font-mono text-[11px]">
                        {c.channel_type} · Min severity: {c.min_severity}
                      </div>
                    </div>
                    <div className="flex items-center gap-1.5">
                      <Button
                        size="sm"
                        variant="secondary"
                        onClick={() => testChannel.mutate(c.id)}
                      >
                        <Send className="h-3 w-3" />
                        Test
                      </Button>
                      <button
                        onClick={() => setDeleteChannelItem(c)}
                        className="p-1.5 text-[#DC2626] hover:bg-rose-50 dark:hover:bg-rose-950/30 rounded-lg cursor-pointer"
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                      </button>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </Panel>

          <Panel className="p-5 space-y-3">
            <h3 className="text-sm font-semibold text-[#241B32] dark:text-slate-100">
              Log Pengiriman Notifikasi
            </h3>
            {notifLogs.length === 0 ? (
              <p className="text-xs text-[#766B83] dark:text-slate-400 py-8 text-center">
                Belum ada notifikasi yang dikirim.
              </p>
            ) : (
              <div className="max-h-80 overflow-y-auto divide-y divide-[#F1ECF7] dark:divide-[#2C2240] text-xs">
                {notifLogs.map((l) => (
                  <div key={l.id} className="py-2.5 flex items-center justify-between gap-3">
                    <div className="min-w-0">
                      <div className="font-mono">
                        <span className={l.status === 'SENT' ? 'text-[#16A34A]' : 'text-[#DC2626]'}>
                          {l.status}
                        </span>{' '}
                        · {l.channel_type} · {l.recipient}
                      </div>
                      {l.error_message && (
                        <div className="text-[11px] text-[#DC2626] dark:text-rose-400 truncate">
                          {l.error_message}
                        </div>
                      )}
                    </div>
                    <span className="font-mono text-[11px] text-[#766B83] dark:text-slate-400 shrink-0">
                      {formatDateTime(l.sent_at)}
                    </span>
                  </div>
                ))}
              </div>
            )}
          </Panel>
        </div>
      )}

      {tab === 'offline' && (
        <CustomerOfflineAlertTab
          channels={channels}
          onOpenChannelsTab={() => setTab('channels')}
        />
      )}

      <Modal
        open={showChannelModal}
        onClose={() => setShowChannelModal(false)}
        title="Tambah Channel Notifikasi"
        subtitle="Hubungkan bot Telegram atau server email SMTP"
      >
        <div className="space-y-3">
          <div>
            <label className="block text-xs font-semibold mb-1 text-[#241B32] dark:text-slate-200">
              Nama Channel
            </label>
            <Input
              value={chName}
              onChange={(e) => setChName(e.target.value)}
              placeholder="NOC On-Call Telegram"
            />
          </div>
          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="block text-xs font-semibold mb-1 text-[#241B32] dark:text-slate-200">
                Tipe Channel
              </label>
              <Select
                value={chType}
                onChange={(e) => setChType(e.target.value as 'telegram' | 'smtp')}
              >
                <option value="telegram">Telegram Bot</option>
                <option value="smtp">SMTP Email</option>
              </Select>
            </div>
            <div>
              <label className="block text-xs font-semibold mb-1 text-[#241B32] dark:text-slate-200">
                Minimum Severity
              </label>
              <Select value={chMinSev} onChange={(e) => setChMinSev(e.target.value)}>
                <option value="MEDIUM">Medium</option>
                <option value="HIGH">High</option>
                <option value="CRITICAL">Critical</option>
              </Select>
            </div>
          </div>

          {chType === 'telegram' ? (
            <>
              <div>
                <label className="block text-xs font-semibold mb-1 text-[#241B32] dark:text-slate-200">
                  Bot Token
                </label>
                <Input
                  type="password"
                  value={tgToken}
                  onChange={(e) => setTgToken(e.target.value)}
                  placeholder="123456:ABC-DEF..."
                />
              </div>
              <div>
                <label className="block text-xs font-semibold mb-1 text-[#241B32] dark:text-slate-200">
                  Target Chat / Group ID
                </label>
                <Input
                  value={tgChatId}
                  onChange={(e) => setTgChatId(e.target.value)}
                  placeholder="-1001234567890"
                />
              </div>
            </>
          ) : (
            <div className="space-y-2.5">
              <div className="grid grid-cols-3 gap-2">
                <div className="col-span-2">
                  <label className="block text-xs font-semibold mb-1 text-[#241B32] dark:text-slate-200">
                    SMTP Host
                  </label>
                  <Input
                    value={smtpHost}
                    onChange={(e) => setSmtpHost(e.target.value)}
                    placeholder="mail.company.local"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold mb-1 text-[#241B32] dark:text-slate-200">
                    Port
                  </label>
                  <Input
                    type="number"
                    value={smtpPort}
                    onChange={(e) => setSmtpPort(e.target.value)}
                  />
                </div>
              </div>
              <div className="grid grid-cols-2 gap-2">
                <Input
                  value={smtpUser}
                  onChange={(e) => setSmtpUser(e.target.value)}
                  placeholder="SMTP Username"
                />
                <Input
                  type="password"
                  value={smtpPass}
                  onChange={(e) => setSmtpPass(e.target.value)}
                  placeholder="SMTP Password"
                />
              </div>
              <Input
                value={smtpFrom}
                onChange={(e) => setSmtpFrom(e.target.value)}
                placeholder="From: netwatch@company.local"
              />
              <Input
                value={smtpTo}
                onChange={(e) => setSmtpTo(e.target.value)}
                placeholder="To: noc-team@company.local"
              />
            </div>
          )}

          <div className="flex justify-end gap-2 pt-3 border-t border-[#E9E2F0] dark:border-[#2C2240]">
            <Button variant="ghost" onClick={() => setShowChannelModal(false)}>
              Batal
            </Button>
            <Button onClick={() => createChannel.mutate()} disabled={!chName.trim()}>
              Simpan Channel
            </Button>
          </div>
        </div>
      </Modal>

      <ConfirmDialog
        open={Boolean(deleteChannelItem)}
        onClose={() => setDeleteChannelItem(null)}
        onConfirm={() => {
          if (deleteChannelItem) deleteChannel.mutate(deleteChannelItem.id);
        }}
        title="Hapus Channel Notifikasi"
        description={`Yakin ingin menghapus channel "${deleteChannelItem?.name || ''}"?`}
        confirmLabel="Hapus Channel"
        loading={deleteChannel.isPending}
      />
    </div>
  );
}

function RuleRow({
  rule,
  onSave,
}: {
  rule: AlertRuleRecord;
  onSave: (u: {
    id: number;
    warningThreshold: number | null;
    criticalThreshold: number | null;
    enabled: boolean;
  }) => void;
}) {
  const [warn, setWarn] = useState(
    rule.warning_threshold !== null ? String(rule.warning_threshold) : ''
  );
  const [crit, setCrit] = useState(
    rule.critical_threshold !== null ? String(rule.critical_threshold) : ''
  );
  const [enabled, setEnabled] = useState(Boolean(rule.enabled));

  return (
    <tr className="hover:bg-[#FAF8FD] dark:hover:bg-[#1F1833]/60 transition-colors">
      <td className="py-2.5 px-4 font-medium text-[#241B32] dark:text-slate-100">{rule.name}</td>
      <td className="py-2.5 px-3 font-mono text-[#766B83] dark:text-slate-400">{rule.metric_type}</td>
      <td className="py-2.5 px-3">
        <Input
          type="number"
          value={warn}
          onChange={(e) => setWarn(e.target.value)}
          onBlur={() =>
            onSave({
              id: rule.id,
              warningThreshold: warn !== '' ? Number(warn) : null,
              criticalThreshold: crit !== '' ? Number(crit) : null,
              enabled,
            })
          }
          className="w-24 py-1 text-xs font-mono"
        />
      </td>
      <td className="py-2.5 px-3">
        <Input
          type="number"
          value={crit}
          onChange={(e) => setCrit(e.target.value)}
          onBlur={() =>
            onSave({
              id: rule.id,
              warningThreshold: warn !== '' ? Number(warn) : null,
              criticalThreshold: crit !== '' ? Number(crit) : null,
              enabled,
            })
          }
          className="w-24 py-1 text-xs font-mono"
        />
      </td>
      <td className="py-2.5 px-3 text-right font-mono tabular-nums text-[#766B83] dark:text-slate-400">
        {rule.consecutive_breaches}x · {rule.cooldown_seconds}s
      </td>
      <td className="py-2.5 px-4 text-right">
        <input
          type="checkbox"
          checked={enabled}
          className="h-4 w-4 accent-[#9333EA] cursor-pointer"
          onChange={(e) => {
            setEnabled(e.target.checked);
            onSave({
              id: rule.id,
              warningThreshold: warn !== '' ? Number(warn) : null,
              criticalThreshold: crit !== '' ? Number(crit) : null,
              enabled: e.target.checked,
            });
          }}
        />
      </td>
    </tr>
  );
}
