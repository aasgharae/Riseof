DO $$
DECLARE
  v_now timestamptz:=clock_timestamp();
  v_world uuid; v_season uuid; v_account uuid; v_member uuid;
  v_sites integer; v_site uuid; v_result jsonb; v_before bigint; v_after bigint;
  v_camp uuid; v_stats jsonb; v_food bigint; v_x integer; v_y integer;
BEGIN
  INSERT INTO worlds(slug,name) VALUES('field-ops-ci-'||substr(gen_random_uuid()::text,1,8),'Field Ops CI') RETURNING id INTO v_world;
  INSERT INTO seasons(world_id,season_number,status,starts_at,ends_at)
    VALUES(v_world,1,'active',v_now-interval '1 day',v_now+interval '44 days') RETURNING id INTO v_season;
  INSERT INTO accounts(telegram_id,first_name)
    VALUES((floor(random()*900000000000000)::bigint+100000000000000)::text,'Field Ops CI') RETURNING id INTO v_account;
  INSERT INTO account_wallets(account_id,gold) VALUES(v_account,0) ON CONFLICT(account_id) DO NOTHING;
  INSERT INTO season_memberships(account_id,world_id,season_id,display_name,x,y,is_npc)
    VALUES(v_account,v_world,v_season,'Field Ops Player',304,304,false) RETURNING id INTO v_member;
  INSERT INTO seasonal_resources(membership_id,food,wood,stone,iron) VALUES(v_member,100,100,100,100);
  INSERT INTO seasonal_buildings(membership_id,building_code,level) VALUES(v_member,'muster',10);
  INSERT INTO seasonal_troops(membership_id,troop_code,quantity,wounded) VALUES(v_member,'swordsman',1200,0);

  IF ensure_seasonal_map_sites(v_season)<0 THEN RAISE EXCEPTION 'site_seed_returned_invalid_count'; END IF;
  SELECT count(*)::integer INTO v_sites FROM seasonal_map_sites WHERE season_id=v_season;
  IF v_sites<>30 THEN RAISE EXCEPTION 'expected_30_persistent_sites_got_%',v_sites; END IF;

  SELECT x,y INTO v_x,v_y FROM (
    SELECT gx AS x,gy AS y FROM generate_series(20,780,20) gx CROSS JOIN generate_series(20,540,20) gy
  ) p WHERE NOT EXISTS(SELECT 1 FROM seasonal_map_sites s WHERE s.season_id=v_season AND sqrt(power(s.x-p.x,2)+power(s.y-p.y,2))<8)
    AND NOT EXISTS(SELECT 1 FROM season_memberships sm WHERE sm.season_id=v_season AND sqrt(power(sm.x-p.x,2)+power(sm.y-p.y,2))<8)
  ORDER BY x,y LIMIT 1;
  SELECT quantity INTO v_before FROM seasonal_troops WHERE membership_id=v_member AND troop_code='swordsman';
  v_result:=deploy_seasonal_field_camp(v_member,v_x,v_y,'{"swordsman":100}'::jsonb,'lagerta','camp','field-ci-camp-0001');
  v_camp:=(v_result->>'campId')::uuid;
  IF v_result->>'status'<>'deploying' THEN RAISE EXCEPTION 'camp_did_not_enter_deploying_state: %',v_result; END IF;
  UPDATE seasonal_field_camps SET arrives_at=now()-interval '1 second' WHERE id=v_camp;
  PERFORM settle_due_field_camp_returns(10);
  SELECT quantity INTO v_after FROM seasonal_troops WHERE membership_id=v_member AND troop_code='swordsman';
  IF v_before-v_after<>100 THEN RAISE EXCEPTION 'camp_did_not_reserve_troops'; END IF;
  v_stats:=get_seasonal_progress(v_member);
  IF (v_stats->>'campCount')::integer<>1 THEN RAISE EXCEPTION 'server_camp_progress_not_counted: %',v_stats; END IF;

  v_result:=recall_seasonal_field_camp(v_member,v_camp);
  IF v_result->>'status'<>'returning' THEN RAISE EXCEPTION 'camp_recall_failed: %',v_result; END IF;
  UPDATE seasonal_field_camps SET returning_at=now()-interval '1 second' WHERE id=v_camp;
  PERFORM settle_due_field_camp_returns(10);
  SELECT quantity INTO v_after FROM seasonal_troops WHERE membership_id=v_member AND troop_code='swordsman';
  IF v_after<>v_before THEN RAISE EXCEPTION 'camp_recall_did_not_restore_troops'; END IF;

  SELECT id INTO v_site FROM seasonal_map_sites WHERE season_id=v_season ORDER BY site_no LIMIT 1;
  v_result:=loot_seasonal_map_site(v_member,v_site,'{"swordsman":500}'::jsonb,'field-ci-site-0001');
  IF COALESCE((v_result->>'win')::boolean,false) IS NOT TRUE THEN RAISE EXCEPTION 'expected_site_victory: %',v_result; END IF;
  IF NOT EXISTS(SELECT 1 FROM seasonal_site_actions WHERE membership_id=v_member AND request_id='field-ci-site-0001') THEN
    RAISE EXCEPTION 'site_action_not_persisted';
  END IF;
  v_result:=loot_seasonal_map_site(v_member,v_site,'{"swordsman":500}'::jsonb,'field-ci-site-0001');
  IF COALESCE((v_result->>'replayed')::boolean,false) IS NOT TRUE THEN RAISE EXCEPTION 'site_retry_not_idempotent: %',v_result; END IF;
  SELECT food INTO v_food FROM seasonal_resources WHERE membership_id=v_member;
  IF v_food<=100 THEN RAISE EXCEPTION 'site_loot_not_paid_to_server_resources'; END IF;
  v_stats:=get_seasonal_progress(v_member);
  IF (v_stats->>'sites')::integer<>1 THEN RAISE EXCEPTION 'server_site_progress_not_counted: %',v_stats; END IF;
END $$;
