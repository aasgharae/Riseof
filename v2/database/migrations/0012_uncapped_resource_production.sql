ALTER TABLE seasonal_resources ADD COLUMN production_cursor_at timestamptz NOT NULL DEFAULT now();
CREATE INDEX seasonal_resources_production_cursor ON seasonal_resources(production_cursor_at);

CREATE OR REPLACE FUNCTION produce_season_resources(p_limit integer DEFAULT 500)
RETURNS integer LANGUAGE plpgsql AS $$
DECLARE r seasonal_resources%ROWTYPE;v_elapsed numeric;v_food numeric;v_wood numeric;v_stone numeric;v_iron numeric;v_count integer:=0;
BEGIN
 FOR r IN
  SELECT sr.* FROM seasonal_resources sr
  JOIN season_memberships sm ON sm.id=sr.membership_id
  JOIN seasons s ON s.id=sm.season_id AND s.status='active'
  WHERE sr.production_cursor_at<now()
  ORDER BY sr.production_cursor_at
  LIMIT LEAST(GREATEST(p_limit,1),1000)
  FOR UPDATE OF sr SKIP LOCKED
 LOOP
  v_elapsed:=LEAST(2592000,GREATEST(0,extract(epoch FROM now()-r.production_cursor_at)));
  SELECT
   COALESCE(sum(b.level*COALESCE((d.production_per_level->>'food')::numeric,0)),0),
   COALESCE(sum(b.level*COALESCE((d.production_per_level->>'wood')::numeric,0)),0),
   COALESCE(sum(b.level*COALESCE((d.production_per_level->>'stone')::numeric,0)),0),
   COALESCE(sum(b.level*COALESCE((d.production_per_level->>'iron')::numeric,0)),0)
  INTO v_food,v_wood,v_stone,v_iron
  FROM seasonal_buildings b JOIN building_definitions d ON d.code=b.building_code
  WHERE b.membership_id=r.membership_id;
  -- Matches the v13 per-second production rate. There is deliberately no storage-cap clamp.
  UPDATE seasonal_resources SET
   food=food+floor(v_food*(20.0/60.0)*v_elapsed)::bigint,
   wood=wood+floor(v_wood*(20.0/60.0)*v_elapsed)::bigint,
   stone=stone+floor(v_stone*(20.0/60.0)*v_elapsed)::bigint,
   iron=iron+floor(v_iron*(20.0/60.0)*v_elapsed)::bigint,
   production_cursor_at=now(),updated_at=now()
  WHERE membership_id=r.membership_id;
  v_count:=v_count+1;
 END LOOP;
 RETURN v_count;
END $$;
