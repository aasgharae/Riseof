-- Change player-created groups to seven-member syndicates.
-- The leader/founder is included in the seven-member total.
BEGIN;

CREATE OR REPLACE FUNCTION request_season_clan(p_membership uuid,p_clan uuid)
RETURNS uuid LANGUAGE plpgsql AS $$
DECLARE
  v_season uuid;
  v_clan_season uuid;
  v_request uuid;
BEGIN
  SELECT season_id INTO v_season
  FROM season_memberships
  WHERE id=p_membership AND is_npc=false;
  SELECT season_id INTO v_clan_season
  FROM clans WHERE id=p_clan FOR UPDATE;
  IF v_season IS NULL OR v_clan_season IS NULL OR v_season<>v_clan_season THEN
    RAISE EXCEPTION 'clan_not_found';
  END IF;
  IF EXISTS(SELECT 1 FROM clan_members WHERE membership_id=p_membership) THEN
    RAISE EXCEPTION 'already_in_clan';
  END IF;
  IF (SELECT count(*) FROM clan_members WHERE clan_id=p_clan)>=7 THEN
    RAISE EXCEPTION 'clan_full';
  END IF;
  INSERT INTO clan_requests(clan_id,membership_id,status)
  VALUES(p_clan,p_membership,'pending')
  ON CONFLICT(clan_id,membership_id) WHERE status='pending' DO NOTHING
  RETURNING id INTO v_request;
  IF v_request IS NULL THEN
    SELECT id INTO v_request FROM clan_requests
    WHERE clan_id=p_clan AND membership_id=p_membership AND status='pending';
  END IF;
  RETURN v_request;
END $$;

CREATE OR REPLACE FUNCTION review_season_clan_request(
  p_actor uuid,p_request uuid,p_approve boolean
) RETURNS void LANGUAGE plpgsql AS $$
DECLARE
  v_request clan_requests%ROWTYPE;
  v_leader uuid;
  v_clan uuid;
BEGIN
  -- Lock the clan first, matching request/invite lock order and avoiding deadlocks.
  SELECT clan_id INTO v_clan
  FROM clan_requests
  WHERE id=p_request AND status='pending';
  IF v_clan IS NULL THEN RAISE EXCEPTION 'clan_request_not_found'; END IF;
  SELECT leader_membership_id INTO v_leader
  FROM clans WHERE id=v_clan FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'clan_not_found'; END IF;
  SELECT * INTO v_request
  FROM clan_requests
  WHERE id=p_request AND status='pending'
  FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'clan_request_not_found'; END IF;
  IF v_leader IS DISTINCT FROM p_actor THEN RAISE EXCEPTION 'clan_owner_only'; END IF;
  IF p_approve THEN
    IF EXISTS(
      SELECT 1 FROM clan_members WHERE membership_id=v_request.membership_id
    ) THEN RAISE EXCEPTION 'already_in_clan'; END IF;
    IF (SELECT count(*) FROM clan_members WHERE clan_id=v_request.clan_id)>=7 THEN
      RAISE EXCEPTION 'clan_full';
    END IF;
    INSERT INTO clan_members(clan_id,membership_id,role)
    VALUES(v_request.clan_id,v_request.membership_id,'member');
  END IF;
  UPDATE clan_requests
  SET status=CASE WHEN p_approve THEN 'approved' ELSE 'rejected' END,
      reviewed_at=now(),reviewed_by=p_actor
  WHERE id=p_request;
END $$;

COMMIT;
