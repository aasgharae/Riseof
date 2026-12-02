-- Persistent player castle cosmetic selection; additive and non-destructive.
ALTER TABLE players ADD COLUMN IF NOT EXISTS castle_skin_id text;
