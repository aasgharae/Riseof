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
  IF position('p_quantity>100000' IN v_training)=0 OR position('p_quantity>5000' IN v_training)>0 THEN
    RAISE EXCEPTION 'training_batch_limit_is_not_100k';
  END IF;

  v_pirate := pg_get_functiondef(
    'dispatch_pirate_attack(uuid,jsonb,text)'::regprocedure
  );
  IF position('v_count>1000000' IN v_pirate)=0 OR position('v_total>70000' IN v_pirate)=0 THEN
    RAISE EXCEPTION 'pirate_expedition_limits_not_updated';
  END IF;
  v_site := pg_get_functiondef(
    'loot_seasonal_map_site(uuid,uuid,jsonb,text)'::regprocedure
  );
  IF position('v_count>70000' IN v_site)=0 OR position('v_count>50000' IN v_site)>0 THEN
    RAISE EXCEPTION 'map_site_raid_limit_is_not_70k';
  END IF;
END $;
