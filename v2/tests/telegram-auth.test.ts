import {describe,it,expect} from "vitest";
import {verifyTelegramInitData} from "../apps/worker/src/telegram-auth.js";
import type {Env} from "../apps/worker/src/env.js";
const enc=new TextEncoder();
const hex=(v:ArrayBuffer)=>[...new Uint8Array(v)].map(x=>x.toString(16).padStart(2,"0")).join("");
async function signedInitData(botToken:string,authDate:number){
 const params=new URLSearchParams();
 params.set("auth_date",String(authDate));params.set("query_id","AAE-test");
 params.set("user",JSON.stringify({id:123456,first_name:"Test",username:"tester"}));
 const check=[...params.entries()].sort(([a],[b])=>a.localeCompare(b)).map(([k,v])=>k+"="+v).join("\n");
 const root=await crypto.subtle.importKey("raw",enc.encode("WebAppData"),{name:"HMAC",hash:"SHA-256"},false,["sign"]);
 const secret=await crypto.subtle.sign("HMAC",root,enc.encode(botToken));
 const key=await crypto.subtle.importKey("raw",secret,{name:"HMAC",hash:"SHA-256"},false,["sign"]);
 params.set("hash",hex(await crypto.subtle.sign("HMAC",key,enc.encode(check))));
 return params.toString();
}
const env:Env={DATABASE_URL:"postgres://unused",BOT_TOKEN:"test-bot-token",APP_ENV:"test",TELEGRAM_MAX_AUTH_AGE_SECONDS:"600"};
describe("Telegram WebApp authentication",()=>{
 it("accepts a valid signed and recent initData payload",async()=>{
  const now=1_800_000_000;const data=await signedInitData(env.BOT_TOKEN,now-30);
  await expect(verifyTelegramInitData(data,env,now)).resolves.toMatchObject({id:123456,first_name:"Test",username:"tester"});
 });
 it("rejects tampered payloads",async()=>{
  const now=1_800_000_000;const data=await signedInitData(env.BOT_TOKEN,now-30);
  await expect(verifyTelegramInitData(data.replace("tester","intruder"),env,now)).rejects.toThrow("telegram_signature_invalid");
 });
 it("rejects expired authentication data",async()=>{
  const now=1_800_000_000;const data=await signedInitData(env.BOT_TOKEN,now-1000);
  await expect(verifyTelegramInitData(data,env,now)).rejects.toThrow("telegram_auth_data_expired");
 });
});
