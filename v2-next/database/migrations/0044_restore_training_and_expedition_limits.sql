-- RISE V2: restore the intended 100,000-unit barracks batch size and
-- remove the per-troop-type 50,000 cap from pirate expeditions.
BEGIN;

DO $$
DECLARE
  v_definition text;
BEGIN
  v_definition := pg_get_functiondef(
    'queue_troop_training(uuid,text,integer,text,text)'::regprocedure
  );
  IF position('p_quantity>5000' IN v_definition) = 0 THEN
    RAISE EXCEPTION 'training quantity cap pattern not found; refusing unsafe migration';
  END IF;
  v_definition := replace(v_definition, 'p_quantity>5000', 'p_quantity>100000');
  EXECUTE v_definition;
END $$;

DO $$
DECLARE
  v_definition text;
BEGIN
  v_definition := pg_get_functiondef(
    'dispatch_pirate_attack(uuid,jsonb,text)'::regprocedure
  );
  IF position('v_count>50000' IN v_definition) = 0
     OR position('v_total>50000' IN v_definition) = 0 THEN
    RAISE EXCEPTION 'pirate troop cap pattern not found; refusing unsafe migration';
  END IF;
  v_definition := replace(v_definition, 'v_count>50000', 'v_count>1000000');
  v_definition := replace(v_definition, 'v_total>50000', 'v_total>70000');
  EXECUTE v_definition;
END $$;

COMMIT;
