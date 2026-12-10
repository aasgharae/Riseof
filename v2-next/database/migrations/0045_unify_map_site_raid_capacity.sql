-- Keep map-site raids aligned with the single 70,000 troop expedition limit.
BEGIN;

DO $$
DECLARE
  v_definition text;
BEGIN
  v_definition := pg_get_functiondef(
    'loot_seasonal_map_site(uuid,uuid,jsonb,text)'::regprocedure
  );
  IF position('v_count>50000' IN v_definition) = 0 THEN
    RAISE EXCEPTION 'map_site_raid_50k_cap_pattern_not_found; refusing unsafe migration';
  END IF;
  v_definition := replace(v_definition, 'v_count>50000', 'v_count>70000');
  EXECUTE v_definition;
END $$;

COMMIT;
