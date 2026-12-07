DO $$
DECLARE
  v_season uuid;
  v_account uuid;
  first_join record;
  second_join record;
  v_npcs integer;
  v_occupancy integer;
BEGIN
  SELECT s.id INTO v_season
  FROM seasons s JOIN worlds w ON w.id=s.world_id
  WHERE w.slug='main' AND s.status='active';
  IF v_season IS NULL THEN RAISE EXCEPTION 'main active season missing'; END IF;

  SELECT count(*) INTO v_npcs FROM npc_settlements WHERE season_id=v_season;
  IF v_npcs <> 600 THEN RAISE EXCEPTION 'expected 600 NPC settlements, got %',v_npcs; END IF;
  IF EXISTS (SELECT 1 FROM npc_settlements WHERE season_id=v_season AND (x>=800 OR y>=560)) THEN
    RAISE EXCEPTION 'NPC coordinates exceed the classic Canvas map bounds';
  END IF;

  INSERT INTO accounts(telegram_id,first_name,username)
  VALUES('999999999999','CI Test','ci_test')
  RETURNING id INTO v_account;
  IF NOT EXISTS (SELECT 1 FROM account_wallets WHERE account_id=v_account AND gold=0) THEN
    RAISE EXCEPTION 'wallet trigger did not create account wallet';
  END IF;

  SELECT * INTO first_join FROM join_active_season(v_account,'main');
  SELECT * INTO second_join FROM join_active_season(v_account,'main');

  IF first_join.membership_id IS DISTINCT FROM second_join.membership_id THEN
    RAISE EXCEPTION 'season join is not idempotent';
  END IF;
  IF first_join.gold_balance <> 3000 OR second_join.gold_balance <> 3000 THEN
    RAISE EXCEPTION 'expected 3000 starting gold';
  END IF;
  IF (SELECT count(*) FROM season_start_gold_grants WHERE account_id=v_account AND season_id=v_season) <> 1 THEN
    RAISE EXCEPTION 'starting gold grant duplicated';
  END IF;
  IF (SELECT count(*) FROM seasonal_buildings WHERE membership_id=first_join.membership_id AND level=1) < 7 THEN
    RAISE EXCEPTION 'starter buildings not initialized';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM seasonal_resources WHERE membership_id=first_join.membership_id AND food=100000 AND wood=100000 AND stone=100000 AND iron=100000) THEN
    RAISE EXCEPTION 'starter resources not initialized';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM season_map_occupancy WHERE season_id=v_season AND entity_kind='player' AND entity_id=first_join.membership_id) THEN
    RAISE EXCEPTION 'player map occupancy missing';
  END IF;
  SELECT count(*) INTO v_occupancy FROM season_map_occupancy WHERE season_id=v_season;
  IF v_occupancy <> v_npcs + 1 THEN RAISE EXCEPTION 'map occupancy count mismatch: %',v_occupancy; END IF;
END $$;
