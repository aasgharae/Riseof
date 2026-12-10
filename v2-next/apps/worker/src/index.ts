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
        // Independent map reads and idempotent ensure operations run concurrently.
        // Marches and field-camp returns are settled by the once-per-minute Worker cron,
        // not on every player's map request.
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
