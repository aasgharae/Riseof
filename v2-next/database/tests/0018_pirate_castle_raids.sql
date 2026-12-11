DO $$
DECLARE v_now timestamptz:=clock_timestamp();v_world uuid;v_season uuid;v_account uuid;v_member uuid;
 v_created integer;v_settled integer;v_raid uuid;v_qty bigint;v_wounded bigint;v_gold bigint;
BEGIN
 INSERT INTO worlds(slug,name) VALUES('pirate-raid-ci-'||substr(gen_random_uuid()::text,1,8),'Pirate Raid CI') RETURNING id INTO v_world;
 INSERT INTO seasons(world_id,season_number,status,starts_at,ends_at) VALUES(v_world,1,'active',v_now-interval '42 days',v_now+interval '3 days') RETURNING id INTO v_season;
 INSERT INTO accounts(telegram_id,first_name) VALUES((floor(random()*900000000000000)::bigint+100000000000000)::text,'Pirate Raid CI') RETURNING id INTO v_account;
 INSERT INTO season_memberships(account_id,world_id,season_id,display_name,x,y,is_npc) VALUES(v_account,v_world,v_season,'Raid Defender',301,301,false) RETURNING id INTO v_member;
 INSERT INTO seasonal_resources(membership_id) VALUES(v_member);
 INSERT INTO seasonal_troops(membership_id,troop_code,quantity,wounded) VALUES(v_member,'swordsman',100,0);
 PERFORM ensure_pirate_invasion(v_season);
 v_created:=dispatch_pirate_castle_raids(100);
 IF v_created<>1 THEN RAISE EXCEPTION 'expected_one_pirate_raid_created_%',v_created; END IF;
 SELECT id INTO v_raid FROM pirate_castle_raids WHERE membership_id=v_member AND season_id=v_season;
 UPDATE pirate_castle_raids SET warning_until=now()-interval '1 second' WHERE id=v_raid;
 v_settled:=settle_due_pirate_castle_raids(100);
 IF v_settled<>1 THEN RAISE EXCEPTION 'expected_one_pirate_raid_settled_%',v_settled; END IF;
 SELECT quantity,wounded INTO v_qty,v_wounded FROM seasonal_troops WHERE membership_id=v_member AND troop_code='swordsman';
 IF v_qty>=100 OR v_wounded<1 THEN RAISE EXCEPTION 'raid_did_not_apply_wounded_casualties'; END IF;
 SELECT gold INTO v_gold FROM account_wallets WHERE account_id=v_account;
 IF COALESCE(v_gold,0)<>0 THEN RAISE EXCEPTION 'pirates_must_not_steal_gold'; END IF;
 IF (SELECT food FROM seasonal_resources WHERE membership_id=v_member)<>100000 THEN RAISE EXCEPTION 'pirates_must_not_steal_resources'; END IF;
 IF dispatch_pirate_castle_raids(100)<>0 THEN RAISE EXCEPTION 'duplicate_daily_raid_created'; END IF;
END $$;
