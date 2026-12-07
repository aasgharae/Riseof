-- Empty-map camping: safe non-hostile troop deployment, recall and expiry.
CREATE TABLE IF NOT EXISTS seasonal_camps (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
 world_id uuid NOT NULL REFERENCES worlds(id),
 season_id uuid NOT NULL REFERENCES seasons(id),
 membership_id uuid NOT NULL REFERENCES season_memberships(id) ON DELETE CASCADE,
 x integer NOT NULL CHECK(x BETWEEN 0 AND 799),
 y integer NOT NULL CHECK(y BETWEEN 0 AND 559),
 troops jsonb NOT NULL CHECK(jsonb_typeof(troops)='object' AND troops<>'{}'::jsonb),
 commander_code text,
 created_at timestamptz NOT NULL DEFAULT now(),
 expires_at timestamptz NOT NULL,
 UNIQUE(world_id,season_id,x,y),
 UNIQUE(membership_id)
);
CREATE INDEX IF NOT EXISTS seasonal_camps_expiry ON seasonal_camps(expires_at);

CREATE TABLE IF NOT EXISTS camp_recall_requests (
 membership_id uuid NOT NULL REFERENCES season_memberships(id) ON DELETE CASCADE,
 reference_key text NOT NULL CHECK(length(reference_key) BETWEEN 8 AND 128),
 camp_id uuid NOT NULL,
 result jsonb NOT NULL,
 created_at timestamptz NOT NULL DEFAULT now(),
 PRIMARY KEY(membership_id,reference_key)
);

CREATE OR REPLACE FUNCTION launch_camp_march(
 p_membership uuid,p_target_x integer,p_target_y integer,p_troops jsonb,
 p_commander_code text,p_reference text
) RETURNS jsonb LANGUAGE plpgsql AS $rise_camp_launch$
DECLARE
 v_world uuid;v_season uuid;v_from_x integer;v_from_y integer;v_speed numeric:=0;
 v_definition jsonb:='{}'::jsonb;v_level integer;v_distance numeric;v_seconds integer;
 v_arrival timestamptz;v_code text;v_count bigint;v_available bigint;v_march uuid;v_existing marches%ROWTYPE;
 v_now timestamptz:=now();
BEGIN
 IF p_target_x NOT BETWEEN 0 AND 799 OR p_target_y NOT BETWEEN 0 AND 559
  OR p_reference IS NULL OR length(p_reference) NOT BETWEEN 8 AND 128
  OR jsonb_typeof(p_troops)<>'object' OR p_troops='{}'::jsonb THEN
  RAISE EXCEPTION 'invalid_camp_request';
 END IF;
 SELECT sm.world_id,sm.season_id,c.x,c.y INTO v_world,v_season,v_from_x,v_from_y
 FROM season_memberships sm JOIN seasons s ON s.id=sm.season_id JOIN castles c ON c.membership_id=sm.id
 WHERE sm.id=p_membership AND s.status='active' AND s.starts_at<=v_now AND s.ends_at>v_now
 FOR UPDATE OF sm;
 IF NOT FOUND THEN RAISE EXCEPTION 'active_membership_required'; END IF;
 SELECT * INTO v_existing FROM marches WHERE membership_id=p_membership AND idempotency_key='camp:'||p_reference;
 IF FOUND THEN
  IF v_existing.march_type<>'camp' THEN RAISE EXCEPTION 'idempotency_conflict'; END IF;
  RETURN jsonb_build_object('marchId',v_existing.id,'status',v_existing.status,'arrivesAt',v_existing.arrives_at,'replayed',true);
 END IF;
 IF EXISTS(SELECT 1 FROM seasonal_camps WHERE membership_id=p_membership)
  OR EXISTS(SELECT 1 FROM marches WHERE membership_id=p_membership AND march_type='camp' AND status='marching')
 THEN RAISE EXCEPTION 'camp_already_active'; END IF;
 IF EXISTS(SELECT 1 FROM npc_settlements WHERE world_id=v_world AND season_id=v_season AND x=p_target_x AND y=p_target_y)
  OR EXISTS(SELECT 1 FROM castles WHERE world_id=v_world AND season_id=v_season AND x=p_target_x AND y=p_target_y)
  OR EXISTS(SELECT 1 FROM seasonal_camps WHERE world_id=v_world AND season_id=v_season AND x=p_target_x AND y=p_target_y)
 THEN RAISE EXCEPTION 'camp_tile_occupied'; END IF;
 IF p_commander_code IS NOT NULL THEN
  SELECT sc.level,cd.definition INTO v_level,v_definition
  FROM seasonal_commanders sc JOIN commander_definitions cd ON cd.code=sc.commander_code AND cd.enabled
  WHERE sc.membership_id=p_membership AND sc.commander_code=p_commander_code;
  IF NOT FOUND THEN RAISE EXCEPTION 'commander_not_unlocked'; END IF;
  v_speed:=COALESCE((v_definition->>'speed')::numeric,0)*(1+.12*(v_level-1));
 END IF;
 FOR v_code,v_count IN SELECT key,value::text::bigint FROM jsonb_each(p_troops) LOOP
  IF v_count<=0 OR v_count>10000000 OR NOT EXISTS(
   SELECT 1 FROM troop_definitions WHERE code=v_code AND enabled AND troop_class<>'spy'
  ) THEN RAISE EXCEPTION 'invalid_army'; END IF;
  SELECT GREATEST(0,quantity-wounded) INTO v_available FROM seasonal_troops
   WHERE membership_id=p_membership AND troop_code=v_code FOR UPDATE;
  IF COALESCE(v_available,0)<v_count THEN RAISE EXCEPTION 'insufficient_troops'; END IF;
 END LOOP;
 v_distance:=sqrt(power((p_target_x-v_from_x)::numeric,2)+power((p_target_y-v_from_y)::numeric,2));
 v_seconds:=GREATEST(30,ceil(v_distance*60/GREATEST(.5,1+v_speed))::integer);
 v_arrival:=v_now+make_interval(secs=>v_seconds);
 FOR v_code,v_count IN SELECT key,value::text::bigint FROM jsonb_each(p_troops) LOOP
  UPDATE seasonal_troops SET quantity=quantity-v_count,updated_at=v_now
   WHERE membership_id=p_membership AND troop_code=v_code;
 END LOOP;
 INSERT INTO marches(membership_id,target_x,target_y,march_type,troops,status,arrives_at,idempotency_key,commander_code)
 VALUES(p_membership,p_target_x,p_target_y,'camp',p_troops,'marching',v_arrival,'camp:'||p_reference,p_commander_code)
 RETURNING id INTO v_march;
 INSERT INTO domain_events(world_id,season_id,membership_id,event_type,payload,idempotency_key)
 VALUES(v_world,v_season,p_membership,'march_launched',
  jsonb_build_object('marchId',v_march,'targetX',p_target_x,'targetY',p_target_y,'targetType','empty',
   'marchType','camp','commanderCode',p_commander_code,'arrivesAt',v_arrival,'distance',v_distance),
  'camp-march-launch:'||p_membership::text||':'||p_reference) ON CONFLICT(idempotency_key) DO NOTHING;
 RETURN jsonb_build_object('marchId',v_march,'status','marching','targetX',p_target_x,'targetY',p_target_y,
  'targetType','camp','distance',v_distance,'travelSeconds',v_seconds,'arrivesAt',v_arrival,
  'commanderCode',p_commander_code,'replayed',false);
END $rise_camp_launch$;

CREATE OR REPLACE FUNCTION recall_seasonal_camp(p_membership uuid,p_reference text)
RETURNS jsonb LANGUAGE plpgsql AS $rise_camp_recall$
DECLARE c seasonal_camps%ROWTYPE;v_existing jsonb;v_code text;v_count bigint;v_result jsonb;
BEGIN
 IF p_reference IS NULL OR length(p_reference) NOT BETWEEN 8 AND 128 THEN RAISE EXCEPTION 'invalid_camp_reference'; END IF;
 SELECT result INTO v_existing FROM camp_recall_requests WHERE membership_id=p_membership AND reference_key=p_reference;
 IF FOUND THEN RETURN v_existing||jsonb_build_object('replayed',true); END IF;
 SELECT * INTO c FROM seasonal_camps WHERE membership_id=p_membership FOR UPDATE;
 IF NOT FOUND THEN RAISE EXCEPTION 'camp_not_found'; END IF;
 FOR v_code,v_count IN SELECT key,value::text::bigint FROM jsonb_each(c.troops) LOOP
  INSERT INTO seasonal_troops(membership_id,troop_code,quantity)
  VALUES(p_membership,v_code,v_count)
  ON CONFLICT(membership_id,troop_code) DO UPDATE
   SET quantity=seasonal_troops.quantity+EXCLUDED.quantity,updated_at=now();
 END LOOP;
 DELETE FROM seasonal_camps WHERE id=c.id;
 v_result:=jsonb_build_object('campId',c.id,'returnedTroops',c.troops,'status','recalled');
 INSERT INTO camp_recall_requests(membership_id,reference_key,camp_id,result)
 VALUES(p_membership,p_reference,c.id,v_result);
 INSERT INTO domain_events(world_id,season_id,membership_id,event_type,payload,idempotency_key)
 VALUES(c.world_id,c.season_id,p_membership,'camp_recalled',v_result,'camp-recall:'||p_membership::text||':'||p_reference)
 ON CONFLICT(idempotency_key) DO NOTHING;
 RETURN v_result||jsonb_build_object('replayed',false);
END $rise_camp_recall$;

CREATE OR REPLACE FUNCTION expire_due_camps(p_limit integer DEFAULT 100)
RETURNS integer LANGUAGE plpgsql AS $rise_camp_expiry$
DECLARE c seasonal_camps%ROWTYPE;v_code text;v_count bigint;v_done integer:=0;
BEGIN
 FOR c IN SELECT * FROM seasonal_camps WHERE expires_at<=now()
  ORDER BY expires_at,id LIMIT LEAST(GREATEST(p_limit,1),500) FOR UPDATE SKIP LOCKED
 LOOP
  FOR v_code,v_count IN SELECT key,value::text::bigint FROM jsonb_each(c.troops) LOOP
   INSERT INTO seasonal_troops(membership_id,troop_code,quantity)
   VALUES(c.membership_id,v_code,v_count)
   ON CONFLICT(membership_id,troop_code) DO UPDATE
    SET quantity=seasonal_troops.quantity+EXCLUDED.quantity,updated_at=now();
  END LOOP;
  DELETE FROM seasonal_camps WHERE id=c.id;
  INSERT INTO domain_events(world_id,season_id,membership_id,event_type,payload,idempotency_key)
  VALUES(c.world_id,c.season_id,c.membership_id,'camp_expired',jsonb_build_object('campId',c.id),
   'camp-expired:'||c.id::text) ON CONFLICT(idempotency_key) DO NOTHING;
  v_done:=v_done+1;
 END LOOP;
 RETURN v_done;
END $rise_camp_expiry$;

CREATE OR REPLACE FUNCTION start_troop_training(
 p_membership uuid,p_troop_code text,p_quantity integer,p_idempotency_key text
) RETURNS TABLE(queue_id uuid,completes_at timestamptz)
LANGUAGE plpgsql AS $rise_training_cap$
DECLARE v_troop troop_definitions%ROWTYPE;v_keep integer;v_resources seasonal_resources%ROWTYPE;
 v_food bigint;v_wood bigint;v_stone bigint;v_iron bigint;v_army bigint;v_camp_army bigint;
 v_reserved bigint;v_duration integer;v_now timestamptz:=now();
BEGIN
 IF p_quantity NOT IN(1,10,100,1000,10000) THEN RAISE EXCEPTION 'invalid_training_batch'; END IF;
 IF length(trim(p_idempotency_key)) NOT BETWEEN 8 AND 128 THEN RAISE EXCEPTION 'invalid_idempotency_key'; END IF;
 PERFORM 1 FROM season_memberships sm JOIN seasons s ON s.id=sm.season_id
 WHERE sm.id=p_membership AND s.status='active' FOR UPDATE OF sm;
 IF NOT FOUND THEN RAISE EXCEPTION 'active_membership_required'; END IF;
 SELECT q.id,q.completes_at INTO queue_id,completes_at FROM seasonal_queues q
 WHERE q.membership_id=p_membership AND q.idempotency_key=p_idempotency_key;
 IF FOUND THEN
  IF (SELECT q.payload->>'troopCode' FROM seasonal_queues q WHERE q.idempotency_key=p_idempotency_key AND q.membership_id=p_membership)<>p_troop_code
   OR (SELECT (q.payload->>'quantity')::integer FROM seasonal_queues q WHERE q.idempotency_key=p_idempotency_key AND q.membership_id=p_membership)<>p_quantity
   THEN RAISE EXCEPTION 'idempotency_conflict'; END IF;
  RETURN NEXT;RETURN;
 END IF;
 SELECT td.* INTO v_troop FROM troop_definitions td WHERE td.code=p_troop_code AND td.enabled;
 IF NOT FOUND THEN RAISE EXCEPTION 'unknown_troop'; END IF;
 SELECT level INTO v_keep FROM seasonal_buildings WHERE membership_id=p_membership AND building_code='keep';
 IF COALESCE(v_keep,0)<v_troop.unlock_level THEN RAISE EXCEPTION 'troop_locked'; END IF;
 SELECT COALESCE(sum(quantity),0) INTO v_army FROM seasonal_troops WHERE membership_id=p_membership;
 SELECT COALESCE(sum((e.value::text)::bigint),0) INTO v_camp_army
 FROM seasonal_camps c CROSS JOIN LATERAL jsonb_each(c.troops) e WHERE c.membership_id=p_membership;
 SELECT COALESCE(sum((payload->>'quantity')::bigint),0) INTO v_reserved FROM seasonal_queues
 WHERE membership_id=p_membership AND queue_type='training' AND status IN('queued','running');
 IF v_army+v_camp_army+v_reserved+p_quantity>10000000 THEN RAISE EXCEPTION 'army_limit_exceeded'; END IF;
 v_food:=COALESCE((v_troop.resource_cost->>'food')::bigint,0)*p_quantity;
 v_wood:=COALESCE((v_troop.resource_cost->>'wood')::bigint,0)*p_quantity;
 v_stone:=COALESCE((v_troop.resource_cost->>'stone')::bigint,0)*p_quantity;
 v_iron:=COALESCE((v_troop.resource_cost->>'iron')::bigint,0)*p_quantity;
 v_duration:=v_troop.training_seconds*p_quantity;
 SELECT * INTO v_resources FROM seasonal_resources WHERE membership_id=p_membership FOR UPDATE;
 IF v_resources.food<v_food OR v_resources.wood<v_wood OR v_resources.stone<v_stone OR v_resources.iron<v_iron THEN
  RAISE EXCEPTION 'insufficient_resources';
 END IF;
 UPDATE seasonal_resources SET food=food-v_food,wood=wood-v_wood,stone=stone-v_stone,iron=iron-v_iron,updated_at=now()
 WHERE membership_id=p_membership;
 INSERT INTO seasonal_queues(membership_id,queue_type,payload,starts_at,completes_at,status,idempotency_key)
 VALUES(p_membership,'training',jsonb_build_object('troopCode',p_troop_code,'quantity',p_quantity),
  v_now,v_now+make_interval(secs=>v_duration),'running',p_idempotency_key)
 RETURNING id,seasonal_queues.completes_at INTO queue_id,completes_at;
 RETURN NEXT;
END $rise_training_cap$;

CREATE OR REPLACE FUNCTION settle_due_marches(p_limit integer DEFAULT 50)
RETURNS integer LANGUAGE plpgsql AS $rise_march_settlement$
DECLARE m marches%ROWTYPE;v_code text;v_count bigint;v_result jsonb;v_done integer:=0;
 v_world uuid;v_season uuid;
BEGIN
 FOR m IN SELECT * FROM marches WHERE status='marching' AND arrives_at<=now()
  ORDER BY arrives_at,id LIMIT LEAST(GREATEST(p_limit,1),200) FOR UPDATE SKIP LOCKED
 LOOP
  BEGIN
   BEGIN
    IF m.march_type='camp' THEN
     SELECT world_id,season_id INTO v_world,v_season FROM season_memberships WHERE id=m.membership_id;
     IF EXISTS(SELECT 1 FROM npc_settlements WHERE world_id=v_world AND season_id=v_season AND x=m.target_x AND y=m.target_y)
      OR EXISTS(SELECT 1 FROM castles WHERE world_id=v_world AND season_id=v_season AND x=m.target_x AND y=m.target_y)
      OR EXISTS(SELECT 1 FROM seasonal_camps WHERE world_id=v_world AND season_id=v_season AND x=m.target_x AND y=m.target_y)
     THEN RAISE EXCEPTION 'camp_tile_occupied'; END IF;
     INSERT INTO seasonal_camps(world_id,season_id,membership_id,x,y,troops,commander_code,expires_at)
     VALUES(v_world,v_season,m.membership_id,m.target_x,m.target_y,m.troops,m.commander_code,now()+interval '24 hours');
     v_result:=jsonb_build_object('status','camp_established','campExpiresAt',now()+interval '24 hours',
      'targetX',m.target_x,'targetY',m.target_y,'troops',m.troops,'commanderCode',m.commander_code);
     INSERT INTO domain_events(world_id,season_id,membership_id,event_type,payload,idempotency_key)
     VALUES(v_world,v_season,m.membership_id,'camp_established',v_result,'camp-established:'||m.id::text)
     ON CONFLICT(idempotency_key) DO NOTHING;
    ELSE
     FOR v_code,v_count IN SELECT key,value::text::bigint FROM jsonb_each(m.troops) LOOP
      INSERT INTO seasonal_troops(membership_id,troop_code,quantity)
      VALUES(m.membership_id,v_code,v_count)
      ON CONFLICT(membership_id,troop_code) DO UPDATE
       SET quantity=seasonal_troops.quantity+EXCLUDED.quantity,updated_at=now();
     END LOOP;
     v_result:=resolve_battle_action_with_recovery(m.membership_id,m.target_x,m.target_y,m.troops,'attack',
      'march:'||m.id::text,m.commander_code);
     INSERT INTO domain_events(membership_id,event_type,payload,idempotency_key)
     VALUES(m.membership_id,'march_resolved',jsonb_build_object('marchId',m.id,'result',v_result),
      'march-resolved:'||m.id::text) ON CONFLICT(idempotency_key) DO NOTHING;
    END IF;
    UPDATE marches SET status='completed',result=v_result,processed_at=now() WHERE id=m.id;
   EXCEPTION WHEN OTHERS THEN
    IF m.march_type<>'camp' THEN
     FOR v_code,v_count IN SELECT key,value::text::bigint FROM jsonb_each(m.troops) LOOP
      INSERT INTO seasonal_troops(membership_id,troop_code,quantity)
      VALUES(m.membership_id,v_code,v_count)
      ON CONFLICT(membership_id,troop_code) DO UPDATE
       SET quantity=seasonal_troops.quantity+EXCLUDED.quantity,updated_at=now();
     END LOOP;
    ELSE
     FOR v_code,v_count IN SELECT key,value::text::bigint FROM jsonb_each(m.troops) LOOP
      INSERT INTO seasonal_troops(membership_id,troop_code,quantity)
      VALUES(m.membership_id,v_code,v_count)
      ON CONFLICT(membership_id,troop_code) DO UPDATE
       SET quantity=seasonal_troops.quantity+EXCLUDED.quantity,updated_at=now();
     END LOOP;
    END IF;
    UPDATE marches SET status='cancelled',result=jsonb_build_object('status','failed','errorCode',SQLSTATE),processed_at=now()
     WHERE id=m.id;
   END;
   v_done:=v_done+1;
  END;
 END LOOP;
 RETURN v_done;
END $rise_march_settlement$;
