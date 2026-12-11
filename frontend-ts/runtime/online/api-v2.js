const TOKEN_KEY = "rise_v2_session_v1";

export function createRiseV2Api(baseUrl) {
  const base = String(baseUrl || "").replace(/\/$/, "");
  if (!base) throw new Error("آدرس API نسخه جدید RISE تنظیم نشده است.");

  const barracksCode = id => { const m = /^bar-([123])$/.exec(String(id || "bar-1")); return m ? "barracks_" + m[1] : "barracks_1"; };

  async function request(path, options = {}) {
    const token = sessionStorage.getItem(TOKEN_KEY);
    const headers = new Headers(options.headers || {});
    if (options.body) headers.set("content-type", "application/json");
    if (token) headers.set("authorization", "Bearer " + token);
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 20000);
    let response;
    try {
      response = await fetch(base + path, {
        ...options, headers, cache: "no-store", signal: controller.signal
      });
    } catch (error) {
      if (error?.name === "AbortError") {
        throw new Error("پاسخ سرور در مهلت ۲۰ ثانیه نرسید (" + path + "). اتصال اینترنت یا سرویس بازی را بررسی کن.");
      }
      throw new Error("ارتباط با سرور برقرار نشد (" + path + "): " + (error?.message || "خطای شبکه"));
    } finally {
      clearTimeout(timeout);
    }
    const payload = await response.json().catch(() => ({}));
    if (!response.ok) {
      const message = payload && typeof payload === "object" && "error" in payload
        ? String(payload.error || "درخواست به سرور ناموفق بود.") +
          (typeof payload.diagnostic === "string" ? " (" + payload.diagnostic + ")" : "")
        : "درخواست به سرور ناموفق بود.";
      const trace = payload && typeof payload === "object" && typeof payload.traceId === "string"
        ? " (شناسه پیگیری: " + payload.traceId + ")"
        : "";
      const detail = payload && typeof payload === "object" && typeof payload.debugDetail === "string"
        ? " — جزئیات پیش‌نمایش: " + payload.debugDetail
        : "";
      throw Object.assign(new Error(message + trace + detail), { payload, status: response.status, channelUrl: payload?.channelUrl || null });
    }
    return payload;
  }

  const get = path => request(path);
  const post = (path, body) => request(path, { method: "POST", body: JSON.stringify(body) });

  return {
    async loginWithTelegram(initData) {
      const result = await post("/api/v2/auth/telegram", { initData });
      if (typeof result.token !== "string" || !result.token) throw new Error("توکن ورود V2 از سرور دریافت نشد.");
      sessionStorage.setItem(TOKEN_KEY, result.token);
      return result;
    },
    me: () => get("/api/v2/me"),
    snapshot: (world = "main") => get("/api/v2/game/snapshot?world=" + encodeURIComponent(world)),
    importLegacyState: (state, world = "main") => post("/api/v2/game/state/import", { world, state, expectedStateVersion: 0 }),
    syncPlayerState: (state, expectedStateVersion, _resourceDelta = {}, world = "main") =>
      post("/api/v2/game/state/sync", { world, state, expectedStateVersion }),
    syncLeaderboard: (_payload = {}, world = "main") =>
      post("/api/v2/game/leaderboard/sync", { world }),
    setCastlePosition: (x, y, world = "main") =>
      post("/api/v2/game/profile/castle-position", { world, x: Math.round(x), y: Math.round(y) }),
    setCastleSkin: (castleSkinId, world = "main") =>
      post("/api/v2/game/profile/castle-skin", { world, castleSkinId }),
    spendGold: (amount, reason, world = "main") =>
      post("/api/v2/game/gold/spend", { world, amount, reason, requestId: crypto.randomUUID() }),
    scout: (targetId, spies, targetType = "npc", world = "main") => post("/api/v2/game/scout", {
      world, targetPlayerId: targetType === "player" ? targetId : null,
      targetNpcId: targetType === "npc" ? targetId : null, spies, requestId: crypto.randomUUID()
    }),
    recallMarch: (marchId, world = "main") =>
      post("/api/v2/game/marches/" + encodeURIComponent(marchId) + "/recall?world=" + encodeURIComponent(world), { world }),
    map: (world = "main") => get("/api/v2/game/map?world=" + encodeURIComponent(world)),
    npcSettlements: (world = "main") => get("/api/v2/npc/settlements?world=" + encodeURIComponent(world)),
    adminOverview: () => get("/api/v2/admin/overview"),
    adminAction: (action, payload = {}) => post("/api/v2/admin/action", { action, ...payload }),
    unlockCommander: commanderCode => post("/api/v2/game/commanders/unlock", { commanderCode }),
    upgradeCommander: commanderCode => post("/api/v2/game/commanders/upgrade", { commanderCode }),
    activateCommander: commanderCode => post("/api/v2/game/commanders/activate", { commanderCode }),
    chatHistory: (options = {}) => get("/api/v2/social/chat?" + (options.clanId
      ? "clan=" + encodeURIComponent(options.clanId)
      : "peer=" + encodeURIComponent(options.peerId || ""))),
    sendChat: payload => post("/api/v2/social/chat", payload),
    clans: (world = "main") => get("/api/v2/social/clans?world=" + encodeURIComponent(world)),
    createClan: name => post("/api/v2/social/clans", { name }),
    clanAction: (clanId, action, payload = {}) =>
      post("/api/v2/social/clans/" + encodeURIComponent(clanId) + "/" + encodeURIComponent(action), payload),
    createCamp: (x, y, troops, commanderCode, kind = "camp", world = "main") => post("/api/v2/game/camps?world=" + encodeURIComponent(world), {
      world, x: Math.round(x), y: Math.round(y), troops, commanderCode, kind, requestId: crypto.randomUUID()
    }),
    recallCamp: (campId, world = "main") => post("/api/v2/game/camps/" + encodeURIComponent(campId) + "/recall?world=" + encodeURIComponent(world), { world }),
    lootSite: (siteId, troops, world = "main") => post("/api/v2/game/sites/" + encodeURIComponent(siteId) + "/loot?world=" + encodeURIComponent(world), {
      world, troops, requestId: crypto.randomUUID()
    }),
    pirateEvent: (world = "main") => get("/api/v2/game/pirates?world=" + encodeURIComponent(world)),
    attackPirates: (troops, world = "main") => post("/api/v2/game/pirates/attack", {
      world, troops, requestId: crypto.randomUUID()
    }),
    marches: (world = "main") => get("/api/v2/game/marches?world=" + encodeURIComponent(world)),
    battleReports: (limit = 20, world = "main") => get("/api/v2/game/battle-reports?limit=" + encodeURIComponent(limit) + "&world=" + encodeURIComponent(world)),
    createMarchFromCamp: async (campId, targetPlayerId, targetNpcId, troops, commanderCode = null, world = "main") => {
      const result = await post("/api/v2/game/marches", {
        world, sourceCampId: campId, targetPlayerId: targetPlayerId || null, targetNpcId: targetNpcId || null,
        troops, commanderCode, requestId: crypto.randomUUID()
      });
      return { ok: true, march: { id: result.marchId, seconds_left: result.durationSeconds, status: result.status }, seconds: result.durationSeconds };
    },
    createMarch: async (targetPlayerId, troops, _origin, _destination, commanderCode = null, world = "main") => {
      const result = await post("/api/v2/game/marches", { world, targetPlayerId, troops, commanderCode, requestId: crypto.randomUUID() });
      return { ok: true, march: { id: result.marchId, seconds_left: result.durationSeconds, status: result.status }, seconds: result.durationSeconds };
    },
    pvpAttack: async (targetPlayerId, troops, commanderCode = null, world = "main") => {
      const result = await post("/api/v2/game/marches", { world, targetPlayerId, troops, commanderCode, requestId: crypto.randomUUID() });
      return { ok: true, march: { id: result.marchId, seconds_left: result.durationSeconds, status: result.status }, seconds: result.durationSeconds };
    },
    attackNpc: async (targetNpcId, troops, commanderCode = null, world = "main") => {
      const result = await post("/api/v2/game/marches", { world, targetNpcId, troops, commanderCode, requestId: crypto.randomUUID() });
      return { ok: true, march: { id: result.marchId, seconds_left: result.durationSeconds, status: result.status }, seconds: result.durationSeconds };
    },
    collect: (world = "main") => post("/api/v2/game/resources/settle", { world }),
    upgrade: async (buildingId, world = "main") => {
      const queued = await post("/api/v2/game/commands/upgrade", {
        world, buildingCode: /^bar-[123]$/.test(String(buildingId)) ? barracksCode(buildingId) : String(buildingId).replace(/-\d+$/, ""), requestId: crypto.randomUUID()
      });
      const fresh = await get("/api/v2/game/snapshot?world=" + encodeURIComponent(world));
      return { ...queued, snapshot: fresh.snapshot };
    },
    train: (troopId, count, _barracksId = "bar-1", world = "main", instant = false) =>
      post("/api/v2/game/commands/train", {
        world, troopCode: troopId, quantity: count, barracksCode: barracksCode(_barracksId), instant: !!instant, requestId: crypto.randomUUID()
      }),
    speedUpgrade: (buildingId, world = "main") => post("/api/v2/game/commands/speed", {
      world, queueKind: "building", buildingCode: /^bar-[123]$/.test(String(buildingId)) ? barracksCode(buildingId) : String(buildingId).replace(/-\d+$/, ""),
      requestId: crypto.randomUUID()
    }),
    speedTraining: (_barracksId = "bar-1", world = "main") => post("/api/v2/game/commands/speed", {
      world, queueKind: "training", buildingCode: barracksCode(_barracksId), requestId: crypto.randomUUID()
    }),
    speedHealing: (world = "main") => post("/api/v2/game/commands/speed", {
      world, queueKind: "healing", requestId: crypto.randomUUID()
    }),
    heal: (troopCode, quantity, world = "main") => post("/api/v2/game/commands/heal", {
      world, troopCode, quantity, requestId: crypto.randomUUID()
    }),
    cancelHealing: (queueIndex, world = "main") => post("/api/v2/game/commands/cancel-healing", {
      world, queueIndex, requestId: crypto.randomUUID()
    }),
    speedAll: (world = "main") => post("/api/v2/game/commands/speed", {
      world, queueKind: "building", requestId: crypto.randomUUID()
    }),
    cancelTraining: (_barracksId, queueIndex, world = "main") => post("/api/v2/game/commands/cancel-training", {
      world, queueIndex, barracksCode: barracksCode(_barracksId), requestId: crypto.randomUUID()
    }),
    buyResourcePack: (resource, amount, world = "main") => post("/api/v2/game/shop/resource-pack", {
      world, resource, amount, requestId: crypto.randomUUID()
    }),
    claimBattleLoot: () => Promise.resolve({ ok: true, automatic: true, loot: {}, claimedReportIds: [] }),
    bootstrapNpcSettlements: () => Promise.resolve({ ok: true, seededByServer: true }),
    seasonWinners: async (world = "main") => {
      const result = await get("/api/v2/game/pirates?world=" + encodeURIComponent(world));
      const winners = Array.isArray(result.winners) ? result.winners : [];
      return {
        available: true,
        winners: winners.filter(w => w?.winner_kind === "player" && w?.player_id).map(w => ({
          user_id: String(w.player_id),
          display_name: String(w.display_name || "فرمانروا"),
          season: Number(w.season) || 0,
          rank: Number(w.rank) || 0,
          score: Number(w.damage_score) || 0,
          kills: Number(w.pirates_killed) || 0,
          avatar_id: w.avatar_id || null
        }))
      };
    },
    claimQuest: (period, slot) => post("/api/v2/game/quests/claim", { period, slot }),
    claimAchievement: (achievementId, tier) => post("/api/v2/game/achievements/claim", { achievementId, tier }),
    seasonAchievements: () => Promise.resolve({ achievements: [], available: false }),
    logout() { sessionStorage.removeItem(TOKEN_KEY); }
  };
}
