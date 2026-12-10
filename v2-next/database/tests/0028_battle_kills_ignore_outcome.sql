DO $$
DECLARE
  v_now timestamptz:=clock_timestamp();
  v_world uuid;
  v_season uuid;
  v_attacker_account uuid;
  v_defender_account uuid;
  v_attacker uuid;
  v_defender uuid;
  v_attacker_stats jsonb;
  v_defender_stats jsonb;
BEGIN
  INSERT INTO worlds(slug,name)
    VALUES('battle-kills-ci-'||substr(gen_random_uuid()::text,1,8),'Battle Kills CI')
    RETURNING id INTO v_world;
  INSERT INTO seasons(world_id,season_number,status,starts_at,ends_at)
    VALUES(v_world,1,'active',v_now-interval '1 day',v_now+interval '44 days')
    RETURNING id INTO v_season;

  INSERT INTO accounts(telegram_id,first_name)
    VALUES((floor(random()*900000000000000)::bigint+100000000000000)::text,'Kills Attacker')
    RETURNING id INTO v_attacker_account;
  INSERT INTO accounts(telegram_id,first_name)
    VALUES((floor(random()*900000000000000)::bigint+100000000000000)::text,'Kills Defender')
    RETURNING id INTO v_defender_account;

  INSERT INTO season_memberships(account_id,world_id,season_id,display_name,x,y,is_npc)
    VALUES(v_attacker_account,v_world,v_season,'Kills Attacker',311,311,false)
    RETURNING id INTO v_attacker;
  INSERT INTO season_memberships(account_id,world_id,season_id,display_name,x,y,is_npc)
    VALUES(v_defender_account,v_world,v_season,'Kills Defender',312,312,false)
    RETURNING id INTO v_defender;

  -- Attacker loses: defender deaths still count for the attacker.
  INSERT INTO battle_reports(season_id,attacker_membership_id,defender_membership_id,outcome,report)
    VALUES(v_season,v_attacker,v_defender,'defender_win',
      jsonb_build_object('attackerDead',jsonb_build_object('swordsman',3),
                         'defenderDead',jsonb_build_object('archer',7)));

  -- Attacker wins: attacker deaths still count for the defender.
  INSERT INTO battle_reports(season_id,attacker_membership_id,defender_membership_id,outcome,report)
    VALUES(v_season,v_defender,v_attacker,'attacker_win',
      jsonb_build_object('attackerDead',jsonb_build_object('spearman',5),
                         'defenderDead',jsonb_build_object('archer',2)));

  v_attacker_stats:=get_seasonal_progress(v_attacker);
  v_defender_stats:=get_seasonal_progress(v_defender);

  IF (v_attacker_stats->>'kills')::bigint<>12 THEN
    RAISE EXCEPTION 'attacker_kills_must_include_enemy_deaths_on_win_and_loss: %',v_attacker_stats;
  END IF;
  IF (v_defender_stats->>'kills')::bigint<>5 THEN
    RAISE EXCEPTION 'defender_kills_must_include_enemy_deaths_on_win_and_loss: %',v_defender_stats;
  END IF;
END $$;
