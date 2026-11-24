import React, { useMemo, useState, useCallback } from 'react';
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import {
  ReactFlow,
  Background,
  Controls,
  MiniMap,
  Handle,
  Position,
  useNodesState,
  useEdgesState,
  type Node,
  type Edge,
  type Connection,
  type NodeProps,
  type OnNodeDrag,
} from '@xyflow/react';
import '@xyflow/react/dist/style.css';
import { Plus, Wand2, Trash2, Edit3, ExternalLink, X } from 'lucide-react';
import { apiFetch } from '../lib/api';
import { useAppStore } from '../store/authStore';
import { formatBps, TOPOLOGY_ROLE_LABELS } from '../lib/utils';
import { Button, Input, Panel, Select, StatusText } from './ui';

interface TopoNodeRow {
  id: number;
  device_name: string;
  hostname: string;
  management_ip: string;
  device_type: string;
  topology_role: string;
  status: string;
  cpu_usage: number | null;
  ram_usage: number | null;
  latency_ms: number | null;
  rx_bps: number;
  tx_bps: number;
  group_name: string | null;
  pos_x: number;
  pos_y: number;
}

interface TopoLinkRow {
  id: number;
  source_device_id: number;
  target_device_id: number;
  source_interface: string;
  target_interface: string;
  bandwidth_bps: number;
  label: string;
  link_status: string;
  discovery_mode: string;
  source_name: string;
  target_name: string;
  traffic_bps: number;
  utilization_pct: number;
}

interface CustomNodeData extends Record<string, unknown> {
  device: TopoNodeRow;
}

function NocDeviceNode({ data, selected }: NodeProps<Node<CustomNodeData>>) {
  const dev = data.device;
  const statusStyles: Record<string, string> = {
    UP: 'border-emerald-500/70',
    DEGRADED: 'border-amber-500/80',
    DOWN: 'border-red-500/80',
    UNKNOWN: 'border-slate-400/60',
  };

  return (
    <div
      className={`min-w-[210px] rounded-lg border-2 bg-white dark:bg-[#11192B] text-slate-900 dark:text-slate-100 px-3 py-2.5 shadow-sm transition-shadow ${
        statusStyles[dev.status] || statusStyles.UNKNOWN
      } ${selected ? 'ring-2 ring-blue-500' : ''}`}
    >
      <Handle type="target" position={Position.Top} className="!bg-blue-500 !w-2.5 !h-2.5" />
      <div className="flex items-start justify-between gap-2">
        <div className="min-w-0">
          <div className="text-xs font-semibold truncate">{dev.device_name}</div>
          <div className="font-mono text-[11px] text-slate-500 dark:text-slate-400">
            {dev.management_ip}
          </div>
        </div>
        <StatusText status={dev.status} />
      </div>
      <div className="mt-1.5 text-[11px] text-slate-500 dark:text-slate-400">
        {TOPOLOGY_ROLE_LABELS[dev.topology_role] || dev.device_type}
        {dev.group_name ? ` · ${dev.group_name}` : ''}
      </div>
      <div className="mt-2 pt-1.5 border-t border-slate-100 dark:border-slate-800 grid grid-cols-3 gap-1 font-mono tabular-nums text-[11px]">
        <div>
          <span className="text-slate-400">CPU </span>
          <span>{dev.cpu_usage !== null ? `${dev.cpu_usage.toFixed(0)}%` : 'N/A'}</span>
        </div>
        <div>
          <span className="text-slate-400">RAM </span>
          <span>{dev.ram_usage !== null ? `${dev.ram_usage.toFixed(0)}%` : 'N/A'}</span>
        </div>
        <div className="text-right">
          <span>{dev.latency_ms !== null ? `${dev.latency_ms.toFixed(0)}ms` : 'N/A'}</span>
        </div>
      </div>
      <Handle type="source" position={Position.Bottom} className="!bg-blue-500 !w-2.5 !h-2.5" />
    </div>
  );
}

const nodeTypes = { nocDevice: NocDeviceNode };

export function TopologyView() {
  const queryClient = useQueryClient();
  const openDeviceDetail = useAppStore((s) => s.openDeviceDetail);
  const theme = useAppStore((s) => s.theme);

  const [groupFilter, setGroupFilter] = useState('all');
  const [selectedDevice, setSelectedDevice] = useState<TopoNodeRow | null>(null);
  const [selectedLink, setSelectedLink] = useState<TopoLinkRow | null>(null);
  const [showLinkModal, setShowLinkModal] = useState(false);

  const [linkForm, setLinkForm] = useState({
    id: 0,
    sourceDeviceId: '',
    targetDeviceId: '',
    sourceInterface: 'ether1',
    targetInterface: 'ether1',
    bandwidthMbps: '1000',
    label: '',
  });

  const { data } = useQuery({
    queryKey: ['topology'],
    queryFn: () => apiFetch<{ nodes: TopoNodeRow[]; links: TopoLinkRow[] }>('/api/topology'),
    refetchInterval: 12000,
  });

  const groups = useMemo(() => {
    const set = new Set<string>();
    (data?.nodes || []).forEach((n) => {
      if (n.group_name) set.add(n.group_name);
    });
    return Array.from(set);
  }, [data]);

  const filteredNodes = useMemo(() => {
    const raw = data?.nodes || [];
    if (groupFilter === 'all') return raw;
    return raw.filter((n) => n.group_name === groupFilter);
  }, [data, groupFilter]);

  const initialNodes: Node<CustomNodeData>[] = useMemo(
    () =>
      filteredNodes.map((dev) => ({
        id: String(dev.id),
        type: 'nocDevice',
        position: { x: dev.pos_x, y: dev.pos_y },
        data: { device: dev },
      })),
    [filteredNodes]
  );

  const initialEdges: Edge[] = useMemo(() => {
    const visibleIds = new Set(filteredNodes.map((n) => n.id));
    return (data?.links || [])
      .filter((l) => visibleIds.has(l.source_device_id) && visibleIds.has(l.target_device_id))
      .map((l) => {
        const stroke =
          l.link_status === 'DOWN'
            ? '#DC2626'
            : l.link_status === 'DEGRADED'
              ? '#D97706'
              : '#16A34A';
        return {
          id: String(l.id),
          source: String(l.source_device_id),
          target: String(l.target_device_id),
          animated: l.link_status === 'UP',
          label: `${l.source_interface} ↔ ${l.target_interface} · ${formatBps(l.traffic_bps)} (${l.utilization_pct}%)`,
          labelStyle: { fontSize: 10, fill: theme === 'dark' ? '#CBD5E1' : '#334155', fontFamily: 'JetBrains Mono' },
          labelBgStyle: { fill: theme === 'dark' ? '#0F172A' : '#FFFFFF', fillOpacity: 0.9 },
          style: { stroke, strokeWidth: 2 },
        };
      });
  }, [data, filteredNodes, theme]);

  const [nodes, setNodes, onNodesChange] = useNodesState(initialNodes);
  const [edges, setEdges, onEdgesChange] = useEdgesState(initialEdges);

  React.useEffect(() => {
    setNodes(initialNodes);
  }, [initialNodes, setNodes]);

  React.useEffect(() => {
    setEdges(initialEdges);
  }, [initialEdges, setEdges]);

  const saveLayout = useMutation({
    mutationFn: (positions: Array<{ deviceId: number; x: number; y: number }>) =>
      apiFetch('/api/topology/layout', {
        method: 'PUT',
        body: JSON.stringify({ positions }),
      }),
  });

  const saveLink = useMutation({
    mutationFn: () => {
      const payload = {
        sourceDeviceId: Number(linkForm.sourceDeviceId),
        targetDeviceId: Number(linkForm.targetDeviceId),
        sourceInterface: linkForm.sourceInterface,
        targetInterface: linkForm.targetInterface,
        bandwidthBps: Number(linkForm.bandwidthMbps || 1000) * 1_000_000,
        label: linkForm.label,
      };
      return linkForm.id
        ? apiFetch(`/api/topology/links/${linkForm.id}`, {
            method: 'PUT',
            body: JSON.stringify(payload),
          })
        : apiFetch('/api/topology/links', {
            method: 'POST',
            body: JSON.stringify(payload),
          });
    },
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ['topology'] });
      setShowLinkModal(false);
    },
  });

  const deleteLink = useMutation({
    mutationFn: (id: number) => apiFetch(`/api/topology/links/${id}`, { method: 'DELETE' }),
    onSuccess: () => {
      setSelectedLink(null);
      void queryClient.invalidateQueries({ queryKey: ['topology'] });
    },
  });

  const autoDiscover = useMutation({
    mutationFn: () => apiFetch<{ created: number }>('/api/topology/auto-discover', { method: 'POST' }),
    onSuccess: () => void queryClient.invalidateQueries({ queryKey: ['topology'] }),
  });

  const onNodeDragStop = useCallback<OnNodeDrag<Node<CustomNodeData>>>(
    (_event, node) => {
      saveLayout.mutate([
        {
          deviceId: Number(node.id),
          x: Math.round(node.position.x),
          y: Math.round(node.position.y),
        },
      ]);
    },
    [saveLayout]
  );

  const onConnect = useCallback(
    (conn: Connection) => {
      if (!conn.source || !conn.target || conn.source === conn.target) return;
      setLinkForm({
        id: 0,
        sourceDeviceId: conn.source,
        targetDeviceId: conn.target,
        sourceInterface: 'ether1',
        targetInterface: 'ether1',
        bandwidthMbps: '1000',
        label: 'Manual Link',
      });
      setShowLinkModal(true);
    },
    []
  );

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h2 className="text-xl font-semibold text-slate-900 dark:text-slate-100">
            Interactive Network Topology
          </h2>
          <p className="text-xs text-slate-500 dark:text-slate-400">
            Drag nodes to organize physical layout · Drag between handles or use Connect Nodes to map links
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <div className="w-44">
            <Select value={groupFilter} onChange={(e) => setGroupFilter(e.target.value)}>
              <option value="all">All Network Groups</option>
              {groups.map((g) => (
                <option key={g} value={g}>
                  {g}
                </option>
              ))}
            </Select>
          </div>
          <Button
            variant="secondary"
            size="sm"
            onClick={() => autoDiscover.mutate()}
            disabled={autoDiscover.isPending}
          >
            <Wand2 className="h-3.5 w-3.5" />
            Auto-Discover Links
          </Button>
          <Button
            size="sm"
            onClick={() => {
              const all = data?.nodes || [];
              setLinkForm({
                id: 0,
                sourceDeviceId: all[0] ? String(all[0].id) : '',
                targetDeviceId: all[1] ? String(all[1].id) : '',
                sourceInterface: 'ether1',
                targetInterface: 'ether1',
                bandwidthMbps: '1000',
                label: '',
              });
              setShowLinkModal(true);
            }}
          >
            <Plus className="h-3.5 w-3.5" />
            Connect Nodes
          </Button>
        </div>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-4 gap-4">
        <Panel className="lg:col-span-3 h-[600px] overflow-hidden relative">
          <ReactFlow
            nodes={nodes}
            edges={edges}
            nodeTypes={nodeTypes}
            onNodesChange={onNodesChange}
            onEdgesChange={onEdgesChange}
            onNodeDragStop={onNodeDragStop}
            onConnect={onConnect}
            onNodeClick={(_, node) => {
              setSelectedLink(null);
              setSelectedDevice((node.data as CustomNodeData).device);
            }}
            onEdgeClick={(_, edge) => {
              setSelectedDevice(null);
              const found = (data?.links || []).find((l) => String(l.id) === edge.id);
              if (found) setSelectedLink(found);
            }}
            fitView
          >
            <Background gap={20} size={1} />
            <Controls />
            <MiniMap pannable zoomable />
          </ReactFlow>
        </Panel>

        {/* Inspector Sidebar */}
        <Panel className="p-4 space-y-4">
          <div className="text-xs font-semibold text-slate-500 dark:text-slate-400">
            Topology Inspector
          </div>

          {selectedDevice ? (
            <div className="space-y-3 text-xs">
              <div className="flex items-center justify-between">
                <h4 className="text-sm font-semibold">{selectedDevice.device_name}</h4>
                <StatusText status={selectedDevice.status} />
              </div>
              <div className="space-y-1.5 border-t border-slate-200 dark:border-slate-800 pt-2">
                <div className="flex justify-between">
                  <span className="text-slate-500">Management IP</span>
                  <span className="font-mono">{selectedDevice.management_ip}</span>
                </div>
                <div className="flex justify-between">
                  <span className="text-slate-500">Role</span>
                  <span>{TOPOLOGY_ROLE_LABELS[selectedDevice.topology_role] || selectedDevice.topology_role}</span>
                </div>
                <div className="flex justify-between">
                  <span className="text-slate-500">CPU Usage</span>
                  <span className="font-mono">
                    {selectedDevice.cpu_usage !== null ? `${selectedDevice.cpu_usage.toFixed(1)}%` : 'N/A'}
                  </span>
                </div>
                <div className="flex justify-between">
                  <span className="text-slate-500">RAM Usage</span>
                  <span className="font-mono">
                    {selectedDevice.ram_usage !== null ? `${selectedDevice.ram_usage.toFixed(1)}%` : 'N/A'}
                  </span>
                </div>
                <div className="flex justify-between">
                  <span className="text-slate-500">Latency</span>
                  <span className="font-mono">
                    {selectedDevice.latency_ms !== null ? `${selectedDevice.latency_ms.toFixed(1)} ms` : 'N/A'}
                  </span>
                </div>
                <div className="flex justify-between">
                  <span className="text-slate-500">Throughput</span>
                  <span className="font-mono">
                    {formatBps((selectedDevice.rx_bps || 0) + (selectedDevice.tx_bps || 0))}
                  </span>
                </div>
              </div>
              <Button
                size="sm"
                className="w-full"
                onClick={() => openDeviceDetail(selectedDevice.id)}
              >
                <ExternalLink className="h-3.5 w-3.5" />
                Open Device Telemetry
              </Button>
            </div>
          ) : selectedLink ? (
            <div className="space-y-3 text-xs">
              <div className="flex items-center justify-between">
                <h4 className="text-sm font-semibold">Network Link #{selectedLink.id}</h4>
                <StatusText status={selectedLink.link_status} />
              </div>
              <div className="space-y-1.5 border-t border-slate-200 dark:border-slate-800 pt-2">
                <div className="flex justify-between">
                  <span className="text-slate-500">Source</span>
                  <span className="font-medium">
                    {selectedLink.source_name} ({selectedLink.source_interface})
                  </span>
                </div>
                <div className="flex justify-between">
                  <span className="text-slate-500">Destination</span>
                  <span className="font-medium">
                    {selectedLink.target_name} ({selectedLink.target_interface})
                  </span>
                </div>
                <div className="flex justify-between">
                  <span className="text-slate-500">Capacity</span>
                  <span className="font-mono">{formatBps(selectedLink.bandwidth_bps)}</span>
                </div>
                <div className="flex justify-between">
                  <span className="text-slate-500">Traffic</span>
                  <span className="font-mono">{formatBps(selectedLink.traffic_bps)}</span>
                </div>
                <div className="flex justify-between">
                  <span className="text-slate-500">Utilization</span>
                  <span className="font-mono">{selectedLink.utilization_pct}%</span>
                </div>
                <div className="flex justify-between">
                  <span className="text-slate-500">Mapping Mode</span>
                  <span className="capitalize">{selectedLink.discovery_mode}</span>
                </div>
              </div>
              <div className="flex gap-2">
                <Button
                  variant="secondary"
                  size="sm"
                  className="flex-1"
                  onClick={() => {
                    setLinkForm({
                      id: selectedLink.id,
                      sourceDeviceId: String(selectedLink.source_device_id),
                      targetDeviceId: String(selectedLink.target_device_id),
                      sourceInterface: selectedLink.source_interface,
                      targetInterface: selectedLink.target_interface,
                      bandwidthMbps: String(Math.round(selectedLink.bandwidth_bps / 1_000_000)),
                      label: selectedLink.label,
                    });
                    setShowLinkModal(true);
                  }}
                >
                  <Edit3 className="h-3.5 w-3.5" />
                  Edit
                </Button>
                <Button
                  variant="danger"
                  size="sm"
                  onClick={() => deleteLink.mutate(selectedLink.id)}
                >
                  <Trash2 className="h-3.5 w-3.5" />
                </Button>
              </div>
            </div>
          ) : (
            <div className="space-y-3 text-xs text-slate-500 dark:text-slate-400">
              <p>Select any device node or connection line on the canvas to inspect telemetry or edit links.</p>
              <div className="border-t border-slate-200 dark:border-slate-800 pt-3 space-y-1.5">
                <div className="font-medium text-slate-700 dark:text-slate-300">Status Legend</div>
                <div className="flex justify-between"><StatusText status="UP" /><span>Healthy / Reachable</span></div>
                <div className="flex justify-between"><StatusText status="DEGRADED" /><span>Warning / High Load</span></div>
                <div className="flex justify-between"><StatusText status="DOWN" /><span>Offline / Critical</span></div>
                <div className="flex justify-between"><StatusText status="UNKNOWN" /><span>Pending / Paused</span></div>
              </div>
            </div>
          )}
        </Panel>
      </div>

      {/* Add / Edit Connection Modal */}
      {showLinkModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4">
          <Panel className="w-full max-w-md p-6 space-y-4">
            <div className="flex items-center justify-between">
              <h3 className="text-base font-semibold">
                {linkForm.id ? 'Edit Network Connection' : 'Create Network Connection'}
              </h3>
              <button onClick={() => setShowLinkModal(false)} className="cursor-pointer">
                <X className="h-4 w-4" />
              </button>
            </div>
            <div className="space-y-3">
              {!linkForm.id && (
                <div className="grid grid-cols-2 gap-3">
                  <div>
                    <label className="block text-xs font-medium mb-1">Source Device</label>
                    <Select
                      value={linkForm.sourceDeviceId}
                      onChange={(e) => setLinkForm({ ...linkForm, sourceDeviceId: e.target.value })}
                    >
                      <option value="">Select...</option>
                      {(data?.nodes || []).map((n) => (
                        <option key={n.id} value={String(n.id)}>
                          {n.device_name}
                        </option>
                      ))}
                    </Select>
                  </div>
                  <div>
                    <label className="block text-xs font-medium mb-1">Target Device</label>
                    <Select
                      value={linkForm.targetDeviceId}
                      onChange={(e) => setLinkForm({ ...linkForm, targetDeviceId: e.target.value })}
                    >
                      <option value="">Select...</option>
                      {(data?.nodes || []).map((n) => (
                        <option key={n.id} value={String(n.id)}>
                          {n.device_name}
                        </option>
                      ))}
                    </Select>
                  </div>
                </div>
              )}
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-medium mb-1">Source Interface</label>
                  <Input
                    value={linkForm.sourceInterface}
                    onChange={(e) => setLinkForm({ ...linkForm, sourceInterface: e.target.value })}
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium mb-1">Target Interface</label>
                  <Input
                    value={linkForm.targetInterface}
                    onChange={(e) => setLinkForm({ ...linkForm, targetInterface: e.target.value })}
                  />
                </div>
              </div>
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-medium mb-1">Link Capacity (Mbps)</label>
                  <Input
                    type="number"
                    value={linkForm.bandwidthMbps}
                    onChange={(e) => setLinkForm({ ...linkForm, bandwidthMbps: e.target.value })}
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium mb-1">Label</label>
                  <Input
                    value={linkForm.label}
                    onChange={(e) => setLinkForm({ ...linkForm, label: e.target.value })}
                    placeholder="10G SFP+ Trunk"
                  />
                </div>
              </div>
            </div>
            <div className="flex justify-end gap-2">
              <Button variant="ghost" onClick={() => setShowLinkModal(false)}>
                Cancel
              </Button>
              <Button
                onClick={() => saveLink.mutate()}
                disabled={!linkForm.sourceDeviceId || !linkForm.targetDeviceId}
              >
                Save Connection
              </Button>
            </div>
          </Panel>
        </div>
      )}
    </div>
  );
}
