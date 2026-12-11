DO $$
DECLARE
  v_a uuid;
  v_b uuid;
  v_c uuid;
  v_d uuid;
  v_first jsonb;
  v_retry jsonb;
  v_next jsonb;
  v_gap jsonb;
  v_reward jsonb;
  v_today date := (clock_timestamp() AT TIME ZONE 'UTC')::date;
BEGIN
  INSERT INTO accounts(telegram_id,first_name) VALUES ('991700001','Streak first') RETURNING id INTO v_a;
  INSERT INTO accounts(telegram_id,first_name) VALUES ('991700002','Streak next') RETURNING id INTO v_b;
  INSERT INTO accounts(telegram_id,first_name) VALUES ('991700003','Streak gap') RETURNING id INTO v_c;
  INSERT INTO accounts(telegram_id,first_name) VALUES ('991700004','Streak reward') RETURNING id INTO v_d;

  -- First claim and same-day retry are idempotent.
  v_first := claim_daily_streak(v_a);
  v_retry := claim_daily_streak(v_a);
  IF (v_first->>'currentStreak')::int <> 1 OR
     (v_retry->>'currentStreak')::int <> 1 OR
     (v_retry->>'totalActiveDays')::int <> 1 OR
     NOT (v_retry->>'alreadyClaimedToday')::boolean THEN
    RAISE EXCEPTION 'same-day streak claim was not idempotent: %, %',v_first,v_retry;
  END IF;

  -- Consecutive UTC date increments the current streak while preserving best.
  INSERT INTO account_streaks(account_id,current_streak,best_streak,total_active_days,last_claim_date)
  VALUES(v_b,4,9,20,v_today-1);
  v_next := claim_daily_streak(v_b);
  IF (v_next->>'currentStreak')::int <> 5 OR
     (v_next->>'bestStreak')::int <> 9 OR
     (v_next->>'totalActiveDays')::int <> 21 THEN
    RAISE EXCEPTION 'consecutive-day streak transition failed: %',v_next;
  END IF;

  -- A missed full UTC day resets current streak, never the personal record.
  INSERT INTO account_streaks(account_id,current_streak,best_streak,total_active_days,last_claim_date)
  VALUES(v_c,5,9,30,v_today-2);
  v_gap := claim_daily_streak(v_c);
  IF (v_gap->>'currentStreak')::int <> 1 OR
     (v_gap->>'bestStreak')::int <> 9 OR
     (v_gap->>'totalActiveDays')::int <> 31 THEN
    RAISE EXCEPTION 'missed-day reset failed: %',v_gap;
  END IF;

  -- One-year castle entitlement is issued once, even on repeated claims.
  INSERT INTO account_streaks(account_id,current_streak,best_streak,total_active_days,last_claim_date)
  VALUES(v_d,365,365,365,v_today);
  v_reward := claim_daily_streak(v_d);
  IF NOT EXISTS(SELECT 1 FROM account_streak_rewards
    WHERE account_id=v_d AND reward_code='castle-streak-365' AND threshold_days=365) THEN
    RAISE EXCEPTION '365-day castle reward was not granted';
  END IF;
  PERFORM claim_daily_streak(v_d);
  IF (SELECT count(*) FROM account_streak_rewards
      WHERE account_id=v_d AND reward_code='castle-streak-365') <> 1 THEN
    RAISE EXCEPTION '365-day castle reward was granted more than once';
  END IF;

  DELETE FROM accounts WHERE id IN (v_a,v_b,v_c,v_d);
END $$;
