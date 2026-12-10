import { describe, expect, it } from "vitest";
import { cleanArmy } from "../packages/domain/src/battle.js";
import {
  isQueueType,
  isResourceCode,
  isValidIdempotencyKey,
  isValidMapCoordinate,
  isValidSeasonWindow,
  MAP_HEIGHT,
  MAP_WIDTH,
  MAX_REAL_PLAYERS_PER_WORLD,
  NPC_SETTLEMENT_TARGET,
  SEASON_LENGTH_MS
} from "../packages/domain/src/rules.js";

describe("V2 rewrite foundation rules", () => {
  it("allows a single troop type to fill the 70k expedition limit", () => {
    expect(cleanArmy({ catapult: 70000 }, { maxPerType: 1000000, maxTotal: 70000 })).toEqual({ catapult: 70000 });
    expect(() => cleanArmy({ catapult: 70001 }, { maxPerType: 1000000, maxTotal: 70000 })).toThrow("troop_totals_too_large");
  });

  it("uses an exact 45-day season", () => {
    const start = new Date("2027-01-01T00:00:00.000Z");
    expect(isValidSeasonWindow(start, new Date(start.getTime() + SEASON_LENGTH_MS))).toBe(true);
    expect(isValidSeasonWindow(start, new Date(start.getTime() + SEASON_LENGTH_MS - 1))).toBe(false);
  });

  it("uses the classic 800 by 560 Canvas coordinate grid", () => {
    expect(isValidMapCoordinate(0, 0)).toBe(true);
    expect(isValidMapCoordinate(MAP_WIDTH - 1, MAP_HEIGHT - 1)).toBe(true);
    expect(isValidMapCoordinate(MAP_WIDTH, 0)).toBe(false);
    expect(isValidMapCoordinate(0, MAP_HEIGHT)).toBe(false);
    expect(isValidMapCoordinate(-1, 0)).toBe(false);
    expect(isValidMapCoordinate(1.5, 2)).toBe(false);
  });

  it("validates idempotency keys strictly", () => {
    expect(isValidIdempotencyKey("march:12345678")).toBe(true);
    expect(isValidIdempotencyKey("short")).toBe(false);
    expect(isValidIdempotencyKey("not valid!")).toBe(false);
    expect(isValidIdempotencyKey(null)).toBe(false);
  });

  it("keeps resource and queue vocabularies closed", () => {
    expect(isResourceCode("wood")).toBe(true);
    expect(isResourceCode("gold")).toBe(false);
    expect(isQueueType("training")).toBe(true);
    expect(isQueueType("march")).toBe(false);
  });

  it("records the intended world scale", () => {
    expect(NPC_SETTLEMENT_TARGET).toBe(600);
    expect(MAX_REAL_PLAYERS_PER_WORLD).toBe(500);
  });
});
