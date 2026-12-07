import {neon} from "@neondatabase/serverless";
import {clampPageSize} from "../../../packages/domain/src/chat.js";
import {isRecord,isNonEmptyString} from "@rise/shared/contracts";
import type {Env} from "./env.js";
import {verifyTelegramInitData} from "./telegram-auth.js";
type Actor={accountId:string;telegramId:string;isOwner:boolean};
const json=(body:unknown,status=200)=>new Response(JSON.stringify(body),{status,headers:{"content-type":"application/json; charset=utf-8","cache-control":"no-store, no-cache, must-revalidate, private","pragma":"no-cache","expires":"0","x-content-type-options":"nosniff","access-control-allow-origin":"*","access-control-allow-methods":"GET, POST, OPTIONS","access-control-allow-headers":"content-type, x-telegram-init-data","access-control-max-age":"600","vary":"Origin"}});
async function actorFor(request:Request,env:Env):Promise<Actor>{
 const user=await verifyTelegramInitData(request.headers.get("x-telegram-init-data")??"",env);
 const sql=neon(env.DATABASE_URL);
 const rows=await sql`INSERT INTO accounts(telegram_id,first_name,last_name,username,photo_url)
 VALUES(${String(user.id)},${user.first_name},${user.last_name??null},${user.username??null},${user.photo_url??null})
 ON CONFLICT(telegram_id) DO UPDATE SET first_name=EXCLUDED.first_name,last_name=EXCLUDED.last_name,
 username=EXCLUDED.username,photo_url=EXCLUDED.photo_url,updated_at=now() RETURNING id,telegram_id,is_banned` as Array<{id:string;telegram_id:string;is_banned:boolean}>;
 const row=rows[0];if(!row?.id)throw new Error("account_upsert_failed");if(row.is_banned)throw new Error("account_banned");
 await sql`INSERT INTO account_wallets(account_id,balance) VALUES(${row.id}::uuid,0) ON CONFLICT(account_id) DO NOTHING`;
 // The season membership name is a snapshot created at season join.
 // Refresh it on every authenticated Mini App request so Telegram username
 // changes propagate to map/camp/leaderboard displays. Users without a
 // username safely fall back to their Telegram first_name.
 await sql`UPDATE season_memberships sm SET display_name=COALESCE(NULLIF(a.username,''),NULLIF(a.first_name,''),'بازیکن')
  FROM accounts a WHERE sm.account_id=a.id AND a.id=${row.id}::uuid
   AND sm.display_name IS DISTINCT FROM COALESCE(NULLIF(a.username,''),NULLIF(a.first_name,''),'بازیکن')`;
 return {accountId:row.id,telegramId:row.telegram_id,isOwner:!!env.OWNER_TELEGRAM_ID&&row.telegram_id===env.OWNER_TELEGRAM_ID};
}
export default {async fetch(request:Request,env:Env):Promise<Response>{
 const url=new URL(request.url);
 if(request.method==="OPTIONS")return new Response(null,{status:204,headers:{
  "access-control-allow-origin":"*","access-control-allow-methods":"GET, POST, OPTIONS",
  "access-control-allow-headers":"content-type, x-telegram-init-data, x-telegram-bot-api-secret-token",
  "access-control-max-age":"600","vary":"Origin","cache-control":"no-store"
 }});
 if(request.method==="POST"&&url.pathname==="/telegram/webhook"){
  if(!env.TELEGRAM_WEBHOOK_SECRET||request.headers.get("X-Telegram-Bot-Api-Secret-Token")!==env.TELEGRAM_WEBHOOK_SECRET)return json({error:"unauthorized"},401);
  if(!env.BOT_TOKEN)return json({error:"bot_not_configured"},503);
  let webhookUpdateId:number|null=null;
  try{
   const update:unknown=await request.json();
   if(!isRecord(update))return json({ok:true});
   if(!env.DATABASE_URL)return json({error:"database_not_configured"},503);
   if(typeof update.update_id==="number"&&Number.isSafeInteger(update.update_id)){
    webhookUpdateId=update.update_id;
    const sql=neon(env.DATABASE_URL);
    const claimed=await sql`INSERT INTO telegram_webhook_updates(update_id) VALUES(${webhookUpdateId})
     ON CONFLICT(update_id) DO UPDATE SET received_at=now()
     WHERE telegram_webhook_updates.processed=false
      AND telegram_webhook_updates.received_at<now()-interval '5 minutes'
     RETURNING update_id`;
    if(!claimed.length)return json({ok:true,duplicate:true});
   }
   const candidate=isRecord(update.message)?update.message:isRecord(update.edited_message)?update.edited_message:null;
   if(!candidate||!isRecord(candidate.chat)||typeof candidate.chat.id!=="number"||typeof candidate.text!=="string"){
    if(webhookUpdateId!==null)await neon(env.DATABASE_URL)`UPDATE telegram_webhook_updates SET processed=true,processed_at=now() WHERE update_id=${webhookUpdateId}`;
    return json({ok:true});
   }
   const chatId=candidate.chat.id;
   const command=candidate.text.trim();
   let payload:Record<string,unknown>={chat_id:chatId,text:"به RISE OF CLANS خوش آمدی. برای ورود به بازی از دکمه زیر استفاده کن."};
   if(command.startsWith("/start")){
    if(env.TELEGRAM_WEBAPP_URL)payload.reply_markup={inline_keyboard:[[{text:"⚔️ ورود به RISE",web_app:{url:env.TELEGRAM_WEBAPP_URL}}]]};
    else payload.text="نسخه جدید بازی هنوز به نشانی وب متصل نشده است. به‌زودی در دسترس قرار می‌گیرد.";
   }else if(command==="/help")payload.text="برای ورود به بازی از دکمه «ورود به RISE» استفاده کن. اطلاعات حساب با احراز هویت امن تلگرام بررسی می‌شود.";
   const sent=await fetch("https://api.telegram.org/bot"+env.BOT_TOKEN+"/sendMessage",{method:"POST",headers:{"content-type":"application/json"},body:JSON.stringify(payload)});
   if(!sent.ok){
    if(webhookUpdateId!==null)await neon(env.DATABASE_URL)`DELETE FROM telegram_webhook_updates WHERE update_id=${webhookUpdateId}`;
    return json({error:"telegram_send_failed"},502);
   }
   if(webhookUpdateId!==null)await neon(env.DATABASE_URL)`UPDATE telegram_webhook_updates SET processed=true,processed_at=now() WHERE update_id=${webhookUpdateId}`;
   return json({ok:true});
  }catch{
   if(webhookUpdateId!==null&&env.DATABASE_URL){try{await neon(env.DATABASE_URL)`DELETE FROM telegram_webhook_updates WHERE update_id=${webhookUpdateId}`;}catch{/* Preserve original webhook error. */}}
   return json({error:"webhook_failed"},500)
  }
 }

 if(request.method==="GET"&&url.pathname==="/health"){
  const missing:string[]=[];
  if(!env.DATABASE_URL)missing.push("DATABASE_URL");
  if(!env.BOT_TOKEN)missing.push("BOT_TOKEN");
  if(missing.length)return json({ok:false,service:"rise-online-api-v2",environment:env.APP_ENV,error:"service_not_configured",missing},503);
  try{
   await neon(env.DATABASE_URL)`SELECT 1`;
   return json({ok:true,service:"rise-online-api-v2",environment:env.APP_ENV,database:"connected",telegram:"configured"});
  }catch{return json({ok:false,service:"rise-online-api-v2",environment:env.APP_ENV,error:"dependency_unavailable"},503)}
 }
 if(request.method==="GET"&&env.ASSETS&&!url.pathname.startsWith("/api/"))return env.ASSETS.fetch(request);
 if(!env.DATABASE_URL||!env.BOT_TOKEN)return json({error:"service_not_configured"},503);
 try{const actor=await actorFor(request,env);const sql=neon(env.DATABASE_URL);
  if(request.method==="GET"&&url.pathname==="/api/v2/me"){
   const rows=await sql`SELECT a.id,a.telegram_id,a.first_name,a.last_name,a.username,a.photo_url,a.selected_avatar_code,w.balance AS gold,${actor.isOwner}::boolean AS is_owner
    FROM accounts a JOIN account_wallets w ON w.account_id=a.id WHERE a.id=${actor.accountId}`;
   return json(rows[0]??null);
  }
  if(request.method==="GET"&&url.pathname==="/api/v2/shop/seasonal"){
   const memberships=await sql`SELECT sm.id FROM season_memberships sm JOIN seasons s ON s.id=sm.season_id JOIN worlds w ON w.id=sm.world_id
    WHERE sm.account_id=${actor.accountId}::uuid AND w.slug='main' AND s.status='active' AND s.starts_at<=now() AND s.ends_at>now() LIMIT 1`;
   if(!memberships[0]?.id)return json({error:"active_membership_required"},409);
   const membershipId=memberships[0].id;
   const wallet=await sql`SELECT balance FROM seasonal_shop_wallets WHERE membership_id=${membershipId}::uuid`;
   const items=await sql`SELECT * FROM list_seasonal_shop(${membershipId}::uuid)`;
   return json({tokenBalance:wallet[0]?.balance??0,items});
  }
  if(request.method==="POST"&&url.pathname==="/api/v2/shop/seasonal/purchase"){
   const input:unknown=await request.json();
   if(!isRecord(input)||!isNonEmptyString(input.itemCode,48)||!/^[a-z0-9-]{3,48}$/.test(input.itemCode)
    ||!isNonEmptyString(input.reference,128)||!/^[a-zA-Z0-9:_-]{8,128}$/.test(input.reference))return json({error:"invalid_seasonal_shop_purchase"},400);
   const memberships=await sql`SELECT sm.id FROM season_memberships sm JOIN seasons s ON s.id=sm.season_id JOIN worlds w ON w.id=sm.world_id
    WHERE sm.account_id=${actor.accountId}::uuid AND w.slug='main' AND s.status='active' AND s.starts_at<=now() AND s.ends_at>now() LIMIT 1`;
   if(!memberships[0]?.id)return json({error:"active_membership_required"},409);
   const rows=await sql`SELECT * FROM buy_seasonal_shop_item(${memberships[0].id}::uuid,${input.itemCode},${input.reference})`;
   return json(rows[0]??null,201);
  }
  if(request.method==="GET"&&url.pathname==="/api/v2/cosmetics"){
   const account=await sql`SELECT selected_avatar_code FROM accounts WHERE id=${actor.accountId}::uuid`;
   const avatars=await sql`SELECT code,asset_path,gender FROM base_avatar_catalog WHERE enabled ORDER BY gender,code`;
   const frames=await sql`SELECT d.code,d.name,d.metadata,ai.quantity FROM account_inventory ai JOIN item_definitions d ON d.code=ai.item_code
    WHERE ai.account_id=${actor.accountId}::uuid AND d.category='profile_frame' ORDER BY d.code`;
   const seasonal=await sql`SELECT sm.id,sm.hero_skin_code,c.castle_skin_code FROM season_memberships sm
    JOIN worlds w ON w.id=sm.world_id JOIN seasons s ON s.id=sm.season_id
    LEFT JOIN castles c ON c.membership_id=sm.id WHERE sm.account_id=${actor.accountId}::uuid AND w.slug='main' AND s.status='active' LIMIT 1`;
   const owned=seasonal[0]?.id?await sql`SELECT d.code,d.name,d.category,d.metadata FROM season_inventory si JOIN item_definitions d ON d.code=si.item_code
    WHERE si.membership_id=${seasonal[0].id}::uuid AND d.scope='seasonal' AND d.category IN('hero_skin','castle_skin') ORDER BY d.category,d.code`:[];
   const catalog=await sql`SELECT code,name,category,metadata FROM item_definitions WHERE category IN('hero_skin','castle_skin','profile_frame') ORDER BY category,code`;
   return json({selectedAvatar:account[0]?.selected_avatar_code??null,avatars,frames,season:seasonal[0]??null,ownedSeasonal:owned,catalog});
  }
  if(request.method==="POST"&&url.pathname==="/api/v2/profile/avatar"){
   const body=await request.json() as {code?:string};if(!body.code||!/^[a-z0-9-]{3,48}$/.test(body.code))return json({error:"invalid_avatar"},400);
   const rows=await sql`SELECT equip_base_avatar(${actor.accountId}::uuid,${body.code}) AS avatar_code`;return json(rows[0]??null);
  }
  if(request.method==="POST"&&(url.pathname==="/api/v2/profile/hero-skin"||url.pathname==="/api/v2/profile/castle-skin")){
   const body=await request.json() as {code?:string};if(!body.code||!/^[a-z0-9-]{3,48}$/.test(body.code))return json({error:"invalid_skin"},400);
   const memberships=await sql`SELECT sm.id FROM season_memberships sm JOIN worlds w ON w.id=sm.world_id JOIN seasons s ON s.id=sm.season_id
    WHERE sm.account_id=${actor.accountId}::uuid AND w.slug='main' AND s.status='active' LIMIT 1`;
   if(!memberships[0]?.id)return json({error:"active_membership_required"},409);
   const fn=url.pathname.endsWith("hero-skin")?"equip_seasonal_hero_skin":"equip_seasonal_castle_skin";
   const rows=fn==="equip_seasonal_hero_skin"?await sql`SELECT equip_seasonal_hero_skin(${memberships[0].id}::uuid,${body.code}) AS equipped`:await sql`SELECT equip_seasonal_castle_skin(${memberships[0].id}::uuid,${body.code}) AS equipped`;
   return json(rows[0]??null);
  }
  if(request.method==="POST"&&url.pathname==="/api/v2/shop/profile-frame"){
   const body=await request.json() as {code?:string;reference?:string};
   if(!body.code||!/^[a-z0-9-]{3,48}$/.test(body.code)||!body.reference||!/^[a-zA-Z0-9:_-]{8,128}$/.test(body.reference))return json({error:"invalid_frame_purchase"},400);
   const rows=await sql`SELECT * FROM buy_permanent_profile_frame(${actor.accountId}::uuid,${body.code},${"frame:"+body.reference})`;return json(rows[0]??null,201);
  }
  if(url.pathname.startsWith("/api/v2/admin/")&&!actor.isOwner)return json({error:"admin_required"},403);
  if(request.method==="GET"&&url.pathname==="/api/v2/admin/overview"){
   const rows=await sql`SELECT
    (SELECT count(*) FROM accounts)::bigint AS accounts,
    (SELECT count(*) FROM accounts WHERE created_at>=now()-interval '24 hours')::bigint AS new_accounts_24h,
    (SELECT count(*) FROM season_memberships sm JOIN seasons s ON s.id=sm.season_id WHERE s.status='active')::bigint AS active_memberships,
    (SELECT count(*) FROM seasonal_clans c JOIN seasons s ON s.id=c.season_id WHERE s.status='active')::bigint AS active_clans,
    (SELECT count(*) FROM accounts WHERE is_banned)::bigint AS banned_accounts`;
   return json(rows[0]??{});
  }
  if(request.method==="GET"&&url.pathname==="/api/v2/admin/players"){
   const q=(url.searchParams.get("q")??"").trim().slice(0,80);
   const rows=await sql`SELECT a.id,a.telegram_id,a.first_name,a.last_name,a.username,a.is_banned,w.balance AS gold
    FROM accounts a JOIN account_wallets w ON w.account_id=a.id
    WHERE ${q}='' OR a.telegram_id=${q} OR a.first_name ILIKE ${"%"+q+"%"} OR COALESCE(a.username,'') ILIKE ${"%"+q+"%"}
    ORDER BY a.created_at DESC LIMIT 50`;
   return json({players:rows});
  }
  if(request.method==="POST"&&url.pathname==="/api/v2/admin/gold"){
   const body=await request.json() as {telegramId?:string;delta?:number;reason?:string;referenceKey?:string};
   if(!body.telegramId||!/^[0-9]{5,24}$/.test(body.telegramId)||!Number.isSafeInteger(body.delta)||!body.delta||Math.abs(body.delta!)>10000000||!body.reason?.trim()||body.reason.length>120||!body.referenceKey||!/^[a-zA-Z0-9:_-]{8,128}$/.test(body.referenceKey))return json({error:"invalid_admin_gold_adjustment"},400);
   const target=await sql`SELECT id FROM accounts WHERE telegram_id=${body.telegramId} LIMIT 1`;
   if(!target[0]?.id)return json({error:"player_not_found"},404);
   const result=await sql`SELECT * FROM change_account_gold(${target[0].id}::uuid,${body.delta!},${body.reason.trim()},${"admin:"+body.referenceKey})`;
   await sql`INSERT INTO admin_audit_log(actor_account_id,target_account_id,action,details,idempotency_key)
    VALUES(${actor.accountId}::uuid,${target[0].id}::uuid,'gold_adjustment',jsonb_build_object('delta',${body.delta!},'reason',${body.reason.trim()}),${"admin-gold:"+body.referenceKey})
    ON CONFLICT(idempotency_key) DO NOTHING`;
   return json(result[0]??null);
  }
  if(request.method==="POST"&&url.pathname==="/api/v2/admin/ban"){
   const body=await request.json() as {telegramId?:string;banned?:boolean;referenceKey?:string};
   if(!body.telegramId||!/^[0-9]{5,24}$/.test(body.telegramId)||typeof body.banned!=="boolean"||!body.referenceKey||!/^[a-zA-Z0-9:_-]{8,128}$/.test(body.referenceKey))return json({error:"invalid_admin_ban"},400);
   const target=await sql`SELECT id FROM accounts WHERE telegram_id=${body.telegramId} LIMIT 1`;
   if(!target[0]?.id)return json({error:"player_not_found"},404);
   if(target[0].id===actor.accountId)return json({error:"cannot_ban_self"},409);
   await sql`UPDATE accounts SET is_banned=${body.banned},banned_at=CASE WHEN ${body.banned} THEN now() ELSE NULL END,updated_at=now() WHERE id=${target[0].id}::uuid`;
   await sql`INSERT INTO admin_audit_log(actor_account_id,target_account_id,action,details,idempotency_key)
    VALUES(${actor.accountId}::uuid,${target[0].id}::uuid,'ban_change',jsonb_build_object('banned',${body.banned}),${"admin-ban:"+body.referenceKey})
    ON CONFLICT(idempotency_key) DO NOTHING`;
   return json({ok:true,banned:body.banned});
  }
  if(request.method==="GET"&&url.pathname==="/api/v2/game/state"){
   const rows=await sql`SELECT jsonb_build_object(
    'membershipId',sm.id,'worldSlug',w.slug,'seasonNumber',s.season_number,'seasonEndsAt',s.ends_at,
    'resources',jsonb_build_object('food',r.food,'wood',r.wood,'stone',r.stone,'iron',r.iron),
    'buildings',(SELECT COALESCE(jsonb_agg(jsonb_build_object('id',b.id,'code',b.building_code,'level',b.level,'slot',b.slot_key,'x',b.position_x,'y',b.position_y) ORDER BY b.building_code),'[]'::jsonb) FROM seasonal_buildings b WHERE b.membership_id=sm.id),
    'troops',(SELECT COALESCE(jsonb_object_agg(t.troop_code,t.quantity),'{}'::jsonb) FROM seasonal_troops t WHERE t.membership_id=sm.id),
    'commanders',(SELECT COALESCE(jsonb_agg(jsonb_build_object('code',c.commander_code,'level',c.level) ORDER BY c.commander_code),'[]'::jsonb) FROM seasonal_commanders c WHERE c.membership_id=sm.id),
    'queues',(SELECT COALESCE(jsonb_agg(jsonb_build_object('id',q.id,'type',q.queue_type,'payload',q.payload,'completesAt',q.completes_at) ORDER BY q.completes_at),'[]'::jsonb) FROM seasonal_queues q WHERE q.membership_id=sm.id AND q.status IN('queued','running')),
    'castle',(SELECT jsonb_build_object('x',c.x,'y',c.y,'skin',c.castle_skin_code) FROM castles c WHERE c.membership_id=sm.id)
   ) AS state
   FROM season_memberships sm JOIN worlds w ON w.id=sm.world_id JOIN seasons s ON s.id=sm.season_id
   JOIN seasonal_resources r ON r.membership_id=sm.id
   WHERE sm.account_id=${actor.accountId}::uuid AND w.slug='main' AND s.status='active'`;
   return json(rows[0]?.state??null);
  }
  if(request.method==="GET"&&url.pathname==="/api/v2/leaderboard"){
   const limit=Math.max(1,Math.min(100,Number(url.searchParams.get("limit")??50)||50));
   const rows=await sql`WITH metrics AS (
    SELECT sm.id AS membership_id,sm.display_name,sm.joined_at,c.x,c.y,
     COALESCE(bd.damage,0)::bigint AS boss_damage,
     COALESCE(ev.kills,0)::bigint AS kills,
     COALESCE(ev.captures,0)::bigint AS clan_captures
    FROM season_memberships sm JOIN worlds w ON w.id=sm.world_id JOIN seasons s ON s.id=sm.season_id
    LEFT JOIN castles c ON c.membership_id=sm.id
    LEFT JOIN season_boss_damage bd ON bd.membership_id=sm.id AND bd.season_id=s.id
    LEFT JOIN LATERAL (
     SELECT COALESCE(sum(amount) FILTER(WHERE event_type='kills'),0)::bigint AS kills,
      COALESCE(sum(amount) FILTER(WHERE event_type='clan_capture'),0)::bigint AS captures
     FROM season_competitive_events e WHERE e.membership_id=sm.id AND e.season_id=s.id
    ) ev ON true
    WHERE w.slug='main' AND s.status='active'
   ), maxima AS (
    SELECT COALESCE(max(boss_damage),0)::bigint AS mb,COALESCE(max(kills),0)::bigint AS mk,
     COALESCE(max(clan_captures),0)::bigint AS mc FROM metrics
   ), scored AS (
    SELECT m.*,season_competitive_score(m.boss_damage,m.kills,m.clan_captures,x.mb,x.mk,x.mc)::bigint AS score,
     round(700000::numeric*CASE WHEN x.mb>0 THEN m.boss_damage::numeric/x.mb ELSE 0 END)::bigint AS boss_points,
     round(150000::numeric*CASE WHEN x.mk>0 THEN m.kills::numeric/x.mk ELSE 0 END)::bigint AS kill_points,
     round(150000::numeric*CASE WHEN x.mc>0 THEN m.clan_captures::numeric/x.mc ELSE 0 END)::bigint AS capture_points
    FROM metrics m CROSS JOIN maxima x
   )
   SELECT row_number() OVER(ORDER BY score DESC,boss_damage DESC,kills DESC,clan_captures DESC,joined_at,membership_id)::integer AS rank,
    membership_id,display_name,score,boss_damage,kills,clan_captures,boss_points,kill_points,capture_points,x,y
   FROM scored ORDER BY score DESC,boss_damage DESC,kills DESC,clan_captures DESC,joined_at,membership_id LIMIT ${limit}`;
   return json({players:rows,weights:{boss:70,kills:15,clanCaptures:15}});
  }
  if(request.method==="GET"&&url.pathname==="/api/v2/seasons/history"){
   const rows=await sql`SELECT s.season_number,s.starts_at,s.ends_at,r.rank,r.total,r.score,r.gold,r.emblems,r.reward_label
    FROM season_rewards r JOIN seasons s ON s.id=r.season_id JOIN worlds w ON w.id=s.world_id
    WHERE r.account_id=${actor.accountId}::uuid AND w.slug='main' ORDER BY s.season_number DESC LIMIT 50`;
   return json({seasons:rows});
  }
  if(request.method==="GET"&&url.pathname==="/api/v2/boss"){
   const rows=await sql`SELECT s.id AS season_id,s.season_number,s.ends_at,b.starts_at AS boss_starts_at,b.ends_at AS boss_ends_at,b.state,
    CASE WHEN b.state='active' AND now()>=b.starts_at AND now()<b.ends_at THEN (SELECT row_to_json(wk) FROM current_boss_weakness(s.id) wk) ELSE NULL END AS weakness,
    (SELECT COALESCE(sum(damage),0) FROM season_boss_damage d WHERE d.season_id=s.id) AS player_damage,
    (SELECT COALESCE(sum(score),0) FROM season_boss_npc_snapshot n WHERE n.season_id=s.id) AS npc_score,
    (SELECT count(*) FROM season_boss_npc_snapshot n WHERE n.season_id=s.id) AS npc_count
    FROM seasons s JOIN worlds w ON w.id=s.world_id LEFT JOIN season_bosses b ON b.season_id=s.id
    WHERE w.slug='main' AND s.status='active' LIMIT 1`;
   if(!rows[0])return json({active:false});
   const row=rows[0] as Record<string,unknown>;
   return json({...row,active:row.state==="active"&&Date.now()>=new Date(String(row.boss_starts_at)).getTime()&&Date.now()<new Date(String(row.boss_ends_at)).getTime()});
  }
  if(request.method==="POST"&&url.pathname==="/api/v2/boss/hit"){
   const input:unknown=await request.json();
   if(!isRecord(input))return json({error:"invalid_commander"},400);
   const commanderCode=input.commanderCode;
   if(commanderCode!==undefined&&commanderCode!==null&&(!isNonEmptyString(commanderCode,24)||!/^[a-z]{3,24}$/.test(commanderCode)))return json({error:"invalid_commander"},400);
   const memberships=await sql`SELECT sm.id FROM season_memberships sm JOIN worlds w ON w.id=sm.world_id JOIN seasons s ON s.id=sm.season_id
    WHERE sm.account_id=${actor.accountId}::uuid AND w.slug='main' AND s.status='active' LIMIT 1`;
   if(!memberships[0]?.id)return json({error:"active_membership_required"},409);
   const rows=await sql`SELECT * FROM launch_season_boss_hit_with_recovery(${memberships[0].id}::uuid,${commanderCode??null})`;
   return json(rows[0]??null,201);
  }
  if(request.method==="GET"&&url.pathname==="/api/v2/boss/board"){
   const rows=await sql`SELECT sm.display_name,d.damage,d.hits
    FROM season_boss_damage d JOIN season_memberships sm ON sm.id=d.membership_id
    JOIN seasons s ON s.id=d.season_id JOIN worlds w ON w.id=s.world_id
    WHERE w.slug='main' AND s.status='active' AND d.hits>0
    ORDER BY d.damage DESC,sm.joined_at,sm.id LIMIT 100`;
   return json({players:rows});
  }
  if(request.method==="GET"&&url.pathname==="/api/v2/world-map"){
   const memberships=await sql`SELECT sm.id,sm.world_id,sm.season_id FROM season_memberships sm
    JOIN worlds w ON w.id=sm.world_id JOIN seasons s ON s.id=sm.season_id
    WHERE sm.account_id=${actor.accountId}::uuid AND w.slug='main' AND s.status='active' LIMIT 1`;
   if(!memberships[0]?.id)return json({error:"active_membership_required"},409);
   const m=memberships[0];
   const rows=await sql`SELECT 'player'::text AS kind,c.x,c.y,sm.display_name AS name,
     sm.id AS membership_id,c.castle_skin_code AS skin,NULL::text AS faction,NULL::integer AS level,
     NULL::uuid AS owner_membership_id,NULL::text AS owner_name,NULL::timestamptz AS capture_lock_until
    FROM castles c JOIN season_memberships sm ON sm.id=c.membership_id
    WHERE c.world_id=${m.world_id}::uuid AND c.season_id=${m.season_id}::uuid
    UNION ALL
    SELECT 'npc'::text,n.x,n.y,n.name,NULL::uuid,NULL::text,n.faction_code,n.level,
     n.owner_membership_id,owner.display_name AS owner_name,n.capture_lock_until
    FROM npc_settlements n LEFT JOIN season_memberships owner ON owner.id=n.owner_membership_id
    WHERE n.world_id=${m.world_id}::uuid AND n.season_id=${m.season_id}::uuid
    UNION ALL
    SELECT 'camp'::text,sc.x,sc.y,'اردوگاه • '||owner.display_name,sc.membership_id,NULL::text,NULL::text,NULL::integer,
     sc.membership_id,owner.display_name,sc.expires_at
    FROM seasonal_camps sc JOIN season_memberships owner ON owner.id=sc.membership_id
    WHERE sc.world_id=${m.world_id}::uuid AND sc.season_id=${m.season_id}::uuid
    ORDER BY y,x LIMIT 10000`;
   const own=await sql`SELECT x,y FROM castles WHERE membership_id=${m.id}::uuid`;
   return json({width:800,height:560,own:own[0]??null,tiles:rows});
  }
  if(request.method==="GET"&&url.pathname==="/api/v2/map"){
   const x=Math.max(0,Math.min(799,Number(url.searchParams.get("x")??400)||400));
   const y=Math.max(0,Math.min(559,Number(url.searchParams.get("y")??280)||280));
   const radius=Math.max(4,Math.min(30,Number(url.searchParams.get("radius")??12)||12));
   const memberships=await sql`SELECT sm.id,sm.world_id,sm.season_id FROM season_memberships sm
    JOIN worlds w ON w.id=sm.world_id JOIN seasons s ON s.id=sm.season_id
    WHERE sm.account_id=${actor.accountId}::uuid AND w.slug='main' AND s.status='active' LIMIT 1`;
   if(!memberships[0]?.id)return json({error:"active_membership_required"},409);
   const m=memberships[0];
   const rows=await sql`SELECT 'player'::text AS kind,c.x,c.y,sm.display_name AS name,
     sm.id AS membership_id,c.castle_skin_code AS skin,NULL::text AS faction,NULL::integer AS level,
     NULL::uuid AS owner_membership_id,NULL::text AS owner_name,NULL::timestamptz AS capture_lock_until
    FROM castles c JOIN season_memberships sm ON sm.id=c.membership_id
    WHERE c.world_id=${m.world_id}::uuid AND c.season_id=${m.season_id}::uuid
      AND c.x BETWEEN ${x-radius} AND ${x+radius} AND c.y BETWEEN ${y-radius} AND ${y+radius}
    UNION ALL
    SELECT 'npc'::text,n.x,n.y,n.name,NULL::uuid,NULL::text,n.faction_code,n.level,
     n.owner_membership_id,owner.display_name AS owner_name,n.capture_lock_until
    FROM npc_settlements n LEFT JOIN season_memberships owner ON owner.id=n.owner_membership_id
    WHERE n.world_id=${m.world_id}::uuid AND n.season_id=${m.season_id}::uuid
      AND n.x BETWEEN ${x-radius} AND ${x+radius} AND n.y BETWEEN ${y-radius} AND ${y+radius}
    UNION ALL
    SELECT 'camp'::text,sc.x,sc.y,'اردوگاه • '||owner.display_name,sc.membership_id,NULL::text,NULL::text,NULL::integer,
     sc.membership_id,owner.display_name,sc.expires_at
    FROM seasonal_camps sc JOIN season_memberships owner ON owner.id=sc.membership_id
    WHERE sc.world_id=${m.world_id}::uuid AND sc.season_id=${m.season_id}::uuid
      AND sc.x BETWEEN ${x-radius} AND ${x+radius} AND sc.y BETWEEN ${y-radius} AND ${y+radius}
    ORDER BY y,x LIMIT 500`;
   const own=await sql`SELECT x,y FROM castles WHERE membership_id=${m.id}::uuid`;
   return json({center:{x,y},radius,own:own[0]??null,tiles:rows});
  }
  if(request.method==="POST"&&url.pathname==="/api/v2/camps/launch"){
   const input:unknown=await request.json();
   if(!isRecord(input))return json({error:"invalid_camp_request"},400);
   const {targetX,targetY,troops,commanderCode,reference}=input;
   if(typeof targetX!=="number"||!Number.isInteger(targetX)||targetX<0||targetX>799
    ||typeof targetY!=="number"||!Number.isInteger(targetY)||targetY<0||targetY>559
    ||!isNonEmptyString(reference,128)||!/^[a-zA-Z0-9:_-]{8,128}$/.test(reference)
    ||(commanderCode!==undefined&&commanderCode!==null&&(!isNonEmptyString(commanderCode,24)||!/^[a-z]{3,24}$/.test(commanderCode)))
    ||!isRecord(troops)||Object.keys(troops).length<1||Object.keys(troops).length>12
    ||Object.entries(troops).some(([code,count])=>!/^[a-z]{3,24}$/.test(code)||typeof count!=="number"||!Number.isSafeInteger(count)||count<1||count>10000000))
    return json({error:"invalid_camp_request"},400);
   const memberships=await sql`SELECT sm.id FROM season_memberships sm JOIN seasons s ON s.id=sm.season_id JOIN worlds w ON w.id=sm.world_id
    WHERE sm.account_id=${actor.accountId}::uuid AND w.slug='main' AND s.status='active' AND s.starts_at<=now() AND s.ends_at>now() LIMIT 1`;
   if(!memberships[0]?.id)return json({error:"active_membership_required"},409);
   const rows=await sql`SELECT launch_camp_march(${memberships[0].id}::uuid,${targetX as number},${targetY as number},
    ${JSON.stringify(troops)}::jsonb,${commanderCode??null},${reference}) AS result`;
   return json(rows[0]?.result??null,201);
  }
  if(request.method==="POST"&&url.pathname==="/api/v2/camps/recall"){
   const input:unknown=await request.json();
   if(!isRecord(input)||!isNonEmptyString(input.reference,128)||!/^[a-zA-Z0-9:_-]{8,128}$/.test(input.reference))return json({error:"invalid_camp_reference"},400);
   const memberships=await sql`SELECT sm.id FROM season_memberships sm JOIN seasons s ON s.id=sm.season_id JOIN worlds w ON w.id=sm.world_id
    WHERE sm.account_id=${actor.accountId}::uuid AND w.slug='main' AND s.status='active' LIMIT 1`;
   if(!memberships[0]?.id)return json({error:"active_membership_required"},409);
   const rows=await sql`SELECT recall_seasonal_camp(${memberships[0].id}::uuid,${input.reference}) AS result`;
   return json(rows[0]?.result??null);
  }
  if(request.method==="POST"&&url.pathname==="/api/v2/camps/ambush"){
   const input:unknown=await request.json();
   if(!isRecord(input)||typeof input.targetX!=="number"||!Number.isInteger(input.targetX)||input.targetX<0||input.targetX>799
    ||typeof input.targetY!=="number"||!Number.isInteger(input.targetY)||input.targetY<0||input.targetY>559
    ||!isNonEmptyString(input.reference,128)||!/^[a-zA-Z0-9:_-]{8,128}$/.test(input.reference)
    ||!isRecord(input.troops)||Object.keys(input.troops).length<1||Object.keys(input.troops).length>12
    ||Object.entries(input.troops).some(([code,count])=>!/^[a-z]{3,24}$/.test(code)||typeof count!=="number"||!Number.isSafeInteger(count)||count<1||count>10000000)
    ||(input.commanderCode!==undefined&&input.commanderCode!==null&&(!isNonEmptyString(input.commanderCode,24)||!/^[a-z]{3,24}$/.test(input.commanderCode))))
    return json({error:"invalid_camp_ambush"},400);
   const memberships=await sql`SELECT sm.id FROM season_memberships sm JOIN seasons s ON s.id=sm.season_id JOIN worlds w ON w.id=sm.world_id
    WHERE sm.account_id=${actor.accountId}::uuid AND w.slug='main' AND s.status='active' AND s.starts_at<=now() AND s.ends_at>now() LIMIT 1`;
   if(!memberships[0]?.id)return json({error:"active_membership_required"},409);
   const rows=await sql`SELECT resolve_camp_ambush(${memberships[0].id}::uuid,${input.targetX as number},${input.targetY as number},
    ${JSON.stringify(input.troops)}::jsonb,${input.reference},${input.commanderCode??null}) AS result`;
   return json(rows[0]?.result??null);
  }
  if(request.method==="GET"&&url.pathname==="/api/v2/marches"){
   const memberships=await sql`SELECT sm.id FROM season_memberships sm
    JOIN seasons s ON s.id=sm.season_id JOIN worlds w ON w.id=sm.world_id
    WHERE sm.account_id=${actor.accountId}::uuid AND w.slug='main' AND s.status='active' LIMIT 1`;
   if(!memberships[0]?.id)return json({error:"active_membership_required"},409);
   const rows=await sql`SELECT * FROM active_marches(${memberships[0].id}::uuid)`;
   return json({marches:rows});
  }
  if(request.method==="POST"&&url.pathname==="/api/v2/marches/launch"){
   const input:unknown=await request.json();
   if(!isRecord(input))return json({error:"invalid_march_request"},400);
   const {targetX,targetY,troops,commanderCode,reference}=input;
   if(typeof targetX!=="number"||!Number.isInteger(targetX)||targetX<0||targetX>799
    ||typeof targetY!=="number"||!Number.isInteger(targetY)||targetY<0||targetY>559
    ||!isNonEmptyString(reference,128)||!/^[a-zA-Z0-9:_-]{8,128}$/.test(reference)
    ||(commanderCode!==undefined&&commanderCode!==null&&(!isNonEmptyString(commanderCode,24)||!/^[a-z]{3,24}$/.test(commanderCode)))
    ||!isRecord(troops)||Object.keys(troops).length<1||Object.keys(troops).length>12
    ||Object.entries(troops).some(([code,count])=>!/^[a-z]{3,24}$/.test(code)||typeof count!=="number"||!Number.isSafeInteger(count)||count<1||count>10000000))
    return json({error:"invalid_march_request"},400);
   const memberships=await sql`SELECT sm.id FROM season_memberships sm
    JOIN seasons s ON s.id=sm.season_id JOIN worlds w ON w.id=sm.world_id
    WHERE sm.account_id=${actor.accountId}::uuid AND w.slug='main' AND s.status='active'
     AND s.starts_at<=now() AND s.ends_at>now() LIMIT 1`;
   if(!memberships[0]?.id)return json({error:"active_membership_required"},409);
   const rows=await sql`SELECT launch_march(${memberships[0].id}::uuid,${targetX as number},${targetY as number},
    ${JSON.stringify(troops)}::jsonb,${commanderCode??null},${reference}) AS result`;
   const result=rows[0]?.result as Record<string,unknown>|undefined;
   return json(result??null,201);
  }
  if(request.method==="POST"&&url.pathname==="/api/v2/marches/speed-up"){
   const input:unknown=await request.json();
   if(!isRecord(input)||!isNonEmptyString(input.marchId,64)||!/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(input.marchId)||!isNonEmptyString(input.reference,128)
    ||!/^[a-zA-Z0-9:_-]{8,128}$/.test(input.reference)||![5,15,30,60].includes(Number(input.minutes)))
    return json({error:"invalid_speedup_request"},400);
   const memberships=await sql`SELECT sm.id FROM season_memberships sm
    JOIN seasons s ON s.id=sm.season_id JOIN worlds w ON w.id=sm.world_id
    WHERE sm.account_id=${actor.accountId}::uuid AND w.slug='main' AND s.status='active' LIMIT 1`;
   if(!memberships[0]?.id)return json({error:"active_membership_required"},409);
   const rows=await sql`SELECT speed_up_march(${memberships[0].id}::uuid,${input.marchId}::uuid,
    ${Number(input.minutes)},${input.reference}) AS result`;
   return json(rows[0]?.result??null);
  }
  if(request.method==="POST"&&url.pathname==="/api/v2/battle/action"){
   const input:unknown=await request.json();
   if(!isRecord(input))return json({error:"invalid_battle_action"},400);
   const action=input.action;
   const targetX=input.targetX,targetY=input.targetY;
   const reference=input.reference;
   const troops=input.troops;
   const commanderCode=input.commanderCode;
   if(commanderCode!==undefined&&commanderCode!==null&&(!isNonEmptyString(commanderCode,24)||!/^[a-z]{3,24}$/.test(commanderCode)))return json({error:"invalid_commander"},400);
   if((action!=="attack"&&action!=="spy")||typeof targetX!=="number"||!Number.isInteger(targetX)||typeof targetY!=="number"||!Number.isInteger(targetY)
    ||(targetX as number)<0||(targetX as number)>799||(targetY as number)<0||(targetY as number)>559
    ||!isNonEmptyString(reference,128)||!/^[a-zA-Z0-9:_-]{8,128}$/.test(reference)
    ||!isRecord(troops)||Object.keys(troops).length<1||Object.keys(troops).length>13
    ||Object.entries(troops).some(([code,count])=>!/^[a-z]{3,24}$/.test(code)||typeof count!=="number"||!Number.isSafeInteger(count)||count<1||count>10000000))
    return json({error:"invalid_battle_action"},400);
   const memberships=await sql`SELECT sm.id FROM season_memberships sm
    JOIN seasons s ON s.id=sm.season_id JOIN worlds w ON w.id=sm.world_id
    WHERE sm.account_id=${actor.accountId}::uuid AND w.slug='main' AND s.status='active'
     AND s.starts_at<=now() AND s.ends_at>now() LIMIT 1`;
   if(!memberships[0]?.id)return json({error:"active_membership_required"},409);
   const rows=await sql`SELECT resolve_battle_action_with_recovery(
    ${memberships[0].id}::uuid,${targetX as number},${targetY as number},
    ${JSON.stringify(troops)}::jsonb,${action},${reference},${commanderCode??null}
   ) AS result`;
   const result=rows[0]?.result as Record<string,unknown>|undefined;
   if(result?.status==="resolved"&&result.targetType==="player"&&(action==="attack"||(action==="spy"&&result.success===false))){
    try{
     const defenders=await sql`SELECT a.telegram_id FROM castles c
      JOIN season_memberships sm ON sm.id=c.membership_id JOIN accounts a ON a.id=sm.account_id
      JOIN seasons s ON s.id=sm.season_id
      WHERE c.world_id=(SELECT world_id FROM season_memberships WHERE id=${memberships[0].id}::uuid)
       AND c.season_id=(SELECT season_id FROM season_memberships WHERE id=${memberships[0].id}::uuid)
       AND c.x=${targetX as number} AND c.y=${targetY as number} LIMIT 1`;
     if(defenders[0]?.telegram_id){
      const label=action==="spy"?"عملیات جاسوسی":"حمله نظامی";
      await fetch("https://api.telegram.org/bot"+env.BOT_TOKEN+"/sendMessage",{method:"POST",
       headers:{"content-type":"application/json"},
       body:JSON.stringify({chat_id:defenders[0].telegram_id,
        text:"⚔️ "+label+" علیه قلعه شما در RISE OF CLANS انجام شد. برای دیدن گزارش محرمانه وارد بازی شوید."})});
     }
    }catch{/* Battle settlement is final even if Telegram delivery is unavailable. */}
   }
   const status=result?.status==="target_protected"||result?.status==="capture_locked"||result?.status==="already_owned"?409:201;
   return json(result??null,status);
  }
  if(request.method==="GET"&&url.pathname==="/api/v2/battle/reports"){
   const limit=Math.max(1,Math.min(100,Number(url.searchParams.get("limit")??30)||30));
   const memberships=await sql`SELECT sm.id FROM season_memberships sm
    JOIN seasons s ON s.id=sm.season_id JOIN worlds w ON w.id=sm.world_id
    WHERE sm.account_id=${actor.accountId}::uuid AND w.slug='main' AND s.status='active' LIMIT 1`;
   if(!memberships[0]?.id)return json({error:"active_membership_required"},409);
   const reports=await sql`SELECT * FROM list_battle_reports(${memberships[0].id}::uuid,${limit})`;
   return json({reports});
  }
  if(request.method==="GET"&&url.pathname==="/api/v2/npc-raids"){
   const memberships=await sql`SELECT sm.id FROM season_memberships sm JOIN seasons s ON s.id=sm.season_id JOIN worlds w ON w.id=sm.world_id
    WHERE sm.account_id=${actor.accountId}::uuid AND w.slug='main' AND s.status='active' AND s.starts_at<=now() AND s.ends_at>now() LIMIT 1`;
   if(!memberships[0]?.id)return json({error:"active_membership_required"},409);
   const rows=await sql`SELECT id,npc_name,raid_troops,attack_power,scheduled_at,resolves_at,status,result
    FROM npc_raid_events WHERE membership_id=${memberships[0].id}::uuid
    ORDER BY created_at DESC LIMIT 20`;
   return json({raids:rows});
  }
  if(request.method==="GET"&&url.pathname==="/api/v2/activities"){
   const memberships=await sql`SELECT sm.id FROM season_memberships sm JOIN seasons s ON s.id=sm.season_id JOIN worlds w ON w.id=sm.world_id
    WHERE sm.account_id=${actor.accountId}::uuid AND w.slug='main' AND s.status='active' AND s.starts_at<=now() AND s.ends_at>now() LIMIT 1`;
   if(!memberships[0]?.id)return json({error:"active_membership_required"},409);
   const membershipId=memberships[0].id;
   const hospital=await sql`SELECT COALESCE((SELECT level FROM seasonal_buildings WHERE membership_id=${membershipId}::uuid AND building_code='hospital'),0)::integer AS level,
    COALESCE((SELECT sum(wounded) FROM seasonal_troops WHERE membership_id=${membershipId}::uuid),0)::bigint AS wounded,
    COALESCE((SELECT jsonb_agg(jsonb_build_object('code',t.troop_code,'wounded',t.wounded,'quantity',t.quantity) ORDER BY t.troop_code)
     FROM seasonal_troops t WHERE t.membership_id=${membershipId}::uuid AND t.wounded>0),'[]'::jsonb) AS troops,
    (SELECT jsonb_build_object('id',q.id,'troopCode',q.payload->>'troopCode','quantity',q.payload->>'quantity','completesAt',q.completes_at)
     FROM seasonal_queues q WHERE q.membership_id=${membershipId}::uuid AND q.queue_type='healing' AND q.status='running' LIMIT 1) AS queue`;
   const quests=await sql`SELECT * FROM list_rise_quests(${membershipId}::uuid)`;
   const achievements=await sql`SELECT * FROM list_rise_achievements(${actor.accountId}::uuid)`;
   return json({hospital:hospital[0],quests,achievements});
  }
  if(request.method==="POST"&&url.pathname==="/api/v2/hospital/heal"){
   const input:unknown=await request.json();
   if(!isRecord(input)||!isNonEmptyString(input.troopCode,24)||!/^[a-z]{3,24}$/.test(input.troopCode)
    ||typeof input.quantity!=="number"||!Number.isInteger(input.quantity)||input.quantity<1||input.quantity>10000
    ||!isNonEmptyString(input.reference,128)||!/^[a-zA-Z0-9:_-]{8,128}$/.test(input.reference))
    return json({error:"invalid_healing_request"},400);
   const memberships=await sql`SELECT sm.id FROM season_memberships sm JOIN seasons s ON s.id=sm.season_id JOIN worlds w ON w.id=sm.world_id
    WHERE sm.account_id=${actor.accountId}::uuid AND w.slug='main' AND s.status='active' AND s.starts_at<=now() AND s.ends_at>now() LIMIT 1`;
   if(!memberships[0]?.id)return json({error:"active_membership_required"},409);
   const rows=await sql`SELECT * FROM start_troop_healing(${memberships[0].id}::uuid,${input.troopCode},${Number(input.quantity)},${input.reference})`;
   return json(rows[0]??null,201);
  }
  if(request.method==="POST"&&url.pathname==="/api/v2/quests/claim"){
   const input:unknown=await request.json();
   if(!isRecord(input)||!isNonEmptyString(input.code,48)||!/^[a-z0-9_]{3,48}$/.test(input.code))return json({error:"invalid_quest"},400);
   const memberships=await sql`SELECT sm.id FROM season_memberships sm JOIN seasons s ON s.id=sm.season_id JOIN worlds w ON w.id=sm.world_id
    WHERE sm.account_id=${actor.accountId}::uuid AND w.slug='main' AND s.status='active' LIMIT 1`;
   if(!memberships[0]?.id)return json({error:"active_membership_required"},409);
   const rows=await sql`SELECT * FROM claim_rise_quest(${memberships[0].id}::uuid,${input.code})`;
   return json(rows[0]??null);
  }
  if(request.method==="POST"&&url.pathname==="/api/v2/achievements/claim"){
   const input:unknown=await request.json();
   if(!isRecord(input)||!isNonEmptyString(input.code,48)||!/^[a-z0-9_]{3,48}$/.test(input.code))return json({error:"invalid_achievement"},400);
   const rows=await sql`SELECT * FROM claim_rise_achievement(${actor.accountId}::uuid,${input.code})`;
   return json(rows[0]??null);
  }
  if(request.method==="GET"&&url.pathname==="/api/v2/leaderboard/weekly"){
   const limit=Math.max(1,Math.min(100,Number(url.searchParams.get("limit")??50)||50));
   const memberships=await sql`SELECT sm.world_id,sm.season_id FROM season_memberships sm JOIN seasons s ON s.id=sm.season_id
    JOIN worlds w ON w.id=sm.world_id WHERE sm.account_id=${actor.accountId}::uuid AND w.slug='main'
    AND s.status='active' AND s.starts_at<=now() AND s.ends_at>now() LIMIT 1`;
   if(!memberships[0]?.season_id)return json({error:"active_membership_required"},409);
   const rows=await sql`SELECT * FROM list_weekly_leaderboard(${memberships[0].world_id}::uuid,${memberships[0].season_id}::uuid,
    date_trunc('week',now() AT TIME ZONE 'UTC')::date,${limit})`;
   const week=await sql`SELECT date_trunc('week',now() AT TIME ZONE 'UTC')::date AS week_start`;
   return json({weekStart:week[0]?.week_start??null,players:rows});
  }
  if(request.method==="GET"&&url.pathname==="/api/v2/clans/me"){
   const memberships=await sql`SELECT sm.id FROM season_memberships sm JOIN seasons s ON s.id=sm.season_id JOIN worlds w ON w.id=sm.world_id
    WHERE sm.account_id=${actor.accountId}::uuid AND w.slug='main' AND s.status='active' LIMIT 1`;
   if(!memberships[0]?.id)return json({error:"active_membership_required"},409);
   const membershipId=memberships[0].id;
   const own=await sql`SELECT c.id,c.name,c.tag,c.leader_membership_id,cm.role AS my_role,
    (SELECT count(*)::integer FROM seasonal_clan_members allm WHERE allm.clan_id=c.id) AS member_count
    FROM seasonal_clan_members cm JOIN seasonal_clans c ON c.id=cm.clan_id
    WHERE cm.membership_id=${membershipId}::uuid LIMIT 1`;
   if(!own[0]?.id)return json({clan:null,members:[],requests:[],messages:[]});
   const clanId=own[0].id;
   const members=await sql`SELECT cm.membership_id,sm.display_name,cm.role,cm.joined_at
    FROM seasonal_clan_members cm JOIN season_memberships sm ON sm.id=cm.membership_id
    WHERE cm.clan_id=${clanId}::uuid ORDER BY CASE cm.role WHEN 'leader' THEN 0 WHEN 'officer' THEN 1 ELSE 2 END,cm.joined_at,sm.display_name`;
   const requests=own[0].leader_membership_id===membershipId?await sql`SELECT r.id,r.membership_id,sm.display_name,r.requested_at
    FROM seasonal_clan_requests r JOIN season_memberships sm ON sm.id=r.membership_id
    WHERE r.clan_id=${clanId}::uuid AND r.status='pending' ORDER BY r.requested_at,r.id LIMIT 50`:[];
   const messages=await sql`SELECT m.id,m.body,m.created_at,m.sender_membership_id,sm.display_name
    FROM seasonal_clan_messages m JOIN season_memberships sm ON sm.id=m.sender_membership_id
    WHERE m.clan_id=${clanId}::uuid ORDER BY m.created_at DESC,m.id DESC LIMIT 50`;
   return json({clan:own[0],members,requests,messages});
  }
  if(request.method==="POST"&&url.pathname==="/api/v2/clans/kick"){
   const input:unknown=await request.json();
   if(!isRecord(input)||!isNonEmptyString(input.targetMembershipId,64)||!/^[0-9a-f-]{36}$/i.test(input.targetMembershipId))return json({error:"invalid_clan_member"},400);
   const memberships=await sql`SELECT sm.id FROM season_memberships sm JOIN seasons s ON s.id=sm.season_id JOIN worlds w ON w.id=sm.world_id
    WHERE sm.account_id=${actor.accountId}::uuid AND w.slug='main' AND s.status='active' LIMIT 1`;
   if(!memberships[0]?.id)return json({error:"active_membership_required"},409);
   const rows=await sql`SELECT kick_seasonal_clan_member(${memberships[0].id}::uuid,${input.targetMembershipId}::uuid) AS kicked`;
   return json(rows[0]??null);
  }
  if(request.method==="POST"&&url.pathname==="/api/v2/clans/role"){
   const input:unknown=await request.json();
   if(!isRecord(input)||!isNonEmptyString(input.targetMembershipId,64)||!/^[0-9a-f-]{36}$/i.test(input.targetMembershipId)
    ||(input.role!=="member"&&input.role!=="officer"))return json({error:"invalid_clan_role"},400);
   const memberships=await sql`SELECT sm.id FROM season_memberships sm JOIN seasons s ON s.id=sm.season_id JOIN worlds w ON w.id=sm.world_id
    WHERE sm.account_id=${actor.accountId}::uuid AND w.slug='main' AND s.status='active' LIMIT 1`;
   if(!memberships[0]?.id)return json({error:"active_membership_required"},409);
   const rows=await sql`SELECT set_seasonal_clan_member_role(${memberships[0].id}::uuid,${input.targetMembershipId}::uuid,${input.role}) AS updated`;
   return json(rows[0]??null);
  }
  if(request.method==="GET"&&url.pathname==="/api/v2/clans"){
   const rows=await sql`SELECT c.id,c.name,c.tag,c.leader_membership_id,count(cm.membership_id)::integer AS member_count,
    (SELECT cm2.role FROM seasonal_clan_members cm2 WHERE cm2.clan_id=c.id AND cm2.membership_id=sm.id) AS my_role
    FROM season_memberships sm JOIN worlds w ON w.id=sm.world_id JOIN seasons s ON s.id=sm.season_id
    JOIN seasonal_clans c ON c.world_id=w.id AND c.season_id=s.id
    LEFT JOIN seasonal_clan_members cm ON cm.clan_id=c.id
    WHERE sm.account_id=${actor.accountId}::uuid AND w.slug='main' AND s.status='active'
    GROUP BY c.id,sm.id ORDER BY member_count DESC,c.name LIMIT 100`;
   return json({clans:rows});
  }
  if(request.method==="POST"&&url.pathname==="/api/v2/clans"){
   const body=await request.json() as {name?:string;tag?:string};
   if(!body.name||!body.tag)return json({error:"invalid_clan"},400);
   const memberships=await sql`SELECT sm.id FROM season_memberships sm JOIN seasons s ON s.id=sm.season_id JOIN worlds w ON w.id=sm.world_id
    WHERE sm.account_id=${actor.accountId}::uuid AND w.slug='main' AND s.status='active' LIMIT 1`;
   if(!memberships[0]?.id)return json({error:"active_membership_required"},409);
   const rows=await sql`SELECT create_seasonal_clan(${memberships[0].id}::uuid,${body.name},${body.tag}) AS clan_id`;return json(rows[0]??null,201);
  }
  if(request.method==="POST"&&url.pathname==="/api/v2/clans/request"){
   const body=await request.json() as {clanId?:string};
   if(!body.clanId||!/^[0-9a-f-]{36}$/i.test(body.clanId))return json({error:"invalid_clan"},400);
   const memberships=await sql`SELECT sm.id FROM season_memberships sm JOIN seasons s ON s.id=sm.season_id JOIN worlds w ON w.id=sm.world_id
    WHERE sm.account_id=${actor.accountId}::uuid AND w.slug='main' AND s.status='active' LIMIT 1`;
   if(!memberships[0]?.id)return json({error:"active_membership_required"},409);
   const rows=await sql`SELECT request_seasonal_clan_join(${memberships[0].id}::uuid,${body.clanId}::uuid) AS request_id`;return json(rows[0]??null,201);
  }
  if(request.method==="POST"&&url.pathname==="/api/v2/clans/review"){
   const body=await request.json() as {requestId?:string;approve?:boolean};
   if(!body.requestId||!/^[0-9a-f-]{36}$/i.test(body.requestId)||typeof body.approve!=="boolean")return json({error:"invalid_clan_review"},400);
   const memberships=await sql`SELECT sm.id FROM season_memberships sm JOIN seasons s ON s.id=sm.season_id JOIN worlds w ON w.id=sm.world_id
    WHERE sm.account_id=${actor.accountId}::uuid AND w.slug='main' AND s.status='active' LIMIT 1`;
   if(!memberships[0]?.id)return json({error:"active_membership_required"},409);
   const rows=await sql`SELECT review_seasonal_clan_request(${memberships[0].id}::uuid,${body.requestId}::uuid,${body.approve}) AS reviewed`;return json(rows[0]??null);
  }
  if(request.method==="POST"&&url.pathname==="/api/v2/clans/leave"){
   const memberships=await sql`SELECT sm.id FROM season_memberships sm JOIN seasons s ON s.id=sm.season_id JOIN worlds w ON w.id=sm.world_id
    WHERE sm.account_id=${actor.accountId}::uuid AND w.slug='main' AND s.status='active' LIMIT 1`;
   if(!memberships[0]?.id)return json({error:"active_membership_required"},409);
   const rows=await sql`SELECT leave_seasonal_clan(${memberships[0].id}::uuid) AS left_clan`;return json(rows[0]??null);
  }
  if(request.method==="GET"&&url.pathname==="/api/v2/clans/messages"){
   const memberships=await sql`SELECT cm.clan_id FROM season_memberships sm JOIN seasons s ON s.id=sm.season_id JOIN worlds w ON w.id=sm.world_id
    JOIN seasonal_clan_members cm ON cm.membership_id=sm.id
    WHERE sm.account_id=${actor.accountId}::uuid AND w.slug='main' AND s.status='active' LIMIT 1`;
   if(!memberships[0]?.clan_id)return json({messages:[]});
   const rows=await sql`SELECT m.id,m.body,m.created_at,m.sender_membership_id,sm.display_name
    FROM seasonal_clan_messages m JOIN season_memberships sm ON sm.id=m.sender_membership_id
    WHERE m.clan_id=${memberships[0].clan_id}::uuid ORDER BY m.created_at DESC,m.id DESC LIMIT 100`;
   return json({messages:rows});
  }
  if(request.method==="POST"&&url.pathname==="/api/v2/clans/messages"){
   const body=await request.json() as {text?:string};const message=body.text?.trim()??"";
   if(!message||message.length>2000)return json({error:"invalid_message"},400);
   const memberships=await sql`SELECT cm.clan_id,sm.id FROM season_memberships sm JOIN seasons s ON s.id=sm.season_id JOIN worlds w ON w.id=sm.world_id
    JOIN seasonal_clan_members cm ON cm.membership_id=sm.id
    WHERE sm.account_id=${actor.accountId}::uuid AND w.slug='main' AND s.status='active' LIMIT 1`;
   if(!memberships[0]?.id)return json({error:"clan_membership_required"},409);
   const rows=await sql`SELECT send_seasonal_clan_message(${memberships[0].id}::uuid,${message}) AS message_id`;return json(rows[0]??null,201);
  }
  if(request.method==="GET"&&url.pathname==="/api/v2/shield"){
   const memberships=await sql`SELECT sm.id FROM season_memberships sm JOIN seasons se ON se.id=sm.season_id JOIN worlds w ON w.id=sm.world_id
    WHERE sm.account_id=${actor.accountId}::uuid AND w.slug='main' AND se.status='active' AND se.starts_at<=now() AND se.ends_at>now() LIMIT 1`;
   if(!memberships[0]?.id)return json({error:"active_membership_required"},409);
   const status=await sql`SELECT * FROM seasonal_shield_status(${memberships[0].id}::uuid)`;
   const products=await sql`SELECT code,duration,gold_cost,enabled FROM seasonal_shield_products ORDER BY duration`;
   return json({shield:status[0]??{active:false,expires_at:null,source:"none",free_claimed:false},products});
  }
  if(request.method==="POST"&&url.pathname==="/api/v2/shop/shield"){
   const input:unknown=await request.json();
   if(!isRecord(input)||!isNonEmptyString(input.productCode,24)||!["shield_12h","shield_24h"].includes(input.productCode)
    ||!isNonEmptyString(input.reference,128)||!/^[a-zA-Z0-9:_-]{8,128}$/.test(input.reference))return json({error:"invalid_shield_purchase"},400);
   const memberships=await sql`SELECT sm.id FROM season_memberships sm JOIN seasons se ON se.id=sm.season_id JOIN worlds w ON w.id=sm.world_id
    WHERE sm.account_id=${actor.accountId}::uuid AND w.slug='main' AND se.status='active' AND se.starts_at<=now() AND se.ends_at>now() LIMIT 1`;
   if(!memberships[0]?.id)return json({error:"active_membership_required"},409);
   const rows=await sql`SELECT * FROM purchase_seasonal_shield(${memberships[0].id}::uuid,${input.productCode},${input.reference})`;
   return json(rows[0]??null,201);
  }
  if(request.method==="POST"&&url.pathname==="/api/v2/shop/resources"){
   const body=await request.json() as {resource?:string;reference?:string};
   if(!body.resource||!body.reference||!/^[0-9a-f-]{36}$/i.test(body.reference))return json({error:"invalid_purchase"},400);
   const memberships=await sql`SELECT sm.id FROM season_memberships sm JOIN seasons s ON s.id=sm.season_id JOIN worlds w ON w.id=sm.world_id
    WHERE sm.account_id=${actor.accountId}::uuid AND w.slug='main' AND s.status='active' LIMIT 1`;
   if(!memberships[0]?.id)return json({error:"active_membership_required"},409);
   const rows=await sql`SELECT * FROM buy_season_resource_pack(${memberships[0].id}::uuid,${body.resource},${body.reference})`;return json(rows[0]??null,201);
  }
  if(request.method==="POST"&&url.pathname==="/api/v2/buildings/upgrade"){
   const body=await request.json() as {buildingId?:string;idempotencyKey?:string};
   if(!body.buildingId||!/^[0-9a-f-]{36}$/i.test(body.buildingId)||!body.idempotencyKey||!/^[0-9a-f-]{36}$/i.test(body.idempotencyKey))return json({error:"invalid_upgrade_request"},400);
   const memberships=await sql`SELECT sm.id FROM season_memberships sm JOIN seasons s ON s.id=sm.season_id JOIN worlds w ON w.id=sm.world_id
    WHERE sm.account_id=${actor.accountId}::uuid AND w.slug='main' AND s.status='active' AND s.starts_at<=now() AND s.ends_at>now() LIMIT 1`;
   if(!memberships[0]?.id)return json({error:"active_membership_required"},409);
   const rows=await sql`SELECT * FROM start_building_upgrade(${memberships[0].id}::uuid,${body.buildingId}::uuid,${body.idempotencyKey})`;return json(rows[0]??null,201);
  }
  if(request.method==="POST"&&url.pathname==="/api/v2/troops/train"){
   const body=await request.json() as {code?:string;count?:number;idempotencyKey?:string};
   if(!body.code||!/^[a-z]{3,24}$/.test(body.code)||!body.idempotencyKey||!/^[0-9a-f-]{36}$/i.test(body.idempotencyKey)||!Number.isInteger(body.count))return json({error:"invalid_training_request"},400);
   const memberships=await sql`SELECT sm.id FROM season_memberships sm JOIN seasons s ON s.id=sm.season_id JOIN worlds w ON w.id=sm.world_id
    WHERE sm.account_id=${actor.accountId}::uuid AND w.slug='main' AND s.status='active' AND s.starts_at<=now() AND s.ends_at>now() LIMIT 1`;
   if(!memberships[0]?.id)return json({error:"active_membership_required"},409);
   const rows=await sql`SELECT * FROM start_troop_training(${memberships[0].id}::uuid,${body.code},${body.count},${body.idempotencyKey})`;return json(rows[0]??null,201);
  }
  if(request.method==="POST"&&url.pathname==="/api/v2/training/speed-up"){
   const input:unknown=await request.json();
   if(!isRecord(input)||!isNonEmptyString(input.queueId,64)||!/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(input.queueId)
    ||!isNonEmptyString(input.reference,128)||!/^[a-zA-Z0-9:_-]{8,128}$/.test(input.reference)||![5,15,30,60].includes(Number(input.minutes)))
    return json({error:"invalid_speedup_request"},400);
   const memberships=await sql`SELECT sm.id FROM season_memberships sm
    JOIN seasons s ON s.id=sm.season_id JOIN worlds w ON w.id=sm.world_id
    WHERE sm.account_id=${actor.accountId}::uuid AND w.slug='main' AND s.status='active'
     AND s.starts_at<=now() AND s.ends_at>now() LIMIT 1`;
   if(!memberships[0]?.id)return json({error:"active_membership_required"},409);
   const rows=await sql`SELECT speed_up_training(${memberships[0].id}::uuid,${input.queueId}::uuid,
    ${Number(input.minutes)},${input.reference}) AS result`;
   return json(rows[0]?.result??null);
  }
  if(request.method==="GET"&&url.pathname==="/api/v2/commanders"){
   const rows=await sql`SELECT d.code,d.display_name,d.asset_path,d.definition,d.enabled,c.level,p.tokens,p.emblems
    FROM season_memberships sm JOIN seasons s ON s.id=sm.season_id JOIN worlds w ON w.id=sm.world_id
    JOIN seasonal_commander_progress p ON p.membership_id=sm.id
    CROSS JOIN commander_definitions d
    LEFT JOIN seasonal_commanders c ON c.membership_id=sm.id AND c.commander_code=d.code
    WHERE sm.account_id=${actor.accountId}::uuid AND w.slug='main' AND s.status='active' ORDER BY d.code`;
   return json({commanders:rows});
  }
  if(request.method==="POST"&&url.pathname==="/api/v2/commanders/unlock"){
   const body=await request.json() as {code?:string};if(!body.code||!/^[a-z]{3,24}$/.test(body.code))return json({error:"invalid_commander"},400);
   const memberships=await sql`SELECT sm.id FROM season_memberships sm JOIN seasons s ON s.id=sm.season_id JOIN worlds w ON w.id=sm.world_id
    WHERE sm.account_id=${actor.accountId}::uuid AND w.slug='main' AND s.status='active' LIMIT 1`;
   if(!memberships[0]?.id)return json({error:"active_membership_required"},409);
   const rows=await sql`SELECT unlock_seasonal_commander(${memberships[0].id}::uuid,${body.code}) AS unlocked`;return json(rows[0]??null);
  }
  if(request.method==="POST"&&url.pathname==="/api/v2/commanders/upgrade"){
   const body=await request.json() as {code?:string};if(!body.code||!/^[a-z]{3,24}$/.test(body.code))return json({error:"invalid_commander"},400);
   const memberships=await sql`SELECT sm.id FROM season_memberships sm JOIN seasons s ON s.id=sm.season_id JOIN worlds w ON w.id=sm.world_id
    WHERE sm.account_id=${actor.accountId}::uuid AND w.slug='main' AND s.status='active' LIMIT 1`;
   if(!memberships[0]?.id)return json({error:"active_membership_required"},409);
   const rows=await sql`SELECT * FROM upgrade_seasonal_commander(${memberships[0].id}::uuid,${body.code})`;return json(rows[0]??null);
  }
  if(request.method==="POST"&&url.pathname==="/api/v2/seasons/join"){
   const body=await request.json() as {worldSlug?:string};if(!body.worldSlug||!/^[a-z0-9-]{1,48}$/.test(body.worldSlug))return json({error:"invalid_world"},400);
   const rows=await sql`SELECT * FROM join_active_season(${actor.accountId}::uuid,${body.worldSlug})`;return json(rows[0]??null);
  }
  if(request.method==="GET"&&url.pathname==="/api/v2/chat/conversations"){
   const rows=await sql`SELECT c.id AS conversation_id,peer.id AS peer_id,peer.first_name,peer.last_name,peer.username,peer.photo_url,
    last.body AS last_message,last.created_at AS last_message_at,
    (SELECT count(*) FROM direct_messages unread WHERE unread.sender_id=peer.id AND unread.recipient_id=${actor.accountId}::uuid AND unread.read_at IS NULL) AS unread_count
    FROM direct_conversations c
    JOIN accounts peer ON peer.id=CASE WHEN c.account_low=${actor.accountId}::uuid THEN c.account_high ELSE c.account_low END
    LEFT JOIN direct_messages last ON last.id=c.last_message_id
    WHERE c.account_low=${actor.accountId}::uuid OR c.account_high=${actor.accountId}::uuid
    ORDER BY c.updated_at DESC,c.id DESC LIMIT 100`;
   return json({conversations:rows});
  }
  if(request.method==="GET"&&url.pathname==="/api/v2/chat/players"){
   const q=(url.searchParams.get("q")??"").trim().slice(0,60);const limit=clampPageSize(Number(url.searchParams.get("limit")??30));const cursor=url.searchParams.get("before");
   const rows=await sql`SELECT id,first_name,last_name,username,photo_url FROM accounts WHERE id<>${actor.accountId}
    AND (${q}='' OR first_name ILIKE ${"%"+q+"%"} OR COALESCE(username,'') ILIKE ${"%"+q+"%"})
    AND (${cursor}::uuid IS NULL OR id<${cursor}::uuid) ORDER BY id DESC LIMIT ${limit+1}`;
   const more=rows.length>limit;const players=rows.slice(0,limit);return json({players,nextCursor:more?players.at(-1)?.id:null});
  }
  if(request.method==="POST"&&url.pathname==="/api/v2/chat/messages"){
   const body=await request.json() as {recipientId?:string;text?:string};const content=body.text?.trim()??"";
   if(!body.recipientId||!/^[0-9a-f-]{36}$/i.test(body.recipientId)||!content||content.length>4000)return json({error:"invalid_message"},400);
   const rows=await sql`SELECT * FROM send_direct_message(${actor.accountId}::uuid,${body.recipientId}::uuid,${content})`;return json(rows[0]??null,201);
  }
  if(request.method==="POST"&&url.pathname==="/api/v2/chat/read"){
   const body=await request.json() as {senderId?:string};
   if(!body.senderId||!/^[0-9a-f-]{36}$/i.test(body.senderId))return json({error:"invalid_sender"},400);
   const rows=await sql`SELECT mark_direct_messages_read(${actor.accountId}::uuid,${body.senderId}::uuid) AS updated`;
   return json(rows[0]??{updated:0});
  }
  if(request.method==="GET"&&url.pathname==="/api/v2/chat/messages"){
   const peer=url.searchParams.get("with");const before=url.searchParams.get("before");const beforeId=url.searchParams.get("beforeId");const limit=clampPageSize(Number(url.searchParams.get("limit")??30));
   if(!peer||!/^[0-9a-f-]{36}$/i.test(peer))return json({error:"invalid_recipient"},400);
   if((before&&!beforeId)||(!before&&beforeId))return json({error:"invalid_cursor"},400);
   const rows=await sql`SELECT id,sender_id,recipient_id,body,created_at,read_at FROM direct_messages
    WHERE ((sender_id=${actor.accountId}::uuid AND recipient_id=${peer}::uuid) OR (sender_id=${peer}::uuid AND recipient_id=${actor.accountId}::uuid))
    AND (${before}::timestamptz IS NULL OR (created_at,id)<(${before}::timestamptz,${beforeId}::uuid))
    ORDER BY created_at DESC,id DESC LIMIT ${limit+1}`;
   const more=rows.length>limit;const messages=rows.slice(0,limit);const last=messages.at(-1) as {created_at?:string;id?:string}|undefined;
   return json({messages,nextCursor:more&&last?{before:last.created_at,beforeId:last.id}:null});
  }
  return json({error:"not_found"},404);
 }catch(e){
  const m=e instanceof Error?e.message:"internal_error";
  const badRequest=new Set(["invalid_march_request","invalid_speedup_request","invalid_battle_action","invalid_battle_reference","invalid_target_coordinates","invalid_army","army_required","spies_not_allowed_in_attack","invalid_commander","invalid_camp_request","invalid_camp_reference","invalid_camp_ambush","invalid_seasonal_shop_purchase"]);
  const conflict=new Set(["march_not_active","march_already_arrived","already_owned","capture_locked","insufficient_gold","cannot_attack_alliance_member","target_not_found","commander_not_unlocked","insufficient_troops","insufficient_troops","commander_not_unlocked","cannot_attack_alliance_member","active_membership_required","target_not_found","cannot_attack_self","hostile_action_target_out_of_scope","army_limit_exceeded","camp_already_active","camp_tile_occupied","camp_not_found","cannot_ambush_own_camp","target_protected","insufficient_seasonal_tokens","seasonal_item_already_owned","seasonal_shop_weekly_limit","seasonal_shop_item_not_found","seasonal_shop_idempotency_conflict"]);
  const auth=m.startsWith("telegram_")||m==="invalid_telegram_init_data";
  const status=badRequest.has(m)?400:conflict.has(m)?409:auth?401:500;
  return json({error:status===500?"internal_error":m},status);
 }
},async scheduled(_controller:ScheduledController,env:Env,ctx:ExecutionContext){if(!env.DATABASE_URL)return;const sql=neon(env.DATABASE_URL);ctx.waitUntil((async()=>{await sql`SELECT settle_due_queues(100),settle_due_marches(50),produce_season_resources(500),spawn_due_season_bosses(),finish_due_seasons(),expire_event_inventory(500),expire_due_camps(100),create_due_npc_raids(50),resolve_due_npc_raids(50)`;if(!env.BOT_TOKEN)return;const playerPending=await sql`SELECT p.id,a.telegram_id,p.event_type,p.payload FROM player_notification_outbox p JOIN accounts a ON a.id=p.account_id WHERE p.status IN('pending','failed') AND p.next_attempt_at<=now() ORDER BY p.id LIMIT 20`;for(const item of playerPending as Array<{id:number;telegram_id:string;event_type:string;payload:Record<string,unknown>}>){const msg=item.event_type==="npc_raid_warning"?"⚠️ هشدار حمله NPC\nقلعه مهاجم: "+String(item.payload.npcName??"ناشناخته")+"\nزمان برخورد: "+new Date(String(item.payload.resolvesAt)).toLocaleString("fa-IR")+"\n۱۵ دقیقه برای آماده‌سازی دفاع فرصت داری.":item.event_type==="npc_raid_cancelled"?"🛡️ حمله NPC به‌دلیل شیلد فعال خنثی شد.":item.event_type==="camp_ambush"?"⚔️ اردوگاهت مورد کمین قرار گرفت. مهاجم: "+String(item.payload.attackerName??"بازیکن")+" • "+(item.payload.campDestroyed?"اردوگاه نابود شد.":"نیروهای باقی‌مانده در اردوگاه هستند."):"⚔️ حمله NPC از "+String(item.payload.npcName??"قبیله NPC")+" پایان یافت. نتیجه: "+(item.payload.won?"دفاع موفق":"دفاع ناموفق")+" • غارت منابع: "+JSON.stringify(item.payload.loot??{});try{const sent=await fetch("https://api.telegram.org/bot"+env.BOT_TOKEN+"/sendMessage",{method:"POST",headers:{"content-type":"application/json"},body:JSON.stringify({chat_id:item.telegram_id,text:msg})});if(!sent.ok)throw new Error("telegram_send_failed");await sql`UPDATE player_notification_outbox SET status='sent',sent_at=now(),attempts=attempts+1,last_error=NULL WHERE id=${item.id}`;}catch{await sql`UPDATE player_notification_outbox SET status='failed',attempts=attempts+1,next_attempt_at=now()+make_interval(mins=>LEAST(60,power(2,LEAST(attempts,5))::integer)),last_error='delivery_failed' WHERE id=${item.id}`;}}if(!env.OWNER_TELEGRAM_ID)return;const pending=await sql`SELECT id,event_type,payload FROM admin_notification_outbox WHERE status IN('pending','failed') AND next_attempt_at<=now() ORDER BY id LIMIT 10`;for(const item of pending as Array<{id:number;event_type:string;payload:{firstName?:string;username?:string;telegramId?:string}}>){const msg=item.event_type==="new_account"?"🆕 بازیکن جدید در RISE OF CLANS\nنام: "+(item.payload.firstName??"—")+"\nنام کاربری: "+(item.payload.username?"@"+item.payload.username:"ندارد")+"\nشناسه تلگرام: "+(item.payload.telegramId??"—"):"رویداد جدید بازی";try{const sent=await fetch("https://api.telegram.org/bot"+env.BOT_TOKEN+"/sendMessage",{method:"POST",headers:{"content-type":"application/json"},body:JSON.stringify({chat_id:env.OWNER_TELEGRAM_ID,text:msg})});if(!sent.ok)throw new Error("telegram_send_failed");await sql`UPDATE admin_notification_outbox SET status='sent',sent_at=now(),attempts=attempts+1,last_error=NULL WHERE id=${item.id}`;}catch{await sql`UPDATE admin_notification_outbox SET status='failed',attempts=attempts+1,next_attempt_at=now()+make_interval(mins=>LEAST(60,power(2,LEAST(attempts,5))::integer)),last_error='delivery_failed' WHERE id=${item.id}`;}}})());}};