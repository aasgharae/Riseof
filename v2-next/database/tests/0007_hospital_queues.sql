DO $$
DECLARE
  v_account uuid;
  v_membership uuid;
  v_first jsonb;
  v_second jsonb;
  v_cancel jsonb;
  v_queue uuid;
  v_wounded bigint;
  v_failed boolean:=false;
BEGIN
  INSERT INTO accounts(telegram_id,first_name) VALUES('999999999983','Hospital CI')
    RETURNING id INTO v_account;
  SELECT membership_id INTO v_membership FROM join_active_season(v_account,'main');
  UPDATE seasonal_troops SET quantity=20,wounded=20
    WHERE membership_id=v_membership AND troop_code='swordsman';

  v_first:=queue_troop_healing(v_membership,'swordsman',15,'heal:ci:queue0001');
  BEGIN
    PERFORM queue_troop_healing(v_membership,'swordsman',10,'heal:ci:queue0002');
  EXCEPTION WHEN OTHERS THEN
    IF SQLERRM='insufficient_wounded_troops' THEN v_failed:=true; ELSE RAISE; END IF;
  END;
  IF NOT v_failed THEN RAISE EXCEPTION 'hospital allowed duplicate reservations of wounded troops'; END IF;

  v_cancel:=cancel_healing_queue(v_membership,0,'cancel:heal:ci0001');
  IF v_cancel->>'cancelled'<>'true' THEN RAISE EXCEPTION 'hospital queue cancellation failed'; END IF;
  IF (SELECT status FROM seasonal_queues WHERE id=(v_first->>'queueId')::uuid)<>'cancelled' THEN
    RAISE EXCEPTION 'hospital queue cancellation was not persisted';
  END IF;

  v_second:=queue_troop_healing(v_membership,'swordsman',5,'heal:ci:queue0003');
  v_queue:=(v_second->>'queueId')::uuid;
  UPDATE seasonal_queues SET starts_at=now()-interval '2 seconds',completes_at=now()-interval '1 second' WHERE id=v_queue;
  PERFORM settle_due_queues(v_membership,100);
  SELECT wounded INTO v_wounded FROM seasonal_troops
    WHERE membership_id=v_membership AND troop_code='swordsman';
  IF v_wounded<>15 THEN RAISE EXCEPTION 'hospital completion did not heal exact quantity: %',v_wounded; END IF;
  IF (SELECT status FROM seasonal_queues WHERE id=v_queue)<>'completed' THEN
    RAISE EXCEPTION 'hospital queue did not complete';
  END IF;

  v_second:=queue_troop_healing(v_membership,'swordsman',5,'heal:ci:queue0004');
  v_queue:=(v_second->>'queueId')::uuid;
  UPDATE seasonal_queues SET starts_at=now()-interval '2 seconds',completes_at=now()-interval '1 second' WHERE id=v_queue;
  BEGIN
    PERFORM cancel_healing_queue(v_membership,0,'cancel:heal:ci0002');
    RAISE EXCEPTION 'completed healing queue was incorrectly cancellable';
  EXCEPTION WHEN OTHERS THEN
    IF SQLERRM<>'healing_queue_not_found' THEN RAISE; END IF;
  END;
  SELECT wounded INTO v_wounded FROM seasonal_troops
    WHERE membership_id=v_membership AND troop_code='swordsman';
  IF v_wounded<>10 THEN RAISE EXCEPTION 'completed healing queue was not settled before cancellation'; END IF;
END $$;
