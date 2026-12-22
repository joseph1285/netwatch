-- Add paper orientation (portrait / landscape) to hotspot voucher templates
ALTER TABLE hotspot_voucher_templates
  ADD COLUMN IF NOT EXISTS paper_orientation TEXT NOT NULL DEFAULT 'portrait';
