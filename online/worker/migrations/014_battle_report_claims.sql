-- Durable, cross-device idempotency for online battle loot claims.
-- Existing reports are marked as already claimed to prevent duplicate local credits
-- after upgrading from the previous browser-local claim implementation.
CREATE TABLE IF NOT EXISTS game_battle_report_claims (
  report_id uuid PRIMARY KEY REFERENCES game_battle_reports(id) ON DELETE CASCADE,
  player_id uuid NOT NULL REFERENCES players(id) ON DELETE CASCADE,
  claimed_at timestamptz NOT NULL DEFAULT now()
);

INSERT INTO game_battle_report_claims(report_id,player_id)
SELECT id,attacker_player_id
FROM game_battle_reports
WHERE attacker_player_id IS NOT NULL
ON CONFLICT(report_id) DO NOTHING;

CREATE INDEX IF NOT EXISTS idx_battle_report_claims_player_time
  ON game_battle_report_claims(player_id,claimed_at DESC);
