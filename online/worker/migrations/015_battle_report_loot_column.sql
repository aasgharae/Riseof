-- Repair older installations where game_battle_reports existed before loot was added.
-- CREATE TABLE IF NOT EXISTS in migration 011 does not alter an existing table.
ALTER TABLE game_battle_reports
  ADD COLUMN IF NOT EXISTS loot jsonb NOT NULL DEFAULT '{}'::jsonb;

UPDATE game_battle_reports
SET loot = '{}'::jsonb
WHERE loot IS NULL;
