export function createHospitalRules(config) {
    const hospitalLevel = (state) => state.buildings.find(building => building.type === "hospital")?.level || 0;
    const woundedCount = (state) => { let total = 0; for (const key in state.wounded || {}) total += state.wounded?.[key] || 0; return total; };
    const healingCount = (state) => (state.healing || []).reduce((total, item) => total + item.count, 0);
    const hospitalRoom = (state) => Math.max(0, config.hospitalCap(hospitalLevel(state)) - woundedCount(state) - healingCount(state));
    function addWounded(state, losses, ratioBonus = 0) {
        let room = hospitalRoom(state), wounded = 0, dead = 0;
        const woundedState = state.wounded || (state.wounded = {});
        const ratio = Math.min(0.95, config.woundedRatio + ratioBonus);
        for (const troopId in losses) {
            const count = losses[troopId] || 0;
            let injured = Math.floor(count * ratio);
            injured = Math.min(injured, room);
            room -= injured;
            if (injured > 0) woundedState[troopId] = (woundedState[troopId] || 0) + injured;
            wounded += injured;
            dead += count - injured;
        }
        return { wounded, dead };
    }
    function troop(troopId) {
        const definition = config.troops[troopId];
        if (!definition) throw new Error("Unknown troop type: " + troopId);
        return definition;
    }
    function healCost(troopId, count, discount = 0) {
        const definition = troop(troopId), cost = {};
        for (const resource in definition.cost)
            cost[resource] = Math.ceil((definition.cost[resource] || 0) * config.healCostRatio * count * (1 - Math.min(0.6, discount)));
        return cost;
    }
    function healTime(troopId, count, level) {
        return Math.max(1, Math.ceil(troop(troopId).time * config.healTimeRatio * Math.pow(count, 0.7) / (1 + level * 0.22) * 10));
    }
    return { hospitalLevel, woundedCount, healingCount, hospitalRoom, addWounded, healCost, healTime };
}
