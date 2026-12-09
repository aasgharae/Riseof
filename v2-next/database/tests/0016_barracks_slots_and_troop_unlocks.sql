-- Verify three independent barracks slots and server-enforced troop unlock levels.
DO $$
DECLARE v_account uuid; v_membership uuid; v_result jsonb; v_count integer;
BEGIN
 INSERT INTO accounts(telegram_id,first_name) VALUES((extract(epoch FROM clock_timestamp())*1000000)::bigint,'Barracks CI') RETURNING id INTO v_account;
 SELECT membership_id INTO v_membership FROM join_active_season(v_account,'main');
 SELECT count(*) INTO v_count FROM seasonal_buildings WHERE membership_id=v_membership AND building_code IN ('barracks_1','barracks_2','barracks_3') AND level=1;
 IF v_count<>3 THEN RAISE EXCEPTION 'new_player_did_not_receive_three_barracks'; END IF;
 UPDATE seasonal_resources SET food=1000000,wood=1000000,stone=1000000,iron=1000000 WHERE membership_id=v_membership;
 UPDATE seasonal_buildings SET level=3 WHERE membership_id=v_membership AND building_code='barracks_1';
 BEGIN
  PERFORM queue_troop_training(v_membership,'axeman',1,'barracks_2','train:ci:locked0001');
  RAISE EXCEPTION 'low_level_barracks_unlocked_axeman';
 EXCEPTION WHEN raise_exception THEN IF SQLERRM<>'troop_locked' THEN RAISE; END IF;
 END;
 v_result:=queue_troop_training(v_membership,'axeman',1,'barracks_1','train:ci:unlock0001');
 IF v_result->>'barracksCode'<>'barracks_1' THEN RAISE EXCEPTION 'training_queue_lost_barracks_slot'; END IF;
 UPDATE seasonal_buildings SET level=5 WHERE membership_id=v_membership AND building_code='barracks_2';
 v_result:=queue_troop_training(v_membership,'guard',1,'barracks_2','train:ci:unlock0002');
 IF v_result->>'barracksCode'<>'barracks_2' THEN RAISE EXCEPTION 'second_barracks_training_failed'; END IF;
END $$;