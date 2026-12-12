-- NetWatch & Khalifa GST Billing: Persistent Voucher Logo URL & Dynamic Price-Based Colors

ALTER TABLE hotspot_voucher_templates
  ADD COLUMN IF NOT EXISTS logo_url TEXT NOT NULL DEFAULT '';

ALTER TABLE hotspot_voucher_templates
  ADD COLUMN IF NOT EXISTS use_price_colors INTEGER NOT NULL DEFAULT 1;

ALTER TABLE hotspot_voucher_templates
  ADD COLUMN IF NOT EXISTS price_colors_json TEXT NOT NULL DEFAULT '[]';
