-- Support IP Static isolation via MikroTik Firewall Address List and enriched isolation logs
ALTER TABLE routers
  ADD COLUMN IF NOT EXISTS bypass_address_list TEXT NOT NULL DEFAULT 'BYPASS-ISOLIR';

ALTER TABLE routers
  ADD COLUMN IF NOT EXISTS static_isolir_method TEXT NOT NULL DEFAULT 'firewall_address_list';

ALTER TABLE routers
  ADD COLUMN IF NOT EXISTS isolir_billing_hosts TEXT NOT NULL DEFAULT '';

ALTER TABLE isolation_logs
  ADD COLUMN IF NOT EXISTS service_type TEXT NOT NULL DEFAULT '';

ALTER TABLE isolation_logs
  ADD COLUMN IF NOT EXISTS ip_address TEXT NOT NULL DEFAULT '';
