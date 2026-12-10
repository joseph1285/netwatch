import net from 'node:net';
import { db } from '../db/index.ts';
import { encryptSecret } from '../crypto.ts';

export type CanonicalImportField =
  | 'customer_code'
  | 'nama'
  | 'area'
  | 'whatsapp'
  | 'alamat'
  | 'paket'
  | 'username_pppoe'
  | 'pppoe_password'
  | 'ip_address'
  | 'mac_address'
  | 'due_day'
  | 'installation_date'
  | 'latitude'
  | 'longitude'
  | 'technician_notes';

export type ImportRowStatus = 'ready' | 'duplicate' | 'invalid' | 'empty' | 'imported';

export interface AnalyzedImportRow {
  rowNumber: number;
  status: ImportRowStatus;
  customer_code: string;
  full_name: string;
  area: string;
  whatsapp_number: string;
  whatsapp_canonical: string;
  address: string;
  package_input: string;
  package_id: number | null;
  package_name: string;
  pppoe_username: string;
  pppoe_password: string;
  ip_address: string;
  mac_address: string;
  due_day: number;
  installation_date: string;
  latitude: number | null;
  longitude: number | null;
  technician_notes: string;
  reason: string;
  duplicateField?: 'customer_code' | 'pppoe_username' | 'whatsapp_number';
  existingCustomer?: { id: number; customer_code: string; full_name: string } | null;
}

export interface ImportAnalysisResult {
  summary: {
    totalRows: number;
    validCount: number;
    duplicateCount: number;
    invalidCount: number;
    emptyCount: number;
    readyCount: number;
  };
  rows: AnalyzedImportRow[];
}

function normalizeHeaderKey(header: string): string {
  return String(header || '')
    .replace(/^\uFEFF/, '')
    .trim()
    .toLowerCase()
    .replace(/[_\-./]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

const BACKEND_ALIAS_MAP: Record<CanonicalImportField, string[]> = {
  nama: [
    'nama',
    'nama pelanggan',
    'nama lengkap',
    'pelanggan',
    'customer name',
    'full name',
    'fullname',
    'name',
    'customer',
    'atas nama',
    'pemilik',
  ],
  customer_code: [
    'customer code',
    'id pelanggan',
    'kode pelanggan',
    'no pelanggan',
    'nomor pelanggan',
    'kode',
    'cid',
    'id',
  ],
  area: ['area', 'wilayah', 'zona', 'zone', 'region', 'kecamatan', 'kelurahan', 'desa', 'blok', 'coverage'],
  whatsapp: [
    'whatsapp',
    'whatsapp number',
    'no wa',
    'nomor wa',
    'no whatsapp',
    'nomor whatsapp',
    'wa',
    'no hp',
    'nomor hp',
    'hp',
    'phone',
    'phone number',
    'telp',
    'no telp',
    'nomor telp',
    'telepon',
    'mobile',
    'kontak',
  ],
  alamat: ['alamat', 'alamat lengkap', 'alamat pasang', 'alamat pemasangan', 'address', 'lokasi', 'street'],
  paket: [
    'paket',
    'nama paket',
    'paket internet',
    'kode paket',
    'package',
    'package name',
    'package code',
    'layanan',
    'plan',
    'bandwith',
    'bandwidth',
    'kecepatan',
    'speed',
  ],
  username_pppoe: [
    'username pppoe',
    'pppoe username',
    'pppoe user',
    'user pppoe',
    'username',
    'pppoe',
    'akun pppoe',
    'id pppoe',
    'pppoe id',
    'secret name',
  ],
  pppoe_password: [
    'pppoe password',
    'password pppoe',
    'pass pppoe',
    'pppoe pass',
    'password',
    'pass',
    'sandi',
    'kata sandi',
    'secret password',
  ],
  ip_address: ['ip address', 'alamat ip', 'ip', 'ip static', 'static ip', 'ip pelanggan', 'remote address'],
  mac_address: ['mac address', 'alamat mac', 'mac', 'caller id'],
  due_day: ['due day', 'jatuh tempo', 'tgl jatuh tempo', 'tanggal jatuh tempo', 'tempo'],
  installation_date: ['installation date', 'tanggal pasang', 'tgl pasang', 'tanggal instalasi', 'tgl instalasi', 'aktif sejak'],
  latitude: ['latitude', 'lat'],
  longitude: ['longitude', 'lng', 'lon', 'long'],
  technician_notes: ['technician notes', 'catatan teknisi', 'catatan', 'notes', 'keterangan', 'ket'],
};

const ALIAS_LOOKUP = new Map<string, CanonicalImportField>();
for (const [field, aliases] of Object.entries(BACKEND_ALIAS_MAP) as Array<[CanonicalImportField, string[]]>) {
  for (const alias of aliases) {
    ALIAS_LOOKUP.set(normalizeHeaderKey(alias), field);
  }
}

function cleanOptionalPlaceholder(val: string): string {
  const s = String(val || '').trim();
  if (!s) return '';
  if (/^(-+|--|n\/a|na|null|none|kosong)$/i.test(s)) return '';
  return s;
}

function isValidIpOrCidr(raw: string): boolean {
  const s = raw.trim();
  if (!s) return true;
  if (net.isIP(s) !== 0) return true;
  const cidrMatch = /^(.+)\/(\d{1,3})$/.exec(s);
  if (!cidrMatch) return false;
  const ipVer = net.isIP(cidrMatch[1]);
  const prefix = Number(cidrMatch[2]);
  if (ipVer === 4) return prefix >= 0 && prefix <= 32;
  if (ipVer === 6) return prefix >= 0 && prefix <= 128;
  return false;
}

export function normalizeWhatsappInput(raw: string): { display: string; canonical: string; valid: boolean; error?: string } {
  const cleanedRaw = cleanOptionalPlaceholder(raw);
  if (!cleanedRaw) {
    return { display: '', canonical: '', valid: true };
  }

  // Handle Excel scientific notation or trailing .0 if user forgot text formatting
  let normalizedText = cleanedRaw;
  if (/^\d+(?:\.\d+)?e\+\d+$/i.test(cleanedRaw)) {
    const num = Number(cleanedRaw);
    if (Number.isFinite(num)) normalizedText = Math.round(num).toString();
  } else if (/^\d+\.0+$/.test(cleanedRaw)) {
    normalizedText = cleanedRaw.replace(/\.0+$/, '');
  }

  if (/[a-zA-Z]/.test(normalizedText)) {
    return {
      display: normalizedText,
      canonical: '',
      valid: false,
      error: `Nomor WhatsApp "${normalizedText}" mengandung huruf/karakter tidak valid`,
    };
  }

  const digits = normalizedText.replace(/[^\d]/g, '');
  if (digits.length < 7 || digits.length > 16) {
    return {
      display: normalizedText,
      canonical: '',
      valid: false,
      error: `Nomor WhatsApp "${normalizedText}" harus 7–16 digit`,
    };
  }

  let canonical = digits;
  if (digits.startsWith('0')) {
    canonical = '62' + digits.slice(1);
  } else if (digits.startsWith('8')) {
    canonical = '62' + digits;
  }

  return {
    display: normalizedText,
    canonical,
    valid: true,
  };
}

function normalizeDateInput(raw: string): { value: string; valid: boolean; error?: string } {
  const s = cleanOptionalPlaceholder(raw);
  if (!s) {
    return { value: new Date().toISOString().slice(0, 10), valid: true };
  }
  if (/^\d{4}-\d{2}-\d{2}$/.test(s)) {
    return { value: s, valid: true };
  }
  const dmy = /^(\d{1,2})[/-](\d{1,2})[/-](\d{4})$/.exec(s);
  if (dmy) {
    const dd = Number(dmy[1]);
    const mm = Number(dmy[2]);
    const yyyy = Number(dmy[3]);
    if (mm >= 1 && mm <= 12 && dd >= 1 && dd <= 31) {
      return {
        value: `${yyyy}-${String(mm).padStart(2, '0')}-${String(dd).padStart(2, '0')}`,
        valid: true,
      };
    }
  }
  // Excel serial date number (approx between 1990 and 2100)
  if (/^\d{5}(?:\.\d+)?$/.test(s)) {
    const serial = Math.floor(Number(s));
    if (serial > 30000 && serial < 80000) {
      const utcMs = (serial - 25569) * 86400 * 1000;
      const d = new Date(utcMs);
      if (!Number.isNaN(d.getTime())) {
        return { value: d.toISOString().slice(0, 10), valid: true };
      }
    }
  }
  return {
    value: new Date().toISOString().slice(0, 10),
    valid: false,
    error: `Format tanggal pasang "${s}" tidak valid (gunakan YYYY-MM-DD atau DD/MM/YYYY)`,
  };
}

function normalizePackageLookupText(s: string): string {
  return String(s || '')
    .trim()
    .toLowerCase()
    .replace(/[\s_\-]+/g, '');
}

function extractMappedRow(
  rawRow: Record<string, unknown>,
  columnMapping?: Record<string, string>
): Record<CanonicalImportField, string> {
  const out: Record<CanonicalImportField, string> = {
    customer_code: '',
    nama: '',
    area: '',
    whatsapp: '',
    alamat: '',
    paket: '',
    username_pppoe: '',
    pppoe_password: '',
    ip_address: '',
    mac_address: '',
    due_day: '',
    installation_date: '',
    latitude: '',
    longitude: '',
    technician_notes: '',
  };

  const hasExplicitMapping =
    columnMapping &&
    typeof columnMapping === 'object' &&
    Object.values(columnMapping).some((v) => Boolean(v && String(v).trim()));

  if (hasExplicitMapping && columnMapping) {
    for (const [sourceCol, targetField] of Object.entries(columnMapping)) {
      if (!targetField) continue;
      if (!(targetField in out)) continue;
      const val = rawRow[sourceCol];
      if (val !== undefined && val !== null) {
        const str = String(val).replace(/\u0000/g, '').trim();
        if (str !== '' && out[targetField as CanonicalImportField] === '') {
          out[targetField as CanonicalImportField] = str;
        }
      }
    }
  }

  // Fallback auto-alias extraction for any unmapped or directly-sent fields
  for (const [key, rawVal] of Object.entries(rawRow)) {
    if (rawVal === undefined || rawVal === null) continue;
    const strVal = String(rawVal).replace(/\u0000/g, '').trim();
    if (strVal === '') continue;

    if (key in out && out[key as CanonicalImportField] === '') {
      out[key as CanonicalImportField] = strVal;
      continue;
    }

    const norm = normalizeHeaderKey(key);
    const canonicalField = ALIAS_LOOKUP.get(norm);
    if (canonicalField && out[canonicalField] === '') {
      out[canonicalField] = strVal;
    }
  }

  return out;
}

export async function analyzeCustomerImportRows(params: {
  rows: Array<Record<string, unknown>>;
  columnMapping?: Record<string, string>;
  fallbackPackageId?: number | null;
  allowFallbackPackageForUnmatched?: boolean;
}): Promise<ImportAnalysisResult> {
  const rawRows = Array.isArray(params.rows) ? params.rows : [];
  const packages = await db.query<{
    id: number;
    name: string;
    code: string;
    download_mbps: number;
    is_archived: number;
  }>('SELECT id, name, code, download_mbps, COALESCE(is_archived, 0) as is_archived FROM packages ORDER BY id ASC');

  const activePackages = packages.filter((p) => !p.is_archived);
  const poolPackages = activePackages.length > 0 ? activePackages : packages;
  const fallbackPkg =
    (params.fallbackPackageId ? poolPackages.find((p) => p.id === Number(params.fallbackPackageId)) : null) ||
    poolPackages[0] ||
    null;

  // Load ALL customer codes (DB constraint is UNIQUE across all rows) + active customers for PPPoE & WhatsApp duplicate detection
  const allCodeRows = await db.query<{ id: number; customer_code: string; full_name: string; is_deleted: number }>(
    'SELECT id, customer_code, full_name, is_deleted FROM customers'
  );
  const existingCodeMap = new Map<string, { id: number; customer_code: string; full_name: string }>();
  for (const c of allCodeRows) {
    if (c.customer_code) {
      existingCodeMap.set(c.customer_code.trim().toUpperCase(), {
        id: c.id,
        customer_code: c.customer_code,
        full_name: c.full_name,
      });
    }
  }

  const activeCustomerRows = await db.query<{
    id: number;
    customer_code: string;
    full_name: string;
    whatsapp_number: string;
    pppoe_username: string | null;
  }>(
    `SELECT c.id, c.customer_code, c.full_name, c.whatsapp_number, cs.pppoe_username
     FROM customers c
     LEFT JOIN customer_services cs ON cs.customer_id = c.id AND cs.is_active = 1
     WHERE c.is_deleted = 0`
  );

  const existingPppoeMap = new Map<string, { id: number; customer_code: string; full_name: string }>();
  const existingWaMap = new Map<string, { id: number; customer_code: string; full_name: string }>();

  for (const c of activeCustomerRows) {
    const ref = { id: c.id, customer_code: c.customer_code, full_name: c.full_name };
    if (c.pppoe_username && c.pppoe_username.trim()) {
      existingPppoeMap.set(c.pppoe_username.trim().toLowerCase(), ref);
    }
    const waNorm = normalizeWhatsappInput(c.whatsapp_number || '');
    if (waNorm.canonical) {
      existingWaMap.set(waNorm.canonical, ref);
    }
  }

  const seenCodes = new Map<string, number>();
  const seenPppoe = new Map<string, number>();
  const seenWa = new Map<string, number>();

  const analyzed: AnalyzedImportRow[] = [];
  let validCount = 0;
  let duplicateCount = 0;
  let invalidCount = 0;
  let emptyCount = 0;

  for (let i = 0; i < rawRows.length; i++) {
    const raw = rawRows[i] && typeof rawRows[i] === 'object' ? rawRows[i] : {};
    const rowNumber = i + 2; // Row 1 = header, Row 2+ = data

    const anyRawCellNonEmpty = Object.values(raw).some((v) => String(v ?? '').trim() !== '');
    const mapped = extractMappedRow(raw, params.columnMapping);
    const anyMappedNonEmpty = Object.values(mapped).some((v) => v !== '');

    if (!anyRawCellNonEmpty && !anyMappedNonEmpty) {
      emptyCount++;
      analyzed.push({
        rowNumber,
        status: 'empty',
        customer_code: '',
        full_name: '',
        area: '',
        whatsapp_number: '',
        whatsapp_canonical: '',
        address: '',
        package_input: '',
        package_id: null,
        package_name: '',
        pppoe_username: '',
        pppoe_password: '',
        ip_address: '',
        mac_address: '',
        due_day: 10,
        installation_date: new Date().toISOString().slice(0, 10),
        latitude: null,
        longitude: null,
        technician_notes: '',
        reason: 'Baris kosong (tidak ada data)',
      });
      continue;
    }

    const errors: string[] = [];
    const fullName = mapped.nama;
    if (!fullName) {
      errors.push('Nama pelanggan wajib diisi');
    }

    const requestedCode = cleanOptionalPlaceholder(mapped.customer_code).toUpperCase();
    const area = cleanOptionalPlaceholder(mapped.area) || 'Umum';
    const address = cleanOptionalPlaceholder(mapped.alamat);
    const pppoeUsername = cleanOptionalPlaceholder(mapped.username_pppoe);
    const pppoePassword = cleanOptionalPlaceholder(mapped.pppoe_password);
    const ipAddress = cleanOptionalPlaceholder(mapped.ip_address);
    const macAddress = cleanOptionalPlaceholder(mapped.mac_address);
    const technicianNotes = cleanOptionalPlaceholder(mapped.technician_notes);

    const wa = normalizeWhatsappInput(mapped.whatsapp);
    if (!wa.valid && wa.error) {
      errors.push(wa.error);
    }

    if (ipAddress && !isValidIpOrCidr(ipAddress)) {
      errors.push(`Format IP address "${ipAddress}" tidak valid`);
    }

    let dueDay = 10;
    const dueRaw = cleanOptionalPlaceholder(mapped.due_day);
    if (dueRaw !== '') {
      const parsedDue = Number(dueRaw);
      if (!Number.isFinite(parsedDue) || parsedDue < 1 || parsedDue > 31) {
        errors.push(`Jatuh tempo "${dueRaw}" harus angka tanggal 1–28`);
      } else {
        dueDay = Math.min(28, Math.max(1, Math.round(parsedDue)));
      }
    }

    const instDate = normalizeDateInput(mapped.installation_date);
    if (!instDate.valid && instDate.error) {
      errors.push(instDate.error);
    }

    let lat: number | null = null;
    let lng: number | null = null;
    const latRaw = cleanOptionalPlaceholder(mapped.latitude);
    const lngRaw = cleanOptionalPlaceholder(mapped.longitude);
    if (latRaw !== '' || lngRaw !== '') {
      const nLat = Number(latRaw);
      const nLng = Number(lngRaw);
      if (
        latRaw === '' ||
        lngRaw === '' ||
        !Number.isFinite(nLat) ||
        !Number.isFinite(nLng) ||
        nLat < -90 ||
        nLat > 90 ||
        nLng < -180 ||
        nLng > 180
      ) {
        errors.push('Koordinat Latitude (-90..90) dan Longitude (-180..180) tidak valid');
      } else {
        lat = nLat;
        lng = nLng;
      }
    }

    // Smart package matching
    let matchedPkg: (typeof poolPackages)[number] | null = null;
    const pkgInput = mapped.paket;
    if (pkgInput) {
      const low = pkgInput.toLowerCase();
      const norm = normalizePackageLookupText(pkgInput);
      matchedPkg =
        poolPackages.find((p) => p.name.toLowerCase() === low || p.code.toLowerCase() === low) ||
        poolPackages.find((p) => normalizePackageLookupText(p.name) === norm || normalizePackageLookupText(p.code) === norm) ||
        null;

      if (!matchedPkg) {
        // Check unambiguous Mbps match e.g. "10 Mbps" or "20M"
        const mbpsMatch = /(\d+)\s*(?:mbps|mb|m)\b/i.exec(pkgInput) || /^(\d+)$/.exec(pkgInput);
        if (mbpsMatch) {
          const speed = Number(mbpsMatch[1]);
          const bySpeed = poolPackages.filter((p) => Number(p.download_mbps) === speed);
          if (bySpeed.length === 1) {
            matchedPkg = bySpeed[0];
          }
        }
      }

      if (!matchedPkg) {
        if (params.allowFallbackPackageForUnmatched && fallbackPkg) {
          matchedPkg = fallbackPkg;
        } else {
          errors.push(`Paket "${pkgInput}" tidak ditemukan di daftar Paket Internet`);
        }
      }
    } else {
      matchedPkg = fallbackPkg;
    }

    if (errors.length > 0) {
      invalidCount++;
      analyzed.push({
        rowNumber,
        status: 'invalid',
        customer_code: requestedCode,
        full_name: fullName,
        area,
        whatsapp_number: wa.display,
        whatsapp_canonical: wa.canonical,
        address,
        package_input: pkgInput,
        package_id: matchedPkg?.id ?? null,
        package_name: matchedPkg?.name || pkgInput || '-',
        pppoe_username: pppoeUsername,
        pppoe_password: pppoePassword,
        ip_address: ipAddress,
        mac_address: macAddress,
        due_day: dueDay,
        installation_date: instDate.value,
        latitude: lat,
        longitude: lng,
        technician_notes: technicianNotes,
        reason: errors.join('; '),
      });
      continue;
    }

    // Duplicate check: 1) ID/Kode Pelanggan, 2) Username PPPoE, 3) Nomor WhatsApp
    let dupReason = '';
    let duplicateField: AnalyzedImportRow['duplicateField'];
    let existingCustomer: AnalyzedImportRow['existingCustomer'] = null;

    if (requestedCode) {
      const dbMatch = existingCodeMap.get(requestedCode);
      const fileRow = seenCodes.get(requestedCode);
      if (dbMatch) {
        duplicateField = 'customer_code';
        existingCustomer = dbMatch;
        dupReason = `ID/Kode pelanggan "${requestedCode}" sudah terdaftar (${dbMatch.full_name})`;
      } else if (fileRow !== undefined) {
        duplicateField = 'customer_code';
        dupReason = `ID/Kode pelanggan "${requestedCode}" duplikat dengan baris ${fileRow} dalam file`;
      }
    }

    if (!dupReason && pppoeUsername) {
      const pppKey = pppoeUsername.toLowerCase();
      const dbMatch = existingPppoeMap.get(pppKey);
      const fileRow = seenPppoe.get(pppKey);
      if (dbMatch) {
        duplicateField = 'pppoe_username';
        existingCustomer = dbMatch;
        dupReason = `Username PPPoE "${pppoeUsername}" sudah terdaftar pada ${dbMatch.full_name} (${dbMatch.customer_code})`;
      } else if (fileRow !== undefined) {
        duplicateField = 'pppoe_username';
        dupReason = `Username PPPoE "${pppoeUsername}" duplikat dengan baris ${fileRow} dalam file`;
      }
    }

    if (!dupReason && wa.canonical) {
      const dbMatch = existingWaMap.get(wa.canonical);
      const fileRow = seenWa.get(wa.canonical);
      if (dbMatch) {
        duplicateField = 'whatsapp_number';
        existingCustomer = dbMatch;
        dupReason = `Nomor WhatsApp "${wa.display}" sudah terdaftar pada ${dbMatch.full_name} (${dbMatch.customer_code})`;
      } else if (fileRow !== undefined) {
        duplicateField = 'whatsapp_number';
        dupReason = `Nomor WhatsApp "${wa.display}" duplikat dengan baris ${fileRow} dalam file`;
      }
    }

    if (dupReason) {
      duplicateCount++;
      analyzed.push({
        rowNumber,
        status: 'duplicate',
        customer_code: requestedCode,
        full_name: fullName,
        area,
        whatsapp_number: wa.display,
        whatsapp_canonical: wa.canonical,
        address,
        package_input: pkgInput,
        package_id: matchedPkg?.id ?? null,
        package_name: matchedPkg?.name || pkgInput || '-',
        pppoe_username: pppoeUsername,
        pppoe_password: pppoePassword,
        ip_address: ipAddress,
        mac_address: macAddress,
        due_day: dueDay,
        installation_date: instDate.value,
        latitude: lat,
        longitude: lng,
        technician_notes: technicianNotes,
        reason: dupReason,
        duplicateField,
        existingCustomer,
      });
      continue;
    }

    if (requestedCode) seenCodes.set(requestedCode, rowNumber);
    if (pppoeUsername) seenPppoe.set(pppoeUsername.toLowerCase(), rowNumber);
    if (wa.canonical) seenWa.set(wa.canonical, rowNumber);

    validCount++;
    analyzed.push({
      rowNumber,
      status: 'ready',
      customer_code: requestedCode,
      full_name: fullName,
      area,
      whatsapp_number: wa.display,
      whatsapp_canonical: wa.canonical,
      address,
      package_input: pkgInput,
      package_id: matchedPkg?.id ?? null,
      package_name: matchedPkg?.name || '-',
      pppoe_username: pppoeUsername,
      pppoe_password: pppoePassword,
      ip_address: ipAddress,
      mac_address: macAddress,
      due_day: dueDay,
      installation_date: instDate.value,
      latitude: lat,
      longitude: lng,
      technician_notes: technicianNotes,
      reason: 'Siap diimpor',
    });
  }

  return {
    summary: {
      totalRows: rawRows.length,
      validCount,
      duplicateCount,
      invalidCount,
      emptyCount,
      readyCount: validCount,
    },
    rows: analyzed,
  };
}

export async function executeCustomerImport(params: {
  rows: Array<Record<string, unknown>>;
  columnMapping?: Record<string, string>;
  fallbackPackageId?: number | null;
  allowFallbackPackageForUnmatched?: boolean;
}): Promise<{
  imported: number;
  skipped: number;
  totalRows: number;
  validCount: number;
  duplicateCount: number;
  invalidCount: number;
  emptyCount: number;
  results: AnalyzedImportRow[];
}> {
  const analysis = await analyzeCustomerImportRows(params);
  const existingCodeRows = await db.query<{ customer_code: string }>('SELECT customer_code FROM customers');
  const usedCodes = new Set(existingCodeRows.map((c) => c.customer_code.trim().toUpperCase()));

  const prefix = `KHL-${new Date().toISOString().slice(2, 7).replace('-', '')}`;
  let seq = 1;
  for (const code of usedCodes) {
    if (code.startsWith(`${prefix}-`)) {
      const tail = Number(code.slice(prefix.length + 1));
      if (Number.isFinite(tail) && tail >= seq) seq = tail + 1;
    }
  }
  const allocateCode = (): string => {
    while (true) {
      const candidate = `${prefix}-${String(seq).padStart(4, '0')}`;
      seq++;
      if (!usedCodes.has(candidate)) {
        usedCodes.add(candidate);
        return candidate;
      }
    }
  };

  let imported = 0;
  let extraFailed = 0;
  const results: AnalyzedImportRow[] = [];

  for (const row of analysis.rows) {
    if (row.status !== 'ready') {
      results.push(row);
      continue;
    }

    const code = row.customer_code ? row.customer_code.toUpperCase() : allocateCode();
    usedCodes.add(code);

    try {
      const insertedId = await db.transaction(async () => {
        const coordStr =
          row.latitude !== null && row.longitude !== null
            ? `${row.latitude.toFixed(6)}, ${row.longitude.toFixed(6)}`
            : '';

        const ins = await db.run(
          `INSERT INTO customers (
            customer_code, full_name, address, area, whatsapp_number, coordinates, technician_notes,
            installation_date, due_day, status, payment_status, connection_status,
            latitude, longitude, whatsapp_opt_in
          ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, 'active', 'paid', 'unknown', $10, $11, 1)`,
          [
            code,
            row.full_name,
            row.address,
            row.area || 'Umum',
            row.whatsapp_number,
            coordStr,
            row.technician_notes,
            row.installation_date,
            row.due_day,
            row.latitude,
            row.longitude,
          ]
        );

        const cid = ins.lastInsertId;
        if (cid) {
          await db.run(
            `INSERT INTO customer_services (
              customer_id, package_id, service_type, pppoe_username, encrypted_pppoe_password,
              ip_address, mac_address, activated_at, is_active
            ) VALUES ($1, $2, 'pppoe', $3, $4, $5, $6, CURRENT_TIMESTAMP, 1)`,
            [
              cid,
              row.package_id,
              row.pppoe_username,
              row.pppoe_password ? encryptSecret(row.pppoe_password) : '',
              row.ip_address,
              row.mac_address,
            ]
          );
        }
        return cid;
      });

      if (insertedId) {
        imported++;
        results.push({
          ...row,
          customer_code: code,
          status: 'imported',
          reason: `Berhasil diimpor dengan kode ${code}`,
        });
      } else {
        extraFailed++;
        results.push({
          ...row,
          customer_code: code,
          status: 'invalid',
          reason: 'Gagal mendapatkan ID pelanggan setelah penyimpanan',
        });
      }
    } catch (err) {
      extraFailed++;
      const errMsg = err instanceof Error ? err.message : 'Gagal menyimpan ke database';
      results.push({
        ...row,
        customer_code: code,
        status: 'invalid',
        reason: `Kesalahan database: ${errMsg}`,
      });
    }
  }

  const invalidCount = analysis.summary.invalidCount + extraFailed;
  const skipped = analysis.summary.duplicateCount + invalidCount + analysis.summary.emptyCount;

  return {
    imported,
    skipped,
    totalRows: analysis.summary.totalRows,
    validCount: analysis.summary.validCount,
    duplicateCount: analysis.summary.duplicateCount,
    invalidCount,
    emptyCount: analysis.summary.emptyCount,
    results,
  };
}
