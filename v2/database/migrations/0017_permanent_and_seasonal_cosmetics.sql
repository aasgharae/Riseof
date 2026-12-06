ALTER TABLE accounts ADD COLUMN selected_avatar_code text REFERENCES base_avatar_catalog(code);
ALTER TABLE season_memberships ADD COLUMN hero_skin_code text;
ALTER TABLE accounts ALTER COLUMN selected_avatar_code SET DEFAULT 'shirazi-queen';
UPDATE accounts SET selected_avatar_code='shirazi-queen' WHERE selected_avatar_code IS NULL;

INSERT INTO item_definitions(code,name,category,scope,transfer_policy,metadata) VALUES
 ('hero-dragon','اژدهاسوار','hero_skin','seasonal','never','{"emoji":"🐉"}'),
 ('hero-phoenix','ققنوس','hero_skin','seasonal','never','{"emoji":"🔥"}'),
 ('hero-shadow','سایه‌پوش','hero_skin','seasonal','never','{"emoji":"🥷"}'),
 ('hero-emperor','امپراتور','hero_skin','seasonal','never','{"emoji":"👑"}'),
 ('hero-ice','نگهبان یخی','hero_skin','seasonal','never','{"emoji":"🧊"}'),
 ('hero-lion','شیرنشان','hero_skin','seasonal','never','{"emoji":"🦁"}'),
 ('hero-storm','توفان','hero_skin','seasonal','never','{"emoji":"⚡"}'),
 ('hero-royal','سلطنتی','hero_skin','seasonal','never','{"emoji":"💎"}'),
 ('castle-dragon','دژ اژدها','castle_skin','seasonal','never','{"emoji":"🐉"}'),
 ('castle-phoenix','دژ آتشین','castle_skin','seasonal','never','{"emoji":"🔥"}'),
 ('castle-shadow','دژ سایه‌ها','castle_skin','seasonal','never','{"emoji":"🌑"}'),
 ('castle-ice','دژ یخی','castle_skin','seasonal','never','{"emoji":"❄️"}'),
 ('castle-gold','دژ زرین','castle_skin','seasonal','never','{"emoji":"🏆"}'),
 ('castle-lion','دژ شیر','castle_skin','seasonal','never','{"emoji":"🦁"}'),
 ('castle-storm','دژ توفان','castle_skin','seasonal','never','{"emoji":"⚡"}'),
 ('castle-royal','دژ سلطنتی','castle_skin','seasonal','never','{"emoji":"👑"}'),
 ('frame-bronze','قاب برنزی','profile_frame','permanent','keep_permanent','{"emoji":"🥉","goldCost":500}'),
 ('frame-silver','قاب نقره‌ای','profile_frame','permanent','keep_permanent','{"emoji":"🥈","goldCost":1200}'),
 ('frame-gold','قاب زرین','profile_frame','permanent','keep_permanent','{"emoji":"🥇","goldCost":2500}'),
 ('frame-royal','قاب سلطنتی','profile_frame','permanent','keep_permanent','{"emoji":"👑","goldCost":5000}')
ON CONFLICT(code) DO NOTHING;

CREATE FUNCTION equip_base_avatar(p_account uuid,p_code text)
RETURNS text LANGUAGE plpgsql AS $$
BEGIN
 IF NOT EXISTS(SELECT 1 FROM base_avatar_catalog WHERE code=p_code AND enabled) THEN RAISE EXCEPTION 'unknown_base_avatar';END IF;
 UPDATE accounts SET selected_avatar_code=p_code,updated_at=now() WHERE id=p_account;
 IF NOT FOUND THEN RAISE EXCEPTION 'account_not_found';END IF;
 RETURN p_code;
END $$;

CREATE FUNCTION equip_seasonal_hero_skin(p_membership uuid,p_code text)
RETURNS text LANGUAGE plpgsql AS $$
BEGIN
 IF NOT EXISTS(SELECT 1 FROM season_inventory si JOIN item_definitions d ON d.code=si.item_code
  WHERE si.membership_id=p_membership AND si.item_code=p_code AND d.category='hero_skin' AND d.scope='seasonal') THEN
  RAISE EXCEPTION 'seasonal_hero_skin_not_owned';
 END IF;
 UPDATE season_memberships SET hero_skin_code=p_code WHERE id=p_membership;
 RETURN p_code;
END $$;

CREATE FUNCTION equip_seasonal_castle_skin(p_membership uuid,p_code text)
RETURNS text LANGUAGE plpgsql AS $$
BEGIN
 IF NOT EXISTS(SELECT 1 FROM season_inventory si JOIN item_definitions d ON d.code=si.item_code
  WHERE si.membership_id=p_membership AND si.item_code=p_code AND d.category='castle_skin' AND d.scope='seasonal') THEN
  RAISE EXCEPTION 'seasonal_castle_skin_not_owned';
 END IF;
 UPDATE castles SET castle_skin_code=p_code WHERE membership_id=p_membership;
 RETURN p_code;
END $$;

CREATE FUNCTION buy_permanent_profile_frame(p_account uuid,p_code text,p_reference text)
RETURNS TABLE(gold_balance bigint,frame_code text)
LANGUAGE plpgsql AS $$
DECLARE v_cost bigint;v_balance bigint;
BEGIN
 SELECT (metadata->>'goldCost')::bigint INTO v_cost FROM item_definitions
 WHERE code=p_code AND category='profile_frame' AND scope='permanent';
 IF NOT FOUND OR v_cost IS NULL OR v_cost<=0 THEN RAISE EXCEPTION 'unknown_profile_frame';END IF;
 IF EXISTS(SELECT 1 FROM gold_ledger WHERE account_id=p_account AND reference_key=p_reference AND reason='profile_frame_purchase') THEN
  SELECT balance_after INTO v_balance FROM gold_ledger WHERE account_id=p_account AND reference_key=p_reference;
  RETURN QUERY SELECT v_balance,p_code;RETURN;
 END IF;
 IF EXISTS(SELECT 1 FROM account_inventory WHERE account_id=p_account AND item_code=p_code) THEN RAISE EXCEPTION 'profile_frame_already_owned';END IF;
 SELECT new_balance INTO v_balance FROM change_account_gold(p_account,-v_cost,'profile_frame_purchase',p_reference);
 INSERT INTO account_inventory(account_id,item_code,quantity) VALUES(p_account,p_code,1);
 RETURN QUERY SELECT v_balance,p_code;
END $$;

CREATE FUNCTION grant_season_cosmetic(p_membership uuid,p_code text)
RETURNS boolean LANGUAGE plpgsql AS $$
BEGIN
 IF NOT EXISTS(SELECT 1 FROM item_definitions WHERE code=p_code AND scope='seasonal' AND category IN('hero_skin','castle_skin')) THEN
  RAISE EXCEPTION 'unknown_season_cosmetic';
 END IF;
 INSERT INTO season_inventory(membership_id,item_code,quantity) VALUES(p_membership,p_code,1)
 ON CONFLICT(membership_id,item_code) DO NOTHING;
 RETURN FOUND;
END $$;
