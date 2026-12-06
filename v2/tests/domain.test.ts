import {describe,it,expect} from "vitest";
import {topUpSeasonStartGold} from "../packages/domain/src/economy.js";
import {compareNewestFirst,clampPageSize} from "../packages/domain/src/chat.js";
import {assertItemDefinition} from "../packages/domain/src/items.js";
import {CACHE_POLICIES,scopedCacheKey} from "../packages/domain/src/cache.js";
describe("season start gold",()=>{it.each([[0,3000],[1,2999],[2999,1],[3000,0],[3001,0],[9000,0]])("tops up only the shortfall",(balance,credit)=>{const r=topUpSeasonStartGold(balance);expect(r.credit).toBe(credit);expect(r.after).toBe(Math.max(3000,balance))});it("rejects negative values",()=>expect(()=>topUpSeasonStartGold(-1)).toThrow())});
describe("chat",()=>{it("orders newest first with deterministic ID tie-break",()=>expect(compareNewestFirst({createdAt:"2026-01-01",id:"a"},{createdAt:"2026-01-01",id:"b"})).toBeGreaterThan(0));it("limits page size",()=>{expect(clampPageSize(999)).toBe(100);expect(clampPageSize(0)).toBe(1)})});
describe("items",()=>{it("rejects implicit seasonal permanence",()=>expect(()=>assertItemDefinition({code:"season.skin",scope:"seasonal",transferPolicy:"keep_permanent"})).toThrow());it("requires event expiry",()=>expect(()=>assertItemDefinition({code:"event.token",scope:"event",transferPolicy:"expire"})).toThrow())});
describe("cache",()=>{it("does not cache private game data",()=>{expect(CACHE_POLICIES.privatePlayerState.ttlSeconds).toBe(0);expect(CACHE_POLICIES.privateMessages.ttlSeconds).toBe(0)});it("isolates player cache keys",()=>expect(scopedCacheKey("x","p1","w","s")).not.toBe(scopedCacheKey("x","p2","w","s")))})
import {addResources,assertArmyTotal,MAX_ARMY_PER_PLAYER,BASE_AVATARS,COMMANDERS,NPC_FACTIONS} from "../packages/domain/src/gameplay.js";
describe("gameplay invariants",()=>{
 it("keeps resource production uncapped",()=>{const r=addResources({food:100n,wood:0n,stone:0n,iron:0n},{food:999999999999n,wood:2n,stone:3n,iron:4n});expect(r.food).toBe(1000000000099n)});
 it("enforces the ten-million total army cap",()=>{expect(assertArmyTotal([6000000n,4000000n])).toBe(10000000n);expect(()=>assertArmyTotal([10000000n,1n])).toThrow()});
 it("retains the four fixed avatars, twelve commanders and five NPC factions",()=>{expect(BASE_AVATARS).toHaveLength(4);expect(COMMANDERS).toHaveLength(12);expect(NPC_FACTIONS).toHaveLength(5);expect(MAX_ARMY_PER_PLAYER).toBe(10000000)});
});
