-- Seed recoverable resource caches for NPC settlements.
BEGIN;
ALTER TABLE npc_settlements ADD COLUMN IF NOT EXISTS loot jsonb NOT NULL DEFAULT '{}'::jsonb;
UPDATE npc_settlements
SET loot=jsonb_build_object(
  'food',GREATEST(100,level*120),
  'wood',GREATEST(80,level*95),
  'stone',GREATEST(60,level*75),
  'iron',GREATEST(40,level*55)
)
WHERE loot='{}'::jsonb;
COMMIT;
