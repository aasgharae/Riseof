-- Automated, non-destructive pirate pressure on player castles during days 42-44.
-- One warned raid per player per event day. Gold and resources are never stolen.
BEGIN;
CREATE TABLE IF NOT EXISTS public.pirate_castle_raids (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(), season_id uuid NOT NULL REFERENCES public.seasons(id) ON DELETE CASCADE,
 membership_id uuid NOT NULL REFERENCES public.season_memberships(id) ON DELETE CASCADE,
 raid_day integer NOT NULL CHECK(raid_day BETWEEN 42 AND 44), pirate_power bigint NOT NULL CHECK(pirate_power>0),
 defender_power bigint NOT NULL DEFAULT 0 CHECK(defender_power>=0),
 status text NOT NULL DEFAULT 'warning' CHECK(status IN('warning','resolved')),
 outcome text CHECK(outcome IN('repelled','breached')), warning_until timestamptz NOT NULL,
 resolved_at timestamptz, troop_losses jsonb NOT NULL DEFAULT '{}'::jsonb,
 troop_wounded jsonb NOT NULL DEFAULT '{}'::jsonb, created_at timestamptz NOT NULL DEFAULT now(),
 UNIQUE(season_id,membership_id,raid_day)
);
CREATE INDEX IF NOT EXISTS pirate_castle_raids_due_idx ON public.pirate_castle_raids(warning_until,id) WHERE status='warning';
CREATE INDEX IF NOT EXISTS pirate_castle_raids_member_idx ON public.pirate_castle_raids(membership_id,created_at DESC);
CREATE OR REPLACE FUNCTION public.dispatch_pirate_castle_raids(p_limit integer DEFAULT 500)
RETURNS integer LANGUAGE plpgsql AS $$
DECLARE p record; v_day integer; v_defense bigint; v_wall integer; v_bonus numeric; v_power bigint; v_count integer:=0;
BEGIN
 FOR p IN SELECT sm.id membership_id,sm.season_id,s.starts_at FROM public.season_memberships sm
 JOIN public.seasons s ON s.id=sm.season_id JOIN public.pirate_invasions pi ON pi.season_id=s.id AND pi.status='active'
 WHERE sm.is_npc=false AND clock_timestamp()>=pi.arrives_at AND clock_timestamp()<pi.retreats_at
 ORDER BY sm.joined_at,sm.id LIMIT LEAST(GREATEST(p_limit,1),500)
 LOOP
  v_day:=floor(extract(epoch FROM(clock_timestamp()-p.starts_at))/86400)::integer+1;
  IF v_day<42 OR v_day>44 OR EXISTS(SELECT 1 FROM public.pirate_castle_raids
    WHERE season_id=p.season_id AND membership_id=p.membership_id AND raid_day=v_day) THEN CONTINUE; END IF;
  SELECT COALESCE(sum((st.quantity-st.wounded)*tc.defense),0)::bigint INTO v_defense
   FROM public.seasonal_troops st JOIN public.troop_catalog tc ON tc.code=st.troop_code
   WHERE st.membership_id=p.membership_id AND st.quantity>st.wounded;
  SELECT COALESCE(level,0) INTO v_wall FROM public.seasonal_buildings WHERE membership_id=p.membership_id AND building_code='wall';
  SELECT COALESCE(cc.defense_bonus*(1+GREATEST(0,sc.level-1)*0.02),0) INTO v_bonus
   FROM public.seasonal_commanders sc JOIN public.commander_catalog cc ON cc.code=sc.commander_code
   WHERE sc.membership_id=p.membership_id AND sc.is_active=true AND sc.is_unlocked=true LIMIT 1;
  v_defense:=GREATEST(0,round(v_defense*(1+COALESCE(v_bonus,0))+COALESCE(v_wall,0)*15)::bigint);
  v_power:=GREATEST(50,round(v_defense*0.75+50)::bigint);
  INSERT INTO public.pirate_castle_raids(season_id,membership_id,raid_day,pirate_power,defender_power,warning_until)
   VALUES(p.season_id,p.membership_id,v_day,v_power,v_defense,clock_timestamp()+interval '10 minutes')
   ON CONFLICT(season_id,membership_id,raid_day) DO NOTHING;
  IF FOUND THEN v_count:=v_count+1; END IF;
 END LOOP; RETURN v_count;
END $$;
CREATE OR REPLACE FUNCTION public.settle_due_pirate_castle_raids(p_limit integer DEFAULT 500)
RETURNS integer LANGUAGE plpgsql AS $$
DECLARE r public.pirate_castle_raids%ROWTYPE; t record; v_defense bigint; v_wall integer; v_bonus numeric;
 v_rate numeric; v_loss bigint; v_wound bigint; v_dead bigint; v_losses jsonb; v_wounded jsonb; v_done integer:=0;
BEGIN
 FOR r IN SELECT * FROM public.pirate_castle_raids WHERE status='warning' AND warning_until<=clock_timestamp()
  ORDER BY warning_until,id LIMIT LEAST(GREATEST(p_limit,1),500) FOR UPDATE SKIP LOCKED
 LOOP
  SELECT COALESCE(sum((st.quantity-st.wounded)*tc.defense),0)::bigint INTO v_defense
   FROM public.seasonal_troops st JOIN public.troop_catalog tc ON tc.code=st.troop_code
   WHERE st.membership_id=r.membership_id AND st.quantity>st.wounded;
  SELECT COALESCE(level,0) INTO v_wall FROM public.seasonal_buildings WHERE membership_id=r.membership_id AND building_code='wall';
  SELECT COALESCE(cc.defense_bonus*(1+GREATEST(0,sc.level-1)*0.02),0) INTO v_bonus
   FROM public.seasonal_commanders sc JOIN public.commander_catalog cc ON cc.code=sc.commander_code
   WHERE sc.membership_id=r.membership_id AND sc.is_active=true AND sc.is_unlocked=true LIMIT 1;
  v_defense:=GREATEST(0,round(v_defense*(1+COALESCE(v_bonus,0))+COALESCE(v_wall,0)*15)::bigint);
  v_rate:=CASE WHEN v_defense>=r.pirate_power THEN 0.02 ELSE LEAST(0.15,0.06+((r.pirate_power-v_defense)::numeric/GREATEST(1,r.pirate_power))*0.09) END;
  v_losses:='{}'::jsonb;v_wounded:='{}'::jsonb;
  FOR t IN SELECT troop_code,quantity,wounded FROM public.seasonal_troops
   WHERE membership_id=r.membership_id AND quantity>wounded ORDER BY troop_code FOR UPDATE
  LOOP
   v_loss:=LEAST(t.quantity-t.wounded,round((t.quantity-t.wounded)*v_rate)::bigint);
   v_wound:=floor(v_loss*0.5)::bigint;v_dead:=v_loss-v_wound;
   IF v_loss>0 THEN
    UPDATE public.seasonal_troops SET quantity=quantity-v_dead,wounded=wounded+v_wound,updated_at=now()
     WHERE membership_id=r.membership_id AND troop_code=t.troop_code;
    v_losses:=v_losses||jsonb_build_object(t.troop_code,v_loss);
    IF v_wound>0 THEN v_wounded:=v_wounded||jsonb_build_object(t.troop_code,v_wound); END IF;
   END IF;
  END LOOP;
  UPDATE public.pirate_castle_raids SET defender_power=v_defense,
   outcome=CASE WHEN v_defense>=r.pirate_power THEN 'repelled' ELSE 'breached' END,
   status='resolved',resolved_at=now(),troop_losses=v_losses,troop_wounded=v_wounded WHERE id=r.id;
  v_done:=v_done+1;
 END LOOP; RETURN v_done;
END $$;
COMMIT;
