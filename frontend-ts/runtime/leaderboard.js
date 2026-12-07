export function createLeaderboardRules(config) {
    function ownedArmy(state) {
        const army = { ...(state.troops || {}) };
        const add = (group) => { for (const [id, count] of Object.entries(group || {}))
            army[id] = (army[id] || 0) + (Number(count) || 0); };
        for (const march of state.marches || [])
            if (!march.incoming)
                add(march.army);
        for (const camp of state.camps || [])
            add(camp.army);
        return army;
    }
    function boardEntries(state) {
        const list = [];
        const realPlayers = (state.players || []).filter((player) => player && !player.me && !player.isNpc && (player.isRealPlayer === true || player.telegramId || player.userId));
        for (const player of realPlayers)
            list.push({
                id: player.id, name: player.name || player.displayName || player.username || "فرمانروا", fac: player.clanName || "",
                faction: null, color: player.color || "#8da8c7", power: Number(player.power) || 0, kills: Number(player.kills) || 0,
                level: Number(player.level) || 1, avatarId: player.avatarId || config.defaultAvatarId, me: false
            });
        const keep = state.buildings?.find((building) => building.type === "keep")?.level || 1;
        list.push({ id: "me", name: "⭐ شما", fac: "", faction: null, color: "#ffd166", power: config.armyPower(ownedArmy(state)),
            kills: state.kills || 0, level: keep, avatarId: state.profile?.avatarId || config.defaultAvatarId, me: true });
        return list;
    }
    function rankBoard(state, key) {
        const list = boardEntries(state);
        list.sort((a, b) => (b[key] - a[key]) || (a.me ? -1 : b.me ? 1 : 0));
        list.forEach((entry, index) => entry.rank = index + 1);
        return list;
    }
    function factionBoard(state, factions) {
        return factions.map(faction => {
            const mine = state.tribes.filter((tribe) => tribe.faction === faction.id);
            return { ...faction, castles: mine.length, power: mine.reduce((sum, tribe) => sum + (tribe.power || 0), 0),
                kills: mine.reduce((sum, tribe) => sum + (tribe.kills || 0), 0), conquered: state.factionKills?.[faction.id] || 0 };
        }).sort((a, b) => b.power - a.power);
    }
    function npcKillsInit(garrison, rng) { return Math.floor(config.armyCount(garrison) * (1 + rng() * 2.5)); }
    function npcTick(state, rng, count = 25) {
        const length = state.tribes.length;
        if (!length)
            return;
        for (let index = 0; index < count; index++) {
            const tribe = state.tribes[Math.floor(rng() * length)];
            tribe.kills = (tribe.kills || 0) + Math.floor(config.armyCount(tribe.garrison || {}) * 0.02 * (0.5 + rng())) + 1;
        }
    }
    return { ownedArmy, boardEntries, rankBoard, factionBoard, npcKillsInit, npcTick };
}
