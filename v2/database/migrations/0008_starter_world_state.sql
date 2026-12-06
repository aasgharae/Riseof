ALTER TABLE castles ADD COLUMN world_id uuid;
ALTER TABLE castles ADD COLUMN season_id uuid;
UPDATE castles c SET world_id=sm.world_id,season_id=sm.season_id FROM season_memberships sm WHERE sm.id=c.membership_id;
ALTER TABLE castles ALTER COLUMN world_id SET NOT NULL;
ALTER TABLE castles ALTER COLUMN season_id SET NOT NULL;
ALTER TABLE castles ADD CONSTRAINT castles_map_occupancy_fk
 FOREIGN KEY(world_id,season_id,x,y) REFERENCES map_occupancy(world_id,season_id,x,y) ON DELETE CASCADE;
ALTER TABLE castles ADD CONSTRAINT castles_membership_scope_fk
 FOREIGN KEY(membership_id,world_id,season_id) REFERENCES season_memberships(id,world_id,season_id) ON DELETE CASCADE;

CREATE FUNCTION initialize_season_buildings_and_castle() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE v_x integer; v_y integer; v_inserted integer; i integer;
BEGIN
 INSERT INTO seasonal_buildings(membership_id,building_code,level) VALUES
 (NEW.id,'keep',1),(NEW.id,'farm',1),(NEW.id,'lumber',1),(NEW.id,'quarry',1),
 (NEW.id,'ironmine',1),(NEW.id,'barracks',1),(NEW.id,'muster',1),(NEW.id,'wall',1),
 (NEW.id,'hospital',1),(NEW.id,'hideout',1)
 ON CONFLICT(membership_id,building_code) DO NOTHING;

 -- Allocate an unoccupied tile with bounded retries; the unique map key is the final arbiter.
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
CREATE TRIGGER season_membership_world_state_after_insert
 AFTER INSERT ON season_memberships FOR EACH ROW
 EXECUTE FUNCTION initialize_season_buildings_and_castle();
