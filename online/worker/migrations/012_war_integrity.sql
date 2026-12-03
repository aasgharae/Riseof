-- Additional idempotency and scheduling indexes for the persistent war engine.
-- Safe to apply repeatedly; no player or world progress is reset.
CREATE UNIQUE INDEX IF NOT EXISTS idx_game_battle_reports_march_once
  ON game_battle_reports(march_id)
  WHERE march_id IS NOT NULL;

CREATE INDEX IF NOT EXISTS idx_marches_due_status
  ON marches(status, arrives_at)
  WHERE status IN ('traveling','returning');

CREATE INDEX IF NOT EXISTS idx_npc_marches_world_due
  ON npc_marches(world_id, arrives_at)
  WHERE status='traveling';

CREATE INDEX IF NOT EXISTS idx_npc_settlements_owner
  ON npc_settlements(world_id, owner_player_id)
  WHERE owner_player_id IS NOT NULL;
