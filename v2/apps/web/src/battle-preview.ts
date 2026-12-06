import {resolveBattleWithCommander} from "@rise/shared/commanders";
import type {Army,BattleResolution} from "@rise/shared/battle";

/**
 * Client-side preview only. Never submit this result as an outcome: the Worker
 * must load authoritative armies, wall, commander and shield state and settle it.
 */
export function previewBattle(attacker:Army,defender:Army,wallLevel:number,commanderCode:string|null,commanderLevel:number|null):BattleResolution{
 return resolveBattleWithCommander(attacker,defender,wallLevel,commanderCode,commanderLevel);
}
