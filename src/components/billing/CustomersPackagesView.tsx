import React, { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import * as XLSX from 'xlsx';
import {
  ArchiveRestore,
  ArrowLeft,
  Download,
  Edit3,
  Eye,
  EyeOff,
  KeyRound,
  Lock,
  Plus,
  Search,
  Trash2,
  Unlock,
  Upload,
  Wifi,
} from 'lucide-react';
import { apiFetch } from '../../lib/api';
import { exportRowsToCsv, formatPeriodeIndo, formatRupiah, formatTanggalIndo } from '../../lib/billingFormat';
import { useAppStore } from '../../store/authStore';
import { Button, EmptyState, Input, Panel, Select } from '../ui';
import { BillingStatusBadge } from './BillingStatus';
import { useBranding } from '../../lib/useBranding';

interface PackageItem {
  id: number;
  name: string;
  code: string;
  price: number;
  download_mbps: number;
  upload_mbps: number;
  validity_days: number;
  billing_cycle: string;
  installation_fee: number;
  extra_fee: number;
  mikrotik_profile: string;
  mikrotik_isolir_profile: string;
  radius_group: string;
  description: string;
  is_active: number | boolean;
  is_archived?: number | boolean;
  subscriber_count?: number;
  invoice_count?: number;
}

interface CustomerRow {
  id: number;
  customer_code: string;
  full_name: string;
  address: string;
  area: string;
  whatsapp_number: string;
  coordinates: string;
  latitude?: number | null;
  longitude?: number | null;
  odp_id?: number | null;
  ont_port?: string;
  odp_code?: string | null;
  odp_name?: string | null;
  technician_notes: string;
  installation_date: string;
  due_day: number;
  status: string;
  payment_status: string;
  connection_status: string;
  isolir_exempt: number | boolean;
  is_free_customer: number | boolean;
  custom_discount: number;
  mikrotik_id: string;
  radius_id: string;
  package_id: number | null;
  router_id: number | null;
  service_type: 'pppoe' | 'hotspot' | 'static_ip';
  pppoe_username: string;
  mac_address: string;
  ip_address: string;
  price_override: number | null;
  package_name: string | null;
  package_price: number | null;
  router_name: string | null;
  total_unpaid: number;
}

interface RouterRow {
  id: number;
  name: string;
  host: string;
}

interface OdpOption {
  id: number;
  code: string;
  name: string;
  area: string;
  port_capacity: number;
  used_ports: number;
  available_ports: number;
}

export function CustomersPackagesView({
  mode,
}: {
  mode: 'customers' | 'add-customer' | 'packages';
}) {
  const queryClient = useQueryClient();
  const user = useAppStore((s) => s.user);
  const selectedCustomerId = useAppStore((s) => s.selectedCustomerId);
  const openCustomerDetail = useAppStore((s) => s.openCustomerDetail);
  const closeCustomerDetail = useAppStore((s) => s.closeCustomerDetail);
  const openInvoiceDetail = useAppStore((s) => s.openInvoiceDetail);
  const setActiveNav = useAppStore((s) => s.setActiveNav);
  const branding = useBranding();

  const canWriteCustomers =
    user?.roles.includes('super_admin') || user?.permissions.includes('customers:write');
  const canRevealPassword =
    user?.roles.includes('super_admin') || user?.permissions.includes('customers:reveal_password');
  const canIsolir =
    user?.roles.includes('super_admin') || user?.permissions.includes('isolir:execute');
  const canWritePackages =
    user?.roles.includes('super_admin') || user?.permissions.includes('packages:write');

  // --- Shared Queries ---
  const [showArchivedPkgs, setShowArchivedPkgs] = useState(false);
  const [pkgNotice, setPkgNotice] = useState('');

  const { data: packages = [] } = useQuery({
    queryKey: ['billing-packages'],
    queryFn: () => apiFetch<PackageItem[]>('/api/billing/packages'),
  });
  const { data: packagesAll = [] } = useQuery({
    queryKey: ['billing-packages-view', showArchivedPkgs],
    queryFn: () =>
      apiFetch<PackageItem[]>(`/api/billing/packages${showArchivedPkgs ? '?includeArchived=1' : ''}`),
    enabled: mode === 'packages',
  });
  const { data: routers = [] } = useQuery({
    queryKey: ['billing-routers'],
    queryFn: () => apiFetch<RouterRow[]>('/api/billing/routers'),
  });
  const { data: odpList = [] } = useQuery({
    queryKey: ['billing-fiber-odps-options'],
    queryFn: () => apiFetch<OdpOption[]>('/api/billing/fiber/odps'),
  });

  // --- PACKAGES VIEW ---
  const [pkgModalOpen, setPkgModalOpen] = useState(false);
  const [pkgForm, setPkgForm] = useState({
    id: 0,
    name: '',
    code: '',
    price: 165000,
    download_mbps: 10,
    upload_mbps: 10,
    validity_days: 30,
    billing_cycle: 'monthly',
    installation_fee: 150000,
    extra_fee: 0,
    mikrotik_profile: '10Mbps',
    mikrotik_isolir_profile: 'ISOLIR',
    radius_group: '10Mbps',
    description: '',
    is_active: true,
  });

  const savePkgMutation = useMutation({
    mutationFn: () =>
      pkgForm.id
        ? apiFetch(`/api/billing/packages/${pkgForm.id}`, {
            method: 'PUT',
            body: JSON.stringify(pkgForm),
          })
        : apiFetch('/api/billing/packages', {
            method: 'POST',
            body: JSON.stringify(pkgForm),
          }),
    onSuccess: () => {
      setPkgModalOpen(false);
      setPkgNotice('Data paket internet berhasil disimpan.');
      void queryClient.invalidateQueries({ queryKey: ['billing-packages'] });
      void queryClient.invalidateQueries({ queryKey: ['billing-packages-view'] });
    },
  });

  const deleteOrArchivePkgMutation = useMutation({
    mutationFn: (id: number) =>
      apiFetch<{ ok: boolean; mode: 'archived' | 'deleted'; message: string }>(`/api/billing/packages/${id}`, {
        method: 'DELETE',
      }),
    onSuccess: (res) => {
      setPkgNotice(res.message);
      void queryClient.invalidateQueries({ queryKey: ['billing-packages'] });
      void queryClient.invalidateQueries({ queryKey: ['billing-packages-view'] });
    },
  });

  const restorePkgMutation = useMutation({
    mutationFn: (id: number) => apiFetch(`/api/billing/packages/${id}/restore`, { method: 'POST' }),
    onSuccess: () => {
      setPkgNotice('Paket internet berhasil diaktifkan kembali dari arsip.');
      void queryClient.invalidateQueries({ queryKey: ['billing-packages'] });
      void queryClient.invalidateQueries({ queryKey: ['billing-packages-view'] });
    },
  });

  // --- CUSTOMERS LIST & FILTER STATE ---
  const [search, setSearch] = useState('');
  const [filterArea, setFilterArea] = useState('all');
  const [filterPkg, setFilterPkg] = useState('');
  const [filterPayment, setFilterPayment] = useState('all');
  const [filterConn, setFilterConn] = useState('all');
  const [page, setPage] = useState(1);
  const [editingCustomerId, setEditingCustomerId] = useState<number | null>(null);
  const [importOpen, setImportOpen] = useState(false);
  const [importMessage, setImportMessage] = useState('');

  const { data: custList, isLoading: loadingCustomers } = useQuery({
    queryKey: ['billing-customers', search, filterArea, filterPkg, filterPayment, filterConn, page],
    queryFn: () => {
      const qs = new URLSearchParams({
        search,
        area: filterArea,
        packageId: filterPkg,
        paymentStatus: filterPayment,
        connectionStatus: filterConn,
        page: String(page),
        limit: '25',
      });
      return apiFetch<{
        items: CustomerRow[];
        total: number;
        page: number;
        limit: number;
        areas: string[];
      }>(`/api/billing/customers?${qs.toString()}`);
    },
    enabled: mode === 'customers' && selectedCustomerId === null,
  });

  // --- CUSTOMER FORM STATE ---
  const emptyCustomerForm = {
    id: 0,
    customer_code: '',
    full_name: '',
    address: '',
    area: 'Umum',
    whatsapp_number: '',
    coordinates: '',
    latitude: '',
    longitude: '',
    odp_id: '',
    ont_port: '',
    technician_notes: '',
    installation_date: new Date().toISOString().slice(0, 10),
    due_day: 10,
    status: 'active',
    isolir_exempt: false,
    is_free_customer: false,
    custom_discount: 0,
    mikrotik_id: '',
    radius_id: '',
    package_id: '',
    router_id: '',
    service_type: 'pppoe' as 'pppoe' | 'hotspot' | 'static_ip',
    pppoe_username: '',
    pppoe_password: '',
    mac_address: '',
    ip_address: '',
    price_override: '',
    package_change_reason: '',
  };
  const [custForm, setCustForm] = useState(emptyCustomerForm);
  const [formError, setFormError] = useState('');

  const saveCustomerMutation = useMutation({
    mutationFn: () => {
      const payload = {
        ...custForm,
        package_id: custForm.package_id ? Number(custForm.package_id) : null,
        router_id: custForm.router_id ? Number(custForm.router_id) : null,
        odp_id: custForm.odp_id ? Number(custForm.odp_id) : null,
        latitude: custForm.latitude === '' ? null : Number(custForm.latitude),
        longitude: custForm.longitude === '' ? null : Number(custForm.longitude),
        price_override: custForm.price_override === '' ? null : Number(custForm.price_override),
      };
      return custForm.id
        ? apiFetch(`/api/billing/customers/${custForm.id}`, {
            method: 'PUT',
            body: JSON.stringify(payload),
          })
        : apiFetch('/api/billing/customers', {
            method: 'POST',
            body: JSON.stringify(payload),
          });
    },
    onSuccess: () => {
      setFormError('');
      setEditingCustomerId(null);
      setCustForm(emptyCustomerForm);
      void queryClient.invalidateQueries({ queryKey: ['billing-customers'] });
      void queryClient.invalidateQueries({ queryKey: ['billing-dashboard'] });
      if (mode === 'add-customer') {
        setActiveNav('billing-customers');
      }
    },
    onError: (err) => {
      setFormError(err instanceof Error ? err.message : 'Gagal menyimpan pelanggan');
    },
  });

  const deleteCustomerMutation = useMutation({
    mutationFn: (id: number) => apiFetch(`/api/billing/customers/${id}`, { method: 'DELETE' }),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ['billing-customers'] });
      void queryClient.invalidateQueries({ queryKey: ['billing-dashboard'] });
    },
  });

  const isolirActionMutation = useMutation({
    mutationFn: ({ id, action }: { id: number; action: 'isolate' | 'unisolate' }) =>
      apiFetch(`/api/billing/isolir/customer/${id}/${action}`, {
        method: 'POST',
        body: JSON.stringify({ reason: action === 'isolate' ? 'Isolir manual dari daftar pelanggan' : 'Buka isolir manual' }),
      }),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ['billing-customers'] });
      void queryClient.invalidateQueries({ queryKey: ['billing-customer-detail'] });
      void queryClient.invalidateQueries({ queryKey: ['billing-dashboard'] });
    },
  });

  // --- CUSTOMER DETAIL ---
  const [revealedPassword, setRevealedPassword] = useState<string | null>(null);
  const [portalPinInput, setPortalPinInput] = useState('');
  const [detailNotice, setDetailNotice] = useState('');

  const setPortalPinMutation = useMutation({
    mutationFn: ({ id, pin }: { id: number; pin: string }) =>
      apiFetch(`/api/billing/customers/${id}/portal-pin`, {
        method: 'POST',
        body: JSON.stringify({ pin }),
      }),
    onSuccess: () => {
      setPortalPinInput('');
      setDetailNotice('PIN Portal Pelanggan (/portal) berhasil diatur.');
    },
    onError: (err) => {
      setDetailNotice(err instanceof Error ? err.message : 'Gagal mengatur PIN Portal');
    },
  });
  const { data: detailData, isLoading: loadingDetail } = useQuery({
    queryKey: ['billing-customer-detail', selectedCustomerId],
    queryFn: () =>
      apiFetch<{
        customer: CustomerRow & { has_pppoe_password: number };
        invoices: Array<{
          id: number;
          invoice_number: string;
          billing_period: string;
          due_date: string;
          total_amount: number;
          paid_amount: number;
          remaining_amount: number;
          status: string;
        }>;
        payments: Array<{
          id: number;
          payment_number: string;
          paid_at: string;
          payment_method: string;
          total_paid: number;
          status: string;
          cash_account_name: string;
        }>;
        packageChanges: Array<{
          id: number;
          old_package_name: string;
          new_package_name: string;
          old_price: number;
          new_price: number;
          reason: string;
          changed_by: string;
          created_at: string;
        }>;
        isolationLogs: Array<{
          id: number;
          action: string;
          method: string;
          trigger_type: string;
          status: string;
          reason: string;
          details: string;
          executed_by: string;
          executed_at: string;
          router_name: string | null;
        }>;
        radiusSessions: Array<{
          id: number;
          username: string;
          group_name: string;
          framed_ip: string;
          session_status: string;
          last_sync_at: string;
        }>;
      }>(`/api/billing/customers/${selectedCustomerId}`),
    enabled: selectedCustomerId !== null,
  });

  const handleRevealPassword = async (id: number) => {
    if (revealedPassword !== null) {
      setRevealedPassword(null);
      return;
    }
    const res = await apiFetch<{ password: string }>(`/api/billing/customers/${id}/reveal-password`, {
      method: 'POST',
    });
    setRevealedPassword(res.password || '(kosong)');
  };

  const handleExportCustomers = async (format: 'xlsx-all' | 'xlsx-filtered' | 'csv') => {
    if (format === 'csv') {
      const rows = await apiFetch<Record<string, unknown>[]>('/api/billing/customers/export');
      const formatted = rows.map((r) => ({
        'ID Pelanggan': r.customer_code,
        'Nama Lengkap': r.full_name,
        Wilayah: r.area,
        WhatsApp: r.whatsapp_number,
        Alamat: r.address,
        Paket: r.package_name,
        Harga: r.package_price,
        'Username PPPoE': r.pppoe_username,
        'IP Address': r.ip_address,
        'MAC Address': r.mac_address,
        'Tgl Pasang': r.installation_date,
        'Tgl Jatuh Tempo': r.due_day,
        Status: r.status,
        Pembayaran: r.payment_status,
      }));
      exportRowsToCsv('pelanggan-khalifa-network.csv', formatted);
      return;
    }

    const qs = new URLSearchParams({
      scope: format === 'xlsx-filtered' ? 'filtered' : 'all',
    });
    if (format === 'xlsx-filtered') {
      if (search) qs.set('search', search);
      if (filterArea && filterArea !== 'all') qs.set('area', filterArea);
      if (filterPkg) qs.set('packageId', filterPkg);
      if (filterPayment && filterPayment !== 'all') qs.set('paymentStatus', filterPayment);
      if (filterConn && filterConn !== 'all') qs.set('connectionStatus', filterConn);
    }

    const token = useAppStore.getState().token;
    const resp = await fetch(`/api/billing/customers/export-xlsx?${qs.toString()}`, {
      headers: token ? { Authorization: `Bearer ${token}` } : {},
    });
    if (!resp.ok) {
      throw new Error('Gagal mengunduh file Excel (.xlsx)');
    }
    const blob = await resp.blob();
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `daftar-pelanggan-${new Date().toISOString().slice(0, 10)}.xlsx`;
    a.click();
    URL.revokeObjectURL(url);
  };

  const handleImportFile = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setImportMessage('Membaca file...');
    try {
      const buf = await file.arrayBuffer();
      const wb = XLSX.read(buf, { type: 'array' });
      const firstSheet = wb.Sheets[wb.SheetNames[0]];
      const rawRows = XLSX.utils.sheet_to_json<Record<string, unknown>>(firstSheet);
      const res = await apiFetch<{ imported: number; skipped: number }>('/api/billing/customers/import', {
        method: 'POST',
        body: JSON.stringify({ rows: rawRows }),
      });
      setImportMessage(`Berhasil mengimport ${res.imported} pelanggan (${res.skipped} dilewati).`);
      void queryClient.invalidateQueries({ queryKey: ['billing-customers'] });
    } catch (err) {
      setImportMessage(err instanceof Error ? err.message : 'Gagal membaca file Excel/CSV');
    }
  };

  // --- RENDER: MANAJEMEN PAKET ---
  if (mode === 'packages') {
    const displayedPackages = packagesAll.length > 0 || showArchivedPkgs ? packagesAll : packages;
    return (
      <div className="space-y-6">
        <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4">
          <div>
            <h1 className="text-xl font-bold">Manajemen Paket Internet</h1>
            <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
              Terintegrasi dengan profil PPPoE MikroTik RouterOS &amp; FreeRADIUS Group. Paket terpakai diarsipkan agar invoice lama tetap utuh.
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-3">
            <label className="inline-flex items-center gap-2 text-xs text-slate-600 dark:text-slate-300 cursor-pointer">
              <input
                type="checkbox"
                checked={showArchivedPkgs}
                onChange={(e) => setShowArchivedPkgs(e.target.checked)}
              />
              <span>Tampilkan Arsip</span>
            </label>
            {canWritePackages && (
              <Button
                size="sm"
                onClick={() => {
                  setPkgForm({
                    id: 0,
                    name: '',
                    code: `KHL-${Date.now().toString().slice(-4)}`,
                    price: 165000,
                    download_mbps: 10,
                    upload_mbps: 10,
                    validity_days: 30,
                    billing_cycle: 'monthly',
                    installation_fee: 150000,
                    extra_fee: 0,
                    mikrotik_profile: '10Mbps',
                    mikrotik_isolir_profile: 'ISOLIR',
                    radius_group: '10Mbps',
                    description: '',
                    is_active: true,
                  });
                  setPkgModalOpen(true);
                }}
              >
                <Plus className="h-4 w-4" />
                Tambah Paket
              </Button>
            )}
          </div>
        </div>

        {pkgNotice && (
          <div className="rounded-lg border border-sky-200 dark:border-sky-800 bg-sky-50 dark:bg-sky-950/30 px-4 py-2.5 text-xs flex justify-between">
            <span>{pkgNotice}</span>
            <button onClick={() => setPkgNotice('')} className="underline cursor-pointer">Tutup</button>
          </div>
        )}

        <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-4">
          {displayedPackages.map((p) => {
            const isArchived = Boolean(p.is_archived);
            return (
              <Panel key={p.id} className={`p-5 flex flex-col justify-between space-y-4 ${isArchived ? 'opacity-70' : ''}`}>
                <div className="space-y-2">
                  <div className="flex items-start justify-between gap-2">
                    <div>
                      <div className="text-base font-bold">{p.name}</div>
                      <div className="text-xs text-slate-500 font-mono">
                        {p.code} · {p.subscriber_count || 0} pelanggan · {p.invoice_count || 0} invoice
                      </div>
                    </div>
                    <BillingStatusBadge status={isArchived ? 'archived' : p.is_active ? 'active' : 'inactive'} />
                  </div>
                  <div className="text-2xl font-bold font-mono tabular-nums text-sky-600 dark:text-sky-400">
                    {formatRupiah(p.price)}
                    <span className="text-xs font-normal text-slate-500"> / {p.validity_days} hari</span>
                  </div>
                  <p className="text-xs text-slate-600 dark:text-slate-300">{p.description || '-'}</p>
                  <div className="pt-2 border-t border-slate-100 dark:border-slate-800 grid grid-cols-2 gap-2 text-xs">
                    <div>
                      <span className="text-slate-500">Kecepatan:</span>{' '}
                      <span className="font-mono font-medium">{p.download_mbps}/{p.upload_mbps} Mbps</span>
                    </div>
                    <div>
                      <span className="text-slate-500">Profil MikroTik:</span>{' '}
                      <span className="font-mono font-medium">{p.mikrotik_profile}</span>
                    </div>
                    <div>
                      <span className="text-slate-500">Biaya Pasang:</span>{' '}
                      <span className="font-mono">{formatRupiah(p.installation_fee)}</span>
                    </div>
                    <div>
                      <span className="text-slate-500">RADIUS Group:</span>{' '}
                      <span className="font-mono">{p.radius_group || '-'}</span>
                    </div>
                  </div>
                </div>

                {canWritePackages && (
                  <div className="flex items-center gap-2 pt-2 border-t border-slate-100 dark:border-slate-800">
                    <Button
                      variant="secondary"
                      size="sm"
                      className="flex-1"
                      onClick={() => {
                        setPkgForm({
                          id: p.id,
                          name: p.name,
                          code: p.code,
                          price: p.price,
                          download_mbps: p.download_mbps,
                          upload_mbps: p.upload_mbps,
                          validity_days: p.validity_days,
                          billing_cycle: p.billing_cycle,
                          installation_fee: p.installation_fee,
                          extra_fee: p.extra_fee,
                          mikrotik_profile: p.mikrotik_profile,
                          mikrotik_isolir_profile: p.mikrotik_isolir_profile,
                          radius_group: p.radius_group,
                          description: p.description,
                          is_active: Boolean(p.is_active),
                        });
                        setPkgModalOpen(true);
                      }}
                    >
                      <Edit3 className="h-3.5 w-3.5" />
                      Edit Paket
                    </Button>
                    {isArchived ? (
                      <Button
                        variant="secondary"
                        size="sm"
                        onClick={() => restorePkgMutation.mutate(p.id)}
                        disabled={restorePkgMutation.isPending}
                      >
                        <ArchiveRestore className="h-3.5 w-3.5" />
                        Pulihkan
                      </Button>
                    ) : (
                      <Button
                        variant="danger"
                        size="sm"
                        onClick={() => {
                          const hasLinks = (p.subscriber_count || 0) > 0 || (p.invoice_count || 0) > 0;
                          const msg = hasLinks
                            ? `Paket "${p.name}" terhubung ke data pelanggan/invoice sehingga akan diarsipkan (soft-archive) agar histori tetap aman. Lanjutkan?`
                            : `Hapus permanen paket "${p.name}"?`;
                          if (window.confirm(msg)) {
                            deleteOrArchivePkgMutation.mutate(p.id);
                          }
                        }}
                        disabled={deleteOrArchivePkgMutation.isPending}
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                        {(p.subscriber_count || 0) > 0 || (p.invoice_count || 0) > 0 ? 'Arsipkan' : 'Hapus'}
                      </Button>
                    )}
                  </div>
                )}
              </Panel>
            );
          })}
        </div>

        {pkgModalOpen && (
          <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4 overflow-y-auto">
            <Panel className="w-full max-w-xl p-6 space-y-4">
              <div className="flex items-center justify-between">
                <h3 className="text-base font-bold">{pkgForm.id ? 'Edit Paket Internet' : 'Tambah Paket Internet'}</h3>
                <button onClick={() => setPkgModalOpen(false)} className="text-xs text-slate-500 cursor-pointer">
                  Tutup
                </button>
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs">
                <div>
                  <label className="block mb-1 font-medium">Nama Paket</label>
                  <Input value={pkgForm.name} onChange={(e) => setPkgForm({ ...pkgForm, name: e.target.value })} />
                </div>
                <div>
                  <label className="block mb-1 font-medium">Kode Paket</label>
                  <Input value={pkgForm.code} onChange={(e) => setPkgForm({ ...pkgForm, code: e.target.value })} />
                </div>
                <div>
                  <label className="block mb-1 font-medium">Harga Bulanan (IDR)</label>
                  <Input
                    type="number"
                    value={pkgForm.price}
                    onChange={(e) => setPkgForm({ ...pkgForm, price: Number(e.target.value) })}
                  />
                </div>
                <div>
                  <label className="block mb-1 font-medium">Masa Aktif (Hari)</label>
                  <Input
                    type="number"
                    value={pkgForm.validity_days}
                    onChange={(e) => setPkgForm({ ...pkgForm, validity_days: Number(e.target.value) })}
                  />
                </div>
                <div>
                  <label className="block mb-1 font-medium">Download (Mbps)</label>
                  <Input
                    type="number"
                    value={pkgForm.download_mbps}
                    onChange={(e) => setPkgForm({ ...pkgForm, download_mbps: Number(e.target.value) })}
                  />
                </div>
                <div>
                  <label className="block mb-1 font-medium">Upload (Mbps)</label>
                  <Input
                    type="number"
                    value={pkgForm.upload_mbps}
                    onChange={(e) => setPkgForm({ ...pkgForm, upload_mbps: Number(e.target.value) })}
                  />
                </div>
                <div>
                  <label className="block mb-1 font-medium">Biaya Pemasangan (IDR)</label>
                  <Input
                    type="number"
                    value={pkgForm.installation_fee}
                    onChange={(e) => setPkgForm({ ...pkgForm, installation_fee: Number(e.target.value) })}
                  />
                </div>
                <div>
                  <label className="block mb-1 font-medium">Biaya Tambahan Bulanan (IDR)</label>
                  <Input
                    type="number"
                    value={pkgForm.extra_fee}
                    onChange={(e) => setPkgForm({ ...pkgForm, extra_fee: Number(e.target.value) })}
                  />
                </div>
                <div>
                  <label className="block mb-1 font-medium">Profil PPPoE MikroTik</label>
                  <Input
                    value={pkgForm.mikrotik_profile}
                    onChange={(e) => setPkgForm({ ...pkgForm, mikrotik_profile: e.target.value })}
                  />
                </div>
                <div>
                  <label className="block mb-1 font-medium">Profil Isolir MikroTik</label>
                  <Input
                    value={pkgForm.mikrotik_isolir_profile}
                    onChange={(e) => setPkgForm({ ...pkgForm, mikrotik_isolir_profile: e.target.value })}
                  />
                </div>
                <div>
                  <label className="block mb-1 font-medium">RADIUS Group</label>
                  <Input
                    value={pkgForm.radius_group}
                    onChange={(e) => setPkgForm({ ...pkgForm, radius_group: e.target.value })}
                  />
                </div>
                <div>
                  <label className="block mb-1 font-medium">Status Paket</label>
                  <Select
                    value={pkgForm.is_active ? '1' : '0'}
                    onChange={(e) => setPkgForm({ ...pkgForm, is_active: e.target.value === '1' })}
                  >
                    <option value="1">Aktif</option>
                    <option value="0">Nonaktif</option>
                  </Select>
                </div>
                <div className="sm:col-span-2">
                  <label className="block mb-1 font-medium">Deskripsi</label>
                  <Input
                    value={pkgForm.description}
                    onChange={(e) => setPkgForm({ ...pkgForm, description: e.target.value })}
                  />
                </div>
              </div>
              <div className="flex justify-end gap-2 pt-2">
                <Button variant="secondary" size="sm" onClick={() => setPkgModalOpen(false)}>
                  Batal
                </Button>
                <Button size="sm" onClick={() => savePkgMutation.mutate()} disabled={savePkgMutation.isPending}>
                  {savePkgMutation.isPending ? 'Menyimpan...' : 'Simpan Paket'}
                </Button>
              </div>
            </Panel>
          </div>
        )}
      </div>
    );
  }

  // --- RENDER: TAMBAH / EDIT PELANGGAN FORM ---
  if (mode === 'add-customer' || editingCustomerId !== null) {
    return (
      <div className="space-y-6 max-w-4xl">
        <div className="flex items-center justify-between">
          <div>
            <h1 className="text-xl font-bold">
              {custForm.id ? `Edit Pelanggan: ${custForm.full_name}` : 'Tambah Pelanggan Baru'}
            </h1>
            <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
              Password PPPoE dienkripsi AES-256-GCM sebelum disimpan ke database.
            </p>
          </div>
          <Button
            variant="secondary"
            size="sm"
            onClick={() => {
              setEditingCustomerId(null);
              setCustForm(emptyCustomerForm);
              if (mode === 'add-customer') setActiveNav('billing-customers');
            }}
          >
            <ArrowLeft className="h-3.5 w-3.5" />
            Kembali ke Daftar
          </Button>
        </div>

        {formError && (
          <div className="rounded-md border border-red-300 dark:border-red-900 bg-red-50 dark:bg-red-950/30 px-4 py-2.5 text-xs text-red-700 dark:text-red-300">
            {formError}
          </div>
        )}

        <Panel className="p-6 space-y-5">
          <div className="grid grid-cols-1 md:grid-cols-2 gap-4 text-xs">
            <div>
              <label className="block mb-1 font-medium">Nomor / ID Pelanggan (Unik)</label>
              <Input
                value={custForm.customer_code}
                onChange={(e) => setCustForm({ ...custForm, customer_code: e.target.value })}
                placeholder="Kosongkan untuk generate otomatis (KHL-...)"
              />
            </div>
            <div>
              <label className="block mb-1 font-medium">Nama Lengkap Pelanggan *</label>
              <Input
                value={custForm.full_name}
                onChange={(e) => setCustForm({ ...custForm, full_name: e.target.value })}
                placeholder="Nama lengkap pelanggan"
                required
              />
            </div>
            <div>
              <label className="block mb-1 font-medium">Nomor WhatsApp</label>
              <Input
                value={custForm.whatsapp_number}
                onChange={(e) => setCustForm({ ...custForm, whatsapp_number: e.target.value })}
                placeholder="0812xxxxxxxx"
              />
            </div>
            <div>
              <label className="block mb-1 font-medium">Wilayah / Area</label>
              <Input
                value={custForm.area}
                onChange={(e) => setCustForm({ ...custForm, area: e.target.value })}
                placeholder="Contoh: Kecamatan Barat / Sukabumi"
              />
            </div>
            <div>
              <label className="block mb-1 font-medium">ODP Fiber Terhubung</label>
              <Select
                value={custForm.odp_id}
                onChange={(e) => setCustForm({ ...custForm, odp_id: e.target.value })}
              >
                <option value="">-- Belum Ditautkan ke ODP --</option>
                {odpList.map((o) => (
                  <option key={o.id} value={o.id}>
                    {o.code} — {o.name} (Sisa {o.available_ports}/{o.port_capacity} port)
                  </option>
                ))}
              </Select>
            </div>
            <div>
              <label className="block mb-1 font-medium">Port ODP / ONT</label>
              <Input
                value={custForm.ont_port}
                onChange={(e) => setCustForm({ ...custForm, ont_port: e.target.value })}
                placeholder="Contoh: Port 3 / Splitter 1:8"
              />
            </div>
            <div className="md:col-span-2">
              <label className="block mb-1 font-medium">Alamat Lengkap</label>
              <Input
                value={custForm.address}
                onChange={(e) => setCustForm({ ...custForm, address: e.target.value })}
                placeholder="Alamat pemasangan"
              />
            </div>
            <div>
              <label className="block mb-1 font-medium">Latitude (Titik Peta Satelit)</label>
              <Input
                value={custForm.latitude}
                onChange={(e) => setCustForm({ ...custForm, latitude: e.target.value })}
                placeholder="-6.348054"
              />
            </div>
            <div>
              <label className="block mb-1 font-medium">Longitude (Titik Peta Satelit)</label>
              <Input
                value={custForm.longitude}
                onChange={(e) => setCustForm({ ...custForm, longitude: e.target.value })}
                placeholder="106.275961"
              />
            </div>
            <div>
              <label className="block mb-1 font-medium">Koordinat (Opsional Lat, Lng)</label>
              <Input
                value={custForm.coordinates}
                onChange={(e) => setCustForm({ ...custForm, coordinates: e.target.value })}
                placeholder="-6.348054, 106.275961"
              />
            </div>
            <div>
              <label className="block mb-1 font-medium">Catatan Teknisi</label>
              <Input
                value={custForm.technician_notes}
                onChange={(e) => setCustForm({ ...custForm, technician_notes: e.target.value })}
                placeholder="Redaman optik, port ODP, dll"
              />
            </div>
            <div>
              <label className="block mb-1 font-medium">Tanggal Pemasangan</label>
              <Input
                type="date"
                value={custForm.installation_date}
                onChange={(e) => setCustForm({ ...custForm, installation_date: e.target.value })}
              />
            </div>
            <div>
              <label className="block mb-1 font-medium">Tanggal Jatuh Tempo (1–28)</label>
              <Input
                type="number"
                min={1}
                max={28}
                value={custForm.due_day}
                onChange={(e) => setCustForm({ ...custForm, due_day: Number(e.target.value) })}
              />
            </div>
          </div>

          <div className="border-t border-slate-200 dark:border-slate-800 pt-4">
            <h3 className="text-sm font-semibold mb-3">Layanan Jaringan, Paket &amp; MikroTik / RADIUS</h3>
            <div className="grid grid-cols-1 md:grid-cols-2 gap-4 text-xs">
              <div>
                <label className="block mb-1 font-medium">Paket Internet</label>
                <Select
                  value={custForm.package_id}
                  onChange={(e) => setCustForm({ ...custForm, package_id: e.target.value })}
                >
                  <option value="">-- Pilih Paket --</option>
                  {packages.map((p) => (
                    <option key={p.id} value={p.id}>
                      {p.name} ({formatRupiah(p.price)})
                    </option>
                  ))}
                </Select>
              </div>
              <div>
                <label className="block mb-1 font-medium">Harga Khusus / Override (Opsional IDR)</label>
                <Input
                  type="number"
                  value={custForm.price_override}
                  onChange={(e) => setCustForm({ ...custForm, price_override: e.target.value })}
                  placeholder="Kosongkan untuk pakai harga paket"
                />
              </div>
              <div>
                <label className="block mb-1 font-medium">Router MikroTik</label>
                <Select
                  value={custForm.router_id}
                  onChange={(e) => setCustForm({ ...custForm, router_id: e.target.value })}
                >
                  <option value="">-- Router Default --</option>
                  {routers.map((r) => (
                    <option key={r.id} value={r.id}>
                      {r.name} ({r.host})
                    </option>
                  ))}
                </Select>
              </div>
              <div>
                <label className="block mb-1 font-medium">Jenis Layanan</label>
                <Select
                  value={custForm.service_type}
                  onChange={(e) =>
                    setCustForm({
                      ...custForm,
                      service_type: e.target.value as 'pppoe' | 'hotspot' | 'static_ip',
                    })
                  }
                >
                  <option value="pppoe">PPPoE</option>
                  <option value="hotspot">Hotspot</option>
                  <option value="static_ip">IP Statis</option>
                </Select>
              </div>
              <div>
                <label className="block mb-1 font-medium">Username PPPoE / Hotspot</label>
                <Input
                  value={custForm.pppoe_username}
                  onChange={(e) => setCustForm({ ...custForm, pppoe_username: e.target.value })}
                  placeholder="user@khalifa"
                />
              </div>
              <div>
                <label className="block mb-1 font-medium">
                  Password PPPoE {custForm.id ? '(Kosongkan jika tidak diubah)' : ''}
                </label>
                <Input
                  type="password"
                  value={custForm.pppoe_password}
                  onChange={(e) => setCustForm({ ...custForm, pppoe_password: e.target.value })}
                  placeholder="••••••••"
                />
              </div>
              <div>
                <label className="block mb-1 font-medium">IP Address</label>
                <Input
                  value={custForm.ip_address}
                  onChange={(e) => setCustForm({ ...custForm, ip_address: e.target.value })}
                  placeholder="10.20.30.40"
                />
              </div>
              <div>
                <label className="block mb-1 font-medium">MAC Address</label>
                <Input
                  value={custForm.mac_address}
                  onChange={(e) => setCustForm({ ...custForm, mac_address: e.target.value })}
                  placeholder="AA:BB:CC:DD:EE:FF"
                />
              </div>
              <div>
                <label className="block mb-1 font-medium">ID MikroTik</label>
                <Input
                  value={custForm.mikrotik_id}
                  onChange={(e) => setCustForm({ ...custForm, mikrotik_id: e.target.value })}
                  placeholder="*1A"
                />
              </div>
              <div>
                <label className="block mb-1 font-medium">ID RADIUS</label>
                <Input
                  value={custForm.radius_id}
                  onChange={(e) => setCustForm({ ...custForm, radius_id: e.target.value })}
                  placeholder="Opsional"
                />
              </div>
              <div>
                <label className="block mb-1 font-medium">Diskon Tetap Pelanggan (IDR)</label>
                <Input
                  type="number"
                  value={custForm.custom_discount}
                  onChange={(e) => setCustForm({ ...custForm, custom_discount: Number(e.target.value) })}
                />
              </div>
              <div>
                <label className="block mb-1 font-medium">Status Layanan</label>
                <Select
                  value={custForm.status}
                  onChange={(e) => setCustForm({ ...custForm, status: e.target.value })}
                >
                  <option value="active">Aktif</option>
                  <option value="isolated">Terisolir</option>
                  <option value="suspended">Ditangguhkan</option>
                  <option value="inactive">Nonaktif</option>
                </Select>
              </div>
            </div>

            <div className="mt-4 flex flex-wrap gap-6 text-xs">
              <label className="inline-flex items-center gap-2 cursor-pointer">
                <input
                  type="checkbox"
                  checked={custForm.isolir_exempt}
                  onChange={(e) => setCustForm({ ...custForm, isolir_exempt: e.target.checked })}
                />
                <span>Kecualikan dari Auto-Isolir (VIP / Prioritas)</span>
              </label>
              <label className="inline-flex items-center gap-2 cursor-pointer">
                <input
                  type="checkbox"
                  checked={custForm.is_free_customer}
                  onChange={(e) => setCustForm({ ...custForm, is_free_customer: e.target.checked })}
                />
                <span>Pelanggan Gratis / Khusus (Tidak ditagih otomatis)</span>
              </label>
            </div>
          </div>

          <div className="flex justify-end gap-2 pt-2 border-t border-slate-200 dark:border-slate-800">
            <Button
              size="sm"
              onClick={() => saveCustomerMutation.mutate()}
              disabled={saveCustomerMutation.isPending}
            >
              {saveCustomerMutation.isPending ? 'Menyimpan...' : custForm.id ? 'Simpan Perubahan' : 'Simpan Pelanggan'}
            </Button>
          </div>
        </Panel>
      </div>
    );
  }

  // --- RENDER: DETAIL PELANGGAN ---
  if (selectedCustomerId !== null) {
    const cust = detailData?.customer;
    return (
      <div className="space-y-6">
        <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
          <div className="flex items-center gap-3">
            <Button
              variant="secondary"
              size="sm"
              onClick={() => {
                setRevealedPassword(null);
                closeCustomerDetail();
              }}
            >
              <ArrowLeft className="h-3.5 w-3.5" />
              Kembali
            </Button>
            <div>
              <h1 className="text-xl font-bold">{cust?.full_name || 'Memuat...'}</h1>
              <div className="text-xs text-slate-500 font-mono">
                {cust?.customer_code} · {cust?.area} · Pasang: {formatTanggalIndo(cust?.installation_date)}
              </div>
            </div>
          </div>

          {cust && (
            <div className="flex flex-wrap items-center gap-2">
              {canIsolir && cust.status !== 'isolated' && (
                <Button
                  variant="danger"
                  size="sm"
                  onClick={() => isolirActionMutation.mutate({ id: cust.id, action: 'isolate' })}
                  disabled={isolirActionMutation.isPending}
                >
                  <Lock className="h-3.5 w-3.5" />
                  Isolir Manual
                </Button>
              )}
              {canIsolir && cust.status === 'isolated' && (
                <Button
                  size="sm"
                  onClick={() => isolirActionMutation.mutate({ id: cust.id, action: 'unisolate' })}
                  disabled={isolirActionMutation.isPending}
                >
                  <Unlock className="h-3.5 w-3.5" />
                  Buka Isolir
                </Button>
              )}
              {canWriteCustomers && (
                <Button
                  variant="secondary"
                  size="sm"
                  onClick={() => {
                    setCustForm({
                      id: cust.id,
                      customer_code: cust.customer_code,
                      full_name: cust.full_name,
                      address: cust.address,
                      area: cust.area,
                      whatsapp_number: cust.whatsapp_number,
                      coordinates: cust.coordinates,
                      latitude: cust.latitude !== null && cust.latitude !== undefined ? String(cust.latitude) : '',
                      longitude: cust.longitude !== null && cust.longitude !== undefined ? String(cust.longitude) : '',
                      odp_id: cust.odp_id ? String(cust.odp_id) : '',
                      ont_port: cust.ont_port || '',
                      technician_notes: cust.technician_notes,
                      installation_date: cust.installation_date,
                      due_day: cust.due_day,
                      status: cust.status,
                      isolir_exempt: Boolean(cust.isolir_exempt),
                      is_free_customer: Boolean(cust.is_free_customer),
                      custom_discount: cust.custom_discount,
                      mikrotik_id: cust.mikrotik_id,
                      radius_id: cust.radius_id,
                      package_id: cust.package_id ? String(cust.package_id) : '',
                      router_id: cust.router_id ? String(cust.router_id) : '',
                      service_type: cust.service_type || 'pppoe',
                      pppoe_username: cust.pppoe_username || '',
                      pppoe_password: '',
                      mac_address: cust.mac_address || '',
                      ip_address: cust.ip_address || '',
                      price_override: cust.price_override !== null ? String(cust.price_override) : '',
                      package_change_reason: '',
                    });
                    setEditingCustomerId(cust.id);
                  }}
                >
                  <Edit3 className="h-3.5 w-3.5" />
                  Edit Pelanggan
                </Button>
              )}
            </div>
          )}
        </div>

        {detailNotice && (
          <div className="rounded-lg border border-sky-200 dark:border-sky-800 bg-sky-50 dark:bg-sky-950/30 px-4 py-2 text-xs flex justify-between">
            <span>{detailNotice}</span>
            <button onClick={() => setDetailNotice('')} className="underline cursor-pointer">Tutup</button>
          </div>
        )}

        {loadingDetail || !cust ? (
          <Panel className="p-8 text-center text-sm text-slate-500">Memuat detail pelanggan...</Panel>
        ) : (
          <>
            <div className="grid grid-cols-1 lg:grid-cols-3 gap-4">
              <Panel className="p-4 space-y-2 text-xs">
                <h3 className="text-sm font-semibold mb-2">Profil &amp; Kontak</h3>
                <div><span className="text-slate-500">Status Layanan:</span> <BillingStatusBadge status={cust.status} /></div>
                <div><span className="text-slate-500">Status Pembayaran:</span> <BillingStatusBadge status={cust.payment_status} /></div>
                <div><span className="text-slate-500">Status Koneksi:</span> <BillingStatusBadge status={cust.connection_status} /></div>
                <div><span className="text-slate-500">WhatsApp:</span> <span className="font-mono">{cust.whatsapp_number || '-'}</span></div>
                <div><span className="text-slate-500">Alamat:</span> {cust.address || '-'}</div>
                <div><span className="text-slate-500">ODP / Port:</span> <span className="font-mono">{cust.odp_code ? `${cust.odp_code} (${cust.ont_port || '-'})` : '-'}</span></div>
                <div><span className="text-slate-500">Koordinat:</span> <span className="font-mono">{cust.latitude && cust.longitude ? `${cust.latitude}, ${cust.longitude}` : cust.coordinates || '-'}</span></div>
                <div><span className="text-slate-500">Catatan Teknisi:</span> {cust.technician_notes || '-'}</div>
              </Panel>

              <Panel className="p-4 space-y-2 text-xs">
                <h3 className="text-sm font-semibold mb-2">Layanan MikroTik &amp; RADIUS</h3>
                <div><span className="text-slate-500">Paket:</span> <span className="font-semibold">{cust.package_name || '-'}</span></div>
                <div><span className="text-slate-500">Harga Tagihan:</span> <span className="font-mono font-semibold">{formatRupiah(cust.price_override ?? cust.package_price ?? 0)}</span></div>
                <div><span className="text-slate-500">Tipe Layanan:</span> <span className="uppercase font-mono">{cust.service_type}</span></div>
                <div><span className="text-slate-500">Username PPPoE:</span> <span className="font-mono">{cust.pppoe_username || '-'}</span></div>
                <div className="flex items-center gap-2">
                  <span className="text-slate-500">Password PPPoE:</span>
                  <span className="font-mono">{revealedPassword !== null ? revealedPassword : cust.has_pppoe_password ? '••••••••' : '-'}</span>
                  {canRevealPassword && cust.has_pppoe_password === 1 && (
                    <button
                      onClick={() => void handleRevealPassword(cust.id)}
                      className="inline-flex items-center gap-1 text-sky-600 dark:text-sky-400 hover:underline cursor-pointer"
                    >
                      {revealedPassword !== null ? <EyeOff className="h-3.5 w-3.5" /> : <Eye className="h-3.5 w-3.5" />}
                      {revealedPassword !== null ? 'Sembunyikan' : 'Lihat Password'}
                    </button>
                  )}
                </div>
                <div><span className="text-slate-500">IP / MAC:</span> <span className="font-mono">{cust.ip_address || '-'} / {cust.mac_address || '-'}</span></div>
                <div><span className="text-slate-500">Router / ID:</span> <span className="font-mono">{cust.router_name || 'Default'} ({cust.mikrotik_id || '-'})</span></div>
              </Panel>

              <Panel className="p-4 space-y-2 text-xs">
                <h3 className="text-sm font-semibold mb-2">Kepatuhan Billing &amp; Portal</h3>
                <div><span className="text-slate-500">Jatuh Tempo Bulanan:</span> Tanggal {cust.due_day}</div>
                <div><span className="text-slate-500">Diskon Khusus:</span> <span className="font-mono">{formatRupiah(cust.custom_discount)}</span></div>
                <div><span className="text-slate-500">Pengecualian Isolir:</span> {cust.isolir_exempt ? 'Ya (Dikecualikan)' : 'Tidak'}</div>
                <div><span className="text-slate-500">Pelanggan Gratis:</span> {cust.is_free_customer ? 'Ya' : 'Tidak'}</div>
                {canWriteCustomers && (
                  <div className="pt-2 mt-2 border-t border-slate-100 dark:border-slate-800 space-y-1.5">
                    <label className="block font-medium text-slate-600 dark:text-slate-300">
                      Atur PIN Portal Pelanggan (<span className="font-mono">/portal</span>)
                    </label>
                    <div className="flex gap-2">
                      <Input
                        type="password"
                        value={portalPinInput}
                        onChange={(e) => setPortalPinInput(e.target.value)}
                        placeholder="Minimal 4 karakter"
                        className="flex-1"
                      />
                      <Button
                        size="sm"
                        variant="secondary"
                        disabled={portalPinInput.trim().length < 4 || setPortalPinMutation.isPending}
                        onClick={() => setPortalPinMutation.mutate({ id: cust.id, pin: portalPinInput.trim() })}
                      >
                        <KeyRound className="h-3.5 w-3.5" />
                        Simpan PIN
                      </Button>
                    </div>
                  </div>
                )}
              </Panel>
            </div>

            <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
              <Panel className="p-4 space-y-3">
                <h3 className="text-sm font-semibold">Riwayat Invoice</h3>
                <div className="overflow-x-auto">
                  <table className="w-full text-xs">
                    <thead>
                      <tr className="border-b border-slate-200 dark:border-slate-800 text-slate-500">
                        <th className="py-2 text-left">No. Invoice</th>
                        <th className="py-2 text-left">Periode</th>
                        <th className="py-2 text-right">Total</th>
                        <th className="py-2 text-right">Sisa</th>
                        <th className="py-2 text-right">Status</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100 dark:divide-slate-800/70">
                      {detailData.invoices.map((inv) => (
                        <tr key={inv.id}>
                          <td className="py-2 font-mono">
                            <button onClick={() => openInvoiceDetail(inv.id)} className="text-sky-600 dark:text-sky-400 hover:underline cursor-pointer">
                              {inv.invoice_number}
                            </button>
                          </td>
                          <td className="py-2">{formatPeriodeIndo(inv.billing_period)}</td>
                          <td className="py-2 text-right font-mono tabular-nums">{formatRupiah(inv.total_amount)}</td>
                          <td className="py-2 text-right font-mono tabular-nums">{formatRupiah(inv.remaining_amount)}</td>
                          <td className="py-2 text-right"><BillingStatusBadge status={inv.status} /></td>
                        </tr>
                      ))}
                      {detailData.invoices.length === 0 && (
                        <tr><td colSpan={5} className="py-4 text-center text-slate-500">Belum ada invoice.</td></tr>
                      )}
                    </tbody>
                  </table>
                </div>
              </Panel>

              <Panel className="p-4 space-y-3">
                <h3 className="text-sm font-semibold">Riwayat Pembayaran</h3>
                <div className="overflow-x-auto">
                  <table className="w-full text-xs">
                    <thead>
                      <tr className="border-b border-slate-200 dark:border-slate-800 text-slate-500">
                        <th className="py-2 text-left">No. Pembayaran</th>
                        <th className="py-2 text-left">Tanggal</th>
                        <th className="py-2 text-left">Metode</th>
                        <th className="py-2 text-right">Total</th>
                        <th className="py-2 text-right">Status</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100 dark:divide-slate-800/70">
                      {detailData.payments.map((py) => (
                        <tr key={py.id}>
                          <td className="py-2 font-mono">{py.payment_number}</td>
                          <td className="py-2">{formatTanggalIndo(py.paid_at)}</td>
                          <td className="py-2 uppercase font-mono">{py.payment_method}</td>
                          <td className="py-2 text-right font-mono tabular-nums">{formatRupiah(py.total_paid)}</td>
                          <td className="py-2 text-right"><BillingStatusBadge status={py.status} /></td>
                        </tr>
                      ))}
                      {detailData.payments.length === 0 && (
                        <tr><td colSpan={5} className="py-4 text-center text-slate-500">Belum ada pembayaran.</td></tr>
                      )}
                    </tbody>
                  </table>
                </div>
              </Panel>

              <Panel className="p-4 space-y-3">
                <h3 className="text-sm font-semibold">Riwayat Isolir &amp; Pembukaan Isolir</h3>
                <div className="space-y-2 text-xs">
                  {detailData.isolationLogs.map((il) => (
                    <div key={il.id} className="border-b border-slate-100 dark:border-slate-800 pb-2">
                      <div className="flex items-center justify-between font-medium">
                        <span>{il.action === 'isolate' ? 'Isolir' : 'Buka Isolir'} ({il.trigger_type})</span>
                        <BillingStatusBadge status={il.status} />
                      </div>
                      <div className="text-slate-500 mt-0.5">{il.reason}</div>
                      <div className="text-[11px] text-slate-400 font-mono">{il.details} · {il.executed_at}</div>
                    </div>
                  ))}
                  {detailData.isolationLogs.length === 0 && (
                    <div className="py-4 text-center text-slate-500">Belum ada riwayat isolir.</div>
                  )}
                </div>
              </Panel>

              <Panel className="p-4 space-y-3">
                <h3 className="text-sm font-semibold">Riwayat Perubahan Paket &amp; Sesi RADIUS</h3>
                <div className="space-y-2 text-xs">
                  {detailData.packageChanges.map((pc) => (
                    <div key={pc.id} className="border-b border-slate-100 dark:border-slate-800 pb-2">
                      <div className="font-medium">
                        {pc.old_package_name} ({formatRupiah(pc.old_price)}) → {pc.new_package_name} ({formatRupiah(pc.new_price)})
                      </div>
                      <div className="text-slate-500">{pc.reason} · oleh {pc.changed_by}</div>
                    </div>
                  ))}
                  {detailData.radiusSessions.map((rs) => (
                    <div key={rs.id} className="flex items-center justify-between border-b border-slate-100 dark:border-slate-800 pb-2">
                      <span className="font-mono">RADIUS {rs.username} ({rs.group_name}) · {rs.framed_ip || '-'}</span>
                      <BillingStatusBadge status={rs.session_status} />
                    </div>
                  ))}
                  {detailData.packageChanges.length === 0 && detailData.radiusSessions.length === 0 && (
                    <div className="py-4 text-center text-slate-500">Belum ada perubahan paket atau log sesi.</div>
                  )}
                </div>
              </Panel>
            </div>
          </>
        )}
      </div>
    );
  }

  // --- RENDER: DAFTAR PELANGGAN ---
  return (
    <div className="space-y-5">
      <div className="flex flex-col lg:flex-row lg:items-center lg:justify-between gap-4">
        <div>
          <h1 className="text-xl font-bold">Daftar Pelanggan {branding.isp_name}</h1>
          <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5 font-mono tabular-nums">
            Total {custList?.total || 0} pelanggan terdaftar
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <Button variant="secondary" size="sm" onClick={() => void handleExportCustomers('xlsx-all')}>
            <Download className="h-3.5 w-3.5" />
            Export Excel (Semua)
          </Button>
          <Button variant="secondary" size="sm" onClick={() => void handleExportCustomers('xlsx-filtered')}>
            <Download className="h-3.5 w-3.5" />
            Export Excel (Filter)
          </Button>
          <Button variant="secondary" size="sm" onClick={() => void handleExportCustomers('csv')}>
            <Download className="h-3.5 w-3.5" />
            Export CSV
          </Button>
          {canWriteCustomers && (
            <>
              <Button variant="secondary" size="sm" onClick={() => setImportOpen(true)}>
                <Upload className="h-3.5 w-3.5" />
                Import Excel/CSV
              </Button>
              <Button
                size="sm"
                onClick={() => {
                  setCustForm(emptyCustomerForm);
                  setActiveNav('billing-customer-add');
                }}
              >
                <Plus className="h-3.5 w-3.5" />
                Tambah Pelanggan
              </Button>
            </>
          )}
        </div>
      </div>

      {/* Filters */}
      <Panel className="p-4">
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-3 text-xs">
          <div className="relative">
            <Search className="h-3.5 w-3.5 text-slate-400 absolute left-3 top-2.5" />
            <Input
              value={search}
              onChange={(e) => {
                setSearch(e.target.value);
                setPage(1);
              }}
              placeholder="Cari nama, PPPoE, WA, alamat..."
              className="pl-8"
            />
          </div>
          <Select value={filterPkg} onChange={(e) => { setFilterPkg(e.target.value); setPage(1); }}>
            <option value="">Semua Paket</option>
            {packages.map((p) => (
              <option key={p.id} value={p.id}>{p.name}</option>
            ))}
          </Select>
          <Select value={filterArea} onChange={(e) => { setFilterArea(e.target.value); setPage(1); }}>
            <option value="all">Semua Wilayah</option>
            {(custList?.areas || []).map((a) => (
              <option key={a} value={a}>{a}</option>
            ))}
          </Select>
          <Select value={filterPayment} onChange={(e) => { setFilterPayment(e.target.value); setPage(1); }}>
            <option value="all">Semua Status Bayar</option>
            <option value="paid">Lunas</option>
            <option value="unpaid">Belum Dibayar</option>
            <option value="partial">Dibayar Sebagian</option>
            <option value="overdue">Terlambat</option>
          </Select>
          <Select value={filterConn} onChange={(e) => { setFilterConn(e.target.value); setPage(1); }}>
            <option value="all">Semua Koneksi</option>
            <option value="online">Online</option>
            <option value="offline">Offline</option>
            <option value="unknown">Belum Dicek</option>
          </Select>
        </div>
      </Panel>

      <Panel className="overflow-hidden">
        <div className="overflow-x-auto">
          <table className="w-full text-xs">
            <thead>
              <tr className="border-b border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-900/50 text-slate-500">
                <th className="px-4 py-3 text-left font-medium">Pelanggan</th>
                <th className="px-4 py-3 text-left font-medium">Wilayah &amp; Kontak</th>
                <th className="px-4 py-3 text-left font-medium">Paket &amp; PPPoE</th>
                <th className="px-4 py-3 text-right font-medium">Tunggakan</th>
                <th className="px-4 py-3 text-left font-medium">Status</th>
                <th className="px-4 py-3 text-right font-medium">Aksi</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 dark:divide-slate-800/70">
              {(custList?.items || []).map((c) => (
                <tr key={c.id} className="hover:bg-slate-50 dark:hover:bg-slate-800/40">
                  <td className="px-4 py-3">
                    <button
                      onClick={() => openCustomerDetail(c.id)}
                      className="font-semibold text-slate-900 dark:text-slate-100 hover:text-sky-500 text-left cursor-pointer"
                    >
                      {c.full_name}
                    </button>
                    <div className="text-[11px] text-slate-500 font-mono">{c.customer_code} · JT Tgl {c.due_day}</div>
                  </td>
                  <td className="px-4 py-3">
                    <div>{c.area}</div>
                    <div className="text-[11px] text-slate-500 font-mono">{c.whatsapp_number || '-'}</div>
                  </td>
                  <td className="px-4 py-3">
                    <div className="font-medium">{c.package_name || '-'}</div>
                    <div className="text-[11px] text-slate-500 font-mono flex items-center gap-1">
                      <Wifi className="h-3 w-3" /> {c.pppoe_username || '-'} {c.ip_address ? `(${c.ip_address})` : ''}
                    </div>
                  </td>
                  <td className="px-4 py-3 text-right font-mono tabular-nums font-medium">
                    {Number(c.total_unpaid) > 0 ? (
                      <span className="text-red-600 dark:text-red-400">{formatRupiah(c.total_unpaid)}</span>
                    ) : (
                      <span className="text-emerald-600 dark:text-emerald-400">Rp 0</span>
                    )}
                  </td>
                  <td className="px-4 py-3 space-y-1">
                    <div><BillingStatusBadge status={c.status} /></div>
                    <div><BillingStatusBadge status={c.payment_status} /></div>
                  </td>
                  <td className="px-4 py-3 text-right">
                    <div className="inline-flex items-center gap-1">
                      <Button variant="ghost" size="sm" onClick={() => openCustomerDetail(c.id)}>
                        Detail
                      </Button>
                      {canIsolir && c.status !== 'isolated' && (
                        <Button
                          variant="ghost"
                          size="sm"
                          onClick={() => isolirActionMutation.mutate({ id: c.id, action: 'isolate' })}
                          title="Isolir Manual"
                        >
                          <Lock className="h-3.5 w-3.5 text-red-500" />
                        </Button>
                      )}
                      {canIsolir && c.status === 'isolated' && (
                        <Button
                          variant="ghost"
                          size="sm"
                          onClick={() => isolirActionMutation.mutate({ id: c.id, action: 'unisolate' })}
                          title="Buka Isolir"
                        >
                          <Unlock className="h-3.5 w-3.5 text-emerald-500" />
                        </Button>
                      )}
                      {canWriteCustomers && (
                        <Button
                          variant="ghost"
                          size="sm"
                          onClick={() => {
                            if (window.confirm(`Hapus pelanggan ${c.full_name}?`)) {
                              deleteCustomerMutation.mutate(c.id);
                            }
                          }}
                        >
                          <Trash2 className="h-3.5 w-3.5 text-slate-400 hover:text-red-500" />
                        </Button>
                      )}
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>

        {!loadingCustomers && (custList?.items || []).length === 0 && (
          <EmptyState
            title="Belum ada pelanggan"
            description="Tambahkan pelanggan baru secara manual, import dari Excel/CSV, atau sinkronisasikan PPPoE langsung dari MikroTik."
            action={
              canWriteCustomers ? (
                <Button size="sm" onClick={() => setActiveNav('billing-customer-add')}>
                  <Plus className="h-4 w-4" />
                  Tambah Pelanggan Pertama
                </Button>
              ) : undefined
            }
          />
        )}

        {(custList?.total || 0) > 25 && (
          <div className="px-4 py-3 border-t border-slate-200 dark:border-slate-800 flex items-center justify-between text-xs">
            <span className="text-slate-500 font-mono">
              Halaman {page} dari {Math.ceil((custList?.total || 0) / 25)}
            </span>
            <div className="flex gap-2">
              <Button variant="secondary" size="sm" disabled={page <= 1} onClick={() => setPage((p) => p - 1)}>
                Sebelumnya
              </Button>
              <Button
                variant="secondary"
                size="sm"
                disabled={page * 25 >= (custList?.total || 0)}
                onClick={() => setPage((p) => p + 1)}
              >
                Berikutnya
              </Button>
            </div>
          </div>
        )}
      </Panel>

      {importOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4">
          <Panel className="w-full max-w-md p-6 space-y-4">
            <div className="flex items-center justify-between">
              <h3 className="text-base font-bold">Import Pelanggan Excel / CSV</h3>
              <button onClick={() => setImportOpen(false)} className="text-xs text-slate-500 cursor-pointer">
                Tutup
              </button>
            </div>
            <p className="text-xs text-slate-500 dark:text-slate-400">
              Unggah file `.xlsx` atau `.csv` dengan kolom: <span className="font-mono">nama, area, whatsapp, alamat, paket, username_pppoe, pppoe_password, ip_address</span>.
            </p>
            <input type="file" accept=".xlsx,.xls,.csv" onChange={(e) => void handleImportFile(e)} className="text-xs w-full" />
            {importMessage && (
              <div className="rounded bg-slate-100 dark:bg-slate-800 p-2.5 text-xs">{importMessage}</div>
            )}
          </Panel>
        </div>
      )}
    </div>
  );
}
