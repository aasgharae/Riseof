-- Preserve retry idempotency without rewriting an applied historical migration.
BEGIN;

CREATE OR REPLACE FUNCTION claim_seasonal_achievement(
  p_membership uuid,p_achievement_id text
) RETURNS jsonb
LANGUAGE plpgsql
AS $$
DECLARE
  v_account uuid;
  v_stat_key text;
  v_goals bigint[];
  v_tier integer;
  v_goal bigint;
  v_stats jsonb;
  v_current numeric;
  v_gold bigint;
  v_food bigint;
  v_iron bigint;
  v_gold_balance bigint;
  v_food_balance bigint;
  v_iron_balance bigint;
  v_claimed seasonal_achievement_claims%ROWTYPE;
BEGIN
  SELECT account_id INTO v_account
  FROM season_memberships
  WHERE id=p_membership AND is_npc=false
  FOR UPDATE;
  IF v_account IS NULL THEN RAISE EXCEPTION 'membership_not_found'; END IF;

  SELECT stat_key,goals INTO v_stat_key,v_goals
  FROM achievement_catalog
  WHERE achievement_id=p_achievement_id AND enabled;
  IF NOT FOUND THEN RAISE EXCEPTION 'achievement_not_found'; END IF;

  SELECT count(*)::integer INTO v_tier
  FROM seasonal_achievement_claims
  WHERE membership_id=p_membership AND achievement_id=p_achievement_id;
  IF v_tier>=cardinality(v_goals) THEN
    RETURN jsonb_build_object('ok',true,'alreadyComplete',true,'achievementId',p_achievement_id,'tier',v_tier);
  END IF;

  v_goal:=v_goals[v_tier+1];
  v_stats:=get_seasonal_progress(p_membership);
  v_current:=COALESCE((v_stats->>v_stat_key)::numeric,0);
  IF v_current<v_goal THEN
    IF v_tier>0 THEN
      SELECT * INTO v_claimed FROM seasonal_achievement_claims
      WHERE membership_id=p_membership AND achievement_id=p_achievement_id AND tier=v_tier-1;
      RETURN jsonb_build_object('ok',true,'alreadyClaimed',true,'achievementId',p_achievement_id,
        'tier',v_tier-1,'reward',jsonb_build_object('gold',v_claimed.reward_gold,'food',v_claimed.reward_food,'iron',v_claimed.reward_iron));
    END IF;
    RAISE EXCEPTION 'achievement_not_complete';
  END IF;

  v_gold:=(ARRAY[150,400,1000,2500,6000]::bigint[])[LEAST(v_tier+1,5)];
  v_food:=700*(v_tier+1);
  v_iron:=250*(v_tier+1);

  INSERT INTO seasonal_achievement_claims(membership_id,achievement_id,tier,reward_gold,reward_food,reward_iron)
  VALUES(p_membership,p_achievement_id,v_tier,v_gold,v_food,v_iron)
  ON CONFLICT(membership_id,achievement_id,tier) DO NOTHING;
  IF NOT FOUND THEN
    SELECT * INTO v_claimed FROM seasonal_achievement_claims
    WHERE membership_id=p_membership AND achievement_id=p_achievement_id AND tier=v_tier;
    RETURN jsonb_build_object('ok',true,'alreadyClaimed',true,'achievementId',p_achievement_id,
      'tier',v_tier,'reward',jsonb_build_object('gold',v_claimed.reward_gold,'food',v_claimed.reward_food,'iron',v_claimed.reward_iron));
  END IF;

  UPDATE account_wallets SET gold=gold+v_gold,updated_at=now()
  WHERE account_id=v_account RETURNING gold INTO v_gold_balance;
  IF NOT FOUND THEN RAISE EXCEPTION 'account_wallet_missing'; END IF;
  INSERT INTO gold_ledger(account_id,delta,balance_after,reason,reference_key)
  VALUES(v_account,v_gold,v_gold_balance,'achievement_reward',
    'achievement:'||p_membership::text||':'||p_achievement_id||':'||v_tier::text);

  UPDATE seasonal_resources SET food=food+v_food,iron=iron+v_iron,updated_at=now()
  WHERE membership_id=p_membership RETURNING food,iron INTO v_food_balance,v_iron_balance;
  IF NOT FOUND THEN RAISE EXCEPTION 'seasonal_resources_missing'; END IF;
  INSERT INTO resource_ledger(membership_id,resource_code,delta,balance_after,reason,reference_key)
  VALUES
    (p_membership,'food',v_food,v_food_balance,'achievement_reward','achievement:'||p_achievement_id||':'||v_tier::text||':food'),
    (p_membership,'iron',v_iron,v_iron_balance,'achievement_reward','achievement:'||p_achievement_id||':'||v_tier::text||':iron');

  RETURN jsonb_build_object('ok',true,'achievementId',p_achievement_id,'tier',v_tier,
    'nextTier',v_tier+1,'reward',jsonb_build_object('gold',v_gold,'food',v_food,'iron',v_iron),
    'balances',jsonb_build_object('gold',v_gold_balance,'food',v_food_balance,'iron',v_iron_balance));
END
$$;

COMMIT;
