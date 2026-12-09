-- Verify player and frozen-clan rewards are paid once to account wallets.
DO $$
DECLARE
  v_now timestamptz := clock_timestamp();
  v_world uuid;
  v_season uuid;
  v_account1 uuid;
  v_account2 uuid;
  v_member1 uuid;
  v_member2 uuid;
  v_clan uuid := gen_random_uuid();
  v_paid integer;
  v_gold1 bigint;
  v_gold2 bigint;
  v_ledger_count integer;
BEGIN
  INSERT INTO worlds(slug,name) VALUES('pirate-reward-ci-'||substr(gen_random_uuid()::text,1,8),'Pirate Reward CI')
    RETURNING id INTO v_world;
  INSERT INTO seasons(world_id,season_number,status,starts_at,ends_at)
    VALUES(v_world,1,'archived',v_now-interval '45 days',v_now)
    RETURNING id INTO v_season;

  INSERT INTO accounts(telegram_id,first_name)
    VALUES((floor(random()*900000000000000)::bigint+100000000000000)::text,'Reward CI One')
    RETURNING id INTO v_account1;
  INSERT INTO accounts(telegram_id,first_name)
    VALUES((floor(random()*900000000000000)::bigint+100000000000000)::text,'Reward CI Two')
    RETURNING id INTO v_account2;

  INSERT INTO season_memberships(account_id,world_id,season_id,display_name,x,y,is_npc)
    VALUES(v_account1,v_world,v_season,'Reward One',101,101,false)
    RETURNING id INTO v_member1;
  INSERT INTO season_memberships(account_id,world_id,season_id,display_name,x,y,is_npc)
    VALUES(v_account2,v_world,v_season,'Reward Two',102,102,false)
    RETURNING id INTO v_member2;

  INSERT INTO pirate_clan_roster_snapshots(season_id,snapshot_at) VALUES(v_season,v_now);
  INSERT INTO pirate_clan_roster(
    season_id,membership_id,clan_id,clan_name,clan_tag,clan_emblem,clan_color,snapshot_at
  ) VALUES
    (v_season,v_member1,v_clan,'Reward Clan','RWD','🏴‍☠️','#d4af37',v_now),
    (v_season,v_member2,v_clan,'Reward Clan','RWD','🏴‍☠️','#d4af37',v_now);

  INSERT INTO pirate_event_winners(
    season_id,winner_kind,rank,membership_id,player_name,pirates_killed,damage_score
  ) VALUES(v_season,'player',1,v_member1,'Reward One',100,1000);
  INSERT INTO pirate_event_winners(
    season_id,winner_kind,rank,clan_id,clan_name,clan_tag,clan_emblem,clan_color,pirates_killed,damage_score
  ) VALUES(v_season,'clan',1,v_clan,'Reward Clan','RWD','🏴‍☠️','#d4af37',200,2000);

  v_paid := settle_pirate_event_rewards(100);
  IF v_paid<2 THEN RAISE EXCEPTION 'expected_local_winner_rows_paid_got_%',v_paid; END IF;

  SELECT gold INTO v_gold1 FROM account_wallets WHERE account_id=v_account1;
  SELECT gold INTO v_gold2 FROM account_wallets WHERE account_id=v_account2;
  IF v_gold1<>2100 THEN RAISE EXCEPTION 'player_plus_clan_reward_wrong_%',v_gold1; END IF;
  IF v_gold2<>600 THEN RAISE EXCEPTION 'frozen_clan_reward_wrong_%',v_gold2; END IF;

  SELECT count(*)::integer INTO v_ledger_count FROM gold_ledger
    WHERE account_id IN (v_account1,v_account2) AND reason='pirate_event_reward';
  IF v_ledger_count<>3 THEN RAISE EXCEPTION 'expected_three_reward_ledger_rows_got_%',v_ledger_count; END IF;

  v_paid := settle_pirate_event_rewards(100);
  IF v_paid<>0 THEN RAISE EXCEPTION 'reward_settlement_not_idempotent_%',v_paid; END IF;
  SELECT count(*)::integer INTO v_ledger_count FROM gold_ledger
    WHERE account_id IN (v_account1,v_account2) AND reason='pirate_event_reward';
  IF v_ledger_count<>3 THEN RAISE EXCEPTION 'retry_duplicated_gold_ledger_rows_%',v_ledger_count; END IF;
END $$;
