-- RISE persistent war engine: additive and non-destructive.
-- Existing player, wallet, and season data is preserved.
ALTER TABLE marches
  ADD COLUMN IF NOT EXISTS origin_x double precision,
  ADD COLUMN IF NOT EXISTS origin_y double precision,
  ADD COLUMN IF NOT EXISTS target_x double precision,
  ADD COLUMN IF NOT EXISTS target_y double precision,
  ADD COLUMN IF NOT EXISTS route jsonb NOT NULL DEFAULT '[]'::jsonb,
  ADD COLUMN IF NOT EXISTS command_id text,
  ADD COLUMN IF NOT EXISTS return_to_x double precision,
  ADD COLUMN IF NOT EXISTS return_to_y double precision,
  ADD COLUMN IF NOT EXISTS updated_at timestamptz NOT NULL DEFAULT now(),\n  ADD COLUMN IF NOT EXISTS request_id uuid,
  ADD COLUMN IF NOT EXISTS sent_army jsonb NOT NULL DEFAULT '{}'::jsonb;\nCREATE UNIQUE INDEX IF NOT EXISTS idx_marches_request ON marches(attacker_player_id,request_id) WHERE request_id IS NOT NULL;

CREATE TABLE IF NOT EXISTS game_battle_reports (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  world_id uuid NOT NULL REFERENCES worlds(id) ON DELETE CASCADE,
  march_id uuid REFERENCES marches(id) ON DELETE SET NULL,
  attacker_player_id uuid REFERENCES players(id) ON DELETE SET NULL,
  defender_player_id uuid REFERENCES players(id) ON DELETE SET NULL,
  target_npc_id text,
  outcome text NOT NULL CHECK (outcome IN ('attacker_win','defender_win','draw','arrived','recalled')),
  attacker_sent jsonb NOT NULL DEFAULT '{}'::jsonb,
  attacker_losses jsonb NOT NULL DEFAULT '{}'::jsonb,
  defender_losses jsonb NOT NULL DEFAULT '{}'::jsonb,
  loot jsonb NOT NULL DEFAULT '{}'::jsonb,
  details jsonb NOT NULL DEFAULT '{}'::jsonb,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_game_battle_reports_attacker ON game_battle_reports(attacker_player_id,created_at DESC);
CREATE INDEX IF NOT EXISTS idx_game_battle_reports_defender ON game_battle_reports(defender_player_id,created_at DESC);

CREATE TABLE IF NOT EXISTS game_territories (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  world_id uuid NOT NULL REFERENCES worlds(id) ON DELETE CASCADE,
  owner_player_id uuid REFERENCES players(id) ON DELETE SET NULL,
  territory_key text NOT NULL,
  title text NOT NULL,
  bonus jsonb NOT NULL DEFAULT '{}'::jsonb,
  captured_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE(world_id,territory_key)
);
CREATE INDEX IF NOT EXISTS idx_game_territories_owner ON game_territories(owner_player_id);

CREATE TABLE IF NOT EXISTS npc_settlements (
  id text NOT NULL,
  world_id uuid NOT NULL REFERENCES worlds(id) ON DELETE CASCADE,
  faction_id text NOT NULL,
  name text NOT NULL,
  x double precision NOT NULL,
  y double precision NOT NULL,
  level integer NOT NULL DEFAULT 1 CHECK(level BETWEEN 1 AND 30),
  wall integer NOT NULL DEFAULT 0,
  garrison jsonb NOT NULL DEFAULT '{}'::jsonb,
  loot jsonb NOT NULL DEFAULT '{}'::jsonb,
  owner_player_id uuid REFERENCES players(id) ON DELETE SET NULL,
  ai_state jsonb NOT NULL DEFAULT '{}'::jsonb,
  respawn_at timestamptz,
  updated_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY(world_id,id)
);
CREATE INDEX IF NOT EXISTS idx_npc_settlements_world ON npc_settlements(world_id,x,y);
CREATE INDEX IF NOT EXISTS idx_npc_settlements_ai ON npc_settlements(world_id,respawn_at,updated_at);

CREATE TABLE IF NOT EXISTS npc_marches (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  world_id uuid NOT NULL REFERENCES worlds(id) ON DELETE CASCADE,
  from_npc_id text NOT NULL,
  to_npc_id text NOT NULL,
  army jsonb NOT NULL DEFAULT '{}'::jsonb,
  origin_x double precision NOT NULL,
  origin_y double precision NOT NULL,
  target_x double precision NOT NULL,
  target_y double precision NOT NULL,
  launched_at timestamptz NOT NULL DEFAULT now(),
  arrives_at timestamptz NOT NULL,
  status text NOT NULL DEFAULT 'traveling' CHECK(status IN ('traveling','resolved','cancelled')),
  result jsonb,
  CHECK(from_npc_id<>to_npc_id)
);
CREATE INDEX IF NOT EXISTS idx_npc_marches_due ON npc_marches(status,arrives_at);
