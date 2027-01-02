import React, { useEffect, useRef, useState } from 'react';
import { CalendarDays, ChevronLeft, ChevronRight } from 'lucide-react';
import { formatPeriodeIndo, getLocalPeriod } from '../../lib/billingFormat';

const SHORT_MONTHS = [
  'Jan',
  'Feb',
  'Mar',
  'Apr',
  'Mei',
  'Jun',
  'Jul',
  'Agu',
  'Sep',
  'Okt',
  'Nov',
  'Des',
];

function parsePeriod(value: string): { year: number; month: number } {
  if (/^\d{4}-\d{2}$/.test(value)) {
    const [y, m] = value.split('-').map(Number);
    if (y >= 1970 && m >= 1 && m <= 12) return { year: y, month: m };
  }
  const [y, m] = getLocalPeriod().split('-').map(Number);
  return { year: y, month: m };
}

function shiftPeriod(value: string, deltaMonths: number): string {
  const { year, month } = parsePeriod(value);
  const d = new Date(year, month - 1 + deltaMonths, 1);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`;
}

export function MonthYearPicker({
  value,
  onChange,
  className = '',
  align = 'left',
}: {
  value: string;
  onChange: (nextPeriod: string) => void;
  className?: string;
  align?: 'left' | 'right';
}) {
  const [open, setOpen] = useState(false);
  const parsed = parsePeriod(value);
  const [pickerYear, setPickerYear] = useState(parsed.year);
  const rootRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) return;
    setPickerYear(parsePeriod(value).year);
    const onMouseDown = (e: MouseEvent) => {
      if (rootRef.current && !rootRef.current.contains(e.target as Node)) {
        setOpen(false);
      }
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setOpen(false);
    };
    document.addEventListener('mousedown', onMouseDown);
    document.addEventListener('keydown', onKeyDown);
    return () => {
      document.removeEventListener('mousedown', onMouseDown);
      document.removeEventListener('keydown', onKeyDown);
    };
  }, [open, value]);

  const currentLocalPeriod = getLocalPeriod();
  const normalizedValue = `${parsed.year}-${String(parsed.month).padStart(2, '0')}`;

  return (
    <div ref={rootRef} className={`relative inline-flex items-center ${className}`}>
      <div className="inline-flex items-center rounded-xl border border-[#E9E2F0] dark:border-[#34294B] bg-white dark:bg-[#181226] shadow-[0_1px_2px_rgba(36,27,50,0.03)] overflow-hidden w-full">
        <button
          type="button"
          onClick={() => onChange(shiftPeriod(normalizedValue, -1))}
          title="Bulan sebelumnya"
          aria-label="Bulan sebelumnya"
          className="px-2 py-1.5 text-[#766B83] dark:text-[#B5A8C9] hover:text-[#241B32] dark:hover:text-white hover:bg-[#F7F5FA] dark:hover:bg-[#241B38] transition-colors cursor-pointer shrink-0"
        >
          <ChevronLeft className="h-3.5 w-3.5" />
        </button>

        <button
          type="button"
          onClick={() => setOpen((v) => !v)}
          className="flex-1 inline-flex items-center justify-center gap-1.5 px-2.5 py-1.5 text-xs font-semibold text-[#241B32] dark:text-[#F4EFFA] hover:bg-[#F7F5FA] dark:hover:bg-[#241B38] transition-colors cursor-pointer whitespace-nowrap min-w-[118px]"
          title="Klik untuk memilih bulan & tahun"
        >
          <CalendarDays className="h-3.5 w-3.5 text-[#9333EA] dark:text-[#C084FC] shrink-0" />
          <span>{formatPeriodeIndo(normalizedValue)}</span>
        </button>

        <button
          type="button"
          onClick={() => onChange(shiftPeriod(normalizedValue, 1))}
          title="Bulan berikutnya"
          aria-label="Bulan berikutnya"
          className="px-2 py-1.5 text-[#766B83] dark:text-[#B5A8C9] hover:text-[#241B32] dark:hover:text-white hover:bg-[#F7F5FA] dark:hover:bg-[#241B38] transition-colors cursor-pointer shrink-0"
        >
          <ChevronRight className="h-3.5 w-3.5" />
        </button>
      </div>

      {open && (
        <div
          className={`absolute top-full mt-2 z-50 w-60 rounded-2xl border border-[#E9E2F0] dark:border-[#34294B] bg-white dark:bg-[#1A1329] p-3 shadow-xl ${
            align === 'right' ? 'right-0' : 'left-0'
          }`}
        >
          <div className="flex items-center justify-between mb-2.5 px-1">
            <button
              type="button"
              onClick={() => setPickerYear((y) => y - 1)}
              className="p-1 rounded-lg hover:bg-[#F7F5FA] dark:hover:bg-[#241B38] text-[#766B83] dark:text-[#B5A8C9] cursor-pointer"
              aria-label="Tahun sebelumnya"
            >
              <ChevronLeft className="h-4 w-4" />
            </button>
            <span className="text-xs font-bold font-mono text-[#241B32] dark:text-[#F4EFFA]">
              {pickerYear}
            </span>
            <button
              type="button"
              onClick={() => setPickerYear((y) => y + 1)}
              className="p-1 rounded-lg hover:bg-[#F7F5FA] dark:hover:bg-[#241B38] text-[#766B83] dark:text-[#B5A8C9] cursor-pointer"
              aria-label="Tahun berikutnya"
            >
              <ChevronRight className="h-4 w-4" />
            </button>
          </div>

          <div className="grid grid-cols-3 gap-1.5">
            {SHORT_MONTHS.map((label, idx) => {
              const periodCode = `${pickerYear}-${String(idx + 1).padStart(2, '0')}`;
              const isSelected = periodCode === normalizedValue;
              const isCurrent = periodCode === currentLocalPeriod;
              return (
                <button
                  key={label}
                  type="button"
                  onClick={() => {
                    onChange(periodCode);
                    setOpen(false);
                  }}
                  className={`py-1.5 px-2 rounded-lg text-xs font-medium transition-colors cursor-pointer ${
                    isSelected
                      ? 'bg-[#9333EA] text-white shadow-sm font-semibold'
                      : isCurrent
                        ? 'bg-[#F3E8FF] dark:bg-[#9333EA]/20 text-[#7E22CE] dark:text-[#D8B4FE] font-semibold'
                        : 'text-[#241B32] dark:text-[#E2D9F3] hover:bg-[#F7F5FA] dark:hover:bg-[#241B38]'
                  }`}
                >
                  {label}
                </button>
              );
            })}
          </div>

          <div className="mt-2.5 pt-2 border-t border-[#E9E2F0] dark:border-[#2B223D] flex justify-end">
            <button
              type="button"
              onClick={() => {
                onChange(currentLocalPeriod);
                setOpen(false);
              }}
              className="text-[11px] font-semibold text-[#9333EA] dark:text-[#C084FC] hover:underline cursor-pointer"
            >
              Bulan Ini ({formatPeriodeIndo(currentLocalPeriod)})
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
