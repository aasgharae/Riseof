import test from "node:test";
import assert from "node:assert/strict";
import { webcrypto } from "node:crypto";
import { validateTelegramInitData } from "../worker/lib/telegram-auth.js";
globalThis.crypto = webcrypto;
const encoder = new TextEncoder();
async function hmac(keyBytes,data) {
  const key=await crypto.subtle.importKey("raw",keyBytes,{name:"HMAC",hash:"SHA-256"},false,["sign"]);
  return new Uint8Array(await crypto.subtle.sign("HMAC",key,data));
}
function hex(bytes){return [...bytes].map(x=>x.toString(16).padStart(2,"0")).join("");}
async function makeInitData(token,user,date) {
  const entries=[["auth_date",String(date)],["user",JSON.stringify(user)]];
  const check=entries.slice().sort(([a],[b])=>a.localeCompare(b)).map(([k,v])=>k+"="+v).join("\n");
  const secret=await hmac(encoder.encode(token),encoder.encode("WebAppData"));
  const hash=await hmac(secret,encoder.encode(check));
  const params=new URLSearchParams(entries); params.set("hash",hex(hash)); return params.toString();
}
test("accepts valid Telegram initData",async()=>{
  const now=1800000000;
  const data=await makeInitData("test-token",{id:123456789,first_name:"Ali",username:"aasgharae"},now);
  const user=await validateTelegramInitData(data,"test-token",{now:now*1000});
  assert.equal(user.id,"123456789"); assert.equal(user.username,"aasgharae");
});
test("rejects tampered initData",async()=>{
  const now=1800000000, data=await makeInitData("test-token",{id:123456789,first_name:"Ali"},now);
  await assert.rejects(()=>validateTelegramInitData(data.replace("Ali","Eve"),"test-token",{now:now*1000}),/hash_mismatch/);
});
test("rejects expired initData",async()=>{
  const now=1800000000, data=await makeInitData("test-token",{id:123456789},now-90000);
  await assert.rejects(()=>validateTelegramInitData(data,"test-token",{now:now*1000}),/init_data_expired/);
});
test("rejects missing Telegram identity",async()=>{
  const now=1800000000, data=await makeInitData("test-token",{},now);
  await assert.rejects(()=>validateTelegramInitData(data,"test-token",{now:now*1000}),/invalid_user/);
});
