-- Server-authoritative commander progression for the Canvas commander UI.
BEGIN;

ALTER TABLE seasonal_profiles
  ADD COLUMN IF NOT EXISTS commander_tokens integer NOT NULL DEFAULT 1 CHECK(commander_tokens>=0),
  ADD COLUMN IF NOT EXISTS commander_emblems integer NOT NULL DEFAULT 0 CHECK(commander_emblems>=0),
  ADD COLUMN IF NOT EXISTS commander_granted jsonb NOT NULL DEFAULT '[]'::jsonb CHECK(jsonb_typeof(commander_granted)='array');


CREATE OR REPLACE FUNCTION grant_seasonal_commander_tokens(p_membership uuid,p_keep_level integer)
RETURNS jsonb LANGUAGE plpgsql AS $$
DECLARE v_granted jsonb; v_tokens integer; v_new integer:=0; v_level integer;
BEGIN
  SELECT commander_granted,commander_tokens INTO v_granted,v_tokens
    FROM seasonal_profiles WHERE membership_id=p_membership FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'membership_not_found'; END IF;
  FOREACH v_level IN ARRAY ARRAY[10,20,30] LOOP
    IF p_keep_level>=v_level AND NOT EXISTS(SELECT 1 FROM jsonb_array_elements_text(v_granted) e WHERE e.value=v_level::text) THEN
      v_granted:=v_granted||to_jsonb(v_level);
      v_new:=v_new+1;
    END IF;
  END LOOP;
  IF v_new>0 THEN
    UPDATE seasonal_profiles SET commander_granted=v_granted,
      commander_tokens=commander_tokens+v_new,updated_at=now()
      WHERE membership_id=p_membership RETURNING commander_tokens INTO v_tokens;
  END IF;
  RETURN jsonb_build_object('tokens',v_tokens,'granted',v_granted,'added',v_new);
END $$;

-- The legacy preview database may contain this signature with a non-JSON return type.
-- PostgreSQL cannot replace a function while changing its return type.
DROP FUNCTION IF EXISTS unlock_seasonal_commander(uuid,text);

CREATE FUNCTION unlock_seasonal_commander(p_membership uuid,p_code text)
RETURNS jsonb LANGUAGE plpgsql AS $$
DECLARE v_tokens integer; v_count integer; v_level integer;
BEGIN
  SELECT commander_tokens INTO v_tokens FROM seasonal_profiles
    WHERE membership_id=p_membership FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'membership_not_found'; END IF;
  SELECT count(*)::integer INTO v_count FROM seasonal_commanders
    WHERE membership_id=p_membership AND is_unlocked=true;
  IF v_tokens<1 THEN RAISE EXCEPTION 'commander_token_required'; END IF;
  IF v_count>=4 THEN RAISE EXCEPTION 'commander_limit_reached'; END IF;
  UPDATE seasonal_commanders SET is_unlocked=true,level=GREATEST(1,level),updated_at=now()
    WHERE membership_id=p_membership AND commander_code=p_code AND is_unlocked=false
    RETURNING level INTO v_level;
  IF NOT FOUND THEN RAISE EXCEPTION 'commander_unavailable'; END IF;
  UPDATE seasonal_profiles SET commander_tokens=commander_tokens-1,updated_at=now()
    WHERE membership_id=p_membership RETURNING commander_tokens INTO v_tokens;
  RETURN jsonb_build_object('ok',true,'commanderCode',p_code,'level',v_level,'tokens',v_tokens);
END $$;

-- Legacy preview functions may have incompatible return types; replace their signatures explicitly.
DROP FUNCTION IF EXISTS upgrade_seasonal_commander(uuid,text);
CREATE FUNCTION upgrade_seasonal_commander(p_membership uuid,p_code text)
RETURNS jsonb LANGUAGE plpgsql AS $$
DECLARE v_level integer; v_cost integer; v_emblems integer;
BEGIN
  SELECT level INTO v_level FROM seasonal_commanders
    WHERE membership_id=p_membership AND commander_code=p_code AND is_unlocked=true FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'commander_not_unlocked'; END IF;
  IF v_level>=10 THEN RAISE EXCEPTION 'commander_max_level'; END IF;
  v_cost:=ceil(v_level::numeric/2)::integer;
  SELECT commander_emblems INTO v_emblems FROM seasonal_profiles
    WHERE membership_id=p_membership FOR UPDATE;
  IF v_emblems<v_cost THEN RAISE EXCEPTION 'commander_emblems_required'; END IF;
  UPDATE seasonal_profiles SET commander_emblems=commander_emblems-v_cost,updated_at=now()
    WHERE membership_id=p_membership RETURNING commander_emblems INTO v_emblems;
  UPDATE seasonal_commanders SET level=level+1,updated_at=now()
    WHERE membership_id=p_membership AND commander_code=p_code RETURNING level INTO v_level;
  RETURN jsonb_build_object('ok',true,'commanderCode',p_code,'level',v_level,'emblems',v_emblems,'cost',v_cost);
END $$;

CREATE OR REPLACE FUNCTION activate_seasonal_commander(p_membership uuid,p_code text)
RETURNS void LANGUAGE plpgsql AS $$
BEGIN
  IF NOT EXISTS(SELECT 1 FROM seasonal_commanders
    WHERE membership_id=p_membership AND commander_code=p_code AND is_unlocked=true) THEN
    RAISE EXCEPTION 'commander_not_unlocked';
  END IF;
  UPDATE seasonal_commanders SET is_active=(commander_code=p_code),updated_at=now()
    WHERE membership_id=p_membership;
END $$;

COMMIT;
