CREATE TABLE base_avatar_catalog (
 code text PRIMARY KEY, asset_path text NOT NULL UNIQUE,
 gender text NOT NULL CHECK(gender IN('male','female')), enabled boolean NOT NULL DEFAULT true
);
INSERT INTO base_avatar_catalog(code,asset_path,gender) VALUES
 ('sarbadar-king','assets/avatars/sarbadar-king.jpg','male'),
 ('zoroastrian-king','assets/avatars/zoroastrian-king.jpg','male'),
 ('shirazi-queen','assets/avatars/shirazi-queen.jpg','female'),
 ('warrior-queen','assets/avatars/warrior-queen.jpg','female')
ON CONFLICT(code) DO NOTHING;
ALTER TABLE accounts ADD COLUMN base_avatar_code text REFERENCES base_avatar_catalog(code);

CREATE TABLE commander_definitions (
 code text PRIMARY KEY, display_name text NOT NULL, asset_path text NOT NULL UNIQUE,
 enabled boolean NOT NULL DEFAULT true, definition jsonb NOT NULL DEFAULT '{}'::jsonb
);
INSERT INTO commander_definitions(code,display_name,asset_path) VALUES
 ('ariana','آریانا','assets/commanders/ariana.webp'),
 ('arthur','آرتور','assets/commanders/arthur.webp'),
 ('celine','سلین','assets/commanders/celine.webp'),
 ('dragon','دراگون','assets/commanders/dragon.webp'),
 ('elric','الریک','assets/commanders/elric.webp'),
 ('freya','فریا','assets/commanders/freya.webp'),
 ('kayan','کیان','assets/commanders/kayan.webp'),
 ('lagerta','لاگرتا','assets/commanders/lagerta.webp'),
 ('leon','لئون','assets/commanders/leon.webp'),
 ('morgana','مورگانا','assets/commanders/morgana.webp'),
 ('rozhan','روژان','assets/commanders/rozhan.webp'),
 ('victor','ویکتور','assets/commanders/victor.webp')
ON CONFLICT(code) DO NOTHING;
ALTER TABLE seasonal_commanders ADD CONSTRAINT seasonal_commander_catalog_fk
 FOREIGN KEY(commander_code) REFERENCES commander_definitions(code);

CREATE TABLE npc_factions (
 code text PRIMARY KEY, display_name text NOT NULL, map_color text NOT NULL,
 emblem text NOT NULL, enabled boolean NOT NULL DEFAULT true
);
INSERT INTO npc_factions(code,display_name,map_color,emblem) VALUES
 ('siah-jamegan','سیاه‌جامگان','#171717','shield'),
 ('daylamian','دیلمیان','#25834a','leaf'),
 ('espahbadan','اسپهبدان','#2878c7','spear'),
 ('ziyarid','زیاریان','#e5c52b','moon'),
 ('bavandid','باوندیان','#8b5a2b','sun')
ON CONFLICT(code) DO NOTHING;

CREATE TABLE npc_settlements (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(), world_id uuid NOT NULL REFERENCES worlds(id),
 season_id uuid NOT NULL REFERENCES seasons(id), faction_code text NOT NULL REFERENCES npc_factions(code),
 x integer NOT NULL,y integer NOT NULL, settlement_type text NOT NULL,
 power bigint NOT NULL DEFAULT 0 CHECK(power>=0), state jsonb NOT NULL DEFAULT '{}'::jsonb,
 UNIQUE(world_id,season_id,x,y),
 FOREIGN KEY(season_id,world_id) REFERENCES seasons(id,world_id)
);
ALTER TABLE seasons ADD CONSTRAINT seasons_id_world_unique UNIQUE(id,world_id);

-- Enforce the army ceiling across all troop types for a player, under a membership-row lock.
CREATE FUNCTION enforce_total_army_limit() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE v_total bigint;
BEGIN
 PERFORM 1 FROM season_memberships WHERE id=NEW.membership_id FOR UPDATE;
 SELECT COALESCE(sum(quantity),0) INTO v_total FROM seasonal_troops
 WHERE membership_id=NEW.membership_id AND troop_code<>NEW.troop_code;
 IF v_total+NEW.quantity>10000000 THEN RAISE EXCEPTION 'army_limit_exceeded'; END IF;
 RETURN NEW;
END $$;
CREATE TRIGGER seasonal_troops_total_limit BEFORE INSERT OR UPDATE ON seasonal_troops
 FOR EACH ROW EXECUTE FUNCTION enforce_total_army_limit();

-- This ranking is membership-only. NPC settlements never enter player score tables.
CREATE VIEW season_player_leaderboard AS
 SELECT sm.world_id,sm.season_id,sm.id AS membership_id,sm.display_name,ss.score
 FROM season_memberships sm JOIN season_scores ss ON ss.membership_id=sm.id
 JOIN seasons s ON s.id=sm.season_id AND s.world_id=sm.world_id
 WHERE s.status IN('active','settling','archived');
