-- Raise the server-side troop batch limit to match the client maximum (100,000).
-- Replaces rise_apply_command without changing player data.
CREATE OR REPLACE FUNCTION rise_apply_command(
  p_user_id uuid, p_world_slug text, p_request_id uuid, p_action text, p_payload jsonb
) RETURNS jsonb LANGUAGE plpgsql AS $$
DECLARE
  v_player players%ROWTYPE;
  v_world worlds%ROWTYPE;
  v_state jsonb;
  v_resources jsonb;
  v_now timestamptz := now();
  v_last timestamptz;
  v_raw_elapsed numeric;
  v_elapsed numeric;
  v_delta jsonb;
  v_building jsonb;
  v_buildings jsonb;
  v_upgrades jsonb;
  v_training jsonb;
  v_queue jsonb;
  v_tid text;
  v_count integer;
  v_cost jsonb;
  v_need numeric;
  v_key text;
  v_level integer;
  v_base numeric;
  v_seconds numeric;
  v_queue_start timestamptz;
  v_bar text;
  v_existing jsonb;
  v_gold bigint;
  v_receipt jsonb;
  v_result jsonb;
  v_gold_cost bigint;
  v_gold_after bigint;
  v_remaining numeric;
  v_queue_index integer;
  v_troop_count integer;
  v_refund numeric;
BEGIN
  SELECT * INTO v_world FROM worlds WHERE slug=p_world_slug AND status='active';
  IF NOT FOUND THEN RAISE EXCEPTION 'world_not_available'; END IF;
  SELECT p.* INTO v_player FROM players p
    WHERE p.user_id=p_user_id AND p.world_id=v_world.id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'player_not_found_in_world'; END IF;

  SELECT result INTO v_receipt FROM game_command_receipts
    WHERE player_id=v_player.id AND request_id=p_request_id;
  IF FOUND AND v_receipt IS NOT NULL THEN RETURN v_receipt; END IF;
  INSERT INTO game_command_receipts(player_id,request_id) VALUES(v_player.id,p_request_id)
    ON CONFLICT DO NOTHING;

  v_state := COALESCE(v_player.state,'{}'::jsonb);
  v_resources := COALESCE(v_state->'resources','{}'::jsonb);
  v_buildings := COALESCE(v_state->'buildings','[]'::jsonb);
  v_upgrades := COALESCE(v_state->'upgrades','[]'::jsonb);
  v_training := COALESCE(v_state->'training','{}'::jsonb);

  -- Settle elapsed production using authoritative building levels and server time.
  -- Match migration 020: missing or invalid timestamps start at server time.
  -- Never grant production for time before the economy timestamp was initialized.
  v_last := v_now;
  IF COALESCE(v_state->>'lastTickAt','') ~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}T' THEN
    BEGIN
      v_last := (v_state->>'lastTickAt')::timestamptz;
    EXCEPTION WHEN others THEN
      v_last := v_now;
    END;
  END IF;
  v_raw_elapsed := EXTRACT(EPOCH FROM (v_now-v_last));
  v_elapsed := floor(GREATEST(0, LEAST(2592000, v_raw_elapsed)));
  v_delta := jsonb_build_object(
    'food', floor(v_elapsed * COALESCE((SELECT sum((b->>'level')::numeric*10) FROM jsonb_array_elements(v_buildings) AS x(b) WHERE b->>'type'='farm'),0)),
    'wood', floor(v_elapsed * COALESCE((SELECT sum((b->>'level')::numeric*8) FROM jsonb_array_elements(v_buildings) AS x(b) WHERE b->>'type'='lumber'),0)),
    'stone', floor(v_elapsed * COALESCE((SELECT sum((b->>'level')::numeric*6) FROM jsonb_array_elements(v_buildings) AS x(b) WHERE b->>'type'='quarry'),0)),
    'iron', floor(v_elapsed * COALESCE((SELECT sum((b->>'level')::numeric*4) FROM jsonb_array_elements(v_buildings) AS x(b) WHERE b->>'type'='ironmine'),0))
  );
  FOREACH v_key IN ARRAY ARRAY['food','wood','stone','iron'] LOOP
    v_resources := jsonb_set(v_resources, ARRAY[v_key],
      to_jsonb(GREATEST(0,COALESCE((v_resources->>v_key)::numeric,0)+COALESCE((v_delta->>v_key)::numeric,0))), true);
  END LOOP;
  v_state := jsonb_set(v_state,'{resources}',v_resources,true);
  -- Preserve fractional seconds, but normalize future or over-30-day timestamps.
  IF v_raw_elapsed < 0 OR v_raw_elapsed >= 2592000 THEN
    v_state := jsonb_set(v_state,'{lastTickAt}',to_jsonb(v_now::text),true);
  ELSE
    v_state := jsonb_set(v_state,'{lastTickAt}',
      to_jsonb((v_last+(v_elapsed*interval '1 second'))::text),true);
  END IF;

  -- Finish due building upgrades.
  v_existing := '[]'::jsonb;
  FOR v_building IN SELECT x.value FROM jsonb_array_elements(v_upgrades) AS x(value) LOOP
    IF COALESCE((v_building->>'finishAt')::timestamptz, v_now + interval '100 years') <= v_now THEN
      v_buildings := (SELECT COALESCE(jsonb_agg(CASE WHEN b->>'id'=v_building->>'id'
        THEN jsonb_set(b,'{level}',to_jsonb(COALESCE((b->>'level')::int,1)+1),true) ELSE b END),'[]'::jsonb)
        FROM jsonb_array_elements(v_buildings) AS x(b));
    ELSE
      v_existing := v_existing || jsonb_build_array(v_building);
    END IF;
  END LOOP;
  v_upgrades := v_existing;

  -- Settle every completed training item, in strict queue order, for each barracks.
  FOR v_bar, v_queue IN SELECT key,value FROM jsonb_each(v_training) LOOP
    IF jsonb_typeof(v_queue)='array' THEN
      WHILE jsonb_array_length(v_queue)>0 LOOP
        v_building := v_queue->0;
        EXIT WHEN COALESCE(NULLIF(v_building->>'finishAt','')::timestamptz,
                           v_now + interval '100 years') > v_now;
        v_tid := v_building->>'tid';
        v_count := COALESCE((v_building->>'count')::int,0);
        IF v_tid IS NOT NULL AND v_count>0 THEN
          v_state := jsonb_set(v_state,ARRAY['troops',v_tid],
            to_jsonb(COALESCE((v_state#>>ARRAY['troops',v_tid])::int,0)+v_count),true);
        END IF;
        v_queue := v_queue - 0;
      END LOOP;
      v_training := jsonb_set(v_training,ARRAY[v_bar],v_queue,true);
    END IF;
  END LOOP;

  IF p_action='collect' THEN
    NULL;
  ELSIF p_action='upgrade' THEN
    IF jsonb_typeof(COALESCE(p_payload,'{}'::jsonb)) <> 'object'
       OR NULLIF(btrim(p_payload->>'buildingId'),'') IS NULL THEN
      RAISE EXCEPTION 'building_not_found';
    END IF;
    v_tid := p_payload->>'buildingId';
    SELECT b INTO v_building FROM jsonb_array_elements(v_buildings) AS x(b) WHERE b->>'id'=v_tid;
    IF v_building IS NULL THEN RAISE EXCEPTION 'building_not_found'; END IF;
    IF EXISTS(SELECT 1 FROM jsonb_array_elements(v_upgrades) AS x(u) WHERE u->>'id'=v_tid) THEN RAISE EXCEPTION 'building_busy'; END IF;
    v_level := COALESCE((v_building->>'level')::int,1);
    IF v_level>=30 THEN RAISE EXCEPTION 'building_max_level'; END IF;
    v_cost := jsonb_build_object('food',floor(260*power(1.32,v_level)),'wood',floor(230*power(1.32,v_level)),
      'stone',floor(180*power(1.32,v_level)),'iron',floor(130*power(1.32,v_level)));
    FOREACH v_key IN ARRAY ARRAY['food','wood','stone','iron'] LOOP
      v_need := COALESCE((v_cost->>v_key)::numeric,0);
      IF COALESCE((v_resources->>v_key)::numeric,0)<v_need THEN RAISE EXCEPTION 'insufficient_resources'; END IF;
      v_resources := jsonb_set(v_resources,ARRAY[v_key],to_jsonb((v_resources->>v_key)::numeric-v_need),true);
    END LOOP;
    v_base := CASE v_building->>'type' WHEN 'keep' THEN 40 WHEN 'farm' THEN 25 WHEN 'lumber' THEN 25
      WHEN 'quarry' THEN 30 WHEN 'ironmine' THEN 35 WHEN 'barracks' THEN 50 WHEN 'muster' THEN 60
      WHEN 'wall' THEN 45 WHEN 'hospital' THEN 50 WHEN 'hideout' THEN 55 ELSE 40 END;
    v_seconds := ceil(v_base*power(1.18,v_level)*10);
    v_upgrades := v_upgrades || jsonb_build_array(jsonb_build_object('id',v_tid,'type',v_building->>'type',
      'startedAt',v_now::text,'finishAt',(v_now+make_interval(secs=>v_seconds))::text));
    v_state := jsonb_set(v_state,'{resources}',v_resources,true);
  ELSIF p_action='train' THEN
    IF jsonb_typeof(COALESCE(p_payload,'{}'::jsonb)) <> 'object'
       OR NULLIF(btrim(p_payload->>'troopId'),'') IS NULL THEN
      RAISE EXCEPTION 'unknown_troop';
    END IF;
    v_tid := p_payload->>'troopId';
    BEGIN
      v_count := (p_payload->>'count')::int;
    EXCEPTION WHEN invalid_text_representation OR numeric_value_out_of_range THEN
      RAISE EXCEPTION 'invalid_train_count';
    END;
    v_count := COALESCE(v_count,0);
    v_bar := COALESCE(p_payload->>'barracksId','bar-1');
    IF v_count<1 OR v_count>100000 THEN RAISE EXCEPTION 'invalid_train_count'; END IF;
    IF NOT EXISTS(SELECT 1 FROM jsonb_array_elements(v_buildings) AS x(b) WHERE b->>'id'=v_bar AND b->>'type'='barracks') THEN RAISE EXCEPTION 'barracks_not_found'; END IF;
    v_level := COALESCE((SELECT (b->>'level')::int FROM jsonb_array_elements(v_buildings) AS x(b) WHERE b->>'id'=v_bar),1);
    v_cost := CASE v_tid
      WHEN 'swordsman' THEN jsonb_build_object('food',60,'iron',20,'time',15,'unlock',1)
      WHEN 'spearman' THEN jsonb_build_object('food',50,'wood',30,'time',14,'unlock',1)
      WHEN 'archer' THEN jsonb_build_object('food',70,'wood',50,'time',18,'unlock',1)
      WHEN 'axeman' THEN jsonb_build_object('food',80,'wood',40,'time',20,'unlock',3)
      WHEN 'guard' THEN jsonb_build_object('food',90,'wood',60,'iron',30,'time',24,'unlock',5)
      WHEN 'cavalry' THEN jsonb_build_object('food',120,'iron',40,'time',30,'unlock',7)
      WHEN 'camel' THEN jsonb_build_object('food',130,'wood',50,'iron',45,'time',34,'unlock',9)
      WHEN 'knight' THEN jsonb_build_object('food',160,'iron',90,'stone',40,'time',42,'unlock',11)
      WHEN 'royal' THEN jsonb_build_object('food',220,'iron',130,'stone',80,'time',55,'unlock',14)
      WHEN 'ram' THEN jsonb_build_object('wood',260,'iron',110,'stone',120,'time',60,'unlock',17)
      WHEN 'ballista' THEN jsonb_build_object('wood',220,'iron',130,'time',65,'unlock',20)
      WHEN 'catapult' THEN jsonb_build_object('wood',280,'stone',220,'iron',100,'time',80,'unlock',24)
      WHEN 'spy' THEN jsonb_build_object('food',90,'wood',50,'iron',15,'time',22,'unlock',4)
      ELSE NULL END;
    IF v_cost IS NULL THEN RAISE EXCEPTION 'unknown_troop'; END IF;
    IF v_level<COALESCE((v_cost->>'unlock')::int,1) THEN RAISE EXCEPTION 'troop_locked'; END IF;
    FOREACH v_key IN ARRAY ARRAY['food','wood','stone','iron'] LOOP
      v_need := COALESCE((v_cost->>v_key)::numeric,0)*v_count;
      IF COALESCE((v_resources->>v_key)::numeric,0)<v_need THEN RAISE EXCEPTION 'insufficient_resources'; END IF;
      v_resources := jsonb_set(v_resources,ARRAY[v_key],to_jsonb(COALESCE((v_resources->>v_key)::numeric,0)-v_need),true);
    END LOOP;
    -- Calculate authoritative training duration before either instant or queued training.
    v_seconds := ceil(COALESCE((v_cost->>'time')::numeric,20)*power(v_count,0.7)/(1+v_level*0.22)*10);
    IF COALESCE((p_payload->>'instant')::boolean,false) THEN
      v_gold_cost:=GREATEST(1,ceil(v_seconds/60*2))::bigint;
      SELECT gold INTO v_gold_after FROM wallets WHERE player_id=v_player.id FOR UPDATE;
      IF NOT FOUND THEN RAISE EXCEPTION 'wallet_not_found'; END IF;
      IF v_gold_after<v_gold_cost THEN RAISE EXCEPTION 'insufficient_gold'; END IF;
      UPDATE wallets SET gold=gold-v_gold_cost,updated_at=v_now WHERE player_id=v_player.id RETURNING gold INTO v_gold_after;
      INSERT INTO gold_ledger(player_id,delta,balance_after,reason,reference_id)
      VALUES(v_player.id,-v_gold_cost,v_gold_after,'instant_train','command:'||p_request_id::text);
      v_state:=jsonb_set(v_state,ARRAY['troops',v_tid],to_jsonb(COALESCE((v_state#>>ARRAY['troops',v_tid])::int,0)+v_count),true);
      v_state:=jsonb_set(v_state,'{resources}',v_resources,true);
    ELSE
    v_queue := COALESCE(v_training->v_bar,'[]'::jsonb);
    IF jsonb_typeof(v_queue) <> 'array' THEN RAISE EXCEPTION 'training_queue_full'; END IF;
    IF jsonb_array_length(v_queue)>=20 THEN RAISE EXCEPTION 'training_queue_full'; END IF;
    IF jsonb_array_length(v_queue)>0 THEN
      v_building := v_queue->(jsonb_array_length(v_queue)-1);
      v_queue_start := GREATEST(v_now,
        COALESCE(NULLIF(v_building->>'finishAt','')::timestamptz,v_now));
    ELSE
      v_queue_start := v_now;
    END IF;
    v_queue := v_queue || jsonb_build_array(jsonb_build_object('tid',v_tid,'count',v_count,
      'startedAt',v_queue_start::text,'finishAt',(v_queue_start+make_interval(secs=>v_seconds))::text));
    v_training := jsonb_set(v_training,ARRAY[v_bar],v_queue,true);
    v_state := jsonb_set(v_state,'{resources}',v_resources,true);
    END IF;
  ELSIF p_action='speed_upgrade' OR p_action='speed_all' THEN
    v_gold_cost:=0;
    IF p_action='speed_upgrade' THEN
      v_tid:=p_payload->>'buildingId';
      SELECT u INTO v_building FROM jsonb_array_elements(v_upgrades) AS x(u) WHERE u->>'id'=v_tid;
      IF v_building IS NULL THEN RAISE EXCEPTION 'upgrade_not_found'; END IF;
      v_remaining:=GREATEST(0,ceil(EXTRACT(EPOCH FROM ((v_building->>'finishAt')::timestamptz-v_now))));
      v_gold_cost:=GREATEST(1,ceil(v_remaining/60*2))::bigint;
      v_buildings:=(SELECT COALESCE(jsonb_agg(CASE WHEN b->>'id'=v_tid THEN jsonb_set(b,'{level}',to_jsonb(COALESCE((b->>'level')::int,1)+1),true) ELSE b END),'[]'::jsonb) FROM jsonb_array_elements(v_buildings) AS x(b));
      v_upgrades:=(SELECT COALESCE(jsonb_agg(u),'[]'::jsonb) FROM jsonb_array_elements(v_upgrades) AS x(u) WHERE u->>'id'<>v_tid);
    ELSE
      FOR v_building IN SELECT x.value FROM jsonb_array_elements(v_upgrades) AS x(value) LOOP
        v_remaining:=GREATEST(0,ceil(EXTRACT(EPOCH FROM ((v_building->>'finishAt')::timestamptz-v_now))));
        v_gold_cost:=v_gold_cost+GREATEST(1,ceil(v_remaining/60*2))::bigint;
        v_tid:=v_building->>'id';
        v_buildings:=(SELECT COALESCE(jsonb_agg(CASE WHEN b->>'id'=v_tid THEN jsonb_set(b,'{level}',to_jsonb(COALESCE((b->>'level')::int,1)+1),true) ELSE b END),'[]'::jsonb) FROM jsonb_array_elements(v_buildings) AS x(b));
      END LOOP;
      IF jsonb_array_length(v_upgrades)=0 THEN RAISE EXCEPTION 'no_upgrades'; END IF;
      v_upgrades:='[]'::jsonb;
    END IF;
    SELECT gold INTO v_gold_after FROM wallets WHERE player_id=v_player.id FOR UPDATE;
    IF NOT FOUND THEN RAISE EXCEPTION 'wallet_not_found'; END IF;
    IF v_gold_after<v_gold_cost THEN RAISE EXCEPTION 'insufficient_gold'; END IF;
    UPDATE wallets SET gold=gold-v_gold_cost,updated_at=v_now WHERE player_id=v_player.id RETURNING gold INTO v_gold_after;
    INSERT INTO gold_ledger(player_id,delta,balance_after,reason,reference_id)
    VALUES(v_player.id,-v_gold_cost,v_gold_after,p_action,'command:'||p_request_id::text);
  ELSIF p_action='speed_training' THEN
    v_bar:=p_payload->>'barracksId'; v_queue:=COALESCE(v_training->v_bar,'[]'::jsonb);
    IF jsonb_typeof(v_queue)<>'array' OR jsonb_array_length(v_queue)=0 THEN RAISE EXCEPTION 'training_queue_empty'; END IF;
    v_building:=v_queue->(jsonb_array_length(v_queue)-1);
    v_remaining:=GREATEST(0,ceil(EXTRACT(EPOCH FROM ((v_building->>'finishAt')::timestamptz-v_now))));
    v_gold_cost:=GREATEST(1,ceil(v_remaining/60*2))::bigint;
    SELECT gold INTO v_gold_after FROM wallets WHERE player_id=v_player.id FOR UPDATE;
    IF NOT FOUND THEN RAISE EXCEPTION 'wallet_not_found'; END IF;
    IF v_gold_after<v_gold_cost THEN RAISE EXCEPTION 'insufficient_gold'; END IF;
    UPDATE wallets SET gold=gold-v_gold_cost,updated_at=v_now WHERE player_id=v_player.id RETURNING gold INTO v_gold_after;
    INSERT INTO gold_ledger(player_id,delta,balance_after,reason,reference_id)
    VALUES(v_player.id,-v_gold_cost,v_gold_after,'finish_training','command:'||p_request_id::text);
    FOR v_building IN SELECT x.value FROM jsonb_array_elements(v_queue) AS x(value) LOOP
      v_tid:=v_building->>'tid'; v_troop_count:=COALESCE((v_building->>'count')::int,0);
      IF v_tid IS NOT NULL AND v_troop_count>0 THEN
        v_state:=jsonb_set(v_state,ARRAY['troops',v_tid],to_jsonb(COALESCE((v_state#>>ARRAY['troops',v_tid])::int,0)+v_troop_count),true);
      END IF;
    END LOOP;
    v_training:=jsonb_set(v_training,ARRAY[v_bar],'[]'::jsonb,true);
  ELSIF p_action='cancel_training' THEN
    v_bar:=p_payload->>'barracksId'; v_queue:=COALESCE(v_training->v_bar,'[]'::jsonb);
    v_queue_index:=COALESCE((p_payload->>'index')::int,-1);
    IF v_queue_index<0 OR v_queue_index>=jsonb_array_length(v_queue) THEN RAISE EXCEPTION 'training_item_not_found'; END IF;
    v_building:=v_queue->v_queue_index; v_tid:=v_building->>'tid'; v_troop_count:=COALESCE((v_building->>'count')::int,0);
    v_cost:=CASE v_tid
      WHEN 'swordsman' THEN jsonb_build_object('food',60,'iron',20) WHEN 'spearman' THEN jsonb_build_object('food',50,'wood',30)
      WHEN 'archer' THEN jsonb_build_object('food',70,'wood',50) WHEN 'axeman' THEN jsonb_build_object('food',80,'wood',40)
      WHEN 'guard' THEN jsonb_build_object('food',90,'wood',60,'iron',30) WHEN 'cavalry' THEN jsonb_build_object('food',120,'iron',40)
      WHEN 'camel' THEN jsonb_build_object('food',130,'wood',50,'iron',45) WHEN 'knight' THEN jsonb_build_object('food',160,'iron',90,'stone',40)
      WHEN 'royal' THEN jsonb_build_object('food',220,'iron',130,'stone',80) WHEN 'ram' THEN jsonb_build_object('wood',260,'iron',110,'stone',120)
      WHEN 'ballista' THEN jsonb_build_object('wood',220,'iron',130) WHEN 'catapult' THEN jsonb_build_object('wood',280,'stone',220,'iron',100)
      WHEN 'spy' THEN jsonb_build_object('food',90,'wood',50,'iron',15) ELSE '{}'::jsonb END;
    FOREACH v_key IN ARRAY ARRAY['food','wood','stone','iron'] LOOP
      v_refund:=floor(COALESCE((v_cost->>v_key)::numeric,0)*v_troop_count*0.7);
      v_resources:=jsonb_set(v_resources,ARRAY[v_key],to_jsonb(COALESCE((v_resources->>v_key)::numeric,0)+v_refund),true);
    END LOOP;
    v_training:=jsonb_set(v_training,ARRAY[v_bar],v_queue-v_queue_index,true);
    v_state:=jsonb_set(v_state,'{resources}',v_resources,true);
  ELSE
    RAISE EXCEPTION 'unsupported_command';
  END IF;

  v_state := jsonb_set(v_state,'{buildings}',v_buildings,true);
  v_state := jsonb_set(v_state,'{upgrades}',v_upgrades,true);
  v_state := jsonb_set(v_state,'{training}',v_training,true);
  UPDATE players SET state=v_state,last_active_at=v_now WHERE id=v_player.id;
  SELECT gold INTO v_gold FROM wallets WHERE player_id=v_player.id;
  v_result := jsonb_build_object('playerId',v_player.id,'displayName',v_player.display_name,
    'world',v_world.slug,'state',v_state,'gold',COALESCE(v_gold,0),'serverTime',v_now);
  UPDATE game_command_receipts SET result=v_result WHERE player_id=v_player.id AND request_id=p_request_id;
  RETURN v_result;
END;
$$;
