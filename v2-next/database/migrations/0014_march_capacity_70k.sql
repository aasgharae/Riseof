-- Raise the authoritative PvP/PvE march ceiling from 50,000 to 70,000.
-- Preserve the existing function body and all validation/settlement logic.
DO $$
DECLARE
  v_definition text;
BEGIN
  v_definition := pg_get_functiondef(
    'dispatch_march(uuid,uuid,uuid,jsonb,text,text)'::regprocedure
  );
  IF position('v_total>50000' IN v_definition) = 0 THEN
    RAISE EXCEPTION 'dispatch_march troop cap pattern not found; refusing unsafe migration';
  END IF;
  v_definition := replace(v_definition, 'v_total>50000', 'v_total>70000');
  EXECUTE v_definition;
END $$;
