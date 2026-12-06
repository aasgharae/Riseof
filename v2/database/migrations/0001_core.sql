CREATE EXTENSION IF NOT EXISTS pgcrypto;
CREATE TABLE accounts (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(), telegram_id text NOT NULL UNIQUE,
 first_name text NOT NULL, last_name text, username text, photo_url text,
 created_at timestamptz NOT NULL DEFAULT now(), updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE account_wallets (
 account_id uuid PRIMARY KEY REFERENCES accounts(id) ON DELETE CASCADE,
 balance bigint NOT NULL DEFAULT 0 CHECK(balance>=0), updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE FUNCTION create_account_wallet() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN INSERT INTO account_wallets(account_id,balance) VALUES(NEW.id,0); RETURN NEW; END $$;
CREATE TRIGGER accounts_wallet_after_insert AFTER INSERT ON accounts FOR EACH ROW EXECUTE FUNCTION create_account_wallet();
CREATE TABLE gold_ledger (
 id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY, account_id uuid NOT NULL REFERENCES accounts(id),
 delta bigint NOT NULL CHECK(delta<>0), balance_after bigint NOT NULL CHECK(balance_after>=0),
 reason text NOT NULL, reference_key text NOT NULL, created_at timestamptz NOT NULL DEFAULT now(),
 UNIQUE(account_id,reference_key)
);
CREATE TABLE worlds (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(), slug text NOT NULL UNIQUE, name text NOT NULL,
 created_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE seasons (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(), world_id uuid NOT NULL REFERENCES worlds(id),
 season_number integer NOT NULL CHECK(season_number>0),
 status text NOT NULL CHECK(status IN('scheduled','active','settling','archived')),
 starts_at timestamptz NOT NULL, ends_at timestamptz NOT NULL, created_at timestamptz NOT NULL DEFAULT now(),
 CHECK(ends_at>starts_at), UNIQUE(world_id,season_number)
);
CREATE UNIQUE INDEX one_active_season_per_world ON seasons(world_id) WHERE status='active';
CREATE TABLE season_memberships (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(), account_id uuid NOT NULL REFERENCES accounts(id),
 world_id uuid NOT NULL REFERENCES worlds(id), season_id uuid NOT NULL REFERENCES seasons(id),
 display_name text NOT NULL, joined_at timestamptz NOT NULL DEFAULT now(),
 UNIQUE(account_id,season_id), UNIQUE(id,account_id,world_id,season_id)
);
CREATE TABLE season_start_gold_grants (
 account_id uuid NOT NULL REFERENCES accounts(id), season_id uuid NOT NULL REFERENCES seasons(id),
 credited bigint NOT NULL CHECK(credited>=0), balance_after bigint NOT NULL CHECK(balance_after>=3000),
 created_at timestamptz NOT NULL DEFAULT now(), PRIMARY KEY(account_id,season_id)
);
CREATE TABLE item_definitions (
 code text PRIMARY KEY, name text NOT NULL, category text NOT NULL,
 scope text NOT NULL CHECK(scope IN('permanent','seasonal','event')),
 transfer_policy text NOT NULL CHECK(transfer_policy IN('never','convert','keep_permanent','expire')),
 event_starts_at timestamptz, event_ends_at timestamptz, metadata jsonb NOT NULL DEFAULT '{}'::jsonb,
 CHECK(scope<>'event' OR (event_starts_at IS NOT NULL AND event_ends_at IS NOT NULL AND event_ends_at>event_starts_at)),
 CHECK(scope<>'permanent' OR transfer_policy='keep_permanent'),
 CHECK(scope<>'seasonal' OR transfer_policy<>'keep_permanent')
);
CREATE TABLE account_inventory (
 account_id uuid NOT NULL REFERENCES accounts(id), item_code text NOT NULL REFERENCES item_definitions(code),
 quantity integer NOT NULL DEFAULT 1 CHECK(quantity>0), acquired_at timestamptz NOT NULL DEFAULT now(),
 PRIMARY KEY(account_id,item_code)
);
CREATE TABLE season_inventory (
 membership_id uuid NOT NULL REFERENCES season_memberships(id) ON DELETE CASCADE,
 item_code text NOT NULL REFERENCES item_definitions(code), quantity integer NOT NULL DEFAULT 1 CHECK(quantity>0),
 acquired_at timestamptz NOT NULL DEFAULT now(), PRIMARY KEY(membership_id,item_code)
);
CREATE TABLE direct_messages (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(), sender_id uuid NOT NULL REFERENCES accounts(id),
 recipient_id uuid NOT NULL REFERENCES accounts(id), body text NOT NULL CHECK(length(body) BETWEEN 1 AND 4000),
 created_at timestamptz NOT NULL DEFAULT now(), read_at timestamptz, CHECK(sender_id<>recipient_id)
);
CREATE INDEX direct_messages_pair_newest ON direct_messages(sender_id,recipient_id,created_at DESC,id DESC);
CREATE INDEX direct_messages_recipient_unread ON direct_messages(recipient_id,created_at DESC) WHERE read_at IS NULL;
CREATE TABLE direct_conversations (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(), account_low uuid NOT NULL REFERENCES accounts(id),
 account_high uuid NOT NULL REFERENCES accounts(id), last_message_id uuid REFERENCES direct_messages(id),
 updated_at timestamptz NOT NULL DEFAULT now(), CHECK(account_low<account_high), UNIQUE(account_low,account_high)
);

-- Idempotent per account/season. Wallet row lock serializes concurrent join attempts.
CREATE OR REPLACE FUNCTION join_active_season(p_account_id uuid,p_world_slug text)
RETURNS TABLE(membership_id uuid,season_id uuid,gold_balance bigint,gold_credited bigint)
LANGUAGE plpgsql AS $$
DECLARE v_world uuid; v_season uuid; v_membership uuid; v_balance bigint; v_credit bigint;
BEGIN
 SELECT w.id,s.id INTO v_world,v_season FROM worlds w JOIN seasons s ON s.world_id=w.id
 WHERE w.slug=p_world_slug AND s.status='active' AND now() BETWEEN s.starts_at AND s.ends_at FOR UPDATE OF s;
 IF v_season IS NULL THEN RAISE EXCEPTION 'active_season_not_found'; END IF;
 INSERT INTO account_wallets(account_id,balance) VALUES(p_account_id,0) ON CONFLICT(account_id) DO NOTHING;
 SELECT balance INTO v_balance FROM account_wallets WHERE account_id=p_account_id FOR UPDATE;
 INSERT INTO season_memberships(account_id,world_id,season_id,display_name)
 SELECT p_account_id,v_world,v_season,COALESCE(NULLIF(a.username,''),a.first_name)
 FROM accounts a WHERE a.id=p_account_id ON CONFLICT(account_id,season_id) DO NOTHING;
 SELECT sm.id INTO v_membership FROM season_memberships sm WHERE sm.account_id=p_account_id AND sm.season_id=v_season;
 IF NOT EXISTS(SELECT 1 FROM season_start_gold_grants g WHERE g.account_id=p_account_id AND g.season_id=v_season) THEN
   v_credit:=GREATEST(0,3000-v_balance);
   IF v_credit>0 THEN
     UPDATE account_wallets SET balance=balance+v_credit,updated_at=now()
       WHERE account_id=p_account_id RETURNING balance INTO v_balance;
     INSERT INTO gold_ledger(account_id,delta,balance_after,reason,reference_key)
       VALUES(p_account_id,v_credit,v_balance,'season_start_floor','season-start:'||v_season::text)
       ON CONFLICT(account_id,reference_key) DO NOTHING;
   END IF;
   INSERT INTO season_start_gold_grants(account_id,season_id,credited,balance_after)
     VALUES(p_account_id,v_season,v_credit,v_balance) ON CONFLICT(account_id,season_id) DO NOTHING;
 END IF;
 SELECT balance INTO v_balance FROM account_wallets WHERE account_id=p_account_id;
 RETURN QUERY SELECT v_membership,v_season,v_balance,
   COALESCE((SELECT g.credited FROM season_start_gold_grants g WHERE g.account_id=p_account_id AND g.season_id=v_season),0);
END $$;

CREATE OR REPLACE FUNCTION send_direct_message(p_sender uuid,p_recipient uuid,p_body text)
RETURNS TABLE(message_id uuid,conversation_id uuid,created_at timestamptz)
LANGUAGE plpgsql AS $$
DECLARE v_low uuid:=LEAST(p_sender,p_recipient); v_high uuid:=GREATEST(p_sender,p_recipient);
 v_conversation uuid; v_message uuid; v_created timestamptz;
BEGIN
 IF p_sender=p_recipient OR length(trim(p_body)) NOT BETWEEN 1 AND 4000 THEN RAISE EXCEPTION 'invalid_message'; END IF;
 IF NOT EXISTS(SELECT 1 FROM accounts WHERE id=p_sender) OR NOT EXISTS(SELECT 1 FROM accounts WHERE id=p_recipient) THEN RAISE EXCEPTION 'player_not_found'; END IF;
 INSERT INTO direct_conversations(account_low,account_high) VALUES(v_low,v_high)
 ON CONFLICT(account_low,account_high) DO UPDATE SET updated_at=now() RETURNING id INTO v_conversation;
 INSERT INTO direct_messages(sender_id,recipient_id,body) VALUES(p_sender,p_recipient,trim(p_body))
 RETURNING id,direct_messages.created_at INTO v_message,v_created;
 UPDATE direct_conversations SET last_message_id=v_message,updated_at=v_created WHERE id=v_conversation;
 RETURN QUERY SELECT v_message,v_conversation,v_created;
END $$;
