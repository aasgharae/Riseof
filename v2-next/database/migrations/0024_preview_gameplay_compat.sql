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

-- Some preview databases were bootstrapped without the original catalog seed.
-- Recreate the canonical catalog idempotently before seeding player buildings.
CREATE TABLE IF NOT EXISTS public.building_catalog (
  code text PRIMARY KEY,
  name text NOT NULL,
  max_level integer NOT NULL CHECK (max_level BETWEEN 1 AND 100),
  base_seconds integer NOT NULL CHECK (base_seconds > 0),
  cost_curve jsonb NOT NULL DEFAULT '{}'::jsonb,
  enabled boolean NOT NULL DEFAULT true
);

INSERT INTO public.building_catalog(code,name,max_level,base_seconds,cost_curve) VALUES
 ('keep','دژ فرمانروا',30,120,'{"food":120,"wood":100,"stone":140,"iron":40}'::jsonb),
 ('farm','مزرعه',30,60,'{"food":50,"wood":80,"stone":30,"iron":10}'::jsonb),
 ('lumber','کارگاه چوب',30,60,'{"food":40,"wood":50,"stone":30,"iron":10}'::jsonb),
 ('quarry','معدن سنگ',30,75,'{"food":40,"wood":70,"stone":50,"iron":15}'::jsonb),
 ('ironmine','معدن آهن',30,90,'{"food":60,"wood":80,"stone":60,"iron":20}'::jsonb),
 ('barracks','سربازخانه',30,100,'{"food":100,"wood":120,"stone":80,"iron":30}'::jsonb),
 ('muster','میدان مشق',30,90,'{"food":80,"wood":100,"stone":70,"iron":25}'::jsonb),
 ('wall','دیوار دژ',30,120,'{"food":60,"wood":100,"stone":160,"iron":30}'::jsonb),
 ('hospital','درمانگاه',30,100,'{"food":100,"wood":90,"stone":90,"iron":35}'::jsonb),
 ('hideout','مخفیگاه',30,80,'{"food":70,"wood":100,"stone":50,"iron":20}'::jsonb)
ON CONFLICT(code) DO NOTHING;

-- Older memberships were created before the building seed was added to the
-- active-season join function. Fill only missing rows; never overwrite levels.
INSERT INTO public.seasonal_buildings(membership_id,building_code,level)
SELECT sm.id,bc.code,
  CASE WHEN bc.code IN ('keep','farm','lumber','quarry','ironmine','barracks','hideout','wall','muster','hospital')
       THEN 1 ELSE 0 END
FROM public.season_memberships sm
CROSS JOIN public.building_catalog bc
WHERE sm.is_npc=false AND bc.enabled=true
  AND NOT EXISTS (
    SELECT 1
    FROM public.seasonal_buildings existing
    WHERE existing.membership_id=sm.id
      AND existing.building_code=bc.code
  );

COMMIT;
