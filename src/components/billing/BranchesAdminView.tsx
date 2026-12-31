import React, { useMemo, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  Building2,
  CheckSquare,
  Edit3,
  ExternalLink,
  Plus,
  Power,
  Trash2,
  UserCheck,
  Users,
  Wallet,
  Clock,
} from 'lucide-react';
import { apiFetch } from '../../lib/api';
import { formatRupiah } from '../../lib/billingFormat';
import { useAppStore } from '../../store/authStore';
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
  useToast,
} from '../ui';
import { BillingStatusBadge } from './BillingStatus';
import { ResellerSettlementPanel } from './ResellerSettlementPanel';

interface BranchCashAccountSummary {
  id: number;
  name: string;
  account_type: string;
  bank_name: string;
  account_number: string;
  holder_name?: string;
  is_default?: number;
}

interface BranchRow {
  id: number;
  branch_code: string;
  name: string;
  username: string;
  phone: string;
  address: string;
  notes: string;
  fee_amount: number;
  restrict_cash_accounts?: boolean;
  allowed_cash_account_ids?: number[];
  allowed_cash_accounts?: BranchCashAccountSummary[];
  is_active: number | boolean;
  last_login_at: string | null;
  customer_count: number;
  active_customer_count: number;
  pending_payments_count: number;
  verified_payments_total: number;
  verified_branch_share_total?: number;
  verified_hq_net_total?: number;
}

interface AssignableCustomerRow {
  id: number;
  customer_code: string;
  full_name: string;
  area: string;
  address: string;
  whatsapp_number: string;
  status: string;
  payment_status: string;
  connection_status: string;
  branch_id: number | null;
  branch_name: string | null;
  branch_code: string | null;
  service_type: string | null;
  pppoe_username: string | null;
  ip_address: string | null;
  package_name: string | null;
}

export function BranchesAdminView() {
  const queryClient = useQueryClient();
  const { toast } = useToast();
  const user = useAppStore((s) => s.user);
  const canWriteCustomers =
    user?.roles.includes('super_admin') || user?.permissions.includes('customers:write');

  const [branchSearch, setBranchSearch] = useState('');
  const [activeTab, setActiveTab] = useState<'branches' | 'settlements'>('branches');

  // Create / Edit Branch Modal
  const [formOpen, setFormOpen] = useState(false);
  const [formState, setFormState] = useState({
    id: 0,
    branchCode: '',
    name: '',
    username: '',
    password: '',
    phone: '',
    address: '',
    notes: '',
    feeAmount: '0',
    restrictCashAccounts: false,
    allowedCashAccountIds: [] as number[],
    isActive: true,
  });

  // Assign Customers Checkbox Modal
  const [assignBranch, setAssignBranch] = useState<BranchRow | null>(null);
  const [selectedIds, setSelectedIds] = useState<Set<number>>(new Set());
  const [custSearch, setCustSearch] = useState('');
  const [custScopeFilter, setCustScopeFilter] = useState<'all' | 'this' | 'unassigned' | 'other'>('all');

  // Delete Confirm
  const [deleteTarget, setDeleteTarget] = useState<BranchRow | null>(null);

  const { data: branchesResp, isLoading } = useQuery({
    queryKey: ['billing-branches'],
    queryFn: () => apiFetch<{ items: BranchRow[] }>('/api/billing/branches'),
  });

  const { data: branchCashAccountsResp, isLoading: loadingCashAccounts } = useQuery({
    queryKey: ['billing-branches-cash-accounts'],
    queryFn: () => apiFetch<{ items: BranchCashAccountSummary[] }>('/api/billing/branches/cash-accounts'),
  });

  const { data: assignableResp, isLoading: loadingAssignable } = useQuery({
    queryKey: ['billing-branches-assignable-customers'],
    queryFn: () => apiFetch<{ items: AssignableCustomerRow[] }>('/api/billing/branches/assignable-customers'),
    enabled: Boolean(assignBranch),
  });

  const branches = branchesResp?.items || [];
  const activeCashAccounts = branchCashAccountsResp?.items || [];

  const filteredBranches = useMemo(() => {
    const q = branchSearch.trim().toLowerCase();
    if (!q) return branches;
    return branches.filter(
      (b) =>
        b.name.toLowerCase().includes(q) ||
        b.branch_code.toLowerCase().includes(q) ||
        b.username.toLowerCase().includes(q) ||
        b.address.toLowerCase().includes(q)
    );
  }, [branches, branchSearch]);

  const totalActiveBranches = branches.filter((b) => Boolean(b.is_active) && Number(b.is_active) !== 0).length;
  const totalAssignedCustomers = branches.reduce((acc, b) => acc + Number(b.customer_count || 0), 0);
  const totalPendingPayments = branches.reduce((acc, b) => acc + Number(b.pending_payments_count || 0), 0);

  const saveBranchMutation = useMutation({
    mutationFn: () => {
      const payload = {
        branchCode: formState.branchCode,
        name: formState.name,
        username: formState.username,
        password: formState.password || undefined,
        phone: formState.phone,
        address: formState.address,
        notes: formState.notes,
        feeAmount: Math.max(0, Math.round(Number(formState.feeAmount || 0) || 0)),
        restrictCashAccounts: formState.restrictCashAccounts,
        allowedCashAccountIds: formState.restrictCashAccounts ? formState.allowedCashAccountIds : [],
        isActive: formState.isActive,
      };
      if (formState.id > 0) {
        return apiFetch(`/api/billing/branches/${formState.id}`, {
          method: 'PUT',
          body: JSON.stringify(payload),
        });
      }
      return apiFetch('/api/billing/branches', {
        method: 'POST',
        body: JSON.stringify({ ...payload, password: formState.password }),
      });
    },
    onSuccess: () => {
      setFormOpen(false);
      toast({
        title: formState.id > 0 ? 'Cabang diperbarui' : 'Cabang baru dibuat',
        variant: 'success',
      });
      void queryClient.invalidateQueries({ queryKey: ['billing-branches'] });
      void queryClient.invalidateQueries({ queryKey: ['billing-branches-filter'] });
    },
    onError: (err) => {
      toast({
        title: 'Gagal menyimpan cabang',
        description: err instanceof Error ? err.message : 'Terjadi kesalahan',
        variant: 'error',
      });
    },
  });

  const toggleActiveMutation = useMutation({
    mutationFn: (branch: BranchRow) =>
      apiFetch(`/api/billing/branches/${branch.id}`, {
        method: 'PUT',
        body: JSON.stringify({
          name: branch.name,
          username: branch.username,
          branchCode: branch.branch_code,
          phone: branch.phone,
          address: branch.address,
          notes: branch.notes,
          isActive: !(Boolean(branch.is_active) && Number(branch.is_active) !== 0),
        }),
      }),
    onSuccess: () => {
      toast({ title: 'Status akun cabang diperbarui', variant: 'info' });
      void queryClient.invalidateQueries({ queryKey: ['billing-branches'] });
    },
    onError: (err) => {
      toast({
        title: 'Gagal mengubah status cabang',
        description: err instanceof Error ? err.message : 'Terjadi kesalahan',
        variant: 'error',
      });
    },
  });

  const deleteBranchMutation = useMutation({
    mutationFn: (id: number) => apiFetch(`/api/billing/branches/${id}`, { method: 'DELETE' }),
    onSuccess: () => {
      setDeleteTarget(null);
      toast({
        title: 'Cabang dihapus',
        description: 'Seluruh pelanggan cabang tersebut dikembalikan ke kendali Admin Utama.',
        variant: 'info',
      });
      void queryClient.invalidateQueries({ queryKey: ['billing-branches'] });
      void queryClient.invalidateQueries({ queryKey: ['billing-branches-filter'] });
      void queryClient.invalidateQueries({ queryKey: ['billing-customers'] });
    },
    onError: (err) => {
      toast({
        title: 'Gagal menghapus cabang',
        description: err instanceof Error ? err.message : 'Terjadi kesalahan',
        variant: 'error',
      });
    },
  });

  const saveAssignmentMutation = useMutation({
    mutationFn: () => {
      if (!assignBranch) {
        return Promise.reject(new Error('Cabang belum dipilih'));
      }
      return apiFetch<{ totalCustomers: number; movedFromOtherCount: number; removedCount: number }>(
        `/api/billing/branches/${assignBranch.id}/customers`,
        {
          method: 'PUT',
          body: JSON.stringify({ customerIds: Array.from(selectedIds) }),
        }
      );
    },
    onSuccess: (res) => {
      setAssignBranch(null);
      const total = res.totalCustomers ?? selectedIds.size;
      toast({
        title: 'Penugasan pelanggan disimpan',
        description: `Cabang kini mengelola ${total} pelanggan.`,
        variant: 'success',
      });
      void queryClient.invalidateQueries({ queryKey: ['billing-branches'] });
      void queryClient.invalidateQueries({ queryKey: ['billing-branches-assignable-customers'] });
      void queryClient.invalidateQueries({ queryKey: ['billing-customers'] });
    },
    onError: (err) => {
      toast({
        title: 'Gagal menyimpan penugasan pelanggan',
        description: err instanceof Error ? err.message : 'Terjadi kesalahan',
        variant: 'error',
      });
    },
  });

  const openCreateModal = () => {
    setFormState({
      id: 0,
      branchCode: '',
      name: '',
      username: '',
      password: '',
      phone: '',
      address: '',
      notes: '',
      feeAmount: '0',
      restrictCashAccounts: false,
      allowedCashAccountIds: activeCashAccounts.map((ca) => ca.id),
      isActive: true,
    });
    setFormOpen(true);
  };

  const openEditModal = (b: BranchRow) => {
    const existingAllowed = Array.isArray(b.allowed_cash_account_ids) ? b.allowed_cash_account_ids : [];
    const isRestricted = Boolean(b.restrict_cash_accounts);
    setFormState({
      id: b.id,
      branchCode: b.branch_code,
      name: b.name,
      username: b.username,
      password: '',
      phone: b.phone || '',
      address: b.address || '',
      notes: b.notes || '',
      feeAmount: String(Number(b.fee_amount || 0)),
      restrictCashAccounts: isRestricted,
      allowedCashAccountIds: isRestricted ? existingAllowed : activeCashAccounts.map((ca) => ca.id),
      isActive: Boolean(b.is_active) && Number(b.is_active) !== 0,
    });
    setFormOpen(true);
  };

  const toggleAllowedCashAccount = (accId: number) => {
    setFormState((prev) => {
      const exists = prev.allowedCashAccountIds.includes(accId);
      return {
        ...prev,
        allowedCashAccountIds: exists
          ? prev.allowedCashAccountIds.filter((id) => id !== accId)
          : [...prev.allowedCashAccountIds, accId],
      };
    });
  };

  const openAssignModal = async (b: BranchRow) => {
    setAssignBranch(b);
    setCustSearch('');
    setCustScopeFilter('all');
    try {
      const data = await queryClient.fetchQuery({
        queryKey: ['billing-branches-assignable-customers'],
        queryFn: () => apiFetch<{ items: AssignableCustomerRow[] }>('/api/billing/branches/assignable-customers'),
      });
      const current = new Set<number>(
        (data.items || []).filter((c) => Number(c.branch_id) === b.id).map((c) => c.id)
      );
      setSelectedIds(current);
    } catch {
      setSelectedIds(new Set());
    }
  };

  const filteredAssignable = useMemo(() => {
    const items = assignableResp?.items || [];
    const q = custSearch.trim().toLowerCase();
    return items.filter((c) => {
      if (custScopeFilter === 'this' && Number(c.branch_id) !== assignBranch?.id) return false;
      if (custScopeFilter === 'unassigned' && c.branch_id !== null) return false;
      if (custScopeFilter === 'other' && (c.branch_id === null || Number(c.branch_id) === assignBranch?.id)) {
        return false;
      }
      if (!q) return true;
      return (
        c.full_name.toLowerCase().includes(q) ||
        c.customer_code.toLowerCase().includes(q) ||
        (c.area || '').toLowerCase().includes(q) ||
        (c.pppoe_username || '').toLowerCase().includes(q) ||
        (c.ip_address || '').toLowerCase().includes(q) ||
        (c.branch_name || '').toLowerCase().includes(q)
      );
    });
  }, [assignableResp, custSearch, custScopeFilter, assignBranch]);

  const toggleCustomerId = (id: number) => {
    setSelectedIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  const selectAllVisible = () => {
    setSelectedIds((prev) => {
      const next = new Set(prev);
      filteredAssignable.forEach((c) => next.add(c.id));
      return next;
    });
  };

  const clearAllVisible = () => {
    setSelectedIds((prev) => {
      const next = new Set(prev);
      filteredAssignable.forEach((c) => next.delete(c.id));
      return next;
    });
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4">
        <div>
          <h1 className="text-xl font-bold text-[#241B32] dark:text-slate-100">
            Manajemen Cabang &amp; Portal Cabang
          </h1>
          <p className="text-xs text-[#766B83] dark:text-slate-400 mt-0.5">
            Buat akun login cabang, tugaskan pelanggan per cabang (1 pelanggan hanya 1 cabang), dan pantau setoran cabang.
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <a
            href="/cabang"
            target="_blank"
            rel="noreferrer"
            className="inline-flex items-center gap-2 px-3 py-1.5 rounded-xl text-xs font-medium bg-[#F7F5FA] dark:bg-[#241B38] text-[#241B32] dark:text-[#F4EFFA] hover:bg-[#EFEAF6] dark:hover:bg-[#31254A] border border-[#E9E2F0] dark:border-[#34294B] transition-colors"
          >
            <ExternalLink className="h-3.5 w-3.5 text-[#9333EA]" />
            Buka Portal Cabang (/cabang)
          </a>
          {canWriteCustomers && (
            <Button size="sm" onClick={openCreateModal}>
              <Plus className="h-3.5 w-3.5" />
              Tambah Cabang
            </Button>
          )}
        </div>
      </div>

      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
        <StatCard
          label="Total Cabang"
          value={branches.length}
          hint="Terdaftar di sistem"
          icon={<Building2 className="h-4 w-4" />}
          accent="purple"
        />
        <StatCard
          label="Cabang Aktif"
          value={totalActiveBranches}
          hint="Dapat login ke /cabang"
          icon={<UserCheck className="h-4 w-4" />}
          accent="success"
        />
        <StatCard
          label="Pelanggan Dikelola Cabang"
          value={totalAssignedCustomers}
          hint="Sisanya di kendali Admin Utama"
          icon={<Users className="h-4 w-4" />}
          accent="info"
        />
        <StatCard
          label="Setoran Menunggu Verifikasi"
          value={totalPendingPayments}
          hint="Cek di menu Pembayaran"
          icon={<Clock className="h-4 w-4" />}
          accent={totalPendingPayments > 0 ? 'warning' : 'pink'}
        />
      </div>

      {/* Horizontal Underline Tabs */}
      <div className="border-b border-[#E9E2F0] dark:border-[#2B223D] flex items-center gap-6 overflow-x-auto">
        {[
          { id: 'branches' as const, label: `Daftar Cabang (${branches.length})` },
          { id: 'settlements' as const, label: 'Rekap Setoran Reseller' },
        ].map((tab) => {
          const isActive = activeTab === tab.id;
          return (
            <button
              key={tab.id}
              type="button"
              onClick={() => setActiveTab(tab.id)}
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

      {activeTab === 'branches' ? (
        <>
          <Panel className="p-4">
            <SearchField
              value={branchSearch}
              onChange={setBranchSearch}
              placeholder="Cari nama cabang, kode cabang, username, atau alamat..."
            />
          </Panel>

      <Panel className="overflow-hidden">
        <div className="overflow-x-auto">
          <table className="w-full text-xs">
            <thead>
              <tr className="border-b border-[#E9E2F0] dark:border-[#2C2240] bg-[#FAF8FD] dark:bg-[#1E1730] text-[#766B83] dark:text-slate-400">
                <th className="px-4 py-3 text-left font-semibold">Cabang</th>
                <th className="px-4 py-3 text-left font-semibold">Akun Login</th>
                <th className="px-4 py-3 text-left font-semibold">Kontak &amp; Alamat</th>
                <th className="px-4 py-3 text-right font-semibold">Pelanggan</th>
                <th className="px-4 py-3 text-right font-semibold">Pembayaran</th>
                <th className="px-4 py-3 text-left font-semibold">Status</th>
                <th className="px-4 py-3 text-right font-semibold">Aksi</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#F1ECF7] dark:divide-[#2C2240]/70">
              {filteredBranches.map((b) => {
                const active = Boolean(b.is_active) && Number(b.is_active) !== 0;
                return (
                  <tr key={b.id} className="hover:bg-[#FAF8FD] dark:hover:bg-[#1F1833]/60 transition-colors">
                    <td className="px-4 py-3 max-w-[260px]">
                      <div className="font-semibold text-[#241B32] dark:text-slate-100">{b.name}</div>
                      <div className="font-mono text-[11px] text-[#766B83] dark:text-slate-400">
                        {b.branch_code}
                        {Number(b.fee_amount || 0) > 0 ? ` · Fee: ${formatRupiah(Number(b.fee_amount))}` : ''}
                      </div>
                      <div className="text-[11px] text-[#766B83] dark:text-slate-400 truncate mt-0.5">
                        {b.restrict_cash_accounts
                          ? `Rekening: ${
                              b.allowed_cash_accounts && b.allowed_cash_accounts.length > 0
                                ? b.allowed_cash_accounts.map((a) => a.name).join(', ')
                                : 'Belum dipilih'
                            }`
                          : 'Rekening: Semua rekening aktif'}
                      </div>
                    </td>
                    <td className="px-4 py-3">
                      <div className="font-mono font-semibold text-[#7E22CE] dark:text-[#D8B4FE]">{b.username}</div>
                      <div className="text-[11px] text-[#766B83] dark:text-slate-400">
                        {b.last_login_at ? `Login: ${new Date(b.last_login_at).toLocaleString('id-ID')}` : 'Belum pernah login'}
                      </div>
                    </td>
                    <td className="px-4 py-3 max-w-[220px]">
                      <div className="truncate">{b.phone || '-'}</div>
                      <div className="text-[11px] text-[#766B83] dark:text-slate-400 truncate">{b.address || '-'}</div>
                    </td>
                    <td className="px-4 py-3 text-right font-mono tabular-nums">
                      <div className="font-semibold">{Number(b.customer_count || 0)} pelanggan</div>
                      <div className="text-[11px] text-[#16A34A] dark:text-emerald-400">
                        {Number(b.active_customer_count || 0)} aktif
                      </div>
                    </td>
                    <td className="px-4 py-3 text-right font-mono tabular-nums">
                      <div className="font-semibold text-[#16A34A] dark:text-emerald-400">
                        {formatRupiah(Number(b.verified_hq_net_total ?? b.verified_payments_total ?? 0))}
                      </div>
                      {Number(b.verified_branch_share_total || 0) > 0 && (
                        <div className="text-[11px] text-[#7E22CE] dark:text-[#D8B4FE]">
                          Fee Cabang: {formatRupiah(Number(b.verified_branch_share_total || 0))}
                        </div>
                      )}
                      <div className="text-[11px] text-[#D97706] dark:text-amber-400">
                        {Number(b.pending_payments_count || 0)} menunggu verifikasi
                      </div>
                    </td>
                    <td className="px-4 py-3">
                      <BillingStatusBadge status={active ? 'active' : 'inactive'} />
                    </td>
                    <td className="px-4 py-3 text-right">
                      <div className="inline-flex items-center gap-1">
                        {canWriteCustomers && (
                          <>
                            <Button
                              variant="secondary"
                              size="sm"
                              onClick={() => void openAssignModal(b)}
                              title="Pilih Pelanggan Cabang"
                            >
                              <CheckSquare className="h-3.5 w-3.5 text-[#9333EA]" />
                              Pelanggan
                            </Button>
                            <Button
                              variant="ghost"
                              size="sm"
                              onClick={() => openEditModal(b)}
                              title="Edit Cabang"
                            >
                              <Edit3 className="h-3.5 w-3.5" />
                            </Button>
                            <Button
                              variant="ghost"
                              size="sm"
                              onClick={() => toggleActiveMutation.mutate(b)}
                              title={active ? 'Nonaktifkan Cabang' : 'Aktifkan Cabang'}
                            >
                              <Power className={`h-3.5 w-3.5 ${active ? 'text-[#D97706]' : 'text-[#16A34A]'}`} />
                            </Button>
                            <Button
                              variant="ghost"
                              size="sm"
                              onClick={() => setDeleteTarget(b)}
                              title="Hapus Cabang"
                            >
                              <Trash2 className="h-3.5 w-3.5 text-[#DC2626]" />
                            </Button>
                          </>
                        )}
                      </div>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
        {!isLoading && filteredBranches.length === 0 && (
          <EmptyState
            title="Belum ada akun cabang"
            description="Tambahkan cabang baru untuk memberikan akses login terpisah di /cabang kepada pengelola wilayah."
          />
        )}
          </Panel>
        </>
      ) : (
        <ResellerSettlementPanel />
      )}

      {/* Create / Edit Branch Modal */}
      <Modal
        open={formOpen}
        onClose={() => setFormOpen(false)}
        title={formState.id > 0 ? 'Edit Akun Cabang' : 'Tambah Cabang Baru'}
        subtitle="Tentukan username dan password login untuk Portal Cabang (/cabang)."
        size="md"
      >
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs">
          <div>
            <label className="block mb-1 font-semibold">Nama Cabang *</label>
            <Input
              value={formState.name}
              onChange={(e) => setFormState((p) => ({ ...p, name: e.target.value }))}
              placeholder="Cabang Timur / Mitra A"
            />
          </div>
          <div>
            <label className="block mb-1 font-semibold">Kode Cabang</label>
            <Input
              value={formState.branchCode}
              onChange={(e) => setFormState((p) => ({ ...p, branchCode: e.target.value.toUpperCase() }))}
              placeholder="Otomatis jika kosong (CBG-...)"
            />
          </div>
          <div>
            <label className="block mb-1 font-semibold">Username Login *</label>
            <Input
              value={formState.username}
              onChange={(e) => setFormState((p) => ({ ...p, username: e.target.value }))}
              placeholder="cabang_timur"
            />
          </div>
          <div>
            <label className="block mb-1 font-semibold">
              {formState.id > 0 ? 'Password Baru (Opsional)' : 'Password Login *'}
            </label>
            <Input
              type="password"
              value={formState.password}
              onChange={(e) => setFormState((p) => ({ ...p, password: e.target.value }))}
              placeholder={formState.id > 0 ? 'Kosongkan jika tidak diganti' : 'Minimal 6 karakter'}
            />
          </div>
          <div>
            <label className="block mb-1 font-semibold">No. Telepon / WhatsApp</label>
            <Input
              value={formState.phone}
              onChange={(e) => setFormState((p) => ({ ...p, phone: e.target.value }))}
              placeholder="0812..."
            />
          </div>
          <div>
            <label className="block mb-1 font-semibold">Status Akun</label>
            <Select
              value={formState.isActive ? '1' : '0'}
              onChange={(e) => setFormState((p) => ({ ...p, isActive: e.target.value === '1' }))}
            >
              <option value="1">Aktif (Dapat Login)</option>
              <option value="0">Nonaktif (Akses Diblokir)</option>
            </Select>
          </div>
          <div className="sm:col-span-2">
            <label className="block mb-1 font-semibold">Fee / Pemasukan Tetap Cabang Per Pembayaran (IDR)</label>
            <Input
              type="number"
              min={0}
              value={formState.feeAmount}
              onChange={(e) => setFormState((p) => ({ ...p, feeAmount: e.target.value }))}
              placeholder="Contoh: 50000"
            />
            <p className="mt-1 text-[11px] text-[#766B83] dark:text-slate-400">
              Pola A: dari pembayaran pelanggan (misal Rp 150.000), nominal fee ini menjadi pemasukan cabang (misal Rp 50.000) dan sisanya (Rp 100.000) masuk ke Kas &amp; Laporan Utama.
            </p>
          </div>
          <div className="sm:col-span-2">
            <div className="flex flex-wrap items-center justify-between gap-2 mb-1.5">
              <label className="font-semibold flex items-center gap-1.5">
                <Wallet className="h-3.5 w-3.5 text-[#9333EA]" />
                Rekening / Kas di Menu Bayar Cabang
              </label>
              <div className="inline-flex rounded-lg border border-[#E9E2F0] dark:border-[#34294B] bg-[#FAF8FD] dark:bg-[#1E1730] p-0.5">
                <button
                  type="button"
                  onClick={() => setFormState((p) => ({ ...p, restrictCashAccounts: false }))}
                  className={`px-2.5 py-1 rounded-md text-[11px] font-medium transition-colors whitespace-nowrap ${
                    !formState.restrictCashAccounts
                      ? 'bg-white dark:bg-[#2B2142] text-[#241B32] dark:text-white shadow-xs'
                      : 'text-[#766B83] dark:text-slate-400 hover:text-[#241B32] dark:hover:text-white'
                  }`}
                >
                  Semua Rekening Aktif
                </button>
                <button
                  type="button"
                  onClick={() =>
                    setFormState((p) => ({
                      ...p,
                      restrictCashAccounts: true,
                      allowedCashAccountIds:
                        p.allowedCashAccountIds.length > 0
                          ? p.allowedCashAccountIds
                          : activeCashAccounts.map((ca) => ca.id),
                    }))
                  }
                  className={`px-2.5 py-1 rounded-md text-[11px] font-medium transition-colors whitespace-nowrap ${
                    formState.restrictCashAccounts
                      ? 'bg-white dark:bg-[#2B2142] text-[#7E22CE] dark:text-[#D8B4FE] shadow-xs'
                      : 'text-[#766B83] dark:text-slate-400 hover:text-[#241B32] dark:hover:text-white'
                  }`}
                >
                  Pilih Rekening Khusus
                </button>
              </div>
            </div>

            {!formState.restrictCashAccounts ? (
              <p className="text-[11px] text-[#766B83] dark:text-slate-400">
                Cabang ini dapat memilih seluruh rekening kas / bank / QRIS yang berstatus aktif ({activeCashAccounts.length} rekening).
              </p>
            ) : (
              <div className="border border-[#E9E2F0] dark:border-[#2C2240] rounded-xl overflow-hidden">
                <div className="px-3 py-2 bg-[#FAF8FD] dark:bg-[#1E1730] border-b border-[#E9E2F0] dark:border-[#2C2240] flex items-center justify-between gap-2 text-[11px]">
                  <span className="font-medium text-[#766B83] dark:text-slate-300">
                    Terpilih: {formState.allowedCashAccountIds.length} dari {activeCashAccounts.length} rekening aktif
                  </span>
                  <div className="flex items-center gap-3">
                    <button
                      type="button"
                      onClick={() =>
                        setFormState((p) => ({
                          ...p,
                          allowedCashAccountIds: activeCashAccounts.map((ca) => ca.id),
                        }))
                      }
                      className="font-medium text-[#7E22CE] dark:text-[#D8B4FE] hover:underline"
                    >
                      Pilih Semua
                    </button>
                    <button
                      type="button"
                      onClick={() => setFormState((p) => ({ ...p, allowedCashAccountIds: [] }))}
                      className="font-medium text-[#766B83] dark:text-slate-400 hover:underline"
                    >
                      Kosongkan
                    </button>
                  </div>
                </div>
                <div className="max-h-44 overflow-y-auto divide-y divide-[#F1ECF7] dark:divide-[#2C2240]/70">
                  {loadingCashAccounts ? (
                    <div className="p-3 text-center text-[#766B83]">Memuat daftar rekening kas...</div>
                  ) : activeCashAccounts.length === 0 ? (
                    <div className="p-3 text-center text-[#766B83]">
                      Belum ada rekening kas aktif di menu Keuangan.
                    </div>
                  ) : (
                    activeCashAccounts.map((ca) => {
                      const checked = formState.allowedCashAccountIds.includes(ca.id);
                      return (
                        <label
                          key={ca.id}
                          className={`flex items-start gap-2.5 px-3 py-2 cursor-pointer transition-colors ${
                            checked
                              ? 'bg-[#F3E8FF]/40 dark:bg-[#9333EA]/15'
                              : 'hover:bg-[#FAF8FD] dark:hover:bg-[#1E1730]'
                          }`}
                        >
                          <input
                            type="checkbox"
                            checked={checked}
                            onChange={() => toggleAllowedCashAccount(ca.id)}
                            className="mt-0.5 h-3.5 w-3.5 accent-[#9333EA] cursor-pointer"
                          />
                          <div className="min-w-0 flex-1">
                            <div className="font-semibold text-[#241B32] dark:text-slate-100 truncate">
                              {ca.name}
                              {ca.is_default ? ' · Default' : ''}
                            </div>
                            <div className="text-[11px] font-mono text-[#766B83] dark:text-slate-400 truncate">
                              {ca.account_type.toUpperCase()}
                              {ca.bank_name ? ` · ${ca.bank_name}` : ''}
                              {ca.account_number ? ` · ${ca.account_number}` : ''}
                              {ca.holder_name ? ` · a.n. ${ca.holder_name}` : ''}
                            </div>
                          </div>
                        </label>
                      );
                    })
                  )}
                </div>
                {formState.allowedCashAccountIds.length === 0 && (
                  <div className="px-3 py-2 bg-rose-50 dark:bg-rose-950/30 border-t border-rose-200 dark:border-rose-500/30 text-[11px] text-[#DC2626] dark:text-rose-300">
                    Pilih minimal 1 rekening kas agar cabang dapat menggunakan menu bayar.
                  </div>
                )}
              </div>
            )}
          </div>
          <div className="sm:col-span-2">
            <label className="block mb-1 font-semibold">Alamat / Wilayah Kerja</label>
            <Input
              value={formState.address}
              onChange={(e) => setFormState((p) => ({ ...p, address: e.target.value }))}
              placeholder="Kecamatan / Area cabang"
            />
          </div>
          <div className="sm:col-span-2">
            <label className="block mb-1 font-semibold">Catatan Internal</label>
            <Input
              value={formState.notes}
              onChange={(e) => setFormState((p) => ({ ...p, notes: e.target.value }))}
              placeholder="Keterangan penanggung jawab cabang"
            />
          </div>
        </div>
        <div className="flex justify-end gap-2 pt-4 mt-4 border-t border-[#E9E2F0] dark:border-[#2C2240]">
          <Button variant="ghost" size="sm" onClick={() => setFormOpen(false)}>
            Batal
          </Button>
          <Button
            size="sm"
            disabled={
              !formState.name.trim() ||
              !formState.username.trim() ||
              (formState.id === 0 && formState.password.length < 6) ||
              (formState.restrictCashAccounts && formState.allowedCashAccountIds.length === 0) ||
              saveBranchMutation.isPending
            }
            onClick={() => saveBranchMutation.mutate()}
          >
            {saveBranchMutation.isPending ? 'Menyimpan...' : 'Simpan Cabang'}
          </Button>
        </div>
      </Modal>

      {/* Customer Checkbox Assignment Modal */}
      <Modal
        open={Boolean(assignBranch)}
        onClose={() => setAssignBranch(null)}
        title={assignBranch ? `Pilih Pelanggan — ${assignBranch.name}` : 'Pilih Pelanggan Cabang'}
        subtitle="Centang pelanggan yang dikelola cabang ini. Satu pelanggan hanya dapat ditugaskan ke satu cabang; memilih pelanggan dari cabang lain akan memindahkannya ke cabang ini."
        size="lg"
      >
        <div className="space-y-3 text-xs">
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
            <SearchField
              value={custSearch}
              onChange={setCustSearch}
              placeholder="Cari nama, kode, area, PPPoE, atau IP..."
            />
            <Select
              value={custScopeFilter}
              onChange={(e) => setCustScopeFilter(e.target.value as typeof custScopeFilter)}
            >
              <option value="all">Semua Pelanggan ({assignableResp?.items.length || 0})</option>
              <option value="this">Sudah di Cabang Ini</option>
              <option value="unassigned">Belum Ada Cabang (Admin Utama)</option>
              <option value="other">Di Cabang Lain (Bisa Dipindah)</option>
            </Select>
          </div>

          <div className="flex flex-wrap items-center justify-between gap-2 px-1">
            <span className="font-semibold text-[#7E22CE] dark:text-[#D8B4FE]">
              Terpilih untuk cabang ini: {selectedIds.size} pelanggan
            </span>
            <div className="flex items-center gap-2">
              <Button variant="secondary" size="sm" onClick={selectAllVisible}>
                Centang Semua Tampil
              </Button>
              <Button variant="ghost" size="sm" onClick={clearAllVisible}>
                Lepas Semua Tampil
              </Button>
            </div>
          </div>

          <div className="border border-[#E9E2F0] dark:border-[#2C2240] rounded-xl max-h-[360px] overflow-y-auto divide-y divide-[#F1ECF7] dark:divide-[#2C2240]/70">
            {loadingAssignable ? (
              <div className="p-6 text-center text-[#766B83]">Memuat daftar pelanggan...</div>
            ) : filteredAssignable.length === 0 ? (
              <div className="p-6 text-center text-[#766B83]">Tidak ada pelanggan sesuai filter.</div>
            ) : (
              filteredAssignable.map((c) => {
                const checked = selectedIds.has(c.id);
                const inOtherBranch = c.branch_id !== null && Number(c.branch_id) !== assignBranch?.id;
                const svcLabel =
                  c.service_type === 'static_ip'
                    ? `IP Static: ${c.ip_address || '-'}`
                    : c.service_type === 'hotspot'
                      ? `Hotspot: ${c.pppoe_username || '-'}`
                      : `PPPoE: ${c.pppoe_username || '-'}`;
                return (
                  <label
                    key={c.id}
                    className={`flex items-start justify-between gap-3 p-3 cursor-pointer transition-colors ${
                      checked
                        ? 'bg-[#F3E8FF]/50 dark:bg-[#9333EA]/15'
                        : 'hover:bg-[#FAF8FD] dark:hover:bg-[#1E1730]'
                    }`}
                  >
                    <span className="flex items-start gap-3 min-w-0">
                      <input
                        type="checkbox"
                        checked={checked}
                        onChange={() => toggleCustomerId(c.id)}
                        className="mt-0.5 h-4 w-4 accent-[#9333EA] cursor-pointer"
                      />
                      <span className="min-w-0">
                        <span className="block font-semibold text-[#241B32] dark:text-slate-100 truncate">
                          {c.full_name}{' '}
                          <span className="font-mono font-normal text-[#766B83] dark:text-slate-400">
                            ({c.customer_code})
                          </span>
                        </span>
                        <span className="block text-[11px] text-[#766B83] dark:text-slate-400 truncate">
                          {c.area || 'Umum'} · {c.package_name || 'Tanpa Paket'} · {svcLabel}
                        </span>
                      </span>
                    </span>
                    <span className="shrink-0 text-right">
                      {Number(c.branch_id) === assignBranch?.id ? (
                        <span className="text-[11px] font-medium text-[#16A34A] dark:text-emerald-400">
                          Cabang Ini
                        </span>
                      ) : inOtherBranch ? (
                        <span className="block text-[11px]">
                          <span className="text-[#D97706] dark:text-amber-400 font-medium">
                            Cabang: {c.branch_name}
                          </span>
                          {checked && (
                            <span className="block text-[10px] text-[#9333EA] dark:text-[#D8B4FE]">
                              Akan dipindahkan
                            </span>
                          )}
                        </span>
                      ) : (
                        <span className="text-[11px] text-[#766B83] dark:text-slate-400">
                          Admin Utama
                        </span>
                      )}
                    </span>
                  </label>
                );
              })
            )}
          </div>
        </div>
        <div className="flex justify-end gap-2 pt-4 mt-4 border-t border-[#E9E2F0] dark:border-[#2C2240]">
          <Button variant="ghost" size="sm" onClick={() => setAssignBranch(null)}>
            Batal
          </Button>
          <Button
            size="sm"
            disabled={saveAssignmentMutation.isPending}
            onClick={() => saveAssignmentMutation.mutate()}
          >
            {saveAssignmentMutation.isPending ? 'Menyimpan...' : 'Simpan Penugasan Pelanggan'}
          </Button>
        </div>
      </Modal>

      <ConfirmDialog
        open={Boolean(deleteTarget)}
        onClose={() => setDeleteTarget(null)}
        onConfirm={() => {
          if (deleteTarget) deleteBranchMutation.mutate(deleteTarget.id);
        }}
        title="Hapus Akun Cabang"
        description={`Yakin ingin menghapus cabang "${deleteTarget?.name || ''}"? Pelanggan yang sebelumnya ditugaskan akan kembali ke kendali Admin Utama, dan riwayat pembayaran lama tetap tersimpan.`}
        confirmLabel="Ya, Hapus Cabang"
        loading={deleteBranchMutation.isPending}
      />
    </div>
  );
}
