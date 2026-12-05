-- RISE resource economy hardening and server-authoritative resource shop.
-- Resource production is settled from trusted server timestamps and stored building levels.
CREATE OR REPLACE FUNCTION rise_settle_resources(
  p_user_id uuid,
  p_world_slug text
) RETURNS jsonb LANGUAGE plpgsql AS $$
DECLARE
  v_player players%ROWTYPE;
  v_state jsonb;
  v_resources jsonb;
  v_buildings jsonb;
  v_now timestamptz := now();
  v_last timestamptz;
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

  -- lastTickAt is now server-owned. Invalid legacy values safely fall back to player creation.
  v_last:=CASE
    WHEN COALESCE(v_state->>'lastTickAt','') ~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}T'
      THEN (v_state->>'lastTickAt')::timestamptz
    ELSE v_player.created_at
  END;
  -- Keep the established 30-day offline accrual ceiling; never accrue negative/future time.
  v_elapsed:=GREATEST(0,LEAST(2592000,EXTRACT(EPOCH FROM (v_now-v_last))));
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
  v_state:=jsonb_set(v_state,'{lastTickAt}',to_jsonb(v_now::text),true);
  UPDATE players SET state=v_state,last_active_at=v_now WHERE id=v_player.id;
  RETURN v_state;
END;
$$;

CREATE TABLE IF NOT EXISTS resource_shop_receipts (
  player_id uuid NOT NULL REFERENCES players(id) ON DELETE CASCADE,
  request_id uuid NOT NULL,
  resource text NOT NULL CHECK (resource IN ('food','wood','stone','iron')),
  amount bigint NOT NULL CHECK (amount>0),
  price bigint NOT NULL CHECK (price>0),
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY(player_id,request_id)
);
CREATE INDEX IF NOT EXISTS idx_resource_shop_receipts_player ON resource_shop_receipts(player_id,created_at DESC);

CREATE OR REPLACE FUNCTION rise_buy_resource_pack(
  p_user_id uuid,
  p_world_slug text,
  p_request_id uuid,
  p_resource text,
  p_amount bigint
) RETURNS jsonb LANGUAGE plpgsql AS $$
DECLARE
  v_player players%ROWTYPE;
  v_receipt resource_shop_receipts%ROWTYPE;
  v_price bigint;
  v_gold bigint;
  v_state jsonb;
  v_resources jsonb;
BEGIN
  v_price:=CASE p_resource
    WHEN 'food' THEN CASE p_amount WHEN 50000 THEN 80 WHEN 150000 THEN 210 WHEN 500000 THEN 600 END
    WHEN 'wood' THEN CASE p_amount WHEN 50000 THEN 90 WHEN 150000 THEN 240 WHEN 500000 THEN 680 END
    WHEN 'stone' THEN CASE p_amount WHEN 50000 THEN 110 WHEN 150000 THEN 290 WHEN 500000 THEN 820 END
    WHEN 'iron' THEN CASE p_amount WHEN 50000 THEN 130 WHEN 150000 THEN 340 WHEN 500000 THEN 960 END
  END;
  IF v_price IS NULL THEN RETURN jsonb_build_object('ok',false,'error','invalid_resource_pack'); END IF;

  SELECT p.* INTO v_player FROM players p JOIN worlds w ON w.id=p.world_id
  WHERE p.user_id=p_user_id AND w.slug=p_world_slug AND w.status='active'
  FOR UPDATE OF p;
  IF NOT FOUND THEN RAISE EXCEPTION 'player_not_found_in_world'; END IF;

  SELECT * INTO v_receipt FROM resource_shop_receipts
  WHERE player_id=v_player.id AND request_id=p_request_id;
  IF FOUND THEN
    SELECT gold INTO v_gold FROM wallets WHERE player_id=v_player.id;
    RETURN jsonb_build_object('ok',true,'replayed',true,'gold',COALESCE(v_gold,0),
      'resources',COALESCE(v_player.state->'resources','{}'::jsonb),'state',v_player.state,
      'resource',v_receipt.resource,'amount',v_receipt.amount,'price',v_receipt.price);
  END IF;

  v_state:=rise_settle_resources(p_user_id,p_world_slug);
  v_resources:=COALESCE(v_state->'resources','{}'::jsonb);
  SELECT gold INTO v_gold FROM wallets WHERE player_id=v_player.id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'wallet_not_found'; END IF;
  IF v_gold<v_price THEN RETURN jsonb_build_object('ok',false,'error','insufficient_gold','gold',v_gold); END IF;

  v_resources:=jsonb_set(v_resources,ARRAY[p_resource],
    to_jsonb(COALESCE((v_resources->>p_resource)::numeric,0)+p_amount),true);
  v_state:=jsonb_set(v_state,'{resources}',v_resources,true);
  UPDATE players SET state=v_state WHERE id=v_player.id;
  UPDATE wallets SET gold=gold-v_price,updated_at=now()
  WHERE player_id=v_player.id RETURNING gold INTO v_gold;
  INSERT INTO gold_ledger(player_id,delta,balance_after,reason,reference_id)
  VALUES(v_player.id,-v_price,v_gold,'resource_shop','resource-shop:'||p_request_id::text);
  INSERT INTO resource_shop_receipts(player_id,request_id,resource,amount,price)
  VALUES(v_player.id,p_request_id,p_resource,p_amount,v_price);

  RETURN jsonb_build_object('ok',true,'replayed',false,'resource',p_resource,'amount',p_amount,
    'price',v_price,'gold',v_gold,'resources',v_resources,'state',v_state);
END;
$$;
