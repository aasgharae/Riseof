-- Restore the canonical V2 troop catalog on legacy preview databases.
-- The original foundation/bootstrap migrations are intentionally not replayed
-- against the legacy database, so this migration is additive and idempotent.
BEGIN;

CREATE TABLE IF NOT EXISTS troop_catalog (
  code text PRIMARY KEY,
  name text NOT NULL,
  attack integer NOT NULL CHECK (attack >= 0),
  defense integer NOT NULL CHECK (defense >= 0),
  speed integer NOT NULL CHECK (speed > 0),
  carry_capacity integer NOT NULL DEFAULT 0 CHECK (carry_capacity >= 0),
  training_seconds integer NOT NULL CHECK (training_seconds > 0),
  cost jsonb NOT NULL DEFAULT '{}'::jsonb,
  enabled boolean NOT NULL DEFAULT true
);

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

COMMIT;
