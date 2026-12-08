-- Repair legacy preview schemas where season_memberships predates map coordinates.
BEGIN;

ALTER TABLE season_memberships
  ADD COLUMN IF NOT EXISTS x integer,
  ADD COLUMN IF NOT EXISTS y integer;

-- Assign missing player coordinates to free map cells, preserving existing castles
-- and avoiding NPC settlements. The normal occupancy trigger records each placement.
WITH missing AS (
  SELECT sm.id, sm.season_id,
         row_number() OVER (PARTITION BY sm.season_id ORDER BY sm.joined_at, sm.id) AS rn
  FROM season_memberships sm
  WHERE sm.x IS NULL OR sm.y IS NULL
),
available_cells AS (
  SELECT s.id AS season_id,
         3 + ((cell.n - 1) % GREATEST(w.map_width - 6, 1)) AS x,
         3 + ((cell.n - 1) / GREATEST(w.map_width - 6, 1)) AS y
  FROM seasons s
  JOIN worlds w ON w.id = s.world_id
  CROSS JOIN LATERAL generate_series(
    1,
    GREATEST(w.map_width - 6, 1) * GREATEST(w.map_height - 6, 1)
  ) AS cell(n)
  WHERE NOT EXISTS (
    SELECT 1 FROM npc_settlements npc
    WHERE npc.season_id = s.id
      AND npc.x = 3 + ((cell.n - 1) % GREATEST(w.map_width - 6, 1))
      AND npc.y = 3 + ((cell.n - 1) / GREATEST(w.map_width - 6, 1))
  )
    AND NOT EXISTS (
      SELECT 1 FROM season_memberships occupied
      WHERE occupied.season_id = s.id
        AND occupied.x IS NOT NULL AND occupied.y IS NOT NULL
        AND occupied.x = 3 + ((cell.n - 1) % GREATEST(w.map_width - 6, 1))
        AND occupied.y = 3 + ((cell.n - 1) / GREATEST(w.map_width - 6, 1))
    )
),
ranked_cells AS (
  SELECT season_id, x, y,
         row_number() OVER (PARTITION BY season_id ORDER BY y, x) AS rn
  FROM available_cells
)
UPDATE season_memberships sm
SET x = cells.x, y = cells.y
FROM missing m
JOIN ranked_cells cells
  ON cells.season_id = m.season_id AND cells.rn = m.rn
WHERE sm.id = m.id;

ALTER TABLE season_memberships
  ALTER COLUMN x SET NOT NULL,
  ALTER COLUMN y SET NOT NULL;

CREATE UNIQUE INDEX IF NOT EXISTS season_memberships_season_coordinates_uq
  ON season_memberships(season_id, x, y);

COMMIT;
