import test from "node:test";
import assert from "node:assert/strict";
import { ensureEnergy, spendEnergy } from "../energy.js";
import { addWounded, healCost, healTime, hospitalRoom } from "../hospital.js";
test("TypeScript energy runtime resets at the next local calendar day",()=>{
 const state={energy:{v:4,day:"2026-12-06"}},now=new Date(2026,11,7,0,1).getTime();
 assert.equal(ensureEnergy(state,now).v,100);assert.equal(spendEnergy(state,10,now),true);
 assert.equal(state.energy.v,90);assert.equal(spendEnergy(state,100,now),false);
});
test("TypeScript hospital runtime respects capacity and keeps treatment costs",()=>{
 const state={buildings:[{type:"hospital",level:1}],wounded:{},healing:[{count:10}]};
 assert.equal(hospitalRoom(state),265);const result=addWounded(state,{swordsman:1000});
 assert.equal(result.wounded,265);assert.equal(result.dead,735);assert.equal(state.wounded.swordsman,265);
 assert.deepEqual(healCost("swordsman",10),{food:70,wood:18,iron:18});assert.ok(healTime("swordsman",10,1)>0);
});
