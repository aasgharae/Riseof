-- Idempotent, server-authoritative gold spending.
CREATE TABLE IF NOT EXISTS gold_spend_receipts (
  player_id uuid NOT NULL REFERENCES players(id) ON DELETE CASCADE,
  request_id uuid NOT NULL,
  amount bigint NOT NULL CHECK (amount > 0),
  reason text NOT NULL,
  balance_after bigint NOT NULL CHECK (balance_after >= 0),
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY(player_id,request_id)
);

CREATE OR REPLACE FUNCTION rise_spend_gold(
  p_user_id uuid,
  p_world_slug text,
  p_request_id uuid,
  p_amount bigint,
  p_reason text
) RETURNS jsonb LANGUAGE plpgsql AS $$
DECLARE
  v_player_id uuid;
  v_balance bigint;
  v_receipt gold_spend_receipts%ROWTYPE;
BEGIN
  IF p_amount IS NULL OR p_amount < 1 OR p_amount > 100000000 THEN
    RAISE EXCEPTION 'invalid_gold_amount';
  END IF;
  IF p_reason NOT IN ('speed_up','speed_all','instant_train','finish_training',
                      'finish_heal','march_speed','profile_frame','clan_shop') THEN
    RAISE EXCEPTION 'invalid_gold_reason';
  END IF;

  SELECT p.id INTO v_player_id
  FROM players p JOIN worlds w ON w.id=p.world_id
  WHERE p.user_id=p_user_id AND w.slug=p_world_slug AND w.status='active'
  FOR UPDATE OF p;
  IF NOT FOUND THEN RAISE EXCEPTION 'player_not_found_in_world'; END IF;

  SELECT * INTO v_receipt FROM gold_spend_receipts
  WHERE player_id=v_player_id AND request_id=p_request_id;
  IF FOUND THEN
    SELECT gold INTO v_balance FROM wallets WHERE player_id=v_player_id;
    RETURN jsonb_build_object('ok',true,'gold',COALESCE(v_balance,0),'replayed',true);
  END IF;

  SELECT gold INTO v_balance FROM wallets WHERE player_id=v_player_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'wallet_not_found'; END IF;
  IF v_balance < p_amount THEN
    RETURN jsonb_build_object('ok',false,'error','insufficient_gold','gold',v_balance);
  END IF;

  UPDATE wallets SET gold=gold-p_amount,updated_at=now()
  WHERE player_id=v_player_id RETURNING gold INTO v_balance;

  INSERT INTO gold_ledger(player_id,delta,balance_after,reason,reference_id)
  VALUES(v_player_id,-p_amount,v_balance,p_reason,'spend:'||p_request_id::text);

  INSERT INTO gold_spend_receipts(player_id,request_id,amount,reason,balance_after)
  VALUES(v_player_id,p_request_id,p_amount,p_reason,v_balance);

  RETURN jsonb_build_object('ok',true,'gold',v_balance,'replayed',false);
END;
$$;
