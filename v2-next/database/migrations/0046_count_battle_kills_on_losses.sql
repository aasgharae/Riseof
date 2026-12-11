-- Count enemy deaths for a participant regardless of who won the battle.
-- Historical battle reports are aggregated dynamically, so this also repairs
-- previously omitted kills without inserting or mutating any battle report.
BEGIN;

DO $$
DECLARE
  v_definition text;
  v_updated text;
BEGIN
  v_definition := pg_get_functiondef(
    'public.get_seasonal_progress_base(uuid)'::regprocedure
  );

  IF v_definition !~ 'br\.attacker_membership_id\s*=\s*p_membership\s+AND br\.outcome\s*=\s*''attacker_win'''
     OR v_definition !~ 'br\.defender_membership_id\s*=\s*p_membership\s+AND br\.outcome\s*=\s*''defender_win''' THEN
    RAISE EXCEPTION 'battle_kill_progress_pattern_not_found; refusing unsafe migration';
  END IF;

  v_updated := regexp_replace(
    v_definition,
    'br\.attacker_membership_id\s*=\s*p_membership\s+AND br\.outcome\s*=\s*''attacker_win''',
    'br.attacker_membership_id=p_membership',
    'g'
  );
  v_updated := regexp_replace(
    v_updated,
    'br\.defender_membership_id\s*=\s*p_membership\s+AND br\.outcome\s*=\s*''defender_win''',
    'br.defender_membership_id=p_membership',
    'g'
  );

  IF v_updated = v_definition
     OR v_updated ~ 'br\.(attacker|defender)_membership_id\s*=\s*p_membership\s+AND br\.outcome' THEN
    RAISE EXCEPTION 'battle_kill_progress_rewrite_incomplete';
  END IF;

  EXECUTE v_updated;
END $$;

COMMIT;
