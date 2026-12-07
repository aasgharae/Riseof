-- Permanent account-level daily streaks. Independent of seasons/world memberships.
BEGIN;

CREATE TABLE IF NOT EXISTS account_streaks (
  account_id uuid PRIMARY KEY REFERENCES accounts(id) ON DELETE CASCADE,
  current_streak integer NOT NULL DEFAULT 0 CHECK (current_streak >= 0),
  best_streak integer NOT NULL DEFAULT 0 CHECK (best_streak >= current_streak),
  total_active_days bigint NOT NULL DEFAULT 0 CHECK (total_active_days >= 0),
  last_claim_date date,
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS account_streak_claims (
  account_id uuid NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
  claim_date date NOT NULL,
  streak_after integer NOT NULL CHECK (streak_after >= 1),
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY(account_id,claim_date)
);
CREATE INDEX IF NOT EXISTS account_streak_claims_history_idx
  ON account_streak_claims(account_id,claim_date DESC);

CREATE TABLE IF NOT EXISTS account_streak_rewards (
  account_id uuid NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
  reward_code text NOT NULL,
  threshold_days integer NOT NULL CHECK (threshold_days > 0),
  granted_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY(account_id,reward_code)
);

-- Server clock only. The client cannot submit a date, streak value, or reward code.
CREATE OR REPLACE FUNCTION claim_daily_streak(p_account_id uuid)
RETURNS jsonb LANGUAGE plpgsql AS $$
DECLARE
  v_today date := (clock_timestamp() AT TIME ZONE 'UTC')::date;
  v_row account_streaks%ROWTYPE;
  v_current integer;
  v_best integer;
  v_claimed boolean := false;
  v_reward jsonb := '[]'::jsonb;
BEGIN
  IF NOT EXISTS (SELECT 1 FROM accounts WHERE id=p_account_id AND is_banned=false) THEN
    RAISE EXCEPTION 'account_not_eligible';
  END IF;

  INSERT INTO account_streaks(account_id)
  VALUES(p_account_id)
  ON CONFLICT(account_id) DO NOTHING;

  SELECT * INTO v_row FROM account_streaks
  WHERE account_id=p_account_id FOR UPDATE;

  IF v_row.last_claim_date IS DISTINCT FROM v_today THEN
    IF v_row.last_claim_date = v_today - 1 THEN
      v_current := v_row.current_streak + 1;
    ELSE
      v_current := 1;
    END IF;
    v_best := GREATEST(v_row.best_streak,v_current);

    INSERT INTO account_streak_claims(account_id,claim_date,streak_after)
    VALUES(p_account_id,v_today,v_current)
    ON CONFLICT(account_id,claim_date) DO NOTHING;

    IF FOUND THEN
      UPDATE account_streaks SET current_streak=v_current,best_streak=v_best,
        total_active_days=total_active_days+1,last_claim_date=v_today,updated_at=now()
      WHERE account_id=p_account_id;
      v_claimed := true;
    END IF;
  END IF;

  -- Permanent 365-day cosmetic entitlement; unique key makes retries safe.
  IF (SELECT best_streak FROM account_streaks WHERE account_id=p_account_id) >= 365 THEN
    INSERT INTO account_streak_rewards(account_id,reward_code,threshold_days)
    VALUES(p_account_id,'castle-streak-365',365)
    ON CONFLICT(account_id,reward_code) DO NOTHING;
  END IF;

  SELECT COALESCE(jsonb_agg(jsonb_build_object(
    'code',reward_code,'thresholdDays',threshold_days,'grantedAt',granted_at
  ) ORDER BY threshold_days),'[]'::jsonb)
  INTO v_reward FROM account_streak_rewards WHERE account_id=p_account_id;

  SELECT * INTO v_row FROM account_streaks WHERE account_id=p_account_id;
  RETURN jsonb_build_object(
    'currentStreak',v_row.current_streak,
    'bestStreak',v_row.best_streak,
    'totalActiveDays',v_row.total_active_days,
    'lastClaimDate',v_row.last_claim_date,
    'claimedToday',v_row.last_claim_date=v_today AND v_claimed,
    'alreadyClaimedToday',v_row.last_claim_date=v_today AND NOT v_claimed,
    'nextMilestone',CASE WHEN v_row.current_streak<7 THEN 7
      WHEN v_row.current_streak<30 THEN 30
      WHEN v_row.current_streak<90 THEN 90
      WHEN v_row.current_streak<180 THEN 180
      WHEN v_row.current_streak<365 THEN 365 ELSE NULL END,
    'rewards',v_reward
  );
END $$;

COMMIT;
