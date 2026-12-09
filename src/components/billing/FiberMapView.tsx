import React, { useEffect, useMemo, useRef, useState } from 'react';
import L from 'leaflet';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Layers, MapPin, RefreshCw, Search, Settings2 } from 'lucide-react';
import { apiFetch } from '../../lib/api';
import { useAppStore } from '../../store/authStore';
import { Button, Input, Panel, Select } from '../ui';

interface MapDataPayload {
  defaultCenter: { lat: number; lng: number; zoom: number };
  mapConfig: {
    provider: 'esri' | 'mapbox' | 'custom';
    hasApiKey: boolean;
    tileUrl: string;
    attribution: string;
  };
  odcs: Array<{
    id: number;
    code: string;
    name: string;
    address: string;
    area: string;
    latitude: number | null;
    longitude: number | null;
    splitter_capacity: number;
    odp_count: number;
    status: string;
  }>;
  odps: Array<{
    id: number;
    odc_id: number | null;
    odc_code: string | null;
    odc_lat: number | null;
    odc_lng: number | null;
    code: string;
    name: string;
    address: string;
    area: string;
    latitude: number | null;
    longitude: number | null;
    port_capacity: number;
    used_ports: number;
    available_ports: number;
    status: string;
  }>;
  customers: Array<{
    id: number;
    customer_code: string;
    full_name: string;
    address: string;
    area: string;
    status: string;
    payment_status: string;
    connection_status: string;
    odp_id: number | null;
    ont_port: string;
    latitude: number | null;
    longitude: number | null;
    odp_code: string | null;
    odp_lat: number | null;
    odp_lng: number | null;
    pppoe_username: string | null;
    package_name: string | null;
    ont_device_id?: string | null;
    ont_serial?: string | null;
    ont_model?: string | null;
    ont_status?: string | null;
    ont_rx_power?: string | null;
    ont_rx_power_dbm?: number | null;
    ont_wifi_ssid?: string | null;
    ont_last_inform?: string | null;
  }>;
}

function escHtml(v: unknown): string {
  return String(v ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

const DEFAULT_LAT = -6.348053709394679;
const DEFAULT_LNG = 106.27596062079027;

export function FiberMapView() {
  const queryClient = useQueryClient();
  const user = useAppStore((s) => s.user);
  const mapFocusCustomerId = useAppStore((s) => s.mapFocusCustomerId);
  const clearMapFocus = useAppStore((s) => s.clearMapFocus);
  const canWrite = user?.roles.includes('super_admin') || user?.permissions.includes('customers:write');
  const canManageSettings = user?.roles.includes('super_admin') || user?.permissions.includes('settings:manage');

  const mapContainerRef = useRef<HTMLDivElement | null>(null);
  const mapInstanceRef = useRef<L.Map | null>(null);
  const tileLayerRef = useRef<L.TileLayer | null>(null);
  const vectorGroupRef = useRef<L.LayerGroup | null>(null);
  const customerMarkersRef = useRef<Map<number, L.Marker>>(new Map());

  const [search, setSearch] = useState('');
  const [showOdc, setShowOdc] = useState(true);
  const [showOdp, setShowOdp] = useState(true);
  const [showCustomers, setShowCustomers] = useState(true);
  const [showLines, setShowLines] = useState(true);
  const [filterStatus, setFilterStatus] = useState<'all' | 'online' | 'offline' | 'isolated'>('all');

  const [pickTarget, setPickTarget] = useState<{
    kind: 'odc' | 'odp' | 'customer';
    id: number;
    label: string;
  } | null>(null);
  const [notice, setNotice] = useState('');
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [mapSettingsForm, setMapSettingsForm] = useState({
    provider: 'esri' as 'esri' | 'mapbox' | 'custom',
    custom_tile_url: '',
    api_key: '',
  });

  const { data: mapData, refetch, isFetching } = useQuery({
    queryKey: ['fiber-map-data'],
    queryFn: () => apiFetch<MapDataPayload>('/api/billing/fiber/map-data'),
  });

  const { data: mapSettings } = useQuery({
    queryKey: ['fiber-map-settings'],
    queryFn: () =>
      apiFetch<{ provider: 'esri' | 'mapbox' | 'custom'; custom_tile_url: string; has_api_key: boolean }>(
        '/api/billing/fiber/map-settings'
      ),
    enabled: settingsOpen,
  });

  useEffect(() => {
    if (mapSettings) {
      setMapSettingsForm({
        provider: mapSettings.provider,
        custom_tile_url: mapSettings.custom_tile_url || '',
        api_key: '',
      });
    }
  }, [mapSettings]);

  const updateCoordsMutation = useMutation({
    mutationFn: async ({ kind, id, lat, lng }: { kind: 'odc' | 'odp' | 'customer'; id: number; lat: number; lng: number }) => {
      if (kind === 'odc') {
        const cur = mapData?.odcs.find((x) => x.id === id);
        return apiFetch(`/api/billing/fiber/odcs/${id}`, {
          method: 'PUT',
          body: JSON.stringify({ ...cur, latitude: lat, longitude: lng }),
        });
      }
      if (kind === 'odp') {
        const cur = mapData?.odps.find((x) => x.id === id);
        return apiFetch(`/api/billing/fiber/odps/${id}`, {
          method: 'PUT',
          body: JSON.stringify({ ...cur, latitude: lat, longitude: lng }),
        });
      }
      return apiFetch(`/api/billing/customers/${id}`, {
        method: 'PUT',
        body: JSON.stringify({ latitude: lat, longitude: lng, coordinates: `${lat.toFixed(6)}, ${lng.toFixed(6)}` }),
      });
    },
    onSuccess: (_res, vars) => {
      setNotice(`Koordinat diperbarui ke ${vars.lat.toFixed(6)}, ${vars.lng.toFixed(6)}`);
      setPickTarget(null);
      void queryClient.invalidateQueries({ queryKey: ['fiber-map-data'] });
    },
  });

  const saveMapSettingsMutation = useMutation({
    mutationFn: () =>
      apiFetch('/api/billing/fiber/map-settings', {
        method: 'PUT',
        body: JSON.stringify(mapSettingsForm),
      }),
    onSuccess: () => {
      setSettingsOpen(false);
      setNotice('Provider peta satelit berhasil disimpan.');
      void queryClient.invalidateQueries({ queryKey: ['fiber-map-data'] });
      void queryClient.invalidateQueries({ queryKey: ['fiber-map-settings'] });
    },
  });

  // Initialize Leaflet Map once
  useEffect(() => {
    if (!mapContainerRef.current || mapInstanceRef.current) return;
    const map = L.map(mapContainerRef.current, {
      center: [DEFAULT_LAT, DEFAULT_LNG],
      zoom: 16,
      zoomControl: true,
    });
    const vectorGroup = L.layerGroup().addTo(map);
    mapInstanceRef.current = map;
    vectorGroupRef.current = vectorGroup;

    return () => {
      map.remove();
      mapInstanceRef.current = null;
      vectorGroupRef.current = null;
      tileLayerRef.current = null;
    };
  }, []);

  // Update Satellite Tile Layer
  useEffect(() => {
    const map = mapInstanceRef.current;
    if (!map || !mapData?.mapConfig) return;
    if (tileLayerRef.current) {
      map.removeLayer(tileLayerRef.current);
    }
    tileLayerRef.current = L.tileLayer(mapData.mapConfig.tileUrl, {
      maxZoom: 20,
      attribution: mapData.mapConfig.attribution,
    }).addTo(map);
  }, [mapData?.mapConfig?.tileUrl, mapData?.mapConfig?.attribution]);

  // Handle Click-to-Set Coordinates when pickTarget is active
  useEffect(() => {
    const map = mapInstanceRef.current;
    if (!map) return;
    const onMapClick = (e: L.LeafletMouseEvent) => {
      if (!pickTarget) return;
      updateCoordsMutation.mutate({
        kind: pickTarget.kind,
        id: pickTarget.id,
        lat: Number(e.latlng.lat.toFixed(6)),
        lng: Number(e.latlng.lng.toFixed(6)),
      });
    };
    map.on('click', onMapClick);
    return () => {
      map.off('click', onMapClick);
    };
  }, [pickTarget, mapData]);

  const filteredData = useMemo(() => {
    const q = search.trim().toLowerCase();
    const odcs = (mapData?.odcs || []).filter((o) =>
      !q || o.code.toLowerCase().includes(q) || o.name.toLowerCase().includes(q) || o.address.toLowerCase().includes(q)
    );
    const odps = (mapData?.odps || []).filter((o) =>
      !q || o.code.toLowerCase().includes(q) || o.name.toLowerCase().includes(q) || o.address.toLowerCase().includes(q)
    );
    const customers = (mapData?.customers || []).filter((c) => {
      if (filterStatus === 'online' && c.connection_status !== 'online') return false;
      if (filterStatus === 'offline' && c.connection_status !== 'offline') return false;
      if (filterStatus === 'isolated' && c.status !== 'isolated') return false;
      if (!q) return true;
      return (
        c.full_name.toLowerCase().includes(q) ||
        c.customer_code.toLowerCase().includes(q) ||
        c.address.toLowerCase().includes(q) ||
        (c.pppoe_username || '').toLowerCase().includes(q) ||
        (c.odp_code || '').toLowerCase().includes(q)
      );
    });
    return { odcs, odps, customers };
  }, [mapData, search, filterStatus]);

  // Render Markers & Fiber Connection Lines
  useEffect(() => {
    const group = vectorGroupRef.current;
    if (!group) return;
    group.clearLayers();

    if (showLines) {
      if (showOdc && showOdp) {
        filteredData.odps.forEach((o) => {
          if (o.latitude !== null && o.longitude !== null && o.odc_lat !== null && o.odc_lng !== null) {
            L.polyline(
              [
                [o.odc_lat, o.odc_lng],
                [o.latitude, o.longitude],
              ],
              { color: '#6366f1', weight: 2.5, opacity: 0.75, dashArray: '6,4' }
            ).addTo(group);
          }
        });
      }
      if (showOdp && showCustomers) {
        filteredData.customers.forEach((c) => {
          if (c.latitude !== null && c.longitude !== null && c.odp_lat !== null && c.odp_lng !== null) {
            L.polyline(
              [
                [c.odp_lat, c.odp_lng],
                [c.latitude, c.longitude],
              ],
              {
                color: c.status === 'isolated' ? '#ef4444' : '#38bdf8',
                weight: 1.8,
                opacity: 0.85,
              }
            ).addTo(group);
          }
        });
      }
    }

    if (showOdc) {
      filteredData.odcs.forEach((o) => {
        if (o.latitude === null || o.longitude === null) return;
        const icon = L.divIcon({
          className: '',
          html: `<div style="background:#4f46e5;color:#fff;border:2px solid #fff;border-radius:6px;padding:2px 6px;font-size:10px;font-weight:700;white-space:nowrap;box-shadow:0 2px 6px rgba(0,0,0,0.45)">ODC ${o.code}</div>`,
        });
        const marker = L.marker([o.latitude, o.longitude], { icon, draggable: Boolean(canWrite) }).addTo(group);
        marker.bindPopup(
          `<div style="font-size:12px;min-width:180px">
            <strong>ODC ${o.code} — ${o.name}</strong><br/>
            Area: ${o.area || '-'}<br/>
            Alamat: ${o.address || '-'}<br/>
            Splitter: ${o.splitter_capacity} · ODP: ${o.odp_count}
          </div>`
        );
        if (canWrite) {
          marker.on('dragend', () => {
            const pos = marker.getLatLng();
            updateCoordsMutation.mutate({ kind: 'odc', id: o.id, lat: pos.lat, lng: pos.lng });
          });
        }
      });
    }

    if (showOdp) {
      filteredData.odps.forEach((o) => {
        if (o.latitude === null || o.longitude === null) return;
        const color = o.available_ports === 0 ? '#dc2626' : '#0284c7';
        const icon = L.divIcon({
          className: '',
          html: `<div style="background:${color};color:#fff;border:2px solid #fff;border-radius:999px;padding:2px 7px;font-size:10px;font-weight:700;white-space:nowrap;box-shadow:0 2px 6px rgba(0,0,0,0.45)">${o.code} (${o.used_ports}/${o.port_capacity})</div>`,
        });
        const marker = L.marker([o.latitude, o.longitude], { icon, draggable: Boolean(canWrite) }).addTo(group);
        marker.bindPopup(
          `<div style="font-size:12px;min-width:190px">
            <strong>ODP ${o.code} — ${o.name}</strong><br/>
            Parent ODC: ${o.odc_code || '-'}<br/>
            Port: ${o.used_ports}/${o.port_capacity} (Sisa ${o.available_ports})<br/>
            Alamat: ${o.address || '-'}
          </div>`
        );
        if (canWrite) {
          marker.on('dragend', () => {
            const pos = marker.getLatLng();
            updateCoordsMutation.mutate({ kind: 'odp', id: o.id, lat: pos.lat, lng: pos.lng });
          });
        }
      });
    }

    if (showCustomers) {
      customerMarkersRef.current.clear();
      filteredData.customers.forEach((c) => {
        if (c.latitude === null || c.longitude === null) return;
        const bg =
          c.status === 'isolated'
            ? '#ef4444'
            : c.connection_status === 'online'
              ? '#10b981'
              : c.connection_status === 'offline'
                ? '#f59e0b'
                : '#64748b';
        const icon = L.divIcon({
          className: '',
          html: `<div style="width:14px;height:14px;border-radius:999px;background:${bg};border:2px solid #fff;box-shadow:0 1px 4px rgba(0,0,0,0.6)"></div>`,
          iconSize: [14, 14],
          iconAnchor: [7, 7],
        });
        const marker = L.marker([c.latitude, c.longitude], { icon, draggable: Boolean(canWrite) }).addTo(group);
        const ontInfoHtml = c.ont_device_id
          ? `<hr style="margin:4px 0;border:none;border-top:1px solid #cbd5e1"/>
             <div><strong>ONT GenieACS:</strong> ${escHtml(c.ont_model || c.ont_serial || c.ont_device_id)}</div>
             <div>Status ONT: <strong>${escHtml((c.ont_status || 'unknown').toUpperCase())}</strong> · RX: ${escHtml(c.ont_rx_power || (c.ont_rx_power_dbm !== null && c.ont_rx_power_dbm !== undefined ? `${c.ont_rx_power_dbm} dBm` : '-'))}</div>
             <div>SSID WiFi: <code>${escHtml(c.ont_wifi_ssid || '-')}</code></div>`
          : '';
        marker.bindPopup(
          `<div style="font-size:12px;min-width:210px">
            <strong>${escHtml(c.full_name)}</strong> (${escHtml(c.customer_code)})<br/>
            Paket: ${escHtml(c.package_name || '-')}<br/>
            PPPoE: <code>${escHtml(c.pppoe_username || '-')}</code><br/>
            ODP: ${escHtml(c.odp_code || '-')} (Port ${escHtml(c.ont_port || '-')})<br/>
            Status: ${escHtml(c.status.toUpperCase())} / ${escHtml(c.connection_status.toUpperCase())}<br/>
            Alamat: ${escHtml(c.address || '-')}
            ${ontInfoHtml}
          </div>`
        );
        customerMarkersRef.current.set(c.id, marker);
        if (canWrite) {
          marker.on('dragend', () => {
            const pos = marker.getLatLng();
            updateCoordsMutation.mutate({ kind: 'customer', id: c.id, lat: pos.lat, lng: pos.lng });
          });
        }
      });
    }
  }, [filteredData, showOdc, showOdp, showCustomers, showLines, canWrite]);

  // Focus map when navigated from GenieACS Device Detail ("Lihat Lokasi di Peta")
  useEffect(() => {
    if (!mapFocusCustomerId || !mapData?.customers) return;
    const target = mapData.customers.find((c) => c.id === mapFocusCustomerId);
    if (!target) return;
    if (target.latitude !== null && target.longitude !== null && mapInstanceRef.current) {
      mapInstanceRef.current.setView([target.latitude, target.longitude], 18);
      const marker = customerMarkersRef.current.get(target.id);
      if (marker) {
        marker.openPopup();
      }
      setNotice(`Menampilkan lokasi pelanggan ${target.full_name} (${target.customer_code}) di peta.`);
    } else {
      setNotice(`Pelanggan ${target.full_name} belum memiliki koordinat lokasi di peta. Klik "Set" pada daftar di sebelah kanan untuk menempatkannya.`);
    }
    clearMapFocus();
  }, [mapFocusCustomerId, mapData, clearMapFocus]);

  const unplacedCustomers = (mapData?.customers || []).filter((c) => c.latitude === null || c.longitude === null);
  const unplacedOdps = (mapData?.odps || []).filter((o) => o.latitude === null || o.longitude === null);

  return (
    <div className="space-y-4">
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
        <div>
          <h1 className="text-xl font-bold">Peta Jaringan Satelit (ODC · ODP · Pelanggan)</h1>
          <p className="text-xs text-slate-500 mt-0.5 font-mono">
            Pusat Default: {DEFAULT_LAT}, {DEFAULT_LNG} · Provider: {(mapData?.mapConfig?.provider || 'esri').toUpperCase()} · Geser marker atau klik peta untuk update koordinat
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <Button
            variant="secondary"
            size="sm"
            onClick={() => mapInstanceRef.current?.setView([DEFAULT_LAT, DEFAULT_LNG], 16)}
          >
            <MapPin className="h-3.5 w-3.5" /> Fokus Area Utama
          </Button>
          {canManageSettings && (
            <Button variant="secondary" size="sm" onClick={() => setSettingsOpen(true)}>
              <Settings2 className="h-3.5 w-3.5" /> Provider Satelit
            </Button>
          )}
          <Button variant="secondary" size="sm" onClick={() => void refetch()} disabled={isFetching}>
            <RefreshCw className={`h-3.5 w-3.5 ${isFetching ? 'animate-spin' : ''}`} /> Refresh
          </Button>
        </div>
      </div>

      {notice && (
        <div className="rounded-lg border border-emerald-300 dark:border-emerald-800 bg-emerald-50 dark:bg-emerald-950/30 px-4 py-2 text-xs flex justify-between">
          <span>{notice}</span>
          <button onClick={() => setNotice('')} className="underline cursor-pointer">Tutup</button>
        </div>
      )}

      {pickTarget && (
        <div className="rounded-lg border border-sky-400 bg-sky-50 dark:bg-sky-950/40 px-4 py-2.5 text-xs flex items-center justify-between">
          <span>
            Mode Penempatan Aktif: <strong>Klik lokasi pada peta satelit</strong> untuk menetapkan koordinat{' '}
            <span className="font-mono font-semibold">{pickTarget.label}</span>
          </span>
          <Button variant="secondary" size="sm" onClick={() => setPickTarget(null)}>Batal</Button>
        </div>
      )}

      <Panel className="p-3.5">
        <div className="flex flex-wrap items-center justify-between gap-3 text-xs">
          <div className="flex flex-wrap items-center gap-2">
            <div className="relative w-64">
              <Search className="h-3.5 w-3.5 text-slate-400 absolute left-3 top-2.5" />
              <Input
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="Cari pelanggan, ODC, ODP, alamat..."
                className="pl-8"
              />
            </div>
            <Select value={filterStatus} onChange={(e) => setFilterStatus(e.target.value as typeof filterStatus)} className="w-40">
              <option value="all">Semua Pelanggan</option>
              <option value="online">PPPoE Online</option>
              <option value="offline">PPPoE Offline</option>
              <option value="isolated">Terisolir</option>
            </Select>
          </div>

          <div className="flex flex-wrap items-center gap-4">
            <span className="inline-flex items-center gap-1 text-slate-500"><Layers className="h-3.5 w-3.5" /> Layer:</span>
            <label className="inline-flex items-center gap-1.5 cursor-pointer">
              <input type="checkbox" checked={showOdc} onChange={(e) => setShowOdc(e.target.checked)} />
              <span>ODC ({filteredData.odcs.length})</span>
            </label>
            <label className="inline-flex items-center gap-1.5 cursor-pointer">
              <input type="checkbox" checked={showOdp} onChange={(e) => setShowOdp(e.target.checked)} />
              <span>ODP ({filteredData.odps.length})</span>
            </label>
            <label className="inline-flex items-center gap-1.5 cursor-pointer">
              <input type="checkbox" checked={showCustomers} onChange={(e) => setShowCustomers(e.target.checked)} />
              <span>Pelanggan ({filteredData.customers.length})</span>
            </label>
            <label className="inline-flex items-center gap-1.5 cursor-pointer">
              <input type="checkbox" checked={showLines} onChange={(e) => setShowLines(e.target.checked)} />
              <span>Garis Kabel</span>
            </label>
          </div>
        </div>
      </Panel>

      <div className="grid grid-cols-1 lg:grid-cols-4 gap-4">
        <Panel className="lg:col-span-3 overflow-hidden relative">
          <div
            ref={mapContainerRef}
            className="w-full h-[540px] z-10"
            style={{ cursor: pickTarget ? 'crosshair' : 'grab' }}
          />
          <div className="px-4 py-2 border-t border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0F172A] flex flex-wrap gap-4 text-[11px]">
            <span className="inline-flex items-center gap-1.5"><span className="h-2.5 w-2.5 rounded bg-indigo-600 inline-block" /> ODC</span>
            <span className="inline-flex items-center gap-1.5"><span className="h-2.5 w-2.5 rounded-full bg-sky-600 inline-block" /> ODP Tersedia</span>
            <span className="inline-flex items-center gap-1.5"><span className="h-2.5 w-2.5 rounded-full bg-red-600 inline-block" /> ODP Penuh / Isolir</span>
            <span className="inline-flex items-center gap-1.5"><span className="h-2.5 w-2.5 rounded-full bg-emerald-500 inline-block" /> Pelanggan Online</span>
            <span className="inline-flex items-center gap-1.5"><span className="h-2.5 w-2.5 rounded-full bg-amber-500 inline-block" /> Pelanggan Offline</span>
          </div>
        </Panel>

        {/* Side placement & search quick list */}
        <Panel className="p-4 space-y-3 max-h-[590px] overflow-y-auto text-xs">
          <div className="font-semibold">Penempatan Koordinat Cepat</div>
          <p className="text-[11px] text-slate-500">
            Pilih ODP atau pelanggan di bawah untuk menempatkan titiknya langsung dengan klik pada peta satelit.
          </p>

          {unplacedOdps.length > 0 && (
            <div className="space-y-1">
              <div className="text-[11px] font-semibold text-amber-600">ODP Belum Punya Koordinat ({unplacedOdps.length})</div>
              {unplacedOdps.slice(0, 8).map((o) => (
                <div key={o.id} className="flex items-center justify-between py-1 border-b border-slate-100 dark:border-slate-800">
                  <span className="truncate font-mono">{o.code}</span>
                  {canWrite && (
                    <button
                      onClick={() => setPickTarget({ kind: 'odp', id: o.id, label: `ODP ${o.code}` })}
                      className="text-sky-600 hover:underline cursor-pointer shrink-0"
                    >
                      Pilih di Peta
                    </button>
                  )}
                </div>
              ))}
            </div>
          )}

          <div className="space-y-1">
            <div className="text-[11px] font-semibold text-slate-500">
              Daftar Pelanggan ({filteredData.customers.length}) · Belum Ada Titik: {unplacedCustomers.length}
            </div>
            {filteredData.customers.slice(0, 25).map((c) => (
              <div key={c.id} className="py-1.5 border-b border-slate-100 dark:border-slate-800 flex items-center justify-between gap-2">
                <div className="min-w-0">
                  <div className="font-medium truncate">{c.full_name}</div>
                  <div className="text-[10px] font-mono text-slate-500 truncate">
                    {c.odp_code || 'Tanpa ODP'} · {c.latitude !== null ? `${c.latitude.toFixed(4)},${c.longitude?.toFixed(4)}` : 'Belum ada titik'}
                  </div>
                </div>
                <div className="flex items-center gap-1.5 shrink-0">
                  {c.latitude !== null && c.longitude !== null && (
                    <button
                      onClick={() => mapInstanceRef.current?.setView([c.latitude!, c.longitude!], 18)}
                      className="text-emerald-600 hover:underline cursor-pointer"
                    >
                      Lihat
                    </button>
                  )}
                  {canWrite && (
                    <button
                      onClick={() => setPickTarget({ kind: 'customer', id: c.id, label: c.full_name })}
                      className="text-sky-600 hover:underline cursor-pointer"
                    >
                      Set
                    </button>
                  )}
                </div>
              </div>
            ))}
          </div>
        </Panel>
      </div>

      {/* Satellite Tile Provider Settings Modal */}
      {settingsOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4">
          <Panel className="w-full max-w-md p-6 space-y-4">
            <div className="flex items-center justify-between">
              <h3 className="text-base font-bold">Konfigurasi Peta Satelit</h3>
              <button onClick={() => setSettingsOpen(false)} className="text-xs text-slate-500 cursor-pointer">Tutup</button>
            </div>
            <div className="space-y-3 text-xs">
              <div>
                <label className="block mb-1 font-medium">Provider Citra Satelit</label>
                <Select
                  value={mapSettingsForm.provider}
                  onChange={(e) => setMapSettingsForm({ ...mapSettingsForm, provider: e.target.value as 'esri' | 'mapbox' | 'custom' })}
                >
                  <option value="esri">Esri World Imagery Satellite (Gratis Tanpa Key)</option>
                  <option value="mapbox">Mapbox Satellite Streets (Perlu Access Token)</option>
                  <option value="custom">Custom Satellite Tile URL</option>
                </Select>
              </div>
              {mapSettingsForm.provider === 'custom' && (
                <div>
                  <label className="block mb-1 font-medium">Template Tile URL ({'{z}/{x}/{y}'})</label>
                  <Input
                    value={mapSettingsForm.custom_tile_url}
                    onChange={(e) => setMapSettingsForm({ ...mapSettingsForm, custom_tile_url: e.target.value })}
                    placeholder="https://tiles.domainanda.com/{z}/{x}/{y}.png?key={apiKey}"
                  />
                </div>
              )}
              {mapSettingsForm.provider !== 'esri' && (
                <div>
                  <label className="block mb-1 font-medium">
                    API Key / Access Token {mapSettings?.has_api_key ? '(Sudah tersimpan terenkripsi)' : ''}
                  </label>
                  <Input
                    type="password"
                    value={mapSettingsForm.api_key}
                    onChange={(e) => setMapSettingsForm({ ...mapSettingsForm, api_key: e.target.value })}
                    placeholder="Masukkan API key baru untuk memperbarui"
                  />
                </div>
              )}
            </div>
            <div className="flex justify-end gap-2 pt-2">
              <Button variant="secondary" size="sm" onClick={() => setSettingsOpen(false)}>Batal</Button>
              <Button size="sm" onClick={() => saveMapSettingsMutation.mutate()} disabled={saveMapSettingsMutation.isPending}>
                Simpan Pengaturan Peta
              </Button>
            </div>
          </Panel>
        </div>
      )}
    </div>
  );
}
