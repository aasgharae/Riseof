-- RISE V2: scheduled NPC raids, camp ambush combat and a separate seasonal-token shop.
-- NPC raids are warning-first, shield-aware, bounded to one per player per 24h.
-- Seasonal tokens and seasonal inventory never carry between seasons.

CREATE TABLE IF NOT EXISTS npc_raid_state (
 membership_id uuid PRIMARY KEY REFERENCES season_memberships(id) ON DELETE CASCADE,
 next_raid_at timestamptz NOT NULL,
 last_raid_at timestamptz,
 updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE IF NOT EXISTS npc_raid_events (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
 world_id uuid NOT NULL REFERENCES worlds(id),
 season_id uuid NOT NULL REFERENCES seasons(id),
 membership_id uuid NOT NULL REFERENCES season_memberships(id) ON DELETE CASCADE,
 npc_settlement_id uuid NOT NULL REFERENCES npc_settlements(id),
 npc_name text NOT NULL,
 raid_troops jsonb NOT NULL CHECK(jsonb_typeof(raid_troops)='object' AND raid_troops<>'{}'::jsonb),
 attack_power bigint NOT NULL CHECK(attack_power>0),
 scheduled_at timestamptz NOT NULL DEFAULT now(),
 resolves_at timestamptz NOT NULL,
 status text NOT NULL DEFAULT 'warning' CHECK(status IN('warning','resolved','cancelled')),
 result jsonb,
 resolved_at timestamptz,
 created_at timestamptz NOT NULL DEFAULT now(),
 CHECK(resolves_at>scheduled_at)
);
CREATE UNIQUE INDEX IF NOT EXISTS one_pending_npc_raid_per_membership
 ON npc_raid_events(membership_id) WHERE status='warning';
CREATE INDEX IF NOT EXISTS npc_raid_due ON npc_raid_events(status,resolves_at) WHERE status='warning';

CREATE TABLE IF NOT EXISTS player_notification_outbox (
 id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
 account_id uuid NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
 event_type text NOT NULL,
 payload jsonb NOT NULL DEFAULT '{}'::jsonb,
 status text NOT NULL DEFAULT 'pending' CHECK(status IN('pending','sent','failed')),
 attempts integer NOT NULL DEFAULT 0 CHECK(attempts>=0),
 next_attempt_at timestamptz NOT NULL DEFAULT now(),
 sent_at timestamptz,
 last_error text,
 created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS player_notification_outbox_due
 ON player_notification_outbox(status,next_attempt_at,id) WHERE status IN('pending','failed');

CREATE OR REPLACE FUNCTION initialize_npc_raid_state()
RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
 INSERT INTO npc_raid_state(membership_id,next_raid_at)
 VALUES(NEW.id,now()+interval '12 hours')
 ON CONFLICT(membership_id) DO NOTHING;
 RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS season_membership_npc_raid_after_insert ON season_memberships;
CREATE TRIGGER season_membership_npc_raid_after_insert
 AFTER INSERT ON season_memberships FOR EACH ROW EXECUTE FUNCTION initialize_npc_raid_state();

INSERT INTO npc_raid_state(membership_id,next_raid_at)
SELECT sm.id,now()+interval '12 hours' FROM season_memberships sm
JOIN seasons s ON s.id=sm.season_id AND s.status='active'
ON CONFLICT(membership_id) DO NOTHING;

CREATE OR REPLACE FUNCTION create_due_npc_raids(p_limit integer DEFAULT 50)
RETURNS integer LANGUAGE plpgsql AS $$
DECLARE m record;n record;v_troops jsonb;v_power bigint;v_keep integer;v_shield timestamptz;
 v_id uuid;v_now timestamptz:=now();v_done integer:=0;v_account uuid;
BEGIN
 FOR m IN
  SELECT sm.id,sm.world_id,sm.season_id,sm.account_id,c.x,c.y
  FROM npc_raid_state rs JOIN season_memberships sm ON sm.id=rs.membership_id
  JOIN seasons s ON s.id=sm.season_id AND s.status='active' AND s.starts_at<=v_now AND s.ends_at>v_now
  JOIN castles c ON c.membership_id=sm.id
  WHERE rs.next_raid_at<=v_now
   AND NOT EXISTS(SELECT 1 FROM npc_raid_events e WHERE e.membership_id=sm.id AND e.status='warning')
  ORDER BY rs.next_raid_at,sm.id
  LIMIT LEAST(GREATEST(p_limit,1),200) FOR UPDATE OF rs SKIP LOCKED
 LOOP
  SELECT expires_at INTO v_shield FROM seasonal_shields WHERE membership_id=m.id;
  IF v_shield>v_now THEN
   UPDATE npc_raid_state SET next_raid_at=v_shield+interval '30 minutes',updated_at=v_now WHERE membership_id=m.id;
   CONTINUE;
  END IF;
  SELECT level INTO v_keep FROM seasonal_buildings WHERE membership_id=m.id AND building_code='keep';
  SELECT ns.id,ns.name,ns.state,ns.x,ns.y,ns.level
   INTO n FROM npc_settlements ns
   WHERE ns.world_id=m.world_id AND ns.season_id=m.season_id AND ns.owner_membership_id IS NULL
    AND sqrt(power((ns.x-m.x)::numeric,2)+power((ns.y-m.y)::numeric,2)) BETWEEN 1 AND 36
    AND ns.level<=GREATEST(3,COALESCE(v_keep,1)+4)
    AND jsonb_typeof(ns.state->'garrison')='object'
   ORDER BY sqrt(power((ns.x-m.x)::numeric,2)+power((ns.y-m.y)::numeric,2)),ns.level,ns.id
   LIMIT 1 FOR UPDATE;
  IF n.id IS NULL THEN
   UPDATE npc_raid_state SET next_raid_at=v_now+interval '6 hours',updated_at=v_now WHERE membership_id=m.id;
   CONTINUE;
  END IF;
  SELECT COALESCE(jsonb_object_agg(g.key,GREATEST(1,floor((g.value::text)::numeric*.12)::bigint)),'{}'::jsonb)
   INTO v_troops FROM jsonb_each(COALESCE(n.state->'garrison','{}'::jsonb)) g
   JOIN troop_definitions td ON td.code=g.key AND td.enabled AND td.troop_class<>'spy'
   WHERE (g.value::text)::bigint>0;
  SELECT COALESCE(sum((g.value::text)::numeric*td.power),0)::bigint INTO v_power
   FROM jsonb_each(v_troops) g JOIN troop_definitions td ON td.code=g.key;
  IF v_power<=0 OR v_troops='{}'::jsonb THEN
   UPDATE npc_raid_state SET next_raid_at=v_now+interval '12 hours',updated_at=v_now WHERE membership_id=m.id;
   CONTINUE;
  END IF;
  INSERT INTO npc_raid_events(world_id,season_id,membership_id,npc_settlement_id,npc_name,raid_troops,attack_power,scheduled_at,resolves_at)
  VALUES(m.world_id,m.season_id,m.id,n.id,n.name,v_troops,v_power,v_now,v_now+interval '15 minutes')
  RETURNING id INTO v_id;
  UPDATE npc_raid_state SET last_raid_at=v_now,next_raid_at=v_now+interval '24 hours',updated_at=v_now WHERE membership_id=m.id;
  INSERT INTO player_notification_outbox(account_id,event_type,payload)
  VALUES(m.account_id,'npc_raid_warning',jsonb_build_object('raidId',v_id,'npcName',n.name,'resolvesAt',v_now+interval '15 minutes','attackPower',v_power));
  v_done:=v_done+1;
 END LOOP;
 RETURN v_done;
END $$;

CREATE OR REPLACE FUNCTION resolve_due_npc_raids(p_limit integer DEFAULT 50)
RETURNS integer LANGUAGE plpgsql AS $$
DECLARE e npc_raid_events%ROWTYPE;m record;v_army jsonb;v_attack numeric;v_defence numeric;
 v_wall integer;v_win boolean;v_loss numeric;v_code text;v_count bigint;v_lost bigint;v_wounded bigint;
 v_hideout integer;v_fraction numeric;v_resources seasonal_resources%ROWTYPE;v_loot jsonb:='{}'::jsonb;
 v_npc_state jsonb;v_npc_losses jsonb:='{}'::jsonb;v_defender_losses jsonb:='{}'::jsonb;v_npc_garrison jsonb;v_ratio numeric;
 v_battle uuid;v_result jsonb;v_shield timestamptz;v_account uuid;v_done integer:=0;v_now timestamptz:=now();
BEGIN
 FOR e IN SELECT * FROM npc_raid_events WHERE status='warning' AND resolves_at<=v_now
  ORDER BY resolves_at,id LIMIT LEAST(GREATEST(p_limit,1),200) FOR UPDATE SKIP LOCKED
 LOOP
  SELECT sm.id,sm.account_id,sm.world_id,sm.season_id,c.x,c.y
   INTO m FROM season_memberships sm JOIN castles c ON c.membership_id=sm.id
   WHERE sm.id=e.membership_id FOR UPDATE OF sm,c;
  IF m.id IS NULL THEN
   UPDATE npc_raid_events SET status='cancelled',resolved_at=v_now,result='{"status":"cancelled","reason":"membership_missing"}'::jsonb WHERE id=e.id;
   CONTINUE;
  END IF;
  SELECT expires_at INTO v_shield FROM seasonal_shields WHERE membership_id=e.membership_id FOR UPDATE;
  IF v_shield>v_now THEN
   v_result:=jsonb_build_object('status','repelled_by_shield','shieldExpiresAt',v_shield);
   UPDATE npc_raid_events SET status='cancelled',resolved_at=v_now,result=v_result WHERE id=e.id;
   INSERT INTO player_notification_outbox(account_id,event_type,payload) VALUES(m.account_id,'npc_raid_cancelled',v_result||jsonb_build_object('npcName',e.npc_name));
   v_done:=v_done+1;CONTINUE;
  END IF;
  SELECT COALESCE(jsonb_object_agg(t.troop_code,GREATEST(0,t.quantity-t.wounded)),'{}'::jsonb)
   INTO v_army FROM seasonal_troops t JOIN troop_definitions d ON d.code=t.troop_code
   WHERE t.membership_id=e.membership_id AND d.troop_class<>'spy';
  SELECT COALESCE(sum((g.value::text)::numeric*td.power),0) INTO v_attack
   FROM jsonb_each(e.raid_troops) g JOIN troop_definitions td ON td.code=g.key;
  SELECT COALESCE(sum((g.value::text)::numeric*td.power),0) INTO v_defence
   FROM jsonb_each(v_army) g JOIN troop_definitions td ON td.code=g.key;
  SELECT COALESCE(level,0) INTO v_wall FROM seasonal_buildings WHERE membership_id=e.membership_id AND building_code='wall';
  v_defence:=floor((v_defence+GREATEST(0,v_wall)*15)*battle_counter_multiplier(v_army,e.raid_troops));
  v_win:=v_defence>v_attack*1.02;
  v_ratio:=LEAST(1,v_attack/GREATEST(1,v_defence));
  v_loss:=CASE WHEN v_win THEN LEAST(.15,.03+.12*(v_attack/GREATEST(1,v_defence)))
    ELSE LEAST(.45,.20+.25*(v_attack/GREATEST(1,v_defence))) END;
  FOR v_code,v_count IN SELECT key,value::text::bigint FROM jsonb_each(v_army) LOOP
   v_lost:=LEAST(v_count,floor(v_count*v_loss+.5)::bigint);
   v_wounded:=floor(v_lost*.35)::bigint;
   v_defender_losses:=v_defender_losses||jsonb_build_object(v_code,v_lost);
   IF v_lost>0 THEN
    UPDATE seasonal_troops SET quantity=GREATEST(wounded,quantity-v_lost+v_wounded),wounded=wounded+v_wounded,updated_at=v_now
     WHERE membership_id=e.membership_id AND troop_code=v_code;
   END IF;
  END LOOP;
  SELECT state INTO v_npc_state FROM npc_settlements WHERE id=e.npc_settlement_id FOR UPDATE;
  v_npc_garrison:=COALESCE(v_npc_state->'garrison','{}'::jsonb);
  FOR v_code,v_count IN SELECT key,value::text::bigint FROM jsonb_each(e.raid_troops) LOOP
   v_lost:=LEAST(v_count,floor(v_count*(CASE WHEN v_win THEN .70 ELSE .20 END)+.5)::bigint);
   v_npc_losses:=v_npc_losses||jsonb_build_object(v_code,v_lost);
   v_npc_garrison:=jsonb_set(v_npc_garrison,ARRAY[v_code],to_jsonb(GREATEST(0,COALESCE((v_npc_garrison->>v_code)::bigint,0)-v_lost)),true);
  END LOOP;
  UPDATE npc_settlements SET state=jsonb_set(v_npc_state,'{garrison}',v_npc_garrison,true),
   kills=kills+COALESCE((SELECT sum(value::text::bigint) FROM jsonb_each(v_defender_losses)),0)
   WHERE id=e.npc_settlement_id;
  IF NOT v_win THEN
   SELECT level INTO v_hideout FROM seasonal_buildings WHERE membership_id=e.membership_id AND building_code='hideout';
   v_fraction:=LEAST(.60,GREATEST(0,v_hideout)*.02);
   SELECT * INTO v_resources FROM seasonal_resources WHERE membership_id=e.membership_id FOR UPDATE;
   v_loot:=jsonb_build_object(
    'food',LEAST(floor(v_resources.food*.05),200000),
    'wood',LEAST(floor(v_resources.wood*.05),200000),
    'stone',LEAST(floor(v_resources.stone*.05),200000),
    'iron',LEAST(floor(v_resources.iron*.05),200000));
   v_loot:=jsonb_build_object(
    'food',floor((v_loot->>'food')::numeric*(1-v_fraction)),
    'wood',floor((v_loot->>'wood')::numeric*(1-v_fraction)),
    'stone',floor((v_loot->>'stone')::numeric*(1-v_fraction)),
    'iron',floor((v_loot->>'iron')::numeric*(1-v_fraction)));
   UPDATE seasonal_resources SET food=food-(v_loot->>'food')::bigint,
    wood=wood-(v_loot->>'wood')::bigint,stone=stone-(v_loot->>'stone')::bigint,
    iron=iron-(v_loot->>'iron')::bigint,updated_at=v_now WHERE membership_id=e.membership_id;
  END IF;
  v_result:=jsonb_build_object('status','resolved','raidId',e.id,'npcName',e.npc_name,
   'won',v_win,'attackPower',v_attack,'defencePower',v_defence,'defenderLosses',v_defender_losses,
   'npcLosses',v_npc_losses,'loot',v_loot,'hideoutLevel',COALESCE(v_hideout,0),'resolvedAt',v_now);
  INSERT INTO battles(world_id,season_id,attacker_membership_id,defender_membership_id,target_x,target_y,battle_type,status,result,resolved_at)
  VALUES(e.world_id,e.season_id,NULL,e.membership_id,m.x,m.y,'npc_raid','resolved',v_result,v_now) RETURNING id INTO v_battle;
  INSERT INTO battle_reports(battle_id,owner_membership_id,report) VALUES(v_battle,e.membership_id,v_result);
  INSERT INTO domain_events(world_id,season_id,membership_id,event_type,payload,idempotency_key)
  VALUES(e.world_id,e.season_id,e.membership_id,'npc_raid',v_result,'npc-raid:'||e.id::text)
  ON CONFLICT(idempotency_key) DO NOTHING;
  UPDATE npc_raid_events SET status='resolved',result=v_result,resolved_at=v_now WHERE id=e.id;
  INSERT INTO player_notification_outbox(account_id,event_type,payload)
  VALUES(m.account_id,'npc_raid_resolved',v_result);
  v_done:=v_done+1;
 END LOOP;
 RETURN v_done;
END $$;

CREATE TABLE IF NOT EXISTS camp_ambush_requests (
 attacker_membership_id uuid NOT NULL REFERENCES season_memberships(id) ON DELETE CASCADE,
 reference_key text NOT NULL CHECK(length(reference_key) BETWEEN 8 AND 128),
 result jsonb NOT NULL,
 created_at timestamptz NOT NULL DEFAULT now(),
 PRIMARY KEY(attacker_membership_id,reference_key)
);

CREATE OR REPLACE FUNCTION resolve_camp_ambush(
 p_attacker uuid,p_target_x integer,p_target_y integer,p_troops jsonb,p_reference text,p_commander_code text DEFAULT NULL
) RETURNS jsonb LANGUAGE plpgsql AS $$
DECLARE v_world uuid;v_season uuid;v_target uuid;v_target_account uuid;v_target_name text;
 v_camp seasonal_camps%ROWTYPE;v_attacker_army jsonb:='{}'::jsonb;v_defender_army jsonb;
 v_attack numeric:=0;v_defence numeric:=0;v_win boolean;v_atk_loss numeric;v_def_loss numeric;
 v_code text;v_count bigint;v_lost bigint;v_wounded bigint;v_commander jsonb:='{}'::jsonb;
 v_level integer;v_scale numeric:=1;v_battle uuid;v_result jsonb;v_shield timestamptz;
 v_now timestamptz:=now();v_survivors jsonb:='{}'::jsonb;
BEGIN
 IF p_reference IS NULL OR length(p_reference) NOT BETWEEN 8 AND 128 OR jsonb_typeof(p_troops)<>'object'
  OR p_troops='{}'::jsonb THEN RAISE EXCEPTION 'invalid_camp_ambush'; END IF;
 SELECT world_id,season_id INTO v_world,v_season FROM season_memberships
 WHERE id=p_attacker AND EXISTS(SELECT 1 FROM seasons s WHERE s.id=season_id AND s.status='active' AND s.ends_at>v_now)
 FOR UPDATE;
 IF NOT FOUND THEN RAISE EXCEPTION 'active_membership_required'; END IF;
 SELECT result INTO v_result FROM camp_ambush_requests WHERE attacker_membership_id=p_attacker AND reference_key=p_reference;
 IF FOUND THEN RETURN v_result; END IF;
 SELECT * INTO v_camp FROM seasonal_camps WHERE world_id=v_world AND season_id=v_season AND x=p_target_x AND y=p_target_y FOR UPDATE;
 IF NOT FOUND THEN RAISE EXCEPTION 'camp_not_found'; END IF;
 v_target:=v_camp.membership_id;
 IF v_target=p_attacker THEN RAISE EXCEPTION 'cannot_ambush_own_camp'; END IF;
 IF EXISTS(SELECT 1 FROM seasonal_clan_members a JOIN seasonal_clan_members b ON b.clan_id=a.clan_id
  WHERE a.membership_id=p_attacker AND b.membership_id=v_target) THEN RAISE EXCEPTION 'cannot_attack_alliance_member'; END IF;
 SELECT account_id,display_name INTO v_target_account,v_target_name FROM season_memberships WHERE id=v_target;
 PERFORM break_seasonal_shield(p_attacker);
 SELECT expires_at INTO v_shield FROM seasonal_shields WHERE membership_id=v_target FOR UPDATE;
 IF v_shield>v_now THEN
  v_result:=jsonb_build_object('status','target_protected','targetShieldExpiresAt',v_shield,'attackerShieldBroken',true);
  INSERT INTO camp_ambush_requests(attacker_membership_id,reference_key,result) VALUES(p_attacker,p_reference,v_result);
  RETURN v_result;
 END IF;
 IF p_commander_code IS NOT NULL THEN
  SELECT sc.level,cd.definition INTO v_level,v_commander FROM seasonal_commanders sc
   JOIN commander_definitions cd ON cd.code=sc.commander_code AND cd.enabled
   WHERE sc.membership_id=p_attacker AND sc.commander_code=p_commander_code;
  IF NOT FOUND THEN RAISE EXCEPTION 'commander_not_unlocked'; END IF;
  v_scale:=1+.12*(v_level-1);
 END IF;
 FOR v_code,v_count IN SELECT key,value::text::bigint FROM jsonb_each(p_troops) LOOP
  IF v_count<=0 OR v_count>10000000 OR NOT EXISTS(SELECT 1 FROM troop_definitions WHERE code=v_code AND enabled AND troop_class<>'spy') THEN
   RAISE EXCEPTION 'invalid_army';
  END IF;
  IF NOT EXISTS(SELECT 1 FROM seasonal_troops WHERE membership_id=p_attacker AND troop_code=v_code AND quantity-wounded>=v_count FOR UPDATE) THEN
   RAISE EXCEPTION 'insufficient_troops';
  END IF;
  v_attacker_army:=v_attacker_army||jsonb_build_object(v_code,v_count);
 END LOOP;
 v_defender_army:=v_camp.troops;
 SELECT COALESCE(sum((g.value::text)::numeric*td.power*(1+COALESCE((v_commander->'cls'->>td.troop_class)::numeric,0)*v_scale)),0)
  INTO v_attack FROM jsonb_each(v_attacker_army) g JOIN troop_definitions td ON td.code=g.key;
 v_attack:=v_attack*(1+COALESCE((v_commander->>'atk')::numeric,0)*v_scale);
 SELECT COALESCE(sum((g.value::text)::numeric*td.power),0) INTO v_defence
  FROM jsonb_each(v_defender_army) g JOIN troop_definitions td ON td.code=g.key;
 v_win:=v_attack>v_defence*1.02;
 IF v_win THEN
  v_atk_loss:=LEAST(.6,.03+.5*power(LEAST(1,v_defence/GREATEST(1,v_attack)),1.5));
  v_def_loss:=1;
 ELSE
  v_atk_loss:=LEAST(.9,.45+.5*(1-LEAST(1,v_attack/GREATEST(1,v_defence))));
  v_def_loss:=LEAST(.6,.6*LEAST(1,v_attack/GREATEST(1,v_defence)));
 END IF;
 FOR v_code,v_count IN SELECT key,value::text::bigint FROM jsonb_each(v_attacker_army) LOOP
  v_lost:=LEAST(v_count,floor(v_count*v_atk_loss+.5)::bigint);v_wounded:=floor(v_lost*.35)::bigint;
  UPDATE seasonal_troops SET quantity=GREATEST(wounded,quantity-v_lost+v_wounded),wounded=wounded+v_wounded,updated_at=v_now
   WHERE membership_id=p_attacker AND troop_code=v_code;
 END LOOP;
 FOR v_code,v_count IN SELECT key,value::text::bigint FROM jsonb_each(v_defender_army) LOOP
  v_lost:=LEAST(v_count,floor(v_count*v_def_loss+.5)::bigint);v_wounded:=floor(v_lost*.35)::bigint;
  IF v_count-v_lost>0 THEN v_survivors:=v_survivors||jsonb_build_object(v_code,v_count-v_lost); END IF;
  IF v_wounded>0 THEN
   INSERT INTO seasonal_troops(membership_id,troop_code,quantity,wounded) VALUES(v_target,v_code,v_wounded,v_wounded)
   ON CONFLICT(membership_id,troop_code) DO UPDATE SET quantity=seasonal_troops.quantity+EXCLUDED.quantity,
    wounded=seasonal_troops.wounded+EXCLUDED.wounded,updated_at=v_now;
  END IF;
 END LOOP;
 IF v_survivors='{}'::jsonb THEN DELETE FROM seasonal_camps WHERE id=v_camp.id;
 ELSE UPDATE seasonal_camps SET troops=v_survivors WHERE id=v_camp.id; END IF;
 v_result:=jsonb_build_object('status','resolved','action','camp_ambush','targetName',v_target_name,
  'targetX',p_target_x,'targetY',p_target_y,'won',v_win,'attackPower',v_attack,'defencePower',v_defence,
  'attackerLossRate',v_atk_loss,'defenderLossRate',v_def_loss,'campDestroyed',v_survivors='{}'::jsonb,
  'remainingCampTroops',v_survivors,'attackerCommander',p_commander_code);
 INSERT INTO battles(world_id,season_id,attacker_membership_id,defender_membership_id,target_x,target_y,battle_type,status,result,resolved_at)
 VALUES(v_world,v_season,p_attacker,v_target,p_target_x,p_target_y,'camp_ambush','resolved',v_result,v_now) RETURNING id INTO v_battle;
 INSERT INTO battle_reports(battle_id,owner_membership_id,report) VALUES(v_battle,p_attacker,v_result);
 INSERT INTO battle_reports(battle_id,owner_membership_id,report)
 VALUES(v_battle,v_target,jsonb_build_object('type','camp_defence','attackerName',(SELECT display_name FROM season_memberships WHERE id=p_attacker),
  'won',NOT v_win,'campDestroyed',v_survivors='{}'::jsonb,'remainingCampTroops',v_survivors));
 INSERT INTO domain_events(world_id,season_id,membership_id,event_type,payload,idempotency_key)
 VALUES(v_world,v_season,p_attacker,'pvp_battle',v_result,'camp-ambush:'||p_attacker::text||':'||p_reference)
 ON CONFLICT(idempotency_key) DO NOTHING;
 INSERT INTO camp_ambush_requests(attacker_membership_id,reference_key,result) VALUES(p_attacker,p_reference,v_result);
 INSERT INTO player_notification_outbox(account_id,event_type,payload)
 VALUES(v_target_account,'camp_ambush',jsonb_build_object('attackerName',(SELECT display_name FROM season_memberships WHERE id=p_attacker),
  'won',NOT v_win,'campDestroyed',v_survivors='{}'::jsonb,'targetX',p_target_x,'targetY',p_target_y));
 RETURN v_result;
END $$;

CREATE TABLE IF NOT EXISTS seasonal_shop_wallets (
 membership_id uuid PRIMARY KEY REFERENCES season_memberships(id) ON DELETE CASCADE,
 balance bigint NOT NULL DEFAULT 0 CHECK(balance>=0),
 updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE IF NOT EXISTS seasonal_shop_ledger (
 id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
 membership_id uuid NOT NULL REFERENCES season_memberships(id) ON DELETE CASCADE,
 delta bigint NOT NULL CHECK(delta<>0),balance_after bigint NOT NULL CHECK(balance_after>=0),
 reason text NOT NULL,reference_key text NOT NULL,created_at timestamptz NOT NULL DEFAULT now(),
 UNIQUE(membership_id,reference_key)
);
CREATE TABLE IF NOT EXISTS seasonal_shop_catalog (
 item_code text PRIMARY KEY REFERENCES item_definitions(code),
 token_cost integer NOT NULL CHECK(token_cost>0),
 weekly_limit integer NOT NULL DEFAULT 1 CHECK(weekly_limit BETWEEN 1 AND 10),
 enabled boolean NOT NULL DEFAULT true
);
INSERT INTO seasonal_shop_catalog(item_code,token_cost,weekly_limit) VALUES
 ('hero-dragon',24,1),('hero-phoenix',24,1),('hero-shadow',20,1),('hero-emperor',36,1),
 ('hero-ice',24,1),('hero-lion',24,1),('hero-storm',24,1),('hero-royal',36,1),
 ('castle-dragon',32,1),('castle-phoenix',32,1),('castle-shadow',28,1),('castle-ice',32,1),
 ('castle-gold',40,1),('castle-lion',32,1),('castle-storm',32,1),('castle-royal',40,1)
ON CONFLICT(item_code) DO UPDATE SET token_cost=EXCLUDED.token_cost,weekly_limit=EXCLUDED.weekly_limit,enabled=true;

CREATE TABLE IF NOT EXISTS seasonal_shop_purchases (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
 membership_id uuid NOT NULL REFERENCES season_memberships(id) ON DELETE CASCADE,
 item_code text NOT NULL REFERENCES seasonal_shop_catalog(item_code),
 reference_key text NOT NULL,
 week_start date NOT NULL,
 token_cost integer NOT NULL,
 purchased_at timestamptz NOT NULL DEFAULT now(),
 UNIQUE(membership_id,reference_key)
);
CREATE INDEX IF NOT EXISTS seasonal_shop_purchase_week
 ON seasonal_shop_purchases(membership_id,item_code,week_start);

CREATE OR REPLACE FUNCTION grant_seasonal_shop_tokens(p_membership uuid,p_delta bigint,p_reason text,p_reference text)
RETURNS bigint LANGUAGE plpgsql AS $$
DECLARE v_balance bigint;v_old seasonal_shop_ledger%ROWTYPE;
BEGIN
 IF p_delta=0 OR length(trim(p_reason))=0 OR length(trim(p_reference)) NOT BETWEEN 8 AND 128 THEN RAISE EXCEPTION 'invalid_seasonal_token_operation'; END IF;
 INSERT INTO seasonal_shop_wallets(membership_id,balance) VALUES(p_membership,0) ON CONFLICT(membership_id) DO NOTHING;
 SELECT balance INTO v_balance FROM seasonal_shop_wallets WHERE membership_id=p_membership FOR UPDATE;
 SELECT * INTO v_old FROM seasonal_shop_ledger WHERE membership_id=p_membership AND reference_key=p_reference;
 IF FOUND THEN
  IF v_old.delta<>p_delta OR v_old.reason<>p_reason THEN RAISE EXCEPTION 'seasonal_token_idempotency_conflict'; END IF;
  RETURN v_old.balance_after;
 END IF;
 IF v_balance+p_delta<0 THEN RAISE EXCEPTION 'insufficient_seasonal_tokens'; END IF;
 UPDATE seasonal_shop_wallets SET balance=balance+p_delta,updated_at=now() WHERE membership_id=p_membership RETURNING balance INTO v_balance;
 INSERT INTO seasonal_shop_ledger(membership_id,delta,balance_after,reason,reference_key)
 VALUES(p_membership,p_delta,v_balance,p_reason,p_reference);
 RETURN v_balance;
END $$;

CREATE OR REPLACE FUNCTION reward_seasonal_shop_tokens_on_claim()
RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE v_delta bigint;
BEGIN
 IF NEW.status='claimed' AND OLD.status IS DISTINCT FROM 'claimed' THEN
  SELECT CASE WHEN d.period='daily' THEN 1 ELSE 4 END INTO v_delta
   FROM quest_definitions d WHERE d.code=NEW.quest_code;
  IF COALESCE(v_delta,0)>0 THEN
   PERFORM grant_seasonal_shop_tokens(NEW.membership_id,v_delta,'quest_claim',
    'quest-token:'||NEW.membership_id::text||':'||NEW.quest_code||':'||NEW.period_start::text);
  END IF;
 END IF;
 RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS membership_quest_seasonal_tokens ON membership_quest_progress;
CREATE TRIGGER membership_quest_seasonal_tokens AFTER UPDATE OF status ON membership_quest_progress
 FOR EACH ROW EXECUTE FUNCTION reward_seasonal_shop_tokens_on_claim();

CREATE OR REPLACE FUNCTION buy_seasonal_shop_item(p_membership uuid,p_item_code text,p_reference text)
RETURNS TABLE(token_balance bigint,item_code text,quantity integer)
LANGUAGE plpgsql AS $$
DECLARE v_account uuid;v_season uuid;v_cost integer;v_limit integer;v_week date;v_balance bigint;
BEGIN
 IF p_reference IS NULL OR length(p_reference) NOT BETWEEN 8 AND 128 THEN RAISE EXCEPTION 'invalid_shop_reference'; END IF;
 SELECT sm.account_id,sm.season_id INTO v_account,v_season FROM season_memberships sm
 JOIN seasons s ON s.id=sm.season_id AND s.status='active' AND s.starts_at<=now() AND s.ends_at>now()
 WHERE sm.id=p_membership FOR UPDATE OF sm;
 IF NOT FOUND THEN RAISE EXCEPTION 'active_membership_required'; END IF;
 IF EXISTS(SELECT 1 FROM seasonal_shop_purchases WHERE membership_id=p_membership AND reference_key=p_reference) THEN
  IF (SELECT sp.item_code FROM seasonal_shop_purchases sp WHERE sp.membership_id=p_membership AND sp.reference_key=p_reference)<>p_item_code
   THEN RAISE EXCEPTION 'seasonal_shop_idempotency_conflict'; END IF;
  SELECT balance INTO v_balance FROM seasonal_shop_wallets WHERE membership_id=p_membership;
  RETURN QUERY SELECT COALESCE(v_balance,0),p_item_code,1;RETURN;
 END IF;
 SELECT c.token_cost,c.weekly_limit INTO v_cost,v_limit FROM seasonal_shop_catalog c
 JOIN item_definitions d ON d.code=c.item_code AND d.scope='seasonal' AND d.category IN('hero_skin','castle_skin')
 WHERE c.item_code=p_item_code AND c.enabled;
 IF NOT FOUND THEN RAISE EXCEPTION 'seasonal_shop_item_not_found'; END IF;
 IF EXISTS(SELECT 1 FROM season_inventory si WHERE si.membership_id=p_membership AND si.item_code=p_item_code) THEN
  RAISE EXCEPTION 'seasonal_item_already_owned';
 END IF;
 v_week:=date_trunc('week',now() AT TIME ZONE 'UTC')::date;
 IF (SELECT count(*) FROM seasonal_shop_purchases sp WHERE sp.membership_id=p_membership AND sp.item_code=p_item_code AND sp.week_start=v_week)>=v_limit THEN
  RAISE EXCEPTION 'seasonal_shop_weekly_limit';
 END IF;
 v_balance:=grant_seasonal_shop_tokens(p_membership,-v_cost,'seasonal_shop_purchase','shop:'||p_membership::text||':'||p_reference);
 INSERT INTO season_inventory(membership_id,item_code,quantity) VALUES(p_membership,p_item_code,1);
 INSERT INTO seasonal_shop_purchases(membership_id,item_code,reference_key,week_start,token_cost)
 VALUES(p_membership,p_item_code,p_reference,v_week,v_cost);
 RETURN QUERY SELECT v_balance,p_item_code,1;
END $$;

CREATE OR REPLACE FUNCTION list_seasonal_shop(p_membership uuid)
RETURNS TABLE(item_code text,name text,category text,metadata jsonb,token_cost integer,owned boolean)
LANGUAGE sql STABLE AS $$
 SELECT c.item_code,d.name,d.category,d.metadata,c.token_cost,
  EXISTS(SELECT 1 FROM season_inventory si WHERE si.membership_id=p_membership AND si.item_code=c.item_code)
 FROM seasonal_shop_catalog c JOIN item_definitions d ON d.code=c.item_code
 WHERE c.enabled ORDER BY d.category,c.token_cost,d.name
$$;
