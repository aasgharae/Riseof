CREATE FUNCTION process_season_item_transfers(p_season uuid)
RETURNS integer LANGUAGE plpgsql AS $$
DECLARE r record;v_outcome text;v_gold bigint;v_count integer:=0;
BEGIN
 IF NOT EXISTS(SELECT 1 FROM seasons WHERE id=p_season) THEN RAISE EXCEPTION 'season_not_found';END IF;
 FOR r IN
  SELECT sm.account_id,si.item_code,si.quantity,d.transfer_policy,d.metadata
  FROM season_inventory si
  JOIN season_memberships sm ON sm.id=si.membership_id
  JOIN item_definitions d ON d.code=si.item_code
  WHERE sm.season_id=p_season AND d.scope='seasonal'
  ORDER BY sm.account_id,si.item_code
 LOOP
  IF EXISTS(SELECT 1 FROM season_item_transfers t
    WHERE t.account_id=r.account_id AND t.from_season_id=p_season AND t.item_code=r.item_code) THEN
   CONTINUE;
  END IF;
  CASE r.transfer_policy
   WHEN 'keep_permanent' THEN v_outcome:='permanent';
   WHEN 'convert' THEN v_outcome:='converted';
   WHEN 'expire' THEN v_outcome:='expired';
   ELSE v_outcome:='discarded';
  END CASE;
  -- Record the policy decision first. The permanent-inventory trigger requires this proof.
  INSERT INTO season_item_transfers(account_id,from_season_id,item_code,policy,outcome,quantity)
  VALUES(r.account_id,p_season,r.item_code,r.transfer_policy,v_outcome,r.quantity)
  ON CONFLICT(account_id,from_season_id,item_code) DO NOTHING;
  IF v_outcome='permanent' THEN
   INSERT INTO account_inventory(account_id,item_code,quantity)
   VALUES(r.account_id,r.item_code,r.quantity)
   ON CONFLICT(account_id,item_code) DO UPDATE SET quantity=account_inventory.quantity+EXCLUDED.quantity;
  ELSIF v_outcome='converted' THEN
   v_gold:=GREATEST(0,COALESCE(NULLIF(r.metadata->>'convertGold','')::bigint,0));
   IF v_gold>0 THEN
    PERFORM change_account_gold(r.account_id,v_gold,'season_item_conversion',
      'season-item-convert:'||p_season::text||':'||r.item_code);
   END IF;
  END IF;
  v_count:=v_count+1;
 END LOOP;
 RETURN v_count;
END $$;

CREATE FUNCTION expire_event_inventory(p_limit integer DEFAULT 1000)
RETURNS integer LANGUAGE plpgsql AS $$
DECLARE v_count integer;
BEGIN
 WITH expired AS (
  SELECT account_id,item_code FROM account_event_inventory
  WHERE expires_at<=now() ORDER BY expires_at LIMIT LEAST(GREATEST(p_limit,1),5000)
  FOR UPDATE SKIP LOCKED
 ), deleted AS (
  DELETE FROM account_event_inventory ai USING expired e
  WHERE ai.account_id=e.account_id AND ai.item_code=e.item_code RETURNING 1
 )
 SELECT count(*) INTO v_count FROM deleted;
 RETURN v_count;
END $$;

CREATE INDEX account_event_inventory_expiry ON account_event_inventory(expires_at);
