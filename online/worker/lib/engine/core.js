// Single source of truth for battle/capture/loot/rebuild rules. Pure functions, no I/O.
import { resolvePlayerBattle, armyCount, armyPower, cleanArmy } from "../war-engine.js";

export const PROTECTION_MS = 6 * 3600e3;
export const REBUILD_MS = 6 * 3600e3;
export const MAX_ATTEMPTS = 5;
export const RES = ["food", "wood", "stone", "iron"];

/** Spies are recon units: never fought with, never lost, always kept. */
export function splitSpies(army = {}) {
  const fighters = { ...army }, spies = Number(fighters.spy) || 0;
  delete fighters.spy;
  return { fighters, spies };
}

/** The ONLY entry for resolving a clash (PvP, PvNPC, NPC raid, NPC-vs-NPC). */
export function resolveClash({ attacker, defender }) {
  const a = splitSpies(attacker.army), d = splitSpies(defender.army);
  const counter = attacker.counter || (() => 1), dcounter = defender.counter || (() => 1);
  const result = resolvePlayerBattle(a.fighters, d.fighters, {
    wallLevel: Number(defender.wall) || 0,
    attackerMods: attacker.mods || {}, defenderMods: defender.mods || {},
    attackerCounter: counter(a.fighters, d.fighters), defenderCounter: dcounter(d.fighters, a.fighters)
  });
  if (d.spies > 0) result.defenderSurvivors.spy = d.spies;
  if (a.spies > 0) result.attackerSurvivors.spy = a.spies;
  return result;
}

export function lootFor(win, npcLoot, share, bonus = 0) {
  const out = {};
  if (!win) return out;
  for (const k of RES) out[k] = Math.max(0, Math.floor((Number(npcLoot?.[k]) || 0) * share * (1 + (Number(bonus) || 0))));
  return out;
}

/** Capture rules in one place. A settlement the attacker already owns can never be "captured" again. */
export function captureOutcome({ win, target, attackerPlayerId }) {
  if (!win || target.owner_player_id === attackerPlayerId) return { captured: false, level: Number(target.level) || 1 };
  return { captured: true, level: Math.min(30, Math.max(1, Number(target.level) || 1) + 1) };
}

/** Garrison of a captured settlement at time `now` (lazy, deterministic; tick persists it). */
export function garrisonAt({ initial = {}, target = {}, startedAt, now = Date.now() }) {
  const ratio = Math.min(1, Math.max(0, (now - new Date(startedAt).getTime()) / REBUILD_MS));
  const out = {};
  for (const k of new Set([...Object.keys(initial), ...Object.keys(target)])) {
    const n = Math.max(Number(initial[k]) || 0, Math.floor((Number(target[k]) || 0) * ratio));
    if (n > 0) out[k] = n;
  }
  return { garrison: out, done: ratio >= 1 };
}

export const isProtected = (until, now = Date.now()) => !!until && new Date(until).getTime() > now;
export { armyCount, armyPower, cleanArmy };
