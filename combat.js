import { TROOPS, TROOP_CLASS, COUNTER, CLASS_INFO, COUNTER_STRENGTH, CARRY_PER_UNIT, NPC_POWER_EXP } from "./config.js";
import { createCombatRules } from "./frontend-ts/runtime/combat.js";
const combat = createCombatRules({
  troops: TROOPS,
  troopClass: TROOP_CLASS,
  counter: COUNTER,
  classInfo: CLASS_INFO,
  counterStrength: COUNTER_STRENGTH,
  carryPerUnit: CARRY_PER_UNIT,
  npcPowerExponent: NPC_POWER_EXP
});
export const armyPower = combat.armyPower;
export const armyDefensePower = combat.armyDefensePower;
export const armyCount = combat.armyCount;
export const genGarrison = combat.genGarrison;
export const classShares = combat.classShares;
export const counterMult = combat.counterMult;
export const troopMultVs = combat.troopMultVs;
export const bestCounters = combat.bestCounters;
export const battle = combat.battle;
export const resolveAttack = combat.resolveAttack;
export const marginFactor = combat.marginFactor;
export const carryLimit = combat.carryLimit;
