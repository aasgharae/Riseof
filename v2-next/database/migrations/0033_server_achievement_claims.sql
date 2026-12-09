-- Server-authoritative permanent achievement claims.
BEGIN;

CREATE TABLE IF NOT EXISTS achievement_catalog (
  achievement_id text PRIMARY KEY CHECK (achievement_id ~ '^[A-Za-z][A-Za-z0-9]{1,40}$'),
  stat_key text NOT NULL CHECK (stat_key ~ '^[A-Za-z][A-Za-z0-9]{1,40}$'),
  goals bigint[] NOT NULL CHECK (cardinality(goals) BETWEEN 1 AND 5 AND array_position(goals,0) IS NULL),
  enabled boolean NOT NULL DEFAULT true
);

INSERT INTO achievement_catalog(achievement_id,stat_key,goals) VALUES
 ('conquered','conquered',ARRAY[1,10,50,150,400]::bigint[]),
 ('kills','kills',ARRAY[1000,10000,100000,1000000]::bigint[]),
 ('won','won',ARRAY[1,25,100,500]::bigint[]),
 ('trained','trained',ARRAY[1000,10000,100000]::bigint[]),
 ('defended','defended',ARRAY[1,10,50]::bigint[]),
 ('sites','sites',ARRAY[1,10,30]::bigint[]),
 ('healed','healed',ARRAY[1000,10000,100000]::bigint[]),
 ('keepLevel','keepLevel',ARRAY[5,10,20,30]::bigint[]),
 ('power','power',ARRAY[10000,100000,1000000,10000000]::bigint[]),
 ('armyCount','armyCount',ARRAY[5000,25000,100000,300000]::bigint[]),
 ('wallLevel','wallLevel',ARRAY[5,10,20,30]::bigint[]),
 ('hideoutLevel','hideoutLevel',ARRAY[5,10,20,30]::bigint[]),
 ('hospitalLevel','hospitalLevel',ARRAY[5,10,20,30]::bigint[]),
 ('buildingsLevel','buildingsLevel',ARRAY[30,70,140,250]::bigint[]),
 ('resourceStock','resourceStock',ARRAY[5000,15000,40000,100000]::bigint[]),
 ('goldStock','goldStock',ARRAY[500,2500,10000,50000]::bigint[]),
 ('commanderCount','commanderCount',ARRAY[1,2,3,4]::bigint[]),
 ('campCount','campCount',ARRAY[1,2,3,5]::bigint[]),
 ('bossDamage','bossDamage',ARRAY[10000,100000,1000000,10000000]::bigint[]),
 ('bossHits','bossHits',ARRAY[1,10,50,100]::bigint[]),
 ('spyCount','spyCount',ARRAY[10,50,250,1000]::bigint[]),
 ('clanJoined','clanJoined',ARRAY[1]::bigint[]),
 ('marcher','marches',ARRAY[10,50,200,1000]::bigint[]),
 ('builder','upgraded',ARRAY[10,50,200,500]::bigint[]),
 ('trainer','trained',ARRAY[5000,50000,250000,1000000]::bigint[]),
 ('healer','healed',ARRAY[500,5000,50000,250000]::bigint[]),
 ('explorer','sites',ARRAY[5,25,100,500]::bigint[]),
 ('guardian','defended',ARRAY[5,25,100,500]::bigint[]),
 ('fieldHero','won',ARRAY[10,50,250,1000]::bigint[]),
 ('warstorm','kills',ARRAY[5000,50000,500000,5000000]::bigint[]),
 ('expansionist','conquered',ARRAY[5,25,100,500]::bigint[]),
 ('legendpower','power',ARRAY[50000,250000,1000000,5000000]::bigint[]),
 ('seasonChampion','seasonWins',ARRAY[1,2,3,5]::bigint[]),
 ('seasonElite','seasonTop10',ARRAY[1,3,5,10]::bigint[]),
 ('seasonVeteran','seasonParticipations',ARRAY[1,3,6,12]::bigint[])
ON CONFLICT(achievement_id) DO UPDATE SET stat_key=EXCLUDED.stat_key,goals=EXCLUDED.goals,enabled=true;

CREATE TABLE IF NOT EXISTS seasonal_achievement_claims (
  membership_id uuid NOT NULL REFERENCES season_memberships(id) ON DELETE CASCADE,
  achievement_id text NOT NULL REFERENCES achievement_catalog(achievement_id),
  tier integer NOT NULL CHECK (tier>=0),
  reward_gold bigint NOT NULL CHECK (reward_gold>0),
  reward_food bigint NOT NULL CHECK (reward_food>0),
  reward_iron bigint NOT NULL CHECK (reward_iron>0),
  claimed_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY(membership_id,achievement_id,tier)
);
CREATE INDEX IF NOT EXISTS seasonal_achievement_claims_membership_idx
  ON seasonal_achievement_claims(membership_id,achievement_id,tier);

CREATE OR REPLACE FUNCTION get_seasonal_achievement_tiers(p_membership uuid)
RETURNS jsonb
LANGUAGE sql
STABLE
AS $$
  SELECT COALESCE(jsonb_object_agg(achievement_id,next_tier),'{}'::jsonb)
  FROM (
    SELECT achievement_id,(max(tier)+1)::integer AS next_tier
    FROM seasonal_achievement_claims
    WHERE membership_id=p_membership
    GROUP BY achievement_id
  ) tiers
$$;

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
