ALTER TABLE seasonal_queues ADD COLUMN failure_code text;
ALTER TABLE seasonal_queues DROP CONSTRAINT seasonal_queues_status_check;
ALTER TABLE seasonal_queues ADD CONSTRAINT seasonal_queues_status_check
 CHECK(status IN('queued','running','completed','cancelled','failed'));
CREATE UNIQUE INDEX one_active_building_queue ON seasonal_queues(membership_id)
 WHERE queue_type='building' AND status IN('queued','running');
CREATE UNIQUE INDEX one_active_training_queue ON seasonal_queues(membership_id)
 WHERE queue_type='training' AND status IN('queued','running');

CREATE OR REPLACE FUNCTION start_building_upgrade(
 p_membership uuid,p_building_code text,p_idempotency_key text
) RETURNS TABLE(queue_id uuid,target_level integer,completes_at timestamptz)
LANGUAGE plpgsql AS $$
DECLARE v_level integer;v_max integer;v_base integer;v_food bigint;v_wood bigint;v_stone bigint;v_iron bigint;
 v_duration integer;v_resources seasonal_resources%ROWTYPE;v_now timestamptz:=now();
BEGIN
 IF length(trim(p_idempotency_key)) NOT BETWEEN 8 AND 128 THEN RAISE EXCEPTION 'invalid_idempotency_key'; END IF;
 PERFORM 1 FROM season_memberships sm JOIN seasons s ON s.id=sm.season_id
 WHERE sm.id=p_membership AND s.status='active' AND s.starts_at<=now() AND s.ends_at>now() FOR UPDATE OF sm;
 IF NOT FOUND THEN RAISE EXCEPTION 'active_membership_required'; END IF;
 SELECT q.id,(q.payload->>'targetLevel')::integer,q.completes_at
 INTO queue_id,target_level,completes_at FROM seasonal_queues q
 WHERE q.membership_id=p_membership AND q.idempotency_key=p_idempotency_key;
 IF FOUND THEN
   IF (SELECT q.payload->>'buildingCode' FROM seasonal_queues q WHERE q.idempotency_key=p_idempotency_key AND q.membership_id=p_membership)<>p_building_code THEN RAISE EXCEPTION 'idempotency_conflict'; END IF;
   RETURN NEXT;RETURN;
 END IF;
 SELECT b.level,d.max_level,d.base_time_seconds INTO v_level,v_max,v_base
 FROM seasonal_buildings b JOIN building_definitions d ON d.code=b.building_code
 WHERE b.membership_id=p_membership AND b.building_code=p_building_code AND d.enabled
 FOR UPDATE OF b;
 IF NOT FOUND THEN RAISE EXCEPTION 'building_not_found'; END IF;
 IF v_level>=v_max THEN RAISE EXCEPTION 'building_max_level'; END IF;
 v_food:=floor(100*power(1.55::numeric,v_level))::bigint;
 v_wood:=floor(90*power(1.55::numeric,v_level))::bigint;
 v_stone:=floor(60*power(1.55::numeric,v_level))::bigint;
 v_iron:=floor(20*power(1.55::numeric,v_level))::bigint;
 v_duration:=ceil(v_base*power(1.18::numeric,v_level)*10)::integer;
 SELECT * INTO v_resources FROM seasonal_resources WHERE membership_id=p_membership FOR UPDATE;
 IF v_resources.food<v_food OR v_resources.wood<v_wood OR v_resources.stone<v_stone OR v_resources.iron<v_iron THEN
   RAISE EXCEPTION 'insufficient_resources';
 END IF;
 UPDATE seasonal_resources SET food=food-v_food,wood=wood-v_wood,stone=stone-v_stone,iron=iron-v_iron,updated_at=now()
 WHERE membership_id=p_membership;
 INSERT INTO seasonal_queues(membership_id,queue_type,payload,starts_at,completes_at,status,idempotency_key)
 VALUES(p_membership,'building',jsonb_build_object('buildingCode',p_building_code,'targetLevel',v_level+1),
 v_now,v_now+make_interval(secs=>v_duration),'running',p_idempotency_key)
 RETURNING id,seasonal_queues.completes_at INTO queue_id,completes_at;
 target_level:=v_level+1;RETURN NEXT;
END $$;

CREATE OR REPLACE FUNCTION start_troop_training(
 p_membership uuid,p_troop_code text,p_quantity integer,p_idempotency_key text
) RETURNS TABLE(queue_id uuid,completes_at timestamptz)
LANGUAGE plpgsql AS $$
DECLARE v_troop troop_definitions%ROWTYPE;v_keep integer;v_resources seasonal_resources%ROWTYPE;
 v_food bigint;v_wood bigint;v_stone bigint;v_iron bigint;v_army bigint;v_reserved bigint;v_duration integer;v_now timestamptz:=now();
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
      OR (SELECT (q.payload->>'quantity')::integer FROM seasonal_queues q WHERE q.idempotency_key=p_idempotency_key AND q.membership_id=p_membership)<>p_quantity THEN RAISE EXCEPTION 'idempotency_conflict'; END IF;
   RETURN NEXT;RETURN;
 END IF;
 SELECT td.* INTO v_troop FROM troop_definitions td WHERE td.code=p_troop_code AND td.enabled;
 IF NOT FOUND THEN RAISE EXCEPTION 'unknown_troop'; END IF;
 SELECT level INTO v_keep FROM seasonal_buildings WHERE membership_id=p_membership AND building_code='keep';
 IF COALESCE(v_keep,0)<v_troop.unlock_level THEN RAISE EXCEPTION 'troop_locked'; END IF;
 SELECT COALESCE(sum(quantity),0) INTO v_army FROM seasonal_troops WHERE membership_id=p_membership;
 SELECT COALESCE(sum((payload->>'quantity')::bigint),0) INTO v_reserved FROM seasonal_queues
 WHERE membership_id=p_membership AND queue_type='training' AND status IN('queued','running');
 IF v_army+v_reserved+p_quantity>10000000 THEN RAISE EXCEPTION 'army_limit_exceeded'; END IF;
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
END $$;

CREATE OR REPLACE FUNCTION settle_due_queues(p_limit integer DEFAULT 100)
RETURNS integer LANGUAGE plpgsql AS $$
DECLARE q seasonal_queues%ROWTYPE;v_done integer:=0;v_code text;v_level integer;v_quantity bigint;
BEGIN
 FOR q IN SELECT * FROM seasonal_queues WHERE status='running' AND completes_at<=now()
 ORDER BY completes_at,id LIMIT LEAST(GREATEST(p_limit,1),500) FOR UPDATE SKIP LOCKED
 LOOP
  BEGIN
   IF q.queue_type='building' THEN
     v_code:=q.payload->>'buildingCode';v_level:=(q.payload->>'targetLevel')::integer;
     UPDATE seasonal_buildings SET level=v_level,updated_at=now()
      WHERE membership_id=q.membership_id AND building_code=v_code;
     IF NOT FOUND THEN RAISE EXCEPTION 'building_missing_at_settlement'; END IF;
     IF v_code='keep' AND v_level IN(10,20,30) THEN PERFORM grant_commander_token_for_keep_level(q.membership_id,v_level); END IF;
   ELSIF q.queue_type='training' THEN
     v_code:=q.payload->>'troopCode';v_quantity:=(q.payload->>'quantity')::bigint;
     INSERT INTO seasonal_troops(membership_id,troop_code,quantity)
      VALUES(q.membership_id,v_code,v_quantity)
      ON CONFLICT(membership_id,troop_code) DO UPDATE SET quantity=seasonal_troops.quantity+EXCLUDED.quantity,updated_at=now();
   END IF;
   UPDATE seasonal_queues SET status='completed' WHERE id=q.id;
   v_done:=v_done+1;
  EXCEPTION WHEN OTHERS THEN
   UPDATE seasonal_queues SET status='failed',failure_code=SQLSTATE WHERE id=q.id;
  END;
 END LOOP;
 RETURN v_done;
END $$;
