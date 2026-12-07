-- RISE V2 completion pack: hospital, hideout, recurring quests, achievements and weekly competition.
-- All rewards and battle settlement remain server-authoritative and transactional.

CREATE TABLE IF NOT EXISTS telegram_webhook_updates (
 update_id bigint PRIMARY KEY,
 received_at timestamptz NOT NULL DEFAULT now()
);
ALTER TABLE telegram_webhook_updates
 ADD COLUMN IF NOT EXISTS processed boolean NOT NULL DEFAULT false,
 ADD COLUMN IF NOT EXISTS processed_at timestamptz;

CREATE TABLE IF NOT EXISTS weekly_competitive_scores (
 week_start date NOT NULL,
 membership_id uuid NOT NULL REFERENCES season_memberships(id) ON DELETE CASCADE,
 score bigint NOT NULL DEFAULT 0 CHECK(score>=0),
 battle_wins integer NOT NULL DEFAULT 0 CHECK(battle_wins>=0),
 kills bigint NOT NULL DEFAULT 0 CHECK(kills>=0),
 npc_captures integer NOT NULL DEFAULT 0 CHECK(npc_captures>=0),
 boss_damage bigint NOT NULL DEFAULT 0 CHECK(boss_damage>=0),
 marches integer NOT NULL DEFAULT 0 CHECK(marches>=0),
 updated_at timestamptz NOT NULL DEFAULT now(),
 PRIMARY KEY(week_start,membership_id)
);
CREATE INDEX IF NOT EXISTS weekly_competitive_scores_rank
 ON weekly_competitive_scores(week_start,score DESC,battle_wins DESC,kills DESC);

CREATE TABLE IF NOT EXISTS quest_definitions (
 code text PRIMARY KEY,
 period text NOT NULL CHECK(period IN('daily','weekly')),
 title text NOT NULL,
 description text NOT NULL,
 target_event text NOT NULL,
 target_amount bigint NOT NULL CHECK(target_amount>0),
 reward_gold bigint NOT NULL CHECK(reward_gold>=0),
 enabled boolean NOT NULL DEFAULT true
);
INSERT INTO quest_definitions(code,period,title,description,target_event,target_amount,reward_gold) VALUES
 ('daily_march','daily','پیشروی روزانه','یک لشکر به مقصد اعزام کن.','march_launched',1,30),
 ('daily_train','daily','آماده‌سازی نیرو','۱۰۰ سرباز آموزش بده.','troops_trained',100,40),
 ('daily_build','daily','سازندگی','یک ساختمان را ارتقا بده.','building_upgraded',1,35),
 ('daily_battle','daily','میدان نبرد','در یک نبرد پیروز شو.','battle_win',1,50),
 ('daily_boss','daily','ضربه به غول','حداقل یک بار به غول فصل ضربه بزن.','boss_hit',1,30),
 ('weekly_marches','weekly','فرمانده میدان','۱۰ لشکر اعزام کن.','march_launched',10,150),
 ('weekly_train','weekly','ارتش بزرگ','۱۰۰۰ سرباز آموزش بده.','troops_trained',1000,200),
 ('weekly_wins','weekly','پیروزی‌های پیاپی','در ۳ نبرد پیروز شو.','battle_win',3,250),
 ('weekly_capture','weekly','گسترش قلمرو','یک قبیله NPC را تصرف کن.','npc_capture',1,300),
 ('weekly_boss','weekly','شکارچی غول','۱۰۰۰۰ آسیب به غول فصل وارد کن.','boss_damage',10000,200)
ON CONFLICT(code) DO UPDATE SET
 period=EXCLUDED.period,title=EXCLUDED.title,description=EXCLUDED.description,
 target_event=EXCLUDED.target_event,target_amount=EXCLUDED.target_amount,
 reward_gold=EXCLUDED.reward_gold,enabled=true;

CREATE TABLE IF NOT EXISTS membership_quest_progress (
 membership_id uuid NOT NULL REFERENCES season_memberships(id) ON DELETE CASCADE,
 quest_code text NOT NULL REFERENCES quest_definitions(code),
 period_start date NOT NULL,
 progress bigint NOT NULL DEFAULT 0 CHECK(progress>=0),
 status text NOT NULL DEFAULT 'active' CHECK(status IN('active','completed','claimed')),
 completed_at timestamptz,
 claimed_at timestamptz,
 PRIMARY KEY(membership_id,quest_code,period_start)
);
CREATE INDEX IF NOT EXISTS membership_quest_current
 ON membership_quest_progress(membership_id,period_start,status);

CREATE TABLE IF NOT EXISTS achievement_definitions (
 code text PRIMARY KEY,
 title text NOT NULL,
 description text NOT NULL,
 target_event text NOT NULL,
 target_amount bigint NOT NULL CHECK(target_amount>0),
 reward_gold bigint NOT NULL CHECK(reward_gold>=0),
 enabled boolean NOT NULL DEFAULT true
);
INSERT INTO achievement_definitions(code,title,description,target_event,target_amount,reward_gold) VALUES
 ('first_battle','نخستین نبرد','اولین نبردت را انجام بده.','battle_win',1,100),
 ('warrior_10','جنگاور','در ۱۰ نبرد پیروز شو.','battle_win',10,300),
 ('marcher_50','فرمانده لشکر','۵۰ لشکر اعزام کن.','march_launched',50,250),
 ('trainer_5000','سازنده ارتش','۵۰۰۰ سرباز آموزش بده.','troops_trained',5000,500),
 ('conqueror_5','فاتح','۵ قبیله NPC را تصرف کن.','npc_capture',5,700),
 ('boss_hunter','غول‌شکن','۱۰۰۰۰۰ آسیب به غول فصل وارد کن.','boss_damage',100000,600)
ON CONFLICT(code) DO UPDATE SET
 title=EXCLUDED.title,description=EXCLUDED.description,target_event=EXCLUDED.target_event,
 target_amount=EXCLUDED.target_amount,reward_gold=EXCLUDED.reward_gold,enabled=true;

CREATE TABLE IF NOT EXISTS account_achievement_progress (
 account_id uuid NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
 achievement_code text NOT NULL REFERENCES achievement_definitions(code),
 progress bigint NOT NULL DEFAULT 0 CHECK(progress>=0),
 completed_at timestamptz,
 claimed_at timestamptz,
 PRIMARY KEY(account_id,achievement_code)
);
CREATE INDEX IF NOT EXISTS account_achievement_ready
 ON account_achievement_progress(account_id,completed_at,claimed_at);

CREATE OR REPLACE FUNCTION rise_event_amount(p_event text,p_payload jsonb,p_target text)
RETURNS bigint LANGUAGE plpgsql IMMUTABLE AS $$
DECLARE v bigint:=0;
BEGIN
 IF p_target='march_launched' AND p_event='march_launched' THEN RETURN 1; END IF;
 IF p_target='troops_trained' AND p_event='troops_trained' THEN
  RETURN GREATEST(0,COALESCE((p_payload->>'quantity')::bigint,0));
 END IF;
 IF p_target='building_upgraded' AND p_event='building_upgraded' THEN RETURN 1; END IF;
 IF p_target='battle_win' AND p_event IN('pvp_battle','npc_battle') AND COALESCE((p_payload->>'win')::boolean,false) THEN RETURN 1; END IF;
 IF p_target='npc_capture' AND p_event='npc_battle' AND COALESCE((p_payload->>'captured')::boolean,false) THEN RETURN 1; END IF;
 IF p_target='boss_hit' AND p_event='season_boss_hit' THEN RETURN 1; END IF;
 IF p_target='boss_damage' AND p_event='season_boss_hit' THEN RETURN GREATEST(0,COALESCE((p_payload->>'damage')::bigint,0)); END IF;
 RETURN v;
END $$;

CREATE OR REPLACE FUNCTION process_rise_domain_event()
RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE q record;v_amount bigint;v_period_start date;v_account uuid;v_week date;
 v_kills bigint:=0;v_score bigint:=0;v_wins integer:=0;v_captures integer:=0;v_damage bigint:=0;v_marches integer:=0;
BEGIN
 IF NEW.membership_id IS NULL THEN RETURN NEW; END IF;
 SELECT account_id INTO v_account FROM season_memberships WHERE id=NEW.membership_id;
 IF v_account IS NULL THEN RETURN NEW; END IF;
 v_week:=date_trunc('week',NEW.created_at AT TIME ZONE 'UTC')::date;

 FOR q IN SELECT * FROM quest_definitions WHERE enabled LOOP
  v_amount:=rise_event_amount(NEW.event_type,NEW.payload,q.target_event);
  IF v_amount<=0 THEN CONTINUE; END IF;
  v_period_start:=CASE WHEN q.period='daily' THEN (NEW.created_at AT TIME ZONE 'UTC')::date ELSE v_week END;
  INSERT INTO membership_quest_progress(membership_id,quest_code,period_start,progress,status)
  VALUES(NEW.membership_id,q.code,v_period_start,LEAST(q.target_amount,v_amount),
   CASE WHEN v_amount>=q.target_amount THEN 'completed' ELSE 'active' END)
  ON CONFLICT(membership_id,quest_code,period_start) DO UPDATE SET
   progress=LEAST(q.target_amount,membership_quest_progress.progress+EXCLUDED.progress),
   status=CASE WHEN membership_quest_progress.status='claimed' THEN 'claimed'
     WHEN membership_quest_progress.progress+EXCLUDED.progress>=q.target_amount THEN 'completed' ELSE 'active' END,
   completed_at=CASE WHEN membership_quest_progress.completed_at IS NOT NULL THEN membership_quest_progress.completed_at
     WHEN membership_quest_progress.progress+EXCLUDED.progress>=q.target_amount THEN NEW.created_at ELSE NULL END;
 END LOOP;

 FOR q IN SELECT * FROM achievement_definitions WHERE enabled LOOP
  v_amount:=rise_event_amount(NEW.event_type,NEW.payload,q.target_event);
  IF v_amount<=0 THEN CONTINUE; END IF;
  INSERT INTO account_achievement_progress(account_id,achievement_code,progress,completed_at)
  VALUES(v_account,q.code,LEAST(q.target_amount,v_amount),
   CASE WHEN v_amount>=q.target_amount THEN NEW.created_at ELSE NULL END)
  ON CONFLICT(account_id,achievement_code) DO UPDATE SET
   progress=LEAST(q.target_amount,account_achievement_progress.progress+EXCLUDED.progress),
   completed_at=COALESCE(account_achievement_progress.completed_at,
    CASE WHEN account_achievement_progress.progress+EXCLUDED.progress>=q.target_amount THEN NEW.created_at ELSE NULL END);
 END LOOP;

 IF NEW.event_type IN('pvp_battle','npc_battle') THEN
  v_kills:=COALESCE((SELECT sum(value::text::bigint) FROM jsonb_each(COALESCE(NEW.payload->'defenderLosses','{}'::jsonb))),0);
  IF COALESCE((NEW.payload->>'win')::boolean,false) THEN v_wins:=1;v_score:=100; END IF;
  IF NEW.event_type='npc_battle' AND COALESCE((NEW.payload->>'captured')::boolean,false) THEN v_captures:=1;v_score:=v_score+300; END IF;
  v_score:=v_score+LEAST(1000,v_kills);
 ELSIF NEW.event_type='march_launched' THEN v_marches:=1;v_score:=5;
 ELSIF NEW.event_type='season_boss_hit' THEN
  v_damage:=GREATEST(0,COALESCE((NEW.payload->>'damage')::bigint,0));
  v_score:=LEAST(1000,floor(v_damage/100)::bigint);
 END IF;
 IF v_score>0 OR v_wins>0 OR v_kills>0 OR v_captures>0 OR v_damage>0 OR v_marches>0 THEN
  INSERT INTO weekly_competitive_scores(week_start,membership_id,score,battle_wins,kills,npc_captures,boss_damage,marches)
  VALUES(v_week,NEW.membership_id,v_score,v_wins,v_kills,v_captures,v_damage,v_marches)
  ON CONFLICT(week_start,membership_id) DO UPDATE SET
   score=weekly_competitive_scores.score+EXCLUDED.score,
   battle_wins=weekly_competitive_scores.battle_wins+EXCLUDED.battle_wins,
   kills=weekly_competitive_scores.kills+EXCLUDED.kills,
   npc_captures=weekly_competitive_scores.npc_captures+EXCLUDED.npc_captures,
   boss_damage=weekly_competitive_scores.boss_damage+EXCLUDED.boss_damage,
   marches=weekly_competitive_scores.marches+EXCLUDED.marches,updated_at=now();
 END IF;
 RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS domain_events_rise_progress ON domain_events;
CREATE TRIGGER domain_events_rise_progress AFTER INSERT ON domain_events
 FOR EACH ROW EXECUTE FUNCTION process_rise_domain_event();

CREATE OR REPLACE FUNCTION current_rise_quest_period(p_period text)
RETURNS date LANGUAGE sql STABLE AS $$
 SELECT CASE WHEN p_period='daily' THEN (now() AT TIME ZONE 'UTC')::date
  WHEN p_period='weekly' THEN date_trunc('week',now() AT TIME ZONE 'UTC')::date
  ELSE NULL END
$$;

CREATE OR REPLACE FUNCTION list_rise_quests(p_membership uuid)
RETURNS TABLE(code text,period text,title text,description text,target_amount bigint,
 progress bigint,status text,reward_gold bigint,period_start date)
LANGUAGE plpgsql STABLE AS $$
BEGIN
 IF NOT EXISTS(SELECT 1 FROM season_memberships WHERE id=p_membership) THEN RAISE EXCEPTION 'membership_not_found'; END IF;
 RETURN QUERY
 SELECT d.code,d.period,d.title,d.description,d.target_amount,
  COALESCE(p.progress,0),COALESCE(p.status,'active'),d.reward_gold,current_rise_quest_period(d.period)
 FROM quest_definitions d
 LEFT JOIN membership_quest_progress p ON p.membership_id=p_membership AND p.quest_code=d.code
  AND p.period_start=current_rise_quest_period(d.period)
 WHERE d.enabled ORDER BY CASE d.period WHEN 'daily' THEN 0 ELSE 1 END,d.code;
END $$;

CREATE OR REPLACE FUNCTION claim_rise_quest(p_membership uuid,p_code text)
RETURNS TABLE(gold_balance bigint,reward_gold bigint)
LANGUAGE plpgsql AS $$
DECLARE v_account uuid;v_period text;v_period_start date;v_reward bigint;v_balance bigint;v_delta bigint;
BEGIN
 SELECT sm.account_id,d.period,d.reward_gold INTO v_account,v_period,v_reward
 FROM season_memberships sm CROSS JOIN quest_definitions d
 WHERE sm.id=p_membership AND d.code=p_code AND d.enabled FOR UPDATE OF sm;
 IF NOT FOUND THEN RAISE EXCEPTION 'quest_not_found'; END IF;
 v_period_start:=current_rise_quest_period(v_period);
 PERFORM 1 FROM membership_quest_progress WHERE membership_id=p_membership
  AND quest_code=p_code AND period_start=v_period_start AND status='completed' FOR UPDATE;
 IF NOT FOUND THEN
  IF EXISTS(SELECT 1 FROM membership_quest_progress WHERE membership_id=p_membership AND quest_code=p_code AND period_start=v_period_start AND status='claimed')
   THEN RAISE EXCEPTION 'quest_already_claimed'; END IF;
  RAISE EXCEPTION 'quest_not_completed';
 END IF;
 UPDATE membership_quest_progress SET status='claimed',claimed_at=now()
 WHERE membership_id=p_membership AND quest_code=p_code AND period_start=v_period_start;
 IF v_reward>0 THEN
  SELECT new_balance,applied_delta INTO v_balance,v_delta
  FROM change_account_gold(v_account,v_reward,'quest_reward','quest:'||p_membership::text||':'||p_code||':'||v_period_start::text);
 ELSE SELECT balance INTO v_balance FROM account_wallets WHERE account_id=v_account; END IF;
 RETURN QUERY SELECT v_balance,v_reward;
END $$;

CREATE OR REPLACE FUNCTION list_rise_achievements(p_account uuid)
RETURNS TABLE(code text,title text,description text,target_amount bigint,progress bigint,
 reward_gold bigint,completed_at timestamptz,claimed_at timestamptz)
LANGUAGE sql STABLE AS $$
 SELECT d.code,d.title,d.description,d.target_amount,COALESCE(p.progress,0),d.reward_gold,p.completed_at,p.claimed_at
 FROM achievement_definitions d LEFT JOIN account_achievement_progress p
 ON p.achievement_code=d.code AND p.account_id=p_account
 WHERE d.enabled ORDER BY d.code
$$;

CREATE OR REPLACE FUNCTION claim_rise_achievement(p_account uuid,p_code text)
RETURNS TABLE(gold_balance bigint,reward_gold bigint)
LANGUAGE plpgsql AS $$
DECLARE v_reward bigint;v_balance bigint;v_delta bigint;
BEGIN
 SELECT d.reward_gold INTO v_reward FROM achievement_definitions d
 JOIN account_achievement_progress p ON p.achievement_code=d.code AND p.account_id=p_account
 WHERE d.code=p_code AND d.enabled AND p.completed_at IS NOT NULL AND p.claimed_at IS NULL FOR UPDATE OF p;
 IF NOT FOUND THEN RAISE EXCEPTION 'achievement_not_claimable'; END IF;
 UPDATE account_achievement_progress SET claimed_at=now()
 WHERE account_id=p_account AND achievement_code=p_code AND claimed_at IS NULL;
 SELECT new_balance,applied_delta INTO v_balance,v_delta
 FROM change_account_gold(p_account,v_reward,'achievement_reward','achievement:'||p_account::text||':'||p_code);
 RETURN QUERY SELECT v_balance,v_reward;
END $$;

CREATE OR REPLACE FUNCTION start_troop_healing(
 p_membership uuid,p_troop_code text,p_quantity integer,p_idempotency_key text
) RETURNS TABLE(queue_id uuid,completes_at timestamptz)
LANGUAGE plpgsql AS $$
DECLARE v_level integer;v_wounded bigint;v_resources seasonal_resources%ROWTYPE;
 v_food bigint;v_duration integer;v_now timestamptz:=now();
BEGIN
 IF p_quantity NOT BETWEEN 1 AND 10000 OR length(trim(p_idempotency_key)) NOT BETWEEN 8 AND 128
 THEN RAISE EXCEPTION 'invalid_healing_request'; END IF;
 PERFORM 1 FROM season_memberships sm JOIN seasons s ON s.id=sm.season_id
 WHERE sm.id=p_membership AND s.status='active' AND s.starts_at<=v_now AND s.ends_at>v_now FOR UPDATE OF sm;
 IF NOT FOUND THEN RAISE EXCEPTION 'active_membership_required'; END IF;
 SELECT q.id,q.completes_at INTO queue_id,completes_at FROM seasonal_queues q
 WHERE q.membership_id=p_membership AND q.idempotency_key=p_idempotency_key;
 IF FOUND THEN
  IF (SELECT payload->>'troopCode' FROM seasonal_queues WHERE id=queue_id)<>p_troop_code
   OR (SELECT (payload->>'quantity')::integer FROM seasonal_queues WHERE id=queue_id)<>p_quantity
   THEN RAISE EXCEPTION 'idempotency_conflict'; END IF;
  RETURN NEXT;RETURN;
 END IF;
 SELECT level INTO v_level FROM seasonal_buildings WHERE membership_id=p_membership AND building_code='hospital' FOR UPDATE;
 IF COALESCE(v_level,0)<=0 THEN RAISE EXCEPTION 'hospital_required'; END IF;
 SELECT wounded INTO v_wounded FROM seasonal_troops WHERE membership_id=p_membership AND troop_code=p_troop_code FOR UPDATE;
 IF COALESCE(v_wounded,0)<p_quantity THEN RAISE EXCEPTION 'insufficient_wounded_troops'; END IF;
 IF EXISTS(SELECT 1 FROM seasonal_queues WHERE membership_id=p_membership AND queue_type='healing' AND status IN('queued','running')) THEN
  RAISE EXCEPTION 'healing_queue_busy';
 END IF;
 v_food:=p_quantity*20;
 SELECT * INTO v_resources FROM seasonal_resources WHERE membership_id=p_membership FOR UPDATE;
 IF v_resources.food<v_food THEN RAISE EXCEPTION 'insufficient_resources'; END IF;
 UPDATE seasonal_resources SET food=food-v_food,updated_at=v_now WHERE membership_id=p_membership;
 v_duration:=GREATEST(10,CEIL(p_quantity*20.0/(1+v_level*.15))::integer);
 INSERT INTO seasonal_queues(membership_id,queue_type,payload,starts_at,completes_at,status,idempotency_key)
 VALUES(p_membership,'healing',jsonb_build_object('troopCode',p_troop_code,'quantity',p_quantity),
  v_now,v_now+make_interval(secs=>v_duration),'running',p_idempotency_key)
 RETURNING id,seasonal_queues.completes_at INTO queue_id,completes_at;
 RETURN NEXT;
END $$;

CREATE OR REPLACE FUNCTION resolve_battle_action_with_recovery(
 p_attacker uuid,p_target_x integer,p_target_y integer,p_troops jsonb,
 p_action text,p_reference text,p_commander_code text DEFAULT NULL
) RETURNS jsonb LANGUAGE plpgsql AS $$
DECLARE v_result jsonb;v_target uuid;v_hideout integer:=0;v_fraction numeric:=0;
 v_loot jsonb;v_net jsonb;v_protected jsonb;v_code text;v_lost bigint;v_wounded bigint;
 v_battle uuid;v_attacker_account uuid;
BEGIN
 v_result:=resolve_battle_action(p_attacker,p_target_x,p_target_y,p_troops,p_action,p_reference,p_commander_code);
 IF v_result->>'status'<>'resolved' OR v_result->>'action'<>'attack' THEN RETURN v_result; END IF;
 v_battle:=NULLIF(v_result->>'battleId','')::uuid;
 SELECT defender_membership_id INTO v_target FROM battles WHERE id=v_battle;
 FOR v_code,v_lost IN SELECT key,value::text::bigint FROM jsonb_each(COALESCE(v_result->'attackerLosses','{}'::jsonb)) LOOP
  v_wounded:=floor(v_lost*.35)::bigint;
  IF v_wounded>0 THEN
   UPDATE seasonal_troops SET quantity=quantity+v_wounded,wounded=wounded+v_wounded,updated_at=now()
   WHERE membership_id=p_attacker AND troop_code=v_code;
  END IF;
 END LOOP;
 IF v_target IS NOT NULL THEN
  SELECT COALESCE(level,0) INTO v_hideout FROM seasonal_buildings
   WHERE membership_id=v_target AND building_code='hideout';
  v_fraction:=LEAST(.60,GREATEST(0,v_hideout)*.02);
  v_loot:=COALESCE(v_result->'loot','{}'::jsonb);
  v_protected:=jsonb_build_object(
   'food',floor(COALESCE((v_loot->>'food')::numeric,0)*v_fraction),
   'wood',floor(COALESCE((v_loot->>'wood')::numeric,0)*v_fraction),
   'stone',floor(COALESCE((v_loot->>'stone')::numeric,0)*v_fraction),
   'iron',floor(COALESCE((v_loot->>'iron')::numeric,0)*v_fraction));
  v_net:=jsonb_build_object(
   'food',GREATEST(0,COALESCE((v_loot->>'food')::bigint,0)-COALESCE((v_protected->>'food')::bigint,0)),
   'wood',GREATEST(0,COALESCE((v_loot->>'wood')::bigint,0)-COALESCE((v_protected->>'wood')::bigint,0)),
   'stone',GREATEST(0,COALESCE((v_loot->>'stone')::bigint,0)-COALESCE((v_protected->>'stone')::bigint,0)),
   'iron',GREATEST(0,COALESCE((v_loot->>'iron')::bigint,0)-COALESCE((v_protected->>'iron')::bigint,0)));
  UPDATE seasonal_resources SET
   food=food+COALESCE((v_protected->>'food')::bigint,0),
   wood=wood+COALESCE((v_protected->>'wood')::bigint,0),
   stone=stone+COALESCE((v_protected->>'stone')::bigint,0),
   iron=iron+COALESCE((v_protected->>'iron')::bigint,0),updated_at=now()
   WHERE membership_id=v_target;
  UPDATE seasonal_resources SET
   food=food-COALESCE((v_protected->>'food')::bigint,0),
   wood=wood-COALESCE((v_protected->>'wood')::bigint,0),
   stone=stone-COALESCE((v_protected->>'stone')::bigint,0),
   iron=iron-COALESCE((v_protected->>'iron')::bigint,0),updated_at=now()
   WHERE membership_id=p_attacker;
  FOR v_code,v_lost IN SELECT key,value::text::bigint FROM jsonb_each(COALESCE(v_result->'defenderLosses','{}'::jsonb)) LOOP
   v_wounded:=floor(v_lost*.35)::bigint;
   IF v_wounded>0 THEN
    UPDATE seasonal_troops SET quantity=quantity+v_wounded,wounded=wounded+v_wounded,updated_at=now()
    WHERE membership_id=v_target AND troop_code=v_code;
   END IF;
  END LOOP;
  v_result:=v_result||jsonb_build_object('loot',v_net,'protectedLoot',v_protected,
   'attackerWounded',35,'defenderWounded',35,'hideoutLevel',v_hideout);
  UPDATE battles SET result=v_result WHERE id=v_battle;
  UPDATE battle_reports SET report=v_result WHERE battle_id=v_battle AND owner_membership_id=p_attacker;
  UPDATE battle_reports SET report=report||jsonb_build_object('resourcesLost',v_net,'protectedLoot',v_protected)
   WHERE battle_id=v_battle AND owner_membership_id=v_target;
 END IF;
 RETURN v_result;
END $$;

CREATE OR REPLACE FUNCTION launch_season_boss_hit_with_recovery(p_membership uuid,p_commander_code text DEFAULT NULL)
RETURNS TABLE(damage bigint,total_damage bigint,total_hits integer,loss_fraction numeric,weak_class text,resist_class text)
LANGUAGE plpgsql AS $rise_boss_recovery$
DECLARE v_damage bigint;v_total_damage bigint;v_hits integer;v_loss numeric;v_weak text;v_resist text;
 v_report jsonb;v_code text;v_lost bigint;v_wounded bigint;
BEGIN
 SELECT * INTO v_damage,v_total_damage,v_hits,v_loss,v_weak,v_resist
 FROM launch_season_boss_hit(p_membership,p_commander_code);
 SELECT br.report INTO v_report FROM battle_reports br
 JOIN battles b ON b.id=br.battle_id
 WHERE br.owner_membership_id=p_membership AND b.battle_type='season_boss'
 ORDER BY br.created_at DESC,br.battle_id DESC LIMIT 1;
 FOR v_code,v_lost IN SELECT key,value::text::bigint FROM jsonb_each(COALESCE(v_report->'losses','{}'::jsonb)) LOOP
  v_wounded:=floor(v_lost*.35)::bigint;
  IF v_wounded>0 THEN
   UPDATE seasonal_troops SET quantity=quantity+v_wounded,wounded=wounded+v_wounded,updated_at=now()
   WHERE membership_id=p_membership AND troop_code=v_code;
  END IF;
 END LOOP;
 RETURN QUERY SELECT v_damage,v_total_damage,v_hits,v_loss,v_weak,v_resist;
END $rise_boss_recovery$;

CREATE OR REPLACE FUNCTION settle_due_queues(p_limit integer DEFAULT 100)
RETURNS integer LANGUAGE plpgsql AS $$
DECLARE q seasonal_queues%ROWTYPE;v_done integer:=0;v_code text;v_level integer;v_quantity bigint;
BEGIN
 FOR q IN SELECT * FROM seasonal_queues WHERE status='running' AND completes_at<=now()
 ORDER BY completes_at,id LIMIT LEAST(GREATEST(p_limit,1),500) FOR UPDATE SKIP LOCKED
 LOOP
  BEGIN
   IF q.queue_type='building' THEN
    v_code:=q.payload->>'buildingCode';v_level:=(q.payload->>'targetLevel')::integer;
    UPDATE seasonal_buildings SET level=v_level,updated_at=now()
     WHERE membership_id=q.membership_id AND building_code=v_code;
    IF NOT FOUND THEN RAISE EXCEPTION 'building_missing_at_settlement'; END IF;
    IF v_code='keep' AND v_level IN(10,20,30) THEN PERFORM grant_commander_token_for_keep_level(q.membership_id,v_level); END IF;
    INSERT INTO domain_events(membership_id,event_type,payload,idempotency_key)
     VALUES(q.membership_id,'building_upgraded',jsonb_build_object('buildingCode',v_code,'level',v_level),'queue-building:'||q.id::text)
     ON CONFLICT(idempotency_key) DO NOTHING;
   ELSIF q.queue_type='training' THEN
    v_code:=q.payload->>'troopCode';v_quantity:=(q.payload->>'quantity')::bigint;
    INSERT INTO seasonal_troops(membership_id,troop_code,quantity)
     VALUES(q.membership_id,v_code,v_quantity)
     ON CONFLICT(membership_id,troop_code) DO UPDATE SET quantity=seasonal_troops.quantity+EXCLUDED.quantity,updated_at=now();
    INSERT INTO domain_events(membership_id,event_type,payload,idempotency_key)
     VALUES(q.membership_id,'troops_trained',jsonb_build_object('troopCode',v_code,'quantity',v_quantity),'queue-training:'||q.id::text)
     ON CONFLICT(idempotency_key) DO NOTHING;
   ELSIF q.queue_type='healing' THEN
    v_code:=q.payload->>'troopCode';v_quantity:=(q.payload->>'quantity')::bigint;
    UPDATE seasonal_troops SET wounded=GREATEST(0,wounded-v_quantity),updated_at=now()
     WHERE membership_id=q.membership_id AND troop_code=v_code AND wounded>=v_quantity;
    IF NOT FOUND THEN RAISE EXCEPTION 'wounded_troops_changed'; END IF;
    INSERT INTO domain_events(membership_id,event_type,payload,idempotency_key)
     VALUES(q.membership_id,'troops_healed',jsonb_build_object('troopCode',v_code,'quantity',v_quantity),'queue-healing:'||q.id::text)
     ON CONFLICT(idempotency_key) DO NOTHING;
   END IF;
   UPDATE seasonal_queues SET status='completed' WHERE id=q.id;
   v_done:=v_done+1;
  EXCEPTION WHEN OTHERS THEN
   UPDATE seasonal_queues SET status='failed',failure_code=SQLSTATE WHERE id=q.id;
  END;
 END LOOP;
 RETURN v_done;
END $$;

CREATE UNIQUE INDEX IF NOT EXISTS one_active_healing_queue ON seasonal_queues(membership_id)
 WHERE queue_type='healing' AND status IN('queued','running');

CREATE OR REPLACE FUNCTION settle_due_marches(p_limit integer DEFAULT 50)
RETURNS integer LANGUAGE plpgsql AS $$
DECLARE m marches%ROWTYPE;v_code text;v_count bigint;v_result jsonb;v_done integer:=0;
BEGIN
 FOR m IN SELECT * FROM marches WHERE status='marching' AND arrives_at<=now()
  ORDER BY arrives_at,id LIMIT LEAST(GREATEST(p_limit,1),200) FOR UPDATE SKIP LOCKED
 LOOP
  BEGIN
   BEGIN
    FOR v_code,v_count IN SELECT key,value::text::bigint FROM jsonb_each(m.troops) LOOP
     INSERT INTO seasonal_troops(membership_id,troop_code,quantity)
     VALUES(m.membership_id,v_code,v_count)
     ON CONFLICT(membership_id,troop_code) DO UPDATE
      SET quantity=seasonal_troops.quantity+EXCLUDED.quantity,updated_at=now();
    END LOOP;
    v_result:=resolve_battle_action_with_recovery(m.membership_id,m.target_x,m.target_y,m.troops,'attack',
      'march:'||m.id::text,m.commander_code);
    UPDATE marches SET status='completed',result=v_result,processed_at=now() WHERE id=m.id;
    INSERT INTO domain_events(membership_id,event_type,payload,idempotency_key)
    VALUES(m.membership_id,'march_resolved',jsonb_build_object('marchId',m.id,'result',v_result),
      'march-resolved:'||m.id::text) ON CONFLICT(idempotency_key) DO NOTHING;
   EXCEPTION WHEN OTHERS THEN
    FOR v_code,v_count IN SELECT key,value::text::bigint FROM jsonb_each(m.troops) LOOP
     INSERT INTO seasonal_troops(membership_id,troop_code,quantity)
     VALUES(m.membership_id,v_code,v_count)
     ON CONFLICT(membership_id,troop_code) DO UPDATE
      SET quantity=seasonal_troops.quantity+EXCLUDED.quantity,updated_at=now();
    END LOOP;
    UPDATE marches SET status='cancelled',result=jsonb_build_object('status','failed','errorCode',SQLSTATE),processed_at=now()
     WHERE id=m.id;
   END;
   v_done:=v_done+1;
  END;
 END LOOP;
 RETURN v_done;
END $$;

CREATE OR REPLACE FUNCTION list_weekly_leaderboard(p_world uuid,p_season uuid,p_week date,p_limit integer DEFAULT 100)
RETURNS TABLE(rank integer,membership_id uuid,display_name text,score bigint,battle_wins integer,
 kills bigint,npc_captures integer,boss_damage bigint,marches integer)
LANGUAGE sql STABLE AS $$
 SELECT row_number() OVER(ORDER BY w.score DESC,w.battle_wins DESC,w.kills DESC,sm.joined_at,sm.id)::integer,
  w.membership_id,sm.display_name,w.score,w.battle_wins,w.kills,w.npc_captures,w.boss_damage,w.marches
 FROM weekly_competitive_scores w JOIN season_memberships sm ON sm.id=w.membership_id
 WHERE sm.world_id=p_world AND sm.season_id=p_season AND w.week_start=p_week
 ORDER BY w.score DESC,w.battle_wins DESC,w.kills DESC,sm.joined_at,sm.id
 LIMIT GREATEST(1,LEAST(100,p_limit))
$$;

CREATE OR REPLACE FUNCTION set_seasonal_clan_member_role(p_leader uuid,p_target uuid,p_role text)
RETURNS boolean LANGUAGE plpgsql AS $rise_clan_role$
DECLARE v_clan uuid;
BEGIN
 IF p_role NOT IN('member','officer') THEN RAISE EXCEPTION 'invalid_clan_role'; END IF;
 SELECT id INTO v_clan FROM seasonal_clans WHERE leader_membership_id=p_leader FOR UPDATE;
 IF NOT FOUND THEN RAISE EXCEPTION 'clan_leader_required'; END IF;
 IF p_target=p_leader THEN RAISE EXCEPTION 'cannot_change_leader_role'; END IF;
 UPDATE seasonal_clan_members SET role=p_role
 WHERE clan_id=v_clan AND membership_id=p_target AND role<>'leader';
 IF NOT FOUND THEN RAISE EXCEPTION 'clan_member_not_found'; END IF;
 RETURN true;
END $rise_clan_role$;
