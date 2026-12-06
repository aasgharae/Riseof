import {commanderBattleModifiers,commanderEffects} from "../../../packages/shared/src/commanders.js";
import {resolveBattle} from "../../../packages/shared/src/rules.js";
import type {Army,BattleResolution} from "../../../packages/shared/src/rules.js";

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
 const {attacker,defender,wallLevel,commanderCode,commanderLevel}=input;
 if(!Number.isSafeInteger(wallLevel)||wallLevel<0||wallLevel>30)throw new RangeError("invalid_wall_level");
 if(commanderCode===null){
  if(commanderLevel!==null)throw new RangeError("invalid_commander_state");
  return resolveBattle(attacker,defender,wallLevel);
 }
 if(commanderLevel===null)throw new RangeError("invalid_commander_state");
 const modifiers=commanderBattleModifiers(commanderEffects(commanderCode,commanderLevel));
 return resolveBattle(attacker,defender,wallLevel,15,modifiers);
}
