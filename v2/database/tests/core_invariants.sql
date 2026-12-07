BEGIN;
DO $$
DECLARE
 v_world uuid; v_season1 uuid; v_season2 uuid;
 v_account1 uuid; v_account2 uuid; v_account3 uuid;
 v_membership uuid; v_gold bigint; v_credit bigint; v_count integer; v_message uuid; v_level integer; v_emblems integer; v_building_id uuid; v_queue uuid; v_target integer; v_complete timestamptz; v_troop_count bigint; v_active_membership uuid; v_before bigint; v_after bigint; v_member2 uuid; v_clan uuid; v_request uuid; v_balance bigint; v_added bigint; v_broken boolean; v_protected boolean; v_avatar text; v_frame text; v_frame_balance bigint; v_owned integer; v_active_season uuid; v_boss_damage bigint; v_boss_hits integer; v_boss_loss numeric; v_boss_weak text; v_boss_resist text; v_counter numeric; v_npc_x integer; v_npc_y integer; v_npc_id uuid; v_march_id uuid; v_battle_result jsonb;
BEGIN
 SELECT id INTO v_world FROM worlds WHERE slug='main';
 SELECT id INTO v_season1 FROM seasons WHERE world_id=v_world AND status='active';
 IF v_world IS NULL OR v_season1 IS NULL THEN RAISE EXCEPTION 'main_world_seed_missing'; END IF;
 IF (SELECT count(*) FROM npc_settlements WHERE world_id=v_world AND season_id=v_season1)<>600 THEN
   RAISE EXCEPTION 'initial_npc_count_mismatch';
 END IF;
 IF (SELECT count(*) FROM npc_factions WHERE enabled)<>5 THEN RAISE EXCEPTION 'npc_faction_catalog_mismatch'; END IF;
 v_counter:=battle_counter_multiplier('{"swordsman":100}'::jsonb,'{"spearman":100}'::jsonb);
 IF abs(v_counter-1.3)>0.0001 THEN RAISE EXCEPTION 'battle_counter_formula_failed'; END IF;

 INSERT INTO accounts(telegram_id,first_name) VALUES('ci-gold-low','CI low') RETURNING id INTO v_account1;
 SELECT membership_id,season_id,gold_balance,gold_credited
 INTO v_membership,v_season1,v_gold,v_credit
 FROM join_active_season(v_account1,'main');
 IF v_gold<>3000 OR v_credit<>3000 THEN RAISE EXCEPTION 'gold_floor_low_balance_failed'; END IF;
 IF EXISTS(SELECT 1 FROM castles c JOIN npc_settlements n
   ON n.world_id=c.world_id AND n.season_id=c.season_id AND n.x=c.x AND n.y=c.y
   WHERE c.membership_id=v_membership) THEN RAISE EXCEPTION 'player_castle_overlaps_npc'; END IF;
 IF NOT EXISTS(SELECT 1 FROM seasonal_resources WHERE membership_id=v_membership AND food=100000 AND wood=100000 AND stone=100000 AND iron=100000) THEN
   RAISE EXCEPTION 'starter_resources_failed';
 END IF;

 -- The free shield is granted only during server day one and protects against all hostile actions.
 IF NOT EXISTS(SELECT 1 FROM seasonal_shield_status(v_membership) WHERE active AND free_claimed AND source='day_one_free') THEN
  RAISE EXCEPTION 'day_one_free_shield_missing';
 END IF;
 INSERT INTO accounts(telegram_id,first_name) VALUES('ci-shield-target','CI shield target') RETURNING id INTO v_account2;
 UPDATE account_wallets SET balance=3000 WHERE account_id=v_account2;
 SELECT membership_id INTO v_member2 FROM join_active_season(v_account2,'main');
 SELECT attacker_shield_consumed,target_is_protected INTO v_broken,v_protected
 FROM prepare_hostile_action(v_membership,v_member2);
 IF NOT v_broken OR NOT v_protected THEN RAISE EXCEPTION 'hostile_action_shield_rules_failed'; END IF;
 IF EXISTS(SELECT 1 FROM seasonal_shield_status(v_membership) WHERE active) THEN
  RAISE EXCEPTION 'attacker_shield_not_consumed';
 END IF;
 PERFORM break_seasonal_shield(v_member2);
 SELECT target_is_protected INTO v_protected FROM prepare_hostile_action(v_membership,v_member2);
 IF v_protected THEN RAISE EXCEPTION 'expired_target_shield_still_protects'; END IF;
 UPDATE seasonal_shield_products SET gold_cost=100 WHERE code='shield_12h';
 SELECT gold_balance,expires_at INTO v_balance,v_complete
 FROM purchase_seasonal_shield(v_membership,'shield_12h','ci-shield-purchase-0001');
 IF v_balance<>2900 OR v_complete<=now()+interval '11 hours' THEN RAISE EXCEPTION 'shield_shop_purchase_failed'; END IF;
 SELECT gold_balance INTO v_balance FROM purchase_seasonal_shield(v_membership,'shield_12h','ci-shield-purchase-0001');
 IF v_balance<>2900 OR (SELECT count(*) FROM seasonal_shield_purchases WHERE membership_id=v_membership AND reference_key='ci-shield-purchase-0001')<>1 THEN
  RAISE EXCEPTION 'shield_shop_idempotency_failed';
 END IF;
 SELECT gold_balance,gold_credited INTO v_gold,v_credit FROM join_active_season(v_account1,'main');
 IF v_gold<>2900 OR v_credit<>3000 THEN RAISE EXCEPTION 'gold_floor_not_idempotent'; END IF;

 INSERT INTO accounts(telegram_id,first_name) VALUES('ci-gold-exact','CI exact') RETURNING id INTO v_account3;
 UPDATE account_wallets SET balance=3000 WHERE account_id=v_account3;
 INSERT INTO accounts(telegram_id,first_name) VALUES('ci-gold-high','CI high') RETURNING id INTO v_account2;
 UPDATE account_wallets SET balance=6000 WHERE account_id=v_account2;

 UPDATE seasons SET status='archived' WHERE id=v_season1;
 INSERT INTO seasons(world_id,season_number,status,starts_at,ends_at)
 VALUES(v_world,2,'active',date_trunc('second',now())-interval '1 day',date_trunc('second',now())-interval '1 day'+interval '45 days')
 RETURNING id INTO v_season2;

 SELECT gold_balance,gold_credited INTO v_gold,v_credit FROM join_active_season(v_account1,'main');
 IF v_gold<>3000 OR v_credit<>100 THEN RAISE EXCEPTION 'existing_balance_not_preserved'; END IF;
 -- Simulate spending/earning and verify the next season restores only the shortfall.
 UPDATE account_wallets SET balance=1200 WHERE account_id=v_account1; -- player spent coins during the prior season.
 UPDATE seasons SET status='archived' WHERE id=v_season2;
 INSERT INTO seasons(world_id,season_number,status,starts_at,ends_at)
 VALUES(v_world,3,'active',date_trunc('second',now())-interval '1 day',date_trunc('second',now())-interval '1 day'+interval '45 days')
 RETURNING id INTO v_season2;

 SELECT gold_balance,gold_credited INTO v_gold,v_credit FROM join_active_season(v_account1,'main');
 IF v_gold<>3000 OR v_credit<>1800 THEN RAISE EXCEPTION 'returning_player_gold_floor_refill_failed'; END IF;
 SELECT gold_balance,gold_credited INTO v_gold,v_credit FROM join_active_season(v_account3,'main');
 IF v_gold<>3000 OR v_credit<>0 THEN RAISE EXCEPTION 'exact_floor_balance_changed'; END IF;
 SELECT gold_balance,gold_credited INTO v_gold,v_credit FROM join_active_season(v_account2,'main');
 IF v_gold<>6000 OR v_credit<>0 THEN RAISE EXCEPTION 'above_floor_balance_changed'; END IF;

 SELECT count(*) INTO v_count FROM gold_ledger WHERE account_id=v_account1 AND reason='season_start_floor';
 IF v_count<>3 THEN RAISE EXCEPTION 'season_gold_ledger_duplicate_or_missing'; END IF;

 INSERT INTO item_definitions(code,name,category,scope,transfer_policy)
 VALUES('ci.season.skin','CI seasonal skin','skin','seasonal','never');
 BEGIN
   INSERT INTO account_inventory(account_id,item_code) VALUES(v_account1,'ci.season.skin');
   RAISE EXCEPTION 'seasonal_item_wrongly_entered_permanent_inventory';
 EXCEPTION WHEN raise_exception THEN
   IF SQLERRM='seasonal_item_wrongly_entered_permanent_inventory' THEN RAISE; END IF;
 END;

 SELECT sm.id INTO v_active_membership FROM season_memberships sm JOIN seasons s ON s.id=sm.season_id WHERE sm.account_id=v_account1 AND s.status='active';
 INSERT INTO item_definitions(code,name,category,scope,transfer_policy,metadata) VALUES
 ('ci.transfer.permanent','CI permanent transfer','hero_skin','seasonal','keep_permanent','{}'),
 ('ci.transfer.convert','CI convert transfer','hero_skin','seasonal','convert','{"convertGold":75}'),
 ('ci.transfer.discard','CI discard transfer','hero_skin','seasonal','never','{}');
 SELECT season_id INTO v_active_season FROM season_memberships WHERE id=v_active_membership;
 PERFORM grant_season_cosmetic(v_active_membership,'ci.transfer.permanent');
 PERFORM grant_season_cosmetic(v_active_membership,'ci.transfer.convert');
 PERFORM grant_season_cosmetic(v_active_membership,'ci.transfer.discard');
 PERFORM process_season_item_transfers(v_active_season);
 PERFORM process_season_item_transfers(v_active_season);
 IF NOT EXISTS(SELECT 1 FROM account_inventory WHERE account_id=v_account1 AND item_code='ci.transfer.permanent') THEN
  RAISE EXCEPTION 'season_item_permanent_transfer_failed';
 END IF;
 IF NOT EXISTS(SELECT 1 FROM season_item_transfers WHERE account_id=v_account1 AND from_season_id=v_active_season AND item_code='ci.transfer.discard' AND outcome='discarded') THEN
  RAISE EXCEPTION 'season_item_discard_policy_failed';
 END IF;
 IF NOT EXISTS(SELECT 1 FROM gold_ledger WHERE account_id=v_account1 AND reason='season_item_conversion' AND delta=75) THEN
  RAISE EXCEPTION 'season_item_convert_policy_failed';
 END IF;
 SELECT count(*) INTO v_owned FROM gold_ledger WHERE account_id=v_account1 AND reason='season_item_conversion' AND delta=75;
 IF v_owned<>1 THEN RAISE EXCEPTION 'season_item_convert_not_idempotent'; END IF;

 -- Permanent profile assets stay on the account; seasonal skins stay in this season only.
 SELECT equip_base_avatar(v_account1,'sarbadar-king') INTO v_avatar;
 IF v_avatar<>'sarbadar-king' THEN RAISE EXCEPTION 'base_avatar_equip_failed'; END IF;
 PERFORM grant_season_cosmetic(v_active_membership,'hero-dragon');
 PERFORM equip_seasonal_hero_skin(v_active_membership,'hero-dragon');
 PERFORM grant_season_cosmetic(v_active_membership,'castle-gold');
 PERFORM equip_seasonal_castle_skin(v_active_membership,'castle-gold');
 IF (SELECT hero_skin_code FROM season_memberships WHERE id=v_active_membership)<>'hero-dragon'
    OR (SELECT castle_skin_code FROM castles WHERE membership_id=v_active_membership)<>'castle-gold' THEN
  RAISE EXCEPTION 'seasonal_cosmetic_equip_failed';
 END IF;
 SELECT gold_balance,frame_code INTO v_frame_balance,v_frame FROM buy_permanent_profile_frame(v_account1,'frame-bronze','ci-frame-buy-0001');
 IF v_frame_balance<>2575 OR v_frame<>'frame-bronze' THEN RAISE EXCEPTION 'permanent_frame_purchase_failed'; END IF;
 SELECT gold_balance INTO v_frame_balance FROM buy_permanent_profile_frame(v_account1,'frame-bronze','ci-frame-buy-0001');
 IF v_frame_balance<>2575 THEN RAISE EXCEPTION 'permanent_frame_purchase_not_idempotent'; END IF;
 SELECT count(*) INTO v_owned FROM account_inventory WHERE account_id=v_account1 AND item_code='frame-bronze';
 IF v_owned<>1 THEN RAISE EXCEPTION 'permanent_frame_inventory_duplicate'; END IF;
 SELECT count(*) INTO v_owned FROM admin_notification_outbox WHERE event_type='new_account' AND payload->>'telegramId'='ci-gold-low';
 IF v_owned<>1 THEN RAISE EXCEPTION 'new_account_notification_missing'; END IF;

 -- Building upgrades are server-priced, idempotent and settled by the worker cron.
 SELECT id INTO v_building_id FROM seasonal_buildings
 WHERE membership_id=v_active_membership AND building_code='farm' ORDER BY slot_key LIMIT 1;
 SELECT queue_id,target_level,completes_at INTO v_queue,v_target,v_complete
 FROM start_building_upgrade(v_active_membership,v_building_id,'ci-build-upgrade-0001');
 IF v_target<>2 THEN RAISE EXCEPTION 'building_upgrade_target_failed'; END IF;
 SELECT queue_id,target_level INTO v_message,v_target
 FROM start_building_upgrade(v_active_membership,v_building_id,'ci-build-upgrade-0001');
 IF v_message<>v_queue OR v_target<>2 THEN RAISE EXCEPTION 'building_upgrade_idempotency_failed'; END IF;
 UPDATE seasonal_queues SET starts_at=now()-interval '2 seconds',completes_at=now()-interval '1 second' WHERE id=v_queue;
 PERFORM settle_due_queues(100);
 IF (SELECT level FROM seasonal_buildings WHERE id=v_building_id)<>2 THEN RAISE EXCEPTION 'building_queue_settlement_failed'; END IF;

 -- Troop costs/time are catalog-driven and completed queues add units server-side.
 SELECT queue_id,completes_at INTO v_queue,v_complete
 FROM start_troop_training(v_active_membership,'swordsman',10,'ci-training-0001');
 UPDATE seasonal_queues SET starts_at=now()-interval '2 seconds',completes_at=now()-interval '1 second' WHERE id=v_queue;
 PERFORM settle_due_queues(100);
 SELECT quantity INTO v_troop_count FROM seasonal_troops WHERE membership_id=v_active_membership AND troop_code='swordsman';
 IF v_troop_count<>10 THEN RAISE EXCEPTION 'training_queue_settlement_failed'; END IF;

 -- NPC capture is atomic, idempotent, grants a six-hour lock and raises faction level/strength.
 SELECT membership_id INTO v_member2 FROM join_active_season(v_account2,'main');
 INSERT INTO seasonal_troops(membership_id,troop_code,quantity) VALUES(v_member2,'swordsman',1)
 ON CONFLICT(membership_id,troop_code) DO UPDATE SET quantity=GREATEST(seasonal_troops.quantity,1);
 SELECT x,y INTO v_npc_x,v_npc_y
 FROM generate_series(0,799) AS xs(x) CROSS JOIN generate_series(0,559) AS ys(y)
 WHERE NOT EXISTS(SELECT 1 FROM npc_settlements n WHERE n.world_id=v_world AND n.season_id=v_active_season AND n.x=xs.x AND n.y=ys.y)
  AND NOT EXISTS(SELECT 1 FROM map_occupancy m WHERE m.world_id=v_world AND m.season_id=v_active_season AND m.x=xs.x AND m.y=ys.y)
 LIMIT 1;
 INSERT INTO npc_settlements(world_id,season_id,faction_code,x,y,settlement_type,power,state,name,level,wall,base_power)
 VALUES(v_world,v_active_season,'siah-jamegan',v_npc_x,v_npc_y,'castle',100,
  '{"garrison":{"swordsman":1},"loot":{"food":100,"wood":100,"stone":100,"iron":100},"spies":0,"kills":0}',
  'CI capture target',1,0,100) RETURNING id INTO v_npc_id;
 SELECT resolve_battle_action(v_active_membership,v_npc_x,v_npc_y,'{"swordsman":2}'::jsonb,'attack','ci-npc-capture-0001')
 INTO v_battle_result;
 IF v_battle_result->>'status'<>'resolved' OR v_battle_result->>'captured'<>'true'
  OR (v_battle_result->>'npcLevelAfter')::integer<>2 THEN
  RAISE EXCEPTION 'npc_capture_resolution_failed: %',v_battle_result;
 END IF;
 IF NOT EXISTS(SELECT 1 FROM npc_settlements WHERE id=v_npc_id AND owner_membership_id=v_active_membership
  AND capture_lock_until>now()+interval '5 hours' AND level=2 AND power>base_power
  AND (SELECT count(*) FROM jsonb_object_keys(state->'garrison'))>0) THEN
  RAISE EXCEPTION 'npc_capture_lock_or_strength_upgrade_failed';
 END IF;
 SELECT resolve_battle_action(v_active_membership,v_npc_x,v_npc_y,'{"swordsman":1}'::jsonb,'attack','ci-npc-capture-0001')
 INTO v_battle_result;
 IF v_battle_result->>'captured'<>'true' OR (SELECT count(*) FROM battle_action_requests
  WHERE attacker_membership_id=v_active_membership AND reference_key='ci-npc-capture-0001')<>1 THEN
  RAISE EXCEPTION 'battle_action_idempotency_failed';
 END IF;
 SELECT resolve_battle_action(v_member2,v_npc_x,v_npc_y,'{"swordsman":1}'::jsonb,'attack','ci-npc-capture-0002')
 INTO v_battle_result;
 IF v_battle_result->>'status'<>'capture_locked' THEN RAISE EXCEPTION 'npc_six_hour_capture_lock_failed'; END IF;

 -- Player-vs-player attacks settle both sides, preserve private reports, and apply an unlocked commander.
 PERFORM unlock_seasonal_commander(v_active_membership,'lagerta');
 SELECT x,y INTO v_npc_x,v_npc_y FROM castles WHERE membership_id=v_member2;
 SELECT resolve_battle_action(v_active_membership,v_npc_x,v_npc_y,'{"swordsman":3}'::jsonb,'attack','ci-player-pvp-0001','lagerta')
 INTO v_battle_result;
 IF v_battle_result->>'status'<>'resolved' OR v_battle_result->>'win'<>'true'
  OR v_battle_result->>'commander'<>'lagerta' OR (v_battle_result->>'attackPower')::numeric<=36
  OR (SELECT count(*) FROM battle_reports WHERE battle_id=(v_battle_result->>'battleId')::uuid)<>2 THEN
  RAISE EXCEPTION 'player_pvp_or_private_reports_failed: %',v_battle_result;
 END IF;
 INSERT INTO seasonal_troops(membership_id,troop_code,quantity) VALUES
  (v_active_membership,'spy',10),(v_member2,'spy',2)
 ON CONFLICT(membership_id,troop_code) DO UPDATE SET quantity=GREATEST(seasonal_troops.quantity,EXCLUDED.quantity);
 SELECT resolve_battle_action(v_active_membership,v_npc_x,v_npc_y,'{"spy":10}'::jsonb,'spy','ci-player-spy-0001')
 INTO v_battle_result;
 IF v_battle_result->>'status'<>'resolved' OR v_battle_result->>'success'<>'true'
  OR (SELECT count(*) FROM battle_reports WHERE battle_id=(v_battle_result->>'battleId')::uuid)<>1 THEN
  RAISE EXCEPTION 'player_espionage_resolution_failed: %',v_battle_result;
 END IF;
 DELETE FROM seasonal_troops WHERE membership_id=v_active_membership AND troop_code='spy';

 -- Boss attacks use server-owned troops and commander definitions; the client never supplies damage.
 UPDATE seasons SET starts_at=date_trunc('second',now())-interval '43 days',
  ends_at=date_trunc('second',now())+interval '2 days' WHERE id=v_active_season;
 SELECT spawn_due_season_bosses() INTO v_count;
 IF v_count<>1 THEN RAISE EXCEPTION 'boss_spawn_schedule_failed: %',v_count; END IF;
 IF NOT EXISTS(SELECT 1 FROM season_bosses WHERE season_id=v_active_season AND state='active'
   AND starts_at=date_trunc('second',now())-interval '2 days'
   AND ends_at=date_trunc('second',now())+interval '1 day') THEN RAISE EXCEPTION 'boss_day_42_44_window_failed'; END IF;
 SELECT damage,total_hits,loss_fraction,weak_class,resist_class
 INTO v_boss_damage,v_boss_hits,v_boss_loss,v_boss_weak,v_boss_resist
 FROM launch_season_boss_hit(v_active_membership,NULL);
 IF v_boss_damage<=0 OR v_boss_hits<>1 OR v_boss_loss<=0 OR v_boss_weak IS NULL OR v_boss_resist IS NULL THEN
  RAISE EXCEPTION 'server_boss_attack_failed';
 END IF;
 IF NOT EXISTS(SELECT 1 FROM battles b JOIN battle_reports r ON r.battle_id=b.id
  WHERE b.attacker_membership_id=v_active_membership AND b.battle_type='season_boss') THEN
  RAISE EXCEPTION 'boss_battle_report_missing';
 END IF;

 -- Weighted competitive metrics are idempotent and use the exact 70/15/15 split.
 IF season_competitive_score(100,50,20,100,100,20)<>925000 THEN
  RAISE EXCEPTION 'weighted_season_score_formula_failed';
 END IF;
 PERFORM record_season_kills(v_active_membership,100,'ci-kills-event-0001');
 PERFORM record_season_kills(v_active_membership,100,'ci-kills-event-0001');
 PERFORM record_season_clan_capture(v_active_membership,'ci-clan-capture-0001');
 PERFORM record_season_clan_capture(v_active_membership,'ci-clan-capture-0001');
 PERFORM record_season_clan_capture(v_active_membership,'ci-clan-capture-0002');
 IF (SELECT sum(amount) FROM season_competitive_events WHERE membership_id=v_active_membership AND event_type='kills')<>102
   OR (SELECT sum(amount) FROM season_competitive_events WHERE membership_id=v_active_membership AND event_type='clan_capture')<>3 THEN
  RAISE EXCEPTION 'season_competitive_event_idempotency_failed';
 END IF;
 -- Timed marches reserve troops, consume the sender shield at launch and can be accelerated with permanent gold.
 INSERT INTO seasonal_troops(membership_id,troop_code,quantity)
  VALUES(v_active_membership,'swordsman',20)
  ON CONFLICT(membership_id,troop_code) DO UPDATE SET quantity=GREATEST(seasonal_troops.quantity,20);
 SELECT x,y INTO v_npc_x,v_npc_y FROM castles WHERE membership_id=v_member2;
 SELECT (launch_march(v_active_membership,v_npc_x,v_npc_y,'{"swordsman":5}'::jsonb,'lagerta','ci-march-launch-0001')->>'marchId')::uuid
  INTO v_march_id;
 IF NOT EXISTS(SELECT 1 FROM marches WHERE id=v_march_id AND status='marching' AND commander_code='lagerta')
  OR EXISTS(SELECT 1 FROM seasonal_shield_status(v_active_membership) WHERE active) THEN
  RAISE EXCEPTION 'march_launch_reservation_or_shield_failed';
 END IF;
 SELECT (speed_up_march(v_active_membership,v_march_id,5,'ci-march-speedup-0001')->>'reducedSeconds')::integer INTO v_npc_y;
 IF v_npc_y<=0 OR (SELECT count(*) FROM march_speedup_requests WHERE membership_id=v_active_membership AND reference_key='ci-march-speedup-0001')<>1
  THEN RAISE EXCEPTION 'march_speedup_failed'; END IF;
 UPDATE marches SET arrives_at=now()-interval '1 second' WHERE id=v_march_id;
 PERFORM settle_due_marches(50);
 IF NOT EXISTS(SELECT 1 FROM marches WHERE id=v_march_id AND status='completed' AND result->>'status'='resolved')
  THEN RAISE EXCEPTION 'march_arrival_resolution_failed'; END IF;

 INSERT INTO season_rewards(season_id,account_id,membership_id,rank,total,score,gold,emblems,reward_label)
 VALUES(v_active_season,v_account1,v_active_membership,99,99,0,100,0,'CI weighted rank')
 ON CONFLICT(account_id,season_id) DO NOTHING;
 IF NOT EXISTS(SELECT 1 FROM season_rewards WHERE season_id=v_active_season AND membership_id=v_active_membership
  AND rank=1 AND score=1000000) THEN
  RAISE EXCEPTION 'weighted_final_reward_rank_failed';
 END IF;

 -- The total army cap applies across troop types, not independently per row.
 UPDATE seasonal_troops SET quantity=10000000 WHERE membership_id=v_active_membership AND troop_code='swordsman';
 BEGIN
   INSERT INTO seasonal_troops(membership_id,troop_code,quantity) VALUES(v_active_membership,'spearman',1);
   RAISE EXCEPTION 'global_army_cap_not_enforced';
 EXCEPTION WHEN raise_exception THEN
   IF SQLERRM='global_army_cap_not_enforced' THEN RAISE; END IF;
 END;

 -- Private message read state is recipient-only and idempotent.
 SELECT message_id INTO v_message FROM send_direct_message(v_account1,v_account2,'CI private message');
 SELECT mark_direct_messages_read(v_account2,v_account1) INTO v_count;
 IF v_count<>1 THEN RAISE EXCEPTION 'message_read_receipt_failed'; END IF;
 SELECT mark_direct_messages_read(v_account2,v_account1) INTO v_count;
 IF v_count<>0 THEN RAISE EXCEPTION 'message_read_receipt_not_idempotent'; END IF;
END $$;
ROLLBACK;


-- V2 completion pack: healing, hideout protection, recurring quests, achievements and weekly scoring.
BEGIN;
DO $rise_completion_test$
DECLARE
 v_world uuid;v_season uuid;v_account_a uuid;v_account_b uuid;v_a uuid;v_b uuid;
 v_x integer;v_y integer;v_result jsonb;v_queue uuid;v_complete timestamptz;
 v_progress bigint;v_status text;v_balance bigint;v_gold bigint;v_wounded bigint;
 v_week date;
BEGIN
 SELECT w.id,s.id INTO v_world,v_season FROM worlds w JOIN seasons s ON s.world_id=w.id
 WHERE w.slug='main' AND s.status='active' LIMIT 1;
 IF v_world IS NULL OR v_season IS NULL THEN RAISE EXCEPTION 'completion_test_active_season_missing'; END IF;
 INSERT INTO accounts(telegram_id,first_name) VALUES('ci-completion-a','Completion A') RETURNING id INTO v_account_a;
 INSERT INTO accounts(telegram_id,first_name) VALUES('ci-completion-b','Completion B') RETURNING id INTO v_account_b;
 SELECT membership_id INTO v_a FROM join_active_season(v_account_a,'main');
 SELECT membership_id INTO v_b FROM join_active_season(v_account_b,'main');
 UPDATE seasonal_buildings SET level=10 WHERE membership_id=v_a AND building_code='hospital';
 UPDATE seasonal_buildings SET level=30 WHERE membership_id=v_b AND building_code='hideout';
 INSERT INTO seasonal_troops(membership_id,troop_code,quantity) VALUES(v_a,'royal',100)
 ON CONFLICT(membership_id,troop_code) DO UPDATE SET quantity=EXCLUDED.quantity,wounded=0;
 INSERT INTO seasonal_troops(membership_id,troop_code,quantity) VALUES(v_b,'swordsman',1)
 ON CONFLICT(membership_id,troop_code) DO UPDATE SET quantity=EXCLUDED.quantity,wounded=0;
 SELECT x,y INTO v_x,v_y FROM castles WHERE membership_id=v_b;
 PERFORM break_seasonal_shield(v_b);
 SELECT resolve_battle_action_with_recovery(v_a,v_x,v_y,'{"royal":100}'::jsonb,'attack','ci-completion-pvp-0001')
 INTO v_result;
 IF v_result->>'status'<>'resolved' OR v_result->>'win'<>'true' THEN
  RAISE EXCEPTION 'completion_test_battle_failed: %',v_result;
 END IF;
 IF COALESCE((v_result->'protectedLoot'->>'food')::bigint,0)<=0 THEN
  RAISE EXCEPTION 'completion_test_hideout_protection_missing: %',v_result;
 END IF;
 SELECT COALESCE(sum(wounded),0) INTO v_wounded FROM seasonal_troops WHERE membership_id=v_a;
 IF v_wounded<=0 THEN RAISE EXCEPTION 'completion_test_battle_wounds_missing'; END IF;

 INSERT INTO domain_events(membership_id,event_type,payload,idempotency_key)
 VALUES(v_a,'march_launched','{}'::jsonb,'ci-completion-march-0001')
 ON CONFLICT(idempotency_key) DO NOTHING;
 SELECT progress,status INTO v_progress,v_status FROM membership_quest_progress
 WHERE membership_id=v_a AND quest_code='daily_march' AND period_start=current_rise_quest_period('daily');
 IF v_progress<1 OR v_status<>'completed' THEN RAISE EXCEPTION 'completion_test_daily_quest_progress_failed'; END IF;
 SELECT gold_balance,reward_gold INTO v_balance,v_gold FROM claim_rise_quest(v_a,'daily_march');
 IF v_gold<>30 THEN RAISE EXCEPTION 'completion_test_quest_reward_failed'; END IF;
 IF (SELECT balance FROM seasonal_shop_wallets WHERE membership_id=v_a)<>1 THEN
  RAISE EXCEPTION 'completion_test_daily_quest_seasonal_token_reward_failed';
 END IF;

 INSERT INTO domain_events(membership_id,event_type,payload,idempotency_key)
 VALUES(v_a,'pvp_battle','{"win":true,"defenderLosses":{"swordsman":1}}'::jsonb,'ci-completion-achievement-0001')
 ON CONFLICT(idempotency_key) DO NOTHING;
 IF NOT EXISTS(SELECT 1 FROM account_achievement_progress WHERE account_id=v_account_a
  AND achievement_code='first_battle' AND completed_at IS NOT NULL) THEN
  RAISE EXCEPTION 'completion_test_achievement_progress_failed';
 END IF;
 SELECT gold_balance,reward_gold INTO v_balance,v_gold FROM claim_rise_achievement(v_account_a,'first_battle');
 IF v_gold<>100 THEN RAISE EXCEPTION 'completion_test_achievement_reward_failed'; END IF;

 SELECT queue_id,completes_at INTO v_queue,v_complete
 FROM start_troop_healing(v_a,'royal',1,'ci-completion-heal-0001');
 UPDATE seasonal_queues SET starts_at=now()-interval '2 seconds',completes_at=now()-interval '1 second' WHERE id=v_queue;
 PERFORM settle_due_queues(100);
 IF (SELECT wounded FROM seasonal_troops WHERE membership_id=v_a AND troop_code='royal')>=v_wounded THEN
  RAISE EXCEPTION 'completion_test_hospital_healing_failed';
 END IF;

 v_week:=date_trunc('week',now() AT TIME ZONE 'UTC')::date;
 IF NOT EXISTS(SELECT 1 FROM weekly_competitive_scores WHERE membership_id=v_a AND week_start=v_week AND score>0) THEN
  RAISE EXCEPTION 'completion_test_weekly_score_missing';
 END IF;
 IF NOT EXISTS(SELECT 1 FROM list_weekly_leaderboard(v_world,v_season,v_week,100) WHERE membership_id=v_a) THEN
  RAISE EXCEPTION 'completion_test_weekly_leaderboard_missing';
 END IF;
END
$rise_completion_test$;
ROLLBACK;


-- Empty-tile camp lifecycle: reserve, arrive, include in army cap, recall idempotently.
BEGIN;
DO $rise_camp_test$
DECLARE
 v_world uuid;v_season uuid;v_account uuid;v_member uuid;v_x integer;v_y integer;
 v_march uuid;v_result jsonb;v_total bigint;v_replay jsonb;
BEGIN
 SELECT w.id,s.id INTO v_world,v_season FROM worlds w JOIN seasons s ON s.world_id=w.id
 WHERE w.slug='main' AND s.status='active' LIMIT 1;
 INSERT INTO accounts(telegram_id,first_name) VALUES('ci-camp-player','Camp player') RETURNING id INTO v_account;
 SELECT membership_id INTO v_member FROM join_active_season(v_account,'main');
 INSERT INTO seasonal_troops(membership_id,troop_code,quantity) VALUES(v_member,'swordsman',100)
 ON CONFLICT(membership_id,troop_code) DO UPDATE SET quantity=100,wounded=0;
 SELECT xs.x,ys.y INTO v_x,v_y FROM generate_series(0,799) xs(x) CROSS JOIN generate_series(0,559) ys(y)
 WHERE NOT EXISTS(SELECT 1 FROM npc_settlements n WHERE n.world_id=v_world AND n.season_id=v_season AND n.x=xs.x AND n.y=ys.y)
  AND NOT EXISTS(SELECT 1 FROM castles c WHERE c.world_id=v_world AND c.season_id=v_season AND c.x=xs.x AND c.y=ys.y)
  AND NOT EXISTS(SELECT 1 FROM seasonal_camps c WHERE c.world_id=v_world AND c.season_id=v_season AND c.x=xs.x AND c.y=ys.y)
 LIMIT 1;
 SELECT (launch_camp_march(v_member,v_x,v_y,'{"swordsman":10}'::jsonb,NULL,'ci-camp-launch-0001')->>'marchId')::uuid INTO v_march;
 IF (SELECT quantity FROM seasonal_troops WHERE membership_id=v_member AND troop_code='swordsman')<>90 THEN
  RAISE EXCEPTION 'camp_launch_did_not_reserve_troops';
 END IF;
 UPDATE marches SET arrives_at=now()-interval '1 second' WHERE id=v_march;
 PERFORM settle_due_marches(50);
 IF NOT EXISTS(SELECT 1 FROM seasonal_camps WHERE membership_id=v_member AND x=v_x AND y=v_y AND troops->>'swordsman'='10') THEN
  RAISE EXCEPTION 'camp_arrival_not_settled';
 END IF;
 UPDATE seasonal_troops SET quantity=9999990 WHERE membership_id=v_member AND troop_code='swordsman';
 BEGIN
  PERFORM start_troop_training(v_member,'swordsman',1,'ci-camp-cap-check-0001');
  RAISE EXCEPTION 'camp_troops_not_counted_toward_army_cap';
 EXCEPTION WHEN raise_exception THEN
  IF SQLERRM='camp_troops_not_counted_toward_army_cap' THEN RAISE; END IF;
  IF SQLERRM<>'army_limit_exceeded' THEN RAISE; END IF;
 END;
 SELECT recall_seasonal_camp(v_member,'ci-camp-recall-0001') INTO v_result;
 IF v_result->>'status'<>'recalled' THEN RAISE EXCEPTION 'camp_recall_failed'; END IF;
 SELECT recall_seasonal_camp(v_member,'ci-camp-recall-0001') INTO v_replay;
 IF v_replay->>'replayed'<>'true' THEN RAISE EXCEPTION 'camp_recall_idempotency_failed'; END IF;
 IF EXISTS(SELECT 1 FROM seasonal_camps WHERE membership_id=v_member) THEN RAISE EXCEPTION 'camp_not_removed_after_recall'; END IF;
 IF (SELECT quantity FROM seasonal_troops WHERE membership_id=v_member AND troop_code='swordsman')<>10000000 THEN
  RAISE EXCEPTION 'camp_troops_not_returned';
 END IF;
END
$rise_camp_test$;
ROLLBACK;


-- NPC raids are warning-first, resolve once, respect hideout and create private reports.
BEGIN;
DO $rise_npc_raid_test$
DECLARE v_world uuid;v_season uuid;v_account uuid;v_member uuid;v_x integer;v_y integer;v_npc uuid;v_raid uuid;v_result jsonb;
BEGIN
 SELECT w.id,s.id INTO v_world,v_season FROM worlds w JOIN seasons s ON s.world_id=w.id
 WHERE w.slug='main' AND s.status='active' LIMIT 1;
 INSERT INTO accounts(telegram_id,first_name) VALUES('ci-npc-raid-player','NPC raid player') RETURNING id INTO v_account;
 SELECT membership_id INTO v_member FROM join_active_season(v_account,'main');
 SELECT c.x,c.y INTO v_x,v_y FROM castles c WHERE c.membership_id=v_member;
 SELECT x,y INTO v_x,v_y FROM (
  SELECT gx.x,gy.y FROM generate_series(GREATEST(0,v_x-3),LEAST(799,v_x+3)) gx(x)
  CROSS JOIN generate_series(GREATEST(0,v_y-3),LEAST(559,v_y+3)) gy(y)
  WHERE NOT EXISTS(SELECT 1 FROM npc_settlements n WHERE n.world_id=v_world AND n.season_id=v_season AND n.x=gx.x AND n.y=gy.y)
   AND NOT EXISTS(SELECT 1 FROM castles c WHERE c.world_id=v_world AND c.season_id=v_season AND c.x=gx.x AND c.y=gy.y)
  ORDER BY abs(gx.x-v_x)+abs(gy.y-v_y) LIMIT 1
 ) free_tile;
 SELECT id INTO v_npc FROM npc_settlements WHERE world_id=v_world AND season_id=v_season
 ORDER BY sqrt(power((x-v_x)::numeric,2)+power((y-v_y)::numeric,2)) LIMIT 1;
 IF v_npc IS NULL OR v_x IS NULL OR v_y IS NULL THEN RAISE EXCEPTION 'npc_raid_test_map_setup_failed'; END IF;
 UPDATE npc_settlements SET x=v_x,y=v_y,level=1,owner_membership_id=NULL,
  state=jsonb_build_object('garrison','{"swordsman":1000}'::jsonb,'loot','{"food":0,"wood":0,"stone":0,"iron":0}'::jsonb,'spies',0)
 WHERE id=v_npc;
 PERFORM break_seasonal_shield(v_member);
 UPDATE npc_raid_state SET next_raid_at=now()-interval '1 second' WHERE membership_id=v_member;
 IF create_due_npc_raids(10)<>1 THEN RAISE EXCEPTION 'npc_raid_warning_not_created'; END IF;
 SELECT id INTO v_raid FROM npc_raid_events WHERE membership_id=v_member AND status='warning';
 IF v_raid IS NULL THEN RAISE EXCEPTION 'npc_raid_warning_missing'; END IF;
 UPDATE npc_raid_events SET scheduled_at=now()-interval '2 minutes',resolves_at=now()-interval '1 second' WHERE id=v_raid;
 IF resolve_due_npc_raids(10)<>1 THEN RAISE EXCEPTION 'npc_raid_not_resolved'; END IF;
 SELECT result INTO v_result FROM npc_raid_events WHERE id=v_raid;
 IF v_result->>'status'<>'resolved' OR v_result->>'won' IS NULL THEN RAISE EXCEPTION 'npc_raid_result_invalid'; END IF;
 IF NOT EXISTS(SELECT 1 FROM battle_reports br JOIN battles b ON b.id=br.battle_id
  WHERE br.owner_membership_id=v_member AND b.battle_type='npc_raid') THEN
  RAISE EXCEPTION 'npc_raid_private_report_missing';
 END IF;
 IF NOT EXISTS(SELECT 1 FROM player_notification_outbox WHERE account_id=v_account AND event_type IN('npc_raid_warning','npc_raid_resolved')) THEN
  RAISE EXCEPTION 'npc_raid_notification_missing';
 END IF;
END
$rise_npc_raid_test$;
ROLLBACK;

-- Camp ambush uses normal army limits, consumes the attacker shield and returns camp casualties as wounded.
BEGIN;
DO $rise_camp_ambush_test$
DECLARE v_world uuid;v_season uuid;v_owner_account uuid;v_attacker_account uuid;v_owner uuid;v_attacker uuid;
 v_x integer;v_y integer;v_march uuid;v_result jsonb;
BEGIN
 SELECT w.id,s.id INTO v_world,v_season FROM worlds w JOIN seasons s ON s.world_id=w.id
 WHERE w.slug='main' AND s.status='active' LIMIT 1;
 INSERT INTO accounts(telegram_id,first_name) VALUES('ci-camp-owner','Camp owner') RETURNING id INTO v_owner_account;
 INSERT INTO accounts(telegram_id,first_name) VALUES('ci-camp-attacker','Camp attacker') RETURNING id INTO v_attacker_account;
 SELECT membership_id INTO v_owner FROM join_active_season(v_owner_account,'main');
 SELECT membership_id INTO v_attacker FROM join_active_season(v_attacker_account,'main');
 INSERT INTO seasonal_troops(membership_id,troop_code,quantity) VALUES(v_owner,'swordsman',100)
 ON CONFLICT(membership_id,troop_code) DO UPDATE SET quantity=100,wounded=0;
 INSERT INTO seasonal_troops(membership_id,troop_code,quantity) VALUES(v_attacker,'swordsman',1000)
 ON CONFLICT(membership_id,troop_code) DO UPDATE SET quantity=1000,wounded=0;
 SELECT xs.x,ys.y INTO v_x,v_y FROM generate_series(0,799) xs(x) CROSS JOIN generate_series(0,559) ys(y)
 WHERE NOT EXISTS(SELECT 1 FROM npc_settlements n WHERE n.world_id=v_world AND n.season_id=v_season AND n.x=xs.x AND n.y=ys.y)
  AND NOT EXISTS(SELECT 1 FROM castles c WHERE c.world_id=v_world AND c.season_id=v_season AND c.x=xs.x AND c.y=ys.y)
  AND NOT EXISTS(SELECT 1 FROM seasonal_camps c WHERE c.world_id=v_world AND c.season_id=v_season AND c.x=xs.x AND c.y=ys.y)
 LIMIT 1;
 SELECT (launch_camp_march(v_owner,v_x,v_y,'{"swordsman":20}'::jsonb,NULL,'ci-camp-ambush-launch-01')->>'marchId')::uuid INTO v_march;
 UPDATE marches SET arrives_at=now()-interval '1 second' WHERE id=v_march;
 PERFORM settle_due_marches(50);
 PERFORM break_seasonal_shield(v_owner);
 SELECT resolve_camp_ambush(v_attacker,v_x,v_y,'{"swordsman":100}'::jsonb,'ci-camp-ambush-hit-01',NULL) INTO v_result;
 IF v_result->>'status'<>'resolved' OR v_result->>'won'<>'true' OR v_result->>'campDestroyed'<>'true' THEN
  RAISE EXCEPTION 'camp_ambush_resolution_failed: %',v_result;
 END IF;
 IF EXISTS(SELECT 1 FROM seasonal_camps WHERE membership_id=v_owner) THEN RAISE EXCEPTION 'camp_not_destroyed'; END IF;
 IF NOT EXISTS(SELECT 1 FROM battle_reports br JOIN battles b ON b.id=br.battle_id
  WHERE br.owner_membership_id=v_owner AND b.battle_type='camp_ambush') THEN RAISE EXCEPTION 'camp_defender_report_missing'; END IF;
 IF NOT EXISTS(SELECT 1 FROM player_notification_outbox WHERE account_id=v_owner_account AND event_type='camp_ambush') THEN
  RAISE EXCEPTION 'camp_ambush_notification_missing';
 END IF;
END
$rise_camp_ambush_test$;
ROLLBACK;

-- Seasonal shop is token-only, idempotent and writes to seasonal inventory (never permanent inventory).
BEGIN;
DO $rise_seasonal_shop_test$
DECLARE v_world uuid;v_season uuid;v_account uuid;v_member uuid;v_balance bigint;v_code text;v_qty integer;
BEGIN
 SELECT w.id,s.id INTO v_world,v_season FROM worlds w JOIN seasons s ON s.world_id=w.id
 WHERE w.slug='main' AND s.status='active' LIMIT 1;
 INSERT INTO accounts(telegram_id,first_name) VALUES('ci-seasonal-shop-player','Seasonal shop player') RETURNING id INTO v_account;
 SELECT membership_id INTO v_member FROM join_active_season(v_account,'main');
 PERFORM grant_seasonal_shop_tokens(v_member,40,'ci_test','ci-seasonal-shop-token-grant-01');
 SELECT token_balance,item_code,quantity INTO v_balance,v_code,v_qty
 FROM buy_seasonal_shop_item(v_member,'hero-shadow','ci-seasonal-shop-buy-0001');
 IF v_balance<>20 OR v_code<>'hero-shadow' OR v_qty<>1 THEN RAISE EXCEPTION 'seasonal_shop_purchase_failed'; END IF;
 SELECT token_balance,item_code,quantity INTO v_balance,v_code,v_qty
 FROM buy_seasonal_shop_item(v_member,'hero-shadow','ci-seasonal-shop-buy-0001');
 IF v_balance<>20 OR (SELECT count(*) FROM season_inventory WHERE membership_id=v_member AND item_code='hero-shadow')<>1 THEN
  RAISE EXCEPTION 'seasonal_shop_idempotency_failed';
 END IF;
 IF EXISTS(SELECT 1 FROM account_inventory WHERE account_id=v_account AND item_code='hero-shadow') THEN
  RAISE EXCEPTION 'seasonal_shop_item_leaked_to_permanent_inventory';
 END IF;
END
$rise_seasonal_shop_test$;
ROLLBACK;
