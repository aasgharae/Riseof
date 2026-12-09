-- Server-authoritative energy cost and durable idempotency for cave/treasure raids.
BEGIN;

ALTER TABLE public.seasonal_site_actions
  ADD COLUMN IF NOT EXISTS request_hash text;

UPDATE public.seasonal_site_actions
SET request_hash='legacy:'||request_id
WHERE request_hash IS NULL;

ALTER FUNCTION public.loot_seasonal_map_site(uuid,uuid,jsonb,text)
  RENAME TO loot_seasonal_map_site_unmetered;

CREATE FUNCTION public.loot_seasonal_map_site(
  p_membership uuid,p_site uuid,p_troops jsonb,p_request_id text
) RETURNS jsonb LANGUAGE plpgsql AS $$
DECLARE
  m public.season_memberships%ROWTYPE;
  v_hash text;
  v_old_hash text;
  v_old_result jsonb;
  v_energy integer;
  v_result jsonb;
BEGIN
  IF p_request_id IS NULL OR p_request_id !~ '^[A-Za-z0-9:_-]{8,128}$' THEN
    RAISE EXCEPTION 'invalid_idempotency_key';
  END IF;
  v_hash:=md5(concat_ws('|',p_site::text,COALESCE(p_troops,'{}'::jsonb)::text));

  SELECT * INTO m FROM public.season_memberships
    WHERE id=p_membership AND is_npc=false FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'active_membership_required'; END IF;

  SELECT request_hash,result INTO v_old_hash,v_old_result
    FROM public.seasonal_site_actions
    WHERE membership_id=p_membership AND request_id=p_request_id FOR UPDATE;
  IF FOUND THEN
    IF v_old_hash NOT LIKE 'legacy:%' AND v_old_hash IS DISTINCT FROM v_hash THEN
      RAISE EXCEPTION 'idempotency_key_reused';
    END IF;
    RETURN v_old_result||jsonb_build_object('replayed',true);
  END IF;

  INSERT INTO public.seasonal_energy(membership_id,energy,energy_day)
    VALUES(p_membership,100,current_date)
    ON CONFLICT(membership_id) DO UPDATE SET
      energy=CASE WHEN seasonal_energy.energy_day<current_date THEN 100 ELSE seasonal_energy.energy END,
      energy_day=current_date,updated_at=now();
  SELECT energy INTO v_energy FROM public.seasonal_energy
    WHERE membership_id=p_membership FOR UPDATE;
  IF v_energy<5 THEN RAISE EXCEPTION 'insufficient_energy'; END IF;
  UPDATE public.seasonal_energy SET energy=energy-5,updated_at=now()
    WHERE membership_id=p_membership;

  v_result:=public.loot_seasonal_map_site_unmetered(
    p_membership,p_site,p_troops,p_request_id
  );
  UPDATE public.seasonal_site_actions SET request_hash=v_hash
    WHERE membership_id=p_membership AND request_id=p_request_id;
  RETURN v_result;
END $$;

COMMIT;
