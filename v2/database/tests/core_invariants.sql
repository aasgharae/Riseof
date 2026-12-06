BEGIN;
DO $$
DECLARE
 v_world uuid; v_season1 uuid; v_season2 uuid;
 v_account1 uuid; v_account2 uuid; v_account3 uuid;
 v_membership uuid; v_gold bigint; v_credit bigint; v_count integer; v_message uuid; v_level integer; v_emblems integer;
BEGIN
 SELECT id INTO v_world FROM worlds WHERE slug='main';
 SELECT id INTO v_season1 FROM seasons WHERE world_id=v_world AND status='active';
 IF v_world IS NULL OR v_season1 IS NULL THEN RAISE EXCEPTION 'main_world_seed_missing'; END IF;

 INSERT INTO accounts(telegram_id,first_name) VALUES('ci-gold-low','CI low') RETURNING id INTO v_account1;
 SELECT membership_id,season_id,gold_balance,gold_credited
 INTO v_membership,v_season1,v_gold,v_credit
 FROM join_active_season(v_account1,'main');
 IF v_gold<>3000 OR v_credit<>3000 THEN RAISE EXCEPTION 'gold_floor_low_balance_failed'; END IF;
 IF NOT EXISTS(SELECT 1 FROM seasonal_resources WHERE membership_id=v_membership AND food=100000 AND wood=100000 AND stone=100000 AND iron=100000) THEN
   RAISE EXCEPTION 'starter_resources_failed';
 END IF;
 SELECT gold_balance,gold_credited INTO v_gold,v_credit FROM join_active_season(v_account1,'main');
 IF v_gold<>3000 OR v_credit<>3000 THEN RAISE EXCEPTION 'gold_floor_not_idempotent'; END IF;

 INSERT INTO accounts(telegram_id,first_name) VALUES('ci-gold-exact','CI exact') RETURNING id INTO v_account2;
 UPDATE account_wallets SET balance=3000 WHERE account_id=v_account2;
 INSERT INTO accounts(telegram_id,first_name) VALUES('ci-gold-high','CI high') RETURNING id INTO v_account3;
 UPDATE account_wallets SET balance=6000 WHERE account_id=v_account3;

 UPDATE seasons SET status='archived' WHERE id=v_season1;
 INSERT INTO seasons(world_id,season_number,status,starts_at,ends_at)
 VALUES(v_world,2,'active',date_trunc('second',now())-interval '1 day',date_trunc('second',now())-interval '1 day'+interval '45 days')
 RETURNING id INTO v_season2;

 SELECT gold_balance,gold_credited INTO v_gold,v_credit FROM join_active_season(v_account1,'main');
 IF v_gold<>3000 OR v_credit<>0 THEN RAISE EXCEPTION 'existing_balance_not_preserved'; END IF;
 -- Simulate spending/earning and verify the next season restores only the shortfall.
 UPDATE account_wallets SET balance=4700 WHERE account_id=v_account1;
 UPDATE seasons SET status='archived' WHERE id=v_season2;
 INSERT INTO seasons(world_id,season_number,status,starts_at,ends_at)
 VALUES(v_world,3,'active',date_trunc('second',now())-interval '1 day',date_trunc('second',now())-interval '1 day'+interval '45 days')
 RETURNING id INTO v_season2;

 SELECT gold_balance,gold_credited INTO v_gold,v_credit FROM join_active_season(v_account1,'main');
 IF v_gold<>4700 OR v_credit<>0 THEN RAISE EXCEPTION 'bought_gold_was_changed'; END IF;
 SELECT gold_balance,gold_credited INTO v_gold,v_credit FROM join_active_season(v_account2,'main');
 IF v_gold<>3000 OR v_credit<>0 THEN RAISE EXCEPTION 'exact_floor_balance_changed'; END IF;
 SELECT gold_balance,gold_credited INTO v_gold,v_credit FROM join_active_season(v_account3,'main');
 IF v_gold<>6000 OR v_credit<>0 THEN RAISE EXCEPTION 'above_floor_balance_changed'; END IF;

 SELECT count(*) INTO v_count FROM gold_ledger WHERE account_id=v_account1 AND reason='season_start_floor';
 IF v_count<>1 THEN RAISE EXCEPTION 'season_gold_ledger_duplicate_or_missing'; END IF;

 INSERT INTO item_definitions(code,name,category,scope,transfer_policy)
 VALUES('ci.season.skin','CI seasonal skin','skin','seasonal','never');
 BEGIN
   INSERT INTO account_inventory(account_id,item_code) VALUES(v_account1,'ci.season.skin');
   RAISE EXCEPTION 'seasonal_item_wrongly_entered_permanent_inventory';
 EXCEPTION WHEN raise_exception THEN
   IF SQLERRM='seasonal_item_wrongly_entered_permanent_inventory' THEN RAISE; END IF;
 END;

 -- The total army cap applies across troop types, not independently per row.
 INSERT INTO seasonal_troops(membership_id,troop_code,quantity) VALUES(v_membership,'swordsman',10000000);
 BEGIN
   INSERT INTO seasonal_troops(membership_id,troop_code,quantity) VALUES(v_membership,'spearman',1);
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
