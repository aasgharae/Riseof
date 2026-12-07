import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import { SEASON_DAYS, REWARD_TABLE, rewardFor, scoreOf } from "../worker/lib/engine/season.js";

test("competitive season is 45 days and migration provides a separate day-46 settlement window", () => {
  assert.equal(SEASON_DAYS, 45);
  const migration = fs.readFileSync(new URL("../worker/migrations/017_engine_core.sql", import.meta.url), "utf8");
  assert.match(migration, /settlement_ends_at timestamptz/);
  assert.match(migration, /standings_frozen_at timestamptz/);
});

test("season reward tiers are monotonic by rank and include the expected top prizes", () => {
  assert.deepEqual(rewardFor(1), REWARD_TABLE[0]);
  assert.deepEqual(rewardFor(2), REWARD_TABLE[1]);
  assert.deepEqual(rewardFor(10), REWARD_TABLE[3]);
  assert.deepEqual(rewardFor(50), REWARD_TABLE[4]);
  assert.deepEqual(rewardFor(51), REWARD_TABLE[5]);
});

test("season score combines army power and kills deterministically", () => {
  assert.equal(scoreOf(12345, 7), 193);
  assert.equal(scoreOf(-10, -2), -21);
});


test("season rollover stores permanent winners and special achievements before deleting temporary standings", () => {
  const migration = fs.readFileSync(new URL("../worker/migrations/023_season_rollover_cleanup.sql", import.meta.url), "utf8");
  assert.match(migration, /CREATE TABLE IF NOT EXISTS season_winners/);
  assert.match(migration, /CREATE TABLE IF NOT EXISTS account_achievements/);
  assert.match(migration, /INSERT INTO season_winners/);
  assert.match(migration, /INSERT INTO account_achievements/);
  assert.match(migration, /DELETE FROM season_scores/);
});

test("season rollover resets seasonal progress but preserves account gold and cosmetics", () => {
  const migration = fs.readFileSync(new URL("../worker/migrations/023_season_rollover_cleanup.sql", import.meta.url), "utf8");
  assert.match(migration, /UPDATE players[\s\S]*?'resources',[\s\S]*?'buildings'/);
  assert.match(migration, /'profile',CASE WHEN jsonb_typeof\(state->'profile'\)='object'/);
  assert.match(migration, /player_skins/);
  assert.match(migration, /rise_finalize_season/);
  assert.doesNotMatch(migration, /DELETE FROM wallets/);
  assert.doesNotMatch(migration, /DELETE FROM gold_ledger/);
  assert.doesNotMatch(migration, /DELETE FROM player_skins/);
});

test("season rollover removes season chat, battle reports, marches and clan membership", () => {
  const migration = fs.readFileSync(new URL("../worker/migrations/023_season_rollover_cleanup.sql", import.meta.url), "utf8");
  for (const table of ["chat_messages", "game_battle_reports", "marches", "npc_player_marches", "npc_marches", "social_clans", "social_clan_members", "social_clan_requests"]) {
    assert.match(migration, new RegExp("DELETE FROM " + table));
  }
});


test("season engine uses the atomic finalizer after all rewards are paid", () => {
  const engine = fs.readFileSync(new URL("../worker/lib/engine/season.js", import.meta.url), "utf8");
  assert.match(engine, /rise_finalize_season\(\$1::uuid,\$2::uuid,\$3::int,\$4::jsonb\)/);
  assert.match(engine, /if \(Number\(remaining\[0\]\?\.n\) > 0\)/);
  assert.doesNotMatch(engine, /season_soft_reset/);
});

test("manual admin season rollover cannot bypass settlement and cleanup", () => {
  const worker = fs.readFileSync(new URL("../worker/index.js", import.meta.url), "utf8");
  const start = worker.indexOf('if (command === "/season")');
  const end = worker.indexOf('if (command === "/gold"', start);
  const command = worker.slice(start, end);
  assert.match(command, /closeSeason\(adminSql/);
  assert.match(command, /force:true/);
  assert.doesNotMatch(command, /UPDATE worlds SET season_number=season_number\+1/);
  assert.match(worker, /api\/game\/season\/winners/);
  assert.match(worker, /api\/game\/achievements/);
});


test("season reset versions the fresh state so stale local progress cannot be re-imported", () => {
  const migration = fs.readFileSync(new URL("../worker/migrations/023_season_rollover_cleanup.sql", import.meta.url), "utf8");
  const app = fs.readFileSync(new URL("../../app.js", import.meta.url), "utf8");
  assert.match(migration, /'stateVersion',1/);
  assert.match(migration, /'seasonResetAt',v_now::text/);
  assert.match(app, /seasonChanged=!!remote\.seasonResetAt/);
  assert.match(app, /connectRiseOnlineV2/);
  assert.match(app, /marches:seasonChanged\?\[\]/);
  assert.match(app, /pastSeasons:\[\],seasonsList:\[\],mySeason:null/);
});


test("season rollover safety patch preserves the global notification outbox until rows are world-scoped", () => {
  const migration = fs.readFileSync(new URL("../worker/migrations/024_scope_season_cleanup.sql", import.meta.url), "utf8");
  assert.match(migration, /CREATE OR REPLACE FUNCTION rise_finalize_season/);
  assert.match(migration, /Intentionally preserve notification_outbox/);
  assert.doesNotMatch(migration, /DELETE FROM notification_outbox/);
  assert.match(migration, /DELETE FROM chat_messages WHERE world_id=p_world_id/);
  assert.match(migration, /DELETE FROM game_battle_reports WHERE world_id=p_world_id/);
});
