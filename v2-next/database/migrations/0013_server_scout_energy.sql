-- Server-authoritative daily energy and scouting. March energy is deducted in the same transaction as dispatch.
BEGIN;

CREATE TABLE IF NOT EXISTS seasonal_energy (
  membership_id uuid PRIMARY KEY REFERENCES season_memberships(id) ON DELETE CASCADE,
  energy integer NOT NULL DEFAULT 100 CHECK (energy BETWEEN 0 AND 100),
  energy_day date NOT NULL DEFAULT current_date,
  updated_at timestamptz NOT NULL DEFAULT now()
);

ALTER TABLE commander_catalog ADD COLUMN IF NOT EXISTS energy_bonus integer NOT NULL DEFAULT 0 CHECK (energy_bonus BETWEEN 0 AND 2);
ALTER TABLE commander_catalog ADD COLUMN IF NOT EXISTS spy_bonus numeric NOT NULL DEFAULT 0 CHECK (spy_bonus BETWEEN 0 AND 1);
UPDATE commander_catalog SET energy_bonus=1 WHERE code='morgana';
UPDATE commander_catalog SET spy_bonus=0.2 WHERE code='kayan';

CREATE TABLE IF NOT EXISTS scout_reports (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  season_id uuid NOT NULL REFERENCES seasons(id) ON DELETE CASCADE,
  attacker_membership_id uuid NOT NULL REFERENCES season_memberships(id) ON DELETE CASCADE,
  target_key text NOT NULL,
  target_membership_id uuid REFERENCES season_memberships(id) ON DELETE CASCADE,
  target_npc_id uuid REFERENCES npc_settlements(id) ON DELETE CASCADE,
  success boolean NOT NULL,
  spies_sent integer NOT NULL CHECK (spies_sent>0),
  spies_lost integer NOT NULL CHECK (spies_lost>=0),
  intel jsonb,
  created_at timestamptz NOT NULL DEFAULT now(),
  expires_at timestamptz NOT NULL,
  CHECK ((target_membership_id IS NOT NULL)::integer + (target_npc_id IS NOT NULL)::integer = 1)
);
CREATE INDEX IF NOT EXISTS scout_reports_owner_expiry_idx
  ON scout_reports(attacker_membership_id,expires_at DESC);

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
  v_energy integer;
  v_energy_cost integer:=5;
  v_energy_bonus integer:=0;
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
    SELECT cc.speed_bonus,sc.level,cc.energy_bonus INTO v_commander_speed,v_commander_level,v_energy_bonus
      FROM seasonal_commanders sc JOIN commander_catalog cc ON cc.code=sc.commander_code
      WHERE sc.membership_id=p_owner AND sc.commander_code=p_commander AND sc.is_unlocked=true AND cc.enabled;
    IF NOT FOUND THEN RAISE EXCEPTION 'commander_not_unlocked'; END IF;
  END IF;
  v_energy_cost:=GREATEST(2,5-COALESCE(v_energy_bonus,0)*CASE WHEN v_commander_level>=6 THEN 2 ELSE 1 END);
  INSERT INTO seasonal_energy(membership_id,energy,energy_day)
    VALUES(p_owner,100,current_date)
    ON CONFLICT(membership_id) DO UPDATE SET
      energy=CASE WHEN seasonal_energy.energy_day<current_date THEN 100 ELSE seasonal_energy.energy END,
      energy_day=current_date,updated_at=now();
  SELECT energy INTO v_energy FROM seasonal_energy WHERE membership_id=p_owner FOR UPDATE;
  IF v_energy<v_energy_cost THEN RAISE EXCEPTION 'insufficient_energy'; END IF;
  UPDATE seasonal_energy SET energy=energy-v_energy_cost,updated_at=now()
    WHERE membership_id=p_owner RETURNING energy INTO v_energy;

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

CREATE OR REPLACE FUNCTION perform_seasonal_scout(
  p_owner uuid,p_target_membership uuid,p_target_npc uuid,p_spies integer,p_idempotency_key text
) RETURNS jsonb LANGUAGE plpgsql AS $$
DECLARE
  v_season uuid;
  v_target_season uuid;
  v_target_level integer:=1;
  v_wall integer:=0;
  v_enemy_spies bigint:=0;
  v_my_spies bigint:=0;
  v_bonus numeric:=0;
  v_mine numeric:=0;
  v_theirs numeric:=0;
  v_lost integer:=0;
  v_energy integer;
  v_garrison jsonb:='{}'::jsonb;
  v_loot jsonb:='{}'::jsonb;
  v_power numeric:=0;
  v_success boolean:=false;
  v_intel jsonb;
  v_target_key text;
  v_hash text;
  v_old_hash text;
  v_response jsonb;
  v_target_owner uuid;
  v_ttl integer:=600;
BEGIN
  IF p_spies<1 OR p_spies>1000 THEN RAISE EXCEPTION 'invalid_scout_size'; END IF;
  IF ((p_target_membership IS NOT NULL)::integer+(p_target_npc IS NOT NULL)::integer)<>1 THEN
    RAISE EXCEPTION 'invalid_scout_target';
  END IF;
  IF p_idempotency_key !~ '^[A-Za-z0-9:_-]{8,128}$' THEN RAISE EXCEPTION 'invalid_idempotency_key'; END IF;
  PERFORM 1 FROM season_memberships WHERE id=p_owner AND is_npc=false FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'attacker_membership_not_found'; END IF;

  v_target_key:=COALESCE(p_target_membership::text,p_target_npc::text);
  v_hash:=md5(v_target_key||':'||p_spies::text);
  INSERT INTO command_idempotency(actor_membership_id,command_scope,idempotency_key,request_hash)
    VALUES(p_owner,'scout',p_idempotency_key,v_hash)
    ON CONFLICT(actor_membership_id,command_scope,idempotency_key) DO NOTHING;
  SELECT request_hash,response INTO v_old_hash,v_response FROM command_idempotency
    WHERE actor_membership_id=p_owner AND command_scope='scout' AND idempotency_key=p_idempotency_key FOR UPDATE;
  IF v_old_hash IS DISTINCT FROM v_hash THEN RAISE EXCEPTION 'idempotency_key_reused'; END IF;
  IF v_response IS NOT NULL THEN RETURN v_response; END IF;

  SELECT season_id INTO v_season FROM season_memberships WHERE id=p_owner;
  SELECT COALESCE(quantity-wounded,0) INTO v_my_spies FROM seasonal_troops
    WHERE membership_id=p_owner AND troop_code='spy' FOR UPDATE;
  IF COALESCE(v_my_spies,0)<p_spies THEN RAISE EXCEPTION 'insufficient_spies'; END IF;
  SELECT COALESCE(max(cc.spy_bonus*(1+0.12*(sc.level-1))),0) INTO v_bonus
    FROM seasonal_commanders sc JOIN commander_catalog cc ON cc.code=sc.commander_code
    WHERE sc.membership_id=p_owner AND sc.is_unlocked=true AND cc.enabled;
  v_bonus:=LEAST(0.90,GREATEST(0,COALESCE(v_hideout_level,0)*0.03));
  v_mine:=p_spies*(1+v_bonus);

  INSERT INTO seasonal_energy(membership_id,energy,energy_day)
    VALUES(p_owner,100,current_date)
    ON CONFLICT(membership_id) DO UPDATE SET
      energy=CASE WHEN seasonal_energy.energy_day<current_date THEN 100 ELSE seasonal_energy.energy END,
      energy_day=current_date,updated_at=now();
  SELECT energy INTO v_energy FROM seasonal_energy WHERE membership_id=p_owner FOR UPDATE;
  IF v_energy<2 THEN RAISE EXCEPTION 'insufficient_energy'; END IF;
  UPDATE seasonal_energy SET energy=energy-2,updated_at=now()
    WHERE membership_id=p_owner RETURNING energy INTO v_energy;

  IF p_target_membership IS NOT NULL THEN
    IF p_target_membership=p_owner THEN RAISE EXCEPTION 'cannot_scout_self'; END IF;
    SELECT season_id INTO v_target_season FROM season_memberships
      WHERE id=p_target_membership AND is_npc=false;
    IF v_target_season IS NULL THEN RAISE EXCEPTION 'target_not_found'; END IF;
    SELECT COALESCE(max(level) FILTER(WHERE building_code='keep'),1),
      COALESCE(max(level) FILTER(WHERE building_code='wall'),0)
      INTO v_target_level,v_wall FROM seasonal_buildings WHERE membership_id=p_target_membership;
    SELECT COALESCE(jsonb_object_agg(troop_code,quantity-wounded) FILTER(WHERE quantity>wounded),'{}'::jsonb)
      INTO v_garrison FROM seasonal_troops WHERE membership_id=p_target_membership;
    SELECT COALESCE(sum((quantity-wounded)*tc.attack),0) INTO v_power
      FROM seasonal_troops st JOIN troop_catalog tc ON tc.code=st.troop_code
      WHERE st.membership_id=p_target_membership AND quantity>wounded;
    SELECT COALESCE(quantity-wounded,0) INTO v_enemy_spies FROM seasonal_troops
      WHERE membership_id=p_target_membership AND troop_code='spy';
    SELECT jsonb_build_object('food',food,'wood',wood,'stone',stone,'iron',iron)
      INTO v_loot FROM seasonal_resources WHERE membership_id=p_target_membership;
  ELSE
    SELECT season_id,level,garrison,loot,captured_by
      INTO v_target_season,v_target_level,v_garrison,v_loot,v_target_owner
      FROM npc_settlements WHERE id=p_target_npc;
    IF v_target_season IS NULL THEN RAISE EXCEPTION 'target_not_found'; END IF;
    IF v_target_owner IS NOT NULL THEN
      p_target_membership:=v_target_owner;
      p_target_npc:=NULL;
      SELECT COALESCE(max(level) FILTER(WHERE building_code='keep'),1),
        COALESCE(max(level) FILTER(WHERE building_code='wall'),0)
        INTO v_target_level,v_wall FROM seasonal_buildings WHERE membership_id=p_target_membership;
      SELECT COALESCE(jsonb_object_agg(troop_code,quantity-wounded) FILTER(WHERE quantity>wounded),'{}'::jsonb)
        INTO v_garrison FROM seasonal_troops WHERE membership_id=p_target_membership;
      SELECT COALESCE(sum((quantity-wounded)*tc.attack),0) INTO v_power
        FROM seasonal_troops st JOIN troop_catalog tc ON tc.code=st.troop_code
        WHERE st.membership_id=p_target_membership AND quantity>wounded;
      SELECT COALESCE(quantity-wounded,0) INTO v_enemy_spies FROM seasonal_troops
        WHERE membership_id=p_target_membership AND troop_code='spy';
      SELECT jsonb_build_object('food',food,'wood',wood,'stone',stone,'iron',iron)
        INTO v_loot FROM seasonal_resources WHERE membership_id=p_target_membership;
    ELSE
      SELECT COALESCE(sum((e.value::numeric)*tc.attack),0) INTO v_power
        FROM jsonb_each_text(COALESCE(v_garrison,'{}'::jsonb)) e JOIN troop_catalog tc ON tc.code=e.key;
      v_enemy_spies:=GREATEST(0,v_target_level*6);
      v_wall:=GREATEST(0,v_target_level-1);
    END IF;
  END IF;
  IF v_target_season<>v_season THEN RAISE EXCEPTION 'cross_season_scout_forbidden'; END IF;
  v_theirs:=COALESCE(v_enemy_spies,0)*(1+GREATEST(1,v_target_level)*0.03);
  v_success:=v_mine>v_theirs;
  v_lost:=CASE WHEN v_success THEN floor(p_spies*0.10+0.5)::integer ELSE GREATEST(1,floor(p_spies*0.60)::integer) END;
  UPDATE seasonal_troops SET quantity=quantity-v_lost,updated_at=now()
    WHERE membership_id=p_owner AND troop_code='spy';
  IF v_success THEN
    v_ttl:=CASE WHEN v_bonus>=0.90 THEN 1200 ELSE 600 END;
    v_intel:=jsonb_build_object(
      't',floor(extract(epoch FROM now())*1000)::bigint,
      'level',v_target_level,'power',v_power,'wall',v_wall,
      'garrison',COALESCE(v_garrison,'{}'::jsonb),'loot',COALESCE(v_loot,'{}'::jsonb),
      'spies',COALESCE(v_enemy_spies,0),'aura',NULL
    );
  END IF;
  INSERT INTO scout_reports(season_id,attacker_membership_id,target_key,target_membership_id,target_npc_id,
    success,spies_sent,spies_lost,intel,expires_at)
  VALUES(v_season,p_owner,v_target_key,p_target_membership,p_target_npc,v_success,p_spies,v_lost,v_intel,
    now()+make_interval(secs=>v_ttl));
  v_response:=jsonb_build_object('ok',v_success,'lost',v_lost,'mine',v_mine,'theirs',v_theirs,
    'intel',v_intel,'targetKey',v_target_key,'energy',v_energy);
  UPDATE command_idempotency SET response=v_response
    WHERE actor_membership_id=p_owner AND command_scope='scout' AND idempotency_key=p_idempotency_key;
  RETURN v_response;
END $$;

COMMIT;
