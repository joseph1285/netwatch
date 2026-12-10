import React, { useEffect, useState } from 'react';
import {
  ArrowDown,
  ArrowDownToLine,
  ArrowUp,
  ArrowUpToLine,
  Eye,
  EyeOff,
  GripVertical,
  RotateCcw,
} from 'lucide-react';
import { Button, Modal, Select } from './ui';

export type WidgetSize = 'sm' | 'md' | 'lg' | 'full';

export interface DashboardWidgetConfigItem {
  id: string;
  title: string;
  group: string;
  visible: boolean;
  order: number;
  size: WidgetSize;
  allowedSizes?: WidgetSize[];
}

const SIZE_LABELS: Record<WidgetSize, string> = {
  sm: 'Kecil (1/4)',
  md: 'Sedang (1/2)',
  lg: 'Lebar (2/3)',
  full: 'Penuh (12 Kolom)',
};

export function WidgetCustomizerModal({
  open,
  onClose,
  title,
  subtitle,
  widgets,
  saving,
  resetting,
  onSave,
  onReset,
}: {
  open: boolean;
  onClose: () => void;
  title: string;
  subtitle?: string;
  widgets: DashboardWidgetConfigItem[];
  saving?: boolean;
  resetting?: boolean;
  onSave: (nextWidgets: DashboardWidgetConfigItem[]) => void;
  onReset: () => void;
}) {
  const [draft, setDraft] = useState<DashboardWidgetConfigItem[]>([]);
  const [dragIdx, setDragIdx] = useState<number | null>(null);
  const [overIdx, setOverIdx] = useState<number | null>(null);

  useEffect(() => {
    if (open) {
      setDraft(
        [...widgets]
          .sort((a, b) => a.order - b.order)
          .map((w, idx) => ({ ...w, order: idx }))
      );
      setDragIdx(null);
      setOverIdx(null);
    }
  }, [open, widgets]);

  const moveItem = (fromIndex: number, toIndex: number) => {
    if (toIndex < 0 || toIndex >= draft.length || fromIndex === toIndex) return;
    const copy = [...draft];
    const [moved] = copy.splice(fromIndex, 1);
    copy.splice(toIndex, 0, moved);
    setDraft(copy.map((item, idx) => ({ ...item, order: idx })));
  };

  const toggleVisible = (id: string) => {
    setDraft((prev) =>
      prev.map((item) => (item.id === id ? { ...item, visible: !item.visible } : item))
    );
  };

  const changeSize = (id: string, size: WidgetSize) => {
    setDraft((prev) =>
      prev.map((item) => (item.id === id ? { ...item, size } : item))
    );
  };

  const setAllVisible = (visible: boolean) => {
    setDraft((prev) => prev.map((item) => ({ ...item, visible })));
  };

  const visibleCount = draft.filter((w) => w.visible).length;

  return (
    <Modal
      open={open}
      onClose={onClose}
      title={title}
      subtitle={subtitle || 'Atur visibilitas, ukuran, dan urutan widget dashboard Anda'}
      size="xl"
    >
      <div className="space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-2 pb-3 border-b border-[#E9E2F0] dark:border-[#2B223D]">
          <div className="text-xs text-[#766B83] dark:text-[#9D8FB5]">
            <strong className="text-[#241B32] dark:text-[#F4EFFA]">{visibleCount}</strong> dari{' '}
            <strong className="text-[#241B32] dark:text-[#F4EFFA]">{draft.length}</strong> widget aktif · Seret atau gunakan tombol panah untuk mengurutkan
          </div>
          <div className="flex flex-wrap items-center gap-1.5">
            <Button type="button" variant="secondary" size="sm" onClick={() => setAllVisible(true)}>
              <Eye className="h-3.5 w-3.5" />
              Tampilkan Semua
            </Button>
            <Button type="button" variant="secondary" size="sm" onClick={() => setAllVisible(false)}>
              <EyeOff className="h-3.5 w-3.5" />
              Sembunyikan Semua
            </Button>
            <Button
              type="button"
              variant="secondary"
              size="sm"
              disabled={resetting || saving}
              onClick={onReset}
            >
              <RotateCcw className={`h-3.5 w-3.5 ${resetting ? 'animate-spin' : ''}`} />
              Reset Default
            </Button>
          </div>
        </div>

        <div className="max-h-[55vh] overflow-y-auto space-y-2 pr-1">
          {draft.map((item, idx) => {
            const allowedSizes = item.allowedSizes && item.allowedSizes.length > 1 ? item.allowedSizes : null;
            const isOver = overIdx === idx && dragIdx !== null && dragIdx !== idx;
            return (
              <div
                key={item.id}
                draggable
                onDragStart={() => setDragIdx(idx)}
                onDragOver={(e) => {
                  e.preventDefault();
                  if (overIdx !== idx) setOverIdx(idx);
                }}
                onDragLeave={() => {
                  if (overIdx === idx) setOverIdx(null);
                }}
                onDrop={(e) => {
                  e.preventDefault();
                  if (dragIdx !== null) moveItem(dragIdx, idx);
                  setDragIdx(null);
                  setOverIdx(null);
                }}
                onDragEnd={() => {
                  setDragIdx(null);
                  setOverIdx(null);
                }}
                className={`flex flex-wrap sm:flex-nowrap items-center justify-between gap-3 rounded-xl border px-3 py-2.5 transition-all text-xs ${
                  isOver
                    ? 'border-[#9333EA] bg-[#F3E8FF]/60 dark:bg-[#9333EA]/15'
                    : item.visible
                      ? 'border-[#E9E2F0] dark:border-[#2B223D] bg-white dark:bg-[#140F20]'
                      : 'border-[#EFEAF6] dark:border-[#241B38] bg-[#FAF8FD] dark:bg-[#100C1A] opacity-75'
                }`}
              >
                <div className="flex items-center gap-2.5 min-w-0 flex-1">
                  <span
                    className="text-[#766B83] dark:text-[#9D8FB5] cursor-grab active:cursor-grabbing shrink-0"
                    title="Seret untuk memindahkan posisi"
                  >
                    <GripVertical className="h-4 w-4" />
                  </span>
                  <input
                    type="checkbox"
                    checked={item.visible}
                    onChange={() => toggleVisible(item.id)}
                    aria-label={`Tampilkan widget ${item.title}`}
                    className="h-4 w-4 rounded border-[#E9E2F0] accent-[#9333EA] cursor-pointer shrink-0"
                  />
                  <div className="min-w-0">
                    <div className="font-semibold text-[#241B32] dark:text-[#F4EFFA] truncate">
                      {item.title}
                    </div>
                    <div className="text-[11px] text-[#766B83] dark:text-[#9D8FB5] truncate">
                      {item.group}
                    </div>
                  </div>
                </div>

                <div className="flex items-center gap-2 shrink-0 ml-auto">
                  {allowedSizes && (
                    <Select
                      value={item.size}
                      onChange={(e) => changeSize(item.id, e.target.value as WidgetSize)}
                      className="w-36 py-1 px-2 text-[11px]"
                      aria-label={`Ukuran ${item.title}`}
                    >
                      {allowedSizes.map((sz) => (
                        <option key={sz} value={sz}>
                          {SIZE_LABELS[sz]}
                        </option>
                      ))}
                    </Select>
                  )}

                  <div className="flex items-center gap-0.5 rounded-lg border border-[#E9E2F0] dark:border-[#2B223D] bg-[#FAF8FD] dark:bg-[#181226] p-0.5">
                    <button
                      type="button"
                      disabled={idx === 0}
                      onClick={() => moveItem(idx, 0)}
                      title="Pindah ke Paling Atas"
                      className="p-1 rounded hover:bg-[#EFEAF6] dark:hover:bg-[#2B223D] disabled:opacity-30 cursor-pointer disabled:cursor-not-allowed"
                    >
                      <ArrowUpToLine className="h-3.5 w-3.5" />
                    </button>
                    <button
                      type="button"
                      disabled={idx === 0}
                      onClick={() => moveItem(idx, idx - 1)}
                      title="Naik"
                      className="p-1 rounded hover:bg-[#EFEAF6] dark:hover:bg-[#2B223D] disabled:opacity-30 cursor-pointer disabled:cursor-not-allowed"
                    >
                      <ArrowUp className="h-3.5 w-3.5" />
                    </button>
                    <button
                      type="button"
                      disabled={idx === draft.length - 1}
                      onClick={() => moveItem(idx, idx + 1)}
                      title="Turun"
                      className="p-1 rounded hover:bg-[#EFEAF6] dark:hover:bg-[#2B223D] disabled:opacity-30 cursor-pointer disabled:cursor-not-allowed"
                    >
                      <ArrowDown className="h-3.5 w-3.5" />
                    </button>
                    <button
                      type="button"
                      disabled={idx === draft.length - 1}
                      onClick={() => moveItem(idx, draft.length - 1)}
                      title="Pindah ke Paling Bawah"
                      className="p-1 rounded hover:bg-[#EFEAF6] dark:hover:bg-[#2B223D] disabled:opacity-30 cursor-pointer disabled:cursor-not-allowed"
                    >
                      <ArrowDownToLine className="h-3.5 w-3.5" />
                    </button>
                  </div>
                </div>
              </div>
            );
          })}
        </div>

        <div className="flex justify-end gap-2 pt-3 border-t border-[#E9E2F0] dark:border-[#2B223D]">
          <Button type="button" variant="ghost" size="sm" onClick={onClose}>
            Batal
          </Button>
          <Button
            type="button"
            size="sm"
            disabled={saving || resetting}
            onClick={() => onSave(draft)}
          >
            {saving ? 'Menyimpan...' : 'Simpan Tata Letak'}
          </Button>
        </div>
      </div>
    </Modal>
  );
}
