import type {Env} from "./env.js";
const enc=new TextEncoder();
const toHex=(b:ArrayBuffer)=>[...new Uint8Array(b)].map(x=>x.toString(16).padStart(2,"0")).join("");
export type TelegramUser={id:number;first_name:string;last_name?:string;username?:string;photo_url?:string};
export async function verifyTelegramInitData(initData:string,env:Env,now=Math.floor(Date.now()/1000)):Promise<TelegramUser>{
 if(!initData||initData.length>8192)throw new Error("invalid_telegram_init_data");
 const p=new URLSearchParams(initData);const hash=p.get("hash");const authDate=Number(p.get("auth_date"));
 if(!hash||!/^[a-f0-9]{64}$/i.test(hash)||!Number.isSafeInteger(authDate))throw new Error("invalid_telegram_signature_fields");
 const maxAge=Math.min(86400,Math.max(60,Number(env.TELEGRAM_MAX_AUTH_AGE_SECONDS??86400)));
 if(authDate>now+60||now-authDate>maxAge)throw new Error("telegram_auth_data_expired");
 p.delete("hash");const check=[...p.entries()].sort(([a],[b])=>a.localeCompare(b)).map(([k,v])=>k+"="+v).join("\n");
 const root=await crypto.subtle.importKey("raw",enc.encode("WebAppData"),{name:"HMAC",hash:"SHA-256"},false,["sign"]);
 const secret=await crypto.subtle.sign("HMAC",root,enc.encode(env.BOT_TOKEN));
 const key=await crypto.subtle.importKey("raw",secret,{name:"HMAC",hash:"SHA-256"},false,["sign"]);
 const expected=toHex(await crypto.subtle.sign("HMAC",key,enc.encode(check)));
 if(expected.length!==hash.length)throw new Error("telegram_signature_invalid");let diff=0;
 for(let i=0;i<expected.length;i++)diff|=expected.charCodeAt(i)^hash.toLowerCase().charCodeAt(i);
 if(diff)throw new Error("telegram_signature_invalid");
 const raw=p.get("user");if(!raw)throw new Error("telegram_user_missing");const user=JSON.parse(raw) as TelegramUser;
 if(!Number.isSafeInteger(user.id)||user.id<=0||typeof user.first_name!=="string")throw new Error("telegram_user_invalid");return user;
}