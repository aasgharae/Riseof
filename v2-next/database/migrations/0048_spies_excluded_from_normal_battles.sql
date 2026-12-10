-- RISE V2: spies are reconnaissance-only and never enter ordinary marches.
-- Existing marches containing spies return those spies unchanged; new marches
-- reject spy manifests and require perform_seasonal_scout instead.
BEGIN;
DO $$
DECLARE
  v_def text;
  v_new text;
  v_replacements integer;
BEGIN
  v_def:=pg_get_functiondef('public.dispatch_march(uuid,uuid,uuid,jsonb,text,text)'::regprocedure);
  v_new:=replace(v_def,
    "IF jsonb_typeof(p_manifest)<>'object' OR p_manifest='{}'::jsonb THEN RAISE EXCEPTION 'invalid_troop_manifest'; END IF;",
    "IF jsonb_typeof(p_manifest)<>'object' OR p_manifest='{}'::jsonb THEN RAISE EXCEPTION 'invalid_troop_manifest'; END IF; IF COALESCE((p_manifest->>'spy')::bigint,0)>0 THEN RAISE EXCEPTION 'spies_must_use_scout_mission'; END IF;"
  );
  IF v_new=v_def THEN RAISE EXCEPTION 'dispatch_march_spy_guard_pattern_not_found'; END IF;
  EXECUTE v_new;

  v_def:=pg_get_functiondef('public.settle_due_marches(integer)'::regprocedure);
  v_new:=v_def;

  v_new:=replace(v_new,
    '    v_manifest:=m.troop_manifest;',
    '    v_manifest:=COALESCE(m.troop_manifest,''{}''::jsonb)-''spy'';'
  );
  IF v_new=v_def THEN RAISE EXCEPTION 'settle_attacker_manifest_filter_pattern_not_found'; END IF;
  v_def:=v_new;

  v_new:=replace(v_def,
    'WHERE membership_id=v_target_membership;',
    'WHERE membership_id=v_target_membership;'
  );
  -- Filter spies out of player garrison snapshot and combat power.
  v_new:=replace(v_new,
    'FILTER(WHERE quantity>wounded),''{}''::jsonb)',
    'FILTER(WHERE quantity>wounded AND troop_code<>''spy''),''{}''::jsonb)'
  );
  v_new:=replace(v_new,
    'WHERE t.membership_id=v_target_membership AND t.quantity>t.wounded;',
    'WHERE t.membership_id=v_target_membership AND t.quantity>t.wounded AND t.troop_code<>''spy'';'
  );
  -- A legacy NPC garrison may contain spies too; remove them before power,
  -- counter, loss and report calculations.
  v_new:=replace(v_new,
    '      IF v_defender IS NULL THEN v_defender:=''{}''::jsonb; END IF;',
    '      IF v_defender IS NULL THEN v_defender:=''{}''::jsonb; END IF; v_defender:=v_defender-''spy'';'
  );
  -- Report explicitly records the attacker's returned spies, outside battle stats.
  v_new:=replace(v_new,
    '''attackerSent'',v_manifest,''attackerLosses'',v_attacker_losses,',
    '''attackerSent'',v_manifest,''attackerSpiesReturned'',COALESCE((m.troop_manifest->>''spy'')::bigint,0),''attackerLosses'',v_attacker_losses,'
  );
  IF position('attackerSpiesReturned' IN v_new)=0 THEN
    RAISE EXCEPTION 'settle_spy_report_pattern_not_found';
  END IF;
  IF position('troop_code<>''spy''' IN v_new)=0 THEN
    RAISE EXCEPTION 'settle_defender_spy_filter_pattern_not_found';
  END IF;
  EXECUTE v_new;
END $$;
COMMIT;
