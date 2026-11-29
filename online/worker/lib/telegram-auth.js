const encoder = new TextEncoder();

function fromHex(value) {
  if (!/^[0-9a-f]{64}$/i.test(value)) return null;
  const out = new Uint8Array(value.length / 2);
  for (let i = 0; i < out.length; i++) out[i] = parseInt(value.slice(i * 2, i * 2 + 2), 16);
  return out;
}
function safeEqual(a, b) {
  if (!a || !b || a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a[i] ^ b[i];
  return diff === 0;
}
async function hmac(keyBytes, data) {
  const key = await crypto.subtle.importKey("raw", keyBytes, {name:"HMAC",hash:"SHA-256"}, false, ["sign"]);
  return new Uint8Array(await crypto.subtle.sign("HMAC", key, data));
}

export async function validateTelegramInitData(initData, botToken, options = {}) {
  if (typeof initData !== "string" || !initData || initData.length > 8192) throw new Error("invalid_init_data");
  if (!botToken) throw new Error("bot_token_not_configured");
  const params = new URLSearchParams(initData);
  const receivedHash = fromHex(params.get("hash") || "");
  if (!receivedHash) throw new Error("invalid_hash");
  const pairs = [...params.entries()].filter(([key]) => key !== "hash")
    .sort(([a],[b]) => a < b ? -1 : a > b ? 1 : 0)
    .map(([key,value]) => key + "=" + value);
  const checkString = encoder.encode(pairs.join("\n"));
  // Telegram Mini Apps: secret_key = HMAC_SHA256(key=bot_token, data="WebAppData")
  const secret = await hmac(encoder.encode(botToken), encoder.encode("WebAppData"));
  const calculated = await hmac(secret, checkString);
  if (!safeEqual(calculated, receivedHash)) throw new Error("hash_mismatch");
  const authDate = Number(params.get("auth_date"));
  const now = Math.floor((options.now ?? Date.now()) / 1000);
  const maxAge = options.maxAgeSeconds ?? 86400;
  if (!Number.isInteger(authDate) || authDate > now + 60 || now - authDate > maxAge) throw new Error("init_data_expired");
  let user;
  try { user = JSON.parse(params.get("user") || "null"); } catch { throw new Error("invalid_user"); }
  if (!user || !Number.isSafeInteger(Number(user.id)) || Number(user.id) <= 0) throw new Error("invalid_user");
  return {
    id:String(user.id),
    username:typeof user.username === "string" ? user.username.slice(0,64) : null,
    first_name:typeof user.first_name === "string" ? user.first_name.slice(0,128) : "",
    last_name:typeof user.last_name === "string" ? user.last_name.slice(0,128) : null,
    photo_url:typeof user.photo_url === "string" ? user.photo_url.slice(0,1024) : null
  };
}
