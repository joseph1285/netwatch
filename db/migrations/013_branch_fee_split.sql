-- Pola A: Fixed fee per branch & net-to-HQ payment split
ALTER TABLE branches
  ADD COLUMN IF NOT EXISTS fee_amount INTEGER NOT NULL DEFAULT 0;

ALTER TABLE payments
  ADD COLUMN IF NOT EXISTS branch_share_amount INTEGER NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS hq_net_amount INTEGER;

UPDATE payments
SET hq_net_amount = GREATEST(0, total_paid - COALESCE(branch_share_amount, 0))
WHERE hq_net_amount IS NULL;
