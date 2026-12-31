import type { Server as SocketIOServer } from 'socket.io';
import { db } from '../db/index.ts';
import {
  executeMikrotikIsolation,
  getDefaultActiveRouter,
  runStaticIpAutoSyncTick,
} from './mikrotikBillingAdapter.ts';
import { syncCustomerToRadius } from './radiusAdapter.ts';
import {
  dispatchViaAdapter,
  enqueueWhatsAppMessage,
  getWhatsAppRateConfig,
  isWhatsappCategoryEnabled,
  renderWaTemplate,
} from './whatsappGateway.ts';
import { runGenieAcsAutoSyncTick } from './genieacsClient.ts';
import { runOltAutoSyncTick } from './oltClient.ts';
import { runCustomerOfflineAlertTick } from './customerOfflineNotifier.ts';
import { runScheduledTelegramBackupTick } from './telegramBackup.ts';

let billingIo: SocketIOServer | null = null;
let billingWorkerStarted = false;
let queueProcessing = false;
let lastAutoBillingRunDay = '';
let lastAutoIsolirRunKey = '';
let waBatchSentCount = 0;
const waRecentMinuteTimestamps: number[] = [];

export function formatRupiahServer(amount: number): string {
  const num = Math.round(Number(amount || 0));
  return 'Rp ' + num.toLocaleString('id-ID');
}

export function formatTanggalIndonesiaServer(isoDate: string): string {
  if (!isoDate) return '-';
  const d = new Date(isoDate.length === 10 ? `${isoDate}T00:00:00` : isoDate);
  if (Number.isNaN(d.getTime())) return isoDate;
  return d.toLocaleDateString('id-ID', {
    day: 'numeric',
    month: 'long',
    year: 'numeric',
  });
}

export function formatPeriodeLabel(period: string): string {
  const [y, m] = period.split('-').map(Number);
  if (!y || !m) return period;
  const d = new Date(y, m - 1, 1);
  return d.toLocaleDateString('id-ID', { month: 'long', year: 'numeric' });
}

function roundToUnit(value: number, unit: number): { rounded: number; adjustment: number } {
  if (!unit || unit <= 1) {
    const r = Math.round(value);
    return { rounded: r, adjustment: r - value };
  }
  const rounded = Math.ceil(value / unit) * unit;
  return { rounded, adjustment: rounded - Math.round(value) };
}

export interface BillingSettingsRow {
  id: number;
  auto_generate_enabled: number | boolean;
  generate_day: number;
  due_day: number;
  billing_mode: 'start_of_month' | 'installation_date';
  grace_period_days: number;
  auto_isolir_enabled: number | boolean;
  isolir_hour: string;
  auto_unisolir_enabled: number | boolean;
  unisolir_schedule: string;
  holidays_json: string;
  prorata_enabled: number | boolean;
  installation_fee_default: number;
  late_fee_enabled: number | boolean;
  late_fee_amount: number;
  tax_percent: number;
  rounding_unit: number;
  notify_before_isolir_days: number;
  isp_name: string;
  isp_address: string;
  isp_phone: string;
  isp_email: string;
  isp_logo_data_url: string;
  billing_title: string;
  footer_text: string;
}

export async function getBillingSettings(): Promise<BillingSettingsRow> {
  const row = await db.queryOne<BillingSettingsRow>('SELECT * FROM billing_settings WHERE id = 1');
  if (row) {
    return {
      ...row,
      billing_title: row.billing_title || 'Khalifa Billing',
      footer_text: row.footer_text || `${row.isp_name || 'Khalifa Network'} · Sistem Billing & Monitoring Jaringan`,
    };
  }
  return {
    id: 1,
    auto_generate_enabled: 1,
    generate_day: 1,
    due_day: 10,
    billing_mode: 'start_of_month',
    grace_period_days: 2,
    auto_isolir_enabled: 1,
    isolir_hour: '01:00',
    auto_unisolir_enabled: 1,
    unisolir_schedule: 'realtime',
    holidays_json: '[]',
    prorata_enabled: 1,
    installation_fee_default: 150000,
    late_fee_enabled: 0,
    late_fee_amount: 10000,
    tax_percent: 0,
    rounding_unit: 100,
    notify_before_isolir_days: 2,
    isp_name: 'Khalifa Network',
    isp_address: 'Jl. Telekomunikasi No. 1, Indonesia',
    isp_phone: '0812-0000-0000',
    isp_email: 'billing@khalifanetwork.id',
    isp_logo_data_url: '',
    billing_title: 'Khalifa Billing',
    footer_text: 'Khalifa Network · Sistem Billing & Monitoring Jaringan',
  };
}

function emitBillingUpdate(event: string, payload: unknown = {}): void {
  if (billingIo) {
    billingIo.emit(event, payload);
  }
}

export function getBillingLocalParts(date: Date = new Date()): {
  dateStr: string;
  period: string;
  day: number;
  hhmm: string;
} {
  const timeZone = process.env.BILLING_TZ || process.env.TZ || 'Asia/Jakarta';
  let parts: Intl.DateTimeFormatPart[];
  try {
    parts = new Intl.DateTimeFormat('en-CA', {
      timeZone,
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
      hour12: false,
    }).formatToParts(date);
  } catch {
    parts = new Intl.DateTimeFormat('en-CA', {
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
      hour12: false,
    }).formatToParts(date);
  }
  const get = (t: Intl.DateTimeFormatPartTypes) => parts.find((p) => p.type === t)?.value || '00';
  const y = get('year');
  const m = get('month');
  const d = get('day');
  const rawHour = get('hour');
  const h = rawHour === '24' ? '00' : rawHour;
  const min = get('minute');
  return {
    dateStr: `${y}-${m}-${d}`,
    period: `${y}-${m}`,
    day: Number(d),
    hhmm: `${h}:${min}`,
  };
}

export async function generateInvoicesForPeriod(params: {
  period: string;
  customerId?: number;
  includeInstallationFee?: boolean;
  sendWhatsapp?: boolean;
  actor?: string;
  respectScheduleDay?: boolean;
}): Promise<{
  period: string;
  createdCount: number;
  skippedDuplicate: number;
  skippedFreeOrInactive: number;
  skippedCurrentMonthInstall: number;
  skippedUnpaidPrevious: number;
  totalBilled: number;
  createdInvoiceIds: number[];
}> {
  const settings = await getBillingSettings();
  const [yearNum, monthNum] = params.period.split('-').map(Number);
  if (!yearNum || !monthNum || monthNum < 1 || monthNum > 12) {
    throw new Error('Format periode harus YYYY-MM (contoh: 2026-12)');
  }

  const todayParts = getBillingLocalParts();
  const todayDay = todayParts.day;
  const daysInMonth = new Date(yearNum, monthNum, 0).getDate();

  const customers = await db.query<{
    id: number;
    customer_code: string;
    full_name: string;
    whatsapp_number: string;
    installation_date: string;
    created_at: string | Date | null;
    due_day: number;
    status: string;
    is_free_customer: number | boolean;
    custom_discount: number;
    package_id: number | null;
    package_name: string | null;
    package_price: number | null;
    extra_fee: number | null;
    installation_fee: number | null;
    price_override: number | null;
  }>(
    `SELECT c.id, c.customer_code, c.full_name, c.whatsapp_number, c.installation_date, c.created_at,
            c.due_day, c.status, c.is_free_customer, c.custom_discount,
            cs.package_id, cs.price_override,
            p.name as package_name, p.price as package_price, p.extra_fee, p.installation_fee
     FROM customers c
     LEFT JOIN customer_services cs ON cs.customer_id = c.id AND cs.is_active = 1
     LEFT JOIN packages p ON p.id = cs.package_id
     WHERE c.is_deleted = 0
       AND ($1 IS NULL OR c.id = $1)`,
    [params.customerId ?? null]
  );

  let createdCount = 0;
  let skippedDuplicate = 0;
  let skippedFreeOrInactive = 0;
  let skippedCurrentMonthInstall = 0;
  let skippedUnpaidPrevious = 0;
  let totalBilled = 0;
  const createdInvoiceIds: number[] = [];

  const invoiceTemplateRow = await db.queryOne<{ content: string; is_enabled: number | boolean }>(
    "SELECT content, COALESCE(is_enabled, 1) as is_enabled FROM whatsapp_templates WHERE template_key = 'invoice'"
  );

  for (const cust of customers) {
    if (cust.status === 'inactive' || cust.status === 'suspended' || Boolean(cust.is_free_customer) || !cust.package_id) {
      skippedFreeOrInactive++;
      continue;
    }

    const rawInstallDate = cust.installation_date
      ? String(cust.installation_date).trim()
      : cust.created_at instanceof Date
        ? cust.created_at.toISOString().slice(0, 10)
        : String(cust.created_at || '').trim();
    const installPeriod = /^\d{4}-\d{2}/.test(rawInstallDate) ? rawInstallDate.slice(0, 7) : '';

    // Exclude new customers installed in the same (or future) billing period during bulk/auto generation
    // so they are billed in full starting on the 1st of the following month.
    if (!params.customerId && installPeriod && installPeriod >= params.period) {
      skippedCurrentMonthInstall++;
      continue;
    }

    // Skip customers with unpaid / partial / overdue invoices from earlier periods during bulk/auto generation
    if (!params.customerId) {
      const priorUnpaid = await db.queryOne<{ id: number }>(
        `SELECT id FROM invoices
         WHERE customer_id = $1
           AND is_deleted = 0
           AND billing_period < $2
           AND status IN ('unpaid', 'partial', 'overdue')
           AND remaining_amount > 0
         LIMIT 1`,
        [cust.id, params.period]
      );
      if (priorUnpaid) {
        skippedUnpaidPrevious++;
        continue;
      }
    }

    // If running in automatic installation_date mode, only generate when customer's install day matches today
    if (params.respectScheduleDay && settings.billing_mode === 'installation_date' && cust.installation_date) {
      const instDay = Number(cust.installation_date.slice(8, 10) || 1);
      const targetDay = Math.min(instDay, daysInMonth);
      if (todayDay < targetDay) {
        continue;
      }
    }

    const activePeriodKey = `${cust.id}:${params.period}`;
    const existing = await db.queryOne<{ id: number }>(
      `SELECT id FROM invoices
       WHERE active_period_key = $1 AND is_deleted = 0 AND status != 'cancelled'`,
      [activePeriodKey]
    );
    if (existing) {
      skippedDuplicate++;
      continue;
    }

    const basePrice = Number(cust.price_override ?? cust.package_price ?? 0);
    const extraFee = Number(cust.extra_fee || 0);
    const discount = Math.max(0, Number(cust.custom_discount || 0));

    // Prorata calculation if installed in this same YYYY-MM and prorata_enabled
    let prorataAdjustment = 0;
    let effectivePackagePrice = basePrice;
    if (Boolean(settings.prorata_enabled) && cust.installation_date && cust.installation_date.startsWith(params.period)) {
      const installDay = Math.max(1, Math.min(daysInMonth, Number(cust.installation_date.slice(8, 10) || 1)));
      if (installDay > 1) {
        const remainingDays = Math.max(1, daysInMonth - installDay + 1);
        const prorated = Math.round((basePrice * remainingDays) / daysInMonth);
        prorataAdjustment = prorated - basePrice;
        effectivePackagePrice = basePrice;
      }
    }

    const prevInvCount = await db.queryOne<{ cnt: number }>(
      'SELECT COUNT(*) as cnt FROM invoices WHERE customer_id = $1 AND is_deleted = 0',
      [cust.id]
    );
    const applyInstallFee =
      Boolean(params.includeInstallationFee) && (!prevInvCount || Number(prevInvCount.cnt) === 0)
        ? Number(cust.installation_fee || settings.installation_fee_default || 0)
        : 0;

    const subtotal = Math.max(0, effectivePackagePrice + prorataAdjustment + extraFee + applyInstallFee - discount);
    const taxAmount = settings.tax_percent > 0 ? Math.round((subtotal * Number(settings.tax_percent)) / 100) : 0;
    const rawTotal = subtotal + taxAmount;
    const { rounded: totalAmount, adjustment: roundingAdj } = roundToUnit(rawTotal, Number(settings.rounding_unit || 1));

    const issueDate = todayParts.dateStr;
    const dueDayNum = Math.min(
      daysInMonth,
      Math.max(1, Number(cust.due_day || settings.due_day || 10))
    );
    const dueDate = `${params.period}-${String(dueDayNum).padStart(2, '0')}`;
    const periodCompact = params.period.replace('-', '');
    const invNumber = `INV-${periodCompact}-${String(cust.id).padStart(4, '0')}-${Math.floor(100 + Math.random() * 899)}`;

    const invId = await db.transaction(async () => {
      // Double check inside tx for race safety
      const dupInTx = await db.queryOne<{ id: number }>(
        `SELECT id FROM invoices WHERE active_period_key = $1 AND is_deleted = 0 AND status != 'cancelled'`,
        [activePeriodKey]
      );
      if (dupInTx) return 0;

      // Clear stale cancelled active_period_key if re-generating
      await db.run(
        `UPDATE invoices SET active_period_key = NULL WHERE active_period_key = $1 AND (status = 'cancelled' OR is_deleted = 1)`,
        [activePeriodKey]
      );

      const ins = await db.run(
        `INSERT INTO invoices (
          invoice_number, customer_id, package_id, package_name_snapshot, billing_period,
          active_period_key, issue_date, due_date, package_price, extra_fee, prorata_amount,
          discount_amount, tax_amount, late_fee, rounding_adjustment, total_amount,
          paid_amount, remaining_amount, status, notes, created_by
        ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, 0, $14, $15, 0, $15, 'unpaid', '', $16)`,
        [
          invNumber,
          cust.id,
          cust.package_id,
          cust.package_name || 'Paket Internet',
          params.period,
          activePeriodKey,
          issueDate,
          dueDate,
          effectivePackagePrice,
          extraFee + applyInstallFee,
          prorataAdjustment,
          discount,
          taxAmount,
          roundingAdj,
          totalAmount,
          params.actor || 'system',
        ]
      );

      const newId = ins.lastInsertId;
      await db.run(
        `INSERT INTO invoice_items (invoice_id, description, item_type, qty, unit_price, total_price)
         VALUES ($1, $2, 'subscription', 1, $3, $3)`,
        [newId, `Langganan ${cust.package_name || 'Internet'} (${formatPeriodeLabel(params.period)})`, effectivePackagePrice]
      );
      if (prorataAdjustment !== 0) {
        await db.run(
          `INSERT INTO invoice_items (invoice_id, description, item_type, qty, unit_price, total_price)
           VALUES ($1, 'Penyesuaian Prorata Bulan Pertama', 'prorata', 1, $2, $2)`,
          [newId, prorataAdjustment]
        );
      }
      if (applyInstallFee > 0) {
        await db.run(
          `INSERT INTO invoice_items (invoice_id, description, item_type, qty, unit_price, total_price)
           VALUES ($1, 'Biaya Pemasangan Baru', 'installation', 1, $2, $2)`,
          [newId, applyInstallFee]
        );
      }
      if (extraFee > 0) {
        await db.run(
          `INSERT INTO invoice_items (invoice_id, description, item_type, qty, unit_price, total_price)
           VALUES ($1, 'Biaya Tambahan Paket', 'extra', 1, $2, $2)`,
          [newId, extraFee]
        );
      }
      if (discount > 0) {
        await db.run(
          `INSERT INTO invoice_items (invoice_id, description, item_type, qty, unit_price, total_price)
           VALUES ($1, 'Diskon Pelanggan', 'discount', 1, $2, $2)`,
          [newId, -discount]
        );
      }
      if (taxAmount > 0) {
        await db.run(
          `INSERT INTO invoice_items (invoice_id, description, item_type, qty, unit_price, total_price)
           VALUES ($1, $2, 'tax', 1, $3, $3)`,
          [newId, `PPN (${settings.tax_percent}%)`, taxAmount]
        );
      }

      // Sync customer payment status if unpaid
      await db.run(
        `UPDATE customers SET payment_status = CASE WHEN payment_status = 'overdue' THEN 'overdue' ELSE 'unpaid' END, updated_at = CURRENT_TIMESTAMP WHERE id = $1`,
        [cust.id]
      );

      return newId;
    });

    if (!invId) {
      skippedDuplicate++;
      continue;
    }

    createdCount++;
    totalBilled += totalAmount;
    createdInvoiceIds.push(invId);

    if (
      params.sendWhatsapp &&
      cust.whatsapp_number &&
      invoiceTemplateRow?.content &&
      Number(invoiceTemplateRow.is_enabled ?? 1) !== 0
    ) {
      const msg = renderWaTemplate(invoiceTemplateRow.content, {
        nama_pelanggan: cust.full_name,
        periode: formatPeriodeLabel(params.period),
        nomor_invoice: invNumber,
        nama_paket: cust.package_name || 'Paket Internet',
        total_tagihan: formatRupiahServer(totalAmount),
        tanggal_jatuh_tempo: formatTanggalIndonesiaServer(dueDate),
      });
      await enqueueWhatsAppMessage({
        customerId: cust.id,
        invoiceId: invId,
        phone: cust.whatsapp_number,
        recipientName: cust.full_name,
        templateKey: 'invoice',
        messageBody: msg,
        attachmentType: 'invoice_pdf',
      });
    }
  }

  emitBillingUpdate('billing:updated', { type: 'invoices_generated', period: params.period, createdCount });
  return {
    period: params.period,
    createdCount,
    skippedDuplicate,
    skippedFreeOrInactive,
    skippedCurrentMonthInstall,
    skippedUnpaidPrevious,
    totalBilled,
    createdInvoiceIds,
  };
}

export async function refreshCustomerPaymentStatus(customerId: number): Promise<void> {
  const counts = await db.queryOne<{
    overdue_cnt: number;
    unpaid_cnt: number;
    partial_cnt: number;
  }>(
    `SELECT
       SUM(CASE WHEN status = 'overdue' THEN 1 ELSE 0 END) as overdue_cnt,
       SUM(CASE WHEN status = 'unpaid' THEN 1 ELSE 0 END) as unpaid_cnt,
       SUM(CASE WHEN status = 'partial' THEN 1 ELSE 0 END) as partial_cnt
     FROM invoices
     WHERE customer_id = $1 AND is_deleted = 0 AND status IN ('unpaid', 'partial', 'overdue')`,
    [customerId]
  );

  let nextStatus: 'paid' | 'unpaid' | 'partial' | 'overdue' = 'paid';
  if (Number(counts?.overdue_cnt || 0) > 0) nextStatus = 'overdue';
  else if (Number(counts?.partial_cnt || 0) > 0) nextStatus = 'partial';
  else if (Number(counts?.unpaid_cnt || 0) > 0) nextStatus = 'unpaid';

  await db.run(
    'UPDATE customers SET payment_status = $1, updated_at = CURRENT_TIMESTAMP WHERE id = $2',
    [nextStatus, customerId]
  );
}

export async function tryAutoUnisolateCustomer(
  customerId: number,
  actor: string,
  triggerType: 'auto' | 'manual'
): Promise<{ unisolated: boolean; reason: string; method?: string }> {
  const settings = await getBillingSettings();
  const cust = await db.queryOne<{
    id: number;
    full_name: string;
    whatsapp_number: string;
    status: string;
  }>('SELECT id, full_name, whatsapp_number, status FROM customers WHERE id = $1 AND is_deleted = 0', [customerId]);

  if (!cust) return { unisolated: false, reason: 'Pelanggan tidak ditemukan' };
  if (cust.status !== 'isolated') {
    return { unisolated: false, reason: 'Pelanggan tidak sedang terisolir' };
  }

  if (triggerType === 'auto' && !Boolean(settings.auto_unisolir_enabled)) {
    return { unisolated: false, reason: 'Auto-unisolir dinonaktifkan pada Setting Bill' };
  }

  // CRITICAL BUSINESS RULE:
  // Do NOT open isolation just because one invoice is paid if OTHER isolir-eligible overdue/unpaid past-due invoices still exist!
  const todayStr = new Date().toISOString().slice(0, 10);
  const graceDays = Number(settings.grace_period_days || 0);
  const cutoffDate = new Date(Date.now() - graceDays * 86400000).toISOString().slice(0, 10);

  const blockingInvoices = await db.query<{ id: number; invoice_number: string; due_date: string }>(
    `SELECT id, invoice_number, due_date
     FROM invoices
     WHERE customer_id = $1
       AND is_deleted = 0
       AND status IN ('unpaid', 'partial', 'overdue')
       AND remaining_amount > 0
       AND (status = 'overdue' OR due_date <= $2)`,
    [customerId, cutoffDate <= todayStr ? cutoffDate : todayStr]
  );

  if (triggerType === 'auto' && blockingInvoices.length > 0) {
    return {
      unisolated: false,
      reason: `Masih terdapat ${blockingInvoices.length} tagihan lain yang belum lunas (${blockingInvoices.map((b) => b.invoice_number).join(', ')})`,
    };
  }

  const svc = await db.queryOne<{
    service_id: number;
    router_id: number | null;
    service_type: 'pppoe' | 'hotspot' | 'static_ip';
    pppoe_username: string;
    ip_address: string;
    pre_isolir_profile: string | null;
    mikrotik_profile: string | null;
    radius_group: string | null;
  }>(
    `SELECT cs.id as service_id, cs.router_id, cs.service_type, cs.pppoe_username, cs.ip_address,
            COALESCE(cs.pre_isolir_profile, '') as pre_isolir_profile,
            p.mikrotik_profile, p.radius_group
     FROM customer_services cs
     LEFT JOIN packages p ON p.id = cs.package_id
     WHERE cs.customer_id = $1 AND cs.is_active = 1
     LIMIT 1`,
    [customerId]
  );

  const routerRow = svc?.router_id
    ? await db.queryOne<{
        id: number;
        normal_pppoe_profile: string;
        isolir_pppoe_profile: string;
        isolir_address_list: string;
      }>('SELECT id, normal_pppoe_profile, isolir_pppoe_profile, isolir_address_list FROM routers WHERE id = $1', [
        svc.router_id,
      ])
    : await getDefaultActiveRouter();

  const routerId = routerRow?.id ?? null;
  const serviceType = svc?.service_type || 'pppoe';
  const isolirProfileName = (routerRow?.isolir_pppoe_profile || '').trim();
  const staticListName = (routerRow?.isolir_address_list || 'ISOLIR-STATIC').trim() || 'ISOLIR-STATIC';
  const savedPreIsolirProfile = (svc?.pre_isolir_profile || '').trim();
  const pkgNormalProfile = (svc?.mikrotik_profile || '').trim();
  const routerNormalProfile = (routerRow?.normal_pppoe_profile || '').trim();

  // Priority for PPPoE: customer's captured pre-isolir profile -> package normal profile -> router normal profile -> 'default'
  const resolvedRestoreProfile =
    (savedPreIsolirProfile && savedPreIsolirProfile !== isolirProfileName ? savedPreIsolirProfile : '') ||
    (pkgNormalProfile && pkgNormalProfile !== isolirProfileName ? pkgNormalProfile : '') ||
    (routerNormalProfile && routerNormalProfile !== isolirProfileName ? routerNormalProfile : '') ||
    'default';

  let execOk = true;
  let execMethod = 'database_only';
  let execPreviousProfile =
    serviceType === 'static_ip' ? staticListName : savedPreIsolirProfile ? isolirProfileName || '' : '';
  let execTargetProfile = serviceType === 'static_ip' ? 'active' : resolvedRestoreProfile;
  let execPppoeUsername = svc?.pppoe_username || '';
  const execIpAddress = svc?.ip_address || '';
  let execDetails = 'Status pelanggan diaktifkan kembali';

  if (routerId && svc) {
    const res = await executeMikrotikIsolation({
      action: 'unisolate',
      routerId,
      serviceType,
      pppoeUsername: svc.pppoe_username || '',
      ipAddress: svc.ip_address || '',
      customerId,
      normalProfileOverride: serviceType === 'static_ip' ? undefined : resolvedRestoreProfile,
    });
    execOk = res.ok;
    execMethod = res.method;
    execPreviousProfile = res.previousProfile;
    execTargetProfile = res.targetProfile || (serviceType === 'static_ip' ? 'active' : resolvedRestoreProfile);
    execPppoeUsername = res.pppoeUsername || svc.pppoe_username || '';
    execDetails = res.details;
  }

  if (svc?.pppoe_username && serviceType !== 'static_ip') {
    await syncCustomerToRadius({
      customerId,
      username: svc.pppoe_username,
      groupName: svc.radius_group || resolvedRestoreProfile || 'default',
      ipAddress: svc.ip_address,
      isolated: !execOk,
    });
  }

  await db.run(
    `INSERT INTO isolation_logs (
       customer_id, router_id, service_type, ip_address, pppoe_username, previous_profile, target_profile,
       action, method, trigger_type, status, reason, details, executed_by
     ) VALUES ($1, $2, $3, $4, $5, $6, $7, 'unisolate', $8, $9, $10, $11, $12, $13)`,
    [
      customerId,
      routerId,
      serviceType,
      execIpAddress,
      execPppoeUsername,
      execPreviousProfile,
      execTargetProfile,
      execMethod,
      triggerType,
      execOk ? 'success' : 'failed',
      triggerType === 'auto' ? 'Seluruh tagihan syarat isolir telah lunas' : 'Pembukaan isolir manual oleh admin',
      execDetails,
      actor,
    ]
  );

  if (execOk) {
    if (svc?.service_id && serviceType !== 'static_ip') {
      await db.run(
        `UPDATE customer_services SET pre_isolir_profile = '', updated_at = CURRENT_TIMESTAMP WHERE id = $1`,
        [svc.service_id]
      );
    }
    await db.run(`UPDATE customers SET status = 'active', updated_at = CURRENT_TIMESTAMP WHERE id = $1`, [customerId]);

    if (cust.whatsapp_number) {
      const tpl = await db.queryOne<{ content: string; is_enabled: number | boolean }>(
        "SELECT content, COALESCE(is_enabled, 1) as is_enabled FROM whatsapp_templates WHERE template_key = 'unisolir'"
      );
      if (tpl?.content && Number(tpl.is_enabled ?? 1) !== 0) {
        const msg = renderWaTemplate(tpl.content, { nama_pelanggan: cust.full_name });
        await enqueueWhatsAppMessage({
          customerId,
          phone: cust.whatsapp_number,
          recipientName: cust.full_name,
          templateKey: 'unisolir',
          messageBody: msg,
        });
      }
    }
  }

  emitBillingUpdate('billing:updated', { type: 'unisolated', customerId, ok: execOk });
  return { unisolated: execOk, reason: execDetails, method: execMethod };
}

export async function isolateCustomerNow(params: {
  customerId: number;
  triggerType: 'auto' | 'manual';
  reason: string;
  actor: string;
  invoiceForNotify?: { id: number; invoice_number: string; billing_period: string; total_amount: number; remaining_amount: number } | null;
}): Promise<{ ok: boolean; details: string; rolledBack: boolean; method?: string }> {
  const cust = await db.queryOne<{
    id: number;
    full_name: string;
    whatsapp_number: string;
    status: string;
    isolir_exempt: number | boolean;
    is_free_customer: number | boolean;
  }>('SELECT * FROM customers WHERE id = $1 AND is_deleted = 0', [params.customerId]);

  if (!cust) return { ok: false, details: 'Pelanggan tidak ditemukan', rolledBack: false };
  if (params.triggerType === 'auto' && (Boolean(cust.isolir_exempt) || Boolean(cust.is_free_customer))) {
    return { ok: false, details: 'Pelanggan memiliki pengecualian isolir / pelanggan gratis', rolledBack: false };
  }

  const svc = await db.queryOne<{
    service_id: number;
    router_id: number | null;
    service_type: 'pppoe' | 'hotspot' | 'static_ip';
    pppoe_username: string;
    ip_address: string;
    pre_isolir_profile: string | null;
    mikrotik_profile: string | null;
    mikrotik_isolir_profile: string | null;
  }>(
    `SELECT cs.id as service_id, cs.router_id, cs.service_type, cs.pppoe_username, cs.ip_address,
            COALESCE(cs.pre_isolir_profile, '') as pre_isolir_profile,
            p.mikrotik_profile, p.mikrotik_isolir_profile
     FROM customer_services cs
     LEFT JOIN packages p ON p.id = cs.package_id
     WHERE cs.customer_id = $1 AND cs.is_active = 1
     LIMIT 1`,
    [params.customerId]
  );

  const routerRow = svc?.router_id
    ? await db.queryOne<{
        id: number;
        normal_pppoe_profile: string;
        isolir_pppoe_profile: string;
        isolir_address_list: string;
      }>('SELECT id, normal_pppoe_profile, isolir_pppoe_profile, isolir_address_list FROM routers WHERE id = $1', [
        svc.router_id,
      ])
    : await getDefaultActiveRouter();

  const routerId = routerRow?.id ?? null;
  const serviceType = svc?.service_type || 'pppoe';
  const staticListName = (routerRow?.isolir_address_list || 'ISOLIR-STATIC').trim() || 'ISOLIR-STATIC';
  // Pengaturan Isolir (router.isolir_pppoe_profile) is the unified source of truth for auto & manual PPPoE isolir
  const resolvedIsolirProfile =
    (routerRow?.isolir_pppoe_profile || '').trim() || (svc?.mikrotik_isolir_profile || '').trim();

  let execOk = true;
  let rolledBack = false;
  let execMethod = 'database_only';
  let execPreviousProfile = '';
  let execTargetProfile = serviceType === 'static_ip' ? staticListName : resolvedIsolirProfile;
  let execPppoeUsername = svc?.pppoe_username || '';
  const execIpAddress = svc?.ip_address || '';
  let execDetails = 'Status pelanggan ditandai terisolir (Router belum terhubung)';

  if (routerId && svc) {
    const res = await executeMikrotikIsolation({
      action: 'isolate',
      routerId,
      serviceType,
      pppoeUsername: svc.pppoe_username || '',
      ipAddress: svc.ip_address || '',
      customerId: params.customerId,
      isolirProfileOverride: serviceType === 'static_ip' ? undefined : resolvedIsolirProfile || undefined,
    });
    execOk = res.ok;
    rolledBack = res.rolledBack;
    execMethod = res.method;
    execPreviousProfile = res.previousProfile;
    execTargetProfile = res.targetProfile || (serviceType === 'static_ip' ? staticListName : resolvedIsolirProfile);
    execPppoeUsername = res.pppoeUsername || svc.pppoe_username || '';
    execDetails = res.details;
  }

  if (svc?.pppoe_username && serviceType !== 'static_ip') {
    await syncCustomerToRadius({
      customerId: params.customerId,
      username: svc.pppoe_username,
      groupName: resolvedIsolirProfile || 'ISOLIR',
      ipAddress: svc.ip_address,
      isolated: execOk,
    });
  }

  await db.run(
    `INSERT INTO isolation_logs (
       customer_id, router_id, service_type, ip_address, pppoe_username, previous_profile, target_profile,
       action, method, trigger_type, status, reason, details, executed_by
     ) VALUES ($1, $2, $3, $4, $5, $6, $7, 'isolate', $8, $9, $10, $11, $12, $13)`,
    [
      params.customerId,
      routerId,
      serviceType,
      execIpAddress,
      execPppoeUsername,
      execPreviousProfile,
      execTargetProfile,
      execMethod,
      params.triggerType,
      execOk ? 'success' : rolledBack ? 'rolled_back' : 'failed',
      params.reason,
      execDetails,
      params.actor,
    ]
  );

  if (execOk) {
    // Save customer's original PPPoE profile ONLY when service is PPPoE and it isn't already the isolir profile
    if (svc?.service_id && serviceType === 'pppoe') {
      const existingSaved = (svc.pre_isolir_profile || '').trim();
      const captured = (execPreviousProfile || '').trim();
      if (captured && captured !== execTargetProfile) {
        await db.run(
          `UPDATE customer_services SET pre_isolir_profile = $1, updated_at = CURRENT_TIMESTAMP WHERE id = $2`,
          [captured, svc.service_id]
        );
      } else if (!existingSaved) {
        const fallbackNormal =
          (svc.mikrotik_profile || '').trim() || (routerRow?.normal_pppoe_profile || '').trim();
        if (fallbackNormal && fallbackNormal !== execTargetProfile) {
          await db.run(
            `UPDATE customer_services SET pre_isolir_profile = $1, updated_at = CURRENT_TIMESTAMP WHERE id = $2`,
            [fallbackNormal, svc.service_id]
          );
        }
      }
    }

    await db.run(`UPDATE customers SET status = 'isolated', updated_at = CURRENT_TIMESTAMP WHERE id = $1`, [params.customerId]);

    if (cust.whatsapp_number) {
      const tpl = await db.queryOne<{ content: string; is_enabled: number | boolean }>(
        "SELECT content, COALESCE(is_enabled, 1) as is_enabled FROM whatsapp_templates WHERE template_key = 'isolir'"
      );
      if (tpl?.content && Number(tpl.is_enabled ?? 1) !== 0) {
        const inv = params.invoiceForNotify;
        const msg = renderWaTemplate(tpl.content, {
          nama_pelanggan: cust.full_name,
          periode: inv ? formatPeriodeLabel(inv.billing_period) : formatPeriodeLabel(new Date().toISOString().slice(0, 7)),
          total_tagihan: inv ? formatRupiahServer(inv.remaining_amount || inv.total_amount) : '-',
          nomor_invoice: inv?.invoice_number || '-',
        });
        await enqueueWhatsAppMessage({
          customerId: params.customerId,
          invoiceId: inv?.id ?? null,
          phone: cust.whatsapp_number,
          recipientName: cust.full_name,
          templateKey: 'isolir',
          messageBody: msg,
        });
      }
    }
  }

  emitBillingUpdate('billing:updated', { type: 'isolated', customerId: params.customerId, ok: execOk });
  return { ok: execOk, details: execDetails, rolledBack, method: execMethod };
}

function formatPaymentMethodLabel(method: string): string {
  switch (method) {
    case 'cash':
      return 'Tunai';
    case 'bank_transfer':
      return 'Transfer Bank';
    case 'qris':
      return 'QRIS';
    case 'va':
      return 'Virtual Account';
    case 'dana':
      return 'DANA';
    case 'seabank':
      return 'SeaBank';
    default:
      return 'Manual';
  }
}

export async function enqueuePaymentConfirmationWhatsapp(params: {
  paymentId: number;
  actor?: string;
}): Promise<{ queued: boolean; skippedReason?: string }> {
  try {
    const py = await db.queryOne<{
      id: number;
      payment_number: string;
      customer_id: number;
      payment_method: string;
      amount: number;
      total_paid: number;
      paid_at: string;
      status: string;
      full_name: string;
      whatsapp_number: string;
      whatsapp_opt_in: number;
      package_name: string | null;
    }>(
      `SELECT py.id, py.payment_number, py.customer_id, py.payment_method, py.amount, py.total_paid, py.paid_at, py.status,
              c.full_name, c.whatsapp_number, COALESCE(c.whatsapp_opt_in, 1) as whatsapp_opt_in,
              p.name as package_name
       FROM payments py
       JOIN customers c ON c.id = py.customer_id
       LEFT JOIN customer_services cs ON cs.customer_id = c.id AND cs.is_active = 1
       LEFT JOIN packages p ON p.id = cs.package_id
       WHERE py.id = $1 AND py.is_deleted = 0`,
      [params.paymentId]
    );

    if (!py) {
      return { queued: false, skippedReason: 'Data pembayaran tidak ditemukan' };
    }
    if (py.status !== 'verified') {
      return { queued: false, skippedReason: 'Pembayaran belum berstatus terverifikasi' };
    }
    if (!py.whatsapp_number?.trim()) {
      return { queued: false, skippedReason: 'Nomor WhatsApp pelanggan kosong' };
    }

    const allocs = await db.query<{
      invoice_id: number;
      invoice_number: string;
      billing_period: string;
      remaining_amount: number;
    }>(
      `SELECT i.id as invoice_id, i.invoice_number, i.billing_period, i.remaining_amount
       FROM payment_allocations pa
       JOIN invoices i ON i.id = pa.invoice_id
       WHERE pa.payment_id = $1
       ORDER BY i.id ASC`,
      [py.id]
    );

    const unpaidRow = await db.queryOne<{ total_remaining: number }>(
      `SELECT COALESCE(SUM(remaining_amount), 0) as total_remaining
       FROM invoices
       WHERE customer_id = $1 AND is_deleted = 0 AND status IN ('unpaid', 'partial', 'overdue')`,
      [py.customer_id]
    );

    const settings = await getBillingSettings();
    const sysRows = await db.query<{ key: string; value: string }>(
      `SELECT key, value FROM system_settings WHERE key IN ('wa_cloud_payment_template_name', 'wa_cloud_template_language')`
    );
    const sysMap = new Map(sysRows.map((r) => [r.key, r.value]));
    const metaTemplateName = (sysMap.get('wa_cloud_payment_template_name') || '').trim();
    const metaTemplateLanguage = (sysMap.get('wa_cloud_template_language') || 'id').trim() || 'id';

    const tpl = await db.queryOne<{ title: string; content: string; is_enabled: number | boolean }>(
      "SELECT title, content, COALESCE(is_enabled, 1) as is_enabled FROM whatsapp_templates WHERE template_key = 'payment'"
    );
    if (tpl && Number(tpl.is_enabled ?? 1) === 0) {
      return {
        queued: false,
        skippedReason: `Kategori notifikasi "${tpl.title}" sedang dinonaktifkan (OFF)`,
      };
    }

    const invoiceNumberStr = allocs.length > 0 ? allocs.map((a) => a.invoice_number).join(', ') : py.payment_number;
    const periodeStr =
      allocs.length > 0
        ? formatPeriodeLabel(allocs[0].billing_period)
        : formatPeriodeLabel((py.paid_at || new Date().toISOString().slice(0, 10)).slice(0, 7));
    const packageName = py.package_name || 'Layanan Internet';
    const nominalStr = formatRupiahServer(py.total_paid);
    const tanggalStr = formatTanggalIndonesiaServer(py.paid_at);
    const metodeStr = formatPaymentMethodLabel(py.payment_method);
    const remainingTotal =
      allocs.length > 0
        ? allocs.reduce((acc, a) => acc + Number(a.remaining_amount || 0), 0)
        : Number(unpaidRow?.total_remaining || 0);
    const sisaStr = formatRupiahServer(remainingTotal);
    const businessName = settings.isp_name || 'Khalifa Network';
    const businessContact = settings.isp_phone || settings.isp_email || '-';

    const defaultTemplate = `Yth. {{nama_pelanggan}},

Terima kasih, pembayaran layanan internet {{nama_bisnis}} Anda telah kami terima dan terverifikasi.

Nomor Invoice: {{nomor_invoice}}
Paket Layanan: {{nama_paket}}
Periode: {{periode}}
Nominal Bayar: {{jumlah_pembayaran}}
Tanggal Bayar: {{tanggal_bayar}}
Metode Bayar: {{metode_bayar}}
Sisa Tagihan: {{sisa_tagihan}}
Status: LUNAS

Layanan Anda tetap aktif. Hubungi {{kontak_bisnis}} jika membutuhkan bantuan.`;

    const msgBody = renderWaTemplate(tpl?.content || defaultTemplate, {
      nama_pelanggan: py.full_name,
      nomor_invoice: invoiceNumberStr,
      nama_paket: packageName,
      periode: periodeStr,
      jumlah_pembayaran: nominalStr,
      tanggal_bayar: tanggalStr,
      metode_bayar: metodeStr,
      sisa_tagihan: sisaStr,
      nama_bisnis: businessName,
      kontak_bisnis: businessContact,
    });

    const enq = await enqueueWhatsAppMessage({
      customerId: py.customer_id,
      invoiceId: allocs[0]?.invoice_id ?? null,
      paymentId: py.id,
      idempotencyKey: `payment_receipt:${py.id}`,
      phone: py.whatsapp_number,
      recipientName: py.full_name,
      templateKey: 'payment',
      messageBody: msgBody,
      attachmentType: 'receipt_pdf',
      preventDuplicateToday: false,
      respectCooldown: false,
      respectOptIn: true,
      maxAttempts: 3,
      metaTemplateName,
      metaTemplateLanguage,
      metaTemplateParams: metaTemplateName
        ? [py.full_name, invoiceNumberStr, packageName, nominalStr, tanggalStr, metodeStr]
        : [],
    });

    return { queued: enq.queued, skippedReason: enq.skippedReason };
  } catch (err) {
    console.warn('[WA Payment Confirmation] Gagal antrekan konfirmasi WA (transaksi pembayaran tetap aman):', err);
    return {
      queued: false,
      skippedReason: err instanceof Error ? err.message : 'Gagal antrekan konfirmasi WhatsApp',
    };
  }
}

export async function recordAndVerifyPayment(params: {
  customerId: number;
  invoiceIds?: number[];
  cashAccountId: number;
  paymentMethod: 'cash' | 'bank_transfer' | 'qris' | 'va' | 'dana' | 'seabank' | 'manual';
  amount: number;
  adminFee?: number;
  status?: 'pending' | 'verified';
  submittedByBranchId?: number | null;
  branchShareAmount?: number;
  idempotencyKey?: string;
  proofFileName?: string;
  proofDataUrl?: string;
  notes?: string;
  paidAt?: string;
  sendWhatsapp?: boolean;
  actor: string;
}): Promise<{
  paymentId: number;
  paymentNumber: string;
  branchShareAmount: number;
  hqNetAmount: number;
  allocatedInvoices: Array<{ invoiceId: number; invoiceNumber: string; allocated: number; remaining: number }>;
  unisolirResult: { unisolated: boolean; reason: string } | null;
  waReceipt?: { queued: boolean; skippedReason?: string } | null;
  duplicate?: boolean;
}> {
  const idemKey = params.idempotencyKey?.trim() || null;
  if (idemKey) {
    const existing = await db.queryOne<{
      id: number;
      payment_number: string;
      branch_share_amount: number | null;
      hq_net_amount: number | null;
      total_paid: number;
    }>(
      'SELECT id, payment_number, branch_share_amount, hq_net_amount, total_paid FROM payments WHERE idempotency_key = $1 AND is_deleted = 0',
      [idemKey]
    );
    if (existing) {
      const existingShare = Math.max(0, Number(existing.branch_share_amount || 0));
      const existingHqNet =
        existing.hq_net_amount !== null && existing.hq_net_amount !== undefined
          ? Number(existing.hq_net_amount)
          : Math.max(0, Number(existing.total_paid || 0) - existingShare);
      return {
        paymentId: existing.id,
        paymentNumber: existing.payment_number,
        branchShareAmount: existingShare,
        hqNetAmount: existingHqNet,
        allocatedInvoices: [],
        unisolirResult: null,
        duplicate: true,
      };
    }
  }

  const amount = Math.max(0, Math.round(Number(params.amount || 0)));
  const adminFee = Math.max(0, Math.round(Number(params.adminFee || 0)));
  if (amount <= 0) {
    throw new Error('Nominal pembayaran harus lebih dari Rp 0');
  }

  const totalPaid = amount + adminFee;
  const branchShareAmount = Math.min(totalPaid, Math.max(0, Math.round(Number(params.branchShareAmount || 0))));
  const hqNetAmount = Math.max(0, totalPaid - branchShareAmount);
  const status = params.status || 'verified';
  const paidAt = params.paidAt || new Date().toISOString().slice(0, 10);
  const payNum = `PAY-${paidAt.replace(/-/g, '')}-${Math.floor(1000 + Math.random() * 8999)}`;

  const txResult = await db.transaction(async () => {
    const payIns = await db.run(
      `INSERT INTO payments (
        payment_number, idempotency_key, customer_id, cash_account_id, payment_method,
        amount, admin_fee, total_paid, status, proof_file_name, proof_data_url, notes,
        paid_at, verified_by, verified_at, submitted_by_branch_id, branch_share_amount, hq_net_amount, created_by
      ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15, $16, $17, $18, $19)`,
      [
        payNum,
        idemKey,
        params.customerId,
        params.cashAccountId,
        params.paymentMethod,
        amount,
        adminFee,
        totalPaid,
        status,
        params.proofFileName || '',
        params.proofDataUrl || '',
        params.notes || '',
        paidAt,
        status === 'verified' ? params.actor : '',
        status === 'verified' ? new Date().toISOString() : null,
        params.submittedByBranchId ?? null,
        branchShareAmount,
        hqNetAmount,
        params.actor,
      ]
    );

    const paymentId = payIns.lastInsertId;
    const allocatedInvoices: Array<{ invoiceId: number; invoiceNumber: string; allocated: number; remaining: number; period: string }> = [];

    if (status === 'verified') {
      // Select target invoices (explicit or oldest unpaid/partial/overdue)
      let targetInvoices = await db.query<{
        id: number;
        invoice_number: string;
        billing_period: string;
        total_amount: number;
        paid_amount: number;
        remaining_amount: number;
      }>(
        `SELECT id, invoice_number, billing_period, total_amount, paid_amount, remaining_amount
         FROM invoices
         WHERE customer_id = $1 AND is_deleted = 0 AND status IN ('unpaid', 'partial', 'overdue') AND remaining_amount > 0
         ORDER BY due_date ASC, id ASC`,
        [params.customerId]
      );

      if (params.invoiceIds && params.invoiceIds.length > 0) {
        const allowSet = new Set(params.invoiceIds);
        targetInvoices = targetInvoices.filter((inv) => allowSet.has(inv.id));
      }

      let remainingBudget = amount;
      for (const inv of targetInvoices) {
        if (remainingBudget <= 0) break;
        const alloc = Math.min(remainingBudget, Number(inv.remaining_amount));
        if (alloc <= 0) continue;
        remainingBudget -= alloc;

        const nextPaid = Number(inv.paid_amount) + alloc;
        const nextRem = Math.max(0, Number(inv.total_amount) - nextPaid);
        const nextInvStatus = nextRem === 0 ? 'paid' : 'partial';

        await db.run(
          `INSERT INTO payment_allocations (payment_id, invoice_id, allocated_amount) VALUES ($1, $2, $3)`,
          [paymentId, inv.id, alloc]
        );
        await db.run(
          `UPDATE invoices SET paid_amount = $1, remaining_amount = $2, status = $3, updated_at = CURRENT_TIMESTAMP WHERE id = $4`,
          [nextPaid, nextRem, nextInvStatus, inv.id]
        );
        allocatedInvoices.push({
          invoiceId: inv.id,
          invoiceNumber: inv.invoice_number,
          allocated: alloc,
          remaining: nextRem,
          period: inv.billing_period,
        });
      }

      await db.run(
        'UPDATE cash_accounts SET balance = balance + $1 WHERE id = $2',
        [hqNetAmount, params.cashAccountId]
      );
      await refreshCustomerPaymentStatus(params.customerId);
    }

    return { paymentId, allocatedInvoices };
  });

  let unisolirResult: { unisolated: boolean; reason: string } | null = null;
  let waReceiptResult: { queued: boolean; skippedReason?: string } | null = null;
  if (status === 'verified') {
    if (params.sendWhatsapp !== false) {
      waReceiptResult = await enqueuePaymentConfirmationWhatsapp({
        paymentId: txResult.paymentId,
        actor: params.actor,
      });
    } else {
      waReceiptResult = {
        queued: false,
        skippedReason: 'Pengiriman WhatsApp dinonaktifkan admin untuk transaksi ini',
      };
    }
    unisolirResult = await tryAutoUnisolateCustomer(params.customerId, params.actor, 'auto');
  }

  emitBillingUpdate('billing:updated', {
    type: 'payment_recorded',
    paymentId: txResult.paymentId,
    waReceiptQueued: waReceiptResult?.queued ?? false,
  });
  return {
    paymentId: txResult.paymentId,
    paymentNumber: payNum,
    branchShareAmount,
    hqNetAmount,
    allocatedInvoices: txResult.allocatedInvoices.map(({ period: _p, ...rest }) => rest),
    unisolirResult,
    waReceipt: waReceiptResult,
  };
}

export async function runAutoIsolirCycle(options: {
  manual?: boolean;
  actor?: string;
} = {}): Promise<{
  checked: number;
  isolatedCount: number;
  skippedHoliday: boolean;
  details: string[];
}> {
  const settings = await getBillingSettings();
  const todayStr = getBillingLocalParts().dateStr;

  // Check holidays if automatic run
  if (!options.manual) {
    let holidays: string[] = [];
    try {
      holidays = JSON.parse(settings.holidays_json || '[]');
    } catch {
      holidays = [];
    }
    if (Array.isArray(holidays) && holidays.includes(todayStr)) {
      return {
        checked: 0,
        isolatedCount: 0,
        skippedHoliday: true,
        details: [`Lewati auto-isolir karena ${todayStr} terdaftar sebagai hari libur`],
      };
    }
  }

  // Mark overdue invoices past due_date
  await db.run(
    `UPDATE invoices SET status = 'overdue', updated_at = CURRENT_TIMESTAMP
     WHERE is_deleted = 0 AND status IN ('unpaid', 'partial') AND due_date < $1`,
    [todayStr]
  );

  // Cutoff date = today - grace_period_days
  const graceDays = Math.max(0, Number(settings.grace_period_days || 0));
  const cutoffDate = getBillingLocalParts(new Date(Date.now() - graceDays * 86400000)).dateStr;

  // Pre-isolir reminder notifications
  const preDays = Math.max(0, Number(settings.notify_before_isolir_days || 2));
  const reminderTargetDate = getBillingLocalParts(new Date(Date.now() + preDays * 86400000)).dateStr;
  const preDueRows = await db.query<{
    invoice_id: number;
    invoice_number: string;
    billing_period: string;
    due_date: string;
    remaining_amount: number;
    customer_id: number;
    full_name: string;
    whatsapp_number: string;
  }>(
    `SELECT i.id as invoice_id, i.invoice_number, i.billing_period, i.due_date, i.remaining_amount,
            c.id as customer_id, c.full_name, c.whatsapp_number
     FROM invoices i
     JOIN customers c ON c.id = i.customer_id
     WHERE i.is_deleted = 0 AND c.is_deleted = 0 AND c.status = 'active'
       AND c.isolir_exempt = 0 AND c.is_free_customer = 0
       AND i.status IN ('unpaid', 'partial') AND i.due_date = $1`,
    [reminderTargetDate]
  );

  if (preDueRows.length > 0) {
    const preTpl = await db.queryOne<{ content: string; is_enabled: number | boolean }>(
      "SELECT content, COALESCE(is_enabled, 1) as is_enabled FROM whatsapp_templates WHERE template_key = 'pre_isolir'"
    );
    if (preTpl?.content && Number(preTpl.is_enabled ?? 1) !== 0) {
      for (const row of preDueRows) {
        if (!row.whatsapp_number) continue;
        const msg = renderWaTemplate(preTpl.content, {
          nama_pelanggan: row.full_name,
          periode: formatPeriodeLabel(row.billing_period),
          total_tagihan: formatRupiahServer(row.remaining_amount),
          nomor_invoice: row.invoice_number,
          tanggal_jatuh_tempo: formatTanggalIndonesiaServer(row.due_date),
        });
        await enqueueWhatsAppMessage({
          customerId: row.customer_id,
          invoiceId: row.invoice_id,
          phone: row.whatsapp_number,
          recipientName: row.full_name,
          templateKey: 'pre_isolir',
          messageBody: msg,
        });
      }
    }
  }

  // Eligible customers for isolation
  const candidates = await db.query<{
    customer_id: number;
    full_name: string;
    invoice_id: number;
    invoice_number: string;
    billing_period: string;
    total_amount: number;
    remaining_amount: number;
    due_date: string;
  }>(
    `SELECT c.id as customer_id, c.full_name,
            i.id as invoice_id, i.invoice_number, i.billing_period, i.total_amount, i.remaining_amount, i.due_date
     FROM customers c
     JOIN invoices i ON i.customer_id = c.id
     WHERE c.is_deleted = 0
       AND c.status = 'active'
       AND c.isolir_exempt = 0
       AND c.is_free_customer = 0
       AND (COALESCE(c.isolir_postponed_until, '') = '' OR c.isolir_postponed_until < $2)
       AND i.is_deleted = 0
       AND i.status IN ('unpaid', 'partial', 'overdue')
       AND i.remaining_amount > 0
       AND i.due_date <= $1
     ORDER BY i.due_date ASC`,
    [cutoffDate, todayStr]
  );

  const seenCustomers = new Set<number>();
  let isolatedCount = 0;
  const details: string[] = [];

  for (const cand of candidates) {
    if (seenCustomers.has(cand.customer_id)) continue;
    seenCustomers.add(cand.customer_id);

    await refreshCustomerPaymentStatus(cand.customer_id);
    const res = await isolateCustomerNow({
      customerId: cand.customer_id,
      triggerType: options.manual ? 'manual' : 'auto',
      reason: `Melewati jatuh tempo ${cand.due_date} + masa tenggang ${graceDays} hari (${cand.invoice_number})`,
      actor: options.actor || 'auto-isolir-scheduler',
      invoiceForNotify: {
        id: cand.invoice_id,
        invoice_number: cand.invoice_number,
        billing_period: cand.billing_period,
        total_amount: cand.total_amount,
        remaining_amount: cand.remaining_amount,
      },
    });
    if (res.ok) {
      isolatedCount++;
      details.push(`${cand.full_name}: Diisolir (${cand.invoice_number})`);
    } else {
      details.push(`${cand.full_name}: Gagal isolir - ${res.details}`);
    }
  }

  return {
    checked: seenCustomers.size,
    isolatedCount,
    skippedHoliday: false,
    details,
  };
}

function isWithinSendWindow(hhmmNow: string, startHour: string, endHour: string): boolean {
  const s = startHour || '00:00';
  const e = endHour || '23:59';
  if (s === e) return true;
  if (s < e) {
    return hhmmNow >= s && hhmmNow <= e;
  }
  return hhmmNow >= s || hhmmNow <= e;
}

export async function recoverStuckWhatsAppQueueJobs(): Promise<number> {
  if (queueProcessing) return 0;
  try {
    const stuckJobs = await db.run(
      `UPDATE notification_queue
       SET status = 'pending', scheduled_at = NULL, updated_at = CURRENT_TIMESTAMP
       WHERE status = 'processing'`
    );
    await db.run(
      `UPDATE whatsapp_messages
       SET status = 'queued'
       WHERE status = 'sending'`
    );
    return stuckJobs.changes || 0;
  } catch (err) {
    console.warn('[WA Queue Worker] Stuck-job recovery skipped:', err);
    return 0;
  }
}

export function triggerWhatsAppQueueNow(): void {
  setTimeout(() => {
    void processWhatsAppQueueTick();
  }, 50);
}

async function processWhatsAppQueueTick(): Promise<void> {
  if (queueProcessing) return;
  queueProcessing = true;
  try {
    const rateCfg = await getWhatsAppRateConfig();
    if (rateCfg.queue_paused) return;

    const now = new Date();
    const nowIso = now.toISOString();
    const hhmm = `${String(now.getHours()).padStart(2, '0')}:${String(now.getMinutes()).padStart(2, '0')}`;
    const inSendWindow = isWithinSendWindow(hhmm, rateCfg.send_start_hour, rateCfg.send_end_hour);

    // Prune per-minute sliding window
    const oneMinuteAgo = Date.now() - 60000;
    while (waRecentMinuteTimestamps.length > 0 && waRecentMinuteTimestamps[0] < oneMinuteAgo) {
      waRecentMinuteTimestamps.shift();
    }
    const hitMinuteCap = waRecentMinuteTimestamps.length >= rateCfg.max_per_minute;

    // Check daily & hourly caps from persistent DB
    const todayStartIso = new Date(now.getFullYear(), now.getMonth(), now.getDate()).toISOString();
    const oneHourAgoIso = new Date(Date.now() - 3600000).toISOString();
    const capRow = await db.queryOne<{ daily_sent: number; hour_sent: number }>(
      `SELECT
         SUM(CASE WHEN sent_at >= $1 THEN 1 ELSE 0 END) as daily_sent,
         SUM(CASE WHEN sent_at >= $2 THEN 1 ELSE 0 END) as hour_sent
       FROM whatsapp_messages
       WHERE status = 'sent' AND sent_at IS NOT NULL`,
      [todayStartIso, oneHourAgoIso]
    );
    const hitDailyCap = Number(capRow?.daily_sent || 0) >= rateCfg.daily_cap;
    const hitHourCap = Number(capRow?.hour_sent || 0) >= rateCfg.max_per_hour;
    const canSendRateLimited = inSendWindow && !hitMinuteCap && !hitHourCap && !hitDailyCap;
    const rateLimitedSet = new Set(rateCfg.rate_limited_types);

    // Fetch a window of pending jobs so priority/exempt messages jump ahead of bulk blasts
    const pendingJobs = await db.query<{
      id: number;
      payload_json: string;
      delay_ms: number;
      attempts: number;
    }>(
      `SELECT id, payload_json, delay_ms, attempts
       FROM notification_queue
       WHERE status = 'pending' AND (scheduled_at IS NULL OR scheduled_at <= $1)
       ORDER BY id ASC
       LIMIT 50`,
      [nowIso]
    );
    if (pendingJobs.length === 0) return;

    type MsgRow = {
      id: number;
      recipient_phone: string;
      message_body: string;
      template_key: string;
      status: string;
      retry_count: number;
      max_attempts: number | null;
      meta_template_name: string | null;
    };
    type ParsedPayload = {
      messageId: number;
      metaTemplateName?: string;
      metaTemplateLanguage?: string;
      metaTemplateParams?: string[];
    };

    type SelectedJob = {
      job: (typeof pendingJobs)[number];
      payload: ParsedPayload;
      msg: MsgRow;
      isExempt: boolean;
    };

    let selected: SelectedJob | null = null;
    let firstRateLimitedCandidate: SelectedJob | null = null;

    for (const candidateJob of pendingJobs) {
      let candidatePayload: ParsedPayload;
      try {
        candidatePayload = JSON.parse(candidateJob.payload_json) as ParsedPayload;
      } catch {
        await db.run(
          `UPDATE notification_queue SET status = 'stopped', last_error = 'Invalid payload JSON', updated_at = CURRENT_TIMESTAMP WHERE id = $1`,
          [candidateJob.id]
        );
        continue;
      }

      const candidateMsg = await db.queryOne<MsgRow>(
        'SELECT id, recipient_phone, message_body, template_key, status, retry_count, max_attempts, meta_template_name FROM whatsapp_messages WHERE id = $1',
        [candidatePayload.messageId]
      );

      if (!candidateMsg || candidateMsg.status === 'cancelled') {
        await db.run(
          `UPDATE notification_queue SET status = 'stopped', updated_at = CURRENT_TIMESTAMP WHERE id = $1`,
          [candidateJob.id]
        );
        continue;
      }
      if (candidateMsg.status === 'sent') {
        await db.run(
          `UPDATE notification_queue SET status = 'done', updated_at = CURRENT_TIMESTAMP WHERE id = $1`,
          [candidateJob.id]
        );
        continue;
      }

      const isExempt = !rateLimitedSet.has(candidateMsg.template_key);
      if (isExempt) {
        selected = { job: candidateJob, payload: candidatePayload, msg: candidateMsg, isExempt: true };
        break;
      }
      if (!firstRateLimitedCandidate && canSendRateLimited) {
        firstRateLimitedCandidate = {
          job: candidateJob,
          payload: candidatePayload,
          msg: candidateMsg,
          isExempt: false,
        };
      }
    }

    if (!selected && pendingJobs.length === 50) {
      const seenIds = new Set(pendingJobs.map((j) => j.id));
      const newestJobs = await db.query<{
        id: number;
        payload_json: string;
        delay_ms: number;
        attempts: number;
      }>(
        `SELECT id, payload_json, delay_ms, attempts
         FROM notification_queue
         WHERE status = 'pending' AND (scheduled_at IS NULL OR scheduled_at <= $1)
         ORDER BY id DESC
         LIMIT 50`,
        [nowIso]
      );
      for (const candidateJob of newestJobs) {
        if (seenIds.has(candidateJob.id)) continue;
        let candidatePayload: ParsedPayload;
        try {
          candidatePayload = JSON.parse(candidateJob.payload_json) as ParsedPayload;
        } catch {
          continue;
        }
        const candidateMsg = await db.queryOne<MsgRow>(
          'SELECT id, recipient_phone, message_body, template_key, status, retry_count, max_attempts, meta_template_name FROM whatsapp_messages WHERE id = $1',
          [candidatePayload.messageId]
        );
        if (!candidateMsg || candidateMsg.status === 'cancelled') continue;
        if (!rateLimitedSet.has(candidateMsg.template_key)) {
          selected = { job: candidateJob, payload: candidatePayload, msg: candidateMsg, isExempt: true };
          break;
        }
      }
    }

    if (!selected) {
      selected = firstRateLimitedCandidate;
    }
    if (!selected) return;

    const { job, payload, msg, isExempt } = selected;

    const catStatus = await isWhatsappCategoryEnabled(msg.template_key);
    if (!catStatus.enabled) {
      await db.run(
        `UPDATE whatsapp_messages SET status = 'cancelled', error_message = $1, cancelled_at = CURRENT_TIMESTAMP WHERE id = $2`,
        [`Dibatalkan: Kategori "${catStatus.title || msg.template_key}" dinonaktifkan (OFF)`, msg.id]
      );
      await db.run(
        `UPDATE notification_queue SET status = 'stopped', last_error = $1, updated_at = CURRENT_TIMESTAMP WHERE id = $2`,
        ['Kategori notifikasi dinonaktifkan (OFF)', job.id]
      );
      return;
    }

    await db.run(
      `UPDATE notification_queue SET status = 'processing', updated_at = CURRENT_TIMESTAMP WHERE id = $1`,
      [job.id]
    );

    await db.run(`UPDATE whatsapp_messages SET status = 'sending' WHERE id = $1`, [msg.id]);
    const sendRes = await dispatchViaAdapter({
      phone: msg.recipient_phone,
      message: msg.message_body,
      metaTemplateName: payload.metaTemplateName || msg.meta_template_name || undefined,
      metaTemplateLanguage: payload.metaTemplateLanguage || 'id',
      metaTemplateParams: Array.isArray(payload.metaTemplateParams) ? payload.metaTemplateParams : undefined,
    });

    if (sendRes.ok) {
      const sentIso = new Date().toISOString();
      if (!isExempt) {
        waRecentMinuteTimestamps.push(Date.now());
        waBatchSentCount++;
      }
      await db.run(
        `UPDATE whatsapp_messages SET status = 'sent', error_message = '', sent_at = $1, next_retry_at = NULL WHERE id = $2`,
        [sentIso, msg.id]
      );
      await db.run(
        `UPDATE notification_queue SET status = 'done', last_error = '', updated_at = CURRENT_TIMESTAMP WHERE id = $1`,
        [job.id]
      );
    } else {
      const nextAttempts = Number(job.attempts || 0) + 1;
      const effectiveMaxRetries = Math.max(0, Number(msg.max_attempts ?? rateCfg.max_retries ?? 3));
      const errText = sendRes.error || 'Gagal mengirim pesan';
      if (nextAttempts <= effectiveMaxRetries) {
        const nextRetryIso = new Date(Date.now() + rateCfg.retry_delay_sec * 1000).toISOString();
        await db.run(
          `UPDATE whatsapp_messages SET status = 'queued', error_message = $1, retry_count = $2, next_retry_at = $3 WHERE id = $4`,
          [`Menunggu retry (${nextAttempts}/${effectiveMaxRetries}): ${errText}`, nextAttempts, nextRetryIso, msg.id]
        );
        await db.run(
          `UPDATE notification_queue SET status = 'pending', attempts = $1, last_error = $2, scheduled_at = $3, updated_at = CURRENT_TIMESTAMP WHERE id = $4`,
          [nextAttempts, errText, nextRetryIso, job.id]
        );
      } else {
        await db.run(
          `UPDATE whatsapp_messages SET status = 'failed', error_message = $1, retry_count = $2, next_retry_at = NULL WHERE id = $3`,
          [errText, nextAttempts, msg.id]
        );
        await db.run(
          `UPDATE notification_queue SET status = 'failed', attempts = $1, last_error = $2, updated_at = CURRENT_TIMESTAMP WHERE id = $3`,
          [nextAttempts, errText, job.id]
        );
      }
    }

    emitBillingUpdate('whatsapp:queue_updated', { messageId: msg.id, ok: sendRes.ok });

    // Batch cooldown pause or inter-message throttle delay (exempt priority messages only wait briefly)
    if (isExempt) {
      await new Promise((r) => setTimeout(r, 500));
    } else if (waBatchSentCount >= rateCfg.max_per_batch) {
      waBatchSentCount = 0;
      await new Promise((r) => setTimeout(r, Math.min(60000, Math.max(2000, rateCfg.delay_per_batch_ms))));
    } else {
      const waitMs = Math.min(30000, Math.max(rateCfg.delay_per_message_ms, Number(job.delay_ms || 1500)));
      await new Promise((r) => setTimeout(r, waitMs));
    }
  } catch (err) {
    console.error('[WA Queue Worker] Error:', err);
  } finally {
    queueProcessing = false;
  }
}

async function runScheduledBillingAndIsolirTick(): Promise<void> {
  try {
    const settings = await getBillingSettings();
    const localNow = getBillingLocalParts();
    const todayStr = localNow.dateStr;
    const currentPeriod = localNow.period;
    const currentDay = localNow.day;
    const hhmm = localNow.hhmm;

    // 1. Scheduled Auto Invoice Generation
    if (Boolean(settings.auto_generate_enabled) && lastAutoBillingRunDay !== todayStr) {
      if (
        (settings.billing_mode === 'start_of_month' && currentDay >= Number(settings.generate_day || 1)) ||
        settings.billing_mode === 'installation_date'
      ) {
        lastAutoBillingRunDay = todayStr;
        await generateInvoicesForPeriod({
          period: currentPeriod,
          sendWhatsapp: true,
          actor: 'auto-billing-scheduler',
          respectScheduleDay: true,
        });
      }
    }

    // 2. Scheduled Auto Isolir at configured isolir_hour (e.g. 01:00)
    const isolirHour = settings.isolir_hour || '01:00';
    const isolirRunKey = `${todayStr}:${isolirHour}`;
    if (Boolean(settings.auto_isolir_enabled) && lastAutoIsolirRunKey !== isolirRunKey && hhmm >= isolirHour) {
      lastAutoIsolirRunKey = isolirRunKey;
      await runAutoIsolirCycle({ manual: false, actor: 'auto-isolir-scheduler' });
    }

    // 3. Scheduled GenieACS Auto-Sync (respects auto_sync_enabled & sync_interval_minutes)
    void runGenieAcsAutoSyncTick();

    // 4. Scheduled OLT / PON Auto-Sync (HISFOCUS EPON Web HTTP)
    void runOltAutoSyncTick();

    // 5. Scheduled Telegram Database Backup
    void runScheduledTelegramBackupTick();
  } catch (err) {
    console.error('[Billing Scheduler] Error:', err);
  }
}

export function startBillingWorkers(io: SocketIOServer): void {
  billingIo = io;
  if (billingWorkerStarted) return;
  billingWorkerStarted = true;

  // Recover any WhatsApp queue jobs left stuck in 'processing'/'sending' from a previous restart
  void recoverStuckWhatsAppQueueJobs().then((count) => {
    if (count > 0) {
      console.log(`[WA Queue Worker] Recovered ${count} stuck processing job(s) back to pending.`);
    }
  });

  // WhatsApp queue worker every 2 seconds
  setInterval(() => {
    void processWhatsAppQueueTick();
  }, 2000);

  // Billing & auto-isolir scheduler (initial check after 15s, then every 60 seconds)
  setTimeout(() => {
    void runScheduledBillingAndIsolirTick();
  }, 15000);
  setInterval(() => {
    void runScheduledBillingAndIsolirTick();
  }, 60000);

  // Static IP MikroTik status auto-sync (default every 20s, min 10s)
  const staticSyncSec = Math.max(10, Number(process.env.STATIC_IP_SYNC_INTERVAL_SEC || 20));
  setTimeout(() => {
    void runStaticIpAutoSyncTick().then((updated) => {
      if (updated && billingIo) billingIo.emit('static_ip:updated', { at: new Date().toISOString() });
    });
  }, 5000);
  setInterval(() => {
    void runStaticIpAutoSyncTick().then((updated) => {
      if (updated && billingIo) billingIo.emit('static_ip:updated', { at: new Date().toISOString() });
    });
  }, staticSyncSec * 1000);

  // Customer offline Telegram alerts (PPPoE + IP Static + mass outage detector)
  // Ticker runs every 15s; the function itself enforces check_interval_seconds & in-flight lock.
  setInterval(() => {
    void runCustomerOfflineAlertTick();
  }, 15000);
}
