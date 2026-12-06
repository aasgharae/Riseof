ALTER TABLE seasonal_clans ADD CONSTRAINT seasonal_clan_name_unique UNIQUE(world_id,season_id,name);
CREATE TABLE seasonal_clan_requests (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(), clan_id uuid NOT NULL, season_id uuid NOT NULL,
 membership_id uuid NOT NULL REFERENCES season_memberships(id) ON DELETE CASCADE,
 status text NOT NULL DEFAULT 'pending' CHECK(status IN('pending','approved','rejected','cancelled')),
 requested_at timestamptz NOT NULL DEFAULT now(), reviewed_by uuid REFERENCES season_memberships(id), reviewed_at timestamptz,
 FOREIGN KEY(clan_id,season_id) REFERENCES seasonal_clans(id,season_id) ON DELETE CASCADE,
 FOREIGN KEY(membership_id,season_id) REFERENCES season_memberships(id,season_id) ON DELETE CASCADE
);
CREATE UNIQUE INDEX one_pending_clan_request ON seasonal_clan_requests(clan_id,membership_id) WHERE status='pending';
CREATE TABLE seasonal_clan_messages (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(), clan_id uuid NOT NULL REFERENCES seasonal_clans(id) ON DELETE CASCADE,
 sender_membership_id uuid NOT NULL REFERENCES season_memberships(id) ON DELETE CASCADE,
 body text NOT NULL CHECK(length(body) BETWEEN 1 AND 2000), created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX clan_messages_recent ON seasonal_clan_messages(clan_id,created_at DESC,id DESC);
CREATE TABLE seasonal_shields (
 membership_id uuid PRIMARY KEY REFERENCES season_memberships(id) ON DELETE CASCADE,
 expires_at timestamptz NOT NULL, day_one_granted boolean NOT NULL DEFAULT true,
 updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE FUNCTION initialize_season_shield() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN INSERT INTO seasonal_shields(membership_id,expires_at) VALUES(NEW.id,now()+interval '24 hours')
 ON CONFLICT(membership_id) DO NOTHING;RETURN NEW;END $$;
CREATE TRIGGER season_membership_shield_after_insert AFTER INSERT ON season_memberships
 FOR EACH ROW EXECUTE FUNCTION initialize_season_shield();

CREATE OR REPLACE FUNCTION create_seasonal_clan(p_membership uuid,p_name text,p_tag text)
RETURNS uuid LANGUAGE plpgsql AS $$
DECLARE v_world uuid;v_season uuid;v_id uuid;
BEGIN
 IF length(trim(p_name)) NOT BETWEEN 3 AND 32 OR length(trim(p_tag)) NOT BETWEEN 2 AND 5 THEN RAISE EXCEPTION 'invalid_clan_name_or_tag'; END IF;
 SELECT world_id,season_id INTO v_world,v_season FROM season_memberships WHERE id=p_membership FOR UPDATE;
 IF NOT FOUND THEN RAISE EXCEPTION 'membership_not_found'; END IF;
 IF EXISTS(SELECT 1 FROM seasonal_clan_members WHERE membership_id=p_membership) THEN RAISE EXCEPTION 'already_in_clan'; END IF;
 INSERT INTO seasonal_clans(world_id,season_id,name,tag,leader_membership_id)
 VALUES(v_world,v_season,trim(p_name),upper(trim(p_tag)),p_membership) RETURNING id INTO v_id;
 INSERT INTO seasonal_clan_members(clan_id,season_id,membership_id,role)
 VALUES(v_id,v_season,p_membership,'leader');
 RETURN v_id;
END $$;

CREATE OR REPLACE FUNCTION request_seasonal_clan_join(p_membership uuid,p_clan uuid)
RETURNS uuid LANGUAGE plpgsql AS $$
DECLARE v_season uuid;v_count integer;v_request uuid;
BEGIN
 SELECT season_id INTO v_season FROM season_memberships WHERE id=p_membership FOR UPDATE;
 IF NOT FOUND THEN RAISE EXCEPTION 'membership_not_found'; END IF;
 IF EXISTS(SELECT 1 FROM seasonal_clan_members WHERE membership_id=p_membership) THEN RAISE EXCEPTION 'already_in_clan'; END IF;
 SELECT count(*) INTO v_count FROM seasonal_clan_members WHERE clan_id=p_clan;
 IF v_count>=15 THEN RAISE EXCEPTION 'clan_capacity_full'; END IF;
 IF NOT EXISTS(SELECT 1 FROM seasonal_clans WHERE id=p_clan AND season_id=v_season) THEN RAISE EXCEPTION 'clan_not_found'; END IF;
 INSERT INTO seasonal_clan_requests(clan_id,season_id,membership_id)
 VALUES(p_clan,v_season,p_membership) RETURNING id INTO v_request;
 RETURN v_request;
END $$;

CREATE OR REPLACE FUNCTION review_seasonal_clan_request(p_leader uuid,p_request uuid,p_approve boolean)
RETURNS boolean LANGUAGE plpgsql AS $$
DECLARE r seasonal_clan_requests%ROWTYPE;v_leader uuid;v_count integer;
BEGIN
 SELECT * INTO r FROM seasonal_clan_requests WHERE id=p_request AND status='pending' FOR UPDATE;
 IF NOT FOUND THEN RAISE EXCEPTION 'clan_request_not_pending'; END IF;
 SELECT leader_membership_id INTO v_leader FROM seasonal_clans WHERE id=r.clan_id FOR UPDATE;
 IF v_leader<>p_leader THEN RAISE EXCEPTION 'clan_leader_required'; END IF;
 IF p_approve THEN
   SELECT count(*) INTO v_count FROM seasonal_clan_members WHERE clan_id=r.clan_id;
   IF v_count>=15 THEN RAISE EXCEPTION 'clan_capacity_full'; END IF;
   IF EXISTS(SELECT 1 FROM seasonal_clan_members WHERE membership_id=r.membership_id) THEN RAISE EXCEPTION 'already_in_clan'; END IF;
   INSERT INTO seasonal_clan_members(clan_id,season_id,membership_id,role) VALUES(r.clan_id,r.season_id,r.membership_id,'member');
 END IF;
 UPDATE seasonal_clan_requests SET status=CASE WHEN p_approve THEN 'approved' ELSE 'rejected' END,
 reviewed_by=p_leader,reviewed_at=now() WHERE id=p_request;
 RETURN true;
END $$;

CREATE OR REPLACE FUNCTION leave_seasonal_clan(p_membership uuid)
RETURNS boolean LANGUAGE plpgsql AS $$
DECLARE v_clan uuid;v_leader uuid;v_next uuid;v_season uuid;
BEGIN
 SELECT cm.clan_id,c.leader_membership_id,c.season_id INTO v_clan,v_leader,v_season
 FROM seasonal_clan_members cm JOIN seasonal_clans c ON c.id=cm.clan_id
 WHERE cm.membership_id=p_membership FOR UPDATE OF cm,c;
 IF NOT FOUND THEN RETURN false; END IF;
 DELETE FROM seasonal_clan_members WHERE clan_id=v_clan AND membership_id=p_membership;
 UPDATE seasonal_clan_requests SET status='cancelled' WHERE membership_id=p_membership AND status='pending';
 IF v_leader=p_membership THEN
   SELECT membership_id INTO v_next FROM seasonal_clan_members WHERE clan_id=v_clan ORDER BY joined_at,membership_id LIMIT 1;
   IF v_next IS NULL THEN DELETE FROM seasonal_clans WHERE id=v_clan;
   ELSE
     UPDATE seasonal_clans SET leader_membership_id=v_next WHERE id=v_clan;
     UPDATE seasonal_clan_members SET role='leader' WHERE clan_id=v_clan AND membership_id=v_next;
   END IF;
 END IF;
 RETURN true;
END $$;

CREATE OR REPLACE FUNCTION kick_seasonal_clan_member(p_leader uuid,p_target uuid)
RETURNS boolean LANGUAGE plpgsql AS $$
DECLARE v_clan uuid;
BEGIN
 SELECT id INTO v_clan FROM seasonal_clans WHERE leader_membership_id=p_leader FOR UPDATE;
 IF NOT FOUND THEN RAISE EXCEPTION 'clan_leader_required'; END IF;
 IF p_target=p_leader THEN RAISE EXCEPTION 'cannot_kick_leader'; END IF;
 DELETE FROM seasonal_clan_members WHERE clan_id=v_clan AND membership_id=p_target;
 IF NOT FOUND THEN RAISE EXCEPTION 'clan_member_not_found'; END IF;
 RETURN true;
END $$;

CREATE OR REPLACE FUNCTION send_seasonal_clan_message(p_membership uuid,p_body text)
RETURNS uuid LANGUAGE plpgsql AS $$
DECLARE v_clan uuid;v_id uuid;
BEGIN
 IF length(trim(p_body)) NOT BETWEEN 1 AND 2000 THEN RAISE EXCEPTION 'invalid_clan_message'; END IF;
 SELECT clan_id INTO v_clan FROM seasonal_clan_members WHERE membership_id=p_membership;
 IF NOT FOUND THEN RAISE EXCEPTION 'clan_membership_required'; END IF;
 INSERT INTO seasonal_clan_messages(clan_id,sender_membership_id,body) VALUES(v_clan,p_membership,trim(p_body)) RETURNING id INTO v_id;
 DELETE FROM seasonal_clan_messages WHERE id IN(
  SELECT id FROM seasonal_clan_messages WHERE clan_id=v_clan ORDER BY created_at DESC,id DESC OFFSET 100
 );
 RETURN v_id;
END $$;

CREATE OR REPLACE FUNCTION break_seasonal_shield(p_membership uuid)
RETURNS boolean LANGUAGE plpgsql AS $$
DECLARE v_was_active boolean;
BEGIN
 SELECT expires_at>now() INTO v_was_active FROM seasonal_shields WHERE membership_id=p_membership FOR UPDATE;
 IF NOT FOUND THEN RETURN false; END IF;
 UPDATE seasonal_shields SET expires_at=now(),updated_at=now() WHERE membership_id=p_membership;
 RETURN COALESCE(v_was_active,false);
END $$;

CREATE OR REPLACE FUNCTION buy_season_resource_pack(p_membership uuid,p_resource text,p_reference text)
RETURNS TABLE(gold_balance bigint,resource_added bigint) LANGUAGE plpgsql AS $$
DECLARE v_account uuid;v_cost bigint;v_amount bigint;v_balance bigint;v_delta bigint;
BEGIN
 SELECT account_id INTO v_account FROM season_memberships WHERE id=p_membership FOR UPDATE;
 IF NOT FOUND THEN RAISE EXCEPTION 'membership_not_found'; END IF;
 CASE p_resource
  WHEN 'food' THEN v_cost:=120;v_amount:=5000000;
  WHEN 'wood' THEN v_cost:=120;v_amount:=5000000;
  WHEN 'stone' THEN v_cost:=150;v_amount:=4000000;
  WHEN 'iron' THEN v_cost:=200;v_amount:=3000000;
  ELSE RAISE EXCEPTION 'invalid_resource';
 END CASE;
 SELECT new_balance,applied_delta INTO v_balance,v_delta
 FROM change_account_gold(v_account,-v_cost,'resource_shop',p_reference);
 IF v_delta=0 THEN RETURN QUERY SELECT v_balance,0::bigint;RETURN;END IF;
 EXECUTE format('UPDATE seasonal_resources SET %I=%I+$1,updated_at=now() WHERE membership_id=$2',p_resource,p_resource)
 USING v_amount,p_membership;
 RETURN QUERY SELECT v_balance,v_amount;
END $$;

CREATE FUNCTION validate_clan_message_sender() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
 IF NOT EXISTS(SELECT 1 FROM seasonal_clan_members WHERE clan_id=NEW.clan_id AND membership_id=NEW.sender_membership_id) THEN
   RAISE EXCEPTION 'clan_membership_required';
 END IF;
 RETURN NEW;
END $$;
CREATE TRIGGER clan_message_membership_guard BEFORE INSERT ON seasonal_clan_messages
 FOR EACH ROW EXECUTE FUNCTION validate_clan_message_sender();
