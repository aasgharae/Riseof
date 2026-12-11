-- Restore player ownership on NPC settlements for legacy preview databases.
-- Fresh V2 databases already have this column in 0001_foundation.sql.
-- Existing preview databases intentionally skip 0001, so add it safely here.
BEGIN;

ALTER TABLE public.npc_settlements
  ADD COLUMN IF NOT EXISTS captured_by uuid
  REFERENCES public.season_memberships(id) ON DELETE SET NULL;

CREATE INDEX IF NOT EXISTS npc_settlements_captured_by_idx
  ON public.npc_settlements(captured_by)
  WHERE captured_by IS NOT NULL;

COMMIT;
