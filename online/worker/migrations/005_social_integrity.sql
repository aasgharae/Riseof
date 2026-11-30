-- Safe, repeatable social integrity migration.
-- Never move an existing member between clans to satisfy an owner pointer.
-- Owners with no existing membership are added; existing memberships are preserved.
INSERT INTO social_clan_members(clan_id,player_id,role)
SELECT c.id,c.owner_player_id,'owner'
FROM social_clans c
WHERE NOT EXISTS (
  SELECT 1 FROM social_clan_members existing
  WHERE existing.player_id=c.owner_player_id
)
ON CONFLICT (player_id) DO NOTHING;

-- Restore the player-side pointer from the membership table without rewriting memberships.
UPDATE players p
SET social_clan_id=cm.clan_id
FROM social_clan_members cm
WHERE cm.player_id=p.id
  AND p.social_clan_id IS DISTINCT FROM cm.clan_id;

-- Remove requests from players who are already members.
DELETE FROM social_clan_requests r
WHERE r.status='pending'
  AND EXISTS (SELECT 1 FROM social_clan_members cm WHERE cm.player_id=r.player_id);

CREATE INDEX IF NOT EXISTS social_clan_members_clan_joined_idx
  ON social_clan_members(clan_id,joined_at);
CREATE INDEX IF NOT EXISTS social_clan_requests_player_status_idx
  ON social_clan_requests(player_id,status,created_at DESC);
