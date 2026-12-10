import * as XLSX from 'xlsx';

export type ImportTargetField =
  | ''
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

export interface ImportFieldMeta {
  field: Exclude<ImportTargetField, ''>;
  label: string;
  required?: boolean;
  hint: string;
}

export const CUSTOMER_IMPORT_FIELDS: ImportFieldMeta[] = [
  { field: 'nama', label: 'Nama Pelanggan', required: true, hint: 'Wajib diisi (nama / nama_pelanggan / customer_name)' },
  { field: 'area', label: 'Area / Wilayah', hint: 'Default: Umum' },
  { field: 'whatsapp', label: 'Nomor WhatsApp', hint: 'Contoh: 0812xxx / 62812xxx' },
  { field: 'alamat', label: 'Alamat Lengkap', hint: 'Alamat pemasangan / domisili' },
  { field: 'paket', label: 'Paket Internet', hint: 'Nama atau kode paket di master Paket Internet' },
  { field: 'username_pppoe', label: 'Username PPPoE', hint: 'Dipakai untuk pencocokan & cek duplikasi' },
  { field: 'pppoe_password', label: 'Password PPPoE', hint: 'Disimpan terenkripsi lokal (tidak diubah di MikroTik)' },
  { field: 'ip_address', label: 'IP Address', hint: 'Opsional (contoh: 10.10.1.25)' },
  { field: 'customer_code', label: 'ID / Kode Pelanggan', hint: 'Opsional, otomatis dibuat jika kosong' },
  { field: 'mac_address', label: 'MAC Address', hint: 'Opsional (contoh: AA:BB:CC:DD:EE:FF)' },
  { field: 'due_day', label: 'Tanggal Jatuh Tempo', hint: 'Angka 1–28 (default 10)' },
  { field: 'installation_date', label: 'Tanggal Pasang', hint: 'YYYY-MM-DD atau DD/MM/YYYY' },
  { field: 'latitude', label: 'Latitude', hint: 'Opsional (-90..90)' },
  { field: 'longitude', label: 'Longitude', hint: 'Opsional (-180..180)' },
  { field: 'technician_notes', label: 'Catatan Teknisi', hint: 'Opsional' },
];

export function normalizeImportHeader(header: string): string {
  return String(header || '')
    .replace(/^\uFEFF/, '')
    .trim()
    .toLowerCase()
    .replace(/[_\-./]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

const FIELD_ALIAS_MAP: Record<Exclude<ImportTargetField, ''>, string[]> = {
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

const NORMALIZED_ALIAS_LOOKUP = new Map<string, Exclude<ImportTargetField, ''>>();
for (const [field, aliases] of Object.entries(FIELD_ALIAS_MAP) as Array<
  [Exclude<ImportTargetField, ''>, string[]]
>) {
  for (const alias of aliases) {
    NORMALIZED_ALIAS_LOOKUP.set(normalizeImportHeader(alias), field);
  }
}

export function guessImportTargetField(header: string): ImportTargetField {
  const norm = normalizeImportHeader(header);
  if (!norm) return '';
  return NORMALIZED_ALIAS_LOOKUP.get(norm) || '';
}

export interface ParsedSpreadsheetResult {
  fileName: string;
  fileType: 'csv' | 'xlsx';
  detectedDelimiter?: string;
  detectedEncoding?: string;
  headers: string[];
  rawRows: Array<Record<string, string>>;
  autoMapping: Record<string, ImportTargetField>;
}

function decodeCsvBytes(bytes: Uint8Array): { text: string; encoding: string } {
  let hasUtf8Bom = false;
  let startOffset = 0;

  if (bytes.length >= 3 && bytes[0] === 0xef && bytes[1] === 0xbb && bytes[2] === 0xbf) {
    hasUtf8Bom = true;
    startOffset = 3;
  } else if (bytes.length >= 2 && bytes[0] === 0xff && bytes[1] === 0xfe) {
    const decoder = new TextDecoder('utf-16le');
    return { text: decoder.decode(bytes.subarray(2)), encoding: 'UTF-16LE' };
  } else if (bytes.length >= 2 && bytes[0] === 0xfe && bytes[1] === 0xff) {
    const decoder = new TextDecoder('utf-16be');
    return { text: decoder.decode(bytes.subarray(2)), encoding: 'UTF-16BE' };
  }

  const slice = startOffset > 0 ? bytes.subarray(startOffset) : bytes;
  const utf8Text = new TextDecoder('utf-8', { fatal: false }).decode(slice);
  if (utf8Text.includes('\uFFFD')) {
    try {
      const winText = new TextDecoder('windows-1252').decode(slice);
      return { text: winText.replace(/^\uFEFF/, ''), encoding: 'ANSI / Windows-1252' };
    } catch {
      // Fallback to UTF-8 text
    }
  }
  return {
    text: utf8Text.replace(/^\uFEFF/, ''),
    encoding: hasUtf8Bom ? 'UTF-8 BOM' : 'UTF-8',
  };
}

function countDelimiterOutsideQuotes(line: string, delimiter: string): number {
  let count = 0;
  let inQuotes = false;
  for (let i = 0; i < line.length; i++) {
    const ch = line[i];
    if (ch === '"') {
      if (inQuotes && line[i + 1] === '"') {
        i++;
      } else {
        inQuotes = !inQuotes;
      }
    } else if (!inQuotes && ch === delimiter) {
      count++;
    }
  }
  return count;
}

export function detectCsvDelimiter(text: string): string {
  const sampleLines = text
    .split(/\r\n|\n|\r/)
    .map((l) => l.trim())
    .filter((l) => l.length > 0)
    .slice(0, 10);

  if (sampleLines.length === 0) return ',';
  const candidates = [',', ';', '\t', '|'];
  let best = ',';
  let bestScore = -1;

  for (const cand of candidates) {
    const counts = sampleLines.map((line) => countDelimiterOutsideQuotes(line, cand));
    const headerCount = counts[0] || 0;
    if (headerCount === 0) continue;
    const consistentRows = counts.filter((c) => c === headerCount).length;
    const score = headerCount * 10 + consistentRows * 25;
    if (score > bestScore) {
      bestScore = score;
      best = cand;
    }
  }

  return best;
}

export function parseCsvMatrix(text: string, delimiter: string): string[][] {
  const rows: string[][] = [];
  let row: string[] = [];
  let cell = '';
  let inQuotes = false;
  const normalized = text.replace(/^\uFEFF/, '');

  for (let i = 0; i < normalized.length; i++) {
    const ch = normalized[i];

    if (inQuotes) {
      if (ch === '"') {
        if (normalized[i + 1] === '"') {
          cell += '"';
          i++;
        } else {
          inQuotes = false;
        }
      } else {
        cell += ch;
      }
      continue;
    }

    if (ch === '"') {
      inQuotes = true;
      continue;
    }

    if (ch === delimiter) {
      row.push(cell);
      cell = '';
      continue;
    }

    if (ch === '\r') {
      if (normalized[i + 1] === '\n') i++;
      row.push(cell);
      rows.push(row);
      row = [];
      cell = '';
      continue;
    }

    if (ch === '\n') {
      row.push(cell);
      rows.push(row);
      row = [];
      cell = '';
      continue;
    }

    cell += ch;
  }

  if (cell.length > 0 || row.length > 0) {
    row.push(cell);
    rows.push(row);
  }

  return rows;
}

function makeUniqueHeaders(headerCells: unknown[]): string[] {
  const seen = new Map<string, number>();
  return headerCells.map((raw, idx) => {
    const base = String(raw ?? '')
      .replace(/^\uFEFF/, '')
      .trim() || `Kolom_${idx + 1}`;
    const count = (seen.get(base) || 0) + 1;
    seen.set(base, count);
    return count === 1 ? base : `${base} (${count})`;
  });
}

export async function parseCustomerImportFile(file: File): Promise<ParsedSpreadsheetResult> {
  const lower = file.name.toLowerCase();
  const isCsv = lower.endsWith('.csv') || lower.endsWith('.txt') || file.type === 'text/csv';
  const isExcel = lower.endsWith('.xlsx') || lower.endsWith('.xls');

  if (!isCsv && !isExcel) {
    throw new Error('Format file tidak didukung. Gunakan file Excel (.xlsx / .xls) atau CSV (.csv).');
  }

  const buf = await file.arrayBuffer();
  if (buf.byteLength === 0) {
    throw new Error('File kosong (0 byte). Pastikan file berisi header dan data pelanggan.');
  }

  let matrix: unknown[][] = [];
  let detectedDelimiter: string | undefined;
  let detectedEncoding: string | undefined;

  if (isCsv) {
    const bytes = new Uint8Array(buf);
    const decoded = decodeCsvBytes(bytes);
    detectedEncoding = decoded.encoding;
    detectedDelimiter = detectCsvDelimiter(decoded.text);
    matrix = parseCsvMatrix(decoded.text, detectedDelimiter);
  } else {
    try {
      const wb = XLSX.read(buf, { type: 'array', cellDates: false });
      const firstSheetName = wb.SheetNames[0];
      if (!firstSheetName) {
        throw new Error('Workbook Excel tidak memiliki worksheet.');
      }
      const firstSheet = wb.Sheets[firstSheetName];
      matrix = XLSX.utils.sheet_to_json<unknown[]>(firstSheet, {
        header: 1,
        raw: false,
        defval: '',
        blankrows: true,
      });
    } catch (err) {
      throw new Error(
        `File Excel gagal dibaca (${err instanceof Error ? err.message : 'format rusak'}). Coba simpan ulang sebagai .xlsx atau .csv.`
      );
    }
  }

  // Find first non-empty row as header row
  const headerIdx = matrix.findIndex((r) => Array.isArray(r) && r.some((cell) => String(cell ?? '').trim() !== ''));
  if (headerIdx < 0) {
    throw new Error('File tidak berisi baris header atau data apa pun.');
  }

  const rawHeaderRow = matrix[headerIdx] || [];
  // Trim trailing completely empty columns from header
  let lastNonEmptyCol = rawHeaderRow.length - 1;
  while (lastNonEmptyCol >= 0 && String(rawHeaderRow[lastNonEmptyCol] ?? '').trim() === '') {
    lastNonEmptyCol--;
  }
  const trimmedHeaderCells = rawHeaderRow.slice(0, Math.max(1, lastNonEmptyCol + 1));
  const headers = makeUniqueHeaders(trimmedHeaderCells);

  // Remove trailing completely empty rows at EOF (keep internal rows so row numbers match spreadsheet)
  let endIdx = matrix.length - 1;
  while (
    endIdx > headerIdx &&
    (!Array.isArray(matrix[endIdx]) || matrix[endIdx].every((cell) => String(cell ?? '').trim() === ''))
  ) {
    endIdx--;
  }

  if (endIdx <= headerIdx) {
    throw new Error('File hanya memiliki baris header dan belum memiliki baris data pelanggan.');
  }

  const rawRows: Array<Record<string, string>> = [];
  for (let r = headerIdx + 1; r <= endIdx; r++) {
    const cells = Array.isArray(matrix[r]) ? matrix[r] : [];
    const obj: Record<string, string> = {};
    for (let c = 0; c < headers.length; c++) {
      obj[headers[c]] = String(cells[c] ?? '').replace(/\u0000/g, '').trim();
    }
    rawRows.push(obj);
  }

  const autoMapping: Record<string, ImportTargetField> = {};
  const usedTargets = new Set<ImportTargetField>();
  for (const h of headers) {
    const guessed = guessImportTargetField(h);
    if (guessed && !usedTargets.has(guessed)) {
      autoMapping[h] = guessed;
      usedTargets.add(guessed);
    } else {
      autoMapping[h] = '';
    }
  }

  return {
    fileName: file.name,
    fileType: isCsv ? 'csv' : 'xlsx',
    detectedDelimiter: detectedDelimiter === '\t' ? 'Tab (\\t)' : detectedDelimiter,
    detectedEncoding,
    headers,
    rawRows,
    autoMapping,
  };
}

export function buildCustomerImportTemplateCsv(): string {
  const headers = [
    'nama',
    'area',
    'whatsapp',
    'alamat',
    'paket',
    'username_pppoe',
    'pppoe_password',
    'ip_address',
    'kode_pelanggan',
    'jatuh_tempo',
  ];
  const sample = [
    'Budi Santoso',
    'Cluster Melati',
    '081234567890',
    'Jl. Melati No. 12 RT 03/02',
    'Paket Home 10 Mbps',
    'budi.melati@khl',
    'Pass12345',
    '10.10.20.11',
    '',
    '10',
  ];
  return '\uFEFF' + headers.join(',') + '\n' + sample.map((v) => `"${v.replace(/"/g, '""')}"`).join(',') + '\n';
}

export function downloadImportTemplateXlsx(): void {
  const rows = [
    {
      nama: 'Budi Santoso',
      area: 'Cluster Melati',
      whatsapp: '081234567890',
      alamat: 'Jl. Melati No. 12 RT 03/02',
      paket: 'Paket Home 10 Mbps',
      username_pppoe: 'budi.melati@khl',
      pppoe_password: 'Pass12345',
      ip_address: '10.10.20.11',
      kode_pelanggan: '',
      jatuh_tempo: 10,
    },
    {
      nama: 'Siti Rahma',
      area: 'Perum Asri',
      whatsapp: '6285611223344',
      alamat: 'Blok B2 No. 5',
      paket: 'Paket Keluarga 20 Mbps',
      username_pppoe: 'siti.asri@khl',
      pppoe_password: '',
      ip_address: '',
      kode_pelanggan: '',
      jatuh_tempo: 15,
    },
  ];
  const ws = XLSX.utils.json_to_sheet(rows);
  const wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(wb, ws, 'Template_Pelanggan');
  XLSX.writeFile(wb, 'template-import-pelanggan.xlsx');
}

export function downloadImportReportXlsx(
  fileName: string,
  rows: Array<{
    rowNumber: number;
    status: string;
    customer_code: string;
    full_name: string;
    whatsapp_number: string;
    pppoe_username: string;
    package_name: string;
    reason: string;
  }>
): void {
  const formatted = rows.map((r) => ({
    'Baris Excel/CSV': r.rowNumber,
    Status:
      r.status === 'imported'
        ? 'Berhasil Diimpor'
        : r.status === 'ready'
          ? 'Siap Diimpor'
          : r.status === 'duplicate'
            ? 'Duplikat'
            : r.status === 'empty'
              ? 'Baris Kosong'
              : 'Gagal Validasi',
    'Kode Pelanggan': r.customer_code || '-',
    'Nama Pelanggan': r.full_name || '-',
    'No. WhatsApp': r.whatsapp_number || '-',
    'Username PPPoE': r.pppoe_username || '-',
    Paket: r.package_name || '-',
    Keterangan: r.reason || '-',
  }));
  const ws = XLSX.utils.json_to_sheet(formatted);
  const wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(wb, ws, 'Laporan_Import');
  XLSX.writeFile(wb, fileName);
}
