-- Prevent retroactive resource grants for legacy players without a server production timestamp.
-- Preserve sub-second production remainder across frequent settlements.
CREATE OR REPLACE FUNCTION rise_settle_resources(
  p_user_id uuid,
  p_world_slug text
) RETURNS jsonb LANGUAGE plpgsql AS $$
DECLARE
  v_player players%ROWTYPE;
  v_state jsonb;
  v_resources jsonb;
  v_buildings jsonb;
  v_now timestamptz := clock_timestamp();
  v_last timestamptz;
  v_raw_elapsed numeric;
  v_elapsed numeric;
  v_delta jsonb;
  v_key text;
BEGIN
  SELECT p.* INTO v_player
  FROM players p JOIN worlds w ON w.id=p.world_id
  WHERE p.user_id=p_user_id AND w.slug=p_world_slug AND w.status='active'
  FOR UPDATE OF p;
  IF NOT FOUND THEN RAISE EXCEPTION 'player_not_found_in_world'; END IF;

  v_state:=COALESCE(v_player.state,'{}'::jsonb);
  v_resources:=COALESCE(v_state->'resources','{}'::jsonb);
  v_buildings:=COALESCE(v_state->'buildings','[]'::jsonb);

  -- A missing/invalid timestamp means resource production has not been initialized.
  -- Start from now; never pay production for time before this economy was enabled.
  v_last:=v_now;
  IF COALESCE(v_state->>'lastTickAt','') ~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}T' THEN
    BEGIN
      v_last:=(v_state->>'lastTickAt')::timestamptz;
    EXCEPTION WHEN others THEN
      v_last:=v_now;
    END;
  END IF;

  v_raw_elapsed:=EXTRACT(EPOCH FROM (v_now-v_last));
  -- Keep the established 30-day offline ceiling; future timestamps accrue nothing
  -- and are normalized to server time. Work in whole seconds but retain the
  -- fractional remainder by advancing lastTickAt only by settled whole seconds.
  v_elapsed:=floor(GREATEST(0,LEAST(2592000,v_raw_elapsed)));
  v_delta:=jsonb_build_object(
    'food',floor(v_elapsed*COALESCE((SELECT sum((b->>'level')::numeric*10) FROM jsonb_array_elements(v_buildings) AS x(b) WHERE b->>'type'='farm'),0)),
    'wood',floor(v_elapsed*COALESCE((SELECT sum((b->>'level')::numeric*8) FROM jsonb_array_elements(v_buildings) AS x(b) WHERE b->>'type'='lumber'),0)),
    'stone',floor(v_elapsed*COALESCE((SELECT sum((b->>'level')::numeric*6) FROM jsonb_array_elements(v_buildings) AS x(b) WHERE b->>'type'='quarry'),0)),
    'iron',floor(v_elapsed*COALESCE((SELECT sum((b->>'level')::numeric*4) FROM jsonb_array_elements(v_buildings) AS x(b) WHERE b->>'type'='ironmine'),0))
  );
  FOREACH v_key IN ARRAY ARRAY['food','wood','stone','iron'] LOOP
    v_resources:=jsonb_set(v_resources,ARRAY[v_key],
      to_jsonb(GREATEST(0,COALESCE((v_resources->>v_key)::numeric,0)+COALESCE((v_delta->>v_key)::numeric,0))),true);
  END LOOP;
  v_state:=jsonb_set(v_state,'{resources}',v_resources,true);
  IF v_raw_elapsed<0 OR v_raw_elapsed>=2592000 THEN
    v_state:=jsonb_set(v_state,'{lastTickAt}',to_jsonb(v_now::text),true);
  ELSE
    v_state:=jsonb_set(v_state,'{lastTickAt}',to_jsonb((v_last+(v_elapsed*interval '1 second'))::text),true);
  END IF;
  UPDATE players SET state=v_state,last_active_at=v_now WHERE id=v_player.id;
  RETURN v_state;
END;
$$;
