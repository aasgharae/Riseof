DO $$
DECLARE
  v_attacker_account uuid;
  v_defender_account uuid;
  v_attacker uuid;
  v_defender uuid;
  v_march jsonb;
  v_march_id uuid;
  v_report jsonb;
  v_before bigint;
  v_after bigint;
  v_wounded bigint;
  v_npc uuid;
  v_recall jsonb;
  v_upgrade jsonb;
  v_upgrade_again jsonb;
  v_queue uuid;
  v_level integer;
BEGIN
  INSERT INTO accounts(telegram_id,first_name) VALUES('999999999994','PvP Attacker')
    RETURNING id INTO v_attacker_account;
  INSERT INTO accounts(telegram_id,first_name) VALUES('999999999993','PvP Defender')
    RETURNING id INTO v_defender_account;
  SELECT membership_id INTO v_attacker FROM join_active_season(v_attacker_account,'main');
  SELECT membership_id INTO v_defender FROM join_active_season(v_defender_account,'main');

  UPDATE seasonal_resources SET food=1000000,wood=1000000,stone=1000000,iron=1000000
    WHERE membership_id IN (v_attacker,v_defender);
  UPDATE seasonal_troops SET quantity=1000,wounded=0
    WHERE membership_id=v_attacker AND troop_code='swordsman';
  UPDATE seasonal_troops SET quantity=10,wounded=0
    WHERE membership_id=v_defender AND troop_code='swordsman';

  SELECT quantity INTO v_before FROM seasonal_troops
    WHERE membership_id=v_attacker AND troop_code='swordsman';
  v_march:=dispatch_march(v_attacker,v_defender,NULL,'{"swordsman":1000}'::jsonb,NULL,'march:pvp:ci0001');
  v_march_id:=(v_march->>'marchId')::uuid;
  UPDATE marches SET departs_at=now()-interval '2 seconds', arrives_at=now()-interval '1 second' WHERE id=v_march_id;
  IF settle_due_marches(50)<1 THEN RAISE EXCEPTION 'PvP attack did not resolve'; END IF;

  IF (SELECT status FROM marches WHERE id=v_march_id)<>'returning' THEN
    RAISE EXCEPTION 'PvP march did not enter return state';
  END IF;
  SELECT report INTO v_report FROM battle_reports WHERE march_id=v_march_id;
  IF v_report IS NULL OR v_report->>'attackerWon'<>'true' THEN
    RAISE EXCEPTION 'PvP victory report missing or incorrect';
  END IF;
  IF v_report->'defenderSent'->>'swordsman'<>'10' THEN
    RAISE EXCEPTION 'battle report did not preserve original defender army';
  END IF;
  SELECT quantity,wounded INTO v_after,v_wounded FROM seasonal_troops
    WHERE membership_id=v_defender AND troop_code='swordsman';
  IF v_after<1 OR v_wounded<1 OR v_wounded>v_after THEN
    RAISE EXCEPTION 'PvP defender wounded and casualty accounting is invalid';
  END IF;

  UPDATE marches SET departs_at=now()-interval '2 seconds', arrives_at=now()-interval '1 second' WHERE id=v_march_id;
  PERFORM settle_due_marches(50);
  IF (SELECT status FROM marches WHERE id=v_march_id)<>'completed' THEN
    RAISE EXCEPTION 'PvP return journey did not complete';
  END IF;
  SELECT quantity,wounded INTO v_after,v_wounded FROM seasonal_troops
    WHERE membership_id=v_attacker AND troop_code='swordsman';
  IF v_after<=0 OR v_wounded<0 OR v_wounded>v_after THEN
    RAISE EXCEPTION 'PvP attacker survivors were not returned correctly';
  END IF;
  IF (SELECT count(*) FROM battle_reports WHERE march_id=v_march_id)<>1 THEN
    RAISE EXCEPTION 'PvP battle report was duplicated';
  END IF;

  SELECT id INTO v_npc FROM npc_settlements
    WHERE season_id=(SELECT season_id FROM season_memberships WHERE id=v_attacker)
      AND captured_by IS NULL ORDER BY id LIMIT 1;
  IF v_npc IS NULL THEN RAISE EXCEPTION 'unowned NPC settlement not found for recall test'; END IF;
  UPDATE seasonal_troops SET quantity=quantity+10 WHERE membership_id=v_attacker AND troop_code='swordsman';
  v_march:=dispatch_march(v_attacker,NULL,v_npc,'{"swordsman":5}'::jsonb,NULL,'march:recall:ci0001');
  v_march_id:=(v_march->>'marchId')::uuid;
  v_recall:=recall_player_march(v_attacker,v_march_id);
  IF v_recall->>'status'<>'returning' THEN RAISE EXCEPTION 'march recall did not start return'; END IF;
  UPDATE marches SET departs_at=now()-interval '2 seconds', arrives_at=now()-interval '1 second' WHERE id=v_march_id;
  PERFORM settle_due_marches(50);
  IF (SELECT status FROM marches WHERE id=v_march_id)<>'completed' THEN
    RAISE EXCEPTION 'recalled march did not return';
  END IF;
  IF (SELECT count(*) FROM battle_reports WHERE march_id=v_march_id)<>0 THEN
    RAISE EXCEPTION 'recalled march incorrectly generated a battle report';
  END IF;

  UPDATE seasonal_resources SET food=1000000,wood=1000000,stone=1000000,iron=1000000
    WHERE membership_id=v_attacker;
  SELECT level INTO v_level FROM seasonal_buildings WHERE membership_id=v_attacker AND building_code='keep';
  v_upgrade:=queue_building_upgrade(v_attacker,'keep','build:ci:upgrade0001');
  v_upgrade_again:=queue_building_upgrade(v_attacker,'keep','build:ci:upgrade0001');
  IF v_upgrade->>'queueId' IS DISTINCT FROM v_upgrade_again->>'queueId' THEN
    RAISE EXCEPTION 'building upgrade idempotency failed';
  END IF;
  v_queue:=(v_upgrade->>'queueId')::uuid;
  IF (SELECT level FROM seasonal_buildings WHERE membership_id=v_attacker AND building_code='keep')<>v_level THEN
    RAISE EXCEPTION 'building level changed before queue completion';
  END IF;
  UPDATE seasonal_queues SET starts_at=now()-interval '2 seconds',completes_at=now()-interval '1 second' WHERE id=v_queue;
  PERFORM settle_due_queues(v_attacker,100);
  IF (SELECT level FROM seasonal_buildings WHERE membership_id=v_attacker AND building_code='keep')<>v_level+1 THEN
    RAISE EXCEPTION 'building upgrade did not settle to target level';
  END IF;
  IF (SELECT status FROM seasonal_queues WHERE id=v_queue)<>'completed' THEN
    RAISE EXCEPTION 'building upgrade queue status not completed';
  END IF;
END $$;
