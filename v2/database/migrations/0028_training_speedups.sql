CREATE TABLE IF NOT EXISTS training_speedup_requests (
 membership_id uuid NOT NULL REFERENCES season_memberships(id) ON DELETE CASCADE,
 queue_id uuid NOT NULL REFERENCES seasonal_queues(id) ON DELETE CASCADE,
 reference_key text NOT NULL CHECK(length(reference_key) BETWEEN 8 AND 128),
 requested_minutes integer NOT NULL CHECK(requested_minutes IN(5,15,30,60)),
 charged_gold bigint NOT NULL CHECK(charged_gold>=0),
 reduced_seconds integer NOT NULL CHECK(reduced_seconds>=0),
 resulting_completion timestamptz NOT NULL,
 created_at timestamptz NOT NULL DEFAULT now(),
 PRIMARY KEY(membership_id,reference_key)
);
CREATE INDEX IF NOT EXISTS training_speedup_queue_idx ON training_speedup_requests(membership_id,queue_id);

CREATE OR REPLACE FUNCTION speed_up_training(
 p_membership uuid,p_queue uuid,p_minutes integer,p_reference text
) RETURNS jsonb LANGUAGE plpgsql AS $$
DECLARE
 v_queue seasonal_queues%ROWTYPE;
 v_existing training_speedup_requests%ROWTYPE;
 v_now timestamptz:=now();
 v_remaining integer;
 v_reduction integer;
 v_cost bigint;
 v_account uuid;
 v_balance bigint;
BEGIN
 IF p_minutes NOT IN(5,15,30,60) OR p_reference IS NULL OR length(p_reference) NOT BETWEEN 8 AND 128
 THEN RAISE EXCEPTION 'invalid_speedup_request'; END IF;
 SELECT * INTO v_existing FROM training_speedup_requests
 WHERE membership_id=p_membership AND reference_key=p_reference;
 IF FOUND THEN
  RETURN jsonb_build_object('queueId',v_existing.queue_id,'chargedGold',v_existing.charged_gold,
   'reducedSeconds',v_existing.reduced_seconds,'completesAt',v_existing.resulting_completion,'replayed',true);
 END IF;
 PERFORM 1 FROM season_memberships sm JOIN seasons s ON s.id=sm.season_id
 WHERE sm.id=p_membership AND s.status='active' AND s.starts_at<=v_now AND s.ends_at>v_now
 FOR UPDATE OF sm;
 IF NOT FOUND THEN RAISE EXCEPTION 'active_membership_required'; END IF;
 SELECT * INTO v_queue FROM seasonal_queues
 WHERE id=p_queue AND membership_id=p_membership AND queue_type='training'
  AND status IN('queued','running') FOR UPDATE;
 IF NOT FOUND THEN RAISE EXCEPTION 'training_queue_not_active'; END IF;
 v_remaining:=GREATEST(0,ceil(extract(epoch FROM(v_queue.completes_at-v_now)))::integer);
 IF v_remaining<=0 THEN RAISE EXCEPTION 'training_already_completed'; END IF;
 v_reduction:=LEAST(v_remaining,p_minutes*60);
 v_cost:=ceil(v_reduction::numeric/300)*10;
 SELECT account_id INTO v_account FROM season_memberships WHERE id=p_membership;
 SELECT new_balance INTO v_balance FROM change_account_gold(v_account,-v_cost,'training_speedup','training-speedup:'||p_reference);
 UPDATE seasonal_queues SET completes_at=GREATEST(v_now,completes_at-make_interval(secs=>v_reduction))
 WHERE id=p_queue RETURNING completes_at INTO v_queue.completes_at;
 INSERT INTO training_speedup_requests(membership_id,queue_id,reference_key,requested_minutes,charged_gold,reduced_seconds,resulting_completion)
 VALUES(p_membership,p_queue,p_reference,p_minutes,v_cost,v_reduction,v_queue.completes_at);
 RETURN jsonb_build_object('queueId',p_queue,'goldBalance',v_balance,'chargedGold',v_cost,
  'reducedSeconds',v_reduction,'completesAt',v_queue.completes_at,'replayed',false);
END $$;
