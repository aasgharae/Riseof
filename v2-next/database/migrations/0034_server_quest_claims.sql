-- Server-generated daily/weekly quests and idempotent reward claims.
BEGIN;

CREATE TABLE IF NOT EXISTS seasonal_quest_assignments (
  membership_id uuid NOT NULL REFERENCES season_memberships(id) ON DELETE CASCADE,
  period_type text NOT NULL CHECK (period_type IN ('daily','weekly')),
  period_key date NOT NULL,
  slot smallint NOT NULL CHECK (slot BETWEEN 0 AND 3),
  stat_key text NOT NULL,
  goal bigint NOT NULL CHECK (goal>0),
  base_value bigint NOT NULL DEFAULT 0 CHECK (base_value>=0),
  icon text NOT NULL,
  label text NOT NULL,
  reward_gold bigint NOT NULL CHECK (reward_gold>=0),
  reward_food bigint NOT NULL CHECK (reward_food>=0),
  reward_wood bigint NOT NULL CHECK (reward_wood>=0),
  reward_iron bigint NOT NULL CHECK (reward_iron>=0),
  claimed_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY(membership_id,period_type,period_key,slot)
);
CREATE INDEX IF NOT EXISTS seasonal_quest_assignments_expiry_idx
  ON seasonal_quest_assignments(period_key);

CREATE OR REPLACE FUNCTION ensure_seasonal_quests(p_membership uuid)
RETURNS void
LANGUAGE plpgsql
AS $$
DECLARE
  v_day date:=current_date;
  v_week date:=current_date-((extract(dow FROM current_date)::integer+1)%7);
  v_stats jsonb;
BEGIN
  IF NOT EXISTS(SELECT 1 FROM season_memberships WHERE id=p_membership AND is_npc=false) THEN
    RAISE EXCEPTION 'membership_not_found';
  END IF;
  v_stats:=get_seasonal_progress(p_membership);

  DELETE FROM seasonal_quest_assignments
  WHERE membership_id=p_membership
    AND ((period_type='daily' AND period_key<v_day-14)
      OR (period_type='weekly' AND period_key<v_week-42));

  WITH pool AS (
    SELECT * FROM (VALUES
      ('won',ARRAY[2,3,5]::bigint[],'⚔️','در %s نبرد پیروز شو'),
      ('trained',ARRAY[300,600,1000]::bigint[],'🛡️','%s سرباز بساز'),
      ('upgraded',ARRAY[1,2,3]::bigint[],'🏗️','%s ساختمان را ارتقا بده'),
      ('healed',ARRAY[100,250,500]::bigint[],'🏥','%s مجروح را درمان کن'),
      ('defended',ARRAY[1,1,2]::bigint[],'🧱','%s حمله دشمن را دفع کن'),
      ('kills',ARRAY[500,1500,3000]::bigint[],'☠️','%s دشمن را بکش'),
      ('marches',ARRAY[3,5,8]::bigint[],'🚩','%s لشکرکشی انجام بده')
    ) p(stat_key,goals,icon,label_format)
  ), ranked AS (
    SELECT p.*,
      row_number() OVER(ORDER BY md5(p_membership::text||':daily:'||v_day::text||':'||stat_key))::integer AS slot,
      mod(abs(hashtextextended(p_membership::text||':daily-tier:'||v_day::text||':'||stat_key,0)::numeric),cardinality(goals))::integer AS tier
    FROM pool p
  )
  INSERT INTO seasonal_quest_assignments(
    membership_id,period_type,period_key,slot,stat_key,goal,base_value,icon,label,
    reward_gold,reward_food,reward_wood,reward_iron
  )
  SELECT p_membership,'daily',v_day,(slot-1)::smallint,stat_key,goals[tier+1],
    GREATEST(0,COALESCE((v_stats->>stat_key)::bigint,0)),icon,format(label_format,goals[tier+1]),
    35+tier*25,350*(tier+1),280*(tier+1),120*(tier+1)
  FROM ranked WHERE slot<=4
  ON CONFLICT(membership_id,period_type,period_key,slot) DO NOTHING;

  WITH pool AS (
    SELECT * FROM (VALUES
      ('won',ARRAY[15,25,40]::bigint[],'🏆','در %s نبرد پیروز شو'),
      ('trained',ARRAY[5000,10000,20000]::bigint[],'🛡️','%s سرباز بساز'),
      ('upgraded',ARRAY[8,12,20]::bigint[],'🏗️','%s ارتقای ساختمان'),
      ('defended',ARRAY[4,6,10]::bigint[],'🧱','%s حمله دشمن را دفع کن'),
      ('kills',ARRAY[10000,25000,60000]::bigint[],'☠️','%s دشمن را بکش'),
      ('healed',ARRAY[2000,5000,10000]::bigint[],'🏥','%s سرباز درمان کن'),
      ('conquered',ARRAY[5,10,20]::bigint[],'🏰','%s قلعه را فتح کن')
    ) p(stat_key,goals,icon,label_format)
  ), ranked AS (
    SELECT p.*,
      row_number() OVER(ORDER BY md5(p_membership::text||':weekly:'||v_week::text||':'||stat_key))::integer AS slot,
      mod(abs(hashtextextended(p_membership::text||':weekly-tier:'||v_week::text||':'||stat_key,0)::numeric),cardinality(goals))::integer AS tier
    FROM pool p
  )
  INSERT INTO seasonal_quest_assignments(
    membership_id,period_type,period_key,slot,stat_key,goal,base_value,icon,label,
    reward_gold,reward_food,reward_wood,reward_iron
  )
  SELECT p_membership,'weekly',v_week,(slot-1)::smallint,stat_key,goals[tier+1],
    GREATEST(0,COALESCE((v_stats->>stat_key)::bigint,0)),icon,format(label_format,goals[tier+1]),
    (35+tier*25)*6,350*(tier+1)*6,280*(tier+1)*6,120*(tier+1)*6
  FROM ranked WHERE slot<=4
  ON CONFLICT(membership_id,period_type,period_key,slot) DO NOTHING;
END
$$;

CREATE OR REPLACE FUNCTION get_seasonal_quests(p_membership uuid)
RETURNS jsonb
LANGUAGE plpgsql
STABLE
AS $$
DECLARE
  v_day date:=current_date;
  v_week date:=current_date-((extract(dow FROM current_date)::integer+1)%7);
  v_daily jsonb;
  v_weekly jsonb;
BEGIN
  PERFORM ensure_seasonal_quests(p_membership);
  SELECT COALESCE(jsonb_agg(jsonb_build_object(
    'key',stat_key,'goal',goal,'base',base_value,'ic',icon,'label',label,
    'claimed',claimed_at IS NOT NULL,
    'reward',jsonb_build_object('gold',reward_gold,'food',reward_food,'wood',reward_wood,'iron',reward_iron)
  ) ORDER BY slot),'[]'::jsonb)
  INTO v_daily FROM seasonal_quest_assignments
  WHERE membership_id=p_membership AND period_type='daily' AND period_key=v_day;
  SELECT COALESCE(jsonb_agg(jsonb_build_object(
    'key',stat_key,'goal',goal,'base',base_value,'ic',icon,'label',label,
    'claimed',claimed_at IS NOT NULL,
    'reward',jsonb_build_object('gold',reward_gold,'food',reward_food,'wood',reward_wood,'iron',reward_iron)
  ) ORDER BY slot),'[]'::jsonb)
  INTO v_weekly FROM seasonal_quest_assignments
  WHERE membership_id=p_membership AND period_type='weekly' AND period_key=v_week;
  RETURN jsonb_build_object(
    'day',to_char(v_day,'YYYY-FMMM-FMDD'),
    'week',to_char(v_week,'YYYY-FMMM-FMDD'),
    'daily',v_daily,'weekly',v_weekly,
    'ach',get_seasonal_achievement_tiers(p_membership),
    'serverAuthoritative',true
  );
END
$$;

CREATE OR REPLACE FUNCTION claim_seasonal_quest(
  p_membership uuid,p_period_type text,p_slot integer
) RETURNS jsonb
LANGUAGE plpgsql
AS $$
DECLARE
  v_account uuid;
  v_period_key date;
  v_assignment seasonal_quest_assignments%ROWTYPE;
  v_stats jsonb;
  v_current bigint;
  v_gold_balance bigint;
  v_food_balance bigint;
  v_wood_balance bigint;
  v_stone_balance bigint;
  v_iron_balance bigint;
  v_reference text;
BEGIN
  IF p_period_type NOT IN ('daily','weekly') OR p_slot NOT BETWEEN 0 AND 3 THEN
    RAISE EXCEPTION 'invalid_quest_claim';
  END IF;
  SELECT account_id INTO v_account FROM season_memberships
  WHERE id=p_membership AND is_npc=false FOR UPDATE;
  IF v_account IS NULL THEN RAISE EXCEPTION 'membership_not_found'; END IF;

  v_period_key:=CASE WHEN p_period_type='daily' THEN current_date
    ELSE current_date-((extract(dow FROM current_date)::integer+1)%7) END;
  PERFORM ensure_seasonal_quests(p_membership);
  SELECT * INTO v_assignment FROM seasonal_quest_assignments
  WHERE membership_id=p_membership AND period_type=p_period_type
    AND period_key=v_period_key AND slot=p_slot FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'quest_not_found'; END IF;
  IF v_assignment.claimed_at IS NOT NULL THEN
    RETURN jsonb_build_object('ok',true,'alreadyClaimed',true,'period',p_period_type,'slot',p_slot,
      'reward',jsonb_build_object('gold',v_assignment.reward_gold,'food',v_assignment.reward_food,
        'wood',v_assignment.reward_wood,'iron',v_assignment.reward_iron));
  END IF;

  v_stats:=get_seasonal_progress(p_membership);
  v_current:=COALESCE((v_stats->>v_assignment.stat_key)::bigint,0);
  IF v_current-v_assignment.base_value<v_assignment.goal THEN RAISE EXCEPTION 'quest_not_complete'; END IF;

  UPDATE seasonal_quest_assignments SET claimed_at=now()
  WHERE membership_id=p_membership AND period_type=p_period_type AND period_key=v_period_key AND slot=p_slot;

  v_reference:='quest:'||p_membership::text||':'||p_period_type||':'||v_period_key::text||':'||p_slot::text;
  UPDATE account_wallets SET gold=gold+v_assignment.reward_gold,updated_at=now()
  WHERE account_id=v_account RETURNING gold INTO v_gold_balance;
  IF NOT FOUND THEN RAISE EXCEPTION 'account_wallet_missing'; END IF;
  INSERT INTO gold_ledger(account_id,delta,balance_after,reason,reference_key)
  VALUES(v_account,v_assignment.reward_gold,v_gold_balance,'quest_reward',v_reference);

  UPDATE seasonal_resources SET food=food+v_assignment.reward_food,wood=wood+v_assignment.reward_wood,
    stone=stone+v_assignment.reward_wood,iron=iron+v_assignment.reward_iron,updated_at=now()
  WHERE membership_id=p_membership
  RETURNING food,wood,stone,iron INTO v_food_balance,v_wood_balance,v_stone_balance,v_iron_balance;
  IF NOT FOUND THEN RAISE EXCEPTION 'seasonal_resources_missing'; END IF;
  INSERT INTO resource_ledger(membership_id,resource_code,delta,balance_after,reason,reference_key)
  VALUES
    (p_membership,'food',v_assignment.reward_food,v_food_balance,'quest_reward',v_reference||':food'),
    (p_membership,'wood',v_assignment.reward_wood,v_wood_balance,'quest_reward',v_reference||':wood'),
    (p_membership,'stone',v_assignment.reward_wood,v_stone_balance,'quest_reward',v_reference||':stone'),
    (p_membership,'iron',v_assignment.reward_iron,v_iron_balance,'quest_reward',v_reference||':iron');

  RETURN jsonb_build_object('ok',true,'period',p_period_type,'slot',p_slot,
    'reward',jsonb_build_object('gold',v_assignment.reward_gold,'food',v_assignment.reward_food,
      'wood',v_assignment.reward_wood,'stone',v_assignment.reward_wood,'iron',v_assignment.reward_iron),
    'balances',jsonb_build_object('gold',v_gold_balance,'food',v_food_balance,'wood',v_wood_balance,
      'stone',v_stone_balance,'iron',v_iron_balance));
END
$$;

COMMIT;
