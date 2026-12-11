DO $$
DECLARE
  v_scout text;
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM troop_catalog WHERE code='spy' AND attack=55 AND defense=40
  ) THEN
    RAISE EXCEPTION 'spy_combat_stats_must_be_55_40';
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM information_schema.columns
    WHERE table_schema='public' AND table_name='scout_reports'
      AND column_name='enemy_spies_lost'
  ) THEN
    RAISE EXCEPTION 'scout_report_missing_enemy_spy_casualties';
  END IF;

  v_scout:=pg_get_functiondef(
    'public.perform_seasonal_scout(uuid,uuid,uuid,integer,text)'::regprocedure
  );
  IF position('v_mine:=v_mine*55' IN v_scout)=0
     OR position('v_theirs:=COALESCE(v_enemy_spies,0)*40' IN v_scout)=0 THEN
    RAISE EXCEPTION 'scout_combat_does_not_use_spy_attack_and_defense_stats';
  END IF;
  IF position('v_enemy_spies_lost' IN v_scout)=0
     OR position('enemy_spies_lost' IN v_scout)=0 THEN
    RAISE EXCEPTION 'enemy_spy_losses_not_persisted';
  END IF;
  IF position('UPDATE seasonal_troops SET quantity=GREATEST(wounded,quantity-v_enemy_spies_lost)' IN v_scout)=0 THEN
    RAISE EXCEPTION 'player_defender_spies_not_killed';
  END IF;
  IF position('enemySpiesLost' IN v_scout)=0
     OR position('enemySpiesRemaining' IN v_scout)=0 THEN
    RAISE EXCEPTION 'scout_response_missing_enemy_spy_loss_report';
  END IF;
END $$;
