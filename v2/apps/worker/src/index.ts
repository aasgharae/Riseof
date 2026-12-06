import {neon} from "@neondatabase/serverless";
import {clampPageSize} from "../../../packages/domain/src/chat.js";
import type {Env} from "./env.js";
import {verifyTelegramInitData} from "./telegram-auth.js";
type Actor={accountId:string};
const json=(body:unknown,status=200)=>new Response(JSON.stringify(body),{status,headers:{"content-type":"application/json; charset=utf-8","cache-control":"no-store","x-content-type-options":"nosniff"}});
async function actorFor(request:Request,env:Env):Promise<Actor>{
 const user=await verifyTelegramInitData(request.headers.get("x-telegram-init-data")??"",env);
 const sql=neon(env.DATABASE_URL);
 const rows=await sql`INSERT INTO accounts(telegram_id,first_name,last_name,username,photo_url)
 VALUES(${String(user.id)},${user.first_name},${user.last_name??null},${user.username??null},${user.photo_url??null})
 ON CONFLICT(telegram_id) DO UPDATE SET first_name=EXCLUDED.first_name,last_name=EXCLUDED.last_name,
 username=EXCLUDED.username,photo_url=EXCLUDED.photo_url,updated_at=now() RETURNING id` as Array<{id:string}>;
 const accountId=rows[0]?.id;if(!accountId)throw new Error("account_upsert_failed");
 await sql`INSERT INTO account_wallets(account_id,balance) VALUES(${accountId}::uuid,0) ON CONFLICT(account_id) DO NOTHING`;
 return {accountId};
}
export default {async fetch(request:Request,env:Env):Promise<Response>{
 const url=new URL(request.url);
 if(request.method==="GET"&&url.pathname==="/health")return json({ok:true,service:"rise-online-api-v2",environment:env.APP_ENV});
 if(!env.DATABASE_URL||!env.BOT_TOKEN)return json({error:"service_not_configured"},503);
 try{const actor=await actorFor(request,env);const sql=neon(env.DATABASE_URL);
  if(request.method==="GET"&&url.pathname==="/api/v2/me"){
   const rows=await sql`SELECT a.id,a.telegram_id,a.first_name,a.last_name,a.username,a.photo_url,w.balance AS gold
    FROM accounts a JOIN account_wallets w ON w.account_id=a.id WHERE a.id=${actor.accountId}`;
   return json(rows[0]??null);
  }
  if(request.method==="POST"&&url.pathname==="/api/v2/seasons/join"){
   const body=await request.json() as {worldSlug?:string};if(!body.worldSlug||!/^[a-z0-9-]{1,48}$/.test(body.worldSlug))return json({error:"invalid_world"},400);
   const rows=await sql`SELECT * FROM join_active_season(${actor.accountId}::uuid,${body.worldSlug})`;return json(rows[0]??null);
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
 }catch(e){const m=e instanceof Error?e.message:"internal_error";const auth=m.startsWith("telegram_")||m.startsWith("invalid_");return json({error:auth?m:"internal_error"},auth?401:500)}
}};