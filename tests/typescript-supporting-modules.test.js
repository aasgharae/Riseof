import test from "node:test";
import assert from "node:assert/strict";
import { BASE_AVATARS, HERO_SKINS, CASTLE_SKINS, DEFAULT_AVATAR_ID, avatarById, castleSkinById, seasonCosmetics } from "../cosmetics.js";
import { ownedArmy, boardEntries, rankBoard, factionBoard, npcKillsInit, npcTick } from "../leaderboard.js";
import { enemySpies, enemySpyStrength, mySpyStrength, estPower, getIntel, runSpy } from "../spy.js";

test("TypeScript cosmetics preserve four fixed base avatars and seasonal skins", () => {
  assert.equal(BASE_AVATARS.length, 4);
  assert.equal(DEFAULT_AVATAR_ID, BASE_AVATARS[0].id);
  assert.equal(HERO_SKINS.length, 8);
  assert.equal(CASTLE_SKINS.length, 8);
  assert.equal(avatarById("base-warrior-f").id, "base-warrior-f");
  assert.equal(castleSkinById("castle-ice").id, "castle-ice");
  assert.equal(seasonCosmetics(1).hero.id, "hero-dragon");
});

test("TypeScript leaderboard counts home, outbound marches and camps but excludes incoming armies", () => {
  const state = {
    troops: { swordsman: 10 },
    marches: [{ incoming: false, army: { swordsman: 5 } }, { incoming: true, army: { swordsman: 90 } }],
    camps: [{ army: { archer: 2 } }],
    players: [{ id: "p1", name: "Player", telegramId: "101", power: 500, kills: 4 }, { id: "npc", isNpc: true, power: 9999 }],
    buildings: [{ type: "keep", level: 2 }],
    kills: 8,
    tribes: [{ id: "n1", faction: "north", power: 50, kills: 2 }],
    factionKills: { north: 3 }
  };
  const army = ownedArmy(state);
  assert.equal(army.swordsman, 15);
  assert.equal(army.archer, 2);
  assert.equal(boardEntries(state).length, 2);
  assert.equal(rankBoard(state, "power")[0].name, "Player");
  assert.equal(factionBoard(state, [{ id: "north", name: "North" }])[0].conquered, 3);
  assert.ok(npcKillsInit({ swordsman: 10 }, () => 0) >= 10);
  const npcState = { tribes: [{ kills: 0, garrison: { swordsman: 10 } }] };
  npcTick(npcState, () => 0, 1);
  assert.equal(npcState.tribes[0].kills, 1);
});

test("TypeScript spy rules keep intel expiry and success/failure calculations", () => {
  const target = { id: "cave-1", level: 1, power: 100, garrison: { swordsman: 3 }, loot: { food: 100 }, kind: "cave", item: true };
  assert.equal(enemySpies(target), 6);
  assert.ok(enemySpyStrength(target) > 6);
  assert.equal(mySpyStrength(10, 0.2), 12);
  assert.ok(estPower(target) > 0);
  const state = { intel: { "cave-1": { t: 1000, level: 1 } } };
  assert.ok(getIntel(state, "cave-1", 2000));
  assert.equal(getIntel(state, "cave-1", 10000000), null);
  const success = runSpy({ intel: {} }, target, 10, 0.9, () => 0, 5000);
  assert.equal(success.ok, true);
  assert.equal(success.intel.aura, true);
  const failure = runSpy({ intel: {} }, target, 1, 0, () => 0, 5000);
  assert.equal(failure.ok, false);
});
