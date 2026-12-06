-- Season 45-day competitive format: boss on days 42-44; weighted final ranking.
ALTER TABLE season_rewards ALTER COLUMN score TYPE bigint;

CREATE TABLE season_competitive_events (
 id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
 season_id uuid NOT NULL REFERENCES seasons(id) ON DELETE CASCADE,
 membership_id uuid NOT NULL REFERENCES season_memberships(id) ON DELETE CASCADE,
 event_type text NOT NULL CHECK(event_type IN ('kills','clan_capture')),
 amount bigint NOT NULL CHECK(amount>0),
 reference_key text NOT NULL CHECK(length(reference_key) BETWEEN 8 AND 160),
 created_at timestamptz NOT NULL DEFAULT now(),
 UNIQUE(season_id,membership_id,event_type,reference_key),
 FOREIGN KEY(membership_id,season_id) REFERENCES season_memberships(id,season_id) ON DELETE CASCADE
);
CREATE INDEX season_competitive_events_totals
 ON season_competitive_events(season_id,event_type,membership_id);

CREATE OR REPLACE FUNCTION record_season_kills(
 p_membership uuid,p_kills bigint,p_reference text
) RETURNS boolean LANGUAGE plpgsql AS $$
DECLARE v_season uuid;
BEGIN
 IF p_kills IS NULL OR p_kills<=0 OR p_kills>1000000000
    OR p_reference IS NULL OR length(p_reference) NOT BETWEEN 8 AND 160
 THEN RAISE EXCEPTION 'invalid_season_kill_event'; END IF;
 SELECT sm.season_id INTO v_season
 FROM season_memberships sm JOIN seasons s ON s.id=sm.season_id
 WHERE sm.id=p_membership AND s.status='active'
   AND now()<s.ends_at FOR UPDATE OF sm;
 IF NOT FOUND THEN RAISE EXCEPTION 'active_season_membership_required'; END IF;
 INSERT INTO season_competitive_events(season_id,membership_id,event_type,amount,reference_key)
 VALUES(v_season,p_membership,'kills',p_kills,p_reference)
 ON CONFLICT(season_id,membership_id,event_type,reference_key) DO NOTHING;
 RETURN FOUND;
END $$;

CREATE OR REPLACE FUNCTION record_season_clan_capture(
 p_membership uuid,p_capture_reference text
) RETURNS boolean LANGUAGE plpgsql AS $$
DECLARE v_season uuid;
BEGIN
 IF p_capture_reference IS NULL OR length(p_capture_reference) NOT BETWEEN 8 AND 160
 THEN RAISE EXCEPTION 'invalid_clan_capture_reference'; END IF;
 SELECT sm.season_id INTO v_season
 FROM season_memberships sm JOIN seasons s ON s.id=sm.season_id
 WHERE sm.id=p_membership AND s.status='active'
   AND now()<s.ends_at FOR UPDATE OF sm;
 IF NOT FOUND THEN RAISE EXCEPTION 'active_season_membership_required'; END IF;
 INSERT INTO season_competitive_events(season_id,membership_id,event_type,amount,reference_key)
 VALUES(v_season,p_membership,'clan_capture',1,p_capture_reference)
 ON CONFLICT(season_id,membership_id,event_type,reference_key) DO NOTHING;
 RETURN FOUND;
END $$;

-- The boss is active from the beginning of day 42 through the end of day 44.
CREATE OR REPLACE FUNCTION spawn_due_season_bosses()
RETURNS integer LANGUAGE plpgsql AS $$
DECLARE s seasons%ROWTYPE;v_count integer:=0;
BEGIN
 FOR s IN SELECT * FROM seasons WHERE status='active' AND starts_at<=now()
   AND ends_at<=now()+interval '72 hours' AND ends_at>now()
   ORDER BY ends_at FOR UPDATE SKIP LOCKED
 LOOP
  INSERT INTO season_bosses(season_id,starts_at)
  VALUES(s.id,s.ends_at-interval '72 hours')
  ON CONFLICT(season_id) DO UPDATE SET starts_at=EXCLUDED.starts_at;
  INSERT INTO season_boss_npc_snapshot(season_id,npc_settlement_id,name,color,power,k,h,score)
  SELECT s.id,n.id,COALESCE(n.name,n.settlement_type),f.map_color,n.power,
   .5+(.4*((abs(hashtextextended(n.id::text||':k',0))%10000)::numeric/10000)),
   (abs(hashtextextended(n.id::text||':h',0))%10000)::numeric/10000,
   floor(n.power*(.5+.4*((abs(hashtextextended(n.id::text||':k',0))%10000)::numeric/10000))
     *LEAST(16,floor(16*(.7+.6*((abs(hashtextextended(n.id::text||':h',0))%10000)::numeric/10000)))))
  FROM npc_settlements n JOIN npc_factions f ON f.code=n.faction_code
  WHERE n.season_id=s.id ON CONFLICT(season_id,npc_settlement_id) DO NOTHING;
  v_count:=v_count+1;
 END LOOP;
 RETURN v_count;
END $$;

-- One shared SQL definition is used both by live ranking and reward settlement.
CREATE OR REPLACE FUNCTION season_competitive_score(
 p_boss_damage bigint,p_kills bigint,p_captures bigint,
 p_max_boss bigint,p_max_kills bigint,p_max_captures bigint
) RETURNS bigint LANGUAGE sql IMMUTABLE AS $$
 SELECT round(
   700000::numeric*CASE WHEN p_max_boss>0 THEN p_boss_damage::numeric/p_max_boss ELSE 0 END
  +150000::numeric*CASE WHEN p_max_kills>0 THEN p_kills::numeric/p_max_kills ELSE 0 END
  +150000::numeric*CASE WHEN p_max_captures>0 THEN p_captures::numeric/p_max_captures ELSE 0 END
 )::bigint
$$;

CREATE OR REPLACE FUNCTION apply_weighted_season_reward_rank()
RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE v_rank integer;v_total integer;v_score bigint;
BEGIN
 WITH metrics AS (
  SELECT sm.id,sm.joined_at,
   COALESCE((SELECT d.damage FROM season_boss_damage d WHERE d.membership_id=sm.id AND d.season_id=NEW.season_id),0)::bigint AS boss_damage,
   COALESCE((SELECT sum(e.amount) FROM season_competitive_events e WHERE e.membership_id=sm.id AND e.season_id=NEW.season_id AND e.event_type='kills'),0)::bigint AS kills,
   COALESCE((SELECT sum(e.amount) FROM season_competitive_events e WHERE e.membership_id=sm.id AND e.season_id=NEW.season_id AND e.event_type='clan_capture'),0)::bigint AS captures
  FROM season_memberships sm WHERE sm.season_id=NEW.season_id
 ), maxima AS (
  SELECT COALESCE(max(boss_damage),0) mb,COALESCE(max(kills),0) mk,COALESCE(max(captures),0) mc FROM metrics
 ), ranked AS (
  SELECT m.id,season_competitive_score(m.boss_damage,m.kills,m.captures,x.mb,x.mk,x.mc) AS score,
   row_number() OVER(ORDER BY
    season_competitive_score(m.boss_damage,m.kills,m.captures,x.mb,x.mk,x.mc) DESC,
    m.boss_damage DESC,m.kills DESC,m.captures DESC,m.joined_at,m.id)::integer AS rank,
   count(*) OVER()::integer AS total
  FROM metrics m CROSS JOIN maxima x
 )
 SELECT r.rank,r.total,r.score INTO v_rank,v_total,v_score
 FROM ranked r WHERE r.id=NEW.membership_id;
 IF v_rank IS NULL THEN RAISE EXCEPTION 'season_reward_membership_missing'; END IF;
 NEW.rank:=v_rank;NEW.total:=v_total;NEW.score:=v_score;
 RETURN NEW;
END $$;
CREATE TRIGGER season_rewards_weighted_rank
 BEFORE INSERT ON season_rewards
 FOR EACH ROW EXECUTE FUNCTION apply_weighted_season_reward_rank();
