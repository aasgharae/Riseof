import { neon } from "@neondatabase/serverless";
import type { Env } from "./env.js";
import { validateTelegramInitData } from "./telegram-auth.js";
import { createSession, verifySession } from "./session.js";
import { cleanArmy } from "../../../packages/domain/src/battle.js";

type AccountRow = {
  id: string;
  telegram_id: string;
  first_name: string;
  last_name: string | null;
  username: string | null;
  photo_url: string | null;
  is_banned: boolean;
  is_new?: boolean;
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
async function withAuthTimeout<T>(task: Promise<T>, step: string, timeoutMs: number): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    return await Promise.race([
      task,
      new Promise<T>((_, reject) => {
        timer = setTimeout(() => reject(new Error("auth_timeout_" + step)), timeoutMs);
      })
    ]);
  } finally {
    if (timer !== undefined) clearTimeout(timer);
  }
}
async function checkRequiredChannel(token: string, userId: string, channelId: string): Promise<boolean> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 4500);
  try {
    const response = await fetch("https://api.telegram.org/bot" + token + "/getChatMember", {
      method: "POST", headers: { "content-type": "application/json" },
      body: JSON.stringify({ chat_id: channelId, user_id: userId }),
      signal: controller.signal
    });
    let result: { ok?: boolean; error_code?: number; description?: string; result?: { status?: string; is_member?: boolean } };
    try { result = await response.json() as typeof result; }
    catch { throw new Error("channel_check_invalid_telegram_response"); }
    if (!response.ok || result.ok !== true || !result.result) {
      const code = Number(result.error_code || response.status || 0);
      const safeCode = Number.isFinite(code) && code > 0 ? String(code) : "unknown";
      const description = String(result.description || "").slice(0, 180);
      console.error("rise_channel_check_telegram_error", {
        httpStatus: response.status, telegramErrorCode: safeCode,
        description: description.replace(/bot\d+:[A-Za-z0-9_-]+/g, "[redacted]")
      });
      throw new Error("channel_check_telegram_" + safeCode);
    }
    const status = result.result.status;
    return status === "creator" || status === "administrator" || status === "member" ||
      (status === "restricted" && result.result.is_member === true);
  } catch (error) {
    if (error instanceof Error && error.message.startsWith("channel_check_")) throw error;
    if (controller.signal.aborted) throw new Error("channel_check_timeout");
    console.error("rise_channel_check_network_error", {
      kind: error instanceof Error ? error.name : "unknown"
    });
    throw new Error("channel_check_network_error");
  } finally {
    clearTimeout(timer);
  }
}
async function notifyOwnerOfNewPlayer(token: string, ownerId: string, account: AccountRow): Promise<void> {
  if (!token || !ownerId) return;
  const label = account.username ? "@" + account.username : account.first_name;
  try {
    await fetch("https://api.telegram.org/bot" + token + "/sendMessage", {
      method: "POST", headers: { "content-type": "application/json" },
      body: JSON.stringify({ chat_id: ownerId, text: "بازیکن جدید RISE OF CLANS ثبت‌نام کرد.\nنام: " + account.first_name +
        "\nشناسه تلگرام: " + account.telegram_id + "\nحساب: " + label })
    });
  } catch { /* Notification must never block player login. */ }
}
function asObject(rows: Array<{ code: string; quantity: number | string }>): Record<string, number> {
  const out: Record<string, number> = {};
  for (const row of rows) {
    const quantity = Number(row.quantity);
    if (Number.isFinite(quantity) && quantity > 0) out[row.code] = quantity;
  }
  return out;
}

export { ChatRoom } from "./chat-room.js";

export default {
  async scheduled(_controller: ScheduledController, env: Env, ctx: ExecutionContext): Promise<void> {
    if (!env.DATABASE_URL) return;
    ctx.waitUntil((async () => {
      const sql = neon(env.DATABASE_URL);
      await sql`SELECT settle_due_marches(500)`;
      await sql`SELECT settle_due_queues(NULL,500)`;
      await sql`SELECT ensure_pirate_invasion(id) FROM seasons WHERE status='active'`;
      await sql`SELECT settle_due_pirate_attacks(500)`;
      await sql`SELECT finalize_due_pirate_invasions(500)`;
      await sql`SELECT settle_pirate_event_rewards(500)`;
      await sql`SELECT dispatch_pirate_castle_raids(500)`;
      await sql`SELECT settle_due_pirate_castle_raids(500)`;
      await sql`SELECT settle_due_field_camp_returns(500)`;
      await sql`SELECT rollover_due_seasons(10)`;
    })());
  },
  async fetch(request: Request, env: Env, ctx: ExecutionContext): Promise<Response> {
    try {
    const url = new URL(request.url);
    if (request.method === "OPTIONS") return new Response(null, { status: 204, headers });
    if (request.method === "GET" && url.pathname === "/health") {
      if (!env.DATABASE_URL) return json({ ok: false, service: "rise-v2-unified", error: "database_not_configured" }, 503);
      try {
        const checks = await neon(env.DATABASE_URL)`
          SELECT
            to_regclass('public.accounts') IS NOT NULL AS accounts,
            to_regclass('public.season_memberships') IS NOT NULL AS memberships,
            to_regclass('public.map_spawn_cells') IS NOT NULL AS spawn_cells,
            to_regclass('public.pirate_clan_roster') IS NOT NULL AS pirate_roster,
            to_regclass('public.seasonal_field_camps') IS NOT NULL AS field_camps,
            to_regclass('public.seasonal_field_camp_actions') IS NOT NULL AS field_camp_actions,
            to_regclass('public.seasonal_map_sites') IS NOT NULL AS map_sites,
            EXISTS(SELECT 1 FROM information_schema.columns WHERE table_schema='public' AND table_name='seasonal_site_actions' AND column_name='request_hash') AS site_action_idempotency,
            to_regprocedure('public.get_seasonal_progress(uuid)') IS NOT NULL AS server_progress,
            to_regprocedure('public.get_seasonal_achievement_tiers(uuid)') IS NOT NULL AS achievement_tiers,
            to_regprocedure('public.claim_seasonal_achievement(uuid,text,integer)') IS NOT NULL AS achievement_claims,
            to_regprocedure('public.get_seasonal_quests(uuid)') IS NOT NULL AS server_quests,
            to_regprocedure('public.claim_seasonal_quest(uuid,text,integer)') IS NOT NULL AS quest_claims,
            to_regprocedure('public.rollover_due_seasons(integer)') IS NOT NULL AS season_rollover,
            to_regprocedure('public.snapshot_pirate_clan_roster(uuid)') IS NOT NULL AS roster_snapshot,
            to_regprocedure('public.settle_pirate_event_rewards(integer)') IS NOT NULL AS pirate_rewards,
            to_regprocedure('public.dispatch_pirate_castle_raids(integer)') IS NOT NULL AS pirate_castle_raids,
            to_regprocedure('public.settle_due_pirate_castle_raids(integer)') IS NOT NULL AS pirate_raid_settlement,
            to_regprocedure('public.deploy_seasonal_field_camp(uuid,integer,integer,jsonb,text,text,text)') IS NOT NULL AS field_camp_deploy,
            to_regprocedure('public.recall_seasonal_field_camp(uuid,uuid)') IS NOT NULL AS field_camp_recall,
            to_regprocedure('public.dispatch_march_from_camp(uuid,uuid,uuid,uuid,text,text)') IS NOT NULL AS field_camp_march,
            to_regprocedure('public.loot_seasonal_map_site(uuid,uuid,jsonb,text)') IS NOT NULL AS map_site_loot,
            to_regprocedure('public.ensure_seasonal_map_sites(uuid)') IS NOT NULL AS map_site_seed
        `;
        const schema = checks[0];
        if (!schema || Object.values(schema).some(value => value !== true)) {
          return json({ ok: false, service: "rise-v2-unified", error: "database_schema_incomplete", schema }, 503);
        }
        return json({ ok: true, service: "rise-v2-unified", environment: env.APP_ENV, database: "connected", schema: "ready" });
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
        if (env.REQUIRED_CHANNEL_ID?.trim()) {
          let isMember = false;
          try { isMember = await withAuthTimeout(checkRequiredChannel(env.BOT_TOKEN, telegram.id, env.REQUIRED_CHANNEL_ID.trim()), "channel", 5000); }
          catch (error) {
            const diagnostic = error instanceof Error && error.message.startsWith("channel_check_")
              ? error.message : "channel_check_unavailable";
            console.error("rise_channel_membership_gate_failed", { diagnostic });
            return json({ error: "channel_check_unavailable", diagnostic, channelUrl: env.REQUIRED_CHANNEL_URL || null }, 503);
          }
          if (!isMember) return json({ error: "channel_membership_required", channelUrl: env.REQUIRED_CHANNEL_URL || null }, 403);
        }
        const sql = neon(env.DATABASE_URL);
        const rows = await withAuthTimeout(Promise.resolve(sql`INSERT INTO accounts(telegram_id,first_name,last_name,username,photo_url)
          VALUES(${telegram.id},${telegram.first_name},${telegram.last_name},${telegram.username},${telegram.photo_url})
          ON CONFLICT(telegram_id) DO UPDATE SET first_name=EXCLUDED.first_name,last_name=EXCLUDED.last_name,
          username=EXCLUDED.username,photo_url=EXCLUDED.photo_url,updated_at=now()
          RETURNING id::text,telegram_id,first_name,last_name,username,photo_url,is_banned,(xmax = 0) AS is_new`).then(rows => rows as AccountRow[]), "database", 5500);
        const account = rows[0];
        if (!account) return json({ error: "account_upsert_failed" }, 500);
        if (account.is_banned) return json({ error: "account_banned" }, 403);
        const streakRows = await withAuthTimeout(sql`SELECT claim_daily_streak(${account.id}::uuid) AS streak`, "streak", 4000);
        const streak = streakRows[0]?.streak ?? null;
        const token = await createSession({ sub: account.id, tg: account.telegram_id }, env.SESSION_SECRET);
        if (account.is_new) ctx.waitUntil(notifyOwnerOfNewPlayer(env.BOT_TOKEN, String(env.OWNER_TELEGRAM_ID || ""), account));
        return json({
          token,
          user: {
            id: account.id,
            telegramId: account.telegram_id,
            name: account.username || account.first_name,
            firstName: account.first_name,
            username: account.username
          },
          streak
        });
      } catch (error) {
        const message = error instanceof Error ? error.message : "telegram_auth_failed";
        const status = message === "bot_token_not_configured" || message === "session_secret_too_short" ||
          message === "channel_check_unavailable" || message.startsWith("auth_timeout_") ? 503 : 401;
        return json({ error: message }, status);
      }
    }

    if (request.method === "POST" && url.pathname === "/internal/telegram/start-report") {
      const supplied = request.headers.get("x-rise-start-report-secret") || "";
      if (!env.START_REPORT_SECRET || supplied !== env.START_REPORT_SECRET) return json({ error: "unauthorized" }, 401);
      if (!env.DATABASE_URL) return json({ error: "database_not_configured" }, 503);
      let body: unknown;
      try { body = await request.json(); } catch { return json({ error: "invalid_json" }, 400); }
      const telegramId = isRecord(body) ? String(body.telegramId || "") : "";
      if (!/^\d{5,20}$/.test(telegramId)) return json({ error: "invalid_telegram_id" }, 400);
      let reportStage = "account_lookup";
      try {
      const sql = neon(env.DATABASE_URL);
      const accounts = await sql`SELECT id::text,first_name,username,is_banned FROM accounts WHERE telegram_id=${telegramId} LIMIT 1`;
      const account = accounts[0];
      if (!account || account.is_banned) return json({ found: false, report: "🏰 هنوز حساب فعالی در RISE OF CLANS برای شما ثبت نشده است.\nبرای ساخت یا ورود به امپراتوری، دکمهٔ ورود را بزن." });
      reportStage = "season_join";
      const joined = await sql`SELECT * FROM join_active_season(${String(account.id)}::uuid,'main')`;
      const membershipId = String(joined[0]?.membership_id || "");
      const seasonId = String(joined[0]?.season_id || "");
      if (!membershipId || !seasonId) return json({ found: false, report: "🏰 حساب شما ثبت شده، اما هنوز امپراتوری فعالی در فصل جاری ندارد.\nبرای ادامه، بازی را باز کن." });
      reportStage = "resource_settlement";
      await sql`SELECT * FROM settle_member_resources(${membershipId}::uuid)`;
      reportStage = "queue_settlement";
      await sql`SELECT settle_due_queues(${membershipId}::uuid,100)`;
      reportStage = "report_queries";
      const [memberRows,resourceRows,buildingRows,troopRows,queueRows,commanderRows,campRows,clanRows] = await Promise.all([
        sql`SELECT display_name FROM season_memberships WHERE id=${membershipId}::uuid LIMIT 1`,
        sql`SELECT food,wood,stone,iron FROM seasonal_resources WHERE membership_id=${membershipId}::uuid LIMIT 1`,
        sql`SELECT building_code,level FROM seasonal_buildings WHERE membership_id=${membershipId}::uuid ORDER BY building_code`,
        sql`SELECT COALESCE(sum(quantity-wounded),0) AS troops,COALESCE(sum(wounded),0) AS wounded,
          COALESCE(sum((quantity-wounded)*tc.attack),0) AS power
          FROM seasonal_troops st JOIN troop_catalog tc ON tc.code=st.troop_code
          WHERE st.membership_id=${membershipId}::uuid`,
        sql`SELECT queue_type,payload,extract(epoch from completes_at)*1000 AS completes_at_ms
          FROM seasonal_queues WHERE membership_id=${membershipId}::uuid AND status='running' ORDER BY completes_at`,
        sql`SELECT commander_code,level FROM seasonal_commanders WHERE membership_id=${membershipId}::uuid AND is_unlocked=true ORDER BY level DESC`,
        sql`SELECT count(*)::int AS active, min(COALESCE(returning_at,arrives_at)) AS next_at
          FROM seasonal_field_camps WHERE membership_id=${membershipId}::uuid AND status IN ('active','returning')`,
        sql`SELECT c.name FROM clan_members cm JOIN clans c ON c.id=cm.clan_id
          WHERE cm.membership_id=${membershipId}::uuid LIMIT 1`
      ]);
      const fa = (value: unknown) => Math.max(0,Number(value)||0).toLocaleString("fa-IR");
      const displayName = String(memberRows[0]?.display_name || account.username || account.first_name || "فرمانروا");
      const resources = resourceRows[0] || {};
      const keep = Number(buildingRows.find(row => row.building_code === "keep")?.level || 1);
      const activeUpgrade = queueRows.find(row => row.queue_type === "building");
      const training = queueRows.find(row => row.queue_type === "training");
      const troops = troopRows[0] || {};
      const commanders = commanderRows.length;
      const strongest = commanderRows[0];
      const camps = campRows[0] || {};
      const trainingMinutes = training ? Math.ceil(Math.max(0,Number(training.completes_at_ms)-Date.now())/60000) : 0;
      const campEtaMinutes = camps.next_at ? Math.ceil(Math.max(0,new Date(String(camps.next_at)).getTime()-Date.now())/60000) : null;
      const upgradeCode = String((activeUpgrade?.payload as Record<string,unknown> | undefined)?.buildingCode || "ساختمان");
      const upgradeName = ({ keep: "قلعه", wall: "دیوار قلعه", barracks_1: "سربازخانه ۱", barracks_2: "سربازخانه ۲", barracks_3: "سربازخانه ۳" } as Record<string,string>)[upgradeCode] || upgradeCode;
      const report = [
        "🏰 امپراتوری شما در RISE OF CLANS",
        "",
        "👑 فرمانده: " + displayName,
        ...(clanRows[0]?.name ? ["🏳️ سندیکا: " + String(clanRows[0].name)] : []),
        "",
        "💰 منابع",
        "🪙 طلا: " + fa(joined[0]?.gold_balance),
        "🌾 غذا: " + fa(resources.food),
        "🪵 چوب: " + fa(resources.wood),
        "🪨 سنگ: " + fa(resources.stone),
        "⚒️ آهن: " + fa(resources.iron),
        "",
        "🏰 قلعه و ساختمان‌ها",
        "سطح قلعه: " + fa(keep),
        ...(activeUpgrade ? ["🏗️ در حال ارتقا: " + upgradeName, "⏳ زمان باقی‌مانده: " + fa(Math.ceil(Math.max(0,Number(activeUpgrade.completes_at_ms)-Date.now())/60000)) + " دقیقه"] : ["✅ ارتقای فعالی نداری"]),
        "",
        "⚔️ ارتش",
        "🛡️ قدرت کل: " + fa(troops.power),
        "🗡️ تعداد نیروها: " + fa(troops.troops),
        "🤕 مجروحان: " + fa(troops.wounded),
        ...(training ? ["🏋️ آموزش فعال: " + fa((training.payload as Record<string,unknown>)?.quantity) + " نیرو | ⏳ " + fa(trainingMinutes) + " دقیقه"] : []),
        "",
        "👑 فرماندهان",
        "تعداد: " + fa(commanders),
        ...(strongest ? ["قوی‌ترین: " + String(strongest.commander_code) + " | سطح " + fa(strongest.level)] : []),
        "",
        "🚩 لشکرکشی‌ها",
        "🐎 اردوگاه‌های فعال: " + fa(camps.active),
        ...(Number(camps.active)>0 && campEtaMinutes!==null ? ["⏳ نزدیک‌ترین حرکت/بازگشت: " + fa(campEtaMinutes) + " دقیقه"] : [])
      ].join("\n");
      return json({ found: true, report });
      } catch (error) {
        const errorName = error instanceof Error ? error.name : "unknown";
        console.error("start_report_failed", { stage: reportStage, errorName, message: error instanceof Error ? error.message.slice(0, 240) : "unknown" });
        return json({ error: "start_report_failed", stage: reportStage, errorName }, 500);
      }
    }

    if (url.pathname.startsWith("/api/v2/")) {
      if (!env.DATABASE_URL) return json({ error: "database_not_configured" }, 503);
      const actor = await actorFor(request, env);
      if (!actor) return json({ error: "unauthorized" }, 401);
      const sql = neon(env.DATABASE_URL);
      const world = url.searchParams.get("world") || "main";

      const ownerTelegramId = String(env.OWNER_TELEGRAM_ID || "");
      const isOwner = actor.telegramId === ownerTelegramId;
      const adminRows = isOwner ? [{ ok: true }] : await sql`SELECT 1 AS ok FROM game_admins WHERE telegram_id=${actor.telegramId} LIMIT 1`;
      const isAdmin = isOwner || adminRows.length > 0;

      if (url.pathname === "/api/v2/admin/overview" && request.method === "GET") {
        if (!isAdmin) return json({ error: "admin_required" }, 403);
        const joined = await sql`SELECT * FROM join_active_season(${actor.accountId}::uuid,'main')`;
        const seasonId = String(joined[0]?.season_id || "");
        if (!seasonId) return json({ error: "active_season_not_found" }, 409);
        const players = await sql`SELECT sm.id::text AS player_id,sm.display_name,a.telegram_id,a.username,
          a.is_banned,aw.gold,
          jsonb_build_object('food',sr.food,'wood',sr.wood,'stone',sr.stone,'iron',sr.iron) AS resources,
          jsonb_build_object('troops',COALESCE((SELECT jsonb_object_agg(st.troop_code,st.quantity)
            FROM seasonal_troops st WHERE st.membership_id=sm.id AND st.quantity>0),'{}'::jsonb),
            'power',COALESCE((SELECT sum(st.quantity*tc.attack) FROM seasonal_troops st
              JOIN troop_catalog tc ON tc.code=st.troop_code WHERE st.membership_id=sm.id),0),
            'kills',0) AS leaderboard,
          s.season_number,sm.joined_at AS last_active_at
          FROM season_memberships sm JOIN accounts a ON a.id=sm.account_id
          JOIN account_wallets aw ON aw.account_id=a.id
          JOIN seasonal_resources sr ON sr.membership_id=sm.id
          JOIN seasons s ON s.id=sm.season_id
          WHERE sm.season_id=${seasonId}::uuid AND sm.is_npc=false
          ORDER BY sm.joined_at DESC LIMIT 100`;
        const audit = await sql`SELECT al.action,al.actor_telegram_id AS actor,al.details,al.created_at,
          sm.display_name FROM admin_audit_log al
          LEFT JOIN season_memberships sm ON sm.id=al.target_membership_id
          ORDER BY al.created_at DESC LIMIT 30`;
        return json({ ok: true, owner: isOwner, players, audit });
      }

      if (url.pathname === "/api/v2/admin/action" && request.method === "POST") {
        if (!isAdmin) return json({ error: "admin_required" }, 403);
        let body: unknown;
        try { body = await request.json(); } catch { return json({ error: "invalid_json" }, 400); }
        if (!isRecord(body)) return json({ error: "invalid_admin_payload" }, 400);
        const action = String(body.action || "");
        const actorTelegramId = actor.telegramId;
        const audit = async (targetMembershipId: string | null, details: Record<string, unknown> = {}) =>
          sql`INSERT INTO admin_audit_log(actor_telegram_id,action,target_membership_id,details)
            VALUES(${actorTelegramId},${action},${targetMembershipId}::uuid,${JSON.stringify(details)}::jsonb)`;
        if (action === "add_admin" || action === "remove_admin") {
          if (!isOwner) return json({ error: "owner_only" }, 403);
          const telegramId = String(body.telegramId || "");
          if (!/^\d{5,20}$/.test(telegramId) || telegramId === ownerTelegramId) return json({ error: "invalid_admin_id" }, 400);
          if (action === "add_admin") {
            await sql`INSERT INTO game_admins(telegram_id,added_by) VALUES(${telegramId},${actorTelegramId})
              ON CONFLICT(telegram_id) DO NOTHING`;
          } else {
            await sql`DELETE FROM game_admins WHERE telegram_id=${telegramId}`;
          }
          await audit(null, { telegramId });
          return json({ ok: true, telegramId });
        }
        const targetId = String(body.playerId || "");
        const targetRows = await sql`SELECT sm.id::text AS membership_id,sm.account_id::text AS account_id,
          a.telegram_id,a.is_banned FROM season_memberships sm JOIN accounts a ON a.id=sm.account_id
          WHERE sm.season_id=(SELECT season_id FROM season_memberships WHERE id=(
            SELECT id FROM season_memberships WHERE account_id=${actor.accountId}::uuid
            ORDER BY joined_at DESC LIMIT 1))
          AND sm.is_npc=false AND (sm.id::text=${targetId} OR a.telegram_id=${targetId})
          LIMIT 1`;
        const target = targetRows[0];
        if (!target) return json({ error: "player_not_found" }, 404);
        if (action === "ban_player" || action === "unban_player") {
          if (String(target.telegram_id) === ownerTelegramId) return json({ error: "owner_protected" }, 403);
          await sql`UPDATE accounts SET is_banned=${action === "ban_player"},updated_at=now()
            WHERE id=${target.account_id}::uuid`;
          await audit(String(target.membership_id), { telegramId: String(target.telegram_id) });
          return json({ ok: true, playerId: target.membership_id, banned: action === "ban_player" });
        }
        if (action === "grant_gold") {
          const amount = Number(body.amount);
          if (!Number.isSafeInteger(amount) || amount < 1 || amount > 1000000000) return json({ error: "invalid_admin_grant" }, 400);
          const updated = await sql`UPDATE account_wallets SET gold=gold+${amount},updated_at=now()
            WHERE account_id=${target.account_id}::uuid RETURNING gold`;
          const balance = Number(updated[0]?.gold ?? 0);
          await sql`INSERT INTO gold_ledger(account_id,delta,balance_after,reason,reference_key)
            VALUES(${target.account_id}::uuid,${amount},${balance},'admin_adjustment',${"admin:"+crypto.randomUUID()})`;
          await audit(String(target.membership_id), { amount, resource: "gold" });
          return json({ ok: true, playerId: target.membership_id, balance });
        }
        if (action === "grant_resource") {
          const amount = Number(body.amount);
          const resource = String(body.resource || "");
          if (!Number.isSafeInteger(amount) || amount < 1 || amount > 1000000000 ||
              !["food","wood","stone","iron"].includes(resource)) return json({ error: "invalid_admin_grant" }, 400);
          const updated = await sql`UPDATE seasonal_resources SET
            food=food+CASE WHEN ${resource}='food' THEN ${amount} ELSE 0 END,
            wood=wood+CASE WHEN ${resource}='wood' THEN ${amount} ELSE 0 END,
            stone=stone+CASE WHEN ${resource}='stone' THEN ${amount} ELSE 0 END,
            iron=iron+CASE WHEN ${resource}='iron' THEN ${amount} ELSE 0 END,updated_at=now()
            WHERE membership_id=${target.membership_id}::uuid
            RETURNING food,wood,stone,iron`;
          const updatedRow = updated[0];
          if (!updatedRow) return json({ error: "admin_action_failed" }, 409);
          const balance = Number(updatedRow[resource]);
          await sql`INSERT INTO resource_ledger(membership_id,resource_code,delta,balance_after,reason,reference_key)
            VALUES(${target.membership_id}::uuid,${resource},${amount},${balance},'admin_adjustment',${"admin:"+crypto.randomUUID()})`;
          await audit(String(target.membership_id), { amount, resource });
          return json({ ok: true, playerId: target.membership_id, balance });
        }
        return json({ error: "unknown_admin_action" }, 400);
      }

      if (url.pathname === "/api/v2/social/clans" && request.method === "GET") {
        const joined = await sql`SELECT * FROM join_active_season(${actor.accountId}::uuid,${world})`;
        const membershipId = String(joined[0]?.membership_id || "");
        const seasonId = String(joined[0]?.season_id || "");
        if (!membershipId || !seasonId) return json({ error: "active_membership_required" }, 409);
        const myRows = await sql`SELECT clan_id::text FROM clan_members WHERE membership_id=${membershipId}::uuid LIMIT 1`;
        const myClanId = String(myRows[0]?.clan_id || "");
        const clans = await sql`SELECT c.id::text,c.name,c.tag,c.emblem,c.color,c.leader_membership_id::text AS owner_player_id,
          leader.display_name AS owner_name,
          (SELECT count(*) FROM clan_members cm WHERE cm.clan_id=c.id)::integer AS member_count,
          EXISTS(SELECT 1 FROM clan_members mine WHERE mine.clan_id=c.id AND mine.membership_id=${membershipId}::uuid) AS is_member,
          COALESCE((SELECT sum(st.quantity*tc.attack) FROM clan_members cm
            JOIN seasonal_troops st ON st.membership_id=cm.membership_id
            JOIN troop_catalog tc ON tc.code=st.troop_code WHERE cm.clan_id=c.id),0) AS power
          FROM clans c JOIN season_memberships leader ON leader.id=c.leader_membership_id
          WHERE c.season_id=${seasonId}::uuid ORDER BY power DESC,c.created_at ASC LIMIT 100`;
        let members: unknown[] = [];
        let requests: unknown[] = [];
        if (myClanId) {
          members = await sql`SELECT sm.id::text AS player_id,sm.display_name,cm.role
            FROM clan_members cm JOIN season_memberships sm ON sm.id=cm.membership_id
            WHERE cm.clan_id=${myClanId}::uuid ORDER BY CASE cm.role WHEN 'leader' THEN 0 WHEN 'officer' THEN 1 ELSE 2 END,cm.joined_at`;
          if (String(clans.find(c => String(c.id) === myClanId)?.owner_player_id || "") === membershipId) {
            requests = await sql`SELECT cr.id::text,sm.display_name,sm.id::text AS player_id
              FROM clan_requests cr JOIN season_memberships sm ON sm.id=cr.membership_id
              WHERE cr.clan_id=${myClanId}::uuid AND cr.status='pending'
              ORDER BY cr.created_at LIMIT 100`;
          }
        }
        return json({ playerId: membershipId, myClanId: myClanId || null, clans, members, requests });
      }

      if (url.pathname === "/api/v2/social/clans" && request.method === "POST") {
        let body: unknown;
        try { body = await request.json(); } catch { return json({ error: "invalid_json" }, 400); }
        if (!isRecord(body)) return json({ error: "invalid_clan_payload" }, 400);
        const name = typeof body.name === "string" ? body.name.trim() : "";
        const tag = "R" + crypto.randomUUID().replace(/-/g, "").slice(0,5).toUpperCase();
        const joined = await sql`SELECT * FROM join_active_season(${actor.accountId}::uuid,${world})`;
        const membershipId = String(joined[0]?.membership_id || "");
        if (!membershipId) return json({ error: "active_membership_required" }, 409);
        try {
          const rows = await sql`SELECT create_season_clan(${membershipId}::uuid,${name},${tag}) AS id`;
          return json({ ok: true, clanId: String(rows[0]?.id || "") }, 201);
        } catch (error) {
          const message = error instanceof Error ? error.message : "clan_create_failed";
          return json({ error: message }, message === "already_in_clan" ? 409 : 400);
        }
      }

      const clanActionMatch = url.pathname.match(/^\/api\/v2\/social\/clans\/([0-9a-f-]{36})\/(request|approve|reject|leave|kick|transfer|disband|customize|invite)$/i);
      if (clanActionMatch && request.method === "POST") {
        const clanId = clanActionMatch[1]!;
        const action = clanActionMatch[2]!.toLowerCase();
        let body: unknown;
        try { body = await request.json(); } catch { return json({ error: "invalid_json" }, 400); }
        const payload = isRecord(body) ? body : {};
        const joined = await sql`SELECT * FROM join_active_season(${actor.accountId}::uuid,${world})`;
        const membershipId = String(joined[0]?.membership_id || "");
        if (!membershipId) return json({ error: "active_membership_required" }, 409);
        try {
          if (action === "request") {
            const rows = await sql`SELECT request_season_clan(${membershipId}::uuid,${clanId}::uuid) AS id`;
            return json({ ok: true, requestId: rows[0]?.id ?? null });
          }
          if (action === "approve" || action === "reject") {
            const requestId = String(payload.requestId || "");
            if (!/^[0-9a-f-]{36}$/i.test(requestId)) return json({ error: "invalid_request_id" }, 400);
            await sql`SELECT review_season_clan_request(${membershipId}::uuid,${requestId}::uuid,${action === "approve"})`;
            return json({ ok: true });
          }
          if (action === "leave") {
            await sql`SELECT leave_season_clan(${membershipId}::uuid,${clanId}::uuid)`;
            return json({ ok: true });
          }
          if (action === "invite") {
            const targetId = String(payload.playerId || "");
            const leader = await sql`SELECT 1 FROM clans WHERE id=${clanId}::uuid AND leader_membership_id=${membershipId}::uuid FOR UPDATE`;
            if (!leader.length) return json({ error: "clan_owner_only" }, 403);
            const target = await sql`SELECT id FROM season_memberships WHERE id=${targetId}::uuid
              AND season_id=(SELECT season_id FROM clans WHERE id=${clanId}::uuid) AND is_npc=false`;
            if (!target.length) return json({ error: "clan_member_not_found" }, 404);
            if ((await sql`SELECT count(*)::int AS n FROM clan_members WHERE clan_id=${clanId}::uuid`)[0]?.n >= 7) return json({ error: "clan_full" }, 409);
            await sql`INSERT INTO clan_members(clan_id,membership_id,role) VALUES(${clanId}::uuid,${targetId}::uuid,'member')`;
            return json({ ok: true });
          }
          const targetId = typeof payload.playerId === "string" ? payload.playerId : null;
          if (action === "customize") {
            await sql`SELECT manage_season_clan(${membershipId}::uuid,${clanId}::uuid,'customize',NULL,
              ${String(payload.name || "")},${String(payload.emblem || "")},${String(payload.color || "")})`;
          } else {
            await sql`SELECT manage_season_clan(${membershipId}::uuid,${clanId}::uuid,${action},${targetId}::uuid,NULL,NULL,NULL)`;
          }
          return json({ ok: true });
        } catch (error) {
          const message = error instanceof Error ? error.message : "clan_action_failed";
          return json({ error: message }, 400);
        }
      }

      if (url.pathname === "/api/v2/social/chat" && (request.method === "GET" || request.method === "POST")) {
        const joined = await sql`SELECT * FROM join_active_season(${actor.accountId}::uuid,${world})`;
        const membershipId = String(joined[0]?.membership_id || "");
        const seasonId = String(joined[0]?.season_id || "");
        if (!membershipId || !seasonId) return json({ error: "active_membership_required" }, 409);
        const meRows = await sql`SELECT display_name FROM season_memberships WHERE id=${membershipId}::uuid`;
        const myName = String(meRows[0]?.display_name || actor.firstName);
        let roomName = "";
        let roomType: "clan" | "direct" = "direct";
        let recipientId = "";
        let recipientName = "";
        if (request.method === "POST") {
          let body: unknown;
          try { body = await request.json(); } catch { return json({ error: "invalid_json" }, 400); }
          if (!isRecord(body)) return json({ error: "invalid_message" }, 400);
          const message = typeof body.message === "string" ? body.message.trim() : "";
          if (!message || message.length > 500) return json({ error: "invalid_message" }, 400);
          if (typeof body.clanId === "string" && body.clanId) {
            const clanId = body.clanId;
            const member = await sql`SELECT 1 FROM clan_members cm JOIN clans c ON c.id=cm.clan_id
              WHERE cm.clan_id=${clanId}::uuid AND cm.membership_id=${membershipId}::uuid
              AND c.season_id=${seasonId}::uuid LIMIT 1`;
            if (!member.length) return json({ error: "not_a_clan_member" }, 403);
            const clan = await sql`SELECT name FROM clans WHERE id=${clanId}::uuid AND season_id=${seasonId}::uuid LIMIT 1`;
            roomType = "clan";
            recipientId = clanId;
            recipientName = String(clan[0]?.name || "قبیله");
            roomName = "season:"+seasonId+":clan:"+clanId;
          } else {
            const peerId = String(body.peerId || "");
            if (!/^[0-9a-f-]{36}$/i.test(peerId) || peerId === membershipId) return json({ error: "invalid_recipient" }, 400);
            const peer = await sql`SELECT display_name FROM season_memberships WHERE id=${peerId}::uuid AND season_id=${seasonId}::uuid AND is_npc=false LIMIT 1`;
            if (!peer.length) return json({ error: "invalid_recipient" }, 404);
            roomType = "direct";
            recipientId = peerId;
            recipientName = String(peer[0]?.display_name || "بازیکن");
            roomName = "season:"+seasonId+":dm:"+[membershipId,peerId].sort().join(":");
          }
          const id = env.CHAT_ROOMS.idFromName(roomName);
          const stub = env.CHAT_ROOMS.get(id);
          const response = await stub.fetch("https://chat.internal/messages", {
            method: "POST",
            headers: { "content-type": "application/json" },
            body: JSON.stringify({
              senderId: membershipId,
              senderName: myName,
              body: message,
              archive: true,
              roomType,
              recipientId,
              recipientName
            })
          });
          return new Response(await response.text(), { status: response.status, headers: { ...headers } });
        }
        const clanId = url.searchParams.get("clan");
        if (clanId) {
          const member = await sql`SELECT 1 FROM clan_members cm JOIN clans c ON c.id=cm.clan_id
            WHERE cm.clan_id=${clanId}::uuid AND cm.membership_id=${membershipId}::uuid
            AND c.season_id=${seasonId}::uuid LIMIT 1`;
          if (!member.length) return json({ error: "not_a_clan_member" }, 403);
          roomName = "season:"+seasonId+":clan:"+clanId;
        } else {
          const peerId = url.searchParams.get("peer") || "";
          if (!/^[0-9a-f-]{36}$/i.test(peerId) || peerId === membershipId) return json({ error: "peer_required" }, 400);
          const peer = await sql`SELECT 1 FROM season_memberships WHERE id=${peerId}::uuid AND season_id=${seasonId}::uuid AND is_npc=false LIMIT 1`;
          if (!peer.length) return json({ error: "invalid_recipient" }, 404);
          roomName = "season:"+seasonId+":dm:"+[membershipId,peerId].sort().join(":");
        }
        const id = env.CHAT_ROOMS.idFromName(roomName);
        const stub = env.CHAT_ROOMS.get(id);
        const response = await stub.fetch("https://chat.internal/messages", { method: "GET" });
        return new Response(await response.text(), { status: response.status, headers: { ...headers } });
      }

      if (request.method === "POST" && url.pathname === "/api/v2/game/quests/claim") {
        let body: unknown;
        try { body = await request.json(); } catch { return json({ error: "invalid_json" }, 400); }
        if (!isRecord(body) || !["daily","weekly"].includes(String(body.period)) ||
            !Number.isInteger(Number(body.slot)) || Number(body.slot)<0 || Number(body.slot)>3) {
          return json({ error: "invalid_quest_payload" }, 400);
        }
        const joined = await sql`SELECT * FROM join_active_season(${actor.accountId}::uuid,${world})`;
        const membershipId = String(joined[0]?.membership_id || "");
        if (!membershipId) return json({ error: "active_membership_required" }, 409);
        try {
          const rows = await sql`SELECT claim_seasonal_quest(${membershipId}::uuid,${String(body.period)},${Number(body.slot)}) AS result`;
          return json(rows[0]?.result || { ok: true });
        } catch (error) {
          const message = error instanceof Error ? error.message : "quest_claim_failed";
          return json({ error: message }, message.includes("quest_not_complete") ? 409 : 400);
        }
      }

      if (request.method === "POST" && url.pathname === "/api/v2/game/achievements/claim") {
        let body: unknown;
        try { body = await request.json(); } catch { return json({ error: "invalid_json" }, 400); }
        if (!isRecord(body) || typeof body.achievementId !== "string" ||
            !/^[A-Za-z][A-Za-z0-9]{1,40}$/.test(body.achievementId) ||
            !Number.isInteger(Number(body.tier)) || Number(body.tier)<0 || Number(body.tier)>4) {
          return json({ error: "invalid_achievement_payload" }, 400);
        }
        const joined = await sql`SELECT * FROM join_active_season(${actor.accountId}::uuid,${world})`;
        const membershipId = String(joined[0]?.membership_id || "");
        if (!membershipId) return json({ error: "active_membership_required" }, 409);
        try {
          const rows = await sql`SELECT claim_seasonal_achievement(${membershipId}::uuid,${body.achievementId},${Number(body.tier)}) AS result`;
          return json(rows[0]?.result || { ok: true });
        } catch (error) {
          const message = error instanceof Error ? error.message : "achievement_claim_failed";
          return json({ error: message }, message.includes("achievement_not_complete") ? 409 : 400);
        }
      }

      if (request.method === "POST" && (
        url.pathname === "/api/v2/game/state/import" ||
        url.pathname === "/api/v2/game/state/sync"
      )) {
        let body: unknown;
        try { body = await request.json(); } catch { return json({ error: "invalid_json" }, 400); }
        if (!isRecord(body)) return json({ error: "invalid_state_payload" }, 400);
        const joined = await sql`SELECT * FROM join_active_season(${actor.accountId}::uuid,${world})`;
        const membershipId = String(joined[0]?.membership_id || "");
        if (!membershipId) return json({ error: "active_membership_required" }, 409);
        const incoming = isRecord(body.state) ? body.state : {};
        const profile = isRecord(incoming.profile) ? incoming.profile : {};
        const safe = {
          profile: {
            name: String(profile.name || actor.firstName).trim().slice(0, 80),
            avatarId: String(profile.avatarId || "base-warrior-f").slice(0, 64),
            flag: String(profile.flag || "🏰").slice(0, 8),
            title: String(profile.title || "فرمانروا").slice(0, 32),
            bio: String(profile.bio || "").slice(0, 160),
            frameId: String(profile.frameId || "frame-default").slice(0, 64),
            unlockedHeroSkins: Array.isArray(profile.unlockedHeroSkins) ? profile.unlockedHeroSkins.filter(x => typeof x === "string").slice(0, 32) : [],
            unlockedCastleSkins: Array.isArray(profile.unlockedCastleSkins) ? profile.unlockedCastleSkins.filter(x => typeof x === "string").slice(0, 32) : [],
            unlockedFrames: Array.isArray(profile.unlockedFrames) ? profile.unlockedFrames.filter(x => typeof x === "string").slice(0, 32) : []
          },
          // Stats, kills, conquest and faction totals are server-derived. Never trust client counters.
          quests: isRecord(incoming.quests) ? incoming.quests : {}
        };
        try {
          const expected = Number.isSafeInteger(Number(body.expectedStateVersion)) ? Number(body.expectedStateVersion) : 0;
          const rows = await sql`SELECT * FROM save_seasonal_player_state(${membershipId}::uuid,${JSON.stringify(safe)}::jsonb,${expected}::bigint)`;
          return json({ ok: true, stateVersion: Number(rows[0]?.state_version || 0), state: rows[0]?.data || safe });
        } catch (error) {
          const message = error instanceof Error ? error.message : "state_sync_failed";
          return json({ error: message }, message === "state_version_conflict" ? 409 : 400);
        }
      }

      if (request.method === "POST" && [
        "/api/v2/game/commanders/unlock",
        "/api/v2/game/commanders/upgrade",
        "/api/v2/game/commanders/activate"
      ].includes(url.pathname)) {
        let body: unknown;
        try { body = await request.json(); } catch { return json({ error: "invalid_json" }, 400); }
        if (!isRecord(body)) return json({ error: "invalid_commander_payload" }, 400);
        const code = typeof body.commanderCode === "string" ? body.commanderCode : "";
        if (!/^[a-z0-9_-]{2,40}$/.test(code)) return json({ error: "invalid_commander_code" }, 400);
        const joined = await sql`SELECT * FROM join_active_season(${actor.accountId}::uuid,${world})`;
        const membershipId = String(joined[0]?.membership_id || "");
        if (!membershipId) return json({ error: "active_membership_required" }, 409);
        try {
          if (url.pathname.endsWith("/unlock")) {
            const rows = await sql`SELECT unlock_seasonal_commander(${membershipId}::uuid,${code}) AS result`;
            return json(rows[0]?.result ?? null);
          }
          if (url.pathname.endsWith("/upgrade")) {
            const rows = await sql`SELECT upgrade_seasonal_commander(${membershipId}::uuid,${code}) AS result`;
            return json(rows[0]?.result ?? null);
          }
          await sql`SELECT activate_seasonal_commander(${membershipId}::uuid,${code})`;
          return json({ ok: true, commanderCode: code });
        } catch (error) {
          const message = error instanceof Error ? error.message : "commander_action_failed";
          return json({ error: message }, 409);
        }
      }

      if (request.method === "POST" && url.pathname === "/api/v2/game/gold/spend") {
        let body: unknown;
        try { body = await request.json(); } catch { return json({ error: "invalid_json" }, 400); }
        if (!isRecord(body)) return json({ error: "invalid_gold_payload" }, 400);
        const amount = Number(body.amount);
        const reason = typeof body.reason === "string" ? body.reason : "game_purchase";
        const requestId = typeof body.requestId === "string" ? body.requestId : "";
        if (!Number.isSafeInteger(amount) || !/^[A-Za-z0-9:_-]{8,128}$/.test(requestId)) return json({ error: "invalid_gold_payload" }, 400);
        const joined = await sql`SELECT * FROM join_active_season(${actor.accountId}::uuid,${world})`;
        const membershipId = String(joined[0]?.membership_id || "");
        try {
          const rows = await sql`SELECT spend_account_gold(${membershipId}::uuid,${amount},${reason},${requestId}) AS result`;
          return json(rows[0]?.result ?? null);
        } catch (error) {
          const message = error instanceof Error ? error.message : "gold_spend_failed";
          return json({ error: message }, message === "insufficient_gold" ? 409 : 400);
        }
      }

      if (request.method === "POST" && (
        url.pathname === "/api/v2/game/profile/castle-position" ||
        url.pathname === "/api/v2/game/profile/castle-skin"
      )) {
        let body: unknown;
        try { body = await request.json(); } catch { return json({ error: "invalid_json" }, 400); }
        if (!isRecord(body)) return json({ error: "invalid_profile_payload" }, 400);
        const joined = await sql`SELECT * FROM join_active_season(${actor.accountId}::uuid,${world})`;
        const membershipId = String(joined[0]?.membership_id || "");
        if (!membershipId) return json({ error: "active_membership_required" }, 409);
        try {
          if (url.pathname.endsWith("castle-position")) {
            const x = Number(body.x), y = Number(body.y);
            if (!Number.isSafeInteger(x) || !Number.isSafeInteger(y)) return json({ error: "invalid_castle_position" }, 400);
            await sql`SELECT move_player_castle(${membershipId}::uuid,${x},${y})`;
            return json({ ok: true, x, y });
          }
          const skin = typeof body.castleSkinId === "string" ? body.castleSkinId : "";
          if (!/^[a-z0-9_-]{2,64}$/i.test(skin)) return json({ error: "invalid_castle_skin" }, 400);
          if (skin === "castle-streak-365") {
            const entitlement = await sql`SELECT 1 FROM account_streak_rewards
              WHERE account_id=${actor.accountId}::uuid AND reward_code='castle-streak-365' LIMIT 1`;
            if (!entitlement.length) return json({ error: "castle_skin_not_unlocked" }, 403);
          }
          await sql`SELECT set_player_cosmetics(${membershipId}::uuid,NULL,${skin},NULL)`;
          return json({ ok: true, castleSkinId: skin });
        } catch (error) {
          const message = error instanceof Error ? error.message : "profile_update_failed";
          return json({ error: message }, message === "castle_location_occupied" ? 409 : 400);
        }
      }

      const recallMatch = url.pathname.match(/^\/api\/v2\/game\/marches\/([0-9a-f-]{36})\/recall$/i);
      if (request.method === "POST" && recallMatch) {
        const joined = await sql`SELECT * FROM join_active_season(${actor.accountId}::uuid,${world})`;
        const membershipId = String(joined[0]?.membership_id || "");
        try {
          // Resolve any march that has already arrived before allowing a recall.
          await sql`SELECT settle_due_marches(500)`;
          const rows = await sql`SELECT recall_player_march(${membershipId}::uuid,${recallMatch[1]}::uuid) AS result`;
          return json(rows[0]?.result ?? null);
        } catch (error) {
          const message = error instanceof Error ? error.message : "march_recall_failed";
          return json({ error: message }, 409);
        }
      }

      if (request.method === "GET" && url.pathname === "/api/v2/game/pirates") {
        const joined = await sql`SELECT * FROM join_active_season(${actor.accountId}::uuid,${world})`;
        const membershipId = String(joined[0]?.membership_id || "");
        const seasonId = String(joined[0]?.season_id || "");
        if (!membershipId || !seasonId) return json({ error: "active_membership_required" }, 409);
        await sql`SELECT ensure_pirate_invasion(${seasonId}::uuid)`;
        await sql`SELECT settle_due_pirate_attacks(500)`;
        await sql`SELECT finalize_due_pirate_invasions(500)`;
        await sql`SELECT settle_pirate_event_rewards(500)`;
        await sql`SELECT dispatch_pirate_castle_raids(500)`;
        await sql`SELECT settle_due_pirate_castle_raids(500)`;
        const eventRows = await sql`SELECT id::text,season_id::text,status,landing_x,landing_y,arrives_at,retreats_at,retreated_at
          FROM pirate_invasions WHERE season_id=${seasonId}::uuid LIMIT 1`;
        const event = eventRows[0];
        if (!event) return json({ error: "pirate_event_unavailable" }, 409);
        const players = await sql`SELECT ps.membership_id::text AS player_id,sm.display_name,
          c.name AS clan_name,ps.pirates_killed,ps.damage_score,ps.attacks,ps.troops_lost
          FROM pirate_player_scores ps
          JOIN season_memberships sm ON sm.id=ps.membership_id
          LEFT JOIN clan_members cm ON cm.membership_id=sm.id
          LEFT JOIN clans c ON c.id=cm.clan_id
          WHERE ps.season_id=${seasonId}::uuid
          ORDER BY ps.pirates_killed DESC,ps.damage_score DESC,ps.membership_id LIMIT 100`;
        const clans = await sql`SELECT cs.clan_id::text AS clan_id,cs.clan_name AS name,
          cs.clan_tag AS tag,cs.clan_emblem AS emblem,cs.clan_color AS color,
          cs.pirates_killed,cs.damage_score,cs.attacks
          FROM pirate_clan_scores cs
          WHERE cs.season_id=${seasonId}::uuid
          ORDER BY cs.pirates_killed DESC,cs.damage_score DESC,cs.clan_id LIMIT 100`;
        const myRows = await sql`SELECT pirates_killed,damage_score,attacks,troops_lost
          FROM pirate_player_scores WHERE season_id=${seasonId}::uuid AND membership_id=${membershipId}::uuid LIMIT 1`;
        const myRaids = await sql`SELECT raid_day,status,outcome,pirate_power,defender_power,warning_until,resolved_at,troop_losses,troop_wounded
          FROM pirate_castle_raids WHERE season_id=${seasonId}::uuid AND membership_id=${membershipId}::uuid
          ORDER BY raid_day DESC LIMIT 5`;
        const winners = await sql`SELECT w.winner_kind,w.rank,w.membership_id::text AS player_id,
          w.player_name AS display_name,w.clan_id::text AS clan_id,
          w.clan_name,w.clan_tag,w.clan_emblem,w.clan_color,
          w.pirates_killed,w.damage_score,w.reward_status,w.reward_payload,
          s.season_number AS season
          FROM pirate_event_winners w
          JOIN seasons s ON s.id=w.season_id
          WHERE w.season_id=${seasonId}::uuid ORDER BY w.winner_kind,w.rank LIMIT 200`;
        return json({
          event: {
            id: String(event.id), seasonId: String(event.season_id), status: String(event.status),
            phase: event.status === "scheduled" ? "upcoming" : event.status === "active" ? "active" : "ended",
            landing: { x: Number(event.landing_x), y: Number(event.landing_y), coast: "north" },
            arrivesAt: event.arrives_at, retreatsAt: event.retreats_at, retreatedAt: event.retreated_at,
            inexhaustible: true, dayStart: 42, lastBattleDay: 44, resultsDay: 45
          },
          leaderboards: { players, clans },
          myScore: myRows[0] || { pirates_killed: 0, damage_score: 0, attacks: 0, troops_lost: 0 },
          myRaids,
          winners
        });
      }

      if (request.method === "POST" && url.pathname === "/api/v2/game/pirates/attack") {
        let body: unknown;
        try { body = await request.json(); } catch { return json({ error: "invalid_json" }, 400); }
        if (!isRecord(body)) return json({ error: "invalid_pirate_attack_payload" }, 400);
        const commandWorld = typeof body.world === "string" && body.world.length <= 48 ? body.world : world;
        const joined = await sql`SELECT * FROM join_active_season(${actor.accountId}::uuid,${commandWorld})`;
        const membershipId = String(joined[0]?.membership_id || "");
        if (!membershipId) return json({ error: "active_membership_required" }, 409);
        const requestId = typeof body.requestId === "string" ? body.requestId : "";
        if (!/^[A-Za-z0-9:_-]{8,128}$/.test(requestId)) return json({ error: "invalid_idempotency_key" }, 400);
        let troops: Record<string, number>;
        try { troops = cleanArmy(body.troops, { maxPerType: 1000000, maxTotal: 70000, allowSpy: false }) as Record<string, number>; }
        catch (error) { return json({ error: error instanceof Error ? error.message : "invalid_troops" }, 400); }
        try {
          const rows = await sql`SELECT dispatch_pirate_attack(
            ${membershipId}::uuid,${JSON.stringify(troops)}::jsonb,${requestId}
          ) AS result`;
          return json(rows[0]?.result ?? null, 201);
        } catch (error) {
          const message = error instanceof Error ? error.message : "pirate_attack_failed";
          const conflict = new Set(["insufficient_troops","pirate_event_not_active","pirate_event_closing",
            "pirate_attack_limit_reached","idempotency_key_reused","invalid_army_size","troop_not_available"]);
          return json({ error: message }, conflict.has(message) ? 409 : 400);
        }
      }

      if (request.method === "POST" && url.pathname === "/api/v2/game/leaderboard/sync") {
        const joined = await sql`SELECT * FROM join_active_season(${actor.accountId}::uuid,${world})`;
        const membershipId = String(joined[0]?.membership_id || "");
        const troops = await sql`SELECT troop_code AS code,quantity-wounded AS quantity,wounded FROM seasonal_troops WHERE membership_id=${membershipId}::uuid`;
        const powerRows = await sql`SELECT COALESCE(sum((st.quantity-st.wounded)*tc.attack),0) AS power,
          COALESCE(sum(st.wounded),0) AS wounded FROM seasonal_troops st
          JOIN troop_catalog tc ON tc.code=st.troop_code WHERE st.membership_id=${membershipId}::uuid`;
        return json({
          leaderboard: { troops: asObject(troops.map(row => ({ code: String(row.code), quantity: Number(row.quantity) }))),
            power: Number(powerRows[0]?.power || 0), kills: 0 },
          hospital: { wounded: asObject(troops.map(row => ({ code: String(row.code), quantity: Number(row.wounded) }))) }
        });
      }

      if (request.method === "POST" && [
        "/api/v2/game/commands/speed",
        "/api/v2/game/commands/cancel-training",
        "/api/v2/game/commands/heal",
        "/api/v2/game/commands/cancel-healing",
        "/api/v2/game/shop/resource-pack"
      ].includes(url.pathname)) {
        let body: unknown;
        try { body = await request.json(); } catch { return json({ error: "invalid_json" }, 400); }
        if (!isRecord(body)) return json({ error: "invalid_command_payload" }, 400);
        const requestId = typeof body.requestId === "string" ? body.requestId : "";
        if (!/^[A-Za-z0-9:_-]{8,128}$/.test(requestId)) return json({ error: "invalid_idempotency_key" }, 400);
        const joined = await sql`SELECT * FROM join_active_season(${actor.accountId}::uuid,${world})`;
        const membershipId = String(joined[0]?.membership_id || "");
        if (!membershipId) return json({ error: "active_membership_required" }, 409);
        try {
          if (url.pathname.endsWith("/speed")) {
            const queueKind = typeof body.queueKind === "string" ? body.queueKind : "";
            const targetCode = typeof body.buildingCode === "string" ? body.buildingCode : null;
            const rows = await sql`SELECT speed_up_queues(${membershipId}::uuid,${queueKind},${requestId},${targetCode}) AS result`;
            return json(rows[0]?.result ?? null);
          }
          if (url.pathname.endsWith("/cancel-training")) {
            const queueIndex = Number(body.queueIndex);
            const barracksCode = typeof body.barracksCode === "string" ? body.barracksCode : "barracks_1";
            if (!/^barracks_[123]$/.test(barracksCode) || !Number.isSafeInteger(queueIndex) || queueIndex < 0 || queueIndex > 19) return json({ error: "invalid_queue_index" }, 400);
            const rows = await sql`SELECT cancel_training_queue(${membershipId}::uuid,${queueIndex},${barracksCode},${requestId}) AS result`;
            return json(rows[0]?.result ?? null);
          }
          if (url.pathname.endsWith("/heal")) {
            const troopCode = typeof body.troopCode === "string" ? body.troopCode : "";
            const quantity = Number(body.quantity);
            if (!/^[a-z0-9_-]{2,40}$/.test(troopCode) || !Number.isSafeInteger(quantity)) return json({ error: "invalid_healing_payload" }, 400);
            const rows = await sql`SELECT queue_troop_healing(${membershipId}::uuid,${troopCode},${quantity},${requestId}) AS result`;
            return json(rows[0]?.result ?? null, 201);
          }
          if (url.pathname.endsWith("/cancel-healing")) {
            const queueIndex = Number(body.queueIndex);
            if (!Number.isSafeInteger(queueIndex) || queueIndex < 0 || queueIndex > 19) return json({ error: "invalid_queue_index" }, 400);
            const rows = await sql`SELECT cancel_healing_queue(${membershipId}::uuid,${queueIndex},${requestId}) AS result`;
            return json(rows[0]?.result ?? null);
          }
          const resource = typeof body.resource === "string" ? body.resource : "";
          const amount = Number(body.amount);
          if (!Number.isSafeInteger(amount)) return json({ error: "invalid_resource_pack" }, 400);
          const rows = await sql`SELECT buy_resource_pack(${membershipId}::uuid,${resource},${amount},${requestId}) AS result`;
          return json(rows[0]?.result ?? null, 201);
        } catch (error) {
          const message = error instanceof Error ? error.message : "game_command_failed";
          const conflict = new Set(["insufficient_gold","no_active_queue","idempotency_key_reused",
            "training_queue_not_found","invalid_resource_pack"]);
          return json({ error: message }, conflict.has(message) ? 409 : 400);
        }
      }

      if (request.method === "POST" && url.pathname === "/api/v2/game/scout") {
        let body: unknown;
        try { body = await request.json(); } catch { return json({ error: "invalid_json" }, 400); }
        if (!isRecord(body)) return json({ error: "invalid_scout_payload" }, 400);
        const commandWorld = typeof body.world === "string" && body.world.length <= 48 ? body.world : world;
        const joined = await sql`SELECT * FROM join_active_season(${actor.accountId}::uuid,${commandWorld})`;
        const membershipId = String(joined[0]?.membership_id || "");
        if (!membershipId) return json({ error: "active_membership_required" }, 409);
        const targetPlayerId = typeof body.targetPlayerId === "string" ? body.targetPlayerId : null;
        const targetNpcId = typeof body.targetNpcId === "string" ? body.targetNpcId : null;
        const spies = Number(body.spies);
        const requestId = typeof body.requestId === "string" ? body.requestId : "";
        if ((!targetPlayerId && !targetNpcId) || (targetPlayerId && targetNpcId) ||
            !Number.isSafeInteger(spies) || spies < 1 || spies > 70000 ||
            !/^[A-Za-z0-9:_-]{8,128}$/.test(requestId)) return json({ error: "invalid_scout_payload" }, 400);
        try {
          const rows = await sql`SELECT perform_seasonal_scout(
            ${membershipId}::uuid,${targetPlayerId}::uuid,${targetNpcId}::uuid,${spies},${requestId}
          ) AS result`;
          return json(rows[0]?.result ?? null);
        } catch (error) {
          const message = error instanceof Error ? error.message : "scout_failed";
          const conflict = new Set(["insufficient_spies","insufficient_energy","target_not_found",
            "cannot_scout_self","cross_season_scout_forbidden","idempotency_key_reused"]);
          return json({ error: message }, conflict.has(message) ? 409 : 400);
        }
      }

      if (request.method === "POST" && url.pathname === "/api/v2/game/camps") {
        let body: unknown;
        try { body = await request.json(); } catch { return json({ error: "invalid_json" }, 400); }
        if (!isRecord(body)) return json({ error: "invalid_camp_payload" }, 400);
        const joined = await sql`SELECT * FROM join_active_season(${actor.accountId}::uuid,${world})`;
        const membershipId = String(joined[0]?.membership_id || "");
        if (!membershipId) return json({ error: "active_membership_required" }, 409);
        const x = Number(body.x), y = Number(body.y), kind = body.kind === "field" ? "field" : "camp";
        const requestId = typeof body.requestId === "string" ? body.requestId : "";
        if (!Number.isInteger(x) || !Number.isInteger(y) || !/^[A-Za-z0-9:_-]{8,128}$/.test(requestId)) return json({ error: "invalid_camp_payload" }, 400);
        let troops: Record<string, number>;
        try { troops = cleanArmy(body.troops, { maxPerType: 1000000, maxTotal: 70000 }) as Record<string, number>; }
        catch (error) { return json({ error: error instanceof Error ? error.message : "invalid_troops" }, 400); }
        try {
          const rows = await sql`SELECT deploy_seasonal_field_camp(
            ${membershipId}::uuid,${x},${y},${JSON.stringify(troops)}::jsonb,
            ${typeof body.commanderCode === "string" ? body.commanderCode : null},${kind},${requestId}
          ) AS result`;
          return json(rows[0]?.result ?? null, 201);
        } catch (error) {
          const message = error instanceof Error ? error.message : "camp_deploy_failed";
          return json({ error: message }, new Set(["insufficient_troops","camp_limit_reached","camp_too_close_to_home","camp_too_close_to_player","camp_too_close_to_settlement","camp_too_close_to_site","camp_too_close_to_camp","commander_busy","commander_not_unlocked","commander_required_for_camp","march_limit_reached","insufficient_energy","idempotency_key_reused"]).has(message) ? 409 : 400);
        }
      }

      const campRecallMatch = url.pathname.match(/^\/api\/v2\/game\/camps\/([0-9a-f-]{36})\/recall$/i);
      if (request.method === "POST" && campRecallMatch) {
        const joined = await sql`SELECT * FROM join_active_season(${actor.accountId}::uuid,${world})`;
        const membershipId = String(joined[0]?.membership_id || "");
        try {
          const rows = await sql`SELECT recall_seasonal_field_camp(${membershipId}::uuid,${campRecallMatch[1]}::uuid) AS result`;
          return json(rows[0]?.result ?? null);
        } catch (error) { return json({ error: error instanceof Error ? error.message : "camp_recall_failed" }, 409); }
      }

      const siteLootMatch = url.pathname.match(/^\/api\/v2\/game\/sites\/([0-9a-f-]{36})\/loot$/i);
      if (request.method === "POST" && siteLootMatch) {
        let body: unknown;
        try { body = await request.json(); } catch { return json({ error: "invalid_json" }, 400); }
        if (!isRecord(body)) return json({ error: "invalid_site_payload" }, 400);
        const joined = await sql`SELECT * FROM join_active_season(${actor.accountId}::uuid,${world})`;
        const membershipId = String(joined[0]?.membership_id || "");
        const requestId = typeof body.requestId === "string" ? body.requestId : "";
        if (!/^[A-Za-z0-9:_-]{8,128}$/.test(requestId)) return json({ error: "invalid_idempotency_key" }, 400);
        let troops: Record<string, number>;
        try { troops = cleanArmy(body.troops, { maxPerType: 1000000, maxTotal: 50000 }) as Record<string, number>; }
        catch (error) { return json({ error: error instanceof Error ? error.message : "invalid_troops" }, 400); }
        try {
          const rows = await sql`SELECT loot_seasonal_map_site(${membershipId}::uuid,${siteLootMatch[1]}::uuid,${JSON.stringify(troops)}::jsonb,${requestId}) AS result`;
          return json(rows[0]?.result ?? null, 201);
        } catch (error) {
          const message = error instanceof Error ? error.message : "site_loot_failed";
          return json({ error: message }, new Set(["insufficient_troops","site_cooldown","site_not_found","insufficient_energy","idempotency_key_reused"]).has(message) ? 409 : 400);
        }
      }

      if (request.method === "POST" && url.pathname === "/api/v2/game/marches") {
        let body: unknown;
        try { body = await request.json(); } catch { return json({ error: "invalid_json" }, 400); }
        if (!isRecord(body)) return json({ error: "invalid_march_payload" }, 400);
        const commandWorld = typeof body.world === "string" && body.world.length <= 48 ? body.world : world;
        const joined = await sql`SELECT * FROM join_active_season(${actor.accountId}::uuid,${commandWorld})`;
        const membershipId = String(joined[0]?.membership_id || "");
        if (!membershipId) return json({ error: "active_membership_required" }, 409);
        const requestId = typeof body.requestId === "string" ? body.requestId : "";
        if (!/^[A-Za-z0-9:_-]{8,128}$/.test(requestId)) return json({ error: "invalid_idempotency_key" }, 400);
        let troops: Record<string, number>;
        try { troops = cleanArmy(body.troops, { maxPerType: 1000000, maxTotal: 70000 }) as Record<string, number>; }
        catch (error) { return json({ error: error instanceof Error ? error.message : "invalid_troops" }, 400); }
        const targetPlayerId = typeof body.targetPlayerId === "string" ? body.targetPlayerId : null;
        const targetNpcId = typeof body.targetNpcId === "string" ? body.targetNpcId : null;
        const sourceCampId = typeof body.sourceCampId === "string" ? body.sourceCampId : null;
        if ((!targetPlayerId && !targetNpcId) || (targetPlayerId && targetNpcId)) return json({ error: "invalid_march_target" }, 400);
        try {
          const rows = sourceCampId
            ? await sql`SELECT dispatch_march_from_camp(${membershipId}::uuid,${sourceCampId}::uuid,${targetPlayerId}::uuid,${targetNpcId}::uuid,${typeof body.commanderCode === "string" ? body.commanderCode : null},${requestId}) AS result`
            : await sql`SELECT dispatch_march(
              ${membershipId}::uuid,${targetPlayerId}::uuid,${targetNpcId}::uuid,
              ${JSON.stringify(troops)}::jsonb,${typeof body.commanderCode === "string" ? body.commanderCode : null},${requestId}
            ) AS result`;
          return json(rows[0]?.result ?? null, 201);
        } catch (error) {
          const message = error instanceof Error ? error.message : "march_dispatch_failed";
          const conflict = new Set(["insufficient_troops","target_not_found","cross_season_attack_forbidden",
            "cannot_attack_self","friendly_fire_forbidden","settlement_owned_by_player","march_limit_reached","idempotency_key_reused","invalid_army_size","troop_not_available","insufficient_energy","camp_not_found","camp_not_ready"]);
          return json({ error: message }, conflict.has(message) ? 409 : 400);
        }
      }

      if (request.method === "GET" && url.pathname === "/api/v2/game/marches") {
        const joined = await sql`SELECT * FROM join_active_season(${actor.accountId}::uuid,${world})`;
        const membershipId = String(joined[0]?.membership_id || "");
        if (!membershipId) return json({ error: "active_membership_required" }, 409);
        await sql`SELECT settle_due_marches(100)`;
        await sql`SELECT settle_due_field_camp_returns(100)`;
        const rows = await sql`SELECT m.id::text,m.status,
          m.target_membership_id::text AS target_player_id,m.target_npc_id::text,
          m.owner_membership_id::text AS attacker_player_id,
          m.origin_x,m.origin_y,m.target_x,m.target_y,
          COALESCE((
            SELECT jsonb_object_agg(army_totals.troop_code,army_totals.quantity)
            FROM (
              SELECT troop_code,sum(quantity)::bigint AS quantity
              FROM (
                SELECT key AS troop_code,value::bigint AS quantity
                  FROM jsonb_each_text(COALESCE(m.survivor_manifest,m.troop_manifest))
                UNION ALL
                SELECT key AS troop_code,value::bigint AS quantity
                  FROM jsonb_each_text(COALESCE(m.wounded_manifest,'{}'::jsonb))
              ) AS army_parts
              GROUP BY troop_code
            ) AS army_totals
          ),'{}'::jsonb) AS army,
          m.troop_manifest AS sent_army,
          m.loot_manifest AS loot,m.commander_code AS command_id,
          m.departs_at AS launched_at,m.arrives_at,m.resolved_at,
          GREATEST(0,extract(epoch FROM(m.arrives_at-now()))) AS seconds_left,
          CASE WHEN m.target_membership_id IS NOT NULL THEN target.display_name ELSE npc.name END AS defender_name,
          owner.display_name AS attacker_name, '[]'::jsonb AS route
          FROM marches m
          JOIN season_memberships owner ON owner.id=m.owner_membership_id
          LEFT JOIN season_memberships target ON target.id=m.target_membership_id
          LEFT JOIN npc_settlements npc ON npc.id=m.target_npc_id
          WHERE m.status IN ('marching','returning')
            AND (m.owner_membership_id=${membershipId}::uuid OR m.target_membership_id=${membershipId}::uuid)
          ORDER BY m.created_at DESC LIMIT 100`;
        return json({ marches: rows });
      }

      if (request.method === "GET" && url.pathname === "/api/v2/game/battle-reports") {
        const joined = await sql`SELECT * FROM join_active_season(${actor.accountId}::uuid,${world})`;
        const membershipId = String(joined[0]?.membership_id || "");
        if (!membershipId) return json({ error: "active_membership_required" }, 409);
        const limit = Math.min(50, Math.max(1, Number(url.searchParams.get("limit")) || 20));
        const rows = await sql`SELECT br.id::text,br.outcome,br.report AS details,br.created_at,
          br.attacker_membership_id::text AS attacker_player_id,
          br.defender_membership_id::text AS defender_player_id,
          br.npc_settlement_id::text AS target_npc_id,
          attacker.display_name AS attacker_name,defender.display_name AS defender_name,
          br.report->'attackerSent' AS attacker_sent,
          br.report->'attackerLosses' AS attacker_losses,
          br.report->'defenderLosses' AS defender_losses,
          br.report->'loot' AS loot
          FROM battle_reports br
          JOIN season_memberships attacker ON attacker.id=br.attacker_membership_id
          LEFT JOIN season_memberships defender ON defender.id=br.defender_membership_id
          WHERE br.attacker_membership_id=${membershipId}::uuid
            OR br.defender_membership_id=${membershipId}::uuid
          ORDER BY br.created_at DESC LIMIT ${limit}`;
        return json({ reports: rows });
      }

      if (request.method === "GET" && url.pathname === "/api/v2/me") {
        const rows = await sql`SELECT a.id::text,a.telegram_id,a.first_name,a.last_name,a.username,a.photo_url,
          w.gold,s.current_streak,s.best_streak,s.total_active_days,s.last_claim_date,
          COALESCE((SELECT jsonb_agg(jsonb_build_object('code',r.reward_code,'thresholdDays',r.threshold_days,'grantedAt',r.granted_at)
            ORDER BY r.threshold_days) FROM account_streak_rewards r WHERE r.account_id=a.id),'[]'::jsonb) AS streak_rewards
          FROM accounts a JOIN account_wallets w ON w.account_id=a.id
          LEFT JOIN account_streaks s ON s.account_id=a.id
          WHERE a.id=${actor.accountId}::uuid`;
        const row = rows[0];
        if (!row) return json({ error: "account_not_found" }, 404);
        return json({
          id: row.id, telegram_id: row.telegram_id, first_name: row.first_name,
          last_name: row.last_name, username: row.username, photo_url: row.photo_url, gold: row.gold,
          streak: {
            currentStreak: Number(row.current_streak || 0),
            bestStreak: Number(row.best_streak || 0),
            totalActiveDays: Number(row.total_active_days || 0),
            lastClaimDate: row.last_claim_date || null,
            rewards: row.streak_rewards || []
          }
        });
      }

      if (request.method === "GET" && url.pathname === "/api/v2/game/snapshot") {
        const joined = await sql`SELECT * FROM join_active_season(${actor.accountId}::uuid,${world})`;
        const joinedRow = joined[0];
        const membershipId = String(joinedRow?.membership_id || "");
        if (!membershipId) return json({ error: "active_membership_required" }, 409);
        const membership = { membershipId, gold: Number(joinedRow?.gold_balance ?? 0), seasonId: String(joinedRow?.season_id || "") };
        await sql`SELECT * FROM settle_member_resources(${membership.membershipId}::uuid)`;
        await sql`SELECT settle_due_field_camp_returns(100)`;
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
        const keepLevel = Number(buildingRows.find(row => row.building_code === "keep")?.level || 1);
        await sql`SELECT grant_seasonal_commander_tokens(${membership.membershipId}::uuid,${keepLevel})`;
        const troopRows = await sql`SELECT troop_code,quantity,wounded FROM seasonal_troops WHERE membership_id=${membership.membershipId}::uuid ORDER BY troop_code`;
        const troops = asObject(troopRows.map(row => ({ code: String(row.troop_code), quantity: Math.max(0,Number(row.quantity)-Number(row.wounded)) })));
        const wounded = asObject(troopRows.map(row => ({ code: String(row.troop_code), quantity: Number(row.wounded) })));
        const powerRows = await sql`SELECT COALESCE(sum((st.quantity-st.wounded)*tc.attack),0) AS power
          FROM seasonal_troops st JOIN troop_catalog tc ON tc.code=st.troop_code
          WHERE st.membership_id=${membership.membershipId}::uuid`;
        const queueRows = await sql`SELECT queue_type,payload,
          extract(epoch from starts_at)*1000 AS starts_at_ms,
          extract(epoch from completes_at)*1000 AS completes_at_ms
          FROM seasonal_queues WHERE membership_id=${membership.membershipId}::uuid AND status='running' ORDER BY completes_at`;
        const training: Record<string, Array<Record<string, unknown>>> = { "bar-1": [], "bar-2": [], "bar-3": [] };
        const healing: Array<Record<string, unknown>> = [];
        const upgrades: Array<Record<string, unknown>> = [];
        for (const queue of queueRows) {
          const payload = isRecord(queue.payload) ? queue.payload : {};
          const startedAt = new Date(Number(queue.starts_at_ms)).toISOString();
          const finishAt = new Date(Number(queue.completes_at_ms)).toISOString();
          const total = Math.max(1, Math.ceil((Number(queue.completes_at_ms)-Number(queue.starts_at_ms))/1000));
          if (queue.queue_type === "training") {
            const code = String(payload.barracksCode || "barracks_1");
            const slot = /^barracks_([123])$/.exec(code)?.[1] || "1";
            training[`bar-${slot}`]!.push({
              tid: String(payload.troopCode || ""), count: Number(payload.quantity || 0), startedAt, finishAt, total
            });
          }
          if (queue.queue_type === "healing") healing.push({
            tid: String(payload.troopCode || ""), count: Number(payload.quantity || 0), startedAt, finishAt, total
          });
          if (queue.queue_type === "building") {
            const code = String(payload.buildingCode || "");
            const slot = /^barracks_([123])$/.exec(code)?.[1];
            upgrades.push({
              id: slot ? `bar-${slot}` : code + "-1", type: slot ? "barracks" : code,
              level: Number(payload.targetLevel || 0), startedAt, finishAt, total
            });
          }
        }
        await sql`INSERT INTO seasonal_energy(membership_id,energy,energy_day)
          VALUES(${membership.membershipId}::uuid,100,current_date)
          ON CONFLICT(membership_id) DO UPDATE SET
            energy=CASE WHEN seasonal_energy.energy_day<current_date THEN 100 ELSE seasonal_energy.energy END,
            energy_day=current_date,updated_at=now()`;
        const energyRows = await sql`SELECT energy,energy_day FROM seasonal_energy
          WHERE membership_id=${membership.membershipId}::uuid LIMIT 1`;
        const scoutRows = await sql`SELECT DISTINCT ON(target_key) target_key,intel
          FROM scout_reports WHERE attacker_membership_id=${membership.membershipId}::uuid
            AND success=true AND expires_at>now() ORDER BY target_key,created_at DESC`;
        const intel = Object.fromEntries(scoutRows.map(row => [String(row.target_key),row.intel]));
        const savedStateRows = await sql`SELECT data,state_version FROM seasonal_player_state
          WHERE membership_id=${membership.membershipId}::uuid LIMIT 1`;
        const savedState = isRecord(savedStateRows[0]?.data) ? savedStateRows[0].data : {};
        const progressRows = await sql`SELECT get_seasonal_progress(${membership.membershipId}::uuid) AS stats,
          get_seasonal_achievement_tiers(${membership.membershipId}::uuid) AS achievement_tiers`;
        const authoritativeStats = isRecord(progressRows[0]?.stats) ? progressRows[0].stats : {};
        const authoritativeAchievementTiers = isRecord(progressRows[0]?.achievement_tiers) ? progressRows[0].achievement_tiers : {};
        const questRows = await sql`SELECT get_seasonal_quests(${membership.membershipId}::uuid) AS quests`;
        const authoritativeQuests = isRecord(questRows[0]?.quests) ? questRows[0].quests : { ach: authoritativeAchievementTiers };
        const profileRows = await sql`SELECT avatar_id,castle_skin_id,profile_frame_id,
          commander_tokens,commander_emblems,commander_granted
          FROM seasonal_profiles WHERE membership_id=${membership.membershipId}::uuid LIMIT 1`;
        const permanentCastleRows = await sql`SELECT reward_code FROM account_streak_rewards
          WHERE account_id=${actor.accountId}::uuid AND reward_code LIKE 'castle-%'`;
        const permanentCastleSkins = permanentCastleRows.map(row => String(row.reward_code));
        const commanderRows = await sql`SELECT commander_code,level,is_unlocked,is_active
          FROM seasonal_commanders WHERE membership_id=${membership.membershipId}::uuid ORDER BY commander_code`;
        const cmd = {
          tokens: Number(profileRows[0]?.commander_tokens || 0),
          emblems: Number(profileRows[0]?.commander_emblems || 0),
          granted: Array.isArray(profileRows[0]?.commander_granted) ? profileRows[0].commander_granted : [],
          unlocked: commanderRows.filter(row => row.is_unlocked).map(row => String(row.commander_code)),
          levels: Object.fromEntries(commanderRows.filter(row => row.is_unlocked).map(row => [String(row.commander_code),Number(row.level)]))
        };
        const profile = isRecord(savedState.profile) ? savedState.profile : {};
        const cosmetics = profileRows[0] || {};
        await sql`SELECT ensure_seasonal_map_sites(${membership.seasonId}::uuid)`;
        const campRows = await sql`SELECT id::text,x,y,camp_kind,troop_manifest,commander_code,returning_at,status,arrives_at
          FROM seasonal_field_camps WHERE membership_id=${membership.membershipId}::uuid ORDER BY created_at`;
        const siteRows = await sql`SELECT id::text,kind,name,x,y,level,garrison,loot,cooldown_until,loots,spies,
          COALESCE((SELECT sum(e.value::bigint*tc.defense) FROM jsonb_each_text(seasonal_map_sites.garrison) e JOIN troop_catalog tc ON tc.code=e.key),0) AS power
          FROM seasonal_map_sites WHERE season_id=${membership.seasonId}::uuid ORDER BY site_no`;
        const state = {
          ...savedState,
          stateVersion: Number(savedStateRows[0]?.state_version || 0),
          version: 1,
          resources: { food: Number(resources.food), wood: Number(resources.wood), stone: Number(resources.stone), iron: Number(resources.iron) },
          buildings: buildingRows.filter(row => Number(row.level) > 0 && row.building_code !== "barracks").map(row => {
            const code = String(row.building_code);
            const slot = /^barracks_([123])$/.exec(code)?.[1];
            return { id: slot ? `bar-${slot}` : code + "-1", type: slot ? "barracks" : code, level: Number(row.level) };
          }),
          troops,
          leaderboard: { troops, power: Number(powerRows[0]?.power || 0), kills: Math.max(0,Number(authoritativeStats.kills)||0) },
          cmd,
          energy: { v: Number(energyRows[0]?.energy ?? 100), day: String(energyRows[0]?.energy_day || ""), max: 100 },
          intel,
          profile: {
            name: String(profile.name || member.display_name),
            avatarId: String(profile.avatarId || cosmetics.avatar_id || "base-warrior-f"),
            castleSkinId: String(profile.castleSkinId || cosmetics.castle_skin_id || "castle-royal"),
            frameId: String(profile.frameId || cosmetics.profile_frame_id || "frame-default"),
            flag: String(profile.flag || "🏰"), title: String(profile.title || "فرمانروا"),
            bio: String(profile.bio || ""), unlockedHeroSkins: Array.isArray(profile.unlockedHeroSkins) ? profile.unlockedHeroSkins : [],
            unlockedCastleSkins: [...new Set([
              ...(Array.isArray(profile.unlockedCastleSkins) ? profile.unlockedCastleSkins : []),
              ...permanentCastleSkins
            ])],
            unlockedFrames: Array.isArray(profile.unlockedFrames) ? profile.unlockedFrames : []
          },
          training,
          upgrades,
          wounded,
          healing,
          camps: campRows.map(row => ({ id: String(row.id), x: Number(row.x), y: Number(row.y), field: row.camp_kind === 'field', army: row.troop_manifest || {}, cmd: row.commander_code || null, status: String(row.status || 'active'), arrivesAt: row.arrives_at || null, returningAt: row.returning_at || null })),
          sites: siteRows.map(row => ({ id: String(row.id), kind: String(row.kind), name: String(row.name), x: Number(row.x), y: Number(row.y), level: Number(row.level), power: Number(row.power || 0), wall: 0, garrison: row.garrison || {}, loot: row.loot || {}, cd: row.cooldown_until ? new Date(row.cooldown_until).getTime() : 0, loots: Number(row.loots || 0), spies: Number(row.spies || 0), serverManaged: true })),
          stats: authoritativeStats,
          quests: authoritativeQuests,
          kills: Math.max(0,Number(authoritativeStats.kills)||0),
          conquered: Math.max(0,Number(authoritativeStats.conquered)||0),
          factionKills: {},
          homePos: { x: Number(member.x), y: Number(member.y) },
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
          const barracksCode = typeof body.barracksCode === "string" ? body.barracksCode : "barracks_1";
          const quantity = Number(body.quantity);
          if (!/^[a-z0-9_-]{2,40}$/.test(troopCode) || !/^barracks_[123]$/.test(barracksCode) || !Number.isSafeInteger(quantity) || quantity<1 || quantity>100000) {
            return json({ error: "invalid_training_request" }, 400);
          }
          const rows = body.instant === true
            ? await sql`SELECT instant_train_troops(${membershipId}::uuid,${troopCode},${quantity},${barracksCode},${requestId}) AS result`
            : await sql`SELECT queue_troop_training(${membershipId}::uuid,${troopCode},${quantity},${barracksCode},${requestId}) AS result`;
          return json(rows[0]?.result ?? null, 201);
        } catch (error) {
          const message = error instanceof Error ? error.message : "game_command_failed";
          const conflictErrors = new Set([
            "insufficient_resources","building_max_level","building_upgrade_already_running",
            "building_not_available","barracks_required","training_queue_full","idempotency_key_reused",
            "invalid_training_quantity","troop_not_available","troop_locked"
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
        const [players, , fieldCamps, , npcs] = await Promise.all([
          sql`SELECT sm.id::text AS player_id,sm.display_name,sm.x,sm.y,
            row_number() OVER (ORDER BY sm.joined_at,sm.id) AS map_slot,
            c.id::text AS clan_id,c.name AS clan_name,c.emblem AS clan_emblem,c.color AS clan_color,
            sp.castle_skin_id,
            COALESCE((SELECT jsonb_object_agg(st.troop_code,st.quantity-st.wounded) FROM seasonal_troops st
              WHERE st.membership_id=sm.id AND st.quantity>st.wounded),'{}'::jsonb) AS troops,
            COALESCE((SELECT sum((st.quantity-st.wounded)*tc.attack) FROM seasonal_troops st JOIN troop_catalog tc ON tc.code=st.troop_code
              WHERE st.membership_id=sm.id),0) AS power,
            COALESCE((SELECT sum(e.value::bigint)
              FROM battle_reports br
              CROSS JOIN LATERAL jsonb_each_text(
                CASE
                  WHEN br.attacker_membership_id=sm.id AND br.outcome='attacker_win'
                    THEN COALESCE(br.report->'defenderDead','{}'::jsonb)
                  WHEN br.defender_membership_id=sm.id AND br.outcome='defender_win'
                    THEN COALESCE(br.report->'attackerDead','{}'::jsonb)
                  ELSE '{}'::jsonb
                END
              ) e
              WHERE br.attacker_membership_id=sm.id OR br.defender_membership_id=sm.id),0) AS kills,
            COALESCE((SELECT jsonb_agg(jsonb_build_object(
              'id',CASE sb.building_code WHEN 'barracks_1' THEN 'bar-1' WHEN 'barracks_2' THEN 'bar-2' WHEN 'barracks_3' THEN 'bar-3' ELSE sb.building_code||'-1' END,
              'type',CASE WHEN sb.building_code IN ('barracks_1','barracks_2','barracks_3') THEN 'barracks' ELSE sb.building_code END,
              'level',sb.level))
              FROM seasonal_buildings sb WHERE sb.membership_id=sm.id AND sb.level>0 AND sb.building_code<>'barracks'),'[]'::jsonb) AS buildings,
            COALESCE((SELECT data->'profile' FROM seasonal_player_state ps WHERE ps.membership_id=sm.id),'{}'::jsonb) AS profile
            FROM season_memberships sm
            LEFT JOIN clan_members cm ON cm.membership_id=sm.id
            LEFT JOIN clans c ON c.id=cm.clan_id
            LEFT JOIN seasonal_profiles sp ON sp.membership_id=sm.id
            WHERE sm.season_id=${membership.seasonId}::uuid AND sm.is_npc=false
            ORDER BY sm.joined_at,sm.id LIMIT 500`,
          sql`SELECT ensure_seasonal_map_sites(${membership.seasonId}::uuid)`,
          sql`SELECT id::text,x,y,camp_kind,troop_manifest,commander_code,returning_at,status,arrives_at
            FROM seasonal_field_camps WHERE membership_id=${membership.membershipId}::uuid ORDER BY created_at`,
          sql`SELECT ensure_pirate_invasion(${membership.seasonId}::uuid)`,
          sql`SELECT n.id::text,n.faction_code,n.name,n.x,n.y,n.level,n.garrison,n.loot,
            n.captured_by::text AS owner_player_id,sm.display_name AS owner_display_name
            FROM npc_settlements n LEFT JOIN season_memberships sm ON sm.id=n.captured_by
            WHERE n.season_id=${membership.seasonId}::uuid ORDER BY n.id`
        ]);
        const [mapSites, pirateRows] = await Promise.all([
          sql`SELECT id::text,kind,name,x,y,level,garrison,loot,cooldown_until,loots,spies,
            COALESCE((SELECT sum(e.value::bigint*tc.defense) FROM jsonb_each_text(seasonal_map_sites.garrison) e JOIN troop_catalog tc ON tc.code=e.key),0) AS power
            FROM seasonal_map_sites WHERE season_id=${membership.seasonId}::uuid ORDER BY site_no`,
          sql`SELECT id::text,status,landing_x,landing_y,arrives_at,retreats_at
            FROM pirate_invasions WHERE season_id=${membership.seasonId}::uuid LIMIT 1`
        ]);
        const pirateInvasion = pirateRows[0] ? {
          id: String(pirateRows[0].id), status: String(pirateRows[0].status),
          x: Number(pirateRows[0].landing_x), y: Number(pirateRows[0].landing_y),
          arrivesAt: pirateRows[0].arrives_at, retreatsAt: pirateRows[0].retreats_at,
          inexhaustible: true
        } : null;
        return json({
          players: players.map(row => ({
            player_id: String(row.player_id), display_name: String(row.display_name),
            x: Number(row.x), y: Number(row.y), map_slot: Number(row.map_slot),
            clan_id: row.clan_id, clan_name: row.clan_name, clan_emblem: row.clan_emblem,
            clan_color: row.clan_color, castle_skin_id: row.castle_skin_id, online: false,
            state: {
              homePos: { x: Number(row.x), y: Number(row.y) },
              troops: row.troops || {}, buildings: row.buildings || [], profile: row.profile || {},
              leaderboard: { troops: row.troops || {}, power: Number(row.power || 0), kills: Number(row.kills || 0) }
            }
          })),
          npcSettlements: npcs.map(row => ({
            id: String(row.id), faction: String(row.faction_code), name: String(row.name),
            x: Number(row.x), y: Number(row.y), level: Number(row.level), garrison: row.garrison
          })),
          pirateInvasion,
          camps: fieldCamps.map(row => ({ id: String(row.id), x: Number(row.x), y: Number(row.y), field: row.camp_kind === 'field', army: row.troop_manifest || {}, cmd: row.commander_code || null, status: String(row.status || 'active'), arrivesAt: row.arrives_at || null, returningAt: row.returning_at || null })),
          sites: mapSites.map(row => ({ id: String(row.id), kind: String(row.kind), name: String(row.name), x: Number(row.x), y: Number(row.y), level: Number(row.level), power: Number(row.power || 0), garrison: row.garrison || {}, loot: row.loot || {}, cd: row.cooldown_until ? new Date(row.cooldown_until).getTime() : 0, loots: Number(row.loots || 0), spies: Number(row.spies || 0), serverManaged: true }))
        });
      }

      if (request.method === "GET" && url.pathname === "/api/v2/npc/settlements") {
        const joined = await sql`SELECT * FROM join_active_season(${actor.accountId}::uuid,${world})`;
        const joinedRow = joined[0];
        const membershipId = String(joinedRow?.membership_id || "");
        if (!membershipId) return json({ error: "active_membership_required" }, 409);
        const membership = { membershipId, gold: Number(joinedRow?.gold_balance ?? 0), seasonId: String(joinedRow?.season_id || "") };
        const npcs = await sql`SELECT n.id::text,n.faction_code AS faction,n.name,n.x,n.y,n.level,n.garrison,n.loot,
          n.captured_by::text AS owner_player_id,sm.display_name AS owner_display_name
          FROM npc_settlements n LEFT JOIN season_memberships sm ON sm.id=n.captured_by
          WHERE n.season_id=${membership.seasonId}::uuid ORDER BY n.id`;
        return json({ settlements: npcs, territories: [] });
      }

      return json({ error: "route_not_implemented", path: url.pathname }, 404);
    }

    if (request.method === "GET" && env.ASSETS) return env.ASSETS.fetch(request);
    return json({ error: "not_found" }, 404);
    } catch (error) {
      const traceId = crypto.randomUUID();
      console.error("RISE V2 request failed", { traceId, path: new URL(request.url).pathname, error });
      const debugDetail = env.APP_ENV === "preview"
        ? String(error instanceof Error ? (error.name + ": " + error.message) : error).slice(0, 400)
        : undefined;
      return json({ error: "server_internal_error", traceId, ...(debugDetail ? { debugDetail } : {}) }, 500);
    }
  }
};
