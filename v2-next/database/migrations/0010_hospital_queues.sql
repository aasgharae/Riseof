-- Server-authoritative hospital queue lifecycle.
BEGIN;

CREATE OR REPLACE FUNCTION queue_troop_healing(
  p_membership uuid,p_troop_code text,p_quantity integer,p_idempotency_key text
) RETURNS jsonb LANGUAGE plpgsql AS $$
DECLARE
  v_wounded bigint;
  v_reserved bigint:=0;
  v_seconds integer;
  v_queue uuid;
  v_finish timestamptz;
  v_hash text;
  v_old_hash text;
  v_response jsonb;
BEGIN
  IF p_quantity<1 OR p_quantity>50000 THEN RAISE EXCEPTION 'invalid_healing_quantity'; END IF;
  IF p_idempotency_key !~ '^[A-Za-z0-9:_-]{8,128}$' THEN RAISE EXCEPTION 'invalid_idempotency_key'; END IF;
  PERFORM 1 FROM season_memberships WHERE id=p_membership AND is_npc=false FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'membership_not_found'; END IF;
  v_hash:=md5('heal:'||p_troop_code||':'||p_quantity::text);
  INSERT INTO command_idempotency(actor_membership_id,command_scope,idempotency_key,request_hash)
    VALUES(p_membership,'heal',p_idempotency_key,v_hash)
    ON CONFLICT(actor_membership_id,command_scope,idempotency_key) DO NOTHING;
  SELECT request_hash,response INTO v_old_hash,v_response FROM command_idempotency
    WHERE actor_membership_id=p_membership AND command_scope='heal'
      AND idempotency_key=p_idempotency_key FOR UPDATE;
  IF v_old_hash IS DISTINCT FROM v_hash THEN RAISE EXCEPTION 'idempotency_key_reused'; END IF;
  IF v_response IS NOT NULL THEN RETURN v_response; END IF;

  PERFORM settle_due_queues(p_membership,100);
  IF NOT EXISTS(SELECT 1 FROM seasonal_buildings WHERE membership_id=p_membership
    AND building_code='hospital' AND level>0) THEN RAISE EXCEPTION 'hospital_required'; END IF;
  IF (SELECT count(*) FROM seasonal_queues WHERE membership_id=p_membership
    AND queue_type='healing' AND status='running')>=20 THEN RAISE EXCEPTION 'healing_queue_full'; END IF;
  SELECT st.wounded,tc.training_seconds INTO v_wounded,v_seconds
    FROM seasonal_troops st JOIN troop_catalog tc ON tc.code=st.troop_code
    WHERE st.membership_id=p_membership AND st.troop_code=p_troop_code FOR UPDATE OF st;
  IF NOT FOUND THEN RAISE EXCEPTION 'insufficient_wounded_troops'; END IF;
  SELECT COALESCE(sum((payload->>'quantity')::bigint),0) INTO v_reserved
    FROM seasonal_queues WHERE membership_id=p_membership AND queue_type='healing' AND status='running'
      AND payload->>'troopCode'=p_troop_code;
  IF v_wounded-v_reserved<p_quantity THEN RAISE EXCEPTION 'insufficient_wounded_troops'; END IF;
  v_finish:=now()+make_interval(secs=>LEAST(604800,GREATEST(5,ceil(v_seconds*p_quantity*0.55)::integer)));
  INSERT INTO seasonal_queues(membership_id,queue_type,payload,status,idempotency_key,starts_at,completes_at)
    VALUES(p_membership,'healing',jsonb_build_object('troopCode',p_troop_code,'quantity',p_quantity),
      'running',p_idempotency_key,now(),v_finish) RETURNING id INTO v_queue;
  v_response:=jsonb_build_object('queueId',v_queue,'troopCode',p_troop_code,'quantity',p_quantity,'completesAt',v_finish);
  UPDATE command_idempotency SET response=v_response
    WHERE actor_membership_id=p_membership AND command_scope='heal' AND idempotency_key=p_idempotency_key;
  RETURN v_response;
END $$;

CREATE OR REPLACE FUNCTION cancel_healing_queue(
  p_membership uuid,p_queue_index integer,p_idempotency_key text
) RETURNS jsonb LANGUAGE plpgsql AS $$
DECLARE
  v_queue seasonal_queues%ROWTYPE;
  v_hash text;
  v_old_hash text;
  v_response jsonb;
BEGIN
  IF p_queue_index<0 OR p_queue_index>19 THEN RAISE EXCEPTION 'invalid_queue_index'; END IF;
  IF p_idempotency_key !~ '^[A-Za-z0-9:_-]{8,128}$' THEN RAISE EXCEPTION 'invalid_idempotency_key'; END IF;
  PERFORM 1 FROM season_memberships WHERE id=p_membership AND is_npc=false FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'membership_not_found'; END IF;
  v_hash:=md5('cancel-healing:'||p_queue_index::text);
  INSERT INTO command_idempotency(actor_membership_id,command_scope,idempotency_key,request_hash)
    VALUES(p_membership,'cancel_healing',p_idempotency_key,v_hash)
    ON CONFLICT(actor_membership_id,command_scope,idempotency_key) DO NOTHING;
  SELECT request_hash,response INTO v_old_hash,v_response FROM command_idempotency
    WHERE actor_membership_id=p_membership AND command_scope='cancel_healing'
      AND idempotency_key=p_idempotency_key FOR UPDATE;
  IF v_old_hash IS DISTINCT FROM v_hash THEN RAISE EXCEPTION 'idempotency_key_reused'; END IF;
  IF v_response IS NOT NULL THEN RETURN v_response; END IF;
  SELECT * INTO v_queue FROM seasonal_queues
    WHERE membership_id=p_membership AND queue_type='healing' AND status='running'
    ORDER BY completes_at,id LIMIT 1 OFFSET p_queue_index FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'healing_queue_not_found'; END IF;
  UPDATE seasonal_queues SET status='cancelled',settled_at=now(),failure_code='cancelled_by_player'
    WHERE id=v_queue.id;
  v_response:=jsonb_build_object('queueId',v_queue.id,'cancelled',true);
  UPDATE command_idempotency SET response=v_response
    WHERE actor_membership_id=p_membership AND command_scope='cancel_healing' AND idempotency_key=p_idempotency_key;
  RETURN v_response;
END $$;

COMMIT;
