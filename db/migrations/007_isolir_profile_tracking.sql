-- Track original PPPoE profile per customer before isolation and record profile transitions in isolation_logs
ALTER TABLE customer_services
  ADD COLUMN IF NOT EXISTS pre_isolir_profile TEXT NOT NULL DEFAULT '';

ALTER TABLE isolation_logs
  ADD COLUMN IF NOT EXISTS pppoe_username TEXT NOT NULL DEFAULT '';

ALTER TABLE isolation_logs
  ADD COLUMN IF NOT EXISTS previous_profile TEXT NOT NULL DEFAULT '';

ALTER TABLE isolation_logs
  ADD COLUMN IF NOT EXISTS target_profile TEXT NOT NULL DEFAULT '';
