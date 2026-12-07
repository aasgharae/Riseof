-- V2 rewrite: seed catalogs, initialize the first world and provide an atomic join path.
-- Apply after 0001_foundation.sql on the isolated V2 database only.
BEGIN;

CREATE TABLE season_start_gold_grants (
  account_id uuid NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
  season_id uuid NOT NULL REFERENCES seasons(id) ON DELETE CASCADE,
  credited bigint NOT NULL CHECK (credited >= 0),
  balance_after bigint NOT NULL CHECK (balance_after >= 3000),
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY(account_id, season_id)
);

CREATE TABLE season_map_occupancy (
  season_id uuid NOT NULL REFERENCES seasons(id) ON DELETE CASCADE,
  x integer NOT NULL CHECK (x >= 0),
  y integer NOT NULL CHECK (y >= 0),
  entity_kind text NOT NULL CHECK (entity_kind IN ('player','npc')),
  entity_id uuid NOT NULL,
  PRIMARY KEY(season_id, x, y),
  UNIQUE(season_id, entity_kind, entity_id)
);

CREATE OR REPLACE FUNCTION maintain_map_occupancy() RETURNS trigger
LANGUAGE plpgsql AS $$
DECLARE v_kind text;
BEGIN
  IF TG_TABLE_NAME = 'season_memberships' THEN
    v_kind := 'player';
  ELSE
    v_kind := 'npc';
  END IF;

  IF TG_OP = 'DELETE' THEN
    DELETE FROM season_map_occupancy
      WHERE season_id=OLD.season_id AND entity_kind=v_kind AND entity_id=OLD.id;
    RETURN OLD;
  END IF;

  IF TG_OP = 'UPDATE' THEN
    IF OLD.season_id IS DISTINCT FROM NEW.season_id
       OR OLD.x IS DISTINCT FROM NEW.x OR OLD.y IS DISTINCT FROM NEW.y THEN
      DELETE FROM season_map_occupancy
        WHERE season_id=OLD.season_id AND entity_kind=v_kind AND entity_id=OLD.id;
    ELSE
      RETURN NEW;
    END IF;
  END IF;

  INSERT INTO season_map_occupancy(season_id,x,y,entity_kind,entity_id)
    VALUES(NEW.season_id,NEW.x,NEW.y,v_kind,NEW.id);
  RETURN NEW;
END $$;

CREATE TRIGGER season_memberships_occupancy
AFTER INSERT OR UPDATE OF season_id,x,y OR DELETE ON season_memberships
FOR EACH ROW EXECUTE FUNCTION maintain_map_occupancy();
CREATE TRIGGER npc_settlements_occupancy
AFTER INSERT OR UPDATE OF season_id,x,y OR DELETE ON npc_settlements
FOR EACH ROW EXECUTE FUNCTION maintain_map_occupancy();

CREATE OR REPLACE FUNCTION ensure_account_wallet() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  INSERT INTO account_wallets(account_id,gold) VALUES(NEW.id,0)
  ON CONFLICT(account_id) DO NOTHING;
  RETURN NEW;
END $$;
CREATE TRIGGER accounts_wallet_after_insert
AFTER INSERT ON accounts FOR EACH ROW EXECUTE FUNCTION ensure_account_wallet();

INSERT INTO building_catalog(code,name,max_level,base_seconds,cost_curve) VALUES
 ('keep','دژ فرمانروا',30,120,'{"food":120,"wood":100,"stone":140,"iron":40}'::jsonb),
 ('farm','مزرعه',30,60,'{"food":50,"wood":80,"stone":30,"iron":10}'::jsonb),
 ('lumber','کارگاه چوب',30,60,'{"food":40,"wood":50,"stone":30,"iron":10}'::jsonb),
 ('quarry','معدن سنگ',30,75,'{"food":40,"wood":70,"stone":50,"iron":15}'::jsonb),
 ('ironmine','معدن آهن',30,90,'{"food":60,"wood":80,"stone":60,"iron":20}'::jsonb),
 ('barracks','سربازخانه',30,100,'{"food":100,"wood":120,"stone":80,"iron":30}'::jsonb),
 ('muster','میدان مشق',30,90,'{"food":80,"wood":100,"stone":70,"iron":25}'::jsonb),
 ('wall','دیوار دژ',30,120,'{"food":60,"wood":100,"stone":160,"iron":30}'::jsonb),
 ('hospital','درمانگاه',30,100,'{"food":100,"wood":90,"stone":90,"iron":35}'::jsonb),
 ('hideout','مخفیگاه',30,80,'{"food":70,"wood":100,"stone":50,"iron":20}'::jsonb)
ON CONFLICT(code) DO NOTHING;

INSERT INTO troop_catalog(code,name,attack,defense,speed,carry_capacity,training_seconds,cost) VALUES
 ('swordsman','شمشیرزن',12,14,10,5,20,'{"food":20,"wood":5,"iron":5}'::jsonb),
 ('spearman','نیزه‌دار',10,16,10,6,18,'{"food":18,"wood":8}'::jsonb),
 ('archer','کماندار',14,8,11,4,22,'{"food":18,"wood":12}'::jsonb),
 ('axeman','تبرزن',16,10,9,5,24,'{"food":22,"wood":8,"iron":4}'::jsonb),
 ('guard','نگهبان',20,24,8,3,35,'{"food":30,"wood":10,"stone":5,"iron":10}'::jsonb),
 ('cavalry','سواره‌نظام',28,18,18,12,55,'{"food":45,"wood":10,"iron":15}'::jsonb),
 ('camel','شترسوار',34,20,16,18,65,'{"food":50,"wood":8,"iron":18}'::jsonb),
 ('knight','شوالیه',44,32,14,10,90,'{"food":70,"wood":15,"stone":10,"iron":30}'::jsonb),
 ('royal','گارد سلطنتی',60,48,13,12,120,'{"food":90,"wood":20,"stone":20,"iron":45}'::jsonb),
 ('ram','دژکوب',70,12,5,0,150,'{"wood":120,"stone":40,"iron":50}'::jsonb),
 ('ballista','بالستیک',82,18,6,0,180,'{"wood":100,"stone":60,"iron":70}'::jsonb),
 ('catapult','منجنیق',105,15,4,0,220,'{"wood":180,"stone":120,"iron":90}'::jsonb),
 ('spy','جاسوس',0,0,20,0,30,'{"food":25,"wood":10,"iron":5}'::jsonb)
ON CONFLICT(code) DO NOTHING;

INSERT INTO worlds(slug,name,map_width,map_height)
VALUES('main','جهان اصلی',800,560)
ON CONFLICT(slug) DO NOTHING;

INSERT INTO seasons(world_id,season_number,status,starts_at,ends_at)
SELECT w.id,1,'active',now(),now()+interval '45 days'
FROM worlds w
WHERE w.slug='main'
  AND NOT EXISTS (SELECT 1 FROM seasons s WHERE s.world_id=w.id)
ON CONFLICT(world_id,season_number) DO NOTHING;

-- Initial NPC population: 600 independent settlements across the 800x560 Canvas world.
DO $$
DECLARE
  v_season uuid;
  i integer;
  v_x integer;
  v_y integer;
  v_faction text;
  v_prefix text;
BEGIN
  SELECT s.id INTO v_season
  FROM seasons s JOIN worlds w ON w.id=s.world_id
  WHERE w.slug='main' AND s.status='active'
  ORDER BY s.season_number DESC LIMIT 1;
  IF v_season IS NULL THEN RAISE EXCEPTION 'main_active_season_missing'; END IF;

  FOR i IN 1..600 LOOP
    IF EXISTS (SELECT 1 FROM npc_settlements WHERE season_id=v_season AND name='دژ NPC '||lpad(i::text,3,'0')) THEN
      CONTINUE;
    END IF;
    LOOP
      v_x := 20 + floor(random()*760)::integer;
      v_y := 20 + floor(random()*520)::integer;
      EXIT WHEN NOT EXISTS (
        SELECT 1 FROM season_map_occupancy
        WHERE season_id=v_season AND x=v_x AND y=v_y
      );
    END LOOP;
    v_faction := CASE (i-1)%5
      WHEN 0 THEN 'black' WHEN 1 THEN 'green' WHEN 2 THEN 'blue'
      WHEN 3 THEN 'yellow' ELSE 'brown' END;
    INSERT INTO npc_settlements(season_id,faction_code,name,x,y,level,garrison)
    VALUES(v_season,v_faction,'دژ NPC '||lpad(i::text,3,'0'),v_x,v_y,
      1+((i-1)%12),jsonb_build_object('swordsman',20+((i*7)%180),'archer',10+((i*11)%120)));
  END LOOP;
END $$;

CREATE OR REPLACE FUNCTION join_active_season(p_account_id uuid,p_world_slug text)
RETURNS TABLE(membership_id uuid,season_id uuid,gold_balance bigint,gold_credited bigint)
LANGUAGE plpgsql AS $$
DECLARE
  v_world uuid;
  v_season uuid;
  v_membership uuid;
  v_balance bigint;
  v_credit bigint;
  v_x integer;
  v_y integer;
  v_name text;
  v_attempt integer;
BEGIN
  SELECT w.id,s.id INTO v_world,v_season
  FROM worlds w JOIN seasons s ON s.world_id=w.id
  WHERE w.slug=p_world_slug AND s.status='active'
    AND now() >= s.starts_at AND now() < s.ends_at
  ORDER BY s.season_number DESC
  LIMIT 1
  FOR SHARE OF s;
  IF v_season IS NULL THEN RAISE EXCEPTION 'active_season_not_found'; END IF;

  INSERT INTO account_wallets(account_id,gold) VALUES(p_account_id,0)
  ON CONFLICT(account_id) DO NOTHING;
  SELECT aw.gold INTO v_balance FROM account_wallets aw
  WHERE aw.account_id=p_account_id FOR UPDATE;

  SELECT sm.id INTO v_membership FROM season_memberships sm
  WHERE sm.account_id=p_account_id AND sm.season_id=v_season;

  IF v_membership IS NULL THEN
    IF (SELECT count(*) FROM season_memberships AS sm_count WHERE sm_count.season_id=v_season AND sm_count.is_npc=false)>=500 THEN
      RAISE EXCEPTION 'world_player_capacity_reached';
    END IF;
    SELECT COALESCE(NULLIF(a.username,''),NULLIF(a.first_name,''),'بازیکن')
      INTO v_name FROM accounts a WHERE a.id=p_account_id;
    IF v_name IS NULL THEN RAISE EXCEPTION 'account_not_found'; END IF;

    FOR v_attempt IN 1..100 LOOP
      v_x := 20 + floor(random()*760)::integer;
      v_y := 20 + floor(random()*520)::integer;
      EXIT WHEN NOT EXISTS (
        SELECT 1 FROM season_map_occupancy
        WHERE season_map_occupancy.season_id=v_season
          AND season_map_occupancy.x=v_x AND season_map_occupancy.y=v_y
      );
    END LOOP;
    IF EXISTS (SELECT 1 FROM season_map_occupancy WHERE season_map_occupancy.season_id=v_season AND x=v_x AND y=v_y) THEN
      RAISE EXCEPTION 'map_spawn_capacity_exhausted';
    END IF;

    INSERT INTO season_memberships(account_id,world_id,season_id,display_name,x,y,is_npc)
    VALUES(p_account_id,v_world,v_season,v_name,v_x,v_y,false)
    RETURNING id INTO v_membership;

    INSERT INTO seasonal_resources(membership_id) VALUES(v_membership);
    INSERT INTO seasonal_buildings(membership_id,building_code,level)
    SELECT v_membership,code,CASE WHEN code IN ('keep','farm','lumber','quarry','ironmine','barracks','hideout','wall','muster','hospital') THEN 1 ELSE 0 END
    FROM building_catalog WHERE enabled;
    INSERT INTO seasonal_troops(membership_id,troop_code,quantity)
    SELECT v_membership,code,0 FROM troop_catalog WHERE enabled;
  END IF;

  IF NOT EXISTS (SELECT 1 FROM season_start_gold_grants g WHERE g.account_id=p_account_id AND g.season_id=v_season) THEN
    v_credit := GREATEST(0,3000-v_balance);
    IF v_credit>0 THEN
      UPDATE account_wallets SET gold=gold+v_credit,updated_at=now()
      WHERE account_id=p_account_id RETURNING gold INTO v_balance;
      INSERT INTO gold_ledger(account_id,delta,balance_after,reason,reference_key)
      VALUES(p_account_id,v_credit,v_balance,'season_start_floor','season-start:'||v_season::text)
      ON CONFLICT(account_id,reference_key) DO NOTHING;
    END IF;
    INSERT INTO season_start_gold_grants(account_id,season_id,credited,balance_after)
    VALUES(p_account_id,v_season,v_credit,v_balance)
    ON CONFLICT ON CONSTRAINT season_start_gold_grants_pkey DO NOTHING;
  END IF;

  SELECT aw.gold INTO v_balance FROM account_wallets aw WHERE aw.account_id=p_account_id;
  RETURN QUERY SELECT v_membership,v_season,v_balance,
    COALESCE((SELECT g.credited FROM season_start_gold_grants g WHERE g.account_id=p_account_id AND g.season_id=v_season),0);
END $$;

COMMIT;
