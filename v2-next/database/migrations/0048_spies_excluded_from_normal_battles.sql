-- RISE V2: spies are reconnaissance-only and never enter ordinary marches.
-- Existing legacy marches return their spies unchanged; new marches reject spy
-- manifests and require perform_seasonal_scout instead.
BEGIN;
DO $$
DECLARE
  v_def text;
  v_new text;
BEGIN
  v_def:=pg_get_functiondef('public.dispatch_march(uuid,uuid,uuid,jsonb,text,text)'::regprocedure);
  v_new:=replace(v_def,
    $old$IF jsonb_typeof(p_manifest)<>'object' OR p_manifest='{}'::jsonb THEN RAISE EXCEPTION 'invalid_troop_manifest'; END IF;$old$,
    $new$IF jsonb_typeof(p_manifest)<>'object' OR p_manifest='{}'::jsonb THEN RAISE EXCEPTION 'invalid_troop_manifest'; END IF; IF COALESCE((p_manifest->>'spy')::bigint,0)>0 THEN RAISE EXCEPTION 'spies_must_use_scout_mission'; END IF;$new$
  );
  IF v_new=v_def THEN RAISE EXCEPTION 'dispatch_march_spy_guard_pattern_not_found'; END IF;
  EXECUTE v_new;

  v_def:=pg_get_functiondef('public.settle_due_marches(integer)'::regprocedure);
  v_new:=replace(v_def,
    $old$v_manifest:=m.troop_manifest;$old$,
    $new$v_manifest:=COALESCE(m.troop_manifest,'{}'::jsonb)-'spy';$new$
  );
  IF v_new=v_def THEN RAISE EXCEPTION 'settle_attacker_manifest_filter_pattern_not_found'; END IF;
  v_def:=v_new;

  v_new:=replace(v_def,
    $old$FILTER(WHERE quantity>wounded),'{}'::jsonb)$old$,
    $new$FILTER(WHERE quantity>wounded AND troop_code<>'spy'),'{}'::jsonb)$new$
  );
  v_new:=replace(v_new,
    $old$WHERE t.membership_id=v_target_membership AND t.quantity>t.wounded;$old$,
    $new$WHERE t.membership_id=v_target_membership AND t.quantity>t.wounded AND t.troop_code<>'spy';$new$
  );
  v_new:=replace(v_new,
    $old$IF v_defender IS NULL THEN v_defender:='{}'::jsonb; END IF;$old$,
    $new$IF v_defender IS NULL THEN v_defender:='{}'::jsonb; END IF; v_defender:=v_defender-'spy';$new$
  );
  v_new:=replace(v_new,
    $old$'attackerSent',v_manifest,'attackerLosses',v_attacker_losses,$old$,
    $new$'attackerSent',v_manifest,'attackerSpiesReturned',COALESCE((m.troop_manifest->>'spy')::bigint,0),'attackerLosses',v_attacker_losses,$new$
  );

  IF position('attackerSpiesReturned' IN v_new)=0
     OR position('troop_code<>''spy''' IN v_new)=0
     OR position('v_defender:=v_defender-''spy''' IN v_new)=0 THEN
    RAISE EXCEPTION 'settle_spy_exclusion_rewrite_incomplete';
  END IF;
  EXECUTE v_new;
END $$;
COMMIT;
