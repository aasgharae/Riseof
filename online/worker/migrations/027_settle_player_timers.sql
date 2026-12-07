-- Settle completed building upgrades and troop queues whenever the player snapshot is read.
-- This keeps timed progression server-authoritative without creating command receipts.
CREATE OR REPLACE FUNCTION rise_settle_player_timers(
  p_user_id uuid,
  p_world_slug text
) RETURNS jsonb LANGUAGE plpgsql AS $$
DECLARE
  v_player_id uuid;
  v_state jsonb;
  v_buildings jsonb;
  v_upgrades jsonb;
  v_training jsonb;
  v_item jsonb;
  v_queue jsonb;
  v_existing jsonb;
  v_bar text;
  v_tid text;
  v_count integer;
  v_now timestamptz := now();
  v_changed boolean := false;
BEGIN
  SELECT p.id, p.state INTO v_player_id, v_state
  FROM players p
  JOIN worlds w ON w.id = p.world_id
  WHERE p.user_id = p_user_id
    AND w.slug = p_world_slug
    AND w.status = 'active'
  FOR UPDATE OF p;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'player_not_found_in_world';
  END IF;

  v_state := COALESCE(v_state, '{}'::jsonb);
  v_state := jsonb_set(v_state, '{troops}', COALESCE(v_state->'troops', '{}'::jsonb), true);
  v_buildings := COALESCE(v_state->'buildings', '[]'::jsonb);
  v_upgrades := COALESCE(v_state->'upgrades', '[]'::jsonb);
  v_training := COALESCE(v_state->'training', '{}'::jsonb);

  -- Complete due upgrades exactly once while holding the player's row lock.
  v_existing := '[]'::jsonb;
  FOR v_item IN SELECT x.value FROM jsonb_array_elements(v_upgrades) AS x(value) LOOP
    IF COALESCE(NULLIF(v_item->>'finishAt', '')::timestamptz,
                v_now + interval '100 years') <= v_now THEN
      v_buildings := (
        SELECT COALESCE(jsonb_agg(
          CASE WHEN b->>'id' = v_item->>'id'
            THEN jsonb_set(b, '{level}', to_jsonb(COALESCE((b->>'level')::int, 1) + 1), true)
            ELSE b
          END
        ), '[]'::jsonb)
        FROM jsonb_array_elements(v_buildings) AS x(b)
      );
      v_changed := true;
    ELSE
      v_existing := v_existing || jsonb_build_array(v_item);
    END IF;
  END LOOP;
  v_upgrades := v_existing;

  -- Deliver every completed item at the head of each barracks queue.
  FOR v_bar, v_queue IN SELECT key, value FROM jsonb_each(v_training) LOOP
    IF jsonb_typeof(v_queue) = 'array' THEN
      WHILE jsonb_array_length(v_queue) > 0 LOOP
        v_item := v_queue->0;
        EXIT WHEN COALESCE(NULLIF(v_item->>'finishAt', '')::timestamptz,
                           v_now + interval '100 years') > v_now;
        v_tid := v_item->>'tid';
        v_count := COALESCE((v_item->>'count')::int, 0);
        IF v_tid IS NOT NULL AND v_count > 0 THEN
          v_state := jsonb_set(
            v_state,
            ARRAY['troops', v_tid],
            to_jsonb(COALESCE((v_state#>>ARRAY['troops', v_tid])::int, 0) + v_count),
            true
          );
        END IF;
        v_queue := v_queue - 0;
        v_changed := true;
      END LOOP;
      v_training := jsonb_set(v_training, ARRAY[v_bar], v_queue, true);
    END IF;
  END LOOP;

  IF v_changed THEN
    v_state := jsonb_set(v_state, '{buildings}', v_buildings, true);
    v_state := jsonb_set(v_state, '{upgrades}', v_upgrades, true);
    v_state := jsonb_set(v_state, '{training}', v_training, true);
    UPDATE players SET state = v_state, last_active_at = now()
    WHERE id = v_player_id;
  END IF;

  RETURN v_state;
END;
$$;
