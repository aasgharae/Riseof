DO $$
DECLARE
  v_now timestamptz:=clock_timestamp();
  v_world uuid; v_season uuid; v_account uuid; v_member uuid;
  v_stats jsonb;
BEGIN
  INSERT INTO worlds(slug,name)
    VALUES('progress-ci-'||substr(gen_random_uuid()::text,1,8),'Progress CI') RETURNING id INTO v_world;
  INSERT INTO seasons(world_id,season_number,status,starts_at,ends_at)
    VALUES(v_world,1,'active',v_now-interval '1 day',v_now+interval '44 days') RETURNING id INTO v_season;
  INSERT INTO accounts(telegram_id,first_name)
    VALUES((floor(random()*900000000000000)::bigint+100000000000000)::text,'Progress CI') RETURNING id INTO v_account;
  INSERT INTO account_wallets(account_id,gold) VALUES(v_account,321) ON CONFLICT(account_id) DO UPDATE SET gold=EXCLUDED.gold;
  INSERT INTO season_memberships(account_id,world_id,season_id,display_name,x,y,is_npc)
    VALUES(v_account,v_world,v_season,'Progress Player',303,303,false) RETURNING id INTO v_member;
  INSERT INTO seasonal_resources(membership_id,food,wood,stone,iron)
    VALUES(v_member,100,200,300,400);
  INSERT INTO seasonal_buildings(membership_id,building_code,level)
    VALUES(v_member,'keep',5),(v_member,'wall',3),(v_member,'hideout',2),(v_member,'hospital',4);
  INSERT INTO seasonal_troops(membership_id,troop_code,quantity,wounded)
    VALUES(v_member,'swordsman',12,2),(v_member,'spy',3,0);
  INSERT INTO seasonal_queues(membership_id,queue_type,payload,status,idempotency_key,starts_at,completes_at,settled_at)
    VALUES
      (v_member,'training',jsonb_build_object('troopCode','swordsman','quantity',20),'completed','progress-train-001',v_now-interval '2 hours',v_now-interval '1 hour',v_now-interval '1 hour'),
      (v_member,'building',jsonb_build_object('buildingCode','wall','targetLevel',3),'completed','progress-build-001',v_now-interval '2 hours',v_now-interval '1 hour',v_now-interval '1 hour'),
      (v_member,'healing',jsonb_build_object('troopCode','swordsman','quantity',7),'completed','progress-heal-001',v_now-interval '2 hours',v_now-interval '1 hour',v_now-interval '1 hour');
  INSERT INTO battle_reports(season_id,attacker_membership_id,npc_settlement_id,outcome,report)
    VALUES(v_season,v_member,gen_random_uuid(),'attacker_win',
      jsonb_build_object('attackerDead',jsonb_build_object('swordsman',2),'defenderDead',jsonb_build_object('archer',9)));
  INSERT INTO seasonal_commanders(membership_id,commander_code,level,is_unlocked,is_active)
    SELECT v_member,code,1,true,false FROM commander_catalog ORDER BY code LIMIT 1
    ON CONFLICT(membership_id,commander_code) DO UPDATE SET is_unlocked=true;
  v_stats:=get_seasonal_progress(v_member);
  IF (v_stats->>'trained')::bigint<>20 THEN RAISE EXCEPTION 'server_progress_training_wrong: %',v_stats; END IF;
  IF (v_stats->>'upgraded')::bigint<>1 THEN RAISE EXCEPTION 'server_progress_upgrades_wrong: %',v_stats; END IF;
  IF (v_stats->>'healed')::bigint<>7 THEN RAISE EXCEPTION 'server_progress_healing_wrong: %',v_stats; END IF;
  IF (v_stats->>'won')::bigint<>1 OR (v_stats->>'kills')::bigint<>9 THEN RAISE EXCEPTION 'server_progress_battle_wrong: %',v_stats; END IF;
  IF (v_stats->>'power')::bigint<=0 OR (v_stats->>'armyCount')::bigint<>13 THEN RAISE EXCEPTION 'server_progress_army_wrong: %',v_stats; END IF;
  IF (v_stats->>'goldStock')::bigint<>321 OR (v_stats->>'resourceStock')::bigint<>1000 THEN RAISE EXCEPTION 'server_progress_economy_wrong: %',v_stats; END IF;
  IF (v_stats->>'keepLevel')::integer<>5 OR (v_stats->>'wallLevel')::integer<>3 THEN RAISE EXCEPTION 'server_progress_buildings_wrong: %',v_stats; END IF;
END $$;
