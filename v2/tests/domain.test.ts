import {describe,it,expect} from "vitest";
import {topUpSeasonStartGold} from "../packages/domain/src/economy.js";
import {compareNewestFirst,clampPageSize} from "../packages/domain/src/chat.js";
import {assertItemDefinition} from "../packages/domain/src/items.js";
import {CACHE_POLICIES,scopedCacheKey} from "../packages/domain/src/cache.js";
describe("season start gold",()=>{it.each([[0,3000],[1,2999],[2999,1],[3000,0],[3001,0],[9000,0]])("tops up only the shortfall",(balance,credit)=>{const r=topUpSeasonStartGold(balance);expect(r.credit).toBe(credit);expect(r.after).toBe(Math.max(3000,balance))});it("rejects negative values",()=>expect(()=>topUpSeasonStartGold(-1)).toThrow())});
describe("chat",()=>{it("orders newest first with deterministic ID tie-break",()=>expect(compareNewestFirst({createdAt:"2026-01-01",id:"a"},{createdAt:"2026-01-01",id:"b"})).toBeGreaterThan(0));it("limits page size",()=>{expect(clampPageSize(999)).toBe(100);expect(clampPageSize(0)).toBe(1)})});
describe("items",()=>{it("rejects implicit seasonal permanence",()=>expect(()=>assertItemDefinition({code:"season.skin",scope:"seasonal",transferPolicy:"keep_permanent"})).toThrow());it("requires event expiry",()=>expect(()=>assertItemDefinition({code:"event.token",scope:"event",transferPolicy:"expire"})).toThrow())});
describe("cache",()=>{it("does not cache private game data",()=>{expect(CACHE_POLICIES.privatePlayerState.ttlSeconds).toBe(0);expect(CACHE_POLICIES.privateMessages.ttlSeconds).toBe(0);expect(CACHE_POLICIES.publicPlayerDirectory.ttlSeconds).toBe(0);expect(CACHE_POLICIES.publicWorldMetadata.ttlSeconds).toBe(0)});it("isolates player cache keys",()=>expect(scopedCacheKey("x","p1","w","s")).not.toBe(scopedCacheKey("x","p2","w","s")))})
import {addResources,assertArmyTotal,MAX_ARMY_PER_PLAYER,BASE_AVATARS,COMMANDERS as COMMANDER_IDS,NPC_FACTIONS} from "../packages/domain/src/gameplay.js";
describe("gameplay invariants",()=>{
 it("keeps resource production uncapped",()=>{const r=addResources({food:100n,wood:0n,stone:0n,iron:0n},{food:999999999999n,wood:2n,stone:3n,iron:4n});expect(r.food).toBe(1000000000099n)});
 it("enforces the ten-million total army cap",()=>{expect(assertArmyTotal([6000000n,4000000n])).toBe(10000000n);expect(()=>assertArmyTotal([10000000n,1n])).toThrow()});
 it("retains the four fixed avatars, twelve commanders and five NPC factions",()=>{expect(BASE_AVATARS).toHaveLength(4);expect(COMMANDER_IDS).toHaveLength(12);expect(NPC_FACTIONS).toHaveLength(5);expect(MAX_ARMY_PER_PLAYER).toBe(10000000)});
});

import {TROOPS,BUILDINGS,buildingUpgradeCost,buildingProduction,buildingUpgradeTime,troopTrainingCost,speedUpGoldCost,expeditionCapacity,COUNTER,resolveBattle,carryLoot} from "../packages/domain/src/rules.js";
describe("ported v13 economy and combat rules",()=>{
 it("retains troop catalog and building levels",()=>{expect(Object.keys(TROOPS)).toHaveLength(13);expect(Object.keys(BUILDINGS)).toHaveLength(10);expect(BUILDINGS.keep.max).toBe(30)});
 it("keeps gold out of troop and building costs",()=>{expect(troopTrainingCost("swordsman",10)).toEqual({food:600n,wood:0n,stone:0n,iron:200n});expect(buildingUpgradeCost(0)).toEqual({food:100n,wood:90n,stone:60n,iron:20n})});
 it("retains building production and speed-up price",()=>{expect(buildingProduction("farm",10).food).toBe(300n);expect(buildingUpgradeTime("keep",0)).toBe(400);expect(speedUpGoldCost(60)).toBe(2)});
 it("retains march capacity and class counter cycle",()=>{expect(expeditionCapacity(30)).toBe(70000);expect(COUNTER.inf.spear).toBe(1.5);expect(COUNTER.spear.cav).toBe(1.6)});
 it("resolves battle and limits loot to surviving carry capacity",()=>{const result=resolveBattle({royal:1000},{swordsman:10},0);expect(result.win).toBe(true);const loot=carryLoot({food:100000n,wood:100000n,stone:0n,iron:0n},10);expect(loot.capacity).toBe(400n);expect(loot.loot.food+loot.loot.wood).toBeLessThanOrEqual(400n)});
});

import {COMMANDERS as COMMANDER_DEFINITIONS,commanderEffects,commanderBattleModifiers,commanderUpgradeCost,commanderEnergyCost,commanderMarchCapacity,freeCommanders} from "../packages/domain/src/commanders.js";
describe("commander abilities",()=>{
 it("keeps all twelve commanders including Lagertha",()=>{expect(COMMANDER_DEFINITIONS).toHaveLength(12);expect(COMMANDER_DEFINITIONS.find(c=>c.id==="lagerta")?.name).toBe("لاگرتا")});
 it("scales commander powers by level and unlocks energy perk at level six",()=>{expect(commanderEffects("lagerta",2).atk).toBeCloseTo(.3808);expect(commanderEffects("morgana",5).energy).toBe(1);expect(commanderEffects("morgana",6).energy).toBe(2)});
 it("keeps upgrade, march and energy formulas",()=>{expect(commanderUpgradeCost(1)).toBe(1);expect(commanderUpgradeCost(4)).toBe(2);expect(commanderEnergyCost(5,{energy:1})).toBe(4);expect(commanderMarchCapacity(70000,{cap:.12})).toBe(70000)});
 it("translates commander class bonuses to battle multipliers",()=>{const mods=commanderBattleModifiers(commanderEffects("ariana",1));expect(mods.cls?.cav).toBeCloseTo(1.38);expect(mods.weakTo).toBe("spear")});
 it("does not assign a commander that is already busy",()=>{expect(freeCommanders(["lagerta","ariana"],["lagerta"])).toEqual(["ariana"])});
});

import {createSeason,bossPhase,bossWeakness,calculateBossHit,deterministicNpcBossScore,seasonRewardFor,BOSS_MAX_HITS,weightedSeasonScore,SEASON_SCORE_WEIGHTS} from "../packages/domain/src/season.js";
describe("45-day season and boss",()=>{
 it("uses a 45-day season and a 72-hour day 42-44 boss window",()=>{const s=createSeason(1,0);expect(s.end).toBe(45*86400000);expect(s.bossStart).toBe(41*86400000);expect(s.bossEnd).toBe(44*86400000);expect(bossPhase(s,s.bossStart-1)).toBe("before");expect(bossPhase(s,s.bossStart)).toBe("active");expect(bossPhase(s,s.bossEnd)).toBe("ended");expect(bossPhase(s,s.end-1)).toBe("ended")});
 it("rotates boss weakness every six hours",()=>{const s=createSeason(1,0);expect(bossWeakness(s,s.bossStart).weak).toBe("cav");expect(bossWeakness(s,s.bossStart+6*3600000).weak).toBe("archer")});
 it("applies boss weakness, resistance and commander bonuses",()=>{const s=createSeason(1,0);const hit=calculateBossHit({royal:1000},{atk:.1,boss:.2,cls:{cav:.2}},s,s.bossStart);expect(hit.damage).toBeGreaterThan(0);expect(hit.weak).toBe("cav");expect(hit.lossFraction).toBeGreaterThanOrEqual(.12)});
 it("caps deterministic NPC boss contribution at sixteen hits",()=>{expect(deterministicNpcBossScore({id:"n",name:"N",color:"#000",power:100,k:1,h:1},1)).toBe(1600);expect(BOSS_MAX_HITS).toBe(16)});
 it("retains season reward tiers",()=>{expect(seasonRewardFor(1,100).gold).toBe(3000);expect(seasonRewardFor(10,100).emblems).toBe(2);expect(seasonRewardFor(11,200).gold).toBe(800);expect(seasonRewardFor(50,100).gold).toBe(300);expect(seasonRewardFor(90,100).gold).toBe(100)});
});

import {parseBattleCommand,isRecord,isSafeInteger} from "../packages/shared/src/contracts.js";
import {resolveAuthoritativeBattle} from "../apps/worker/src/battle-engine.js";
import {previewBattle} from "../apps/web/src/battle-preview.js";
describe("shared contracts and authoritative battle engine",()=>{
 it("accepts only a minimal battle intent and strips client-supplied results",()=>{
  const parsed=parseBattleCommand({targetX:12,targetY:18,commanderCode:null,idempotencyKey:"123e4567-e89b-12d3-a456-426614174000",attackerCasualties:{royal:999},resources:{food:0},shield:false});
  expect(parsed).toEqual({targetX:12,targetY:18,commanderCode:null,idempotencyKey:"123e4567-e89b-12d3-a456-426614174000"});
 });
 it("rejects malformed or out-of-world commands",()=>{
  expect(parseBattleCommand({targetX:-1,targetY:2,commanderCode:null,idempotencyKey:"123e4567-e89b-12d3-a456-426614174000"})).toBeNull();
  expect(parseBattleCommand({targetX:2,targetY:2,commanderCode:42,idempotencyKey:"123e4567-e89b-12d3-a456-426614174000"})).toBeNull();
  expect(isRecord([])).toBe(false);expect(isSafeInteger(1.2)).toBe(false);
 });
 it("uses the same shared formula for the worker and domain compatibility exports",()=>{
  const attacker={royal:1200,knight:400,ram:30};
  const defender={swordsman:700,archer:300};
  const shared=resolveBattle(attacker,defender,8);
  const worker=resolveAuthoritativeBattle({attacker,defender,wallLevel:8,commanderCode:null,commanderLevel:null});
  expect(worker).toEqual(shared);
  expect(previewBattle(attacker,defender,8,null,null)).toEqual(worker);
 });
 it("applies the server-loaded commander level, knight bonus and wall interaction",()=>{
  const plain=resolveAuthoritativeBattle({attacker:{knight:1000},defender:{swordsman:700},wallLevel:12,commanderCode:null,commanderLevel:null});
  const led=resolveAuthoritativeBattle({attacker:{knight:1000},defender:{swordsman:700},wallLevel:12,commanderCode:"lagerta",commanderLevel:5});
  expect(led.attack).toBeGreaterThan(plain.attack);
  expect(led.defence).toBe(plain.defence);
 });
});

describe("shared battle input validation",()=>{
 it("rejects negative, fractional, unknown and oversized armies",()=>{
  expect(()=>resolveAuthoritativeBattle({attacker:{swordsman:-1},defender:{},wallLevel:0,commanderCode:null,commanderLevel:null})).toThrow("invalid_army");
  expect(()=>resolveAuthoritativeBattle({attacker:{swordsman:1.5},defender:{},wallLevel:0,commanderCode:null,commanderLevel:null})).toThrow("invalid_army");
  expect(()=>resolveAuthoritativeBattle({attacker:{unknown:1} as never,defender:{},wallLevel:0,commanderCode:null,commanderLevel:null})).toThrow("invalid_army");
  expect(()=>resolveAuthoritativeBattle({attacker:{swordsman:10000001},defender:{},wallLevel:0,commanderCode:null,commanderLevel:null})).toThrow("army_limit_exceeded");
 });
});

describe("weighted final season score",()=>{
 it("applies exactly 70/15/15 to normalized season leaders",()=>{
  expect(SEASON_SCORE_WEIGHTS).toEqual({boss:0.70,kills:0.15,clanCaptures:0.15});
  expect(weightedSeasonScore({bossDamage:100,kills:50,clanCaptures:20},{bossDamage:100,kills:100,clanCaptures:20})).toBe(925000);
 });
 it("gives no points for an empty category and rejects invalid metrics",()=>{
  expect(weightedSeasonScore({bossDamage:0,kills:0,clanCaptures:0},{bossDamage:0,kills:0,clanCaptures:0})).toBe(0);
  expect(()=>weightedSeasonScore({bossDamage:-1,kills:0,clanCaptures:0},{bossDamage:1,kills:1,clanCaptures:1})).toThrow("invalid_season_metrics");
 });
});
