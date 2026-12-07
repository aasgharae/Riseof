export const TROOP_POWER = Object.freeze({
  swordsman: 12, spearman: 10, archer: 14, axeman: 16, guard: 20,
  cavalry: 28, camel: 34, knight: 44, royal: 60, ram: 70,
  ballista: 82, catapult: 105, spy: 0
} as const);

export type TroopCode = keyof typeof TROOP_POWER;
export type Army = Partial<Record<TroopCode, number>>;
export interface BattleModifiers {
  atk?: number;
  home?: number;
  wallIgnore?: number;
  lossMul?: number;
  cls?: Partial<Record<"inf" | "spear" | "archer" | "cav" | "siege", number>>;
  weakTo?: "inf" | "spear" | "archer" | "cav" | "siege";
  weakPenalty?: number;
}
export interface BattleResult {
  win: boolean;
  attackerPower: number;
  defenderPower: number;
  attackerLosses: Army;
  defenderLosses: Army;
  attackerSurvivors: Army;
  defenderSurvivors: Army;
  attackerCount: number;
  defenderCount: number;
}

const TROOP_CLASS: Partial<Record<TroopCode, "inf" | "spear" | "archer" | "cav" | "siege">> = Object.freeze({
  swordsman: "inf", axeman: "inf", guard: "inf", spearman: "spear",
  archer: "archer", cavalry: "cav", camel: "cav", knight: "cav",
  royal: "cav", ram: "siege", ballista: "siege", catapult: "siege"
});
const TROOP_TYPES = new Set<string>(Object.keys(TROOP_POWER));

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
    sum + TROOP_POWER[kind as TroopCode] * Math.max(0, Number(count) || 0), 0);
}
export function armyCount(army: Army = {}): number {
  return Object.values(army).reduce((sum, count) => sum + Math.max(0, Number(count) || 0), 0);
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
function classPower(army: Army): Record<"inf" | "spear" | "archer" | "cav" | "siege", number> {
  const out = { inf: 0, spear: 0, archer: 0, cav: 0, siege: 0 };
  for (const [kind, count] of Object.entries(army)) {
    const cls = TROOP_CLASS[kind as TroopCode];
    if (cls) out[cls] += TROOP_POWER[kind as TroopCode] * Math.max(0, Number(count) || 0);
  }
  return out;
}
function modifiedArmyPower(army: Army, mods: BattleModifiers, enemy: Army): number {
  const shares = classPower(army);
  const enemyShares = classPower(enemy);
  let total = 0;
  for (const [cls, power] of Object.entries(shares) as Array<[keyof typeof shares, number]>) {
    total += power * (Number(mods.cls?.[cls]) || 1);
  }
  const weak = mods.weakTo;
  if (weak && enemyShares[weak] > 0) {
    const enemyTotal = Object.values(enemyShares).reduce((a, b) => a + b, 0);
    const exposed = enemyTotal > 0 ? enemyShares[weak] / enemyTotal : 0;
    total *= 1 - Math.max(0, Math.min(0.45, (Number(mods.weakPenalty) || 0) * exposed));
  }
  return total * Math.max(0.25, Number(mods.atk) || 1);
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
  const atk = modifiedArmyPower(atkArmy, options.attackerMods || {}, defArmy)
    * Math.max(0.25, Number(options.attackerCounter) || 1);
  const defTroops = modifiedArmyPower(defArmy, options.defenderMods || {}, atkArmy)
    * Math.max(0.25, Number(options.defenderCounter) || 1);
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
    win, attackerPower: atk, defenderPower: def,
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
