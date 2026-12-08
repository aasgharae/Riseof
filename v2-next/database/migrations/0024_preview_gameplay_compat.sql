-- Repair preview compatibility for battle reports and existing memberships.
-- Additive and idempotent: preserve all existing player, army and economy data.
BEGIN;

ALTER TABLE public.battle_reports
  ADD COLUMN IF NOT EXISTS attacker_membership_id uuid,
  ADD COLUMN IF NOT EXISTS defender_membership_id uuid,
  ADD COLUMN IF NOT EXISTS npc_settlement_id uuid,
  ADD COLUMN IF NOT EXISTS report jsonb NOT NULL DEFAULT '{}'::jsonb;

-- Preserve old report payloads and map legacy identifiers when those columns exist.
DO $repair_reports$
BEGIN
  IF EXISTS (
    SELECT 1 FROM information_schema.columns
    WHERE table_schema='public' AND table_name='battle_reports' AND column_name='details'
  ) THEN
    EXECUTE 'UPDATE public.battle_reports SET report=details WHERE report=''{}''::jsonb AND details IS NOT NULL';
  END IF;

  IF EXISTS (
    SELECT 1 FROM information_schema.columns
    WHERE table_schema='public' AND table_name='battle_reports' AND column_name='attacker_player_id'
  ) THEN
    EXECUTE 'UPDATE public.battle_reports br SET attacker_membership_id=sm.id
      FROM public.season_memberships sm
      WHERE br.attacker_membership_id IS NULL
        AND br.attacker_player_id::text=sm.id::text';
  END IF;

  IF EXISTS (
    SELECT 1 FROM information_schema.columns
    WHERE table_schema='public' AND table_name='battle_reports' AND column_name='defender_player_id'
  ) THEN
    EXECUTE 'UPDATE public.battle_reports br SET defender_membership_id=sm.id
      FROM public.season_memberships sm
      WHERE br.defender_membership_id IS NULL
        AND br.defender_player_id::text=sm.id::text';
  END IF;

  IF EXISTS (
    SELECT 1 FROM information_schema.columns
    WHERE table_schema='public' AND table_name='battle_reports' AND column_name='target_npc_id'
  ) THEN
    EXECUTE 'UPDATE public.battle_reports br SET npc_settlement_id=ns.id
      FROM public.npc_settlements ns
      WHERE br.npc_settlement_id IS NULL
        AND br.target_npc_id::text=ns.id::text';
  END IF;

  -- Legacy NOT NULL columns must not block inserts using the V2 membership schema.
  IF EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema='public' AND table_name='battle_reports' AND column_name='attacker_player_id' AND is_nullable='NO') THEN
    ALTER TABLE public.battle_reports ALTER COLUMN attacker_player_id DROP NOT NULL;
  END IF;
  IF EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema='public' AND table_name='battle_reports' AND column_name='defender_player_id' AND is_nullable='NO') THEN
    ALTER TABLE public.battle_reports ALTER COLUMN defender_player_id DROP NOT NULL;
  END IF;
  IF EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema='public' AND table_name='battle_reports' AND column_name='target_npc_id' AND is_nullable='NO') THEN
    ALTER TABLE public.battle_reports ALTER COLUMN target_npc_id DROP NOT NULL;
  END IF;
END
$repair_reports$;

-- Older memberships were created before the building seed was added to the
-- active-season join function. Fill only missing rows; never overwrite levels.
INSERT INTO public.seasonal_buildings(membership_id,building_code,level)
SELECT sm.id,bc.code,
  CASE WHEN bc.code IN ('keep','farm','lumber','quarry','ironmine','barracks','hideout','wall','muster','hospital')
       THEN 1 ELSE 0 END
FROM public.season_memberships sm
CROSS JOIN public.building_catalog bc
WHERE sm.is_npc=false AND bc.enabled=true
ON CONFLICT (membership_id,building_code) DO NOTHING;

COMMIT;
