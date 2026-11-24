import React, { useState } from 'react';
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { Check, CheckCheck, Plus, Send, Trash2, X } from 'lucide-react';
import { apiFetch } from '../lib/api';
import { formatDateTime } from '../lib/utils';
import { Button, Input, Panel, Select, StatusText, EmptyState } from './ui';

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
  const [tab, setTab] = useState<'alerts' | 'rules' | 'channels'>('alerts');
  const [statusFilter, setStatusFilter] = useState('all');
  const [severityFilter, setSeverityFilter] = useState('all');

  const [showChannelModal, setShowChannelModal] = useState(false);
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
    },
  });

  const resolveAlert = useMutation({
    mutationFn: (id: number) => apiFetch(`/api/alerts/${id}/resolve`, { method: 'POST' }),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ['alerts'] });
      void queryClient.invalidateQueries({ queryKey: ['overview'] });
    },
  });

  const ackAll = useMutation({
    mutationFn: () => apiFetch('/api/alerts/ack-all', { method: 'POST' }),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ['alerts'] });
      void queryClient.invalidateQueries({ queryKey: ['overview'] });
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
    onSuccess: () => void queryClient.invalidateQueries({ queryKey: ['alert-rules'] }),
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
    },
  });

  const testChannel = useMutation({
    mutationFn: (id: number) => apiFetch(`/api/notifications/channels/${id}/test`, { method: 'POST' }),
    onSuccess: () => {
      setTimeout(() => void queryClient.invalidateQueries({ queryKey: ['notification-logs'] }), 1200);
    },
  });

  const deleteChannel = useMutation({
    mutationFn: (id: number) => apiFetch(`/api/notifications/channels/${id}`, { method: 'DELETE' }),
    onSuccess: () => void queryClient.invalidateQueries({ queryKey: ['notification-channels'] }),
  });

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h2 className="text-xl font-semibold text-slate-900 dark:text-slate-100">
            Alert Engine &amp; Notifications
          </h2>
          <p className="text-xs text-slate-500 dark:text-slate-400">
            Deduplication, cooldown gating, escalation, recovery alerts, Telegram &amp; SMTP delivery
          </p>
        </div>
        <div className="flex items-center gap-1 rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-100 dark:bg-[#0F172A] p-1">
          {[
            { id: 'alerts', label: 'Alerts & History' },
            { id: 'rules', label: 'Threshold Rules' },
            { id: 'channels', label: 'Telegram & SMTP' },
          ].map((t) => (
            <button
              key={t.id}
              onClick={() => setTab(t.id as 'alerts' | 'rules' | 'channels')}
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

      {tab === 'alerts' && (
        <>
          <Panel className="p-3 flex flex-wrap items-center justify-between gap-3">
            <div className="flex flex-wrap items-center gap-3">
              <div className="w-40">
                <Select value={statusFilter} onChange={(e) => setStatusFilter(e.target.value)}>
                  <option value="all">All States</option>
                  <option value="ACTIVE">Active</option>
                  <option value="ACKNOWLEDGED">Acknowledged</option>
                  <option value="RESOLVED">Resolved</option>
                </Select>
              </div>
              <div className="w-40">
                <Select value={severityFilter} onChange={(e) => setSeverityFilter(e.target.value)}>
                  <option value="all">All Severities</option>
                  <option value="CRITICAL">Critical</option>
                  <option value="HIGH">High</option>
                  <option value="MEDIUM">Medium</option>
                  <option value="INFO">Info</option>
                </Select>
              </div>
            </div>
            <Button variant="secondary" size="sm" onClick={() => ackAll.mutate()}>
              <CheckCheck className="h-3.5 w-3.5" />
              Acknowledge All Active
            </Button>
          </Panel>

          <Panel className="overflow-hidden">
            {alerts.length === 0 ? (
              <EmptyState
                title="No alerts match your filters"
                description="Active incidents, threshold breaches, and resolved recovery events appear here automatically."
              />
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-left text-xs">
                  <thead>
                    <tr className="border-b border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-[#0F172A] text-slate-500">
                      <th className="py-2.5 px-4 font-medium">Severity</th>
                      <th className="py-2.5 px-3 font-medium">State</th>
                      <th className="py-2.5 px-3 font-medium">Device</th>
                      <th className="py-2.5 px-3 font-medium">Alert &amp; Details</th>
                      <th className="py-2.5 px-3 font-medium text-right">Count</th>
                      <th className="py-2.5 px-3 font-medium">Triggered</th>
                      <th className="py-2.5 px-4 font-medium text-right">Actions</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100 dark:divide-slate-800/70">
                    {alerts.map((a) => (
                      <tr key={a.id} className="hover:bg-slate-50 dark:hover:bg-slate-800/35">
                        <td className="py-2.5 px-4">
                          <StatusText status={a.severity} />
                        </td>
                        <td className="py-2.5 px-3">
                          <StatusText status={a.status} />
                        </td>
                        <td className="py-2.5 px-3">
                          <div className="font-medium">{a.device_name}</div>
                          <div className="font-mono text-[11px] text-slate-500">{a.management_ip}</div>
                        </td>
                        <td className="py-2.5 px-3">
                          <div className="font-medium">{a.title}</div>
                          <div className="text-slate-500 dark:text-slate-400">{a.message}</div>
                        </td>
                        <td className="py-2.5 px-3 text-right font-mono tabular-nums">
                          {a.occurrence_count}x
                        </td>
                        <td className="py-2.5 px-3 font-mono text-[11px] text-slate-500">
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
        <Panel className="overflow-hidden">
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead>
                <tr className="border-b border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-[#0F172A] text-slate-500">
                  <th className="py-2.5 px-4 font-medium">Rule Name</th>
                  <th className="py-2.5 px-3 font-medium">Metric</th>
                  <th className="py-2.5 px-3 font-medium">Warning</th>
                  <th className="py-2.5 px-3 font-medium">Critical</th>
                  <th className="py-2.5 px-3 font-medium text-right">Breaches / Cooldown</th>
                  <th className="py-2.5 px-4 font-medium text-right">Enabled</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-slate-800/70">
                {rules.map((r) => (
                  <RuleRow key={r.id} rule={r} onSave={(u) => updateRule.mutate(u)} />
                ))}
              </tbody>
            </table>
          </div>
        </Panel>
      )}

      {tab === 'channels' && (
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
          <Panel className="p-4 space-y-4">
            <div className="flex items-center justify-between">
              <div>
                <h3 className="text-sm font-semibold">Notification Channels</h3>
                <p className="text-xs text-slate-500">
                  Bot tokens and SMTP passwords are encrypted with AES-256-GCM
                </p>
              </div>
              <Button size="sm" onClick={() => setShowChannelModal(true)}>
                <Plus className="h-3.5 w-3.5" />
                Add Channel
              </Button>
            </div>
            {channels.length === 0 ? (
              <EmptyState
                title="No notification channels configured"
                description="Add a Telegram Bot or SMTP Email relay to receive asynchronous NOC alerts."
              />
            ) : (
              <div className="divide-y divide-slate-100 dark:divide-slate-800">
                {channels.map((c) => (
                  <div key={c.id} className="py-3 flex items-center justify-between gap-3 text-xs">
                    <div>
                      <div className="font-semibold">{c.name}</div>
                      <div className="text-slate-500 uppercase font-mono text-[11px]">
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
                        onClick={() => deleteChannel.mutate(c.id)}
                        className="p-1.5 text-red-500 hover:bg-red-50 dark:hover:bg-red-950/30 rounded cursor-pointer"
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                      </button>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </Panel>

          <Panel className="p-4 space-y-3">
            <h3 className="text-sm font-semibold">Delivery Queue Logs</h3>
            {notifLogs.length === 0 ? (
              <p className="text-xs text-slate-500 py-8 text-center">No notifications dispatched yet.</p>
            ) : (
              <div className="max-h-80 overflow-y-auto divide-y divide-slate-100 dark:divide-slate-800 text-xs">
                {notifLogs.map((l) => (
                  <div key={l.id} className="py-2 flex items-center justify-between gap-3">
                    <div className="min-w-0">
                      <div className="font-mono">
                        <span className={l.status === 'SENT' ? 'text-emerald-500' : 'text-red-500'}>
                          {l.status}
                        </span>{' '}
                        · {l.channel_type} · {l.recipient}
                      </div>
                      {l.error_message && (
                        <div className="text-[11px] text-red-400 truncate">{l.error_message}</div>
                      )}
                    </div>
                    <span className="font-mono text-[11px] text-slate-400 shrink-0">
                      {formatDateTime(l.sent_at)}
                    </span>
                  </div>
                ))}
              </div>
            )}
          </Panel>
        </div>
      )}

      {showChannelModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4">
          <Panel className="w-full max-w-md p-6 space-y-4">
            <div className="flex items-center justify-between">
              <h3 className="text-base font-semibold">Add Notification Channel</h3>
              <button onClick={() => setShowChannelModal(false)} className="cursor-pointer">
                <X className="h-4 w-4" />
              </button>
            </div>
            <div className="space-y-3">
              <div>
                <label className="block text-xs font-medium mb-1">Channel Name</label>
                <Input
                  value={chName}
                  onChange={(e) => setChName(e.target.value)}
                  placeholder="NOC On-Call Telegram"
                />
              </div>
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-medium mb-1">Channel Type</label>
                  <Select
                    value={chType}
                    onChange={(e) => setChType(e.target.value as 'telegram' | 'smtp')}
                  >
                    <option value="telegram">Telegram Bot</option>
                    <option value="smtp">SMTP Email</option>
                  </Select>
                </div>
                <div>
                  <label className="block text-xs font-medium mb-1">Minimum Severity</label>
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
                    <label className="block text-xs font-medium mb-1">Bot Token</label>
                    <Input
                      type="password"
                      value={tgToken}
                      onChange={(e) => setTgToken(e.target.value)}
                      placeholder="123456:ABC-DEF..."
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-medium mb-1">Target Chat / Group ID</label>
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
                      <label className="block text-xs font-medium mb-1">SMTP Host</label>
                      <Input
                        value={smtpHost}
                        onChange={(e) => setSmtpHost(e.target.value)}
                        placeholder="mail.company.local"
                      />
                    </div>
                    <div>
                      <label className="block text-xs font-medium mb-1">Port</label>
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
            </div>
            <div className="flex justify-end gap-2">
              <Button variant="ghost" onClick={() => setShowChannelModal(false)}>
                Cancel
              </Button>
              <Button onClick={() => createChannel.mutate()} disabled={!chName.trim()}>
                Save Channel
              </Button>
            </div>
          </Panel>
        </div>
      )}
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
    <tr className="hover:bg-slate-50 dark:hover:bg-slate-800/35">
      <td className="py-2.5 px-4 font-medium">{rule.name}</td>
      <td className="py-2.5 px-3 font-mono text-slate-500">{rule.metric_type}</td>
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
      <td className="py-2.5 px-3 text-right font-mono tabular-nums text-slate-500">
        {rule.consecutive_breaches}x · {rule.cooldown_seconds}s
      </td>
      <td className="py-2.5 px-4 text-right">
        <input
          type="checkbox"
          checked={enabled}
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
