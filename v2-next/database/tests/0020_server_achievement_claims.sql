DO $$
DECLARE
  v_now timestamptz:=clock_timestamp();
  v_world uuid; v_season uuid; v_account uuid; v_member uuid;
  v_result jsonb; v_stats jsonb; v_gold bigint; v_food bigint; v_iron bigint;
BEGIN
  INSERT INTO worlds(slug,name)
    VALUES('achievement-ci-'||substr(gen_random_uuid()::text,1,8),'Achievement CI') RETURNING id INTO v_world;
  INSERT INTO seasons(world_id,season_number,status,starts_at,ends_at)
    VALUES(v_world,1,'active',v_now-interval '1 day',v_now+interval '44 days') RETURNING id INTO v_season;
  INSERT INTO accounts(telegram_id,first_name)
    VALUES((floor(random()*900000000000000)::bigint+100000000000000)::text,'Achievement CI') RETURNING id INTO v_account;
  INSERT INTO account_wallets(account_id,gold) VALUES(v_account,0) ON CONFLICT(account_id) DO UPDATE SET gold=0;
  INSERT INTO season_memberships(account_id,world_id,season_id,display_name,x,y,is_npc)
    VALUES(v_account,v_world,v_season,'Achievement Player',304,304,false) RETURNING id INTO v_member;
  INSERT INTO seasonal_resources(membership_id,food,wood,stone,iron)
    VALUES(v_member,100,100,100,100);
  INSERT INTO seasonal_buildings(membership_id,building_code,level) VALUES(v_member,'keep',5);

  v_result:=claim_seasonal_achievement(v_member,'keepLevel',0);
  IF COALESCE((v_result->>'ok')::boolean,false) IS NOT TRUE OR (v_result#>>'{reward,gold}')::bigint<>150 THEN
    RAISE EXCEPTION 'achievement_reward_result_wrong: %',v_result;
  END IF;
  v_stats:=get_seasonal_achievement_tiers(v_member);
  IF (v_stats->>'keepLevel')::integer<>1 THEN RAISE EXCEPTION 'achievement_tier_not_persisted: %',v_stats; END IF;

  UPDATE seasonal_buildings SET level=10 WHERE membership_id=v_member AND building_code='keep';
  v_result:=claim_seasonal_achievement(v_member,'keepLevel',0);
  IF COALESCE((v_result->>'alreadyClaimed')::boolean,false) IS NOT TRUE THEN
    RAISE EXCEPTION 'achievement_duplicate_claim_not_idempotent: %',v_result;
  END IF;
  SELECT gold INTO v_gold FROM account_wallets WHERE account_id=v_account;
  SELECT food,iron INTO v_food,v_iron FROM seasonal_resources WHERE membership_id=v_member;
  IF v_gold<>150 OR v_food<>800 OR v_iron<>350 THEN
    RAISE EXCEPTION 'achievement_retry_paid_next_tier: gold %, food %, iron %',v_gold,v_food,v_iron;
  END IF;

  v_result:=claim_seasonal_achievement(v_member,'keepLevel',1);
  IF COALESCE((v_result->>'ok')::boolean,false) IS NOT TRUE OR (v_result#>>'{reward,gold}')::bigint<>400 THEN
    RAISE EXCEPTION 'achievement_second_tier_claim_failed: %',v_result;
  END IF;
  SELECT gold INTO v_gold FROM account_wallets WHERE account_id=v_account;
  SELECT food,iron INTO v_food,v_iron FROM seasonal_resources WHERE membership_id=v_member;
  IF v_gold<>550 OR v_food<>2200 OR v_iron<>850 THEN
    RAISE EXCEPTION 'achievement_second_tier_reward_wrong: gold %, food %, iron %',v_gold,v_food,v_iron;
  END IF;

  BEGIN
    PERFORM claim_seasonal_achievement(v_member,'unknown-achievement',0);
    RAISE EXCEPTION 'unknown_achievement_was_accepted';
  EXCEPTION WHEN OTHERS THEN
    IF SQLERRM='unknown_achievement_was_accepted' THEN RAISE; END IF;
    IF SQLERRM<>'achievement_not_found' THEN RAISE; END IF;
  END;
END $$;
