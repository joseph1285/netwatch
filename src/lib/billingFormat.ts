import * as XLSX from 'xlsx';
import { jsPDF } from 'jspdf';

export function getLocalDate(date: Date = new Date()): string {
  const y = date.getFullYear();
  const m = String(date.getMonth() + 1).padStart(2, '0');
  const d = String(date.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

export function getLocalPeriod(date: Date = new Date()): string {
  const y = date.getFullYear();
  const m = String(date.getMonth() + 1).padStart(2, '0');
  return `${y}-${m}`;
}

export function formatRupiah(amount: number | string | null | undefined): string {
  const num = Math.round(Number(amount || 0));
  return 'Rp ' + num.toLocaleString('id-ID');
}

export function formatTanggalIndo(dateStr: string | null | undefined): string {
  if (!dateStr) return '-';
  const normalized = dateStr.length === 10 ? `${dateStr}T00:00:00` : dateStr;
  const d = new Date(normalized);
  if (Number.isNaN(d.getTime())) return dateStr;
  return d.toLocaleDateString('id-ID', {
    day: 'numeric',
    month: 'long',
    year: 'numeric',
  });
}

export function formatPeriodeIndo(period: string | null | undefined): string {
  if (!period) return '-';
  const [y, m] = period.split('-').map(Number);
  if (!y || !m) return period;
  return new Date(y, m - 1, 1).toLocaleDateString('id-ID', {
    month: 'long',
    year: 'numeric',
  });
}

export function exportRowsToExcel(filename: string, sheetName: string, rows: Record<string, unknown>[]): void {
  const ws = XLSX.utils.json_to_sheet(rows);
  const wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(wb, ws, sheetName.slice(0, 31));
  XLSX.writeFile(wb, filename.endsWith('.xlsx') ? filename : `${filename}.xlsx`);
}

export function exportRowsToCsv(filename: string, rows: Record<string, unknown>[]): void {
  if (rows.length === 0) return;
  const headers = Object.keys(rows[0]);
  const esc = (v: unknown) => {
    const s = String(v ?? '');
    return s.includes(',') || s.includes('"') || s.includes('\n') ? `"${s.replace(/"/g, '""')}"` : s;
  };
  const csv = [headers.join(','), ...rows.map((r) => headers.map((h) => esc(r[h])).join(','))].join('\n');
  const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename.endsWith('.csv') ? filename : `${filename}.csv`;
  a.click();
  URL.revokeObjectURL(url);
}

export function generateInvoicePdf(data: {
  invoice: {
    invoice_number: string;
    billing_period: string;
    issue_date: string;
    due_date: string;
    status: string;
    total_amount: number;
    paid_amount: number;
    remaining_amount: number;
    customer_code: string;
    customer_name: string;
    customer_address: string;
    customer_area: string;
    whatsapp_number: string;
    pppoe_username?: string;
    notes?: string;
  };
  items: Array<{ description: string; qty: number; unit_price: number; total_price: number }>;
  company: {
    isp_name: string;
    isp_address: string;
    isp_phone: string;
    isp_email: string;
    isp_logo_data_url?: string;
    footer_text?: string;
  };
}): void {
  const doc = new jsPDF({ unit: 'mm', format: 'a4' });
  const { invoice, items, company } = data;

  // Navy header bar
  doc.setFillColor(11, 21, 42);
  doc.rect(0, 0, 210, 34, 'F');

  if (company.isp_logo_data_url && company.isp_logo_data_url.startsWith('data:image/')) {
    try {
      doc.addImage(company.isp_logo_data_url, 'PNG', 14, 6, 20, 20);
    } catch {
      // ignore invalid image
    }
  }

  doc.setTextColor(255, 255, 255);
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(16);
  doc.text(company.isp_name || 'Khalifa Network', company.isp_logo_data_url ? 38 : 14, 15);
  doc.setFont('helvetica', 'normal');
  doc.setFontSize(9);
  doc.text(company.isp_address || '', company.isp_logo_data_url ? 38 : 14, 21);
  doc.text(`WA/Telp: ${company.isp_phone || '-'} | Email: ${company.isp_email || '-'}`, company.isp_logo_data_url ? 38 : 14, 26);

  doc.setFont('helvetica', 'bold');
  doc.setFontSize(14);
  doc.text('INVOICE TAGIHAN', 196, 15, { align: 'right' });
  doc.setFont('helvetica', 'normal');
  doc.setFontSize(10);
  doc.text(invoice.invoice_number, 196, 22, { align: 'right' });

  // Customer & Invoice meta
  doc.setTextColor(15, 23, 42);
  doc.setFontSize(10);
  doc.setFont('helvetica', 'bold');
  doc.text('Ditagihkan Kepada:', 14, 46);
  doc.setFont('helvetica', 'normal');
  doc.text(`${invoice.customer_name} (${invoice.customer_code})`, 14, 52);
  doc.text(invoice.customer_address || '-', 14, 58, { maxWidth: 95 });
  doc.text(`Wilayah: ${invoice.customer_area || '-'} | WA: ${invoice.whatsapp_number || '-'}`, 14, 68);
  if (invoice.pppoe_username) {
    doc.text(`PPPoE: ${invoice.pppoe_username}`, 14, 74);
  }

  doc.setFont('helvetica', 'bold');
  doc.text('Detail Tagihan:', 130, 46);
  doc.setFont('helvetica', 'normal');
  doc.text(`Periode: ${formatPeriodeIndo(invoice.billing_period)}`, 130, 52);
  doc.text(`Tanggal Terbit: ${formatTanggalIndo(invoice.issue_date)}`, 130, 58);
  doc.text(`Jatuh Tempo: ${formatTanggalIndo(invoice.due_date)}`, 130, 64);

  const statusLabels: Record<string, string> = {
    paid: 'LUNAS',
    partial: 'DIBAYAR SEBAGIAN',
    unpaid: 'BELUM DIBAYAR',
    overdue: 'TERLAMBAT',
    cancelled: 'DIBATALKAN',
  };
  doc.setFont('helvetica', 'bold');
  doc.text(`Status: ${statusLabels[invoice.status] || invoice.status.toUpperCase()}`, 130, 72);

  // Table header
  let y = 86;
  doc.setFillColor(241, 245, 249);
  doc.rect(14, y, 182, 9, 'F');
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(9.5);
  doc.text('Deskripsi Layanan', 17, y + 6);
  doc.text('Qty', 125, y + 6, { align: 'right' });
  doc.text('Harga', 155, y + 6, { align: 'right' });
  doc.text('Subtotal', 193, y + 6, { align: 'right' });
  y += 12;

  doc.setFont('helvetica', 'normal');
  for (const item of items) {
    doc.text(item.description, 17, y, { maxWidth: 100 });
    doc.text(String(item.qty), 125, y, { align: 'right' });
    doc.text(formatRupiah(item.unit_price), 155, y, { align: 'right' });
    doc.text(formatRupiah(item.total_price), 193, y, { align: 'right' });
    y += 7;
    doc.setDrawColor(226, 232, 240);
    doc.line(14, y - 2, 196, y - 2);
  }

  y += 6;
  doc.setFont('helvetica', 'bold');
  doc.text('Total Tagihan:', 135, y);
  doc.text(formatRupiah(invoice.total_amount), 193, y, { align: 'right' });
  y += 6;
  doc.setFont('helvetica', 'normal');
  doc.text('Sudah Dibayar:', 135, y);
  doc.text(formatRupiah(invoice.paid_amount), 193, y, { align: 'right' });
  y += 7;
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(11);
  doc.text('Sisa Tagihan:', 135, y);
  doc.text(formatRupiah(invoice.remaining_amount), 193, y, { align: 'right' });

  doc.setFontSize(8.5);
  doc.setFont('helvetica', 'normal');
  doc.setTextColor(100, 116, 139);
  doc.text(
    company.footer_text || `Terima kasih atas kepercayaan Anda menggunakan layanan internet ${company.isp_name || 'Khalifa Network'}.`,
    14,
    275,
    { maxWidth: 182 }
  );

  doc.save(`${invoice.invoice_number}.pdf`);
}

export function generateReceiptPdf(
  payment: {
    payment_number: string;
    customer_name: string;
    customer_code: string;
    paid_at: string;
    payment_method: string;
    amount: number;
    admin_fee: number;
    total_paid: number;
    status: string;
    notes?: string;
    cash_account_name?: string;
  },
  company: { isp_name: string; isp_address: string; isp_phone: string; isp_logo_data_url?: string; footer_text?: string }
): void {
  const doc = new jsPDF({ unit: 'mm', format: 'a5', orientation: 'landscape' });
  doc.setFillColor(11, 21, 42);
  doc.rect(0, 0, 210, 26, 'F');
  if (company.isp_logo_data_url && company.isp_logo_data_url.startsWith('data:image/')) {
    try {
      doc.addImage(company.isp_logo_data_url, 'PNG', 10, 4, 18, 18);
    } catch {
      // ignore invalid image
    }
  }
  const textX = company.isp_logo_data_url ? 32 : 12;
  doc.setTextColor(255, 255, 255);
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(13);
  doc.text(`${company.isp_name || 'Khalifa Network'} — KWITANSI PEMBAYARAN`, textX, 12);
  doc.setFont('helvetica', 'normal');
  doc.setFontSize(8.5);
  doc.text(`${company.isp_address || ''} | WA/Telp: ${company.isp_phone || '-'}`, textX, 19);

  doc.setTextColor(15, 23, 42);
  doc.setFontSize(10);
  let y = 38;
  const rows: Array<[string, string]> = [
    ['Nomor Kwitansi', payment.payment_number],
    ['Tanggal Bayar', formatTanggalIndo(payment.paid_at)],
    ['Pelanggan', `${payment.customer_name} (${payment.customer_code})`],
    ['Metode / Akun', `${payment.payment_method.toUpperCase()} (${payment.cash_account_name || '-'})`],
    ['Nominal Tagihan', formatRupiah(payment.amount)],
    ['Biaya Admin', formatRupiah(payment.admin_fee)],
    ['Total Dibayar', formatRupiah(payment.total_paid)],
    ['Status', payment.status.toUpperCase()],
    ['Catatan', payment.notes || '-'],
  ];
  for (const [label, val] of rows) {
    doc.setFont('helvetica', 'bold');
    doc.text(label, 14, y);
    doc.setFont('helvetica', 'normal');
    doc.text(`: ${val}`, 64, y);
    y += 8;
  }
  if (company.footer_text) {
    doc.setFontSize(8);
    doc.setTextColor(100, 116, 139);
    doc.text(company.footer_text, 14, 138, { maxWidth: 182 });
  }
  doc.save(`KWITANSI-${payment.payment_number}.pdf`);
}

export function generateReportPdf(
  title: string,
  subtitle: string,
  headers: string[],
  rows: (string | number)[][],
  companyName = 'Khalifa Network'
): void {
  const doc = new jsPDF({ unit: 'mm', format: 'a4' });
  doc.setFillColor(11, 21, 42);
  doc.rect(0, 0, 210, 24, 'F');
  doc.setTextColor(255, 255, 255);
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(13);
  doc.text(`${companyName} — ${title}`, 14, 12);
  doc.setFont('helvetica', 'normal');
  doc.setFontSize(9);
  doc.text(subtitle, 14, 19);

  doc.setTextColor(15, 23, 42);
  let y = 34;
  const colW = Math.floor(182 / Math.max(1, headers.length));

  doc.setFillColor(241, 245, 249);
  doc.rect(14, y - 5, 182, 8, 'F');
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(8);
  headers.forEach((h, idx) => {
    doc.text(String(h), 15 + idx * colW, y, { maxWidth: colW - 2 });
  });
  y += 7;

  doc.setFont('helvetica', 'normal');
  for (const row of rows.slice(0, 120)) {
    if (y > 278) {
      doc.addPage();
      y = 20;
    }
    row.forEach((cell, idx) => {
      doc.text(String(cell ?? ''), 15 + idx * colW, y, { maxWidth: colW - 2 });
    });
    y += 6;
  }

  doc.save(`${title.toLowerCase().replace(/[^a-z0-9]+/g, '-')}.pdf`);
}
