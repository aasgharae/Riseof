BEGIN;

DO $$
DECLARE
  v_account uuid;
  v_join record;
  v_season uuid;
  v_x integer;
  v_y integer;
BEGIN
  IF (SELECT count(*) FROM public.map_spawn_cells) <> 1500 THEN
    RAISE EXCEPTION 'expected 1500 deterministic land spawn cells';
  END IF;

  IF EXISTS (
    SELECT 1 FROM public.season_memberships sm
    LEFT JOIN public.map_spawn_cells c ON c.x=sm.x AND c.y=sm.y
    WHERE sm.is_npc=false
      AND sm.season_id=(SELECT s.id FROM public.seasons s JOIN public.worlds w ON w.id=s.world_id
        WHERE w.slug='main' AND s.status='active')
      AND c.slot IS NULL
  ) THEN
    RAISE EXCEPTION 'an existing player castle is not on a seeded land cell';
  END IF;

  IF EXISTS (
    SELECT 1 FROM public.npc_settlements ns
    LEFT JOIN public.map_spawn_cells c ON c.x=ns.x AND c.y=ns.y
    WHERE ns.season_id=(SELECT s.id FROM public.seasons s JOIN public.worlds w ON w.id=s.world_id
      WHERE w.slug='main' AND s.status='active')
      AND c.slot IS NULL
  ) THEN
    RAISE EXCEPTION 'an existing NPC settlement is not on a seeded land cell';
  END IF;

  SELECT s.id INTO v_season
  FROM public.seasons s JOIN public.worlds w ON w.id=s.world_id
  WHERE w.slug='main' AND s.status='active';
  IF v_season IS NULL THEN RAISE EXCEPTION 'main active season missing'; END IF;

  INSERT INTO public.accounts(telegram_id,first_name)
  VALUES('991500001','Land Spawn CI')
  RETURNING id INTO v_account;

  SELECT * INTO v_join FROM public.join_active_season(v_account,'main');
  SELECT sm.x,sm.y INTO v_x,v_y
  FROM public.season_memberships sm WHERE sm.id=v_join.membership_id;

  IF NOT EXISTS (
    SELECT 1 FROM public.map_spawn_cells c WHERE c.x=v_x AND c.y=v_y
  ) THEN
    RAISE EXCEPTION 'new player castle did not spawn on a seeded land cell';
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM public.season_map_occupancy o
    WHERE o.season_id=v_season AND o.entity_kind='player'
      AND o.entity_id=v_join.membership_id AND o.x=v_x AND o.y=v_y
  ) THEN
    RAISE EXCEPTION 'new player land spawn is missing map occupancy';
  END IF;

  IF (SELECT count(*) FROM public.seasonal_buildings sb
      WHERE sb.membership_id=v_join.membership_id AND sb.level>0) < 7 THEN
    RAISE EXCEPTION 'new player starter buildings were not initialized';
  END IF;
END $$;

ROLLBACK;
