CREATE TABLE building_definitions (
 code text PRIMARY KEY, display_name text NOT NULL, max_level integer NOT NULL CHECK(max_level>0),
 base_time_seconds integer NOT NULL CHECK(base_time_seconds>0),
 production_per_level jsonb NOT NULL DEFAULT '{}'::jsonb,
 enabled boolean NOT NULL DEFAULT true
);
INSERT INTO building_definitions(code,display_name,max_level,base_time_seconds,production_per_level) VALUES
 ('keep','قلعه',30,40,'{}'),
 ('farm','مزرعه',30,25,'{"food":30}'),
 ('lumber','چوب‌بری',30,25,'{"wood":24}'),
 ('quarry','معدن سنگ',30,30,'{"stone":18}'),
 ('ironmine','معدن آهن',30,35,'{"iron":12}'),
 ('barracks','سربازخانه',30,50,'{}'),
 ('muster','لشکر',30,60,'{}'),
 ('wall','دیوار',30,45,'{}'),
 ('hospital','بیمارستان',30,50,'{}'),
 ('hideout','مخفیگاه',30,55,'{}')
ON CONFLICT(code) DO NOTHING;
ALTER TABLE seasonal_buildings ADD CONSTRAINT seasonal_buildings_catalog_fk
 FOREIGN KEY(building_code) REFERENCES building_definitions(code);

CREATE TABLE troop_definitions (
 code text PRIMARY KEY, display_name text NOT NULL, troop_class text NOT NULL
 CHECK(troop_class IN('inf','spear','archer','cav','siege','spy')),
 unlock_level integer NOT NULL CHECK(unlock_level>=1),
 training_seconds integer NOT NULL CHECK(training_seconds>0),
 power integer NOT NULL CHECK(power>=0),
 resource_cost jsonb NOT NULL,
 enabled boolean NOT NULL DEFAULT true
);
INSERT INTO troop_definitions(code,display_name,troop_class,unlock_level,training_seconds,power,resource_cost) VALUES
 ('swordsman','شمشیرزن','inf',1,15,12,'{"food":60,"iron":20}'),
 ('spearman','نیزه‌دار','spear',1,14,10,'{"food":50,"wood":30}'),
 ('archer','کماندار','archer',1,18,14,'{"food":70,"wood":50}'),
 ('axeman','تبرزن','inf',3,20,16,'{"food":80,"wood":40}'),
 ('guard','سپردار','inf',5,24,20,'{"food":90,"wood":60,"iron":30}'),
 ('cavalry','سواره‌نظام','cav',7,30,28,'{"food":120,"iron":40}'),
 ('camel','شترسوار','cav',9,34,34,'{"food":130,"wood":50,"iron":45}'),
 ('knight','شوالیه','cav',11,42,44,'{"food":160,"iron":90,"stone":40}'),
 ('royal','گارد سلطنتی','cav',14,55,60,'{"food":220,"iron":130,"stone":80}'),
 ('ram','دژکوب','siege',17,60,70,'{"wood":260,"iron":110,"stone":120}'),
 ('ballista','بالیستا','siege',20,65,82,'{"wood":220,"iron":130}'),
 ('catapult','منجنیق','siege',24,80,105,'{"wood":280,"stone":220,"iron":100}'),
 ('spy','جاسوس','spy',4,22,1,'{"food":90,"wood":50,"iron":15}')
ON CONFLICT(code) DO NOTHING;
ALTER TABLE seasonal_troops ADD CONSTRAINT seasonal_troops_catalog_fk
 FOREIGN KEY(troop_code) REFERENCES troop_definitions(code);
