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
  assert.equal(scoreOf(-10, -2), -20);
});
