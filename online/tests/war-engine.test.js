import test from 'node:test';
import assert from 'node:assert/strict';
import {cleanArmy,armyPower,armyCount,lossesFor,subtractArmy,resolvePlayerBattle,marchDurationSeconds} from '../worker/lib/war-engine.js';

test('war engine rejects client-injected troop types and malformed counts',()=>{
  assert.throws(()=>cleanArmy({dragon:10}),/invalid_troop_type/);
  assert.throws(()=>cleanArmy({swordsman:-1}),/invalid_troop_count/);
  assert.throws(()=>cleanArmy({swordsman:1.5}),/invalid_troop_count/);
});
test('war engine calculates power and troop totals from the allowlist',()=>{
  const army=cleanArmy({swordsman:10,archer:5,spy:3});
  assert.equal(armyPower(army),190);
  assert.equal(armyCount(army),18);
});
test('battle results conserve troops and never create negative survivors',()=>{
  const result=resolvePlayerBattle({swordsman:100,archer:50},{spearman:80,guard:20},{wallLevel:4});
  for(const [kind,count] of Object.entries(result.attackerLosses))assert.ok(count<=({swordsman:100,archer:50}[kind]||0));
  for(const [kind,count] of Object.entries(result.attackerSurvivors))assert.ok(count>=0);
  assert.equal(armyCount(result.attackerSurvivors)+armyCount(result.attackerLosses),150);
});
test('march duration uses server coordinates and clamps implausible speeds',()=>{
  assert.equal(marchDurationSeconds({x:0,y:0},{x:3,y:4},{speed:.1,minSeconds:1}),50);
  assert.equal(marchDurationSeconds({x:0,y:0},{x:3,y:4},{speed:100,minSeconds:30}),30);
});

test('commander weakness scales with the exposed share of the weak class (matches client combat.js)',()=>{
  const mods={weakTo:'archer',weakPenalty:0.4};
  const pure=resolvePlayerBattle({swordsman:1000},{archer:1000},{attackerMods:mods});
  const mixed=resolvePlayerBattle({swordsman:1000},{guard:999,archer:1},{attackerMods:mods});
  const plain=resolvePlayerBattle({swordsman:1000},{guard:999,archer:1});
  assert.ok(mixed.attackerPower>plain.attackerPower*0.99,'single archer should barely affect attacker power');
  const base=resolvePlayerBattle({swordsman:1000},{archer:1000});
  assert.ok(pure.attackerPower<base.attackerPower);
  assert.ok(pure.attackerPower>=base.attackerPower*0.55-1e-9);
});
