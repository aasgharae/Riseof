DO $$
DECLARE
  v_now timestamptz:=clock_timestamp();
  v_world uuid; v_season uuid; v_account uuid; v_member uuid;
  v_x integer; v_y integer; v_result jsonb; v_camp uuid; v_energy integer;
  v_before bigint; v_after bigint;
BEGIN
  INSERT INTO worlds(slug,name) VALUES('field-hardening-'||substr(gen_random_uuid()::text,1,8),'Field Hardening CI') RETURNING id INTO v_world;
  INSERT INTO seasons(world_id,season_number,status,starts_at,ends_at)
    VALUES(v_world,1,'active',v_now-interval '1 day',v_now+interval '44 days') RETURNING id INTO v_season;
  INSERT INTO accounts(telegram_id,first_name)
    VALUES((floor(random()*900000000000000)::bigint+100000000000000)::text,'Field Hardening CI') RETURNING id INTO v_account;
  INSERT INTO account_wallets(account_id,gold) VALUES(v_account,0) ON CONFLICT(account_id) DO NOTHING;
  INSERT INTO season_memberships(account_id,world_id,season_id,display_name,x,y,is_npc)
    VALUES(v_account,v_world,v_season,'Field Hardening Player',304,304,false) RETURNING id INTO v_member;
  INSERT INTO seasonal_resources(membership_id,food,wood,stone,iron) VALUES(v_member,100,100,100,100);
  INSERT INTO seasonal_buildings(membership_id,building_code,level) VALUES(v_member,'muster',10);
  INSERT INTO seasonal_troops(membership_id,troop_code,quantity,wounded) VALUES(v_member,'swordsman',1200,0);

  SELECT gx,gy INTO v_x,v_y FROM generate_series(20,780,20) gx
    CROSS JOIN generate_series(20,540,20) gy
    WHERE NOT EXISTS(SELECT 1 FROM seasonal_map_sites s WHERE s.season_id=v_season
      AND sqrt(power(s.x-gx,2)+power(s.y-gy,2))<8)
    ORDER BY gx,gy LIMIT 1;

  SELECT quantity INTO v_before FROM seasonal_troops
    WHERE membership_id=v_member AND troop_code='swordsman';
  v_result:=deploy_seasonal_field_camp(v_member,v_x,v_y,'{"swordsman":100}'::jsonb,
    'lagerta','camp','field-hardening-0001');
  v_camp:=(v_result->>'campId')::uuid;
  IF v_result->>'status'<>'deploying' THEN RAISE EXCEPTION 'camp_not_deploying: %',v_result; END IF;
  SELECT energy INTO v_energy FROM seasonal_energy WHERE membership_id=v_member;
  IF v_energy<>95 THEN RAISE EXCEPTION 'camp_deploy_energy_not_charged: %',v_energy; END IF;

  v_result:=deploy_seasonal_field_camp(v_member,v_x,v_y,'{"swordsman":100}'::jsonb,
    'lagerta','camp','field-hardening-0001');
  IF COALESCE((v_result->>'replayed')::boolean,false) IS NOT TRUE THEN
    RAISE EXCEPTION 'camp_deploy_retry_not_idempotent: %',v_result;
  END IF;
  SELECT energy INTO v_energy FROM seasonal_energy WHERE membership_id=v_member;
  IF v_energy<>95 THEN RAISE EXCEPTION 'camp_retry_charged_energy_twice: %',v_energy; END IF;

  BEGIN
    PERFORM deploy_seasonal_field_camp(v_member,v_x+20,v_y,'{"swordsman":100}'::jsonb,
      'lagerta','field','field-hardening-0001');
    RAISE EXCEPTION 'idempotency_payload_reuse_was_accepted';
  EXCEPTION WHEN raise_exception THEN
    IF SQLERRM='idempotency_payload_reuse_was_accepted' THEN RAISE; END IF;
    IF SQLERRM<>'idempotency_key_reused' THEN RAISE; END IF;
  END;

  UPDATE seasonal_field_camps SET arrives_at=now()-interval '1 second' WHERE id=v_camp;
  PERFORM settle_due_field_camp_returns(10);
  SELECT quantity INTO v_before FROM seasonal_troops
    WHERE membership_id=v_member AND troop_code='swordsman';
  BEGIN
    PERFORM deploy_seasonal_field_camp(v_member,v_x+20,v_y,'{"swordsman":100}'::jsonb,
      'lagerta','field','field-hardening-0002');
    RAISE EXCEPTION 'commander_reuse_was_accepted';
  EXCEPTION WHEN raise_exception THEN
    IF SQLERRM='commander_reuse_was_accepted' THEN RAISE; END IF;
    IF SQLERRM<>'commander_busy' THEN RAISE; END IF;
  END;
  SELECT quantity INTO v_after FROM seasonal_troops
    WHERE membership_id=v_member AND troop_code='swordsman';
  IF v_after<>v_before THEN RAISE EXCEPTION 'failed_camp_deploy_consumed_troops'; END IF;
  SELECT energy INTO v_energy FROM seasonal_energy WHERE membership_id=v_member;
  IF v_energy<>95 THEN RAISE EXCEPTION 'failed_camp_deploy_consumed_energy: %',v_energy; END IF;
END $$;
