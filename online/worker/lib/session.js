const encoder = new TextEncoder();
const decoder = new TextDecoder();
function toBase64Url(bytes) {
  let binary = "";
  for (const b of new Uint8Array(bytes)) binary += String.fromCharCode(b);
  return btoa(binary).replace(/=/g,"").replace(/\+/g,"-").replace(/\//g,"_");
}
function fromBase64Url(value) {
  const normalized = value.replace(/-/g,"+").replace(/_/g,"/");
  const binary = atob(normalized + "=".repeat((4-normalized.length%4)%4));
  return Uint8Array.from(binary, c => c.charCodeAt(0));
}
async function sign(secret, value) {
  const key = await crypto.subtle.importKey("raw",encoder.encode(secret),{name:"HMAC",hash:"SHA-256"},false,["sign"]);
  return new Uint8Array(await crypto.subtle.sign("HMAC",key,encoder.encode(value)));
}
export async function createSession(claims, secret, ttlSeconds = 604800) {
  if (!secret || secret.length < 32) throw new Error("session_secret_too_short");
  const now = Math.floor(Date.now()/1000);
  const payload = toBase64Url(encoder.encode(JSON.stringify({sub:claims.sub,tg:String(claims.tg),iat:now,exp:now+ttlSeconds})));
  return payload + "." + toBase64Url(await sign(secret,payload));
}
export async function verifySession(token, secret) {
  if (!secret || secret.length < 32 || typeof token !== "string") return null;
  const parts = token.split(".");
  if (parts.length !== 2) return null;
  const expected = await sign(secret,parts[0]);
  let actual;
  try { actual = fromBase64Url(parts[1]); } catch { return null; }
  if (actual.length !== expected.length) return null;
  let diff=0; for(let i=0;i<actual.length;i++) diff |= actual[i]^expected[i];
  if(diff!==0) return null;
  try {
    const claims=JSON.parse(decoder.decode(fromBase64Url(parts[0])));
    if(!claims.sub || !claims.tg || !Number.isInteger(claims.exp) || claims.exp<=Math.floor(Date.now()/1000)) return null;
    return claims;
  } catch { return null; }
}
