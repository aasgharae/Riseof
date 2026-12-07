DO $$
DECLARE
  v_account uuid;
  v_membership uuid;
  v_upgrade jsonb;
  v_upgrade_again jsonb;
  v_training jsonb;
  v_training_again jsonb;
  v_queue_id uuid;
  v_level integer;
  v_troops bigint;
  v_food bigint;
  v_settled integer;
BEGIN
  INSERT INTO accounts(telegram_id,first_name) VALUES('999999999998','Queue CI')
    RETURNING id INTO v_account;
  SELECT membership_id INTO v_membership FROM join_active_season(v_account,'main');

  UPDATE seasonal_resources SET updated_at=now()-interval '1 hour' WHERE membership_id=v_membership;
  PERFORM settle_member_resources(v_membership);
  SELECT food INTO v_food FROM seasonal_resources WHERE membership_id=v_membership;
  IF v_food < 100090 THEN RAISE EXCEPTION 'resource production did not accrue: %',v_food; END IF;

  v_upgrade:=queue_building_upgrade(v_membership,'keep','upgrade:keep:ci0001');
  v_upgrade_again:=queue_building_upgrade(v_membership,'keep','upgrade:keep:ci0001');
  IF v_upgrade->>'queueId' IS DISTINCT FROM v_upgrade_again->>'queueId' THEN
    RAISE EXCEPTION 'upgrade idempotency returned a different queue';
  END IF;
  IF (SELECT count(*) FROM seasonal_queues WHERE membership_id=v_membership AND queue_type='building' AND status='running')<>1 THEN
    RAISE EXCEPTION 'duplicate upgrade queue created';
  END IF;

  v_training:=queue_troop_training(v_membership,'swordsman',10,'training:swordsman:ci0001');
  v_training_again:=queue_troop_training(v_membership,'swordsman',10,'training:swordsman:ci0001');
  IF v_training->>'queueId' IS DISTINCT FROM v_training_again->>'queueId' THEN
    RAISE EXCEPTION 'training idempotency returned a different queue';
  END IF;
  IF (SELECT count(*) FROM seasonal_queues WHERE membership_id=v_membership AND queue_type='training' AND status='running')<>1 THEN
    RAISE EXCEPTION 'duplicate training queue created';
  END IF;

  UPDATE seasonal_queues SET starts_at=now()-interval '2 seconds',completes_at=now()-interval '1 second'
    WHERE membership_id=v_membership AND status='running';
  v_settled:=settle_due_queues(v_membership,100);
  IF v_settled<>2 THEN RAISE EXCEPTION 'expected two settled queues, got %',v_settled; END IF;

  SELECT level INTO v_level FROM seasonal_buildings WHERE membership_id=v_membership AND building_code='keep';
  IF v_level<>2 THEN RAISE EXCEPTION 'building upgrade not settled, level=%',v_level; END IF;
  SELECT quantity INTO v_troops FROM seasonal_troops WHERE membership_id=v_membership AND troop_code='swordsman';
  IF v_troops<>10 THEN RAISE EXCEPTION 'trained troops not delivered, quantity=%',v_troops; END IF;
  IF (SELECT count(*) FROM resource_ledger WHERE membership_id=v_membership AND reason IN('building_upgrade','troop_training'))<4 THEN
    RAISE EXCEPTION 'resource ledger entries missing';
  END IF;
END $$;
