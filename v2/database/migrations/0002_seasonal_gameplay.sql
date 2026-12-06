-- Every mutable game entity is scoped to one season membership.
CREATE TABLE seasonal_resources (
 membership_id uuid PRIMARY KEY REFERENCES season_memberships(id) ON DELETE CASCADE,
 food bigint NOT NULL DEFAULT 100000 CHECK(food>=0),
 wood bigint NOT NULL DEFAULT 100000 CHECK(wood>=0),
 stone bigint NOT NULL DEFAULT 100000 CHECK(stone>=0),
 iron bigint NOT NULL DEFAULT 100000 CHECK(iron>=0),
 updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE seasonal_buildings (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
 membership_id uuid NOT NULL REFERENCES season_memberships(id) ON DELETE CASCADE,
 building_code text NOT NULL, level integer NOT NULL DEFAULT 1 CHECK(level>0),
 state jsonb NOT NULL DEFAULT '{}'::jsonb, updated_at timestamptz NOT NULL DEFAULT now(),
 UNIQUE(membership_id,building_code)
);
CREATE TABLE seasonal_troops (
 membership_id uuid NOT NULL REFERENCES season_memberships(id) ON DELETE CASCADE,
 troop_code text NOT NULL, quantity bigint NOT NULL DEFAULT 0 CHECK(quantity>=0 AND quantity<=10000000),
 wounded bigint NOT NULL DEFAULT 0 CHECK(wounded>=0 AND wounded<=quantity),
 updated_at timestamptz NOT NULL DEFAULT now(), PRIMARY KEY(membership_id,troop_code)
);
CREATE TABLE seasonal_commanders (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
 membership_id uuid NOT NULL REFERENCES season_memberships(id) ON DELETE CASCADE,
 commander_code text NOT NULL, level integer NOT NULL DEFAULT 1 CHECK(level>0),
 experience bigint NOT NULL DEFAULT 0 CHECK(experience>=0),
 state jsonb NOT NULL DEFAULT '{}'::jsonb, UNIQUE(membership_id,commander_code)
);
CREATE TABLE seasonal_queues (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
 membership_id uuid NOT NULL REFERENCES season_memberships(id) ON DELETE CASCADE,
 queue_type text NOT NULL CHECK(queue_type IN('building','training','research','healing')),
 payload jsonb NOT NULL, starts_at timestamptz NOT NULL, completes_at timestamptz NOT NULL,
 status text NOT NULL DEFAULT 'queued' CHECK(status IN('queued','running','completed','cancelled')),
 idempotency_key text NOT NULL, created_at timestamptz NOT NULL DEFAULT now(),
 CHECK(completes_at>=starts_at), UNIQUE(membership_id,idempotency_key)
);
CREATE INDEX seasonal_queues_due ON seasonal_queues(status,completes_at) WHERE status IN('queued','running');

CREATE TABLE castles (
 membership_id uuid PRIMARY KEY REFERENCES season_memberships(id) ON DELETE CASCADE,
 x integer NOT NULL, y integer NOT NULL, castle_skin_code text,
 updated_at timestamptz NOT NULL DEFAULT now()
);
-- Coordinate uniqueness is enforced centrally by map_occupancy (world, season, x, y).
-- Prevent duplicate occupancy within a world-season, not merely per membership.
ALTER TABLE season_memberships ADD CONSTRAINT season_membership_scope_unique UNIQUE(id,world_id,season_id);
ALTER TABLE season_memberships ADD CONSTRAINT season_membership_season_unique UNIQUE(id,season_id);
CREATE TABLE map_occupancy (
 world_id uuid NOT NULL REFERENCES worlds(id), season_id uuid NOT NULL REFERENCES seasons(id),
 x integer NOT NULL, y integer NOT NULL, membership_id uuid NOT NULL REFERENCES season_memberships(id) ON DELETE CASCADE,
 occupied_at timestamptz NOT NULL DEFAULT now(),
 PRIMARY KEY(world_id,season_id,x,y), UNIQUE(membership_id),
 FOREIGN KEY(membership_id,world_id,season_id)
   REFERENCES season_memberships(id,world_id,season_id) ON DELETE CASCADE
);

CREATE TABLE seasonal_clans (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(), world_id uuid NOT NULL REFERENCES worlds(id),
 season_id uuid NOT NULL REFERENCES seasons(id), name text NOT NULL, tag text NOT NULL,
 leader_membership_id uuid NOT NULL,
 created_at timestamptz NOT NULL DEFAULT now(), UNIQUE(world_id,season_id,tag), UNIQUE(id,season_id),
 FOREIGN KEY(leader_membership_id,world_id,season_id) REFERENCES season_memberships(id,world_id,season_id)
);
CREATE TABLE seasonal_clan_members (
 clan_id uuid NOT NULL, season_id uuid NOT NULL, membership_id uuid NOT NULL REFERENCES season_memberships(id) ON DELETE CASCADE,
 role text NOT NULL DEFAULT 'member' CHECK(role IN('leader','officer','member')),
 joined_at timestamptz NOT NULL DEFAULT now(), PRIMARY KEY(clan_id,membership_id),
 FOREIGN KEY(clan_id,season_id) REFERENCES seasonal_clans(id,season_id) ON DELETE CASCADE,
 FOREIGN KEY(membership_id,season_id) REFERENCES season_memberships(id,season_id) ON DELETE CASCADE
);
CREATE UNIQUE INDEX one_clan_per_membership ON seasonal_clan_members(membership_id);

CREATE TABLE marches (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(), membership_id uuid NOT NULL REFERENCES season_memberships(id) ON DELETE CASCADE,
 target_x integer NOT NULL, target_y integer NOT NULL, march_type text NOT NULL,
 troops jsonb NOT NULL, status text NOT NULL CHECK(status IN('marching','returning','completed','cancelled')),
 arrives_at timestamptz NOT NULL, idempotency_key text NOT NULL,
 created_at timestamptz NOT NULL DEFAULT now(), UNIQUE(membership_id,idempotency_key)
);
CREATE INDEX marches_due ON marches(status,arrives_at) WHERE status IN('marching','returning');
CREATE TABLE battles (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(), world_id uuid NOT NULL REFERENCES worlds(id),
 season_id uuid NOT NULL REFERENCES seasons(id), attacker_membership_id uuid REFERENCES season_memberships(id),
 defender_membership_id uuid REFERENCES season_memberships(id), target_x integer NOT NULL,target_y integer NOT NULL,
 battle_type text NOT NULL, status text NOT NULL CHECK(status IN('pending','resolved','cancelled')),
 result jsonb, resolved_at timestamptz, created_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE battle_reports (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(), battle_id uuid NOT NULL REFERENCES battles(id) ON DELETE CASCADE,
 owner_membership_id uuid NOT NULL REFERENCES season_memberships(id) ON DELETE CASCADE,
 report jsonb NOT NULL, created_at timestamptz NOT NULL DEFAULT now(), UNIQUE(battle_id,owner_membership_id)
);
CREATE TABLE seasonal_quests (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(), season_id uuid NOT NULL REFERENCES seasons(id) ON DELETE CASCADE,
 quest_code text NOT NULL, definition jsonb NOT NULL, UNIQUE(season_id,quest_code)
);
CREATE TABLE membership_quests (
 membership_id uuid NOT NULL REFERENCES season_memberships(id) ON DELETE CASCADE,
 quest_id uuid NOT NULL REFERENCES seasonal_quests(id) ON DELETE CASCADE,
 progress jsonb NOT NULL DEFAULT '{}'::jsonb, status text NOT NULL DEFAULT 'active'
 CHECK(status IN('active','completed','claimed')), updated_at timestamptz NOT NULL DEFAULT now(),
 PRIMARY KEY(membership_id,quest_id)
);
CREATE TABLE season_scores (
 membership_id uuid PRIMARY KEY REFERENCES season_memberships(id) ON DELETE CASCADE,
 score bigint NOT NULL DEFAULT 0 CHECK(score>=0), updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE season_lifecycle_jobs (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(), season_id uuid NOT NULL REFERENCES seasons(id),
 step text NOT NULL CHECK(step IN('freeze','settle','snapshot','rewards','archive','create_next')),
 status text NOT NULL DEFAULT 'pending' CHECK(status IN('pending','running','completed','failed')),
 idempotency_key text NOT NULL UNIQUE, started_at timestamptz, completed_at timestamptz, error_code text
);
CREATE TABLE domain_events (
 id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
 world_id uuid REFERENCES worlds(id), season_id uuid REFERENCES seasons(id),
 membership_id uuid REFERENCES season_memberships(id), event_type text NOT NULL,
 payload jsonb NOT NULL DEFAULT '{}'::jsonb, idempotency_key text UNIQUE,
 created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX domain_events_season_time ON domain_events(season_id,created_at DESC);
