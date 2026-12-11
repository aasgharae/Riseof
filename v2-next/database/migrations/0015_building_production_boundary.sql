-- Settle production at the old building level before completing an upgrade.
BEGIN;

CREATE OR REPLACE FUNCTION settle_due_queues(p_membership_id uuid DEFAULT NULL,p_limit integer DEFAULT 100)
RETURNS integer LANGUAGE plpgsql AS $$
DECLARE
  q seasonal_queues%ROWTYPE;
  v_done integer:=0;
  v_code text;
  v_quantity bigint;
  v_target integer;
BEGIN
  FOR q IN
    SELECT * FROM seasonal_queues
    WHERE status='running' AND completes_at<=now()
      AND (p_membership_id IS NULL OR membership_id=p_membership_id)
    ORDER BY completes_at,id
    LIMIT LEAST(GREATEST(p_limit,1),500)
    FOR UPDATE SKIP LOCKED
  LOOP
    BEGIN
      IF q.queue_type='building' THEN
        v_code:=q.payload->>'buildingCode';
        v_target:=(q.payload->>'targetLevel')::integer;
        PERFORM settle_member_resources(q.membership_id);
        UPDATE seasonal_buildings SET level=v_target,updated_at=now()
          WHERE membership_id=q.membership_id AND building_code=v_code;
        IF NOT FOUND THEN RAISE EXCEPTION 'building_missing_at_settlement'; END IF;
      ELSIF q.queue_type='training' THEN
        v_code:=q.payload->>'troopCode';
        v_quantity:=(q.payload->>'quantity')::bigint;
        UPDATE seasonal_troops SET quantity=quantity+v_quantity,updated_at=now()
          WHERE membership_id=q.membership_id AND troop_code=v_code;
        IF NOT FOUND THEN RAISE EXCEPTION 'troop_stack_missing_at_settlement'; END IF;
      ELSIF q.queue_type='healing' THEN
        v_code:=q.payload->>'troopCode';
        v_quantity:=(q.payload->>'quantity')::bigint;
        UPDATE seasonal_troops SET wounded=GREATEST(0,wounded-v_quantity),updated_at=now()
          WHERE membership_id=q.membership_id AND troop_code=v_code;
        IF NOT FOUND THEN RAISE EXCEPTION 'wounded_stack_missing_at_settlement'; END IF;
      ELSE
        RAISE EXCEPTION 'unknown_queue_type';
      END IF;
      UPDATE seasonal_queues SET status='completed',settled_at=now(),failure_code=NULL WHERE id=q.id;
      v_done:=v_done+1;
    EXCEPTION WHEN OTHERS THEN
      UPDATE seasonal_queues SET status='failed',settled_at=now(),failure_code=SQLSTATE WHERE id=q.id;
    END;
  END LOOP;
  RETURN v_done;
END $$;

COMMIT;
