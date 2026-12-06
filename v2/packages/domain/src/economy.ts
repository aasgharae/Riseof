export const SEASON_START_GOLD_FLOOR = 3_000;
export type GoldAdjustment = Readonly<{before:number;credit:number;after:number}>;
/** A floor, never a cap: bought or saved gold above the floor is untouched. */
export function topUpSeasonStartGold(balance:number,floor=SEASON_START_GOLD_FLOOR):GoldAdjustment {
 if(!Number.isSafeInteger(balance)||balance<0) throw new RangeError("invalid_gold_balance");
 if(!Number.isSafeInteger(floor)||floor<0) throw new RangeError("invalid_gold_floor");
 const credit=Math.max(0,floor-balance); return {before:balance,credit,after:balance+credit};
}