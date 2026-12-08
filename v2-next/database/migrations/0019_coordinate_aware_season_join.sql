-- Replace the legacy join function: preview deploy starts at 0003, so 0002's
-- coordinate-aware function definition is not replayed on the existing database.
BEGIN;

CREATE OR REPLACE FUNCTION join_active_season(p_account_id uuid,p_world_slug text)
RETURNS TABLE(membership_id uuid,season_id uuid,gold_balance bigint,gold_credited bigint)
LANGUAGE plpgsql AS $$
DECLARE
  v_world uuid;
  v_season uuid;
  v_membership uuid;
  v_balance bigint;
  v_credit bigint;
  v_x integer;
  v_y integer;
  v_name text;
  v_attempt integer;
BEGIN
  SELECT w.id,s.id INTO v_world,v_season
  FROM worlds w JOIN seasons s ON s.world_id=w.id
  WHERE w.slug=p_world_slug AND s.status='active'
    AND now() >= s.starts_at AND now() < s.ends_at
  ORDER BY s.season_number DESC
  LIMIT 1
  FOR SHARE OF s;
  IF v_season IS NULL THEN RAISE EXCEPTION 'active_season_not_found'; END IF;

  INSERT INTO account_wallets(account_id,gold) VALUES(p_account_id,0)
  ON CONFLICT(account_id) DO NOTHING;
  SELECT aw.gold INTO v_balance FROM account_wallets aw
  WHERE aw.account_id=p_account_id FOR UPDATE;

  SELECT sm.id INTO v_membership FROM season_memberships sm
  WHERE sm.account_id=p_account_id AND sm.season_id=v_season;

  IF v_membership IS NULL THEN
    IF (SELECT count(*) FROM season_memberships AS sm_count WHERE sm_count.season_id=v_season AND sm_count.is_npc=false)>=500 THEN
      RAISE EXCEPTION 'world_player_capacity_reached';
    END IF;
    SELECT COALESCE(NULLIF(a.username,''),NULLIF(a.first_name,''),'بازیکن')
      INTO v_name FROM accounts a WHERE a.id=p_account_id;
    IF v_name IS NULL THEN RAISE EXCEPTION 'account_not_found'; END IF;

    FOR v_attempt IN 1..100 LOOP
      v_x := 20 + floor(random()*760)::integer;
      v_y := 20 + floor(random()*520)::integer;
      EXIT WHEN NOT EXISTS (
        SELECT 1 FROM season_map_occupancy
        WHERE season_map_occupancy.season_id=v_season
          AND season_map_occupancy.x=v_x AND season_map_occupancy.y=v_y
      );
    END LOOP;
    IF EXISTS (SELECT 1 FROM season_map_occupancy WHERE season_map_occupancy.season_id=v_season AND x=v_x AND y=v_y) THEN
      RAISE EXCEPTION 'map_spawn_capacity_exhausted';
    END IF;

    INSERT INTO season_memberships(account_id,world_id,season_id,display_name,x,y,is_npc)
    VALUES(p_account_id,v_world,v_season,v_name,v_x,v_y,false)
    RETURNING id INTO v_membership;

    INSERT INTO seasonal_resources(membership_id) VALUES(v_membership);
    INSERT INTO seasonal_buildings(membership_id,building_code,level)
    SELECT v_membership,code,CASE WHEN code IN ('keep','farm','lumber','quarry','ironmine','barracks','hideout','wall','muster','hospital') THEN 1 ELSE 0 END
    FROM building_catalog WHERE enabled;
    INSERT INTO seasonal_troops(membership_id,troop_code,quantity)
    SELECT v_membership,code,0 FROM troop_catalog WHERE enabled;
  END IF;

  IF NOT EXISTS (SELECT 1 FROM season_start_gold_grants g WHERE g.account_id=p_account_id AND g.season_id=v_season) THEN
    v_credit := GREATEST(0,3000-v_balance);
    IF v_credit>0 THEN
      UPDATE account_wallets SET gold=gold+v_credit,updated_at=now()
      WHERE account_id=p_account_id RETURNING gold INTO v_balance;
      INSERT INTO gold_ledger(account_id,delta,balance_after,reason,reference_key)
      VALUES(p_account_id,v_credit,v_balance,'season_start_floor','season-start:'||v_season::text)
      ON CONFLICT(account_id,reference_key) DO NOTHING;
    END IF;
    INSERT INTO season_start_gold_grants(account_id,season_id,credited,balance_after)
    VALUES(p_account_id,v_season,v_credit,v_balance)
    ON CONFLICT ON CONSTRAINT season_start_gold_grants_pkey DO NOTHING;
  END IF;

  SELECT aw.gold INTO v_balance FROM account_wallets aw WHERE aw.account_id=p_account_id;
  RETURN QUERY SELECT v_membership,v_season,v_balance,
    COALESCE((SELECT g.credited FROM season_start_gold_grants g WHERE g.account_id=p_account_id AND g.season_id=v_season),0);
END $$;

COMMIT;
