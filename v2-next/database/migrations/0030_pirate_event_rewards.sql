-- RISE OF CLANS V2: deterministic, idempotent pirate-event rewards.
-- Player rewards go to the account wallet. Clan rewards are shared equally
-- with the roster frozen at day 42; later joins/leaves cannot alter eligibility.
BEGIN;

CREATE TABLE IF NOT EXISTS public.pirate_event_reward_rules (
  winner_kind text NOT NULL CHECK (winner_kind IN ('player','clan')),
  rank_from integer NOT NULL CHECK (rank_from BETWEEN 1 AND 100),
  rank_to integer NOT NULL CHECK (rank_to BETWEEN rank_from AND 100),
  gold_per_recipient bigint NOT NULL CHECK (gold_per_recipient > 0),
  updated_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY(winner_kind,rank_from,rank_to)
);

-- Conservative, editable in-game currency rewards; no real-money payments.
INSERT INTO public.pirate_event_reward_rules(winner_kind,rank_from,rank_to,gold_per_recipient) VALUES
 ('player',1,1,1500),('player',2,2,1000),('player',3,3,750),
 ('player',4,10,350),('player',11,25,150),('player',26,100,50),
 ('clan',1,1,600),('clan',2,2,400),('clan',3,3,300),
 ('clan',4,10,150),('clan',11,25,75),('clan',26,100,25)
ON CONFLICT(winner_kind,rank_from,rank_to) DO NOTHING;

CREATE TABLE IF NOT EXISTS public.pirate_event_reward_payouts (
  season_id uuid NOT NULL REFERENCES public.seasons(id) ON DELETE CASCADE,
  winner_kind text NOT NULL CHECK (winner_kind IN ('player','clan')),
  rank integer NOT NULL CHECK (rank BETWEEN 1 AND 100),
  membership_id uuid NOT NULL REFERENCES public.season_memberships(id) ON DELETE CASCADE,
  account_id uuid NOT NULL REFERENCES public.accounts(id) ON DELETE CASCADE,
  gold bigint NOT NULL CHECK (gold > 0),
  ledger_id bigint REFERENCES public.gold_ledger(id),
  paid_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY(season_id,winner_kind,rank,membership_id)
);
CREATE INDEX IF NOT EXISTS pirate_event_reward_payouts_account_idx
  ON public.pirate_event_reward_payouts(account_id,paid_at DESC);

CREATE OR REPLACE FUNCTION public.settle_pirate_event_rewards(p_limit integer DEFAULT 100)
RETURNS integer LANGUAGE plpgsql AS $$
DECLARE
  w public.pirate_event_winners%ROWTYPE;
  r record;
  v_gold bigint;
  v_balance bigint;
  v_ledger_id bigint;
  v_reference text;
  v_recipients integer;
  v_processed integer := 0;
BEGIN
  FOR w IN
    SELECT *
    FROM public.pirate_event_winners
    WHERE reward_status IN ('pending_config','pending')
    ORDER BY season_id,winner_kind,rank
    LIMIT LEAST(GREATEST(p_limit,1),500)
    FOR UPDATE SKIP LOCKED
  LOOP
    SELECT gold_per_recipient INTO v_gold
    FROM public.pirate_event_reward_rules
    WHERE winner_kind=w.winner_kind AND w.rank BETWEEN rank_from AND rank_to
    ORDER BY rank_from DESC
    LIMIT 1;

    -- Keep the result explicitly pending_config if an operator has not configured
    -- a rule for this rank; never invent or silently pay a zero-value reward.
    IF v_gold IS NULL OR v_gold<=0 THEN
      CONTINUE;
    END IF;

    UPDATE public.pirate_event_winners
      SET reward_status='pending',
          reward_payload=jsonb_build_object('goldPerRecipient',v_gold,'currency','gold')
      WHERE season_id=w.season_id AND winner_kind=w.winner_kind AND rank=w.rank;

    v_recipients := 0;
    FOR r IN
      SELECT sm.id AS membership_id,sm.account_id
      FROM public.season_memberships sm
      WHERE w.winner_kind='player'
        AND sm.id=w.membership_id
        AND sm.season_id=w.season_id
        AND sm.is_npc=false
      UNION
      SELECT sm.id AS membership_id,sm.account_id
      FROM public.pirate_clan_roster roster
      JOIN public.season_memberships sm
        ON sm.id=roster.membership_id AND sm.season_id=roster.season_id
      WHERE w.winner_kind='clan'
        AND roster.season_id=w.season_id
        AND roster.clan_id=w.clan_id
        AND sm.is_npc=false
      ORDER BY account_id,membership_id
    LOOP
      v_recipients := v_recipients+1;
      INSERT INTO public.account_wallets(account_id,gold)
        VALUES(r.account_id,0)
        ON CONFLICT(account_id) DO NOTHING;

      SELECT gold INTO v_balance
      FROM public.account_wallets
      WHERE account_id=r.account_id
      FOR UPDATE;

      v_reference := 'pirate:'||w.season_id::text||':'||w.winner_kind||':'||
        w.rank::text||':'||r.membership_id::text;
      v_ledger_id := NULL;
      INSERT INTO public.gold_ledger(account_id,delta,balance_after,reason,reference_key)
        VALUES(r.account_id,v_gold,v_balance+v_gold,'pirate_event_reward',v_reference)
        ON CONFLICT(account_id,reference_key) DO NOTHING
        RETURNING id INTO v_ledger_id;

      IF v_ledger_id IS NOT NULL THEN
        UPDATE public.account_wallets
          SET gold=gold+v_gold,updated_at=now()
          WHERE account_id=r.account_id;
      ELSE
        SELECT id INTO v_ledger_id
        FROM public.gold_ledger
        WHERE account_id=r.account_id AND reference_key=v_reference;
      END IF;

      INSERT INTO public.pirate_event_reward_payouts(
        season_id,winner_kind,rank,membership_id,account_id,gold,ledger_id
      ) VALUES(w.season_id,w.winner_kind,w.rank,r.membership_id,r.account_id,v_gold,v_ledger_id)
      ON CONFLICT(season_id,winner_kind,rank,membership_id) DO NOTHING;
    END LOOP;

    IF v_recipients>0 THEN
      UPDATE public.pirate_event_winners
        SET reward_status='paid',
            reward_payload=jsonb_build_object(
              'goldPerRecipient',v_gold,
              'recipients',v_recipients,
              'currency','gold',
              'rosterFrozen',w.winner_kind='clan'
            )
        WHERE season_id=w.season_id AND winner_kind=w.winner_kind AND rank=w.rank;
      v_processed := v_processed+1;
    END IF;
  END LOOP;
  RETURN v_processed;
END $$;

COMMIT;
