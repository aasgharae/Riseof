DO $$
DECLARE
  v_account uuid;
  v_membership uuid;
  v_result jsonb;
  v_balance bigint;
  v_quantity bigint;
  v_food_before bigint;
  v_food_after bigint;
  v_wood_before bigint;
BEGIN
  INSERT INTO accounts(telegram_id,first_name) VALUES('999999999987','Gold CI')
    RETURNING id INTO v_account;
  SELECT membership_id INTO v_membership FROM join_active_season(v_account,'main');
  UPDATE account_wallets SET gold=1000 WHERE account_id=v_account;

  v_result:=queue_troop_training(v_membership,'swordsman',10,'train:speed:ci0001');
  v_result:=speed_up_queues(v_membership,'training','speed:training:ci0001');
  SELECT quantity INTO v_quantity FROM seasonal_troops
    WHERE membership_id=v_membership AND troop_code='swordsman';
  IF v_quantity<>10 THEN RAISE EXCEPTION 'speed-up did not settle trained troops'; END IF;
  SELECT gold INTO v_balance FROM account_wallets WHERE account_id=v_account;
  IF v_balance<>999 THEN RAISE EXCEPTION 'speed-up gold charge incorrect: %',v_balance; END IF;

  PERFORM instant_train_troops(v_membership,'archer',3,'instant:archer:ci0001');
  IF (SELECT quantity FROM seasonal_troops WHERE membership_id=v_membership AND troop_code='archer')<>3 THEN
    RAISE EXCEPTION 'instant training did not deliver troops';
  END IF;
  SELECT gold INTO v_balance FROM account_wallets WHERE account_id=v_account;
  IF v_balance<>998 THEN RAISE EXCEPTION 'instant training gold charge incorrect: %',v_balance; END IF;

  SELECT food INTO v_food_before FROM seasonal_resources WHERE membership_id=v_membership;
  PERFORM queue_troop_training(v_membership,'swordsman',10,'train:cancel:ci0001');
  PERFORM cancel_training_queue(v_membership,0,'cancel:training:ci0001');
  SELECT food INTO v_food_after FROM seasonal_resources WHERE membership_id=v_membership;
  IF v_food_after-v_food_before<>-100 THEN
    RAISE EXCEPTION 'training cancellation should refund 50 percent of the 200 food cost, got net delta %',v_food_after-v_food_before;
  END IF;

  SELECT wood INTO v_wood_before FROM seasonal_resources WHERE membership_id=v_membership;
  PERFORM buy_resource_pack(v_membership,'wood',1000,'resource:wood:ci0001');
  SELECT gold INTO v_balance FROM account_wallets WHERE account_id=v_account;
  IF v_balance<>997 THEN RAISE EXCEPTION 'resource pack gold charge incorrect: %',v_balance; END IF;
  IF (SELECT wood FROM seasonal_resources WHERE membership_id=v_membership)<v_wood_before+1000 THEN
    RAISE EXCEPTION 'resource pack was not credited';
  END IF;
END $$;
