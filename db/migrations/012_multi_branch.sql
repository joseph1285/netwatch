-- Multi-Branch / Portal Cabang schema migration (PostgreSQL)

CREATE TABLE IF NOT EXISTS branches (
  id SERIAL PRIMARY KEY,
  branch_code TEXT NOT NULL UNIQUE,
  name TEXT NOT NULL,
  username TEXT NOT NULL UNIQUE,
  password_hash TEXT NOT NULL,
  phone TEXT NOT NULL DEFAULT '',
  address TEXT NOT NULL DEFAULT '',
  notes TEXT NOT NULL DEFAULT '',
  is_active BOOLEAN NOT NULL DEFAULT TRUE,
  last_login_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_branches_username ON branches(username);
CREATE INDEX IF NOT EXISTS idx_branches_active ON branches(is_active);

ALTER TABLE customers
  ADD COLUMN IF NOT EXISTS branch_id INTEGER REFERENCES branches(id) ON DELETE SET NULL;

CREATE INDEX IF NOT EXISTS idx_customers_branch ON customers(branch_id);

ALTER TABLE payments
  ADD COLUMN IF NOT EXISTS submitted_by_branch_id INTEGER REFERENCES branches(id) ON DELETE SET NULL;
ALTER TABLE payments
  ADD COLUMN IF NOT EXISTS rejection_reason TEXT NOT NULL DEFAULT '';
ALTER TABLE payments
  ADD COLUMN IF NOT EXISTS rejected_by TEXT NOT NULL DEFAULT '';
ALTER TABLE payments
  ADD COLUMN IF NOT EXISTS rejected_at TIMESTAMPTZ;

CREATE INDEX IF NOT EXISTS idx_payments_branch ON payments(submitted_by_branch_id);

DO $$
DECLARE
  c_name TEXT;
BEGIN
  SELECT conname INTO c_name
  FROM pg_constraint
  WHERE conrelid = 'payments'::regclass
    AND contype = 'c'
    AND pg_get_constraintdef(oid) LIKE '%status%';
  IF c_name IS NOT NULL THEN
    EXECUTE format('ALTER TABLE payments DROP CONSTRAINT %I', c_name);
  END IF;
  ALTER TABLE payments
    ADD CONSTRAINT payments_status_check
    CHECK (status IN ('pending', 'verified', 'rejected', 'cancelled', 'refunded'));
EXCEPTION WHEN others THEN
  NULL;
END $$;
