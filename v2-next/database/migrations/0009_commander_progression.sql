-- Server-authoritative commander progression for the Canvas commander UI.
BEGIN;

ALTER TABLE seasonal_profiles
  ADD COLUMN IF NOT EXISTS commander_tokens integer NOT NULL DEFAULT 1 CHECK(commander_tokens>=0),
  ADD COLUMN IF NOT EXISTS commander_emblems integer NOT NULL DEFAULT 0 CHECK(commander_emblems>=0);

CREATE OR REPLACE FUNCTION unlock_seasonal_commander(p_membership uuid,p_code text)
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

CREATE OR REPLACE FUNCTION upgrade_seasonal_commander(p_membership uuid,p_code text)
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
