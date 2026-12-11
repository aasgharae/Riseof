DO $$
DECLARE
  v_now timestamptz:=clock_timestamp();
  v_world uuid; v_season uuid; v_account uuid; v_member uuid;
  v_result jsonb; v_quests jsonb; v_gold bigint; v_food bigint; v_wood bigint; v_stone bigint;
  v_slot integer;
BEGIN
  INSERT INTO worlds(slug,name)
    VALUES('quest-ci-'||substr(gen_random_uuid()::text,1,8),'Quest CI') RETURNING id INTO v_world;
  INSERT INTO seasons(world_id,season_number,status,starts_at,ends_at)
    VALUES(v_world,1,'active',v_now-interval '1 day',v_now+interval '44 days') RETURNING id INTO v_season;
  INSERT INTO accounts(telegram_id,first_name)
    VALUES((floor(random()*900000000000000)::bigint+100000000000000)::text,'Quest CI') RETURNING id INTO v_account;
  INSERT INTO account_wallets(account_id,gold) VALUES(v_account,0) ON CONFLICT(account_id) DO UPDATE SET gold=0;
  INSERT INTO season_memberships(account_id,world_id,season_id,display_name,x,y,is_npc)
    VALUES(v_account,v_world,v_season,'Quest Player',305,305,false) RETURNING id INTO v_member;
  INSERT INTO seasonal_resources(membership_id,food,wood,stone,iron)
    VALUES(v_member,100,100,100,100);
  INSERT INTO seasonal_queues(membership_id,queue_type,payload,status,idempotency_key,starts_at,completes_at,settled_at)
    VALUES(v_member,'training',jsonb_build_object('troopCode','swordsman','quantity',10),
      'completed','quest-train-001',v_now-interval '2 hours',v_now-interval '1 hour',v_now-interval '1 hour');

  v_quests:=get_seasonal_quests(v_member);
  IF COALESCE((v_quests->>'serverAuthoritative')::boolean,false) IS NOT TRUE
    OR jsonb_array_length(v_quests->'daily')<>4 OR jsonb_array_length(v_quests->'weekly')<>4 THEN
    RAISE EXCEPTION 'server_quest_generation_invalid: %',v_quests;
  END IF;

  SELECT slot INTO v_slot FROM seasonal_quest_assignments
  WHERE membership_id=v_member AND period_type='daily' AND period_key=current_date
  ORDER BY slot LIMIT 1;
  UPDATE seasonal_quest_assignments SET stat_key='trained',goal=5,base_value=0,
    reward_gold=25,reward_food=50,reward_wood=20,reward_iron=10
  WHERE membership_id=v_member AND period_type='daily' AND period_key=current_date AND slot=v_slot;

  v_result:=claim_seasonal_quest(v_member,'daily',v_slot);
  IF COALESCE((v_result->>'ok')::boolean,false) IS NOT TRUE OR (v_result#>>'{reward,gold}')::bigint<>25 THEN
    RAISE EXCEPTION 'quest_reward_result_wrong: %',v_result;
  END IF;
  v_result:=claim_seasonal_quest(v_member,'daily',v_slot);
  IF COALESCE((v_result->>'alreadyClaimed')::boolean,false) IS NOT TRUE THEN
    RAISE EXCEPTION 'quest_claim_not_idempotent: %',v_result;
  END IF;
  SELECT gold INTO v_gold FROM account_wallets WHERE account_id=v_account;
  SELECT food,wood,stone INTO v_food,v_wood,v_stone FROM seasonal_resources WHERE membership_id=v_member;
  IF v_gold<>25 OR v_food<>150 OR v_wood<>120 OR v_stone<>100 THEN
    RAISE EXCEPTION 'quest_reward_paid_more_than_once: gold %, food %, wood %, stone %',v_gold,v_food,v_wood,v_stone;
  END IF;
END $$;
