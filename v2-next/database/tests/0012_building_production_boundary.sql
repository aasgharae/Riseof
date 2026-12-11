-- Verify that an upgrade only increases production after its completion time.
DO $$
DECLARE
  v_account uuid;
  v_membership uuid;
  v_queue uuid;
  v_result jsonb;
  v_food_before bigint;
  v_food_after bigint;
  v_level integer;
BEGIN
  INSERT INTO accounts(telegram_id,first_name)
    VALUES('999999999978','Building Boundary CI') RETURNING id INTO v_account;
  SELECT membership_id INTO v_membership FROM join_active_season(v_account,'main');

  v_result:=queue_building_upgrade(v_membership,'farm','build:prod:ci0001');
  v_queue:=(v_result->>'queueId')::uuid;
  SELECT food INTO v_food_before FROM seasonal_resources WHERE membership_id=v_membership;

  UPDATE seasonal_resources SET food_remainder=0,
    updated_at=clock_timestamp()-interval '1 hour'
    WHERE membership_id=v_membership;
  UPDATE seasonal_queues SET starts_at=now()-interval '2 seconds',
    completes_at=now()-interval '1 second' WHERE id=v_queue;
  PERFORM settle_due_queues(v_membership,100);

  SELECT food INTO v_food_after FROM seasonal_resources WHERE membership_id=v_membership;
  SELECT level INTO v_level FROM seasonal_buildings
    WHERE membership_id=v_membership AND building_code='farm';
  IF v_level<>2 THEN RAISE EXCEPTION 'farm upgrade did not complete'; END IF;
  IF v_food_after-v_food_before<>100 THEN
    RAISE EXCEPTION 'farm upgrade retroactively changed production rate: expected 100 old-level food, got %',
      v_food_after-v_food_before;
  END IF;
END $$;
