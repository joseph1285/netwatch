-- 006: Per-category WhatsApp notification enable/disable flag (PostgreSQL)

ALTER TABLE whatsapp_templates ADD COLUMN IF NOT EXISTS is_enabled INTEGER NOT NULL DEFAULT 1;
