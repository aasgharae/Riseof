CREATE FUNCTION launch_season_boss_hit(p_membership uuid,p_commander_code text DEFAULT NULL)
RETURNS TABLE(damage bigint,total_damage bigint,total_hits integer,loss_fraction numeric,weak_class text,resist_class text)
LANGUAGE plpgsql AS $$
DECLARE v_season uuid;v_world uuid;v_weak text;v_resist text;v_level integer:=1;v_fx jsonb:='{}'::jsonb;
 v_scale numeric:=1;v_raw numeric:=0;v_total_power numeric:=0;v_multiplier numeric:=0;
 v_loss numeric;v_damage bigint;v_total_damage bigint;v_hits integer;v_next timestamptz;
 r record;v_losses jsonb:='{}'::jsonb;v_battle uuid;v_x integer:=0;v_y integer:=0;
BEGIN
 SELECT sm.season_id,sm.world_id INTO v_season,v_world
 FROM season_memberships sm JOIN seasons s ON s.id=sm.season_id
 JOIN season_bosses b ON b.season_id=s.id AND b.state='active'
 WHERE sm.id=p_membership AND s.status='active' AND now()>=b.starts_at AND now()<s.ends_at
 FOR UPDATE OF sm;
 IF NOT FOUND THEN RAISE EXCEPTION 'boss_not_active';END IF;
 SELECT wk.weak_class,wk.resist_class,wk.next_rotation_at INTO v_weak,v_resist,v_next
 FROM current_boss_weakness(v_season) wk;
 IF p_commander_code IS NOT NULL THEN
  SELECT c.level,d.definition INTO v_level,v_fx
  FROM seasonal_commanders c JOIN commander_definitions d ON d.code=c.commander_code
  WHERE c.membership_id=p_membership AND c.commander_code=p_commander_code AND d.enabled;
  IF NOT FOUND THEN RAISE EXCEPTION 'commander_not_unlocked';END IF;
  v_scale:=1+0.12*(v_level-1);
 END IF;

 SELECT COALESCE(sum(GREATEST(0,t.quantity-t.wounded)*d.power),0)
 INTO v_total_power
 FROM seasonal_troops t JOIN troop_definitions d ON d.code=t.troop_code
 WHERE t.membership_id=p_membership AND d.troop_class<>'spy';
 IF v_total_power<=0 THEN RAISE EXCEPTION 'army_required';END IF;

 SELECT COALESCE(sum(
  GREATEST(0,t.quantity-t.wounded)*d.power*
  (1+COALESCE((v_fx->'cls'->>d.troop_class)::numeric,0)*v_scale)
 ),0) INTO v_raw
 FROM seasonal_troops t JOIN troop_definitions d ON d.code=t.troop_code
 WHERE t.membership_id=p_membership AND d.troop_class<>'spy';
 v_raw:=v_raw*(1+COALESCE((v_fx->>'atk')::numeric,0)*v_scale)
              *(1+COALESCE((v_fx->>'boss')::numeric,0)*v_scale);

 FOR r IN
  SELECT d.troop_class,
   sum(GREATEST(0,t.quantity-t.wounded)*d.power)/v_total_power AS share
  FROM seasonal_troops t JOIN troop_definitions d ON d.code=t.troop_code
  WHERE t.membership_id=p_membership AND d.troop_class<>'spy'
  GROUP BY d.troop_class
 LOOP
  v_multiplier:=v_multiplier+r.share*CASE
   WHEN r.troop_class=v_weak THEN 1.6
   WHEN r.troop_class=v_resist THEN 0.7
   ELSE 1.0 END;
 END LOOP;
 v_damage:=GREATEST(1,floor(v_raw*GREATEST(0.1,v_multiplier))::bigint);
 v_loss:=GREATEST(0.12,LEAST(0.75,
   (0.45/sqrt(GREATEST(0.1,v_multiplier)))*
   (1-COALESCE((v_fx->>'loss')::numeric,0)*v_scale+COALESCE((v_fx->>'lossUp')::numeric,0)*v_scale)
 ));
 FOR r IN
  SELECT t.troop_code,GREATEST(0,t.quantity-t.wounded) AS available
  FROM seasonal_troops t JOIN troop_definitions d ON d.code=t.troop_code
  WHERE t.membership_id=p_membership AND d.troop_class<>'spy'
 FOR UPDATE OF t
 LOOP
  IF r.available>0 THEN
   v_losses:=v_losses||jsonb_build_object(r.troop_code,floor(r.available*v_loss+0.5)::bigint);
   UPDATE seasonal_troops SET quantity=GREATEST(wounded,quantity-floor(r.available*v_loss+0.5)::bigint),updated_at=now()
   WHERE membership_id=p_membership AND troop_code=r.troop_code;
  END IF;
 END LOOP;
 SELECT bh.total_damage,bh.total_hits INTO v_total_damage,v_hits
 FROM record_season_boss_hit(p_membership,v_damage) AS bh;

 INSERT INTO battles(world_id,season_id,attacker_membership_id,target_x,target_y,battle_type,status,result,resolved_at)
 VALUES(v_world,v_season,p_membership,v_x,v_y,'season_boss','resolved',
  jsonb_build_object('damage',v_damage,'totalDamage',v_total_damage,'hits',v_hits,
   'lossFraction',v_loss,'losses',v_losses,'weakClass',v_weak,'resistClass',v_resist,
   'commander',p_commander_code,'weaknessNextAt',v_next),now())
 RETURNING id INTO v_battle;
 INSERT INTO battle_reports(battle_id,owner_membership_id,report)
 VALUES(v_battle,p_membership,jsonb_build_object('type','season_boss','damage',v_damage,
  'totalDamage',v_total_damage,'hits',v_hits,'lossFraction',v_loss,'losses',v_losses,
  'weakClass',v_weak,'resistClass',v_resist,'commander',p_commander_code));
 INSERT INTO domain_events(world_id,season_id,membership_id,event_type,payload,idempotency_key)
 VALUES(v_world,v_season,p_membership,'season_boss_hit',
  jsonb_build_object('damage',v_damage,'hits',v_hits,'commander',p_commander_code),
  'boss-hit:'||v_season::text||':'||p_membership::text||':'||v_hits::text)
 ON CONFLICT(idempotency_key) DO NOTHING;
 RETURN QUERY SELECT v_damage,v_total_damage,v_hits,v_loss,v_weak,v_resist;
END $$;
