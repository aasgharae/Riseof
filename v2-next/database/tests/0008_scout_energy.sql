DO $$
DECLARE
  v_account uuid;
  v_membership uuid;
  v_npc uuid;
  v_result jsonb;
  v_again jsonb;
  v_spies bigint;
  v_energy integer;
  v_march jsonb;
  v_march_id uuid;
BEGIN
  INSERT INTO accounts(telegram_id,first_name) VALUES('999999999990','Scout Energy CI')
    RETURNING id INTO v_account;
  SELECT membership_id INTO v_membership FROM join_active_season(v_account,'main');
  UPDATE seasonal_troops SET quantity=100,wounded=0
    WHERE membership_id=v_membership AND troop_code='spy';
  UPDATE seasonal_commanders SET is_unlocked=true,level=6
    WHERE membership_id=v_membership AND commander_code='kayan';
  UPDATE seasonal_commanders SET is_unlocked=true,level=6
    WHERE membership_id=v_membership AND commander_code='morgana';
  UPDATE seasonal_troops SET quantity=100,wounded=0
    WHERE membership_id=v_membership AND troop_code='swordsman';
  SELECT id INTO v_npc FROM npc_settlements
    WHERE season_id=(SELECT season_id FROM season_memberships WHERE id=v_membership)
      AND captured_by IS NULL ORDER BY id LIMIT 1;
  IF v_npc IS NULL THEN RAISE EXCEPTION 'NPC target not available'; END IF;
  -- Make the scout fixture deterministic regardless of randomly seeded NPC UUID ordering.
  UPDATE npc_settlements SET level=1,garrison='{"swordsman":1}'::jsonb,loot='{}'::jsonb WHERE id=v_npc;

  INSERT INTO seasonal_energy(membership_id,energy,energy_day)
    VALUES(v_membership,0,current_date-1)
    ON CONFLICT(membership_id) DO UPDATE SET energy=0,energy_day=current_date-1;
  v_result:=perform_seasonal_scout(v_membership,NULL,v_npc,20,'scout:ci:success001');
  IF v_result->>'ok'<>'true' OR v_result->'intel' IS NULL THEN
    RAISE EXCEPTION 'successful scout did not return intelligence';
  END IF;
  IF (v_result->>'energy')::integer<>98 THEN
    RAISE EXCEPTION 'daily energy did not reset and charge scout operation';
  END IF;
  SELECT quantity INTO v_spies FROM seasonal_troops
    WHERE membership_id=v_membership AND troop_code='spy';
  IF v_spies<>98 THEN RAISE EXCEPTION 'scout casualties were not deducted'; END IF;

  v_result:=perform_seasonal_scout(v_membership,NULL,v_npc,1,'scout:ci:failed001');
  IF v_result->>'ok'<>'false' OR (v_result->>'lost')::integer<>1 THEN
    RAISE EXCEPTION 'failed scout did not apply expected spy losses';
  END IF;
  IF (v_result->>'energy')::integer<>96 THEN RAISE EXCEPTION 'failed scout did not consume energy'; END IF;

  UPDATE seasonal_troops SET quantity=100000,wounded=0
    WHERE membership_id=v_membership AND troop_code='spy';
  v_result:=perform_seasonal_scout(v_membership,NULL,v_npc,70000,'scout:ci:large70000');
  IF v_result->>'ok'<>'true' OR (v_result->>'lost')::integer<>7000 THEN
    RAISE EXCEPTION '70k scout operation did not resolve with expected losses';
  END IF;
  SELECT quantity INTO v_spies FROM seasonal_troops
    WHERE membership_id=v_membership AND troop_code='spy';
  IF v_spies<>93000 THEN RAISE EXCEPTION '70k scout casualties were not deducted exactly'; END IF;
  SELECT energy INTO v_energy FROM seasonal_energy WHERE membership_id=v_membership;
  IF v_energy<>94 THEN RAISE EXCEPTION 'large scout energy accounting mismatch'; END IF;

  v_march:=dispatch_march(v_membership,NULL,v_npc,'{"swordsman":10}'::jsonb,'morgana','march:energy:ci0001');
  v_again:=dispatch_march(v_membership,NULL,v_npc,'{"swordsman":10}'::jsonb,'morgana','march:energy:ci0001');
  IF v_march->>'marchId' IS DISTINCT FROM v_again->>'marchId' THEN
    RAISE EXCEPTION 'march idempotency failed with energy accounting';
  END IF;
  v_march_id:=(v_march->>'marchId')::uuid;
  SELECT energy INTO v_energy FROM seasonal_energy WHERE membership_id=v_membership;
  IF v_energy<>91 THEN RAISE EXCEPTION 'Morgana level-6 march energy must be charged once at 3, actual %',v_energy; END IF;
  IF (SELECT count(*) FROM marches WHERE id=v_march_id)<>1 THEN
    RAISE EXCEPTION 'duplicate march inserted';
  END IF;
END $$;
