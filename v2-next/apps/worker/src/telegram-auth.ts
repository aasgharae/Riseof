const encoder = new TextEncoder();

function fromHex(value: string): Uint8Array | null {
  if (!/^[0-9a-f]{64}$/i.test(value)) return null;
  const bytes = new Uint8Array(value.length / 2);
  for (let i = 0; i < bytes.length; i++) bytes[i] = Number.parseInt(value.slice(i * 2, i * 2 + 2), 16);
  return bytes;
}
function equalBytes(a: Uint8Array, b: Uint8Array): boolean {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a[i]! ^ b[i]!;
  return diff === 0;
}
async function hmac(keyBytes: Uint8Array, data: Uint8Array): Promise<Uint8Array> {
  const key = await crypto.subtle.importKey("raw", keyBytes, { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  return new Uint8Array(await crypto.subtle.sign("HMAC", key, data));
}
async function verifyThirdPartySignature(params: URLSearchParams, botToken: string): Promise<boolean> {
  const signature = params.get("signature") || "";
  const botId = botToken.split(":")[0] || "";
  if (!/^[A-Za-z0-9_-]+$/.test(signature) || !/^\d{5,15}$/.test(botId)) return false;
  const normalized = signature.replace(/-/g, "+").replace(/_/g, "/");
  let raw: Uint8Array;
  try {
    const binary = atob(normalized + "=".repeat((4 - normalized.length % 4) % 4));
    raw = Uint8Array.from(binary, ch => ch.charCodeAt(0));
  } catch { return false; }
  const pairs = [...params.entries()]
    .filter(([key]) => key !== "hash" && key !== "signature")
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([key, value]) => key + "=" + value);
  const check = encoder.encode(botId + ":WebAppData\n" + pairs.join("\n"));
  const publicKey = Uint8Array.from("e7bf03a2fa4602af4580703d88dda5bb59f32ed8b02a56c187fe7d34caed242d".match(/../g) || [], x => Number.parseInt(x, 16));
  try {
    const key = await crypto.subtle.importKey("raw", publicKey, { name: "Ed25519" }, false, ["verify"]);
    return await crypto.subtle.verify({ name: "Ed25519" }, key, raw, check);
  } catch { return false; }
}

export interface TelegramUser {
  id: string;
  username: string | null;
  first_name: string;
  last_name: string | null;
  photo_url: string | null;
}

export async function validateTelegramInitData(
  initData: string,
  botToken: string,
  options: { now?: number; maxAgeSeconds?: number } = {}
): Promise<TelegramUser> {
  if (!initData || initData.length > 8192) throw new Error("invalid_init_data");
  if (!botToken) throw new Error("bot_token_not_configured");
  const params = new URLSearchParams(initData);
  const received = fromHex(params.get("hash") || "");
  if (!received) throw new Error("invalid_hash");
  const pairs = [...params.entries()]
    .filter(([key]) => key !== "hash")
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([key, value]) => key + "=" + value);
  const secret = await hmac(encoder.encode(botToken), encoder.encode("WebAppData"));
  const calculated = await hmac(secret, encoder.encode(pairs.join("\n")));
  if (!equalBytes(calculated, received) && !(await verifyThirdPartySignature(params, botToken))) {
    throw new Error("telegram_auth_failed");
  }
  const now = Math.floor((options.now ?? Date.now()) / 1000);
  const authDate = Number(params.get("auth_date"));
  const maxAge = options.maxAgeSeconds ?? 86400;
  if (!Number.isInteger(authDate) || authDate > now + 60 || now - authDate > maxAge) {
    throw new Error("init_data_expired");
  }
  let rawUser: unknown;
  try { rawUser = JSON.parse(params.get("user") || "null"); } catch { throw new Error("invalid_user"); }
  if (!rawUser || typeof rawUser !== "object" || Array.isArray(rawUser)) throw new Error("invalid_user");
  const user = rawUser as Record<string, unknown>;
  if (!Number.isSafeInteger(Number(user.id)) || Number(user.id) <= 0) throw new Error("invalid_user");
  return {
    id: String(user.id),
    username: typeof user.username === "string" ? user.username.slice(0, 64) : null,
    first_name: typeof user.first_name === "string" ? user.first_name.slice(0, 128) : "بازیکن",
    last_name: typeof user.last_name === "string" ? user.last_name.slice(0, 128) : null,
    photo_url: typeof user.photo_url === "string" ? user.photo_url.slice(0, 1024) : null
  };
}
