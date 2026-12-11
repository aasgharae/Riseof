-- V2: premium speed-up, training cancellation and gold resource packs.
BEGIN;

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
      AND (p_target_code IS NULL OR payload->>'buildingCode'=p_target_code)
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

CREATE OR REPLACE FUNCTION cancel_training_queue(
  p_membership_id uuid,p_queue_index integer,p_idempotency_key text
) RETURNS jsonb LANGUAGE plpgsql AS $$
DECLARE
  v_queue seasonal_queues%ROWTYPE;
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
  v_hash:=md5('cancel-training:'||p_queue_index::text);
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
    ORDER BY completes_at,id LIMIT 1 OFFSET p_queue_index FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'training_queue_not_found'; END IF;
  v_troop:=v_queue.payload->>'troopCode';
  v_quantity:=(v_queue.payload->>'quantity')::bigint;
  SELECT cost INTO v_cost FROM troop_catalog WHERE code=v_troop;
  v_food:=floor(COALESCE((v_cost->>'food')::numeric,0)*v_quantity*0.5)::bigint;
  v_wood:=floor(COALESCE((v_cost->>'wood')::numeric,0)*v_quantity*0.5)::bigint;
  v_stone:=floor(COALESCE((v_cost->>'stone')::numeric,0)*v_quantity*0.5)::bigint;
  v_iron:=floor(COALESCE((v_cost->>'iron')::numeric,0)*v_quantity*0.5)::bigint;

  UPDATE seasonal_queues SET status='cancelled',settled_at=now(),failure_code='cancelled_by_player'
    WHERE id=v_queue.id;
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

  v_response:=jsonb_build_object('queueId',v_queue.id,'cancelled',true,
    'refund',jsonb_build_object('food',v_food,'wood',v_wood,'stone',v_stone,'iron',v_iron));
  UPDATE command_idempotency SET response=v_response
    WHERE actor_membership_id=p_membership_id AND command_scope='cancel_training' AND idempotency_key=p_idempotency_key;
  RETURN v_response;
END $$;

CREATE OR REPLACE FUNCTION buy_resource_pack(
  p_membership_id uuid,p_resource text,p_amount bigint,p_idempotency_key text
) RETURNS jsonb LANGUAGE plpgsql AS $$
DECLARE
  v_account uuid;
  v_hash text;
  v_old_hash text;
  v_response jsonb;
  v_cost bigint;
  v_balance bigint;
  v_resource_balance bigint;
BEGIN
  IF p_resource NOT IN ('food','wood','stone','iron') OR p_amount<1000 OR p_amount>100000000 THEN
    RAISE EXCEPTION 'invalid_resource_pack';
  END IF;
  IF p_idempotency_key !~ '^[A-Za-z0-9:_-]{8,128}$' THEN RAISE EXCEPTION 'invalid_idempotency_key'; END IF;
  v_hash:=md5('resource-pack:'||p_resource||':'||p_amount::text);
  INSERT INTO command_idempotency(actor_membership_id,command_scope,idempotency_key,request_hash)
    VALUES(p_membership_id,'resource_pack',p_idempotency_key,v_hash)
    ON CONFLICT(actor_membership_id,command_scope,idempotency_key) DO NOTHING;
  SELECT request_hash,response INTO v_old_hash,v_response FROM command_idempotency
    WHERE actor_membership_id=p_membership_id AND command_scope='resource_pack'
      AND idempotency_key=p_idempotency_key FOR UPDATE;
  IF v_old_hash IS DISTINCT FROM v_hash THEN RAISE EXCEPTION 'idempotency_key_reused'; END IF;
  IF v_response IS NOT NULL THEN RETURN v_response; END IF;

  SELECT account_id INTO v_account FROM season_memberships WHERE id=p_membership_id FOR UPDATE;
  v_cost:=ceil(p_amount::numeric/1000)::bigint;
  SELECT gold INTO v_balance FROM account_wallets WHERE account_id=v_account FOR UPDATE;
  IF v_balance<v_cost THEN RAISE EXCEPTION 'insufficient_gold'; END IF;
  UPDATE account_wallets SET gold=gold-v_cost,updated_at=now() WHERE account_id=v_account RETURNING gold INTO v_balance;
  INSERT INTO gold_ledger(account_id,delta,balance_after,reason,reference_key)
    VALUES(v_account,-v_cost,v_balance,'resource_purchase','resource:'||p_idempotency_key);

  EXECUTE format('UPDATE seasonal_resources SET %I=%I+$1,updated_at=now() WHERE membership_id=$2 RETURNING %I',p_resource,p_resource,p_resource)
    INTO v_resource_balance USING p_amount,p_membership_id;
  INSERT INTO resource_ledger(membership_id,resource_code,delta,balance_after,reason,reference_key)
    VALUES(p_membership_id,p_resource,p_amount,v_resource_balance,'gold_resource_purchase','resource:'||p_idempotency_key);
  v_response:=jsonb_build_object('resource',p_resource,'amount',p_amount,'goldSpent',v_cost,
    'goldBalance',v_balance,'resourceBalance',v_resource_balance);
  UPDATE command_idempotency SET response=v_response
    WHERE actor_membership_id=p_membership_id AND command_scope='resource_pack' AND idempotency_key=p_idempotency_key;
  RETURN v_response;
END $$;


CREATE OR REPLACE FUNCTION instant_train_troops(
  p_membership_id uuid,p_troop_code text,p_quantity integer,p_idempotency_key text
) RETURNS jsonb LANGUAGE plpgsql AS $$
DECLARE
  v_training jsonb;
  v_speed jsonb;
  v_speed_key text;
BEGIN
  v_training:=queue_troop_training(p_membership_id,p_troop_code,p_quantity,p_idempotency_key);
  v_speed_key:='instant:'||p_idempotency_key;
  v_speed:=speed_up_queues(p_membership_id,'training',v_speed_key,NULL);
  RETURN v_training||jsonb_build_object('instant',true,'speedUp',v_speed);
END $$;

COMMIT;
