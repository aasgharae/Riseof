-- V2 owner/admin authority. Chat content is intentionally NOT stored in PostgreSQL.
-- Safe to re-run when preview databases already contain some V2 objects.
BEGIN;

CREATE TABLE IF NOT EXISTS game_admins (
  telegram_id text PRIMARY KEY CHECK (telegram_id ~ '^[0-9]{5,20}$'),
  added_by text NOT NULL CHECK (added_by ~ '^[0-9]{5,20}$'),
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS admin_audit_log (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  actor_telegram_id text NOT NULL,
  action text NOT NULL CHECK (length(action) BETWEEN 2 AND 64),
  target_membership_id uuid REFERENCES season_memberships(id) ON DELETE SET NULL,
  details jsonb NOT NULL DEFAULT '{}'::jsonb,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS admin_audit_recent_idx ON admin_audit_log(created_at DESC);

CREATE TABLE IF NOT EXISTS seasonal_profiles (
  membership_id uuid PRIMARY KEY REFERENCES season_memberships(id) ON DELETE CASCADE,
  avatar_id text NOT NULL DEFAULT 'base-warrior-f',
  castle_skin_id text NOT NULL DEFAULT 'castle-royal',
  profile_frame_id text NOT NULL DEFAULT 'frame-default',
  updated_at timestamptz NOT NULL DEFAULT now()
);

-- Bring forward partially-created preview profile tables without dropping player cosmetics.
ALTER TABLE seasonal_profiles
  ADD COLUMN IF NOT EXISTS avatar_id text NOT NULL DEFAULT 'base-warrior-f',
  ADD COLUMN IF NOT EXISTS castle_skin_id text NOT NULL DEFAULT 'castle-royal',
  ADD COLUMN IF NOT EXISTS profile_frame_id text NOT NULL DEFAULT 'frame-default',
  ADD COLUMN IF NOT EXISTS updated_at timestamptz NOT NULL DEFAULT now();

CREATE TABLE IF NOT EXISTS commander_catalog (
  code text PRIMARY KEY,
  name text NOT NULL,
  attack_bonus numeric NOT NULL DEFAULT 0 CHECK (attack_bonus BETWEEN -0.5 AND 2),
  defense_bonus numeric NOT NULL DEFAULT 0 CHECK (defense_bonus BETWEEN -0.5 AND 2),
  speed_bonus numeric NOT NULL DEFAULT 0 CHECK (speed_bonus BETWEEN 0 AND 2),
  wall_ignore numeric NOT NULL DEFAULT 0 CHECK (wall_ignore BETWEEN 0 AND 0.9),
  loss_multiplier numeric NOT NULL DEFAULT 1 CHECK (loss_multiplier BETWEEN 0.1 AND 2),
  enabled boolean NOT NULL DEFAULT true
);

-- Existing preview catalog tables may have been created by an older partial schema.
ALTER TABLE commander_catalog
  ADD COLUMN IF NOT EXISTS name text NOT NULL DEFAULT 'فرمانده',
  ADD COLUMN IF NOT EXISTS attack_bonus numeric NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS defense_bonus numeric NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS speed_bonus numeric NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS wall_ignore numeric NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS loss_multiplier numeric NOT NULL DEFAULT 1,
  ADD COLUMN IF NOT EXISTS enabled boolean NOT NULL DEFAULT true;

CREATE TABLE IF NOT EXISTS seasonal_commanders (
  membership_id uuid NOT NULL REFERENCES season_memberships(id) ON DELETE CASCADE,
  commander_code text NOT NULL REFERENCES commander_catalog(code),
  level integer NOT NULL DEFAULT 1 CHECK (level BETWEEN 1 AND 30),
  is_unlocked boolean NOT NULL DEFAULT false,
  is_active boolean NOT NULL DEFAULT false,
  updated_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY(membership_id,commander_code)
);

-- Upgrade older preview tables in place; preserve existing commander progress.
ALTER TABLE seasonal_commanders
  ADD COLUMN IF NOT EXISTS level integer NOT NULL DEFAULT 1,
  ADD COLUMN IF NOT EXISTS is_unlocked boolean NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS is_active boolean NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS updated_at timestamptz NOT NULL DEFAULT now();
CREATE UNIQUE INDEX IF NOT EXISTS seasonal_one_active_commander
  ON seasonal_commanders(membership_id) WHERE is_active=true;

INSERT INTO commander_catalog(code,name,attack_bonus,defense_bonus,speed_bonus,wall_ignore,loss_multiplier) VALUES
 ('lagerta','لاگرتا',0.34,0.12,0.08,0.00,0.94),
 ('ariana','آریانا',0.12,0.10,0.28,0.00,1.00),
 ('morgana','مورگانا',0.12,0.08,0.05,0.00,0.96),
 ('freya','فریا',0.04,0.28,0.00,0.02,0.72),
 ('celine','سلین',0.22,0.08,0.00,0.00,1.00),
 ('rozhan','روژان',0.10,0.08,0.08,0.00,0.98),
 ('arthur','آرتور',0.24,0.10,0.00,0.00,0.92),
 ('leon','لئون',0.16,0.08,0.18,0.00,1.00),
 ('dragon','دراگون',0.20,0.04,0.00,0.45,1.00),
 ('victor','ویکتور',0.14,0.12,0.04,0.00,0.98),
 ('elric','الریک',0.06,0.30,0.00,0.00,0.76),
 ('kayan','کایان',0.20,0.06,0.04,0.00,1.00)
ON CONFLICT(code) DO NOTHING;

INSERT INTO seasonal_profiles(membership_id)
SELECT id FROM season_memberships
ON CONFLICT(membership_id) DO NOTHING;

INSERT INTO seasonal_commanders(membership_id,commander_code,level,is_unlocked,is_active)
SELECT sm.id,cc.code,1,
       cc.code IN ('lagerta'),
       cc.code='lagerta'
FROM season_memberships sm CROSS JOIN commander_catalog cc
ON CONFLICT(membership_id,commander_code) DO NOTHING;

CREATE OR REPLACE FUNCTION seed_membership_progression() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.is_npc THEN RETURN NEW; END IF;
  INSERT INTO seasonal_profiles(membership_id) VALUES(NEW.id)
    ON CONFLICT(membership_id) DO NOTHING;
  INSERT INTO seasonal_commanders(membership_id,commander_code,level,is_unlocked,is_active)
    SELECT NEW.id,cc.code,1,cc.code IN ('lagerta'),cc.code='lagerta'
    FROM commander_catalog cc
    ON CONFLICT(membership_id,commander_code) DO NOTHING;
  RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS season_membership_progression_seed ON season_memberships;
CREATE TRIGGER season_membership_progression_seed
AFTER INSERT ON season_memberships FOR EACH ROW
EXECUTE FUNCTION seed_membership_progression();

COMMIT;
