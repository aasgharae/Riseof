DO $$
DECLARE
  v_account uuid;
  v_membership uuid;
  v_saved record;
  v_gold jsonb;
  v_balance bigint;
BEGIN
  INSERT INTO accounts(telegram_id,first_name) VALUES('999999999986','Compatibility CI')
    RETURNING id INTO v_account;
  SELECT membership_id INTO v_membership FROM join_active_season(v_account,'main');

  SELECT * INTO v_saved FROM save_seasonal_player_state(
    v_membership,
    '{"profile":{"name":"Compatibility CI","avatarId":"base-warrior-f"}}'::jsonb,
    0
  );
  IF v_saved.state_version<>1 OR v_saved.data->'profile'->>'name'<>'Compatibility CI' THEN
    RAISE EXCEPTION 'seasonal player state did not persist';
  END IF;

  BEGIN
    PERFORM * FROM save_seasonal_player_state(v_membership,'{}'::jsonb,0);
    RAISE EXCEPTION 'state version conflict was not enforced';
  EXCEPTION WHEN OTHERS THEN
    IF SQLERRM<>'state_version_conflict' THEN RAISE; END IF;
  END;

  PERFORM set_player_cosmetics(v_membership,NULL,'castle-dragon',NULL);
  IF (SELECT castle_skin_id FROM seasonal_profiles WHERE membership_id=v_membership)<>'castle-dragon' THEN
    RAISE EXCEPTION 'castle skin was not saved';
  END IF;

  SELECT spend_account_gold(v_membership,10,'profile_frame','compat:spend:0001') INTO v_gold;
  IF (v_gold->>'gold')::bigint<>2990 THEN RAISE EXCEPTION 'gold spend result is incorrect'; END IF;
  SELECT gold INTO v_balance FROM account_wallets WHERE account_id=v_account;
  IF v_balance<>2990 THEN RAISE EXCEPTION 'gold ledger balance is incorrect'; END IF;

  RAISE NOTICE 'V2 client compatibility invariants passed';
END $$;
