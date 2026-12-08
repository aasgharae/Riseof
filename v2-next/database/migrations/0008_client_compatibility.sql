-- V2 client compatibility state and account-safe commands.
BEGIN;

-- Older preview databases may predate the NPC discriminator on memberships.
ALTER TABLE season_memberships
  ADD COLUMN IF NOT EXISTS is_npc boolean NOT NULL DEFAULT false;

-- Preserve compatibility with accounts created before the ban flag existed.
ALTER TABLE accounts
  ADD COLUMN IF NOT EXISTS is_banned boolean NOT NULL DEFAULT false;

CREATE TABLE IF NOT EXISTS seasonal_player_state (
  membership_id uuid PRIMARY KEY REFERENCES season_memberships(id) ON DELETE CASCADE,
  data jsonb NOT NULL DEFAULT '{}'::jsonb CHECK (jsonb_typeof(data)='object'),
  state_version bigint NOT NULL DEFAULT 0 CHECK (state_version>=0),
  updated_at timestamptz NOT NULL DEFAULT now()
);

INSERT INTO seasonal_player_state(membership_id)
SELECT id FROM season_memberships WHERE is_npc=false
ON CONFLICT(membership_id) DO NOTHING;

CREATE OR REPLACE FUNCTION seed_seasonal_player_state() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF NOT NEW.is_npc THEN
    INSERT INTO seasonal_player_state(membership_id) VALUES(NEW.id)
    ON CONFLICT(membership_id) DO NOTHING;
  END IF;
  RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS seasonal_player_state_seed ON season_memberships;
CREATE TRIGGER seasonal_player_state_seed
AFTER INSERT ON season_memberships FOR EACH ROW
EXECUTE FUNCTION seed_seasonal_player_state();

CREATE OR REPLACE FUNCTION save_seasonal_player_state(
  p_membership uuid,p_data jsonb,p_expected_version bigint
) RETURNS TABLE(state_version bigint,data jsonb)
LANGUAGE plpgsql AS $$
DECLARE v_version bigint;
BEGIN
  IF jsonb_typeof(p_data)<>'object' OR octet_length(p_data::text)>32768 THEN
    RAISE EXCEPTION 'invalid_player_state';
  END IF;
  INSERT INTO seasonal_player_state(membership_id) VALUES(p_membership)
  ON CONFLICT(membership_id) DO NOTHING;
  SELECT s.state_version INTO v_version FROM seasonal_player_state s
    WHERE s.membership_id=p_membership FOR UPDATE;
  IF v_version<>p_expected_version THEN RAISE EXCEPTION 'state_version_conflict'; END IF;
  UPDATE seasonal_player_state s SET data=p_data,state_version=s.state_version+1,updated_at=now()
    WHERE s.membership_id=p_membership
    RETURNING s.state_version,s.data INTO state_version,data;
  RETURN NEXT;
END $$;

CREATE OR REPLACE FUNCTION spend_account_gold(
  p_membership uuid,p_amount bigint,p_reason text,p_idempotency_key text
) RETURNS jsonb LANGUAGE plpgsql AS $$
DECLARE
  v_account uuid;
  v_balance bigint;
  v_hash text;
  v_old_hash text;
  v_response jsonb;
BEGIN
  IF p_amount<1 OR p_amount>1000000000 THEN RAISE EXCEPTION 'invalid_gold_amount'; END IF;
  IF p_reason IS NULL OR length(p_reason)<2 OR length(p_reason)>80 THEN RAISE EXCEPTION 'invalid_gold_reason'; END IF;
  IF p_idempotency_key !~ '^[A-Za-z0-9:_-]{8,128}$' THEN RAISE EXCEPTION 'invalid_idempotency_key'; END IF;
  v_hash:=md5(p_amount::text||':'||p_reason);
  INSERT INTO command_idempotency(actor_membership_id,command_scope,idempotency_key,request_hash)
    VALUES(p_membership,'spend_gold',p_idempotency_key,v_hash)
    ON CONFLICT(actor_membership_id,command_scope,idempotency_key) DO NOTHING;
  SELECT request_hash,response INTO v_old_hash,v_response FROM command_idempotency
    WHERE actor_membership_id=p_membership AND command_scope='spend_gold'
      AND idempotency_key=p_idempotency_key FOR UPDATE;
  IF v_old_hash IS DISTINCT FROM v_hash THEN RAISE EXCEPTION 'idempotency_key_reused'; END IF;
  IF v_response IS NOT NULL THEN RETURN v_response; END IF;
  SELECT account_id INTO v_account FROM season_memberships WHERE id=p_membership AND is_npc=false FOR UPDATE;
  IF v_account IS NULL THEN RAISE EXCEPTION 'membership_not_found'; END IF;
  UPDATE account_wallets SET gold=gold-p_amount,updated_at=now()
    WHERE account_id=v_account AND gold>=p_amount RETURNING gold INTO v_balance;
  IF NOT FOUND THEN RAISE EXCEPTION 'insufficient_gold'; END IF;
  INSERT INTO gold_ledger(account_id,delta,balance_after,reason,reference_key)
    VALUES(v_account,-p_amount,v_balance,p_reason,'spend:'||p_idempotency_key);
  v_response:=jsonb_build_object('ok',true,'gold',v_balance,'spent',p_amount);
  UPDATE command_idempotency SET response=v_response
    WHERE actor_membership_id=p_membership AND command_scope='spend_gold' AND idempotency_key=p_idempotency_key;
  RETURN v_response;
END $$;

CREATE OR REPLACE FUNCTION move_player_castle(p_membership uuid,p_x integer,p_y integer)
RETURNS void LANGUAGE plpgsql AS $$
DECLARE v_season uuid; v_world uuid; v_width integer; v_height integer;
BEGIN
  SELECT sm.season_id,sm.world_id,w.map_width,w.map_height
    INTO v_season,v_world,v_width,v_height
    FROM season_memberships sm JOIN worlds w ON w.id=sm.world_id
    WHERE sm.id=p_membership AND sm.is_npc=false FOR UPDATE OF sm;
  IF v_season IS NULL THEN RAISE EXCEPTION 'membership_not_found'; END IF;
  IF p_x<3 OR p_y<3 OR p_x>v_width-3 OR p_y>v_height-3 THEN RAISE EXCEPTION 'invalid_castle_position'; END IF;
  IF EXISTS(SELECT 1 FROM season_map_occupancy WHERE season_id=v_season AND x=p_x AND y=p_y AND entity_id<>p_membership) THEN
    RAISE EXCEPTION 'castle_location_occupied';
  END IF;
  UPDATE season_memberships SET x=p_x,y=p_y WHERE id=p_membership;
END $$;

CREATE OR REPLACE FUNCTION set_player_cosmetics(
  p_membership uuid,p_avatar text,p_castle_skin text,p_frame text
) RETURNS void LANGUAGE plpgsql AS $$
BEGIN
  IF NOT EXISTS(SELECT 1 FROM season_memberships WHERE id=p_membership AND is_npc=false) THEN
    RAISE EXCEPTION 'membership_not_found';
  END IF;
  IF p_avatar IS NOT NULL AND length(p_avatar)>64 THEN RAISE EXCEPTION 'invalid_avatar'; END IF;
  IF p_castle_skin IS NOT NULL AND length(p_castle_skin)>64 THEN RAISE EXCEPTION 'invalid_castle_skin'; END IF;
  IF p_frame IS NOT NULL AND length(p_frame)>64 THEN RAISE EXCEPTION 'invalid_profile_frame'; END IF;
  INSERT INTO seasonal_profiles(membership_id,avatar_id,castle_skin_id,profile_frame_id)
  VALUES(p_membership,COALESCE(p_avatar,'base-warrior-f'),COALESCE(p_castle_skin,'castle-royal'),COALESCE(p_frame,'frame-default'))
  ON CONFLICT(membership_id) DO UPDATE SET
    avatar_id=COALESCE(p_avatar,seasonal_profiles.avatar_id),
    castle_skin_id=COALESCE(p_castle_skin,seasonal_profiles.castle_skin_id),
    profile_frame_id=COALESCE(p_frame,seasonal_profiles.profile_frame_id),
    updated_at=now();
END $$;

CREATE OR REPLACE FUNCTION recall_player_march(p_membership uuid,p_march uuid)
RETURNS jsonb LANGUAGE plpgsql AS $$
DECLARE
  m marches%ROWTYPE;
  v_seconds integer;
  v_speed numeric;
  v_commander_speed numeric:=0;
  v_commander_level integer:=1;
BEGIN
  SELECT * INTO m FROM marches WHERE id=p_march AND owner_membership_id=p_membership FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'march_not_found'; END IF;
  IF m.status<>'marching' THEN RAISE EXCEPTION 'march_not_recallable'; END IF;
  SELECT min(speed) INTO v_speed FROM troop_catalog
    WHERE code IN (SELECT key FROM jsonb_each_text(m.troop_manifest) WHERE value::bigint>0);
  v_speed:=COALESCE(v_speed,1);
  IF m.commander_code IS NOT NULL THEN
    SELECT cc.speed_bonus,sc.level INTO v_commander_speed,v_commander_level
      FROM seasonal_commanders sc JOIN commander_catalog cc ON cc.code=sc.commander_code
      WHERE sc.membership_id=p_membership AND sc.commander_code=m.commander_code AND sc.is_unlocked=true;
  END IF;
  v_seconds:=GREATEST(45,LEAST(86400,ceil(sqrt(power((m.target_x-m.origin_x)::numeric,2)+power((m.target_y-m.origin_y)::numeric,2))
    /GREATEST(0.01,0.12*v_speed*(1+COALESCE(v_commander_speed,0)*(1+GREATEST(0,v_commander_level-1)*0.02))))::integer));
  UPDATE marches SET status='returning',survivor_manifest=troop_manifest,
    wounded_manifest='{}'::jsonb,loot_manifest='{}'::jsonb,arrives_at=now()+make_interval(secs=>v_seconds)
    WHERE id=m.id;
  RETURN jsonb_build_object('ok',true,'marchId',m.id,'status','returning','arrivesAt',now()+make_interval(secs=>v_seconds));
END $$;

COMMIT;
