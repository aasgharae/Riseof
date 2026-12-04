import test from "node:test";
import assert from "node:assert/strict";
import { dist, seasonDay, powerCurve, regrow, pickRaidTarget, rivalOf, pickWarTarget } from "../worker/lib/engine/npc-ai.js";

test("distance and season progress are deterministic and bounded", () => {
  assert.equal(dist({ x: 0, y: 0 }, { x: 3, y: 4 }), 5);
  assert.equal(seasonDay("2026-01-01T00:00:00Z", Date.parse("2026-01-20T00:00:00Z")), 19);
  assert.equal(seasonDay("2026-01-01T00:00:00Z", Date.parse("2026-03-01T00:00:00Z")), 45);
  assert.equal(powerCurve(45), 1.6);
});

test("NPC garrisons regrow toward but never beyond the seasonal target", () => {
  const next = regrow({ swordsman: 90 }, { swordsman: 100 }, 10, 0);
  assert.equal(next.swordsman, 100);
  assert.equal(regrow({ swordsman: 110 }, { swordsman: 100 }, 10, 0).swordsman, 110);
});

test("NPC raid target prefers a valid recent aggressor, otherwise nearest valid target", () => {
  const players = [
    { playerId: "near", distance: 10, power: 100 },
    { playerId: "revenge", distance: 30, power: 100 }
  ];
  const npc = { ai_state: { grudge: { playerId: "revenge", at: new Date(1000).toISOString() } } };
  assert.equal(pickRaidTarget({ npc, raidPower: 100, players, now: 2000 }).target.playerId, "revenge");
  assert.equal(pickRaidTarget({ npc: {}, raidPower: 100, players }).target.playerId, "near");
});

test("regional rivals rotate by faction and season block", () => {
  assert.ok(rivalOf("siah-jamegan", 1, 0));
  assert.equal(rivalOf("unknown", 1, 0), null);
  const source = { id: "a", faction_id: "siah-jamegan" };
  const candidates = [
    { id: "b", faction_id: "daylamian", distance: 5, power: 50 },
    { id: "c", faction_id: "espahbadan", distance: 8, power: 50 }
  ];
  assert.ok(pickWarTarget({ source, candidates, sourcePower: 100, seasonNumber: 1, day: 0 }));
});
