-- Six-hour protection and gradual NPC garrison reconstruction after a player captures a settlement.
-- Additive only: existing ownership, garrisons, marches and player progress are preserved.
ALTER TABLE npc_settlements
  ADD COLUMN IF NOT EXISTS protected_until timestamptz,
  ADD COLUMN IF NOT EXISTS rebuild_started_at timestamptz,
  ADD COLUMN IF NOT EXISTS rebuild_initial jsonb NOT NULL DEFAULT '{}'::jsonb,
  ADD COLUMN IF NOT EXISTS rebuild_target jsonb NOT NULL DEFAULT '{}'::jsonb;

CREATE INDEX IF NOT EXISTS idx_npc_settlements_protection
  ON npc_settlements(world_id, protected_until)
  WHERE protected_until IS NOT NULL;
