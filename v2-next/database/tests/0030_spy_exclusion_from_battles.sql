DO $$
DECLARE
  v_dispatch text;
  v_settle text;
  v_failed boolean:=false;
BEGIN
  v_dispatch:=pg_get_functiondef('public.dispatch_march(uuid,uuid,uuid,jsonb,text,text)'::regprocedure);
  v_settle:=pg_get_functiondef('public.settle_due_marches(integer)'::regprocedure);

  IF position('spies_must_use_scout_mission' IN v_dispatch)=0 THEN
    RAISE EXCEPTION 'normal_march_does_not_reject_spies';
  END IF;
  IF position('COALESCE(m.troop_manifest,''{}''::jsonb)-''spy''' IN v_settle)=0 THEN
    RAISE EXCEPTION 'legacy_attacker_spies_not_removed_from_combat_manifest';
  END IF;
  IF position('troop_code<>''spy''' IN v_settle)=0 THEN
    RAISE EXCEPTION 'defender_spies_not_filtered_from_garrison_and_power';
  END IF;
  IF position('v_defender_spies:=COALESCE((v_defender->>''spy'')::bigint,0)' IN v_settle)=0
     OR position('jsonb_build_object(''spy'',v_defender_spies)' IN v_settle)=0 THEN
    RAISE EXCEPTION 'npc_defender_spies_would_be_lost';
  END IF;
  IF position('attackerSpiesReturned' IN v_settle)=0 THEN
    RAISE EXCEPTION 'battle_report_does_not_separate_returned_spies';
  END IF;
  IF position('jsonb_build_object(''spy'',(m.troop_manifest->>''spy'')::bigint)' IN v_settle)=0 THEN
    RAISE EXCEPTION 'legacy_attacker_spies_will_not_return_unchanged';
  END IF;

  BEGIN
    PERFORM public.dispatch_march(
      '00000000-0000-0000-0000-000000000001'::uuid,
      '00000000-0000-0000-0000-000000000002'::uuid,
      NULL,
      '{"spy":1,"swordsman":1}'::jsonb,
      NULL,
      'spy-regression-0001'
    );
  EXCEPTION WHEN OTHERS THEN
    IF SQLERRM='spies_must_use_scout_mission' THEN
      v_failed:=true;
    ELSE
      RAISE;
    END IF;
  END;
  IF NOT v_failed THEN RAISE EXCEPTION 'spy_march_was_not_rejected'; END IF;
END $$;
