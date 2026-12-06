ALTER TABLE marches
 ADD COLUMN IF NOT EXISTS commander_code text,
 ADD COLUMN IF NOT EXISTS result jsonb,
 ADD COLUMN IF NOT EXISTS speedup_seconds integer NOT NULL DEFAULT 0 CHECK(speedup_seconds>=0),
 ADD COLUMN IF NOT EXISTS processed_at timestamptz;
CREATE TABLE IF NOT EXISTS march_speedup_requests(
 membership_id uuid NOT NULL REFERENCES season_memberships(id) ON DELETE CASCADE,
 march_id uuid NOT NULL REFERENCES marches(id) ON DELETE CASCADE,
 reference_key text NOT NULL CHECK(length(reference_key) BETWEEN 8 AND 128),
 requested_minutes integer NOT NULL,
 charged_gold bigint NOT NULL CHECK(charged_gold>=0),
 reduced_seconds integer NOT NULL CHECK(reduced_seconds>=0),
 resulting_arrival timestamptz NOT NULL,
 created_at timestamptz NOT NULL DEFAULT now(),
 PRIMARY KEY(membership_id,reference_key)
);
CREATE INDEX IF NOT EXISTS marches_member_active ON marches(membership_id,arrives_at)
 WHERE status='marching';

CREATE OR REPLACE FUNCTION launch_march(
 p_membership uuid,p_target_x integer,p_target_y integer,p_troops jsonb,
 p_commander_code text,p_reference text
) RETURNS jsonb LANGUAGE plpgsql AS $$
DECLARE
 v_world uuid;v_season uuid;v_from_x integer;v_from_y integer;v_to_x integer;v_to_y integer;
 v_target_type text;v_target_owner uuid;v_target_lock timestamptz;v_commander_level integer;
 v_definition jsonb:='{}'::jsonb;v_speed numeric:=0;v_distance numeric;v_seconds integer;
 v_code text;v_count bigint;v_available bigint;v_now timestamptz:=now();v_arrival timestamptz;
 v_march uuid;v_shield_broken boolean;
BEGIN
 IF p_target_x NOT BETWEEN 0 AND 799 OR p_target_y NOT BETWEEN 0 AND 559
  OR p_reference IS NULL OR length(p_reference) NOT BETWEEN 8 AND 128
  OR jsonb_typeof(p_troops)<>'object' OR p_troops='{}'::jsonb THEN
  RAISE EXCEPTION 'invalid_march_request';
 END IF;
 SELECT sm.world_id,sm.season_id,c.x,c.y INTO v_world,v_season,v_from_x,v_from_y
 FROM season_memberships sm JOIN seasons s ON s.id=sm.season_id
 JOIN castles c ON c.membership_id=sm.id
 WHERE sm.id=p_membership AND s.status='active' AND s.starts_at<=v_now AND s.ends_at>v_now
 FOR UPDATE OF sm;
 IF NOT FOUND THEN RAISE EXCEPTION 'active_membership_required'; END IF;
 SELECT id INTO v_march FROM marches WHERE membership_id=p_membership AND idempotency_key=p_reference;
 IF FOUND THEN
  RETURN (SELECT jsonb_build_object('marchId',id,'status',status,'arrivesAt',arrives_at,'commanderCode',commander_code,'result',result)
   FROM marches WHERE id=v_march);
 END IF;
 IF p_commander_code IS NOT NULL THEN
  SELECT sc.level,cd.definition INTO v_commander_level,v_definition
  FROM seasonal_commanders sc JOIN commander_definitions cd ON cd.code=sc.commander_code AND cd.enabled
  WHERE sc.membership_id=p_membership AND sc.commander_code=p_commander_code;
  IF NOT FOUND THEN RAISE EXCEPTION 'commander_not_unlocked'; END IF;
  v_speed:=COALESCE((v_definition->>'speed')::numeric,0)*(1+.12*(v_commander_level-1));
 END IF;
 SELECT owner_membership_id,capture_lock_until,x,y INTO v_target_owner,v_target_lock,v_to_x,v_to_y
 FROM npc_settlements WHERE world_id=v_world AND season_id=v_season AND x=p_target_x AND y=p_target_y FOR UPDATE;
 IF FOUND THEN
  v_target_type:='npc';
  IF v_target_owner=p_membership THEN RAISE EXCEPTION 'already_owned'; END IF;
  IF v_target_owner IS NOT NULL AND v_target_lock>v_now THEN RAISE EXCEPTION 'capture_locked'; END IF;
 ELSE
  SELECT sm.id,c.x,c.y INTO v_target_owner,v_to_x,v_to_y
  FROM castles c JOIN season_memberships sm ON sm.id=c.membership_id
  WHERE c.world_id=v_world AND c.season_id=v_season AND c.x=p_target_x AND c.y=p_target_y
   AND sm.id<>p_membership FOR UPDATE OF sm,c;
  IF NOT FOUND THEN RAISE EXCEPTION 'target_not_found'; END IF;
  v_target_type:='player';
  IF EXISTS(SELECT 1 FROM seasonal_clan_members a JOIN seasonal_clan_members b ON b.clan_id=a.clan_id
    WHERE a.membership_id=p_membership AND b.membership_id=v_target_owner) THEN
   RAISE EXCEPTION 'cannot_attack_alliance_member';
  END IF;
 END IF;
 v_distance:=sqrt(power((v_to_x-v_from_x)::numeric,2)+power((v_to_y-v_from_y)::numeric,2));
 v_seconds:=GREATEST(30,ceil(v_distance*60/GREATEST(.5,1+v_speed))::integer);
 v_arrival:=v_now+make_interval(secs=>v_seconds);
 -- A hostile march breaks the sender's active shield immediately, not at arrival.
 v_shield_broken:=break_seasonal_shield(p_membership);
 FOR v_code,v_count IN SELECT key,value::text::bigint FROM jsonb_each(p_troops) LOOP
  IF v_count<=0 OR v_count>10000000 OR NOT EXISTS(
    SELECT 1 FROM troop_definitions WHERE code=v_code AND enabled AND troop_class<>'spy'
  ) THEN RAISE EXCEPTION 'invalid_army'; END IF;
  SELECT GREATEST(0,quantity-wounded) INTO v_available FROM seasonal_troops
   WHERE membership_id=p_membership AND troop_code=v_code FOR UPDATE;
  IF COALESCE(v_available,0)<v_count THEN RAISE EXCEPTION 'insufficient_troops'; END IF;
 END LOOP;
 FOR v_code,v_count IN SELECT key,value::text::bigint FROM jsonb_each(p_troops) LOOP
  UPDATE seasonal_troops SET quantity=quantity-v_count,updated_at=v_now
   WHERE membership_id=p_membership AND troop_code=v_code;
 END LOOP;
 INSERT INTO marches(membership_id,target_x,target_y,march_type,troops,status,arrives_at,idempotency_key,commander_code)
 VALUES(p_membership,p_target_x,p_target_y,'attack',p_troops,'marching',v_arrival,p_reference,p_commander_code)
 RETURNING id INTO v_march;
 INSERT INTO domain_events(world_id,season_id,membership_id,event_type,payload,idempotency_key)
 VALUES(v_world,v_season,p_membership,'march_launched',
  jsonb_build_object('marchId',v_march,'targetX',p_target_x,'targetY',p_target_y,'targetType',v_target_type,
   'commanderCode',p_commander_code,'arrivesAt',v_arrival,'distance',v_distance,'shieldBroken',v_shield_broken),
  'march-launch:'||p_membership::text||':'||p_reference) ON CONFLICT(idempotency_key) DO NOTHING;
 RETURN jsonb_build_object('marchId',v_march,'status','marching','targetX',p_target_x,'targetY',p_target_y,
  'targetType',v_target_type,'distance',v_distance,'travelSeconds',v_seconds,'arrivesAt',v_arrival,
  'commanderCode',p_commander_code,'shieldBroken',v_shield_broken);
END $$;

CREATE OR REPLACE FUNCTION speed_up_march(
 p_membership uuid,p_march uuid,p_minutes integer,p_reference text
) RETURNS jsonb LANGUAGE plpgsql AS $$
DECLARE v_march marches%ROWTYPE;v_existing march_speedup_requests%ROWTYPE;
 v_now timestamptz:=now();v_remaining integer;v_reduction integer;v_cost bigint;v_account uuid;v_balance bigint;
BEGIN
 IF p_minutes NOT IN(5,15,30,60) OR p_reference IS NULL OR length(p_reference) NOT BETWEEN 8 AND 128
 THEN RAISE EXCEPTION 'invalid_speedup_request'; END IF;
 SELECT * INTO v_existing FROM march_speedup_requests WHERE membership_id=p_membership AND reference_key=p_reference;
 IF FOUND THEN RETURN jsonb_build_object('marchId',v_existing.march_id,'goldBalance',NULL,
  'chargedGold',v_existing.charged_gold,'reducedSeconds',v_existing.reduced_seconds,'arrivesAt',v_existing.resulting_arrival,'replayed',true); END IF;
 SELECT * INTO v_march FROM marches WHERE id=p_march AND membership_id=p_membership FOR UPDATE;
 IF NOT FOUND OR v_march.status<>'marching' THEN RAISE EXCEPTION 'march_not_active'; END IF;
 v_remaining:=GREATEST(0,ceil(extract(epoch FROM(v_march.arrives_at-v_now)))::integer);
 IF v_remaining<=0 THEN RAISE EXCEPTION 'march_already_arrived'; END IF;
 v_reduction:=LEAST(v_remaining,p_minutes*60);
 v_cost:=ceil(v_reduction::numeric/300)*10;
 SELECT account_id INTO v_account FROM season_memberships WHERE id=p_membership;
 SELECT new_balance INTO v_balance FROM change_account_gold(v_account,-v_cost,'march_speedup','march-speedup:'||p_reference);
 UPDATE marches SET arrives_at=GREATEST(v_now,arrives_at-make_interval(secs=>v_reduction)),
  speedup_seconds=speedup_seconds+v_reduction WHERE id=p_march RETURNING arrives_at INTO v_march.arrives_at;
 INSERT INTO march_speedup_requests(membership_id,march_id,reference_key,requested_minutes,charged_gold,reduced_seconds,resulting_arrival)
 VALUES(p_membership,p_march,p_reference,p_minutes,v_cost,v_reduction,v_march.arrives_at);
 RETURN jsonb_build_object('marchId',p_march,'goldBalance',v_balance,'chargedGold',v_cost,
  'reducedSeconds',v_reduction,'arrivesAt',v_march.arrives_at,'replayed',false);
END $$;

CREATE OR REPLACE FUNCTION settle_due_marches(p_limit integer DEFAULT 50)
RETURNS integer LANGUAGE plpgsql AS $$
DECLARE m marches%ROWTYPE;v_code text;v_count bigint;v_result jsonb;v_done integer:=0;
BEGIN
 FOR m IN SELECT * FROM marches WHERE status='marching' AND arrives_at<=now()
  ORDER BY arrives_at,id LIMIT LEAST(GREATEST(p_limit,1),200) FOR UPDATE SKIP LOCKED
 LOOP
  BEGIN
   BEGIN
    FOR v_code,v_count IN SELECT key,value::text::bigint FROM jsonb_each(m.troops) LOOP
     INSERT INTO seasonal_troops(membership_id,troop_code,quantity)
     VALUES(m.membership_id,v_code,v_count)
     ON CONFLICT(membership_id,troop_code) DO UPDATE
      SET quantity=seasonal_troops.quantity+EXCLUDED.quantity,updated_at=now();
    END LOOP;
    v_result:=resolve_battle_action(m.membership_id,m.target_x,m.target_y,m.troops,'attack',
      'march:'||m.id::text,m.commander_code);
    UPDATE marches SET status='completed',result=v_result,processed_at=now() WHERE id=m.id;
    INSERT INTO domain_events(membership_id,event_type,payload,idempotency_key)
    VALUES(m.membership_id,'march_resolved',jsonb_build_object('marchId',m.id,'result',v_result),
      'march-resolved:'||m.id::text) ON CONFLICT(idempotency_key) DO NOTHING;
   EXCEPTION WHEN OTHERS THEN
    FOR v_code,v_count IN SELECT key,value::text::bigint FROM jsonb_each(m.troops) LOOP
     INSERT INTO seasonal_troops(membership_id,troop_code,quantity)
     VALUES(m.membership_id,v_code,v_count)
     ON CONFLICT(membership_id,troop_code) DO UPDATE
      SET quantity=seasonal_troops.quantity+EXCLUDED.quantity,updated_at=now();
    END LOOP;
    UPDATE marches SET status='cancelled',result=jsonb_build_object('status','failed','errorCode',SQLSTATE),processed_at=now()
     WHERE id=m.id;
   END;
   v_done:=v_done+1;
  END;
 END LOOP;
 RETURN v_done;
END $$;

CREATE OR REPLACE FUNCTION active_marches(p_membership uuid)
RETURNS TABLE(id uuid,target_x integer,target_y integer,troops jsonb,status text,arrives_at timestamptz,
 commander_code text,speedup_seconds integer,result jsonb,created_at timestamptz)
LANGUAGE sql STABLE AS $$
 SELECT m.id,m.target_x,m.target_y,m.troops,m.status,m.arrives_at,m.commander_code,m.speedup_seconds,m.result,m.created_at
 FROM marches m WHERE m.membership_id=p_membership ORDER BY
  CASE WHEN m.status='marching' THEN 0 ELSE 1 END,m.created_at DESC LIMIT 50
$$;
