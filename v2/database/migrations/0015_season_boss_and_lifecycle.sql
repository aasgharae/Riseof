CREATE TABLE account_emblem_wallets (
 account_id uuid PRIMARY KEY REFERENCES accounts(id) ON DELETE CASCADE,
 balance bigint NOT NULL DEFAULT 0 CHECK(balance>=0), updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE account_emblem_ledger (
 id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,account_id uuid NOT NULL REFERENCES accounts(id),
 delta bigint NOT NULL CHECK(delta<>0),balance_after bigint NOT NULL CHECK(balance_after>=0),
 reason text NOT NULL,reference_key text NOT NULL,created_at timestamptz NOT NULL DEFAULT now(),
 UNIQUE(account_id,reference_key)
);
CREATE FUNCTION create_account_emblem_wallet() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN INSERT INTO account_emblem_wallets(account_id,balance) VALUES(NEW.id,0);RETURN NEW;END $$;
CREATE TRIGGER accounts_emblem_wallet_after_insert AFTER INSERT ON accounts
 FOR EACH ROW EXECUTE FUNCTION create_account_emblem_wallet();
INSERT INTO account_emblem_wallets(account_id,balance)
SELECT id,0 FROM accounts ON CONFLICT(account_id) DO NOTHING;

CREATE OR REPLACE FUNCTION change_account_emblems(p_account uuid,p_delta bigint,p_reason text,p_reference text)
RETURNS TABLE(new_balance bigint,applied_delta bigint) LANGUAGE plpgsql AS $$
DECLARE v_balance bigint;v_old account_emblem_ledger%ROWTYPE;
BEGIN
 IF p_delta=0 OR length(trim(p_reason))=0 OR length(trim(p_reference))=0 THEN RAISE EXCEPTION 'invalid_emblem_operation';END IF;
 INSERT INTO account_emblem_wallets(account_id,balance) VALUES(p_account,0) ON CONFLICT(account_id) DO NOTHING;
 SELECT balance INTO v_balance FROM account_emblem_wallets WHERE account_id=p_account FOR UPDATE;
 SELECT * INTO v_old FROM account_emblem_ledger WHERE account_id=p_account AND reference_key=p_reference;
 IF FOUND THEN
  IF v_old.delta<>p_delta OR v_old.reason<>p_reason THEN RAISE EXCEPTION 'emblem_idempotency_conflict';END IF;
  RETURN QUERY SELECT v_old.balance_after,0::bigint;RETURN;
 END IF;
 IF v_balance+p_delta<0 THEN RAISE EXCEPTION 'insufficient_emblems';END IF;
 UPDATE account_emblem_wallets SET balance=balance+p_delta,updated_at=now() WHERE account_id=p_account RETURNING balance INTO v_balance;
 INSERT INTO account_emblem_ledger(account_id,delta,balance_after,reason,reference_key) VALUES(p_account,p_delta,v_balance,p_reason,p_reference);
 RETURN QUERY SELECT v_balance,p_delta;
END $$;

CREATE TABLE season_bosses (
 season_id uuid PRIMARY KEY REFERENCES seasons(id) ON DELETE CASCADE,
 starts_at timestamptz NOT NULL,state text NOT NULL DEFAULT 'active' CHECK(state IN('active','ended')),
 created_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE season_boss_npc_snapshot (
 season_id uuid NOT NULL REFERENCES season_bosses(season_id) ON DELETE CASCADE,
 npc_settlement_id uuid NOT NULL REFERENCES npc_settlements(id),
 name text NOT NULL,color text NOT NULL,power bigint NOT NULL,k numeric NOT NULL,h numeric NOT NULL,
 score bigint NOT NULL CHECK(score>=0),PRIMARY KEY(season_id,npc_settlement_id)
);
CREATE TABLE season_boss_damage (
 season_id uuid NOT NULL REFERENCES season_bosses(season_id) ON DELETE CASCADE,
 membership_id uuid NOT NULL REFERENCES season_memberships(id) ON DELETE CASCADE,
 damage bigint NOT NULL DEFAULT 0 CHECK(damage>=0),hits integer NOT NULL DEFAULT 0 CHECK(hits BETWEEN 0 AND 16),
 updated_at timestamptz NOT NULL DEFAULT now(),PRIMARY KEY(season_id,membership_id),
 FOREIGN KEY(membership_id,season_id) REFERENCES season_memberships(id,season_id) ON DELETE CASCADE
);
CREATE TABLE season_rewards (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),season_id uuid NOT NULL REFERENCES seasons(id),
 account_id uuid NOT NULL REFERENCES accounts(id),membership_id uuid NOT NULL REFERENCES season_memberships(id),
 rank integer NOT NULL,total integer NOT NULL,score bigint NOT NULL,gold bigint NOT NULL,emblems bigint NOT NULL,
 reward_label text NOT NULL,created_at timestamptz NOT NULL DEFAULT now(),
 UNIQUE(account_id,season_id),UNIQUE(membership_id,season_id)
);
CREATE TABLE season_hall_of_fame (
 season_id uuid NOT NULL REFERENCES seasons(id),rank integer NOT NULL,
 membership_id uuid REFERENCES season_memberships(id),display_name text NOT NULL,
 score bigint NOT NULL,is_npc boolean NOT NULL DEFAULT false,
 PRIMARY KEY(season_id,rank)
);

CREATE OR REPLACE FUNCTION spawn_due_season_bosses()
RETURNS integer LANGUAGE plpgsql AS $$
DECLARE s seasons%ROWTYPE;v_count integer:=0;
BEGIN
 FOR s IN SELECT * FROM seasons WHERE status='active' AND starts_at<=now()
   AND ends_at<=now()+interval '48 hours' AND ends_at>now()
   ORDER BY ends_at FOR UPDATE SKIP LOCKED
 LOOP
  INSERT INTO season_bosses(season_id,starts_at) VALUES(s.id,s.ends_at-interval '48 hours')
   ON CONFLICT(season_id) DO NOTHING;
  INSERT INTO season_boss_npc_snapshot(season_id,npc_settlement_id,name,color,power,k,h,score)
  SELECT s.id,n.id,COALESCE(n.name,n.settlement_type),f.map_color,n.power,
   .5+(.4*((abs(hashtextextended(n.id::text||':k',0))%10000)::numeric/10000)),
   (abs(hashtextextended(n.id::text||':h',0))%10000)::numeric/10000,
   floor(n.power*(.5+.4*((abs(hashtextextended(n.id::text||':k',0))%10000)::numeric/10000))
     *LEAST(16,floor(16*(.7+.6*((abs(hashtextextended(n.id::text||':h',0))%10000)::numeric/10000)))))
  FROM npc_settlements n JOIN npc_factions f ON f.code=n.faction_code
  WHERE n.season_id=s.id ON CONFLICT(season_id,npc_settlement_id) DO NOTHING;
  v_count:=v_count+1;
 END LOOP;
 RETURN v_count;
END $$;

CREATE OR REPLACE FUNCTION current_boss_weakness(p_season uuid)
RETURNS TABLE(weak_class text,resist_class text,next_rotation_at timestamptz)
LANGUAGE plpgsql AS $$
DECLARE v_start timestamptz;v_index integer;v_order text[]:=ARRAY['cav','archer','inf','spear','siege'];
BEGIN
 SELECT starts_at INTO v_start FROM season_bosses WHERE season_id=p_season AND state='active';
 IF NOT FOUND THEN RAISE EXCEPTION 'boss_not_active';END IF;
 v_index:=GREATEST(0,floor(extract(epoch FROM now()-v_start)/21600)::integer);
 RETURN QUERY SELECT v_order[(v_index%5)+1],v_order[((v_index+2)%5)+1],v_start+make_interval(hours=>((v_index+1)*6));
END $$;

CREATE OR REPLACE FUNCTION record_season_boss_hit(p_membership uuid,p_damage bigint)
RETURNS TABLE(total_damage bigint,total_hits integer) LANGUAGE plpgsql AS $$
DECLARE v_season uuid;v_hits integer;
BEGIN
 IF p_damage<=0 THEN RAISE EXCEPTION 'invalid_boss_damage';END IF;
 SELECT sm.season_id INTO v_season FROM season_memberships sm JOIN seasons s ON s.id=sm.season_id
 JOIN season_bosses b ON b.season_id=s.id AND b.state='active'
 WHERE sm.id=p_membership AND s.status='active' AND now()>=b.starts_at AND now()<s.ends_at FOR UPDATE OF sm;
 IF NOT FOUND THEN RAISE EXCEPTION 'boss_not_active';END IF;
 SELECT hits INTO v_hits FROM season_boss_damage WHERE season_id=v_season AND membership_id=p_membership FOR UPDATE;
 IF NOT FOUND THEN
  INSERT INTO season_boss_damage(season_id,membership_id,damage,hits) VALUES(v_season,p_membership,p_damage,1)
  RETURNING damage,hits INTO total_damage,total_hits;
 ELSE
  IF v_hits>=16 THEN RAISE EXCEPTION 'boss_hit_limit_reached';END IF;
  UPDATE season_boss_damage SET damage=damage+p_damage,hits=hits+1,updated_at=now()
   WHERE season_id=v_season AND membership_id=p_membership RETURNING damage,hits INTO total_damage,total_hits;
 END IF;
 RETURN NEXT;
END $$;

CREATE OR REPLACE FUNCTION create_next_season(p_world uuid)
RETURNS uuid LANGUAGE plpgsql AS $$
DECLARE v_last integer;v_active integer;v_id uuid;v_start timestamptz:=date_trunc('second',now());
BEGIN
 SELECT max(season_number) INTO v_last FROM seasons WHERE world_id=p_world;
 IF EXISTS(SELECT 1 FROM seasons WHERE world_id=p_world AND status='active') THEN RAISE EXCEPTION 'active_season_already_exists';END IF;
 INSERT INTO seasons(world_id,season_number,status,starts_at,ends_at)
 VALUES(p_world,COALESCE(v_last,0)+1,'active',v_start,v_start+interval '45 days')
 RETURNING id INTO v_id;
 PERFORM seed_npc_settlements(p_world,v_id,600);
 RETURN v_id;
END $$;

CREATE OR REPLACE FUNCTION finish_season(p_season uuid)
RETURNS integer LANGUAGE plpgsql AS $$
DECLARE s seasons%ROWTYPE;v_done integer;v_world uuid;v_rewards integer:=0;v_next uuid;
 r record;v_hero_code text;v_castle_code text;
BEGIN
 SELECT * INTO s FROM seasons WHERE id=p_season FOR UPDATE;
 IF NOT FOUND THEN RAISE EXCEPTION 'season_not_found';END IF;
 IF s.status='archived' THEN RETURN 0;END IF;
 IF now()<s.ends_at THEN RAISE EXCEPTION 'season_not_ended';END IF;
 UPDATE seasons SET status='settling' WHERE id=p_season;
 INSERT INTO season_lifecycle_jobs(season_id,step,status,idempotency_key,started_at,completed_at)
 VALUES(p_season,'freeze','completed',p_season::text||':freeze',now(),now()) ON CONFLICT(idempotency_key) DO NOTHING;

 -- Complete any remaining queues before the immutable ranking snapshot.
 UPDATE seasonal_queues SET starts_at=LEAST(starts_at,now()),completes_at=now()
 WHERE membership_id IN(SELECT id FROM season_memberships WHERE season_id=p_season) AND status IN('queued','running');
 LOOP
  v_done:=settle_due_queues(500);EXIT WHEN v_done=0;
 END LOOP;
 UPDATE seasonal_queues SET status='cancelled' WHERE membership_id IN(SELECT id FROM season_memberships WHERE season_id=p_season)
  AND status IN('queued','running');
 INSERT INTO season_lifecycle_jobs(season_id,step,status,idempotency_key,started_at,completed_at)
 VALUES(p_season,'settle','completed',p_season::text||':settle',now(),now()) ON CONFLICT(idempotency_key) DO NOTHING;

 PERFORM spawn_due_season_bosses();
 INSERT INTO season_hall_of_fame(season_id,rank,membership_id,display_name,score,is_npc)
 SELECT p_season,row_number() OVER(ORDER BY score DESC,is_player ASC,display_name)::integer,
  membership_id,display_name,score,NOT is_player
 FROM (
  SELECT n.npc_settlement_id::uuid AS id,NULL::uuid AS membership_id,n.name AS display_name,n.score,false AS is_player
  FROM season_boss_npc_snapshot n WHERE n.season_id=p_season
  UNION ALL
  SELECT sm.id,sm.id,sm.display_name,d.damage,true
  FROM season_boss_damage d JOIN season_memberships sm ON sm.id=d.membership_id
  WHERE d.season_id=p_season AND d.hits>0
 ) scores
 ORDER BY score DESC,is_player ASC,display_name
 LIMIT 10 ON CONFLICT(season_id,rank) DO NOTHING;
 INSERT INTO season_lifecycle_jobs(season_id,step,status,idempotency_key,started_at,completed_at)
 VALUES(p_season,'snapshot','completed',p_season::text||':snapshot',now(),now()) ON CONFLICT(idempotency_key) DO NOTHING;

 WITH all_scores AS (
  SELECT n.npc_settlement_id::text AS sort_id,NULL::uuid AS membership_id,NULL::uuid AS account_id,n.name AS display_name,n.score,false AS is_player
  FROM season_boss_npc_snapshot n WHERE n.season_id=p_season
  UNION ALL
  SELECT sm.id::text,sm.id,sm.account_id,sm.display_name,d.damage,true
  FROM season_boss_damage d JOIN season_memberships sm ON sm.id=d.membership_id
  WHERE d.season_id=p_season AND d.hits>0
 ), ranked AS (
  SELECT *,row_number() OVER(ORDER BY score DESC,is_player ASC,sort_id)::integer AS rank,
   count(*) OVER()::integer AS total
  FROM all_scores
 )
 INSERT INTO season_rewards(season_id,account_id,membership_id,rank,total,score,gold,emblems,reward_label)
 SELECT p_season,account_id,membership_id,rank,total,score,
  CASE WHEN rank=1 THEN 3000 WHEN rank<=10 THEN 1500
       WHEN rank<=GREATEST(10,ceil(total*.1)) THEN 800
       WHEN rank<=ceil(total*.5) THEN 300 ELSE 100 END,
  CASE WHEN rank=1 THEN 4 WHEN rank<=10 THEN 2
       WHEN rank<=GREATEST(10,ceil(total*.1)) THEN 1 ELSE 0 END,
  CASE WHEN rank=1 THEN '🥇 قهرمان فصل' WHEN rank<=10 THEN '🏅 ۱۰ نفر برتر'
       WHEN rank<=GREATEST(10,ceil(total*.1)) THEN '⭐ ۱۰٪ برتر'
       WHEN rank<=ceil(total*.5) THEN '✔ ۵۰٪ برتر' ELSE 'شرکت‌کننده' END
 FROM ranked WHERE is_player
 ON CONFLICT(account_id,season_id) DO NOTHING;

 FOR r IN SELECT * FROM season_rewards WHERE season_id=p_season LOOP
  PERFORM change_account_gold(r.account_id,r.gold,'season_reward','season-reward:'||p_season::text);
  IF r.emblems>0 THEN PERFORM change_account_emblems(r.account_id,r.emblems,'season_reward_emblems','season-emblems:'||p_season::text);END IF;
  v_rewards:=v_rewards+1;
  IF r.rank=1 THEN
   v_hero_code:='season.'||s.season_number::text||'.hero-champion';
   v_castle_code:='season.'||s.season_number::text||'.castle-champion';
   INSERT INTO item_definitions(code,name,category,scope,transfer_policy)
   VALUES(v_hero_code,'Season '||s.season_number||' Champion Hero Skin','hero_skin','permanent','keep_permanent'),
         (v_castle_code,'Season '||s.season_number||' Champion Castle Skin','castle_skin','permanent','keep_permanent')
   ON CONFLICT(code) DO NOTHING;
   INSERT INTO account_inventory(account_id,item_code,quantity) VALUES(r.account_id,v_hero_code,1),(r.account_id,v_castle_code,1)
   ON CONFLICT(account_id,item_code) DO NOTHING;
  END IF;
 END LOOP;
 INSERT INTO season_lifecycle_jobs(season_id,step,status,idempotency_key,started_at,completed_at)
 VALUES(p_season,'rewards','completed',p_season::text||':rewards',now(),now()) ON CONFLICT(idempotency_key) DO NOTHING;

 PERFORM process_season_item_transfers(p_season);
 UPDATE season_bosses SET state='ended' WHERE season_id=p_season;
 UPDATE seasons SET status='archived' WHERE id=p_season;
 INSERT INTO season_lifecycle_jobs(season_id,step,status,idempotency_key,started_at,completed_at)
 VALUES(p_season,'archive','completed',p_season::text||':archive',now(),now()) ON CONFLICT(idempotency_key) DO NOTHING;
 v_next:=create_next_season(s.world_id);
 UPDATE season_item_transfers SET to_season_id=v_next WHERE from_season_id=p_season AND to_season_id IS NULL;
 INSERT INTO season_lifecycle_jobs(season_id,step,status,idempotency_key,started_at,completed_at)
 VALUES(p_season,'create_next','completed',p_season::text||':create_next',now(),now()) ON CONFLICT(idempotency_key) DO NOTHING;
 RETURN v_rewards;
END $$;

CREATE OR REPLACE FUNCTION finish_due_seasons()
RETURNS integer LANGUAGE plpgsql AS $$
DECLARE s record;v_count integer:=0;
BEGIN
 FOR s IN SELECT id FROM seasons WHERE status='active' AND ends_at<=now() ORDER BY ends_at FOR UPDATE SKIP LOCKED LOOP
  PERFORM finish_season(s.id);v_count:=v_count+1;
 END LOOP;
 RETURN v_count;
END $$;

-- Commander levels are seasonal; their emblem currency is permanent account property.
-- Replace the earlier season-scoped signature (whose return type used integer emblems).
DROP FUNCTION upgrade_seasonal_commander(uuid,text);
CREATE FUNCTION upgrade_seasonal_commander(p_membership uuid,p_code text)
RETURNS TABLE(new_level integer,emblems_left integer) LANGUAGE plpgsql AS $$
DECLARE v_account uuid;v_level integer;v_balance bigint;v_cost integer;
BEGIN
 SELECT account_id INTO v_account FROM season_memberships WHERE id=p_membership FOR UPDATE;
 IF NOT FOUND THEN RAISE EXCEPTION 'membership_not_found';END IF;
 SELECT level INTO v_level FROM seasonal_commanders WHERE membership_id=p_membership AND commander_code=p_code FOR UPDATE;
 IF NOT FOUND THEN RAISE EXCEPTION 'commander_not_unlocked';END IF;
 IF v_level>=10 THEN RAISE EXCEPTION 'commander_max_level';END IF;
 v_cost:=ceil(v_level::numeric/2)::integer;
 SELECT balance INTO v_balance FROM account_emblem_wallets WHERE account_id=v_account FOR UPDATE;
 IF COALESCE(v_balance,0)<v_cost THEN RAISE EXCEPTION 'commander_emblems_required';END IF;
 PERFORM change_account_emblems(v_account,-v_cost,'commander_upgrade','commander-upgrade:'||p_membership::text||':'||p_code||':'||v_level::text);
 UPDATE seasonal_commanders SET level=level+1 WHERE membership_id=p_membership AND commander_code=p_code RETURNING level INTO v_level;
 SELECT balance INTO v_balance FROM account_emblem_wallets WHERE account_id=v_account;
 RETURN QUERY SELECT v_level,v_balance::integer;
END $$;
