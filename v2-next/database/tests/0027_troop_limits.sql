-- Verify the intended authoritative training and expedition limits.
DO $$
DECLARE
  v_training text;
  v_pirate text;
  v_site text;
BEGIN
  v_training := pg_get_functiondef(
    'queue_troop_training(uuid,text,integer,text,text)'::regprocedure
  );
  IF v_training !~ 'p_quantity\\s*>\\s*100000' OR v_training ~ 'p_quantity\\s*>\\s*5000' THEN
    RAISE EXCEPTION 'training_batch_limit_is_not_100k';
  END IF;

  v_pirate := pg_get_functiondef(
    'dispatch_pirate_attack(uuid,jsonb,text)'::regprocedure
  );
  IF v_pirate !~ 'v_count\\s*>\\s*1000000' OR v_pirate !~ 'v_total\\s*>\\s*70000' THEN
    RAISE EXCEPTION 'pirate_expedition_limits_not_updated';
  END IF;
  v_site := pg_get_functiondef(
    'loot_seasonal_map_site(uuid,uuid,jsonb,text)'::regprocedure
  );
  IF v_site !~ 'v_count\\s*>\\s*70000' OR v_site ~ 'v_count\\s*>\\s*50000' THEN
    RAISE EXCEPTION 'map_site_raid_limit_is_not_70k';
  END IF;
END $$;
