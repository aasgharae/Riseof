import test from "node:test";
import assert from "node:assert/strict";
import {
  SAVE_KEY, setPlayerStorageId, freshState, ensureDefaults, storageCap, addLog, migrateNpcPower
} from "../state.js";

test("TypeScript state module preserves isolated player save keys and live exports", () => {
  setPlayerStorageId("tg:player/42");
  assert.equal(SAVE_KEY, "village_rise_v9_tgplayer42");
  setPlayerStorageId(null);
  assert.equal(SAVE_KEY, "village_rise_v9");
});

test("TypeScript state module keeps the classic starting state and defaults", () => {
  const state = ensureDefaults(freshState());
  assert.equal(state.v, 9);
  assert.equal(state.resources.food, 100000);
  assert.equal(state.resources.gold, 0);
  assert.ok(state.buildings.some(building => building.type === "hospital"));
  assert.ok(state.buildings.some(building => building.type === "hideout"));
  assert.equal(storageCap(state), 15000);
  addLog(state, "info", "state-ts-check");
  assert.equal(state.log[0].text, "state-ts-check");
});

test("TypeScript NPC power migration is idempotent", () => {
  const state = { npcPowerV: 3, tribes: [], sites: [], respawns: [] };
  assert.equal(migrateNpcPower(state), state);
  assert.equal(state.npcPowerV, 3);
});
