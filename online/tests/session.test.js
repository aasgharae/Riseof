import test from "node:test";
import assert from "node:assert/strict";
import { createSession, verifySession } from "../worker/lib/session.js";

test("creates and verifies a signed session", async () => {
  const token = await createSession({ sub:"00000000-0000-4000-8000-000000000001", tg:"123456789" }, "s".repeat(40));
  const claims = await verifySession(token, "s".repeat(40));
  assert.equal(claims.sub, "00000000-0000-4000-8000-000000000001");
  assert.equal(claims.tg, "123456789");
});
test("rejects altered session token", async () => {
  const token = await createSession({ sub:"00000000-0000-4000-8000-000000000001", tg:"123456789" }, "s".repeat(40));
  const [header,payload,signature] = token.split(".");
  const altered = header + "." + payload + "." + (signature[0] === "A" ? "B" : "A") + signature.slice(1);
  assert.equal(await verifySession(altered, "s".repeat(40)), null);
});
test("rejects a short session secret", async () => {
  await assert.rejects(() => createSession({ sub:"x", tg:"1" }, "short"), /session_secret_too_short/);
});
