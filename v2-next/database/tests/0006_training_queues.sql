DO $$
DECLARE
  v_account uuid;
  v_membership uuid;
  v_before bigint;
  v_after bigint;
  v_result jsonb;
  v_queue uuid;
  v_cancel jsonb;
BEGIN
  INSERT INTO accounts(telegram_id,first_name) VALUES('999999999984','Queue CI')
    RETURNING id INTO v_account;
  SELECT membership_id INTO v_membership FROM join_active_season(v_account,'main');
  UPDATE seasonal_resources SET food=1000000,wood=1000000,stone=1000000,iron=1000000
    WHERE membership_id=v_membership;
  SELECT quantity INTO v_before FROM seasonal_troops
    WHERE membership_id=v_membership AND troop_code='swordsman';
  v_result:=queue_troop_training(v_membership,'swordsman',10,'train:ci:queue0001');
  v_queue:=(v_result->>'queueId')::uuid;
  UPDATE seasonal_queues SET starts_at=now()-interval '2 seconds',completes_at=now()-interval '1 second' WHERE id=v_queue;
  PERFORM settle_due_queues(v_membership,100);
  SELECT quantity INTO v_after FROM seasonal_troops
    WHERE membership_id=v_membership AND troop_code='swordsman';
  IF v_after<>v_before+10 THEN RAISE EXCEPTION 'training completion did not deliver exact troop quantity'; END IF;
  IF (SELECT status FROM seasonal_queues WHERE id=v_queue)<>'completed' THEN
    RAISE EXCEPTION 'training queue did not complete';
  END IF;

  v_result:=queue_troop_training(v_membership,'swordsman',10,'train:ci:queue0002');
  v_cancel:=cancel_training_queue(v_membership,0,'cancel:ci:queue0002');
  IF v_cancel->>'cancelled'<>'true' THEN RAISE EXCEPTION 'training queue cancellation failed'; END IF;
  IF (SELECT status FROM seasonal_queues WHERE id=(v_result->>'queueId')::uuid)<>'cancelled' THEN
    RAISE EXCEPTION 'training queue cancellation state not persisted';
  END IF;

  v_result:=queue_troop_training(v_membership,'swordsman',1,'train:ci:queue0003');
  v_queue:=(v_result->>'queueId')::uuid;
  UPDATE seasonal_queues SET starts_at=now()-interval '2 seconds',completes_at=now()-interval '1 second' WHERE id=v_queue;
  BEGIN
    PERFORM cancel_training_queue(v_membership,0,'cancel:ci:queue0003');
    RAISE EXCEPTION 'completed training queue was incorrectly cancellable';
  EXCEPTION WHEN OTHERS THEN
    IF SQLERRM<>'training_queue_not_found' THEN RAISE; END IF;
  END;
  IF (SELECT quantity FROM seasonal_troops WHERE membership_id=v_membership AND troop_code='swordsman')<>v_after+1 THEN
    RAISE EXCEPTION 'completed training queue was not settled before cancellation';
  END IF;
END $$;
