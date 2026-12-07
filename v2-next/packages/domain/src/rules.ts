export const SEASON_LENGTH_MS = 45 * 24 * 60 * 60 * 1000;
export const MAX_MAP_COORDINATE = 19_999;
export const MAX_REAL_PLAYERS_PER_WORLD = 500;
export const NPC_SETTLEMENT_TARGET = 600;

export type ResourceCode = "food" | "wood" | "stone" | "iron";
export type QueueType = "building" | "training" | "healing";

export function isValidSeasonWindow(startsAt: Date, endsAt: Date): boolean {
  const start = startsAt.getTime();
  const end = endsAt.getTime();
  return Number.isFinite(start) && Number.isFinite(end) && end - start === SEASON_LENGTH_MS;
}

export function isValidMapCoordinate(value: number): boolean {
  return Number.isSafeInteger(value) && value >= 0 && value <= MAX_MAP_COORDINATE;
}

export function isValidIdempotencyKey(value: unknown): value is string {
  return typeof value === "string" && /^[A-Za-z0-9:_-]{8,128}$/.test(value);
}

export function isResourceCode(value: unknown): value is ResourceCode {
  return value === "food" || value === "wood" || value === "stone" || value === "iron";
}

export function isQueueType(value: unknown): value is QueueType {
  return value === "building" || value === "training" || value === "healing";
}
