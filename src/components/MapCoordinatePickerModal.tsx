import React, { useEffect, useRef, useState } from 'react';
import L from 'leaflet';
import { Check, Crosshair, Layers, MapPin, Search } from 'lucide-react';
import { apiFetch } from '../lib/api';
import { Button, Input, Modal } from './ui';

const DEFAULT_LAT = -6.348054;
const DEFAULT_LNG = 106.275961;

interface GeocodeResult {
  displayName: string;
  lat: number;
  lng: number;
  type?: string;
}

export function isValidCoordinatePair(latRaw: string | number, lngRaw: string | number): {
  valid: boolean;
  lat: number | null;
  lng: number | null;
  error?: string;
} {
  const latStr = String(latRaw ?? '').trim();
  const lngStr = String(lngRaw ?? '').trim();
  if (!latStr || !lngStr) {
    return { valid: false, lat: null, lng: null, error: 'Latitude dan Longitude wajib diisi.' };
  }
  const lat = Number(latStr);
  const lng = Number(lngStr);
  if (!Number.isFinite(lat) || !Number.isFinite(lng)) {
    return { valid: false, lat: null, lng: null, error: 'Koordinat harus berupa angka desimal yang valid.' };
  }
  if (lat < -90 || lat > 90) {
    return { valid: false, lat: null, lng: null, error: 'Latitude harus berada di antara -90 dan 90.' };
  }
  if (lng < -180 || lng > 180) {
    return { valid: false, lat: null, lng: null, error: 'Longitude harus berada di antara -180 dan 180.' };
  }
  return { valid: true, lat: Number(lat.toFixed(6)), lng: Number(lng.toFixed(6)) };
}

export function MapCoordinatePickerModal({
  open,
  onClose,
  title = 'Pilih Lokasi di Peta',
  initialLat,
  initialLng,
  initialQuery,
  onConfirm,
}: {
  open: boolean;
  onClose: () => void;
  title?: string;
  initialLat?: string | number | null;
  initialLng?: string | number | null;
  initialQuery?: string;
  onConfirm: (coords: { lat: string; lng: string; addressHint?: string }) => void;
}) {
  const mapElRef = useRef<HTMLDivElement | null>(null);
  const mapRef = useRef<L.Map | null>(null);
  const markerRef = useRef<L.Marker | null>(null);
  const tileRef = useRef<L.TileLayer | null>(null);

  const [latInput, setLatInput] = useState(String(DEFAULT_LAT));
  const [lngInput, setLngInput] = useState(String(DEFAULT_LNG));
  const [searchQuery, setSearchQuery] = useState('');
  const [searching, setSearching] = useState(false);
  const [searchError, setSearchError] = useState('');
  const [results, setResults] = useState<GeocodeResult[]>([]);
  const [addressHint, setAddressHint] = useState('');
  const [layerMode, setLayerMode] = useState<'street' | 'satellite'>('street');
  const [geoLoading, setGeoLoading] = useState(false);

  const parsedCheck = isValidCoordinatePair(latInput, lngInput);

  // Sync initial coordinates when opening
  useEffect(() => {
    if (!open) return;
    const check = isValidCoordinatePair(initialLat ?? '', initialLng ?? '');
    if (check.valid && check.lat !== null && check.lng !== null) {
      setLatInput(check.lat.toFixed(6));
      setLngInput(check.lng.toFixed(6));
    } else {
      setLatInput(DEFAULT_LAT.toFixed(6));
      setLngInput(DEFAULT_LNG.toFixed(6));
    }
    setSearchQuery(initialQuery?.trim() || '');
    setResults([]);
    setSearchError('');
    setAddressHint('');
  }, [open, initialLat, initialLng, initialQuery]);

  const moveMarkerAndCenter = (lat: number, lng: number, zoom?: number) => {
    const map = mapRef.current;
    const marker = markerRef.current;
    if (!map || !marker) return;
    marker.setLatLng([lat, lng]);
    if (zoom) {
      map.setView([lat, lng], zoom);
    } else {
      map.panTo([lat, lng]);
    }
  };

  // Initialize Leaflet map inside modal
  useEffect(() => {
    if (!open || !mapElRef.current) return;

    const check = isValidCoordinatePair(initialLat ?? '', initialLng ?? '');
    const startLat = check.valid && check.lat !== null ? check.lat : DEFAULT_LAT;
    const startLng = check.valid && check.lng !== null ? check.lng : DEFAULT_LNG;

    const map = L.map(mapElRef.current, {
      center: [startLat, startLng],
      zoom: 16,
      zoomControl: true,
    });

    const tileUrl =
      layerMode === 'satellite'
        ? 'https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}'
        : 'https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png';
    const attribution =
      layerMode === 'satellite'
        ? 'Tiles © Esri'
        : '© OpenStreetMap contributors';

    tileRef.current = L.tileLayer(tileUrl, { maxZoom: 19, attribution }).addTo(map);

    const pinIcon = L.divIcon({
      className: '',
      html: `<div style="width:28px;height:28px;border-radius:999px 999px 999px 0;background:linear-gradient(135deg,#9333EA,#EC4899);transform:rotate(-45deg);border:3px solid #fff;box-shadow:0 4px 12px rgba(36,27,50,0.45);display:flex;align-items:center;justify-content:center;"><div style="width:8px;height:8px;border-radius:999px;background:#fff;transform:rotate(45deg);"></div></div>`,
      iconSize: [28, 28],
      iconAnchor: [14, 28],
    });

    const marker = L.marker([startLat, startLng], { icon: pinIcon, draggable: true }).addTo(map);

    marker.on('dragend', () => {
      const pos = marker.getLatLng();
      const nLat = Number(pos.lat.toFixed(6));
      const nLng = Number(pos.lng.toFixed(6));
      setLatInput(nLat.toFixed(6));
      setLngInput(nLng.toFixed(6));
      void fetchReverseAddress(nLat, nLng);
    });

    map.on('click', (e: L.LeafletMouseEvent) => {
      const nLat = Number(e.latlng.lat.toFixed(6));
      const nLng = Number(e.latlng.lng.toFixed(6));
      marker.setLatLng([nLat, nLng]);
      setLatInput(nLat.toFixed(6));
      setLngInput(nLng.toFixed(6));
      void fetchReverseAddress(nLat, nLng);
    });

    mapRef.current = map;
    markerRef.current = marker;

    const resizeTimer = setTimeout(() => {
      map.invalidateSize();
    }, 120);

    return () => {
      clearTimeout(resizeTimer);
      map.remove();
      mapRef.current = null;
      markerRef.current = null;
      tileRef.current = null;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);

  // Switch tile layer cleanly
  useEffect(() => {
    const map = mapRef.current;
    if (!map || !open) return;
    if (tileRef.current) {
      map.removeLayer(tileRef.current);
    }
    const tileUrl =
      layerMode === 'satellite'
        ? 'https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}'
        : 'https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png';
    const attribution =
      layerMode === 'satellite'
        ? 'Tiles © Esri'
        : '© OpenStreetMap contributors';
    tileRef.current = L.tileLayer(tileUrl, { maxZoom: 19, attribution }).addTo(map);
  }, [layerMode, open]);

  const fetchReverseAddress = async (lat: number, lng: number) => {
    try {
      const res = await apiFetch<{ displayName: string }>(
        `/api/billing/fiber/reverse-geocode?lat=${lat}&lng=${lng}`
      );
      if (res.displayName) setAddressHint(res.displayName);
    } catch {
      // Optional address hint; ignore silently
    }
  };

  const handleSearch = async (e?: React.FormEvent) => {
    if (e) e.preventDefault();
    const q = searchQuery.trim();
    if (q.length < 2) {
      setSearchError('Masukkan minimal 2 karakter untuk mencari alamat atau tempat.');
      return;
    }
    setSearching(true);
    setSearchError('');
    try {
      const res = await apiFetch<{ results: GeocodeResult[] }>(
        `/api/billing/fiber/geocode?q=${encodeURIComponent(q)}`
      );
      setResults(res.results || []);
      if (!res.results || res.results.length === 0) {
        setSearchError('Lokasi tidak ditemukan. Coba kata kunci kecamatan/kota yang lebih umum atau klik langsung di peta.');
      } else {
        const first = res.results[0];
        const fLat = Number(first.lat.toFixed(6));
        const fLng = Number(first.lng.toFixed(6));
        setLatInput(fLat.toFixed(6));
        setLngInput(fLng.toFixed(6));
        setAddressHint(first.displayName);
        moveMarkerAndCenter(fLat, fLng, 17);
      }
    } catch (err) {
      setSearchError(
        err instanceof Error
          ? err.message
          : 'Pencarian lokasi gagal. Anda tetap dapat menggeser pin langsung di peta.'
      );
    } finally {
      setSearching(false);
    }
  };

  const handleUseMyLocation = () => {
    if (!navigator.geolocation) {
      setSearchError('Browser tidak mendukung deteksi lokasi GPS.');
      return;
    }
    setGeoLoading(true);
    setSearchError('');
    navigator.geolocation.getCurrentPosition(
      (pos) => {
        setGeoLoading(false);
        const gLat = Number(pos.coords.latitude.toFixed(6));
        const gLng = Number(pos.coords.longitude.toFixed(6));
        setLatInput(gLat.toFixed(6));
        setLngInput(gLng.toFixed(6));
        moveMarkerAndCenter(gLat, gLng, 17);
        void fetchReverseAddress(gLat, gLng);
      },
      () => {
        setGeoLoading(false);
        setSearchError('Izin lokasi browser ditolak atau tidak tersedia. Klik peta untuk menandai lokasi.');
      },
      { enableHighAccuracy: true, timeout: 8000 }
    );
  };

  const handleManualLatLngChange = (nextLat: string, nextLng: string) => {
    setLatInput(nextLat);
    setLngInput(nextLng);
    const check = isValidCoordinatePair(nextLat, nextLng);
    if (check.valid && check.lat !== null && check.lng !== null) {
      moveMarkerAndCenter(check.lat, check.lng);
    }
  };

  return (
    <Modal
      open={open}
      onClose={onClose}
      title={title}
      subtitle="Cari alamat, klik peta, atau geser marker untuk mengisi Latitude & Longitude otomatis"
      size="xl"
    >
      <div className="space-y-3 text-xs">
        <form onSubmit={(e) => void handleSearch(e)} className="flex flex-wrap items-center gap-2">
          <div className="relative flex-1 min-w-[220px]">
            <Search className="h-3.5 w-3.5 text-[#766B83] absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
            <Input
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="Cari nama jalan, desa, kecamatan, atau kota..."
              className="pl-8"
            />
          </div>
          <Button type="submit" size="sm" disabled={searching}>
            <Search className="h-3.5 w-3.5" />
            {searching ? 'Mencari...' : 'Cari Lokasi'}
          </Button>
          <Button type="button" variant="secondary" size="sm" onClick={handleUseMyLocation} disabled={geoLoading}>
            <Crosshair className="h-3.5 w-3.5" />
            {geoLoading ? 'Mendeteksi...' : 'Lokasi Saya'}
          </Button>
          <Button
            type="button"
            variant="secondary"
            size="sm"
            onClick={() => setLayerMode((m) => (m === 'street' ? 'satellite' : 'street'))}
            title="Ganti tampilan peta"
          >
            <Layers className="h-3.5 w-3.5" />
            {layerMode === 'street' ? 'Mode Satelit' : 'Mode Jalan'}
          </Button>
        </form>

        {searchError && (
          <div className="rounded-xl border border-amber-300 dark:border-amber-800 bg-amber-50 dark:bg-amber-950/30 px-3 py-2 text-amber-800 dark:text-amber-300">
            {searchError}
          </div>
        )}

        {results.length > 0 && (
          <div className="rounded-xl border border-[#E9E2F0] dark:border-[#2C2240] bg-[#FAF8FD] dark:bg-[#140F20] divide-y divide-[#F1ECF7] dark:divide-[#2C2240] max-h-36 overflow-y-auto">
            {results.map((r, idx) => (
              <button
                key={`${r.lat}-${r.lng}-${idx}`}
                type="button"
                onClick={() => {
                  const nLat = Number(r.lat.toFixed(6));
                  const nLng = Number(r.lng.toFixed(6));
                  setLatInput(nLat.toFixed(6));
                  setLngInput(nLng.toFixed(6));
                  setAddressHint(r.displayName);
                  moveMarkerAndCenter(nLat, nLng, 17);
                }}
                className="w-full text-left px-3 py-2 hover:bg-white dark:hover:bg-[#1E1730] flex items-start justify-between gap-2 cursor-pointer transition-colors"
              >
                <span className="flex items-start gap-2 min-w-0">
                  <MapPin className="h-3.5 w-3.5 text-[#9333EA] shrink-0 mt-0.5" />
                  <span className="truncate text-[#241B32] dark:text-slate-200">{r.displayName}</span>
                </span>
                <span className="font-mono text-[11px] text-[#766B83] dark:text-slate-400 shrink-0">
                  {r.lat.toFixed(5)}, {r.lng.toFixed(5)}
                </span>
              </button>
            ))}
          </div>
        )}

        <div className="rounded-xl overflow-hidden border border-[#E9E2F0] dark:border-[#2C2240] relative">
          <div ref={mapElRef} className="w-full h-[340px] sm:h-[380px] z-10 cursor-crosshair" />
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
          <div>
            <label className="block mb-1 font-semibold">Latitude (-90 s/d 90)</label>
            <Input
              value={latInput}
              onChange={(e) => handleManualLatLngChange(e.target.value, lngInput)}
              placeholder="-6.348054"
              className="font-mono"
            />
          </div>
          <div>
            <label className="block mb-1 font-semibold">Longitude (-180 s/d 180)</label>
            <Input
              value={lngInput}
              onChange={(e) => handleManualLatLngChange(latInput, e.target.value)}
              placeholder="106.275961"
              className="font-mono"
            />
          </div>
        </div>

        {addressHint && (
          <div className="rounded-xl bg-[#FAF8FD] dark:bg-[#1E1730] border border-[#E9E2F0] dark:border-[#2C2240] px-3 py-2 text-[11px] text-[#766B83] dark:text-slate-300">
            <strong className="text-[#241B32] dark:text-slate-100">Lokasi Marker:</strong> {addressHint}
          </div>
        )}

        {!parsedCheck.valid && (
          <div className="text-rose-600 dark:text-rose-400 font-medium">{parsedCheck.error}</div>
        )}

        <div className="flex justify-end gap-2 pt-3 border-t border-[#E9E2F0] dark:border-[#2C2240]">
          <Button type="button" variant="ghost" size="sm" onClick={onClose}>
            Batal
          </Button>
          <Button
            type="button"
            size="sm"
            disabled={!parsedCheck.valid}
            onClick={() => {
              if (!parsedCheck.valid || parsedCheck.lat === null || parsedCheck.lng === null) return;
              onConfirm({
                lat: parsedCheck.lat.toFixed(6),
                lng: parsedCheck.lng.toFixed(6),
                addressHint: addressHint || undefined,
              });
              onClose();
            }}
          >
            <Check className="h-3.5 w-3.5" />
            Gunakan Lokasi Ini
          </Button>
        </div>
      </div>
    </Modal>
  );
}
