DO $$
DECLARE
  v_account uuid;
  v_membership uuid;
  v_total integer;
  v_unlocked integer;
  v_active integer;
BEGIN
  INSERT INTO accounts(telegram_id,first_name) VALUES('999999999996','Commander CI')
    RETURNING id INTO v_account;
  SELECT membership_id INTO v_membership FROM join_active_season(v_account,'main');

  SELECT count(*),count(*) FILTER(WHERE is_unlocked),count(*) FILTER(WHERE is_active)
    INTO v_total,v_unlocked,v_active
    FROM seasonal_commanders WHERE membership_id=v_membership;
  IF v_total<>12 OR v_unlocked<>1 OR v_active<>1 THEN
    RAISE EXCEPTION 'new commander roster incorrect: total %, unlocked %, active %',v_total,v_unlocked,v_active;
  END IF;
  IF NOT EXISTS(SELECT 1 FROM seasonal_profiles WHERE membership_id=v_membership) THEN
    RAISE EXCEPTION 'seasonal profile was not initialized';
  END IF;

  INSERT INTO game_admins(telegram_id,added_by) VALUES('999999999995','237446410');
  IF NOT EXISTS(SELECT 1 FROM game_admins WHERE telegram_id='999999999995') THEN
    RAISE EXCEPTION 'admin access record not created';
  END IF;
  INSERT INTO admin_audit_log(actor_telegram_id,action,target_membership_id,details)
    VALUES('237446410','test_admin_action',v_membership,'{"source":"ci"}'::jsonb);
  IF NOT EXISTS(SELECT 1 FROM admin_audit_log WHERE action='test_admin_action' AND target_membership_id=v_membership) THEN
    RAISE EXCEPTION 'admin audit row missing';
  END IF;
END $$;
