-- Transactional regression checks for pirate roster locking and 45-day rollover.
BEGIN;

DO $test$
DECLARE
  v_season uuid;
  v_world uuid;
  v_number integer;
  v_next uuid;
  v_npcs integer;
  v_occupancy integer;
BEGIN
  SELECT s.id,s.world_id,s.season_number
    INTO v_season,v_world,v_number
  FROM public.seasons s
  JOIN public.worlds w ON w.id=s.world_id
  WHERE s.status='active' AND w.slug='main'
  ORDER BY s.season_number DESC
  LIMIT 1
  FOR UPDATE;
  IF v_season IS NULL THEN RAISE EXCEPTION 'test_requires_active_season'; END IF;

  PERFORM public.ensure_pirate_invasion(v_season);
  UPDATE public.pirate_invasions
    SET arrives_at=clock_timestamp()-interval '1 second',
        retreats_at=clock_timestamp()+interval '1 day'
  WHERE season_id=v_season;
  PERFORM public.ensure_pirate_invasion(v_season);

  IF NOT EXISTS (
    SELECT 1 FROM public.pirate_clan_roster_snapshots WHERE season_id=v_season
  ) THEN
    RAISE EXCEPTION 'pirate_roster_snapshot_not_created';
  END IF;

  UPDATE public.seasons s
  SET ends_at=t.expired_end,
      starts_at=t.expired_end-interval '45 days'
  FROM (SELECT clock_timestamp()-interval '1 day' AS expired_end) t
  WHERE s.id=v_season;

  PERFORM public.rollover_due_seasons(1);

  SELECT id INTO v_next
  FROM public.seasons
  WHERE world_id=v_world AND season_number=v_number+1 AND status='active'
  LIMIT 1;
  IF v_next IS NULL THEN RAISE EXCEPTION 'next_season_not_created'; END IF;

  SELECT count(*)::integer INTO v_npcs
  FROM public.npc_settlements WHERE season_id=v_next;
  SELECT count(*)::integer INTO v_occupancy
  FROM public.season_map_occupancy
  WHERE season_id=v_next AND entity_kind='npc';

  IF v_npcs=0 OR v_npcs<>v_occupancy THEN
    RAISE EXCEPTION 'next_season_npc_occupancy_mismatch:%:%',v_npcs,v_occupancy;
  END IF;
  IF NOT EXISTS (
    SELECT 1 FROM public.seasons
    WHERE id=v_next AND ends_at-starts_at=interval '45 days'
  ) THEN
    RAISE EXCEPTION 'next_season_duration_invalid';
  END IF;
END
$test$;

ROLLBACK;
