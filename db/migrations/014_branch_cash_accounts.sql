-- Per-branch allowed cash accounts configuration
ALTER TABLE branches
  ADD COLUMN IF NOT EXISTS restrict_cash_accounts INTEGER NOT NULL DEFAULT 0;

CREATE TABLE IF NOT EXISTS branch_cash_accounts (
  id SERIAL PRIMARY KEY,
  branch_id INTEGER NOT NULL REFERENCES branches(id) ON DELETE CASCADE,
  cash_account_id INTEGER NOT NULL REFERENCES cash_accounts(id) ON DELETE CASCADE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (branch_id, cash_account_id)
);

CREATE INDEX IF NOT EXISTS idx_branch_cash_accounts_branch ON branch_cash_accounts(branch_id);
