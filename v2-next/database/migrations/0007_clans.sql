-- V2 seasonal clan lifecycle and membership requests.
BEGIN;

ALTER TABLE clans ADD COLUMN IF NOT EXISTS emblem text NOT NULL DEFAULT '🏳️';
ALTER TABLE clans ADD COLUMN IF NOT EXISTS color text NOT NULL DEFAULT '#d4af37';
DO $ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname='clans_emblem_length' AND conrelid='public.clans'::regclass) THEN
    ALTER TABLE clans ADD CONSTRAINT clans_emblem_length CHECK(length(emblem) BETWEEN 1 AND 8);
  END IF;
END $;
DO $ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname='clans_color_format' AND conrelid='public.clans'::regclass) THEN
    ALTER TABLE clans ADD CONSTRAINT clans_color_format CHECK(color ~ '^#[0-9a-fA-F]{6}

CREATE TABLE IF NOT EXISTS clan_requests (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  clan_id uuid NOT NULL REFERENCES clans(id) ON DELETE CASCADE,
  membership_id uuid NOT NULL REFERENCES season_memberships(id) ON DELETE CASCADE,
  status text NOT NULL DEFAULT 'pending' CHECK(status IN ('pending','approved','rejected','cancelled')),
  created_at timestamptz NOT NULL DEFAULT now(),
  reviewed_at timestamptz,
  reviewed_by uuid REFERENCES season_memberships(id),
  UNIQUE(clan_id,membership_id,id)
);
CREATE UNIQUE INDEX IF NOT EXISTS clan_requests_one_pending
  ON clan_requests(clan_id,membership_id) WHERE status='pending';
CREATE INDEX IF NOT EXISTS clan_requests_pending_idx ON clan_requests(clan_id,created_at) WHERE status='pending';

CREATE OR REPLACE FUNCTION create_season_clan(
  p_membership uuid,p_name text,p_tag text
) RETURNS uuid LANGUAGE plpgsql AS $$
DECLARE
  v_season uuid;
  v_clan uuid;
BEGIN
  p_name:=btrim(p_name);p_tag:=upper(btrim(p_tag));
  IF length(p_name)<3 OR length(p_name)>24 OR p_name ~ '[<>]' THEN RAISE EXCEPTION 'invalid_clan_name'; END IF;
  IF length(p_tag)<2 OR length(p_tag)>6 OR p_tag !~ '^[A-Z0-9]+$' THEN RAISE EXCEPTION 'invalid_clan_tag'; END IF;
  SELECT season_id INTO v_season FROM season_memberships WHERE id=p_membership AND is_npc=false FOR UPDATE;
  IF v_season IS NULL THEN RAISE EXCEPTION 'membership_not_found'; END IF;
  IF EXISTS(SELECT 1 FROM clan_members WHERE membership_id=p_membership) THEN RAISE EXCEPTION 'already_in_clan'; END IF;
  INSERT INTO clans(season_id,name,tag,leader_membership_id) VALUES(v_season,p_name,p_tag,p_membership)
    RETURNING id INTO v_clan;
  INSERT INTO clan_members(clan_id,membership_id,role) VALUES(v_clan,p_membership,'leader');
  RETURN v_clan;
END $$;

CREATE OR REPLACE FUNCTION request_season_clan(p_membership uuid,p_clan uuid)
RETURNS uuid LANGUAGE plpgsql AS $$
DECLARE
  v_season uuid;
  v_clan_season uuid;
  v_request uuid;
BEGIN
  SELECT season_id INTO v_season FROM season_memberships WHERE id=p_membership AND is_npc=false;
  SELECT season_id INTO v_clan_season FROM clans WHERE id=p_clan FOR UPDATE;
  IF v_season IS NULL OR v_clan_season IS NULL OR v_season<>v_clan_season THEN RAISE EXCEPTION 'clan_not_found'; END IF;
  IF EXISTS(SELECT 1 FROM clan_members WHERE membership_id=p_membership) THEN RAISE EXCEPTION 'already_in_clan'; END IF;
  IF (SELECT count(*) FROM clan_members WHERE clan_id=p_clan)>=15 THEN RAISE EXCEPTION 'clan_full'; END IF;
  INSERT INTO clan_requests(clan_id,membership_id,status)
    VALUES(p_clan,p_membership,'pending')
    ON CONFLICT(clan_id,membership_id) WHERE status='pending' DO NOTHING
    RETURNING id INTO v_request;
  IF v_request IS NULL THEN
    SELECT id INTO v_request FROM clan_requests WHERE clan_id=p_clan AND membership_id=p_membership AND status='pending';
  END IF;
  RETURN v_request;
END $$;

CREATE OR REPLACE FUNCTION review_season_clan_request(
  p_actor uuid,p_request uuid,p_approve boolean
) RETURNS void LANGUAGE plpgsql AS $$
DECLARE
  v_request clan_requests%ROWTYPE;
  v_leader uuid;
BEGIN
  SELECT * INTO v_request FROM clan_requests WHERE id=p_request AND status='pending' FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'clan_request_not_found'; END IF;
  SELECT leader_membership_id INTO v_leader FROM clans WHERE id=v_request.clan_id FOR UPDATE;
  IF v_leader IS DISTINCT FROM p_actor THEN RAISE EXCEPTION 'clan_owner_only'; END IF;
  IF p_approve THEN
    IF EXISTS(SELECT 1 FROM clan_members WHERE membership_id=v_request.membership_id) THEN RAISE EXCEPTION 'already_in_clan'; END IF;
    IF (SELECT count(*) FROM clan_members WHERE clan_id=v_request.clan_id)>=15 THEN RAISE EXCEPTION 'clan_full'; END IF;
    INSERT INTO clan_members(clan_id,membership_id,role) VALUES(v_request.clan_id,v_request.membership_id,'member');
  END IF;
  UPDATE clan_requests SET status=CASE WHEN p_approve THEN 'approved' ELSE 'rejected' END,
    reviewed_at=now(),reviewed_by=p_actor WHERE id=p_request;
END $$;

CREATE OR REPLACE FUNCTION leave_season_clan(p_actor uuid,p_clan uuid)
RETURNS void LANGUAGE plpgsql AS $$
DECLARE v_leader uuid;
BEGIN
  SELECT leader_membership_id INTO v_leader FROM clans WHERE id=p_clan FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'clan_not_found'; END IF;
  IF v_leader=p_actor THEN RAISE EXCEPTION 'leader_must_transfer_or_disband'; END IF;
  DELETE FROM clan_members WHERE clan_id=p_clan AND membership_id=p_actor;
  IF NOT FOUND THEN RAISE EXCEPTION 'not_a_clan_member'; END IF;
END $$;

CREATE OR REPLACE FUNCTION manage_season_clan(
  p_actor uuid,p_clan uuid,p_action text,p_target uuid DEFAULT NULL,
  p_name text DEFAULT NULL,p_emblem text DEFAULT NULL,p_color text DEFAULT NULL
) RETURNS void LANGUAGE plpgsql AS $$
DECLARE v_leader uuid;
BEGIN
  SELECT leader_membership_id INTO v_leader FROM clans WHERE id=p_clan FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'clan_not_found'; END IF;
  IF v_leader IS DISTINCT FROM p_actor THEN RAISE EXCEPTION 'clan_owner_only'; END IF;

  IF p_action='kick' THEN
    IF p_target IS NULL OR p_target=p_actor THEN RAISE EXCEPTION 'invalid_clan_target'; END IF;
    DELETE FROM clan_members WHERE clan_id=p_clan AND membership_id=p_target;
    IF NOT FOUND THEN RAISE EXCEPTION 'clan_member_not_found'; END IF;
  ELSIF p_action='transfer' THEN
    IF p_target IS NULL OR NOT EXISTS(SELECT 1 FROM clan_members WHERE clan_id=p_clan AND membership_id=p_target) THEN
      RAISE EXCEPTION 'clan_member_not_found';
    END IF;
    UPDATE clan_members SET role='member' WHERE clan_id=p_clan AND membership_id=p_actor;
    UPDATE clan_members SET role='leader' WHERE clan_id=p_clan AND membership_id=p_target;
    UPDATE clans SET leader_membership_id=p_target WHERE id=p_clan;
  ELSIF p_action='disband' THEN
    DELETE FROM clans WHERE id=p_clan AND leader_membership_id=p_actor;
  ELSIF p_action='customize' THEN
    IF p_name IS NULL OR length(btrim(p_name)) NOT BETWEEN 3 AND 24 OR
       p_emblem IS NULL OR length(p_emblem) NOT BETWEEN 1 AND 8 OR
       p_color !~ '^#[0-9a-fA-F]{6}$' THEN RAISE EXCEPTION 'invalid_clan_customization'; END IF;
    UPDATE clans SET name=btrim(p_name),emblem=p_emblem,color=p_color WHERE id=p_clan;
  ELSE
    RAISE EXCEPTION 'unknown_clan_action';
  END IF;
END $$;

COMMIT;
);
  END IF;
END $;

CREATE TABLE clan_requests (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  clan_id uuid NOT NULL REFERENCES clans(id) ON DELETE CASCADE,
  membership_id uuid NOT NULL REFERENCES season_memberships(id) ON DELETE CASCADE,
  status text NOT NULL DEFAULT 'pending' CHECK(status IN ('pending','approved','rejected','cancelled')),
  created_at timestamptz NOT NULL DEFAULT now(),
  reviewed_at timestamptz,
  reviewed_by uuid REFERENCES season_memberships(id),
  UNIQUE(clan_id,membership_id,id)
);
CREATE UNIQUE INDEX clan_requests_one_pending
  ON clan_requests(clan_id,membership_id) WHERE status='pending';
CREATE INDEX clan_requests_pending_idx ON clan_requests(clan_id,created_at) WHERE status='pending';

CREATE OR REPLACE FUNCTION create_season_clan(
  p_membership uuid,p_name text,p_tag text
) RETURNS uuid LANGUAGE plpgsql AS $$
DECLARE
  v_season uuid;
  v_clan uuid;
BEGIN
  p_name:=btrim(p_name);p_tag:=upper(btrim(p_tag));
  IF length(p_name)<3 OR length(p_name)>24 OR p_name ~ '[<>]' THEN RAISE EXCEPTION 'invalid_clan_name'; END IF;
  IF length(p_tag)<2 OR length(p_tag)>6 OR p_tag !~ '^[A-Z0-9]+$' THEN RAISE EXCEPTION 'invalid_clan_tag'; END IF;
  SELECT season_id INTO v_season FROM season_memberships WHERE id=p_membership AND is_npc=false FOR UPDATE;
  IF v_season IS NULL THEN RAISE EXCEPTION 'membership_not_found'; END IF;
  IF EXISTS(SELECT 1 FROM clan_members WHERE membership_id=p_membership) THEN RAISE EXCEPTION 'already_in_clan'; END IF;
  INSERT INTO clans(season_id,name,tag,leader_membership_id) VALUES(v_season,p_name,p_tag,p_membership)
    RETURNING id INTO v_clan;
  INSERT INTO clan_members(clan_id,membership_id,role) VALUES(v_clan,p_membership,'leader');
  RETURN v_clan;
END $$;

CREATE OR REPLACE FUNCTION request_season_clan(p_membership uuid,p_clan uuid)
RETURNS uuid LANGUAGE plpgsql AS $$
DECLARE
  v_season uuid;
  v_clan_season uuid;
  v_request uuid;
BEGIN
  SELECT season_id INTO v_season FROM season_memberships WHERE id=p_membership AND is_npc=false;
  SELECT season_id INTO v_clan_season FROM clans WHERE id=p_clan FOR UPDATE;
  IF v_season IS NULL OR v_clan_season IS NULL OR v_season<>v_clan_season THEN RAISE EXCEPTION 'clan_not_found'; END IF;
  IF EXISTS(SELECT 1 FROM clan_members WHERE membership_id=p_membership) THEN RAISE EXCEPTION 'already_in_clan'; END IF;
  IF (SELECT count(*) FROM clan_members WHERE clan_id=p_clan)>=15 THEN RAISE EXCEPTION 'clan_full'; END IF;
  INSERT INTO clan_requests(clan_id,membership_id,status)
    VALUES(p_clan,p_membership,'pending')
    ON CONFLICT(clan_id,membership_id) WHERE status='pending' DO NOTHING
    RETURNING id INTO v_request;
  IF v_request IS NULL THEN
    SELECT id INTO v_request FROM clan_requests WHERE clan_id=p_clan AND membership_id=p_membership AND status='pending';
  END IF;
  RETURN v_request;
END $$;

CREATE OR REPLACE FUNCTION review_season_clan_request(
  p_actor uuid,p_request uuid,p_approve boolean
) RETURNS void LANGUAGE plpgsql AS $$
DECLARE
  v_request clan_requests%ROWTYPE;
  v_leader uuid;
BEGIN
  SELECT * INTO v_request FROM clan_requests WHERE id=p_request AND status='pending' FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'clan_request_not_found'; END IF;
  SELECT leader_membership_id INTO v_leader FROM clans WHERE id=v_request.clan_id FOR UPDATE;
  IF v_leader IS DISTINCT FROM p_actor THEN RAISE EXCEPTION 'clan_owner_only'; END IF;
  IF p_approve THEN
    IF EXISTS(SELECT 1 FROM clan_members WHERE membership_id=v_request.membership_id) THEN RAISE EXCEPTION 'already_in_clan'; END IF;
    IF (SELECT count(*) FROM clan_members WHERE clan_id=v_request.clan_id)>=15 THEN RAISE EXCEPTION 'clan_full'; END IF;
    INSERT INTO clan_members(clan_id,membership_id,role) VALUES(v_request.clan_id,v_request.membership_id,'member');
  END IF;
  UPDATE clan_requests SET status=CASE WHEN p_approve THEN 'approved' ELSE 'rejected' END,
    reviewed_at=now(),reviewed_by=p_actor WHERE id=p_request;
END $$;

CREATE OR REPLACE FUNCTION leave_season_clan(p_actor uuid,p_clan uuid)
RETURNS void LANGUAGE plpgsql AS $$
DECLARE v_leader uuid;
BEGIN
  SELECT leader_membership_id INTO v_leader FROM clans WHERE id=p_clan FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'clan_not_found'; END IF;
  IF v_leader=p_actor THEN RAISE EXCEPTION 'leader_must_transfer_or_disband'; END IF;
  DELETE FROM clan_members WHERE clan_id=p_clan AND membership_id=p_actor;
  IF NOT FOUND THEN RAISE EXCEPTION 'not_a_clan_member'; END IF;
END $$;

CREATE OR REPLACE FUNCTION manage_season_clan(
  p_actor uuid,p_clan uuid,p_action text,p_target uuid DEFAULT NULL,
  p_name text DEFAULT NULL,p_emblem text DEFAULT NULL,p_color text DEFAULT NULL
) RETURNS void LANGUAGE plpgsql AS $$
DECLARE v_leader uuid;
BEGIN
  SELECT leader_membership_id INTO v_leader FROM clans WHERE id=p_clan FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'clan_not_found'; END IF;
  IF v_leader IS DISTINCT FROM p_actor THEN RAISE EXCEPTION 'clan_owner_only'; END IF;

  IF p_action='kick' THEN
    IF p_target IS NULL OR p_target=p_actor THEN RAISE EXCEPTION 'invalid_clan_target'; END IF;
    DELETE FROM clan_members WHERE clan_id=p_clan AND membership_id=p_target;
    IF NOT FOUND THEN RAISE EXCEPTION 'clan_member_not_found'; END IF;
  ELSIF p_action='transfer' THEN
    IF p_target IS NULL OR NOT EXISTS(SELECT 1 FROM clan_members WHERE clan_id=p_clan AND membership_id=p_target) THEN
      RAISE EXCEPTION 'clan_member_not_found';
    END IF;
    UPDATE clan_members SET role='member' WHERE clan_id=p_clan AND membership_id=p_actor;
    UPDATE clan_members SET role='leader' WHERE clan_id=p_clan AND membership_id=p_target;
    UPDATE clans SET leader_membership_id=p_target WHERE id=p_clan;
  ELSIF p_action='disband' THEN
    DELETE FROM clans WHERE id=p_clan AND leader_membership_id=p_actor;
  ELSIF p_action='customize' THEN
    IF p_name IS NULL OR length(btrim(p_name)) NOT BETWEEN 3 AND 24 OR
       p_emblem IS NULL OR length(p_emblem) NOT BETWEEN 1 AND 8 OR
       p_color !~ '^#[0-9a-fA-F]{6}$' THEN RAISE EXCEPTION 'invalid_clan_customization'; END IF;
    UPDATE clans SET name=btrim(p_name),emblem=p_emblem,color=p_color WHERE id=p_clan;
  ELSE
    RAISE EXCEPTION 'unknown_clan_action';
  END IF;
END $$;

COMMIT;
