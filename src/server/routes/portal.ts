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
import { getBillingSettings, triggerWhatsAppQueueNow } from '../billing/billingEngine.ts';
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
import { escapeTelegramHtml, sendTelegramMessageToChannels } from '../engine/notifications.ts';

const ISSUE_CATEGORY_LABELS: Record<string, string> = {
  internet_mati: 'Internet Mati',
  internet_lambat: 'Internet Lambat',
  lampu_los: 'Lampu LOS / Merah',
  wifi_bermasalah: 'WiFi Bermasalah',
  lainnya: 'Lainnya',
};

const VALID_ISSUE_STATUSES = new Set(['open', 'in_progress', 'resolved']);

function generateTicketNumber(): string {
  const now = new Date();
  const y = now.getFullYear();
  const m = String(now.getMonth() + 1).padStart(2, '0');
  const d = String(now.getDate()).padStart(2, '0');
  const rand = crypto.randomInt(1000, 9999);
  return `TIK-${y}${m}${d}-${rand}`;
}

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
  allow_issue_report: boolean;
  issue_report_telegram_enabled: boolean;
  issue_report_whatsapp_enabled: boolean;
  wifi_change_whatsapp_enabled: boolean;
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
  allow_issue_report: true,
  issue_report_telegram_enabled: true,
  issue_report_whatsapp_enabled: true,
  wifi_change_whatsapp_enabled: true,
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
    allow_issue_report: bool('allow_issue_report', DEFAULT_PORTAL_CONFIG.allow_issue_report),
    issue_report_telegram_enabled: bool(
      'issue_report_telegram_enabled',
      DEFAULT_PORTAL_CONFIG.issue_report_telegram_enabled
    ),
    issue_report_whatsapp_enabled: bool(
      'issue_report_whatsapp_enabled',
      DEFAULT_PORTAL_CONFIG.issue_report_whatsapp_enabled
    ),
    wifi_change_whatsapp_enabled: bool(
      'wifi_change_whatsapp_enabled',
      DEFAULT_PORTAL_CONFIG.wifi_change_whatsapp_enabled
    ),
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

  const openIssueRow = portalConfig.allow_issue_report
    ? await db.queryOne<{ cnt: number }>(
        `SELECT COUNT(*) as cnt
         FROM customer_issue_reports
         WHERE customer_id = $1 AND status IN ('open', 'in_progress')`,
        [customerId]
      )
    : null;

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
    openIssueCount: Number(openIssueRow?.cnt || 0),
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
  const ont = await db.queryOne<{ device_id: string; wifi_ssid: string }>(
    "SELECT device_id, COALESCE(wifi_ssid, '') as wifi_ssid FROM genieacs_devices WHERE customer_id = $1 ORDER BY updated_at DESC LIMIT 1",
    [customerId]
  );
  if (!ont) {
    res.status(404).json({ error: 'Perangkat ONT/Router Anda belum tertaut dengan GenieACS. Hubungi admin.' });
    return;
  }

  const previousSsid = String(ont.wifi_ssid || '').trim();
  const ssid = String(req.body?.ssid || '').trim();
  const wifiPassword = req.body?.wifiPassword ? String(req.body.wifiPassword) : undefined;
  const result = await changeGenieAcsWifiCredentials({
    genieacsDeviceId: ont.device_id,
    customerId,
    ssid,
    wifiPassword,
    requestedBy: `customer:${req.customerAuth!.customerCode}`,
  });

  if (result.ok && portalConfig.wifi_change_whatsapp_enabled) {
    try {
      const cust = await db.queryOne<{
        id: number;
        full_name: string;
        whatsapp_number: string;
      }>(
        "SELECT id, COALESCE(full_name, '') as full_name, COALESCE(whatsapp_number, '') as whatsapp_number FROM customers WHERE id = $1 AND is_deleted = 0",
        [customerId]
      );
      if (cust?.whatsapp_number) {
        const settings = await getBillingSettings();
        const brandName = portalConfig.portal_title || settings.isp_name || 'Khalifa Network';
        const ssidChanged = Boolean(ssid && ssid !== previousSsid);
        const passwordChanged = Boolean(wifiPassword && wifiPassword.length > 0);

        const changeLines: string[] = [];
        if (ssidChanged) {
          changeLines.push(`• Nama SSID diperbarui menjadi: *${ssid}*`);
        }
        if (passwordChanged && wifiPassword) {
          changeLines.push(`• Kata sandi telah diperbarui yaitu: *${wifiPassword}*`);
        }
        if (changeLines.length === 0 && ssid) {
          changeLines.push(`• Nama SSID: *${ssid}*`);
        }

        const msgLines = [
          `✅ *Pengaturan WiFi Berhasil Diperbarui*`,
          ``,
          `Halo *${cust.full_name || 'Pelanggan'}*,`,
          `Permintaan perubahan WiFi Anda melalui Portal Pelanggan telah berhasil diproses:`,
          ...changeLines,
          ``,
          `Jika HP/perangkat Anda sempat terputus, silakan sambungkan ulang menggunakan pengaturan WiFi terbaru di atas.`,
          ``,
          `📌 _Catatan: Mohon simpan nomor WhatsApp ini ke kontak Anda agar notifikasi layanan, info WiFi, dan pengingat tagihan selalu masuk dengan lancar._`,
          ``,
          `Terima kasih,\n*${brandName}*`,
        ];

        const contentHash = crypto
          .createHash('sha256')
          .update(`${customerId}|${ssid}|${wifiPassword || ''}|${Math.floor(Date.now() / 60000)}`)
          .digest('hex')
          .slice(0, 12);

        const waRes = await enqueueWhatsAppMessage({
          customerId: cust.id,
          phone: cust.whatsapp_number,
          recipientName: cust.full_name,
          templateKey: 'wifi_credentials_updated',
          idempotencyKey: `wifi-upd-${customerId}-${contentHash}`,
          messageBody: msgLines.join('\n'),
          preventDuplicateToday: false,
          respectCooldown: false,
          respectOptIn: true,
          delayMs: 1000,
        });
        if (waRes.queued) {
          triggerWhatsAppQueueNow();
        }
      }
    } catch (err) {
      console.error('[PortalWiFiWA]', err instanceof Error ? err.message : err);
    }
  }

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

// --- CUSTOMER ISSUE REPORTS (Self-service) ---
router.get('/portal/me/issues', requireCustomerPortalAuth, async (req: CustomerPortalRequest, res) => {
  const portalConfig = await getPortalConfig();
  if (!portalConfig.allow_issue_report) {
    res.status(403).json({ error: 'Fitur Lapor Gangguan sedang dinonaktifkan oleh admin.' });
    return;
  }
  const customerId = req.customerAuth!.customerId;
  const rows = await db.query(
    `SELECT id, ticket_number, category, description, contact_phone, status, admin_reply,
            resolved_at, connection_status_snapshot, ont_status_snapshot, rx_power_snapshot,
            ip_snapshot, created_at, updated_at
     FROM customer_issue_reports
     WHERE customer_id = $1
     ORDER BY id DESC
     LIMIT 50`,
    [customerId]
  );
  res.json({ issues: rows });
});

router.post('/portal/me/issues', requireCustomerPortalAuth, async (req: CustomerPortalRequest, res) => {
  const portalConfig = await getPortalConfig();
  if (!portalConfig.allow_issue_report) {
    res.status(403).json({ error: 'Fitur Lapor Gangguan sedang dinonaktifkan oleh admin.' });
    return;
  }

  const customerId = req.customerAuth!.customerId;
  const rawCategory = String(req.body?.category || 'lainnya').trim();
  const category = Object.prototype.hasOwnProperty.call(ISSUE_CATEGORY_LABELS, rawCategory)
    ? rawCategory
    : 'lainnya';
  const description = String(req.body?.description || '').trim();
  const rawPhone = String(req.body?.contact_phone || '').trim().slice(0, 30);

  if (description.length < 5) {
    res.status(400).json({ error: 'Mohon jelaskan keluhan minimal 5 karakter.' });
    return;
  }
  if (description.length > 1000) {
    res.status(400).json({ error: 'Deskripsi gangguan maksimal 1000 karakter.' });
    return;
  }

  const activeCountRow = await db.queryOne<{ cnt: number }>(
    `SELECT COUNT(*) as cnt
     FROM customer_issue_reports
     WHERE customer_id = $1 AND status IN ('open', 'in_progress')`,
    [customerId]
  );
  if (Number(activeCountRow?.cnt || 0) >= 5) {
    res.status(429).json({
      error: 'Anda masih memiliki 5 laporan gangguan aktif. Mohon tunggu penanganan teknisi terlebih dahulu.',
    });
    return;
  }

  const lastIssue = await db.queryOne<{ created_at: string }>(
    `SELECT created_at FROM customer_issue_reports WHERE customer_id = $1 ORDER BY id DESC LIMIT 1`,
    [customerId]
  );
  if (lastIssue?.created_at) {
    const parsedTs = Date.parse(lastIssue.created_at.includes('T') ? lastIssue.created_at : `${lastIssue.created_at.replace(' ', 'T')}Z`);
    if (Number.isFinite(parsedTs) && Date.now() - parsedTs < 30000) {
      res.status(429).json({
        error: 'Mohon tunggu 30 detik sebelum mengirim laporan gangguan berikutnya.',
      });
      return;
    }
  }

  const customer = await db.queryOne<{
    id: number;
    customer_code: string;
    full_name: string;
    whatsapp_number: string;
    area: string;
    address: string;
    connection_status: string;
    pppoe_username: string | null;
    ip_address: string | null;
  }>(
    `SELECT c.id, c.customer_code, c.full_name, c.whatsapp_number, c.area, c.address,
            c.connection_status, cs.pppoe_username, cs.ip_address
     FROM customers c
     LEFT JOIN customer_services cs ON cs.customer_id = c.id AND cs.is_active = 1
     WHERE c.id = $1 AND c.is_deleted = 0`,
    [customerId]
  );

  if (!customer) {
    res.status(404).json({ error: 'Akun pelanggan tidak ditemukan.' });
    return;
  }

  const ont = await db.queryOne<{
    status: string;
    rx_power: string;
    ip_address: string;
  }>(
    `SELECT status, COALESCE(rx_power, '') as rx_power, COALESCE(ip_address, '') as ip_address
     FROM genieacs_devices
     WHERE customer_id = $1
     ORDER BY updated_at DESC LIMIT 1`,
    [customerId]
  );

  const contactPhone = rawPhone || customer.whatsapp_number || '';
  const connSnapshot = customer.connection_status || 'unknown';
  const ontSnapshot = ont?.status || 'tidak tertaut';
  const rxSnapshot = ont?.rx_power || '';
  const ipSnapshot = customer.ip_address || ont?.ip_address || '';

  let ticketNumber = generateTicketNumber();
  let insertedId = 0;
  for (let attempt = 0; attempt < 5; attempt++) {
    try {
      const insertSql =
        db.engine === 'postgres'
          ? `INSERT INTO customer_issue_reports (
               ticket_number, customer_id, category, description, contact_phone,
               status, connection_status_snapshot, ont_status_snapshot, rx_power_snapshot, ip_snapshot
             ) VALUES ($1,$2,$3,$4,$5,'open',$6,$7,$8,$9) RETURNING id`
          : `INSERT INTO customer_issue_reports (
               ticket_number, customer_id, category, description, contact_phone,
               status, connection_status_snapshot, ont_status_snapshot, rx_power_snapshot, ip_snapshot
             ) VALUES ($1,$2,$3,$4,$5,'open',$6,$7,$8,$9)`;
      const result = await db.run(insertSql, [
        ticketNumber,
        customerId,
        category,
        description,
        contactPhone,
        connSnapshot,
        ontSnapshot,
        rxSnapshot,
        ipSnapshot,
      ]);
      insertedId = result.lastInsertId;
      break;
    } catch {
      ticketNumber = `${generateTicketNumber()}-${crypto.randomInt(10, 99)}`;
    }
  }

  if (!insertedId) {
    res.status(500).json({ error: 'Gagal menyimpan laporan gangguan. Silakan coba lagi.' });
    return;
  }

  let telegramSent = false;
  let telegramError = '';
  if (portalConfig.issue_report_telegram_enabled) {
    const categoryLabel = ISSUE_CATEGORY_LABELS[category] || 'Lainnya';
    const timeLabel = new Intl.DateTimeFormat('id-ID', {
      dateStyle: 'medium',
      timeStyle: 'short',
      timeZone: 'Asia/Jakarta',
    }).format(new Date());

    const htmlLines = [
      `<b>🚨 LAPORAN GANGGUAN PELANGGAN</b>`,
      `Tiket: <code>${escapeTelegramHtml(ticketNumber)}</code>`,
      `Pelanggan: <b>${escapeTelegramHtml(customer.full_name)}</b> (${escapeTelegramHtml(customer.customer_code)})`,
      `Area: ${escapeTelegramHtml(customer.area || '-')}`,
      `Kontak WA: ${escapeTelegramHtml(contactPhone || '-')}`,
      `Kategori: <b>${escapeTelegramHtml(categoryLabel)}</b>`,
      `Keluhan: ${escapeTelegramHtml(description)}`,
      ``,
      `<b>Snapshot Teknis:</b>`,
      `• Koneksi: ${escapeTelegramHtml(connSnapshot)}`,
      customer.pppoe_username ? `• PPPoE: <code>${escapeTelegramHtml(customer.pppoe_username)}</code>` : '',
      `• Status ONT: ${escapeTelegramHtml(ontSnapshot)}`,
      rxSnapshot ? `• RX Power: ${escapeTelegramHtml(rxSnapshot)}` : '',
      ipSnapshot ? `• IP: <code>${escapeTelegramHtml(ipSnapshot)}</code>` : '',
      `• Waktu: ${escapeTelegramHtml(timeLabel)} WIB`,
    ].filter((line, idx, arr) => line !== '' || (idx > 0 && arr[idx - 1] !== ''));

    try {
      const tgResult = await sendTelegramMessageToChannels({
        htmlText: htmlLines.join('\n'),
      });
      telegramSent = tgResult.sentCount > 0;
      if (!telegramSent && tgResult.errors.length > 0) {
        telegramError = tgResult.errors.join('; ').slice(0, 300);
      }
    } catch (err) {
      telegramError = err instanceof Error ? err.message.slice(0, 300) : 'Gagal mengirim notifikasi Telegram';
    }

    await db.run(
      `UPDATE customer_issue_reports SET telegram_sent = $1, telegram_error = $2 WHERE id = $3`,
      [telegramSent ? 1 : 0, telegramError, insertedId]
    );
  }

  const created = await db.queryOne(
    `SELECT id, ticket_number, category, description, contact_phone, status, admin_reply,
            resolved_at, connection_status_snapshot, ont_status_snapshot, rx_power_snapshot,
            ip_snapshot, telegram_sent, created_at, updated_at
     FROM customer_issue_reports
     WHERE id = $1`,
    [insertedId]
  );

  res.status(201).json({
    ok: true,
    issue: created,
    telegramSent,
    message: `Laporan gangguan berhasil dikirim dengan nomor tiket ${ticketNumber}.`,
  });
});

// --- ADMIN ISSUE REPORTS MANAGEMENT ---
router.get('/billing/issue-reports', requireAuth, requirePermission('customers:read'), async (req, res) => {
  const statusFilter = String(req.query.status || '').trim();
  const search = String(req.query.search || '').trim().toLowerCase();

  const conditions: string[] = [];
  const params: unknown[] = [];

  if (statusFilter && VALID_ISSUE_STATUSES.has(statusFilter)) {
    params.push(statusFilter);
    conditions.push(`r.status = $${params.length}`);
  }
  if (search) {
    params.push(`%${search}%`);
    const pIdx = params.length;
    conditions.push(
      `(LOWER(r.ticket_number) LIKE $${pIdx} OR LOWER(r.description) LIKE $${pIdx} OR LOWER(c.full_name) LIKE $${pIdx} OR LOWER(c.customer_code) LIKE $${pIdx} OR LOWER(c.area) LIKE $${pIdx})`
    );
  }

  const whereClause = conditions.length > 0 ? `WHERE ${conditions.join(' AND ')}` : '';
  const rows = await db.query(
    `SELECT r.id, r.ticket_number, r.customer_id, r.category, r.description, r.contact_phone,
            r.status, r.admin_reply, r.resolved_by, r.resolved_at,
            r.connection_status_snapshot, r.ont_status_snapshot, r.rx_power_snapshot, r.ip_snapshot,
            r.telegram_sent, r.telegram_error, r.wa_notify_status, r.wa_notify_message,
            r.created_at, r.updated_at,
            c.customer_code, c.full_name, c.area, c.whatsapp_number, c.address,
            c.connection_status as current_connection_status,
            cs.pppoe_username
     FROM customer_issue_reports r
     INNER JOIN customers c ON c.id = r.customer_id
     LEFT JOIN customer_services cs ON cs.customer_id = c.id AND cs.is_active = 1
     ${whereClause}
     ORDER BY
       CASE r.status WHEN 'open' THEN 0 WHEN 'in_progress' THEN 1 ELSE 2 END ASC,
       r.id DESC
     LIMIT 200`,
    params
  );

  const summary = await db.queryOne<{
    total: number;
    open: number;
    in_progress: number;
    resolved: number;
  }>(
    `SELECT
       COUNT(*) as total,
       SUM(CASE WHEN status = 'open' THEN 1 ELSE 0 END) as open,
       SUM(CASE WHEN status = 'in_progress' THEN 1 ELSE 0 END) as in_progress,
       SUM(CASE WHEN status = 'resolved' THEN 1 ELSE 0 END) as resolved
     FROM customer_issue_reports`
  );

  res.json({
    reports: rows,
    summary: {
      total: Number(summary?.total || 0),
      open: Number(summary?.open || 0),
      in_progress: Number(summary?.in_progress || 0),
      resolved: Number(summary?.resolved || 0),
    },
  });
});

router.put('/billing/issue-reports/:id', requireAuth, requirePermission('customers:write'), async (req: AuthenticatedRequest, res) => {
  const id = Number(req.params.id);
  if (!Number.isFinite(id) || id <= 0) {
    res.status(400).json({ error: 'ID laporan tidak valid' });
    return;
  }

  const existing = await db.queryOne<{
    id: number;
    ticket_number: string;
    customer_id: number;
    category: string;
    status: string;
    admin_reply: string;
    contact_phone: string;
    full_name: string;
    whatsapp_number: string;
  }>(
    `SELECT r.id, r.ticket_number, r.customer_id, r.category, r.status,
            COALESCE(r.admin_reply, '') as admin_reply,
            COALESCE(r.contact_phone, '') as contact_phone,
            c.full_name, COALESCE(c.whatsapp_number, '') as whatsapp_number
     FROM customer_issue_reports r
     INNER JOIN customers c ON c.id = r.customer_id
     WHERE r.id = $1`,
    [id]
  );
  if (!existing) {
    res.status(404).json({ error: 'Laporan gangguan tidak ditemukan' });
    return;
  }

  const rawStatus = String(req.body?.status || existing.status).trim();
  if (!VALID_ISSUE_STATUSES.has(rawStatus)) {
    res.status(400).json({ error: 'Status tidak valid (gunakan open, in_progress, atau resolved)' });
    return;
  }
  const adminReply = String(req.body?.admin_reply ?? '').trim().slice(0, 1000);
  const actor = req.auth?.username || 'admin';
  const statusChanged = rawStatus !== existing.status;
  const replyChanged = adminReply !== String(existing.admin_reply || '').trim();
  const notifyFlag = req.body?.notify_whatsapp !== false;

  if (rawStatus === 'resolved') {
    await db.run(
      `UPDATE customer_issue_reports
       SET status = $1, admin_reply = $2, resolved_by = $3, resolved_at = COALESCE(resolved_at, CURRENT_TIMESTAMP), updated_at = CURRENT_TIMESTAMP
       WHERE id = $4`,
      [rawStatus, adminReply, actor, id]
    );
  } else {
    await db.run(
      `UPDATE customer_issue_reports
       SET status = $1, admin_reply = $2, resolved_by = '', resolved_at = NULL, updated_at = CURRENT_TIMESTAMP
       WHERE id = $3`,
      [rawStatus, adminReply, id]
    );
  }

  // Automatic WhatsApp notification via existing WhatsApp Gateway queue
  let whatsappResult: { queued: boolean; messageId?: number; skippedReason?: string } | null = null;
  const shouldTriggerWa =
    notifyFlag &&
    ((statusChanged && (rawStatus === 'in_progress' || rawStatus === 'resolved')) ||
      (replyChanged && adminReply.length > 0));

  if (shouldTriggerWa) {
    const portalConfig = await getPortalConfig();
    if (!portalConfig.issue_report_whatsapp_enabled) {
      whatsappResult = {
        queued: false,
        skippedReason: 'Notifikasi WhatsApp tindak lanjut gangguan dinonaktifkan di Edit Portal Pelanggan',
      };
    } else {
      const targetPhone = existing.contact_phone || existing.whatsapp_number;
      const settings = await getBillingSettings();
      const brandName = portalConfig.portal_title || settings.isp_name || 'Khalifa Network';
      const categoryLabel = ISSUE_CATEGORY_LABELS[existing.category] || 'Lainnya';
      const statusLabel =
        rawStatus === 'resolved' ? 'Selesai' : rawStatus === 'in_progress' ? 'Diproses' : 'Menunggu';
      const headerLine =
        rawStatus === 'resolved'
          ? `✅ *Update Laporan Gangguan — Selesai*`
          : rawStatus === 'in_progress'
            ? `🛠️ *Update Laporan Gangguan — Diproses*`
            : `ℹ️ *Update Laporan Gangguan — Menunggu*`;

      const msgLines = [
        headerLine,
        ``,
        `Halo *${existing.full_name}*,`,
        `Berikut pembaruan untuk laporan gangguan Anda:`,
        `• No. Tiket: *${existing.ticket_number}*`,
        `• Kategori: ${categoryLabel}`,
        `• Status: *${statusLabel}*`,
      ];
      if (adminReply) {
        msgLines.push(`• Catatan Teknisi: ${adminReply}`);
      }
      if (rawStatus === 'resolved') {
        msgLines.push(``, `Jika kendala masih terjadi, silakan kirim laporan kembali melalui Portal Pelanggan.`);
      } else if (rawStatus === 'in_progress') {
        msgLines.push(``, `Tim teknis kami sedang menangani kendala Anda. Mohon menunggu informasi selanjutnya.`);
      }
      msgLines.push(``, `Terima kasih,\n*${brandName}*`);

      const contentHash = crypto
        .createHash('sha256')
        .update(`${rawStatus}|${adminReply}`)
        .digest('hex')
        .slice(0, 10);

      try {
        whatsappResult = await enqueueWhatsAppMessage({
          customerId: existing.customer_id,
          phone: targetPhone,
          recipientName: existing.full_name,
          templateKey: 'issue_report_update',
          idempotencyKey: `issue-upd-${id}-${contentHash}`,
          messageBody: msgLines.join('\n'),
          preventDuplicateToday: false,
          respectCooldown: false,
          respectOptIn: true,
          delayMs: 1000,
        });
      } catch (err) {
        whatsappResult = {
          queued: false,
          skippedReason: err instanceof Error ? err.message.slice(0, 200) : 'Gagal mengantrekan WhatsApp',
        };
      }
      if (whatsappResult.queued) {
        triggerWhatsAppQueueNow();
      }
    }

    const waStatus = whatsappResult.queued ? 'queued' : 'skipped';
    const waNote = whatsappResult.queued
      ? `Masuk antrean WA (ID #${whatsappResult.messageId ?? '-'})`
      : String(whatsappResult.skippedReason || '').slice(0, 250);
    await db.run(
      `UPDATE customer_issue_reports SET wa_notify_status = $1, wa_notify_message = $2 WHERE id = $3`,
      [waStatus, waNote, id]
    );
  }

  await writeAuditLog(
    req,
    'UPDATE_ISSUE_REPORT',
    'customer_issue_report',
    id,
    `Memperbarui tiket ${existing.ticket_number} -> status: ${rawStatus}${whatsappResult?.queued ? ' · WA antre' : ''}`
  );

  const updated = await db.queryOne('SELECT * FROM customer_issue_reports WHERE id = $1', [id]);
  res.json({ ok: true, report: updated, whatsapp: whatsappResult });
});

router.delete('/billing/issue-reports/:id', requireAuth, requirePermission('customers:write'), async (req: AuthenticatedRequest, res) => {
  const id = Number(req.params.id);
  if (!Number.isFinite(id) || id <= 0) {
    res.status(400).json({ error: 'ID laporan tidak valid' });
    return;
  }
  const existing = await db.queryOne<{ id: number; ticket_number: string }>(
    'SELECT id, ticket_number FROM customer_issue_reports WHERE id = $1',
    [id]
  );
  if (!existing) {
    res.status(404).json({ error: 'Laporan gangguan tidak ditemukan' });
    return;
  }
  await db.run('DELETE FROM customer_issue_reports WHERE id = $1', [id]);
  await writeAuditLog(
    req,
    'DELETE_ISSUE_REPORT',
    'customer_issue_report',
    id,
    `Menghapus laporan gangguan ${existing.ticket_number}`
  );
  res.json({ ok: true });
});

// --- CUSTOMER PORTAL: UPLOAD BUKTI PEMBAYARAN (PENDING VERIFICATION) ---
router.post('/portal/me/payments/proof', requireCustomerPortalAuth, async (req: CustomerPortalRequest, res) => {
  const customerId = req.customerAuth!.customerId;
  const b = req.body || {};

  const amount = Math.round(Number(b.amount || 0));
  if (!Number.isFinite(amount) || amount <= 0) {
    res.status(400).json({ error: 'Nominal transfer harus lebih dari Rp 0' });
    return;
  }

  const proofDataUrl = String(b.proofDataUrl || '').trim();
  const proofFileName = String(b.proofFileName || 'bukti-transfer.jpg').trim().slice(0, 120);
  if (!proofDataUrl || !/^data:image\/(png|jpeg|jpg|webp|gif);base64,/i.test(proofDataUrl)) {
    res.status(400).json({ error: 'Upload bukti pembayaran berupa gambar (PNG/JPG/WEBP) wajib dilampirkan' });
    return;
  }
  if (proofDataUrl.length > 3_500_000) {
    res.status(400).json({ error: 'Ukuran gambar maksimal 2.5 MB' });
    return;
  }

  const paymentMethod = ['bank_transfer', 'qris', 'va', 'dana', 'seabank', 'cash', 'manual'].includes(b.paymentMethod)
    ? String(b.paymentMethod)
    : 'bank_transfer';

  let cashAccountId = Number(b.cashAccountId || 0);
  if (cashAccountId > 0) {
    const acc = await db.queryOne<{ id: number }>(
      'SELECT id FROM cash_accounts WHERE id = $1 AND is_active = 1 AND COALESCE(is_archived, 0) = 0',
      [cashAccountId]
    );
    if (!acc) cashAccountId = 0;
  }
  if (!cashAccountId) {
    const defAcc = await db.queryOne<{ id: number }>(
      `SELECT id FROM cash_accounts WHERE is_active = 1 AND COALESCE(is_archived, 0) = 0
       ORDER BY COALESCE(is_default, 0) DESC, id ASC LIMIT 1`
    );
    if (!defAcc) {
      res.status(400).json({ error: 'Belum ada rekening pembayaran aktif' });
      return;
    }
    cashAccountId = defAcc.id;
  }

  const cust = await db.queryOne<{
    id: number;
    full_name: string;
    customer_code: string;
    customer_category: string;
    reseller_share_amount: number;
  }>(
    `SELECT id, full_name, customer_code,
            COALESCE(customer_category, 'utama') as customer_category,
            COALESCE(reseller_share_amount, 0) as reseller_share_amount
     FROM customers WHERE id = $1 AND is_deleted = 0`,
    [customerId]
  );
  if (!cust) {
    res.status(404).json({ error: 'Pelanggan tidak ditemukan' });
    return;
  }

  const resellerShare =
    cust.customer_category === 'reseller'
      ? Math.min(amount, Math.max(0, Math.round(Number(cust.reseller_share_amount || 0))))
      : 0;
  const hqNet = Math.max(0, amount - resellerShare);
  const paidAt = /^\d{4}-\d{2}-\d{2}$/.test(String(b.paidAt || ''))
    ? String(b.paidAt)
    : new Date().toISOString().slice(0, 10);
  const notes = String(b.notes || 'Upload bukti transfer dari Portal Pelanggan').trim().slice(0, 400);
  const payNum = `PAY-PRT-${new Date().toISOString().slice(0, 10).replace(/-/g, '')}-${Date.now().toString(36).toUpperCase().slice(-5)}`;

  const ins = await db.run(
    `INSERT INTO payments (
       payment_number, customer_id, cash_account_id, payment_method,
       amount, admin_fee, total_paid, branch_share_amount, hq_net_amount,
       status, proof_file_name, proof_data_url, notes, paid_at, created_by
     ) VALUES ($1,$2,$3,$4,$5,0,$5,$6,$7,'pending',$8,$9,$10,$11,$12)`,
    [
      payNum,
      customerId,
      cashAccountId,
      paymentMethod,
      amount,
      resellerShare,
      hqNet,
      proofFileName,
      proofDataUrl,
      notes,
      paidAt,
      `customer:${cust.customer_code}`,
    ]
  );

  try {
    await sendTelegramMessageToChannels({
      htmlText: [
        `💸 <b>BUKTI PEMBAYARAN BARU (PORTAL)</b>`,
        `<b>Pelanggan:</b> ${escapeTelegramHtml(cust.full_name)} (${escapeTelegramHtml(cust.customer_code)})`,
        `<b>No. Ref:</b> <code>${escapeTelegramHtml(payNum)}</code>`,
        `<b>Nominal:</b> Rp ${amount.toLocaleString('id-ID')}`,
        `<b>Metode:</b> ${escapeTelegramHtml(paymentMethod.toUpperCase())}`,
        `<i>Menunggu verifikasi admin di menu Pembayaran.</i>`,
      ].join('\n'),
    });
  } catch {
    // non-fatal telegram notify error
  }

  res.status(201).json({
    ok: true,
    paymentId: ins.lastInsertId,
    paymentNumber: payNum,
    message: `Bukti pembayaran (${payNum}) berhasil dikirim dan menunggu verifikasi admin.`,
  });
});


export default router;
