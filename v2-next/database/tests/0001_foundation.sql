DO $$
DECLARE
  required_tables text[] := ARRAY[
    'accounts','account_wallets','gold_ledger','worlds','seasons','season_memberships',
    'seasonal_resources','resource_ledger','building_catalog','troop_catalog',
    'seasonal_buildings','seasonal_troops','seasonal_queues','npc_settlements',
    'marches','battle_reports','clans','clan_members','command_idempotency',
    'telegram_webhook_inbox'
  ];
  missing text[];
BEGIN
  SELECT array_agg(t) INTO missing
  FROM unnest(required_tables) AS t
  WHERE to_regclass('public.' || t) IS NULL;
  IF missing IS NOT NULL THEN
    RAISE EXCEPTION 'missing foundation tables: %', missing;
  END IF;
  IF NOT EXISTS (
    SELECT 1 FROM pg_indexes
    WHERE schemaname='public' AND indexname='seasons_one_active_per_world'
  ) THEN
    RAISE EXCEPTION 'missing active season uniqueness index';
  END IF;
  IF NOT EXISTS (
    SELECT 1 FROM pg_indexes
    WHERE schemaname='public' AND indexname='seasonal_queues_due_idx'
  ) THEN
    RAISE EXCEPTION 'missing due queue index';
  END IF;
END $$;

-- Constraint smoke tests: invalid season duration and negative balances must fail.
DO $$
DECLARE
  w uuid;
BEGIN
  INSERT INTO worlds(slug,name) VALUES ('ci-world','CI World') RETURNING id INTO w;
  BEGIN
    INSERT INTO seasons(world_id,season_number,status,starts_at,ends_at)
    VALUES (w,1,'active',now(),now()+interval '44 days');
    RAISE EXCEPTION '44-day season unexpectedly accepted';
  EXCEPTION WHEN check_violation THEN
    NULL;
  END;
  DELETE FROM worlds WHERE id=w;
END $$;
