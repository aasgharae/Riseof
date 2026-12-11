#!/usr/bin/env bash
set -euo pipefail

: "${DATABASE_URL:?DATABASE_URL is required}"
MIGRATIONS_DIR="v2-next/database/migrations"
psql_cmd=(psql "$DATABASE_URL" -X -v ON_ERROR_STOP=1)

tracking_exists="$("${psql_cmd[@]}" -A -t -c "SELECT to_regclass('public.schema_migrations') IS NOT NULL")"
public_objects="$("${psql_cmd[@]}" -A -t -c "SELECT count(*) FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace WHERE n.nspname='public' AND c.relkind IN ('r','p','v','m','S','f')")"

if [ "$tracking_exists" != "t" ]; then
  if [ "$public_objects" != "0" ]; then
    echo "Existing schema without migration history: validating known V2 baseline before adopting it."
    "${psql_cmd[@]}" <<'SQL'
DO $baseline$
BEGIN
  IF to_regclass('public.accounts') IS NULL
    OR to_regclass('public.seasons') IS NULL
    OR to_regclass('public.season_memberships') IS NULL
    OR to_regclass('public.seasonal_resources') IS NULL
    OR to_regclass('public.npc_settlements') IS NULL
    OR to_regclass('public.marches') IS NULL
    OR to_regclass('public.season_map_occupancy') IS NULL
    OR to_regclass('public.map_spawn_cells') IS NULL
    OR to_regclass('public.pirate_invasions') IS NULL
    OR to_regclass('public.pirate_attack_marches') IS NULL
    OR to_regclass('public.pirate_clan_scores') IS NULL
    OR to_regprocedure('public.join_active_season(uuid,text)') IS NULL
    OR to_regprocedure('public.dispatch_march(uuid,uuid,uuid,jsonb,text,text)') IS NULL
    OR to_regprocedure('public.ensure_pirate_invasion(uuid)') IS NULL
    OR to_regprocedure('public.finalize_due_pirate_invasions(integer)') IS NULL
    OR (SELECT count(*) FROM public.map_spawn_cells) < 1100
    OR EXISTS (
      SELECT 1 FROM public.season_memberships sm
      LEFT JOIN public.season_map_occupancy o
        ON o.season_id=sm.season_id AND o.entity_kind='player' AND o.entity_id=sm.id
      WHERE sm.is_npc=false AND o.entity_id IS NULL
    )
  THEN
    RAISE EXCEPTION 'untracked_database_is_not_a_complete_v2_baseline; refusing to guess migration history';
  END IF;
END
$baseline$;
SQL
  fi

  "${psql_cmd[@]}" -c "CREATE TABLE public.schema_migrations(version text PRIMARY KEY, checksum text NOT NULL, applied_at timestamptz NOT NULL DEFAULT now())"

  if [ "$public_objects" != "0" ]; then
    echo "Adopting verified pre-tracking V2 database through migration 0025; no historical SQL will be replayed."
    for migration in "$MIGRATIONS_DIR"/0*.sql; do
      version="$(basename "$migration" .sql)"
      [[ "$version" > "0025" ]] && continue
      checksum="$(sha256sum "$migration" | awk '{print $1}')"
      "${psql_cmd[@]}" -c "INSERT INTO public.schema_migrations(version,checksum) VALUES ('$version','$checksum') ON CONFLICT(version) DO NOTHING"
    done
  fi
fi

# Recover safely if the process created the history table but stopped before
# recording the already-existing V2 baseline.
tracking_rows="$("${psql_cmd[@]}" -A -t -c "SELECT count(*) FROM public.schema_migrations")"
accounts_exists="$("${psql_cmd[@]}" -A -t -c "SELECT to_regclass('public.accounts') IS NOT NULL")"
if [ "$tracking_rows" = "0" ] && [ "$accounts_exists" = "t" ]; then
  echo "Empty migration ledger with existing accounts: validating and adopting known V2 baseline."
  "${psql_cmd[@]}" <<'SQL'
DO $baseline$
BEGIN
  IF to_regclass('public.seasons') IS NULL
    OR to_regclass('public.season_memberships') IS NULL
    OR to_regclass('public.seasonal_resources') IS NULL
    OR to_regclass('public.npc_settlements') IS NULL
    OR to_regclass('public.marches') IS NULL
    OR to_regclass('public.season_map_occupancy') IS NULL
    OR to_regclass('public.map_spawn_cells') IS NULL
    OR to_regclass('public.pirate_invasions') IS NULL
    OR to_regclass('public.pirate_attack_marches') IS NULL
    OR to_regclass('public.pirate_clan_scores') IS NULL
    OR to_regprocedure('public.join_active_season(uuid,text)') IS NULL
    OR to_regprocedure('public.dispatch_march(uuid,uuid,uuid,jsonb,text,text)') IS NULL
    OR to_regprocedure('public.ensure_pirate_invasion(uuid)') IS NULL
    OR to_regprocedure('public.finalize_due_pirate_invasions(integer)') IS NULL
    OR (SELECT count(*) FROM public.map_spawn_cells) < 1100
  THEN
    RAISE EXCEPTION 'empty_migration_ledger_but_schema_is_not_complete_v2_baseline';
  END IF;
END
$baseline$;
SQL
  for migration in "$MIGRATIONS_DIR"/0*.sql; do
    version="$(basename "$migration" .sql)"
    [[ "$version" > "0025" ]] && continue
    checksum="$(sha256sum "$migration" | awk '{print $1}')"
    "${psql_cmd[@]}" -c "INSERT INTO public.schema_migrations(version,checksum) VALUES ('$version','$checksum') ON CONFLICT(version) DO NOTHING"
  done
fi

for migration in "$MIGRATIONS_DIR"/*.sql; do
  version="$(basename "$migration" .sql)"
  checksum="$(sha256sum "$migration" | awk '{print $1}')"
  recorded="$("${psql_cmd[@]}" -A -t -c "SELECT checksum FROM public.schema_migrations WHERE version='$version'")"

  if [ -n "$recorded" ]; then
    if [ "$recorded" != "$checksum" ]; then
      echo "Migration checksum changed for $version; historical migrations are immutable."
      exit 1
    fi
    echo "Already applied: $version"
    continue
  fi

  echo "Applying pending migration: $version"
  "${psql_cmd[@]}" -f "$migration"
  "${psql_cmd[@]}" -c "INSERT INTO public.schema_migrations(version,checksum) VALUES ('$version','$checksum')"
done

"${psql_cmd[@]}" <<'SQL'
DO $contract$
BEGIN
  IF to_regprocedure('public.snapshot_pirate_clan_roster(uuid)') IS NULL
    OR to_regprocedure('public.rollover_due_seasons(integer)') IS NULL
    OR to_regclass('public.pirate_clan_roster') IS NULL
    OR to_regclass('public.pirate_clan_roster_snapshots') IS NULL
    OR to_regclass('public.schema_migrations') IS NULL
  THEN
    RAISE EXCEPTION 'v2_migration_contract_failed';
  END IF;
END
$contract$;
SQL

echo "V2 migration history and schema contract verified."
