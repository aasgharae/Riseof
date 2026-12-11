import test from 'node:test';
import assert from 'node:assert/strict';
import { CONFIG, SEASON, WORLD_W, WORLD_H, CASTLE_COUNT, TROOPS } from '../config.js';

test('season duration has one source of truth', () => {
  assert.equal(SEASON.days, CONFIG.seasonLength);
  assert.equal(SEASON.days, 45);
});

test('world dimensions and NPC castle count are valid', () => {
  assert.ok(Number.isInteger(WORLD_W) && WORLD_W > 0);
  assert.ok(Number.isInteger(WORLD_H) && WORLD_H > 0);
  assert.ok(Number.isInteger(CASTLE_COUNT) && CASTLE_COUNT > 0);
});

test('canonical troop power, attack, and defense stay synchronized', () => {
  const expected = {
    swordsman: [55, 55, 45], spearman: [50, 50, 60],
    archer: [70, 70, 35], axeman: [75, 75, 40],
    guard: [55, 55, 65], cavalry: [80, 80, 45],
    camel: [85, 85, 45], knight: [90, 90, 60],
    royal: [85, 85, 65], ram: [70, 70, 35],
    ballista: [90, 90, 30], catapult: [100, 100, 25],
    spy: [0, 55, 40]
  };
  for (const [id, [power, attack, defense]] of Object.entries(expected)) {
    assert.equal(TROOPS[id].power, power, id + ' power');
    assert.equal(TROOPS[id].attack, attack, id + ' attack');
    assert.equal(TROOPS[id].defense, defense, id + ' defense');
  }
});
