-- Durable Telegram archive queue and five-day chat retention.
CREATE TABLE IF NOT EXISTS system_settings (
  key varchar(80) PRIMARY KEY,
  value text NOT NULL,
  updated_at timestamptz NOT NULL DEFAULT now()
);

ALTER TABLE chat_messages
  ADD COLUMN IF NOT EXISTS archived_at timestamptz,
  ADD COLUMN IF NOT EXISTS archive_claimed_at timestamptz,
  ADD COLUMN IF NOT EXISTS archive_attempts integer NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS archive_error varchar(500);

CREATE INDEX IF NOT EXISTS chat_messages_archive_pending_idx
  ON chat_messages(id)
  WHERE archived_at IS NULL;

CREATE INDEX IF NOT EXISTS chat_messages_archive_retention_idx
  ON chat_messages(created_at)
  WHERE archived_at IS NOT NULL;
