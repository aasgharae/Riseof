DO $$
DECLARE
  v_account uuid;
  v_membership uuid;
  v_result jsonb;
  v_wounded bigint;
BEGIN
  INSERT INTO accounts(telegram_id,first_name) VALUES('999999999991','Hospital CI')
    RETURNING id INTO v_account;
  SELECT membership_id INTO v_membership FROM join_active_season(v_account,'main');
  UPDATE seasonal_troops SET quantity=100,wounded=20
    WHERE membership_id=v_membership AND troop_code='swordsman';

  v_result:=queue_troop_healing(v_membership,'swordsman',10,'heal:ci:0001');
  IF v_result->>'troopCode'<>'swordsman' THEN RAISE EXCEPTION 'healing queue was not created'; END IF;
  PERFORM cancel_healing_queue(v_membership,0,'cancel:heal:0001');
  SELECT wounded INTO v_wounded FROM seasonal_troops
    WHERE membership_id=v_membership AND troop_code='swordsman';
  IF v_wounded<>20 THEN RAISE EXCEPTION 'cancelled healing incorrectly removed wounded'; END IF;

  v_result:=queue_troop_healing(v_membership,'swordsman',10,'heal:ci:0002');
  PERFORM speed_up_queues(v_membership,'healing','speed:heal:0001',NULL);
  PERFORM settle_due_queues(v_membership,100);
  SELECT wounded INTO v_wounded FROM seasonal_troops
    WHERE membership_id=v_membership AND troop_code='swordsman';
  IF v_wounded<>10 THEN RAISE EXCEPTION 'completed healing did not restore wounded availability'; END IF;
END $$;
