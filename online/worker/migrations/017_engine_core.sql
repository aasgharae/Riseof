-- Central engine: leases + retry counters on every timer table, notification outbox,
-- generic scheduled events, seasons, honors. Additive and idempotent.
ALTER TABLE marches ADD COLUMN IF NOT EXISTS attempts int NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS locked_until timestamptz, ADD COLUMN IF NOT EXISTS last_error text;
ALTER TABLE npc_marches ADD COLUMN IF NOT EXISTS attempts int NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS locked_until timestamptz, ADD COLUMN IF NOT EXISTS last_error text;
ALTER TABLE npc_player_marches ADD COLUMN IF NOT EXISTS attempts int NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS locked_until timestamptz, ADD COLUMN IF NOT EXISTS last_error text;

-- Telegram (or any) notifications never run inside a battle: battles only INSERT here.
CREATE TABLE IF NOT EXISTS notification_outbox (
  id bigserial PRIMARY KEY,
  dedupe_key text NOT NULL UNIQUE,
  telegram_id bigint NOT NULL,
  body text NOT NULL,
  status text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','sent','dead')),
  attempts int NOT NULL DEFAULT 0,
  next_attempt_at timestamptz NOT NULL DEFAULT now(),
  last_error text,
  created_at timestamptz NOT NULL DEFAULT now(),
  sent_at timestamptz
);
CREATE INDEX IF NOT EXISTS idx_outbox_due ON notification_outbox(next_attempt_at) WHERE status='pending';

-- Seasons (45 days) per independent world.
CREATE TABLE IF NOT EXISTS seasons (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  world_id uuid NOT NULL REFERENCES worlds(id) ON DELETE CASCADE,
  number int NOT NULL,
  started_at timestamptz NOT NULL,
  ends_at timestamptz NOT NULL,
  closed_at timestamptz,
  closing_until timestamptz,
  theme text NOT NULL DEFAULT 'classic',
  UNIQUE(world_id, number)
);
CREATE TABLE IF NOT EXISTS season_scores (
  season_id uuid NOT NULL REFERENCES seasons(id) ON DELETE CASCADE,
  player_id uuid NOT NULL REFERENCES players(id) ON DELETE CASCADE,
  display_name text NOT NULL,
  rank int NOT NULL,
  power bigint NOT NULL DEFAULT 0,
  kills bigint NOT NULL DEFAULT 0,
  score bigint NOT NULL DEFAULT 0,
  reward_gold bigint NOT NULL DEFAULT 0,
  skin_id text,
  reward_paid_at timestamptz,
  PRIMARY KEY(season_id, player_id)
);
CREATE TABLE IF NOT EXISTS season_honors (
  id bigserial PRIMARY KEY,
  season_id uuid NOT NULL REFERENCES seasons(id) ON DELETE CASCADE,
  player_id uuid NOT NULL REFERENCES players(id) ON DELETE CASCADE,
  title text NOT NULL,
  rank int NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE(season_id, player_id, title)
);
CREATE TABLE IF NOT EXISTS player_skins (
  player_id uuid NOT NULL REFERENCES players(id) ON DELETE CASCADE,
  skin_id text NOT NULL,
  kind text NOT NULL DEFAULT 'castle' CHECK (kind IN ('castle','commander')),
  season_number int,
  granted_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY(player_id, skin_id)
);
-- one battle report per (march, side) of NPC-vs-player raids too
CREATE UNIQUE INDEX IF NOT EXISTS idx_reports_npc_raid_once
  ON game_battle_reports((details->>'raidId')) WHERE details ? 'raidId';

-- Day 46 is reserved for reward settlement; rankings freeze at the end of day 45.
ALTER TABLE seasons
  ADD COLUMN IF NOT EXISTS settlement_started_at timestamptz,
  ADD COLUMN IF NOT EXISTS settlement_ends_at timestamptz,
  ADD COLUMN IF NOT EXISTS standings_frozen_at timestamptz;
