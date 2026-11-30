-- Persistent visual identity for player clans.
ALTER TABLE social_clans
  ADD COLUMN IF NOT EXISTS emblem varchar(16) NOT NULL DEFAULT '🏳️',
  ADD COLUMN IF NOT EXISTS color varchar(7) NOT NULL DEFAULT '#d4af37';

ALTER TABLE social_clans
  DROP CONSTRAINT IF EXISTS social_clans_color_hex_check;
ALTER TABLE social_clans
  ADD CONSTRAINT social_clans_color_hex_check CHECK (color ~ '^#[0-9A-Fa-f]{6}$');
