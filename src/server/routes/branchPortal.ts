import { Router } from 'express';
import { db } from '../db/index.ts';
import { signBranchToken, verifyPassword } from '../crypto.ts';
import {
  requireBranchAuth,
  writeBranchAuditLog,
  type BranchAuthenticatedRequest,
} from '../middleware/auth.ts';
import { getBillingLocalParts, getBillingSettings, recordAndVerifyPayment } from '../billing/billingEngine.ts';
import { syncBranchCustomersMikrotikStatus } from '../billing/mikrotikBillingAdapter.ts';

const router = Router();

const VALID_THEME_PRESETS = new Set([
  'light',
  'soft-pro',
  'sage-breeze',
  'ocean-calm',
  'warm-sand',
  'dark',
  'nordic-night',
]);

// Simple per-IP login rate limiter (max 15 attempts per 15 min)
const loginAttemptBuckets = new Map<string, number[]>();
function checkBranchLoginRateLimit(ip: string): boolean {
  const now = Date.now();
  const cutoff = now - 15 * 60_000;
  const arr = (loginAttemptBuckets.get(ip) || []).filter((ts) => ts >= cutoff);
  if (arr.length >= 15) {
    loginAttemptBuckets.set(ip, arr);
    return false;
  }
  arr.push(now);
  loginAttemptBuckets.set(ip, arr);
  return true;
}

// --- PUBLIC BRANDING FOR /cabang ---
router.get('/cabang/branding', async (_req, res) => {
  const settings = await getBillingSettings();
  const themeRow = await db.queryOne<{ value: string }>(
    "SELECT value FROM system_settings WHERE key = 'default_theme'"
  );
  const defaultTheme =
    themeRow?.value && VALID_THEME_PRESETS.has(themeRow.value) ? themeRow.value : 'light';
  res.json({
    billing_title: settings.billing_title || 'Khalifa Billing',
    isp_name: settings.isp_name || 'Khalifa Network',
    isp_address: settings.isp_address || '',
    isp_phone: settings.isp_phone || '',
    isp_email: settings.isp_email || '',
    isp_logo_data_url: settings.isp_logo_data_url || '',
    footer_text: settings.footer_text || '',
    default_theme: defaultTheme,
  });
});

// --- BRANCH LOGIN ---
router.post('/cabang/auth/login', async (req, res) => {
  const clientIp = req.ip || req.socket.remoteAddress || 'unknown';
  if (!checkBranchLoginRateLimit(clientIp)) {
    res.status(429).json({ error: 'Terlalu banyak percobaan login. Silakan coba lagi 15 menit lagi.' });
    return;
  }

  const username = String(req.body?.username || '').trim().toLowerCase();
  const password = String(req.body?.password || '');
  if (!username || !password) {
    res.status(400).json({ error: 'Username dan password cabang wajib diisi' });
    return;
  }

  const branch = await db.queryOne<{
    id: number;
    branch_code: string;
    name: string;
    username: string;
    password_hash: string;
    phone: string;
    address: string;
    fee_amount: number;
    is_active: number | boolean;
  }>(
    `SELECT id, branch_code, name, username, password_hash, phone, address, COALESCE(fee_amount, 0) as fee_amount, is_active
     FROM branches
     WHERE LOWER(username) = LOWER($1)`,
    [username]
  );

  if (!branch || !verifyPassword(password, branch.password_hash)) {
    res.status(401).json({ error: 'Username atau password cabang salah' });
    return;
  }

  if (!branch.is_active || Number(branch.is_active) === 0) {
    res.status(403).json({ error: 'Akun cabang ini sedang dinonaktifkan oleh Admin Utama' });
    return;
  }

  await db.run('UPDATE branches SET last_login_at = CURRENT_TIMESTAMP WHERE id = $1', [branch.id]);

  const token = signBranchToken({
    branchId: branch.id,
    branchCode: branch.branch_code,
    username: branch.username,
    branchName: branch.name,
  });

  await db
    .run(
      `INSERT INTO audit_logs (user_id, username, action, resource_type, resource_id, details, ip_address)
       VALUES ($1, $2, $3, $4, $5, $6, $7)`,
      [
        null,
        `branch:${branch.username}`,
        'BRANCH_LOGIN',
        'branch',
        String(branch.id),
        `Cabang "${branch.name}" (${branch.branch_code}) login ke Portal Cabang`,
        clientIp,
      ]
    )
    .catch(() => {});

  res.json({
    token,
    branch: {
      id: branch.id,
      branch_code: branch.branch_code,
      name: branch.name,
      username: branch.username,
      phone: branch.phone,
      address: branch.address,
      fee_amount: Number(branch.fee_amount || 0),
    },
  });
});

// --- PROTECTED BRANCH PORTAL ENDPOINTS ---
router.get('/cabang/me', requireBranchAuth, async (req: BranchAuthenticatedRequest, res) => {
  const branchId = req.branchAuth!.branchId;
  const branch = await db.queryOne<{
    id: number;
    branch_code: string;
    name: string;
    username: string;
    phone: string;
    address: string;
    notes: string;
    fee_amount: number;
    last_login_at: string | null;
  }>(
    `SELECT id, branch_code, name, username, phone, address, notes, COALESCE(fee_amount, 0) as fee_amount, last_login_at
     FROM branches WHERE id = $1`,
    [branchId]
  );
  res.json({ branch });
});

router.get('/cabang/dashboard', requireBranchAuth, async (req: BranchAuthenticatedRequest, res) => {
  const branchId = req.branchAuth!.branchId;

  const custAgg = await db.queryOne<{
    total_customers: number;
    active_customers: number;
    inactive_customers: number;
    isolated_customers: number;
    pppoe_total: number;
    pppoe_online: number;
    pppoe_offline: number;
    static_total: number;
    static_online: number;
    static_offline: number;
    hotspot_total: number;
    hotspot_online: number;
    hotspot_offline: number;
  }>(
    `SELECT
       COUNT(*) as total_customers,
       SUM(CASE WHEN c.status = 'active' THEN 1 ELSE 0 END) as active_customers,
       SUM(CASE WHEN c.status != 'active' THEN 1 ELSE 0 END) as inactive_customers,
       SUM(CASE WHEN c.status = 'isolated' THEN 1 ELSE 0 END) as isolated_customers,
       SUM(CASE WHEN COALESCE(cs.service_type, 'pppoe') = 'pppoe' THEN 1 ELSE 0 END) as pppoe_total,
       SUM(CASE WHEN COALESCE(cs.service_type, 'pppoe') = 'pppoe' AND c.connection_status = 'online' THEN 1 ELSE 0 END) as pppoe_online,
       SUM(CASE WHEN COALESCE(cs.service_type, 'pppoe') = 'pppoe' AND c.connection_status != 'online' THEN 1 ELSE 0 END) as pppoe_offline,
       SUM(CASE WHEN cs.service_type = 'static_ip' THEN 1 ELSE 0 END) as static_total,
       SUM(CASE WHEN cs.service_type = 'static_ip' AND c.connection_status = 'online' THEN 1 ELSE 0 END) as static_online,
       SUM(CASE WHEN cs.service_type = 'static_ip' AND c.connection_status != 'online' THEN 1 ELSE 0 END) as static_offline,
       SUM(CASE WHEN cs.service_type = 'hotspot' THEN 1 ELSE 0 END) as hotspot_total,
       SUM(CASE WHEN cs.service_type = 'hotspot' AND c.connection_status = 'online' THEN 1 ELSE 0 END) as hotspot_online,
       SUM(CASE WHEN cs.service_type = 'hotspot' AND c.connection_status != 'online' THEN 1 ELSE 0 END) as hotspot_offline
     FROM customers c
     LEFT JOIN customer_services cs ON cs.customer_id = c.id AND cs.is_active = 1
     WHERE c.branch_id = $1 AND c.is_deleted = 0`,
    [branchId]
  );

  const billAgg = await db.queryOne<{
    total_billed: number;
    remaining_bill: number;
  }>(
    `SELECT
       COALESCE(SUM(CASE WHEN i.status != 'cancelled' THEN i.total_amount ELSE 0 END), 0) as total_billed,
       COALESCE(SUM(CASE WHEN i.status IN ('unpaid', 'partial', 'overdue') THEN i.remaining_amount ELSE 0 END), 0) as remaining_bill
     FROM invoices i
     JOIN customers c ON c.id = i.customer_id
     WHERE c.branch_id = $1 AND c.is_deleted = 0 AND i.is_deleted = 0`,
    [branchId]
  );

  const payAgg = await db.queryOne<{
    verified_total: number;
    verified_branch_income: number;
    verified_hq_deposit: number;
    verified_count: number;
    pending_total: number;
    pending_branch_income: number;
    pending_hq_deposit: number;
    pending_count: number;
    rejected_total: number;
    rejected_count: number;
  }>(
    `SELECT
       COALESCE(SUM(CASE WHEN py.status = 'verified' THEN py.total_paid ELSE 0 END), 0) as verified_total,
       COALESCE(SUM(CASE WHEN py.status = 'verified' THEN COALESCE(py.branch_share_amount, 0) ELSE 0 END), 0) as verified_branch_income,
       COALESCE(SUM(CASE WHEN py.status = 'verified' THEN COALESCE(py.hq_net_amount, py.total_paid - COALESCE(py.branch_share_amount, 0)) ELSE 0 END), 0) as verified_hq_deposit,
       SUM(CASE WHEN py.status = 'verified' THEN 1 ELSE 0 END) as verified_count,
       COALESCE(SUM(CASE WHEN py.status = 'pending' THEN py.total_paid ELSE 0 END), 0) as pending_total,
       COALESCE(SUM(CASE WHEN py.status = 'pending' THEN COALESCE(py.branch_share_amount, 0) ELSE 0 END), 0) as pending_branch_income,
       COALESCE(SUM(CASE WHEN py.status = 'pending' THEN COALESCE(py.hq_net_amount, py.total_paid - COALESCE(py.branch_share_amount, 0)) ELSE 0 END), 0) as pending_hq_deposit,
       SUM(CASE WHEN py.status = 'pending' THEN 1 ELSE 0 END) as pending_count,
       COALESCE(SUM(CASE WHEN py.status = 'rejected' THEN py.total_paid ELSE 0 END), 0) as rejected_total,
       SUM(CASE WHEN py.status = 'rejected' THEN 1 ELSE 0 END) as rejected_count
     FROM payments py
     JOIN customers c ON c.id = py.customer_id
     WHERE c.branch_id = $1 AND c.is_deleted = 0 AND py.is_deleted = 0`,
    [branchId]
  );

  const branchMeta = await db.queryOne<{ fee_amount: number }>(
    'SELECT COALESCE(fee_amount, 0) as fee_amount FROM branches WHERE id = $1',
    [branchId]
  );
  const configuredBranchFee = Math.max(0, Math.round(Number(branchMeta?.fee_amount || 0)));

  const branchCustPackages = await db.query<{
    customer_category: string | null;
    reseller_share_amount: number | null;
    package_price: number | null;
  }>(
    `SELECT COALESCE(c.customer_category, 'utama') as customer_category,
            COALESCE(c.reseller_share_amount, 0) as reseller_share_amount,
            COALESCE(cs.price_override, p.price, 0) as package_price
     FROM customers c
     LEFT JOIN customer_services cs ON cs.customer_id = c.id AND cs.is_active = 1
     LEFT JOIN packages p ON p.id = cs.package_id
     WHERE c.branch_id = $1 AND c.is_deleted = 0`,
    [branchId]
  );

  let estimatedGrossPackageTotal = 0;
  let estimatedResellerFeeTotal = 0;
  let estimatedHqDepositTotal = 0;
  for (const row of branchCustPackages) {
    const effectivePrice = Math.max(0, Math.round(Number(row.package_price || 0)));
    const configuredCustomerShare =
      row.customer_category === 'reseller'
        ? Math.max(0, Math.round(Number(row.reseller_share_amount || 0)))
        : 0;
    const effectiveShare = Math.min(
      effectivePrice,
      configuredCustomerShare > 0 ? configuredCustomerShare : configuredBranchFee
    );
    const hqDeposit = Math.max(0, effectivePrice - effectiveShare);
    estimatedGrossPackageTotal += effectivePrice;
    estimatedResellerFeeTotal += effectiveShare;
    estimatedHqDepositTotal += hqDeposit;
  }

  const recentPayments = await db.query(
    `SELECT py.id, py.payment_number, py.paid_at, py.payment_method, py.total_paid, py.status,
            COALESCE(py.branch_share_amount, 0) as branch_share_amount,
            COALESCE(py.hq_net_amount, py.total_paid - COALESCE(py.branch_share_amount, 0)) as hq_net_amount,
            py.rejection_reason, py.notes, c.customer_code, c.full_name as customer_name
     FROM payments py
     JOIN customers c ON c.id = py.customer_id
     WHERE c.branch_id = $1 AND c.is_deleted = 0 AND py.is_deleted = 0
     ORDER BY py.id DESC
     LIMIT 8`,
    [branchId]
  );

  res.json({
    summary: {
      totalCustomers: Number(custAgg?.total_customers || 0),
      activeCustomers: Number(custAgg?.active_customers || 0),
      inactiveCustomers: Number(custAgg?.inactive_customers || 0),
      isolatedCustomers: Number(custAgg?.isolated_customers || 0),
      pppoeTotal: Number(custAgg?.pppoe_total || 0),
      pppoeOnline: Number(custAgg?.pppoe_online || 0),
      pppoeOffline: Number(custAgg?.pppoe_offline || 0),
      staticIpTotal: Number(custAgg?.static_total || 0),
      staticIpOnline: Number(custAgg?.static_online || 0),
      staticIpOffline: Number(custAgg?.static_offline || 0),
      hotspotTotal: Number(custAgg?.hotspot_total || 0),
      hotspotOnline: Number(custAgg?.hotspot_online || 0),
      hotspotOffline: Number(custAgg?.hotspot_offline || 0),
      totalBilled: Number(billAgg?.total_billed || 0),
      remainingBill: Number(billAgg?.remaining_bill || 0),
      verifiedPaymentsTotal: Number(payAgg?.verified_total || 0),
      verifiedBranchIncomeTotal: Number(payAgg?.verified_branch_income || 0),
      verifiedHqDepositTotal: Number(payAgg?.verified_hq_deposit || 0),
      verifiedPaymentsCount: Number(payAgg?.verified_count || 0),
      pendingPaymentsTotal: Number(payAgg?.pending_total || 0),
      pendingBranchIncomeTotal: Number(payAgg?.pending_branch_income || 0),
      pendingHqDepositTotal: Number(payAgg?.pending_hq_deposit || 0),
      pendingPaymentsCount: Number(payAgg?.pending_count || 0),
      rejectedPaymentsTotal: Number(payAgg?.rejected_total || 0),
      rejectedPaymentsCount: Number(payAgg?.rejected_count || 0),
      estimatedCustomersCount: branchCustPackages.length,
      estimatedGrossPackageTotal,
      estimatedResellerFeeTotal,
      estimatedHqDepositTotal,
    },
    recentPayments,
  });
});

// Assigned customers ONLY (strictly scoped by branch_id, no password/invoice CRUD exposure)
router.get('/cabang/customers', requireBranchAuth, async (req: BranchAuthenticatedRequest, res) => {
  const branchId = req.branchAuth!.branchId;
  const search = String(req.query.search || '').trim();
  const serviceType = String(req.query.serviceType || '').trim();
  const connectionStatus = String(req.query.connectionStatus || '').trim();
  const status = String(req.query.status || '').trim();

  const where: string[] = ['c.branch_id = $1', 'c.is_deleted = 0'];
  const params: unknown[] = [branchId];

  if (search) {
    params.push(`%${search}%`);
    const idx = params.length;
    where.push(
      `(c.full_name ILIKE $${idx} OR c.customer_code ILIKE $${idx} OR c.area ILIKE $${idx} OR c.address ILIKE $${idx} OR c.whatsapp_number ILIKE $${idx} OR COALESCE(cs.pppoe_username, '') ILIKE $${idx} OR COALESCE(cs.ip_address, '') ILIKE $${idx})`
    );
  }
  if (serviceType && serviceType !== 'all') {
    params.push(serviceType);
    where.push(`COALESCE(cs.service_type, 'pppoe') = $${params.length}`);
  }
  if (connectionStatus && connectionStatus !== 'all') {
    params.push(connectionStatus);
    where.push(`c.connection_status = $${params.length}`);
  }
  if (status && status !== 'all') {
    if (status === 'inactive_group') {
      where.push(`c.status != 'active'`);
    } else {
      params.push(status);
      where.push(`c.status = $${params.length}`);
    }
  }

  const items = await db.query(
    `SELECT c.id, c.customer_code, c.full_name, c.address, c.area, c.whatsapp_number,
            c.installation_date, c.due_day, c.status, c.payment_status, c.connection_status,
            COALESCE(c.customer_category, 'utama') as customer_category,
            COALESCE(c.reseller_share_amount, 0) as reseller_share_amount,
            COALESCE(cs.service_type, 'pppoe') as service_type,
            COALESCE(cs.pppoe_username, '') as pppoe_username,
            COALESCE(cs.ip_address, '') as ip_address,
            COALESCE(cs.mac_address, '') as mac_address,
            cs.last_online_at,
            p.name as package_name,
            COALESCE(cs.price_override, p.price, 0) as package_price,
            p.download_mbps, p.upload_mbps,
            r.name as router_name,
            COALESCE((SELECT SUM(i.total_amount) FROM invoices i WHERE i.customer_id = c.id AND i.is_deleted = 0 AND i.status != 'cancelled'), 0) as total_billed,
            COALESCE((SELECT SUM(i.remaining_amount) FROM invoices i WHERE i.customer_id = c.id AND i.is_deleted = 0 AND i.status IN ('unpaid', 'partial', 'overdue')), 0) as total_unpaid,
            COALESCE((SELECT SUM(py.total_paid) FROM payments py WHERE py.customer_id = c.id AND py.is_deleted = 0 AND py.status = 'verified'), 0) as total_paid_verified,
            COALESCE((SELECT SUM(py.total_paid) FROM payments py WHERE py.customer_id = c.id AND py.is_deleted = 0 AND py.status = 'pending'), 0) as total_paid_pending
     FROM customers c
     LEFT JOIN customer_services cs ON cs.customer_id = c.id AND cs.is_active = 1
     LEFT JOIN packages p ON p.id = cs.package_id
     LEFT JOIN routers r ON r.id = cs.router_id
     WHERE ${where.join(' AND ')}
     ORDER BY c.full_name ASC, c.id ASC`,
    params
  );

  res.json({ items });
});

// Read-only MikroTik live connection sync (PPPoE + IP Static + Hotspot) ONLY for this branch's customers
router.post('/cabang/mikrotik/sync-status', requireBranchAuth, async (req: BranchAuthenticatedRequest, res) => {
  const branchId = req.branchAuth!.branchId;
  const result = await syncBranchCustomersMikrotikStatus(branchId);
  await writeBranchAuditLog(
    req,
    'BRANCH_SYNC_MIKROTIK',
    'branch',
    branchId,
    `Sinkron status server cabang: ${result.checkedCount} pelanggan (PPPoE Online: ${result.pppoeOnline}, Static IP Online: ${result.staticOnline})`
  );
  res.json(result);
});

// Active payment methods / cash accounts allowed for this branch
router.get('/cabang/cash-accounts', requireBranchAuth, async (req: BranchAuthenticatedRequest, res) => {
  const branchId = req.branchAuth!.branchId;
  const branchCfg = await db.queryOne<{ restrict_cash_accounts: number | boolean }>(
    'SELECT COALESCE(restrict_cash_accounts, 0) as restrict_cash_accounts FROM branches WHERE id = $1',
    [branchId]
  );
  const isRestricted = Number(branchCfg?.restrict_cash_accounts || 0) === 1;

  const items = isRestricted
    ? await db.query(
        `SELECT ca.id, ca.name, COALESCE(ca.bank_name, '') as bank_name, ca.account_type,
                ca.account_number, ca.holder_name, COALESCE(ca.is_default, 0) as is_default
         FROM cash_accounts ca
         JOIN branch_cash_accounts bca ON bca.cash_account_id = ca.id
         WHERE bca.branch_id = $1 AND ca.is_active = 1 AND COALESCE(ca.is_archived, 0) = 0
         ORDER BY COALESCE(ca.is_default, 0) DESC, ca.id ASC`,
        [branchId]
      )
    : await db.query(
        `SELECT id, name, COALESCE(bank_name, '') as bank_name, account_type, account_number, holder_name, COALESCE(is_default, 0) as is_default
         FROM cash_accounts
         WHERE is_active = 1 AND COALESCE(is_archived, 0) = 0
         ORDER BY COALESCE(is_default, 0) DESC, id ASC`
      );
  res.json({ items, restricted: isRestricted });
});

// Branch payment history (only for customers assigned to this branch)
router.get('/cabang/payments', requireBranchAuth, async (req: BranchAuthenticatedRequest, res) => {
  const branchId = req.branchAuth!.branchId;
  const status = String(req.query.status || '').trim();
  const search = String(req.query.search || '').trim();
  const startDate = String(req.query.startDate || '').trim();
  const endDate = String(req.query.endDate || '').trim();

  const where: string[] = ['c.branch_id = $1', 'c.is_deleted = 0', 'py.is_deleted = 0'];
  const params: unknown[] = [branchId];

  if (status && status !== 'all') {
    params.push(status);
    where.push(`py.status = $${params.length}`);
  }
  if (startDate) {
    params.push(startDate);
    where.push(`py.paid_at >= $${params.length}`);
  }
  if (endDate) {
    params.push(endDate);
    where.push(`py.paid_at <= $${params.length}`);
  }
  if (search) {
    params.push(`%${search}%`);
    const idx = params.length;
    where.push(`(py.payment_number ILIKE $${idx} OR c.full_name ILIKE $${idx} OR c.customer_code ILIKE $${idx})`);
  }

  const items = await db.query(
    `SELECT py.id, py.payment_number, py.customer_id, py.cash_account_id,
            py.payment_method, py.amount, py.admin_fee, py.total_paid, py.status,
            COALESCE(py.branch_share_amount, 0) as branch_share_amount,
            COALESCE(py.hq_net_amount, py.total_paid - COALESCE(py.branch_share_amount, 0)) as hq_net_amount,
            py.proof_file_name, py.proof_data_url, py.notes, py.paid_at,
            py.verified_by, py.verified_at, py.rejection_reason, py.rejected_by, py.rejected_at,
            py.submitted_by_branch_id, py.created_by, py.created_at,
            c.customer_code, c.full_name as customer_name,
            ca.name as cash_account_name
     FROM payments py
     JOIN customers c ON c.id = py.customer_id
     LEFT JOIN cash_accounts ca ON ca.id = py.cash_account_id
     WHERE ${where.join(' AND ')}
     ORDER BY py.id DESC
     LIMIT 300`,
    params
  );

  res.json({ items });
});

// Submit branch payment (ALWAYS pending verification; never verified directly; strict branch customer ownership check)
router.post('/cabang/payments', requireBranchAuth, async (req: BranchAuthenticatedRequest, res) => {
  const branchId = req.branchAuth!.branchId;
  const b = req.body || {};

  const customerId = Number(b.customerId || 0);
  if (!Number.isInteger(customerId) || customerId <= 0) {
    res.status(400).json({ error: 'Pelanggan wajib dipilih' });
    return;
  }

  const cust = await db.queryOne<{
    id: number;
    full_name: string;
    customer_code: string;
    branch_id: number | null;
    customer_category: string | null;
    reseller_share_amount: number | null;
  }>(
    `SELECT id, full_name, customer_code, branch_id,
            COALESCE(customer_category, 'utama') as customer_category,
            COALESCE(reseller_share_amount, 0) as reseller_share_amount
     FROM customers WHERE id = $1 AND is_deleted = 0`,
    [customerId]
  );
  if (!cust) {
    res.status(404).json({ error: 'Pelanggan tidak ditemukan' });
    return;
  }
  if (Number(cust.branch_id) !== branchId) {
    res.status(403).json({ error: 'Akses ditolak: pelanggan ini bukan milik cabang Anda' });
    return;
  }

  const amount = Math.round(Number(b.amount || 0));
  if (!Number.isFinite(amount) || amount <= 0) {
    res.status(400).json({ error: 'Nominal pembayaran harus lebih dari Rp 0' });
    return;
  }

  const paidAt = String(b.paidAt || getBillingLocalParts().dateStr).trim();
  if (!/^\d{4}-\d{2}-\d{2}$/.test(paidAt)) {
    res.status(400).json({ error: 'Format tanggal pembayaran harus YYYY-MM-DD' });
    return;
  }

  const paymentMethod = ['cash', 'bank_transfer', 'qris', 'va', 'dana', 'seabank', 'manual'].includes(b.paymentMethod)
    ? (b.paymentMethod as 'cash' | 'bank_transfer' | 'qris' | 'va' | 'dana' | 'seabank' | 'manual')
    : 'cash';

  // Load branch settings (fee_amount & allowed cash accounts restriction) once server-side
  const branchRow = await db.queryOne<{ fee_amount: number; restrict_cash_accounts: number | boolean }>(
    'SELECT COALESCE(fee_amount, 0) as fee_amount, COALESCE(restrict_cash_accounts, 0) as restrict_cash_accounts FROM branches WHERE id = $1',
    [branchId]
  );
  const isCashRestricted = Number(branchRow?.restrict_cash_accounts || 0) === 1;

  let cashAccountId = Number(b.cashAccountId || 0);
  if (cashAccountId > 0) {
    if (isCashRestricted) {
      const allowedAcc = await db.queryOne<{ id: number }>(
        `SELECT ca.id
         FROM cash_accounts ca
         JOIN branch_cash_accounts bca ON bca.cash_account_id = ca.id
         WHERE bca.branch_id = $1 AND ca.id = $2 AND ca.is_active = 1 AND COALESCE(ca.is_archived, 0) = 0`,
        [branchId, cashAccountId]
      );
      if (!allowedAcc) {
        res.status(403).json({ error: 'Rekening / kas tujuan ini tidak diizinkan untuk cabang Anda' });
        return;
      }
    } else {
      const acc = await db.queryOne<{ id: number }>(
        'SELECT id FROM cash_accounts WHERE id = $1 AND is_active = 1 AND COALESCE(is_archived, 0) = 0',
        [cashAccountId]
      );
      if (!acc) {
        res.status(400).json({ error: 'Metode / akun pembayaran yang dipilih tidak aktif' });
        return;
      }
    }
  } else {
    const defAcc = isCashRestricted
      ? await db.queryOne<{ id: number }>(
          `SELECT ca.id
           FROM cash_accounts ca
           JOIN branch_cash_accounts bca ON bca.cash_account_id = ca.id
           WHERE bca.branch_id = $1 AND ca.is_active = 1 AND COALESCE(ca.is_archived, 0) = 0
           ORDER BY COALESCE(ca.is_default, 0) DESC, ca.id ASC LIMIT 1`,
          [branchId]
        )
      : await db.queryOne<{ id: number }>(
          `SELECT id FROM cash_accounts WHERE is_active = 1 AND COALESCE(is_archived, 0) = 0
           ORDER BY COALESCE(is_default, 0) DESC, id ASC LIMIT 1`
        );
    if (!defAcc) {
      res.status(400).json({
        error: isCashRestricted
          ? 'Belum ada rekening kas aktif yang diizinkan untuk cabang ini. Hubungi Admin Utama.'
          : 'Belum ada akun kas aktif di sistem',
      });
      return;
    }
    cashAccountId = defAcc.id;
  }

  const proofDataUrl = String(b.proofDataUrl || '').trim();
  const proofFileName = String(b.proofFileName || '').trim().slice(0, 120);
  if (proofDataUrl) {
    if (!/^data:image\/(png|jpeg|jpg|webp|gif);base64,/i.test(proofDataUrl)) {
      res.status(400).json({ error: 'Bukti pembayaran harus berupa gambar (PNG/JPG/WEBP)' });
      return;
    }
    if (proofDataUrl.length > 3_000_000) {
      res.status(400).json({ error: 'Ukuran gambar bukti pembayaran maksimal 2 MB' });
      return;
    }
  }

  const notes = String(b.notes || '').trim().slice(0, 500);
  const idempotencyKey = b.idempotencyKey ? String(b.idempotencyKey).trim().slice(0, 120) : undefined;

  // Compute single non-duplicated share server-side: per-customer reseller share takes precedence over branch fee
  const configuredBranchFee = Math.max(0, Math.round(Number(branchRow?.fee_amount || 0)));
  const configuredCustomerShare =
    cust.customer_category === 'reseller'
      ? Math.max(0, Math.round(Number(cust.reseller_share_amount || 0)))
      : 0;
  const effectiveShareFee = configuredCustomerShare > 0 ? configuredCustomerShare : configuredBranchFee;
  const branchShareAmount = Math.min(amount, effectiveShareFee);
  const hqNetAmount = Math.max(0, amount - branchShareAmount);

  // Duplicate guard even if client omits idempotencyKey: block same customer+amount+paidAt pending within last 15s
  if (!idempotencyKey) {
    const recentDup = await db.queryOne<{
      id: number;
      payment_number: string;
      branch_share_amount: number | null;
      hq_net_amount: number | null;
      created_at: string;
    }>(
      `SELECT id, payment_number, branch_share_amount, hq_net_amount, created_at FROM payments
       WHERE customer_id = $1 AND submitted_by_branch_id = $2 AND amount = $3 AND paid_at = $4
         AND status = 'pending' AND is_deleted = 0
       ORDER BY id DESC LIMIT 1`,
      [customerId, branchId, amount, paidAt]
    );
    if (recentDup?.created_at) {
      const normalizedTs = /^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}$/.test(recentDup.created_at)
        ? `${recentDup.created_at.replace(' ', 'T')}Z`
        : recentDup.created_at;
      const elapsedMs = Date.now() - Date.parse(normalizedTs);
      if (Number.isFinite(elapsedMs) && elapsedMs >= 0 && elapsedMs < 15_000) {
        const dupShare = Math.max(0, Number(recentDup.branch_share_amount || 0));
        const dupHqNet =
          recentDup.hq_net_amount !== null && recentDup.hq_net_amount !== undefined
            ? Number(recentDup.hq_net_amount)
            : Math.max(0, amount - dupShare);
        res.status(200).json({
          paymentId: recentDup.id,
          paymentNumber: recentDup.payment_number,
          branchShareAmount: dupShare,
          hqNetAmount: dupHqNet,
          duplicate: true,
          status: 'pending',
        });
        return;
      }
    }
  }

  const result = await recordAndVerifyPayment({
    customerId,
    cashAccountId,
    paymentMethod,
    amount,
    adminFee: 0,
    status: 'pending',
    submittedByBranchId: branchId,
    branchShareAmount,
    idempotencyKey,
    proofFileName,
    proofDataUrl,
    notes,
    paidAt,
    sendWhatsapp: false,
    actor: `branch:${req.branchAuth!.username}`,
  });

  await writeBranchAuditLog(
    req,
    'BRANCH_SUBMIT_PAYMENT',
    'payment',
    result.paymentId,
    `Cabang "${req.branchAuth!.branchName}" mengirim laporan pembayaran ${result.paymentNumber} untuk ${cust.full_name} (${cust.customer_code}) sebesar Rp ${amount} (Fee Cabang: Rp ${result.branchShareAmount}, Setor Pusat: Rp ${result.hqNetAmount})`
  );

  res.status(result.duplicate ? 200 : 201).json({
    ...result,
    branchShareAmount: result.branchShareAmount ?? branchShareAmount,
    hqNetAmount: result.hqNetAmount ?? hqNetAmount,
    status: 'pending',
  });
});

// Branch financial report (strictly scoped to assigned customers; ONLY verified payments count as official revenue)
router.get('/cabang/reports', requireBranchAuth, async (req: BranchAuthenticatedRequest, res) => {
  const branchId = req.branchAuth!.branchId;
  const monthParam = String(req.query.month || '').trim();
  let startDate = String(req.query.startDate || '').trim();
  let endDate = String(req.query.endDate || '').trim();

  if (monthParam && /^\d{4}-\d{2}$/.test(monthParam)) {
    const [y, m] = monthParam.split('-').map(Number);
    const lastDay = new Date(y, m, 0).getDate();
    startDate = `${monthParam}-01`;
    endDate = `${monthParam}-${String(lastDay).padStart(2, '0')}`;
  } else {
    const now = new Date();
    const localNow = getBillingLocalParts(now);
    const ym = localNow.period;
    if (!startDate) startDate = `${ym}-01`;
    if (!endDate) endDate = localNow.dateStr;
  }

  const managedRow = await db.queryOne<{ cnt: number }>(
    'SELECT COUNT(*) as cnt FROM customers WHERE branch_id = $1 AND is_deleted = 0',
    [branchId]
  );

  // Total customer bills in selected period + overall unpaid remaining balance
  const billsPeriod = await db.queryOne<{ total_billed: number }>(
    `SELECT COALESCE(SUM(i.total_amount), 0) as total_billed
     FROM invoices i
     JOIN customers c ON c.id = i.customer_id
     WHERE c.branch_id = $1 AND c.is_deleted = 0 AND i.is_deleted = 0
       AND i.status != 'cancelled'
       AND i.issue_date >= $2 AND i.issue_date <= $3`,
    [branchId, startDate, endDate]
  );

  const billsOverall = await db.queryOne<{ total_billed: number; remaining_balance: number }>(
    `SELECT
       COALESCE(SUM(CASE WHEN i.status != 'cancelled' THEN i.total_amount ELSE 0 END), 0) as total_billed,
       COALESCE(SUM(CASE WHEN i.status IN ('unpaid', 'partial', 'overdue') THEN i.remaining_amount ELSE 0 END), 0) as remaining_balance
     FROM invoices i
     JOIN customers c ON c.id = i.customer_id
     WHERE c.branch_id = $1 AND c.is_deleted = 0 AND i.is_deleted = 0`,
    [branchId]
  );

  // Payments strictly within period; ONLY status = 'verified' counts as official revenue
  const payPeriod = await db.queryOne<{
    verified_total: number;
    verified_branch_income: number;
    verified_hq_deposit: number;
    verified_count: number;
    pending_total: number;
    pending_branch_income: number;
    pending_hq_deposit: number;
    pending_count: number;
    rejected_total: number;
    rejected_count: number;
  }>(
    `SELECT
       COALESCE(SUM(CASE WHEN py.status = 'verified' THEN py.total_paid ELSE 0 END), 0) as verified_total,
       COALESCE(SUM(CASE WHEN py.status = 'verified' THEN COALESCE(py.branch_share_amount, 0) ELSE 0 END), 0) as verified_branch_income,
       COALESCE(SUM(CASE WHEN py.status = 'verified' THEN COALESCE(py.hq_net_amount, py.total_paid - COALESCE(py.branch_share_amount, 0)) ELSE 0 END), 0) as verified_hq_deposit,
       SUM(CASE WHEN py.status = 'verified' THEN 1 ELSE 0 END) as verified_count,
       COALESCE(SUM(CASE WHEN py.status = 'pending' THEN py.total_paid ELSE 0 END), 0) as pending_total,
       COALESCE(SUM(CASE WHEN py.status = 'pending' THEN COALESCE(py.branch_share_amount, 0) ELSE 0 END), 0) as pending_branch_income,
       COALESCE(SUM(CASE WHEN py.status = 'pending' THEN COALESCE(py.hq_net_amount, py.total_paid - COALESCE(py.branch_share_amount, 0)) ELSE 0 END), 0) as pending_hq_deposit,
       SUM(CASE WHEN py.status = 'pending' THEN 1 ELSE 0 END) as pending_count,
       COALESCE(SUM(CASE WHEN py.status = 'rejected' THEN py.total_paid ELSE 0 END), 0) as rejected_total,
       SUM(CASE WHEN py.status = 'rejected' THEN 1 ELSE 0 END) as rejected_count
     FROM payments py
     JOIN customers c ON c.id = py.customer_id
     WHERE c.branch_id = $1 AND c.is_deleted = 0 AND py.is_deleted = 0
       AND py.paid_at >= $2 AND py.paid_at <= $3`,
    [branchId, startDate, endDate]
  );

  // Daily official revenue series (verified only)
  const revenueByDate = await db.query<{
    date: string;
    verified_amount: number;
    branch_income: number;
    hq_deposit: number;
    verified_count: number;
  }>(
    `SELECT py.paid_at as date,
            COALESCE(SUM(py.total_paid), 0) as verified_amount,
            COALESCE(SUM(COALESCE(py.branch_share_amount, 0)), 0) as branch_income,
            COALESCE(SUM(COALESCE(py.hq_net_amount, py.total_paid - COALESCE(py.branch_share_amount, 0))), 0) as hq_deposit,
            COUNT(*) as verified_count
     FROM payments py
     JOIN customers c ON c.id = py.customer_id
     WHERE c.branch_id = $1 AND c.is_deleted = 0 AND py.is_deleted = 0
       AND py.status = 'verified'
       AND py.paid_at >= $2 AND py.paid_at <= $3
     GROUP BY py.paid_at
     ORDER BY py.paid_at ASC`,
    [branchId, startDate, endDate]
  );

  // Per-customer financial summary (scoped to assigned customers)
  const customerSummary = await db.query(
    `SELECT c.id, c.customer_code, c.full_name, c.status, c.payment_status, c.connection_status,
            COALESCE(cs.service_type, 'pppoe') as service_type,
            p.name as package_name,
            COALESCE((SELECT SUM(i.total_amount) FROM invoices i WHERE i.customer_id = c.id AND i.is_deleted = 0 AND i.status != 'cancelled' AND i.issue_date >= $2 AND i.issue_date <= $3), 0) as period_billed,
            COALESCE((SELECT SUM(py.total_paid) FROM payments py WHERE py.customer_id = c.id AND py.is_deleted = 0 AND py.status = 'verified' AND py.paid_at >= $2 AND py.paid_at <= $3), 0) as period_verified,
            COALESCE((SELECT SUM(COALESCE(py.branch_share_amount, 0)) FROM payments py WHERE py.customer_id = c.id AND py.is_deleted = 0 AND py.status = 'verified' AND py.paid_at >= $2 AND py.paid_at <= $3), 0) as period_branch_income,
            COALESCE((SELECT SUM(COALESCE(py.hq_net_amount, py.total_paid - COALESCE(py.branch_share_amount, 0))) FROM payments py WHERE py.customer_id = c.id AND py.is_deleted = 0 AND py.status = 'verified' AND py.paid_at >= $2 AND py.paid_at <= $3), 0) as period_hq_deposit,
            COALESCE((SELECT SUM(py.total_paid) FROM payments py WHERE py.customer_id = c.id AND py.is_deleted = 0 AND py.status = 'pending' AND py.paid_at >= $2 AND py.paid_at <= $3), 0) as period_pending,
            COALESCE((SELECT SUM(py.total_paid) FROM payments py WHERE py.customer_id = c.id AND py.is_deleted = 0 AND py.status = 'rejected' AND py.paid_at >= $2 AND py.paid_at <= $3), 0) as period_rejected,
            COALESCE((SELECT SUM(i.remaining_amount) FROM invoices i WHERE i.customer_id = c.id AND i.is_deleted = 0 AND i.status IN ('unpaid', 'partial', 'overdue')), 0) as remaining_balance
     FROM customers c
     LEFT JOIN customer_services cs ON cs.customer_id = c.id AND cs.is_active = 1
     LEFT JOIN packages p ON p.id = cs.package_id
     WHERE c.branch_id = $1 AND c.is_deleted = 0
     ORDER BY c.full_name ASC`,
    [branchId, startDate, endDate]
  );

  res.json({
    period: { startDate, endDate },
    summary: {
      managedCustomersCount: Number(managedRow?.cnt || 0),
      periodBilled: Number(billsPeriod?.total_billed || 0),
      overallBilled: Number(billsOverall?.total_billed || 0),
      remainingUnpaidBalance: Number(billsOverall?.remaining_balance || 0),
      verifiedRevenue: Number(payPeriod?.verified_total || 0),
      verifiedBranchIncome: Number(payPeriod?.verified_branch_income || 0),
      verifiedHqDeposit: Number(payPeriod?.verified_hq_deposit || 0),
      verifiedCount: Number(payPeriod?.verified_count || 0),
      pendingTotal: Number(payPeriod?.pending_total || 0),
      pendingBranchIncome: Number(payPeriod?.pending_branch_income || 0),
      pendingHqDeposit: Number(payPeriod?.pending_hq_deposit || 0),
      pendingCount: Number(payPeriod?.pending_count || 0),
      rejectedTotal: Number(payPeriod?.rejected_total || 0),
      rejectedCount: Number(payPeriod?.rejected_count || 0),
    },
    revenueByDate,
    customerSummary,
  });
});

export default router;
