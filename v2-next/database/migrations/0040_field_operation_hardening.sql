-- Harden field deployments: server-side commander reservation, march slots, energy and durable idempotency.
BEGIN;

CREATE TABLE IF NOT EXISTS public.seasonal_field_camp_actions (
  id bigserial PRIMARY KEY,
  membership_id uuid NOT NULL REFERENCES public.season_memberships(id) ON DELETE CASCADE,
  request_id text NOT NULL,
  request_hash text NOT NULL,
  response jsonb NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE(membership_id,request_id)
);

INSERT INTO public.seasonal_field_camp_actions(membership_id,request_id,request_hash,response,created_at)
SELECT membership_id,request_id,
  md5(concat_ws('|',x::text,y::text,camp_kind,troop_manifest::text,COALESCE(commander_code,''))),
  jsonb_build_object('campId',id,'x',x,'y',y,'kind',camp_kind,'status',status,
    'arrivesAt',arrives_at,'replayed',true),created_at
FROM public.seasonal_field_camps
ON CONFLICT(membership_id,request_id) DO NOTHING;

ALTER FUNCTION public.deploy_seasonal_field_camp(uuid,integer,integer,jsonb,text,text,text)
  RENAME TO deploy_seasonal_field_camp_unmetered;

CREATE FUNCTION public.deploy_seasonal_field_camp(
  p_membership uuid,p_x integer,p_y integer,p_troops jsonb,p_commander text,p_kind text,p_request_id text
) RETURNS jsonb LANGUAGE plpgsql AS $$
DECLARE
  m public.season_memberships%ROWTYPE;
  v_hash text;
  v_old_hash text;
  v_old_response jsonb;
  v_result jsonb;
  v_commander_level integer:=1;
  v_energy_bonus integer:=0;
  v_energy_cost integer:=5;
  v_energy integer;
  v_active_marches integer;
  v_max_marches integer;
BEGIN
  IF p_request_id IS NULL OR p_request_id !~ '^[A-Za-z0-9:_-]{8,128}$' THEN
    RAISE EXCEPTION 'invalid_idempotency_key';
  END IF;
  v_hash:=md5(concat_ws('|',p_x::text,p_y::text,p_kind,COALESCE(p_troops,'{}'::jsonb)::text,COALESCE(p_commander,'')));

  SELECT * INTO m FROM public.season_memberships
    WHERE id=p_membership AND is_npc=false FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'active_membership_required'; END IF;

  SELECT request_hash,response INTO v_old_hash,v_old_response
    FROM public.seasonal_field_camp_actions
    WHERE membership_id=p_membership AND request_id=p_request_id FOR UPDATE;
  IF FOUND THEN
    IF v_old_hash IS DISTINCT FROM v_hash THEN RAISE EXCEPTION 'idempotency_key_reused'; END IF;
    RETURN v_old_response||jsonb_build_object('replayed',true);
  END IF;

  IF p_kind NOT IN ('camp','field') THEN RAISE EXCEPTION 'invalid_field_position'; END IF;
  IF p_kind='camp' AND p_commander IS NULL THEN RAISE EXCEPTION 'commander_required_for_camp'; END IF;
  IF p_commander IS NOT NULL THEN
    SELECT sc.level,cc.energy_bonus INTO v_commander_level,v_energy_bonus
    FROM public.seasonal_commanders sc
    JOIN public.commander_catalog cc ON cc.code=sc.commander_code
    WHERE sc.membership_id=p_membership AND sc.commander_code=p_commander
      AND sc.is_unlocked=true AND cc.enabled;
    IF NOT FOUND THEN RAISE EXCEPTION 'commander_not_unlocked'; END IF;
    IF EXISTS(
      SELECT 1 FROM public.seasonal_field_camps c
      WHERE c.membership_id=p_membership AND c.commander_code=p_commander
        AND c.status IN ('deploying','active')
    ) OR EXISTS(
      SELECT 1 FROM public.marches mm
      WHERE mm.owner_membership_id=p_membership AND mm.commander_code=p_commander
        AND mm.status IN ('marching','returning')
    ) THEN RAISE EXCEPTION 'commander_busy'; END IF;
  END IF;

  SELECT 1+floor(COALESCE((SELECT level FROM public.seasonal_buildings
    WHERE membership_id=p_membership AND building_code='muster'),1)::numeric/3)::integer
    INTO v_max_marches;
  SELECT count(*)::integer INTO v_active_marches FROM public.marches
    WHERE owner_membership_id=p_membership AND status IN ('marching','returning');
  IF v_active_marches>=v_max_marches THEN RAISE EXCEPTION 'march_limit_reached'; END IF;

  v_energy_cost:=GREATEST(2,5-COALESCE(v_energy_bonus,0)*
    CASE WHEN COALESCE(v_commander_level,1)>=6 THEN 2 ELSE 1 END);
  INSERT INTO public.seasonal_energy(membership_id,energy,energy_day)
    VALUES(p_membership,100,current_date)
    ON CONFLICT(membership_id) DO UPDATE SET
      energy=CASE WHEN seasonal_energy.energy_day<current_date THEN 100 ELSE seasonal_energy.energy END,
      energy_day=current_date,updated_at=now();
  SELECT energy INTO v_energy FROM public.seasonal_energy
    WHERE membership_id=p_membership FOR UPDATE;
  IF v_energy<v_energy_cost THEN RAISE EXCEPTION 'insufficient_energy'; END IF;
  UPDATE public.seasonal_energy SET energy=energy-v_energy_cost,updated_at=now()
    WHERE membership_id=p_membership;

  v_result:=public.deploy_seasonal_field_camp_unmetered(
    p_membership,p_x,p_y,p_troops,p_commander,p_kind,p_request_id
  );
  INSERT INTO public.seasonal_field_camp_actions(membership_id,request_id,request_hash,response)
    VALUES(p_membership,p_request_id,v_hash,v_result);
  RETURN v_result;
END $$;

COMMIT;
