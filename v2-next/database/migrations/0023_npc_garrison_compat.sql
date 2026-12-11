-- Restore NPC garrison data on legacy preview databases.
-- Fresh V2 databases define this in 0001_foundation.sql; legacy preview
-- databases skip that foundation migration and need an additive compatibility fix.
BEGIN;

ALTER TABLE public.npc_settlements
  ADD COLUMN IF NOT EXISTS garrison jsonb NOT NULL DEFAULT '{}'::jsonb;

UPDATE public.npc_settlements
SET garrison = '{}'::jsonb
WHERE garrison IS NULL;

COMMIT;
