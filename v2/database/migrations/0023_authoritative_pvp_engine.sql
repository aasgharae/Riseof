-- Server-authoritative PvP, espionage and NPC settlement capture.
ALTER TABLE npc_settlements
 ADD COLUMN IF NOT EXISTS owner_membership_id uuid REFERENCES season_memberships(id) ON DELETE SET NULL,
 ADD COLUMN IF NOT EXISTS capture_lock_until timestamptz,
 ADD COLUMN IF NOT EXISTS capture_base_level integer NOT NULL DEFAULT 1 CHECK(capture_base_level BETWEEN 1 AND 30),
 ADD COLUMN IF NOT EXISTS capture_count integer NOT NULL DEFAULT 0 CHECK(capture_count>=0);

UPDATE npc_settlements SET capture_base_level=level WHERE capture_base_level=1 AND level<>1;

CREATE OR REPLACE FUNCTION initialize_npc_capture_base_level() RETURNS trigger LANGUAGE plpgsql AS $trigger$
BEGIN
 IF NEW.capture_base_level=1 AND NEW.level>1 THEN NEW.capture_base_level:=NEW.level; END IF;
 RETURN NEW;
END $trigger$;
DROP TRIGGER IF EXISTS npc_capture_base_level_before_insert ON npc_settlements;
CREATE TRIGGER npc_capture_base_level_before_insert BEFORE INSERT ON npc_settlements
 FOR EACH ROW EXECUTE FUNCTION initialize_npc_capture_base_level();

CREATE INDEX IF NOT EXISTS npc_settlements_capture_owner
 ON npc_settlements(owner_membership_id,capture_lock_until)
 WHERE owner_membership_id IS NOT NULL;

CREATE TABLE IF NOT EXISTS battle_action_requests (
 id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
 attacker_membership_id uuid NOT NULL REFERENCES season_memberships(id) ON DELETE CASCADE,
 reference_key text NOT NULL CHECK(length(reference_key) BETWEEN 8 AND 128),
 action_type text NOT NULL CHECK(action_type IN('attack','spy')),
 result jsonb NOT NULL,
 created_at timestamptz NOT NULL DEFAULT now(),
 UNIQUE(attacker_membership_id,reference_key)
);
CREATE INDEX IF NOT EXISTS battle_action_requests_recent
 ON battle_action_requests(attacker_membership_id,created_at DESC);

CREATE OR REPLACE FUNCTION battle_counter_multiplier(p_a jsonb,p_b jsonb)
RETURNS numeric LANGUAGE sql STABLE AS $$
 WITH classes AS (
  SELECT td.troop_class,
   sum((e.value::text)::numeric*td.power) FILTER(WHERE e.key<>'spy') AS a_power,
   sum((f.value::text)::numeric*td.power) FILTER(WHERE f.key<>'spy') AS b_power
  FROM troop_definitions td
  LEFT JOIN LATERAL jsonb_each_text(COALESCE(p_a,'{}'::jsonb)) e ON e.key=td.code
  LEFT JOIN LATERAL jsonb_each_text(COALESCE(p_b,'{}'::jsonb)) f ON f.key=td.code
  WHERE td.troop_class<>'spy'
  GROUP BY td.troop_class
 ), shares AS (
  SELECT troop_class,
   COALESCE(a_power,0)/NULLIF(sum(COALESCE(a_power,0)) OVER(),0) AS a_share,
   COALESCE(b_power,0)/NULLIF(sum(COALESCE(b_power,0)) OVER(),0) AS b_share
  FROM classes
 ), matrix AS (
  SELECT a.troop_class AS ac,b.troop_class AS bc,a.a_share,b.b_share,
   CASE a.troop_class
    WHEN 'inf' THEN CASE b.troop_class WHEN 'spear' THEN 1.5 WHEN 'archer' THEN .75 WHEN 'siege' THEN 1.3 ELSE 1 END
    WHEN 'spear' THEN CASE b.troop_class WHEN 'inf' THEN .7 WHEN 'cav' THEN 1.6 WHEN 'siege' THEN 1.2 ELSE 1 END
    WHEN 'archer' THEN CASE b.troop_class WHEN 'inf' THEN 1.5 WHEN 'cav' THEN .65 ELSE 1 END
    WHEN 'cav' THEN CASE b.troop_class WHEN 'spear' THEN .6 WHEN 'archer' THEN 1.6 WHEN 'siege' THEN 1.4 ELSE 1 END
    WHEN 'siege' THEN CASE b.troop_class WHEN 'inf' THEN 1.2 WHEN 'cav' THEN .7 ELSE 1 END
    ELSE 1 END AS factor
  FROM shares a CROSS JOIN shares b
 )
 SELECT CASE WHEN COALESCE(sum(a_share*b_share*factor),0)>0
  THEN 1+(sum(a_share*b_share*factor)-1)*.6 ELSE 1 END
 FROM matrix
$$;

CREATE OR REPLACE FUNCTION resolve_battle_action(
 p_attacker uuid,p_target_x integer,p_target_y integer,p_troops jsonb,
 p_action text,p_reference text,p_commander_code text DEFAULT NULL
) RETURNS jsonb LANGUAGE plpgsql AS $$
DECLARE
 v_world uuid;v_season uuid;v_attacker_account uuid;v_target uuid;
 v_target_type text;v_target_name text;v_target_level integer:=0;v_wall integer:=0;
 v_target_x integer;v_target_y integer;v_attacker_army jsonb:='{}'::jsonb;
 v_defender_army jsonb:='{}'::jsonb;v_attacker_power numeric:=0;v_defender_power numeric:=0;
 v_attack numeric:=0;v_defence numeric:=0;v_win boolean:=false;
 v_atk_loss numeric:=0;v_def_loss numeric:=0;v_spy_count bigint:=0;v_def_spies bigint:=0;
 v_spy_success boolean:=false;v_attacker_losses jsonb:='{}'::jsonb;v_defender_losses jsonb:='{}'::jsonb;v_npc_survivors jsonb:='{}'::jsonb;
 v_code text;v_requested bigint;v_available bigint;v_loss bigint;v_survivors bigint:=0;
 v_loot jsonb:='{}'::jsonb;v_loot_food bigint:=0;v_loot_wood bigint:=0;v_loot_stone bigint:=0;v_loot_iron bigint:=0;
 v_battle uuid;v_result jsonb;v_shield_broken boolean:=false;v_target_protected boolean:=false;
 v_lock_until timestamptz;v_npc_state jsonb;v_npc_id uuid;v_capture boolean:=false;
 v_old_level integer;v_new_level integer;v_base_power bigint;v_new_power bigint;v_capture_base_level integer;v_npc_new_garrison jsonb:='{}'::jsonb;
 v_resource record;v_kills bigint:=0;v_owner uuid;v_target_account uuid;
 v_target_shield timestamptz;v_carry bigint;v_wanted bigint;v_taken bigint;
 v_commander_fx jsonb:='{}'::jsonb;v_commander_level integer;v_commander_scale numeric:=1;v_weak_share numeric:=0;v_siege_share numeric:=0;
 v_now timestamptz:=now();
BEGIN
 IF p_action NOT IN('attack','spy') THEN RAISE EXCEPTION 'invalid_battle_action'; END IF;
 IF p_reference IS NULL OR length(p_reference) NOT BETWEEN 8 AND 128 THEN RAISE EXCEPTION 'invalid_battle_reference'; END IF;
 IF p_target_x NOT BETWEEN 0 AND 799 OR p_target_y NOT BETWEEN 0 AND 559 THEN RAISE EXCEPTION 'invalid_target_coordinates'; END IF;
 IF jsonb_typeof(p_troops)<>'object' OR p_troops='{}'::jsonb THEN RAISE EXCEPTION 'army_required'; END IF;

 -- Serialize actions by attacker; this also makes retries with the same key deterministic.
 SELECT world_id,season_id,account_id INTO v_world,v_season,v_attacker_account
 FROM season_memberships WHERE id=p_attacker FOR UPDATE;
 IF NOT FOUND OR NOT EXISTS(SELECT 1 FROM seasons WHERE id=v_season AND world_id=v_world AND status='active' AND starts_at<=v_now AND ends_at>v_now)
 THEN RAISE EXCEPTION 'active_membership_required'; END IF;

 SELECT result INTO v_result FROM battle_action_requests
 WHERE attacker_membership_id=p_attacker AND reference_key=p_reference;
 IF FOUND THEN RETURN v_result; END IF;
 IF p_commander_code IS NOT NULL THEN
  SELECT sc.level,cd.definition INTO v_commander_level,v_commander_fx
  FROM seasonal_commanders sc JOIN commander_definitions cd ON cd.code=sc.commander_code AND cd.enabled
  WHERE sc.membership_id=p_attacker AND sc.commander_code=p_commander_code;
  IF NOT FOUND THEN RAISE EXCEPTION 'commander_not_unlocked'; END IF;
  v_commander_scale:=1+.12*(v_commander_level-1);
 END IF;

 -- Validate the complete requested army before consuming the march.
 FOR v_code,v_requested IN SELECT key,value::text::bigint FROM jsonb_each(p_troops) LOOP
  IF v_requested<=0 OR v_requested>10000000 OR NOT EXISTS(
   SELECT 1 FROM troop_definitions WHERE code=v_code AND enabled
    AND ((p_action='spy' AND troop_class='spy') OR (p_action='attack' AND troop_class<>'spy'))
  ) THEN RAISE EXCEPTION 'invalid_army'; END IF;
  SELECT GREATEST(0,quantity-wounded) INTO v_available FROM seasonal_troops
   WHERE membership_id=p_attacker AND troop_code=v_code FOR UPDATE;
  IF COALESCE(v_available,0)<v_requested THEN RAISE EXCEPTION 'insufficient_troops'; END IF;
  v_attacker_army:=v_attacker_army||jsonb_build_object(v_code,v_requested);
  IF p_action='spy' THEN v_spy_count:=v_spy_count+v_requested; END IF;
 END LOOP;
 IF p_action='attack' AND EXISTS(SELECT 1 FROM jsonb_object_keys(p_troops) AS keys(code) JOIN troop_definitions d ON d.code=keys.code AND d.troop_class='spy')
 THEN RAISE EXCEPTION 'spies_not_allowed_in_attack'; END IF;

 -- Resolve the target first so own settlements and friendly targets are not hostile actions.
 SELECT id,level,wall,name,state,owner_membership_id,capture_lock_until,base_power,x,y
 INTO v_npc_id,v_target_level,v_wall,v_target_name,v_npc_state,v_owner,v_lock_until,v_base_power,v_target_x,v_target_y
 FROM npc_settlements
 WHERE world_id=v_world AND season_id=v_season AND x=p_target_x AND y=p_target_y
 FOR UPDATE;
 IF FOUND THEN
  v_target_type:='npc';
  SELECT capture_base_level INTO v_capture_base_level FROM npc_settlements WHERE id=v_npc_id;
  IF v_owner=p_attacker THEN
   v_result:=jsonb_build_object('status','already_owned','ownerMembershipId',v_owner);
   INSERT INTO battle_action_requests(attacker_membership_id,reference_key,action_type,result)
   VALUES(p_attacker,p_reference,p_action,v_result);
   RETURN v_result;
  END IF;
  v_shield_broken:=break_seasonal_shield(p_attacker);
  IF v_lock_until IS NOT NULL AND v_lock_until>v_now AND v_owner IS NOT NULL AND v_owner<>p_attacker THEN
   v_result:=jsonb_build_object('status','capture_locked','captureLockUntil',v_lock_until,'attackerShieldBroken',v_shield_broken);
   INSERT INTO battle_action_requests(attacker_membership_id,reference_key,action_type,result)
   VALUES(p_attacker,p_reference,p_action,v_result);
   RETURN v_result;
  END IF;
  IF p_action='attack' THEN
   v_defender_army:=COALESCE(v_npc_state->'garrison','{}'::jsonb);
   v_def_spies:=COALESCE((v_npc_state->>'spies')::bigint,0);
  ELSE
   v_def_spies:=COALESCE((v_npc_state->>'spies')::bigint,0);
  END IF;
 ELSE
  SELECT sm.id,sm.account_id,sm.display_name,c.x,c.y
   INTO v_target,v_target_account,v_target_name,v_target_x,v_target_y
  FROM castles c JOIN season_memberships sm ON sm.id=c.membership_id
  WHERE c.world_id=v_world AND c.season_id=v_season AND c.x=p_target_x AND c.y=p_target_y
    AND sm.id<>p_attacker
  FOR UPDATE OF sm,c;
  IF NOT FOUND THEN RAISE EXCEPTION 'target_not_found'; END IF;
  v_target_type:='player';
  IF EXISTS(SELECT 1 FROM seasonal_clan_members a JOIN seasonal_clan_members b ON b.clan_id=a.clan_id
    WHERE a.membership_id=p_attacker AND b.membership_id=v_target) THEN
   RAISE EXCEPTION 'cannot_attack_alliance_member';
  END IF;
  SELECT COALESCE(level,0) INTO v_wall FROM seasonal_buildings
   WHERE membership_id=v_target AND building_code='wall';
  IF p_action='attack' THEN
   SELECT COALESCE(jsonb_object_agg(t.troop_code,GREATEST(0,t.quantity-t.wounded)),'{}'::jsonb)
   INTO v_defender_army FROM seasonal_troops t JOIN troop_definitions d ON d.code=t.troop_code
   WHERE t.membership_id=v_target AND d.troop_class<>'spy';
  END IF;
  SELECT COALESCE(sum(GREATEST(0,t.quantity-t.wounded)),0) INTO v_def_spies
   FROM seasonal_troops t JOIN troop_definitions d ON d.code=t.troop_code
   WHERE t.membership_id=v_target AND d.troop_class='spy';
  SELECT expires_at INTO v_target_shield FROM seasonal_shields WHERE membership_id=v_target FOR UPDATE;
  v_target_protected:=FOUND AND v_target_shield>v_now;
  v_shield_broken:=break_seasonal_shield(p_attacker);
  IF v_target_protected THEN
   v_result:=jsonb_build_object('status','target_protected','attackerShieldBroken',v_shield_broken,'targetShieldExpiresAt',v_target_shield);
   INSERT INTO battle_action_requests(attacker_membership_id,reference_key,action_type,result)
   VALUES(p_attacker,p_reference,p_action,v_result);
   RETURN v_result;
  END IF;
 END IF;

 -- Espionage is a distinct action and never causes combat or resource theft.
 IF p_action='spy' THEN
  v_spy_count:=floor(v_spy_count*(1+COALESCE((v_commander_fx->>'spy')::numeric,0)*v_commander_scale))::bigint;
  v_spy_success:=v_spy_count>=GREATEST(1,v_def_spies);
  v_atk_loss:=CASE WHEN v_spy_success THEN .1 ELSE LEAST(.95,.35+.6*(v_def_spies::numeric/GREATEST(1,v_spy_count))) END;
  FOR v_code,v_requested IN SELECT key,value::text::bigint FROM jsonb_each(p_troops) LOOP
   v_loss:=LEAST(v_requested,floor(v_requested*v_atk_loss+.5)::bigint);
   v_attacker_losses:=v_attacker_losses||jsonb_build_object(v_code,v_loss);
   UPDATE seasonal_troops SET quantity=GREATEST(wounded,quantity-v_loss),updated_at=v_now
    WHERE membership_id=p_attacker AND troop_code=v_code;
  END LOOP;
  v_result:=jsonb_build_object('status','resolved','action','spy','success',v_spy_success,
   'targetType',v_target_type,'targetName',v_target_name,'targetX',p_target_x,'targetY',p_target_y,
   'attackerShieldBroken',v_shield_broken,'attackerLosses',v_attacker_losses,'commander',p_commander_code,'commanderLevel',v_commander_level,
   'intel',CASE WHEN v_spy_success AND v_target_type='npc' THEN jsonb_build_object('garrison',v_npc_state->'garrison','spies',v_def_spies,'level',v_target_level)
    WHEN v_spy_success AND v_target_type='player' THEN jsonb_build_object('army',v_defender_army,'spies',v_def_spies,'wall',v_wall)
    ELSE NULL END);
  INSERT INTO battles(world_id,season_id,attacker_membership_id,defender_membership_id,target_x,target_y,battle_type,status,result,resolved_at)
  VALUES(v_world,v_season,p_attacker,v_target,p_target_x,p_target_y,'spy','resolved',v_result,v_now) RETURNING id INTO v_battle;
  INSERT INTO battle_reports(battle_id,owner_membership_id,report) VALUES(v_battle,p_attacker,v_result);
  IF v_target IS NOT NULL AND NOT v_spy_success THEN
   INSERT INTO battle_reports(battle_id,owner_membership_id,report)
   VALUES(v_battle,v_target,jsonb_build_object('type','spy_detected','attackerMembershipId',p_attacker,'attackerName',(SELECT display_name FROM season_memberships WHERE id=p_attacker)));
  END IF;
  INSERT INTO domain_events(world_id,season_id,membership_id,event_type,payload,idempotency_key)
  VALUES(v_world,v_season,p_attacker,'spy_mission',v_result,'spy:'||p_attacker::text||':'||p_reference)
  ON CONFLICT(idempotency_key) DO NOTHING;
  v_result:=v_result||jsonb_build_object('battleId',v_battle);
  UPDATE battle_reports SET report=v_result WHERE battle_id=v_battle AND owner_membership_id=p_attacker;
  INSERT INTO battle_action_requests(attacker_membership_id,reference_key,action_type,result)
  VALUES(p_attacker,p_reference,p_action,v_result);
  RETURN v_result;
 END IF;

 -- The attacker's requested troops are committed as a single march. Survivors
 -- return immediately; only server-calculated casualties are removed permanently.
 SELECT COALESCE(sum((e.value::text)::numeric*d.power*
  (1+COALESCE((v_commander_fx->'cls'->>d.troop_class)::numeric,0)*v_commander_scale)),0)
 INTO v_attacker_power
 FROM jsonb_each(v_attacker_army) e JOIN troop_definitions d ON d.code=e.key;
 v_attacker_power:=v_attacker_power*(1+COALESCE((v_commander_fx->>'atk')::numeric,0)*v_commander_scale);
 IF COALESCE((v_attacker_army->>'royal')::bigint,0)>0 THEN v_attacker_power:=v_attacker_power*1.15;
 ELSIF COALESCE((v_attacker_army->>'knight')::bigint,0)>0 THEN v_attacker_power:=v_attacker_power*1.1;
 END IF;
 SELECT COALESCE(sum((e.value::text)::numeric*d.power),0) INTO v_defender_power
 FROM jsonb_each(v_defender_army) e JOIN troop_definitions d ON d.code=e.key;
 SELECT COALESCE(sum((e.value::text)::numeric*d.power) FILTER(WHERE d.troop_class='siege'),0)
  /NULLIF(COALESCE(sum((e.value::text)::numeric*d.power),0),0)
 INTO v_siege_share FROM jsonb_each(v_attacker_army) e JOIN troop_definitions d ON d.code=e.key;
 IF v_commander_fx ? 'weakTo' THEN
  SELECT COALESCE(sum((e.value::text)::numeric*d.power) FILTER(WHERE d.troop_class=v_commander_fx->>'weakTo'),0)
   /NULLIF(COALESCE(sum((e.value::text)::numeric*d.power),0),0)
  INTO v_weak_share FROM jsonb_each(v_defender_army) e JOIN troop_definitions d ON d.code=e.key;
 END IF;
 v_attack:=floor(v_attacker_power*(1-LEAST(.45,COALESCE((v_commander_fx->>'weakPenalty')::numeric,0)*v_commander_scale*COALESCE(v_weak_share,0)))
  *battle_counter_multiplier(v_attacker_army,v_defender_army));
 v_defence:=floor((v_defender_power+GREATEST(0,v_wall)*15*(1-LEAST(.7,COALESCE(v_siege_share,0)*.9))
  *(1-LEAST(.9,COALESCE((v_commander_fx->>'wall')::numeric,0)*v_commander_scale)))
  *battle_counter_multiplier(v_defender_army,v_attacker_army));
 v_win:=v_attack>v_defence*1.02;
 IF v_win THEN
  v_atk_loss:=LEAST(.6,.03+.5*power(LEAST(1,v_defence/GREATEST(1,v_attack)),1.5));
  v_def_loss:=1;
 ELSE
  v_atk_loss:=LEAST(.9,.45+.5*(1-LEAST(1,v_attack/GREATEST(1,v_defence))));
  v_def_loss:=LEAST(.6,.6*LEAST(1,v_attack/GREATEST(1,v_defence)));
 END IF;
 v_atk_loss:=GREATEST(.01,LEAST(.95,v_atk_loss*(1-COALESCE((v_commander_fx->>'loss')::numeric,0)*v_commander_scale+COALESCE((v_commander_fx->>'lossUp')::numeric,0)*v_commander_scale)));
 FOR v_code,v_requested IN SELECT key,value::text::bigint FROM jsonb_each(v_attacker_army) LOOP
  v_loss:=LEAST(v_requested,floor(v_requested*v_atk_loss+.5)::bigint);
  v_attacker_losses:=v_attacker_losses||jsonb_build_object(v_code,v_loss);
  v_survivors:=v_survivors+v_requested-v_loss;
  UPDATE seasonal_troops SET quantity=GREATEST(wounded,quantity-v_loss),updated_at=v_now
   WHERE membership_id=p_attacker AND troop_code=v_code;
 END LOOP;
 FOR v_code,v_requested IN SELECT key,value::text::bigint FROM jsonb_each(v_defender_army) LOOP
  v_loss:=LEAST(v_requested,floor(v_requested*v_def_loss+.5)::bigint);
  v_defender_losses:=v_defender_losses||jsonb_build_object(v_code,v_loss);
  UPDATE seasonal_troops SET quantity=GREATEST(wounded,quantity-v_loss),updated_at=v_now
   WHERE membership_id=v_target AND troop_code=v_code;
  IF v_requested-v_loss>0 THEN v_npc_survivors:=v_npc_survivors||jsonb_build_object(v_code,v_requested-v_loss); END IF;
 END LOOP;
 v_kills:=COALESCE((SELECT sum(value::text::bigint) FROM jsonb_each(v_defender_losses)),0);

 IF v_win THEN
  IF v_target_type='npc' THEN
   v_loot:=COALESCE(v_npc_state->'loot','{}'::jsonb);
  ELSE
   SELECT jsonb_build_object('food',floor(food*.2),'wood',floor(wood*.2),'stone',floor(stone*.2),'iron',floor(iron*.2))
   INTO v_loot FROM seasonal_resources WHERE membership_id=v_target FOR UPDATE;
  END IF;
  v_carry:=GREATEST(1,floor(GREATEST(1,v_survivors)*40*(1+COALESCE((v_commander_fx->>'loot')::numeric,0)*v_commander_scale))::bigint);
  v_wanted:=COALESCE((v_loot->>'food')::bigint,0)+COALESCE((v_loot->>'wood')::bigint,0)+COALESCE((v_loot->>'stone')::bigint,0)+COALESCE((v_loot->>'iron')::bigint,0);
  v_taken:=LEAST(v_wanted,v_carry);
  IF v_wanted>0 THEN
   v_loot:=jsonb_build_object(
    'food',floor(COALESCE((v_loot->>'food')::numeric,0)*v_taken/v_wanted),
    'wood',floor(COALESCE((v_loot->>'wood')::numeric,0)*v_taken/v_wanted),
    'stone',floor(COALESCE((v_loot->>'stone')::numeric,0)*v_taken/v_wanted),
    'iron',floor(COALESCE((v_loot->>'iron')::numeric,0)*v_taken/v_wanted));
  END IF;
  IF v_target_type='player' THEN
   UPDATE seasonal_resources SET
    food=food-LEAST(food,COALESCE((v_loot->>'food')::bigint,0)),
    wood=wood-LEAST(wood,COALESCE((v_loot->>'wood')::bigint,0)),
    stone=stone-LEAST(stone,COALESCE((v_loot->>'stone')::bigint,0)),
    iron=iron-LEAST(iron,COALESCE((v_loot->>'iron')::bigint,0)),updated_at=v_now
   WHERE membership_id=v_target;
   UPDATE seasonal_resources SET
    food=food+COALESCE((v_loot->>'food')::bigint,0),
    wood=wood+COALESCE((v_loot->>'wood')::bigint,0),
    stone=stone+COALESCE((v_loot->>'stone')::bigint,0),
    iron=iron+COALESCE((v_loot->>'iron')::bigint,0),updated_at=v_now
   WHERE membership_id=p_attacker;
  ELSE
   UPDATE seasonal_resources SET
    food=food+COALESCE((v_loot->>'food')::bigint,0),
    wood=wood+COALESCE((v_loot->>'wood')::bigint,0),
    stone=stone+COALESCE((v_loot->>'stone')::bigint,0),
    iron=iron+COALESCE((v_loot->>'iron')::bigint,0),updated_at=v_now
   WHERE membership_id=p_attacker;
  END IF;
 END IF;

 IF v_target_type='npc' THEN
  v_npc_state:=jsonb_set(v_npc_state,'{garrison}',COALESCE(v_npc_survivors,'{}'::jsonb),true);
  v_npc_state:=jsonb_set(v_npc_state,'{kills}',to_jsonb(COALESCE((v_npc_state->>'kills')::bigint,0)+v_kills),true);
  IF v_win THEN
   v_npc_state:=jsonb_set(v_npc_state,'{loot}','{"food":0,"wood":0,"stone":0,"iron":0}'::jsonb,true);
  END IF;
  IF v_win AND COALESCE((SELECT sum(value::text::bigint) FROM jsonb_each(v_npc_survivors)),0)=0 THEN
   v_capture:=true;v_old_level:=v_target_level;v_new_level:=LEAST(30,v_old_level+1);
   v_new_power=GREATEST(0,floor(v_base_power*power(v_new_level::numeric/GREATEST(1,v_capture_base_level),2.3))::bigint);
   FOR v_code,v_requested IN SELECT key,value::text::bigint FROM jsonb_each(v_defender_army) LOOP
    v_loss:=GREATEST(1,ceil(v_requested*power(v_new_level::numeric/GREATEST(1,v_old_level),2.3))::bigint);
    v_npc_new_garrison:=v_npc_new_garrison||jsonb_build_object(v_code,v_loss);
   END LOOP;
   v_npc_state:=jsonb_set(v_npc_state,'{garrison}',v_npc_new_garrison,true);
   UPDATE npc_settlements SET owner_membership_id=p_attacker,capture_lock_until=v_now+interval '6 hours',
    capture_count=capture_count+1,level=v_new_level,power=v_new_power WHERE id=v_npc_id;
  END IF;
  UPDATE npc_settlements SET state=v_npc_state,kills=kills+v_kills,
   power=CASE WHEN v_capture THEN power ELSE GREATEST(0,v_defender_power*(1-v_def_loss))::bigint END
   WHERE id=v_npc_id;
 END IF;

 IF v_kills>0 THEN PERFORM record_season_kills(p_attacker,v_kills,'battle:'||p_reference); END IF;
 IF v_capture THEN PERFORM record_season_clan_capture(p_attacker,'npc-capture:'||p_reference); END IF;

 v_result:=jsonb_build_object('status','resolved','action','attack','targetType',v_target_type,
  'targetName',v_target_name,'targetX',p_target_x,'targetY',p_target_y,'win',v_win,
  'attackPower',v_attack,'defencePower',v_defence,'attackerLosses',v_attacker_losses,
  'defenderLosses',v_defender_losses,'loot',CASE WHEN v_win THEN v_loot ELSE '{}'::jsonb END,
  'attackerShieldBroken',v_shield_broken,'captured',v_capture,'commander',p_commander_code,'commanderLevel',v_commander_level,
  'captureLockUntil',CASE WHEN v_capture THEN v_now+interval '6 hours' ELSE NULL END,
  'npcLevelBefore',CASE WHEN v_target_type='npc' THEN v_old_level ELSE NULL END,
  'npcLevelAfter',CASE WHEN v_capture THEN v_new_level ELSE NULL END,
  'npcOwnerMembershipId',CASE WHEN v_capture THEN p_attacker ELSE NULL END);

 INSERT INTO battles(world_id,season_id,attacker_membership_id,defender_membership_id,target_x,target_y,battle_type,status,result,resolved_at)
 VALUES(v_world,v_season,p_attacker,v_target,p_target_x,p_target_y,
  CASE WHEN v_target_type='npc' THEN 'npc_attack' ELSE 'pvp_attack' END,'resolved',v_result,v_now)
 RETURNING id INTO v_battle;
 INSERT INTO battle_reports(battle_id,owner_membership_id,report) VALUES(v_battle,p_attacker,v_result);
 IF v_target IS NOT NULL THEN
  INSERT INTO battle_reports(battle_id,owner_membership_id,report)
  VALUES(v_battle,v_target,jsonb_build_object('type','defence','attackerMembershipId',p_attacker,
   'attackerName',(SELECT display_name FROM season_memberships WHERE id=p_attacker),
   'win',NOT v_win,'attackerLosses',v_attacker_losses,'defenderLosses',v_defender_losses,
   'resourcesLost',CASE WHEN v_win THEN v_loot ELSE '{}'::jsonb END));
 END IF;
 INSERT INTO domain_events(world_id,season_id,membership_id,event_type,payload,idempotency_key)
 VALUES(v_world,v_season,p_attacker,CASE WHEN v_target_type='npc' THEN 'npc_battle' ELSE 'pvp_battle' END,
  v_result,'battle:'||p_attacker::text||':'||p_reference)
 ON CONFLICT(idempotency_key) DO NOTHING;
 v_result:=v_result||jsonb_build_object('battleId',v_battle);
 UPDATE battle_reports SET report=v_result WHERE battle_id=v_battle AND owner_membership_id=p_attacker;
 INSERT INTO battle_action_requests(attacker_membership_id,reference_key,action_type,result)
 VALUES(p_attacker,p_reference,p_action,v_result);
 RETURN v_result;
END $$;

CREATE OR REPLACE FUNCTION list_battle_reports(p_membership uuid,p_limit integer DEFAULT 30)
RETURNS TABLE(battle_id uuid,report jsonb,created_at timestamptz)
LANGUAGE sql STABLE AS $$
 SELECT br.battle_id,br.report,br.created_at
 FROM battle_reports br
 WHERE br.owner_membership_id=p_membership
 ORDER BY br.created_at DESC,br.battle_id DESC
 LIMIT GREATEST(1,LEAST(100,p_limit))
$$;

CREATE INDEX IF NOT EXISTS battle_reports_owner_recent
 ON battle_reports(owner_membership_id,created_at DESC,battle_id DESC);
