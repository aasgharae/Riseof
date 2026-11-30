-- RISE social clan integrity repair and supporting indexes.
-- Safe to run repeatedly; existing accounts and clan IDs are preserved.

-- Ensure every clan owner is represented in the membership table.
INSERT INTO social_clan_members(clan_id,player_id,role)
SELECT c.id,c.owner_player_id,'owner'
FROM social_clans c
ON CONFLICT (player_id) DO UPDATE
SET clan_id=EXCLUDED.clan_id, role='owner';

-- Restore the player-side pointer for existing valid memberships.
UPDATE players p
SET social_clan_id=cm.clan_id
FROM social_clan_members cm
WHERE cm.player_id=p.id
  AND p.social_clan_id IS DISTINCT FROM cm.clan_id;

-- Remove stale requests that can no longer be accepted.
DELETE FROM social_clan_requests r
USING social_clan_members cm
WHERE cm.player_id=r.player_id
  AND r.status='pending';

CREATE INDEX IF NOT EXISTS social_clan_members_clan_joined_idx
  ON social_clan_members(clan_id,joined_at);
CREATE INDEX IF NOT EXISTS social_clan_requests_player_status_idx
  ON social_clan_requests(player_id,status,created_at DESC);
