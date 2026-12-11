-- Keep map-site raids aligned with the single 70,000 troop expedition limit.
-- Migration 0041 wraps the original implementation; the army-size check lives
-- in the renamed unmetered implementation, not in the energy/idempotency wrapper.
BEGIN;

DO $$
DECLARE
  v_definition text;
BEGIN
  v_definition := pg_get_functiondef(
    'loot_seasonal_map_site_unmetered(uuid,uuid,jsonb,text)'::regprocedure
  );
  IF v_definition !~ 'v_count\s*>\s*50000' THEN
    RAISE EXCEPTION 'map_site_raid_50k_cap_pattern_not_found; refusing unsafe migration';
  END IF;
  v_definition := regexp_replace(v_definition, 'v_count\s*>\s*50000', 'v_count > 70000');
  EXECUTE v_definition;
END $$;

COMMIT;
