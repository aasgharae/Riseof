-- RISE online social layer: shared clans and persisted player chat
ALTER TABLE players ADD COLUMN IF NOT EXISTS social_clan_id uuid;

CREATE TABLE IF NOT EXISTS social_clans (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  world_id uuid NOT NULL REFERENCES worlds(id) ON DELETE CASCADE,
  name varchar(24) NOT NULL,
  name_key varchar(24) NOT NULL,
  owner_player_id uuid NOT NULL REFERENCES players(id) ON DELETE CASCADE,
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE(world_id,name_key)
);
ALTER TABLE players DROP CONSTRAINT IF EXISTS players_social_clan_id_fkey;
ALTER TABLE players ADD CONSTRAINT players_social_clan_id_fkey FOREIGN KEY (social_clan_id) REFERENCES social_clans(id) ON DELETE SET NULL;

CREATE TABLE IF NOT EXISTS social_clan_members (
  clan_id uuid NOT NULL REFERENCES social_clans(id) ON DELETE CASCADE,
  player_id uuid NOT NULL REFERENCES players(id) ON DELETE CASCADE,
  role varchar(12) NOT NULL DEFAULT 'member' CHECK (role IN ('owner','member')),
  joined_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY(clan_id,player_id),
  UNIQUE(player_id)
);
CREATE TABLE IF NOT EXISTS social_clan_requests (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  clan_id uuid NOT NULL REFERENCES social_clans(id) ON DELETE CASCADE,
  player_id uuid NOT NULL REFERENCES players(id) ON DELETE CASCADE,
  status varchar(12) NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','approved','rejected')),
  created_at timestamptz NOT NULL DEFAULT now(),
  reviewed_at timestamptz,
  UNIQUE(clan_id,player_id)
);
CREATE INDEX IF NOT EXISTS social_clan_requests_pending_idx ON social_clan_requests(clan_id,status,created_at);
CREATE TABLE IF NOT EXISTS chat_messages (
  id bigserial PRIMARY KEY,
  world_id uuid NOT NULL REFERENCES worlds(id) ON DELETE CASCADE,
  sender_player_id uuid NOT NULL REFERENCES players(id) ON DELETE CASCADE,
  recipient_player_id uuid REFERENCES players(id) ON DELETE CASCADE,
  clan_id uuid REFERENCES social_clans(id) ON DELETE CASCADE,
  body varchar(500) NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  CHECK ((recipient_player_id IS NOT NULL AND clan_id IS NULL) OR
         (recipient_player_id IS NULL AND clan_id IS NOT NULL))
);
CREATE INDEX IF NOT EXISTS chat_dm_history_idx ON chat_messages(world_id,sender_player_id,recipient_player_id,id DESC);
CREATE INDEX IF NOT EXISTS chat_clan_history_idx ON chat_messages(clan_id,id DESC);
