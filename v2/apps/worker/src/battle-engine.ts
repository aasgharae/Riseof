import {resolveBattleWithCommander} from "@rise/shared/commanders";
import type {Army,BattleResolution} from "@rise/shared/battle";

export type AuthoritativeBattleInput=Readonly<{
 attacker:Army;
 defender:Army;
 wallLevel:number;
 commanderCode:string|null;
 commanderLevel:number|null;
}>;

/**
 * Pure server-side calculation. The caller must load both armies, wall level and
 * unlocked commander from the database; never pass client-supplied combat state.
 * Persistence, shields and troop/resource settlement belong in a DB transaction.
 */
export function resolveAuthoritativeBattle(input:AuthoritativeBattleInput):BattleResolution{
 return resolveBattleWithCommander(input.attacker,input.defender,input.wallLevel,input.commanderCode,input.commanderLevel);
}
