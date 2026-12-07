-- RISE OF CLANS V2 rewrite / foundation schema
-- PostgreSQL 17+. Apply ONLY to a newly-created, isolated V2 database.
-- This migration intentionally does not DROP or alter any existing objects.

BEGIN;
CREATE EXTENSION IF NOT EXISTS pgcrypto;

CREATE TABLE accounts (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  telegram_id text NOT NULL UNIQUE CHECK (telegram_id ~ '^[0-9]{1,24}$'),
  first_name text NOT NULL CHECK (length(first_name) BETWEEN 1 AND 128),
  last_name text CHECK (last_name IS NULL OR length(last_name) <= 128),
  username text CHECK (username IS NULL OR length(username) <= 64),
  photo_url text CHECK (photo_url IS NULL OR length(photo_url) <= 2048),
  is_banned boolean NOT NULL DEFAULT false,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE account_wallets (
  account_id uuid PRIMARY KEY REFERENCES accounts(id) ON DELETE CASCADE,
  gold bigint NOT NULL DEFAULT 0 CHECK (gold >= 0),
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE gold_ledger (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  account_id uuid NOT NULL REFERENCES accounts(id),
  delta bigint NOT NULL CHECK (delta <> 0),
  balance_after bigint NOT NULL CHECK (balance_after >= 0),
  reason text NOT NULL CHECK (length(reason) BETWEEN 2 AND 80),
  reference_key text NOT NULL CHECK (length(reference_key) BETWEEN 8 AND 160),
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE(account_id, reference_key)
);

CREATE TABLE worlds (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  slug text NOT NULL UNIQUE,
  name text NOT NULL,
  map_width integer NOT NULL DEFAULT 4096 CHECK (map_width BETWEEN 256 AND 20000),
  map_height integer NOT NULL DEFAULT 4096 CHECK (map_height BETWEEN 256 AND 20000),
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE seasons (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  world_id uuid NOT NULL REFERENCES worlds(id),
  season_number integer NOT NULL CHECK (season_number > 0),
  status text NOT NULL CHECK (status IN ('scheduled','active','settling','archived')),
  starts_at timestamptz NOT NULL,
  ends_at timestamptz NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  CHECK (ends_at > starts_at),
  CHECK (ends_at - starts_at = interval '45 days'),
  UNIQUE(world_id, season_number),
  UNIQUE(id, world_id)
);
CREATE UNIQUE INDEX seasons_one_active_per_world ON seasons(world_id) WHERE status = 'active';

CREATE TABLE season_memberships (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  account_id uuid NOT NULL REFERENCES accounts(id),
  season_id uuid NOT NULL,
  world_id uuid NOT NULL,
  display_name text NOT NULL CHECK (length(display_name) BETWEEN 1 AND 80),
  x integer NOT NULL CHECK (x >= 0),
  y integer NOT NULL CHECK (y >= 0),
  is_npc boolean NOT NULL DEFAULT false,
  joined_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE(account_id, season_id),
  UNIQUE(season_id, x, y),
  UNIQUE(id, season_id, world_id),
  FOREIGN KEY (season_id, world_id) REFERENCES seasons(id, world_id)
);
CREATE INDEX season_memberships_account_idx ON season_memberships(account_id, joined_at DESC);
CREATE INDEX season_memberships_map_idx ON season_memberships(season_id, x, y);

CREATE TABLE seasonal_resources (
  membership_id uuid PRIMARY KEY REFERENCES season_memberships(id) ON DELETE CASCADE,
  food bigint NOT NULL DEFAULT 100000 CHECK (food >= 0),
  wood bigint NOT NULL DEFAULT 100000 CHECK (wood >= 0),
  stone bigint NOT NULL DEFAULT 100000 CHECK (stone >= 0),
  iron bigint NOT NULL DEFAULT 100000 CHECK (iron >= 0),
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE resource_ledger (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  membership_id uuid NOT NULL REFERENCES season_memberships(id),
  resource_code text NOT NULL CHECK (resource_code IN ('food','wood','stone','iron')),
  delta bigint NOT NULL CHECK (delta <> 0),
  balance_after bigint NOT NULL CHECK (balance_after >= 0),
  reason text NOT NULL,
  reference_key text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE(membership_id, resource_code, reference_key)
);

CREATE TABLE building_catalog (
  code text PRIMARY KEY,
  name text NOT NULL,
  max_level integer NOT NULL CHECK (max_level BETWEEN 1 AND 100),
  base_seconds integer NOT NULL CHECK (base_seconds > 0),
  cost_curve jsonb NOT NULL DEFAULT '{}'::jsonb,
  enabled boolean NOT NULL DEFAULT true
);
CREATE TABLE troop_catalog (
  code text PRIMARY KEY,
  name text NOT NULL,
  attack integer NOT NULL CHECK (attack >= 0),
  defense integer NOT NULL CHECK (defense >= 0),
  speed integer NOT NULL CHECK (speed > 0),
  carry_capacity integer NOT NULL DEFAULT 0 CHECK (carry_capacity >= 0),
  training_seconds integer NOT NULL CHECK (training_seconds > 0),
  cost jsonb NOT NULL DEFAULT '{}'::jsonb,
  enabled boolean NOT NULL DEFAULT true
);
CREATE TABLE seasonal_buildings (
  membership_id uuid NOT NULL REFERENCES season_memberships(id) ON DELETE CASCADE,
  building_code text NOT NULL REFERENCES building_catalog(code),
  level integer NOT NULL DEFAULT 0 CHECK (level >= 0),
  updated_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY(membership_id, building_code)
);
CREATE TABLE seasonal_troops (
  membership_id uuid NOT NULL REFERENCES season_memberships(id) ON DELETE CASCADE,
  troop_code text NOT NULL REFERENCES troop_catalog(code),
  quantity bigint NOT NULL DEFAULT 0 CHECK (quantity >= 0),
  wounded bigint NOT NULL DEFAULT 0 CHECK (wounded >= 0 AND wounded <= quantity),
  updated_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY(membership_id, troop_code)
);

CREATE TABLE seasonal_queues (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  membership_id uuid NOT NULL REFERENCES season_memberships(id) ON DELETE CASCADE,
  queue_type text NOT NULL CHECK (queue_type IN ('building','training','healing')),
  payload jsonb NOT NULL,
  status text NOT NULL CHECK (status IN ('running','completed','cancelled','failed')),
  idempotency_key text NOT NULL,
  starts_at timestamptz NOT NULL DEFAULT now(),
  completes_at timestamptz NOT NULL,
  settled_at timestamptz,
  failure_code text,
  created_at timestamptz NOT NULL DEFAULT now(),
  CHECK (completes_at > starts_at),
  UNIQUE(membership_id, queue_type, idempotency_key)
);
CREATE INDEX seasonal_queues_due_idx ON seasonal_queues(completes_at, id) WHERE status = 'running';
CREATE INDEX seasonal_queues_membership_idx ON seasonal_queues(membership_id, created_at DESC);

CREATE TABLE npc_settlements (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  season_id uuid NOT NULL REFERENCES seasons(id) ON DELETE CASCADE,
  faction_code text NOT NULL CHECK (faction_code IN ('black','green','blue','yellow','brown')),
  name text NOT NULL,
  x integer NOT NULL CHECK (x >= 0),
  y integer NOT NULL CHECK (y >= 0),
  level integer NOT NULL DEFAULT 1 CHECK (level BETWEEN 1 AND 100),
  garrison jsonb NOT NULL DEFAULT '{}'::jsonb,
  captured_by uuid REFERENCES season_memberships(id),
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE(season_id, x, y)
);
CREATE INDEX npc_settlements_map_idx ON npc_settlements(season_id, x, y);

CREATE TABLE marches (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  season_id uuid NOT NULL REFERENCES seasons(id) ON DELETE CASCADE,
  owner_membership_id uuid NOT NULL REFERENCES season_memberships(id),
  target_membership_id uuid REFERENCES season_memberships(id),
  target_npc_id uuid REFERENCES npc_settlements(id),
  origin_x integer NOT NULL,
  origin_y integer NOT NULL,
  target_x integer NOT NULL,
  target_y integer NOT NULL,
  commander_code text,
  troop_manifest jsonb NOT NULL,
  status text NOT NULL CHECK (status IN ('marching','returning','completed','cancelled','resolved')),
  departs_at timestamptz NOT NULL,
  arrives_at timestamptz NOT NULL,
  idempotency_key text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  CHECK ((target_membership_id IS NOT NULL)::integer + (target_npc_id IS NOT NULL)::integer = 1),
  CHECK (arrives_at > departs_at),
  UNIQUE(owner_membership_id, idempotency_key)
);
CREATE INDEX marches_due_idx ON marches(arrives_at, id) WHERE status IN ('marching','returning');
CREATE INDEX marches_owner_idx ON marches(owner_membership_id, created_at DESC);

CREATE TABLE battle_reports (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  season_id uuid NOT NULL REFERENCES seasons(id) ON DELETE CASCADE,
  attacker_membership_id uuid NOT NULL REFERENCES season_memberships(id),
  defender_membership_id uuid REFERENCES season_memberships(id),
  npc_settlement_id uuid REFERENCES npc_settlements(id),
  march_id uuid REFERENCES marches(id),
  outcome text NOT NULL CHECK (outcome IN ('attacker_win','defender_win','draw','scout')),
  report jsonb NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  CHECK ((defender_membership_id IS NOT NULL)::integer + (npc_settlement_id IS NOT NULL)::integer = 1)
);
CREATE INDEX battle_reports_attacker_idx ON battle_reports(attacker_membership_id, created_at DESC);
CREATE INDEX battle_reports_defender_idx ON battle_reports(defender_membership_id, created_at DESC) WHERE defender_membership_id IS NOT NULL;

CREATE TABLE clans (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  season_id uuid NOT NULL REFERENCES seasons(id) ON DELETE CASCADE,
  name text NOT NULL CHECK (length(name) BETWEEN 3 AND 32),
  tag text NOT NULL CHECK (length(tag) BETWEEN 2 AND 6),
  leader_membership_id uuid NOT NULL REFERENCES season_memberships(id),
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE(season_id, name),
  UNIQUE(season_id, tag)
);
CREATE TABLE clan_members (
  clan_id uuid NOT NULL REFERENCES clans(id) ON DELETE CASCADE,
  membership_id uuid NOT NULL REFERENCES season_memberships(id) ON DELETE CASCADE,
  role text NOT NULL CHECK (role IN ('leader','officer','member')),
  joined_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY(clan_id, membership_id),
  UNIQUE(membership_id)
);

CREATE TABLE command_idempotency (
  actor_membership_id uuid NOT NULL REFERENCES season_memberships(id) ON DELETE CASCADE,
  command_scope text NOT NULL,
  idempotency_key text NOT NULL,
  request_hash text NOT NULL,
  response jsonb,
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY(actor_membership_id, command_scope, idempotency_key)
);
CREATE TABLE telegram_webhook_inbox (
  update_id bigint PRIMARY KEY,
  payload jsonb NOT NULL,
  received_at timestamptz NOT NULL DEFAULT now(),
  processed_at timestamptz,
  attempts integer NOT NULL DEFAULT 0 CHECK (attempts >= 0),
  last_error text
);

COMMIT;
