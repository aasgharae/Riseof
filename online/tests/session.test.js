import test from "node:test";
import assert from "node:assert/strict";
import { webcrypto } from "node:crypto";
import { createSession, verifySession } from "../worker/lib/session.js";
globalThis.crypto = webcrypto;

test("creates and verifies a signed session", async () => {
  const token = await createSession({ sub:"00000000-0000-4000-8000-000000000001", tg:"123456789" }, "s".repeat(40));
  const claims = await verifySession(token, "s".repeat(40));
  assert.equal(claims.sub, "00000000-0000-4000-8000-000000000001");
  assert.equal(claims.tg, "123456789");
});
test("rejects altered session token", async () => {
  const token = await createSession({ sub:"00000000-0000-4000-8000-000000000001", tg:"123456789" }, "s".repeat(40));
  const altered = token.slice(0, -1) + (token.endsWith("a") ? "b" : "a");
  assert.equal(await verifySession(altered, "s".repeat(40)), null);
});
test("rejects a short session secret", async () => {
  await assert.rejects(() => createSession({ sub:"x", tg:"1" }, "short"), /session_secret_too_short/);
});
