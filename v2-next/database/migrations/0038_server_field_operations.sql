-- Server-authoritative field camps, field positions and cave/treasure sites.
-- Client state is presentation only; troop ownership and rewards remain in Postgres.
BEGIN;

CREATE TABLE IF NOT EXISTS public.seasonal_field_camps (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  season_id uuid NOT NULL REFERENCES public.seasons(id) ON DELETE CASCADE,
  membership_id uuid NOT NULL REFERENCES public.season_memberships(id) ON DELETE CASCADE,
  x integer NOT NULL CHECK (x BETWEEN 3 AND 797),
  y integer NOT NULL CHECK (y BETWEEN 3 AND 557),
  camp_kind text NOT NULL DEFAULT 'camp' CHECK (camp_kind IN ('camp','field')),
  troop_manifest jsonb NOT NULL DEFAULT '{}'::jsonb CHECK (jsonb_typeof(troop_manifest)='object'),
  commander_code text,
  returning_at timestamptz,
  request_id text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE(membership_id,request_id)
);
CREATE INDEX IF NOT EXISTS seasonal_field_camps_member_idx
  ON public.seasonal_field_camps(membership_id,created_at);
CREATE INDEX IF NOT EXISTS seasonal_field_camps_due_idx
  ON public.seasonal_field_camps(returning_at) WHERE returning_at IS NOT NULL;

CREATE TABLE IF NOT EXISTS public.seasonal_map_sites (
  id uuid PRIMARY KEY,
  season_id uuid NOT NULL REFERENCES public.seasons(id) ON DELETE CASCADE,
  site_no integer NOT NULL CHECK(site_no BETWEEN 1 AND 30),
  kind text NOT NULL CHECK(kind IN ('cave','treasure','ruins')),
  name text NOT NULL,
  x integer NOT NULL CHECK(x BETWEEN 4 AND 796),
  y integer NOT NULL CHECK(y BETWEEN 4 AND 556),
  level integer NOT NULL DEFAULT 8 CHECK(level BETWEEN 1 AND 30),
  garrison jsonb NOT NULL DEFAULT '{}'::jsonb,
  loot jsonb NOT NULL DEFAULT '{}'::jsonb,
  cooldown_until timestamptz,
  loots integer NOT NULL DEFAULT 0,
  spies integer NOT NULL DEFAULT 0,
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE(season_id,site_no)
);
CREATE INDEX IF NOT EXISTS seasonal_map_sites_season_idx ON public.seasonal_map_sites(season_id,site_no);

CREATE TABLE IF NOT EXISTS public.seasonal_site_actions (
  id bigserial PRIMARY KEY,
  season_id uuid NOT NULL REFERENCES public.seasons(id) ON DELETE CASCADE,
  membership_id uuid NOT NULL REFERENCES public.season_memberships(id) ON DELETE CASCADE,
  site_id uuid NOT NULL REFERENCES public.seasonal_map_sites(id) ON DELETE CASCADE,
  request_id text NOT NULL,
  result jsonb NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE(membership_id,request_id)
);

CREATE OR REPLACE FUNCTION public.ensure_seasonal_map_sites(p_season uuid)
RETURNS integer LANGUAGE plpgsql AS $$
DECLARE i integer; v_x integer; v_y integer; v_try integer; v_kind text; v_level integer; v_added integer:=0;
BEGIN
  IF NOT EXISTS(SELECT 1 FROM public.seasons WHERE id=p_season) THEN RAISE EXCEPTION 'season_not_found'; END IF;
  FOR i IN 1..30 LOOP
    IF EXISTS(SELECT 1 FROM public.seasonal_map_sites WHERE season_id=p_season AND site_no=i) THEN CONTINUE; END IF;
    v_try:=0;
    LOOP
      v_x:=35+mod(i*137+v_try*53,730);
      v_y:=35+mod(i*97+v_try*71,490);
      EXIT WHEN
        NOT EXISTS(SELECT 1 FROM public.season_memberships sm WHERE sm.season_id=p_season AND sm.is_npc=false
          AND sqrt(power(sm.x-v_x,2)+power(sm.y-v_y,2))<12)
        AND NOT EXISTS(SELECT 1 FROM public.npc_settlements n WHERE n.season_id=p_season
          AND sqrt(power(n.x-v_x,2)+power(n.y-v_y,2))<7)
        AND NOT EXISTS(SELECT 1 FROM public.seasonal_map_sites s WHERE s.season_id=p_season
          AND sqrt(power(s.x-v_x,2)+power(s.y-v_y,2))<16);
      v_try:=v_try+1;
      IF v_try>100 THEN EXIT; END IF;
    END LOOP;
    v_kind:=CASE mod(i-1,3) WHEN 0 THEN 'cave' WHEN 1 THEN 'treasure' ELSE 'ruins' END;
    v_level:=LEAST(26,8+mod(i*7,14)+((i-1)/6));
    INSERT INTO public.seasonal_map_sites(id,season_id,site_no,kind,name,x,y,level,garrison,loot,spies)
    VALUES(
      md5(p_season::text||':site:'||i)::uuid,p_season,i,v_kind,
      CASE v_kind WHEN 'cave' THEN 'غار تاریک ' WHEN 'treasure' THEN 'گنج پنهان ' ELSE 'خرابه باستانی ' END||ceil(i/3.0)::text,
      v_x,v_y,v_level,
      jsonb_build_object('swordsman',v_level*2,'spearman',v_level,'archer',v_level),
      CASE v_kind
        WHEN 'cave' THEN jsonb_build_object('food',180*v_level,'wood',140*v_level,'stone',520*v_level,'iron',360*v_level)
        WHEN 'treasure' THEN jsonb_build_object('food',260*v_level,'wood',260*v_level,'stone',140*v_level,'iron',100*v_level)
        ELSE jsonb_build_object('food',420*v_level,'wood',480*v_level,'stone',100*v_level,'iron',70*v_level)
      END,
      v_level*5
    ) ON CONFLICT(season_id,site_no) DO NOTHING;
    v_added:=v_added+1;
  END LOOP;
  RETURN v_added;
END $$;

CREATE OR REPLACE FUNCTION public.deploy_seasonal_field_camp(
  p_membership uuid,p_x integer,p_y integer,p_troops jsonb,p_commander text,p_kind text,p_request_id text
) RETURNS jsonb LANGUAGE plpgsql AS $$
DECLARE m public.season_memberships%ROWTYPE; v_count bigint; v_max integer; e record; v_existing public.seasonal_field_camps%ROWTYPE; v_id uuid;
BEGIN
  SELECT * INTO m FROM public.season_memberships WHERE id=p_membership AND is_npc=false FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'active_membership_required'; END IF;
  IF p_kind NOT IN ('camp','field') OR p_x NOT BETWEEN 3 AND 797 OR p_y NOT BETWEEN 3 AND 557 THEN RAISE EXCEPTION 'invalid_field_position'; END IF;
  IF p_request_id IS NULL OR length(p_request_id)<8 OR length(p_request_id)>128 THEN RAISE EXCEPTION 'invalid_idempotency_key'; END IF;
  SELECT * INTO v_existing FROM public.seasonal_field_camps WHERE membership_id=p_membership AND request_id=p_request_id;
  IF FOUND THEN RETURN jsonb_build_object('campId',v_existing.id,'x',v_existing.x,'y',v_existing.y,'kind',v_existing.camp_kind,'replayed',true); END IF;
  IF jsonb_typeof(COALESCE(p_troops,'{}'::jsonb))<>'object' OR p_troops='{}'::jsonb THEN RAISE EXCEPTION 'empty_army'; END IF;
  SELECT COALESCE(sum(value::bigint),0) INTO v_count FROM jsonb_each_text(p_troops);
  IF v_count<1 OR v_count>70000 THEN RAISE EXCEPTION 'invalid_army_size'; END IF;
  FOR e IN SELECT key,value::bigint AS quantity FROM jsonb_each_text(p_troops) LOOP
    IF e.key='spy' OR e.quantity<1 OR NOT EXISTS(SELECT 1 FROM public.troop_catalog WHERE code=e.key) THEN RAISE EXCEPTION 'invalid_troop_manifest'; END IF;
    IF NOT EXISTS(SELECT 1 FROM public.seasonal_troops st WHERE st.membership_id=p_membership AND st.troop_code=e.key AND st.quantity-st.wounded>=e.quantity FOR UPDATE) THEN
      RAISE EXCEPTION 'insufficient_troops';
    END IF;
  END LOOP;
  SELECT GREATEST(1,LEAST(5,1+floor(COALESCE(max(level),1)::numeric/10)::integer)) INTO v_max
    FROM public.seasonal_buildings WHERE membership_id=p_membership AND building_code='muster';
  IF (SELECT count(*) FROM public.seasonal_field_camps WHERE membership_id=p_membership AND returning_at IS NULL)>=COALESCE(v_max,1) THEN RAISE EXCEPTION 'camp_limit_reached'; END IF;
  IF sqrt(power(m.x-p_x,2)+power(m.y-p_y,2))<6 THEN RAISE EXCEPTION 'camp_too_close_to_home'; END IF;
  IF EXISTS(SELECT 1 FROM public.season_memberships sm WHERE sm.season_id=m.season_id AND sm.is_npc=false AND sm.id<>p_membership
    AND sqrt(power(sm.x-p_x,2)+power(sm.y-p_y,2))<6) THEN RAISE EXCEPTION 'camp_too_close_to_player'; END IF;
  IF EXISTS(SELECT 1 FROM public.npc_settlements n WHERE n.season_id=m.season_id AND sqrt(power(n.x-p_x,2)+power(n.y-p_y,2))<4) THEN RAISE EXCEPTION 'camp_too_close_to_settlement'; END IF;
  IF EXISTS(SELECT 1 FROM public.seasonal_map_sites s WHERE s.season_id=m.season_id AND sqrt(power(s.x-p_x,2)+power(s.y-p_y,2))<4) THEN RAISE EXCEPTION 'camp_too_close_to_site'; END IF;
  IF EXISTS(SELECT 1 FROM public.seasonal_field_camps c WHERE c.season_id=m.season_id AND c.returning_at IS NULL AND sqrt(power(c.x-p_x,2)+power(c.y-p_y,2))<6) THEN RAISE EXCEPTION 'camp_too_close_to_camp'; END IF;
  FOR e IN SELECT key,value::bigint AS quantity FROM jsonb_each_text(p_troops) LOOP
    UPDATE public.seasonal_troops SET quantity=quantity-e.quantity,updated_at=now()
      WHERE membership_id=p_membership AND troop_code=e.key;
  END LOOP;
  INSERT INTO public.seasonal_field_camps(season_id,membership_id,x,y,camp_kind,troop_manifest,commander_code,request_id)
    VALUES(m.season_id,p_membership,p_x,p_y,p_kind,p_troops,p_commander,p_request_id) RETURNING id INTO v_id;
  RETURN jsonb_build_object('campId',v_id,'x',p_x,'y',p_y,'kind',p_kind,'troops',p_troops,'status','deployed');
END $$;

CREATE OR REPLACE FUNCTION public.recall_seasonal_field_camp(p_membership uuid,p_camp uuid)
RETURNS jsonb LANGUAGE plpgsql AS $$
DECLARE c public.seasonal_field_camps%ROWTYPE; e record;
BEGIN
  SELECT * INTO c FROM public.seasonal_field_camps WHERE id=p_camp AND membership_id=p_membership FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'camp_not_found'; END IF;
  IF c.returning_at IS NOT NULL THEN RETURN jsonb_build_object('campId',c.id,'status','returning','returnsAt',c.returning_at); END IF;
  FOR e IN SELECT key,value::bigint AS quantity FROM jsonb_each_text(c.troop_manifest) LOOP
    INSERT INTO public.seasonal_troops(membership_id,troop_code,quantity,wounded)
      VALUES(p_membership,e.key,e.quantity,0)
      ON CONFLICT(membership_id,troop_code) DO UPDATE SET quantity=seasonal_troops.quantity+EXCLUDED.quantity,updated_at=now();
  END LOOP;
  DELETE FROM public.seasonal_field_camps WHERE id=c.id;
  RETURN jsonb_build_object('campId',c.id,'status','recalled','troops',c.troop_manifest);
END $$;

CREATE OR REPLACE FUNCTION public.dispatch_march_from_camp(
  p_membership uuid,p_camp uuid,p_target_membership uuid,p_target_npc uuid,p_commander text,p_request_id text
) RETURNS jsonb LANGUAGE plpgsql AS $$
DECLARE c public.seasonal_field_camps%ROWTYPE; v_result jsonb; v_march uuid; e record;
BEGIN
  SELECT * INTO c FROM public.seasonal_field_camps WHERE id=p_camp AND membership_id=p_membership AND returning_at IS NULL FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'camp_not_found'; END IF;
  FOR e IN SELECT key,value::bigint AS quantity FROM jsonb_each_text(c.troop_manifest) LOOP
    INSERT INTO public.seasonal_troops(membership_id,troop_code,quantity,wounded)
      VALUES(p_membership,e.key,e.quantity,0)
      ON CONFLICT(membership_id,troop_code) DO UPDATE SET quantity=seasonal_troops.quantity+EXCLUDED.quantity,updated_at=now();
  END LOOP;
  v_result:=public.dispatch_march(p_membership,p_target_membership,p_target_npc,c.troop_manifest,COALESCE(p_commander,c.commander_code),p_request_id);
  v_march:=NULLIF(v_result->>'marchId','')::uuid;
  IF v_march IS NULL THEN RAISE EXCEPTION 'camp_march_failed'; END IF;
  UPDATE public.marches SET origin_x=c.x,origin_y=c.y WHERE id=v_march AND owner_membership_id=p_membership;
  DELETE FROM public.seasonal_field_camps WHERE id=c.id;
  RETURN v_result||jsonb_build_object('sourceCampId',c.id,'originX',c.x,'originY',c.y);
END $$;

CREATE OR REPLACE FUNCTION public.settle_due_field_camp_returns(p_limit integer DEFAULT 100)
RETURNS integer LANGUAGE plpgsql AS $$
DECLARE c public.seasonal_field_camps%ROWTYPE; e record; v_done integer:=0;
BEGIN
  FOR c IN SELECT * FROM public.seasonal_field_camps WHERE returning_at IS NOT NULL AND returning_at<=now()
    ORDER BY returning_at,id LIMIT LEAST(GREATEST(p_limit,1),500) FOR UPDATE SKIP LOCKED LOOP
    FOR e IN SELECT key,value::bigint AS quantity FROM jsonb_each_text(c.troop_manifest) LOOP
      INSERT INTO public.seasonal_troops(membership_id,troop_code,quantity,wounded)
        VALUES(c.membership_id,e.key,e.quantity,0)
        ON CONFLICT(membership_id,troop_code) DO UPDATE SET quantity=seasonal_troops.quantity+EXCLUDED.quantity,updated_at=now();
    END LOOP;
    DELETE FROM public.seasonal_field_camps WHERE id=c.id;
    v_done:=v_done+1;
  END LOOP;
  RETURN v_done;
END $$;

CREATE OR REPLACE FUNCTION public.loot_seasonal_map_site(
  p_membership uuid,p_site uuid,p_troops jsonb,p_request_id text
) RETURNS jsonb LANGUAGE plpgsql AS $$
DECLARE m public.season_memberships%ROWTYPE; s public.seasonal_map_sites%ROWTYPE; e record;
 v_attack numeric:=0; v_defense numeric:=0; v_rate numeric; v_loss bigint; v_wound bigint; v_dead bigint;
 v_loot jsonb:='{}'::jsonb; v_win boolean; v_result jsonb; v_count bigint;
BEGIN
  SELECT * INTO m FROM public.season_memberships WHERE id=p_membership AND is_npc=false FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'active_membership_required'; END IF;
  SELECT * INTO s FROM public.seasonal_map_sites WHERE id=p_site AND season_id=m.season_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'site_not_found'; END IF;
  SELECT result INTO v_result FROM public.seasonal_site_actions WHERE membership_id=p_membership AND request_id=p_request_id;
  IF FOUND THEN RETURN v_result||jsonb_build_object('replayed',true); END IF;
  IF s.cooldown_until IS NOT NULL AND s.cooldown_until>now() THEN RAISE EXCEPTION 'site_cooldown'; END IF;
  IF jsonb_typeof(COALESCE(p_troops,'{}'::jsonb))<>'object' OR p_troops='{}'::jsonb THEN RAISE EXCEPTION 'empty_army'; END IF;
  SELECT COALESCE(sum(value::bigint),0) INTO v_count FROM jsonb_each_text(p_troops);
  IF v_count<1 OR v_count>50000 THEN RAISE EXCEPTION 'invalid_army_size'; END IF;
  FOR e IN SELECT key,value::bigint AS quantity FROM jsonb_each_text(p_troops) LOOP
    IF e.key='spy' OR e.quantity<1 OR NOT EXISTS(SELECT 1 FROM public.troop_catalog WHERE code=e.key) THEN RAISE EXCEPTION 'invalid_troop_manifest'; END IF;
    IF NOT EXISTS(SELECT 1 FROM public.seasonal_troops st WHERE st.membership_id=p_membership AND st.troop_code=e.key AND st.quantity-st.wounded>=e.quantity FOR UPDATE) THEN RAISE EXCEPTION 'insufficient_troops'; END IF;
    SELECT v_attack+e.quantity*tc.attack INTO v_attack FROM public.troop_catalog tc WHERE tc.code=e.key;
  END LOOP;
  FOR e IN SELECT key,value::bigint AS quantity FROM jsonb_each_text(s.garrison) LOOP
    SELECT v_defense+e.quantity*tc.defense INTO v_defense FROM public.troop_catalog tc WHERE tc.code=e.key;
  END LOOP;
  v_win:=v_attack>v_defense*1.02;
  v_rate:=CASE WHEN v_win THEN LEAST(0.35,0.04+0.25*(v_defense/GREATEST(1,v_attack))) ELSE LEAST(0.85,0.45+0.4*(1-LEAST(1,v_attack/GREATEST(1,v_defense)))) END;
  FOR e IN SELECT key,value::bigint AS quantity FROM jsonb_each_text(p_troops) LOOP
    v_loss:=LEAST(e.quantity,round(e.quantity*v_rate)::bigint);
    v_wound:=floor(v_loss*0.30)::bigint; v_dead:=v_loss-v_wound;
    UPDATE public.seasonal_troops SET quantity=GREATEST(0,quantity-v_dead),wounded=LEAST(GREATEST(0,quantity-v_dead),wounded+v_wound),updated_at=now()
      WHERE membership_id=p_membership AND troop_code=e.key;
  END LOOP;
  IF v_win THEN
    v_loot:=s.loot;
    UPDATE public.seasonal_resources SET food=food+COALESCE((v_loot->>'food')::bigint,0),
      wood=wood+COALESCE((v_loot->>'wood')::bigint,0),stone=stone+COALESCE((v_loot->>'stone')::bigint,0),
      iron=iron+COALESCE((v_loot->>'iron')::bigint,0),updated_at=now() WHERE membership_id=p_membership;
    UPDATE public.seasonal_map_sites SET cooldown_until=now()+interval '10 minutes',loots=loots+1,
      level=LEAST(30,level+1),updated_at=now() WHERE id=p_site;
  ELSE
    UPDATE public.seasonal_map_sites SET cooldown_until=now()+interval '3 minutes',updated_at=now() WHERE id=p_site;
  END IF;
  v_result:=jsonb_build_object('siteId',p_site,'win',v_win,'attackPower',round(v_attack),'defensePower',round(v_defense),
    'lossRate',v_rate,'loot',v_loot,'cooldownUntil',CASE WHEN v_win THEN now()+interval '10 minutes' ELSE now()+interval '3 minutes' END);
  INSERT INTO public.seasonal_site_actions(season_id,membership_id,site_id,request_id,result)
    VALUES(m.season_id,p_membership,p_site,p_request_id,v_result);
  RETURN v_result;
END $$;

-- Extend the existing server progression with live field data without changing existing event counters.
ALTER FUNCTION public.get_seasonal_progress(uuid) RENAME TO get_seasonal_progress_base;
CREATE FUNCTION public.get_seasonal_progress(p_membership uuid)
RETURNS jsonb LANGUAGE sql STABLE AS $$
  SELECT COALESCE(public.get_seasonal_progress_base(p_membership),'{}'::jsonb) ||
    jsonb_build_object(
      'sites',(SELECT count(*)::bigint FROM public.seasonal_site_actions WHERE membership_id=p_membership),
      'campCount',(SELECT count(*)::bigint FROM public.seasonal_field_camps WHERE membership_id=p_membership AND returning_at IS NULL)
    )
$$;

COMMIT;
