const damp = (multiplier, strength) => 1 + (multiplier - 1) * strength;
export function createCombatRules(config) {
    function armyPower(troops) {
        let power = 0;
        for (const id in troops) {
            if (config.troopClass[id] === "spy")
                continue;
            power += (config.troops[id]?.power || 0) * (troops[id] || 0);
        }
        return power;
    }
    function armyDefensePower(troops) {
        let power = 0;
        for (const id in troops) {
            if (config.troopClass[id] === "spy") continue;
            const troop = config.troops[id];
            power += (troop?.defense ?? troop?.power ?? 0) * (troops[id] || 0);
        }
        return power;
    }
    function armyCount(troops) { let count = 0; for (const id in troops)
        if (id !== "spy") count += troops[id] || 0; return count; }
    function genGarrison(level, rng) {
        const maxUnlock = Math.max(1, Math.min(24, level + 2));
        const available = Object.keys(config.troops).filter(id => { const troop = config.troops[id]; return !!troop && troop.unlock <= maxUnlock && id !== "spy"; });
        const typeCount = Math.min(available.length, 2 + Math.floor(rng() * 3));
        const pool = [...available], picks = [];
        while (picks.length < typeCount) {
            const picked = pool.splice(Math.floor(rng() * pool.length), 1)[0];
            if (picked)
                picks.push(picked);
        }
        let remaining = Math.floor(150 * Math.pow(level, config.npcPowerExponent) * (0.9 + rng() * 0.25));
        const garrison = {};
        picks.forEach((id, index) => {
            const last = index === picks.length - 1;
            const power = last ? remaining : Math.max(1, Math.floor(remaining * (0.3 + rng() * 0.3)));
            remaining -= power;
            const troop = config.troops[id];
            if (!troop)
                return;
            garrison[id] = Math.max(1, Math.round(power / troop.power));
        });
        return garrison;
    }
    function classShares(army) {
        const shares = { inf: 0, spear: 0, archer: 0, cav: 0, siege: 0 };
        let total = 0;
        for (const id in army) {
            const count = army[id] || 0, troop = config.troops[id], cls = config.troopClass[id];
            if (!count || !troop || !cls || cls === "spy")
                continue;
            const power = count * troop.power;
            shares[cls] += power;
            total += power;
        }
        if (total > 0)
            for (const cls in shares)
                shares[cls] /= total;
        return shares;
    }
    function counterMult(attacker, defender) {
        const a = classShares(attacker), d = classShares(defender);
        let multiplier = 0;
        for (const x in a) {
            const ax = a[x];
            if (!ax)
                continue;
            for (const y in d) {
                const dy = d[y];
                if (!dy)
                    continue;
                multiplier += ax * dy * (config.counter[x]?.[y] || 0);
            }
        }
        return multiplier > 0 ? Math.max(0.935, Math.min(1.32, damp(multiplier, config.counterStrength))) : 1;
    }
    function troopMultVs(troopId, army) {
        const shares = classShares(army), cls = config.troopClass[troopId];
        if (!cls)
            return 1;
        let multiplier = 0, total = 0;
        for (const y in shares) {
            const share = shares[y];
            multiplier += share * (config.counter[cls]?.[y] || 0);
            total += share;
        }
        return total > 0 ? damp(multiplier, config.counterStrength) : 1;
    }
    function bestCounters(army) {
        const shares = classShares(army), score = {};
        for (const x in config.counter) {
            let multiplier = 0;
            for (const y in shares)
                multiplier += (shares[y] || 0) * (config.counter[x]?.[y] || 0);
            score[x] = multiplier;
        }
        return Object.entries(score).sort((a, b) => b[1] - a[1]).slice(0, 2).filter(entry => entry[1] > 1.05).map(entry => ({ cls: entry[0], mult: entry[1], ...(config.classInfo[entry[0]] || { name: entry[0], icon: "" }) }));
    }
    function losses(army, fraction) {
        const result = {};
        for (const id in army) {
            if (id === "spy") continue;
            const count = army[id] || 0, n = Math.floor(count * fraction + 0.5);
            if (n > 0)
                result[id] = Math.min(n, count);
        }
        return result;
    }
    function battle(attacker, defender, wall = 0, wallK = 15, mods = {}) {
        const defenderArmy = defender.army || {};
        let attackRaw = 0;
        for (const id in attacker) {
            const troop = config.troops[id], cls = config.troopClass[id];
            if (!troop || !cls || cls === "spy")
                continue;
            attackRaw += (attacker[id] || 0) * troop.power * (mods.cls?.[cls] || 1);
        }
        attackRaw *= mods.atk || 1;
        if (mods.weakTo && mods.weakPenalty) {
            const shares = classShares(defenderArmy), exposed = shares[mods.weakTo] || 0;
            attackRaw *= 1 - Math.min(0.45, mods.weakPenalty * exposed);
        }
        if ((attacker.royal || 0) > 0)
            attackRaw *= 1.15;
        else if ((attacker.knight || 0) > 0)
            attackRaw *= 1.1;
        const hasDefenderTroops = Object.values(defenderArmy).some(count => Number(count) > 0);
        const defenderBase = Number.isFinite(Number(defender.defensePower))
            ? Number(defender.defensePower)
            : hasDefenderTroops ? armyDefensePower(defenderArmy) : (Number(defender.power) || 0);
        const siege = classShares(attacker).siege;
        const wallBonus = wall * wallK * (1 - Math.min(0.7, siege * 0.9)) * (1 - (mods.wallIgnore || 0));
        const attackMultiplier = counterMult(attacker, defenderArmy), defenseMultiplier = counterMult(defenderArmy, attacker);
        const attack = attackRaw * attackMultiplier, defense = (defenderBase + wallBonus) * defenseMultiplier;
        const win = attack > defense * 1.02;
        let attackerLoss, defenderLoss;
        if (win) {
            attackerLoss = Math.min(0.6, 0.03 + 0.5 * Math.pow(Math.min(1, defense / Math.max(1, attack)), 1.5));
            defenderLoss = 1;
        }
        else {
            const ratio = Math.min(1, attack / Math.max(1, defense));
            attackerLoss = Math.min(0.9, 0.45 + 0.5 * (1 - ratio));
            defenderLoss = Math.min(0.6, 0.6 * ratio);
        }
        attackerLoss = Math.max(0.01, Math.min(0.95, attackerLoss * (mods.lossMul ?? 1)));
        return { win, atk: Math.floor(attack), def: Math.floor(defense), atkMul: attackMultiplier, defMul: defenseMultiplier, aLoss: attackerLoss, dLoss: defenderLoss, attLosses: losses(attacker, attackerLoss), defLosses: losses(defenderArmy, defenderLoss) };
    }
    function resolveAttack(army, tribe, wallLevel = 0) {
        const result = battle(army, { army: tribe.garrison || {}, power: tribe.power || 0 }, wallLevel, 15);
        const loot = { ...(tribe.loot || {}) };
        delete loot.gold;
        return { win: result.win, atk: result.atk, def: result.def, loot: result.win ? loot : {} };
    }
    const marginFactor = (ratio) => Math.min(1, Math.max(0, (ratio - 1.02) / 1.0));
    function carryLimit(want, survivors, bonus = 0) {
        const cap = Math.floor(Math.max(1, survivors) * config.carryPerUnit * (1 + bonus));
        let total = 0;
        for (const resource in want)
            total += want[resource] || 0;
        const scale = total > cap ? cap / total : 1, loot = {};
        for (const resource in want)
            loot[resource] = Math.floor((want[resource] || 0) * scale);
        return { loot, cap, want: total, capped: total > cap };
    }
    return { armyPower, armyDefensePower, armyCount, genGarrison, classShares, counterMult, troopMultVs, bestCounters, battle, resolveAttack, marginFactor, carryLimit };
}
