-- Bring legacy preview wallet schema up to the V2 contract.
-- Safe for existing accounts: balances are initialized to zero only when absent.
BEGIN;

ALTER TABLE account_wallets
  ADD COLUMN IF NOT EXISTS gold bigint NOT NULL DEFAULT 0;

ALTER TABLE account_wallets
  ADD COLUMN IF NOT EXISTS updated_at timestamptz NOT NULL DEFAULT now();

CREATE TABLE IF NOT EXISTS gold_ledger (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  account_id uuid NOT NULL REFERENCES accounts(id),
  delta bigint NOT NULL CHECK (delta <> 0),
  balance_after bigint NOT NULL CHECK (balance_after >= 0),
  reason text NOT NULL CHECK (length(reason) BETWEEN 2 AND 80),
  reference_key text NOT NULL CHECK (length(reference_key) BETWEEN 8 AND 160),
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE(account_id, reference_key)
);

CREATE TABLE IF NOT EXISTS season_start_gold_grants (
  account_id uuid NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
  season_id uuid NOT NULL REFERENCES seasons(id) ON DELETE CASCADE,
  credited bigint NOT NULL DEFAULT 0 CHECK (credited >= 0),
  balance_after bigint NOT NULL DEFAULT 0 CHECK (balance_after >= 0),
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY(account_id, season_id)
);

COMMIT;
