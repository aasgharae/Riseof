-- Telegram bot administration: role registry and immutable action trail.
CREATE TABLE IF NOT EXISTS game_admins (
  telegram_id bigint PRIMARY KEY,
  added_by bigint NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS admin_audit_log (
  id bigserial PRIMARY KEY,
  actor_telegram_id bigint NOT NULL,
  action text NOT NULL,
  target_player_id uuid REFERENCES players(id) ON DELETE SET NULL,
  details jsonb NOT NULL DEFAULT '{}'::jsonb,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS admin_audit_log_created_idx
  ON admin_audit_log(created_at DESC);
CREATE INDEX IF NOT EXISTS admin_audit_log_target_idx
  ON admin_audit_log(target_player_id,created_at DESC);
