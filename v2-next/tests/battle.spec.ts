import { describe, expect, it } from "vitest";
import { armyCount, armyPower, cleanArmy, marchDurationSeconds, resolvePlayerBattle } from "../packages/domain/src/battle.js";

describe("authoritative V2 battle engine", () => {
  it("rejects invalid troop types, counts and oversized armies", () => {
    expect(() => cleanArmy({ wizard: 1 })).toThrow("invalid_troop_type");
    expect(() => cleanArmy({ swordsman: -1 })).toThrow("invalid_troop_count");
    expect(() => cleanArmy({ swordsman: 100, archer: 100 }, { maxTotal: 150 })).toThrow("troop_totals_too_large");
  });

  it("computes army power from the shared troop catalog", () => {
    const army = { swordsman: 10, archer: 5, spy: 20 };
    expect(armyCount(army)).toBe(35);
    expect(armyPower(army)).toBe(190);
  });

  it("resolves deterministic battles and preserves spy units", () => {
    const result = resolvePlayerBattle({ swordsman: 100, spy: 5 }, { archer: 10 }, { wallLevel: 1 });
    expect(result.win).toBe(true);
    expect(result.attackerCount).toBe(100);
    expect(result.attackerSurvivors.spy).toBeUndefined();
    expect(result.attackerSurvivors.swordsman).toBeGreaterThan(0);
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
