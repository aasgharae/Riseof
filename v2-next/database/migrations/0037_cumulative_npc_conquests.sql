-- Count successful NPC conquests cumulatively, not only settlements still held.
BEGIN;

CREATE OR REPLACE FUNCTION get_seasonal_progress(p_membership uuid)
RETURNS jsonb
LANGUAGE sql
STABLE
AS $$
  WITH member AS (
    SELECT sm.id,sm.account_id,sm.season_id
    FROM season_memberships sm
    WHERE sm.id=p_membership AND sm.is_npc=false
  ),
  troop_totals AS (
    SELECT
      COALESCE(sum(GREATEST(0,st.quantity-st.wounded)),0)::bigint AS army_count,
      COALESCE(sum(GREATEST(0,st.quantity-st.wounded)*tc.attack),0)::bigint AS power,
      COALESCE(sum(GREATEST(0,st.quantity-st.wounded)) FILTER (WHERE st.troop_code='spy'),0)::bigint AS spy_count
    FROM seasonal_troops st
    JOIN troop_catalog tc ON tc.code=st.troop_code
    WHERE st.membership_id=p_membership
  ),
  queue_totals AS (
    SELECT
      COALESCE(sum((q.payload->>'quantity')::bigint) FILTER (WHERE q.queue_type='training' AND q.status='completed'),0)::bigint AS trained,
      count(*) FILTER (WHERE q.queue_type='building' AND q.status='completed')::bigint AS upgraded,
      COALESCE(sum((q.payload->>'quantity')::bigint) FILTER (WHERE q.queue_type='healing' AND q.status='completed'),0)::bigint AS healed
    FROM seasonal_queues q
    WHERE q.membership_id=p_membership
  ),
  battle_totals AS (
    SELECT
      count(*) FILTER (
        WHERE (br.attacker_membership_id=p_membership AND br.outcome='attacker_win')
           OR (br.defender_membership_id=p_membership AND br.outcome='defender_win')
      )::bigint AS won,
      count(*) FILTER (
        WHERE br.defender_membership_id=p_membership AND br.outcome='defender_win'
      )::bigint AS defended,
      COALESCE(sum(enemy.dead_count),0)::bigint AS kills
    FROM battle_reports br
    LEFT JOIN LATERAL (
      SELECT sum(e.value::bigint) AS dead_count
      FROM jsonb_each_text(
        CASE
          WHEN br.attacker_membership_id=p_membership AND br.outcome='attacker_win'
            THEN COALESCE(br.report->'defenderDead','{}'::jsonb)
          WHEN br.defender_membership_id=p_membership AND br.outcome='defender_win'
            THEN COALESCE(br.report->'attackerDead','{}'::jsonb)
          ELSE '{}'::jsonb
        END
      ) e
    ) enemy ON true
    WHERE br.attacker_membership_id=p_membership OR br.defender_membership_id=p_membership
  ),
  building_totals AS (
    SELECT
      COALESCE(sum(level),0)::bigint AS buildings_level,
      COALESCE(max(level) FILTER (WHERE building_code='keep'),1)::integer AS keep_level,
      COALESCE(max(level) FILTER (WHERE building_code='wall'),0)::integer AS wall_level,
      COALESCE(max(level) FILTER (WHERE building_code='hideout'),0)::integer AS hideout_level,
      COALESCE(max(level) FILTER (WHERE building_code='hospital'),0)::integer AS hospital_level
    FROM seasonal_buildings WHERE membership_id=p_membership
  ),
  resource_totals AS (
    SELECT COALESCE(food+wood+stone+iron,0)::bigint AS resource_stock
    FROM seasonal_resources WHERE membership_id=p_membership
  ),
  account_totals AS (
    SELECT COALESCE(aw.gold,0)::bigint AS gold_stock
    FROM member m JOIN account_wallets aw ON aw.account_id=m.account_id
  ),
  event_totals AS (
    SELECT COALESCE(sum(ps.damage_score),0)::numeric AS boss_damage,
      COALESCE(sum(ps.attacks),0)::bigint AS boss_hits
    FROM member m LEFT JOIN pirate_player_scores ps
      ON ps.membership_id=m.id AND ps.season_id=m.season_id
  )
  SELECT CASE WHEN NOT EXISTS(SELECT 1 FROM member) THEN '{}'::jsonb ELSE
    jsonb_build_object(
      'won',COALESCE((SELECT won FROM battle_totals),0),
      'trained',COALESCE((SELECT trained FROM queue_totals),0),
      'upgraded',COALESCE((SELECT upgraded FROM queue_totals),0),
      'healed',COALESCE((SELECT healed FROM queue_totals),0),
      'defended',COALESCE((SELECT defended FROM battle_totals),0),
      'sites',0,
      'kills',COALESCE((SELECT kills FROM battle_totals),0),
      'marches',(SELECT count(*)::bigint FROM marches WHERE owner_membership_id=p_membership),
      'conquered',(SELECT count(*)::bigint FROM battle_reports WHERE attacker_membership_id=p_membership AND npc_settlement_id IS NOT NULL AND outcome='attacker_win'),
      'keepLevel',COALESCE((SELECT keep_level FROM building_totals),1),
      'wallLevel',COALESCE((SELECT wall_level FROM building_totals),0),
      'hideoutLevel',COALESCE((SELECT hideout_level FROM building_totals),0),
      'hospitalLevel',COALESCE((SELECT hospital_level FROM building_totals),0),
      'power',COALESCE((SELECT power FROM troop_totals),0),
      'armyCount',COALESCE((SELECT army_count FROM troop_totals),0),
      'resourceStock',COALESCE((SELECT resource_stock FROM resource_totals),0),
      'goldStock',COALESCE((SELECT gold_stock FROM account_totals),0),
      'buildingsLevel',COALESCE((SELECT buildings_level FROM building_totals),0),
      'commanderCount',(SELECT count(*)::bigint FROM seasonal_commanders WHERE membership_id=p_membership AND is_unlocked),
      'campCount',0,
      'bossDamage',COALESCE((SELECT boss_damage FROM event_totals),0),
      'bossHits',COALESCE((SELECT boss_hits FROM event_totals),0),
      'spyCount',COALESCE((SELECT spy_count FROM troop_totals),0),
      'clanJoined',CASE WHEN EXISTS(SELECT 1 FROM clan_members WHERE membership_id=p_membership) THEN 1 ELSE 0 END,
      'seasonWins',(SELECT count(*)::bigint FROM pirate_event_winners w JOIN member m ON w.membership_id=m.id WHERE w.winner_kind='player' AND w.rank=1),
      'seasonTop10',(SELECT count(DISTINCT w.season_id)::bigint FROM pirate_event_winners w JOIN member m ON w.membership_id=m.id WHERE w.winner_kind='player' AND w.rank<=10),
      'seasonParticipations',(SELECT count(*)::bigint FROM season_memberships sm JOIN member m ON sm.account_id=m.account_id WHERE sm.is_npc=false)
    )
  END
$$;

COMMIT;
