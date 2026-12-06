ALTER TABLE seasonal_buildings DROP CONSTRAINT seasonal_buildings_membership_id_building_code_key;
ALTER TABLE seasonal_buildings ADD COLUMN slot_key text NOT NULL DEFAULT 'main';
ALTER TABLE seasonal_buildings ADD COLUMN position_x integer NOT NULL DEFAULT 0;
ALTER TABLE seasonal_buildings ADD COLUMN position_y integer NOT NULL DEFAULT 0;
UPDATE seasonal_buildings SET slot_key=building_code||'-1',
 position_x=CASE building_code WHEN 'keep' THEN 13 WHEN 'farm' THEN 8 WHEN 'lumber' THEN 6 WHEN 'quarry' THEN 9 WHEN 'ironmine' THEN 17 WHEN 'barracks' THEN 5 WHEN 'muster' THEN 13 WHEN 'wall' THEN 12 WHEN 'hospital' THEN 22 WHEN 'hideout' THEN 22 ELSE 0 END,
 position_y=CASE building_code WHEN 'keep' THEN 8 WHEN 'farm' THEN 6 WHEN 'lumber' THEN 10 WHEN 'quarry' THEN 13 WHEN 'ironmine' THEN 13 WHEN 'barracks' THEN 6 WHEN 'muster' THEN 15 WHEN 'wall' THEN 7 WHEN 'hospital' THEN 13 WHEN 'hideout' THEN 15 ELSE 0 END;
ALTER TABLE seasonal_buildings ADD CONSTRAINT seasonal_buildings_slot_unique UNIQUE(membership_id,slot_key);

-- Upgrade queues target a stable building instance, not a type (players may own several farms/barracks).
CREATE OR REPLACE FUNCTION start_building_upgrade(
 p_membership uuid,p_building_id uuid,p_idempotency_key text
) RETURNS TABLE(queue_id uuid,target_level integer,completes_at timestamptz)
LANGUAGE plpgsql AS $$
DECLARE v_level integer;v_max integer;v_base integer;v_code text;v_food bigint;v_wood bigint;v_stone bigint;v_iron bigint;
 v_duration integer;v_resources seasonal_resources%ROWTYPE;v_now timestamptz:=now();v_existing jsonb;
BEGIN
 IF length(trim(p_idempotency_key)) NOT BETWEEN 8 AND 128 THEN RAISE EXCEPTION 'invalid_idempotency_key'; END IF;
 PERFORM 1 FROM season_memberships sm JOIN seasons s ON s.id=sm.season_id
 WHERE sm.id=p_membership AND s.status='active' AND s.starts_at<=now() AND s.ends_at>now() FOR UPDATE OF sm;
 IF NOT FOUND THEN RAISE EXCEPTION 'active_membership_required'; END IF;
 SELECT q.id,(q.payload->>'targetLevel')::integer,q.completes_at,q.payload
 INTO queue_id,target_level,completes_at,v_existing FROM seasonal_queues q
 WHERE q.membership_id=p_membership AND q.idempotency_key=p_idempotency_key;
 IF FOUND THEN
   IF v_existing->>'buildingId'<>p_building_id::text THEN RAISE EXCEPTION 'idempotency_conflict'; END IF;
   RETURN NEXT;RETURN;
 END IF;
 SELECT b.level,d.max_level,d.base_time_seconds,b.building_code
 INTO v_level,v_max,v_base,v_code
 FROM seasonal_buildings b JOIN building_definitions d ON d.code=b.building_code
 WHERE b.membership_id=p_membership AND b.id=p_building_id AND d.enabled
 FOR UPDATE OF b;
 IF NOT FOUND THEN RAISE EXCEPTION 'building_not_found'; END IF;
 IF v_level>=v_max THEN RAISE EXCEPTION 'building_max_level'; END IF;
 v_food:=floor(100*power(1.55::numeric,v_level))::bigint;
 v_wood:=floor(90*power(1.55::numeric,v_level))::bigint;
 v_stone:=floor(60*power(1.55::numeric,v_level))::bigint;
 v_iron:=floor(20*power(1.55::numeric,v_level))::bigint;
 v_duration:=ceil(v_base*power(1.18::numeric,v_level)*10)::integer;
 SELECT * INTO v_resources FROM seasonal_resources WHERE membership_id=p_membership FOR UPDATE;
 IF v_resources.food<v_food OR v_resources.wood<v_wood OR v_resources.stone<v_stone OR v_resources.iron<v_iron THEN
   RAISE EXCEPTION 'insufficient_resources';
 END IF;
 UPDATE seasonal_resources SET food=food-v_food,wood=wood-v_wood,stone=stone-v_stone,iron=iron-v_iron,updated_at=now()
 WHERE membership_id=p_membership;
 INSERT INTO seasonal_queues(membership_id,queue_type,payload,starts_at,completes_at,status,idempotency_key)
 VALUES(p_membership,'building',jsonb_build_object('buildingId',p_building_id,'buildingCode',v_code,'targetLevel',v_level+1),
 v_now,v_now+make_interval(secs=>v_duration),'running',p_idempotency_key)
 RETURNING id,seasonal_queues.completes_at INTO queue_id,completes_at;
 target_level:=v_level+1;RETURN NEXT;
END $$;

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
   INSERT INTO map_occupancy(world_id,season_id,x,y,membership_id)
   VALUES(NEW.world_id,NEW.season_id,v_x,v_y,NEW.id) ON CONFLICT DO NOTHING;
   GET DIAGNOSTICS v_inserted=ROW_COUNT;
   IF v_inserted=1 THEN
     INSERT INTO castles(membership_id,world_id,season_id,x,y)
     VALUES(NEW.id,NEW.world_id,NEW.season_id,v_x,v_y)
     ON CONFLICT(membership_id) DO NOTHING;
     RETURN NEW;
   END IF;
 END LOOP;
 RAISE EXCEPTION 'map_position_allocation_failed';
END $$;

CREATE OR REPLACE FUNCTION settle_due_queues(p_limit integer DEFAULT 100)
RETURNS integer LANGUAGE plpgsql AS $$
DECLARE q seasonal_queues%ROWTYPE;v_done integer:=0;v_code text;v_level integer;v_quantity bigint;v_building uuid;
BEGIN
 FOR q IN SELECT * FROM seasonal_queues WHERE status='running' AND completes_at<=now()
 ORDER BY completes_at,id LIMIT LEAST(GREATEST(p_limit,1),500) FOR UPDATE SKIP LOCKED
 LOOP
  BEGIN
   IF q.queue_type='building' THEN
     v_building:=(q.payload->>'buildingId')::uuid;v_level:=(q.payload->>'targetLevel')::integer;
     UPDATE seasonal_buildings SET level=v_level,updated_at=now()
      WHERE membership_id=q.membership_id AND id=v_building;
     IF NOT FOUND THEN RAISE EXCEPTION 'building_missing_at_settlement'; END IF;
     IF (SELECT building_code FROM seasonal_buildings WHERE id=v_building)='keep' AND v_level IN(10,20,30) THEN
       PERFORM grant_commander_token_for_keep_level(q.membership_id,v_level);
     END IF;
   ELSIF q.queue_type='training' THEN
     v_code:=q.payload->>'troopCode';v_quantity:=(q.payload->>'quantity')::bigint;
     INSERT INTO seasonal_troops(membership_id,troop_code,quantity)
      VALUES(q.membership_id,v_code,v_quantity)
      ON CONFLICT(membership_id,troop_code) DO UPDATE SET quantity=seasonal_troops.quantity+EXCLUDED.quantity,updated_at=now();
   END IF;
   UPDATE seasonal_queues SET status='completed' WHERE id=q.id;
   v_done:=v_done+1;
  EXCEPTION WHEN OTHERS THEN
   UPDATE seasonal_queues SET status='failed',failure_code=SQLSTATE WHERE id=q.id;
  END;
 END LOOP;
 RETURN v_done;
END $$;

-- Backfill the full multi-instance castle layout for memberships created before this migration.
INSERT INTO seasonal_buildings(membership_id,building_code,level,slot_key,position_x,position_y)
SELECT sm.id,v.code,1,v.slot,v.x,v.y
FROM season_memberships sm CROSS JOIN (VALUES
 ('keep','keep-1',13,8),('farm','farm-1',8,6),('farm','farm-2',18,6),
 ('lumber','lumber-1',6,10),('lumber','lumber-2',20,10),('quarry','quarry-1',9,13),
 ('ironmine','ironmine-1',17,13),('barracks','barracks-1',5,6),('barracks','barracks-2',21,6),
 ('barracks','barracks-3',13,12),('muster','muster-1',13,15),('wall','wall-1',12,7),
 ('hospital','hospital-1',22,13),('hideout','hideout-1',22,15)
) AS v(code,slot,x,y)
ON CONFLICT(membership_id,slot_key) DO NOTHING;
DROP FUNCTION start_building_upgrade(uuid,text,text);
