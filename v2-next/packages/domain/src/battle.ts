export const TROOP_STATS = Object.freeze({
  swordsman: { attack: 55, defense: 45 }, spearman: { attack: 50, defense: 60 },
  archer: { attack: 70, defense: 35 }, axeman: { attack: 75, defense: 40 },
  guard: { attack: 55, defense: 65 }, cavalry: { attack: 80, defense: 45 },
  camel: { attack: 85, defense: 45 }, knight: { attack: 90, defense: 60 },
  royal: { attack: 85, defense: 65 }, ram: { attack: 70, defense: 35 },
  ballista: { attack: 90, defense: 30 }, catapult: { attack: 100, defense: 25 },
  spy: { attack: 55, defense: 40 }
} as const);

export const TROOP_POWER = Object.freeze(Object.fromEntries(
  Object.entries(TROOP_STATS).map(([code, stats]) => [code, stats.attack])
) as { [K in keyof typeof TROOP_STATS]: number });

export type TroopCode = keyof typeof TROOP_STATS;
export type Army = Partial<Record<TroopCode, number>>;
export type TroopClass = "inf" | "spear" | "archer" | "cav" | "siege";
export interface BattleModifiers {
  atk?: number;
  home?: number;
  wallIgnore?: number;
  lossMul?: number;
  cls?: Partial<Record<TroopClass, number>>;
  weakTo?: TroopClass;
  weakPenalty?: number;
}
export interface BattleResult {
  win: boolean;
  attackerPower: number;
  defenderPower: number;
  attackerCounter: number;
  defenderCounter: number;
  attackerLosses: Army;
  defenderLosses: Army;
  attackerSurvivors: Army;
  defenderSurvivors: Army;
  attackerCount: number;
  defenderCount: number;
}

const TROOP_CLASS: Partial<Record<TroopCode, TroopClass>> = Object.freeze({
  swordsman: "inf", axeman: "inf", guard: "inf", spearman: "spear",
  archer: "archer", cavalry: "cav", camel: "cav", knight: "cav",
  royal: "cav", ram: "siege", ballista: "siege", catapult: "siege"
});
const TROOP_TYPES = new Set<string>(Object.keys(TROOP_STATS));
const CLASSES: TroopClass[] = ["inf", "spear", "archer", "cav", "siege"];
const COUNTER: Record<TroopClass, Record<TroopClass, number>> = {
  inf:    { inf: 1.1, spear: 1.65, archer: 0.825, cav: 1.1, siege: 1.43 }, 
  spear:  { inf: 0.77, spear: 1.1, archer: 1.1, cav: 1.76, siege: 1.32 }, 
  archer: { inf: 1.65, spear: 1.1, archer: 1.1, cav: 0.715, siege: 1.1 }, 
  cav:    { inf: 1.1, spear: 0.66, archer: 1.76, cav: 1.1, siege: 1.54 }, 
  siege:  { inf: 1.32, spear: 1.1, archer: 1.1, cav: 0.77, siege: 1.1 }
};
const COUNTER_STRENGTH = 0.35;

export function cleanArmy(input: unknown, limits: { maxPerType?: number; maxTotal?: number; allowSpy?: boolean } = {}): Army {
  if (!input || typeof input !== "object" || Array.isArray(input)) throw new Error("invalid_troops");
  const maxPerType = limits.maxPerType ?? 1_000_000;
  const maxTotal = limits.maxTotal ?? 1_000_000;
  const allowSpy = limits.allowSpy ?? true;
  const army: Army = {};
  let total = 0;
  for (const [kind, raw] of Object.entries(input)) {
    if (!TROOP_TYPES.has(kind) || (!allowSpy && kind === "spy")) throw new Error("invalid_troop_type");
    const count = Number(raw);
    if (!Number.isSafeInteger(count) || count < 0 || count > maxPerType) throw new Error("invalid_troop_count");
    if (count > 0) {
      army[kind as TroopCode] = count;
      total += count;
    }
  }
  if (total > maxTotal) throw new Error("troop_totals_too_large");
  return army;
}

export function armyPower(army: Army = {}): number {
  return Object.entries(army).reduce((sum, [kind, count]) =>
    sum + (kind === "spy" ? 0 : TROOP_STATS[kind as TroopCode].attack * Math.max(0, Number(count) || 0)), 0);
}
export function armyDefensePower(army: Army = {}): number {
  return Object.entries(army).reduce((sum, [kind, count]) =>
    sum + (kind === "spy" ? 0 : TROOP_STATS[kind as TroopCode].defense * Math.max(0, Number(count) || 0)), 0);
}
export function armyCount(army: Army = {}): number {
  return Object.entries(army).reduce((sum, [kind, count]) => sum + (kind === "spy" ? 0 : Math.max(0, Number(count) || 0)), 0);
}
export function lossesFor(army: Army, rate: number): Army {
  const out: Army = {};
  for (const [kind, raw] of Object.entries(army)) {
    if (kind === "spy") continue;
    const count = Math.max(0, Number(raw) || 0);
    const lost = Math.min(count, Math.max(0, Math.floor(count * rate + 0.5)));
    if (lost > 0) out[kind as TroopCode] = lost;
  }
  return out;
}
export function subtractArmy(army: Army, losses: Army): Army {
  const out: Army = {};
  for (const [kind, raw] of Object.entries(army)) {
    const count = Math.max(0, Number(raw) || 0) - (Number(losses[kind as TroopCode]) || 0);
    if (count > 0) out[kind as TroopCode] = count;
  }
  return out;
}

function classWeights(army: Army): Record<TroopClass, number> {
  const out: Record<TroopClass, number> = { inf: 0, spear: 0, archer: 0, cav: 0, siege: 0 };
  for (const [kind, raw] of Object.entries(army)) {
    const code = kind as TroopCode, cls = TROOP_CLASS[code];
    if (cls) out[cls] += TROOP_STATS[code].attack * Math.max(0, Number(raw) || 0);
  }
  return out;
}

/** Weighted class interaction, deliberately damped to 35% of the legacy counter table. */
export function classCounterMultiplier(own: Army, enemy: Army): number {
  const ownWeights = classWeights(own), enemyWeights = classWeights(enemy);
  const ownTotal = Object.values(ownWeights).reduce((a, b) => a + b, 0);
  const enemyTotal = Object.values(enemyWeights).reduce((a, b) => a + b, 0);
  if (ownTotal <= 0 || enemyTotal <= 0) return 1;
  let weighted = 0;
  for (const ownClass of CLASSES) {
    for (const enemyClass of CLASSES) {
      weighted += (ownWeights[ownClass] / ownTotal) * (enemyWeights[enemyClass] / enemyTotal)
        * COUNTER[ownClass][enemyClass];
    }
  }
  return Math.max(0.935, Math.min(1.32, 1 + (weighted - 1) * COUNTER_STRENGTH));
}

function modifiedArmyPower(army: Army, mods: BattleModifiers, enemy: Army, stat: "attack" | "defense"): number {
  const enemyShares = classWeights(enemy);
  let total = 0;
  for (const [kind, raw] of Object.entries(army)) {
    const code = kind as TroopCode, cls = TROOP_CLASS[code];
    if (!cls) continue;
    total += TROOP_STATS[code][stat] * Math.max(0, Number(raw) || 0) * (Number(mods.cls?.[cls]) || 1);
  }
  const weak = mods.weakTo;
  if (stat === "attack" && weak && enemyShares[weak] > 0) {
    const enemyTotal = Object.values(enemyShares).reduce((a, b) => a + b, 0);
    const exposed = enemyTotal > 0 ? enemyShares[weak] / enemyTotal : 0;
    total *= 1 - Math.max(0, Math.min(0.45, (Number(mods.weakPenalty) || 0) * exposed));
  }
  return total;
}

export function resolvePlayerBattle(
  attacking: Army,
  defending: Army,
  options: {
    wallLevel?: number;
    attackerMods?: BattleModifiers;
    defenderMods?: BattleModifiers;
    attackerCounter?: number;
    defenderCounter?: number;
  } = {}
): BattleResult {
  const atkArmy = cleanArmy(attacking, { allowSpy: false });
  const defArmy = cleanArmy(defending, { allowSpy: false });
  const attackerCounter = classCounterMultiplier(atkArmy, defArmy)
    * Math.max(0.25, Number(options.attackerCounter) || 1);
  const defenderCounter = classCounterMultiplier(defArmy, atkArmy)
    * Math.max(0.25, Number(options.defenderCounter) || 1);
  const atk = modifiedArmyPower(atkArmy, options.attackerMods || {}, defArmy, "attack")
    * Math.max(0.25, Number(options.attackerMods?.atk) || 1) * attackerCounter;
  const defTroops = modifiedArmyPower(defArmy, options.defenderMods || {}, atkArmy, "defense")
    * defenderCounter;
  const wallBase = Math.max(0, Number(options.wallLevel) || 0) * 15;
  const wall = wallBase * (1 - Math.max(0, Math.min(0.9, Number(options.attackerMods?.wallIgnore) || 0)));
  const def = (defTroops + wall) * (1 + Math.max(0, Number(options.defenderMods?.home) || 0));
  const ratio = atk / Math.max(1, def);
  const win = atk > def * 1.02;
  const aBase = win
    ? Math.min(0.6, 0.03 + 0.5 * Math.pow(Math.min(1, def / Math.max(1, atk)), 1.5))
    : Math.min(0.9, 0.45 + 0.5 * (1 - Math.min(1, ratio)));
  const dBase = win ? 1 : Math.min(0.6, 0.6 * ratio);
  const aRate = Math.max(0, Math.min(0.9, aBase * Math.max(0.1, Number(options.attackerMods?.lossMul) || 1)));
  const dRate = Math.max(0, Math.min(0.9, dBase * Math.max(0.1, Number(options.defenderMods?.lossMul) || 1)));
  const attackerLosses = lossesFor(atkArmy, aRate);
  const defenderLosses = lossesFor(defArmy, dRate);
  return {
    win, attackerPower: atk, defenderPower: def, attackerCounter, defenderCounter,
    attackerLosses, defenderLosses,
    attackerSurvivors: subtractArmy(atkArmy, attackerLosses),
    defenderSurvivors: subtractArmy(defArmy, defenderLosses),
    attackerCount: armyCount(atkArmy), defenderCount: armyCount(defArmy)
  };
}

export function marchDurationSeconds(
  from: { x: number; y: number },
  to: { x: number; y: number },
  options: { speed?: number; minSeconds?: number; maxSeconds?: number } = {}
): number {
  const distance = Math.hypot(to.x - from.x, to.y - from.y);
  const speed = options.speed ?? 0.1;
  if (!Number.isFinite(distance) || distance <= 0 || !Number.isFinite(speed) || speed <= 0) {
    throw new Error("invalid_march_route");
  }
  return Math.max(options.minSeconds ?? 30, Math.min(options.maxSeconds ?? 86400, Math.ceil(distance / speed)));
}

export function resolveClash(attacking: Army, defending: Army, options: {
  wallLevel?: number;
  attackerMods?: BattleModifiers;
  defenderMods?: BattleModifiers;
  attackerCounter?: number;
  defenderCounter?: number;
} = {}): BattleResult {
  const attacker = cleanArmy(attacking);
  const defender = cleanArmy(defending);
  const attackerSpies = Number(attacker.spy) || 0;
  const defenderSpies = Number(defender.spy) || 0;
  delete attacker.spy;
  delete defender.spy;
  const result = resolvePlayerBattle(attacker, defender, options);
  if (attackerSpies > 0) result.attackerSurvivors.spy = attackerSpies;
  if (defenderSpies > 0) result.defenderSurvivors.spy = defenderSpies;
  return result;
}
