import test from "node:test";
import assert from "node:assert/strict";
import { armyCount, armyPower, battle, carryLimit, classShares, marginFactor } from "../combat.js";
test("TypeScript combat engine preserves class weighting and army power",()=>{
 const army={swordsman:10,spearman:5,spy:20};
 assert.equal(armyCount(army),35);
 assert.equal(armyPower(army),170);
 const shares=classShares(army);
 assert.equal(shares.inf,120/170);
 assert.equal(shares.spear,50/170);
});
test("TypeScript combat engine produces bounded losses and carry capacity",()=>{
 const result=battle({swordsman:100},{army:{spearman:30}},0,15);
 assert.equal(typeof result.win,"boolean");
 assert.ok(result.aLoss>=0.01&&result.aLoss<=0.95);
 assert.ok(result.dLoss>=0&&result.dLoss<=1);
 assert.deepEqual(carryLimit({food:1000,wood:1000},10).loot,{food:200,wood:200});
 assert.equal(marginFactor(2.02),1);
});
