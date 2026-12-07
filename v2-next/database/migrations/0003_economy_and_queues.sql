-- V2 rewrite: authoritative resource production, building upgrades and troop training.
BEGIN;

CREATE OR REPLACE FUNCTION settle_member_resources(p_membership_id uuid)
RETURNS TABLE(food bigint,wood bigint,stone bigint,iron bigint,updated_at timestamptz)
LANGUAGE plpgsql AS $$
DECLARE
  v_resources seasonal_resources%ROWTYPE;
  v_elapsed numeric;
  v_food_rate numeric;
  v_wood_rate numeric;
  v_stone_rate numeric;
  v_iron_rate numeric;
BEGIN
  SELECT * INTO v_resources FROM seasonal_resources
  WHERE membership_id=p_membership_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'seasonal_resources_missing'; END IF;

  v_elapsed := GREATEST(0,EXTRACT(EPOCH FROM (now()-v_resources.updated_at)));
  IF v_elapsed >= 1 THEN
    SELECT
      40 + COALESCE(max(level) FILTER (WHERE building_code='farm'),0)*60,
      35 + COALESCE(max(level) FILTER (WHERE building_code='lumber'),0)*55,
      30 + COALESCE(max(level) FILTER (WHERE building_code='quarry'),0)*50,
      20 + COALESCE(max(level) FILTER (WHERE building_code='ironmine'),0)*40
    INTO v_food_rate,v_wood_rate,v_stone_rate,v_iron_rate
    FROM seasonal_buildings WHERE membership_id=p_membership_id;

    UPDATE seasonal_resources r SET
      food=r.food+floor(v_food_rate*v_elapsed/3600)::bigint,
      wood=r.wood+floor(v_wood_rate*v_elapsed/3600)::bigint,
      stone=r.stone+floor(v_stone_rate*v_elapsed/3600)::bigint,
      iron=r.iron+floor(v_iron_rate*v_elapsed/3600)::bigint,
      updated_at=now()
    WHERE r.membership_id=p_membership_id
    RETURNING r.food,r.wood,r.stone,r.iron,r.updated_at
      INTO food,wood,stone,iron,updated_at;
  ELSE
    food:=v_resources.food;wood:=v_resources.wood;stone:=v_resources.stone;
    iron:=v_resources.iron;updated_at:=v_resources.updated_at;
  END IF;
  RETURN NEXT;
END $$;

CREATE OR REPLACE FUNCTION settle_due_queues(p_membership_id uuid DEFAULT NULL,p_limit integer DEFAULT 100)
RETURNS integer LANGUAGE plpgsql AS $$
DECLARE
  q seasonal_queues%ROWTYPE;
  v_done integer:=0;
  v_code text;
  v_quantity bigint;
  v_target integer;
BEGIN
  FOR q IN
    SELECT * FROM seasonal_queues
    WHERE status='running' AND completes_at<=now()
      AND (p_membership_id IS NULL OR membership_id=p_membership_id)
    ORDER BY completes_at,id
    LIMIT LEAST(GREATEST(p_limit,1),500)
    FOR UPDATE SKIP LOCKED
  LOOP
    BEGIN
      IF q.queue_type='building' THEN
        v_code:=q.payload->>'buildingCode';
        v_target:=(q.payload->>'targetLevel')::integer;
        UPDATE seasonal_buildings SET level=v_target,updated_at=now()
          WHERE membership_id=q.membership_id AND building_code=v_code;
        IF NOT FOUND THEN RAISE EXCEPTION 'building_missing_at_settlement'; END IF;
      ELSIF q.queue_type='training' THEN
        v_code:=q.payload->>'troopCode';
        v_quantity:=(q.payload->>'quantity')::bigint;
        UPDATE seasonal_troops SET quantity=quantity+v_quantity,updated_at=now()
          WHERE membership_id=q.membership_id AND troop_code=v_code;
        IF NOT FOUND THEN RAISE EXCEPTION 'troop_stack_missing_at_settlement'; END IF;
      ELSIF q.queue_type='healing' THEN
        v_code:=q.payload->>'troopCode';
        v_quantity:=(q.payload->>'quantity')::bigint;
        UPDATE seasonal_troops SET wounded=GREATEST(0,wounded-v_quantity),updated_at=now()
          WHERE membership_id=q.membership_id AND troop_code=v_code;
        IF NOT FOUND THEN RAISE EXCEPTION 'wounded_stack_missing_at_settlement'; END IF;
      ELSE
        RAISE EXCEPTION 'unknown_queue_type';
      END IF;
      UPDATE seasonal_queues SET status='completed',settled_at=now(),failure_code=NULL WHERE id=q.id;
      v_done:=v_done+1;
    EXCEPTION WHEN OTHERS THEN
      UPDATE seasonal_queues SET status='failed',settled_at=now(),failure_code=SQLSTATE WHERE id=q.id;
    END;
  END LOOP;
  RETURN v_done;
END $$;

CREATE OR REPLACE FUNCTION queue_building_upgrade(
  p_membership_id uuid,p_building_code text,p_idempotency_key text
) RETURNS jsonb LANGUAGE plpgsql AS $$
DECLARE
  v_hash text;
  v_existing_hash text;
  v_response jsonb;
  v_level integer;
  v_max integer;
  v_base_seconds integer;
  v_cost_curve jsonb;
  v_food bigint;
  v_wood bigint;
  v_stone bigint;
  v_iron bigint;
  v_resources seasonal_resources%ROWTYPE;
  v_queue_id uuid;
  v_target integer;
  v_duration integer;
  v_completes timestamptz;
BEGIN
  IF p_idempotency_key !~ '^[A-Za-z0-9:_-]{8,128}
  INSERT INTO command_idempotency(actor_membership_id,command_scope,idempotency_key,request_hash)
    VALUES(p_membership_id,'upgrade',p_idempotency_key,v_hash)
    ON CONFLICT(actor_membership_id,command_scope,idempotency_key) DO NOTHING;
  SELECT request_hash,response INTO v_existing_hash,v_response
    FROM command_idempotency WHERE actor_membership_id=p_membership_id
      AND command_scope='upgrade' AND idempotency_key=p_idempotency_key FOR UPDATE;
  IF v_existing_hash IS DISTINCT FROM v_hash THEN RAISE EXCEPTION 'idempotency_key_reused'; END IF;
  IF v_response IS NOT NULL THEN RETURN v_response; END IF;

  PERFORM settle_member_resources(p_membership_id);
  PERFORM settle_due_queues(p_membership_id,100);
  SELECT b.level,c.max_level,c.base_seconds,c.cost_curve
    INTO v_level,v_max,v_base_seconds,v_cost_curve
    FROM seasonal_buildings b JOIN building_catalog c ON c.code=b.building_code
    WHERE b.membership_id=p_membership_id AND b.building_code=p_building_code
      AND c.enabled FOR UPDATE OF b;
  IF NOT FOUND THEN RAISE EXCEPTION 'building_not_available'; END IF;
  IF v_level>=v_max THEN RAISE EXCEPTION 'building_max_level'; END IF;
  IF EXISTS (SELECT 1 FROM seasonal_queues WHERE membership_id=p_membership_id
      AND queue_type='building' AND status='running' AND payload->>'buildingCode'=p_building_code) THEN
    RAISE EXCEPTION 'building_upgrade_already_running';
  END IF;

  v_target:=v_level+1;
  v_food:=ceil(COALESCE((v_cost_curve->>'food')::numeric,0)*power(v_target::numeric,1.25))::bigint;
  v_wood:=ceil(COALESCE((v_cost_curve->>'wood')::numeric,0)*power(v_target::numeric,1.25))::bigint;
  v_stone:=ceil(COALESCE((v_cost_curve->>'stone')::numeric,0)*power(v_target::numeric,1.25))::bigint;
  v_iron:=ceil(COALESCE((v_cost_curve->>'iron')::numeric,0)*power(v_target::numeric,1.25))::bigint;
  SELECT * INTO v_resources FROM seasonal_resources WHERE membership_id=p_membership_id FOR UPDATE;
  IF v_resources.food<v_food OR v_resources.wood<v_wood OR v_resources.stone<v_stone OR v_resources.iron<v_iron THEN
    RAISE EXCEPTION 'insufficient_resources';
  END IF;
  UPDATE seasonal_resources SET food=food-v_food,wood=wood-v_wood,stone=stone-v_stone,iron=iron-v_iron,updated_at=now()
    WHERE membership_id=p_membership_id;
  INSERT INTO resource_ledger(membership_id,resource_code,delta,balance_after,reason,reference_key)
    SELECT p_membership_id,'food',-v_food,food,'building_upgrade','upgrade:'||p_idempotency_key||':food'
      FROM seasonal_resources WHERE membership_id=p_membership_id AND v_food>0;
  INSERT INTO resource_ledger(membership_id,resource_code,delta,balance_after,reason,reference_key)
    SELECT p_membership_id,'wood',-v_wood,wood,'building_upgrade','upgrade:'||p_idempotency_key||':wood'
      FROM seasonal_resources WHERE membership_id=p_membership_id AND v_wood>0;
  INSERT INTO resource_ledger(membership_id,resource_code,delta,balance_after,reason,reference_key)
    SELECT p_membership_id,'stone',-v_stone,stone,'building_upgrade','upgrade:'||p_idempotency_key||':stone'
      FROM seasonal_resources WHERE membership_id=p_membership_id AND v_stone>0;
  INSERT INTO resource_ledger(membership_id,resource_code,delta,balance_after,reason,reference_key)
    SELECT p_membership_id,'iron',-v_iron,iron,'building_upgrade','upgrade:'||p_idempotency_key||':iron'
      FROM seasonal_resources WHERE membership_id=p_membership_id AND v_iron>0;

  v_duration:=LEAST(604800,GREATEST(5,ceil(v_base_seconds*power(v_target::numeric,1.35))::integer));
  v_completes:=now()+make_interval(secs=>v_duration);
  INSERT INTO seasonal_queues(membership_id,queue_type,payload,status,idempotency_key,starts_at,completes_at)
    VALUES(p_membership_id,'building',jsonb_build_object('buildingCode',p_building_code,'targetLevel',v_target),
      'running',p_idempotency_key,now(),v_completes) RETURNING id INTO v_queue_id;
  v_response:=jsonb_build_object('queueId',v_queue_id,'buildingCode',p_building_code,'targetLevel',v_target,
    'completesAt',v_completes,'cost',jsonb_build_object('food',v_food,'wood',v_wood,'stone',v_stone,'iron',v_iron));
  UPDATE command_idempotency SET response=v_response
    WHERE actor_membership_id=p_membership_id AND command_scope='upgrade' AND idempotency_key=p_idempotency_key;
  RETURN v_response;
END $$;

CREATE OR REPLACE FUNCTION queue_troop_training(
  p_membership_id uuid,p_troop_code text,p_quantity integer,p_idempotency_key text
) RETURNS jsonb LANGUAGE plpgsql AS $$
DECLARE
  v_hash text;
  v_existing_hash text;
  v_response jsonb;
  v_training_seconds integer;
  v_cost jsonb;
  v_food bigint;
  v_wood bigint;
  v_stone bigint;
  v_iron bigint;
  v_resources seasonal_resources%ROWTYPE;
  v_queue_id uuid;
  v_duration integer;
  v_completes timestamptz;
BEGIN
  IF p_idempotency_key !~ '^[A-Za-z0-9:_-]{8,128}$' THEN RAISE EXCEPTION 'invalid_idempotency_key'; END IF;
  IF p_quantity<1 OR p_quantity>5000 THEN RAISE EXCEPTION 'invalid_training_quantity'; END IF;
  PERFORM 1 FROM season_memberships WHERE id=p_membership_id AND is_npc=false FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'membership_not_found'; END IF;
  v_hash:=md5('train:'||p_troop_code||':'||p_quantity::text);
  INSERT INTO command_idempotency(actor_membership_id,command_scope,idempotency_key,request_hash)
    VALUES(p_membership_id,'train',p_idempotency_key,v_hash)
    ON CONFLICT(actor_membership_id,command_scope,idempotency_key) DO NOTHING;
  SELECT request_hash,response INTO v_existing_hash,v_response
    FROM command_idempotency WHERE actor_membership_id=p_membership_id
      AND command_scope='train' AND idempotency_key=p_idempotency_key FOR UPDATE;
  IF v_existing_hash IS DISTINCT FROM v_hash THEN RAISE EXCEPTION 'idempotency_key_reused'; END IF;
  IF v_response IS NOT NULL THEN RETURN v_response; END IF;

  IF NOT EXISTS (SELECT 1 FROM seasonal_buildings WHERE membership_id=p_membership_id AND building_code='barracks' AND level>0) THEN
    RAISE EXCEPTION 'barracks_required';
  END IF;
  IF (SELECT count(*) FROM seasonal_queues WHERE membership_id=p_membership_id AND queue_type='training' AND status='running')>=20 THEN
    RAISE EXCEPTION 'training_queue_full';
  END IF;
  PERFORM settle_member_resources(p_membership_id);
  PERFORM settle_due_queues(p_membership_id,100);
  SELECT training_seconds,cost INTO v_training_seconds,v_cost
    FROM troop_catalog WHERE code=p_troop_code AND enabled;
  IF NOT FOUND THEN RAISE EXCEPTION 'troop_not_available'; END IF;

  v_food:=COALESCE((v_cost->>'food')::bigint,0)*p_quantity;
  v_wood:=COALESCE((v_cost->>'wood')::bigint,0)*p_quantity;
  v_stone:=COALESCE((v_cost->>'stone')::bigint,0)*p_quantity;
  v_iron:=COALESCE((v_cost->>'iron')::bigint,0)*p_quantity;
  SELECT * INTO v_resources FROM seasonal_resources WHERE membership_id=p_membership_id FOR UPDATE;
  IF v_resources.food<v_food OR v_resources.wood<v_wood OR v_resources.stone<v_stone OR v_resources.iron<v_iron THEN
    RAISE EXCEPTION 'insufficient_resources';
  END IF;
  UPDATE seasonal_resources SET food=food-v_food,wood=wood-v_wood,stone=stone-v_stone,iron=iron-v_iron,updated_at=now()
    WHERE membership_id=p_membership_id;
  INSERT INTO resource_ledger(membership_id,resource_code,delta,balance_after,reason,reference_key)
    SELECT p_membership_id,'food',-v_food,food,'troop_training','train:'||p_idempotency_key||':food'
      FROM seasonal_resources WHERE membership_id=p_membership_id AND v_food>0;
  INSERT INTO resource_ledger(membership_id,resource_code,delta,balance_after,reason,reference_key)
    SELECT p_membership_id,'wood',-v_wood,wood,'troop_training','train:'||p_idempotency_key||':wood'
      FROM seasonal_resources WHERE membership_id=p_membership_id AND v_wood>0;
  INSERT INTO resource_ledger(membership_id,resource_code,delta,balance_after,reason,reference_key)
    SELECT p_membership_id,'stone',-v_stone,stone,'troop_training','train:'||p_idempotency_key||':stone'
      FROM seasonal_resources WHERE membership_id=p_membership_id AND v_stone>0;
  INSERT INTO resource_ledger(membership_id,resource_code,delta,balance_after,reason,reference_key)
    SELECT p_membership_id,'iron',-v_iron,iron,'troop_training','train:'||p_idempotency_key||':iron'
      FROM seasonal_resources WHERE membership_id=p_membership_id AND v_iron>0;

  v_duration:=LEAST(604800,GREATEST(5,v_training_seconds*p_quantity));
  v_completes:=now()+make_interval(secs=>v_duration);
  INSERT INTO seasonal_queues(membership_id,queue_type,payload,status,idempotency_key,starts_at,completes_at)
    VALUES(p_membership_id,'training',jsonb_build_object('troopCode',p_troop_code,'quantity',p_quantity),
      'running',p_idempotency_key,now(),v_completes) RETURNING id INTO v_queue_id;
  v_response:=jsonb_build_object('queueId',v_queue_id,'troopCode',p_troop_code,'quantity',p_quantity,
    'completesAt',v_completes,'cost',jsonb_build_object('food',v_food,'wood',v_wood,'stone',v_stone,'iron',v_iron));
  UPDATE command_idempotency SET response=v_response
    WHERE actor_membership_id=p_membership_id AND command_scope='train' AND idempotency_key=p_idempotency_key;
  RETURN v_response;
END $$;

COMMIT;
 THEN RAISE EXCEPTION 'invalid_idempotency_key'; END IF;
  PERFORM 1 FROM season_memberships WHERE id=p_membership_id AND is_npc=false FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'membership_not_found'; END IF;
  v_hash:=md5('upgrade:'||p_building_code);
  INSERT INTO command_idempotency(actor_membership_id,command_scope,idempotency_key,request_hash)
    VALUES(p_membership_id,'upgrade',p_idempotency_key,v_hash)
    ON CONFLICT(actor_membership_id,command_scope,idempotency_key) DO NOTHING;
  SELECT request_hash,response INTO v_existing_hash,v_response
    FROM command_idempotency WHERE actor_membership_id=p_membership_id
      AND command_scope='upgrade' AND idempotency_key=p_idempotency_key FOR UPDATE;
  IF v_existing_hash IS DISTINCT FROM v_hash THEN RAISE EXCEPTION 'idempotency_key_reused'; END IF;
  IF v_response IS NOT NULL THEN RETURN v_response; END IF;

  PERFORM settle_member_resources(p_membership_id);
  PERFORM settle_due_queues(p_membership_id,100);
  SELECT b.level,c.max_level,c.base_seconds,c.cost_curve
    INTO v_level,v_max,v_base_seconds,v_cost_curve
    FROM seasonal_buildings b JOIN building_catalog c ON c.code=b.building_code
    WHERE b.membership_id=p_membership_id AND b.building_code=p_building_code
      AND c.enabled FOR UPDATE OF b;
  IF NOT FOUND THEN RAISE EXCEPTION 'building_not_available'; END IF;
  IF v_level>=v_max THEN RAISE EXCEPTION 'building_max_level'; END IF;
  IF EXISTS (SELECT 1 FROM seasonal_queues WHERE membership_id=p_membership_id
      AND queue_type='building' AND status='running' AND payload->>'buildingCode'=p_building_code) THEN
    RAISE EXCEPTION 'building_upgrade_already_running';
  END IF;

  v_target:=v_level+1;
  v_food:=ceil(COALESCE((v_cost_curve->>'food')::numeric,0)*power(v_target::numeric,1.25))::bigint;
  v_wood:=ceil(COALESCE((v_cost_curve->>'wood')::numeric,0)*power(v_target::numeric,1.25))::bigint;
  v_stone:=ceil(COALESCE((v_cost_curve->>'stone')::numeric,0)*power(v_target::numeric,1.25))::bigint;
  v_iron:=ceil(COALESCE((v_cost_curve->>'iron')::numeric,0)*power(v_target::numeric,1.25))::bigint;
  SELECT * INTO v_resources FROM seasonal_resources WHERE membership_id=p_membership_id FOR UPDATE;
  IF v_resources.food<v_food OR v_resources.wood<v_wood OR v_resources.stone<v_stone OR v_resources.iron<v_iron THEN
    RAISE EXCEPTION 'insufficient_resources';
  END IF;
  UPDATE seasonal_resources SET food=food-v_food,wood=wood-v_wood,stone=stone-v_stone,iron=iron-v_iron,updated_at=now()
    WHERE membership_id=p_membership_id;
  INSERT INTO resource_ledger(membership_id,resource_code,delta,balance_after,reason,reference_key)
    SELECT p_membership_id,'food',-v_food,food,'building_upgrade','upgrade:'||p_idempotency_key||':food'
      FROM seasonal_resources WHERE membership_id=p_membership_id AND v_food>0;
  INSERT INTO resource_ledger(membership_id,resource_code,delta,balance_after,reason,reference_key)
    SELECT p_membership_id,'wood',-v_wood,wood,'building_upgrade','upgrade:'||p_idempotency_key||':wood'
      FROM seasonal_resources WHERE membership_id=p_membership_id AND v_wood>0;
  INSERT INTO resource_ledger(membership_id,resource_code,delta,balance_after,reason,reference_key)
    SELECT p_membership_id,'stone',-v_stone,stone,'building_upgrade','upgrade:'||p_idempotency_key||':stone'
      FROM seasonal_resources WHERE membership_id=p_membership_id AND v_stone>0;
  INSERT INTO resource_ledger(membership_id,resource_code,delta,balance_after,reason,reference_key)
    SELECT p_membership_id,'iron',-v_iron,iron,'building_upgrade','upgrade:'||p_idempotency_key||':iron'
      FROM seasonal_resources WHERE membership_id=p_membership_id AND v_iron>0;

  v_duration:=LEAST(604800,GREATEST(5,ceil(v_base_seconds*power(v_target::numeric,1.35))::integer));
  v_completes:=now()+make_interval(secs=>v_duration);
  INSERT INTO seasonal_queues(membership_id,queue_type,payload,status,idempotency_key,starts_at,completes_at)
    VALUES(p_membership_id,'building',jsonb_build_object('buildingCode',p_building_code,'targetLevel',v_target),
      'running',p_idempotency_key,now(),v_completes) RETURNING id INTO v_queue_id;
  v_response:=jsonb_build_object('queueId',v_queue_id,'buildingCode',p_building_code,'targetLevel',v_target,
    'completesAt',v_completes,'cost',jsonb_build_object('food',v_food,'wood',v_wood,'stone',v_stone,'iron',v_iron));
  UPDATE command_idempotency SET response=v_response
    WHERE actor_membership_id=p_membership_id AND command_scope='upgrade' AND idempotency_key=p_idempotency_key;
  RETURN v_response;
END $$;

CREATE OR REPLACE FUNCTION queue_troop_training(
  p_membership_id uuid,p_troop_code text,p_quantity integer,p_idempotency_key text
) RETURNS jsonb LANGUAGE plpgsql AS $$
DECLARE
  v_hash text;
  v_existing_hash text;
  v_response jsonb;
  v_training_seconds integer;
  v_cost jsonb;
  v_food bigint;
  v_wood bigint;
  v_stone bigint;
  v_iron bigint;
  v_resources seasonal_resources%ROWTYPE;
  v_queue_id uuid;
  v_duration integer;
  v_completes timestamptz;
BEGIN
  IF p_idempotency_key !~ '^[A-Za-z0-9:_-]{8,128}$' THEN RAISE EXCEPTION 'invalid_idempotency_key'; END IF;
  IF p_quantity<1 OR p_quantity>5000 THEN RAISE EXCEPTION 'invalid_training_quantity'; END IF;
  v_hash:=md5('train:'||p_troop_code||':'||p_quantity::text);
  INSERT INTO command_idempotency(actor_membership_id,command_scope,idempotency_key,request_hash)
    VALUES(p_membership_id,'train',p_idempotency_key,v_hash)
    ON CONFLICT(actor_membership_id,command_scope,idempotency_key) DO NOTHING;
  SELECT request_hash,response INTO v_existing_hash,v_response
    FROM command_idempotency WHERE actor_membership_id=p_membership_id
      AND command_scope='train' AND idempotency_key=p_idempotency_key FOR UPDATE;
  IF v_existing_hash IS DISTINCT FROM v_hash THEN RAISE EXCEPTION 'idempotency_key_reused'; END IF;
  IF v_response IS NOT NULL THEN RETURN v_response; END IF;

  IF NOT EXISTS (SELECT 1 FROM seasonal_buildings WHERE membership_id=p_membership_id AND building_code='barracks' AND level>0) THEN
    RAISE EXCEPTION 'barracks_required';
  END IF;
  IF (SELECT count(*) FROM seasonal_queues WHERE membership_id=p_membership_id AND queue_type='training' AND status='running')>=20 THEN
    RAISE EXCEPTION 'training_queue_full';
  END IF;
  PERFORM settle_member_resources(p_membership_id);
  PERFORM settle_due_queues(p_membership_id,100);
  SELECT training_seconds,cost INTO v_training_seconds,v_cost
    FROM troop_catalog WHERE code=p_troop_code AND enabled;
  IF NOT FOUND THEN RAISE EXCEPTION 'troop_not_available'; END IF;

  v_food:=COALESCE((v_cost->>'food')::bigint,0)*p_quantity;
  v_wood:=COALESCE((v_cost->>'wood')::bigint,0)*p_quantity;
  v_stone:=COALESCE((v_cost->>'stone')::bigint,0)*p_quantity;
  v_iron:=COALESCE((v_cost->>'iron')::bigint,0)*p_quantity;
  SELECT * INTO v_resources FROM seasonal_resources WHERE membership_id=p_membership_id FOR UPDATE;
  IF v_resources.food<v_food OR v_resources.wood<v_wood OR v_resources.stone<v_stone OR v_resources.iron<v_iron THEN
    RAISE EXCEPTION 'insufficient_resources';
  END IF;
  UPDATE seasonal_resources SET food=food-v_food,wood=wood-v_wood,stone=stone-v_stone,iron=iron-v_iron,updated_at=now()
    WHERE membership_id=p_membership_id;
  INSERT INTO resource_ledger(membership_id,resource_code,delta,balance_after,reason,reference_key)
    SELECT p_membership_id,'food',-v_food,food,'troop_training','train:'||p_idempotency_key||':food'
      FROM seasonal_resources WHERE membership_id=p_membership_id AND v_food>0;
  INSERT INTO resource_ledger(membership_id,resource_code,delta,balance_after,reason,reference_key)
    SELECT p_membership_id,'wood',-v_wood,wood,'troop_training','train:'||p_idempotency_key||':wood'
      FROM seasonal_resources WHERE membership_id=p_membership_id AND v_wood>0;
  INSERT INTO resource_ledger(membership_id,resource_code,delta,balance_after,reason,reference_key)
    SELECT p_membership_id,'stone',-v_stone,stone,'troop_training','train:'||p_idempotency_key||':stone'
      FROM seasonal_resources WHERE membership_id=p_membership_id AND v_stone>0;
  INSERT INTO resource_ledger(membership_id,resource_code,delta,balance_after,reason,reference_key)
    SELECT p_membership_id,'iron',-v_iron,iron,'troop_training','train:'||p_idempotency_key||':iron'
      FROM seasonal_resources WHERE membership_id=p_membership_id AND v_iron>0;

  v_duration:=LEAST(604800,GREATEST(5,v_training_seconds*p_quantity));
  v_completes:=now()+make_interval(secs=>v_duration);
  INSERT INTO seasonal_queues(membership_id,queue_type,payload,status,idempotency_key,starts_at,completes_at)
    VALUES(p_membership_id,'training',jsonb_build_object('troopCode',p_troop_code,'quantity',p_quantity),
      'running',p_idempotency_key,now(),v_completes) RETURNING id INTO v_queue_id;
  v_response:=jsonb_build_object('queueId',v_queue_id,'troopCode',p_troop_code,'quantity',p_quantity,
    'completesAt',v_completes,'cost',jsonb_build_object('food',v_food,'wood',v_wood,'stone',v_stone,'iron',v_iron));
  UPDATE command_idempotency SET response=v_response
    WHERE actor_membership_id=p_membership_id AND command_scope='train' AND idempotency_key=p_idempotency_key;
  RETURN v_response;
END $$;

COMMIT;
