-- RISE OF CLANS V2: season-end pirate invasion.
-- The pirate host is inexhaustible: every resolved engagement generates fresh
-- enemy losses for scoring, but never decrements a shared enemy garrison.
-- Event window: day 42 through the end of day 44; day 45 is winner registration.
BEGIN;

CREATE TABLE IF NOT EXISTS pirate_invasions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  season_id uuid NOT NULL UNIQUE REFERENCES seasons(id) ON DELETE CASCADE,
  landing_x integer NOT NULL DEFAULT 400 CHECK (landing_x BETWEEN 0 AND 799),
  landing_y integer NOT NULL DEFAULT 8 CHECK (landing_y BETWEEN 0 AND 559),
  arrives_at timestamptz NOT NULL,
  retreats_at timestamptz NOT NULL,
  status text NOT NULL DEFAULT 'scheduled'
    CHECK (status IN ('scheduled','active','retreated','settled')),
  retreated_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  CHECK (retreats_at > arrives_at)
);
CREATE INDEX IF NOT EXISTS pirate_invasions_due_idx ON pirate_invasions(status,retreats_at);

CREATE TABLE IF NOT EXISTS pirate_attack_marches (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  invasion_id uuid NOT NULL REFERENCES pirate_invasions(id) ON DELETE CASCADE,
  season_id uuid NOT NULL REFERENCES seasons(id) ON DELETE CASCADE,
  owner_membership_id uuid NOT NULL REFERENCES season_memberships(id) ON DELETE CASCADE,
  troop_manifest jsonb NOT NULL CHECK (jsonb_typeof(troop_manifest)='object'),
  status text NOT NULL DEFAULT 'marching'
    CHECK (status IN ('marching','resolved','cancelled')),
  request_id text NOT NULL CHECK (length(request_id) BETWEEN 8 AND 128),
  request_hash text NOT NULL,
  response jsonb NOT NULL DEFAULT '{}'::jsonb,
  departs_at timestamptz NOT NULL DEFAULT now(),
  arrives_at timestamptz NOT NULL,
  resolved_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE(owner_membership_id,request_id)
);
CREATE INDEX IF NOT EXISTS pirate_attack_marches_due_idx
  ON pirate_attack_marches(arrives_at,id) WHERE status='marching';
CREATE INDEX IF NOT EXISTS pirate_attack_marches_owner_idx
  ON pirate_attack_marches(owner_membership_id,created_at DESC);

CREATE TABLE IF NOT EXISTS pirate_battle_reports (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  march_id uuid NOT NULL UNIQUE REFERENCES pirate_attack_marches(id) ON DELETE CASCADE,
  invasion_id uuid NOT NULL REFERENCES pirate_invasions(id) ON DELETE CASCADE,
  season_id uuid NOT NULL REFERENCES seasons(id) ON DELETE CASCADE,
  attacker_membership_id uuid NOT NULL REFERENCES season_memberships(id) ON DELETE CASCADE,
  clan_id uuid,
  attacker_power numeric NOT NULL CHECK (attacker_power >= 0),
  pressure_factor numeric NOT NULL CHECK (pressure_factor >= 1),
  pirates_killed bigint NOT NULL CHECK (pirates_killed >= 0),
  damage_score numeric NOT NULL CHECK (damage_score >= 0),
  troop_losses jsonb NOT NULL DEFAULT '{}'::jsonb,
  wounded_manifest jsonb NOT NULL DEFAULT '{}'::jsonb,
  survivor_manifest jsonb NOT NULL DEFAULT '{}'::jsonb,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS pirate_battle_reports_player_idx
  ON pirate_battle_reports(season_id,attacker_membership_id,created_at DESC);

CREATE TABLE IF NOT EXISTS pirate_player_scores (
  season_id uuid NOT NULL REFERENCES seasons(id) ON DELETE CASCADE,
  membership_id uuid NOT NULL REFERENCES season_memberships(id) ON DELETE CASCADE,
  pirates_killed bigint NOT NULL DEFAULT 0 CHECK (pirates_killed >= 0),
  damage_score numeric NOT NULL DEFAULT 0 CHECK (damage_score >= 0),
  attacks integer NOT NULL DEFAULT 0 CHECK (attacks >= 0),
  troops_lost bigint NOT NULL DEFAULT 0 CHECK (troops_lost >= 0),
  updated_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY(season_id,membership_id)
);
CREATE INDEX IF NOT EXISTS pirate_player_scores_rank_idx
  ON pirate_player_scores(season_id,pirates_killed DESC,damage_score DESC);

CREATE TABLE IF NOT EXISTS pirate_clan_scores (
  season_id uuid NOT NULL REFERENCES seasons(id) ON DELETE CASCADE,
  clan_id uuid NOT NULL,
  clan_name text NOT NULL,
  clan_tag text NOT NULL,
  clan_emblem text NOT NULL DEFAULT '🏴‍☠️',
  clan_color text NOT NULL DEFAULT '#d4af37',
  pirates_killed bigint NOT NULL DEFAULT 0 CHECK (pirates_killed >= 0),
  damage_score numeric NOT NULL DEFAULT 0 CHECK (damage_score >= 0),
  attacks integer NOT NULL DEFAULT 0 CHECK (attacks >= 0),
  updated_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY(season_id,clan_id)
);
CREATE INDEX IF NOT EXISTS pirate_clan_scores_rank_idx
  ON pirate_clan_scores(season_id,pirates_killed DESC,damage_score DESC);

CREATE TABLE IF NOT EXISTS pirate_event_winners (
  season_id uuid NOT NULL REFERENCES seasons(id) ON DELETE CASCADE,
  winner_kind text NOT NULL CHECK (winner_kind IN ('player','clan')),
  rank integer NOT NULL CHECK (rank BETWEEN 1 AND 100),
  membership_id uuid,
  player_name text,
  clan_id uuid,
  clan_name text,
  clan_tag text,
  clan_emblem text,
  clan_color text,
  pirates_killed bigint NOT NULL CHECK (pirates_killed >= 0),
  damage_score numeric NOT NULL CHECK (damage_score >= 0),
  reward_status text NOT NULL DEFAULT 'pending_config'
    CHECK (reward_status IN ('pending_config','pending','paid')),
  reward_payload jsonb NOT NULL DEFAULT '{}'::jsonb,
  recorded_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY(season_id,winner_kind,rank),
  CHECK (
    (winner_kind='player' AND membership_id IS NOT NULL AND clan_id IS NULL) OR
    (winner_kind='clan' AND clan_id IS NOT NULL AND membership_id IS NULL)
  )
);

-- Day 42 starts at starts_at + 41 days. The fleet retreats at the start of day 45,
-- which is the end of day 44 and leaves the full final day for results/rewards.
CREATE OR REPLACE FUNCTION ensure_pirate_invasion(p_season_id uuid)
RETURNS jsonb LANGUAGE plpgsql AS $$
DECLARE v_row pirate_invasions%ROWTYPE;
BEGIN
  INSERT INTO pirate_invasions(season_id,arrives_at,retreats_at)
  SELECT s.id,s.starts_at+interval '41 days',s.starts_at+interval '44 days'
  FROM seasons s WHERE s.id=p_season_id
  ON CONFLICT(season_id) DO NOTHING;

  UPDATE pirate_invasions pi SET
    status=CASE
      WHEN pi.status='settled' THEN 'settled'
      WHEN now()>=pi.retreats_at THEN 'retreated'
      WHEN now()>=pi.arrives_at THEN 'active'
      ELSE 'scheduled'
    END,
    retreated_at=CASE WHEN now()>=pi.retreats_at THEN COALESCE(pi.retreated_at,pi.retreats_at) ELSE pi.retreated_at END
  WHERE pi.season_id=p_season_id;

  SELECT * INTO v_row FROM pirate_invasions WHERE season_id=p_season_id;
  IF NOT FOUND THEN RAISE EXCEPTION 'season_not_found'; END IF;
  RETURN jsonb_build_object(
    'id',v_row.id,'seasonId',v_row.season_id,'status',v_row.status,
    'landing',jsonb_build_object('x',v_row.landing_x,'y',v_row.landing_y,'coast','north'),
    'arrivesAt',v_row.arrives_at,'retreatsAt',v_row.retreats_at,
    'inexhaustible',true
  );
END $$;

CREATE OR REPLACE FUNCTION dispatch_pirate_attack(
  p_owner uuid,p_manifest jsonb,p_request_id text
) RETURNS jsonb LANGUAGE plpgsql AS $$
DECLARE
  v_season uuid;
  v_x integer;
  v_y integer;
  v_invasion pirate_invasions%ROWTYPE;
  v_old_hash text;
  v_old_response jsonb;
  v_hash text;
  v_kind text;
  v_count bigint;
  v_owned bigint;
  v_total bigint:=0;
  v_speed numeric;
  v_distance numeric;
  v_seconds integer;
  v_arrives timestamptz;
  v_active integer;
  v_march uuid;
  v_response jsonb;
BEGIN
  IF p_request_id !~ '^[A-Za-z0-9:_-]{8,128}$' THEN RAISE EXCEPTION 'invalid_idempotency_key'; END IF;
  IF jsonb_typeof(p_manifest)<>'object' OR p_manifest='{}'::jsonb THEN RAISE EXCEPTION 'invalid_troop_manifest'; END IF;
  v_hash:=md5(p_manifest::text);

  SELECT sm.season_id,sm.x,sm.y INTO v_season,v_x,v_y
  FROM season_memberships sm WHERE sm.id=p_owner AND sm.is_npc=false FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'attacker_membership_not_found'; END IF;

  SELECT request_hash,response INTO v_old_hash,v_old_response
  FROM pirate_attack_marches WHERE owner_membership_id=p_owner AND request_id=p_request_id FOR UPDATE;
  IF FOUND THEN
    IF v_old_hash IS DISTINCT FROM v_hash THEN RAISE EXCEPTION 'idempotency_key_reused'; END IF;
    RETURN v_old_response;
  END IF;

  PERFORM ensure_pirate_invasion(v_season);
  SELECT * INTO v_invasion FROM pirate_invasions WHERE season_id=v_season FOR UPDATE;
  IF v_invasion.status<>'active' OR now()<v_invasion.arrives_at OR now()>=v_invasion.retreats_at THEN
    RAISE EXCEPTION 'pirate_event_not_active';
  END IF;

  SELECT count(*)::integer INTO v_active FROM pirate_attack_marches
  WHERE owner_membership_id=p_owner AND status='marching';
  IF v_active>=3 THEN RAISE EXCEPTION 'pirate_attack_limit_reached'; END IF;

  FOR v_kind,v_count IN SELECT key,value::bigint FROM jsonb_each_text(p_manifest) LOOP
    IF v_kind !~ '^[a-z0-9_-]{2,40}$' OR v_count<1 OR v_count>50000 THEN
      RAISE EXCEPTION 'invalid_troop_manifest';
    END IF;
    IF NOT EXISTS(SELECT 1 FROM troop_catalog WHERE code=v_kind AND enabled AND v_kind<>'spy') THEN
      RAISE EXCEPTION 'troop_not_available';
    END IF;
    SELECT quantity-wounded INTO v_owned FROM seasonal_troops
      WHERE membership_id=p_owner AND troop_code=v_kind FOR UPDATE;
    IF NOT FOUND OR v_owned<v_count THEN RAISE EXCEPTION 'insufficient_troops'; END IF;
    SELECT speed INTO v_speed FROM troop_catalog WHERE code=v_kind;
    v_total:=v_total+v_count;
  END LOOP;
  IF v_total<1 OR v_total>50000 THEN RAISE EXCEPTION 'invalid_army_size'; END IF;

  SELECT min(tc.speed) INTO v_speed
  FROM troop_catalog tc JOIN jsonb_each_text(p_manifest) e ON e.key=tc.code
  WHERE e.value::bigint>0;
  v_distance:=sqrt(power((v_invasion.landing_x-v_x)::numeric,2)+power((v_invasion.landing_y-v_y)::numeric,2));
  v_seconds:=LEAST(86400,GREATEST(45,ceil(v_distance/GREATEST(0.01,0.12*COALESCE(v_speed,1)))::integer));
  v_arrives:=now()+make_interval(secs=>v_seconds);
  IF v_arrives>=v_invasion.retreats_at THEN RAISE EXCEPTION 'pirate_event_closing'; END IF;

  FOR v_kind,v_count IN SELECT key,value::bigint FROM jsonb_each_text(p_manifest) LOOP
    UPDATE seasonal_troops SET quantity=quantity-v_count,updated_at=now()
      WHERE membership_id=p_owner AND troop_code=v_kind;
  END LOOP;

  INSERT INTO pirate_attack_marches(invasion_id,season_id,owner_membership_id,troop_manifest,
    request_id,request_hash,departs_at,arrives_at)
  VALUES(v_invasion.id,v_season,p_owner,p_manifest,p_request_id,v_hash,now(),v_arrives)
  RETURNING id INTO v_march;

  v_response:=jsonb_build_object('marchId',v_march,'status','marching',
    'arrivesAt',v_arrives,'durationSeconds',v_seconds,
    'targetX',v_invasion.landing_x,'targetY',v_invasion.landing_y,
    'inexhaustibleEnemy',true);
  UPDATE pirate_attack_marches SET response=v_response WHERE id=v_march;
  RETURN v_response;
END $$;

-- Every attack fights a fresh, population-scaled enemy detachment. Enemy casualties
-- are scored but never subtracted from a shared garrison: the pirate host is infinite.
CREATE OR REPLACE FUNCTION settle_due_pirate_attacks(p_limit integer DEFAULT 100)
RETURNS integer LANGUAGE plpgsql AS $$
DECLARE
  m pirate_attack_marches%ROWTYPE;
  v_event pirate_invasions%ROWTYPE;
  v_kind text;
  v_count bigint;
  v_total bigint;
  v_power numeric;
  v_players integer;
  v_pressure numeric;
  v_loss_rate numeric;
  v_loss bigint;
  v_wound bigint;
  v_dead bigint;
  v_kills bigint;
  v_losses jsonb;
  v_wounded jsonb;
  v_survivors jsonb;
  v_clan uuid;
  v_clan_name text;
  v_clan_tag text;
  v_clan_emblem text;
  v_clan_color text;
  v_done integer:=0;
BEGIN
  FOR m IN
    SELECT * FROM pirate_attack_marches
    WHERE status='marching' AND arrives_at<=now()
    ORDER BY arrives_at,id
    LIMIT LEAST(GREATEST(p_limit,1),500)
    FOR UPDATE SKIP LOCKED
  LOOP
    SELECT * INTO v_event FROM pirate_invasions WHERE id=m.invasion_id FOR UPDATE;
    IF v_event.status<>'active' OR now()>=v_event.retreats_at THEN
      FOR v_kind,v_count IN SELECT key,value::bigint FROM jsonb_each_text(m.troop_manifest) LOOP
        UPDATE seasonal_troops SET quantity=quantity+v_count,updated_at=now()
          WHERE membership_id=m.owner_membership_id AND troop_code=v_kind;
      END LOOP;
      UPDATE pirate_attack_marches SET status='cancelled',resolved_at=now() WHERE id=m.id;
      v_done:=v_done+1;
      CONTINUE;
    END IF;

    SELECT COALESCE(sum(e.value::numeric*tc.attack),0),
           COALESCE(sum(e.value::bigint),0)
      INTO v_power,v_total
    FROM jsonb_each_text(m.troop_manifest) e
    JOIN troop_catalog tc ON tc.code=e.key;
    SELECT count(*)::integer INTO v_players
      FROM season_memberships WHERE season_id=m.season_id AND is_npc=false;
    v_pressure:=1+LEAST(2,GREATEST(0,v_players-1)::numeric/250);
    v_loss_rate:=LEAST(0.50,0.18+0.08*v_pressure);
    v_kills:=GREATEST(1,floor(v_total*(0.30+0.05*v_pressure))::bigint);
    v_losses:='{}'::jsonb;v_wounded:='{}'::jsonb;v_survivors:='{}'::jsonb;

    FOR v_kind,v_count IN SELECT key,value::bigint FROM jsonb_each_text(m.troop_manifest) LOOP
      v_loss:=LEAST(v_count,GREATEST(0,round(v_count*v_loss_rate)::bigint));
      v_wound:=floor(v_loss*0.35)::bigint;
      v_dead:=v_loss-v_wound;
      IF v_loss>0 THEN v_losses:=v_losses||jsonb_build_object(v_kind,v_loss); END IF;
      IF v_wound>0 THEN v_wounded:=v_wounded||jsonb_build_object(v_kind,v_wound); END IF;
      IF v_count-v_loss>0 THEN v_survivors:=v_survivors||jsonb_build_object(v_kind,v_count-v_loss); END IF;
      IF v_count-v_loss>0 THEN
        UPDATE seasonal_troops SET quantity=quantity+(v_count-v_loss),updated_at=now()
          WHERE membership_id=m.owner_membership_id AND troop_code=v_kind;
      END IF;
      IF v_wound>0 THEN
        UPDATE seasonal_troops SET quantity=quantity+v_wound,wounded=wounded+v_wound,updated_at=now()
          WHERE membership_id=m.owner_membership_id AND troop_code=v_kind;
      END IF;
    END LOOP;

    SELECT c.id,c.name,c.tag,c.emblem,c.color
      INTO v_clan,v_clan_name,v_clan_tag,v_clan_emblem,v_clan_color
      FROM clan_members cm JOIN clans c ON c.id=cm.clan_id
      WHERE cm.membership_id=m.owner_membership_id LIMIT 1;
    INSERT INTO pirate_battle_reports(march_id,invasion_id,season_id,attacker_membership_id,clan_id,
      attacker_power,pressure_factor,pirates_killed,damage_score,troop_losses,wounded_manifest,survivor_manifest)
    VALUES(m.id,m.invasion_id,m.season_id,m.owner_membership_id,v_clan,
      v_power,v_pressure,v_kills,v_power*v_pressure,v_losses,v_wounded,v_survivors);

    INSERT INTO pirate_player_scores(season_id,membership_id,pirates_killed,damage_score,attacks,troops_lost)
    VALUES(m.season_id,m.owner_membership_id,v_kills,v_power*v_pressure,1,
      COALESCE((SELECT sum(value::bigint) FROM jsonb_each_text(v_losses)),0))
    ON CONFLICT(season_id,membership_id) DO UPDATE SET
      pirates_killed=pirate_player_scores.pirates_killed+EXCLUDED.pirates_killed,
      damage_score=pirate_player_scores.damage_score+EXCLUDED.damage_score,
      attacks=pirate_player_scores.attacks+1,
      troops_lost=pirate_player_scores.troops_lost+EXCLUDED.troops_lost,
      updated_at=now();

    IF v_clan IS NOT NULL THEN
      INSERT INTO pirate_clan_scores(season_id,clan_id,clan_name,clan_tag,clan_emblem,clan_color,
        pirates_killed,damage_score,attacks)
      VALUES(m.season_id,v_clan,v_clan_name,v_clan_tag,v_clan_emblem,v_clan_color,v_kills,v_power*v_pressure,1)
      ON CONFLICT(season_id,clan_id) DO UPDATE SET
        clan_name=EXCLUDED.clan_name,clan_tag=EXCLUDED.clan_tag,
        clan_emblem=EXCLUDED.clan_emblem,clan_color=EXCLUDED.clan_color,
        pirates_killed=pirate_clan_scores.pirates_killed+EXCLUDED.pirates_killed,
        damage_score=pirate_clan_scores.damage_score+EXCLUDED.damage_score,
        attacks=pirate_clan_scores.attacks+1,updated_at=now();
    END IF;

    UPDATE pirate_attack_marches SET status='resolved',resolved_at=now() WHERE id=m.id;
    v_done:=v_done+1;
  END LOOP;
  RETURN v_done;
END $$;

-- Called by the minute scheduler. It snapshots player and clan winners exactly once
-- when the fleet retreats; day 45 is reserved for displaying/settling those results.
CREATE OR REPLACE FUNCTION finalize_due_pirate_invasions(p_limit integer DEFAULT 100)
RETURNS integer LANGUAGE plpgsql AS $$
DECLARE
  v_event pirate_invasions%ROWTYPE;
  v_done integer:=0;
BEGIN
  FOR v_event IN
    SELECT * FROM pirate_invasions
    WHERE status IN ('active','retreated') AND retreats_at<=now()
    ORDER BY retreats_at,season_id
    LIMIT LEAST(GREATEST(p_limit,1),500)
    FOR UPDATE SKIP LOCKED
  LOOP
    UPDATE pirate_invasions SET status='settled',retreated_at=COALESCE(retreated_at,retreats_at)
      WHERE id=v_event.id;

    INSERT INTO pirate_event_winners(season_id,winner_kind,rank,membership_id,player_name,pirates_killed,damage_score)
    SELECT v_event.season_id,'player',ranked.rank,ranked.membership_id,ranked.player_name,
      ranked.pirates_killed,ranked.damage_score
    FROM (
      SELECT ps.membership_id,sm.display_name AS player_name,ps.pirates_killed,ps.damage_score,
        row_number() OVER(ORDER BY ps.pirates_killed DESC,ps.damage_score DESC,ps.membership_id)::integer AS rank
      FROM pirate_player_scores ps JOIN season_memberships sm ON sm.id=ps.membership_id
      WHERE ps.season_id=v_event.season_id
    ) ranked WHERE ranked.rank<=100
    ON CONFLICT(season_id,winner_kind,rank) DO NOTHING;

    INSERT INTO pirate_event_winners(season_id,winner_kind,rank,clan_id,clan_name,clan_tag,clan_emblem,clan_color,pirates_killed,damage_score)
    SELECT v_event.season_id,'clan',ranked.rank,ranked.clan_id,ranked.clan_name,
      ranked.clan_tag,ranked.clan_emblem,ranked.clan_color,ranked.pirates_killed,ranked.damage_score
    FROM (
      SELECT clan_id,clan_name,clan_tag,clan_emblem,clan_color,pirates_killed,damage_score,
        row_number() OVER(ORDER BY pirates_killed DESC,damage_score DESC,clan_id)::integer AS rank
      FROM pirate_clan_scores WHERE season_id=v_event.season_id
    ) ranked WHERE ranked.rank<=100
    ON CONFLICT(season_id,winner_kind,rank) DO NOTHING;
    v_done:=v_done+1;
  END LOOP;
  RETURN v_done;
END $$;

COMMIT;
