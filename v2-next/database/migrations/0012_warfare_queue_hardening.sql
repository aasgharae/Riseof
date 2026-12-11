-- Re-apply warfare, march-return and queue concurrency fixes to already initialized V2 databases.
BEGIN;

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
  IF p_idempotency_key !~ '^[A-Za-z0-9:_-]{8,128}$' THEN RAISE EXCEPTION 'invalid_idempotency_key'; END IF;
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
  PERFORM settle_member_resources(p_membership_id);
  PERFORM settle_due_queues(p_membership_id,100);
  IF (SELECT count(*) FROM seasonal_queues WHERE membership_id=p_membership_id AND queue_type='training' AND status='running')>=20 THEN
    RAISE EXCEPTION 'training_queue_full';
  END IF;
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

CREATE OR REPLACE FUNCTION dispatch_march(
  p_owner uuid,
  p_target_membership uuid,
  p_target_npc uuid,
  p_manifest jsonb,
  p_commander text,
  p_idempotency_key text
) RETURNS jsonb
LANGUAGE plpgsql AS $$
DECLARE
  v_season uuid;
  v_origin_x integer;
  v_origin_y integer;
  v_target_x integer;
  v_target_y integer;
  v_target_season uuid;
  v_distance numeric;
  v_speed numeric;
  v_seconds integer;
  v_commander_speed numeric:=0;
  v_commander_level integer:=1;
  v_total bigint:=0;
  v_hash text;
  v_old_hash text;
  v_old_response jsonb;
  v_march uuid;
  v_now timestamptz:=now();
  v_kind text;
  v_count bigint;
  v_owned bigint;
  v_target_owner uuid;
  v_active_marches integer;
  v_max_marches integer;
BEGIN
  IF p_idempotency_key !~ '^[A-Za-z0-9:_-]{8,128}$' THEN RAISE EXCEPTION 'invalid_idempotency_key'; END IF;
  IF jsonb_typeof(p_manifest)<>'object' OR p_manifest='{}'::jsonb THEN RAISE EXCEPTION 'invalid_troop_manifest'; END IF;
  IF ((p_target_membership IS NOT NULL)::integer + (p_target_npc IS NOT NULL)::integer)<>1 THEN
    RAISE EXCEPTION 'invalid_march_target';
  END IF;

  v_hash:=md5(COALESCE(p_target_membership::text,p_target_npc::text)||':'||p_manifest::text||':'||COALESCE(p_commander,''));
  INSERT INTO command_idempotency(actor_membership_id,command_scope,idempotency_key,request_hash)
    VALUES(p_owner,'march',p_idempotency_key,v_hash)
    ON CONFLICT(actor_membership_id,command_scope,idempotency_key) DO NOTHING;
  SELECT request_hash,response INTO v_old_hash,v_old_response
    FROM command_idempotency WHERE actor_membership_id=p_owner
      AND command_scope='march' AND idempotency_key=p_idempotency_key FOR UPDATE;
  IF v_old_hash IS DISTINCT FROM v_hash THEN RAISE EXCEPTION 'idempotency_key_reused'; END IF;
  IF v_old_response IS NOT NULL THEN RETURN v_old_response; END IF;

  SELECT season_id,x,y INTO v_season,v_origin_x,v_origin_y
    FROM season_memberships WHERE id=p_owner AND is_npc=false FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'attacker_membership_not_found'; END IF;

  IF p_target_membership IS NOT NULL THEN
    IF p_target_membership=p_owner THEN RAISE EXCEPTION 'cannot_attack_self'; END IF;
    SELECT season_id,x,y INTO v_target_season,v_target_x,v_target_y
      FROM season_memberships WHERE id=p_target_membership AND is_npc=false;
  ELSE
      SELECT season_id,x,y,captured_by INTO v_target_season,v_target_x,v_target_y,v_target_owner
      FROM npc_settlements WHERE id=p_target_npc;
      IF v_target_owner IS NOT NULL THEN RAISE EXCEPTION 'settlement_owned_by_player'; END IF;
  END IF;
  IF v_target_season IS NULL THEN RAISE EXCEPTION 'target_not_found'; END IF;
  IF v_target_season<>v_season THEN RAISE EXCEPTION 'cross_season_attack_forbidden'; END IF;
  IF p_target_membership IS NOT NULL AND EXISTS(
    SELECT 1 FROM clan_members a JOIN clan_members d ON d.clan_id=a.clan_id
    WHERE a.membership_id=p_owner AND d.membership_id=p_target_membership
  ) THEN RAISE EXCEPTION 'friendly_fire_forbidden'; END IF;
  SELECT 1+floor(COALESCE((SELECT level FROM seasonal_buildings
    WHERE membership_id=p_owner AND building_code='muster'),1)::numeric/3)::integer
    INTO v_max_marches;
  SELECT count(*)::integer INTO v_active_marches FROM marches
    WHERE owner_membership_id=p_owner AND status IN ('marching','returning');
  IF v_active_marches>=v_max_marches THEN RAISE EXCEPTION 'march_limit_reached'; END IF;
  IF p_commander IS NOT NULL THEN
    SELECT cc.speed_bonus,sc.level INTO v_commander_speed,v_commander_level
      FROM seasonal_commanders sc JOIN commander_catalog cc ON cc.code=sc.commander_code
      WHERE sc.membership_id=p_owner AND sc.commander_code=p_commander AND sc.is_unlocked=true AND cc.enabled;
    IF NOT FOUND THEN RAISE EXCEPTION 'commander_not_unlocked'; END IF;
  END IF;

  FOR v_kind,v_count IN SELECT key,value::bigint FROM jsonb_each_text(p_manifest) LOOP
    IF v_kind !~ '^[a-z0-9_-]{2,40}$' OR v_count<0 OR v_count>1000000 THEN RAISE EXCEPTION 'invalid_troop_manifest'; END IF;
    IF NOT EXISTS(SELECT 1 FROM troop_catalog WHERE code=v_kind AND enabled) THEN RAISE EXCEPTION 'troop_not_available'; END IF;
    IF v_count>0 THEN
      SELECT quantity-wounded INTO v_owned FROM seasonal_troops
        WHERE membership_id=p_owner AND troop_code=v_kind FOR UPDATE;
      IF NOT FOUND OR v_owned<v_count THEN RAISE EXCEPTION 'insufficient_troops'; END IF;
      v_total:=v_total+v_count;
    END IF;
  END LOOP;
  IF v_total<1 OR v_total>50000 THEN RAISE EXCEPTION 'invalid_army_size'; END IF;

  SELECT min(speed) INTO v_speed FROM troop_catalog
    WHERE code IN (SELECT key FROM jsonb_each_text(p_manifest) WHERE value::bigint>0);
  v_speed:=v_speed*(1+COALESCE(v_commander_speed,0)*(1+GREATEST(0,v_commander_level-1)*0.02));
  v_distance:=sqrt(power((v_target_x-v_origin_x)::numeric,2)+power((v_target_y-v_origin_y)::numeric,2));
  v_seconds:=LEAST(86400,GREATEST(45,ceil(v_distance/GREATEST(0.01,0.12*v_speed))::integer));

  FOR v_kind,v_count IN SELECT key,value::bigint FROM jsonb_each_text(p_manifest) LOOP
    IF v_count>0 THEN
      UPDATE seasonal_troops SET quantity=quantity-v_count,updated_at=now()
        WHERE membership_id=p_owner AND troop_code=v_kind;
    END IF;
  END LOOP;

  INSERT INTO marches(season_id,owner_membership_id,target_membership_id,target_npc_id,
    origin_x,origin_y,target_x,target_y,commander_code,troop_manifest,status,
    departs_at,arrives_at,idempotency_key)
  VALUES(v_season,p_owner,p_target_membership,p_target_npc,v_origin_x,v_origin_y,
    v_target_x,v_target_y,p_commander,p_manifest,'marching',v_now,
    v_now+make_interval(secs=>v_seconds),p_idempotency_key)
  RETURNING id INTO v_march;

  v_old_response:=jsonb_build_object('marchId',v_march,'status','marching',
    'departsAt',v_now,'arrivesAt',v_now+make_interval(secs=>v_seconds),
    'durationSeconds',v_seconds,'targetX',v_target_x,'targetY',v_target_y);
  UPDATE command_idempotency SET response=v_old_response
    WHERE actor_membership_id=p_owner AND command_scope='march' AND idempotency_key=p_idempotency_key;
  RETURN v_old_response;
END $$;

CREATE OR REPLACE FUNCTION settle_due_marches(p_limit integer DEFAULT 100)
RETURNS integer LANGUAGE plpgsql AS $$
DECLARE
  m marches%ROWTYPE;
  v_attacker_power numeric;
  v_defender_power numeric;
  v_wall integer;
  v_win boolean;
  v_attacker_rate numeric;
  v_defender_rate numeric;
  v_manifest jsonb;
  v_defender jsonb;
  v_defender_sent jsonb;
  v_survivors jsonb;
  v_attacker_losses jsonb;
  v_attacker_wounded jsonb;
  v_attacker_dead jsonb;
  v_defender_losses jsonb;
  v_defender_wounded jsonb;
  v_defender_dead jsonb;
  v_report jsonb;
  v_report_id uuid;
  v_kind text;
  v_count bigint;
  v_loss bigint;
  v_wound bigint;
  v_dead bigint;
  v_seconds integer;
  v_return_speed numeric;
  v_return_commander_speed numeric:=0;
  v_return_commander_level integer:=1;
  v_carry bigint;
  v_loot jsonb;
  v_food bigint;
  v_wood bigint;
  v_stone bigint;
  v_iron bigint;
  v_taken_food bigint;
  v_taken_wood bigint;
  v_taken_stone bigint;
  v_taken_iron bigint;
  v_target_membership uuid;
  v_target_npc uuid;
  v_attacker_bonus numeric:=0;
  v_defender_bonus numeric:=0;
  v_attacker_loss_multiplier numeric:=1;
  v_defender_loss_multiplier numeric:=1;
  v_wall_ignore numeric:=0;
  v_done integer:=0;
BEGIN
  FOR m IN
    SELECT * FROM marches
    WHERE status IN ('marching','returning') AND arrives_at<=now()
    ORDER BY arrives_at,id
    LIMIT LEAST(GREATEST(p_limit,1),250)
    FOR UPDATE SKIP LOCKED
  LOOP
    IF m.status='returning' THEN
      FOR v_kind,v_count IN SELECT key,value::bigint FROM jsonb_each_text(COALESCE(m.survivor_manifest,'{}'::jsonb)) LOOP
        INSERT INTO seasonal_troops(membership_id,troop_code,quantity)
          VALUES(m.owner_membership_id,v_kind,v_count)
        ON CONFLICT(membership_id,troop_code) DO UPDATE
          SET quantity=seasonal_troops.quantity+EXCLUDED.quantity,updated_at=now();
      END LOOP;
      FOR v_kind,v_count IN SELECT key,value::bigint FROM jsonb_each_text(COALESCE(m.wounded_manifest,'{}'::jsonb)) LOOP
        INSERT INTO seasonal_troops(membership_id,troop_code,quantity,wounded)
          VALUES(m.owner_membership_id,v_kind,v_count,v_count)
        ON CONFLICT(membership_id,troop_code) DO UPDATE
          SET quantity=seasonal_troops.quantity+EXCLUDED.quantity,
              wounded=seasonal_troops.wounded+EXCLUDED.wounded,updated_at=now();
      END LOOP;
      IF m.loot_manifest<>'{}'::jsonb THEN
        v_food:=COALESCE((m.loot_manifest->>'food')::bigint,0);
        v_wood:=COALESCE((m.loot_manifest->>'wood')::bigint,0);
        v_stone:=COALESCE((m.loot_manifest->>'stone')::bigint,0);
        v_iron:=COALESCE((m.loot_manifest->>'iron')::bigint,0);
        UPDATE seasonal_resources SET food=food+v_food,wood=wood+v_wood,
          stone=stone+v_stone,iron=iron+v_iron,updated_at=now()
          WHERE membership_id=m.owner_membership_id;
      END IF;
      UPDATE marches SET status='completed' WHERE id=m.id;
      v_done:=v_done+1;
      CONTINUE;
    END IF;

    v_attacker_bonus:=0;v_defender_bonus:=0;
    v_attacker_loss_multiplier:=1;v_defender_loss_multiplier:=1;v_wall_ignore:=0;
    v_return_speed:=1;v_return_commander_speed:=0;v_return_commander_level:=1;
    v_manifest:=m.troop_manifest;
    v_defender:='{}'::jsonb;
    v_defender_sent:='{}'::jsonb;
    v_target_membership:=m.target_membership_id;
    v_target_npc:=m.target_npc_id;

    SELECT COALESCE(sum((e.value::numeric)*tc.attack),0) INTO v_attacker_power
      FROM jsonb_each_text(v_manifest) e JOIN troop_catalog tc ON tc.code=e.key;
    IF m.commander_code IS NOT NULL THEN
      SELECT cc.attack_bonus*(1+GREATEST(0,sc.level-1)*0.02),
        cc.loss_multiplier INTO v_attacker_bonus,v_attacker_loss_multiplier
        FROM seasonal_commanders sc JOIN commander_catalog cc ON cc.code=sc.commander_code
        WHERE sc.membership_id=m.owner_membership_id AND sc.commander_code=m.commander_code AND sc.is_unlocked=true;
    END IF;
    v_attacker_power:=v_attacker_power*(1+COALESCE(v_attacker_bonus,0));
    v_wall:=0;

    IF v_target_membership IS NOT NULL THEN
      PERFORM 1 FROM season_memberships WHERE id=v_target_membership FOR UPDATE;
      SELECT COALESCE(jsonb_object_agg(troop_code,quantity-wounded) FILTER(WHERE quantity>wounded),'{}'::jsonb)
        INTO v_defender FROM seasonal_troops WHERE membership_id=v_target_membership;
      SELECT COALESCE(sum((t.quantity-t.wounded)*tc.attack),0) INTO v_defender_power
        FROM seasonal_troops t JOIN troop_catalog tc ON tc.code=t.troop_code
        WHERE t.membership_id=v_target_membership AND t.quantity>t.wounded;
      SELECT cc.defense_bonus*(1+GREATEST(0,sc.level-1)*0.02),cc.loss_multiplier
        INTO v_defender_bonus,v_defender_loss_multiplier
        FROM seasonal_commanders sc JOIN commander_catalog cc ON cc.code=sc.commander_code
        WHERE sc.membership_id=v_target_membership AND sc.is_active=true AND sc.is_unlocked=true;
      SELECT level INTO v_wall FROM seasonal_buildings
        WHERE membership_id=v_target_membership AND building_code='wall';
      v_wall:=COALESCE(v_wall,0);
    ELSE
      SELECT garrison INTO v_defender FROM npc_settlements
        WHERE id=v_target_npc AND season_id=m.season_id FOR UPDATE;
      IF v_defender IS NULL THEN v_defender:='{}'::jsonb; END IF;
      SELECT COALESCE(sum((e.value::numeric)*tc.attack),0) INTO v_defender_power
        FROM jsonb_each_text(v_defender) e JOIN troop_catalog tc ON tc.code=e.key;
      SELECT level INTO v_wall FROM npc_settlements WHERE id=v_target_npc;
      v_wall:=GREATEST(0,COALESCE(v_wall,1)-1);
    END IF;
    v_defender_sent:=v_defender;

    IF v_target_membership IS NOT NULL THEN
      v_defender_power:=COALESCE(v_defender_power,0)*(1+COALESCE(v_defender_bonus,0));
    END IF;
    v_wall_ignore:=0;
    IF m.commander_code IS NOT NULL THEN
      SELECT cc.wall_ignore INTO v_wall_ignore FROM seasonal_commanders sc
        JOIN commander_catalog cc ON cc.code=sc.commander_code
        WHERE sc.membership_id=m.owner_membership_id AND sc.commander_code=m.commander_code;
    END IF;
    v_defender_power:=COALESCE(v_defender_power,0)+v_wall*15*(1-COALESCE(v_wall_ignore,0));
    v_win:=v_attacker_power>v_defender_power*1.02;
    IF v_win THEN
      v_attacker_rate:=LEAST(0.60,0.03+0.5*power(LEAST(1,v_defender_power/GREATEST(1,v_attacker_power)),1.5));
      v_defender_rate:=1;
    ELSE
      v_attacker_rate:=LEAST(0.90,0.45+0.5*(1-LEAST(1,v_attacker_power/GREATEST(1,v_defender_power))));
      v_defender_rate:=LEAST(0.60,0.6*v_attacker_power/GREATEST(1,v_defender_power));
    END IF;
    v_attacker_rate:=GREATEST(0,LEAST(0.90,v_attacker_rate*COALESCE(v_attacker_loss_multiplier,1)));
    v_defender_rate:=GREATEST(0,LEAST(0.90,v_defender_rate*COALESCE(v_defender_loss_multiplier,1)));

    v_survivors:='{}'::jsonb;v_attacker_losses:='{}'::jsonb;v_attacker_wounded:='{}'::jsonb;v_attacker_dead:='{}'::jsonb;
    v_defender_losses:='{}'::jsonb;v_defender_wounded:='{}'::jsonb;v_defender_dead:='{}'::jsonb;
    FOR v_kind,v_count IN SELECT key,value::bigint FROM jsonb_each_text(v_manifest) LOOP
      IF v_kind='spy' THEN
        v_survivors:=v_survivors||jsonb_build_object(v_kind,v_count);
      ELSE
        v_loss:=LEAST(v_count,GREATEST(0,round(v_count*v_attacker_rate)::bigint));
        v_wound:=floor(v_loss*0.30)::bigint;
        v_dead:=v_loss-v_wound;
        IF v_count-v_loss>0 THEN v_survivors:=v_survivors||jsonb_build_object(v_kind,v_count-v_loss); END IF;
        IF v_wound>0 THEN v_attacker_wounded:=v_attacker_wounded||jsonb_build_object(v_kind,v_wound); END IF;
        IF v_dead>0 THEN v_attacker_dead:=v_attacker_dead||jsonb_build_object(v_kind,v_dead); END IF;
        IF v_loss>0 THEN v_attacker_losses:=v_attacker_losses||jsonb_build_object(v_kind,v_loss); END IF;
      END IF;
    END LOOP;

    FOR v_kind,v_count IN SELECT key,value::bigint FROM jsonb_each_text(v_defender) LOOP
      v_loss:=LEAST(v_count,GREATEST(0,round(v_count*v_defender_rate)::bigint));
      v_wound:=CASE WHEN v_target_membership IS NOT NULL THEN floor(v_loss*0.30)::bigint ELSE 0 END;
      v_dead:=v_loss-v_wound;
      IF v_loss>0 THEN v_defender_losses:=v_defender_losses||jsonb_build_object(v_kind,v_loss); END IF;
      IF v_wound>0 THEN v_defender_wounded:=v_defender_wounded||jsonb_build_object(v_kind,v_wound); END IF;
      IF v_dead>0 THEN v_defender_dead:=v_defender_dead||jsonb_build_object(v_kind,v_dead); END IF;
      IF v_target_membership IS NOT NULL AND v_loss>0 THEN
        UPDATE seasonal_troops SET quantity=GREATEST(0,quantity-v_dead),
          wounded=LEAST(GREATEST(0,quantity-v_dead),wounded+v_wound),updated_at=now()
          WHERE membership_id=v_target_membership AND troop_code=v_kind;
      END IF;
      IF v_target_npc IS NOT NULL AND v_win THEN
        v_defender:=v_defender||jsonb_build_object(v_kind,0);
      ELSIF v_target_npc IS NOT NULL AND v_loss>0 THEN
        v_defender:=jsonb_set(v_defender,ARRAY[v_kind],to_jsonb(v_count-v_loss),true);
      END IF;
    END LOOP;

    IF v_target_npc IS NOT NULL THEN
      UPDATE npc_settlements SET garrison=v_defender,
        captured_by=CASE WHEN v_win THEN m.owner_membership_id ELSE captured_by END
        WHERE id=v_target_npc;
    END IF;

    v_loot:='{}'::jsonb;
    IF v_win AND v_target_membership IS NOT NULL THEN
      SELECT food,wood,stone,iron INTO v_food,v_wood,v_stone,v_iron
        FROM seasonal_resources WHERE membership_id=v_target_membership FOR UPDATE;
      SELECT COALESCE(sum((e.value::bigint)*tc.carry_capacity),0) INTO v_carry
        FROM jsonb_each_text(v_survivors) e JOIN troop_catalog tc ON tc.code=e.key;
      v_taken_food:=LEAST(COALESCE(v_food,0)/10,v_carry/4);
      v_taken_wood:=LEAST(COALESCE(v_wood,0)/10,v_carry/4);
      v_taken_stone:=LEAST(COALESCE(v_stone,0)/10,v_carry/4);
      v_taken_iron:=LEAST(COALESCE(v_iron,0)/10,v_carry/4);
      UPDATE seasonal_resources SET food=food-v_taken_food,wood=wood-v_taken_wood,
        stone=stone-v_taken_stone,iron=iron-v_taken_iron,updated_at=now()
        WHERE membership_id=v_target_membership;
      v_loot:=jsonb_build_object('food',v_taken_food,'wood',v_taken_wood,'stone',v_taken_stone,'iron',v_taken_iron);
    ELSIF v_win AND v_target_npc IS NOT NULL THEN
      SELECT COALESCE((loot->>'food')::bigint,0),COALESCE((loot->>'wood')::bigint,0),
        COALESCE((loot->>'stone')::bigint,0),COALESCE((loot->>'iron')::bigint,0)
        INTO v_food,v_wood,v_stone,v_iron
        FROM npc_settlements WHERE id=v_target_npc FOR UPDATE;
      SELECT COALESCE(sum((e.value::bigint)*tc.carry_capacity),0) INTO v_carry
        FROM jsonb_each_text(v_survivors) e JOIN troop_catalog tc ON tc.code=e.key;
      v_taken_food:=LEAST(COALESCE(v_food,0),v_carry/4);
      v_taken_wood:=LEAST(COALESCE(v_wood,0),v_carry/4);
      v_taken_stone:=LEAST(COALESCE(v_stone,0),v_carry/4);
      v_taken_iron:=LEAST(COALESCE(v_iron,0),v_carry/4);
      UPDATE npc_settlements SET loot=jsonb_build_object(
        'food',GREATEST(0,v_food-v_taken_food),'wood',GREATEST(0,v_wood-v_taken_wood),
        'stone',GREATEST(0,v_stone-v_taken_stone),'iron',GREATEST(0,v_iron-v_taken_iron))
        WHERE id=v_target_npc;
      v_loot:=jsonb_build_object('food',v_taken_food,'wood',v_taken_wood,'stone',v_taken_stone,'iron',v_taken_iron);
    END IF;

    v_report:=jsonb_build_object(
      'attackerMembershipId',m.owner_membership_id,'defenderMembershipId',v_target_membership,
      'npcSettlementId',v_target_npc,'attackerWon',v_win,
      'attackerPower',v_attacker_power,'defenderPower',v_defender_power,
      'attackerSent',v_manifest,'attackerLosses',v_attacker_losses,
      'attackerWounded',v_attacker_wounded,'attackerDead',v_attacker_dead,
      'attackerSurvivors',v_survivors,'defenderSent',v_defender_sent,
      'defenderLosses',v_defender_losses,'defenderWounded',v_defender_wounded,
      'defenderDead',v_defender_dead,'loot',v_loot,'resolvedAt',now()
    );
    INSERT INTO battle_reports(season_id,attacker_membership_id,defender_membership_id,npc_settlement_id,
      march_id,outcome,report)
    VALUES(m.season_id,m.owner_membership_id,v_target_membership,v_target_npc,m.id,
      CASE WHEN v_win THEN 'attacker_win' ELSE 'defender_win' END,v_report)
    RETURNING id INTO v_report_id;

    SELECT min(speed) INTO v_return_speed FROM troop_catalog
      WHERE code IN (SELECT key FROM jsonb_each_text(m.troop_manifest) WHERE value::bigint>0);
    v_return_speed:=COALESCE(v_return_speed,1);
    IF m.commander_code IS NOT NULL THEN
      SELECT cc.speed_bonus,sc.level INTO v_return_commander_speed,v_return_commander_level
        FROM seasonal_commanders sc JOIN commander_catalog cc ON cc.code=sc.commander_code
        WHERE sc.membership_id=m.owner_membership_id AND sc.commander_code=m.commander_code AND sc.is_unlocked=true;
    END IF;
    v_seconds:=GREATEST(45,ceil(sqrt(power((m.target_x-m.origin_x)::numeric,2)+power((m.target_y-m.origin_y)::numeric,2))
      /GREATEST(0.01,0.12*v_return_speed*(1+COALESCE(v_return_commander_speed,0)*(1+GREATEST(0,v_return_commander_level-1)*0.02))))::integer);
    UPDATE marches SET status='returning',survivor_manifest=v_survivors,wounded_manifest=v_attacker_wounded,loot_manifest=v_loot,
      resolved_at=now(),battle_report_id=v_report_id,arrives_at=now()+make_interval(secs=>LEAST(86400,v_seconds))
      WHERE id=m.id;
    v_done:=v_done+1;
  END LOOP;
  RETURN v_done;
END $$;

CREATE OR REPLACE FUNCTION cancel_training_queue(
  p_membership_id uuid,p_queue_index integer,p_idempotency_key text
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

CREATE OR REPLACE FUNCTION recall_player_march(p_membership uuid,p_march uuid)
RETURNS jsonb LANGUAGE plpgsql AS $$
DECLARE
  m marches%ROWTYPE;
  v_seconds integer;
  v_speed numeric;
  v_commander_speed numeric:=0;
  v_commander_level integer:=1;
BEGIN
  SELECT * INTO m FROM marches WHERE id=p_march AND owner_membership_id=p_membership FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'march_not_found'; END IF;
  IF m.status<>'marching' THEN RAISE EXCEPTION 'march_not_recallable'; END IF;
  SELECT min(speed) INTO v_speed FROM troop_catalog
    WHERE code IN (SELECT key FROM jsonb_each_text(m.troop_manifest) WHERE value::bigint>0);
  v_speed:=COALESCE(v_speed,1);
  IF m.commander_code IS NOT NULL THEN
    SELECT cc.speed_bonus,sc.level INTO v_commander_speed,v_commander_level
      FROM seasonal_commanders sc JOIN commander_catalog cc ON cc.code=sc.commander_code
      WHERE sc.membership_id=p_membership AND sc.commander_code=m.commander_code AND sc.is_unlocked=true;
  END IF;
  v_seconds:=GREATEST(45,LEAST(86400,ceil(sqrt(power((m.target_x-m.origin_x)::numeric,2)+power((m.target_y-m.origin_y)::numeric,2))
    /GREATEST(0.01,0.12*v_speed*(1+COALESCE(v_commander_speed,0)*(1+GREATEST(0,v_commander_level-1)*0.02))))::integer));
  UPDATE marches SET status='returning',survivor_manifest=troop_manifest,
    wounded_manifest='{}'::jsonb,loot_manifest='{}'::jsonb,arrives_at=now()+make_interval(secs=>v_seconds)
    WHERE id=m.id;
  RETURN jsonb_build_object('ok',true,'marchId',m.id,'status','returning','arrivesAt',now()+make_interval(secs=>v_seconds));
END $$;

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
  v_queue_id uuid;
  v_status text;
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
    ORDER BY completes_at,id LIMIT 1 OFFSET p_queue_index;
  IF NOT FOUND THEN RAISE EXCEPTION 'healing_queue_not_found'; END IF;
  v_queue_id:=v_queue.id;

  IF v_queue.completes_at<=now() THEN
    PERFORM settle_due_queues(p_membership,100);
    SELECT status INTO v_status FROM seasonal_queues WHERE id=v_queue_id;
    IF v_status='completed' OR v_status='failed' THEN
      v_response:=jsonb_build_object('queueId',v_queue_id,'cancelled',false,
        'completed',v_status='completed','failed',v_status='failed');
      UPDATE command_idempotency SET response=v_response
        WHERE actor_membership_id=p_membership AND command_scope='cancel_healing' AND idempotency_key=p_idempotency_key;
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
        WHERE actor_membership_id=p_membership AND command_scope='cancel_healing' AND idempotency_key=p_idempotency_key;
      RETURN v_response;
    END IF;
    RAISE EXCEPTION 'healing_queue_not_found';
  END IF;

  UPDATE seasonal_queues SET status='cancelled',settled_at=now(),failure_code='cancelled_by_player'
    WHERE id=v_queue_id;
  v_response:=jsonb_build_object('queueId',v_queue.id,'cancelled',true);
  UPDATE command_idempotency SET response=v_response
    WHERE actor_membership_id=p_membership AND command_scope='cancel_healing' AND idempotency_key=p_idempotency_key;
  RETURN v_response;
END $$;

COMMIT;
