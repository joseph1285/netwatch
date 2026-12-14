import crypto from 'node:crypto';
import { Router, type Request, type Response, type NextFunction } from 'express';
import { db } from '../db/index.ts';
import {
  hashPassword,
  signCustomerPortalToken,
  verifyCustomerPortalToken,
  verifyPassword,
  type CustomerPortalPayload,
} from '../crypto.ts';
import { getBillingSettings } from '../billing/billingEngine.ts';
import { enqueueWhatsAppMessage, normalizeWhatsappPhone } from '../billing/whatsappGateway.ts';
import {
  changeGenieAcsWifiCredentials,
  extractConnectedClientsFromGenieSummary,
  extractTelemetryFromGenieDoc,
  fetchLiveGenieAcsDeviceDocument,
  getGenieAcsConfigRow,
  rebootGenieAcsDevice,
  refreshGenieAcsDeviceParameters,
} from '../billing/genieacsClient.ts';
import { requireAuth, requirePermission, writeAuditLog, type AuthenticatedRequest } from '../middleware/auth.ts';

const router = Router();

interface CustomerPortalRequest extends Request {
  customerAuth?: CustomerPortalPayload;
}

// Per-IP OTP request rate limiter (max 6 per 15 min)
const otpIpBuckets = new Map<string, number[]>();
function checkOtpIpRateLimit(ip: string): boolean {
  const now = Date.now();
  const cutoff = now - 15 * 60000;
  const arr = (otpIpBuckets.get(ip) || []).filter((ts) => ts >= cutoff);
  if (arr.length >= 6) {
    otpIpBuckets.set(ip, arr);
    return false;
  }
  arr.push(now);
  otpIpBuckets.set(ip, arr);
  return true;
}

async function getPortalAuthMode(): Promise<'pin_or_otp' | 'pin_only' | 'otp_only'> {
  const row = await db.queryOne<{ value: string }>(
    "SELECT value FROM system_settings WHERE key = 'customer_portal_auth_mode'"
  );
  const val = row?.value;
  if (val === 'pin_only' || val === 'otp_only') return val;
  return 'pin_or_otp';
}

function requireCustomerPortalAuth(req: CustomerPortalRequest, res: Response, next: NextFunction): void {
  const header = req.headers.authorization;
  if (!header || !header.startsWith('Bearer ')) {
    res.status(401).json({ error: 'Silakan masuk ke Portal Pelanggan terlebih dahulu' });
    return;
  }
  const payload = verifyCustomerPortalToken(header.slice(7).trim());
  if (!payload) {
    res.status(401).json({ error: 'Sesi Portal Pelanggan berakhir atau tidak valid' });
    return;
  }
  req.customerAuth = payload;
  next();
}

async function findCustomerByNormalizedPhone(rawPhone: string) {
  const norm = normalizeWhatsappPhone(rawPhone);
  if (!norm || norm.length < 9) return null;
  const all = await db.query<{
    id: number;
    customer_code: string;
    full_name: string;
    whatsapp_number: string;
    status: string;
    portal_pin_hash: string;
    portal_failed_attempts: number;
    portal_locked_until: string | null;
  }>(
    `SELECT id, customer_code, full_name, whatsapp_number, status,
            COALESCE(portal_pin_hash, '') as portal_pin_hash,
            COALESCE(portal_failed_attempts, 0) as portal_failed_attempts,
            portal_locked_until
     FROM customers
     WHERE is_deleted = 0 AND whatsapp_number != ''`
  );
  return all.find((c) => normalizeWhatsappPhone(c.whatsapp_number) === norm) || null;
}

export interface CustomerPortalConfig {
  portal_title: string;
  portal_subtitle: string;
  welcome_message: string;
  announcement_enabled: boolean;
  announcement_type: 'info' | 'warning' | 'success';
  announcement_title: string;
  announcement_text: string;
  support_whatsapp: string;
  footer_text: string;
  portal_theme: string;
  show_billing_summary: boolean;
  show_bank_accounts: boolean;
  show_wifi_settings: boolean;
  show_connected_clients: boolean;
  show_reboot_button: boolean;
  show_invoice_history: boolean;
  auth_mode: 'pin_or_otp' | 'pin_only' | 'otp_only';
  allow_pin_change: boolean;
  reboot_cooldown_seconds: number;
}

const VALID_THEME_PRESETS = new Set([
  'light',
  'soft-pro',
  'sage-breeze',
  'ocean-calm',
  'warm-sand',
  'dark',
  'nordic-night',
]);

const DEFAULT_PORTAL_CONFIG: CustomerPortalConfig = {
  portal_title: '',
  portal_subtitle: 'Portal Layanan Pelanggan — Info WiFi, Perangkat & Layanan Mandiri',
  welcome_message: '',
  announcement_enabled: false,
  announcement_type: 'info',
  announcement_title: '',
  announcement_text: '',
  support_whatsapp: '',
  footer_text: '',
  portal_theme: '',
  show_billing_summary: true,
  show_bank_accounts: true,
  show_wifi_settings: true,
  show_connected_clients: true,
  show_reboot_button: true,
  show_invoice_history: false,
  auth_mode: 'pin_or_otp',
  allow_pin_change: true,
  reboot_cooldown_seconds: 60,
};

function normalizePortalConfig(
  raw: Record<string, unknown> | null | undefined,
  fallbackAuthMode: 'pin_or_otp' | 'pin_only' | 'otp_only'
): CustomerPortalConfig {
  const src = raw && typeof raw === 'object' ? raw : {};
  const str = (key: keyof CustomerPortalConfig, maxLen: number, defVal = ''): string => {
    const v = src[key];
    return typeof v === 'string' ? v.trim().slice(0, maxLen) : defVal;
  };
  const bool = (key: keyof CustomerPortalConfig, defVal: boolean): boolean => {
    const v = src[key];
    return typeof v === 'boolean' ? v : defVal;
  };
  const annTypeRaw = src.announcement_type;
  const annType: 'info' | 'warning' | 'success' =
    annTypeRaw === 'warning' || annTypeRaw === 'success' ? annTypeRaw : 'info';

  const authRaw = src.auth_mode;
  const authMode: 'pin_or_otp' | 'pin_only' | 'otp_only' =
    authRaw === 'pin_only' || authRaw === 'otp_only' || authRaw === 'pin_or_otp' ? authRaw : fallbackAuthMode;

  const themeRaw = typeof src.portal_theme === 'string' ? src.portal_theme.trim() : '';
  const portalTheme = VALID_THEME_PRESETS.has(themeRaw) ? themeRaw : '';

  const cooldownRaw = Number(src.reboot_cooldown_seconds);
  const cooldown = Number.isFinite(cooldownRaw) ? Math.min(600, Math.max(30, Math.round(cooldownRaw))) : 60;

  return {
    portal_title: str('portal_title', 80, DEFAULT_PORTAL_CONFIG.portal_title),
    portal_subtitle: str('portal_subtitle', 160, DEFAULT_PORTAL_CONFIG.portal_subtitle) || DEFAULT_PORTAL_CONFIG.portal_subtitle,
    welcome_message: str('welcome_message', 300, DEFAULT_PORTAL_CONFIG.welcome_message),
    announcement_enabled: bool('announcement_enabled', DEFAULT_PORTAL_CONFIG.announcement_enabled),
    announcement_type: annType,
    announcement_title: str('announcement_title', 100, DEFAULT_PORTAL_CONFIG.announcement_title),
    announcement_text: str('announcement_text', 500, DEFAULT_PORTAL_CONFIG.announcement_text),
    support_whatsapp: str('support_whatsapp', 30, DEFAULT_PORTAL_CONFIG.support_whatsapp),
    footer_text: str('footer_text', 180, DEFAULT_PORTAL_CONFIG.footer_text),
    portal_theme: portalTheme,
    show_billing_summary: bool('show_billing_summary', DEFAULT_PORTAL_CONFIG.show_billing_summary),
    show_bank_accounts: bool('show_bank_accounts', DEFAULT_PORTAL_CONFIG.show_bank_accounts),
    show_wifi_settings: bool('show_wifi_settings', DEFAULT_PORTAL_CONFIG.show_wifi_settings),
    show_connected_clients: bool('show_connected_clients', DEFAULT_PORTAL_CONFIG.show_connected_clients),
    show_reboot_button: bool('show_reboot_button', DEFAULT_PORTAL_CONFIG.show_reboot_button),
    show_invoice_history: bool('show_invoice_history', DEFAULT_PORTAL_CONFIG.show_invoice_history),
    auth_mode: authMode,
    allow_pin_change: bool('allow_pin_change', DEFAULT_PORTAL_CONFIG.allow_pin_change),
    reboot_cooldown_seconds: cooldown,
  };
}

async function upsertSystemSetting(key: string, value: string, description: string): Promise<void> {
  const existing = await db.queryOne<{ key: string }>('SELECT key FROM system_settings WHERE key = $1', [key]);
  if (existing) {
    await db.run('UPDATE system_settings SET value = $1, updated_at = CURRENT_TIMESTAMP WHERE key = $2', [value, key]);
  } else {
    const insertSql =
      db.engine === 'postgres'
        ? 'INSERT INTO system_settings (key, value, description) VALUES ($1, $2, $3) RETURNING key'
        : 'INSERT INTO system_settings (key, value, description) VALUES ($1, $2, $3)';
    await db.run(insertSql, [key, value, description]);
  }
}

async function getPortalConfig(): Promise<CustomerPortalConfig> {
  const authMode = await getPortalAuthMode();
  const row = await db.queryOne<{ value: string }>(
    "SELECT value FROM system_settings WHERE key = 'customer_portal_config'"
  );
  if (row?.value) {
    try {
      const parsed = JSON.parse(row.value) as Record<string, unknown>;
      return normalizePortalConfig(parsed, authMode);
    } catch {
      // fallback to defaults
    }
  }
  return { ...DEFAULT_PORTAL_CONFIG, auth_mode: authMode };
}

// --- PUBLIC PORTAL BRANDING & AUTH MODE ---
router.get('/portal/branding', async (_req, res) => {
  const settings = await getBillingSettings();
  const portalConfig = await getPortalConfig();
  const themeRow = await db.queryOne<{ value: string }>(
    "SELECT value FROM system_settings WHERE key = 'default_theme'"
  );
  const systemDefaultTheme =
    themeRow?.value && VALID_THEME_PRESETS.has(themeRow.value) ? themeRow.value : 'light';
  const effectiveTheme = portalConfig.portal_theme || systemDefaultTheme;

  res.json({
    billing_title: settings.billing_title || 'Khalifa Billing',
    isp_name: portalConfig.portal_title || settings.isp_name || 'Khalifa Network',
    isp_address: settings.isp_address || '',
    isp_phone: portalConfig.support_whatsapp || settings.isp_phone || '',
    isp_email: settings.isp_email || '',
    isp_logo_data_url: settings.isp_logo_data_url || '',
    footer_text: portalConfig.footer_text || settings.footer_text || '',
    auth_mode: portalConfig.auth_mode,
    default_theme: effectiveTheme,
    portal_config: portalConfig,
  });
});

// --- REQUEST OTP VIA WHATSAPP ---
router.post('/portal/auth/request-otp', async (req, res) => {
  const authMode = await getPortalAuthMode();
  if (authMode === 'pin_only') {
    res.status(400).json({ error: 'Login OTP tidak diaktifkan. Gunakan Nomor HP dan PIN.' });
    return;
  }

  const clientIp = req.ip || req.socket.remoteAddress || 'unknown';
  if (!checkOtpIpRateLimit(clientIp)) {
    res.status(429).json({ error: 'Terlalu banyak permintaan OTP dari perangkat Anda. Coba lagi 15 menit lagi.' });
    return;
  }

  const phoneRaw = String(req.body?.phone || '').trim();
  const norm = normalizeWhatsappPhone(phoneRaw);
  if (!norm || norm.length < 9) {
    res.status(400).json({ error: 'Masukkan nomor WhatsApp yang valid' });
    return;
  }

  const customer = await findCustomerByNormalizedPhone(norm);
  if (!customer || customer.status === 'inactive') {
    res.status(404).json({ error: 'Nomor WhatsApp tidak terdaftar sebagai pelanggan aktif.' });
    return;
  }

  if (customer.portal_locked_until && Date.parse(customer.portal_locked_until) > Date.now()) {
    res.status(429).json({ error: 'Akun sementara terkunci karena percobaan gagal berulang. Coba beberapa menit lagi.' });
    return;
  }

  // Enforce 60s resend cooldown per customer
  const cooldownCutoff = new Date(Date.now() - 60000).toISOString();
  const recentOtp = await db.queryOne<{ id: number }>(
    `SELECT id FROM customer_portal_otps WHERE customer_id = $1 AND created_at >= $2 LIMIT 1`,
    [customer.id, cooldownCutoff]
  );
  if (recentOtp) {
    res.status(429).json({ error: 'Kode OTP sudah dikirim. Tunggu 60 detik sebelum meminta ulang.' });
    return;
  }

  const otpCode = String(crypto.randomInt(100000, 1000000));
  const otpHash = hashPassword(otpCode);
  const expiresAt = new Date(Date.now() + 5 * 60000).toISOString();

  await db.run(
    `INSERT INTO customer_portal_otps (customer_id, phone_normalized, otp_hash, expires_at, attempts, max_attempts, created_at)
     VALUES ($1, $2, $3, $4, 0, 5, $5)`,
    [customer.id, norm, otpHash, expiresAt, new Date().toISOString()]
  );

  const settings = await getBillingSettings();
  const msgBody = `Kode OTP Portal Pelanggan ${settings.isp_name}: *${otpCode}*\nBerlaku selama 5 menit. Jangan berikan kode ini kepada siapa pun.`;

  const enq = await enqueueWhatsAppMessage({
    customerId: customer.id,
    phone: norm,
    recipientName: customer.full_name,
    templateKey: 'portal_otp',
    messageBody: msgBody,
    preventDuplicateToday: false,
    respectCooldown: false,
    delayMs: 500,
  });

  if (!enq.queued) {
    res.status(500).json({ error: enq.skippedReason || 'Gagal mengantrekan OTP WhatsApp' });
    return;
  }

  res.json({
    ok: true,
    message: 'Kode OTP 6 digit telah dikirim ke WhatsApp terdaftar Anda (berlaku 5 menit).',
    expiresInSeconds: 300,
  });
});

// --- PORTAL LOGIN (PIN / OTP) ---
router.post('/portal/auth/login', async (req, res) => {
  const b = req.body || {};
  const authMode = await getPortalAuthMode();
  const method: 'pin' | 'otp' = b.method === 'otp' ? 'otp' : 'pin';

  if (authMode === 'pin_only' && method !== 'pin') {
    res.status(400).json({ error: 'Portal hanya mendukung login menggunakan PIN' });
    return;
  }
  if (authMode === 'otp_only' && method !== 'otp') {
    res.status(400).json({ error: 'Portal hanya mendukung login menggunakan OTP WhatsApp' });
    return;
  }

  const norm = normalizeWhatsappPhone(String(b.phone || ''));
  const credential = String(b.credential || b.pin || b.otp || '').trim();
  if (!norm || !credential) {
    res.status(400).json({ error: 'Nomor WhatsApp dan PIN/OTP wajib diisi' });
    return;
  }

  const customer = await findCustomerByNormalizedPhone(norm);
  if (!customer || customer.status === 'inactive') {
    res.status(401).json({ error: 'Nomor WhatsApp atau kredensial login tidak valid' });
    return;
  }

  if (customer.portal_locked_until && Date.parse(customer.portal_locked_until) > Date.now()) {
    res.status(429).json({ error: 'Terlalu banyak percobaan gagal. Akun portal terkunci selama 15 menit.' });
    return;
  }

  let verified = false;
  if (method === 'pin') {
    if (!customer.portal_pin_hash) {
      res.status(401).json({
        error: 'PIN portal belum diatur untuk akun ini. Gunakan Login OTP WhatsApp atau minta admin mengatur PIN.',
      });
      return;
    }
    verified = verifyPassword(credential, customer.portal_pin_hash);
  } else {
    const otpRow = await db.queryOne<{
      id: number;
      otp_hash: string;
      expires_at: string;
      attempts: number;
      max_attempts: number;
      used_at: string | null;
    }>(
      `SELECT id, otp_hash, expires_at, attempts, max_attempts, used_at
       FROM customer_portal_otps
       WHERE customer_id = $1 AND used_at IS NULL
       ORDER BY id DESC LIMIT 1`,
      [customer.id]
    );
    if (!otpRow || Date.parse(otpRow.expires_at) < Date.now() || otpRow.attempts >= otpRow.max_attempts) {
      verified = false;
    } else {
      verified = verifyPassword(credential, otpRow.otp_hash);
      if (verified) {
        await db.run('UPDATE customer_portal_otps SET used_at = $1 WHERE id = $2', [
          new Date().toISOString(),
          otpRow.id,
        ]);
      } else {
        await db.run('UPDATE customer_portal_otps SET attempts = attempts + 1 WHERE id = $1', [otpRow.id]);
      }
    }
  }

  if (!verified) {
    const nextFail = Number(customer.portal_failed_attempts || 0) + 1;
    const lockUntil = nextFail >= 5 ? new Date(Date.now() + 15 * 60000).toISOString() : null;
    await db.run(
      'UPDATE customers SET portal_failed_attempts = $1, portal_locked_until = $2 WHERE id = $3',
      [nextFail >= 5 ? 0 : nextFail, lockUntil, customer.id]
    );
    res.status(401).json({
      error: lockUntil
        ? 'Terlalu banyak percobaan gagal. Akun portal dikunci 15 menit.'
        : 'PIN atau Kode OTP salah / sudah kedaluwarsa.',
    });
    return;
  }

  await db.run('UPDATE customers SET portal_failed_attempts = 0, portal_locked_until = NULL WHERE id = $1', [
    customer.id,
  ]);

  const token = signCustomerPortalToken({
    customerId: customer.id,
    customerCode: customer.customer_code,
    phoneNormalized: norm,
  });

  res.json({
    token,
    customer: {
      id: customer.id,
      customer_code: customer.customer_code,
      full_name: customer.full_name,
      whatsapp_number: customer.whatsapp_number,
    },
  });
});

// --- AUTHENTICATED CUSTOMER SELF-SERVICE ENDPOINTS ---
router.get('/portal/me', requireCustomerPortalAuth, async (req: CustomerPortalRequest, res) => {
  const customerId = req.customerAuth!.customerId;
  const customer = await db.queryOne<{
    id: number;
    customer_code: string;
    full_name: string;
    whatsapp_number: string;
    address: string;
    area: string;
    due_day: number;
    status: string;
    payment_status: string;
    connection_status: string;
    portal_pin_hash: string;
    package_name: string | null;
    download_mbps: number | null;
    upload_mbps: number | null;
    package_price: number | null;
    pppoe_username: string | null;
    ip_address: string | null;
  }>(
    `SELECT c.id, c.customer_code, c.full_name, c.whatsapp_number, c.address, c.area, c.due_day,
            c.status, c.payment_status, c.connection_status, COALESCE(c.portal_pin_hash, '') as portal_pin_hash,
            p.name as package_name, p.download_mbps, p.upload_mbps,
            COALESCE(cs.price_override, p.price) as package_price,
            cs.pppoe_username, cs.ip_address
     FROM customers c
     LEFT JOIN customer_services cs ON cs.customer_id = c.id AND cs.is_active = 1
     LEFT JOIN packages p ON p.id = cs.package_id
     WHERE c.id = $1 AND c.is_deleted = 0`,
    [customerId]
  );

  if (!customer) {
    res.status(404).json({ error: 'Akun pelanggan tidak ditemukan' });
    return;
  }

  const portalConfig = await getPortalConfig();

  const unpaidRow =
    portalConfig.show_billing_summary || portalConfig.show_invoice_history
      ? await db.queryOne<{ unpaid_total: number }>(
          `SELECT COALESCE(SUM(remaining_amount), 0) as unpaid_total
           FROM invoices
           WHERE customer_id = $1 AND is_deleted = 0 AND status != 'cancelled' AND remaining_amount > 0`,
          [customerId]
        )
      : null;

  const invoices = portalConfig.show_invoice_history
    ? await db.query(
        `SELECT id, invoice_number, billing_period, issue_date, due_date, total_amount, paid_amount, remaining_amount, status, package_name_snapshot
         FROM invoices
         WHERE customer_id = $1 AND is_deleted = 0 AND status != 'cancelled'
         ORDER BY billing_period DESC, id DESC LIMIT 12`,
        [customerId]
      )
    : [];

  const payments = portalConfig.show_invoice_history
    ? await db.query(
        `SELECT py.id, py.payment_number, py.paid_at, py.payment_method, py.total_paid, py.status, ca.name as cash_account_name
         FROM payments py
         LEFT JOIN cash_accounts ca ON ca.id = py.cash_account_id
         WHERE py.customer_id = $1 AND py.is_deleted = 0
         ORDER BY py.id DESC LIMIT 12`,
        [customerId]
      )
    : [];

  const bankAccounts = portalConfig.show_bank_accounts
    ? await db.query(
        `SELECT id, name, bank_name, account_type, account_number, holder_name, is_default
         FROM cash_accounts
         WHERE is_active = 1 AND COALESCE(is_archived, 0) = 0 AND account_type != 'cash'
         ORDER BY COALESCE(is_default, 0) DESC, id ASC`
      )
    : [];

  const ontDeviceRaw = await db.queryOne<{
    id: number;
    device_id: string;
    manufacturer: string;
    model_name: string;
    serial_number: string;
    software_version: string;
    ip_address: string;
    wifi_ssid: string;
    wifi_clients_count: number | null;
    rx_power: string;
    status: string;
    last_inform_at: string | null;
    last_reboot_at: string | null;
    last_reboot_status: string;
    raw_summary_json: string;
  }>(
    `SELECT id, device_id, manufacturer, model_name, serial_number, software_version,
            ip_address, wifi_ssid, wifi_clients_count, rx_power, status,
            last_inform_at, last_reboot_at, COALESCE(last_reboot_status, '') as last_reboot_status,
            COALESCE(raw_summary_json, '') as raw_summary_json
     FROM genieacs_devices
     WHERE customer_id = $1
     ORDER BY updated_at DESC LIMIT 1`,
    [customerId]
  );

  let ontDevice: {
    id: number;
    device_id: string;
    manufacturer: string;
    model_name: string;
    serial_number: string;
    software_version: string;
    ip_address: string;
    wifi_ssid: string;
    wifi_clients_count: number | null;
    rx_power: string;
    status: string;
    last_inform_at: string | null;
    last_reboot_at: string | null;
    last_reboot_status: string;
  } | null = null;
  let connectedClients: ReturnType<typeof extractConnectedClientsFromGenieSummary>['clients'] = [];
  let connectedClientsCount = 0;

  if (ontDeviceRaw) {
    const { raw_summary_json: rawSummaryJson, ...cleanOnt } = ontDeviceRaw;
    ontDevice = cleanOnt;
    if (portalConfig.show_connected_clients) {
      const extracted = extractConnectedClientsFromGenieSummary(rawSummaryJson, ontDeviceRaw.wifi_clients_count);
      connectedClients = extracted.clients;
      connectedClientsCount = extracted.totalCount;
    }
  }

  const wifiLogs = portalConfig.show_wifi_settings
    ? await db.query(
        `SELECT id, new_ssid, status, error_message, requested_by, created_at
         FROM genieacs_wifi_logs
         WHERE customer_id = $1
         ORDER BY id DESC LIMIT 10`,
        [customerId]
      )
    : [];

  res.json({
    profile: {
      id: customer.id,
      customer_code: customer.customer_code,
      full_name: customer.full_name,
      whatsapp_number: customer.whatsapp_number,
      address: customer.address,
      area: customer.area,
      due_day: customer.due_day,
      status: customer.status,
      payment_status: customer.payment_status,
      connection_status: customer.connection_status,
      has_pin: Boolean(customer.portal_pin_hash),
      package_name: customer.package_name,
      download_mbps: customer.download_mbps,
      upload_mbps: customer.upload_mbps,
      package_price: customer.package_price,
      pppoe_username: customer.pppoe_username,
      ip_address: customer.ip_address,
    },
    unpaidTotal: Number(unpaidRow?.unpaid_total || 0),
    invoices,
    payments,
    bankAccounts,
    ontDevice,
    connectedClients,
    connectedClientsCount,
    wifiLogs,
  });
});

router.post('/portal/me/pin', requireCustomerPortalAuth, async (req: CustomerPortalRequest, res) => {
  const portalConfig = await getPortalConfig();
  if (!portalConfig.allow_pin_change) {
    res.status(403).json({ error: 'Pengubahan PIN mandiri sedang dinonaktifkan oleh admin.' });
    return;
  }
  const newPin = String(req.body?.pin || '').trim();
  if (newPin.length < 4 || newPin.length > 20) {
    res.status(400).json({ error: 'PIN baru harus terdiri dari 4 hingga 20 karakter' });
    return;
  }
  await db.run('UPDATE customers SET portal_pin_hash = $1, updated_at = CURRENT_TIMESTAMP WHERE id = $2', [
    hashPassword(newPin),
    req.customerAuth!.customerId,
  ]);
  res.json({ ok: true, message: 'PIN Portal berhasil disimpan' });
});

router.post('/portal/me/wifi', requireCustomerPortalAuth, async (req: CustomerPortalRequest, res) => {
  const portalConfig = await getPortalConfig();
  if (!portalConfig.show_wifi_settings) {
    res.status(403).json({ error: 'Pengaturan WiFi mandiri sedang dinonaktifkan oleh admin.' });
    return;
  }
  const customerId = req.customerAuth!.customerId;
  const ont = await db.queryOne<{ device_id: string }>(
    'SELECT device_id FROM genieacs_devices WHERE customer_id = $1 ORDER BY updated_at DESC LIMIT 1',
    [customerId]
  );
  if (!ont) {
    res.status(404).json({ error: 'Perangkat ONT/Router Anda belum tertaut dengan GenieACS. Hubungi admin.' });
    return;
  }

  const ssid = String(req.body?.ssid || '').trim();
  const wifiPassword = req.body?.wifiPassword ? String(req.body.wifiPassword) : undefined;
  const result = await changeGenieAcsWifiCredentials({
    genieacsDeviceId: ont.device_id,
    customerId,
    ssid,
    wifiPassword,
    requestedBy: `customer:${req.customerAuth!.customerCode}`,
  });

  res.status(result.ok ? 200 : 400).json(result);
});

router.post('/portal/me/modem/refresh-clients', requireCustomerPortalAuth, async (req: CustomerPortalRequest, res) => {
  const portalConfig = await getPortalConfig();
  if (!portalConfig.show_connected_clients) {
    res.status(403).json({ error: 'Informasi perangkat terhubung sedang dinonaktifkan oleh admin.' });
    return;
  }
  const customerId = req.customerAuth!.customerId;
  const ont = await db.queryOne<{
    device_id: string;
    wifi_clients_count: number | null;
    last_inform_at: string | null;
    raw_summary_json: string;
  }>(
    `SELECT device_id, wifi_clients_count, last_inform_at, COALESCE(raw_summary_json, '') as raw_summary_json
     FROM genieacs_devices
     WHERE customer_id = $1
     ORDER BY updated_at DESC LIMIT 1`,
    [customerId]
  );

  if (!ont) {
    res.status(404).json({ error: 'Perangkat ONT/Router Anda belum tertaut dengan GenieACS. Hubungi admin.' });
    return;
  }

  const cachedExtracted = extractConnectedClientsFromGenieSummary(ont.raw_summary_json, ont.wifi_clients_count);
  const objectName = cachedExtracted.treeRoot === 'Device' ? 'Device.Hosts.' : 'InternetGatewayDevice.LANDevice.1.';

  const refreshRes = await refreshGenieAcsDeviceParameters({
    genieacsDeviceId: ont.device_id,
    customerId,
    objectName,
    actorUsername: `customer:${req.customerAuth!.customerCode}`,
  });

  // Also attempt to pull latest GenieACS document even if refreshObject returned 202 pending
  let latestSummaryJson = ont.raw_summary_json;
  let latestCount = ont.wifi_clients_count;
  let latestInform = ont.last_inform_at;

  const live = await fetchLiveGenieAcsDeviceDocument(ont.device_id);
  if (live.ok && live.doc) {
    const cfg = await getGenieAcsConfigRow();
    const parsed = extractTelemetryFromGenieDoc(live.doc, cfg);
    const totalWifiClients = parsed.wifiInterfaces.reduce<number | null>(
      (acc, w) => (w.connectedClientsCount === null ? acc : (acc ?? 0) + w.connectedClientsCount),
      null
    );
    latestSummaryJson = JSON.stringify(parsed);
    latestCount = totalWifiClients;
    latestInform = parsed.lastInform || latestInform;
    await db.run(
      `UPDATE genieacs_devices
       SET wifi_ssid = COALESCE(NULLIF($1, ''), wifi_ssid),
           wifi_clients_count = COALESCE($2, wifi_clients_count),
           raw_summary_json = $3,
           last_inform_at = COALESCE(NULLIF($4, ''), last_inform_at),
           updated_at = CURRENT_TIMESTAMP
       WHERE device_id = $5`,
      [parsed.wifiSsid, totalWifiClients, latestSummaryJson, parsed.lastInform || '', ont.device_id]
    );
  } else {
    const updatedRow = await db.queryOne<{
      wifi_clients_count: number | null;
      last_inform_at: string | null;
      raw_summary_json: string;
    }>(
      'SELECT wifi_clients_count, last_inform_at, COALESCE(raw_summary_json, \'\') as raw_summary_json FROM genieacs_devices WHERE device_id = $1',
      [ont.device_id]
    );
    if (updatedRow) {
      latestSummaryJson = updatedRow.raw_summary_json;
      latestCount = updatedRow.wifi_clients_count;
      latestInform = updatedRow.last_inform_at;
    }
  }

  const finalExtracted = extractConnectedClientsFromGenieSummary(latestSummaryJson, latestCount);

  res.status(refreshRes.ok || live.ok ? 200 : 400).json({
    ok: refreshRes.ok || live.ok,
    status: refreshRes.status,
    message: refreshRes.ok
      ? refreshRes.message
      : live.ok
        ? 'Menampilkan data perangkat terhubung terbaru dari cache GenieACS.'
        : refreshRes.message,
    connectedClients: finalExtracted.clients,
    connectedClientsCount: finalExtracted.totalCount,
    lastInformAt: latestInform,
  });
});

router.post('/portal/me/modem/reboot', requireCustomerPortalAuth, async (req: CustomerPortalRequest, res) => {
  const portalConfig = await getPortalConfig();
  if (!portalConfig.show_reboot_button) {
    res.status(403).json({ error: 'Fitur restart modem mandiri sedang dinonaktifkan oleh admin.' });
    return;
  }
  const customerId = req.customerAuth!.customerId;
  const ont = await db.queryOne<{ device_id: string }>(
    'SELECT device_id FROM genieacs_devices WHERE customer_id = $1 ORDER BY updated_at DESC LIMIT 1',
    [customerId]
  );

  if (!ont) {
    res.status(404).json({ error: 'Perangkat ONT/Router Anda belum tertaut dengan GenieACS. Hubungi admin.' });
    return;
  }

  const result = await rebootGenieAcsDevice({
    genieacsDeviceId: ont.device_id,
    customerId,
    actorUsername: `customer:${req.customerAuth!.customerCode}`,
    cooldownSeconds: portalConfig.reboot_cooldown_seconds,
  });

  res.status(result.ok ? 200 : 400).json(result);
});

// --- ADMIN PORTAL CONTROLS (Protected by admin requireAuth) ---
router.post('/billing/customers/:id/portal-pin', requireAuth, requirePermission('customers:write'), async (req: AuthenticatedRequest, res) => {
  const id = Number(req.params.id);
  const pin = String(req.body?.pin || '').trim();
  if (pin.length < 4 || pin.length > 20) {
    res.status(400).json({ error: 'PIN Portal harus 4 hingga 20 karakter' });
    return;
  }
  const cust = await db.queryOne<{ id: number; full_name: string }>(
    'SELECT id, full_name FROM customers WHERE id = $1 AND is_deleted = 0',
    [id]
  );
  if (!cust) {
    res.status(404).json({ error: 'Pelanggan tidak ditemukan' });
    return;
  }
  await db.run(
    'UPDATE customers SET portal_pin_hash = $1, portal_failed_attempts = 0, portal_locked_until = NULL, updated_at = CURRENT_TIMESTAMP WHERE id = $2',
    [hashPassword(pin), id]
  );
  await writeAuditLog(req, 'SET_CUSTOMER_PORTAL_PIN', 'customer', id, `Atur PIN portal pelanggan ${cust.full_name}`);
  res.json({ ok: true });
});

router.get('/billing/portal-settings', requireAuth, requirePermission('settings:manage'), async (_req, res) => {
  const [portalConfig, settings, themeRow] = await Promise.all([
    getPortalConfig(),
    getBillingSettings(),
    db.queryOne<{ value: string }>("SELECT value FROM system_settings WHERE key = 'default_theme'"),
  ]);
  const systemDefaultTheme =
    themeRow?.value && VALID_THEME_PRESETS.has(themeRow.value) ? themeRow.value : 'light';
  res.json({
    ...portalConfig,
    defaults: {
      isp_name: settings.isp_name || 'Khalifa Network',
      isp_phone: settings.isp_phone || '',
      isp_logo_data_url: settings.isp_logo_data_url || '',
      footer_text: settings.footer_text || '',
      default_theme: systemDefaultTheme,
    },
  });
});

router.put('/billing/portal-settings', requireAuth, requirePermission('settings:manage'), async (req: AuthenticatedRequest, res) => {
  const current = await getPortalConfig();
  const next = normalizePortalConfig(
    { ...current, ...(req.body && typeof req.body === 'object' ? req.body : {}) },
    current.auth_mode
  );

  await upsertSystemSetting(
    'customer_portal_config',
    JSON.stringify(next),
    'Konfigurasi tampilan, pengumuman, fitur, dan keamanan Portal Pelanggan (/portal)'
  );
  await upsertSystemSetting(
    'customer_portal_auth_mode',
    next.auth_mode,
    'Mode login portal pelanggan (pin_or_otp/pin_only/otp_only)'
  );

  await writeAuditLog(
    req,
    'UPDATE_PORTAL_SETTINGS',
    'system_settings',
    'customer_portal_config',
    `Memperbarui konfigurasi Portal Pelanggan (/portal) · mode login: ${next.auth_mode}`
  );
  res.json(next);
});

router.post('/billing/portal-settings/reset', requireAuth, requirePermission('settings:manage'), async (req: AuthenticatedRequest, res) => {
  const next = { ...DEFAULT_PORTAL_CONFIG };
  await upsertSystemSetting(
    'customer_portal_config',
    JSON.stringify(next),
    'Konfigurasi tampilan, pengumuman, fitur, dan keamanan Portal Pelanggan (/portal)'
  );
  await upsertSystemSetting(
    'customer_portal_auth_mode',
    next.auth_mode,
    'Mode login portal pelanggan (pin_or_otp/pin_only/otp_only)'
  );
  await writeAuditLog(
    req,
    'RESET_PORTAL_SETTINGS',
    'system_settings',
    'customer_portal_config',
    'Mengembalikan pengaturan Portal Pelanggan (/portal) ke default'
  );
  res.json(next);
});

export default router;
