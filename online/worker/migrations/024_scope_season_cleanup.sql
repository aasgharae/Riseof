-- Safety patch for season rollover.
-- The outbox currently has no world_id/season_id ownership columns. It is unsafe
-- to delete its rows during one world's rollover because that would erase notices
-- belonging to every other world. Preserve the outbox until notifications are
-- explicitly scoped in a future migration.
--
-- This replaces the finalizer only; it does not execute a rollover or alter player data.
CREATE OR REPLACE FUNCTION rise_finalize_season(
  p_world_id uuid,
  p_season_id uuid,
  p_next_days integer DEFAULT 45,
  p_npc_resets jsonb DEFAULT '[]'::jsonb
) RETURNS jsonb
LANGUAGE plpgsql
AS $$
DECLARE
  v_world worlds%ROWTYPE;
  v_season seasons%ROWTYPE;
  v_unpaid integer;
  v_winners integer := 0;
  v_achievements integer := 0;
  v_players integer := 0;
  v_chats integer := 0;
  v_reports integer := 0;
  v_now timestamptz := now();
BEGIN
  IF p_next_days IS NULL OR p_next_days < 1 OR p_next_days > 90 THEN
    RAISE EXCEPTION 'invalid_next_season_days';
  END IF;
  IF p_npc_resets IS NULL OR jsonb_typeof(p_npc_resets) <> 'array' THEN
    RAISE EXCEPTION 'invalid_npc_reset_payload';
  END IF;

  SELECT * INTO v_world FROM worlds WHERE id=p_world_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'season_world_not_found'; END IF;
  SELECT * INTO v_season FROM seasons
    WHERE id=p_season_id AND world_id=p_world_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'season_record_not_found'; END IF;
  IF v_season.closed_at IS NOT NULL THEN
    RETURN jsonb_build_object('already',true,'season',v_season.number,
      'nextSeason',v_world.season_number);
  END IF;
  IF v_world.season_number <> v_season.number THEN
    RAISE EXCEPTION 'season_number_mismatch';
  END IF;
  IF v_season.standings_frozen_at IS NULL THEN
    RAISE EXCEPTION 'season_standings_not_frozen';
  END IF;

  SELECT count(*)::integer INTO v_unpaid
  FROM season_scores WHERE season_id=p_season_id AND reward_paid_at IS NULL;
  IF v_unpaid > 0 THEN RAISE EXCEPTION 'season_rewards_pending:%',v_unpaid; END IF;

  -- Permanent, account-linked winner snapshot (top 10 only).
  INSERT INTO season_winners(
    season_id,user_id,display_name,rank,power,kills,score,reward_gold,skin_id
  )
  SELECT ss.season_id,p.user_id,ss.display_name,ss.rank,ss.power,ss.kills,
         ss.score,ss.reward_gold,ss.skin_id
  FROM season_scores ss
  JOIN players p ON p.id=ss.player_id
  WHERE ss.season_id=p_season_id AND ss.rank BETWEEN 1 AND 10
  ON CONFLICT DO NOTHING;
  GET DIAGNOSTICS v_winners = ROW_COUNT;

  -- Copy special season honors to the permanent account achievement ledger.
  INSERT INTO account_achievements(user_id,season_id,achievement_key,title,display_name,rank,created_at)
  SELECT p.user_id,h.season_id,'season-honor:'||h.title,h.title,p.display_name,h.rank,h.created_at
  FROM season_honors h
  JOIN players p ON p.id=h.player_id
  WHERE h.season_id=p_season_id
  ON CONFLICT DO NOTHING;
  GET DIAGNOSTICS v_achievements = ROW_COUNT;
  DELETE FROM season_honors WHERE season_id=p_season_id;

  -- Remove all season-scoped social and communication data.
  DELETE FROM chat_messages WHERE world_id=p_world_id;
  GET DIAGNOSTICS v_chats = ROW_COUNT;
  DELETE FROM social_clan_requests
    WHERE clan_id IN (SELECT id FROM social_clans WHERE world_id=p_world_id)
       OR player_id IN (SELECT id FROM players WHERE world_id=p_world_id);
  DELETE FROM social_clan_members
    WHERE clan_id IN (SELECT id FROM social_clans WHERE world_id=p_world_id)
       OR player_id IN (SELECT id FROM players WHERE world_id=p_world_id);
  UPDATE players SET social_clan_id=NULL,clan_id=NULL
    WHERE world_id=p_world_id;
  DELETE FROM social_clans WHERE world_id=p_world_id;
  DELETE FROM clan_members
    WHERE clan_id IN (SELECT id FROM clans WHERE world_id=p_world_id)
       OR player_id IN (SELECT id FROM players WHERE world_id=p_world_id);
  DELETE FROM clans WHERE world_id=p_world_id;

  -- Remove season-only battle history, movement, and idempotency receipts.
  DELETE FROM game_battle_reports WHERE world_id=p_world_id;
  GET DIAGNOSTICS v_reports = ROW_COUNT;
  -- Intentionally preserve notification_outbox: rows are not world-scoped yet.
  DELETE FROM marches WHERE world_id=p_world_id;
  DELETE FROM npc_player_marches WHERE world_id=p_world_id;
  DELETE FROM npc_marches WHERE world_id=p_world_id;
  DELETE FROM game_command_receipts
    WHERE player_id IN (SELECT id FROM players WHERE world_id=p_world_id);
  DELETE FROM gold_spend_receipts
    WHERE player_id IN (SELECT id FROM players WHERE world_id=p_world_id);
  DELETE FROM resource_shop_receipts
    WHERE player_id IN (SELECT id FROM players WHERE world_id=p_world_id);

  -- Reset conquest and NPC battle state while keeping the map's static definitions.
  UPDATE game_territories
    SET owner_player_id=NULL,captured_at=NULL
    WHERE world_id=p_world_id;
  UPDATE npc_settlements n
    SET owner_player_id=NULL,protected_until=NULL,rebuild_started_at=NULL,
        rebuild_initial='{}'::jsonb,rebuild_target='{}'::jsonb,
        respawn_at=NULL,ai_state='{}'::jsonb,garrison='{}'::jsonb,loot='{}'::jsonb,
        updated_at=v_now
    WHERE n.world_id=p_world_id;
  UPDATE npc_settlements n
    SET garrison=x.garrison,loot=x.loot,updated_at=v_now
    FROM jsonb_to_recordset(p_npc_resets) AS x(id text,garrison jsonb,loot jsonb)
    WHERE n.world_id=p_world_id AND n.id=x.id;
  UPDATE npc_ai_world_state
    SET next_launch_at=v_now+interval '10 minutes',
        next_tribe_war_at=v_now+interval '10 minutes'
    WHERE world_id=p_world_id;

  -- New season starts from the canonical initial state. Keep only account/profile
  -- cosmetics in JSON and preserve wallets, gold ledger, castle selection and player_skins.
  UPDATE players
  SET state=jsonb_build_object(
        'version',1,
        'stateVersion',1,
        'seasonNumber',v_season.number+1,
        'seasonResetAt',v_now::text,
        'resources',jsonb_build_object('food',100000,'wood',100000,'stone',100000,'iron',100000),
        'buildings',jsonb_build_array(
          jsonb_build_object('id','keep-1','type','keep','level',1),
          jsonb_build_object('id','farm-1','type','farm','level',1),
          jsonb_build_object('id','lumber-1','type','lumber','level',1),
          jsonb_build_object('id','quarry-1','type','quarry','level',1),
          jsonb_build_object('id','iron-1','type','ironmine','level',1),
          jsonb_build_object('id','bar-1','type','barracks','level',1),
          jsonb_build_object('id','hideout-1','type','hideout','level',1)
        ),
        'troops','{}'::jsonb,
        'cmd',jsonb_build_object('tokens',1,'unlocked','[]'::jsonb,
          'levels','{}'::jsonb,'emblems',0,'granted','[]'::jsonb),
        'leaderboard',jsonb_build_object('troops','{}'::jsonb,'power',0,'kills',0,'level',1),
        'upgrades','[]'::jsonb,
        'training','{}'::jsonb,
        'camps','[]'::jsonb,
        'wounded','{}'::jsonb,
        'healing','[]'::jsonb,
        'stats','{}'::jsonb,
        'quests',jsonb_build_object('daily','[]'::jsonb,'weekly','[]'::jsonb,'ach','{}'::jsonb),
        'kills',0,
        'conquered',0,
        'factionKills','{}'::jsonb,
        'pvpPendingDelta','{}'::jsonb,
        'createdAt',v_now::text,
        'lastTickAt',v_now::text,
        'profile',CASE WHEN jsonb_typeof(state->'profile')='object'
          THEN state->'profile' ELSE '{}'::jsonb END
      ),
      last_active_at=v_now
  WHERE world_id=p_world_id;
  GET DIAGNOSTICS v_players = ROW_COUNT;

  -- The full standings are temporary. Keep the compact winner snapshot and honors only.
  DELETE FROM season_scores WHERE season_id=p_season_id;

  UPDATE seasons SET closed_at=v_now,closing_until=NULL
    WHERE id=p_season_id AND closed_at IS NULL;
  UPDATE worlds
    SET season_number=season_number+1,
        season_started_at=v_now,
        season_ends_at=v_now+(p_next_days*interval '1 day')
    WHERE id=p_world_id AND season_number=v_season.number;
  IF NOT FOUND THEN RAISE EXCEPTION 'season_rollover_conflict'; END IF;

  RETURN jsonb_build_object(
    'closed',v_season.number,
    'nextSeason',v_season.number+1,
    'winnersStored',v_winners,
    'achievementsStored',v_achievements,
    'playersReset',v_players,
    'chatRowsDeleted',v_chats,
    'battleReportsDeleted',v_reports
  );
END;
$$;
