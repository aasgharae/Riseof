DO $$
DECLARE
  v_account uuid;
  v_membership uuid;
  v_result jsonb;
  v_tokens integer;
  v_level integer;
BEGIN
  INSERT INTO accounts(telegram_id,first_name) VALUES('999999999985','Commander CI')
    RETURNING id INTO v_account;
  SELECT membership_id INTO v_membership FROM join_active_season(v_account,'main');

  IF NOT EXISTS(SELECT 1 FROM seasonal_commanders
    WHERE membership_id=v_membership AND commander_code='lagerta' AND is_unlocked) THEN
    RAISE EXCEPTION 'initial Canvas commander is not unlocked';
  END IF;

  v_result:=unlock_seasonal_commander(v_membership,'ariana');
  IF v_result->>'commanderCode'<>'ariana' THEN RAISE EXCEPTION 'commander unlock failed'; END IF;
  SELECT commander_tokens INTO v_tokens FROM seasonal_profiles WHERE membership_id=v_membership;
  IF v_tokens<>0 THEN RAISE EXCEPTION 'commander token was not consumed'; END IF;

  PERFORM activate_seasonal_commander(v_membership,'ariana');
  IF NOT EXISTS(SELECT 1 FROM seasonal_commanders WHERE membership_id=v_membership
    AND commander_code='ariana' AND is_active) THEN RAISE EXCEPTION 'active commander not saved'; END IF;

  UPDATE seasonal_profiles SET commander_emblems=5 WHERE membership_id=v_membership;
  v_result:=upgrade_seasonal_commander(v_membership,'ariana');
  IF (v_result->>'level')::integer<>2 THEN RAISE EXCEPTION 'commander upgrade failed'; END IF;

  UPDATE seasonal_buildings SET level=10 WHERE membership_id=v_membership AND building_code='keep';
  v_result:=grant_seasonal_commander_tokens(v_membership,10);
  IF (v_result->>'tokens')::integer<>1 THEN RAISE EXCEPTION 'keep milestone did not grant commander token'; END IF;
END $$;
