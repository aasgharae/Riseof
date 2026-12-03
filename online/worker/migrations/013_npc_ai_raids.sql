-- NPC retaliation, durable AI raids, and indexes for world-level war scheduling.
-- Additive only: existing players, marches, settlements and territory progress remain intact.
CREATE TABLE IF NOT EXISTS npc_player_marches (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  world_id uuid NOT NULL REFERENCES worlds(id) ON DELETE CASCADE,
  npc_id text NOT NULL,
  target_player_id uuid NOT NULL REFERENCES players(id) ON DELETE CASCADE,
  army jsonb NOT NULL DEFAULT '{}'::jsonb,
  launched_at timestamptz NOT NULL DEFAULT now(),
  arrives_at timestamptz NOT NULL,
  status text NOT NULL DEFAULT 'traveling' CHECK(status IN ('traveling','resolved','cancelled')),
  result jsonb,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_npc_player_marches_due
  ON npc_player_marches(status,arrives_at)
  WHERE status='traveling';
CREATE INDEX IF NOT EXISTS idx_npc_player_marches_target
  ON npc_player_marches(target_player_id,created_at DESC);
CREATE INDEX IF NOT EXISTS idx_npc_player_marches_npc
  ON npc_player_marches(world_id,npc_id,created_at DESC);

CREATE TABLE IF NOT EXISTS npc_ai_world_state (
  world_id uuid PRIMARY KEY REFERENCES worlds(id) ON DELETE CASCADE,
  next_launch_at timestamptz NOT NULL DEFAULT now()
);

ALTER TABLE npc_ai_world_state
  ADD COLUMN IF NOT EXISTS next_tribe_war_at timestamptz NOT NULL DEFAULT now();

-- A commander can lead only one active march at a time, even under concurrent requests.
CREATE UNIQUE INDEX IF NOT EXISTS idx_marches_one_active_commander
  ON marches(attacker_player_id,command_id)
  WHERE command_id IS NOT NULL AND status IN ('traveling','returning');

-- Protect NPC AI from concurrent cron invocations launching duplicate attacks.
CREATE UNIQUE INDEX IF NOT EXISTS idx_npc_marches_one_active_source
  ON npc_marches(world_id,from_npc_id)
  WHERE status='traveling';
CREATE UNIQUE INDEX IF NOT EXISTS idx_npc_player_marches_one_active_npc
  ON npc_player_marches(world_id,npc_id)
  WHERE status='traveling';
CREATE UNIQUE INDEX IF NOT EXISTS idx_npc_marches_one_active_target
  ON npc_marches(world_id,to_npc_id)
  WHERE status='traveling';
