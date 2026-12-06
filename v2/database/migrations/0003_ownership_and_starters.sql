-- Separate event ownership from permanent and season-only inventories.
CREATE TABLE account_event_inventory (
 account_id uuid NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
 item_code text NOT NULL REFERENCES item_definitions(code),
 quantity integer NOT NULL DEFAULT 1 CHECK(quantity>0),
 expires_at timestamptz NOT NULL,
 acquired_at timestamptz NOT NULL DEFAULT now(),
 PRIMARY KEY(account_id,item_code)
);
CREATE TABLE season_item_transfers (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
 account_id uuid NOT NULL REFERENCES accounts(id),
 from_season_id uuid NOT NULL REFERENCES seasons(id),
 to_season_id uuid REFERENCES seasons(id),
 item_code text NOT NULL REFERENCES item_definitions(code),
 policy text NOT NULL CHECK(policy IN('never','convert','keep_permanent','expire')),
 outcome text NOT NULL CHECK(outcome IN('discarded','converted','permanent','expired')),
 quantity integer NOT NULL CHECK(quantity>0),
 created_at timestamptz NOT NULL DEFAULT now(),
 UNIQUE(account_id,from_season_id,item_code)
);

CREATE FUNCTION enforce_account_inventory_scope() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE v_scope text;v_policy text;v_transfer boolean:=false;
BEGIN
 SELECT scope,transfer_policy INTO v_scope,v_policy FROM item_definitions WHERE code=NEW.item_code;
 IF v_scope='seasonal' AND v_policy='keep_permanent' THEN
  SELECT EXISTS(SELECT 1 FROM season_item_transfers t WHERE t.account_id=NEW.account_id AND t.item_code=NEW.item_code AND t.outcome='permanent') INTO v_transfer;
 END IF;
 IF v_scope<>'permanent' AND NOT(v_scope='seasonal' AND v_policy='keep_permanent' AND v_transfer) THEN RAISE EXCEPTION 'item_scope_mismatch_account_inventory'; END IF;
 RETURN NEW;
END $$;
CREATE TRIGGER account_inventory_scope_guard BEFORE INSERT OR UPDATE ON account_inventory
 FOR EACH ROW EXECUTE FUNCTION enforce_account_inventory_scope();

CREATE FUNCTION enforce_season_inventory_scope() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE v_scope text;
BEGIN
 SELECT scope INTO v_scope FROM item_definitions WHERE code=NEW.item_code;
 IF v_scope<>'seasonal' THEN RAISE EXCEPTION 'item_scope_mismatch_season_inventory'; END IF;
 RETURN NEW;
END $$;
CREATE TRIGGER season_inventory_scope_guard BEFORE INSERT OR UPDATE ON season_inventory
 FOR EACH ROW EXECUTE FUNCTION enforce_season_inventory_scope();

CREATE FUNCTION enforce_event_inventory_scope() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE v_scope text; v_end timestamptz;
BEGIN
 SELECT scope,event_ends_at INTO v_scope,v_end FROM item_definitions WHERE code=NEW.item_code;
 IF v_scope<>'event' OR v_end IS NULL OR NEW.expires_at>v_end THEN
   RAISE EXCEPTION 'item_scope_mismatch_event_inventory';
 END IF;
 RETURN NEW;
END $$;
CREATE TRIGGER event_inventory_scope_guard BEFORE INSERT OR UPDATE ON account_event_inventory
 FOR EACH ROW EXECUTE FUNCTION enforce_event_inventory_scope();

-- New seasonal memberships start with the agreed starter resource balance.
CREATE FUNCTION initialize_season_membership_state() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
 INSERT INTO seasonal_resources(membership_id,food,wood,stone,iron)
 VALUES(NEW.id,100000,100000,100000,100000) ON CONFLICT(membership_id) DO NOTHING;
 INSERT INTO season_scores(membership_id,score)
 VALUES(NEW.id,0) ON CONFLICT(membership_id) DO NOTHING;
 RETURN NEW;
END $$;
CREATE TRIGGER season_membership_state_after_insert AFTER INSERT ON season_memberships
 FOR EACH ROW EXECUTE FUNCTION initialize_season_membership_state();

-- Seed the primary world; season creation is an explicit lifecycle operation.
INSERT INTO worlds(slug,name) VALUES('main','Main World') ON CONFLICT(slug) DO NOTHING;
