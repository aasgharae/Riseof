const TOKEN_KEY = "rise_online_session_v1";
export function createRiseApi(baseUrl) {
    const base = String(baseUrl || "").replace(/\/$/, "");
    if (!base)
        throw new Error("آدرس API آنلاین RISE تنظیم نشده است.");
    async function request(path, options = {}) {
        const token = sessionStorage.getItem(TOKEN_KEY), headers = new Headers(options.headers || {});
        if (options.body)
            headers.set("content-type", "application/json");
        if (token)
            headers.set("authorization", "Bearer " + token);
        const response = await fetch(base + path, { ...options, headers }), payload = await response.json().catch(() => ({}));
        if (!response.ok) {
            const message = payload && typeof payload === "object" && "error" in payload ? String(payload.error || "درخواست به سرور ناموفق بود.") : "درخواست به سرور ناموفق بود.";
            const error = Object.assign(new Error(message), { payload });
            throw error;
        }
        return payload;
    }
    const post = (path, body) => request(path, { method: "POST", body: JSON.stringify(body) });
    return {
        async loginWithTelegram(initData) {
            const result = await post("/api/auth/telegram", { initData });
            sessionStorage.setItem(TOKEN_KEY, result.token);
            return result;
        },
        me: () => request("/api/me"),
        adminOverview: () => request("/api/admin/overview"),
        adminAction: (action, payload = {}) => post("/api/admin/action", { action, ...payload }),
        worlds: () => request("/api/worlds"),
        snapshot: (world = "main") => request("/api/game/snapshot?world=" + encodeURIComponent(world)),
        importLegacyState: (state, world = "main") => post("/api/game/state/import", { world, state }),
        syncPlayerState: (state, expectedStateVersion, resourceDelta = {}, world = "main") => post("/api/game/state/sync", { world, state, expectedStateVersion, resourceDelta }),
        buyResourcePack: (resource, amount, world = "main") => post("/api/game/shop/resources/buy", { resource, amount, world, requestId: crypto.randomUUID() }),
        map: (world = "main") => request("/api/game/map?world=" + encodeURIComponent(world)),
        npcSettlements: () => request("/api/game/npc/settlements"),
        bootstrapNpcSettlements: (settlements) => post("/api/game/npc/settlements/bootstrap", { settlements }),
        attackNpc: (npcId, troops, commandId = null) => post("/api/game/npc/attack", { npcId, troops, commandId, requestId: crypto.randomUUID() }),
        syncLeaderboard: (payload) => post("/api/game/leaderboard/sync", { ...payload, world: "main" }),
        pvpAttack: (targetPlayerId, troops) => post("/api/game/pvp/attack", { targetPlayerId, troops, requestId: crypto.randomUUID() }),
        marches: () => request("/api/game/marches"),
        battleReports: (limit = 20) => request("/api/game/battle-reports?limit=" + encodeURIComponent(limit)),
        seasonWinners: (season = null, world = "main") => request("/api/game/season/winners?world=" + encodeURIComponent(world) + (season ? "&season=" + encodeURIComponent(season) : "")),
        seasonAchievements: () => request("/api/game/achievements"),
        claimBattleLoot: () => post("/api/game/battle-reports/claim", {}),
        createMarch: (targetPlayerId, troops, origin, destination, commandId = null) => post("/api/game/marches", { targetPlayerId, troops, origin, destination, commandId, requestId: crypto.randomUUID() }),
        recallMarch: (marchId) => post("/api/game/marches/" + encodeURIComponent(marchId) + "/recall", {}),
        setCastleSkin: (castleSkinId) => post("/api/game/profile/castle-skin", { castleSkinId }),
        setCastlePosition: (x, y) => post("/api/game/profile/castle-position", { x, y }),
        spendGold: (amount, reason, world = "main") => post("/api/game/gold/spend", { amount, reason, world, requestId: crypto.randomUUID() }),
        command: (command) => post("/api/game/command", { ...command, requestId: command.requestId || crypto.randomUUID() }),
        collect: (world = "main") => post("/api/game/command", { action: "collect", world, requestId: crypto.randomUUID() }),
        upgrade: (buildingId, world = "main") => post("/api/game/command", { action: "upgrade", world, requestId: crypto.randomUUID(), payload: { buildingId } }),
        train: (troopId, count, barracksId = "bar-1", world = "main", instant = false) => post("/api/game/command", { action: "train", world, requestId: crypto.randomUUID(), payload: { troopId, count, barracksId, instant } }),
        speedUpgrade: (buildingId, world = "main") => post("/api/game/command", { action: "speed_upgrade", world, requestId: crypto.randomUUID(), payload: { buildingId } }),
        speedAll: (world = "main") => post("/api/game/command", { action: "speed_all", world, requestId: crypto.randomUUID(), payload: {} }),
        speedTraining: (barracksId, world = "main") => post("/api/game/command", { action: "speed_training", world, requestId: crypto.randomUUID(), payload: { barracksId } }),
        cancelTraining: (barracksId, index, world = "main") => post("/api/game/command", { action: "cancel_training", world, requestId: crypto.randomUUID(), payload: { barracksId, index } }),
        clans: (world = "main") => request("/api/social/clans?world=" + encodeURIComponent(world)),
        createClan: (name) => post("/api/social/clans", { name }),
        clanAction: (clanId, action, payload = {}) => post("/api/social/clans/" + encodeURIComponent(clanId) + "/" + action, payload),
        chatHistory: (options = {}) => request("/api/social/chat?" + (options.clanId ? "clan=" + encodeURIComponent(options.clanId) : "peer=" + encodeURIComponent(options.peerId || ""))),
        sendChat: (payload) => post("/api/social/chat", payload),
        logout: () => sessionStorage.removeItem(TOKEN_KEY)
    };
}
