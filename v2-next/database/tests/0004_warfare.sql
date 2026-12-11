DO $$
DECLARE
  v_account uuid;
  v_membership uuid;
  v_npc uuid;
  v_march jsonb;
  v_again jsonb;
  v_march_id uuid;
  v_before bigint;
  v_after bigint;
  v_survivors jsonb;
  v_wounded jsonb;
  v_wounded_count bigint;
  v_reports integer;
  v_march2 jsonb;
  v_march2_id uuid;
  v_loot jsonb;
  v_food_before bigint;
  v_food_after bigint;
BEGIN
  INSERT INTO accounts(telegram_id,first_name) VALUES('999999999997','Warfare CI')
    RETURNING id INTO v_account;
  SELECT membership_id INTO v_membership FROM join_active_season(v_account,'main');
  UPDATE seasonal_troops SET quantity=100 WHERE membership_id=v_membership AND troop_code='swordsman';
  SELECT id INTO v_npc FROM npc_settlements
    WHERE season_id=(SELECT season_id FROM season_memberships WHERE id=v_membership)
    ORDER BY id LIMIT 1;
  UPDATE npc_settlements SET level=1,garrison='{"swordsman":50}'::jsonb WHERE id=v_npc;

  SELECT quantity INTO v_before FROM seasonal_troops
    WHERE membership_id=v_membership AND troop_code='swordsman';
  v_march:=dispatch_march(v_membership,NULL,v_npc,'{"swordsman":40}'::jsonb,NULL,'march:warfare:ci0001');
  v_again:=dispatch_march(v_membership,NULL,v_npc,'{"swordsman":40}'::jsonb,NULL,'march:warfare:ci0001');
  IF v_march->>'marchId' IS DISTINCT FROM v_again->>'marchId' THEN
    RAISE EXCEPTION 'march idempotency returned a different march';
  END IF;
  v_march_id:=(v_march->>'marchId')::uuid;
  SELECT quantity INTO v_after FROM seasonal_troops
    WHERE membership_id=v_membership AND troop_code='swordsman';
  IF v_after<>v_before-40 THEN RAISE EXCEPTION 'army not deducted exactly once: % -> %',v_before,v_after; END IF;

  UPDATE marches SET departs_at=now()-interval '2 seconds', arrives_at=now()-interval '1 second' WHERE id=v_march_id;
  IF settle_due_marches(20)<1 THEN RAISE EXCEPTION 'due attack march was not settled'; END IF;
  IF (SELECT status FROM marches WHERE id=v_march_id)<>'returning' THEN
    RAISE EXCEPTION 'battle did not transition to returning';
  END IF;
  IF (SELECT count(*) FROM battle_reports WHERE march_id=v_march_id)<>1 THEN
    RAISE EXCEPTION 'battle report was not written exactly once';
  END IF;

  SELECT survivor_manifest,wounded_manifest INTO v_survivors,v_wounded FROM marches WHERE id=v_march_id;
  IF COALESCE((v_wounded->>'swordsman')::bigint,0)<1 THEN
    RAISE EXCEPTION 'battle did not create wounded survivors';
  END IF;
  UPDATE marches SET departs_at=now()-interval '2 seconds', arrives_at=now()-interval '1 second' WHERE id=v_march_id;
  PERFORM settle_due_marches(20);
  IF (SELECT status FROM marches WHERE id=v_march_id)<>'completed' THEN
    RAISE EXCEPTION 'return march did not complete';
  END IF;
  SELECT quantity INTO v_after FROM seasonal_troops
    WHERE membership_id=v_membership AND troop_code='swordsman';
  SELECT wounded INTO v_wounded_count FROM seasonal_troops
    WHERE membership_id=v_membership AND troop_code='swordsman';
  IF v_after<>(v_before-40)+COALESCE((v_survivors->>'swordsman')::bigint,0)+COALESCE((v_wounded->>'swordsman')::bigint,0) THEN
    RAISE EXCEPTION 'surviving and wounded troops were not returned correctly: %',v_after;
  END IF;
  IF v_wounded_count<>COALESCE((v_wounded->>'swordsman')::bigint,0) THEN
    RAISE EXCEPTION 'wounded troops were not registered in hospital: %',v_wounded_count;
  END IF;

  SELECT count(*) INTO v_reports FROM battle_reports WHERE march_id=v_march_id;
  IF v_reports<>1 THEN RAISE EXCEPTION 'duplicate battle report created'; END IF;

  SELECT food INTO v_food_before FROM seasonal_resources WHERE membership_id=v_membership;
  v_march2:=dispatch_march(v_membership,NULL,v_npc,'{"swordsman":70}'::jsonb,NULL,'march:warfare:ci0002');
  v_march2_id:=(v_march2->>'marchId')::uuid;
  UPDATE marches SET departs_at=now()-interval '2 seconds', arrives_at=now()-interval '1 second' WHERE id=v_march2_id;
  PERFORM settle_due_marches(20);
  SELECT loot_manifest INTO v_loot FROM marches WHERE id=v_march2_id;
  IF COALESCE((v_loot->>'food')::bigint,0)<1 THEN RAISE EXCEPTION 'successful NPC conquest did not generate carried loot'; END IF;
  UPDATE marches SET departs_at=now()-interval '2 seconds', arrives_at=now()-interval '1 second' WHERE id=v_march2_id;
  PERFORM settle_due_marches(20);
  SELECT food INTO v_food_after FROM seasonal_resources WHERE membership_id=v_membership;
  IF v_food_after<=v_food_before THEN RAISE EXCEPTION 'NPC loot was not credited on return'; END IF;
  IF (SELECT captured_by FROM npc_settlements WHERE id=v_npc)<>v_membership THEN
    RAISE EXCEPTION 'successful NPC conquest did not persist ownership';
  END IF;
END $$;
