import React, { useMemo, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  ArchiveRestore,
  ArrowLeft,
  Download,
  Edit3,
  Eye,
  EyeOff,
  Globe,
  KeyRound,
  Lock,
  MapPin,
  Plus,
  ShieldAlert,
  Trash2,
  Unlock,
  Upload,
  UserCheck,
  Users,
  Wifi,
  Package,
} from 'lucide-react';
import { apiFetch } from '../../lib/api';
import { exportRowsToCsv, formatPeriodeIndo, formatRupiah, formatTanggalIndo } from '../../lib/billingFormat';
import { useAppStore } from '../../store/authStore';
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
  StatCard,
  useToast,
} from '../ui';
import { BillingStatusBadge } from './BillingStatus';
import { CustomerImportModal } from './CustomerImportModal';
import { useBranding } from '../../lib/useBranding';
import { isValidCoordinatePair, MapCoordinatePickerModal } from '../MapCoordinatePickerModal';
import { MikrotikUsernameAutocomplete } from './MikrotikUsernameAutocomplete';
import { OntRemoteModal } from './OntRemoteModal';
import { OfflineAnalyticsPanel } from './OfflineAnalyticsPanel';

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
  customer_category?: 'utama' | 'reseller';
  reseller_share_amount?: number;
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
  whatsapp_opt_in?: number | boolean;
  whatsapp_opted_out_at?: string | null;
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
  const { toast } = useToast();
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
  const [pkgSearch, setPkgSearch] = useState('');
  const [pkgStatusFilter, setPkgStatusFilter] = useState<'all' | 'active' | 'inactive' | 'archived'>('all');
  const [confirmPkgDelete, setConfirmPkgDelete] = useState<PackageItem | null>(null);
  const [confirmCustDelete, setConfirmCustDelete] = useState<CustomerRow | null>(null);
  const [customersTab, setCustomersTab] = useState<'list' | 'offline'>('list');

  const { data: packages = [] } = useQuery({
    queryKey: ['billing-packages'],
    queryFn: () => apiFetch<PackageItem[]>('/api/billing/packages'),
  });
  const { data: packagesAll = [] } = useQuery({
    queryKey: ['billing-packages-view', showArchivedPkgs || pkgStatusFilter === 'archived'],
    queryFn: () =>
      apiFetch<PackageItem[]>(
        `/api/billing/packages${showArchivedPkgs || pkgStatusFilter === 'archived' ? '?includeArchived=1' : ''}`
      ),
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

  const { data: custSummary } = useQuery({
    queryKey: ['billing-dashboard-cust-kpi'],
    queryFn: () =>
      apiFetch<{
        customers: { total: number; active: number; unpaid: number; isolated: number; offline: number };
      }>(`/api/billing/dashboard?period=${encodeURIComponent(new Date().toISOString().slice(0, 7))}`),
    enabled: mode === 'customers' && selectedCustomerId === null,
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
      toast({ title: 'Data paket internet berhasil disimpan', variant: 'success' });
      void queryClient.invalidateQueries({ queryKey: ['billing-packages'] });
      void queryClient.invalidateQueries({ queryKey: ['billing-packages-view'] });
    },
    onError: (err) => {
      toast({
        title: 'Gagal menyimpan paket internet',
        description: err instanceof Error ? err.message : 'Terjadi kesalahan server',
        variant: 'error',
      });
    },
  });

  const deleteOrArchivePkgMutation = useMutation({
    mutationFn: (id: number) =>
      apiFetch<{ ok: boolean; mode: 'archived' | 'deleted'; message: string }>(`/api/billing/packages/${id}`, {
        method: 'DELETE',
      }),
    onSuccess: (res) => {
      setConfirmPkgDelete(null);
      toast({ title: res.message || 'Paket diperbarui', variant: 'info' });
      void queryClient.invalidateQueries({ queryKey: ['billing-packages'] });
      void queryClient.invalidateQueries({ queryKey: ['billing-packages-view'] });
    },
    onError: (err) => {
      toast({
        title: 'Gagal menghapus / mengarsipkan paket',
        description: err instanceof Error ? err.message : 'Terjadi kesalahan server',
        variant: 'error',
      });
    },
  });

  const restorePkgMutation = useMutation({
    mutationFn: (id: number) => apiFetch(`/api/billing/packages/${id}/restore`, { method: 'POST' }),
    onSuccess: () => {
      toast({ title: 'Paket internet diaktifkan kembali dari arsip', variant: 'success' });
      void queryClient.invalidateQueries({ queryKey: ['billing-packages'] });
      void queryClient.invalidateQueries({ queryKey: ['billing-packages-view'] });
    },
    onError: (err) => {
      toast({
        title: 'Gagal memulihkan paket',
        description: err instanceof Error ? err.message : 'Terjadi kesalahan server',
        variant: 'error',
      });
    },
  });

  // --- CUSTOMERS LIST & FILTER STATE ---
  const [search, setSearch] = useState('');
  const [filterArea, setFilterArea] = useState('all');
  const [filterPkg, setFilterPkg] = useState('');
  const [filterPayment, setFilterPayment] = useState('all');
  const [filterConn, setFilterConn] = useState('all');
  const [filterCategory, setFilterCategory] = useState('all');
  const [page, setPage] = useState(1);
  const [editingCustomerId, setEditingCustomerId] = useState<number | null>(null);
  const [importOpen, setImportOpen] = useState(false);

  const { data: custList, isLoading: loadingCustomers } = useQuery({
    queryKey: ['billing-customers', search, filterArea, filterPkg, filterPayment, filterConn, filterCategory, page],
    queryFn: () => {
      const qs = new URLSearchParams({
        search,
        area: filterArea,
        packageId: filterPkg,
        paymentStatus: filterPayment,
        connectionStatus: filterConn,
        category: filterCategory,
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
    customer_category: 'utama' as 'utama' | 'reseller',
    reseller_share_amount: 50000,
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
    whatsapp_opt_in: true,
  };
  const [custForm, setCustForm] = useState(emptyCustomerForm);
  const [formError, setFormError] = useState('');
  const [mapPickerOpen, setMapPickerOpen] = useState(false);

  const saveCustomerMutation = useMutation({
    mutationFn: async () => {
      const hasLat = custForm.latitude.trim() !== '';
      const hasLng = custForm.longitude.trim() !== '';
      if (hasLat || hasLng) {
        const check = isValidCoordinatePair(custForm.latitude, custForm.longitude);
        if (!check.valid) {
          throw new Error(check.error || 'Koordinat Latitude/Longitude tidak valid');
        }
      }
      const payload = {
        ...custForm,
        package_id: custForm.package_id ? Number(custForm.package_id) : null,
        router_id: custForm.router_id ? Number(custForm.router_id) : null,
        odp_id: custForm.odp_id ? Number(custForm.odp_id) : null,
        latitude: !hasLat ? null : Number(custForm.latitude),
        longitude: !hasLng ? null : Number(custForm.longitude),
        price_override: custForm.price_override === '' ? null : Number(custForm.price_override),
        customer_category: custForm.customer_category,
        reseller_share_amount:
          custForm.customer_category === 'reseller'
            ? Math.max(0, Math.round(Number(custForm.reseller_share_amount || 0)))
            : 0,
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
      toast({ title: 'Data pelanggan berhasil disimpan', variant: 'success' });
      void queryClient.invalidateQueries({ queryKey: ['billing-customers'] });
      void queryClient.invalidateQueries({ queryKey: ['billing-dashboard'] });
      void queryClient.invalidateQueries({ queryKey: ['billing-dashboard-cust-kpi'] });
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
      setConfirmCustDelete(null);
      toast({ title: 'Pelanggan berhasil dihapus', variant: 'success' });
      void queryClient.invalidateQueries({ queryKey: ['billing-customers'] });
      void queryClient.invalidateQueries({ queryKey: ['billing-dashboard'] });
      void queryClient.invalidateQueries({ queryKey: ['billing-dashboard-cust-kpi'] });
    },
    onError: (err) => {
      toast({
        title: 'Gagal menghapus pelanggan',
        description: err instanceof Error ? err.message : 'Terjadi kesalahan server',
        variant: 'error',
      });
    },
  });

  const isolirActionMutation = useMutation({
    mutationFn: ({ id, action }: { id: number; action: 'isolate' | 'unisolate' }) =>
      apiFetch<{ ok?: boolean; details?: string; rolledBack?: boolean; unisolated?: boolean; reason?: string }>(
        `/api/billing/isolir/customer/${id}/${action}`,
        {
          method: 'POST',
          body: JSON.stringify({ reason: action === 'isolate' ? 'Isolir manual dari daftar pelanggan' : 'Buka isolir manual' }),
        }
      ),
    onSuccess: (res, vars) => {
      if (vars.action === 'isolate') {
        if (res.ok) {
          toast({
            title: 'Pelanggan berhasil diisolir',
            description: res.details,
            variant: 'warning',
          });
        } else {
          toast({
            title: 'Isolir MikroTik gagal',
            description: res.details || 'Gagal mengubah profil PPPoE di router MikroTik',
            variant: 'error',
          });
        }
      } else {
        if (res.unisolated) {
          toast({
            title: 'Isolir pelanggan berhasil dibuka',
            description: res.reason,
            variant: 'success',
          });
        } else {
          toast({
            title: 'Gagal membuka isolir MikroTik',
            description: res.reason || 'Gagal mengembalikan profil PPPoE pelanggan',
            variant: 'error',
          });
        }
      }
      void queryClient.invalidateQueries({ queryKey: ['billing-customers'] });
      void queryClient.invalidateQueries({ queryKey: ['billing-customer-detail'] });
      void queryClient.invalidateQueries({ queryKey: ['billing-isolir-logs'] });
      void queryClient.invalidateQueries({ queryKey: ['billing-dashboard'] });
      void queryClient.invalidateQueries({ queryKey: ['billing-dashboard-cust-kpi'] });
    },
    onError: (err) => {
      toast({
        title: 'Gagal mengubah status isolir pelanggan',
        description: err instanceof Error ? err.message : 'Terjadi kesalahan server',
        variant: 'error',
      });
    },
  });

  const toggleWhatsappOptInMutation = useMutation({
    mutationFn: ({ id, whatsapp_opt_in }: { id: number; whatsapp_opt_in: boolean }) =>
      apiFetch<{ ok: boolean; whatsapp_opt_in: boolean }>(`/api/billing/customers/${id}/whatsapp-opt-in`, {
        method: 'PATCH',
        body: JSON.stringify({ whatsapp_opt_in }),
      }),
    onSuccess: (res) => {
      toast({
        title: res.whatsapp_opt_in ? 'Notifikasi WhatsApp diaktifkan' : 'Pelanggan opt-out notifikasi WhatsApp',
        variant: res.whatsapp_opt_in ? 'success' : 'info',
      });
      void queryClient.invalidateQueries({ queryKey: ['billing-customer-detail'] });
      void queryClient.invalidateQueries({ queryKey: ['billing-customers'] });
    },
    onError: (err) => {
      toast({
        title: 'Gagal mengubah preferensi WhatsApp',
        description: err instanceof Error ? err.message : 'Terjadi kesalahan server',
        variant: 'error',
      });
    },
  });

  // --- CUSTOMER DETAIL ---
  const [revealedPassword, setRevealedPassword] = useState<string | null>(null);
  const [portalPinInput, setPortalPinInput] = useState('');
  const [remoteTarget, setRemoteTarget] = useState<{ open: boolean; ip: string; label: string }>({
    open: false,
    ip: '',
    label: '',
  });

  const setPortalPinMutation = useMutation({
    mutationFn: ({ id, pin }: { id: number; pin: string }) =>
      apiFetch(`/api/billing/customers/${id}/portal-pin`, {
        method: 'POST',
        body: JSON.stringify({ pin }),
      }),
    onSuccess: () => {
      setPortalPinInput('');
      toast({ title: 'PIN Portal Pelanggan (/portal) berhasil diatur', variant: 'success' });
    },
    onError: (err) => {
      toast({
        title: 'Gagal mengatur PIN Portal',
        description: err instanceof Error ? err.message : undefined,
        variant: 'error',
      });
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
          service_type?: string;
          ip_address?: string;
          pppoe_username?: string;
          previous_profile?: string;
          target_profile?: string;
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
    try {
      const res = await apiFetch<{ password: string }>(`/api/billing/customers/${id}/reveal-password`, {
        method: 'POST',
      });
      setRevealedPassword(res.password || '(kosong)');
    } catch (err) {
      toast({
        title: 'Gagal menampilkan password PPPoE',
        description: err instanceof Error ? err.message : 'Terjadi kesalahan server',
        variant: 'error',
      });
    }
  };

  const handleExportCustomers = async (format: 'xlsx-all' | 'xlsx-filtered' | 'csv') => {
    try {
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
        toast({ title: 'CSV pelanggan diunduh', variant: 'success' });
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
      toast({ title: 'File Excel (.xlsx) diunduh', variant: 'success' });
    } catch (err) {
      toast({
        title: 'Gagal mengekspor data pelanggan',
        description: err instanceof Error ? err.message : 'Terjadi kesalahan saat ekspor',
        variant: 'error',
      });
    }
  };

  const displayedPackages = useMemo(() => {
    const source = packagesAll.length > 0 || showArchivedPkgs || pkgStatusFilter === 'archived' ? packagesAll : packages;
    const q = pkgSearch.trim().toLowerCase();
    return source.filter((p) => {
      const isArchived = Boolean(p.is_archived);
      if (pkgStatusFilter === 'active' && (isArchived || !p.is_active)) return false;
      if (pkgStatusFilter === 'inactive' && (isArchived || Boolean(p.is_active))) return false;
      if (pkgStatusFilter === 'archived' && !isArchived) return false;
      if (!q) return true;
      return `${p.name} ${p.code} ${p.mikrotik_profile} ${p.description}`.toLowerCase().includes(q);
    });
  }, [packages, packagesAll, showArchivedPkgs, pkgSearch, pkgStatusFilter]);

  // --- RENDER: MANAJEMEN PAKET ---
  if (mode === 'packages') {
    const allPkgsCount = packages.length;
    const totalSubs = packages.reduce((acc, p) => acc + Number(p.subscriber_count || 0), 0);

    return (
      <div className="space-y-6">
        <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4">
          <div>
            <h1 className="text-xl font-bold text-[#241B32] dark:text-slate-100">Manajemen Paket Internet</h1>
            <p className="text-xs text-[#766B83] dark:text-slate-400 mt-0.5">
              Terintegrasi dengan profil PPPoE MikroTik RouterOS &amp; FreeRADIUS Group. Paket terpakai diarsipkan agar invoice lama tetap utuh.
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-3">
            <label className="inline-flex items-center gap-2 text-xs text-[#766B83] dark:text-slate-300 cursor-pointer">
              <input
                type="checkbox"
                className="accent-[#9333EA]"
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

        <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
          <StatCard
            label="Paket Aktif"
            value={allPkgsCount}
            hint="Paket layanan tersedia"
            icon={<Package className="h-4 w-4" />}
            accent="purple"
          />
          <StatCard
            label="Total Pelanggan Paket"
            value={totalSubs}
            hint="Akumulasi pengguna paket"
            icon={<Users className="h-4 w-4" />}
            accent="pink"
          />
          <StatCard
            label="Hasil Filter"
            value={displayedPackages.length}
            hint="Paket ditampilkan"
            icon={<Wifi className="h-4 w-4" />}
            accent="info"
          />
        </div>

        <Panel className="p-4">
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs">
            <SearchField
              value={pkgSearch}
              onChange={setPkgSearch}
              placeholder="Cari nama paket, kode, atau profil MikroTik..."
            />
            <Select
              value={pkgStatusFilter}
              onChange={(e) => {
                const v = e.target.value as typeof pkgStatusFilter;
                setPkgStatusFilter(v);
                if (v === 'archived') setShowArchivedPkgs(true);
              }}
            >
              <option value="all">Semua Status Paket</option>
              <option value="active">Aktif</option>
              <option value="inactive">Nonaktif</option>
              <option value="archived">Arsip</option>
            </Select>
          </div>
        </Panel>

        <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-4">
          {displayedPackages.map((p) => {
            const isArchived = Boolean(p.is_archived);
            return (
              <Panel key={p.id} className={`p-5 flex flex-col justify-between space-y-4 ${isArchived ? 'opacity-70' : ''}`}>
                <div className="space-y-2">
                  <div className="flex items-start justify-between gap-2">
                    <div>
                      <div className="text-base font-bold text-[#241B32] dark:text-slate-100">{p.name}</div>
                      <div className="text-xs text-[#766B83] dark:text-slate-400 font-mono">
                        {p.code} · {p.subscriber_count || 0} pelanggan · {p.invoice_count || 0} invoice
                      </div>
                    </div>
                    <BillingStatusBadge status={isArchived ? 'archived' : p.is_active ? 'active' : 'inactive'} />
                  </div>
                  <div className="text-2xl font-bold font-mono tabular-nums text-[#9333EA] dark:text-[#C084FC]">
                    {formatRupiah(p.price)}
                    <span className="text-xs font-normal text-[#766B83] dark:text-slate-400"> / {p.validity_days} hari</span>
                  </div>
                  <p className="text-xs text-[#766B83] dark:text-slate-300">{p.description || '-'}</p>
                  <div className="pt-2.5 border-t border-[#F1ECF7] dark:border-[#2C2240] grid grid-cols-2 gap-2 text-xs">
                    <div>
                      <span className="text-[#766B83] dark:text-slate-400">Kecepatan:</span>{' '}
                      <span className="font-mono font-semibold">{p.download_mbps}/{p.upload_mbps} Mbps</span>
                    </div>
                    <div>
                      <span className="text-[#766B83] dark:text-slate-400">Profil MikroTik:</span>{' '}
                      <span className="font-mono font-semibold">{p.mikrotik_profile}</span>
                    </div>
                    <div>
                      <span className="text-[#766B83] dark:text-slate-400">Biaya Pasang:</span>{' '}
                      <span className="font-mono">{formatRupiah(p.installation_fee)}</span>
                    </div>
                    <div>
                      <span className="text-[#766B83] dark:text-slate-400">RADIUS Group:</span>{' '}
                      <span className="font-mono">{p.radius_group || '-'}</span>
                    </div>
                  </div>
                </div>

                {canWritePackages && (
                  <div className="flex items-center gap-2 pt-2.5 border-t border-[#F1ECF7] dark:border-[#2C2240]">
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
                        onClick={() => setConfirmPkgDelete(p)}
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

        <Modal
          open={pkgModalOpen}
          onClose={() => setPkgModalOpen(false)}
          title={pkgForm.id ? 'Edit Paket Internet' : 'Tambah Paket Internet'}
          subtitle="Konfigurasi harga, kecepatan, dan sinkronisasi profil MikroTik/RADIUS"
          size="lg"
        >
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs">
            <div>
              <label className="block mb-1 font-semibold">Nama Paket</label>
              <Input value={pkgForm.name} onChange={(e) => setPkgForm({ ...pkgForm, name: e.target.value })} />
            </div>
            <div>
              <label className="block mb-1 font-semibold">Kode Paket</label>
              <Input value={pkgForm.code} onChange={(e) => setPkgForm({ ...pkgForm, code: e.target.value })} />
            </div>
            <div>
              <label className="block mb-1 font-semibold">Harga Bulanan (IDR)</label>
              <Input
                type="number"
                value={pkgForm.price}
                onChange={(e) => setPkgForm({ ...pkgForm, price: Number(e.target.value) })}
              />
            </div>
            <div>
              <label className="block mb-1 font-semibold">Masa Aktif (Hari)</label>
              <Input
                type="number"
                value={pkgForm.validity_days}
                onChange={(e) => setPkgForm({ ...pkgForm, validity_days: Number(e.target.value) })}
              />
            </div>
            <div>
              <label className="block mb-1 font-semibold">Download (Mbps)</label>
              <Input
                type="number"
                value={pkgForm.download_mbps}
                onChange={(e) => setPkgForm({ ...pkgForm, download_mbps: Number(e.target.value) })}
              />
            </div>
            <div>
              <label className="block mb-1 font-semibold">Upload (Mbps)</label>
              <Input
                type="number"
                value={pkgForm.upload_mbps}
                onChange={(e) => setPkgForm({ ...pkgForm, upload_mbps: Number(e.target.value) })}
              />
            </div>
            <div>
              <label className="block mb-1 font-semibold">Biaya Pemasangan (IDR)</label>
              <Input
                type="number"
                value={pkgForm.installation_fee}
                onChange={(e) => setPkgForm({ ...pkgForm, installation_fee: Number(e.target.value) })}
              />
            </div>
            <div>
              <label className="block mb-1 font-semibold">Biaya Tambahan Bulanan (IDR)</label>
              <Input
                type="number"
                value={pkgForm.extra_fee}
                onChange={(e) => setPkgForm({ ...pkgForm, extra_fee: Number(e.target.value) })}
              />
            </div>
            <div>
              <label className="block mb-1 font-semibold">Profil PPPoE MikroTik</label>
              <Input
                value={pkgForm.mikrotik_profile}
                onChange={(e) => setPkgForm({ ...pkgForm, mikrotik_profile: e.target.value })}
              />
            </div>
            <div>
              <label className="block mb-1 font-semibold">Profil Isolir MikroTik</label>
              <Input
                value={pkgForm.mikrotik_isolir_profile}
                onChange={(e) => setPkgForm({ ...pkgForm, mikrotik_isolir_profile: e.target.value })}
              />
            </div>
            <div>
              <label className="block mb-1 font-semibold">RADIUS Group</label>
              <Input
                value={pkgForm.radius_group}
                onChange={(e) => setPkgForm({ ...pkgForm, radius_group: e.target.value })}
              />
            </div>
            <div>
              <label className="block mb-1 font-semibold">Status Paket</label>
              <Select
                value={pkgForm.is_active ? '1' : '0'}
                onChange={(e) => setPkgForm({ ...pkgForm, is_active: e.target.value === '1' })}
              >
                <option value="1">Aktif</option>
                <option value="0">Nonaktif</option>
              </Select>
            </div>
            <div className="sm:col-span-2">
              <label className="block mb-1 font-semibold">Deskripsi</label>
              <Input
                value={pkgForm.description}
                onChange={(e) => setPkgForm({ ...pkgForm, description: e.target.value })}
              />
            </div>
          </div>
          <div className="flex justify-end gap-2 pt-4 mt-4 border-t border-[#E9E2F0] dark:border-[#2C2240]">
            <Button variant="ghost" size="sm" onClick={() => setPkgModalOpen(false)}>
              Batal
            </Button>
            <Button size="sm" onClick={() => savePkgMutation.mutate()} disabled={savePkgMutation.isPending}>
              {savePkgMutation.isPending ? 'Menyimpan...' : 'Simpan Paket'}
            </Button>
          </div>
        </Modal>

        <ConfirmDialog
          open={Boolean(confirmPkgDelete)}
          onClose={() => setConfirmPkgDelete(null)}
          onConfirm={() => {
            if (confirmPkgDelete) deleteOrArchivePkgMutation.mutate(confirmPkgDelete.id);
          }}
          title="Hapus / Arsipkan Paket"
          description={
            (confirmPkgDelete?.subscriber_count || 0) > 0 || (confirmPkgDelete?.invoice_count || 0) > 0
              ? `Paket "${confirmPkgDelete?.name || ''}" terhubung ke data pelanggan/invoice sehingga akan diarsipkan (soft-archive) agar histori tetap aman. Lanjutkan?`
              : `Hapus permanen paket "${confirmPkgDelete?.name || ''}"?`
          }
          confirmLabel="Ya, Lanjutkan"
          loading={deleteOrArchivePkgMutation.isPending}
        />
      </div>
    );
  }

  // --- RENDER: TAMBAH / EDIT PELANGGAN FORM ---
  if (mode === 'add-customer' || editingCustomerId !== null) {
    return (
      <div className="space-y-6 max-w-4xl">
        <div className="flex items-center justify-between">
          <div>
            <h1 className="text-xl font-bold text-[#241B32] dark:text-slate-100">
              {custForm.id ? `Edit Pelanggan: ${custForm.full_name}` : 'Tambah Pelanggan Baru'}
            </h1>
            <p className="text-xs text-[#766B83] dark:text-slate-400 mt-0.5">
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
          <div className="rounded-xl border border-rose-300 dark:border-rose-900 bg-rose-50 dark:bg-rose-950/30 px-4 py-2.5 text-xs text-[#DC2626] dark:text-rose-300">
            {formError}
          </div>
        )}

        <Panel className="p-6 space-y-5">
          <div className="grid grid-cols-1 md:grid-cols-2 gap-4 text-xs">
            <div>
              <label className="block mb-1 font-semibold">Nomor / ID Pelanggan (Unik)</label>
              <Input
                value={custForm.customer_code}
                onChange={(e) => setCustForm({ ...custForm, customer_code: e.target.value })}
                placeholder="Kosongkan untuk generate otomatis (KHL-...)"
              />
            </div>
            <div>
              <label className="block mb-1 font-semibold">Nama Lengkap Pelanggan *</label>
              <Input
                value={custForm.full_name}
                onChange={(e) => setCustForm({ ...custForm, full_name: e.target.value })}
                placeholder="Nama lengkap pelanggan"
                required
              />
            </div>
            <div>
              <label className="block mb-1 font-semibold">Nomor WhatsApp</label>
              <Input
                value={custForm.whatsapp_number}
                onChange={(e) => setCustForm({ ...custForm, whatsapp_number: e.target.value })}
                placeholder="0812xxxxxxxx"
              />
            </div>
            <div>
              <label className="block mb-1 font-semibold">Wilayah / Area</label>
              <Input
                value={custForm.area}
                onChange={(e) => setCustForm({ ...custForm, area: e.target.value })}
                placeholder="Contoh: Kecamatan Barat / Sukabumi"
              />
            </div>
            <div>
              <label className="block mb-1 font-semibold">ODP Fiber Terhubung</label>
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
              <label className="block mb-1 font-semibold">Port ODP / ONT</label>
              <Input
                value={custForm.ont_port}
                onChange={(e) => setCustForm({ ...custForm, ont_port: e.target.value })}
                placeholder="Contoh: Port 3 / Splitter 1:8"
              />
            </div>
            <div className="md:col-span-2">
              <label className="block mb-1 font-semibold">Alamat Lengkap</label>
              <Input
                value={custForm.address}
                onChange={(e) => setCustForm({ ...custForm, address: e.target.value })}
                placeholder="Alamat pemasangan"
              />
            </div>
            <div>
              <label className="block mb-1 font-semibold">Latitude (Titik Peta Satelit)</label>
              <Input
                value={custForm.latitude}
                onChange={(e) => setCustForm({ ...custForm, latitude: e.target.value })}
                placeholder="-6.348054"
              />
            </div>
            <div>
              <label className="block mb-1 font-semibold">Longitude (Titik Peta Satelit)</label>
              <Input
                value={custForm.longitude}
                onChange={(e) => setCustForm({ ...custForm, longitude: e.target.value })}
                placeholder="106.275961"
              />
            </div>
            <div className="md:col-span-2 flex flex-wrap items-center justify-between gap-2 rounded-xl border border-[#E9E2F0] dark:border-[#2C2240] bg-[#FAF8FD] dark:bg-[#1E1730] px-3.5 py-2.5">
              <div className="text-[11px] text-[#766B83] dark:text-slate-400">
                Cari alamat di peta atau geser pin marker untuk mengisi Latitude &amp; Longitude otomatis.
              </div>
              <Button type="button" variant="secondary" size="sm" onClick={() => setMapPickerOpen(true)}>
                <MapPin className="h-3.5 w-3.5 text-[#9333EA]" />
                Cari Lokasi di Maps
              </Button>
            </div>
            <div>
              <label className="block mb-1 font-semibold">Koordinat (Opsional Lat, Lng)</label>
              <Input
                value={custForm.coordinates}
                onChange={(e) => setCustForm({ ...custForm, coordinates: e.target.value })}
                placeholder="-6.348054, 106.275961"
              />
            </div>
            <div>
              <label className="block mb-1 font-semibold">Catatan Teknisi</label>
              <Input
                value={custForm.technician_notes}
                onChange={(e) => setCustForm({ ...custForm, technician_notes: e.target.value })}
                placeholder="Redaman optik, port ODP, dll"
              />
            </div>
            <div>
              <label className="block mb-1 font-semibold">Tanggal Pemasangan</label>
              <Input
                type="date"
                value={custForm.installation_date}
                onChange={(e) => setCustForm({ ...custForm, installation_date: e.target.value })}
              />
            </div>
            <div>
              <label className="block mb-1 font-semibold">Tanggal Jatuh Tempo (1–28)</label>
              <Input
                type="number"
                min={1}
                max={28}
                value={custForm.due_day}
                onChange={(e) => setCustForm({ ...custForm, due_day: Number(e.target.value) })}
              />
            </div>
          </div>

          <div className="border-t border-[#E9E2F0] dark:border-[#2C2240] pt-4">
            <h3 className="text-sm font-semibold mb-3">Layanan Jaringan, Paket &amp; MikroTik / RADIUS</h3>
            <div className="grid grid-cols-1 md:grid-cols-2 gap-4 text-xs">
              <div>
                <label className="block mb-1 font-semibold">Paket Internet</label>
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
                <label className="block mb-1 font-semibold">Harga Khusus / Override (Opsional IDR)</label>
                <Input
                  type="number"
                  value={custForm.price_override}
                  onChange={(e) => setCustForm({ ...custForm, price_override: e.target.value })}
                  placeholder="Kosongkan untuk pakai harga paket"
                />
              </div>
              <div>
                <label className="block mb-1 font-semibold">Router MikroTik</label>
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
                <label className="block mb-1 font-semibold">Jenis Layanan</label>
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
                <MikrotikUsernameAutocomplete
                  key={`uname-${custForm.id || 'new'}`}
                  value={custForm.pppoe_username}
                  onChange={(nextUsername) =>
                    setCustForm((prev) => ({ ...prev, pppoe_username: nextUsername }))
                  }
                  routerId={custForm.router_id}
                  routers={routers}
                  serviceType={custForm.service_type}
                />
              </div>
              <div>
                <label className="block mb-1 font-semibold">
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
                <label className="block mb-1 font-semibold">
                  IP Address {custForm.service_type === 'static_ip' ? '(Wajib Valid untuk Isolir IP Static)' : '(Opsional)'}
                </label>
                <Input
                  value={custForm.ip_address}
                  onChange={(e) => setCustForm({ ...custForm, ip_address: e.target.value })}
                  placeholder="10.20.30.40"
                />
                {custForm.service_type === 'static_ip' && (
                  <p className="mt-1 text-[11px] text-[#766B83] dark:text-slate-400">
                    Gunakan alamat IP host tunggal (IPv4/IPv6), mis. <span className="font-mono">10.20.30.40</span>. Isolir otomatis memakai Firewall Address List MikroTik.
                  </p>
                )}
              </div>
              <div>
                <label className="block mb-1 font-semibold">MAC Address</label>
                <Input
                  value={custForm.mac_address}
                  onChange={(e) => setCustForm({ ...custForm, mac_address: e.target.value })}
                  placeholder="AA:BB:CC:DD:EE:FF"
                />
              </div>
              <div>
                <label className="block mb-1 font-semibold">ID MikroTik</label>
                <Input
                  value={custForm.mikrotik_id}
                  onChange={(e) => setCustForm({ ...custForm, mikrotik_id: e.target.value })}
                  placeholder="*1A"
                />
              </div>
              <div>
                <label className="block mb-1 font-semibold">ID RADIUS</label>
                <Input
                  value={custForm.radius_id}
                  onChange={(e) => setCustForm({ ...custForm, radius_id: e.target.value })}
                  placeholder="Opsional"
                />
              </div>
              <div>
                <label className="block mb-1 font-semibold">Diskon Tetap Pelanggan (IDR)</label>
                <Input
                  type="number"
                  value={custForm.custom_discount}
                  onChange={(e) => setCustForm({ ...custForm, custom_discount: Number(e.target.value) })}
                />
              </div>
              <div>
                <label className="block mb-1 font-semibold">Status Layanan</label>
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
              <div>
                <label className="block mb-1 font-semibold">Kategori Pelanggan</label>
                <Select
                  value={custForm.customer_category}
                  onChange={(e) => {
                    const nextCat = e.target.value === 'reseller' ? 'reseller' : 'utama';
                    setCustForm({
                      ...custForm,
                      customer_category: nextCat,
                      reseller_share_amount:
                        nextCat === 'reseller' && (!custForm.reseller_share_amount || custForm.reseller_share_amount <= 0)
                          ? 50000
                          : custForm.reseller_share_amount,
                    });
                  }}
                >
                  <option value="utama">Utama (Penuh ke Perusahaan)</option>
                  <option value="reseller">Reseller (Bagi Hasil)</option>
                </Select>
              </div>
              {custForm.customer_category === 'reseller' && (
                <div>
                  <label className="block mb-1 font-semibold">Bagian Reseller / Pelanggan (IDR)</label>
                  <Input
                    type="number"
                    min={0}
                    value={custForm.reseller_share_amount}
                    onChange={(e) =>
                      setCustForm({
                        ...custForm,
                        reseller_share_amount: Math.max(0, Number(e.target.value || 0)),
                      })
                    }
                    placeholder="50000"
                  />
                  {(() => {
                    const selectedPkg = packages.find((p) => String(p.id) === String(custForm.package_id));
                    const gross =
                      custForm.price_override !== ''
                        ? Number(custForm.price_override || 0)
                        : Number(selectedPkg?.price || 0);
                    const net = Math.max(0, gross - Math.max(0, Number(custForm.reseller_share_amount || 0)));
                    if (gross <= 0) return null;
                    return (
                      <p className="mt-1 text-[11px] text-[#766B83] dark:text-slate-400">
                        Tagihan {formatRupiah(gross)} · Reseller {formatRupiah(custForm.reseller_share_amount)} ·{' '}
                        <span className="font-semibold text-[#16A34A] dark:text-emerald-400">
                          Masuk Kas Utama {formatRupiah(net)}
                        </span>
                      </p>
                    );
                  })()}
                </div>
              )}
            </div>

            <div className="mt-4 flex flex-wrap gap-6 text-xs">
              <label className="inline-flex items-center gap-2 cursor-pointer">
                <input
                  type="checkbox"
                  className="accent-[#9333EA]"
                  checked={custForm.isolir_exempt}
                  onChange={(e) => setCustForm({ ...custForm, isolir_exempt: e.target.checked })}
                />
                <span>Kecualikan dari Auto-Isolir (VIP / Prioritas)</span>
              </label>
              <label className="inline-flex items-center gap-2 cursor-pointer">
                <input
                  type="checkbox"
                  className="accent-[#9333EA]"
                  checked={custForm.is_free_customer}
                  onChange={(e) => setCustForm({ ...custForm, is_free_customer: e.target.checked })}
                />
                <span>Pelanggan Gratis / Khusus (Tidak ditagih otomatis)</span>
              </label>
              <label className="inline-flex items-center gap-2 cursor-pointer">
                <input
                  type="checkbox"
                  className="accent-[#9333EA]"
                  checked={custForm.whatsapp_opt_in}
                  onChange={(e) => setCustForm({ ...custForm, whatsapp_opt_in: e.target.checked })}
                />
                <span>Izinkan notifikasi WhatsApp otomatis (tagihan, kwitansi &amp; pengingat)</span>
              </label>
            </div>
          </div>

          <div className="flex justify-end gap-2 pt-3 border-t border-[#E9E2F0] dark:border-[#2C2240]">
            <Button
              size="sm"
              onClick={() => saveCustomerMutation.mutate()}
              disabled={saveCustomerMutation.isPending}
            >
              {saveCustomerMutation.isPending ? 'Menyimpan...' : custForm.id ? 'Simpan Perubahan' : 'Simpan Pelanggan'}
            </Button>
          </div>
        </Panel>

        <MapCoordinatePickerModal
          open={mapPickerOpen}
          onClose={() => setMapPickerOpen(false)}
          title="Cari Lokasi Pemasangan Pelanggan di Maps"
          initialLat={custForm.latitude}
          initialLng={custForm.longitude}
          initialQuery={custForm.address || custForm.area}
          onConfirm={({ lat, lng }) =>
            setCustForm((prev) => ({
              ...prev,
              latitude: lat,
              longitude: lng,
              coordinates: `${lat}, ${lng}`,
            }))
          }
        />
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
              <h1 className="text-xl font-bold text-[#241B32] dark:text-slate-100">{cust?.full_name || 'Memuat...'}</h1>
              <div className="text-xs text-[#766B83] dark:text-slate-400 font-mono">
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
                      customer_category: cust.customer_category === 'reseller' ? 'reseller' : 'utama',
                      reseller_share_amount:
                        cust.customer_category === 'reseller'
                          ? Number(cust.reseller_share_amount ?? 50000)
                          : 50000,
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
                      whatsapp_opt_in: cust.whatsapp_opt_in !== 0 && cust.whatsapp_opt_in !== false,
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

        {loadingDetail || !cust ? (
          <Panel className="p-8 text-center text-sm text-[#766B83] dark:text-slate-400">Memuat detail pelanggan...</Panel>
        ) : (
          <>
            <div className="grid grid-cols-1 lg:grid-cols-3 gap-4">
              <Panel className="p-5 space-y-2 text-xs">
                <h3 className="text-sm font-semibold mb-2 text-[#241B32] dark:text-slate-100">Profil &amp; Kontak</h3>
                <div><span className="text-[#766B83] dark:text-slate-400">Status Layanan:</span> <BillingStatusBadge status={cust.status} /></div>
                <div><span className="text-[#766B83] dark:text-slate-400">Status Pembayaran:</span> <BillingStatusBadge status={cust.payment_status} /></div>
                <div><span className="text-[#766B83] dark:text-slate-400">Status Koneksi:</span> <BillingStatusBadge status={cust.connection_status} /></div>
                <div><span className="text-[#766B83] dark:text-slate-400">WhatsApp:</span> <span className="font-mono">{cust.whatsapp_number || '-'}</span></div>
                <div className="flex flex-wrap items-center gap-2">
                  <span className="text-[#766B83] dark:text-slate-400">Notifikasi WhatsApp:</span>
                  {cust.whatsapp_opt_in === 0 || cust.whatsapp_opt_in === false ? (
                    <span className="inline-flex items-center gap-1 rounded-md bg-rose-50 dark:bg-rose-950/40 text-[#DC2626] dark:text-rose-300 px-2 py-0.5 font-semibold">
                      Opt-Out (Nonaktif)
                    </span>
                  ) : (
                    <span className="inline-flex items-center gap-1 rounded-md bg-emerald-50 dark:bg-emerald-950/40 text-[#16A34A] dark:text-emerald-300 px-2 py-0.5 font-semibold">
                      Opt-In Aktif
                    </span>
                  )}
                  {canWriteCustomers && (
                    <button
                      type="button"
                      disabled={toggleWhatsappOptInMutation.isPending}
                      onClick={() =>
                        toggleWhatsappOptInMutation.mutate({
                          id: cust.id,
                          whatsapp_opt_in: cust.whatsapp_opt_in === 0 || cust.whatsapp_opt_in === false,
                        })
                      }
                      className="text-[#9333EA] dark:text-[#C084FC] hover:underline font-semibold cursor-pointer disabled:opacity-50"
                    >
                      {cust.whatsapp_opt_in === 0 || cust.whatsapp_opt_in === false ? 'Aktifkan Opt-In' : 'Set Opt-Out'}
                    </button>
                  )}
                </div>
                <div><span className="text-[#766B83] dark:text-slate-400">Alamat:</span> {cust.address || '-'}</div>
                <div><span className="text-[#766B83] dark:text-slate-400">ODP / Port:</span> <span className="font-mono">{cust.odp_code ? `${cust.odp_code} (${cust.ont_port || '-'})` : '-'}</span></div>
                <div><span className="text-[#766B83] dark:text-slate-400">Koordinat:</span> <span className="font-mono">{cust.latitude && cust.longitude ? `${cust.latitude}, ${cust.longitude}` : cust.coordinates || '-'}</span></div>
                <div><span className="text-[#766B83] dark:text-slate-400">Catatan Teknisi:</span> {cust.technician_notes || '-'}</div>
              </Panel>

              <Panel className="p-5 space-y-2 text-xs">
                <h3 className="text-sm font-semibold mb-2 text-[#241B32] dark:text-slate-100">Layanan MikroTik &amp; RADIUS</h3>
                <div><span className="text-[#766B83] dark:text-slate-400">Paket:</span> <span className="font-semibold">{cust.package_name || '-'}</span></div>
                <div><span className="text-[#766B83] dark:text-slate-400">Harga Tagihan:</span> <span className="font-mono font-semibold">{formatRupiah(cust.price_override ?? cust.package_price ?? 0)}</span></div>
                <div>
                  <span className="text-[#766B83] dark:text-slate-400">Tipe Koneksi &amp; Metode Isolir:</span>{' '}
                  <span className="font-mono font-semibold">
                    {cust.service_type === 'static_ip'
                      ? 'IP Static (Firewall Address List)'
                      : cust.service_type === 'hotspot'
                        ? 'Hotspot'
                        : 'PPPoE (PPP Profile)'}
                  </span>
                </div>
                <div><span className="text-[#766B83] dark:text-slate-400">Username PPPoE:</span> <span className="font-mono">{cust.pppoe_username || '-'}</span></div>
                <div className="flex items-center gap-2">
                  <span className="text-[#766B83] dark:text-slate-400">Password PPPoE:</span>
                  <span className="font-mono">{revealedPassword !== null ? revealedPassword : cust.has_pppoe_password ? '••••••••' : '-'}</span>
                  {canRevealPassword && cust.has_pppoe_password === 1 && (
                    <button
                      onClick={() => void handleRevealPassword(cust.id)}
                      className="inline-flex items-center gap-1 text-[#9333EA] dark:text-[#C084FC] hover:underline cursor-pointer"
                    >
                      {revealedPassword !== null ? <EyeOff className="h-3.5 w-3.5" /> : <Eye className="h-3.5 w-3.5" />}
                      {revealedPassword !== null ? 'Sembunyikan' : 'Lihat Password'}
                    </button>
                  )}
                </div>
                <div className="flex flex-wrap items-center gap-2">
                  <span className="text-[#766B83] dark:text-slate-400">IP / MAC:</span>{' '}
                  <span className="font-mono">{cust.ip_address || '-'} / {cust.mac_address || '-'}</span>
                  {cust.ip_address && (
                    <button
                      type="button"
                      onClick={() =>
                        setRemoteTarget({
                          open: true,
                          ip: cust.ip_address || '',
                          label: cust.full_name || cust.customer_code,
                        })
                      }
                      className="inline-flex items-center gap-1 px-2 py-0.5 rounded-lg bg-[#F3E8FF] dark:bg-[#9333EA]/20 text-[#7E22CE] dark:text-[#D8B4FE] hover:bg-[#E9D5FF] dark:hover:bg-[#9333EA]/30 text-[11px] font-medium cursor-pointer"
                    >
                      <Globe className="h-3 w-3" />
                      Remote Modem
                    </button>
                  )}
                </div>
                <div><span className="text-[#766B83] dark:text-slate-400">Router / ID:</span> <span className="font-mono">{cust.router_name || 'Default'} ({cust.mikrotik_id || '-'})</span></div>
              </Panel>

              <Panel className="p-5 space-y-2 text-xs">
                <h3 className="text-sm font-semibold mb-2 text-[#241B32] dark:text-slate-100">Kepatuhan Billing &amp; Portal</h3>
                <div><span className="text-[#766B83] dark:text-slate-400">Jatuh Tempo Bulanan:</span> Tanggal {cust.due_day}</div>
                <div><span className="text-[#766B83] dark:text-slate-400">Diskon Khusus:</span> <span className="font-mono">{formatRupiah(cust.custom_discount)}</span></div>
                <div>
                  <span className="text-[#766B83] dark:text-slate-400">Kategori:</span>{' '}
                  {cust.customer_category === 'reseller' ? (
                    <span className="inline-flex items-center gap-1 rounded-md bg-amber-50 dark:bg-amber-950/40 text-amber-700 dark:text-amber-300 px-2 py-0.5 font-semibold">
                      Reseller (Pot. {formatRupiah(cust.reseller_share_amount || 0)})
                    </span>
                  ) : (
                    <span className="font-semibold text-[#241B32] dark:text-slate-100">Utama</span>
                  )}
                </div>
                <div><span className="text-[#766B83] dark:text-slate-400">Pengecualian Isolir:</span> {cust.isolir_exempt ? 'Ya (Dikecualikan)' : 'Tidak'}</div>
                <div><span className="text-[#766B83] dark:text-slate-400">Pelanggan Gratis:</span> {cust.is_free_customer ? 'Ya' : 'Tidak'}</div>
                {canWriteCustomers && (
                  <div className="pt-2 mt-2 border-t border-[#F1ECF7] dark:border-[#2C2240] space-y-1.5">
                    <label className="block font-semibold text-[#241B32] dark:text-slate-300">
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
              <Panel className="p-5 space-y-3">
                <h3 className="text-sm font-semibold">Riwayat Invoice</h3>
                <div className="overflow-x-auto">
                  <table className="w-full text-xs">
                    <thead>
                      <tr className="border-b border-[#E9E2F0] dark:border-[#2C2240] text-[#766B83] dark:text-slate-400">
                        <th className="py-2 text-left">No. Invoice</th>
                        <th className="py-2 text-left">Periode</th>
                        <th className="py-2 text-right">Total</th>
                        <th className="py-2 text-right">Sisa</th>
                        <th className="py-2 text-right">Status</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-[#F1ECF7] dark:divide-[#2C2240]/70">
                      {detailData.invoices.map((inv) => (
                        <tr key={inv.id}>
                          <td className="py-2 font-mono">
                            <button onClick={() => openInvoiceDetail(inv.id)} className="text-[#9333EA] dark:text-[#C084FC] hover:underline cursor-pointer">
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
                        <tr><td colSpan={5} className="py-4 text-center text-[#766B83] dark:text-slate-400">Belum ada invoice.</td></tr>
                      )}
                    </tbody>
                  </table>
                </div>
              </Panel>

              <Panel className="p-5 space-y-3">
                <h3 className="text-sm font-semibold">Riwayat Pembayaran</h3>
                <div className="overflow-x-auto">
                  <table className="w-full text-xs">
                    <thead>
                      <tr className="border-b border-[#E9E2F0] dark:border-[#2C2240] text-[#766B83] dark:text-slate-400">
                        <th className="py-2 text-left">No. Pembayaran</th>
                        <th className="py-2 text-left">Tanggal</th>
                        <th className="py-2 text-left">Metode</th>
                        <th className="py-2 text-right">Total</th>
                        <th className="py-2 text-right">Status</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-[#F1ECF7] dark:divide-[#2C2240]/70">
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
                        <tr><td colSpan={5} className="py-4 text-center text-[#766B83] dark:text-slate-400">Belum ada pembayaran.</td></tr>
                      )}
                    </tbody>
                  </table>
                </div>
              </Panel>

              <Panel className="p-5 space-y-3">
                <h3 className="text-sm font-semibold">Riwayat Isolir &amp; Pembukaan Isolir</h3>
                <div className="space-y-2 text-xs">
                  {detailData.isolationLogs.map((il) => (
                    <div key={il.id} className="border-b border-[#F1ECF7] dark:border-[#2C2240] pb-2">
                      <div className="flex items-center justify-between font-semibold">
                        <span>
                          {il.action === 'isolate' ? 'Isolir' : 'Buka Isolir'} ({il.trigger_type}) ·{' '}
                          <span className="font-mono font-normal text-[#766B83] dark:text-slate-400">
                            {il.method === 'firewall_address_list' || il.method === 'static_address_list'
                              ? 'Firewall Address List'
                              : il.method === 'pppoe_profile'
                                ? 'PPP Profile'
                                : il.method}
                          </span>
                          {(il.previous_profile || il.target_profile) && (
                            <span className="font-mono font-normal text-[#766B83] dark:text-slate-400 ml-1.5">
                              [{il.previous_profile || '-'} → {il.target_profile || '-'}]
                            </span>
                          )}
                        </span>
                        <BillingStatusBadge status={il.status} />
                      </div>
                      <div className="text-[#766B83] dark:text-slate-400 mt-0.5">{il.reason}</div>
                      <div className="text-[11px] text-[#766B83] dark:text-slate-400 font-mono">
                        {il.router_name ? `${il.router_name} · ` : ''}
                        {il.ip_address ? `IP ${il.ip_address} · ` : ''}
                        {il.details} · {il.executed_at}
                      </div>
                    </div>
                  ))}
                  {detailData.isolationLogs.length === 0 && (
                    <div className="py-4 text-center text-[#766B83] dark:text-slate-400">Belum ada riwayat isolir.</div>
                  )}
                </div>
              </Panel>

              <Panel className="p-5 space-y-3">
                <h3 className="text-sm font-semibold">Riwayat Perubahan Paket &amp; Sesi RADIUS</h3>
                <div className="space-y-2 text-xs">
                  {detailData.packageChanges.map((pc) => (
                    <div key={pc.id} className="border-b border-[#F1ECF7] dark:border-[#2C2240] pb-2">
                      <div className="font-semibold">
                        {pc.old_package_name} ({formatRupiah(pc.old_price)}) → {pc.new_package_name} ({formatRupiah(pc.new_price)})
                      </div>
                      <div className="text-[#766B83] dark:text-slate-400">{pc.reason} · oleh {pc.changed_by}</div>
                    </div>
                  ))}
                  {detailData.radiusSessions.map((rs) => (
                    <div key={rs.id} className="flex items-center justify-between border-b border-[#F1ECF7] dark:border-[#2C2240] pb-2">
                      <span className="font-mono">RADIUS {rs.username} ({rs.group_name}) · {rs.framed_ip || '-'}</span>
                      <BillingStatusBadge status={rs.session_status} />
                    </div>
                  ))}
                  {detailData.packageChanges.length === 0 && detailData.radiusSessions.length === 0 && (
                    <div className="py-4 text-center text-[#766B83] dark:text-slate-400">Belum ada perubahan paket atau log sesi.</div>
                  )}
                </div>
              </Panel>
            </div>
          </>
        )}

        <OntRemoteModal
          open={remoteTarget.open}
          ip={remoteTarget.ip}
          label={remoteTarget.label}
          onClose={() => setRemoteTarget((prev) => ({ ...prev, open: false }))}
        />
      </div>
    );
  }

  // --- RENDER: DAFTAR PELANGGAN ---
  const totalCustomers = custSummary?.customers.total ?? custList?.total ?? 0;
  const activeCustomers = custSummary?.customers.active ?? (custList?.items || []).filter((c) => c.status === 'active').length;
  const isolatedOrInactive = custSummary?.customers.isolated ?? (custList?.items || []).filter((c) => c.status !== 'active').length;
  const totalPages = Math.max(1, Math.ceil((custList?.total || 0) / 25));

  return (
    <div className="space-y-6">
      <div className="flex flex-col lg:flex-row lg:items-center lg:justify-between gap-4">
        <div>
          <h1 className="text-xl font-bold text-[#241B32] dark:text-slate-100">
            Daftar Pelanggan {branding.isp_name}
          </h1>
          <p className="text-xs text-[#766B83] dark:text-slate-400 mt-0.5 font-mono tabular-nums">
            Total {custList?.total || 0} pelanggan sesuai filter
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <Button variant="secondary" size="sm" onClick={() => void handleExportCustomers('xlsx-all')}>
            <Download className="h-3.5 w-3.5" />
            Excel (Semua)
          </Button>
          <Button variant="secondary" size="sm" onClick={() => void handleExportCustomers('xlsx-filtered')}>
            <Download className="h-3.5 w-3.5" />
            Excel (Filter)
          </Button>
          <Button variant="secondary" size="sm" onClick={() => void handleExportCustomers('csv')}>
            <Download className="h-3.5 w-3.5" />
            CSV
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

      {/* Customer KPI Strip */}
      <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
        <StatCard
          label="Total Pelanggan"
          value={totalCustomers}
          hint="Data administrasi utama"
          icon={<Users className="h-4 w-4" />}
          accent="purple"
        />
        <StatCard
          label="Pelanggan Aktif"
          value={activeCustomers}
          hint="Layanan normal berjalan"
          icon={<UserCheck className="h-4 w-4" />}
          accent="success"
        />
        <StatCard
          label="Terisolir / Perlu Tindak"
          value={isolatedOrInactive}
          hint="Status isolir atau belum bayar"
          icon={<ShieldAlert className="h-4 w-4" />}
          accent="pink"
        />
      </div>

      {/* Horizontal Underline Tabs */}
      <div className="border-b border-[#E9E2F0] dark:border-[#2B223D] flex items-center gap-6 overflow-x-auto">
        {[
          { id: 'list' as const, label: `Daftar Pelanggan (${custList?.total || 0})` },
          { id: 'offline' as const, label: 'Analitik Gangguan & Offline' },
        ].map((tab) => {
          const isActive = customersTab === tab.id;
          return (
            <button
              key={tab.id}
              type="button"
              onClick={() => setCustomersTab(tab.id)}
              className={`relative pb-3 text-xs sm:text-sm font-semibold whitespace-nowrap transition-colors cursor-pointer ${
                isActive
                  ? 'text-[#7E22CE] dark:text-[#E9D5FF]'
                  : 'text-[#766B83] dark:text-[#9D8FB5] hover:text-[#241B32] dark:hover:text-white'
              }`}
            >
              {tab.label}
              {isActive && (
                <span className="absolute inset-x-0 bottom-0 h-0.5 rounded-full bg-[#9333EA]" />
              )}
            </button>
          );
        })}
      </div>

      {customersTab === 'list' ? (
        <>
          {/* Filters */}
          <Panel className="p-4">
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-6 gap-3 text-xs">
          <SearchField
            value={search}
            onChange={(val) => {
              setSearch(val);
              setPage(1);
            }}
            placeholder="Cari nama, PPPoE, WA, alamat..."
          />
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
          <Select value={filterCategory} onChange={(e) => { setFilterCategory(e.target.value); setPage(1); }}>
            <option value="all">Semua Kategori</option>
            <option value="utama">Utama</option>
            <option value="reseller">Reseller</option>
          </Select>
        </div>
      </Panel>

      <Panel className="overflow-hidden">
        {/* Desktop Table */}
        <div className="hidden md:block overflow-x-auto">
          <table className="w-full text-xs">
            <thead>
              <tr className="border-b border-[#E9E2F0] dark:border-[#2C2240] bg-[#FAF8FD] dark:bg-[#1E1730] text-[#766B83] dark:text-slate-400">
                <th className="px-4 py-3 text-left font-semibold">Pelanggan</th>
                <th className="px-4 py-3 text-left font-semibold">Wilayah &amp; Kontak</th>
                <th className="px-4 py-3 text-left font-semibold">Paket, Koneksi &amp; Router</th>
                <th className="px-4 py-3 text-right font-semibold">Tunggakan</th>
                <th className="px-4 py-3 text-left font-semibold">Status</th>
                <th className="px-4 py-3 text-right font-semibold">Aksi</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#F1ECF7] dark:divide-[#2C2240]/70">
              {(custList?.items || []).map((c) => (
                <tr key={c.id} className="hover:bg-[#FAF8FD] dark:hover:bg-[#1F1833]/60 transition-colors">
                  <td className="px-4 py-3">
                    <button
                      onClick={() => openCustomerDetail(c.id)}
                      className="font-semibold text-[#241B32] dark:text-slate-100 hover:text-[#9333EA] text-left cursor-pointer"
                    >
                      {c.full_name}
                    </button>
                    <div className="text-[11px] text-[#766B83] dark:text-slate-400 font-mono flex items-center gap-1.5 flex-wrap">
                      <span>{c.customer_code} · JT Tgl {c.due_day}</span>
                      {c.customer_category === 'reseller' && (
                        <span className="font-sans px-1.5 py-0.5 rounded bg-amber-50 dark:bg-amber-950/40 text-amber-700 dark:text-amber-300 border border-amber-200 dark:border-amber-800/50 text-[10px] font-semibold">
                          Reseller
                        </span>
                      )}
                    </div>
                  </td>
                  <td className="px-4 py-3">
                    <div>{c.area}</div>
                    <div className="text-[11px] text-[#766B83] dark:text-slate-400 font-mono">
                      {c.whatsapp_number || '-'}
                    </div>
                  </td>
                  <td className="px-4 py-3">
                    <div className="flex items-center gap-1.5 flex-wrap">
                      <span className="font-medium">{c.package_name || '-'}</span>
                      <span className="px-1.5 py-0.5 rounded bg-[#FAF8FD] dark:bg-[#231A38] border border-[#E9E2F0] dark:border-[#34284E] font-mono text-[10px]">
                        {c.service_type === 'static_ip' ? 'IP Static' : c.service_type === 'hotspot' ? 'Hotspot' : 'PPPoE'}
                      </span>
                    </div>
                    <div className="text-[11px] text-[#766B83] dark:text-slate-400 font-mono flex items-center gap-1 flex-wrap">
                      <Wifi className="h-3 w-3 text-[#9333EA]" />
                      {c.service_type === 'static_ip'
                        ? `IP: ${c.ip_address || '-'}`
                        : `${c.pppoe_username || '-'}${c.ip_address ? ` (${c.ip_address})` : ''}`}
                      {' · '}
                      <span>{c.router_name || 'Router Default'}</span>
                    </div>
                  </td>
                  <td className="px-4 py-3 text-right font-mono tabular-nums font-semibold">
                    {Number(c.total_unpaid) > 0 ? (
                      <span className="text-[#DC2626] dark:text-rose-400">{formatRupiah(c.total_unpaid)}</span>
                    ) : (
                      <span className="text-[#16A34A]">Rp 0</span>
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
                          <Lock className="h-3.5 w-3.5 text-[#DC2626]" />
                        </Button>
                      )}
                      {canIsolir && c.status === 'isolated' && (
                        <Button
                          variant="ghost"
                          size="sm"
                          onClick={() => isolirActionMutation.mutate({ id: c.id, action: 'unisolate' })}
                          title="Buka Isolir"
                        >
                          <Unlock className="h-3.5 w-3.5 text-[#16A34A]" />
                        </Button>
                      )}
                      {canWriteCustomers && (
                        <Button
                          variant="ghost"
                          size="sm"
                          onClick={() => setConfirmCustDelete(c)}
                          title="Hapus Pelanggan"
                        >
                          <Trash2 className="h-3.5 w-3.5 text-[#766B83] hover:text-[#DC2626]" />
                        </Button>
                      )}
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>

        {/* Mobile Cards */}
        <div className="md:hidden divide-y divide-[#F1ECF7] dark:divide-[#2C2240]">
          {(custList?.items || []).map((c) => (
            <div key={c.id} className="p-4 space-y-2.5 text-xs">
              <div className="flex items-start justify-between gap-2">
                <div>
                  <button
                    onClick={() => openCustomerDetail(c.id)}
                    className="text-sm font-bold text-[#241B32] dark:text-slate-100 hover:text-[#9333EA] text-left cursor-pointer"
                  >
                    {c.full_name}
                  </button>
                  <div className="font-mono text-[11px] text-[#766B83] dark:text-slate-400 flex items-center gap-1.5 flex-wrap">
                    <span>{c.customer_code} · {c.area}</span>
                    {c.customer_category === 'reseller' && (
                      <span className="font-sans px-1.5 py-0.5 rounded bg-amber-50 dark:bg-amber-950/40 text-amber-700 dark:text-amber-300 border border-amber-200 dark:border-amber-800/50 text-[10px] font-semibold">
                        Reseller
                      </span>
                    )}
                  </div>
                </div>
                <BillingStatusBadge status={c.status} />
              </div>
              <div className="grid grid-cols-2 gap-2 text-[11px]">
                <div>
                  <span className="text-[#766B83] dark:text-slate-400">Paket: </span>
                  <span className="font-medium">{c.package_name || '-'}</span>
                </div>
                <div className="text-right font-mono font-semibold">
                  {Number(c.total_unpaid) > 0 ? (
                    <span className="text-[#DC2626]">{formatRupiah(c.total_unpaid)}</span>
                  ) : (
                    <span className="text-[#16A34A]">Rp 0</span>
                  )}
                </div>
              </div>
              <div className="flex items-center justify-between pt-1 gap-2">
                <span className="font-mono text-[11px] text-[#766B83] dark:text-slate-400">
                  {c.service_type === 'static_ip'
                    ? `IP Static: ${c.ip_address || '-'} · ${c.router_name || 'Router Default'}`
                    : `PPPoE: ${c.pppoe_username || '-'}${c.ip_address ? ` (${c.ip_address})` : ''} · ${c.router_name || 'Router Default'}`}
                </span>
                <div className="flex items-center gap-1">
                  <Button variant="secondary" size="sm" onClick={() => openCustomerDetail(c.id)}>
                    Detail
                  </Button>
                </div>
              </div>
            </div>
          ))}
        </div>

        {!loadingCustomers && (custList?.items || []).length === 0 && (
          <EmptyState
            title="Belum ada pelanggan"
            description="Tambahkan pelanggan baru secara manual, import dari Excel/CSV, atau kaitkan akun PPPoE di menu Sinkronisasi MikroTik."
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

        {totalPages > 1 && (
          <div className="px-4 py-3 border-t border-[#E9E2F0] dark:border-[#2C2240]">
            <Pagination
              page={page}
              totalPages={totalPages}
              totalItems={custList?.total || 0}
              onPageChange={setPage}
            />
          </div>
        )}
          </Panel>
        </>
      ) : (
        <OfflineAnalyticsPanel />
      )}

      <CustomerImportModal
        open={importOpen}
        onClose={() => setImportOpen(false)}
        packages={packages}
      />

      <ConfirmDialog
        open={Boolean(confirmCustDelete)}
        onClose={() => setConfirmCustDelete(null)}
        onConfirm={() => {
          if (confirmCustDelete) deleteCustomerMutation.mutate(confirmCustDelete.id);
        }}
        title="Hapus Data Pelanggan"
        description={`Yakin ingin menghapus pelanggan "${confirmCustDelete?.full_name || ''}" (${confirmCustDelete?.customer_code || ''})?`}
        confirmLabel="Hapus Pelanggan"
        loading={deleteCustomerMutation.isPending}
      />
    </div>
  );
}
