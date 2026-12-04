import test from "node:test";
import assert from "node:assert/strict";
import { resolveClash, splitSpies, lootFor, captureOutcome, garrisonAt, isProtected } from "../worker/lib/engine/core.js";

test("spies are preserved as reconnaissance and excluded from casualties", () => {
  const a = splitSpies({ swordsman: 20, spy: 7 });
  assert.deepEqual(a, { fighters: { swordsman: 20 }, spies: 7 });
  const result = resolveClash({
    attacker: { army: { swordsman: 100, spy: 7 } },
    defender: { army: { spearman: 20, spy: 5 }, wall: 0 }
  });
  assert.equal(result.attackerSurvivors.spy, 7);
  assert.equal(result.defenderSurvivors.spy, 5);
  assert.equal(result.attackerLosses.spy, undefined);
  assert.equal(result.defenderLosses.spy, undefined);
});

test("loot is zero on defeat and bounded by the requested share on victory", () => {
  assert.deepEqual(lootFor(false, { food: 100, wood: 50 }, 1), {});
  assert.deepEqual(lootFor(true, { food: 100, wood: 50 }, 0.5), { food: 50, wood: 25, stone: 0, iron: 0 });
});

test("capture rules never allow recapturing an already owned settlement", () => {
  assert.deepEqual(captureOutcome({ win: false, target: { level: 4 }, attackerPlayerId: "p1" }), { captured: false, level: 4 });
  assert.deepEqual(captureOutcome({ win: true, target: { level: 4, owner_player_id: "p1" }, attackerPlayerId: "p1" }), { captured: false, level: 4 });
  assert.deepEqual(captureOutcome({ win: true, target: { level: 4, owner_player_id: null }, attackerPlayerId: "p1" }), { captured: true, level: 5 });
  assert.equal(captureOutcome({ win: true, target: { level: 30 }, attackerPlayerId: "p1" }).level, 30);
});

test("captured garrison reconstruction is gradual and never exceeds target", () => {
  const start = Date.parse("2026-01-01T00:00:00Z");
  assert.deepEqual(garrisonAt({ initial: { swordsman: 10 }, target: { swordsman: 100 }, startedAt: start, now: start }).garrison, { swordsman: 10 });
  assert.deepEqual(garrisonAt({ initial: { swordsman: 10 }, target: { swordsman: 100 }, startedAt: start, now: start + 3 * 3600e3 }).garrison, { swordsman: 50 });
  const done = garrisonAt({ initial: { swordsman: 10 }, target: { swordsman: 100 }, startedAt: start, now: start + 7 * 3600e3 });
  assert.deepEqual(done, { garrison: { swordsman: 100 }, done: true });
});

test("capture protection uses server timestamps", () => {
  const now = Date.parse("2026-01-01T00:00:00Z");
  assert.equal(isProtected(new Date(now + 1000).toISOString(), now), true);
  assert.equal(isProtected(new Date(now - 1000).toISOString(), now), false);
});
