CREATE TABLE seasonal_commander_progress (
 membership_id uuid PRIMARY KEY REFERENCES season_memberships(id) ON DELETE CASCADE,
 tokens integer NOT NULL DEFAULT 1 CHECK(tokens>=0),
 emblems integer NOT NULL DEFAULT 0 CHECK(emblems>=0),
 granted_keep_levels integer[] NOT NULL DEFAULT '{}',
 updated_at timestamptz NOT NULL DEFAULT now()
);
INSERT INTO seasonal_commander_progress(membership_id)
SELECT id FROM season_memberships ON CONFLICT(membership_id) DO NOTHING;
CREATE TRIGGER season_membership_commander_progress_after_insert
 AFTER INSERT ON season_memberships FOR EACH ROW
 EXECUTE FUNCTION initialize_commander_progress();

CREATE OR REPLACE FUNCTION initialize_commander_progress() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
 INSERT INTO seasonal_commander_progress(membership_id) VALUES(NEW.id) ON CONFLICT(membership_id) DO NOTHING;
 RETURN NEW;
END $$;
-- Recreate trigger after function definition to ensure fresh installs use the function.
DROP TRIGGER season_membership_commander_progress_after_insert ON season_memberships;
CREATE TRIGGER season_membership_commander_progress_after_insert
 AFTER INSERT ON season_memberships FOR EACH ROW
 EXECUTE FUNCTION initialize_commander_progress();

CREATE OR REPLACE FUNCTION unlock_seasonal_commander(p_membership uuid,p_code text)
RETURNS integer LANGUAGE plpgsql AS $$
DECLARE v_tokens integer; v_count integer; v_level integer;
BEGIN
 PERFORM 1 FROM season_memberships WHERE id=p_membership FOR UPDATE;
 SELECT tokens INTO v_tokens FROM seasonal_commander_progress WHERE membership_id=p_membership FOR UPDATE;
 IF NOT FOUND THEN RAISE EXCEPTION 'commander_progress_missing'; END IF;
 IF NOT EXISTS(SELECT 1 FROM commander_definitions WHERE code=p_code AND enabled) THEN RAISE EXCEPTION 'unknown_commander'; END IF;
 IF EXISTS(SELECT 1 FROM seasonal_commanders WHERE membership_id=p_membership AND commander_code=p_code) THEN RAISE EXCEPTION 'commander_already_unlocked'; END IF;
 SELECT count(*) INTO v_count FROM seasonal_commanders WHERE membership_id=p_membership;
 IF v_count>=4 THEN RAISE EXCEPTION 'commander_unlock_limit'; END IF;
 IF v_tokens<1 THEN RAISE EXCEPTION 'commander_token_required'; END IF;
 UPDATE seasonal_commander_progress SET tokens=tokens-1,updated_at=now() WHERE membership_id=p_membership;
 INSERT INTO seasonal_commanders(membership_id,commander_code,level) VALUES(p_membership,p_code,1);
 RETURN 1;
END $$;

CREATE OR REPLACE FUNCTION upgrade_seasonal_commander(p_membership uuid,p_code text)
RETURNS TABLE(new_level integer,emblems_left integer) LANGUAGE plpgsql AS $$
DECLARE v_level integer; v_emblems integer; v_cost integer;
BEGIN
 PERFORM 1 FROM season_memberships WHERE id=p_membership FOR UPDATE;
 SELECT emblems INTO v_emblems FROM seasonal_commander_progress WHERE membership_id=p_membership FOR UPDATE;
 IF NOT FOUND THEN RAISE EXCEPTION 'commander_progress_missing'; END IF;
 SELECT level INTO v_level FROM seasonal_commanders
 WHERE membership_id=p_membership AND commander_code=p_code FOR UPDATE;
 IF NOT FOUND THEN RAISE EXCEPTION 'commander_not_unlocked'; END IF;
 IF v_level>=10 THEN RAISE EXCEPTION 'commander_max_level'; END IF;
 v_cost:=ceil(v_level::numeric/2)::integer;
 IF v_emblems<v_cost THEN RAISE EXCEPTION 'commander_emblems_required'; END IF;
 UPDATE seasonal_commander_progress SET emblems=emblems-v_cost,updated_at=now()
 WHERE membership_id=p_membership RETURNING emblems INTO v_emblems;
 UPDATE seasonal_commanders SET level=level+1 WHERE membership_id=p_membership AND commander_code=p_code
 RETURNING level INTO v_level;
 RETURN QUERY SELECT v_level,v_emblems;
END $$;

CREATE OR REPLACE FUNCTION grant_commander_token_for_keep_level(p_membership uuid,p_keep_level integer)
RETURNS boolean LANGUAGE plpgsql AS $$
DECLARE v_levels integer[]; v_tokens integer;
BEGIN
 IF p_keep_level NOT IN(10,20,30) THEN RETURN false; END IF;
 SELECT granted_keep_levels INTO v_levels FROM seasonal_commander_progress
 WHERE membership_id=p_membership FOR UPDATE;
 IF NOT FOUND THEN RAISE EXCEPTION 'commander_progress_missing'; END IF;
 IF p_keep_level=ANY(v_levels) THEN RETURN false; END IF;
 UPDATE seasonal_commander_progress SET tokens=tokens+1,
 granted_keep_levels=array_append(granted_keep_levels,p_keep_level),updated_at=now()
 WHERE membership_id=p_membership;
 RETURN true;
END $$;

UPDATE commander_definitions d SET definition=v.fx
FROM (VALUES
 ('lagerta','{"atk":0.34,"cls":{"inf":0.12,"cav":0.12},"weakTo":"archer","weakPenalty":0.22}'::jsonb),
 ('ariana','{"cls":{"cav":0.38},"speed":0.28,"weakTo":"spear","weakPenalty":0.24}'::jsonb),
 ('morgana','{"camp":0.45,"atk":0.12,"energy":1,"weakTo":"inf","weakPenalty":0.2}'::jsonb),
 ('freya','{"loss":0.28,"home":0.28,"weakTo":"siege","weakPenalty":0.2}'::jsonb),
 ('celine','{"cls":{"archer":0.42},"weakTo":"cav","weakPenalty":0.28}'::jsonb),
 ('rozhan','{"loot":0.38,"cap":0.12,"weakTo":"archer","weakPenalty":0.18}'::jsonb),
 ('arthur','{"cls":{"inf":0.4},"loss":0.08,"weakTo":"archer","weakPenalty":0.22}'::jsonb),
 ('leon','{"atk":0.12,"cls":{"cav":0.3},"speed":0.18,"weakTo":"spear","weakPenalty":0.25}'::jsonb),
 ('dragon','{"cls":{"siege":0.48},"wall":0.45,"weakTo":"cav","weakPenalty":0.24}'::jsonb),
 ('victor','{"atk":0.1,"cls":{"inf":0.1,"spear":0.1,"archer":0.1,"cav":0.1,"siege":0.1},"weakTo":"spear","weakPenalty":0.16}'::jsonb),
 ('elric','{"loss":0.24,"home":0.35,"weakTo":"siege","weakPenalty":0.24}'::jsonb),
 ('kayan','{"atk":0.18,"spy":0.2,"weakTo":"inf","weakPenalty":0.18}'::jsonb)
) AS v(code,fx) WHERE d.code=v.code;
