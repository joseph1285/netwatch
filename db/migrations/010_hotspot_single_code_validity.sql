-- NetWatch & Khalifa GST Billing: Hotspot Single Code Voucher & Validity Mode Enhancements

ALTER TABLE hotspot_profiles
  ADD COLUMN IF NOT EXISTS validity_mode TEXT NOT NULL DEFAULT 'first_login';

ALTER TABLE hotspot_vouchers
  ADD COLUMN IF NOT EXISTS validity_mode TEXT NOT NULL DEFAULT 'first_login';

ALTER TABLE hotspot_vouchers
  ADD COLUMN IF NOT EXISTS session_timeout TEXT NOT NULL DEFAULT '';

ALTER TABLE hotspot_vouchers
  ADD COLUMN IF NOT EXISTS shared_users INTEGER NOT NULL DEFAULT 1;
