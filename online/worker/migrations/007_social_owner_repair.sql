-- Repair clans whose owner membership was displaced by an older migration.
-- Existing player memberships are never moved or deleted. If a clan owner is no
-- longer a member, promote its oldest existing member instead.
WITH candidates AS (
  SELECT c.id AS clan_id,cm.player_id,
         row_number() OVER (
           PARTITION BY c.id
           ORDER BY CASE WHEN cm.role='owner' THEN 0 ELSE 1 END,
                    cm.joined_at ASC,cm.player_id ASC
         ) AS position
  FROM social_clans c
  JOIN social_clan_members cm ON cm.clan_id=c.id
  WHERE NOT EXISTS (
    SELECT 1 FROM social_clan_members own
    WHERE own.clan_id=c.id AND own.player_id=c.owner_player_id
  )
)
UPDATE social_clans c
SET owner_player_id=candidate.player_id
FROM candidates candidate
WHERE candidate.clan_id=c.id AND candidate.position=1;

-- Normalize roles against the now-correct owner pointer.
UPDATE social_clan_members cm
SET role=CASE WHEN cm.player_id=c.owner_player_id THEN 'owner' ELSE 'member' END
FROM social_clans c
WHERE c.id=cm.clan_id
  AND cm.role IS DISTINCT FROM CASE WHEN cm.player_id=c.owner_player_id THEN 'owner' ELSE 'member' END;

-- Rebuild player-side pointers only from memberships that actually exist.
UPDATE players p
SET social_clan_id=cm.clan_id
FROM social_clan_members cm
WHERE cm.player_id=p.id
  AND p.social_clan_id IS DISTINCT FROM cm.clan_id;

-- Pending applications are obsolete once a player belongs to any clan.
DELETE FROM social_clan_requests r
WHERE r.status='pending'
  AND EXISTS (SELECT 1 FROM social_clan_members cm WHERE cm.player_id=r.player_id);
