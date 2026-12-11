-- Automatically close expired 45-day seasons and create the next season.
-- Player accounts are preserved; seasonal castles/resources restart on first login.
BEGIN;

CREATE OR REPLACE FUNCTION public.rollover_due_seasons(p_limit integer DEFAULT 10)
RETURNS integer LANGUAGE plpgsql AS $$
DECLARE
  v_old record;
  v_new_season uuid;
  v_npc_count integer;
  v_done integer:=0;
BEGIN
  FOR v_old IN
    SELECT s.id,s.world_id,s.season_number,s.ends_at
    FROM public.seasons s
    WHERE s.status='active' AND s.ends_at<=now()
    ORDER BY s.ends_at,s.world_id
    LIMIT LEAST(GREATEST(p_limit,1),50)
    FOR UPDATE SKIP LOCKED
  LOOP
    -- Archive first so the one-active-season-per-world constraint remains valid.
    UPDATE public.seasons SET status='archived' WHERE id=v_old.id AND status='active';

    INSERT INTO public.seasons(world_id,season_number,status,starts_at,ends_at)
    VALUES(v_old.world_id,v_old.season_number+1,'active',v_old.ends_at,v_old.ends_at+interval '45 days')
    ON CONFLICT(world_id,season_number) DO UPDATE
      SET status='active'
      WHERE public.seasons.status='scheduled'
    RETURNING id INTO v_new_season;

    IF v_new_season IS NULL THEN
      SELECT id INTO v_new_season FROM public.seasons
      WHERE world_id=v_old.world_id AND season_number=v_old.season_number+1 AND status='active'
      LIMIT 1;
    END IF;
    IF v_new_season IS NULL THEN
      RAISE EXCEPTION 'next_season_creation_failed:%',v_old.world_id;
    END IF;

    SELECT count(*)::integer INTO v_npc_count
    FROM public.npc_settlements WHERE season_id=v_new_season;
    IF v_npc_count=0 THEN
      INSERT INTO public.npc_settlements(
        season_id,faction_code,name,x,y,level,garrison,loot
      )
      SELECT v_new_season,n.faction_code,n.name,n.x,n.y,n.level,n.garrison,n.loot
      FROM public.npc_settlements n
      WHERE n.season_id=v_old.id
      ORDER BY n.id;
      GET DIAGNOSTICS v_npc_count=ROW_COUNT;
    END IF;

    IF v_npc_count=0 THEN
      RAISE EXCEPTION 'season_rollover_missing_npc_seed:%',v_old.id;
    END IF;
    v_done:=v_done+1;
  END LOOP;
  RETURN v_done;
END $$;

COMMIT;
