-- Server-timed field deployment and recall. Troops stay reserved until arrival/return.
BEGIN;

ALTER TABLE public.seasonal_field_camps
  ADD COLUMN IF NOT EXISTS status text NOT NULL DEFAULT 'active',
  ADD COLUMN IF NOT EXISTS arrives_at timestamptz NOT NULL DEFAULT now();
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname='seasonal_field_camps_status_check') THEN
    ALTER TABLE public.seasonal_field_camps ADD CONSTRAINT seasonal_field_camps_status_check
      CHECK(status IN ('deploying','active','returning'));
  END IF;
END $$;
CREATE INDEX IF NOT EXISTS seasonal_field_camps_arrival_idx
  ON public.seasonal_field_camps(arrives_at) WHERE status='deploying';

CREATE OR REPLACE FUNCTION public.deploy_seasonal_field_camp(
  p_membership uuid,p_x integer,p_y integer,p_troops jsonb,p_commander text,p_kind text,p_request_id text
) RETURNS jsonb LANGUAGE plpgsql AS $$
DECLARE m public.season_memberships%ROWTYPE; v_count bigint; v_max integer; e record;
 v_existing public.seasonal_field_camps%ROWTYPE; v_id uuid; v_distance numeric; v_duration integer;
BEGIN
  SELECT * INTO m FROM public.season_memberships WHERE id=p_membership AND is_npc=false FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'active_membership_required'; END IF;
  IF p_kind NOT IN ('camp','field') OR p_x NOT BETWEEN 3 AND 797 OR p_y NOT BETWEEN 3 AND 557 THEN RAISE EXCEPTION 'invalid_field_position'; END IF;
  IF p_request_id IS NULL OR length(p_request_id)<8 OR length(p_request_id)>128 THEN RAISE EXCEPTION 'invalid_idempotency_key'; END IF;
  SELECT * INTO v_existing FROM public.seasonal_field_camps WHERE membership_id=p_membership AND request_id=p_request_id;
  IF FOUND THEN RETURN jsonb_build_object('campId',v_existing.id,'x',v_existing.x,'y',v_existing.y,'kind',v_existing.camp_kind,
    'status',v_existing.status,'arrivesAt',v_existing.arrives_at,'replayed',true); END IF;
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
  IF (SELECT count(*) FROM public.seasonal_field_camps WHERE membership_id=p_membership AND status IN ('deploying','active'))>=COALESCE(v_max,1) THEN RAISE EXCEPTION 'camp_limit_reached'; END IF;
  IF sqrt(power(m.x-p_x,2)+power(m.y-p_y,2))<6 THEN RAISE EXCEPTION 'camp_too_close_to_home'; END IF;
  IF EXISTS(SELECT 1 FROM public.season_memberships sm WHERE sm.season_id=m.season_id AND sm.is_npc=false AND sm.id<>p_membership
    AND sqrt(power(sm.x-p_x,2)+power(sm.y-p_y,2))<6) THEN RAISE EXCEPTION 'camp_too_close_to_player'; END IF;
  IF EXISTS(SELECT 1 FROM public.npc_settlements n WHERE n.season_id=m.season_id AND sqrt(power(n.x-p_x,2)+power(n.y-p_y,2))<4) THEN RAISE EXCEPTION 'camp_too_close_to_settlement'; END IF;
  IF EXISTS(SELECT 1 FROM public.seasonal_map_sites s WHERE s.season_id=m.season_id AND sqrt(power(s.x-p_x,2)+power(s.y-p_y,2))<4) THEN RAISE EXCEPTION 'camp_too_close_to_site'; END IF;
  IF EXISTS(SELECT 1 FROM public.seasonal_field_camps c WHERE c.season_id=m.season_id AND c.status IN ('deploying','active') AND sqrt(power(c.x-p_x,2)+power(c.y-p_y,2))<6) THEN RAISE EXCEPTION 'camp_too_close_to_camp'; END IF;
  FOR e IN SELECT key,value::bigint AS quantity FROM jsonb_each_text(p_troops) LOOP
    UPDATE public.seasonal_troops SET quantity=quantity-e.quantity,updated_at=now()
      WHERE membership_id=p_membership AND troop_code=e.key;
  END LOOP;
  v_distance:=sqrt(power(m.x-p_x,2)+power(m.y-p_y,2));
  v_duration:=GREATEST(20,LEAST(3600,ceil(v_distance*2)::integer));
  INSERT INTO public.seasonal_field_camps(season_id,membership_id,x,y,camp_kind,troop_manifest,commander_code,request_id,status,arrives_at)
    VALUES(m.season_id,p_membership,p_x,p_y,p_kind,p_troops,p_commander,p_request_id,'deploying',now()+make_interval(secs=>v_duration))
    RETURNING id INTO v_id;
  RETURN jsonb_build_object('campId',v_id,'x',p_x,'y',p_y,'kind',p_kind,'troops',p_troops,'status','deploying',
    'durationSeconds',v_duration,'arrivesAt',now()+make_interval(secs=>v_duration));
END $$;

CREATE OR REPLACE FUNCTION public.recall_seasonal_field_camp(p_membership uuid,p_camp uuid)
RETURNS jsonb LANGUAGE plpgsql AS $$
DECLARE c public.seasonal_field_camps%ROWTYPE; m public.season_memberships%ROWTYPE; v_distance numeric; v_duration integer;
BEGIN
  SELECT * INTO c FROM public.seasonal_field_camps WHERE id=p_camp AND membership_id=p_membership FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'camp_not_found'; END IF;
  IF c.status='returning' THEN RETURN jsonb_build_object('campId',c.id,'status','returning','returnsAt',c.returning_at); END IF;
  SELECT * INTO m FROM public.season_memberships WHERE id=p_membership;
  v_distance:=sqrt(power(m.x-c.x,2)+power(m.y-c.y,2));
  v_duration:=GREATEST(20,LEAST(3600,ceil(v_distance*2)::integer));
  UPDATE public.seasonal_field_camps SET status='returning',returning_at=now()+make_interval(secs=>v_duration)
    WHERE id=c.id;
  RETURN jsonb_build_object('campId',c.id,'status','returning','durationSeconds',v_duration,
    'returnsAt',now()+make_interval(secs=>v_duration));
END $$;

CREATE OR REPLACE FUNCTION public.dispatch_march_from_camp(
  p_membership uuid,p_camp uuid,p_target_membership uuid,p_target_npc uuid,p_commander text,p_request_id text
) RETURNS jsonb LANGUAGE plpgsql AS $$
DECLARE c public.seasonal_field_camps%ROWTYPE; v_result jsonb; v_march uuid; e record;
BEGIN
  SELECT * INTO c FROM public.seasonal_field_camps
    WHERE id=p_camp AND membership_id=p_membership AND status='active' AND arrives_at<=now()
    FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'camp_not_ready'; END IF;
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
  UPDATE public.seasonal_field_camps SET status='active'
    WHERE status='deploying' AND arrives_at<=now();
  FOR c IN SELECT * FROM public.seasonal_field_camps
    WHERE status='returning' AND returning_at IS NOT NULL AND returning_at<=now()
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

COMMIT;
