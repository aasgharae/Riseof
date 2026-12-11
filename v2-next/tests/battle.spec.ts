import { describe, expect, it } from "vitest";
import {
  armyCount, armyPower, armyDefensePower, classCounterMultiplier,
  cleanArmy, marchDurationSeconds, resolveClash, resolvePlayerBattle
} from "../packages/domain/src/battle.js";

describe("authoritative V2 battle engine", () => {
  it("rejects invalid troop types, counts and oversized armies", () => {
    expect(() => cleanArmy({ wizard: 1 })).toThrow("invalid_troop_type");
    expect(() => cleanArmy({ swordsman: -1 })).toThrow("invalid_troop_count");
    expect(() => cleanArmy({ swordsman: 100, archer: 100 }, { maxTotal: 150 })).toThrow("troop_totals_too_large");
  });

  it("keeps attack and defense as separate troop attributes", () => {
    const army = { swordsman: 10, guard: 10, spy: 20 };
    expect(armyCount(army)).toBe(20);
    expect(armyPower(army)).toBe(1100);
    expect(armyDefensePower(army)).toBe(1100);
  });

  it("uses defender defense rather than its attack value", () => {
    const result = resolvePlayerBattle({ swordsman: 10 }, { guard: 10 });
    expect(result.attackerPower).toBeCloseTo(569.25, 8);
    expect(result.defenderPower).toBeCloseTo(672.75, 8);
    expect(result.win).toBe(false);
  });

  it("applies separate, directional class matchups to attack and defense", () => {
    const spearAttack = classCounterMultiplier({ spearman: 100 }, { cavalry: 100 });
    const cavalryAttack = classCounterMultiplier({ cavalry: 100 }, { spearman: 100 });
    expect(spearAttack).toBeGreaterThan(cavalryAttack);

    const defendedBySpears = resolvePlayerBattle({ cavalry: 100 }, { spearman: 100 });
    const defendedByCavalry = resolvePlayerBattle({ spearman: 100 }, { cavalry: 100 });
    expect(defendedBySpears.defenderCounter).toBeGreaterThan(defendedByCavalry.defenderCounter);
  });

  it("resolves deterministic battles and preserves spy units", () => {
    const result = resolveClash({ swordsman: 100, spy: 5 }, { archer: 10 }, { wallLevel: 1 });
    expect(result.win).toBe(true);
    expect(result.attackerCount).toBe(100);
    expect(result.attackerSurvivors.spy).toBe(5);
    expect(result.attackerSurvivors.swordsman).toBeGreaterThan(0);
  });

  it("keeps spies completely outside attack and defense calculations", () => {
    const withoutSpies = resolveClash({ swordsman: 100 }, { archer: 30 });
    const withSpies = resolveClash({ swordsman: 100, spy: 70000 }, { archer: 30, spy: 65000 });
    expect(withSpies.attackerPower).toBe(withoutSpies.attackerPower);
    expect(withSpies.defenderPower).toBe(withoutSpies.defenderPower);
    expect(withSpies.attackerCount).toBe(withoutSpies.attackerCount);
    expect(withSpies.defenderCount).toBe(withoutSpies.defenderCount);
    expect(withSpies.attackerSurvivors.spy).toBe(70000);
    expect(withSpies.defenderSurvivors.spy).toBe(65000);
    expect(withSpies.attackerLosses.spy).toBeUndefined();
    expect(withSpies.defenderLosses.spy).toBeUndefined();
  });

  it("applies wall and home defence modifiers", () => {
    const open = resolvePlayerBattle({ swordsman: 100 }, { swordsman: 30 });
    const fortified = resolvePlayerBattle({ swordsman: 100 }, { swordsman: 30 }, { wallLevel: 20, defenderMods: { home: 0.2 } });
    expect(fortified.defenderPower).toBeGreaterThan(open.defenderPower);
  });

  it("calculates march ETA from world coordinates and validates routes", () => {
    expect(marchDurationSeconds({ x: 0, y: 0 }, { x: 10, y: 0 }, { speed: 1, minSeconds: 1 })).toBe(10);
    expect(() => marchDurationSeconds({ x: 1, y: 1 }, { x: 1, y: 1 })).toThrow("invalid_march_route");
  });
});
