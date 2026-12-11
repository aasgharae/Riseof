-- Verify the fixed day-42 coastal arrival, inexhaustible pirate scoring,
-- idempotent attack dispatch, clan aggregation and day-45 winner snapshot.
DO $$
DECLARE
  v_account uuid;
  v_world uuid;
  v_season uuid;
  v_membership uuid;
  v_clan uuid;
  v_event jsonb;
  v_first jsonb;
  v_retry jsonb;
  v_march uuid;
  v_before bigint;
  v_after bigint;
  v_kills bigint;
  v_clan_kills bigint;
  v_winners integer;
  v_status text;
BEGIN
  INSERT INTO accounts(telegram_id,first_name)
    VALUES('999999999977','Pirate Invasion CI') RETURNING id INTO v_account;
  INSERT INTO worlds(slug,name,map_width,map_height)
    VALUES('pirate-ci-world','Pirate CI World',800,560) RETURNING id INTO v_world;
  INSERT INTO seasons(world_id,season_number,status,starts_at,ends_at)
    VALUES(v_world,1,'active',now()-interval '42 days',now()+interval '3 days')
    RETURNING id INTO v_season;
  INSERT INTO season_memberships(account_id,world_id,season_id,display_name,x,y,is_npc)
    VALUES(v_account,v_world,v_season,'Pirate CI',10,10,false)
    RETURNING id INTO v_membership;
  INSERT INTO seasonal_resources(membership_id) VALUES(v_membership);
  INSERT INTO seasonal_troops(membership_id,troop_code,quantity,wounded)
    VALUES(v_membership,'swordsman',100,0);
  INSERT INTO clans(season_id,name,tag,leader_membership_id)
    VALUES(v_season,'Pirate Test Clan','PIR',v_membership) RETURNING id INTO v_clan;
  INSERT INTO clan_members(clan_id,membership_id,role)
    VALUES(v_clan,v_membership,'leader');

  v_event:=ensure_pirate_invasion(v_season);
  IF v_event->>'status'<>'active' THEN RAISE EXCEPTION 'day_42_pirate_event_not_active'; END IF;
  IF (v_event->'landing'->>'x')::integer<>400 OR (v_event->'landing'->>'y')::integer<>8 THEN
    RAISE EXCEPTION 'pirate_landing_point_not_fixed';
  END IF;
  IF (v_event->>'inexhaustible')::boolean IS DISTINCT FROM true THEN
    RAISE EXCEPTION 'pirate_host_must_be_inexhaustible';
  END IF;

  SELECT quantity INTO v_before FROM seasonal_troops
    WHERE membership_id=v_membership AND troop_code='swordsman';
  v_first:=dispatch_pirate_attack(v_membership,'{"swordsman":10}'::jsonb,'pirate:ci:attack001');
  v_retry:=dispatch_pirate_attack(v_membership,'{"swordsman":10}'::jsonb,'pirate:ci:attack001');
  IF v_first->>'marchId' IS DISTINCT FROM v_retry->>'marchId' THEN
    RAISE EXCEPTION 'pirate_attack_retry_created_duplicate_march';
  END IF;
  SELECT quantity INTO v_after FROM seasonal_troops
    WHERE membership_id=v_membership AND troop_code='swordsman';
  IF v_before-v_after<>10 THEN RAISE EXCEPTION 'pirate_attack_retry_deducted_troops_twice'; END IF;

  v_march:=(v_first->>'marchId')::uuid;
  UPDATE pirate_attack_marches SET arrives_at=now()-interval '1 second' WHERE id=v_march;
  IF settle_due_pirate_attacks(100)<>1 THEN RAISE EXCEPTION 'pirate_attack_did_not_settle'; END IF;

  SELECT pirates_killed INTO v_kills FROM pirate_player_scores
    WHERE season_id=v_season AND membership_id=v_membership;
  SELECT pirates_killed INTO v_clan_kills FROM pirate_clan_scores
    WHERE season_id=v_season AND clan_id=v_clan;
  IF COALESCE(v_kills,0)<=0 OR COALESCE(v_clan_kills,0)<=0 THEN
    RAISE EXCEPTION 'pirate_player_or_clan_score_missing';
  END IF;
  IF NOT EXISTS(SELECT 1 FROM pirate_battle_reports WHERE march_id=v_march) THEN
    RAISE EXCEPTION 'pirate_battle_report_missing';
  END IF;
  IF (SELECT quantity FROM seasonal_troops WHERE membership_id=v_membership AND troop_code='swordsman')>=v_before THEN
    RAISE EXCEPTION 'pirate_battle_did_not_apply_player_losses';
  END IF;

  -- A second engagement still resolves against a fresh infinite host.
  v_first:=dispatch_pirate_attack(v_membership,'{"swordsman":10}'::jsonb,'pirate:ci:attack002');
  v_march:=(v_first->>'marchId')::uuid;
  UPDATE pirate_attack_marches SET arrives_at=now()-interval '1 second' WHERE id=v_march;
  IF settle_due_pirate_attacks(100)<>1 THEN RAISE EXCEPTION 'second_pirate_attack_did_not_settle'; END IF;
  IF (SELECT pirates_killed FROM pirate_player_scores
      WHERE season_id=v_season AND membership_id=v_membership)<=v_kills THEN
    RAISE EXCEPTION 'inexhaustible_pirate_host_stopped_generating_kills';
  END IF;
  IF (SELECT status FROM pirate_invasions WHERE season_id=v_season)<>'active' THEN
    RAISE EXCEPTION 'pirate_event_ended_before_day_44';
  END IF;

  UPDATE pirate_invasions SET retreats_at=now()-interval '1 second',status='retreated'
    WHERE season_id=v_season;
  IF finalize_due_pirate_invasions(100)<>1 THEN RAISE EXCEPTION 'pirate_winner_snapshot_not_created'; END IF;
  SELECT status INTO v_status FROM pirate_invasions WHERE season_id=v_season;
  IF v_status<>'settled' THEN RAISE EXCEPTION 'pirate_fleet_not_settled_after_retreat'; END IF;
  SELECT count(*)::integer INTO v_winners FROM pirate_event_winners
    WHERE season_id=v_season AND winner_kind IN ('player','clan') AND rank=1;
  IF v_winners<>2 THEN RAISE EXCEPTION 'player_and_clan_winners_not_both_recorded'; END IF;

  BEGIN
    PERFORM dispatch_pirate_attack(v_membership,'{"swordsman":1}'::jsonb,'pirate:ci:attack003');
    RAISE EXCEPTION 'pirate_attack_allowed_after_retreat';
  EXCEPTION WHEN OTHERS THEN
    IF SQLERRM='pirate_attack_allowed_after_retreat' THEN RAISE; END IF;
    IF SQLERRM<>'pirate_event_not_active' THEN RAISE; END IF;
  END;
END $$;
