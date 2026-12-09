DO $$
DECLARE
  v_now timestamptz:=now();
  v_world uuid; v_season uuid; v_prefix text; v_account uuid;
  v_players integer; v_npcs integer; v_map_rows integer;
  v_started timestamptz; v_elapsed interval;
BEGIN
  v_prefix:=(floor(random()*900000000000)::bigint+100000000000)::text;
  INSERT INTO worlds(slug,name,map_width,map_height)
    VALUES('map-load-'||substr(gen_random_uuid()::text,1,8),'Map Load CI',800,560) RETURNING id INTO v_world;
  INSERT INTO seasons(world_id,season_number,status,starts_at,ends_at)
    VALUES(v_world,1,'active',v_now-interval '1 minute',v_now+interval '44 days 23 hours 59 minutes') RETURNING id INTO v_season;

  INSERT INTO npc_settlements(season_id,faction_code,name,x,y,level,garrison)
  SELECT v_season,
    (ARRAY['black','green','blue','yellow','brown'])[(g-1)%5+1],
    'Load NPC '||g,
    20+((g-1)%30)*20,
    20+floor((g-1)/30)::integer*20,
    1+((g-1)%12),
    jsonb_build_object('swordsman',20+((g*7)%180),'archer',10+((g*11)%120))
  FROM generate_series(1,600) g;

  INSERT INTO accounts(telegram_id,first_name)
  SELECT v_prefix||lpad(g::text,3,'0'),'Map Load Player' FROM generate_series(1,500) g;

  FOR v_account IN
    SELECT id FROM accounts WHERE telegram_id LIKE v_prefix||'%' ORDER BY telegram_id
  LOOP
    PERFORM * FROM join_active_season(v_account,
      (SELECT slug FROM worlds WHERE id=v_world));
  END LOOP;

  SELECT count(*)::integer INTO v_players
  FROM season_memberships WHERE season_id=v_season AND is_npc=false;
  SELECT count(*)::integer INTO v_npcs
  FROM npc_settlements WHERE season_id=v_season;
  IF v_players<>500 OR v_npcs<>600 THEN
    RAISE EXCEPTION 'map_load_fixture_incomplete: players %, npc %',v_players,v_npcs;
  END IF;

  v_started:=clock_timestamp();
  SELECT count(*)::integer INTO v_map_rows
  FROM (
    SELECT sm.id,sm.display_name,sm.x,sm.y,
      row_number() OVER (ORDER BY sm.joined_at,sm.id) AS map_slot,
      c.id AS clan_id,c.name AS clan_name,c.emblem AS clan_emblem,c.color AS clan_color,
      sp.castle_skin_id,
      COALESCE((SELECT jsonb_object_agg(st.troop_code,st.quantity-st.wounded)
        FROM seasonal_troops st WHERE st.membership_id=sm.id AND st.quantity>st.wounded),'{}'::jsonb) AS troops,
      COALESCE((SELECT sum((st.quantity-st.wounded)*tc.attack)
        FROM seasonal_troops st JOIN troop_catalog tc ON tc.code=st.troop_code
        WHERE st.membership_id=sm.id),0) AS power,
      COALESCE((SELECT sum(e.value::bigint)
        FROM battle_reports br
        CROSS JOIN LATERAL jsonb_each_text(
          CASE
            WHEN br.attacker_membership_id=sm.id AND br.outcome='attacker_win'
              THEN COALESCE(br.report->'defenderDead','{}'::jsonb)
            WHEN br.defender_membership_id=sm.id AND br.outcome='defender_win'
              THEN COALESCE(br.report->'attackerDead','{}'::jsonb)
            ELSE '{}'::jsonb
          END
        ) e
        WHERE br.attacker_membership_id=sm.id OR br.defender_membership_id=sm.id),0) AS kills,
      COALESCE((SELECT jsonb_agg(jsonb_build_object(
        'id',CASE sb.building_code WHEN 'barracks_1' THEN 'bar-1' WHEN 'barracks_2' THEN 'bar-2' WHEN 'barracks_3' THEN 'bar-3' ELSE sb.building_code||'-1' END,
        'type',CASE WHEN sb.building_code IN ('barracks_1','barracks_2','barracks_3') THEN 'barracks' ELSE sb.building_code END,
        'level',sb.level))
        FROM seasonal_buildings sb WHERE sb.membership_id=sm.id AND sb.level>0 AND sb.building_code<>'barracks'),'[]'::jsonb) AS buildings,
      COALESCE((SELECT data->'profile' FROM seasonal_player_state ps WHERE ps.membership_id=sm.id),'{}'::jsonb) AS profile
    FROM season_memberships sm
    LEFT JOIN clan_members cm ON cm.membership_id=sm.id
    LEFT JOIN clans c ON c.id=cm.clan_id
    LEFT JOIN seasonal_profiles sp ON sp.membership_id=sm.id
    WHERE sm.season_id=v_season AND sm.is_npc=false
    ORDER BY sm.joined_at,sm.id LIMIT 500
  ) map_players;
  v_elapsed:=clock_timestamp()-v_started;

  IF v_map_rows<>500 THEN RAISE EXCEPTION 'map_query_returned_%_players',v_map_rows; END IF;
  IF v_elapsed>interval '30 seconds' THEN RAISE EXCEPTION 'map_query_too_slow: %',v_elapsed; END IF;
  IF v_players+v_npcs<>1100 THEN RAISE EXCEPTION 'map_entity_count_not_1100'; END IF;
END $$;
