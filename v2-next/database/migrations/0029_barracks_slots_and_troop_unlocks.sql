-- Three real barracks slots and authoritative troop unlock levels.
BEGIN;
ALTER TABLE troop_catalog ADD COLUMN IF NOT EXISTS unlock_level integer NOT NULL DEFAULT 1 CHECK (unlock_level BETWEEN 1 AND 30);
UPDATE troop_catalog SET unlock_level=CASE code
 WHEN 'swordsman' THEN 1 WHEN 'spearman' THEN 1 WHEN 'archer' THEN 1 WHEN 'axeman' THEN 3
 WHEN 'guard' THEN 5 WHEN 'cavalry' THEN 7 WHEN 'camel' THEN 9 WHEN 'knight' THEN 11
 WHEN 'royal' THEN 14 WHEN 'ram' THEN 17 WHEN 'ballista' THEN 20 WHEN 'catapult' THEN 24
 WHEN 'spy' THEN 4 ELSE 1 END;
INSERT INTO building_catalog(code,name,max_level,base_seconds,cost_curve,enabled) VALUES
 ('barracks_1','سربازخانه ۱',30,100,'{"food":100,"wood":120,"stone":80,"iron":30}'::jsonb,true),
 ('barracks_2','سربازخانه ۲',30,100,'{"food":100,"wood":120,"stone":80,"iron":30}'::jsonb,true),
 ('barracks_3','سربازخانه ۳',30,100,'{"food":100,"wood":120,"stone":80,"iron":30}'::jsonb,true)
ON CONFLICT(code) DO UPDATE SET enabled=true;
CREATE OR REPLACE FUNCTION initialize_barracks_slot_level() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
 IF NEW.building_code IN ('barracks_1','barracks_2','barracks_3') AND NEW.level<1 THEN NEW.level:=1; END IF;
 RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS initialize_barracks_slot_level_trigger ON seasonal_buildings;
CREATE TRIGGER initialize_barracks_slot_level_trigger BEFORE INSERT ON seasonal_buildings
FOR EACH ROW EXECUTE FUNCTION initialize_barracks_slot_level();
INSERT INTO seasonal_buildings(membership_id,building_code,level)
SELECT membership_id,'barracks_1',GREATEST(1,level) FROM seasonal_buildings WHERE building_code='barracks'
ON CONFLICT(membership_id,building_code) DO UPDATE SET level=GREATEST(seasonal_buildings.level,EXCLUDED.level);
INSERT INTO seasonal_buildings(membership_id,building_code,level)
SELECT membership_id,'barracks_2',GREATEST(1,level) FROM seasonal_buildings WHERE building_code='barracks'
ON CONFLICT(membership_id,building_code) DO UPDATE SET level=GREATEST(seasonal_buildings.level,EXCLUDED.level);
INSERT INTO seasonal_buildings(membership_id,building_code,level)
SELECT membership_id,'barracks_3',GREATEST(1,level) FROM seasonal_buildings WHERE building_code='barracks'
ON CONFLICT(membership_id,building_code) DO UPDATE SET level=GREATEST(seasonal_buildings.level,EXCLUDED.level);
UPDATE building_catalog SET enabled=false WHERE code='barracks';
UPDATE seasonal_queues SET payload=jsonb_set(payload,'{barracksCode}','"barracks_1"'::jsonb,true)
 WHERE queue_type='training' AND status='running' AND payload->>'barracksCode' IS NULL;
UPDATE seasonal_queues SET payload=jsonb_set(payload,'{buildingCode}','"barracks_1"'::jsonb,true)
 WHERE queue_type='building' AND status='running' AND payload->>'buildingCode'='barracks';
CREATE OR REPLACE FUNCTION queue_troop_training(
  p_membership_id uuid,p_troop_code text,p_quantity integer,p_barracks_code text,p_idempotency_key text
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
  v_barracks_level integer;
  v_unlock_level integer;
BEGIN
  IF p_idempotency_key !~ '^[A-Za-z0-9:_-]{8,128}$' THEN RAISE EXCEPTION 'invalid_idempotency_key'; END IF;
  IF p_quantity<1 OR p_quantity>5000 THEN RAISE EXCEPTION 'invalid_training_quantity'; END IF;
  PERFORM 1 FROM season_memberships WHERE id=p_membership_id AND is_npc=false FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'membership_not_found'; END IF;
  v_hash:=md5('train:'||p_barracks_code||':'||p_troop_code||':'||p_quantity::text);
  INSERT INTO command_idempotency(actor_membership_id,command_scope,idempotency_key,request_hash)
    VALUES(p_membership_id,'train',p_idempotency_key,v_hash)
    ON CONFLICT(actor_membership_id,command_scope,idempotency_key) DO NOTHING;
  SELECT request_hash,response INTO v_existing_hash,v_response
    FROM command_idempotency WHERE actor_membership_id=p_membership_id
      AND command_scope='train' AND idempotency_key=p_idempotency_key FOR UPDATE;
  IF v_existing_hash IS DISTINCT FROM v_hash THEN RAISE EXCEPTION 'idempotency_key_reused'; END IF;
  IF v_response IS NOT NULL THEN RETURN v_response; END IF;

  IF p_barracks_code NOT IN ('barracks_1','barracks_2','barracks_3') THEN RAISE EXCEPTION 'barracks_required'; END IF;
  SELECT level INTO v_barracks_level FROM seasonal_buildings
    WHERE membership_id=p_membership_id AND building_code=p_barracks_code FOR UPDATE;
  IF NOT FOUND OR v_barracks_level<1 THEN RAISE EXCEPTION 'barracks_required'; END IF;
  PERFORM settle_member_resources(p_membership_id);
  PERFORM settle_due_queues(p_membership_id,100);
  IF (SELECT count(*) FROM seasonal_queues WHERE membership_id=p_membership_id AND queue_type='training' AND status='running' AND COALESCE(payload->>'barracksCode','barracks_1')=p_barracks_code)>=20 THEN
    RAISE EXCEPTION 'training_queue_full';
  END IF;
  SELECT training_seconds,cost,unlock_level INTO v_training_seconds,v_cost,v_unlock_level
    FROM troop_catalog WHERE code=p_troop_code AND enabled;
  IF NOT FOUND THEN RAISE EXCEPTION 'troop_not_available'; END IF;
  IF v_barracks_level<COALESCE(v_unlock_level,1) THEN RAISE EXCEPTION 'troop_locked'; END IF;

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
    VALUES(p_membership_id,'training',jsonb_build_object('troopCode',p_troop_code,'quantity',p_quantity,'barracksCode',p_barracks_code),
      'running',p_idempotency_key,now(),v_completes) RETURNING id INTO v_queue_id;
  v_response:=jsonb_build_object('queueId',v_queue_id,'troopCode',p_troop_code,'quantity',p_quantity,'barracksCode',p_barracks_code,
    'completesAt',v_completes,'cost',jsonb_build_object('food',v_food,'wood',v_wood,'stone',v_stone,'iron',v_iron));
  UPDATE command_idempotency SET response=v_response
    WHERE actor_membership_id=p_membership_id AND command_scope='train' AND idempotency_key=p_idempotency_key;
  RETURN v_response;
END $$;
CREATE OR REPLACE FUNCTION queue_troop_training(p_membership_id uuid,p_troop_code text,p_quantity integer,p_idempotency_key text)
RETURNS jsonb LANGUAGE sql AS $$ SELECT queue_troop_training(p_membership_id,p_troop_code,p_quantity,'barracks_1',p_idempotency_key) $$;
CREATE OR REPLACE FUNCTION speed_up_queues(
  p_membership_id uuid,p_queue_kind text,p_idempotency_key text,p_target_code text DEFAULT NULL
) RETURNS jsonb LANGUAGE plpgsql AS $$
DECLARE
  v_account uuid;
  v_hash text;
  v_old_hash text;
  v_response jsonb;
  v_queue_ids uuid[]:='{}';
  v_queue seasonal_queues%ROWTYPE;
  v_cost bigint:=0;
  v_balance bigint;
  v_done integer;
BEGIN
  IF p_queue_kind NOT IN ('building','training','healing','all') THEN RAISE EXCEPTION 'invalid_queue_kind'; END IF;
  IF p_idempotency_key !~ '^[A-Za-z0-9:_-]{8,128}$' THEN RAISE EXCEPTION 'invalid_idempotency_key'; END IF;
  v_hash:=md5('speed:'||p_queue_kind||':'||COALESCE(p_target_code,''));
  INSERT INTO command_idempotency(actor_membership_id,command_scope,idempotency_key,request_hash)
    VALUES(p_membership_id,'speed',p_idempotency_key,v_hash)
    ON CONFLICT(actor_membership_id,command_scope,idempotency_key) DO NOTHING;
  SELECT request_hash,response INTO v_old_hash,v_response FROM command_idempotency
    WHERE actor_membership_id=p_membership_id AND command_scope='speed'
      AND idempotency_key=p_idempotency_key FOR UPDATE;
  IF v_old_hash IS DISTINCT FROM v_hash THEN RAISE EXCEPTION 'idempotency_key_reused'; END IF;
  IF v_response IS NOT NULL THEN RETURN v_response; END IF;

  SELECT account_id INTO v_account FROM season_memberships WHERE id=p_membership_id FOR UPDATE;
  IF v_account IS NULL THEN RAISE EXCEPTION 'membership_not_found'; END IF;

  FOR v_queue IN
    SELECT * FROM seasonal_queues
    WHERE membership_id=p_membership_id AND status='running'
      AND (p_queue_kind='all' OR queue_type=p_queue_kind)
      AND (p_target_code IS NULL OR COALESCE(payload->>'buildingCode',payload->>'barracksCode')=p_target_code)
    ORDER BY completes_at,id FOR UPDATE
  LOOP
    v_queue_ids:=array_append(v_queue_ids,v_queue.id);
    v_cost:=v_cost+GREATEST(1,ceil(GREATEST(0,extract(epoch FROM(v_queue.completes_at-now())))/300)::bigint);
  END LOOP;
  IF cardinality(v_queue_ids)=0 THEN RAISE EXCEPTION 'no_active_queue'; END IF;

  SELECT gold INTO v_balance FROM account_wallets WHERE account_id=v_account FOR UPDATE;
  IF v_balance<v_cost THEN RAISE EXCEPTION 'insufficient_gold'; END IF;
  UPDATE account_wallets SET gold=gold-v_cost,updated_at=now() WHERE account_id=v_account RETURNING gold INTO v_balance;
  INSERT INTO gold_ledger(account_id,delta,balance_after,reason,reference_key)
    VALUES(v_account,-v_cost,v_balance,'queue_speedup','speed:'||p_idempotency_key);

  UPDATE seasonal_queues SET starts_at=LEAST(starts_at,now()-interval '1 second'),
    completes_at=now()
    WHERE id=ANY(v_queue_ids);
  v_done:=settle_due_queues(p_membership_id,100);
  v_response:=jsonb_build_object('completed',v_done,'goldSpent',v_cost,'goldBalance',v_balance,'queueIds',to_jsonb(v_queue_ids));
  UPDATE command_idempotency SET response=v_response
    WHERE actor_membership_id=p_membership_id AND command_scope='speed' AND idempotency_key=p_idempotency_key;
  RETURN v_response;
END $$;
CREATE OR REPLACE FUNCTION instant_train_troops(
  p_membership_id uuid,p_troop_code text,p_quantity integer,p_barracks_code text,p_idempotency_key text
) RETURNS jsonb LANGUAGE plpgsql AS $$
DECLARE
  v_training jsonb;
  v_speed jsonb;
  v_speed_key text;
BEGIN
  v_training:=queue_troop_training(p_membership_id,p_troop_code,p_quantity,p_barracks_code,p_idempotency_key);
  v_speed_key:='instant:'||p_idempotency_key;
  v_speed:=speed_up_queues(p_membership_id,'training',v_speed_key,p_barracks_code);
  RETURN v_training||jsonb_build_object('instant',true,'speedUp',v_speed);
END $$;
CREATE OR REPLACE FUNCTION instant_train_troops(p_membership_id uuid,p_troop_code text,p_quantity integer,p_idempotency_key text)
RETURNS jsonb LANGUAGE sql AS $$ SELECT instant_train_troops(p_membership_id,p_troop_code,p_quantity,'barracks_1',p_idempotency_key) $$;
CREATE OR REPLACE FUNCTION cancel_training_queue(
  p_membership_id uuid,p_queue_index integer,p_barracks_code text,p_idempotency_key text
) RETURNS jsonb LANGUAGE plpgsql AS $$
DECLARE
  v_queue seasonal_queues%ROWTYPE;
  v_queue_id uuid;
  v_status text;
  v_troop text;
  v_quantity bigint;
  v_cost jsonb;
  v_food bigint;
  v_wood bigint;
  v_stone bigint;
  v_iron bigint;
  v_hash text;
  v_old_hash text;
  v_response jsonb;
  v_resources seasonal_resources%ROWTYPE;
BEGIN
  IF p_queue_index<0 OR p_queue_index>19 THEN RAISE EXCEPTION 'invalid_queue_index'; END IF;
  IF p_idempotency_key !~ '^[A-Za-z0-9:_-]{8,128}$' THEN RAISE EXCEPTION 'invalid_idempotency_key'; END IF;
  PERFORM 1 FROM season_memberships WHERE id=p_membership_id AND is_npc=false FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'membership_not_found'; END IF;
  v_hash:=md5('cancel-training:'||p_barracks_code||':'||p_queue_index::text);
  INSERT INTO command_idempotency(actor_membership_id,command_scope,idempotency_key,request_hash)
    VALUES(p_membership_id,'cancel_training',p_idempotency_key,v_hash)
    ON CONFLICT(actor_membership_id,command_scope,idempotency_key) DO NOTHING;
  SELECT request_hash,response INTO v_old_hash,v_response FROM command_idempotency
    WHERE actor_membership_id=p_membership_id AND command_scope='cancel_training'
      AND idempotency_key=p_idempotency_key FOR UPDATE;
  IF v_old_hash IS DISTINCT FROM v_hash THEN RAISE EXCEPTION 'idempotency_key_reused'; END IF;
  IF v_response IS NOT NULL THEN RETURN v_response; END IF;

  SELECT * INTO v_queue FROM seasonal_queues
    WHERE membership_id=p_membership_id AND queue_type='training' AND status='running'
      AND COALESCE(payload->>'barracksCode','barracks_1')=p_barracks_code
    ORDER BY completes_at,id LIMIT 1 OFFSET p_queue_index;
  IF NOT FOUND THEN RAISE EXCEPTION 'training_queue_not_found'; END IF;
  v_queue_id:=v_queue.id;

  IF v_queue.completes_at<=now() THEN
    PERFORM settle_due_queues(p_membership_id,100);
    SELECT status INTO v_status FROM seasonal_queues WHERE id=v_queue_id;
    IF v_status='completed' OR v_status='failed' THEN
      v_response:=jsonb_build_object('queueId',v_queue_id,'cancelled',false,
        'completed',v_status='completed','failed',v_status='failed');
      UPDATE command_idempotency SET response=v_response
        WHERE actor_membership_id=p_membership_id AND command_scope='cancel_training' AND idempotency_key=p_idempotency_key;
      RETURN v_response;
    END IF;
  END IF;

  SELECT * INTO v_queue FROM seasonal_queues WHERE id=v_queue_id AND status='running' FOR UPDATE;
  IF NOT FOUND THEN
    SELECT status INTO v_status FROM seasonal_queues WHERE id=v_queue_id;
    IF v_status='completed' OR v_status='failed' THEN
      v_response:=jsonb_build_object('queueId',v_queue_id,'cancelled',false,
        'completed',v_status='completed','failed',v_status='failed');
      UPDATE command_idempotency SET response=v_response
        WHERE actor_membership_id=p_membership_id AND command_scope='cancel_training' AND idempotency_key=p_idempotency_key;
      RETURN v_response;
    END IF;
    RAISE EXCEPTION 'training_queue_not_found';
  END IF;

  v_troop:=v_queue.payload->>'troopCode';
  v_quantity:=(v_queue.payload->>'quantity')::bigint;
  SELECT cost INTO v_cost FROM troop_catalog WHERE code=v_troop;
  v_food:=floor(COALESCE((v_cost->>'food')::numeric,0)*v_quantity*0.5)::bigint;
  v_wood:=floor(COALESCE((v_cost->>'wood')::numeric,0)*v_quantity*0.5)::bigint;
  v_stone:=floor(COALESCE((v_cost->>'stone')::numeric,0)*v_quantity*0.5)::bigint;
  v_iron:=floor(COALESCE((v_cost->>'iron')::numeric,0)*v_quantity*0.5)::bigint;

  UPDATE seasonal_queues SET status='cancelled',settled_at=now(),failure_code='cancelled_by_player'
    WHERE id=v_queue_id;
  UPDATE seasonal_resources SET food=food+v_food,wood=wood+v_wood,
    stone=stone+v_stone,iron=iron+v_iron,updated_at=now()
    WHERE membership_id=p_membership_id RETURNING * INTO v_resources;
  INSERT INTO resource_ledger(membership_id,resource_code,delta,balance_after,reason,reference_key)
    SELECT p_membership_id,'food',v_food,v_resources.food,'training_cancel_refund','cancel:'||p_idempotency_key||':food' WHERE v_food>0;
  INSERT INTO resource_ledger(membership_id,resource_code,delta,balance_after,reason,reference_key)
    SELECT p_membership_id,'wood',v_wood,v_resources.wood,'training_cancel_refund','cancel:'||p_idempotency_key||':wood' WHERE v_wood>0;
  INSERT INTO resource_ledger(membership_id,resource_code,delta,balance_after,reason,reference_key)
    SELECT p_membership_id,'stone',v_stone,v_resources.stone,'training_cancel_refund','cancel:'||p_idempotency_key||':stone' WHERE v_stone>0;
  INSERT INTO resource_ledger(membership_id,resource_code,delta,balance_after,reason,reference_key)
    SELECT p_membership_id,'iron',v_iron,v_resources.iron,'training_cancel_refund','cancel:'||p_idempotency_key||':iron' WHERE v_iron>0;

  v_response:=jsonb_build_object('queueId',v_queue_id,'cancelled',true,
    'refund',jsonb_build_object('food',v_food,'wood',v_wood,'stone',v_stone,'iron',v_iron));
  UPDATE command_idempotency SET response=v_response
    WHERE actor_membership_id=p_membership_id AND command_scope='cancel_training' AND idempotency_key=p_idempotency_key;
  RETURN v_response;
END $$;
CREATE OR REPLACE FUNCTION cancel_training_queue(p_membership_id uuid,p_queue_index integer,p_idempotency_key text)
RETURNS jsonb LANGUAGE sql AS $$ SELECT cancel_training_queue(p_membership_id,p_queue_index,'barracks_1',p_idempotency_key) $$;
COMMIT;