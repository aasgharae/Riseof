import { neon } from "@neondatabase/serverless";
import { validateTelegramInitData } from "./lib/telegram-auth.js";
import { createSession, verifySession } from "./lib/session.js";

const JSON_HEADERS = { "content-type": "application/json; charset=utf-8", "cache-control": "no-store" };
const START_STATE = {
  version: 1,
  resources: { food: 100000, wood: 100000, stone: 100000, iron: 100000 },
  buildings: [
    { id: "keep-1", type: "keep", level: 1 },
    { id: "farm-1", type: "farm", level: 1 },
    { id: "lumber-1", type: "lumber", level: 1 },
    { id: "quarry-1", type: "quarry", level: 1 },
    { id: "iron-1", type: "ironmine", level: 1 },
    { id: "bar-1", type: "barracks", level: 1 },
    { id: "hideout-1", type: "hideout", level: 1 }
  ],
  troops: {},
  createdAt: null,
  lastTickAt: null
};

function json(data, status = 200, headers = {}) {
  return new Response(JSON.stringify(data), { status, headers: { ...JSON_HEADERS, ...headers } });
}
function corsHeaders(request, env) {
  const origin = request.headers.get("Origin");
  const allowed = (env.APP_ORIGIN || "").replace(/\/$/, "");
  if (!origin || !allowed || origin.replace(/\/$/, "") !== allowed) return {};
  return {
    "access-control-allow-origin": origin,
    "access-control-allow-methods": "GET,POST,OPTIONS",
    "access-control-allow-headers": "content-type,authorization",
    "access-control-max-age": "86400",
    "vary": "Origin"
  };
}
function bearer(request) {
  const value = request.headers.get("Authorization") || "";
  return value.startsWith("Bearer ") ? value.slice(7) : "";
}
async function requireUser(request, env) {
  const claims = await verifySession(bearer(request), env.SESSION_SECRET);
  if (!claims) return null;
  const sql = neon(env.DATABASE_URL);
  const rows = await sql.query(
    "SELECT id::text, telegram_id::text, username, first_name, is_banned FROM users WHERE id = $1::uuid AND telegram_id = $2::bigint LIMIT 1",
    [claims.sub, claims.tg]
  );
  if (!rows.length || rows[0].is_banned) return null;
  return rows[0];
}
const GAME_CHANNEL = "@rise_of_clans";
const OWNER_TELEGRAM_ID = "237446410";

async function telegramApi(method, env, payload) {
  const response = await fetch("https://api.telegram.org/bot" + env.BOT_TOKEN + "/" + method, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(payload)
  });
  const result = await response.json();
  if (!response.ok || !result.ok) throw new Error(result.description || "telegram_api_failed");
  return result.result;
}

async function isChannelMember(userId, env) {
  const member = await telegramApi("getChatMember", env, { chat_id: GAME_CHANNEL, user_id: userId });
  return ["creator", "administrator", "member"].includes(member.status) ||
    (member.status === "restricted" && member.is_member === true);
}

async function sendOwnerNewMemberNotice(user, env) {
  try {
    const name = [user.first_name, user.last_name].filter(Boolean).join(" ") || "بدون نام";
    const username = user.username ? "@" + user.username : "ندارد";
    await telegramApi("sendMessage", env, {
      chat_id: env.OWNER_TELEGRAM_ID || OWNER_TELEGRAM_ID,
      text: "🎉 بازیکن جدید به RISE پیوست!\n\n👤 نام: " + name +
        "\n🔗 نام کاربری: " + username +
        "\n🆔 شناسه تلگرام: " + user.telegram_id
    });
  } catch (error) {
    console.error("new_member_notice_failed", error?.message || error);
  }
}

async function telegramLogin(body, env) {
  const telegramUser = await validateTelegramInitData(body.initData, env.BOT_TOKEN);
  if (!(await isChannelMember(telegramUser.id, env))) throw new Error("channel_membership_required");
  const sql = neon(env.DATABASE_URL);
  const inserted = await sql.query(
    "INSERT INTO users (telegram_id, username, first_name, last_name, photo_url, last_seen_at) VALUES ($1::bigint,$2,$3,$4,$5,now()) " +
    "ON CONFLICT (telegram_id) DO NOTHING " +
    "RETURNING id::text, telegram_id::text, username, first_name, last_name, is_banned",
    [telegramUser.id, telegramUser.username, telegramUser.first_name, telegramUser.last_name, telegramUser.photo_url]
  );
  const isNewUser = inserted.length > 0;
  const users = isNewUser ? inserted : await sql.query(
    "UPDATE users SET username=$2, first_name=$3, last_name=$4, photo_url=$5, last_seen_at=now() " +
    "WHERE telegram_id=$1::bigint RETURNING id::text, telegram_id::text, username, first_name, last_name, is_banned",
    [telegramUser.id, telegramUser.username, telegramUser.first_name, telegramUser.last_name, telegramUser.photo_url]
  );
  const user = users[0];
  if (!user || user.is_banned) throw new Error("account_unavailable");

  const createdAt = new Date().toISOString();
  const state = JSON.stringify({ ...START_STATE, createdAt, lastTickAt: createdAt });
  await sql.query(
    "INSERT INTO players (user_id,world_id,display_name,state) " +
    "SELECT $1::uuid,w.id,$2,$3::jsonb FROM worlds w WHERE w.slug='main' AND w.status='active' " +
    "ON CONFLICT (user_id,world_id) DO NOTHING",
    [user.id, user.first_name || "فرمانروا", state]
  );
  const players = await sql.query(
    "SELECT p.id::text,p.world_id::text,p.display_name,p.state,w.slug AS world_slug,w.name AS world_name,w.season_number,w.season_ends_at " +
    "FROM players p JOIN worlds w ON w.id=p.world_id WHERE p.user_id=$1::uuid AND w.slug='main' LIMIT 1",
    [user.id]
  );
  if (!players.length) throw new Error("world_not_available");
  await sql.query(
    "INSERT INTO wallets (player_id,gold) VALUES ($1::uuid,3000) ON CONFLICT (player_id) DO NOTHING",
    [players[0].id]
  );
  if (isNewUser) await sendOwnerNewMemberNotice({
    telegram_id: user.telegram_id,
    first_name: telegramUser.first_name,
    last_name: telegramUser.last_name,
    username: telegramUser.username
  }, env);
  const token = await createSession({ sub: user.id, tg: user.telegram_id }, env.SESSION_SECRET);
  return {
    token,
    user: { id: user.id, telegramId: user.telegram_id, username: user.username, name: user.first_name },
    player: players[0]
  };
}
async function telegramWebhook(request, env) {
  if (!env.TELEGRAM_WEBHOOK_SECRET ||
      request.headers.get("X-Telegram-Bot-Api-Secret-Token") !== env.TELEGRAM_WEBHOOK_SECRET) {
    return json({ error: "unauthorized" }, 401);
  }
  if (!env.BOT_TOKEN) return json({ error: "bot_not_configured" }, 503);
  const update = await request.json();
  const message = update.message || update.edited_message;
  if (!message?.chat?.id || typeof message.text !== "string") return json({ ok: true });
  const text = message.text.trim();
  let reply = "به RISE خوش آمدی. برای شروع، بازی را از دکمه زیر باز کن.";
  if (text === "/help") reply = "برای ورود به بازی باید عضو کانال رسمی RISE باشی: " + "https://t.me/rise_of_clans";
  const payload = { chat_id: message.chat.id, text: reply };
  if (text.startsWith("/start")) {
    let joined = false;
    try { joined = await isChannelMember(message.from.id, env); } catch (error) {
      console.error("channel_check_failed", error?.message || error);
    }
    if (!joined) {
      payload.text = "برای ورود به RISE ابتدا عضو کانال رسمی بازی شو و بعد دوباره /start را بزن.";
      payload.reply_markup = {
        inline_keyboard: [[{ text: "📢 عضویت در کانال RISE", url: "https://t.me/rise_of_clans" }]]
      };
    } else {
      payload.reply_markup = {
        inline_keyboard: [[{
          text: "⚔️ ورود به RISE",
          web_app: { url: env.TELEGRAM_WEBAPP_URL || env.APP_ORIGIN }
        }]]
      };
    }
  }
  const sent = await fetch("https://api.telegram.org/bot" + env.BOT_TOKEN + "/sendMessage", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(payload)
  });
  if (!sent.ok) return json({ error: "telegram_send_failed" }, 502);
  return json({ ok: true });
}

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    if (url.pathname === "/setup-webhook" && request.method === "GET") {
      const page = `<!doctype html><html lang="fa" dir="rtl"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>راه‌اندازی ربات RISE</title><body style="font-family:sans-serif;max-width:520px;margin:40px auto;padding:20px;line-height:2"><h2>اتصال ربات RISE</h2><p>مقدار Secret با نام TELEGRAM_WEBHOOK_SECRET را از Cloudflare وارد کن. توکن ربات لازم نیست؛ روی سرور می‌ماند.</p><input id="secret" type="password" autocomplete="off" placeholder="TELEGRAM_WEBHOOK_SECRET" style="box-sizing:border-box;width:100%;padding:12px"><button id="go" style="margin-top:12px;padding:12px 20px">ثبت اتصال</button><pre id="out" style="white-space:pre-wrap"></pre><script>document.getElementById('go').onclick=async()=>{const b=document.getElementById('go'),o=document.getElementById('out');b.disabled=true;o.textContent='در حال اتصال...';try{const r=await fetch('/setup-webhook',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({secret:document.getElementById('secret').value})});const j=await r.json();o.textContent=j.ok?'اتصال با موفقیت ثبت شد. حالا در تلگرام /start را برای ربات بفرست.':('خطا: '+(j.error||'نامشخص'));}catch(e){o.textContent='خطا در ارتباط؛ دوباره تلاش کن.';}b.disabled=false;};</script></body></html>`;
      return new Response(page, { headers: { "content-type": "text/html; charset=utf-8", "cache-control": "no-store" } });
    }
    if (url.pathname === "/setup-webhook" && request.method === "POST") {
      try {
        const body = await request.json();
        if (!env.TELEGRAM_WEBHOOK_SECRET || body.secret !== env.TELEGRAM_WEBHOOK_SECRET) return json({ error: "unauthorized" }, 401);
        if (!env.BOT_TOKEN) return json({ error: "bot_not_configured" }, 503);
        const response = await fetch("https://api.telegram.org/bot" + env.BOT_TOKEN + "/setWebhook", {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({
            url: new URL("/telegram/webhook", request.url).toString(),
            secret_token: env.TELEGRAM_WEBHOOK_SECRET,
            allowed_updates: ["message"]
          })
        });
        const result = await response.json();
        if (!response.ok || !result.ok) return json({ error: "telegram_setup_failed", description: result.description || "Telegram rejected the request" }, 502);
        return json({ ok: true, description: result.description || "Webhook was set" });
      } catch {
        return json({ error: "setup_failed" }, 500);
      }
    }
    if (url.pathname === "/telegram/webhook" && request.method === "POST") {
      try { return await telegramWebhook(request, env); }
      catch { return json({ error: "webhook_failed" }, 500); }
    }
    const cors = corsHeaders(request, env);
    if (request.method === "OPTIONS") return new Response(null, { status: 204, headers: cors });
    try {
      if (url.pathname === "/api/health" && request.method === "GET") {
        if (!env.DATABASE_URL) return json({ ok: true, database: "not_configured" }, 200, cors);
        const sql = neon(env.DATABASE_URL);
        await sql.query("SELECT 1");
        return json({ ok: true, database: "connected", service: "rise-online-api" }, 200, cors);
      }
      if (url.pathname === "/api/auth/telegram" && request.method === "POST") {
        if (!env.DATABASE_URL || !env.BOT_TOKEN || !env.SESSION_SECRET) return json({ error: "server_not_configured" }, 503, cors);
        const body = await request.json();
        const result = await telegramLogin(body, env);
        return json(result, 200, cors);
      }
      if (url.pathname === "/api/worlds" && request.method === "GET") {
        if (!env.DATABASE_URL) return json({ error: "database_not_configured" }, 503, cors);
        const sql = neon(env.DATABASE_URL);
        const worlds = await sql.query("SELECT slug,name,status,season_number,season_ends_at FROM worlds WHERE status='active' ORDER BY created_at");
        return json({ worlds }, 200, cors);
      }
      if (url.pathname === "/api/me" && request.method === "GET") {
        const user = await requireUser(request, env);
        if (!user) return json({ error: "unauthorized" }, 401, cors);
        const sql = neon(env.DATABASE_URL);
        const players = await sql.query(
          "SELECT p.id::text,p.display_name,p.world_id::text,w.slug AS world_slug,w.name AS world_name,w.season_number,w.season_ends_at,wa.gold " +
          "FROM players p JOIN worlds w ON w.id=p.world_id LEFT JOIN wallets wa ON wa.player_id=p.id WHERE p.user_id=$1::uuid ORDER BY w.created_at",
          [user.id]
        );
        return json({ user, players }, 200, cors);
      }
      if (url.pathname === "/api/game/snapshot" && request.method === "GET") {
        const user = await requireUser(request, env);
        if (!user) return json({ error: "unauthorized" }, 401, cors);
        const world = url.searchParams.get("world") || "main";
        const sql = neon(env.DATABASE_URL);
        const rows = await sql.query(
          "SELECT p.id::text AS player_id,p.display_name,p.state,wa.gold,w.slug AS world,w.season_number,w.season_started_at,w.season_ends_at " +
          "FROM players p JOIN worlds w ON w.id=p.world_id LEFT JOIN wallets wa ON wa.player_id=p.id " +
          "WHERE p.user_id=$1::uuid AND w.slug=$2 AND w.status='active' LIMIT 1",
          [user.id, world]
        );
        if (!rows.length) return json({ error: "player_not_found_in_world" }, 404, cors);
        return json({ snapshot: rows[0], serverTime: new Date().toISOString() }, 200, cors);
      }
      if (url.pathname === "/api/game/command" && request.method === "POST") {
        const user = await requireUser(request, env);
        if (!user) return json({ error: "unauthorized" }, 401, cors);
        const body = await request.json();
        if (body?.action !== "collect") {
          return json({ error: "unsupported_command", supported: ["collect"] }, 400, cors);
        }
        const world = typeof body.world === "string" && /^[a-z0-9-]{1,32}$/.test(body.world) ? body.world : "main";
        const sql = neon(env.DATABASE_URL);
        // Atomic server-side production: client cannot submit resources, elapsed time, or building levels.
        // Rates mirror app.js: food 10, wood 8, stone 6, iron 4 per building level per second.
        const rows = await sql.query(
          `UPDATE players p
           SET state = jsonb_set(
             jsonb_set(
               COALESCE(p.state, '{}'::jsonb),
               '{resources}',
               jsonb_build_object(
                 'food', floor(COALESCE((p.state#>>'{resources,food}')::numeric,0) + GREATEST(0, LEAST(2592000, extract(epoch from (now() - COALESCE(NULLIF(p.state->>'lastTickAt','')::timestamptz, NULLIF(p.state->>'createdAt','')::timestamptz, now()))))) * COALESCE((SELECT SUM(GREATEST(0,(b->>'level')::int) * 10) FROM jsonb_array_elements(COALESCE(p.state->'buildings','[]'::jsonb)) b WHERE b->>'type'='farm'),0))::bigint,
                 'wood', floor(COALESCE((p.state#>>'{resources,wood}')::numeric,0) + GREATEST(0, LEAST(2592000, extract(epoch from (now() - COALESCE(NULLIF(p.state->>'lastTickAt','')::timestamptz, NULLIF(p.state->>'createdAt','')::timestamptz, now()))))) * COALESCE((SELECT SUM(GREATEST(0,(b->>'level')::int) * 8) FROM jsonb_array_elements(COALESCE(p.state->'buildings','[]'::jsonb)) b WHERE b->>'type'='lumber'),0))::bigint,
                 'stone', floor(COALESCE((p.state#>>'{resources,stone}')::numeric,0) + GREATEST(0, LEAST(2592000, extract(epoch from (now() - COALESCE(NULLIF(p.state->>'lastTickAt','')::timestamptz, NULLIF(p.state->>'createdAt','')::timestamptz, now()))))) * COALESCE((SELECT SUM(GREATEST(0,(b->>'level')::int) * 6) FROM jsonb_array_elements(COALESCE(p.state->'buildings','[]'::jsonb)) b WHERE b->>'type'='quarry'),0))::bigint,
                 'iron', floor(COALESCE((p.state#>>'{resources,iron}')::numeric,0) + GREATEST(0, LEAST(2592000, extract(epoch from (now() - COALESCE(NULLIF(p.state->>'lastTickAt','')::timestamptz, NULLIF(p.state->>'createdAt','')::timestamptz, now()))))) * COALESCE((SELECT SUM(GREATEST(0,(b->>'level')::int) * 4) FROM jsonb_array_elements(COALESCE(p.state->'buildings','[]'::jsonb)) b WHERE b->>'type'='ironmine'),0))::bigint
               )
             ),
             '{lastTickAt}', to_jsonb(now()::text)
           ),
           last_active_at=now()
           FROM worlds w
           WHERE p.user_id=$1::uuid AND p.world_id=w.id AND w.slug=$2 AND w.status='active'
           RETURNING p.id::text AS player_id,p.display_name,p.state,w.slug AS world,now() AS server_time`,
          [user.id, world]
        );
        if (!rows.length) return json({ error: "player_not_found_in_world" }, 404, cors);
        const wallets = await sql.query("SELECT gold FROM wallets WHERE player_id=$1::uuid", [rows[0].player_id]);
        return json({ snapshot: { ...rows[0], gold: wallets[0]?.gold ?? 0 }, action: "collect" }, 200, cors);
      }
      return json({ error: "not_found" }, 404, cors);
    } catch (error) {
      const known = new Set([
        "invalid_init_data","invalid_hash","hash_mismatch","init_data_expired","invalid_user",
        "account_unavailable","world_not_available","bot_token_not_configured","session_secret_too_short","channel_membership_required"
      ]);
      const code = known.has(error?.message) ? error.message : "internal_error";
      const status = code === "internal_error" ? 500 : (code === "channel_membership_required" ? 403 : 400);
      return json({ error: code }, status, cors);
    }
  }
};
