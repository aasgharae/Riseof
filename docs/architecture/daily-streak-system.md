# Daily Streak System

Status: architecture specification for unified V2. This document does not enable the feature in production.

## Product rules
- A streak is account-wide, permanent across seasons and worlds, and independent of seasonal memberships.
- A day is measured in the game's canonical UTC calendar. The server, never the client clock, decides the day.
- A streak day is earned only after an authenticated Telegram user opens the game and the V2 server validates Telegram WebApp init data/session. Merely receiving a Telegram message or opening the bot chat without launching/authenticating the game does not count.
- A player can earn at most one streak day per UTC date. Repeated launches that day are idempotent.
- If the player returns on the next consecutive UTC date, current_streak increments. If one or more full UTC dates were missed, current_streak restarts at 1. best_streak never decreases.
- Streak state is not reset at season rollover, season end, clan changes, world changes, or device changes.
- Milestone rewards are permanent account entitlements, granted once only. The one-year (365-day) milestone grants a unique castle skin. Reward IDs and thresholds are configuration/catalog data, not client-provided values.
- No streak freeze, grace day, paid recovery, or retroactive claim is included in the initial release unless explicitly designed later.

## Server-owned data model
Create an account-level account_streaks row keyed by account_id:
- current_streak integer >= 0
- best_streak integer >= 0
- last_claim_date date nullable (UTC game date)
- total_active_days bigint >= 0
- updated_at

Create account_streak_claims with a unique constraint on (account_id, claim_date) for immutable daily audit and concurrency protection.

Create account_streak_rewards with a unique constraint on (account_id, reward_code) and a server-issued grant timestamp. The 365-day reward code references the exclusive one-year castle skin in the cosmetic catalog. This entitlement belongs to the account and must be surfaced into unlocked castle skins without being stored in seasonal-only state.

## Claim flow
1. On authenticated game bootstrap / successful entry into the Telegram Mini App, the Worker calls one database function, for example claim_daily_streak(account_id, utc_date).
2. The database function locks the account streak row (or safely creates it), checks the claim date, and applies the transition atomically.
3. Same-date retries return the existing result and never increment twice.
4. A next-day claim increments current and best streak; a missed-day claim sets current streak to 1 while preserving best streak.
5. The function inserts the claim ledger entry and grants newly reached milestones in the same transaction.
6. The API returns current streak, best streak, last claim date, whether today's claim was newly recorded, next milestone, and newly granted rewards.
7. Snapshot/profile reads return streak data from account-level tables, not client-synced seasonal player state.

## Abuse and correctness controls
- Do not accept streak count, claim date, milestone, or reward IDs from the client.
- Use database UTC date (or one explicitly configured game timezone) consistently. Do not mix browser local dates, Telegram timestamps, and database dates.
- Enforce one claim per account per date with a database unique constraint and transaction/row locking.
- Authenticate Telegram identity before any claim. A client-side button is presentation only; the server claim is authoritative.
- Make milestone grants idempotent using the unique (account_id, reward_code) key.
- Do not grant the one-year castle skin repeatedly on retries or across seasons.
- Keep a permanent audit trail so support/admin tooling can inspect claim history without mutating it.

## API and UI integration
- Add a small account-level streak summary to the authenticated bootstrap response and the /api/v2/me response (or a dedicated /api/v2/me/streak read route).
- Add a dedicated Daily Streak section to the player's Profile. It must visibly show both the current streak (consecutive days) and the best-ever streak (personal record), as separate values; also show today's claim status and progress toward the next milestone.
- The profile values are read-only server data. The current streak may reset after a missed day, but the best-ever streak must remain permanently preserved.
- Keep the streak summary visible in the profile across season changes; do not hide it when a new season starts.
- Trigger the claim automatically during authenticated game entry; do not require a separate manual claim button.
- Provide clear missed-day feedback and show milestone reward previews. The 365-day castle skin should be visibly marked as an exclusive permanent reward.
- Keep the system separate from the 45-day seasonal leaderboard and pirate-invasion reward snapshots.

## Required tests before release
- First authenticated entry creates day 1.
- Repeated entry on the same UTC date does not increment.
- Next UTC date increments exactly once.
- A gap of at least one full UTC date resets current streak to 1 and preserves best streak.
- Concurrent duplicate requests produce one claim and one increment.
- UTC midnight boundary behaves consistently regardless of client timezone.
- 365-day milestone is granted exactly once and persists after season rollover.
- Client attempts to forge dates, streak counts, or reward IDs are ignored/rejected.
- Banned/unauthenticated accounts cannot claim.