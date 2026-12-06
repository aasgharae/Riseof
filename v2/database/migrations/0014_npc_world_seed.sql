ALTER TABLE npc_settlements ADD COLUMN name text;
ALTER TABLE npc_settlements ADD COLUMN level integer NOT NULL DEFAULT 1 CHECK(level BETWEEN 1 AND 30);
ALTER TABLE npc_settlements ADD COLUMN wall integer NOT NULL DEFAULT 0 CHECK(wall>=0);
ALTER TABLE npc_settlements ADD COLUMN base_power bigint NOT NULL DEFAULT 0 CHECK(base_power>=0);
ALTER TABLE npc_settlements ADD COLUMN kills bigint NOT NULL DEFAULT 0 CHECK(kills>=0);

CREATE OR REPLACE FUNCTION seed_npc_settlements(p_world uuid,p_season uuid,p_count integer DEFAULT 600)
RETURNS integer LANGUAGE plpgsql AS $$
DECLARE i integer:=0;attempt integer:=0;v_x integer;v_y integer;v_level integer;v_angle numeric;v_sector integer;
 v_faction text;v_name text;v_power numeric;v_remaining numeric;v_share numeric;v_garrison jsonb;v_loot jsonb;
 v_troop record;v_types text[];v_count integer;v_total_power bigint;v_inserted integer;v_rng numeric;
 v_names text[]:=ARRAY['گرگ','شاهین','اژدها','پلنگ','عقاب','خرس','روباه','شیر','مار','گراز','کلاغ','ببر','سیاه‌پوش','آذرخش','بهشتی','سرداب','دریا','باد','باران','صخره','توفان','خنجر','سپر','نیزه','تاج','ستاره','ماه','خورشید','رعد'];
 v_factions text[]:=ARRAY['siah-jamegan','daylamian','espahbadan','ziyarid','bavandid'];
BEGIN
 IF NOT EXISTS(SELECT 1 FROM seasons WHERE id=p_season AND world_id=p_world) THEN RAISE EXCEPTION 'season_world_mismatch'; END IF;
 WHILE i<LEAST(GREATEST(p_count,0),2000) AND attempt<LEAST(GREATEST(p_count,0)*20,40000) LOOP
  attempt:=attempt+1;
  v_x:=mod(abs(hashtextextended(p_season::text||':npc:x:'||attempt::text,0)),800)::integer;
  v_y:=mod(abs(hashtextextended(p_season::text||':npc:y:'||attempt::text,0)),560)::integer;
  IF EXISTS(SELECT 1 FROM map_occupancy WHERE world_id=p_world AND season_id=p_season AND x=v_x AND y=v_y)
    OR EXISTS(SELECT 1 FROM npc_settlements WHERE world_id=p_world AND season_id=p_season AND x=v_x AND y=v_y) THEN CONTINUE; END IF;
  v_angle:=atan2(v_y-280,v_x-400);IF v_angle<0 THEN v_angle:=v_angle+2*pi();END IF;
  v_sector:=floor(v_angle/(2*pi()/5))::integer;v_faction:=v_factions[(v_sector%5)+1];
  v_level:=1+floor(29*power(LEAST(1,sqrt(power(v_x-400,2)+power(v_y-280,2))/sqrt(400*400+280*280)),.75))::integer;
  v_rng:=((abs(hashtextextended(p_season::text||':npc:name:'||attempt::text,0))%100000)::numeric/100000);
  v_name:='قلعه '||v_names[(floor(v_rng*array_length(v_names,1))::integer%array_length(v_names,1))+1]||' '||(2+floor(v_rng*97)::integer);
  v_power:=floor(150*power(v_level,2.3)*2.6);
  SELECT array_agg(code ORDER BY sort_key) INTO v_types FROM (
   SELECT code,row_number() over(order by md5(p_season::text||attempt::text||code)) AS sort_key
   FROM troop_definitions WHERE enabled AND troop_class<>'spy' AND unlock_level<=GREATEST(1,LEAST(24,v_level+2))
  ) q WHERE sort_key<=LEAST(4,2+floor(v_rng*3)::integer);
  v_garrison:='{}'::jsonb;v_remaining:=floor(150*power(v_level,2.3)*(.9+v_rng*.25));
  FOR v_troop IN SELECT td.code,td.power FROM troop_definitions td WHERE td.code=ANY(v_types) ORDER BY array_position(v_types,td.code) LOOP
   v_share:=CASE WHEN v_troop.code=v_types[array_length(v_types,1)] THEN v_remaining ELSE floor(v_remaining*(.3+v_rng*.3)) END;
   v_remaining:=GREATEST(0,v_remaining-v_share);
   v_count:=GREATEST(1,round(v_share/GREATEST(1,v_troop.power))::integer);
   v_garrison:=v_garrison||jsonb_build_object(v_troop.code,v_count);
  END LOOP;
  SELECT COALESCE(sum((value::text)::bigint*td.power),0) INTO v_total_power
  FROM jsonb_each_text(v_garrison) g JOIN troop_definitions td ON td.code=g.key;
  v_total_power:=floor(v_total_power*2.6);
  v_loot:=jsonb_build_object(
   'food',floor(3000*power(v_level,1.45)*(.8+v_rng*.5)),
   'wood',floor(2500*power(v_level,1.45)*(.8+v_rng*.5)),
   'stone',floor(2000*power(v_level,1.45)*(.8+v_rng*.5)),
   'iron',floor(1200*power(v_level,1.45)*(.8+v_rng*.5))
  );
  INSERT INTO npc_settlements(world_id,season_id,faction_code,x,y,settlement_type,power,state,name,level,wall,base_power)
  VALUES(p_world,p_season,v_faction,v_x,v_y,'castle',v_total_power,
   jsonb_build_object('garrison',v_garrison,'loot',v_loot,'spies',floor(v_level*6*(.6+v_rng*.8)),'kills',0),
   v_name,v_level,floor(v_level/4),v_total_power)
  ON CONFLICT(world_id,season_id,x,y) DO NOTHING;
  GET DIAGNOSTICS v_inserted=ROW_COUNT;
  IF v_inserted=1 THEN i:=i+1;END IF;
 END LOOP;
 RETURN i;
END $$;

-- The first world starts with 600 NPC castles. Later season creation must call the same seeder.
SELECT seed_npc_settlements(world_id,id,600) FROM seasons WHERE status='active';


CREATE INDEX npc_settlements_faction_power ON npc_settlements(season_id,faction_code,power DESC);
CREATE INDEX npc_settlements_world_position ON npc_settlements(world_id,season_id,x,y);

-- Player castle allocation must avoid the already-seeded NPC tiles as well as other players.
CREATE OR REPLACE FUNCTION initialize_season_buildings_and_castle() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE v_x integer; v_y integer; v_inserted integer; i integer;
BEGIN
 INSERT INTO seasonal_buildings(membership_id,building_code,level,slot_key,position_x,position_y) VALUES
 (NEW.id,'keep',1,'keep-1',13,8),
 (NEW.id,'farm',1,'farm-1',8,6),(NEW.id,'farm',1,'farm-2',18,6),
 (NEW.id,'lumber',1,'lumber-1',6,10),(NEW.id,'lumber',1,'lumber-2',20,10),
 (NEW.id,'quarry',1,'quarry-1',9,13),(NEW.id,'ironmine',1,'ironmine-1',17,13),
 (NEW.id,'barracks',1,'barracks-1',5,6),(NEW.id,'barracks',1,'barracks-2',21,6),(NEW.id,'barracks',1,'barracks-3',13,12),
 (NEW.id,'muster',1,'muster-1',13,15),(NEW.id,'wall',1,'wall-1',12,7),
 (NEW.id,'hospital',1,'hospital-1',22,13),(NEW.id,'hideout',1,'hideout-1',22,15)
 ON CONFLICT(membership_id,slot_key) DO NOTHING;
 FOR i IN 1..50000 LOOP
   v_x:=mod(abs(hashtextextended(NEW.id::text||':'||i::text,0)),800)::integer;
   v_y:=mod(abs(hashtextextended(NEW.id::text||':y:'||i::text,0)),560)::integer;
   IF EXISTS(SELECT 1 FROM npc_settlements WHERE world_id=NEW.world_id AND season_id=NEW.season_id AND x=v_x AND y=v_y) THEN
     CONTINUE;
   END IF;
   INSERT INTO map_occupancy(world_id,season_id,x,y,membership_id)
   VALUES(NEW.world_id,NEW.season_id,v_x,v_y,NEW.id) ON CONFLICT DO NOTHING;
   GET DIAGNOSTICS v_inserted=ROW_COUNT;
   IF v_inserted=1 THEN
     INSERT INTO castles(membership_id,world_id,season_id,x,y)
     VALUES(NEW.id,NEW.world_id,NEW.season_id,v_x,v_y) ON CONFLICT(membership_id) DO NOTHING;
     RETURN NEW;
   END IF;
 END LOOP;
 RAISE EXCEPTION 'map_position_allocation_failed';
END $$;
