import React, { useMemo, useRef, useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import {
  AlertTriangle,
  ArrowLeft,
  ArrowRight,
  CheckCircle2,
  Download,
  FileSpreadsheet,
  Loader2,
  RefreshCw,
  Upload,
  XCircle,
} from 'lucide-react';
import { apiFetch } from '../../lib/api';
import { exportRowsToCsv } from '../../lib/billingFormat';
import {
  buildCustomerImportTemplateCsv,
  CUSTOMER_IMPORT_FIELDS,
  downloadImportReportXlsx,
  downloadImportTemplateXlsx,
  parseCustomerImportFile,
  type ImportTargetField,
  type ParsedSpreadsheetResult,
} from '../../lib/customerImport';
import { Button, Modal, useToast } from '../ui';

interface PackageOption {
  id: number;
  name: string;
  code: string;
  price: number;
  is_archived?: number | boolean;
}

interface AnalyzedRow {
  rowNumber: number;
  status: 'ready' | 'duplicate' | 'invalid' | 'empty' | 'imported';
  customer_code: string;
  full_name: string;
  area: string;
  whatsapp_number: string;
  address: string;
  package_input: string;
  package_id: number | null;
  package_name: string;
  pppoe_username: string;
  ip_address: string;
  reason: string;
  duplicateField?: string;
}

interface PreviewResponse {
  summary: {
    totalRows: number;
    validCount: number;
    duplicateCount: number;
    invalidCount: number;
    emptyCount: number;
    readyCount: number;
  };
  rows: AnalyzedRow[];
}

interface ImportExecutionResponse {
  imported: number;
  skipped: number;
  totalRows: number;
  validCount: number;
  duplicateCount: number;
  invalidCount: number;
  emptyCount: number;
  results: AnalyzedRow[];
}

interface Props {
  open: boolean;
  onClose: () => void;
  packages: PackageOption[];
}

type WizardStep = 'upload' | 'mapping' | 'preview' | 'importing' | 'report';
type PreviewFilter = 'all' | 'ready' | 'duplicate' | 'invalid';

export const CustomerImportModal: React.FC<Props> = ({ open, onClose, packages }) => {
  const queryClient = useQueryClient();
  const { toast } = useToast();
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  const [step, setStep] = useState<WizardStep>('upload');
  const [parseError, setParseError] = useState('');
  const [parsedFile, setParsedFile] = useState<ParsedSpreadsheetResult | null>(null);
  const [columnMapping, setColumnMapping] = useState<Record<string, ImportTargetField>>({});
  const [fallbackPackageId, setFallbackPackageId] = useState<string>('');
  const [allowFallbackUnmatched, setAllowFallbackUnmatched] = useState(false);

  const [previewLoading, setPreviewLoading] = useState(false);
  const [previewData, setPreviewData] = useState<PreviewResponse | null>(null);
  const [previewFilter, setPreviewFilter] = useState<PreviewFilter>('all');

  const [importProgress, setImportProgress] = useState(0);
  const [importResult, setImportResult] = useState<ImportExecutionResponse | null>(null);

  const activePackages = useMemo(
    () => packages.filter((p) => !p.is_archived),
    [packages]
  );

  const resetModalState = () => {
    setStep('upload');
    setParseError('');
    setParsedFile(null);
    setColumnMapping({});
    setPreviewData(null);
    setPreviewFilter('all');
    setImportProgress(0);
    setImportResult(null);
    if (fileInputRef.current) fileInputRef.current.value = '';
  };

  const handleClose = () => {
    if (step === 'importing') return;
    resetModalState();
    onClose();
  };

  const handleDownloadTemplateCsv = () => {
    const csv = buildCustomerImportTemplateCsv();
    const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = 'template-import-pelanggan.csv';
    document.body.appendChild(a);
    a.click();
    a.remove();
    URL.revokeObjectURL(url);
  };

  const handleFileSelected = async (file: File | undefined) => {
    if (!file) return;
    setParseError('');
    try {
      const parsed = await parseCustomerImportFile(file);
      setParsedFile(parsed);
      setColumnMapping(parsed.autoMapping);
      setPreviewData(null);
      setImportResult(null);
      if (!fallbackPackageId && activePackages[0]) {
        setFallbackPackageId(String(activePackages[0].id));
      }
      setStep('mapping');
    } catch (err) {
      setParseError(err instanceof Error ? err.message : 'Gagal membaca file Excel/CSV');
    }
  };

  const mappingDuplicates = useMemo(() => {
    const counts = new Map<string, number>();
    for (const target of Object.values(columnMapping)) {
      if (!target) continue;
      counts.set(target, (counts.get(target) || 0) + 1);
    }
    return Array.from(counts.entries())
      .filter(([, count]) => count > 1)
      .map(([field]) => field);
  }, [columnMapping]);

  const hasNamaMapped = useMemo(
    () => Object.values(columnMapping).includes('nama'),
    [columnMapping]
  );

  const runPreview = async () => {
    if (!parsedFile) return;
    if (!hasNamaMapped) {
      setParseError('Kolom "Nama Pelanggan" wajib dipetakan sebelum preview.');
      return;
    }
    if (mappingDuplicates.length > 0) {
      setParseError(`Ada target kolom yang dipetakan lebih dari satu kali (${mappingDuplicates.join(', ')}).`);
      return;
    }

    setParseError('');
    setPreviewLoading(true);
    try {
      const res = await apiFetch<PreviewResponse>('/api/billing/customers/import/preview', {
        method: 'POST',
        body: JSON.stringify({
          rows: parsedFile.rawRows,
          columnMapping,
          fallbackPackageId: fallbackPackageId ? Number(fallbackPackageId) : null,
          allowFallbackPackageForUnmatched: allowFallbackUnmatched,
        }),
      });
      setPreviewData(res);
      setPreviewFilter('all');
      setStep('preview');
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Gagal memvalidasi data import';
      setParseError(msg);
      toast({ title: 'Validasi preview gagal', description: msg, variant: 'error' });
    } finally {
      setPreviewLoading(false);
    }
  };

  const handleExecuteImport = async () => {
    if (!parsedFile || !previewData || previewData.summary.readyCount === 0) return;

    setStep('importing');
    setImportProgress(15);
    const timer = window.setInterval(() => {
      setImportProgress((prev) => (prev < 88 ? prev + 9 : prev));
    }, 180);

    try {
      const res = await apiFetch<ImportExecutionResponse>('/api/billing/customers/import', {
        method: 'POST',
        body: JSON.stringify({
          rows: parsedFile.rawRows,
          columnMapping,
          fallbackPackageId: fallbackPackageId ? Number(fallbackPackageId) : null,
          allowFallbackPackageForUnmatched: allowFallbackUnmatched,
        }),
      });
      window.clearInterval(timer);
      setImportProgress(100);
      setImportResult(res);
      setStep('report');

      void queryClient.invalidateQueries({ queryKey: ['billing-customers'] });
      void queryClient.invalidateQueries({ queryKey: ['billing-dashboard-cust-kpi'] });
      toast({
        title: `${res.imported} pelanggan berhasil diimpor`,
        description:
          res.duplicateCount + res.invalidCount > 0
            ? `${res.duplicateCount} duplikat, ${res.invalidCount} gagal validasi.`
            : 'Seluruh baris valid berhasil disimpan ke database NetWatch.',
        variant: res.imported > 0 ? 'success' : 'warning',
      });
    } catch (err) {
      window.clearInterval(timer);
      const msg = err instanceof Error ? err.message : 'Terjadi kesalahan saat proses import';
      setParseError(msg);
      setStep('preview');
      toast({ title: 'Import gagal', description: msg, variant: 'error' });
    }
  };

  const filteredPreviewRows = useMemo(() => {
    const rows = previewData?.rows || [];
    if (previewFilter === 'all') return rows;
    return rows.filter((r) => r.status === previewFilter);
  }, [previewData, previewFilter]);

  const errorAndDupResults = useMemo(() => {
    const rows = importResult?.results || [];
    return rows.filter((r) => r.status === 'duplicate' || r.status === 'invalid');
  }, [importResult]);

  const handleDownloadErrorsCsv = () => {
    if (!importResult) return;
    const rowsToExport = errorAndDupResults.length > 0 ? errorAndDupResults : importResult.results;
    exportRowsToCsv(
      `laporan-import-pelanggan-${new Date().toISOString().slice(0, 10)}.csv`,
      rowsToExport.map((r) => ({
        baris: r.rowNumber,
        status:
          r.status === 'imported'
            ? 'Berhasil'
            : r.status === 'duplicate'
              ? 'Duplikat'
              : r.status === 'empty'
                ? 'Kosong'
                : 'Gagal Validasi',
        kode_pelanggan: r.customer_code || '-',
        nama_pelanggan: r.full_name || '-',
        whatsapp: r.whatsapp_number || '-',
        username_pppoe: r.pppoe_username || '-',
        paket: r.package_name || '-',
        alasan: r.reason || '-',
      }))
    );
  };

  const handleDownloadErrorsXlsx = () => {
    if (!importResult) return;
    const rowsToExport = errorAndDupResults.length > 0 ? errorAndDupResults : importResult.results;
    downloadImportReportXlsx(
      `laporan-import-pelanggan-${new Date().toISOString().slice(0, 10)}.xlsx`,
      rowsToExport
    );
  };

  const stepIndex = step === 'upload' ? 1 : step === 'mapping' ? 2 : step === 'preview' ? 3 : 4;

  return (
    <Modal
      open={open}
      onClose={handleClose}
      title="Import Data Pelanggan Excel / CSV"
      subtitle="Hanya menambahkan pelanggan ke database NetWatch tanpa mengubah konfigurasi PPPoE di MikroTik"
      size="xl"
    >
      <div className="space-y-4">
        {/* Stepper Header */}
        <div className="grid grid-cols-4 gap-2 text-[11px]">
          {[
            { num: 1, label: '1. Pilih File' },
            { num: 2, label: '2. Mapping Kolom' },
            { num: 3, label: '3. Preview & Validasi' },
            { num: 4, label: '4. Hasil Import' },
          ].map((s) => {
            const active = stepIndex === s.num;
            const done = stepIndex > s.num;
            return (
              <div
                key={s.num}
                className={`rounded-xl px-3 py-2 border font-semibold text-center transition ${
                  active
                    ? 'bg-[#6F38D7]/10 border-[#6F38D7] text-[#6F38D7] dark:text-[#C5AEF4]'
                    : done
                      ? 'bg-emerald-500/10 border-emerald-500/30 text-emerald-700 dark:text-emerald-300'
                      : 'bg-[#FAF8FD] dark:bg-[#1E1730] border-[#E9E2F0] dark:border-[#2C2240] text-[#766B83] dark:text-slate-400'
                }`}
              >
                {s.label}
              </div>
            );
          })}
        </div>

        {parseError && (
          <div className="rounded-xl bg-rose-50 dark:bg-rose-950/40 border border-rose-200 dark:border-rose-800/60 p-3 text-xs text-rose-700 dark:text-rose-300 flex items-start gap-2">
            <XCircle className="w-4 h-4 shrink-0 mt-0.5" />
            <div>{parseError}</div>
          </div>
        )}

        {/* STEP 1: UPLOAD */}
        {step === 'upload' && (
          <div className="space-y-4">
            <div className="rounded-2xl border-2 border-dashed border-[#D6CCE6] dark:border-[#392B52] bg-[#FAF8FD] dark:bg-[#1A1429] p-6 text-center space-y-3">
              <div className="w-12 h-12 rounded-2xl bg-[#6F38D7]/10 text-[#6F38D7] dark:text-[#C5AEF4] flex items-center justify-center mx-auto">
                <FileSpreadsheet className="w-6 h-6" />
              </div>
              <div>
                <p className="text-sm font-semibold text-[#231B32] dark:text-white">
                  Pilih file Excel (.xlsx / .xls) atau CSV (.csv)
                </p>
                <p className="text-xs text-[#766B83] dark:text-slate-400 mt-1">
                  Mendukung delimiter koma (<code>,</code>), titik koma (<code>;</code>), UTF-8, UTF-8 BOM, maupun ANSI, serta urutan kolom bebas.
                </p>
              </div>
              <div className="flex flex-wrap items-center justify-center gap-2">
                <input
                  ref={fileInputRef}
                  type="file"
                  accept=".xlsx,.xls,.csv,.txt"
                  onChange={(e) => void handleFileSelected(e.target.files?.[0])}
                  className="hidden"
                />
                <Button variant="primary" size="sm" onClick={() => fileInputRef.current?.click()}>
                  <Upload className="w-4 h-4" />
                  Pilih File Excel / CSV
                </Button>
                <Button variant="secondary" size="sm" onClick={downloadImportTemplateXlsx}>
                  <Download className="w-4 h-4" />
                  Template Excel (.xlsx)
                </Button>
                <Button variant="secondary" size="sm" onClick={handleDownloadTemplateCsv}>
                  <Download className="w-4 h-4" />
                  Template CSV
                </Button>
              </div>
            </div>

            <div className="rounded-xl bg-[#FAF8FD] dark:bg-[#1E1730] border border-[#E9E2F0] dark:border-[#2C2240] p-3 text-xs space-y-1.5">
              <div className="font-semibold text-[#231B32] dark:text-white">Kolom yang didukung (otomatis dikenali):</div>
              <p className="text-[#766B83] dark:text-slate-400">
                <span className="font-mono text-[#6F38D7] dark:text-[#C5AEF4]">nama</span> (wajib),{' '}
                <span className="font-mono">area, whatsapp, alamat, paket, username_pppoe, pppoe_password, ip_address, kode_pelanggan, mac_address, jatuh_tempo, tanggal_pasang</span>.
              </p>
              <p className="text-[11px] text-[#766B83] dark:text-slate-400">
                Integrasi NetWatch aman: import hanya menyimpan data administrasi pelanggan ke database NetWatch dan tidak membuat atau menimpa secret PPPoE di router MikroTik.
              </p>
            </div>
          </div>
        )}

        {/* STEP 2: COLUMN MAPPING */}
        {step === 'mapping' && parsedFile && (
          <div className="space-y-4">
            <div className="rounded-xl bg-[#FAF8FD] dark:bg-[#1E1730] border border-[#E9E2F0] dark:border-[#2C2240] p-3 flex flex-wrap items-center justify-between gap-2 text-xs">
              <div className="flex flex-wrap items-center gap-2">
                <span className="inline-flex items-center px-2.5 py-0.5 rounded-full text-[11px] font-semibold bg-[#6F38D7]/10 text-[#6F38D7] dark:text-[#C5AEF4]">
                  {parsedFile.fileName}
                </span>
                <span className="text-[#766B83] dark:text-slate-300">
                  Terdeteksi <strong>{parsedFile.rawRows.length}</strong> baris data ·{' '}
                  <strong>{parsedFile.headers.length}</strong> kolom
                  {parsedFile.detectedDelimiter ? ` · Delimiter "${parsedFile.detectedDelimiter}"` : ''}
                  {parsedFile.detectedEncoding ? ` · ${parsedFile.detectedEncoding}` : ''}
                </span>
              </div>
              <Button variant="ghost" size="sm" onClick={resetModalState}>
                <RefreshCw className="w-3.5 h-3.5" />
                Ganti File
              </Button>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-2 gap-3 text-xs">
              <div className="rounded-xl border border-[#E9E2F0] dark:border-[#2C2240] p-3 space-y-1.5">
                <label className="font-semibold text-[#231B32] dark:text-white block">
                  Paket Default (jika kolom Paket kosong)
                </label>
                <select
                  value={fallbackPackageId}
                  onChange={(e) => setFallbackPackageId(e.target.value)}
                  className="w-full h-9 rounded-lg border border-[#E2D9EE] dark:border-[#342849] bg-white dark:bg-[#181225] px-2.5 text-xs text-[#231B32] dark:text-slate-100"
                >
                  <option value="">Otomatis paket pertama ({activePackages[0]?.name || '-'})</option>
                  {activePackages.map((p) => (
                    <option key={p.id} value={p.id}>
                      {p.name} ({p.code})
                    </option>
                  ))}
                </select>
              </div>
              <div className="rounded-xl border border-[#E9E2F0] dark:border-[#2C2240] p-3 flex items-center gap-2.5">
                <input
                  id="allow-fallback-unmatched-pkg"
                  type="checkbox"
                  checked={allowFallbackUnmatched}
                  onChange={(e) => setAllowFallbackUnmatched(e.target.checked)}
                  className="rounded border-[#C9BBE0] text-[#6F38D7]"
                />
                <label htmlFor="allow-fallback-unmatched-pkg" className="text-xs text-[#4B4159] dark:text-slate-300 cursor-pointer">
                  Jika nama paket di file tidak ditemukan di master Paket Internet, gunakan paket default di samping (alih-alih ditandai gagal validasi).
                </label>
              </div>
            </div>

            <div className="max-h-72 overflow-auto rounded-xl border border-[#E9E2F0] dark:border-[#2C2240]">
              <table className="w-full text-xs">
                <thead className="bg-[#F6F2FC] dark:bg-[#1E1730] sticky top-0">
                  <tr className="text-left text-[#5E5270] dark:text-slate-300">
                    <th className="px-3 py-2 font-semibold">Header di File</th>
                    <th className="px-3 py-2 font-semibold">Contoh Nilai (Baris 1)</th>
                    <th className="px-3 py-2 font-semibold">Pemetaan ke Field NetWatch</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#EFEAF6] dark:divide-[#29203B]">
                  {parsedFile.headers.map((header) => {
                    const currentTarget = columnMapping[header] || '';
                    const sampleVal = parsedFile.rawRows[0]?.[header] || '-';
                    const isDupTarget = Boolean(currentTarget && mappingDuplicates.includes(currentTarget));
                    return (
                      <tr key={header} className="bg-white dark:bg-[#140F20]">
                        <td className="px-3 py-2 font-mono text-[#231B32] dark:text-slate-100">{header}</td>
                        <td className="px-3 py-2 text-[#766B83] dark:text-slate-400 max-w-[200px] truncate" title={sampleVal}>
                          {sampleVal}
                        </td>
                        <td className="px-3 py-2">
                          <select
                            value={currentTarget}
                            onChange={(e) =>
                              setColumnMapping((prev) => ({
                                ...prev,
                                [header]: e.target.value as ImportTargetField,
                              }))
                            }
                            className={`w-full h-8 rounded-lg border px-2 text-xs bg-white dark:bg-[#1C162B] text-[#231B32] dark:text-slate-100 ${
                              isDupTarget
                                ? 'border-rose-500'
                                : currentTarget
                                  ? 'border-emerald-500/60'
                                  : 'border-[#E2D9EE] dark:border-[#342849]'
                            }`}
                          >
                            <option value="">-- Abaikan Kolom Ini --</option>
                            {CUSTOMER_IMPORT_FIELDS.map((f) => (
                              <option key={f.field} value={f.field}>
                                {f.label} ({f.field}){f.required ? ' *Wajib' : ''}
                              </option>
                            ))}
                          </select>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>

            <div className="flex items-center justify-between pt-1">
              <Button variant="secondary" size="sm" onClick={resetModalState}>
                <ArrowLeft className="w-4 h-4" />
                Kembali
              </Button>
              <Button
                variant="primary"
                size="sm"
                onClick={() => void runPreview()}
                disabled={previewLoading || !hasNamaMapped || mappingDuplicates.length > 0}
              >
                {previewLoading ? <Loader2 className="w-4 h-4 animate-spin" /> : <ArrowRight className="w-4 h-4" />}
                {previewLoading ? 'Memeriksa...' : 'Periksa & Preview Data'}
              </Button>
            </div>
          </div>
        )}

        {/* STEP 3: PREVIEW & VALIDATION */}
        {step === 'preview' && previewData && (
          <div className="space-y-4">
            <div className="grid grid-cols-2 sm:grid-cols-5 gap-2.5">
              <div className="rounded-xl bg-[#FAF8FD] dark:bg-[#1E1730] border border-[#E9E2F0] dark:border-[#2C2240] p-2.5">
                <div className="text-[11px] text-[#766B83] dark:text-slate-400">Total Baris</div>
                <div className="text-lg font-bold text-[#231B32] dark:text-white">{previewData.summary.totalRows}</div>
              </div>
              <div className="rounded-xl bg-emerald-50/70 dark:bg-emerald-950/30 border border-emerald-200 dark:border-emerald-800/50 p-2.5">
                <div className="text-[11px] text-emerald-700 dark:text-emerald-300">Valid & Siap Import</div>
                <div className="text-lg font-bold text-emerald-700 dark:text-emerald-300">{previewData.summary.readyCount}</div>
              </div>
              <div className="rounded-xl bg-amber-50/70 dark:bg-amber-950/30 border border-amber-200 dark:border-amber-800/50 p-2.5">
                <div className="text-[11px] text-amber-700 dark:text-amber-300">Duplikat</div>
                <div className="text-lg font-bold text-amber-700 dark:text-amber-300">{previewData.summary.duplicateCount}</div>
              </div>
              <div className="rounded-xl bg-rose-50/70 dark:bg-rose-950/30 border border-rose-200 dark:border-rose-800/50 p-2.5">
                <div className="text-[11px] text-rose-700 dark:text-rose-300">Gagal Validasi</div>
                <div className="text-lg font-bold text-rose-700 dark:text-rose-300">{previewData.summary.invalidCount}</div>
              </div>
              <div className="rounded-xl bg-slate-50 dark:bg-slate-900/40 border border-slate-200 dark:border-slate-700/60 p-2.5">
                <div className="text-[11px] text-slate-600 dark:text-slate-400">Baris Kosong</div>
                <div className="text-lg font-bold text-slate-700 dark:text-slate-300">{previewData.summary.emptyCount}</div>
              </div>
            </div>

            <div className="flex flex-wrap items-center gap-1.5 text-xs">
              {(
                [
                  { key: 'all', label: `Semua (${previewData.rows.length})` },
                  { key: 'ready', label: `Siap Diimpor (${previewData.summary.readyCount})` },
                  { key: 'duplicate', label: `Duplikat (${previewData.summary.duplicateCount})` },
                  { key: 'invalid', label: `Gagal Validasi (${previewData.summary.invalidCount})` },
                ] as Array<{ key: PreviewFilter; label: string }>
              ).map((tab) => (
                <button
                  key={tab.key}
                  type="button"
                  onClick={() => setPreviewFilter(tab.key)}
                  className={`px-3 py-1.5 rounded-lg font-medium border transition ${
                    previewFilter === tab.key
                      ? 'bg-[#6F38D7] text-white border-[#6F38D7]'
                      : 'bg-white dark:bg-[#1B142C] text-[#5E5270] dark:text-slate-300 border-[#E2D9EE] dark:border-[#342849]'
                  }`}
                >
                  {tab.label}
                </button>
              ))}
            </div>

            <div className="max-h-72 overflow-auto rounded-xl border border-[#E9E2F0] dark:border-[#2C2240]">
              <table className="w-full text-xs">
                <thead className="bg-[#F6F2FC] dark:bg-[#1E1730] sticky top-0">
                  <tr className="text-left text-[#5E5270] dark:text-slate-300">
                    <th className="px-2.5 py-2 font-semibold">Baris</th>
                    <th className="px-2.5 py-2 font-semibold">Status</th>
                    <th className="px-2.5 py-2 font-semibold">Nama</th>
                    <th className="px-2.5 py-2 font-semibold">WhatsApp</th>
                    <th className="px-2.5 py-2 font-semibold">Username PPPoE</th>
                    <th className="px-2.5 py-2 font-semibold">Paket</th>
                    <th className="px-2.5 py-2 font-semibold">Keterangan</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#EFEAF6] dark:divide-[#29203B]">
                  {filteredPreviewRows.slice(0, 100).map((row) => (
                    <tr key={row.rowNumber} className="bg-white dark:bg-[#140F20]">
                      <td className="px-2.5 py-2 font-mono text-[#766B83]">#{row.rowNumber}</td>
                      <td className="px-2.5 py-2">
                        {row.status === 'ready' && (
                          <span className="inline-flex px-2 py-0.5 rounded-full text-[11px] font-semibold bg-emerald-500/15 text-emerald-700 dark:text-emerald-300">
                            Siap
                          </span>
                        )}
                        {row.status === 'duplicate' && (
                          <span className="inline-flex px-2 py-0.5 rounded-full text-[11px] font-semibold bg-amber-500/15 text-amber-700 dark:text-amber-300">
                            Duplikat
                          </span>
                        )}
                        {row.status === 'invalid' && (
                          <span className="inline-flex px-2 py-0.5 rounded-full text-[11px] font-semibold bg-rose-500/15 text-rose-700 dark:text-rose-300">
                            Invalid
                          </span>
                        )}
                        {row.status === 'empty' && (
                          <span className="inline-flex px-2 py-0.5 rounded-full text-[11px] font-semibold bg-slate-500/15 text-slate-600 dark:text-slate-300">
                            Kosong
                          </span>
                        )}
                      </td>
                      <td className="px-2.5 py-2 font-medium text-[#231B32] dark:text-white">{row.full_name || '-'}</td>
                      <td className="px-2.5 py-2 font-mono">{row.whatsapp_number || '-'}</td>
                      <td className="px-2.5 py-2 font-mono">{row.pppoe_username || '-'}</td>
                      <td className="px-2.5 py-2">{row.package_name || '-'}</td>
                      <td className="px-2.5 py-2 text-[#5E5270] dark:text-slate-300">{row.reason}</td>
                    </tr>
                  ))}
                  {filteredPreviewRows.length === 0 && (
                    <tr>
                      <td colSpan={7} className="px-3 py-6 text-center text-[#766B83] dark:text-slate-400">
                        Tidak ada baris pada filter ini.
                      </td>
                    </tr>
                  )}
                </tbody>
              </table>
            </div>
            {filteredPreviewRows.length > 100 && (
              <p className="text-[11px] text-[#766B83] dark:text-slate-400">
                Menampilkan 100 baris pertama dari {filteredPreviewRows.length} baris pada preview ini. Seluruh baris tetap akan diproses saat import.
              </p>
            )}

            <div className="flex items-center justify-between pt-1">
              <Button variant="secondary" size="sm" onClick={() => setStep('mapping')}>
                <ArrowLeft className="w-4 h-4" />
                Ubah Mapping
              </Button>
              <Button
                variant="primary"
                size="sm"
                onClick={() => void handleExecuteImport()}
                disabled={previewData.summary.readyCount === 0}
              >
                <CheckCircle2 className="w-4 h-4" />
                Mulai Import ({previewData.summary.readyCount} Pelanggan)
              </Button>
            </div>
          </div>
        )}

        {/* STEP 4A: PROGRESS */}
        {step === 'importing' && (
          <div className="py-8 text-center space-y-4">
            <Loader2 className="w-9 h-9 animate-spin text-[#6F38D7] mx-auto" />
            <div>
              <p className="text-sm font-semibold text-[#231B32] dark:text-white">
                Mengimpor data pelanggan ke database NetWatch...
              </p>
              <p className="text-xs text-[#766B83] dark:text-slate-400 mt-1">
                Mohon tunggu hingga proses penyimpanan selesai ({importProgress}%).
              </p>
            </div>
            <div className="w-full max-w-md mx-auto h-2.5 rounded-full bg-[#EDE7F6] dark:bg-[#271F3B] overflow-hidden">
              <div
                className="h-full bg-[#6F38D7] transition-all duration-200"
                style={{ width: `${importProgress}%` }}
              />
            </div>
          </div>
        )}

        {/* STEP 4B: REPORT */}
        {step === 'report' && importResult && (
          <div className="space-y-4">
            <div className="rounded-xl bg-[#FAF8FD] dark:bg-[#1E1730] border border-[#E9E2F0] dark:border-[#2C2240] p-4 flex items-start gap-3">
              {importResult.imported > 0 ? (
                <CheckCircle2 className="w-5 h-5 text-emerald-600 shrink-0 mt-0.5" />
              ) : (
                <AlertTriangle className="w-5 h-5 text-amber-600 shrink-0 mt-0.5" />
              )}
              <div className="text-xs space-y-1">
                <div className="font-semibold text-sm text-[#231B32] dark:text-white">
                  Proses Import Selesai
                </div>
                <p className="text-[#5E5270] dark:text-slate-300">
                  Total data: <strong>{importResult.totalRows}</strong> · Berhasil diimpor:{' '}
                  <strong className="text-emerald-600 dark:text-emerald-400">{importResult.imported}</strong> · Duplikat:{' '}
                  <strong className="text-amber-600 dark:text-amber-400">{importResult.duplicateCount}</strong> · Gagal validasi:{' '}
                  <strong className="text-rose-600 dark:text-rose-400">{importResult.invalidCount}</strong>
                  {importResult.emptyCount > 0 ? ` · Baris kosong: ${importResult.emptyCount}` : ''}
                </p>
              </div>
            </div>

            <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5">
              <div className="rounded-xl bg-[#FAF8FD] dark:bg-[#1E1730] border border-[#E9E2F0] dark:border-[#2C2240] p-2.5">
                <div className="text-[11px] text-[#766B83]">Total Data</div>
                <div className="text-lg font-bold text-[#231B32] dark:text-white">{importResult.totalRows}</div>
              </div>
              <div className="rounded-xl bg-emerald-50/70 dark:bg-emerald-950/30 border border-emerald-200 dark:border-emerald-800/50 p-2.5">
                <div className="text-[11px] text-emerald-700 dark:text-emerald-300">Berhasil Diimpor</div>
                <div className="text-lg font-bold text-emerald-700 dark:text-emerald-300">{importResult.imported}</div>
              </div>
              <div className="rounded-xl bg-amber-50/70 dark:bg-amber-950/30 border border-amber-200 dark:border-amber-800/50 p-2.5">
                <div className="text-[11px] text-amber-700 dark:text-amber-300">Duplikat</div>
                <div className="text-lg font-bold text-amber-700 dark:text-amber-300">{importResult.duplicateCount}</div>
              </div>
              <div className="rounded-xl bg-rose-50/70 dark:bg-rose-950/30 border border-rose-200 dark:border-rose-800/50 p-2.5">
                <div className="text-[11px] text-rose-700 dark:text-rose-300">Gagal Validasi</div>
                <div className="text-lg font-bold text-rose-700 dark:text-rose-300">{importResult.invalidCount}</div>
              </div>
            </div>

            {errorAndDupResults.length > 0 && (
              <div className="space-y-2">
                <div className="text-xs font-semibold text-[#231B32] dark:text-white">
                  Rincian Baris Duplikat & Gagal Validasi ({errorAndDupResults.length} baris):
                </div>
                <div className="max-h-56 overflow-auto rounded-xl border border-[#E9E2F0] dark:border-[#2C2240]">
                  <table className="w-full text-xs">
                    <thead className="bg-[#F6F2FC] dark:bg-[#1E1730] sticky top-0">
                      <tr className="text-left text-[#5E5270] dark:text-slate-300">
                        <th className="px-2.5 py-2">Baris</th>
                        <th className="px-2.5 py-2">Status</th>
                        <th className="px-2.5 py-2">Nama</th>
                        <th className="px-2.5 py-2">PPPoE / WA</th>
                        <th className="px-2.5 py-2">Alasan Spesifik</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-[#EFEAF6] dark:divide-[#29203B]">
                      {errorAndDupResults.map((r) => (
                        <tr key={r.rowNumber} className="bg-white dark:bg-[#140F20]">
                          <td className="px-2.5 py-2 font-mono text-[#766B83]">#{r.rowNumber}</td>
                          <td className="px-2.5 py-2">
                            {r.status === 'duplicate' ? (
                              <span className="inline-flex px-2 py-0.5 rounded-full text-[11px] font-semibold bg-amber-500/15 text-amber-700 dark:text-amber-300">
                                Duplikat
                              </span>
                            ) : (
                              <span className="inline-flex px-2 py-0.5 rounded-full text-[11px] font-semibold bg-rose-500/15 text-rose-700 dark:text-rose-300">
                                Gagal
                              </span>
                            )}
                          </td>
                          <td className="px-2.5 py-2 font-medium text-[#231B32] dark:text-white">{r.full_name || '-'}</td>
                          <td className="px-2.5 py-2 font-mono">
                            {r.pppoe_username || r.whatsapp_number || '-'}
                          </td>
                          <td className="px-2.5 py-2 text-rose-700 dark:text-rose-300">{r.reason}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </div>
            )}

            <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
              <div className="flex flex-wrap items-center gap-2">
                <Button variant="secondary" size="sm" onClick={handleDownloadErrorsXlsx}>
                  <Download className="w-4 h-4" />
                  Unduh Laporan (Excel)
                </Button>
                <Button variant="secondary" size="sm" onClick={handleDownloadErrorsCsv}>
                  <Download className="w-4 h-4" />
                  Unduh Laporan (CSV)
                </Button>
              </div>
              <div className="flex items-center gap-2">
                <Button variant="ghost" size="sm" onClick={resetModalState}>
                  Import File Lain
                </Button>
                <Button variant="primary" size="sm" onClick={handleClose}>
                  Selesai
                </Button>
              </div>
            </div>
          </div>
        )}
      </div>
    </Modal>
  );
};
