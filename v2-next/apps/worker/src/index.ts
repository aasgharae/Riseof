import { neon } from "@neondatabase/serverless";
import type { Env } from "./env.js";
import { validateTelegramInitData } from "./telegram-auth.js";
import { createSession, verifySession } from "./session.js";

type AccountRow = {
  id: string;
  telegram_id: string;
  first_name: string;
  last_name: string | null;
  username: string | null;
  photo_url: string | null;
  is_banned: boolean;
};
type Actor = { accountId: string; telegramId: string; firstName: string; username: string | null };

const headers = {
  "content-type": "application/json; charset=utf-8",
  "cache-control": "no-store, no-cache, must-revalidate, private",
  "x-content-type-options": "nosniff",
  "access-control-allow-origin": "*",
  "access-control-allow-methods": "GET, POST, OPTIONS",
  "access-control-allow-headers": "content-type, authorization",
  "access-control-max-age": "600"
};
const json = (body: unknown, status = 200): Response =>
  new Response(JSON.stringify(body), { status, headers });

function isRecord(value: unknown): value is Record<string, unknown> {
  return !!value && typeof value === "object" && !Array.isArray(value);
}
function bearer(request: Request): string {
  const value = request.headers.get("authorization") || "";
  return value.startsWith("Bearer ") ? value.slice(7) : "";
}
async function actorFor(request: Request, env: Env): Promise<Actor | null> {
  const claims = await verifySession(bearer(request), env.SESSION_SECRET);
  if (!claims) return null;
  const sql = neon(env.DATABASE_URL);
  const rows = await sql`SELECT id::text,telegram_id,first_name,username,last_name,photo_url,is_banned
    FROM accounts WHERE id=${claims.sub}::uuid AND telegram_id=${claims.tg} LIMIT 1` as AccountRow[];
  const row = rows[0];
  if (!row || row.is_banned) return null;
  return { accountId: row.id, telegramId: row.telegram_id, firstName: row.first_name, username: row.username };
}
function asObject(rows: Array<{ code: string; quantity: number | string }>): Record<string, number> {
  const out: Record<string, number> = {};
  for (const row of rows) {
    const quantity = Number(row.quantity);
    if (Number.isFinite(quantity) && quantity > 0) out[row.code] = quantity;
  }
  return out;
}

export default {
  async fetch(request: Request, env: Env): Promise<Response> {
    const url = new URL(request.url);
    if (request.method === "OPTIONS") return new Response(null, { status: 204, headers });
    if (request.method === "GET" && url.pathname === "/health") {
      if (!env.DATABASE_URL) return json({ ok: false, service: "rise-v2-unified", error: "database_not_configured" }, 503);
      try {
        await neon(env.DATABASE_URL)`SELECT 1`;
        return json({ ok: true, service: "rise-v2-unified", environment: env.APP_ENV, database: "connected" });
      } catch {
        return json({ ok: false, service: "rise-v2-unified", error: "database_unavailable" }, 503);
      }
    }
    if (request.method === "POST" && url.pathname === "/api/v2/auth/telegram") {
      if (!env.BOT_TOKEN || !env.SESSION_SECRET) return json({ error: "auth_not_configured" }, 503);
      let body: unknown;
      try { body = await request.json(); } catch { return json({ error: "invalid_json" }, 400); }
      if (!isRecord(body) || typeof body.initData !== "string") return json({ error: "invalid_auth_payload" }, 400);
      try {
        const telegram = await validateTelegramInitData(
          body.initData,
          env.BOT_TOKEN,
          { maxAgeSeconds: Number(env.TELEGRAM_MAX_AUTH_AGE_SECONDS) || 86400 }
        );
        const sql = neon(env.DATABASE_URL);
        const rows = await sql`INSERT INTO accounts(telegram_id,first_name,last_name,username,photo_url)
          VALUES(${telegram.id},${telegram.first_name},${telegram.last_name},${telegram.username},${telegram.photo_url})
          ON CONFLICT(telegram_id) DO UPDATE SET first_name=EXCLUDED.first_name,last_name=EXCLUDED.last_name,
          username=EXCLUDED.username,photo_url=EXCLUDED.photo_url,updated_at=now()
          RETURNING id::text,telegram_id,first_name,last_name,username,photo_url,is_banned` as AccountRow[];
        const account = rows[0];
        if (!account) return json({ error: "account_upsert_failed" }, 500);
        if (account.is_banned) return json({ error: "account_banned" }, 403);
        const token = await createSession({ sub: account.id, tg: account.telegram_id }, env.SESSION_SECRET);
        return json({
          token,
          user: {
            id: account.id,
            telegramId: account.telegram_id,
            name: account.username || account.first_name,
            firstName: account.first_name,
            username: account.username
          }
        });
      } catch (error) {
        const message = error instanceof Error ? error.message : "telegram_auth_failed";
        const status = message === "bot_token_not_configured" || message === "session_secret_too_short" ? 503 : 401;
        return json({ error: message }, status);
      }
    }

    if (url.pathname.startsWith("/api/v2/")) {
      if (!env.DATABASE_URL) return json({ error: "database_not_configured" }, 503);
      const actor = await actorFor(request, env);
      if (!actor) return json({ error: "unauthorized" }, 401);
      const sql = neon(env.DATABASE_URL);
      const world = url.searchParams.get("world") || "main";

      if (request.method === "GET" && url.pathname === "/api/v2/me") {
        const rows = await sql`SELECT a.id::text,a.telegram_id,a.first_name,a.last_name,a.username,a.photo_url,
          w.gold FROM accounts a JOIN account_wallets w ON w.account_id=a.id WHERE a.id=${actor.accountId}::uuid`;
        return json(rows[0] ?? null);
      }

      if (request.method === "GET" && url.pathname === "/api/v2/game/snapshot") {
        const joined = await sql`SELECT * FROM join_active_season(${actor.accountId}::uuid,${world})`;
        const joinedRow = joined[0];
        const membershipId = String(joinedRow?.membership_id || "");
        if (!membershipId) return json({ error: "active_membership_required" }, 409);
        const membership = { membershipId, gold: Number(joinedRow?.gold_balance ?? 0), seasonId: String(joinedRow?.season_id || "") };
        await sql`SELECT * FROM settle_member_resources(${membership.membershipId}::uuid)`;
        await sql`SELECT settle_due_queues(${membership.membershipId}::uuid,100)`;
        const members = await sql`SELECT sm.id::text AS player_id,sm.display_name,sm.x,sm.y,sm.joined_at,
          s.id::text AS season_id,s.season_number,s.starts_at,s.ends_at
          FROM season_memberships sm JOIN seasons s ON s.id=sm.season_id
          WHERE sm.id=${membership.membershipId}::uuid LIMIT 1`;
        const member = members[0];
        if (!member) return json({ error: "membership_not_found" }, 404);
        const resourcesRows = await sql`SELECT food,wood,stone,iron,updated_at FROM seasonal_resources WHERE membership_id=${membership.membershipId}::uuid`;
        const resources = resourcesRows[0] ?? { food: 100000, wood: 100000, stone: 100000, iron: 100000, updated_at: new Date().toISOString() };
        const buildingRows = await sql`SELECT building_code,level FROM seasonal_buildings WHERE membership_id=${membership.membershipId}::uuid ORDER BY building_code`;
        const troopRows = await sql`SELECT troop_code,quantity FROM seasonal_troops WHERE membership_id=${membership.membershipId}::uuid ORDER BY troop_code`;
        const troops = asObject(troopRows.map(row => ({ code: String(row.troop_code), quantity: Number(row.quantity) })));
        const queueRows = await sql`SELECT queue_type,payload,extract(epoch from completes_at)*1000 AS completes_at_ms
          FROM seasonal_queues WHERE membership_id=${membership.membershipId}::uuid AND status='running' ORDER BY completes_at`;
        const training: Record<string, Array<Record<string, unknown>>> = { "bar-1": [] };
        const upgrades: Array<Record<string, unknown>> = [];
        for (const queue of queueRows) {
          const payload = isRecord(queue.payload) ? queue.payload : {};
          if (queue.queue_type === "training") training["bar-1"]!.push({ tid: String(payload.troopCode || ""), count: Number(payload.quantity || 0), completesAt: Number(queue.completes_at_ms) });
          if (queue.queue_type === "building") upgrades.push({ type: String(payload.buildingCode || ""), level: Number(payload.targetLevel || 0), completesAt: Number(queue.completes_at_ms) });
        }
        const state = {
          version: 1,
          resources: { food: Number(resources.food), wood: Number(resources.wood), stone: Number(resources.stone), iron: Number(resources.iron) },
          buildings: buildingRows.filter(row => Number(row.level) > 0).map(row => ({ id: String(row.building_code) + "-1", type: String(row.building_code), level: Number(row.level) })),
          troops,
          leaderboard: { troops, power: 0, kills: 0 },
          cmd: { tokens: 1, unlocked: [], levels: {}, emblems: 0, granted: [] },
          training,
          upgrades,
          wounded: {},
          healing: [],
          camps: [],
          stats: {},
          kills: 0,
          conquered: 0,
          homePos: { x: Number(member.x), y: Number(member.y) },
          profile: { name: String(member.display_name), avatarId: "base-warrior-f", unlockedHeroSkins: [], unlockedCastleSkins: [] },
          createdAt: member.joined_at,
          lastTickAt: resources.updated_at
        };
        return json({
          snapshot: {
            player_id: String(member.player_id),
            display_name: String(member.display_name),
            gold: membership.gold,
            state,
            season: { id: String(member.season_id), number: Number(member.season_number), startsAt: member.starts_at, endsAt: member.ends_at }
          },
          resourceAuthority: true
        });
      }

      if (request.method === "POST" && (
        url.pathname === "/api/v2/game/commands/upgrade" ||
        url.pathname === "/api/v2/game/commands/train" ||
        url.pathname === "/api/v2/game/resources/settle"
      )) {
        let body: unknown;
        try { body = await request.json(); } catch { return json({ error: "invalid_json" }, 400); }
        if (!isRecord(body)) return json({ error: "invalid_command_payload" }, 400);
        const commandWorld = typeof body.world === "string" && body.world.length <= 48 ? body.world : "main";
        const joined = await sql`SELECT * FROM join_active_season(${actor.accountId}::uuid,${commandWorld})`;
        const membershipId = String(joined[0]?.membership_id || "");
        if (!membershipId) return json({ error: "active_membership_required" }, 409);

        if (url.pathname === "/api/v2/game/resources/settle") {
          const rows = await sql`SELECT * FROM settle_member_resources(${membershipId}::uuid)`;
          return json({ resources: rows[0] ?? null });
        }

        const requestId = typeof body.requestId === "string" ? body.requestId : "";
        if (!/^[A-Za-z0-9:_-]{8,128}$/.test(requestId)) return json({ error: "invalid_idempotency_key" }, 400);
        try {
          if (url.pathname.endsWith("/upgrade")) {
            const buildingCode = typeof body.buildingCode === "string" ? body.buildingCode : "";
            if (!/^[a-z0-9_-]{2,40}$/.test(buildingCode)) return json({ error: "invalid_building_code" }, 400);
            const rows = await sql`SELECT queue_building_upgrade(${membershipId}::uuid,${buildingCode},${requestId}) AS result`;
            return json(rows[0]?.result ?? null, 201);
          }
          const troopCode = typeof body.troopCode === "string" ? body.troopCode : "";
          const quantity = Number(body.quantity);
          if (!/^[a-z0-9_-]{2,40}$/.test(troopCode) || !Number.isSafeInteger(quantity) || quantity<1 || quantity>5000) {
            return json({ error: "invalid_training_request" }, 400);
          }
          const rows = await sql`SELECT queue_troop_training(${membershipId}::uuid,${troopCode},${quantity},${requestId}) AS result`;
          return json(rows[0]?.result ?? null, 201);
        } catch (error) {
          const message = error instanceof Error ? error.message : "game_command_failed";
          const conflictErrors = new Set([
            "insufficient_resources","building_max_level","building_upgrade_already_running",
            "building_not_available","barracks_required","training_queue_full","idempotency_key_reused",
            "invalid_training_quantity","troop_not_available"
          ]);
          return json({ error: message }, conflictErrors.has(message) ? 409 : 400);
        }
      }

      if (request.method === "GET" && url.pathname === "/api/v2/game/map") {
        const joined = await sql`SELECT * FROM join_active_season(${actor.accountId}::uuid,${world})`;
        const joinedRow = joined[0];
        const membershipId = String(joinedRow?.membership_id || "");
        if (!membershipId) return json({ error: "active_membership_required" }, 409);
        const membership = { membershipId, gold: Number(joinedRow?.gold_balance ?? 0), seasonId: String(joinedRow?.season_id || "") };
        const players = await sql`SELECT sm.id::text AS player_id,sm.display_name,sm.x,sm.y,
          row_number() OVER (ORDER BY sm.joined_at,sm.id) AS map_slot
          FROM season_memberships sm WHERE sm.season_id=${membership.seasonId}::uuid
          ORDER BY sm.joined_at,sm.id LIMIT 500`;
        const npcs = await sql`SELECT id::text,faction_code,name,x,y,level,garrison
          FROM npc_settlements WHERE season_id=${membership.seasonId}::uuid ORDER BY id`;
        return json({
          players: players.map(row => ({
            player_id: String(row.player_id), display_name: String(row.display_name),
            x: Number(row.x), y: Number(row.y), map_slot: Number(row.map_slot),
            state: { homePos: { x: Number(row.x), y: Number(row.y) } }
          })),
          npcSettlements: npcs.map(row => ({
            id: String(row.id), faction: String(row.faction_code), name: String(row.name),
            x: Number(row.x), y: Number(row.y), level: Number(row.level), garrison: row.garrison
          }))
        });
      }

      if (request.method === "GET" && url.pathname === "/api/v2/npc/settlements") {
        const joined = await sql`SELECT * FROM join_active_season(${actor.accountId}::uuid,${world})`;
        const joinedRow = joined[0];
        const membershipId = String(joinedRow?.membership_id || "");
        if (!membershipId) return json({ error: "active_membership_required" }, 409);
        const membership = { membershipId, gold: Number(joinedRow?.gold_balance ?? 0), seasonId: String(joinedRow?.season_id || "") };
        const npcs = await sql`SELECT id::text,faction_code,name,x,y,level,garrison,captured_by::text
          FROM npc_settlements WHERE season_id=${membership.seasonId}::uuid ORDER BY id`;
        return json({ settlements: npcs });
      }

      return json({ error: "route_not_implemented", path: url.pathname }, 404);
    }

    if (request.method === "GET" && env.ASSETS) return env.ASSETS.fetch(request);
    return json({ error: "not_found" }, 404);
  }
};
