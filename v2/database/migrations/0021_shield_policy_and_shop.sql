-- Shield policy: one 24h free shield claimable only during server day 1;
-- after the first hostile action, attacker shield is consumed. Paid shields are 12h/24h.
ALTER TABLE seasonal_shields
 ALTER COLUMN day_one_granted SET DEFAULT false;
ALTER TABLE seasonal_shields ADD COLUMN IF NOT EXISTS free_granted_at timestamptz;
ALTER TABLE seasonal_shields ADD COLUMN IF NOT EXISTS source text NOT NULL DEFAULT 'none'
 CHECK(source IN ('none','day_one_free','shop'));
UPDATE seasonal_shields SET source='day_one_free',free_granted_at=COALESCE(free_granted_at,updated_at)
 WHERE day_one_granted AND source='none';

CREATE OR REPLACE FUNCTION initialize_season_shield() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE v_starts_at timestamptz;
BEGIN
 SELECT starts_at INTO v_starts_at FROM seasons WHERE id=NEW.season_id;
 IF v_starts_at IS NOT NULL AND now()>=v_starts_at AND now()<v_starts_at+interval '1 day' THEN
  INSERT INTO seasonal_shields(membership_id,expires_at,day_one_granted,free_granted_at,source)
  VALUES(NEW.id,now()+interval '24 hours',true,now(),'day_one_free')
  ON CONFLICT(membership_id) DO NOTHING;
 ELSE
  INSERT INTO seasonal_shields(membership_id,expires_at,day_one_granted,source)
  VALUES(NEW.id,now(),false,'none')
  ON CONFLICT(membership_id) DO NOTHING;
 END IF;
 RETURN NEW;
END $$;

CREATE TABLE seasonal_shield_products(
 code text PRIMARY KEY CHECK(code IN ('shield_12h','shield_24h')),
 duration interval NOT NULL CHECK(duration IN (interval '12 hours',interval '24 hours')),
 gold_cost bigint CHECK(gold_cost IS NULL OR gold_cost>0),
 enabled boolean NOT NULL DEFAULT true,
 updated_at timestamptz NOT NULL DEFAULT now()
);
INSERT INTO seasonal_shield_products(code,duration,gold_cost)
VALUES('shield_12h',interval '12 hours',NULL),('shield_24h',interval '24 hours',NULL)
ON CONFLICT(code) DO NOTHING;

CREATE TABLE seasonal_shield_purchases(
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
 membership_id uuid NOT NULL REFERENCES season_memberships(id) ON DELETE CASCADE,
 product_code text NOT NULL REFERENCES seasonal_shield_products(code),
 reference_key text NOT NULL CHECK(length(reference_key) BETWEEN 8 AND 128),
 gold_cost bigint NOT NULL CHECK(gold_cost>0),
 previous_expiry timestamptz NOT NULL,
 new_expiry timestamptz NOT NULL,
 purchased_at timestamptz NOT NULL DEFAULT now(),
 UNIQUE(membership_id,reference_key)
);

-- Consumes an attacker's active shield immediately when a hostile action is initiated.
-- The target shield is checked after consumption; callers must commit this result even
-- when the target is protected, and must not create the hostile action in that case.
CREATE OR REPLACE FUNCTION prepare_hostile_action(p_attacker uuid,p_target uuid)
RETURNS TABLE(attacker_shield_consumed boolean,target_is_protected boolean)
LANGUAGE plpgsql AS $$
DECLARE v_attacker_season uuid;v_target_season uuid;v_attacker_world uuid;v_target_world uuid;
 v_attacker_expiry timestamptz;v_target_expiry timestamptz;
BEGIN
 IF p_attacker=p_target THEN RAISE EXCEPTION 'cannot_attack_self';END IF;
 SELECT season_id,world_id INTO v_attacker_season,v_attacker_world
 FROM season_memberships WHERE id=p_attacker FOR UPDATE;
 IF NOT FOUND THEN RAISE EXCEPTION 'attacker_membership_not_found';END IF;
 SELECT season_id,world_id INTO v_target_season,v_target_world
 FROM season_memberships WHERE id=p_target;
 IF NOT FOUND THEN RAISE EXCEPTION 'target_membership_not_found';END IF;
 IF v_attacker_season<>v_target_season OR v_attacker_world<>v_target_world THEN
  RAISE EXCEPTION 'hostile_action_target_out_of_scope';
 END IF;
 SELECT expires_at INTO v_attacker_expiry FROM seasonal_shields WHERE membership_id=p_attacker FOR UPDATE;
 IF FOUND AND v_attacker_expiry>now() THEN
  UPDATE seasonal_shields SET expires_at=now(),updated_at=now(),source='none'
   WHERE membership_id=p_attacker;
  attacker_shield_consumed:=true;
 ELSE attacker_shield_consumed:=false;END IF;
 SELECT expires_at INTO v_target_expiry FROM seasonal_shields WHERE membership_id=p_target FOR UPDATE;
 target_is_protected:=FOUND AND v_target_expiry>now();
 RETURN NEXT;
END $$;

CREATE OR REPLACE FUNCTION purchase_seasonal_shield(
 p_membership uuid,p_product_code text,p_reference_key text
) RETURNS TABLE(gold_balance bigint,expires_at timestamptz,extended_hours integer)
LANGUAGE plpgsql AS $$
DECLARE v_account uuid;v_cost bigint;v_duration interval;v_enabled boolean;
 v_old_expiry timestamptz;v_new_expiry timestamptz;v_balance bigint;v_delta bigint;
 v_receipt seasonal_shield_purchases%ROWTYPE;
BEGIN
 IF p_reference_key IS NULL OR length(p_reference_key) NOT BETWEEN 8 AND 128 THEN
  RAISE EXCEPTION 'invalid_shield_purchase_reference';END IF;
 SELECT * INTO v_receipt FROM seasonal_shield_purchases
 WHERE membership_id=p_membership AND reference_key=p_reference_key;
 IF FOUND THEN
  SELECT balance INTO v_balance FROM account_wallets w JOIN season_memberships sm ON sm.account_id=w.account_id
   WHERE sm.id=p_membership;
  RETURN QUERY SELECT v_balance,v_receipt.new_expiry,extract(epoch FROM (v_receipt.new_expiry-v_receipt.previous_expiry))::integer/3600;
  RETURN;
 END IF;
 SELECT account_id INTO v_account FROM season_memberships WHERE id=p_membership FOR UPDATE;
 IF NOT FOUND THEN RAISE EXCEPTION 'membership_not_found';END IF;
 SELECT gold_cost,duration,enabled INTO v_cost,v_duration,v_enabled
 FROM seasonal_shield_products WHERE code=p_product_code FOR SHARE;
 IF NOT FOUND OR NOT v_enabled OR v_cost IS NULL THEN RAISE EXCEPTION 'shield_product_unavailable';END IF;
 SELECT sh.expires_at INTO v_old_expiry FROM seasonal_shields sh WHERE sh.membership_id=p_membership FOR UPDATE;
 IF NOT FOUND THEN
  INSERT INTO seasonal_shields(membership_id,expires_at,day_one_granted,source)
  VALUES(p_membership,now(),false,'none') RETURNING seasonal_shields.expires_at INTO v_old_expiry;
 END IF;
 SELECT new_balance,applied_delta INTO v_balance,v_delta
 FROM change_account_gold(v_account,-v_cost,'shield_shop','shield:'||p_reference_key);
 v_new_expiry:=GREATEST(now(),v_old_expiry)+v_duration;
 INSERT INTO seasonal_shields(membership_id,expires_at,source,updated_at)
 VALUES(p_membership,v_new_expiry,'shop',now())
 ON CONFLICT(membership_id) DO UPDATE SET expires_at=EXCLUDED.expires_at,source='shop',updated_at=now();
 INSERT INTO seasonal_shield_purchases(membership_id,product_code,reference_key,gold_cost,previous_expiry,new_expiry)
 VALUES(p_membership,p_product_code,p_reference_key,v_cost,v_old_expiry,v_new_expiry);
 RETURN QUERY SELECT v_balance,v_new_expiry,extract(epoch FROM v_duration)::integer/3600;
END $$;

CREATE OR REPLACE FUNCTION seasonal_shield_status(p_membership uuid)
RETURNS TABLE(active boolean,expires_at timestamptz,source text,free_claimed boolean)
LANGUAGE sql STABLE AS $$
 SELECT COALESCE(sh.expires_at>now(),false),sh.expires_at,COALESCE(sh.source,'none'),
  COALESCE(sh.day_one_granted,false)
 FROM (SELECT p_membership AS membership_id) m
 LEFT JOIN seasonal_shields sh ON sh.membership_id=m.membership_id
$$;
