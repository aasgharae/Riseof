DO $$
DECLARE
  v_now timestamptz:=clock_timestamp();
  v_world uuid; v_season uuid; v_account uuid; v_member uuid;
  v_site uuid; v_site2 uuid; v_result jsonb; v_energy integer;
  v_before bigint; v_after bigint;
BEGIN
  INSERT INTO worlds(slug,name) VALUES('site-energy-'||substr(gen_random_uuid()::text,1,8),'Site Energy CI') RETURNING id INTO v_world;
  INSERT INTO seasons(world_id,season_number,status,starts_at,ends_at)
    VALUES(v_world,1,'active',v_now-interval '1 day',v_now+interval '44 days') RETURNING id INTO v_season;
  INSERT INTO accounts(telegram_id,first_name)
    VALUES((floor(random()*900000000000000)::bigint+100000000000000)::text,'Site Energy CI') RETURNING id INTO v_account;
  INSERT INTO account_wallets(account_id,gold) VALUES(v_account,0) ON CONFLICT(account_id) DO NOTHING;
  INSERT INTO season_memberships(account_id,world_id,season_id,display_name,x,y,is_npc)
    VALUES(v_account,v_world,v_season,'Site Energy Player',304,304,false) RETURNING id INTO v_member;
  INSERT INTO seasonal_resources(membership_id,food,wood,stone,iron) VALUES(v_member,100,100,100,100);
  INSERT INTO seasonal_troops(membership_id,troop_code,quantity,wounded) VALUES(v_member,'swordsman',1200,0);
  PERFORM ensure_seasonal_map_sites(v_season);
  SELECT id INTO v_site FROM seasonal_map_sites WHERE season_id=v_season ORDER BY site_no LIMIT 1;
  SELECT id INTO v_site2 FROM seasonal_map_sites WHERE season_id=v_season ORDER BY site_no DESC LIMIT 1;

  SELECT quantity INTO v_before FROM seasonal_troops WHERE membership_id=v_member AND troop_code='swordsman';
  v_result:=loot_seasonal_map_site(v_member,v_site,'{"swordsman":500}'::jsonb,'site-energy-0001');
  IF COALESCE((v_result->>'win')::boolean,false) IS NOT TRUE THEN RAISE EXCEPTION 'expected_site_victory: %',v_result; END IF;
  SELECT energy INTO v_energy FROM seasonal_energy WHERE membership_id=v_member;
  IF v_energy<>95 THEN RAISE EXCEPTION 'site_loot_energy_not_charged: %',v_energy; END IF;

  v_result:=loot_seasonal_map_site(v_member,v_site,'{"swordsman":500}'::jsonb,'site-energy-0001');
  IF COALESCE((v_result->>'replayed')::boolean,false) IS NOT TRUE THEN RAISE EXCEPTION 'site_retry_not_idempotent: %',v_result; END IF;
  SELECT energy INTO v_energy FROM seasonal_energy WHERE membership_id=v_member;
  IF v_energy<>95 THEN RAISE EXCEPTION 'site_retry_charged_energy_twice: %',v_energy; END IF;

  BEGIN
    PERFORM loot_seasonal_map_site(v_member,v_site2,'{"swordsman":500}'::jsonb,'site-energy-0001');
    RAISE EXCEPTION 'site_idempotency_payload_reuse_was_accepted';
  EXCEPTION WHEN raise_exception THEN
    IF SQLERRM='site_idempotency_payload_reuse_was_accepted' THEN RAISE; END IF;
    IF SQLERRM<>'idempotency_key_reused' THEN RAISE; END IF;
  END;

  UPDATE seasonal_energy SET energy=0 WHERE membership_id=v_member;
  SELECT quantity INTO v_before FROM seasonal_troops WHERE membership_id=v_member AND troop_code='swordsman';
  BEGIN
    PERFORM loot_seasonal_map_site(v_member,v_site2,'{"swordsman":100}'::jsonb,'site-energy-0002');
    RAISE EXCEPTION 'site_loot_without_energy_was_accepted';
  EXCEPTION WHEN raise_exception THEN
    IF SQLERRM='site_loot_without_energy_was_accepted' THEN RAISE; END IF;
    IF SQLERRM<>'insufficient_energy' THEN RAISE; END IF;
  END;
  SELECT quantity INTO v_after FROM seasonal_troops WHERE membership_id=v_member AND troop_code='swordsman';
  IF v_after<>v_before THEN RAISE EXCEPTION 'failed_site_loot_consumed_troops'; END IF;
END $$;
