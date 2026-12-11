const encoder = new TextEncoder();
const decoder = new TextDecoder();

function toBase64Url(bytes: Uint8Array): string {
  let binary = "";
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary).replace(/=/g, "").replace(/\+/g, "-").replace(/\//g, "_");
}
function fromBase64Url(value: string): Uint8Array {
  const normalized = value.replace(/-/g, "+").replace(/_/g, "/");
  const binary = atob(normalized + "=".repeat((4 - normalized.length % 4) % 4));
  return Uint8Array.from(binary, ch => ch.charCodeAt(0));
}
async function sign(secret: string, value: string): Promise<Uint8Array> {
  const key = await crypto.subtle.importKey("raw", encoder.encode(secret), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  return new Uint8Array(await crypto.subtle.sign("HMAC", key, encoder.encode(value)));
}
export interface SessionClaims { sub: string; tg: string; iat: number; exp: number; }
export async function createSession(claims: { sub: string; tg: string }, secret: string, ttlSeconds = 604800): Promise<string> {
  if (secret.length < 32) throw new Error("session_secret_too_short");
  const now = Math.floor(Date.now() / 1000);
  const payload = toBase64Url(encoder.encode(JSON.stringify({ sub: claims.sub, tg: String(claims.tg), iat: now, exp: now + ttlSeconds })));
  return payload + "." + toBase64Url(await sign(secret, payload));
}
export async function verifySession(token: string, secret: string): Promise<SessionClaims | null> {
  if (secret.length < 32 || !token || token.length > 2048) return null;
  const parts = token.split(".");
  if (parts.length !== 2) return null;
  let actual: Uint8Array;
  try { actual = fromBase64Url(parts[1]!); } catch { return null; }
  const expected = await sign(secret, parts[0]!);
  if (actual.length !== expected.length) return null;
  let diff = 0;
  for (let i = 0; i < actual.length; i++) diff |= actual[i]! ^ expected[i]!;
  if (diff !== 0) return null;
  try {
    const claims = JSON.parse(decoder.decode(fromBase64Url(parts[0]!))) as Partial<SessionClaims>;
    if (!claims.sub || !claims.tg || !Number.isInteger(claims.exp) || claims.exp! <= Math.floor(Date.now() / 1000)) return null;
    return claims as SessionClaims;
  } catch { return null; }
}
