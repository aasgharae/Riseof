ALTER TABLE accounts ADD COLUMN is_banned boolean NOT NULL DEFAULT false;
ALTER TABLE accounts ADD COLUMN banned_at timestamptz;

CREATE TABLE admin_audit_log (
 id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
 actor_account_id uuid NOT NULL REFERENCES accounts(id),
 target_account_id uuid REFERENCES accounts(id),
 action text NOT NULL,
 details jsonb NOT NULL DEFAULT '{}'::jsonb,
 idempotency_key text NOT NULL UNIQUE,
 created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX admin_audit_target_recent ON admin_audit_log(target_account_id,created_at DESC);

CREATE TABLE admin_notification_outbox (
 id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
 event_type text NOT NULL,
 payload jsonb NOT NULL,
 status text NOT NULL DEFAULT 'pending' CHECK(status IN('pending','sent','failed')),
 attempts integer NOT NULL DEFAULT 0 CHECK(attempts>=0),
 next_attempt_at timestamptz NOT NULL DEFAULT now(),
 last_error text,
 created_at timestamptz NOT NULL DEFAULT now(),
 sent_at timestamptz
);
CREATE INDEX admin_notification_due ON admin_notification_outbox(status,next_attempt_at,id)
 WHERE status IN('pending','failed');

CREATE FUNCTION notify_admin_new_account() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
 INSERT INTO admin_notification_outbox(event_type,payload)
 VALUES('new_account',jsonb_build_object('telegramId',NEW.telegram_id,'firstName',NEW.first_name,'username',NEW.username,'createdAt',NEW.created_at));
 RETURN NEW;
END $$;
CREATE TRIGGER accounts_new_account_notification AFTER INSERT ON accounts
 FOR EACH ROW EXECUTE FUNCTION notify_admin_new_account();
