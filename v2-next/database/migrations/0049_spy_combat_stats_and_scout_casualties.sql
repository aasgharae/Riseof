-- Spies have dedicated combat stats for reconnaissance missions only.
-- Regular army battles continue to exclude spies from power, counters and casualties.
BEGIN;

UPDATE troop_catalog
SET attack=55, defense=40
WHERE code='spy';

ALTER TABLE scout_reports
  ADD COLUMN IF NOT EXISTS enemy_spies_lost integer NOT NULL DEFAULT 0;

CREATE OR REPLACE FUNCTION public.perform_seasonal_scout(
  p_owner uuid,
  p_target_membership uuid,
  p_target_npc uuid,
  p_spies integer,
  p_idempotency_key text
)
RETURNS jsonb
LANGUAGE plpgsql
AS $function$
DECLARE
  v_season uuid;
  v_target_season uuid;
  v_target_level integer:=1;
  v_wall integer:=0;
  v_enemy_spies bigint:=0;
  v_enemy_spies_lost bigint:=0;
  v_my_spies bigint:=0;
  v_bonus numeric:=0;
  v_mine numeric:=0;
  v_theirs numeric:=0;
  v_lost integer:=0;
  v_attacker_rate numeric:=0;
  v_defender_rate numeric:=0;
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
  IF p_spies<1 OR p_spies>70000 THEN RAISE EXCEPTION 'invalid_scout_size'; END IF;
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
  v_bonus:=LEAST(0.90,GREATEST(0,COALESCE(v_bonus,0)));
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
    SELECT COALESCE(jsonb_object_agg(troop_code,quantity-wounded) FILTER(WHERE quantity>wounded AND troop_code<>'spy'),'{}'::jsonb)
      INTO v_garrison FROM seasonal_troops WHERE membership_id=p_target_membership;
    SELECT COALESCE(sum((quantity-wounded)*tc.attack),0) INTO v_power
      FROM seasonal_troops st JOIN troop_catalog tc ON tc.code=st.troop_code
      WHERE st.membership_id=p_target_membership AND quantity>wounded AND st.troop_code<>'spy';
    SELECT COALESCE(quantity-wounded,0) INTO v_enemy_spies FROM seasonal_troops
      WHERE membership_id=p_target_membership AND troop_code='spy' FOR UPDATE;
    SELECT jsonb_build_object('food',food,'wood',wood,'stone',stone,'iron',iron)
      INTO v_loot FROM seasonal_resources WHERE membership_id=p_target_membership;
  ELSE
    SELECT season_id,level,garrison,loot,captured_by
      INTO v_target_season,v_target_level,v_garrison,v_loot,v_target_owner
      FROM npc_settlements WHERE id=p_target_npc FOR UPDATE;
    IF v_target_season IS NULL THEN RAISE EXCEPTION 'target_not_found'; END IF;
    IF v_target_owner IS NOT NULL THEN
      p_target_membership:=v_target_owner;
      p_target_npc:=NULL;
      SELECT COALESCE(max(level) FILTER(WHERE building_code='keep'),1),
        COALESCE(max(level) FILTER(WHERE building_code='wall'),0)
        INTO v_target_level,v_wall FROM seasonal_buildings WHERE membership_id=p_target_membership;
      SELECT COALESCE(jsonb_object_agg(troop_code,quantity-wounded) FILTER(WHERE quantity>wounded AND troop_code<>'spy'),'{}'::jsonb)
        INTO v_garrison FROM seasonal_troops WHERE membership_id=p_target_membership;
      SELECT COALESCE(sum((quantity-wounded)*tc.attack),0) INTO v_power
        FROM seasonal_troops st JOIN troop_catalog tc ON tc.code=st.troop_code
        WHERE st.membership_id=p_target_membership AND quantity>wounded AND st.troop_code<>'spy';
      SELECT COALESCE(quantity-wounded,0) INTO v_enemy_spies FROM seasonal_troops
        WHERE membership_id=p_target_membership AND troop_code='spy' FOR UPDATE;
      SELECT jsonb_build_object('food',food,'wood',wood,'stone',stone,'iron',iron)
        INTO v_loot FROM seasonal_resources WHERE membership_id=p_target_membership;
    ELSE
      SELECT COALESCE(sum((e.value::numeric)*tc.attack),0) INTO v_power
        FROM jsonb_each_text(COALESCE(v_garrison,'{}'::jsonb)) e JOIN troop_catalog tc ON tc.code=e.key
        WHERE e.key<>'spy';
      v_enemy_spies:=COALESCE((v_garrison->>'spy')::bigint,GREATEST(0,v_target_level*6));
      v_wall:=GREATEST(0,v_target_level-1);
    END IF;
  END IF;
  IF v_target_season<>v_season THEN RAISE EXCEPTION 'cross_season_scout_forbidden'; END IF;

  -- Spy-vs-spy combat uses the approved 55 attack / 40 defense stats.
  -- The scout succeeds when the attacking spy force beats the defenders' defense.
  v_mine:=v_mine*55;
  v_theirs:=COALESCE(v_enemy_spies,0)*40;
  v_success:=v_mine>v_theirs*1.02;
  IF v_success THEN
    v_attacker_rate:=LEAST(0.60,0.03+0.5*power(LEAST(1,v_theirs/GREATEST(1,v_mine)),1.5));
    v_defender_rate:=1;
  ELSE
    v_attacker_rate:=LEAST(0.90,0.45+0.5*(1-LEAST(1,v_mine/GREATEST(1,v_theirs))));
    v_defender_rate:=LEAST(0.60,0.6*v_mine/GREATEST(1,v_theirs));
  END IF;
  v_lost:=LEAST(p_spies,GREATEST(0,round(p_spies*v_attacker_rate)::integer));
  v_enemy_spies_lost:=LEAST(COALESCE(v_enemy_spies,0),GREATEST(0,round(COALESCE(v_enemy_spies,0)*v_defender_rate)::bigint));

  UPDATE seasonal_troops SET quantity=GREATEST(wounded,quantity-v_lost),updated_at=now()
    WHERE membership_id=p_owner AND troop_code='spy';
  IF p_target_membership IS NOT NULL AND v_enemy_spies_lost>0 THEN
    UPDATE seasonal_troops SET quantity=GREATEST(wounded,quantity-v_enemy_spies_lost),updated_at=now()
      WHERE membership_id=p_target_membership AND troop_code='spy';
  ELSIF p_target_npc IS NOT NULL AND v_enemy_spies_lost>0
        AND COALESCE(v_garrison,'{}'::jsonb) ? 'spy' THEN
    UPDATE npc_settlements
      SET garrison=jsonb_set(garrison,'{spy}',to_jsonb(GREATEST(0,v_enemy_spies-v_enemy_spies_lost)),true)
      WHERE id=p_target_npc;
  END IF;

  IF v_success THEN
    v_ttl:=CASE WHEN v_bonus>=0.90 THEN 1200 ELSE 600 END;
    v_intel:=jsonb_build_object(
      't',floor(extract(epoch FROM now())*1000)::bigint,
      'level',v_target_level,'power',v_power,'wall',v_wall,
      'garrison',COALESCE(v_garrison,'{}'::jsonb),'loot',COALESCE(v_loot,'{}'::jsonb),
      'spies',GREATEST(0,COALESCE(v_enemy_spies,0)-v_enemy_spies_lost),'aura',NULL
    );
  END IF;
  INSERT INTO scout_reports(season_id,attacker_membership_id,target_key,target_membership_id,target_npc_id,
    success,spies_sent,spies_lost,enemy_spies_lost,intel,expires_at)
  VALUES(v_season,p_owner,v_target_key,p_target_membership,p_target_npc,
    v_success,p_spies,v_lost,v_enemy_spies_lost,v_intel,now()+make_interval(secs=>v_ttl));
  v_response:=jsonb_build_object(
    'ok',v_success,'lost',v_lost,'mine',v_mine,'theirs',v_theirs,
    'enemySpies',COALESCE(v_enemy_spies,0),'enemySpiesLost',v_enemy_spies_lost,
    'enemySpiesRemaining',GREATEST(0,COALESCE(v_enemy_spies,0)-v_enemy_spies_lost),
    'intel',v_intel,'targetKey',v_target_key,'energy',v_energy
  );
  UPDATE command_idempotency SET response=v_response
    WHERE actor_membership_id=p_owner AND command_scope='scout' AND idempotency_key=p_idempotency_key;
  RETURN v_response;
END
$function$;

COMMIT;
