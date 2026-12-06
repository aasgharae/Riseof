ALTER TABLE seasons ADD CONSTRAINT season_duration_45_days CHECK(ends_at=starts_at+interval '45 days');
INSERT INTO seasons(world_id,season_number,status,starts_at,ends_at)
SELECT id,1,'active',date_trunc('second',now()),date_trunc('second',now())+interval '45 days'
FROM worlds WHERE slug='main'
ON CONFLICT(world_id,season_number) DO NOTHING;

-- All permanent gold credits/spends go through this atomic, idempotent ledger operation.
CREATE OR REPLACE FUNCTION change_account_gold(
 p_account_id uuid,p_delta bigint,p_reason text,p_reference_key text
) RETURNS TABLE(new_balance bigint,applied_delta bigint)
LANGUAGE plpgsql AS $$
DECLARE v_balance bigint; v_existing gold_ledger%ROWTYPE;
BEGIN
 IF p_delta=0 OR length(trim(p_reason))=0 OR length(trim(p_reference_key))=0 THEN
   RAISE EXCEPTION 'invalid_gold_operation';
 END IF;
 SELECT balance INTO v_balance FROM account_wallets WHERE account_id=p_account_id FOR UPDATE;
 IF NOT FOUND THEN RAISE EXCEPTION 'wallet_not_found'; END IF;
 SELECT * INTO v_existing FROM gold_ledger WHERE account_id=p_account_id AND reference_key=p_reference_key;
 IF FOUND THEN
   IF v_existing.delta<>p_delta OR v_existing.reason<>p_reason THEN RAISE EXCEPTION 'gold_idempotency_conflict'; END IF;
   RETURN QUERY SELECT v_existing.balance_after,0::bigint; RETURN;
 END IF;
 IF v_balance+p_delta<0 THEN RAISE EXCEPTION 'insufficient_gold'; END IF;
 UPDATE account_wallets SET balance=balance+p_delta,updated_at=now()
 WHERE account_id=p_account_id RETURNING balance INTO v_balance;
 INSERT INTO gold_ledger(account_id,delta,balance_after,reason,reference_key)
 VALUES(p_account_id,p_delta,v_balance,p_reason,p_reference_key);
 RETURN QUERY SELECT v_balance,p_delta;
END $$;

CREATE INDEX accounts_directory_name ON accounts(first_name,username,id);
CREATE INDEX conversations_updated_newest ON direct_conversations(updated_at DESC,id DESC);
