-- Verify that frequent settlements do not discard fractional hourly production.
DO $$
DECLARE
  v_account uuid;
  v_membership uuid;
  v_food bigint;
  v_wood bigint;
  v_stone bigint;
  v_iron bigint;
  v_after seasonal_resources%ROWTYPE;
BEGIN
  INSERT INTO accounts(telegram_id,first_name)
    VALUES('999999999979','Production CI') RETURNING id INTO v_account;
  SELECT membership_id INTO v_membership FROM join_active_season(v_account,'main');

  UPDATE seasonal_resources SET
    food=1000,wood=1000,stone=1000,iron=1000,
    food_remainder=0.99,wood_remainder=0.99,stone_remainder=0.99,iron_remainder=0.99,
    updated_at=clock_timestamp()-interval '30 seconds'
  WHERE membership_id=v_membership;

  PERFORM settle_member_resources(v_membership);
  SELECT * INTO v_after FROM seasonal_resources WHERE membership_id=v_membership;

  IF v_after.food<1001 OR v_after.wood<1001 OR v_after.stone<1001 OR v_after.iron<1001 THEN
    RAISE EXCEPTION 'fractional resource production was lost during settlement';
  END IF;
  IF v_after.food_remainder<0 OR v_after.food_remainder>=1
    OR v_after.wood_remainder<0 OR v_after.wood_remainder>=1
    OR v_after.stone_remainder<0 OR v_after.stone_remainder>=1
    OR v_after.iron_remainder<0 OR v_after.iron_remainder>=1 THEN
    RAISE EXCEPTION 'resource production remainder is outside [0,1)';
  END IF;
END $$;
